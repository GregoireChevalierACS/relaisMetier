import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lecteurSources, ouvreurGabaritXlsx } from '@findandfill/adapters-fichiers';
import { texteCellule } from '@findandfill/domain';
import { unCourriel, unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, type ConnexionImap } from '@mailhelper/imap';
import { creerLeTableauDeBord } from '@relaismetier/application';
import { unDevisLu, unEnvoiDeDevis } from '@relaismetier/application/testing';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ConfigurationDeBoite } from '../configurationDesBoites.js';
import { lireLaConfigurationDuTableauDeBord } from '../configurationDuTableauDeBord.js';
import { creerLeJournalDesRelancesPostgres } from '../database/journalDesRelancesPostgres.js';
import { creerLeJournalDuTableauDeBordPostgres } from '../database/journalDuTableauDeBordPostgres.js';
import { migrer } from '../database/migrations.js';
import { uneBaseDeTest, type BaseDeTest } from '../database/testing/baseDeTest.js';
import { creerLaCopieDansLesEnvoyes } from '../imap/copieDansLesEnvoyes.js';
import { creerLExpediteurDuTableauDeBord } from './expediteurSmtp.js';

// De bout en bout : les faits du jeu synthétique (devis envoyés, relances faites, signatures)
// sont inscrits dans PostgreSQL ; le lundi du jeu, le tableau de bord est rempli dans le gabarit
// versionné et envoyé par le SMTP de GreenMail. Le classeur reçu est relu par le lecteur de
// FindAndFill et comparé au manifeste, dont chaque chiffre se recompte à la main.

const HOTE = process.env['GREENMAIL_HOTE'] ?? '127.0.0.1';
const PORT_IMAP = Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143');
const PORT_SMTP = Number(process.env['GREENMAIL_PORT_SMTP'] ?? '3025');
const connexion = (utilisateur: string): ConnexionImap => ({
  hote: HOTE,
  port: PORT_IMAP,
  securise: false,
  utilisateur,
  motDePasse: 'test',
});

/** Ouvre une session IMAP sur la boîte, le temps d'agir. */
async function avecUnClient<T>(utilisateur: string, agir: (client: ImapFlow) => Promise<T>) {
  const client = new ImapFlow({
    host: HOTE,
    port: PORT_IMAP,
    secure: false,
    auth: { user: utilisateur, pass: 'test' },
    logger: false,
  });
  await client.connect();
  try {
    return await agir(client);
  } finally {
    await client.logout();
  }
}

const RACINE = fileURLToPath(new URL('../../../../', import.meta.url));

const bases: BaseDeTest[] = [];
afterEach(async () => {
  await Promise.all(bases.splice(0).map((base) => base.fermer()));
});

describe('tableau de bord du lundi, par SMTP', async () => {
  const { manifeste } = await genererLeJeu(GRAINE_PAR_DEFAUT);

  it('envoie à la direction le classeur des huit semaines, tel que le jeu le recompte', async () => {
    const base = await uneBaseDeTest();
    bases.push(base);
    await migrer(base.pool);
    const relances = creerLeJournalDesRelancesPostgres(base.pool);
    const journal = creerLeJournalDuTableauDeBordPostgres(base.pool);

    // Les faits du jeu, tels que les relèves et l'export des devis signés les auraient notés.
    await relances.inscrireLesEnvois(
      manifeste.envoyes.map(({ devis, boite, messageId, envoyeLe }) =>
        unEnvoiDeDevis({
          boite,
          idCourriel: messageId,
          envoyeLe: Date.parse(envoyeLe),
          devis: unDevisLu({ numero: devis }),
        }),
      ),
    );
    for (const { devis, boite, jours } of manifeste.relances) {
      for (const [index, jour] of jours.entries()) {
        const rang = index === 0 ? 1 : index === 1 ? 2 : 3;
        await relances.reserverLaRelance(
          { boite, numero: devis, rang },
          Date.parse(`${jour}T09:00:00Z`),
        );
      }
    }
    await journal.noterLesSignatures(
      manifeste.exports.devisSignes.attendu.map(({ numero, dateDeSignature }) => ({
        devis: numero,
        signeLe: dateDeSignature,
      })),
    );

    // La configuration versionnée, envoyée depuis une boîte et à une adresse propres au test.
    const depuis = `devis-${randomUUID()}@exemple.test`;
    const direction = `direction-${randomUUID()}@exemple.test`;
    // GreenMail ne crée pas de dossier « Envoyés » : l'envoi y range sa copie.
    await avecUnClient(depuis, (client) => client.mailboxCreate('Sent'));
    const boite: ConfigurationDeBoite = {
      id: 'devis',
      adresse: depuis,
      nom: 'Atelier Thermique Démo',
      parallelisme: 1,
      imap: connexion(depuis),
      accompagnement: null,
      commandes: null,
      rappels: null,
      relances: false,
      smtp: { hote: HOTE, port: PORT_SMTP, securise: false },
    };
    const { configuration } = lireLaConfigurationDuTableauDeBord(
      {},
      [boite],
      (chemin) => readFileSync(join(RACINE, chemin), 'utf8'),
      (chemin) => readFileSync(join(RACINE, chemin)),
    );
    const signalerUnePanne = vi.fn();
    const tableauDeBord = creerLeTableauDeBord({
      configuration: {
        ...configuration,
        destinataires: [
          unCourriel({ expediteur: { nom: 'Direction', adresse: direction } }).expediteur,
        ],
      },
      journal,
      expediteur: creerLExpediteurDuTableauDeBord({
        serveur: {
          hote: HOTE,
          port: PORT_SMTP,
          securise: false,
          utilisateur: depuis,
          motDePasse: 'test',
        },
        expediteur: { nom: boite.nom, adresse: depuis },
        copierDansLesEnvoyes: creerLaCopieDansLesEnvoyes(boite.imap),
        signalerUnePanne,
      }),
      ouvreur: ouvreurGabaritXlsx,
      // Le lundi du jeu, 8 h à Paris.
      horloge: {
        maintenant: () => unInstant(Date.parse(`${manifeste.tableauDeBord.envoyeLe}T07:00:00Z`)),
      },
      fuseau: 'Europe/Paris',
      signalerUnePanne,
    });

    const { semaines } = manifeste.tableauDeBord;
    const derniere = semaines[semaines.length - 1];
    expect(await tableauDeBord.envoyer()).toEqual({
      ok: true,
      value: {
        semaine: { du: derniere?.du, au: derniere?.au },
        envoye: true,
        devisEnvoyes: derniere?.devisEnvoyes,
        relances: derniere?.relances,
        devisSignes: derniere?.devisSignes,
      },
    });
    // Rejoué par n8n : rien ne repart.
    expect(await tableauDeBord.envoyer()).toMatchObject({ ok: true, value: { envoye: false } });
    expect(signalerUnePanne).not.toHaveBeenCalled();
    const copies = await avecUnClient(depuis, async (client) => {
      await client.mailboxOpen('Sent');
      return client.mailbox === false ? 0 : client.mailbox.exists;
    });
    expect(copies).toBe(1);

    const { courriels } = await creerLaBoiteImap({
      connexion: connexion(direction),
    }).listerLesRecents({ depuis: unInstant(Date.parse('2020-01-01T00:00:00Z')), limite: 10 });
    expect(courriels).toHaveLength(1);
    const [courriel] = courriels;
    expect(courriel?.objet).toBe(
      'Tableau de bord de la semaine du 22 février 2027 au 28 février 2027',
    );
    const [piece] = courriel?.piecesJointes ?? [];
    expect(piece?.nom).toBe('tableau-de-bord-2027-02-22.xlsx');
    const classeur = await lecteurSources.lire({
      nom: piece?.nom ?? '',
      octets: piece?.contenu ?? new Uint8Array(),
    });
    const lignes = classeur.feuilles.find(({ nom }) => nom === 'Tableau de bord')?.lignes ?? [];
    // Lignes et colonnes du gabarit, comptées à partir de 1.
    const cellule = (ligne: number, colonne: number) =>
      texteCellule(lignes[ligne - 1]?.[colonne - 1] ?? null);

    expect([4, 5, 6, 7, 8].map((ligne) => cellule(ligne, 2))).toEqual([
      derniere?.du,
      derniere?.au,
      String(derniere?.devisEnvoyes),
      String(derniere?.relances),
      String(derniere?.devisSignes),
    ]);
    expect(
      semaines.map((_, rang) => [1, 2, 3, 4, 5].map((colonne) => cellule(12 + rang, colonne))),
    ).toEqual(
      semaines.map(({ du, au, devisEnvoyes, relances: faites, devisSignes }) => [
        du,
        au,
        String(devisEnvoyes),
        String(faites),
        String(devisSignes),
      ]),
    );
  }, 60_000);
});
