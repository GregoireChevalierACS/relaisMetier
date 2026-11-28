import type { Calendrier } from '@relaismetier/domain';
import { z } from 'zod';

import { ConfigurationInvalide } from './configuration.js';

/** Fuseau de l'entreprise et fermetures déclarées : ce qui décale les relances, versionné. */
export const FICHIER_DU_CALENDRIER_PAR_DEFAUT = 'config/calendrier.json';

const fuseauConnu = (fuseau: string): boolean => {
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: fuseau });
    return true;
  } catch {
    return false;
  }
};

/** Une date réelle au format AAAA-MM-JJ : « 2027-02-30 » est refusé. */
const unJour = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, { error: 'doit être une date AAAA-MM-JJ' })
  .refine(
    (jour) => {
      // Un mois 13 ne se lit pas ; un 30 février se lit, mais devient un 2 mars.
      const instant = Date.parse(`${jour}T00:00:00Z`);
      return Number.isFinite(instant) && new Date(instant).toISOString().startsWith(jour);
    },
    { error: 'n’est pas une date du calendrier' },
  );

const schemaDuCalendrier = z.strictObject({
  fuseau: z.string().refine(fuseauConnu, { error: 'n’est pas un fuseau horaire connu' }),
  absences: z.array(
    z
      .strictObject({
        du: unJour,
        au: unJour,
        /** Pour qui relit le fichier (« congés d'été ») : sans effet sur les relances. */
        motif: z.string().optional(),
      })
      .refine(({ du, au }) => du <= au, { error: 'se termine avant de commencer' }),
  ),
});

/**
 * Lit et vérifie le calendrier : un calendrier faux empêche le service de démarrer, plutôt que de
 * relancer un client pendant les congés.
 */
export function lireLeCalendrier(
  env: Readonly<Record<string, string | undefined>>,
  lireUnFichier: (chemin: string) => string,
): Calendrier {
  const chemin = env['FICHIER_DU_CALENDRIER'] ?? FICHIER_DU_CALENDRIER_PAR_DEFAUT;
  const invalide = (problemes: readonly string[]): ConfigurationInvalide =>
    new ConfigurationInvalide(
      `Calendrier invalide (${chemin}) :\n${problemes.map((p) => `- ${p}`).join('\n')}`,
    );

  let contenu: unknown;
  try {
    contenu = JSON.parse(lireUnFichier(chemin));
  } catch {
    throw invalide(['fichier illisible, ou qui n’est pas du JSON']);
  }
  const lu = schemaDuCalendrier.safeParse(contenu);
  if (!lu.success) {
    throw invalide(lu.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`));
  }
  return {
    fuseau: lu.data.fuseau,
    absences: lu.data.absences.map(({ du, au }) => ({ du, au })),
  };
}
