import type { Horloge } from '@mailhelper/application';
import {
  err,
  heuresAvant,
  ok,
  preparerLeBrouillon,
  type Courriel,
  type Result,
} from '@mailhelper/domain';
import {
  apresUnEchec,
  descriptionDuSuivi,
  issueDeLaReponse,
  jourDans,
  numerosCites,
  tentativesDe,
  type EtatDeTraitement,
  type Traitement,
} from '@relaismetier/domain';

import {
  FENETRE_DE_RELEVE_EN_HEURES,
  LIMITE_DE_RELEVE,
  type BoiteGeree,
  type ProblemeDeConnexion,
} from './boites.js';
import { accompagnerLeDevis } from './accompagnement.js';
import { preparerLesCommandes, type DependancesDesCommandes } from './commandes.js';
import { preparerLesRappels } from './rappels.js';
import type {
  ClasseurDeReponses,
  JournalDesTraitements,
  Redacteur,
  RedacteurDAccompagnement,
  Trieur,
} from './ports.js';
import { deciderDuTri } from './decision.js';
import { schemaDeClassement, schemaDeRedaction } from './schemasDuModele.js';

/** Les modèles : un petit pour trier, un plus grand pour rédiger réponses et accompagnements. */
export interface Modeles {
  readonly trieur: Trieur;
  readonly redacteur: Redacteur;
  readonly redacteurDAccompagnement: RedacteurDAccompagnement;
  /** Classe les réponses des fournisseurs aux commandes (petit modèle). */
  readonly classeur: ClasseurDeReponses;
}

export interface DependancesDuTri {
  readonly boites: readonly BoiteGeree[];
  readonly journal: JournalDesTraitements;
  readonly horloge: Horloge;
  /** null : aucune clé d'API configurée, le tri est désactivé (et rien n'est consommé). */
  readonly modeles: Modeles | null;
  /** Reçoit la cause des échecs, qui n'est jamais renvoyée à l'appelant. */
  readonly signalerUnePanne: (erreur: unknown) => void;
}

/** Ce qu'un tri a fait, pour que l'exécution reste lisible dans n8n. */
export interface CompteRenduDeTri {
  /** Vrai quand aucun modèle n'est configuré : le tri n'a rien fait. */
  readonly desactive: boolean;
  readonly traites: number;
  readonly sansReponse: number;
  readonly brouillons: number;
  /** Échecs qui seront retentés au prochain tri. */
  readonly aRetenter: number;
  /** Échecs de trop, ou devis refusés : mis de côté pour un humain. */
  readonly misDeCote: number;
  /** Pourquoi chacun a été mis de côté : le message laissé à l'équipe, lisible dans n8n. */
  readonly causes: readonly string[];
  /** Les commandes mises à jour par la réponse de leur fournisseur, lisibles dans n8n. */
  readonly commandes: readonly string[];
}

export interface CasDUsageDuTri {
  /**
   * Trie les courriels réservés d'une boîte : le modèle décide si une réponse est attendue, puis
   * en rédige le corps ; le brouillon est déposé dans la boîte. Rien n'est jamais envoyé.
   */
  trier(id: string): Promise<Result<CompteRenduDeTri, ProblemeDeConnexion>>;
}

/** Courriels traités par appel : un tri reste court, le suivant prend la suite. */
export const LIMITE_DE_TRI = 20;
/** Au-delà, un tri interrompu (service arrêté) rend ses courriels aux tris suivants. */
export const DUREE_DE_RESERVATION_EN_MILLISECONDES = 15 * 60_000;

const RIEN: CompteRenduDeTri = {
  desactive: false,
  traites: 0,
  sansReponse: 0,
  brouillons: 0,
  aRetenter: 0,
  misDeCote: 0,
  causes: [],
  commandes: [],
};

/** Une date de la forme AAAA-MM-JJ, et qui existe : « 2027-02-30 » n'en est pas une. */
const estUnJour = (texte: string): boolean => {
  const instant = Date.parse(`${texte}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(texte) &&
    Number.isFinite(instant) &&
    new Date(instant).toISOString().startsWith(texte)
  );
};

/** Traite les éléments avec au plus `limite` traitements simultanés, dans l'ordre. */
async function enParallele<T, R>(
  elements: readonly T[],
  limite: number,
  traiter: (element: T) => Promise<R>,
): Promise<R[]> {
  const resultats: R[] = [];
  const file = elements.map((element, index) => ({ element, index }));
  async function ouvrier(): Promise<void> {
    for (let suivant = file.shift(); suivant !== undefined; suivant = file.shift()) {
      resultats[suivant.index] = await traiter(suivant.element);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, elements.length) }, ouvrier));
  return resultats;
}

/** Le traitement d'un export transféré à une adresse dédiée, quelle qu'elle soit. */
type PreparerLExport = (
  courriel: Courriel,
  dependances: Omit<DependancesDesCommandes, 'preparation'>,
) => Promise<EtatDeTraitement>;

/** Une réponse du modèle hors de son schéma : un échec qui consomme une tentative, pas une panne. */
class ReponseInvalide extends Error {
  override readonly name = 'ReponseInvalide';
}

export function creerLeTri({
  boites,
  journal,
  horloge,
  modeles,
  signalerUnePanne,
}: DependancesDuTri): CasDUsageDuTri {
  const parId = new Map(boites.map((boite) => [boite.id, boite]));

  /**
   * L'export transféré à une adresse dédiée, sans modèle de langage : des bons de commande (devis
   * signés), ou des rappels et confirmations (contrats d'entretien).
   */
  async function preparerUnExport(
    preparer: PreparerLExport,
    traitement: Traitement,
    courriel: Courriel | undefined,
  ): Promise<EtatDeTraitement> {
    const tentatives = tentativesDe(traitement.etat);
    if (courriel === undefined)
      return apresUnEchec(tentatives, 'courriel introuvable dans la boîte');
    return preparer(courriel, {
      horloge,
      signalerUnePanne,
      apresUnEchec: (cause) => apresUnEchec(tentatives, cause),
    });
  }

  /** L'export qu'attend la boîte, si c'est une adresse dédiée aux exports. */
  function lExportDe({ commandes, rappels }: BoiteGeree): PreparerLExport | null {
    if (commandes !== undefined) {
      return (courriel, dependances) =>
        preparerLesCommandes(courriel, { preparation: commandes, ...dependances });
    }
    if (rappels !== undefined) {
      return (courriel, dependances) =>
        preparerLesRappels(courriel, { preparation: rappels, ...dependances });
    }
    return null;
  }

  /**
   * La réponse d'un fournisseur à l'une de ses commandes : classée par le modèle, elle met la
   * commande à jour si l'issue est sûre (`issueDeLaReponse`). Le courriel est ensuite trié comme
   * les autres : une rupture ou une question appellent une réponse de l'artisan.
   */
  async function suivreLaCommande(
    classeur: ClasseurDeReponses,
    boite: BoiteGeree,
    courriel: Courriel,
    noter: (suivi: string) => void,
  ): Promise<void> {
    const { suiviDesCommandes: suivi } = boite;
    if (suivi === undefined) return;
    const de = courriel.expediteur.adresse.toLowerCase();
    const siennes = (await suivi.journal.lireLesCommandes(boite.id)).filter(
      ({ a }) => a.toLowerCase() === de,
    );
    if (siennes.length === 0) return;
    const classement = schemaDeClassement.safeParse(await classeur.classer(courriel));
    if (!classement.success) throw new ReponseInvalide('réponse du classement invalide');
    const { nature, date } = classement.data;
    const issue = issueDeLaReponse(
      numerosCites(`${courriel.objet}\n${courriel.corps}`),
      new Set(siennes.map(({ numero }) => numero)),
      // Une date qui n'en est pas une n'est pas crue : la réponse reste à l'humain.
      { nature, date: date !== null && estUnJour(date) ? date : null },
      jourDans(suivi.fuseau, courriel.recuLe),
    );
    if (issue.kind !== 'mise-a-jour') return;
    if (await suivi.journal.enregistrerLaReponse(issue.numero, issue.etat, courriel.recuLe)) {
      noter(descriptionDuSuivi(issue.numero, issue.etat));
    }
  }

  async function traiter(
    { trieur, redacteur, redacteurDAccompagnement, classeur }: Modeles,
    boite: BoiteGeree,
    traitement: Traitement,
    courriel: Courriel | undefined,
    noter: (suivi: string) => void,
  ): Promise<EtatDeTraitement> {
    const tentatives = tentativesDe(traitement.etat);
    if (courriel === undefined)
      return apresUnEchec(tentatives, 'courriel introuvable dans la boîte');

    // L'adresse dédiée aux devis : chaque courriel est un devis transféré, à accompagner.
    if (boite.accompagnement !== undefined) {
      return accompagnerLeDevis(courriel, {
        accompagnement: boite.accompagnement,
        redacteur: redacteurDAccompagnement,
        signalerUnePanne,
        apresUnEchec: (cause) => apresUnEchec(tentatives, cause),
      });
    }

    let etape = 'classement';
    try {
      await suivreLaCommande(classeur, boite, courriel, noter);

      etape = 'tri';
      // Les règles de mailHelper l'emportent toujours sur le modèle (deciderDuTri).
      const decision = deciderDuTri(courriel, await trieur.trier(courriel));
      if (decision.kind === 'reponse-invalide') {
        return apresUnEchec(tentatives, 'réponse du tri invalide');
      }
      if (decision.kind === 'sans-reponse') return decision;

      etape = 'rédaction';
      const redaction = schemaDeRedaction.safeParse(await redacteur.rediger(courriel));
      if (!redaction.success) return apresUnEchec(tentatives, 'réponse de la rédaction invalide');
      // Le destinataire et l'objet viennent du courriel, jamais du modèle (mailHelper).
      const brouillon = preparerLeBrouillon(courriel, redaction.data.texte);
      // Texte vide : l'adresse sans lecteur, elle, a déjà été écartée par les règles ci-dessus.
      if (!brouillon.ok)
        return apresUnEchec(tentatives, `brouillon impossible : ${brouillon.error.kind}`);

      etape = 'dépôt du brouillon';
      await boite.depositaire.deposer({ brouillon: brouillon.value, piecesJointes: [] });
      return { kind: 'brouillon-depose', motif: decision.motif };
    } catch (erreur) {
      if (erreur instanceof ReponseInvalide) return apresUnEchec(tentatives, erreur.message);
      // Modèle indisponible, refus, boîte injoignable… : retenté au prochain tri.
      signalerUnePanne(erreur);
      return apresUnEchec(tentatives, `échec : ${etape}`);
    }
  }

  return {
    async trier(id) {
      const boite = parId.get(id);
      if (boite === undefined) return err({ kind: 'boite-inconnue' });
      // Sans clé d'API, seules les adresses des exports, qui n'en ont pas besoin, sont traitées.
      const lExport = lExportDe(boite);
      const suivis: string[] = [];
      const noter = (suivi: string) => {
        suivis.push(suivi);
      };
      const traiterUn =
        lExport !== null
          ? (traitement: Traitement, courriel: Courriel | undefined) =>
              preparerUnExport(lExport, traitement, courriel)
          : modeles === null
            ? null
            : (traitement: Traitement, courriel: Courriel | undefined) =>
                traiter(modeles, boite, traitement, courriel, noter);
      if (traiterUn === null) return ok({ ...RIEN, desactive: true });

      const maintenant = horloge.maintenant();
      const reserves = await journal.reserverLesATrier({
        boite: boite.id,
        limite: LIMITE_DE_TRI,
        maintenant,
        dureeEnMillisecondes: DUREE_DE_RESERVATION_EN_MILLISECONDES,
      });
      if (reserves.length === 0) return ok(RIEN);

      let courriels: ReadonlyMap<string, Courriel>;
      try {
        const lot = await boite.reception.listerLesRecents({
          depuis: heuresAvant(maintenant, FENETRE_DE_RELEVE_EN_HEURES),
          limite: LIMITE_DE_RELEVE,
        });
        courriels = new Map(lot.courriels.map((courriel) => [courriel.id, courriel]));
      } catch (erreur) {
        // La boîte est injoignable : les courriels sont rendus sans consommer de tentative.
        signalerUnePanne(erreur);
        for (const { cle, etat } of reserves) await journal.terminer(cle, etat);
        return err({ kind: 'boite-injoignable' });
      }

      const etats = await enParallele(reserves, boite.parallelisme, async (traitement) => {
        const etat = await traiterUn(traitement, courriels.get(traitement.idCourriel));
        await journal.terminer(traitement.cle, etat);
        return etat;
      });
      const compter = (kind: EtatDeTraitement['kind']) =>
        etats.filter((etat) => etat.kind === kind).length;
      return ok({
        desactive: false,
        traites: etats.length,
        sansReponse: compter('sans-reponse'),
        brouillons: compter('brouillon-depose'),
        aRetenter: compter('a-trier'),
        misDeCote: compter('mis-de-cote'),
        causes: etats.flatMap((etat) => (etat.kind === 'mis-de-cote' ? [etat.cause] : [])),
        commandes: suivis,
      });
    },
  };
}
