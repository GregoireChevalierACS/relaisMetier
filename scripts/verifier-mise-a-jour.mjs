// Essai de mise à jour et de retour arrière (ADR 0015), en local comme en CI. Deux versions sont
// fabriquées par-dessus le commit en place, sans toucher aux branches :
// - la même, sous un autre commit : la mise à jour doit réussir ;
// - une où le service n'est jamais en bonne santé : la mise à jour doit revenir seule en arrière.
// On vérifie le commit en place après chacune, la bonne santé de n8n et du service, et les bases
// (le retour arrière vérifie lui-même que chaque table a retrouvé son nombre de lignes).
//
// La copie de travail est remise à la fin sur sa branche (ou son commit). Les fichiers modifiés sur
// place suivent les bascules, sauf compose.yaml, qui doit être intact.
//
// Usage : pnpm mise-a-jour:verifier

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { dockerCompose } from './docker-compose.mjs';
import { git } from './git.mjs';
import { mettreAJour } from './mise-a-jour.mjs';

const SANTE_DU_SERVICE = 'r.ok ? 0 : 1';
const IDENTITE = {
  GIT_AUTHOR_NAME: 'Essai de mise à jour',
  GIT_AUTHOR_EMAIL: 'essai@relaismetier.invalid',
  GIT_COMMITTER_NAME: 'Essai de mise à jour',
  GIT_COMMITTER_EMAIL: 'essai@relaismetier.invalid',
};

if (git(['status', '--porcelain', '--', 'compose.yaml']) !== '') {
  console.error('✖ compose.yaml est modifié sur place : la version cassée de l’essai en part.');
  process.exit(1);
}

let branche;
try {
  branche = git(['symbolic-ref', '--quiet', '--short', 'HEAD']);
} catch {
  branche = undefined;
}
const depart = git(['rev-parse', 'HEAD']);
const dossier = mkdtempSync(join(tmpdir(), 'relaismetier-mise-a-jour-'));

/** n8n et le service sont-ils en marche et en bonne santé ? */
function pileEnBonneSante() {
  const { sortie } = dockerCompose(['ps', '--format', 'json', 'n8n', 'service'], {
    capturer: true,
  });
  const conteneurs = sortie
    .split('\n')
    .filter(Boolean)
    .map((ligne) => JSON.parse(ligne));
  return conteneurs.length === 2 && conteneurs.every(({ Health }) => Health === 'healthy');
}

let echec;
try {
  dockerCompose(['up', '--detach', '--wait']);

  // Même contenu, autre commit : une mise à jour qui ne change rien, et doit donc réussir.
  const identique = git(
    ['commit-tree', `${depart}^{tree}`, '-p', depart, '-m', 'Essai : même version'],
    {
      env: IDENTITE,
    },
  );
  // Le service répond, mais son contrôle de santé échoue toujours : la pile ne démarre jamais.
  const compose = git(['show', `${depart}:compose.yaml`]);
  if (!compose.includes(SANTE_DU_SERVICE)) {
    throw new Error(
      `contrôle de santé du service introuvable dans compose.yaml (${SANTE_DU_SERVICE})`,
    );
  }
  const blob = git(['hash-object', '-w', '--stdin'], {
    entree: `${compose.replace(SANTE_DU_SERVICE, '1')}\n`,
  });
  const index = { ...IDENTITE, GIT_INDEX_FILE: join(dossier, 'index') };
  git(['read-tree', identique], { env: index });
  git(['update-index', '--cacheinfo', `100644,${blob},compose.yaml`], { env: index });
  const arbre = git(['write-tree'], { env: index });
  const casse = git(['commit-tree', arbre, '-p', identique, '-m', 'Essai : service malade'], {
    env: IDENTITE,
  });

  const reussie = mettreAJour({ vers: identique, dossier, garder: 5, copiePropre: false });
  if (reussie.statut !== 'mise-a-jour' || git(['rev-parse', 'HEAD']) !== identique) {
    throw new Error(`la mise à jour sans changement aurait dû réussir : ${reussie.statut}`);
  }
  if (!pileEnBonneSante()) throw new Error('n8n ou le service malade après la mise à jour');
  console.log(
    '✔ Mise à jour réussie : sauvegarde, bascule, pile en bonne santé, workflows importés.',
  );

  const ratee = mettreAJour({ vers: casse, dossier, garder: 5, copiePropre: false });
  if (ratee.statut !== 'revenue') {
    throw new Error(`la mise à jour cassée aurait dû revenir en arrière : ${ratee.statut}`);
  }
  if (git(['rev-parse', 'HEAD']) !== identique) {
    throw new Error('le retour arrière aurait dû remettre le commit d’avant');
  }
  if (!pileEnBonneSante()) throw new Error('n8n ou le service malade après le retour arrière');
  console.log(
    '✔ Mise à jour cassée abandonnée : commit et bases d’avant remis, pile en bonne santé.',
  );
} catch (erreur) {
  echec = erreur;
} finally {
  git(['switch', ...(branche === undefined ? ['--detach', depart] : [branche])]);
  git(['submodule', 'update', '--init', '--recursive']);
  rmSync(dossier, { recursive: true, force: true });
}
if (echec !== undefined) {
  console.error(`✖ ${echec.message}`);
  process.exit(1);
}
