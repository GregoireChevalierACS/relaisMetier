// Le calendrier de l'entreprise : les jours où une relance peut partir. Un jour est une date
// calendaire ISO (« 2027-02-09 ») dans le fuseau de l'entreprise : deux jours se comparent donc
// comme deux chaînes, dans l'ordre du temps.

/** Date calendaire ISO 8601, « aaaa-mm-jj ». */
export type Jour = string;

/** Fermeture déclarée de l'entreprise (congés, formation), bornes comprises. */
export interface Absence {
  readonly du: Jour;
  readonly au: Jour;
}

export interface Calendrier {
  /** Fuseau IANA de l'entreprise, par exemple « Europe/Paris ». */
  readonly fuseau: string;
  readonly absences: readonly Absence[];
}

const UN_JOUR_EN_MILLISECONDES = 86_400_000;

const versMillisecondes = (jour: Jour): number => Date.parse(`${jour}T00:00:00Z`);

/**
 * Le jour d'un instant dans un fuseau : un devis envoyé le 9 février à 23 h 30 UTC l'a été le 10
 * à Paris. Le format suédois est celui de l'ISO 8601.
 */
export const jourDans = (fuseau: string, instant: number): Jour =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: fuseau }).format(instant);

/** L'heure d'un instant dans un fuseau, de 0 à 23 : 8 h 30 UTC en hiver est 9 h à Paris. */
export const heureDans = (fuseau: string, instant: number): number =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: fuseau,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(instant),
  );

// Créer un formateur coûte cher : celui des calculs de dates, très fréquents, est créé une fois.
// Stryker disable next-line ObjectLiteral : sans fuseau, il prendrait celui de la machine, où
// minuit UTC tombe le même jour à Paris comme en CI, mais pas à l'ouest de Greenwich.
const EN_UTC = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC' });

const depuisMillisecondes = (millisecondes: number): Jour => EN_UTC.format(millisecondes);

export const ajouterJours = (jour: Jour, jours: number): Jour =>
  depuisMillisecondes(versMillisecondes(jour) + jours * UN_JOUR_EN_MILLISECONDES);

/** Dimanche de Pâques du calendrier grégorien (algorithme de Meeus, Jones et Butcher). */
export function dimancheDePaques(annee: number): Jour {
  const a = annee % 19;
  const b = Math.floor(annee / 100);
  const c = annee % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return depuisMillisecondes(Date.UTC(annee, Math.floor(n / 31) - 1, (n % 31) + 1));
}

/** Les onze jours fériés nationaux de l'année (hors jours propres à l'Alsace-Moselle). */
export function joursFeries(annee: number): readonly Jour[] {
  const paques = dimancheDePaques(annee);
  const le = (mois: number, jour: number): Jour =>
    depuisMillisecondes(Date.UTC(annee, mois - 1, jour));
  return [
    le(1, 1),
    ajouterJours(paques, 1), // lundi de Pâques
    le(5, 1),
    le(5, 8),
    ajouterJours(paques, 39), // Ascension
    ajouterJours(paques, 50), // lundi de Pentecôte
    le(7, 14),
    le(8, 15),
    le(11, 1),
    le(11, 11),
    le(12, 25),
  ];
}

const SAMEDI = 6;
const DIMANCHE = 0;
/** Le 1er janvier 1970, origine des instants, était un jeudi. */
const JEUDI = 4;

/** 0 pour dimanche, 6 pour samedi, comme Date.prototype.getUTCDay. */
export const jourDeLaSemaine = (jour: Jour): number => {
  const joursDepuis1970 = Math.floor(versMillisecondes(jour) / UN_JOUR_EN_MILLISECONDES);
  return (((joursDepuis1970 + JEUDI) % 7) + 7) % 7;
};

/** Un jour ouvré : ni samedi, ni dimanche, ni férié, ni pendant une absence déclarée. */
export function estOuvre(jour: Jour, { absences }: Calendrier): boolean {
  const semaine = jourDeLaSemaine(jour);
  return (
    semaine !== SAMEDI &&
    semaine !== DIMANCHE &&
    !joursFeries(Number(jour.slice(0, 4))).includes(jour) &&
    !absences.some(({ du, au }) => du <= jour && jour <= au)
  );
}

/** Le jour même s'il est ouvré, sinon le premier jour ouvré qui le suit. */
export function premierJourOuvre(jour: Jour, calendrier: Calendrier): Jour {
  let candidat = jour;
  while (!estOuvre(candidat, calendrier)) candidat = ajouterJours(candidat, 1);
  return candidat;
}
