import { ajouterJours, jourDeLaSemaine, type Jour } from './Calendrier.js';
import { dateEnToutesLettres } from './TexteDeRelance.js';

// Le tableau de bord hebdomadaire (phase 7) : chaque lundi, la direction reçoit les devis envoyés,
// les relances faites et les devis signés de la semaine écoulée, et des semaines d'avant. Tout se
// compte sur des faits datés, dans le fuseau de l'entreprise : rien n'est tenu à jour à part, et
// chaque chiffre se recalcule à la main.

/** Une semaine du lundi au dimanche, bornes comprises. */
export interface Semaine {
  readonly du: Jour;
  readonly au: Jour;
}

/** Les semaines que reprend le classeur : la dernière, et les sept d'avant pour la tendance. */
export const SEMAINES_DU_TABLEAU = 8;

/** Le lundi de la semaine d'un jour (0 pour dimanche : le dimanche clôt la semaine). */
export const lundiDe = (jour: Jour): Jour => ajouterJours(jour, -((jourDeLaSemaine(jour) + 6) % 7));

/** La semaine `decalage` semaines plus tard (plus tôt si négatif). */
const decaler = ({ du }: Semaine, decalage: number): Semaine => {
  const lundi = ajouterJours(du, 7 * decalage);
  return { du: lundi, au: ajouterJours(lundi, 6) };
};

/** La dernière semaine complète avant celle d'`aujourdhui` : un lundi, celle finie la veille. */
export const semaineEcoulee = (aujourdhui: Jour): Semaine =>
  decaler({ du: lundiDe(aujourdhui), au: aujourdhui }, -1);

/**
 * Les `nombre` dernières semaines complètes avant celle d'`aujourdhui`, de la plus ancienne à la
 * plus récente : la dernière est la semaine écoulée.
 */
export function semainesEcoulees(aujourdhui: Jour, nombre: number): Semaine[] {
  const derniere = semaineEcoulee(aujourdhui);
  return Array.from({ length: nombre }, (_, rang) => decaler(derniere, rang - nombre + 1));
}

/** Les jours des faits comptés, dans le fuseau de l'entreprise. */
export interface FaitsDuTableau {
  /** Le premier envoi de chaque devis : un devis renvoyé n'est compté qu'une fois. */
  readonly envois: readonly Jour[];
  /** Chaque relance faite d'un devis, brouillon déposé ou message envoyé. */
  readonly relances: readonly Jour[];
  /** La date de signature de chaque devis signé, lue dans l'export. */
  readonly signatures: readonly Jour[];
}

export interface IndicateursDeLaSemaine {
  readonly semaine: Semaine;
  readonly devisEnvoyes: number;
  readonly relances: number;
  readonly devisSignes: number;
}

const compterDans = ({ du, au }: Semaine, jours: readonly Jour[]): number =>
  jours.filter((jour) => du <= jour && jour <= au).length;

export const indicateursDe = (
  { envois, relances, signatures }: FaitsDuTableau,
  semaine: Semaine,
): IndicateursDeLaSemaine => ({
  semaine,
  devisEnvoyes: compterDans(semaine, envois),
  relances: compterDans(semaine, relances),
  devisSignes: compterDans(semaine, signatures),
});

export const indicateursParSemaine = (
  faits: FaitsDuTableau,
  semaines: readonly Semaine[],
): IndicateursDeLaSemaine[] => semaines.map((semaine) => indicateursDe(faits, semaine));

/** « du 22 février 2027 au 28 février 2027 ». */
export const semaineEnToutesLettres = ({ du, au }: Semaine): string =>
  `du ${dateEnToutesLettres(du)} au ${dateEnToutesLettres(au)}`;

export const objetDuTableauDeBord = (semaine: Semaine): string =>
  `Tableau de bord de la semaine ${semaineEnToutesLettres(semaine)}`;

/** Le message qui accompagne le classeur : les chiffres de la semaine, lisibles sans l'ouvrir. */
export function texteDuTableauDeBord({
  semaine,
  devisEnvoyes,
  relances,
  devisSignes,
}: IndicateursDeLaSemaine): string {
  return [
    'Bonjour,',
    `Voici le tableau de bord de la semaine ${semaineEnToutesLettres(semaine)} :`,
    [
      `- devis envoyés : ${String(devisEnvoyes)}`,
      `- relances faites : ${String(relances)}`,
      `- devis signés : ${String(devisSignes)}`,
    ].join('\n'),
    `Le classeur joint reprend les ${String(SEMAINES_DU_TABLEAU)} dernières semaines.`,
    'Ce message part automatiquement chaque lundi.',
  ].join('\n\n');
}
