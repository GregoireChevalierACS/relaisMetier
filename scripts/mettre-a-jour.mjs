// Met la pile à jour vers une autre version du dépôt (ADR 0015) : sauvegarde, bascule de la copie
// de travail, reconstruction, bonne santé de chaque conteneur, import des workflows. Au premier
// échec, revient seule au commit et aux bases d'avant.
//
// Usage : pnpm mettre-a-jour [--vers origin/main] [--dossier sauvegardes] [--garder 14]
//   --vers    : le commit, la branche ou l'étiquette visée (origin/main par défaut, après git fetch)
//   --dossier : où ranger la sauvegarde d'avant la mise à jour (sauvegardes/ par défaut)
//   --garder  : combien de sauvegardes garder dans ce dossier (14 par défaut)

import { parseArgs } from 'node:util';

import { git } from './git.mjs';
import { mettreAJour } from './mise-a-jour.mjs';

const { values } = parseArgs({
  options: {
    vers: { type: 'string', default: 'origin/main' },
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
  git(['fetch', '--quiet', '--tags', 'origin']);
  const resultat = mettreAJour({ vers: values.vers, dossier: values.dossier, garder });
  const court = (commit) => commit.slice(0, 7);
  if (resultat.statut === 'deja-a-jour') {
    console.log(`✔ Déjà à jour (${court(resultat.cible)}).`);
  } else if (resultat.statut === 'mise-a-jour') {
    console.log(
      `✔ Pile mise à jour : ${court(resultat.avant)} → ${court(resultat.cible)}. Sauvegarde d'avant : ${resultat.sauvegarde}`,
    );
    console.log(`  Pour y revenir : pnpm revenir ${resultat.sauvegarde} --remplacer`);
  } else {
    console.error(
      `✖ Mise à jour vers ${court(resultat.cible)} abandonnée (${resultat.erreur.message}).`,
    );
    console.error(`  Pile revenue à ${court(resultat.avant)}, avec les bases d'avant.`);
    process.exitCode = 1;
  }
} catch (erreur) {
  console.error(`✖ ${erreur.message}`);
  process.exit(1);
}
