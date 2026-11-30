import { jourDans, type Jour } from './Calendrier.js';
import { dateEnToutesLettres } from './TexteDeRelance.js';

// Les rappels d'entretien et les confirmations de rendez-vous (phase 7) : l'export des contrats
// d'entretien, transféré chaque mois à l'adresse dédiée, donne en brouillon un rappel pour chaque
// échéance proche sans rendez-vous, et une confirmation pour chaque rendez-vous à venir. Les
// textes sont écrits d'avance, sans modèle de langage. Chaque courrier a une clé, déduite des
// données : un export transféré deux fois, ou celui du mois suivant, ne le refait pas.

export interface RendezVous {
  readonly jour: Jour;
  /** « 14:30 ». */
  readonly heure: string;
}

/** Une ligne de l'export des contrats, lue et vérifiée. */
export interface ContratLu {
  readonly numero: string;
  /** Le client tel que l'export l'écrit (« Mme Claire Martin ») : le nom du destinataire. */
  readonly client: string;
  readonly courriel: string;
  readonly equipement: string;
  readonly derniereVisite: Jour;
  readonly rendezVous: RendezVous | null;
}

export type CourrierDuContrat =
  | { readonly kind: 'rappel'; readonly contrat: ContratLu; readonly echeance: Jour }
  | { readonly kind: 'confirmation'; readonly contrat: ContratLu; readonly rendezVous: RendezVous };

/** La date anniversaire de la dernière visite ; le lendemain d'un 29 février n'en a pas. */
export function echeanceDuContrat(derniereVisite: Jour): Jour {
  const annee = String(Number(derniereVisite.slice(0, 4)) + 1);
  const moisEtJour = derniereVisite.slice(4);
  return `${annee}${moisEtJour === '-02-29' ? '-02-28' : moisEtJour}`;
}

/** « 2027-12 » → « 2028-01 ». */
export function moisSuivant(mois: string): string {
  const [annee, numero] = [Number(mois.slice(0, 4)), Number(mois.slice(5, 7))];
  return numero === 12
    ? `${String(annee + 1)}-01`
    : `${String(annee)}-${String(numero + 1).padStart(2, '0')}`;
}

/**
 * Les courriers qu'un contrat appelle `aujourdhui`. Un rappel si son échéance tombe ce mois-ci ou
 * le suivant, et qu'aucun rendez-vous n'est pris depuis la dernière visite : l'export de chaque
 * mois couvre ainsi deux mois, et un export manqué ne fait perdre aucun rappel. Une confirmation
 * pour un rendez-vous à venir ; celui du jour même est trop tard pour être confirmé.
 */
export function courriersDuContrat(contrat: ContratLu, aujourdhui: Jour): CourrierDuContrat[] {
  const { derniereVisite, rendezVous } = contrat;
  const echeance = echeanceDuContrat(derniereVisite);
  const mois = aujourdhui.slice(0, 7);
  const proche = [mois, moisSuivant(mois)].includes(echeance.slice(0, 7));
  const pris = rendezVous !== null && rendezVous.jour > derniereVisite;
  return [
    ...(proche && !pris ? [{ kind: 'rappel' as const, contrat, echeance }] : []),
    ...(rendezVous !== null && rendezVous.jour > aujourdhui
      ? [{ kind: 'confirmation' as const, contrat, rendezVous }]
      : []),
  ];
}

/**
 * Ce qui fait un courrier unique : un rappel par échéance, une confirmation par rendez-vous. Un
 * rendez-vous déplacé en appelle une nouvelle.
 */
export const cleDuCourrier = (courrier: CourrierDuContrat): string =>
  courrier.kind === 'rappel'
    ? `rappel:${courrier.contrat.numero}:${courrier.echeance}`
    : `confirmation:${courrier.contrat.numero}:${courrier.rendezVous.jour}T${courrier.rendezVous.heure}`;

/** « 2027-03-02 », « 02/03/2027 » ou « 2/3/2027 » → « 2027-03-02 » ; null si ce n'est pas un jour. */
export function lireUnJour(texte: string): Jour | null {
  const lu = texte.trim().replace(
    // Stryker disable next-line Regex : équivalent, le format ISO exigé ensuite refuse tout texte
    // autour de la date.
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u,
    (_date, jour: string, mois: string, annee: string) =>
      `${annee}-${mois.padStart(2, '0')}-${jour.padStart(2, '0')}`,
  );
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(lu)) return null;
  const instant = Date.UTC(Number(lu.slice(0, 4)), Number(lu.slice(5, 7)) - 1, Number(lu.slice(8)));
  // Un 31 avril retombe le 1er mai : il n'existe pas.
  return jourDans('UTC', instant) === lu ? lu : null;
}

/** « 14:30 », « 14h30 », « 9 h » → « 14:30 », « 09:00 » ; null si ce n'est pas une heure. */
export function lireUneHeure(texte: string): string | null {
  // Un espace au plus autour du « h » : pas de répétition ambiguë, donc pas de retour arrière.
  const lu = /^(\d{1,2}) ?[h:] ?(\d{2})?$/iu.exec(texte.trim());
  if (lu === null) return null;
  const [heures, minutes] = [Number(lu[1]), Number(lu[2] ?? 0)];
  if (heures > 23 || minutes > 59) return null;
  return `${String(heures).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

const JOUR_DE_LA_SEMAINE = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' });

/** « 14:30 » → « 14 h 30 » ; « 09:00 » → « 9 h ». */
export function heureEnToutesLettres(heure: string): string {
  const minutes = heure.slice(3, 5);
  return `${String(Number(heure.slice(0, 2)))} h${minutes === '00' ? '' : ` ${minutes}`}`;
}

/** « mardi 2 mars 2027 à 10 h ». */
export const rendezVousEnToutesLettres = ({ jour, heure }: RendezVous): string =>
  `${JOUR_DE_LA_SEMAINE.format(Date.parse(`${jour}T00:00:00Z`))} ${dateEnToutesLettres(jour)} à ${heureEnToutesLettres(heure)}`;

/** « Chaudière gaz » → « chaudière gaz », au milieu d'une phrase. */
const enMinuscule = (texte: string): string =>
  `${texte.charAt(0).toLocaleLowerCase('fr-FR')}${texte.slice(1)}`;

export const objetDuCourrier = (courrier: CourrierDuContrat): string =>
  courrier.kind === 'rappel'
    ? `Entretien annuel de votre ${enMinuscule(courrier.contrat.equipement)}`
    : `Confirmation de votre rendez-vous du ${rendezVousEnToutesLettres(courrier.rendezVous)}`;

/** Le corps du courrier : il ne dit rien que l'export ne dise déjà. */
export function texteDuCourrier(courrier: CourrierDuContrat, aujourdhui: Jour): string {
  const { numero, equipement } = courrier.contrat;
  const entretien = `entretien annuel de votre ${enMinuscule(equipement)}`;
  let paragraphes: readonly string[];
  if (courrier.kind === 'rappel') {
    const le = dateEnToutesLettres(courrier.echeance);
    paragraphes = [
      courrier.echeance < aujourdhui
        ? `Sauf erreur de notre part, l’${entretien} était dû le ${le} (contrat ${numero}).`
        : `L’${entretien} est à prévoir pour le ${le} (contrat ${numero}).`,
      'Pour convenir d’un rendez-vous, répondez simplement à ce message en nous indiquant vos disponibilités.',
    ];
  } else {
    paragraphes = [
      `Nous vous confirmons notre rendez-vous du ${rendezVousEnToutesLettres(courrier.rendezVous)}, pour l’${entretien} (contrat ${numero}).`,
      'Si ce créneau ne vous convient plus, répondez à ce message : nous vous en proposerons un autre.',
    ];
  }
  return ['Bonjour,', ...paragraphes, 'Cordialement,'].join('\n\n');
}

export type RefusDesContrats =
  | { readonly kind: 'expediteur-non-autorise'; readonly adresse: string }
  | { readonly kind: 'aucun-classeur' }
  | { readonly kind: 'plusieurs-classeurs'; readonly fichiers: readonly string[] }
  | { readonly kind: 'classeur-illisible'; readonly fichier: string }
  | {
      readonly kind: 'export-modifie';
      readonly fichier: string;
      readonly details: readonly string[];
    }
  | { readonly kind: 'aucun-contrat'; readonly fichier: string };

const AUCUN_RAPPEL = 'Aucun rappel ni confirmation n’a été préparé.';

export function messageDuRefusDesContrats(refus: RefusDesContrats): string {
  switch (refus.kind) {
    case 'expediteur-non-autorise':
      return `Export transféré par ${refus.adresse}, qui n’est pas autorisé à faire préparer des rappels. ${AUCUN_RAPPEL}`;
    case 'aucun-classeur':
      return `Aucun classeur Excel joint : transférez l’export des contrats d’entretien, en .xlsx. ${AUCUN_RAPPEL}`;
    case 'plusieurs-classeurs':
      return `Plusieurs classeurs joints (${refus.fichiers.map((f) => `« ${f} »`).join(', ')}) : transférez l’export seul. ${AUCUN_RAPPEL}`;
    case 'classeur-illisible':
      return `« ${refus.fichier} » n’a pas pu être lu : le fichier est abîmé, ou n’est pas un classeur Excel. ${AUCUN_RAPPEL}`;
    case 'export-modifie':
      return `« ${refus.fichier} » n’a pas la structure de l’export des contrats (${refus.details.join(' ; ')}). Le logiciel a peut-être changé son export : faites mettre à jour config/contrats.json. ${AUCUN_RAPPEL}`;
    case 'aucun-contrat':
      return `« ${refus.fichier} » ne contient aucun contrat. ${AUCUN_RAPPEL}`;
  }
}

/** Une ligne de l'export qui ne peut pas être lue avec certitude, et pourquoi. */
export interface ContratRefuse {
  /** Le numéro du contrat, ou la ligne du classeur s'il n'en a pas. */
  readonly contrat: string;
  readonly raisons: readonly string[];
}

/** Les contrats refusés d'un export dont les autres courriers ont, eux, été préparés. */
export function messageDesContratsRefuses(
  refuses: readonly ContratRefuse[],
  prepares: number,
): string {
  const faits =
    prepares === 0
      ? 'Aucun courrier n’a été préparé.'
      : `${String(prepares)} rappel(s) ou confirmation(s) préparé(s), en brouillon.`;
  const details = refuses.map(({ contrat, raisons }) => `${contrat} : ${raisons.join(', ')}`);
  return `${faits} Contrats illisibles, à traiter à la main : ${details.join(' ; ')}.`;
}
