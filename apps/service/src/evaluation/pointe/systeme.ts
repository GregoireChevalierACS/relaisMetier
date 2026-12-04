// Banc de pointe (ADR 0012) : système externe de batchTester, qui rejoue une semaine de courriels
// sur la vraie pile Docker, avec un faux Claude à la place de l'API. Lancé par batchTester
// (batchtester/pointe/systeme.json), il parle sur stdin/stdout ; ses traces vont sur stderr.
//
// À chaque itération : la pile est (re)démarrée avec le parallélisme demandé, les boîtes devis@
// et accueil@ sont vidées, puis la semaine est rejouée cycle par cycle. n8n est arrêté : son
// relevé automatique se mêlerait aux cycles du banc.
//
// Variables : PORT_DU_FAUX_CLAUDE (8787), HOTE_DU_FAUX_CLAUDE (127.0.0.1), PORT_DU_SERVICE_EN_POINTE
// (3300), GREENMAIL_HOTE (127.0.0.1), GREENMAIL_PORT_IMAP (3143).

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { FENETRE_DE_RELEVE_EN_HEURES } from '@relaismetier/application';
import {
  BOITES,
  genererUneSemaineDePointe,
  versEmlDePointe,
  type ArriveeDePointe,
  type BoiteDePointe,
} from '@relaismetier/jeu-synthetique';

import { z } from 'zod';

import { demarrerUnFauxClaude } from './fauxClaude.js';
import { ouvrirLesBoitesDeTest } from './greenmail.js';
import { rejouerLaSemaine } from './rejeu.js';
import {
  coutDeLUsage,
  creerLeProtocole,
  lireLesValeurs,
  resultatDeLaPointe,
} from './systemeDePointe.js';

const RACINE = fileURLToPath(new URL('../../../../../', import.meta.url));
const PORT_DU_FAUX_CLAUDE = Number(process.env['PORT_DU_FAUX_CLAUDE'] ?? '8787');
const PORT_DU_SERVICE = Number(process.env['PORT_DU_SERVICE_EN_POINTE'] ?? '3300');
const BOITES_REJOUEES: readonly BoiteDePointe[] = ['devis', 'accueil'];
/** Lundi 15 février 2027 à minuit, heure d'Orléans : la semaine du jeu synthétique. */
const LUNDI = Date.UTC(2027, 1, 14, 23);
const FENETRE_DE_RELEVE = FENETRE_DE_RELEVE_EN_HEURES * 3_600_000;

const tracer = (message: string) => {
  process.stderr.write(`[pointe] ${message}\n`);
};

/** docker compose, avec la surcouche du banc ; sa sortie va sur stderr, jamais dans le protocole. */
function compose(...argumentsDeCompose: string[]): void {
  const { status, error } = spawnSync(
    'docker',
    ['compose', '-f', 'compose.yaml', '-f', 'compose.pointe.yaml', ...argumentsDeCompose],
    { cwd: RACINE, stdio: ['ignore', 2, 2] },
  );
  if (error !== undefined) throw error;
  if (status !== 0) throw new Error(`docker compose ${argumentsDeCompose.join(' ')} a échoué.`);
}

/** Le secret partagé du service : variable d'environnement, sinon .env (pnpm env:creer). */
function secretPartage(): string {
  // Comme docker compose : .env complète l'environnement, sans écraser ce qui y est déjà.
  if (process.env['SECRET_PARTAGE'] === undefined) process.loadEnvFile(join(RACINE, '.env'));
  const secret = process.env['SECRET_PARTAGE'];
  if (secret === undefined) throw new Error('SECRET_PARTAGE absent de .env (pnpm env:creer).');
  return secret;
}

/** Les boîtes rejouées, avec le parallélisme demandé, dans .pointe/ (monté par la surcouche). */
function ecrireLesBoites(parallelisme: number): void {
  const toutes = z
    .array(z.looseObject({ id: z.string() }))
    .parse(JSON.parse(readFileSync(join(RACINE, 'config', 'boites.json'), 'utf8')));
  const rejouees = toutes
    .filter(({ id }) => BOITES_REJOUEES.some((boite) => boite === id))
    .map((boite) => ({ ...boite, parallelisme }));
  mkdirSync(join(RACINE, '.pointe'), { recursive: true });
  writeFileSync(join(RACINE, '.pointe', 'boites.json'), JSON.stringify(rejouees, null, 2));
}

const secret = secretPartage();

/** Ce que le rejeu lit du compte rendu de POST /boites/:id/trier. */
const schemaDuTri = z.object({
  traites: z.number(),
  aRetenter: z.number(),
  desactive: z.boolean().optional(),
});
let parallelismeEnPlace: number | null = null;

async function appeler(boite: string, action: 'relever' | 'trier'): Promise<unknown> {
  const reponse = await fetch(
    `http://127.0.0.1:${String(PORT_DU_SERVICE)}/boites/${boite}/${action}`,
    {
      method: 'POST',
      headers: { 'x-secret-partage': secret },
    },
  );
  const corps: unknown = await reponse.json();
  if (!reponse.ok) throw new Error(`POST /boites/${boite}/${action} : ${JSON.stringify(corps)}`);
  return corps;
}

const faux = await demarrerUnFauxClaude({
  latences: { tri: 1_500, redaction: 8_000 },
  hote: process.env['HOTE_DU_FAUX_CLAUDE'] ?? '127.0.0.1',
  port: PORT_DU_FAUX_CLAUDE,
});
const boites = ouvrirLesBoitesDeTest({
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
});

async function simuler(brutes: unknown, graine: number): Promise<unknown> {
  const valeurs = lireLesValeurs(brutes);
  if (parallelismeEnPlace !== valeurs.parallelisme) {
    tracer(`pile en mode pointe, parallélisme ${String(valeurs.parallelisme)}`);
    compose('stop', 'n8n');
    ecrireLesBoites(valeurs.parallelisme);
    compose('up', '--detach', '--build', '--wait', '--force-recreate', 'service', 'greenmail');
    parallelismeEnPlace = valeurs.parallelisme;
  }
  for (const boite of BOITES_REJOUEES) await boites.vider(BOITES[boite]);
  faux.remettreAZero();
  faux.regler({ tri: valeurs.latenceDeTri * 1_000, redaction: valeurs.latenceDeRedaction * 1_000 });

  const semaine = genererUneSemaineDePointe(graine, valeurs);
  // Deux passes de même graine ne partagent pas leurs Message-ID : le journal du service
  // reconnaîtrait les courriels de la première et ne les trierait pas.
  const passe = `${String(graine)}-${Date.now().toString(36)}`;
  const livres = new Map<BoiteDePointe, number[]>(BOITES_REJOUEES.map((boite) => [boite, []]));
  const retires = new Map(BOITES_REJOUEES.map((boite) => [boite, 0]));
  tracer(`graine ${String(graine)} : ${String(semaine.length)} courriels à rejouer`);

  const mesures = await rejouerLaSemaine<ArriveeDePointe>(semaine, BOITES_REJOUEES, {
    async livrer(arrivees, debut) {
      for (const arrivee of arrivees) {
        await boites.deposer(
          BOITES[arrivee.boite],
          versEmlDePointe(arrivee, { passe, lundi: LUNDI }),
        );
        livres.get(arrivee.boite)?.push(arrivee.arriveLe);
      }
      // Comme en production, la réception ne garde pour le relevé que la fenêtre de 72 heures.
      for (const boite of BOITES_REJOUEES) {
        const perimes = (livres.get(boite) ?? []).filter(
          (t) => t < debut - FENETRE_DE_RELEVE,
        ).length;
        await boites.retirerLesPlusAnciens(BOITES[boite], perimes - (retires.get(boite) ?? 0));
        retires.set(boite, perimes);
      }
    },
    relever: async (boite) => {
      await appeler(boite, 'relever');
    },
    trier: async (boite) => {
      const compteRendu = schemaDuTri.parse(await appeler(boite, 'trier'));
      if (compteRendu.desactive === true)
        throw new Error('Tri désactivé : le faux Claude est-il branché ?');
      return compteRendu;
    },
    maintenant: () => performance.now(),
  });
  const { appels, usageParModele } = faux.releve();
  const resultat = resultatDeLaPointe(mesures, { cout: coutDeLUsage(usageParModele), appels });
  tracer(`graine ${String(graine)} : ${JSON.stringify(resultat)}`);
  return resultat;
}

const protocole = creerLeProtocole(simuler, (ligne) => process.stdout.write(ligne));
protocole.annoncer();
let derniere = Promise.resolve();
createInterface({ input: process.stdin })
  .on('line', (ligne) => {
    derniere = protocole.recevoir(ligne);
  })
  .on('close', () => {
    void derniere.finally(async () => {
      await Promise.all([faux.fermer(), boites.fermer()]);
    });
  });
