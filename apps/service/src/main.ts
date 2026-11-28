// Composition root : le seul endroit qui lit l'environnement, l'heure et le disque, et qui branche
// les adapters.
import { readFileSync } from 'node:fs';

import Anthropic from '@anthropic-ai/sdk';
import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import type { ModeleDeLecturePdf } from '@findandfill/domain';
import { serve } from '@hono/node-server';
import type { Horloge } from '@mailhelper/application';
import { creerInstant } from '@mailhelper/domain';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import {
  creerLesAlertes,
  creerLesRelances,
  creerLeTri,
  creerLesCasDUsageDesBoites,
  type BoiteGeree,
  type Modeles,
} from '@relaismetier/application';
import pg from 'pg';

import { lireLeCalendrier } from './calendrier.js';
import { ConfigurationInvalide, lireLaConfiguration, type Configuration } from './configuration.js';
import { lireLesBoites, type ConfigurationDeBoite } from './configurationDesBoites.js';
import { creerLeJournalDesAlertesPostgres } from './database/journalDesAlertesPostgres.js';
import { creerLeJournalDesRelancesPostgres } from './database/journalDesRelancesPostgres.js';
import { creerLeJournalPostgres } from './database/journalPostgres.js';
import { migrer } from './database/migrations.js';
import { creerLApplication } from './http/application.js';
import {
  creerLeRedacteurClaude,
  creerLeRedacteurDAccompagnementClaude,
  creerLeTrieurClaude,
} from './llm/modelesClaude.js';
import { lireLeModeleDeDevis } from './modeleDeDevis.js';

const horlogeSysteme: Horloge = {
  maintenant() {
    const instant = creerInstant(Date.now());
    if (!instant.ok) throw new Error('Horloge système hors de l’époque Unix.');
    return instant.value;
  },
};

const versLeDepositaire = ({ nom, adresse, imap }: ConfigurationDeBoite) =>
  creerLeDepositaireImap({ connexion: imap, expediteur: { nom, adresse } });

/**
 * La boîte et ses accès. L'adresse dédiée aux devis dépose ses brouillons dans une autre boîte
 * (devis@) : le client reçoit le devis de l'adresse qui suivra ses relances.
 */
function versLaBoiteGeree(
  boite: ConfigurationDeBoite,
  toutes: readonly ConfigurationDeBoite[],
  modeleDeDevis: () => ModeleDeLecturePdf,
): BoiteGeree {
  const { id, adresse, parallelisme, imap, accompagnement, relances } = boite;
  const connexion: ConnexionImap = imap;
  const destination = toutes.find(({ id: autre }) => autre === accompagnement?.brouillonsDans);
  return {
    id,
    adresse,
    parallelisme,
    reception: creerLaBoiteImap({ connexion, dossier: 'reception' }),
    envoyes: creerLaBoiteImap({ connexion, dossier: 'envoyes' }),
    depositaire: versLeDepositaire(boite),
    // La configuration garantit que la boîte des brouillons existe (lireLesBoites).
    ...(accompagnement === null || destination === undefined
      ? {}
      : {
          accompagnement: {
            depositaire: versLeDepositaire(destination),
            expediteursAutorises: accompagnement.expediteursAutorises,
            lecteur: lecteurPdf,
            modele: modeleDeDevis(),
          },
        }),
    // Les devis envoyés sont reconnus par la même lecture que les devis transférés.
    ...(relances ? { relances: { lecteur: lecteurPdf, modele: modeleDeDevis() } } : {}),
  };
}

/** Les modèles Claude, ou null sans clé d'API : le service relève alors sans trier. */
function lesModeles({ claude, fichierDesReponsesFrequentes }: Configuration): Modeles | null {
  if (claude === null) {
    console.log('Tri désactivé : ANTHROPIC_API_KEY absente.');
    return null;
  }
  const client = new Anthropic({ apiKey: claude.cleDApi });
  const envoyer = (parametres: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming) =>
    client.beta.messages.create(parametres);
  return {
    trieur: creerLeTrieurClaude(envoyer, { modele: claude.modeleDeTri }),
    redacteur: creerLeRedacteurClaude(envoyer, {
      modele: claude.modeleDeRedaction,
      reponsesFrequentes: readFileSync(fichierDesReponsesFrequentes, 'utf8'),
    }),
    redacteurDAccompagnement: creerLeRedacteurDAccompagnementClaude(envoyer, {
      modele: claude.modeleDeRedaction,
    }),
  };
}

async function demarrer(): Promise<void> {
  const configuration = lireLaConfiguration(process.env);
  const lireUnFichier = (chemin: string) => readFileSync(chemin, 'utf8');
  const configurationDesBoites = lireLesBoites(process.env, lireUnFichier);
  // Lu avant toute requête : un calendrier faux empêche le service de démarrer.
  const calendrier = lireLeCalendrier(process.env, lireUnFichier);
  // Le schéma est mis à jour avant d'accepter la moindre requête.
  const pool = new pg.Pool({ connectionString: configuration.urlDeLaBase });
  const migrations = await migrer(pool);
  if (migrations.length > 0) console.log(`Migrations appliquées : ${migrations.join(', ')}.`);

  const signalerUnePanne = (erreur: unknown): void => {
    console.error('Panne pendant le traitement d’une requête :', erreur);
  };

  // Le modèle de lecture des devis n'est lu (et vérifié) que si une boîte en a besoin.
  let modeleDeDevis: ModeleDeLecturePdf | undefined;
  const lireLeModele = () => (modeleDeDevis ??= lireLeModeleDeDevis(process.env, lireUnFichier));
  const boites = configurationDesBoites.map((boite) =>
    versLaBoiteGeree(boite, configurationDesBoites, lireLeModele),
  );
  const journal = creerLeJournalPostgres(pool);
  const application = creerLApplication({
    secretPartage: configuration.secretPartage,
    boites: creerLesCasDUsageDesBoites({
      boites,
      journal,
      horloge: horlogeSysteme,
      signalerUnePanne,
    }),
    alertes: creerLesAlertes({
      journal: creerLeJournalDesAlertesPostgres(pool),
      horloge: horlogeSysteme,
      ...configuration.alertes,
    }),
    tri: creerLeTri({
      boites,
      journal,
      horloge: horlogeSysteme,
      modeles: lesModeles(configuration),
      signalerUnePanne,
    }),
    relances: creerLesRelances({
      boites,
      journal: creerLeJournalDesRelancesPostgres(pool),
      horloge: horlogeSysteme,
      calendrier,
      signalerUnePanne,
    }),
    signalerUnePanne,
  });

  const serveur = serve({ fetch: application.fetch, port: configuration.port }, ({ port }) => {
    console.log(
      `Service à l'écoute sur le port ${String(port)}, ${String(configurationDesBoites.length)} boîte(s) : ${configurationDesBoites.map(({ id }) => id).join(', ')}.`,
    );
  });

  // docker compose stop envoie SIGTERM : on termine les requêtes en cours avant de sortir.
  process.once('SIGTERM', () => {
    serveur.close(() => {
      void pool.end().then(() => process.exit(0));
    });
  });
}

try {
  await demarrer();
} catch (erreur) {
  if (!(erreur instanceof ConfigurationInvalide)) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
