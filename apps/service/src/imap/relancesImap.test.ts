import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import type { Horloge } from '@mailhelper/application';
import { unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import {
  creerLesRelances,
  type BoiteGeree,
  type ExpediteurDeRelances,
} from '@relaismetier/application';
import { JournalDesRelancesEnMemoire } from '@relaismetier/application/testing';
import { ajouterJours } from '@relaismetier/domain';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { describe, expect, it, vi } from 'vitest';

import { lireLeModeleDeDevis } from '../modeleDeDevis.js';
import { creerLExpediteurSmtp } from '../smtp/expediteurSmtp.js';
import { creerLaCopieDansLesEnvoyes } from './copieDansLesEnvoyes.js';

// De bout en bout, contre un vrai serveur IMAP et SMTP (GreenMail) : la boîte devis@ du jeu
// synthétique (ses 8 devis envoyés, les réponses des clients qui signent, les demandes des autres),
// relevée chaque jour à 10 h pendant deux mois. Les relances attendues viennent du manifeste du jeu,
// qui les calcule sans le domaine du service.

const HOTE = process.env['GREENMAIL_HOTE'] ?? '127.0.0.1';
const connexion = (utilisateur: string): ConnexionImap => ({
  hote: HOTE,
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

/** Les messages d'un dossier, tels qu'une messagerie les afficherait ; aucun si le dossier manque. */
const lireLeDossier = (acces: ConnexionImap, chemin: string): Promise<ParsedMail[]> =>
  avecUnClient(acces, async (client) => {
    if (!(await client.list()).some(({ path }) => path === chemin)) return [];
    await client.mailboxOpen(chemin);
    const sources: Buffer[] = [];
    for await (const message of client.fetch('1:*', { source: true })) {
      if (message.source !== undefined) sources.push(message.source);
    }
    return Promise.all(sources.map((source) => simpleParser(source)));
  });

const destinataire = ({ to }: ParsedMail) => (to && 'value' in to ? to.value[0]?.address : null);

const MODELE = lireLeModeleDeDevis(
  {
    FICHIER_DU_MODELE_DE_DEVIS: fileURLToPath(
      new URL('../../../../config/modeles/devis.json', import.meta.url),
    ),
  },
  (chemin) => readFileSync(chemin, 'utf8'),
);

describe('relances des devis envoyés, par IMAP et SMTP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const { manifeste } = jeu;
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const relancesAttendues = manifeste.relances.filter(({ jours }) => jours.length > 0);

  /** Une boîte devis@ neuve, chargée comme par `pnpm jeu:charger`. */
  async function uneBoiteDevisChargee(): Promise<ConnexionImap> {
    const devis = connexion(`devis-${randomUUID()}@exemple.test`);
    const date = (contenu: Buffer) => new Date(/^Date: (.+)$/m.exec(contenu.toString())?.[1] ?? 0);
    await avecUnClient(devis, async (client) => {
      await client.mailboxCreate('Sent');
      for (const { fichier } of manifeste.envoyes) {
        const contenu = fichiers.get(fichier) ?? Buffer.alloc(0);
        await client.append('Sent', contenu, ['\\Seen'], date(contenu));
      }
      const recus = [...manifeste.courriels, ...manifeste.reponsesAuxDevis].filter(
        ({ boite }) => boite === 'devis',
      );
      for (const { fichier } of recus) {
        const contenu = fichiers.get(fichier) ?? Buffer.alloc(0);
        await client.append('INBOX', contenu, [], date(contenu));
      }
    });
    return devis;
  }

  /** Une relève par jour à 10 h, heure de Paris : le nombre de relances faites chaque jour. */
  async function releverChaqueJour(boite: BoiteGeree) {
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
    for (let jour = '2027-02-01'; jour <= '2027-03-31'; jour = ajouterJours(jour, 1)) {
      instant = Date.parse(`${jour}T09:00:00Z`);
      const compte = await relances.relancer('devis');
      expect(compte).toMatchObject({ ok: true, value: { echecs: 0, pdfNonLus: 0 } });
      if (compte.ok && compte.value.relances > 0) parJour[jour] = compte.value.relances;
    }
    // Rejouée le même jour, la relève ne refait rien.
    expect(await relances.relancer('devis')).toMatchObject({ ok: true, value: { relances: 0 } });
    expect(signalerUnePanne).not.toHaveBeenCalled();
    return parJour;
  }

  const attenduParJour = (): Record<string, number> => {
    const parJour: Record<string, number> = {};
    for (const jour of manifeste.relances.flatMap(({ jours }) => jours)) {
      parJour[jour] = (parJour[jour] ?? 0) + 1;
    }
    return parJour;
  };

  const uneBoite = (devis: ConnexionImap, envoi?: ExpediteurDeRelances): BoiteGeree => ({
    id: 'devis',
    adresse: devis.utilisateur,
    parallelisme: 2,
    reception: creerLaBoiteImap({ connexion: devis }),
    envoyes: creerLaBoiteImap({ connexion: devis, dossier: 'envoyes' }),
    depositaire: creerLeDepositaireImap({
      connexion: devis,
      expediteur: { nom: 'Atelier Thermique Démo', adresse: devis.utilisateur },
    }),
    relances: { lecteur: lecteurPdf, modele: MODELE, ...(envoi === undefined ? {} : { envoi }) },
  });

  it('dépose en brouillon les relances attendues, aux jours attendus', async () => {
    const devis = await uneBoiteDevisChargee();
    expect(await releverChaqueJour(uneBoite(devis))).toEqual(attenduParJour());

    const brouillons = await lireLeDossier(devis, 'Drafts');
    for (const { devis: numero, a, jours } of manifeste.relances) {
      const siens = brouillons.filter(({ subject }) =>
        subject?.startsWith(`Relance : votre devis ${numero} (`),
      );
      expect(siens).toHaveLength(jours.length);
      for (const brouillon of siens) expect(destinataire(brouillon)).toBe(a);
    }
  }, 120_000);

  it('en mode envoi, envoie chaque relance au client et la range dans les envoyés', async () => {
    const devis = await uneBoiteDevisChargee();
    const envoi = creerLExpediteurSmtp({
      serveur: {
        hote: HOTE,
        port: Number(process.env['GREENMAIL_PORT_SMTP'] ?? '3025'),
        securise: false,
        utilisateur: devis.utilisateur,
        motDePasse: devis.motDePasse,
      },
      expediteur: { nom: 'Atelier Thermique Démo', adresse: devis.utilisateur },
      copierDansLesEnvoyes: creerLaCopieDansLesEnvoyes(devis),
      signalerUnePanne: vi.fn(),
    });
    expect(await releverChaqueJour(uneBoite(devis, envoi))).toEqual(attenduParJour());

    // Chaque client a reçu ses relances, de cette boîte-ci (les boîtes des clients servent à
    // d'autres exécutions du test) ; aucun brouillon n'a été déposé.
    for (const { devis: numero, a, jours } of manifeste.relances) {
      const recues = (await lireLeDossier(connexion(a), 'INBOX')).filter(
        ({ from, subject }) =>
          from?.value[0]?.address === devis.utilisateur &&
          subject?.startsWith(`Relance : votre devis ${numero} (`),
      );
      expect(recues).toHaveLength(jours.length);
    }
    expect(await lireLeDossier(devis, 'Drafts')).toEqual([]);
    const envoyes = await lireLeDossier(devis, 'Sent');
    const copies = envoyes.filter(({ subject }) => subject?.startsWith('Relance : '));
    expect(copies.map(destinataire).sort()).toEqual(
      relancesAttendues.flatMap(({ a, jours }) => jours.map(() => a)).sort(),
    );
    // Les copies, sans PDF joint, n'ouvrent aucune séquence : les 8 devis restent les seuls suivis.
    expect(envoyes).toHaveLength(manifeste.envoyes.length + copies.length);
  }, 120_000);
});
