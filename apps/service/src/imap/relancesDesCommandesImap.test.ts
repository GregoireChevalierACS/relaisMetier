import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import type { Horloge } from '@mailhelper/application';
import { unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import { creerLesRelances, type BoiteGeree } from '@relaismetier/application';
import {
  JournalDesCommandesEnMemoire,
  JournalDesRelancesEnMemoire,
} from '@relaismetier/application/testing';
import { ajouterJours } from '@relaismetier/domain';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { describe, expect, it, vi } from 'vitest';

import { lireLeModeleDeDevis } from '../modeleDeDevis.js';

// De bout en bout, contre un vrai serveur IMAP (GreenMail) : la boîte commandes@ du jeu, ses 6 bons
// envoyés et les 10 réponses des fournisseurs, relevée chaque jour à 10 h pendant un mois. Seul le
// bon resté sans nouvelles est relancé, aux jours qu'attend le manifeste du jeu.

const connexion = (utilisateur: string): ConnexionImap => ({
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
  securise: false,
  utilisateur,
  motDePasse: 'test',
});

async function avecUnClient<T>(acces: ConnexionImap, agir: (client: ImapFlow) => Promise<T>) {
  const client = new ImapFlow({
    host: acces.hote,
    port: acces.port,
    secure: false,
    auth: { user: acces.utilisateur, pass: acces.motDePasse },
    logger: false,
  });
  await client.connect();
  try {
    return await agir(client);
  } finally {
    await client.logout();
  }
}

const MODELE = lireLeModeleDeDevis(
  {
    FICHIER_DU_MODELE_DE_DEVIS: fileURLToPath(
      new URL('../../../../config/modeles/devis.json', import.meta.url),
    ),
  },
  (chemin) => readFileSync(chemin, 'utf8'),
);

describe('relances des commandes sans nouvelles, par IMAP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const { manifeste } = jeu;
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const bons = manifeste.transfertsDExports[0]?.attendu.bons ?? [];

  it('relance le seul bon resté sans nouvelles, aux jours attendus', async () => {
    const commandes = connexion(`commandes-${randomUUID()}@exemple.test`);
    const date = (contenu: Buffer) => new Date(/^Date: (.+)$/m.exec(contenu.toString())?.[1] ?? 0);
    await avecUnClient(commandes, async (client) => {
      await client.mailboxCreate('Sent');
      for (const { fichier } of manifeste.bonsEnvoyes) {
        const contenu = fichiers.get(fichier) ?? Buffer.alloc(0);
        await client.append('Sent', contenu, ['\\Seen'], date(contenu));
      }
      for (const { fichier } of manifeste.courriels.filter(({ boite }) => boite === 'commandes')) {
        const contenu = fichiers.get(fichier) ?? Buffer.alloc(0);
        await client.append('INBOX', contenu, [], date(contenu));
      }
    });

    const journalDesCommandes = new JournalDesCommandesEnMemoire();
    for (const { numero, devis, fournisseur, a } of bons) {
      await journalDesCommandes.reserverLaCommande({
        numero,
        boite: 'commandes',
        devis,
        fournisseur,
        a,
        prepareeLe: Date.parse('2027-02-26T07:30:00Z'),
      });
    }
    const boite: BoiteGeree = {
      id: 'commandes',
      adresse: commandes.utilisateur,
      parallelisme: 1,
      reception: creerLaBoiteImap({ connexion: commandes }),
      envoyes: creerLaBoiteImap({ connexion: commandes, dossier: 'envoyes' }),
      depositaire: creerLeDepositaireImap({
        connexion: commandes,
        expediteur: { nom: 'Atelier Thermique Démo', adresse: commandes.utilisateur },
      }),
      relances: { lecteur: lecteurPdf, modele: MODELE },
      suiviDesCommandes: { journal: journalDesCommandes, fuseau: 'Europe/Paris' },
    };
    let instant = 0;
    const horloge: Horloge = { maintenant: () => unInstant(instant) };
    const signalerUnePanne = vi.fn();
    const relances = creerLesRelances({
      boites: [boite],
      journal: new JournalDesRelancesEnMemoire(),
      horloge,
      calendrier: { fuseau: 'Europe/Paris', absences: [] },
      signalerUnePanne,
    });

    const parJour: Record<string, number> = {};
    for (let jour = '2027-02-26'; jour <= '2027-03-31'; jour = ajouterJours(jour, 1)) {
      instant = Date.parse(`${jour}T09:00:00Z`);
      const compte = await relances.relancer('commandes');
      expect(compte).toMatchObject({ ok: true, value: { echecs: 0 } });
      if (compte.ok && compte.value.relances > 0) parJour[jour] = compte.value.relances;
    }
    expect(signalerUnePanne).not.toHaveBeenCalled();
    const attendu: Record<string, number> = {};
    for (const jour of manifeste.relancesDesCommandes.flatMap(({ jours }) => jours)) {
      attendu[jour] = (attendu[jour] ?? 0) + 1;
    }
    expect(parJour).toEqual(attendu);

    const brouillons = await avecUnClient(commandes, async (client) => {
      const dossier = (await client.list()).find(({ specialUse }) => specialUse === '\\Drafts');
      if (dossier === undefined) return [];
      await client.mailboxOpen(dossier.path);
      const sources: Buffer[] = [];
      for await (const message of client.fetch('1:*', { source: true })) {
        if (message.source !== undefined) sources.push(message.source);
      }
      return Promise.all(sources.map((source) => simpleParser(source)));
    });
    const relancees = manifeste.relancesDesCommandes.filter(({ jours }) => jours.length > 0);
    expect(brouillons.map(({ subject }) => subject)).toEqual(
      relancees.flatMap(({ commande, jours }) => jours.map(() => `Relance : commande ${commande}`)),
    );
    for (const brouillon of brouillons) {
      const a = brouillon.to && 'value' in brouillon.to ? brouillon.to.value[0]?.address : null;
      expect(a).toBe(relancees[0]?.a);
    }
  }, 120_000);
});
