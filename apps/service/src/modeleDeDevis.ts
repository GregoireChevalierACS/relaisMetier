import {
  verifierModeleDeLecturePdf,
  type ModeleDeLecturePdf,
  type ProblemeModelePdf,
} from '@findandfill/domain';
import { z } from 'zod';

import { ConfigurationInvalide } from './configuration.js';

/** Modèle de lecture des devis PDF du logiciel de devis (FindAndFill), versionné. */
export const FICHIER_DU_MODELE_DE_DEVIS_PAR_DEFAUT = 'config/modeles/devis.json';

const schemaDuPoint = z.strictObject({
  page: z.number().int().min(1),
  x: z.number(),
  y: z.number(),
});

const schemaDuModele = z.strictObject({
  tolerance: z.number(),
  ancres: z.array(
    z.strictObject({
      id: z.string(),
      texte: z.string(),
      position: schemaDuPoint,
      tolerance: z.number().exactOptional(),
    }),
  ),
  champs: z.record(
    z.string(),
    z.strictObject({
      zone: z.discriminatedUnion('nature', [
        z.strictObject({
          nature: z.literal('rectangle'),
          rectangle: schemaDuPoint.extend({ largeur: z.number(), hauteur: z.number() }),
          ligne: z.number().int().exactOptional(),
        }),
        z.strictObject({ nature: z.literal('apres-ancre'), ancre: z.string() }),
      ]),
      type: z.enum(['texte', 'montant', 'date', 'entier']),
    }),
  ),
});

function decrire(probleme: ProblemeModelePdf): string {
  switch (probleme.nature) {
    case 'aucun-champ':
      return 'ne lit aucun champ';
    case 'tolerance-invalide':
      return 'ancre' in probleme
        ? `ancre « ${probleme.ancre} » : tolérance invalide`
        : 'tolérance invalide';
    case 'ancre-en-double':
      return `ancre « ${probleme.ancre} » en double`;
    case 'ancre-vide':
      return `ancre « ${probleme.ancre} » sans texte`;
    case 'ancre-inconnue':
      return `champ « ${probleme.champ} » : ancre « ${probleme.ancre} » inconnue`;
    case 'rectangle-invalide':
      return `champ « ${probleme.champ} » : rectangle invalide`;
  }
}

/**
 * Lit et vérifie le modèle de lecture des devis : un modèle faux empêche le service de démarrer,
 * plutôt que de refuser chaque devis ou, pire, d'en lire un de travers.
 */
export function lireLeModeleDeDevis(
  env: Readonly<Record<string, string | undefined>>,
  lireUnFichier: (chemin: string) => string,
): ModeleDeLecturePdf {
  const chemin = env['FICHIER_DU_MODELE_DE_DEVIS'] ?? FICHIER_DU_MODELE_DE_DEVIS_PAR_DEFAUT;
  const invalide = (problemes: readonly string[]): ConfigurationInvalide =>
    new ConfigurationInvalide(
      `Modèle de lecture des devis invalide (${chemin}) :\n${problemes.map((p) => `- ${p}`).join('\n')}`,
    );

  let contenu: unknown;
  try {
    contenu = JSON.parse(lireUnFichier(chemin));
  } catch {
    throw invalide(['fichier illisible, ou qui n’est pas du JSON']);
  }
  const lu = schemaDuModele.safeParse(contenu);
  if (!lu.success) {
    throw invalide(lu.error.issues.map(({ path, message }) => `${path.join('.')} : ${message}`));
  }
  const problemes = verifierModeleDeLecturePdf(lu.data);
  if (problemes.length > 0) throw invalide(problemes.map(decrire));
  return lu.data;
}
