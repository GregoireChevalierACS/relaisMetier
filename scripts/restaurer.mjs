// Restaure une sauvegarde faite par pnpm sauvegarder (ADR 0014) : les bases de n8n et du service
// sont REMPLACÉES par celles de la sauvegarde. Le .env doit être celui du serveur sauvegardé (même
// N8N_ENCRYPTION_KEY), sinon n8n ne peut plus lire ses identifiants.
//
// Usage : pnpm restaurer <dossier de la sauvegarde> --remplacer
//   --remplacer : obligatoire, pour confirmer que les données actuelles seront perdues

import { parseArgs } from 'node:util';

import { restaurer } from './sauvegarde.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { remplacer: { type: 'boolean', default: false } },
});
if (positionals.length !== 1 || !values.remplacer) {
  console.error('Usage : pnpm restaurer <dossier de la sauvegarde> --remplacer');
  console.error('Les bases actuelles de n8n et du service seront remplacées.');
  process.exit(1);
}

try {
  const differences = restaurer(positionals[0]);
  for (const difference of differences) console.warn(`⚠ Image différente : ${difference}.`);
  console.log('✔ Bases restaurées : chaque table a retrouvé son nombre de lignes.');
  console.log(
    'n8n et le service ont été relancés s’ils tournaient. Sinon : docker compose up -d --build --wait',
  );
} catch (erreur) {
  console.error(`✖ Restauration impossible : ${erreur.message}`);
  process.exit(1);
}
