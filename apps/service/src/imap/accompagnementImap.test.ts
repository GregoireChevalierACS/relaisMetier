import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import { HorlogeFixe, unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import { creerLesCasDUsageDesBoites, creerLeTri, type BoiteGeree } from '@relaismetier/application';
import {
  ClasseurScripte,
  JournalEnMemoire,
  RedacteurDAccompagnementScripte,
  RedacteurScripte,
  TrieurScripte,
} from '@relaismetier/application/testing';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { describe, expect, it, vi } from 'vitest';

import { lireLeModeleDeDevis } from '../modeleDeDevis.js';

// De bout en bout, contre un vrai serveur IMAP (GreenMail, sans authentification : chaque compte
// est créé à la première connexion) : les 9 devis transférés du jeu synthétique sont relevés,
// lus avec le modèle versionné, et donnent leurs brouillons dans une autre boîte. Seul le
// rédacteur est simulé : aucun appel payant.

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

/** Les brouillons de la boîte, tels qu'une messagerie les afficherait. */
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

const MODELE = lireLeModeleDeDevis(
  {
    FICHIER_DU_MODELE_DE_DEVIS: fileURLToPath(
      new URL('../../../../config/modeles/devis.json', import.meta.url),
    ),
  },
  (chemin) => readFileSync(chemin, 'utf8'),
);

describe('accompagnement des devis transférés, par IMAP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));

  it('donne pour chaque devis un brouillon au client, PDF joint, et refuse la variante', async () => {
    const dediee = connexion(`envoi-devis-${randomUUID()}@exemple.test`);
    const devis = connexion(`devis-${randomUUID()}@exemple.test`);
    await avecUnClient(dediee, async (client) => {
      for (const { fichier } of jeu.manifeste.transferts) {
        const source = fichiers.get(fichier) ?? Buffer.alloc(0);
        const date = /^Date: (.+)$/m.exec(source.toString())?.[1] ?? '';
        await client.append('INBOX', source, [], new Date(date));
      }
    });

    const boite: BoiteGeree = {
      id: 'envoi-devis',
      adresse: dediee.utilisateur,
      // Deux dépôts simultanés dans une boîte sans dossier des brouillons : il est créé une fois.
      parallelisme: 2,
      reception: creerLaBoiteImap({ connexion: dediee }),
      envoyes: creerLaBoiteImap({ connexion: dediee, dossier: 'envoyes' }),
      depositaire: creerLeDepositaireImap({
        connexion: dediee,
        expediteur: { nom: null, adresse: dediee.utilisateur },
      }),
      accompagnement: {
        depositaire: creerLeDepositaireImap({
          connexion: devis,
          expediteur: { nom: 'Atelier Thermique Démo', adresse: devis.utilisateur },
        }),
        expediteursAutorises: ['direction@atelier-thermique.test'],
        lecteur: lecteurPdf,
        modele: MODELE,
      },
    };
    // Avant tous les faits du jeu : la fenêtre de relevé les couvre tous.
    const horloge = new HorlogeFixe(unInstant(Date.parse('2027-01-31T00:00:00Z')));
    const journal = new JournalEnMemoire();
    const signalerUnePanne = vi.fn();
    const redacteur = new RedacteurDAccompagnementScripte();
    const releve = await creerLesCasDUsageDesBoites({
      boites: [boite],
      journal,
      horloge,
      signalerUnePanne,
    }).relever('envoi-devis');
    const tri = creerLeTri({
      boites: [boite],
      journal,
      horloge,
      modeles: {
        trieur: new TrieurScripte(),
        redacteur: new RedacteurScripte(),
        redacteurDAccompagnement: redacteur,
        classeur: new ClasseurScripte(),
      },
      signalerUnePanne,
    });

    expect(releve).toMatchObject({ ok: true, value: { nouveaux: 9, aTrier: 9 } });
    expect(await tri.trier('envoi-devis')).toMatchObject({
      ok: true,
      value: {
        traites: 9,
        brouillons: 8,
        misDeCote: 1,
        causes: [expect.stringContaining('« D-2027-0001-v2.pdf » n’a pas été lu')],
      },
    });
    expect(signalerUnePanne).not.toHaveBeenCalled();
    // Rejoué, le tri ne dépose rien de plus : chaque transfert n'est traité qu'une fois.
    expect(await tri.trier('envoi-devis')).toMatchObject({ ok: true, value: { traites: 0 } });

    const brouillons = await lireLesBrouillons(devis);
    const attendus = jeu.manifeste.transferts.flatMap(({ devis: numero, attendu }) =>
      'brouillon' in attendu ? [{ numero, ...attendu.brouillon }] : [],
    );
    expect(brouillons).toHaveLength(attendus.length);
    for (const { numero, a, pieceJointe } of attendus) {
      const brouillon = brouillons.find(({ subject }) =>
        subject?.startsWith(`Votre devis ${numero} :`),
      );
      const lu = redacteur.appels.find((devisLu) => devisLu.numero === numero);
      expect(brouillon?.from?.value[0]?.address).toBe(devis.utilisateur);
      expect(brouillon?.to && 'value' in brouillon.to ? brouillon.to.value[0]?.address : null).toBe(
        a,
      );
      expect(brouillon?.subject).toBe(`Votre devis ${numero} : ${lu?.objet ?? ''}`);
      expect(brouillon?.text?.trim()).toBe('Bonjour,\n\nVeuillez trouver ci-joint notre devis.');
      expect(brouillon?.attachments.map(({ filename }) => filename)).toEqual([pieceJointe]);
      expect(
        brouillon?.attachments[0]?.content.equals(
          fichiers.get(`devis/${pieceJointe}`) ?? Buffer.alloc(0),
        ),
      ).toBe(true);
    }
    // Rien n'est déposé dans la boîte dédiée elle-même.
    expect(await lireLesBrouillons(dediee)).toEqual([]);
  });
});
