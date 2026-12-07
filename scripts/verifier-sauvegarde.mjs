// Essai de restauration (ADR 0014), en local comme en CI. On sauvegarde la pile en marche, puis on
// restaure la sauvegarde dans un projet Compose à part, aux volumes neufs : l'« autre machine ».
// On vérifie :
// - chaque table des deux bases retrouve son nombre de lignes (restaurer le vérifie lui-même) ;
// - n8n y relit les mêmes workflows, et déchiffre tous ses identifiants avec la clé du .env ;
// - la pile sauvegardée est revenue en marche.
// Le projet de l'essai est supprimé à la fin, volumes compris ; la pile, elle, n'est pas touchée.
//
// Usage : pnpm sauvegarde:verifier

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { dockerCompose } from './docker-compose.mjs';
import { exporterLesWorkflows, restaurer, sauvegarder } from './sauvegarde.mjs';

const ESSAI = 'relaismetier-essai-de-restauration';
const dossier = mkdtempSync(join(tmpdir(), 'relaismetier-sauvegardes-'));

/** Les workflows rangés par identifiant : l'ordre de l'export n'est pas garanti. */
const parIdentifiant = (texte) =>
  JSON.stringify(JSON.parse(texte).sort((a, b) => a.id.localeCompare(b.id)));

let echec;
try {
  dockerCompose(['up', '--detach', '--wait']);
  const sauvegarde = sauvegarder({ dossier, garder: 1 });
  const manifeste = JSON.parse(readFileSync(join(sauvegarde, 'manifeste.json'), 'utf8'));
  const { n8n, relais } = manifeste.empreintes;
  const total = (empreinte) => Object.values(empreinte).reduce((somme, n) => somme + n, 0);
  console.log(
    `✔ Sauvegarde faite : ${String(n8n.workflow_entity)} workflows, ${String(total(relais))} lignes dans la base du service.`,
  );

  const enMarche = dockerCompose(['ps', '--status', 'running', '--services', 'n8n', 'service'], {
    capturer: true,
  }).sortie;
  if (!enMarche.includes('n8n') || !enMarche.includes('service')) {
    throw new Error(`n8n et le service auraient dû être relancés : ${enMarche}`);
  }
  console.log('✔ n8n et le service ont été relancés après la sauvegarde.');

  restaurer(sauvegarde, { projet: ESSAI });
  console.log("✔ Restaurée sur l'autre pile : chaque table a retrouvé son nombre de lignes.");

  const workflows = exporterLesWorkflows(ESSAI);
  if (
    parIdentifiant(workflows) !==
    parIdentifiant(readFileSync(join(sauvegarde, 'workflows.json'), 'utf8'))
  ) {
    throw new Error("n8n ne relit pas les mêmes workflows sur l'autre pile");
  }
  // Déchiffrés dans le conteneur, jamais affichés : seul leur nombre sort.
  const { code, sortie } = dockerCompose(
    [
      '-p',
      ESSAI,
      'run',
      '--rm',
      '--no-deps',
      '--entrypoint',
      'sh',
      'n8n-cli',
      '-c',
      'n8n export:credentials --all --decrypted --output=/tmp/c.json >/dev/null && node -e "console.log(require(\'/tmp/c.json\').filter((c) => Object.keys(c.data).length > 0).length)"',
    ],
    { capturer: true, tolererLEchec: true },
  );
  const dechiffres = Number(sortie.trim().split('\n').at(-1));
  if (code !== 0 || dechiffres !== n8n.credentials_entity) {
    throw new Error(
      `identifiants déchiffrés sur l'autre pile : ${String(dechiffres)} sur ${String(n8n.credentials_entity)}`,
    );
  }
  console.log(
    `✔ n8n y relit les mêmes workflows et déchiffre ses ${String(dechiffres)} identifiants.`,
  );
} catch (erreur) {
  echec = erreur;
} finally {
  dockerCompose(['-p', ESSAI, 'down', '--volumes'], { tolererLEchec: true });
  rmSync(dossier, { recursive: true, force: true });
}
if (echec !== undefined) {
  console.error(`✖ ${echec.message}`);
  process.exit(1);
}
