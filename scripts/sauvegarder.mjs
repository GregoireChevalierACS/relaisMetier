// Sauvegarde les bases de n8n et du service, et les workflows (ADR 0014). Lancée chaque nuit par
// le cron du serveur (voir le README).
//
// Usage : pnpm sauvegarder [--dossier sauvegardes] [--garder 14]
//   --dossier : où ranger les sauvegardes, relatif au dépôt (sauvegardes/ par défaut, ignoré de git)
//   --garder  : combien de sauvegardes garder, les plus récentes (14 par défaut)

import { parseArgs } from 'node:util';

import { sauvegarder } from './sauvegarde.mjs';

const { values } = parseArgs({
  options: {
    dossier: { type: 'string', default: 'sauvegardes' },
    garder: { type: 'string', default: '14' },
  },
});
const garder = Number(values.garder);
if (!Number.isInteger(garder) || garder < 1) {
  console.error('✖ --garder attend un nombre entier, au moins 1.');
  process.exit(1);
}

try {
  const dossier = sauvegarder({ dossier: values.dossier, garder });
  console.log(`✔ Sauvegarde écrite dans ${dossier}.`);
} catch (erreur) {
  console.error(`✖ Sauvegarde impossible : ${erreur.message}`);
  process.exit(1);
}
