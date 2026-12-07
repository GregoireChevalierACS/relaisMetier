// Lance git depuis la racine du dépôt, pour la sauvegarde et la mise à jour (ADR 0014, ADR 0015).

import { spawnSync } from 'node:child_process';

import { racine } from './docker-compose.mjs';

/**
 * Exécute une commande git et renvoie sa sortie, sans le saut de ligne final. Lève une erreur si
 * elle échoue. `entree` est envoyée sur l'entrée standard ; `env` complète l'environnement.
 */
export function git(args, { entree, env } = {}) {
  const resultat = spawnSync('git', args, {
    cwd: racine,
    encoding: 'utf8',
    input: entree,
    env: { ...process.env, ...env },
    stdio: 'pipe',
  });
  if (resultat.status !== 0) {
    throw new Error(`git ${args.join(' ')} a échoué : ${(resultat.stderr ?? '').trim()}`);
  }
  return resultat.stdout.replace(/\n$/, '');
}

/** Le commit de la copie de travail, ou null hors d'un dépôt git (une archive copiée à la main). */
export function commitCourant() {
  try {
    return git(['rev-parse', 'HEAD']);
  } catch {
    return null;
  }
}
