import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lecteurSources, ouvreurGabaritXlsx } from '@findandfill/adapters-fichiers';
import { HorlogeFixe, unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import { creerLesCasDUsageDesBoites, creerLeTri, type BoiteGeree } from '@relaismetier/application';
import {
  JournalDesCommandesEnMemoire,
  JournalDuTableauDeBordEnMemoire,
  JournalEnMemoire,
} from '@relaismetier/application/testing';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import ExcelJS from 'exceljs';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { describe, expect, it, vi } from 'vitest';

import { lireLaConfigurationDesCommandes } from '../configurationDesCommandes.js';

// De bout en bout, contre un vrai serveur IMAP (GreenMail) : l'export des devis signés du jeu
// synthétique, transféré à envoi-commandes@, donne dans commandes@ un bon par devis et par
// fournisseur, rempli par FindAndFill dans le gabarit versionné du fournisseur. Chaque bon est
// relu par ExcelJS et comparé aux attendus du jeu. Aucun modèle de langage n'y sert.

const connexion = (utilisateur: string): ConnexionImap => ({
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
  securise: false,
  utilisateur,
  motDePasse: 'test',
});

async function avecUnClient<T>(
  { hote, port, utilisateur, motDePasse }: ConnexionImap,
  agir: (client: ImapFlow) => Promise<T>,
): Promise<T> {
  const client = new ImapFlow({
    host: hote,
    port,
    secure: false,
    auth: { user: utilisateur, pass: motDePasse },
    logger: false,
  });
  await client.connect();
  try {
    return await agir(client);
  } finally {
    await client.logout();
  }
}

const lireLesBrouillons = (acces: ConnexionImap): Promise<ParsedMail[]> =>
  avecUnClient(acces, async (client) => {
    const dossier = (await client.list()).find(({ specialUse }) => specialUse === '\\Drafts');
    if (dossier === undefined) return [];
    await client.mailboxOpen(dossier.path);
    const sources: Buffer[] = [];
    for await (const message of client.fetch('1:*', { source: true })) {
      if (message.source !== undefined) sources.push(message.source);
    }
    return Promise.all(sources.map((source) => simpleParser(source)));
  });

const RACINE = fileURLToPath(new URL('../../../../', import.meta.url));
const CONFIGURATION = lireLaConfigurationDesCommandes(
  {},
  (chemin) => readFileSync(join(RACINE, chemin), 'utf8'),
  (chemin) => readFileSync(join(RACINE, chemin)),
);

/** Où chaque gabarit attend ses articles : onglet, première ligne, colonnes. */
const ARTICLES = {
  standard: { onglet: 'Bon de commande', premiere: 12, numero: 'B4', colonnes: ['A', 'B', 'C'] },
  distritherm: { onglet: 'Commande', premiere: 9, numero: 'C4', colonnes: ['B', 'D', 'C'] },
} as const;

describe('bons de commande d’un export transféré, par IMAP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const [transfert] = jeu.manifeste.transfertsDExports;

  it('dépose un bon par devis et par fournisseur, rempli dans son gabarit, adressé au fournisseur', async () => {
    const dediee = connexion(`envoi-commandes-${randomUUID()}@exemple.test`);
    const commandes = connexion(`commandes-${randomUUID()}@exemple.test`);
    const source = fichiers.get(transfert?.fichier ?? '') ?? Buffer.alloc(0);
    await avecUnClient(dediee, (client) =>
      client.append('INBOX', source, [], new Date('2027-02-26T07:00:00Z')),
    );

    const signatures = new JournalDuTableauDeBordEnMemoire();
    const boite: BoiteGeree = {
      id: 'envoi-commandes',
      adresse: dediee.utilisateur,
      parallelisme: 1,
      reception: creerLaBoiteImap({ connexion: dediee }),
      envoyes: creerLaBoiteImap({ connexion: dediee, dossier: 'envoyes' }),
      depositaire: creerLeDepositaireImap({
        connexion: dediee,
        expediteur: { nom: null, adresse: dediee.utilisateur },
      }),
      commandes: {
        depositaire: creerLeDepositaireImap({
          connexion: commandes,
          expediteur: { nom: 'Atelier Thermique Démo', adresse: commandes.utilisateur },
        }),
        boiteDesBrouillons: 'commandes',
        expediteursAutorises: ['direction@atelier-thermique.test'],
        ...CONFIGURATION,
        lecteur: lecteurSources,
        ouvreur: ouvreurGabaritXlsx,
        fuseau: 'Europe/Paris',
        journal: new JournalDesCommandesEnMemoire(),
        signatures,
      },
    };
    const horloge = new HorlogeFixe(unInstant(Date.parse('2027-02-26T09:00:00Z')));
    const journal = new JournalEnMemoire();
    const signalerUnePanne = vi.fn();
    await creerLesCasDUsageDesBoites({
      boites: [boite],
      journal,
      horloge,
      signalerUnePanne,
    }).relever('envoi-commandes');
    // Sans clé d'API : la préparation des bons n'en demande aucune.
    const tri = creerLeTri({ boites: [boite], journal, horloge, modeles: null, signalerUnePanne });

    expect(await tri.trier('envoi-commandes')).toMatchObject({
      ok: true,
      value: { traites: 1, brouillons: 1, misDeCote: 0, causes: [] },
    });
    expect(signalerUnePanne).not.toHaveBeenCalled();
    expect(await tri.trier('envoi-commandes')).toMatchObject({ ok: true, value: { traites: 0 } });
    // Les dates de signature, lues dans le classeur, pour le tableau de bord.
    expect(Object.fromEntries(signatures.signatures)).toEqual(
      Object.fromEntries(
        jeu.manifeste.exports.devisSignes.attendu.map(({ numero, dateDeSignature }) => [
          numero,
          dateDeSignature,
        ]),
      ),
    );

    const brouillons = await lireLesBrouillons(commandes);
    const attendus = transfert?.attendu.bons ?? [];
    expect(brouillons.map(({ subject }) => subject).sort()).toEqual(
      attendus.map(({ numero }) => `Commande ${numero}`).sort(),
    );
    for (const { numero, fournisseur, a, articles, devis } of attendus) {
      const brouillon = brouillons.find(({ subject }) => subject === `Commande ${numero}`);
      expect(brouillon?.to && 'value' in brouillon.to ? brouillon.to.value[0]?.address : null).toBe(
        a,
      );
      expect(brouillon?.text).toContain(`notre devis ${devis}`);
      const [piece, ...autres] = brouillon?.attachments ?? [];
      expect(autres).toEqual([]);
      expect(piece?.filename).toBe(`${numero}.xlsx`);

      const classeur = new ExcelJS.Workbook();
      await classeur.xlsx.load(new Uint8Array(piece?.content ?? []).buffer);
      const disposition = fournisseur === 'distritherm' ? ARTICLES.distritherm : ARTICLES.standard;
      const feuille = classeur.getWorksheet(disposition.onglet);
      const valeur = (adresse: string) => feuille?.getCell(adresse).value ?? null;
      expect(valeur(disposition.numero)).toBe(numero);
      const lus = Array.from({ length: articles.length + 1 }, (_, rang) =>
        disposition.colonnes.map((colonne) =>
          valeur(`${colonne}${String(disposition.premiere + rang)}`),
        ),
      );
      expect(lus).toEqual([
        ...articles.map(({ reference, designation, quantite }) => [
          reference,
          designation,
          quantite,
        ]),
        [null, null, null],
      ]);
    }
    // Le bon standard garde son total en formule, et porte la date du jour et le chantier.
    const standard = brouillons.find(({ subject }) => subject === 'Commande BC-2027-0003-1');
    const classeur = new ExcelJS.Workbook();
    await classeur.xlsx.load(new Uint8Array(standard?.attachments[0]?.content ?? []).buffer);
    const bon = classeur.getWorksheet('Bon de commande');
    expect(bon?.getCell('B5').value).toBe('26/02/2027');
    expect(bon?.getCell('B6').value).toBe('Hydro Pièces');
    expect(bon?.getCell('B9').value).toBe('D-2027-0003');
    expect(bon?.getCell('C33').value).toMatchObject({ formula: 'SUM(C12:C31)' });
  }, 60_000);
});
