import { ajouterJours, JOUR_DE_REFERENCE } from './dates.js';

// Le tableau de bord hebdomadaire (phase 7) : le jour de référence du jeu est un lundi, celui où
// part le tableau de la semaine du 22 au 28 février, avec les sept semaines d'avant. Chaque chiffre
// se compte à la main sur les faits du manifeste : envois, relances, signatures.

export interface SemaineDuTableau {
  readonly du: string;
  readonly au: string;
  readonly devisEnvoyes: number;
  readonly relances: number;
  readonly devisSignes: number;
}

export interface TableauDeBordAttendu {
  /** Le lundi où le tableau part : le jour de référence du jeu. */
  readonly envoyeLe: string;
  /** Les huit semaines du classeur, de la plus ancienne à la semaine écoulée. */
  readonly semaines: readonly SemaineDuTableau[];
}

const SEMAINES = 8;

/** Les jours (à Paris) de chaque fait, comptés dans leur semaine, du lundi au dimanche. */
export function tableauDeBordAttendu(faits: {
  readonly envois: readonly string[];
  readonly relances: readonly string[];
  readonly signatures: readonly string[];
}): TableauDeBordAttendu {
  return {
    envoyeLe: JOUR_DE_REFERENCE,
    semaines: Array.from({ length: SEMAINES }, (_, rang) => {
      const du = ajouterJours(JOUR_DE_REFERENCE, -7 * (SEMAINES - rang));
      const au = ajouterJours(du, 6);
      const compter = (jours: readonly string[]) =>
        jours.filter((jour) => du <= jour && jour <= au).length;
      return {
        du,
        au,
        devisEnvoyes: compter(faits.envois),
        relances: compter(faits.relances),
        devisSignes: compter(faits.signatures),
      };
    }),
  };
}
