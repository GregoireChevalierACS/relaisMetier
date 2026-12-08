// Mise à jour de la pile et retour arrière (ADR 0015), partagés par pnpm mettre-a-jour,
// pnpm revenir et pnpm mise-a-jour:verifier.
//
// Une version de la pile, c'est un commit du dépôt : il fixe l'image de n8n (compose.yaml), le code
// du service et les workflows. Mettre à jour, c'est passer à un autre commit. Mais n8n et le service
// font migrer leurs bases dans un seul sens : revenir au code d'avant demande aussi les bases
// d'avant. D'où une sauvegarde juste avant chaque mise à jour, qui note son commit.

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { dockerCompose, racine } from './docker-compose.mjs';
import { git } from './git.mjs';
import { lireLaSauvegarde, restaurer, sauvegarder } from './sauvegarde.mjs';

function compose(args) {
  const { code } = dockerCompose(args, { tolererLEchec: true });
  if (code !== 0) throw new Error(`docker compose ${args.join(' ')} a échoué`);
}

/** Le script d'import du commit en place : les workflows de la nouvelle version. */
function importerLesWorkflows() {
  const { status } = spawnSync(process.execPath, [join(racine, 'scripts', 'n8n-importer.mjs')], {
    cwd: racine,
    stdio: 'inherit',
  });
  if (status !== 0) throw new Error("l'import des workflows a échoué");
}

/** Place la copie de travail sur ce commit, sous-modules compris. */
function basculer(commit) {
  git(['switch', '--detach', commit]);
  git(['submodule', 'update', '--init', '--recursive']);
}

/** Vrai si des fichiers suivis par git ont été modifiés sur place. */
export const copieModifiee = () => git(['status', '--porcelain', '--untracked-files=no']) !== '';

/**
 * Revient au commit et aux bases d'une sauvegarde : le code d'abord (image du service reconstruite),
 * puis les bases, puis toute la pile. Les données écrites depuis la sauvegarde sont perdues.
 */
export function revenir(sauvegarde) {
  const { manifeste } = lireLaSauvegarde(sauvegarde);
  const commit = manifeste.depot?.commit;
  if (typeof commit !== 'string') {
    throw new Error(
      'cette sauvegarde ne note pas de commit : pnpm restaurer, puis git switch à la main',
    );
  }
  basculer(commit);
  compose(['build']);
  restaurer(sauvegarde);
  compose(['up', '--detach', '--wait']);
  return commit;
}

/**
 * Met la pile à jour vers `vers` (un commit, une branche, une étiquette) : sauvegarde, bascule,
 * reconstruction, attente de la bonne santé de chaque conteneur, import des workflows. Au premier
 * échec, revient seule au commit et aux bases d'avant.
 *
 * Renvoie le statut : « deja-a-jour », « mise-a-jour » ou « revenue » (avec l'erreur).
 */
export function mettreAJour({ vers, dossier, garder, copiePropre = true }) {
  if (copiePropre && copieModifiee()) {
    throw new Error(
      'des fichiers suivis ont été modifiés sur place (git status) : à annuler ou à committer avant',
    );
  }
  const avant = git(['rev-parse', 'HEAD']);
  const cible = git(['rev-parse', '--verify', `${vers}^{commit}`]);
  if (cible === avant) return { statut: 'deja-a-jour', avant, cible };

  const sauvegarde = sauvegarder({ dossier, garder });
  try {
    basculer(cible);
    // Sans les conteneurs d'un service retiré entre-temps (n8n-init, ADR 0016).
    compose(['up', '--detach', '--build', '--wait', '--remove-orphans']);
    importerLesWorkflows();
    return { statut: 'mise-a-jour', avant, cible, sauvegarde };
  } catch (erreur) {
    console.error(
      `✖ Mise à jour échouée : ${erreur.message}. Retour arrière vers ${avant.slice(0, 7)}…`,
    );
    try {
      revenir(sauvegarde);
    } catch (erreurDuRetour) {
      throw new Error(
        `retour arrière impossible (${erreurDuRetour.message}). La sauvegarde d'avant est intacte : pnpm revenir ${sauvegarde} --remplacer`,
        { cause: erreurDuRetour },
      );
    }
    return { statut: 'revenue', avant, cible, sauvegarde, erreur };
  }
}
