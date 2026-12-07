// Sauvegarde et restauration de la pile (ADR 0014), partagées par pnpm sauvegarder, pnpm restaurer
// et pnpm sauvegarde:verifier.
//
// Une sauvegarde est un dossier daté :
// - n8n.dump et relais.dump : les deux bases, au format personnalisé de pg_dump ;
// - workflows.json : les workflows de n8n tels que sa CLI les exporte, lisibles sans PostgreSQL ;
// - manifeste.json : la date, le commit du dépôt, les images, l'empreinte SHA-256 de chaque
//   fichier, et le nombre de lignes de chaque table, que la restauration doit retrouver. Le commit
//   permet de revenir au code qui allait avec ces bases (pnpm revenir, ADR 0015).
// Les identifiants enregistrés dans n8n sont chiffrés par N8N_ENCRYPTION_KEY : sans le .env, ils
// sont perdus. Le .env se garde à part, jamais avec les sauvegardes.

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { dockerCompose, racine } from './docker-compose.mjs';
import { commitCourant } from './git.mjs';

export const BASES = ['n8n', 'relais'];
/** Les conteneurs qui écrivent dans les bases : arrêtés le temps d'une sauvegarde cohérente. */
const ECRIVAINS = ['n8n', 'service'];
const FICHIERS = [...BASES.map((base) => `${base}.dump`), 'workflows.json'];
const NOM_D_UNE_SAUVEGARDE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/;

/** docker compose sur un projet donné (ou celui par défaut), qui lève une erreur s'il échoue. */
function compose(projet, args, options = {}) {
  const complets = projet === undefined ? args : ['-p', projet, ...args];
  const resultat = dockerCompose(complets, { ...options, tolererLEchec: true });
  if (resultat.code !== 0) throw new Error(`docker compose ${complets.join(' ')} a échoué`);
  return resultat.sortie;
}

const sha256 = (contenu) => createHash('sha256').update(contenu).digest('hex');

/** Nombre de lignes de chaque table de la base : ce qu'une restauration doit retrouver. */
export function empreinte(base, projet) {
  const requete = `SELECT table_name || '=' || (xpath('/row/c/text()', query_to_xml(
      format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`;
  const sortie = compose(
    projet,
    ['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', base, '-Atc', requete],
    { capturer: true },
  );
  return Object.fromEntries(
    sortie
      .split('\n')
      .filter(Boolean)
      .map((ligne) => {
        const [table, lignes] = ligne.split('=');
        return [table, Number(lignes)];
      }),
  );
}

/** Les workflows de n8n, exportés par sa CLI (une liste JSON). */
export function exporterLesWorkflows(projet) {
  // Par un fichier du conteneur, lu ensuite : la CLI écrit aussi ses journaux sur la sortie.
  return compose(
    projet,
    [
      'run',
      '--rm',
      '--no-deps',
      '--entrypoint',
      'sh',
      'n8n-cli',
      '-c',
      'n8n export:workflow --all --pretty --output=/tmp/workflows.json >/dev/null && cat /tmp/workflows.json',
    ],
    { capturer: true },
  );
}

/** Les images de la pile, notées au manifeste : une restauration vers une autre version se voit. */
function images(projet) {
  const configuration = JSON.parse(
    compose(projet, ['config', '--format', 'json'], { capturer: true }),
  );
  return { n8n: configuration.services.n8n.image, postgres: configuration.services.postgres.image };
}

/** Les écrivains en marche, arrêtés le temps de `travail`, puis relancés même en cas d'échec. */
function sansEcrivains(projet, travail) {
  const enMarche = compose(projet, ['ps', '--status', 'running', '--services', ...ECRIVAINS], {
    capturer: true,
  })
    .split('\n')
    .filter(Boolean);
  if (enMarche.length > 0) compose(projet, ['stop', ...enMarche]);
  try {
    return travail();
  } finally {
    if (enMarche.length > 0) compose(projet, ['up', '--detach', '--wait', ...enMarche]);
  }
}

/**
 * Sauvegarde les deux bases et les workflows dans un nouveau dossier de `dossier`, puis n'y garde
 * que les `garder` plus récentes. n8n et le service sont arrêtés le temps des vidages : les deux
 * bases sont cohérentes entre elles. Renvoie le chemin de la nouvelle sauvegarde.
 */
export function sauvegarder({ dossier, garder, projet, maintenant = new Date() }) {
  const nom = maintenant
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll(':', '-');
  const parent = resolve(racine, dossier);
  const enCours = join(parent, `.${nom}.en-cours`);
  const finale = join(parent, nom);
  mkdirSync(enCours, { recursive: true, mode: 0o700 });

  compose(projet, ['up', '--detach', '--wait', 'postgres']);
  const empreintes = sansEcrivains(projet, () => {
    const releve = {};
    for (const base of BASES) {
      const vidage = compose(
        projet,
        ['exec', '-T', 'postgres', 'pg_dump', '-U', 'postgres', '--format=custom', base],
        { binaire: true },
      );
      writeFileSync(join(enCours, `${base}.dump`), vidage, { mode: 0o600 });
      releve[base] = empreinte(base, projet);
    }
    writeFileSync(join(enCours, 'workflows.json'), exporterLesWorkflows(projet), { mode: 0o600 });
    return releve;
  });

  const manifeste = {
    date: maintenant.toISOString(),
    depot: { commit: commitCourant() },
    images: images(projet),
    fichiers: Object.fromEntries(
      FICHIERS.map((fichier) => [fichier, sha256(readFileSync(join(enCours, fichier)))]),
    ),
    empreintes,
  };
  writeFileSync(join(enCours, 'manifeste.json'), `${JSON.stringify(manifeste, null, 2)}\n`);
  // Le dossier n'apparaît sous son nom qu'une fois complet : jamais de sauvegarde à moitié écrite.
  renameSync(enCours, finale);

  const anciennes = readdirSync(parent)
    .filter((entree) => NOM_D_UNE_SAUVEGARDE.test(entree))
    .sort()
    .reverse()
    .slice(garder);
  for (const ancienne of anciennes) rmSync(join(parent, ancienne), { recursive: true });
  return finale;
}

/** Lit le manifeste d'une sauvegarde et vérifie l'empreinte de chacun de ses fichiers. */
export function lireLaSauvegarde(dossier) {
  const chemin = resolve(racine, dossier);
  const manifeste = JSON.parse(readFileSync(join(chemin, 'manifeste.json'), 'utf8'));
  for (const [fichier, attendue] of Object.entries(manifeste.fichiers)) {
    if (sha256(readFileSync(join(chemin, fichier))) !== attendue) {
      throw new Error(`${fichier} ne correspond pas au manifeste : sauvegarde abîmée`);
    }
  }
  return { chemin, manifeste };
}

/**
 * Remplace les deux bases par celles de la sauvegarde, puis vérifie que chaque table a retrouvé
 * son nombre de lignes. n8n et le service sont arrêtés pendant, et relancés s'ils tournaient.
 * Renvoie les différences d'images entre la sauvegarde et la pile, à signaler.
 */
export function restaurer(dossier, { projet } = {}) {
  const { chemin, manifeste } = lireLaSauvegarde(dossier);
  compose(projet, ['up', '--detach', '--wait', 'postgres']);
  const actuelles = images(projet);

  sansEcrivains(projet, () => {
    for (const base of BASES) {
      const psql = [
        'exec',
        '-T',
        'postgres',
        'psql',
        '-q',
        '-U',
        'postgres',
        '-v',
        'ON_ERROR_STOP=1',
      ];
      // Une base neuve plutôt qu'un nettoyage : rien ne reste d'une version plus récente.
      compose(projet, [
        ...psql,
        '-c',
        `DROP DATABASE IF EXISTS ${base} WITH (FORCE)`,
        '-c',
        `CREATE DATABASE ${base} OWNER ${base}`,
        '-c',
        `REVOKE ALL ON DATABASE ${base} FROM PUBLIC`,
      ]);
      compose(
        projet,
        ['exec', '-T', 'postgres', 'pg_restore', '-U', 'postgres', '--exit-on-error', '-d', base],
        { entree: readFileSync(join(chemin, `${base}.dump`)) },
      );
      const retrouvee = empreinte(base, projet);
      if (JSON.stringify(retrouvee) !== JSON.stringify(manifeste.empreintes[base])) {
        throw new Error(
          `base ${base} : ${JSON.stringify(retrouvee)} au lieu de ${JSON.stringify(manifeste.empreintes[base])}`,
        );
      }
    }
  });

  return Object.entries(manifeste.images)
    .filter(([service, image]) => actuelles[service] !== image)
    .map(
      ([service, image]) =>
        `${service} : sauvegardé avec ${image}, restauré sous ${actuelles[service]}`,
    );
}
