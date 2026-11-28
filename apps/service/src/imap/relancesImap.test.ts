import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import type { Horloge } from '@mailhelper/application';
import { unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import { creerLesRelances, type BoiteGeree } from '@relaismetier/application';
import { JournalDesRelancesEnMemoire } from '@relaismetier/application/testing';
import { ajouterJours } from '@relaismetier/domain';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { describe, expect, it, vi } from 'vitest';

import { lireLeModeleDeDevis } from '../modeleDeDevis.js';

// De bout en bout, contre un vrai serveur IMAP (GreenMail) : les 8 devis du dossier « Envoyés » du
// jeu synthétique, deux clients qui répondent, et le service relevé chaque jour à 10 h pendant
// deux mois et demi. Les relances attendues sont écrites à la main, d'après le calendrier.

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

const lireLesBrouillons = (acces: ConnexionImap) =>
  avecUnClient(acces, async (client) => {
    const dossier = (await client.list()).find(
      ({ specialUse, path }) => specialUse === '\\Drafts' || path === 'Drafts',
    );
    if (dossier === undefined) return [];
    await client.mailboxOpen(dossier.path);
    const sources: Buffer[] = [];
    for await (const message of client.fetch('1:*', { source: true })) {
      if (message.source !== undefined) sources.push(message.source);
    }
    return Promise.all(sources.map((source) => simpleParser(source)));
  });

/** La réponse d'un client à son devis, telle qu'elle arrive dans la boîte. */
const uneReponse = (de: string, le: string): Buffer =>
  Buffer.from(
    [
      `Message-ID: <reponse-${randomUUID()}@exemple.test>`,
      `Date: ${new Date(le).toUTCString()}`,
      `From: ${de}`,
      'To: devis@atelier-thermique.test',
      'Subject: RE: Votre devis',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Bonjour, nous acceptons le devis. Quand pouvez-vous passer ?',
      '',
    ].join('\r\n'),
  );

const MODELE = lireLeModeleDeDevis(
  {
    FICHIER_DU_MODELE_DE_DEVIS: fileURLToPath(
      new URL('../../../../config/modeles/devis.json', import.meta.url),
    ),
  },
  (chemin) => readFileSync(chemin, 'utf8'),
);

/**
 * Les relances attendues, jour par jour. Échéances J+3, J+10 et J+21, reportées au lundi quand
 * elles tombent un week-end. D-2027-0002 n'est jamais relancé (réponse avant J+3), D-2027-0003
 * une seule fois (réponse après la première relance).
 */
const ATTENDUES: Readonly<Record<string, readonly string[]>> = {
  'D-2027-0001': ['2027-02-04', '2027-02-11', '2027-02-22'],
  'D-2027-0003': ['2027-02-10'],
  'D-2027-0004': ['2027-02-15', '2027-02-22', '2027-03-03'],
  'D-2027-0005': ['2027-02-16', '2027-02-23', '2027-03-08'],
  'D-2027-0006': ['2027-02-19', '2027-02-26', '2027-03-09'],
  'D-2027-0007': ['2027-02-22', '2027-03-01', '2027-03-12'],
  'D-2027-0008': ['2027-02-25', '2027-03-04', '2027-03-15'],
};

describe('relances des devis envoyés, par IMAP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const clientDe = (numero: string) =>
    jeu.manifeste.envoyes.find(({ devis }) => devis === numero)?.destinataire ?? '';

  it('relance chaque devis sans réponse à J+3, J+10 et J+21, et jamais un client qui a répondu', async () => {
    const devis = connexion(`devis-${randomUUID()}@exemple.test`);
    await avecUnClient(devis, async (client) => {
      await client.mailboxCreate('Sent');
      for (const { fichier, envoyeLe } of jeu.manifeste.envoyes) {
        await client.append(
          'Sent',
          fichiers.get(fichier) ?? Buffer.alloc(0),
          [],
          new Date(envoyeLe),
        );
      }
      const reponses = [
        { de: clientDe('D-2027-0002'), le: '2027-02-06T14:00:00Z' },
        { de: clientDe('D-2027-0003'), le: '2027-02-12T14:00:00Z' },
      ];
      for (const { de, le } of reponses) {
        await client.append('INBOX', uneReponse(de, le), [], new Date(le));
      }
    });

    const boite: BoiteGeree = {
      id: 'devis',
      adresse: devis.utilisateur,
      parallelisme: 2,
      reception: creerLaBoiteImap({ connexion: devis }),
      envoyes: creerLaBoiteImap({ connexion: devis, dossier: 'envoyes' }),
      depositaire: creerLeDepositaireImap({
        connexion: devis,
        expediteur: { nom: 'Atelier Thermique Démo', adresse: devis.utilisateur },
      }),
      relances: { lecteur: lecteurPdf, modele: MODELE },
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

    const parJour = new Map<string, number>();
    for (let jour = '2027-02-01'; jour <= '2027-04-15'; jour = ajouterJours(jour, 1)) {
      instant = Date.parse(`${jour}T09:00:00Z`);
      const compte = await relances.relancer('devis');
      expect(compte).toMatchObject({ ok: true, value: { echecs: 0, pdfNonLus: 0 } });
      if (compte.ok && compte.value.relances > 0) parJour.set(jour, compte.value.relances);
    }
    expect(signalerUnePanne).not.toHaveBeenCalled();

    const attenduParJour = new Map<string, number>();
    for (const jours of Object.values(ATTENDUES)) {
      for (const jour of jours) attenduParJour.set(jour, (attenduParJour.get(jour) ?? 0) + 1);
    }
    expect(Object.fromEntries([...parJour].sort())).toEqual(
      Object.fromEntries([...attenduParJour].sort()),
    );

    // Rejouée le même jour, la relève ne refait rien.
    expect(await relances.relancer('devis')).toMatchObject({ ok: true, value: { relances: 0 } });

    const brouillons = await lireLesBrouillons(devis);
    for (const [numero, jours] of Object.entries(ATTENDUES)) {
      const siens = brouillons.filter(({ subject }) =>
        subject?.startsWith(`Relance : votre devis ${numero} (`),
      );
      expect(siens).toHaveLength(jours.length);
      for (const brouillon of siens) {
        const a = brouillon.to && 'value' in brouillon.to ? brouillon.to.value[0]?.address : null;
        expect(a).toBe(clientDe(numero));
        expect(brouillon.attachments).toEqual([]);
      }
    }
    expect(brouillons).toHaveLength(Object.values(ATTENDUES).flat().length);
  }, 120_000);
});
