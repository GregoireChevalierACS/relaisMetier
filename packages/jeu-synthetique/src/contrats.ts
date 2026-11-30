import { ajouterUnAn, depuisIso } from './dates.js';
import { BOITES } from './entreprise.js';
import type { ContratDEntretien } from './modele.js';
import { versEmlDUnExportTransfere } from './transfertsDExports.js';

// Rappels d'entretien et confirmations de rendez-vous (phase 7) : la direction transfère chaque
// mois à envoi-contrats@ l'export des contrats d'entretien. Chaque échéance du mois ou du suivant,
// sans rendez-vous, appelle un rappel ; chaque rendez-vous à venir, une confirmation ; en
// brouillon dans accueil@, une seule fois d'un export à l'autre.

export interface RendezVous {
  readonly jour: string;
  /** « 14:30 ». */
  readonly heure: string;
}

/** Un contrat tel que l'export d'un mois le décrit : sa dernière visite, son rendez-vous. */
export interface EtatDuContrat extends ContratDEntretien {
  readonly rendezVous: RendezVous | null;
}

type Changement = Partial<Pick<EtatDuContrat, 'derniereVisite' | 'rendezVous'>>;

/**
 * Deux exports, transférés le dernier vendredi de février puis de mars, à 8 h à Orléans. Les
 * contrats sont désignés par leur rang (CE-0014 est le 14e) : leur mois d'échéance ne dépend pas
 * de la graine. En février, deux rendez-vous sont pris ; en mars, ces deux visites sont faites,
 * deux rendez-vous d'avril sont pris, dont celui d'un contrat déjà rappelé en février.
 */
export const TRANSFERTS_DES_CONTRATS: readonly {
  readonly mois: string;
  readonly jour: string;
  readonly changements: Readonly<Record<string, Changement>>;
}[] = [
  {
    mois: '2027-02',
    jour: '2027-02-26',
    changements: {
      'CE-0014': { rendezVous: { jour: '2027-03-02', heure: '10:00' } },
      'CE-0027': { rendezVous: { jour: '2027-03-17', heure: '14:30' } },
    },
  },
  {
    mois: '2027-03',
    jour: '2027-03-26',
    changements: {
      'CE-0014': { derniereVisite: '2027-03-02', rendezVous: null },
      'CE-0027': { derniereVisite: '2027-03-17', rendezVous: null },
      'CE-0003': { rendezVous: { jour: '2027-04-06', heure: '09:00' } },
      'CE-0004': { rendezVous: { jour: '2027-04-20', heure: '11:00' } },
    },
  },
];

/** Les contrats tels que l'export du transfert de rang donné les décrit : changements cumulés. */
export function contratsAuTransfert(
  contrats: readonly ContratDEntretien[],
  rang: number,
): EtatDuContrat[] {
  return contrats.map((contrat) =>
    TRANSFERTS_DES_CONTRATS.slice(0, rang + 1).reduce<EtatDuContrat>(
      (etat, { changements }) => {
        const changement = changements[contrat.numero] ?? {};
        const derniereVisite = changement.derniereVisite ?? etat.derniereVisite;
        return { ...etat, ...changement, derniereVisite, echeance: ajouterUnAn(derniereVisite) };
      },
      { ...contrat, rendezVous: null },
    ),
  );
}

export type CourrierAttendu =
  | {
      readonly nature: 'rappel';
      readonly contrat: string;
      readonly a: string;
      readonly echeance: string;
    }
  | {
      readonly nature: 'confirmation';
      readonly contrat: string;
      readonly a: string;
      readonly rendezVous: RendezVous;
    };

const cle = (courrier: CourrierAttendu): string =>
  courrier.nature === 'rappel'
    ? `${courrier.contrat} ${courrier.echeance}`
    : `${courrier.contrat} ${courrier.rendezVous.jour} ${courrier.rendezVous.heure}`;

/** « 2027-12 » → « 2028-01 ». */
const moisSuivant = (mois: string): string =>
  new Date(depuisIso(`${mois}-28`) + 7 * 86_400_000).toISOString().slice(0, 7);

/**
 * Chaque transfert : les contrats que son export décrit, et les courriers qu'il doit faire
 * préparer, dans l'ordre de l'export. Ceux d'un transfert précédent ne le sont pas deux fois.
 */
export function courriersAttendus(contrats: readonly ContratDEntretien[]): {
  readonly mois: string;
  readonly jour: string;
  readonly contrats: readonly EtatDuContrat[];
  readonly courriers: readonly CourrierAttendu[];
}[] {
  const faits = new Set<string>();
  return TRANSFERTS_DES_CONTRATS.map(({ mois, jour }, rang) => {
    const proches = [jour.slice(0, 7), moisSuivant(jour.slice(0, 7))];
    const etats = contratsAuTransfert(contrats, rang);
    const courriers = etats.flatMap(
      ({ numero, client, echeance, derniereVisite, rendezVous }): CourrierAttendu[] => [
        ...(proches.includes(echeance.slice(0, 7)) &&
        (rendezVous === null || rendezVous.jour <= derniereVisite)
          ? [{ nature: 'rappel' as const, contrat: numero, a: client.courriel, echeance }]
          : []),
        ...(rendezVous !== null && rendezVous.jour > jour
          ? [{ nature: 'confirmation' as const, contrat: numero, a: client.courriel, rendezVous }]
          : []),
      ],
    );
    const nouveaux = courriers.filter((courrier) => !faits.has(cle(courrier)));
    for (const courrier of nouveaux) faits.add(cle(courrier));
    return { mois, jour, contrats: etats, courriers: nouveaux };
  });
}

export const fichierDeLExportDesContrats = (mois: string): string =>
  `contrats-entretien-${mois}.xlsx`;

export const messageIdDuTransfertDesContrats = (graine: number, mois: string): string =>
  `<jeu-${String(graine)}-transfert-contrats-${mois}@jeu.relaismetier.test>`;

/** 8 h à Orléans (UTC+1 en hiver, UTC+2 dès le 28 mars 2027 : les deux transferts le précèdent). */
export const instantDuTransfertDesContrats = (jour: string): number =>
  depuisIso(jour) + 7 * 3_600_000;

/** L'export des contrats du mois, transféré par la direction, le classeur joint. */
export const versEmlDuTransfertDesContrats = (
  graine: number,
  { mois, jour }: { readonly mois: string; readonly jour: string },
  classeur: Buffer,
): Buffer =>
  versEmlDUnExportTransfere({
    messageId: messageIdDuTransfertDesContrats(graine, mois),
    instant: instantDuTransfertDesContrats(jour),
    a: { nom: 'Envoi des contrats', adresse: BOITES['envoi-contrats'] },
    objet: 'TR: Export des contrats d’entretien',
    texte: 'L’export des contrats d’entretien du mois, pour les rappels et les rendez-vous.',
    fichier: fichierDeLExportDesContrats(mois),
    classeur,
  });
