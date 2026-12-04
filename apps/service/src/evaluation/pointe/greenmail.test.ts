import { randomUUID } from 'node:crypto';

import { ImapFlow } from 'imapflow';
import { afterEach, describe, expect, it } from 'vitest';

import { ouvrirLesBoitesDeTest, type BoitesDeTest } from './greenmail.js';

// De bout en bout, contre GreenMail (docker compose up -d greenmail, ou le service de la CI).
const SERVEUR = {
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
};

const eml = (objet: string) =>
  Buffer.from(`From: client@exemple.test\r\nSubject: ${objet}\r\n\r\nBonjour\r\n`);

/** Nombre de messages par dossier, lu par une connexion indépendante. */
async function contenu(adresse: string): Promise<Record<string, number>> {
  const client = new ImapFlow({
    host: SERVEUR.hote,
    port: SERVEUR.port,
    secure: false,
    auth: { user: adresse, pass: 'pointe' },
    logger: false,
  });
  await client.connect();
  try {
    const dossiers: Record<string, number> = {};
    for (const { path } of await client.list()) {
      dossiers[path] = (await client.mailboxOpen(path)).exists;
    }
    return dossiers;
  } finally {
    await client.logout();
  }
}

let boites: BoitesDeTest | undefined;
afterEach(async () => {
  await boites?.fermer();
  boites = undefined;
});

describe('boîtes de test du banc de pointe', () => {
  it('dépose dans la réception, puis vide tous les dossiers', async () => {
    const adresse = `pointe-${randomUUID()}@atelier-thermique.test`;
    boites = ouvrirLesBoitesDeTest(SERVEUR);
    await boites.deposer(adresse, eml('Premier'));
    await boites.deposer(adresse, eml('Second'));
    // Un brouillon déposé par le service, dans un autre dossier.
    const service = new ImapFlow({
      host: SERVEUR.hote,
      port: SERVEUR.port,
      secure: false,
      auth: { user: adresse, pass: 'service' },
      logger: false,
    });
    await service.connect();
    await service.mailboxCreate('Drafts');
    await service.append('Drafts', eml('Brouillon'));
    await service.logout();
    expect(await contenu(adresse)).toEqual({ INBOX: 2, Drafts: 1 });

    await boites.vider(adresse);
    expect(await contenu(adresse)).toEqual({ INBOX: 0, Drafts: 0 });
    // Vider une boîte déjà vide ne fait rien.
    await boites.vider(adresse);
    expect(await contenu(adresse)).toEqual({ INBOX: 0, Drafts: 0 });
  });

  it('retire les plus anciens courriels de la réception', async () => {
    const adresse = `pointe-${randomUUID()}@atelier-thermique.test`;
    boites = ouvrirLesBoitesDeTest(SERVEUR);
    for (const objet of ['Un', 'Deux', 'Trois']) await boites.deposer(adresse, eml(objet));
    await boites.retirerLesPlusAnciens(adresse, 0);
    expect((await contenu(adresse))['INBOX']).toBe(3);
    await boites.retirerLesPlusAnciens(adresse, 2);
    expect((await contenu(adresse))['INBOX']).toBe(1);
  });

  it('réutilise une connexion par adresse, et se ferme sans boîte ouverte', async () => {
    boites = ouvrirLesBoitesDeTest(SERVEUR);
    await boites.fermer();
    const adresse = `pointe-${randomUUID()}@atelier-thermique.test`;
    await Promise.all([boites.deposer(adresse, eml('Un')), boites.deposer(adresse, eml('Deux'))]);
    expect((await contenu(adresse))['INBOX']).toBe(2);
  });
});
