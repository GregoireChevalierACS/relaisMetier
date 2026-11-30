import type { Horloge, LotDeCourriels } from '@mailhelper/application';
import {
  creerCorrespondant,
  err,
  heuresAvant,
  ok,
  type Courriel,
  type IdDeCourriel,
  type Result,
} from '@mailhelper/domain';
import {
  envoiPossible,
  jourDans,
  numerosCites,
  objetDeLaRelance,
  objetDeLaRelanceDeCommande,
  relanceDue,
  sequenceDeRelance,
  texteDeLaRelance,
  texteDeLaRelanceDeCommande,
  type Calendrier,
  type FaitDeRelance,
  type RangDeRelance,
} from '@relaismetier/domain';

import { estUnPdf, lireLeDevisJoint } from './accompagnement.js';
import {
  FENETRE_DE_RELEVE_EN_HEURES,
  LIMITE_DE_RELEVE,
  type BoiteGeree,
  type ProblemeDeConnexion,
} from './boites.js';
import type {
  CommandeSuivie,
  DevisEnSuivi,
  EnvoiDeDevis,
  JournalDesRelances,
  MessageDUnClient,
  RelanceAEnvoyer,
} from './ports.js';

/** Ce qu'une relève des relances a fait, pour que l'exécution reste lisible dans n8n. */
export interface CompteRenduDesRelances {
  /** Vrai pour une boîte d'où ne partent pas de devis : rien n'y est relancé. */
  readonly desactive: boolean;
  /** Brouillons à relire, ou envoi au client (mode envoi de la boîte, interrupteur ouvert). */
  readonly mode: 'brouillon' | 'envoi';
  /** Devis lus dans les PDF des messages envoyés récemment, y compris ceux déjà connus. */
  readonly devisEnvoyes: number;
  /** PDF envoyés qui ne sont pas des devis lisibles (autre document, autre mise en page). */
  readonly pdfNonLus: number;
  /** Messages récents reçus d'un client qui a un devis en suivi. */
  readonly messagesDeClients: number;
  /** Messages envoyés récemment qui citent une commande de la boîte (le bon, ou sa relance). */
  readonly envoisDeCommandes: number;
  /** Messages récents d'un fournisseur qui citent l'une de ses commandes : des nouvelles. */
  readonly nouvellesDeFournisseurs: number;
  /** Devis et commandes dont la séquence est en cours : une relance au moins reste à faire. */
  readonly enCours: number;
  /** Relances faites par cette relève : brouillons déposés, ou messages envoyés. */
  readonly relances: number;
  /** En mode envoi, relances dues mais hors des heures d'envoi : faites à la prochaine. */
  readonly differees: number;
  /** Relances dues, mais déjà faites par une relève simultanée. */
  readonly dejaFaites: number;
  /** Relances dont le dépôt a échoué : libérées, elles seront retentées. */
  readonly echecs: number;
}

export interface CasDUsageDesRelances {
  /**
   * Relève les devis envoyés et les messages des clients, puis prépare les relances dues
   * aujourd'hui. Rejouable sans effet : une relance n'est jamais faite deux fois.
   */
  relancer(id: string): Promise<Result<CompteRenduDesRelances, ProblemeDeConnexion>>;
}

export interface DependancesDesRelances {
  readonly boites: readonly BoiteGeree[];
  readonly journal: JournalDesRelances;
  readonly horloge: Horloge;
  readonly calendrier: Calendrier;
  /** Reçoit la cause des pannes, qui n'est jamais renvoyée à l'appelant. */
  readonly signalerUnePanne: (erreur: unknown) => void;
}

/**
 * Au-delà, un devis n'est plus suivi : sa troisième relance (J+21), même retardée par des congés,
 * est faite bien avant.
 */
export const DUREE_DE_SUIVI_EN_JOURS = 90;

const SANS_RELANCE: CompteRenduDesRelances = {
  desactive: false,
  mode: 'brouillon',
  devisEnvoyes: 0,
  pdfNonLus: 0,
  messagesDeClients: 0,
  envoisDeCommandes: 0,
  nouvellesDeFournisseurs: 0,
  enCours: 0,
  relances: 0,
  differees: 0,
  dejaFaites: 0,
  echecs: 0,
};

/** Les faits d'une commande envoyée : son envoi, les nouvelles du fournisseur, ses relances. */
const lesFaitsDeLaCommande = (
  { nouvellesLe, relances }: CommandeSuivie,
  envoyeLe: number,
): FaitDeRelance[] => [
  { kind: 'devis-envoye', instant: envoyeLe },
  ...(nouvellesLe === null
    ? []
    : [{ kind: 'reponse-du-client', instant: nouvellesLe } satisfies FaitDeRelance]),
  ...relances.map(({ rang, faiteLe }): FaitDeRelance => ({
    kind: 'relance-faite',
    rang,
    instant: faiteLe,
  })),
];

const lesFaits = ({
  premierEnvoi,
  autresEnvois,
  messagesDuClient,
  relances,
}: DevisEnSuivi): FaitDeRelance[] => [
  { kind: 'devis-envoye', instant: premierEnvoi.envoyeLe },
  ...autresEnvois.map((instant): FaitDeRelance => ({ kind: 'devis-envoye', instant })),
  ...messagesDuClient.map((instant): FaitDeRelance => ({ kind: 'reponse-du-client', instant })),
  ...relances.map(({ rang, faiteLe }): FaitDeRelance => ({
    kind: 'relance-faite',
    rang,
    instant: faiteLe,
  })),
];

export function creerLesRelances({
  boites,
  journal,
  horloge,
  calendrier,
  signalerUnePanne,
}: DependancesDesRelances): CasDUsageDesRelances {
  const parId = new Map(boites.map((boite) => [boite.id, boite]));

  return {
    async relancer(id) {
      const boite = parId.get(id);
      if (boite === undefined) return err({ kind: 'boite-inconnue' });
      const { relances: lecture } = boite;
      if (lecture === undefined) return ok({ ...SANS_RELANCE, desactive: true });

      const maintenant = horloge.maintenant();
      const critere = {
        depuis: heuresAvant(maintenant, FENETRE_DE_RELEVE_EN_HEURES),
        limite: LIMITE_DE_RELEVE,
      };
      // Un fait daté après maintenant (horloge d'un serveur en avance) attend son heure.
      const passes = ({ courriels }: LotDeCourriels) =>
        courriels.filter(({ recuLe }) => recuLe <= maintenant);
      let envoyes: readonly Courriel[];
      let recus: readonly Courriel[];
      try {
        const [lotEnvoye, lotRecu] = await Promise.all([
          boite.envoyes.listerLesRecents(critere),
          boite.reception.listerLesRecents(critere),
        ]);
        envoyes = passes(lotEnvoye);
        recus = passes(lotRecu);
      } catch (erreur) {
        signalerUnePanne(erreur);
        return err({ kind: 'boite-injoignable' });
      }

      const envois: EnvoiDeDevis[] = [];
      let pdfNonLus = 0;
      for (const courriel of envoyes) {
        for (const pdf of courriel.piecesJointes.filter(estUnPdf)) {
          const lu = await lireLeDevisJoint(pdf, lecture);
          if (lu.ok) {
            envois.push({
              boite: id,
              idCourriel: courriel.id,
              envoyeLe: courriel.recuLe,
              devis: lu.value.devis,
            });
          } else {
            pdfNonLus += 1;
          }
        }
      }
      // Une panne de la base n'est pas une panne de messagerie : elle remonte telle quelle.
      await journal.inscrireLesEnvois(envois);

      const depuis = maintenant - DUREE_DE_SUIVI_EN_JOURS * 24 * 3_600_000;
      const clients = new Set(
        (await journal.lireLesDevisEnSuivi(id, depuis)).map(({ premierEnvoi }) =>
          premierEnvoi.devis.courrielDuClient.toLowerCase(),
        ),
      );
      const messages: MessageDUnClient[] = recus.flatMap((courriel) => {
        const de = courriel.expediteur.adresse.toLowerCase();
        return clients.has(de)
          ? [{ boite: id, idCourriel: courriel.id, de, recuLe: courriel.recuLe }]
          : [];
      });
      await journal.inscrireLesMessages(messages);

      const aujourdhui = jourDans(calendrier.fuseau, maintenant);
      const { envoi } = lecture;
      const compte = { enCours: 0, relances: 0, differees: 0, dejaFaites: 0, echecs: 0 };

      /**
       * Fait une relance due : envoyée, elle attend les heures de bureau (sans être réservée d'ici
       * là) ; elle est réservée avant d'être déposée ou envoyée, et libérée si cela échoue.
       */
      const faire = async (relance: {
        readonly reserver: () => Promise<boolean>;
        readonly liberer: () => Promise<void>;
        readonly preparer: () => RelanceAEnvoyer;
        readonly enReponseA: IdDeCourriel;
      }): Promise<void> => {
        if (envoi !== undefined && !envoiPossible(maintenant, calendrier)) {
          compte.differees += 1;
          return;
        }
        if (!(await relance.reserver())) {
          compte.dejaFaites += 1;
          return;
        }
        try {
          const message = relance.preparer();
          if (envoi === undefined) {
            await boite.depositaire.deposer({
              brouillon: { ...message, enReponseA: relance.enReponseA },
              piecesJointes: [],
            });
          } else {
            await envoi.envoyer(message);
          }
          compte.relances += 1;
        } catch (erreur) {
          // Boîte ou serveur d'envoi injoignable… : la relance est libérée, et retentée.
          signalerUnePanne(erreur);
          await relance.liberer();
          compte.echecs += 1;
        }
      };
      const suivre = (sequence: ReturnType<typeof sequenceDeRelance>): RangDeRelance | null => {
        if (sequence.kind === 'en-cours') compte.enCours += 1;
        return relanceDue(sequence, aujourdhui);
      };

      for (const suivi of await journal.lireLesDevisEnSuivi(id, depuis)) {
        const rang = suivre(sequenceDeRelance(lesFaits(suivi), calendrier));
        if (rang === null) continue;
        const { devis, idCourriel } = suivi.premierEnvoi;
        const cle = { boite: id, numero: devis.numero, rang };
        await faire({
          reserver: () => journal.reserverLaRelance(cle, maintenant),
          liberer: () => journal.libererLaRelance(cle),
          preparer: () => {
            const client = creerCorrespondant({
              nom: devis.client,
              adresse: devis.courrielDuClient,
            });
            if (!client.ok) throw new Error(`Adresse du client du devis ${devis.numero} invalide.`);
            return {
              a: client.value,
              objet: objetDeLaRelance(devis),
              corps: texteDeLaRelance(rang, devis, aujourdhui),
            };
          },
          enReponseA: idCourriel,
        });
      }

      // Les commandes de la boîte (phase 6) : le bon envoyé ouvre la séquence, toute nouvelle du
      // fournisseur qui cite la commande l'arrête, et les mêmes règles s'appliquent.
      let envoisDeCommandes = 0;
      let nouvellesDeFournisseurs = 0;
      const { suiviDesCommandes } = boite;
      if (suiviDesCommandes !== undefined) {
        const commandes = suiviDesCommandes.journal;
        const cites = ({ objet, corps }: Courriel) => numerosCites(`${objet}\n${corps}`);
        const connues = new Map(
          (await commandes.lireLesCommandes(id)).map((commande) => [commande.numero, commande]),
        );
        for (const courriel of envoyes) {
          for (const numero of cites(courriel).filter((cite) => connues.has(cite))) {
            await commandes.noterLEnvoi(numero, {
              idCourriel: courriel.id,
              envoyeLe: courriel.recuLe,
            });
            envoisDeCommandes += 1;
          }
        }
        for (const courriel of recus) {
          const de = courriel.expediteur.adresse.toLowerCase();
          for (const numero of cites(courriel)) {
            if (connues.get(numero)?.a.toLowerCase() !== de) continue;
            await commandes.noterDesNouvelles(numero, courriel.recuLe);
            nouvellesDeFournisseurs += 1;
          }
        }
        for (const commande of await commandes.lireLesCommandes(id)) {
          const envoiDuBon = commande.envoi;
          if (envoiDuBon === null) continue;
          const rang = suivre(
            sequenceDeRelance(lesFaitsDeLaCommande(commande, envoiDuBon.envoyeLe), calendrier),
          );
          if (rang === null) continue;
          const { numero } = commande;
          await faire({
            reserver: () => commandes.reserverLaRelance(numero, rang, maintenant),
            liberer: () => commandes.libererLaRelance(numero, rang),
            preparer: () => {
              const fournisseur = creerCorrespondant({ nom: null, adresse: commande.a });
              if (!fournisseur.ok) throw new Error(`Adresse du fournisseur de ${numero} invalide.`);
              return {
                a: fournisseur.value,
                objet: objetDeLaRelanceDeCommande(numero),
                corps: texteDeLaRelanceDeCommande(
                  rang,
                  numero,
                  jourDans(calendrier.fuseau, envoiDuBon.envoyeLe),
                ),
              };
            },
            enReponseA: envoiDuBon.idCourriel,
          });
        }
      }

      return ok({
        ...SANS_RELANCE,
        ...compte,
        mode: envoi === undefined ? 'brouillon' : 'envoi',
        devisEnvoyes: envois.length,
        pdfNonLus,
        messagesDeClients: messages.length,
        envoisDeCommandes,
        nouvellesDeFournisseurs,
      });
    },
  };
}
