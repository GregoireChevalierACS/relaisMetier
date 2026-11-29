import type { Horloge, LotDeCourriels } from '@mailhelper/application';
import {
  creerCorrespondant,
  err,
  heuresAvant,
  ok,
  type Courriel,
  type Result,
} from '@mailhelper/domain';
import {
  envoiPossible,
  jourDans,
  objetDeLaRelance,
  relanceDue,
  sequenceDeRelance,
  texteDeLaRelance,
  type Calendrier,
  type FaitDeRelance,
} from '@relaismetier/domain';

import { estUnPdf, lireLeDevisJoint } from './accompagnement.js';
import {
  FENETRE_DE_RELEVE_EN_HEURES,
  LIMITE_DE_RELEVE,
  type BoiteGeree,
  type ProblemeDeConnexion,
} from './boites.js';
import type { DevisEnSuivi, EnvoiDeDevis, JournalDesRelances, MessageDUnClient } from './ports.js';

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
  /** Devis dont la séquence est en cours : une relance au moins reste à faire. */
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
  enCours: 0,
  relances: 0,
  differees: 0,
  dejaFaites: 0,
  echecs: 0,
};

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
      let compte = { enCours: 0, relances: 0, differees: 0, dejaFaites: 0, echecs: 0 };
      for (const suivi of await journal.lireLesDevisEnSuivi(id, depuis)) {
        const sequence = sequenceDeRelance(lesFaits(suivi), calendrier);
        if (sequence.kind === 'en-cours') compte = { ...compte, enCours: compte.enCours + 1 };
        const rang = relanceDue(sequence, aujourdhui);
        if (rang === null) continue;
        // Envoyée, une relance attend les heures de bureau ; elle n'est pas réservée d'ici là.
        if (envoi !== undefined && !envoiPossible(maintenant, calendrier)) {
          compte = { ...compte, differees: compte.differees + 1 };
          continue;
        }

        const { devis, idCourriel } = suivi.premierEnvoi;
        const cle = { boite: id, numero: devis.numero, rang };
        if (!(await journal.reserverLaRelance(cle, maintenant))) {
          compte = { ...compte, dejaFaites: compte.dejaFaites + 1 };
          continue;
        }
        try {
          const client = creerCorrespondant({ nom: devis.client, adresse: devis.courrielDuClient });
          if (!client.ok) throw new Error(`Adresse du client du devis ${devis.numero} invalide.`);
          const relance = {
            a: client.value,
            objet: objetDeLaRelance(devis),
            corps: texteDeLaRelance(rang, devis, aujourdhui),
          };
          if (envoi === undefined) {
            await boite.depositaire.deposer({
              brouillon: { ...relance, enReponseA: idCourriel },
              piecesJointes: [],
            });
          } else {
            await envoi.envoyer(relance);
          }
          compte = { ...compte, relances: compte.relances + 1 };
        } catch (erreur) {
          // Boîte ou serveur d'envoi injoignable… : la relance est libérée, et retentée.
          signalerUnePanne(erreur);
          await journal.libererLaRelance(cle);
          compte = { ...compte, echecs: compte.echecs + 1 };
        }
      }

      return ok({
        ...SANS_RELANCE,
        ...compte,
        mode: envoi === undefined ? 'brouillon' : 'envoi',
        devisEnvoyes: envois.length,
        pdfNonLus,
        messagesDeClients: messages.length,
      });
    },
  };
}
