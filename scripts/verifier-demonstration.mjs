// Vérifie la pile du serveur de démonstration (compose.demonstration.yaml, ADR 0013), en local :
// avec DOMAINE_N8N=localhost, Caddy signe lui-même son certificat. On vérifie :
// - l'interface de n8n répond en HTTPS par Caddy, certificat vérifié contre l'autorité de Caddy ;
// - les en-têtes de sécurité, et pas d'en-tête Server ;
// - HTTP redirige vers HTTPS ;
// - n8n n'est plus joignable en direct (port 5678), et le service ne publie toujours aucun port ;
// - Caddy ne mène pas au service.
//
// Usage : pnpm demonstration:verifier [--arreter]
//   --arreter : supprime les conteneurs et les volumes à la fin (CI). Sans lui, la pile revient
//   à sa configuration de développement (n8n sur 127.0.0.1:5678, sans Caddy).

import { request as requeteHttp } from 'node:http';
import { request as requeteHttps } from 'node:https';
import { connect } from 'node:net';

import { dockerCompose } from './docker-compose.mjs';

const arreter = process.argv.includes('--arreter');
const PORT_HTTP = '8080';
const PORT_HTTPS = '8443';
// Ports de test : 80 et 443 sont souvent pris sur un poste de développement.
Object.assign(process.env, { DOMAINE_N8N: 'localhost', PORT_HTTP, PORT_HTTPS });
const SURCOUCHE = ['-f', 'compose.yaml', '-f', 'compose.demonstration.yaml'];

function echouer(message) {
  console.error(`✖ ${message}`);
  if (arreter) {
    // Les journaux d'abord : la suppression des conteneurs les emporte.
    dockerCompose([...SURCOUCHE, 'logs', '--no-color', 'caddy', 'n8n'], { tolererLEchec: true });
    dockerCompose([...SURCOUCHE, 'down', '--volumes'], { tolererLEchec: true });
  }
  process.exit(1);
}

/** Une requête GET, et sa réponse complète. */
function obtenir(requete, options) {
  return new Promise((resolve, reject) => {
    requete(options, (reponse) => {
      let corps = '';
      reponse.setEncoding('utf8');
      reponse.on('data', (morceau) => (corps += morceau));
      reponse.on('end', () =>
        resolve({ statut: reponse.statusCode, entetes: reponse.headers, corps }),
      );
    })
      .on('error', reject)
      .end();
  });
}

/** Vrai si une connexion TCP s'ouvre sur ce port de la machine locale. */
function portOuvert(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

dockerCompose([...SURCOUCHE, 'up', '--detach', '--build', '--wait']);

// L'autorité interne de Caddy : le certificat de localhost doit en découler.
const { sortie: autorite } = dockerCompose(
  [...SURCOUCHE, 'exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt'],
  { capturer: true },
);
const https = (chemin) =>
  obtenir(requeteHttps, {
    host: '127.0.0.1',
    port: PORT_HTTPS,
    path: chemin,
    servername: 'localhost',
    headers: { host: 'localhost' },
    ca: autorite,
  });

// Caddy obtient son certificat au premier accès : quelques essais.
let sante;
for (let essai = 1; essai <= 20 && sante === undefined; essai += 1) {
  try {
    sante = await https('/healthz');
  } catch (erreur) {
    if (essai === 20) echouer(`HTTPS injoignable : ${erreur.message}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
if (sante.statut !== 200)
  echouer(`GET https://localhost/healthz a répondu ${String(sante.statut)}`);
console.log("✔ L'interface de n8n répond en HTTPS par Caddy, certificat vérifié.");

const attendus = {
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};
for (const [nom, valeur] of Object.entries(attendus)) {
  if (sante.entetes[nom] !== valeur) echouer(`en-tête ${nom} : ${String(sante.entetes[nom])}`);
}
if (sante.entetes['server'] !== undefined)
  echouer(`en-tête Server présent : ${sante.entetes['server']}`);
console.log(
  '✔ En-têtes de sécurité présents (HSTS, nosniff, DENY, no-referrer), sans en-tête Server.',
);

const http = await obtenir(requeteHttp, {
  host: '127.0.0.1',
  port: PORT_HTTP,
  path: '/',
  headers: { host: 'localhost' },
});
if (http.statut !== 308 || !String(http.entetes['location']).startsWith('https://localhost')) {
  echouer(
    `HTTP aurait dû rediriger vers HTTPS : ${String(http.statut)} ${String(http.entetes['location'])}`,
  );
}
console.log('✔ HTTP redirige vers HTTPS.');

if (await portOuvert(5678)) echouer('n8n est encore joignable en direct sur 127.0.0.1:5678');
const conteneurs = dockerCompose([...SURCOUCHE, 'ps', '--format', 'json', 'service'], {
  capturer: true,
});
const publies = conteneurs.sortie
  .split('\n')
  .filter(Boolean)
  .flatMap((ligne) => JSON.parse(ligne).Publishers ?? [])
  .filter((publication) => publication.PublishedPort !== 0);
if (publies.length > 0) echouer(`le service publie un port : ${JSON.stringify(publies)}`);
console.log("✔ n8n n'est joignable que par Caddy, et le service ne publie aucun port.");

// /sante est une route du service : par Caddy, c'est n8n qui répond, sans la connaître.
const santeDuService = await https('/sante');
if (santeDuService.corps.includes('"statut":"ok"')) echouer('Caddy mène au service (/sante)');
console.log('✔ Caddy ne mène pas au service.');

if (arreter) {
  dockerCompose([...SURCOUCHE, 'down', '--volumes']);
} else {
  // Retour à la pile de développement : sans Caddy, n8n de nouveau sur 127.0.0.1:5678.
  dockerCompose([...SURCOUCHE, 'rm', '--stop', '--force', 'caddy']);
  dockerCompose(['up', '--detach', '--wait', '--force-recreate', 'n8n']);
  console.log('Pile de développement rétablie (n8n sur http://127.0.0.1:5678).');
}
