// Revient à la version d'une sauvegarde (ADR 0015) : son commit du dépôt, puis ses bases. Pour
// défaire une mise à jour réussie dont un défaut apparaît plus tard. Les données écrites depuis la
// sauvegarde (relevés, brouillons, exécutions de n8n) sont PERDUES.
//
// Usage : pnpm revenir <dossier de la sauvegarde> --remplacer

import { parseArgs } from 'node:util';

import { revenir } from './mise-a-jour.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { remplacer: { type: 'boolean', default: false } },
});
if (positionals.length !== 1 || !values.remplacer) {
  console.error('Usage : pnpm revenir <dossier de la sauvegarde> --remplacer');
  console.error('Le code et les bases reviennent à ceux de la sauvegarde ; le reste est perdu.');
  process.exit(1);
}

try {
  const commit = revenir(positionals[0]);
  console.log(`✔ Pile revenue à ${commit.slice(0, 7)}, avec les bases de la sauvegarde.`);
} catch (erreur) {
  console.error(`✖ Retour arrière impossible : ${erreur.message}`);
  process.exit(1);
}
