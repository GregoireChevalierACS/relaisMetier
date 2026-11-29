import {
  ajouterJours,
  estOuvre,
  heureDans,
  jourDans,
  premierJourOuvre,
  type Calendrier,
  type Jour,
} from './Calendrier.js';

// La relance d'un devis resté sans réponse. La séquence n'est jamais mise à jour à la main : elle
// est recalculée à chaque fois à partir des faits connus (le devis envoyé, les réponses du client,
// les relances déjà faites). Le même ensemble de faits, dans n'importe quel ordre et même répété,
// donne donc toujours la même séquence.

/** Les trois relances, et le nombre de jours après l'envoi du devis où chacune est prévue. */
export const RELANCES = [
  { rang: 1, apresJours: 3 },
  { rang: 2, apresJours: 10 },
  { rang: 3, apresJours: 21 },
] as const;

export type RangDeRelance = (typeof RELANCES)[number]['rang'];

/**
 * Deux relances sont toujours espacées d'au moins ces jours : après une interruption du service,
 * les relances en retard reprennent une à une, sans en sauter ni en envoyer deux à la fois.
 */
export const ECART_MINIMAL_EN_JOURS = 3;

export type FaitDeRelance =
  | { readonly kind: 'devis-envoye'; readonly instant: number }
  | { readonly kind: 'reponse-du-client'; readonly instant: number }
  | { readonly kind: 'relance-faite'; readonly rang: RangDeRelance; readonly instant: number };

export type SequenceDeRelance =
  | { readonly kind: 'sans-envoi' }
  | { readonly kind: 'terminee'; readonly raison: 'reponse-du-client' | 'relances-epuisees' }
  | {
      readonly kind: 'en-cours';
      readonly prochaine: { readonly rang: RangDeRelance; readonly le: Jour };
    };

// Stryker disable next-line EqualityOperator : à jours égaux, l'un ou l'autre est le même jour.
const plusTard = (a: Jour, b: Jour): Jour => (a < b ? b : a);

/**
 * La séquence d'un devis, d'après ses faits. Elle s'arrête à la première réponse du client
 * postérieure à l'envoi ; sinon, la prochaine relance tombe le premier jour ouvré qui suit à la
 * fois son échéance et l'écart minimal depuis la précédente.
 */
export function sequenceDeRelance(
  faits: readonly FaitDeRelance[],
  calendrier: Calendrier,
): SequenceDeRelance {
  // Un devis envoyé deux fois l'a été dès le premier envoi.
  const envois = faits.flatMap(({ kind, instant }) => (kind === 'devis-envoye' ? [instant] : []));
  if (envois.length === 0) return { kind: 'sans-envoi' };
  const envoi = Math.min(...envois);
  if (faits.some(({ kind, instant }) => kind === 'reponse-du-client' && instant > envoi)) {
    return { kind: 'terminee', raison: 'reponse-du-client' };
  }

  let rangFait = 0;
  let derniereRelance: number | null = null;
  for (const fait of faits) {
    if (fait.kind !== 'relance-faite') continue;
    rangFait = Math.max(rangFait, fait.rang);
    derniereRelance = Math.max(derniereRelance ?? fait.instant, fait.instant);
  }
  const suivante = RELANCES.find(({ rang }) => rang > rangFait);
  if (suivante === undefined) return { kind: 'terminee', raison: 'relances-epuisees' };

  const echeance = ajouterJours(jourDans(calendrier.fuseau, envoi), suivante.apresJours);
  const auPlusTot =
    derniereRelance === null
      ? echeance
      : plusTard(
          echeance,
          ajouterJours(jourDans(calendrier.fuseau, derniereRelance), ECART_MINIMAL_EN_JOURS),
        );
  return {
    kind: 'en-cours',
    prochaine: { rang: suivante.rang, le: premierJourOuvre(auPlusTot, calendrier) },
  };
}

/** Le rang de la relance à faire aujourd'hui, ou null : rien n'est dû, ou la séquence est finie. */
export const relanceDue = (sequence: SequenceDeRelance, aujourdhui: Jour): RangDeRelance | null =>
  sequence.kind === 'en-cours' && sequence.prochaine.le <= aujourdhui
    ? sequence.prochaine.rang
    : null;

/** Heures où une relance peut être envoyée au client, dans le fuseau de l'entreprise. */
export const HEURES_D_ENVOI = { de: 9, a: 18 } as const;

/**
 * Une relance envoyée au client ne part qu'un jour ouvré, de 9 h à 18 h : jamais la nuit, ni un
 * dimanche de rattrapage. Un brouillon, relu avant d'être envoyé, peut être déposé à toute heure.
 */
export function envoiPossible(instant: number, calendrier: Calendrier): boolean {
  const heure = heureDans(calendrier.fuseau, instant);
  return (
    estOuvre(jourDans(calendrier.fuseau, instant), calendrier) &&
    heure >= HEURES_D_ENVOI.de &&
    heure < HEURES_D_ENVOI.a
  );
}
