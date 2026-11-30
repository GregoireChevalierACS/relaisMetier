import type { FichierEntrant, LecteurSources } from '@findandfill/application';
import {
  repererTableau,
  texteCellule,
  type ChangementStructure,
  type Classeur,
  type EmpreinteSource,
} from '@findandfill/domain';
import type { DepositaireDeBrouillon, Horloge, PieceJointe } from '@mailhelper/application';
import { creerCorrespondant, type Correspondant, type Courriel } from '@mailhelper/domain';
import {
  cleDuCourrier,
  courriersDuContrat,
  expediteurAutorise,
  jourDans,
  lireUneHeure,
  lireUnJour,
  messageDesContratsRefuses,
  messageDuRefusDesContrats,
  objetDuCourrier,
  texteDuCourrier,
  type ContratLu,
  type ContratRefuse,
  type EtatDeTraitement,
  type RefusDesContrats,
  type RendezVous,
} from '@relaismetier/domain';

import { decrireLeChangement } from './erreursDeFormulaire.js';
import type { JournalDesRappels } from './ports.js';

/** Les colonnes de l'export que le service lit : la configuration doit toutes les nommer. */
export const COLONNES_DES_CONTRATS = [
  'N° contrat',
  'Client',
  'Courriel',
  'Équipement',
  'Dernière visite',
  'Rendez-vous',
  'Heure du rendez-vous',
] as const;

/**
 * Ce qui fait d'une boîte l'adresse dédiée aux contrats d'entretien : l'export qu'on y transfère
 * chaque mois donne les rappels des échéances proches et les confirmations des rendez-vous, en
 * brouillon dans la boîte d'où l'on écrit aux clients.
 */
export interface PreparationDesRappels {
  readonly depositaire: DepositaireDeBrouillon;
  /** Identifiant de la boîte des brouillons, accueil@ par exemple. */
  readonly boiteDesBrouillons: string;
  readonly expediteursAutorises: readonly string[];
  /** L'onglet des contrats de l'export. */
  readonly contrats: EmpreinteSource;
  readonly lecteur: LecteurSources;
  /** Fuseau de l'entreprise : le jour qui décide des échéances proches et des rendez-vous à venir. */
  readonly fuseau: string;
  /** Les courriers déjà préparés : aucun ne l'est deux fois. */
  readonly journal: JournalDesRappels;
}

export interface DependancesDesRappels {
  readonly preparation: PreparationDesRappels;
  readonly horloge: Horloge;
  readonly signalerUnePanne: (erreur: unknown) => void;
  /** Consomme une tentative : retenté au prochain passage, ou mis de côté après trop d'échecs. */
  readonly apresUnEchec: (cause: string) => EtatDeTraitement;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const estUnClasseur = ({ nom, type }: PieceJointe): boolean =>
  type.toLowerCase() === XLSX || /\.xlsx$/iu.test(nom);

const refus = (raison: RefusDesContrats): EtatDeTraitement => ({
  kind: 'mis-de-cote',
  cause: messageDuRefusDesContrats(raison),
  tentatives: 0,
});

interface ContratAEcrire {
  readonly contrat: ContratLu;
  readonly a: Correspondant;
}

/** Le rendez-vous d'un contrat : aucun si les deux cellules sont vides. */
function lireLeRendezVous(jour: string, heure: string): RendezVous | null | 'illisible' {
  if (jour === '' && heure === '') return null;
  const [leJour, lHeure] = [lireUnJour(jour), lireUneHeure(heure)];
  return leJour === null || lHeure === null ? 'illisible' : { jour: leJour, heure: lHeure };
}

/** Une ligne de l'export : le contrat et son destinataire, ou ce qui empêche de le lire. */
function lireLeContrat(
  lire: (colonne: string) => string,
  ligne: number,
): ContratAEcrire | ContratRefuse {
  const numero = lire('N° contrat');
  const client = lire('Client');
  const equipement = lire('Équipement');
  const derniereVisite = lireUnJour(lire('Dernière visite'));
  const a = creerCorrespondant({ nom: client === '' ? null : client, adresse: lire('Courriel') });
  const rendezVous = lireLeRendezVous(lire('Rendez-vous'), lire('Heure du rendez-vous'));
  if (
    numero === '' ||
    !a.ok ||
    equipement === '' ||
    derniereVisite === null ||
    rendezVous === 'illisible'
  ) {
    return {
      contrat: numero === '' ? `ligne ${String(ligne)}` : numero,
      raisons: [
        ...(numero === '' ? ['numéro absent'] : []),
        ...(a.ok ? [] : ['courriel invalide']),
        ...(equipement === '' ? ['équipement absent'] : []),
        ...(derniereVisite === null ? ['dernière visite illisible'] : []),
        ...(rendezVous === 'illisible' ? ['rendez-vous incomplet ou illisible'] : []),
      ],
    };
  }
  return {
    contrat: { numero, client, courriel: a.value.adresse, equipement, derniereVisite, rendezVous },
    a: a.value,
  };
}

/** Les contrats de l'export, et ceux qui ne peuvent pas être lus avec certitude. */
function lireLesContrats(
  classeur: Classeur,
  empreinte: EmpreinteSource,
):
  | { readonly ok: false; readonly changements: readonly ChangementStructure[] }
  | {
      readonly ok: true;
      readonly contrats: readonly ContratAEcrire[];
      readonly refuses: readonly ContratRefuse[];
    } {
  const reperage = repererTableau(classeur, empreinte);
  if (!reperage.ok) return reperage;
  const { feuille, ligneEntetes, colonnes } = reperage.tableau;
  const contrats: ContratAEcrire[] = [];
  const refuses: ContratRefuse[] = [];
  for (const [index, valeurs] of feuille.lignes.slice(ligneEntetes + 1).entries()) {
    // Une colonne que l'empreinte ne nomme pas se lit vide : la configuration les exige toutes.
    const lire = (colonne: string) => texteCellule(valeurs[colonnes.get(colonne) ?? -1] ?? null);
    if (COLONNES_DES_CONTRATS.every((colonne) => lire(colonne) === '')) continue;
    // Numérotée comme dans Excel : l'en-tête, puis les lignes qui le suivent.
    const lu = lireLeContrat(lire, ligneEntetes + index + 2);
    if ('raisons' in lu) refuses.push(lu);
    else contrats.push(lu);
  }
  return { ok: true, contrats, refuses };
}

/**
 * Prépare les rappels et confirmations d'un export des contrats transféré : un rappel pour chaque
 * échéance proche sans rendez-vous, une confirmation pour chaque rendez-vous à venir, en
 * brouillon, aux textes écrits d'avance. Un courrier déjà préparé, par cet export ou un précédent,
 * ne l'est pas deux fois. Un contrat illisible est mis de côté avec son message ; les autres
 * courriers de l'export sont préparés.
 */
export async function preparerLesRappels(
  courriel: Courriel,
  { preparation, horloge, signalerUnePanne, apresUnEchec }: DependancesDesRappels,
): Promise<EtatDeTraitement> {
  const { journal } = preparation;
  const { adresse } = courriel.expediteur;
  if (!expediteurAutorise(adresse, preparation.expediteursAutorises)) {
    return refus({ kind: 'expediteur-non-autorise', adresse });
  }
  const classeurs = courriel.piecesJointes.filter(estUnClasseur);
  const [joint, ...autres] = classeurs;
  if (joint === undefined) return refus({ kind: 'aucun-classeur' });
  if (autres.length > 0) {
    return refus({ kind: 'plusieurs-classeurs', fichiers: classeurs.map(({ nom }) => nom) });
  }
  const fichier: FichierEntrant = { nom: joint.nom, octets: joint.contenu };

  let classeur: Classeur;
  try {
    classeur = await preparation.lecteur.lire(fichier);
  } catch {
    return refus({ kind: 'classeur-illisible', fichier: fichier.nom });
  }
  const lus = lireLesContrats(classeur, preparation.contrats);
  if (!lus.ok) {
    return refus({
      kind: 'export-modifie',
      fichier: fichier.nom,
      details: lus.changements.map(decrireLeChangement),
    });
  }
  if (lus.contrats.length === 0 && lus.refuses.length === 0) {
    return refus({ kind: 'aucun-contrat', fichier: fichier.nom });
  }

  const maintenant = horloge.maintenant();
  const aujourdhui = jourDans(preparation.fuseau, maintenant);
  const prepares = { rappel: 0, confirmation: 0 };
  for (const { contrat, a } of lus.contrats) {
    for (const courrier of courriersDuContrat(contrat, aujourdhui)) {
      const cle = cleDuCourrier(courrier);
      const reserve = await journal.reserverLeCourrier({
        cle,
        boite: preparation.boiteDesBrouillons,
        contrat: contrat.numero,
        prepareLe: maintenant,
      });
      // Préparé par un export précédent : rien à refaire.
      if (!reserve) continue;
      try {
        await preparation.depositaire.deposer({
          brouillon: {
            a,
            objet: objetDuCourrier(courrier),
            corps: texteDuCourrier(courrier, aujourdhui),
            enReponseA: courriel.id,
          },
          piecesJointes: [],
        });
        prepares[courrier.kind] += 1;
      } catch (erreur) {
        // Boîte injoignable… : ce courrier est libéré, et l'export retenté. Les courriers déjà
        // déposés restent réservés : ils ne seront pas refaits.
        await journal.libererLeCourrier(cle);
        signalerUnePanne(erreur);
        return apresUnEchec('échec : préparation des rappels');
      }
    }
  }

  if (lus.refuses.length > 0) {
    return {
      kind: 'mis-de-cote',
      cause: messageDesContratsRefuses(lus.refuses, prepares.rappel + prepares.confirmation),
      tentatives: 0,
    };
  }
  return {
    kind: 'brouillon-depose',
    motif: `${String(prepares.rappel)} rappel(s), ${String(prepares.confirmation)} confirmation(s)`,
  };
}
