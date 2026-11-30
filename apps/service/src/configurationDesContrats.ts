import type { EmpreinteSource } from '@findandfill/domain';
import { COLONNES_DES_CONTRATS } from '@relaismetier/application';
import { z } from 'zod';

import { ConfigurationInvalide } from './configuration.js';

/** L'export des contrats d'entretien : son onglet et ses en-têtes (phase 7). */
export const FICHIER_DES_CONTRATS_PAR_DEFAUT = 'config/contrats.json';

const schemaDesContrats = z.strictObject({
  export: z.strictObject({
    onglet: z.string().min(1, { error: 'est obligatoire' }),
    entetes: z.array(z.string()).min(1, { error: 'doit nommer au moins une colonne' }),
  }),
});

const invalide = (fichier: string, problemes: readonly string[]): ConfigurationInvalide =>
  new ConfigurationInvalide(
    `Configuration des contrats invalide (${fichier}) :\n${problemes.map((p) => `- ${p}`).join('\n')}`,
  );

/**
 * Lit et vérifie la structure de l'export des contrats : une configuration fausse empêche le
 * service de démarrer, plutôt que de refuser chaque export. Elle doit nommer toutes les colonnes
 * que le service lit.
 */
export function lireLaConfigurationDesContrats(
  env: Readonly<Record<string, string | undefined>>,
  lireUnTexte: (chemin: string) => string,
): EmpreinteSource {
  const chemin = env['FICHIER_DES_CONTRATS'] ?? FICHIER_DES_CONTRATS_PAR_DEFAUT;
  let contenu: unknown;
  try {
    contenu = JSON.parse(lireUnTexte(chemin));
  } catch {
    throw invalide(chemin, ['fichier illisible, ou qui n’est pas du JSON']);
  }
  const lu = schemaDesContrats.safeParse(contenu);
  if (!lu.success) {
    throw invalide(
      chemin,
      lu.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`),
    );
  }
  const { entetes } = lu.data.export;
  const manquantes = COLONNES_DES_CONTRATS.filter((colonne) => !entetes.includes(colonne));
  if (manquantes.length > 0) {
    throw invalide(chemin, [
      `export.entetes doit nommer les colonnes ${manquantes.map((c) => `« ${c} »`).join(', ')}`,
    ]);
  }
  return lu.data.export;
}
