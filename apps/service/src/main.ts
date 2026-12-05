// Composition root : le seul endroit qui lit l'environnement, l'heure et le disque, et qui branche
// les adapters.
import { readFileSync } from 'node:fs';

import Anthropic from '@anthropic-ai/sdk';
import { lecteurSources, ouvreurGabaritXlsx } from '@findandfill/adapters-fichiers';
import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import type { EmpreinteSource, ModeleDeLecturePdf } from '@findandfill/domain';
import { serve } from '@hono/node-server';
import type { Horloge } from '@mailhelper/application';
import { creerInstant } from '@mailhelper/domain';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import {
  creerLesAlertes,
  creerLesRelances,
  creerLeTableauDeBord,
  creerLeTri,
  creerLesCasDUsageDesBoites,
  type BoiteGeree,
  type JournalDesCommandes,
  type JournalDesRappels,
  type JournalDuTableauDeBord,
  type Modeles,
} from '@relaismetier/application';
import pg from 'pg';

import { lireLeCalendrier } from './calendrier.js';
import { ConfigurationInvalide, lireLaConfiguration, type Configuration } from './configuration.js';
import { lireLesBoites, type ConfigurationDeBoite } from './configurationDesBoites.js';
import {
  lireLaConfigurationDesCommandes,
  type ConfigurationDesCommandes,
} from './configurationDesCommandes.js';
import { lireLaConfigurationDesContrats } from './configurationDesContrats.js';
import { lireLaConfigurationDuTableauDeBord } from './configurationDuTableauDeBord.js';
import { creerLeJournalDesAlertesPostgres } from './database/journalDesAlertesPostgres.js';
import { creerLeJournalDesCommandesPostgres } from './database/journalDesCommandesPostgres.js';
import { creerLeJournalDesRappelsPostgres } from './database/journalDesRappelsPostgres.js';
import { creerLeJournalDesRelancesPostgres } from './database/journalDesRelancesPostgres.js';
import { creerLeJournalDuTableauDeBordPostgres } from './database/journalDuTableauDeBordPostgres.js';
import { creerLeJournalPostgres } from './database/journalPostgres.js';
import { migrer } from './database/migrations.js';
import { creerLApplication } from './http/application.js';
import { creerLaCopieDansLesEnvoyes } from './imap/copieDansLesEnvoyes.js';
import {
  creerLeClasseurDeReponsesClaude,
  creerLeRedacteurClaude,
  creerLeRedacteurDAccompagnementClaude,
  creerLeTrieurClaude,
} from './llm/modelesClaude.js';
import { lireLeModeleDeDevis } from './modeleDeDevis.js';
import { creerLExpediteurDuTableauDeBord, creerLExpediteurSmtp } from './smtp/expediteurSmtp.js';

const horlogeSysteme: Horloge = {
  maintenant() {
    const instant = creerInstant(Date.now());
    if (!instant.ok) throw new Error('Horloge système hors de l’époque Unix.');
    return instant.value;
  },
};

const versLeDepositaire = ({ nom, adresse, imap }: ConfigurationDeBoite) =>
  creerLeDepositaireImap({ connexion: imap, expediteur: { nom, adresse } });

interface Contexte {
  readonly toutes: readonly ConfigurationDeBoite[];
  readonly modeleDeDevis: () => ModeleDeLecturePdf;
  /** Lue et vérifiée seulement si une boîte prépare des commandes. */
  readonly commandes: () => ConfigurationDesCommandes;
  readonly journalDesCommandes: JournalDesCommandes;
  /** Les signatures lues dans l'export des devis signés, comptées au tableau de bord. */
  readonly journalDuTableauDeBord: JournalDuTableauDeBord;
  /** Lue et vérifiée seulement si une boîte prépare des rappels. */
  readonly contrats: () => EmpreinteSource;
  readonly journalDesRappels: JournalDesRappels;
  /** Fuseau de l'entreprise (calendrier) : la date écrite sur les bons. */
  readonly fuseau: string;
  /** L'interrupteur : fermé, une boîte en mode envoi ne fait que des brouillons. */
  readonly envoiDesRelances: boolean;
  readonly signalerUnePanne: (erreur: unknown) => void;
}

/** L'expéditeur des relances, seulement pour une boîte en mode envoi, interrupteur ouvert. */
function lEnvoi(
  { nom, adresse, imap, relances, smtp }: ConfigurationDeBoite,
  { envoiDesRelances, signalerUnePanne }: Contexte,
) {
  if (relances !== 'envoi' || smtp === null || !envoiDesRelances) return {};
  return {
    envoi: creerLExpediteurSmtp({
      serveur: { ...smtp, utilisateur: imap.utilisateur, motDePasse: imap.motDePasse },
      expediteur: { nom, adresse },
      copierDansLesEnvoyes: creerLaCopieDansLesEnvoyes(imap),
      signalerUnePanne,
    }),
  };
}

/**
 * La boîte et ses accès. L'adresse dédiée aux devis dépose ses brouillons dans une autre boîte
 * (devis@) : le client reçoit le devis de l'adresse qui suivra ses relances.
 */
function versLaBoiteGeree(boite: ConfigurationDeBoite, contexte: Contexte): BoiteGeree {
  const { toutes, modeleDeDevis } = contexte;
  const { id, adresse, parallelisme, imap, accompagnement, commandes, rappels, relances } = boite;
  const connexion: ConnexionImap = imap;
  const destination = toutes.find(({ id: autre }) => autre === accompagnement?.brouillonsDans);
  const pourLesBons = toutes.find(({ id: autre }) => autre === commandes?.brouillonsDans);
  const pourLesRappels = toutes.find(({ id: autre }) => autre === rappels?.brouillonsDans);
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
    ...(commandes === null || pourLesBons === undefined
      ? {}
      : {
          commandes: {
            depositaire: versLeDepositaire(pourLesBons),
            boiteDesBrouillons: pourLesBons.id,
            expediteursAutorises: commandes.expediteursAutorises,
            ...contexte.commandes(),
            lecteur: lecteurSources,
            ouvreur: ouvreurGabaritXlsx,
            fuseau: contexte.fuseau,
            journal: contexte.journalDesCommandes,
            signatures: contexte.journalDuTableauDeBord,
          },
        }),
    ...(rappels === null || pourLesRappels === undefined
      ? {}
      : {
          rappels: {
            depositaire: versLeDepositaire(pourLesRappels),
            boiteDesBrouillons: pourLesRappels.id,
            expediteursAutorises: rappels.expediteursAutorises,
            contrats: contexte.contrats(),
            lecteur: lecteurSources,
            fuseau: contexte.fuseau,
            journal: contexte.journalDesRappels,
          },
        }),
    // La boîte d'où partent les commandes suit les réponses de leurs fournisseurs.
    ...(toutes.some(({ commandes: autre }) => autre?.brouillonsDans === id)
      ? { suiviDesCommandes: { journal: contexte.journalDesCommandes, fuseau: contexte.fuseau } }
      : {}),
    // Les devis envoyés sont reconnus par la même lecture que les devis transférés.
    ...(relances === false
      ? {}
      : { relances: { lecteur: lecteurPdf, modele: modeleDeDevis(), ...lEnvoi(boite, contexte) } }),
  };
}

/** Les modèles Claude, ou null sans clé d'API : le service relève alors sans trier. */
function lesModeles({ claude, fichierDesReponsesFrequentes }: Configuration): Modeles | null {
  if (claude === null) {
    console.log('Tri désactivé : ANTHROPIC_API_KEY absente.');
    return null;
  }
  const client = new Anthropic({
    apiKey: claude.cleDApi,
    ...(claude.urlDeLApi === undefined ? {} : { baseURL: claude.urlDeLApi }),
  });
  if (claude.urlDeLApi !== undefined) console.log(`API Claude : ${claude.urlDeLApi}`);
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
    classeur: creerLeClasseurDeReponsesClaude(envoyer, { modele: claude.modeleDeTri }),
  };
}

async function demarrer(): Promise<void> {
  const configuration = lireLaConfiguration(process.env);
  const lireUnFichier = (chemin: string) => readFileSync(chemin, 'utf8');
  const configurationDesBoites = lireLesBoites(process.env, lireUnFichier);
  // Lu avant toute requête : un calendrier faux empêche le service de démarrer.
  const calendrier = lireLeCalendrier(process.env, lireUnFichier);
  const tableau = lireLaConfigurationDuTableauDeBord(
    process.env,
    configurationDesBoites,
    lireUnFichier,
    (chemin) => readFileSync(chemin),
  );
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
  let configurationDesCommandes: ConfigurationDesCommandes | undefined;
  const lesCommandes = () =>
    (configurationDesCommandes ??= lireLaConfigurationDesCommandes(
      process.env,
      lireUnFichier,
      (chemin) => readFileSync(chemin),
    ));
  let configurationDesContrats: EmpreinteSource | undefined;
  const lesContrats = () =>
    (configurationDesContrats ??= lireLaConfigurationDesContrats(process.env, lireUnFichier));
  const journalDuTableauDeBord = creerLeJournalDuTableauDeBordPostgres(pool);
  const boites = configurationDesBoites.map((boite) =>
    versLaBoiteGeree(boite, {
      toutes: configurationDesBoites,
      modeleDeDevis: lireLeModele,
      commandes: lesCommandes,
      journalDesCommandes: creerLeJournalDesCommandesPostgres(pool),
      journalDuTableauDeBord,
      contrats: lesContrats,
      journalDesRappels: creerLeJournalDesRappelsPostgres(pool),
      fuseau: calendrier.fuseau,
      envoiDesRelances: configuration.envoiDesRelances,
      signalerUnePanne,
    }),
  );
  for (const { id, relances } of boites) {
    if (relances === undefined) continue;
    const mode = relances.envoi === undefined ? 'en brouillon' : 'envoyées au client';
    console.log(`Relances de la boîte ${id} : ${mode}.`);
  }
  if (!configuration.envoiDesRelances) {
    console.log('Envoi des relances coupé (ENVOI_DES_RELANCES) : brouillons seulement.');
  }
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
    tableauDeBord: creerLeTableauDeBord({
      configuration: tableau.configuration,
      journal: journalDuTableauDeBord,
      // Un message interne, à la direction : il part quel que soit l'interrupteur des relances.
      expediteur: creerLExpediteurDuTableauDeBord({
        serveur: {
          ...tableau.boite.smtp,
          utilisateur: tableau.boite.imap.utilisateur,
          motDePasse: tableau.boite.imap.motDePasse,
        },
        expediteur: { nom: tableau.boite.nom, adresse: tableau.boite.adresse },
        copierDansLesEnvoyes: creerLaCopieDansLesEnvoyes(tableau.boite.imap),
        signalerUnePanne,
      }),
      ouvreur: ouvreurGabaritXlsx,
      horloge: horlogeSysteme,
      fuseau: calendrier.fuseau,
      signalerUnePanne,
    }),
    signalerUnePanne,
  });
  console.log(
    `Tableau de bord : chaque lundi, depuis ${tableau.boite.id}, à ${tableau.configuration.destinataires.map(({ adresse }) => adresse).join(', ')}.`,
  );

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
