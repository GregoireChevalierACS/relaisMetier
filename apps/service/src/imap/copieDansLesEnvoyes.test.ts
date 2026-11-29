import { randomUUID } from 'node:crypto';

import type { ConnexionImap } from '@mailhelper/imap';
import { ImapFlow } from 'imapflow';
import { describe, expect, it } from 'vitest';

import { creerLaCopieDansLesEnvoyes } from './copieDansLesEnvoyes.js';

const uneBoite = (): ConnexionImap => ({
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
  securise: false,
  utilisateur: `devis-${randomUUID()}@exemple.test`,
  motDePasse: 'test',
});

async function avecUnClient<T>(boite: ConnexionImap, agir: (client: ImapFlow) => Promise<T>) {
  const client = new ImapFlow({
    host: boite.hote,
    port: boite.port,
    secure: false,
    auth: { user: boite.utilisateur, pass: boite.motDePasse },
    logger: false,
  });
  await client.connect();
  try {
    return await agir(client);
  } finally {
    await client.logout();
  }
}

const MESSAGE = Buffer.from(
  [
    'Message-ID: <relance-1@atelier-thermique.test>',
    'From: devis@atelier-thermique.test',
    'To: claire.girard@exemple.test',
    'Subject: Relance',
    '',
    'Bonjour,',
    '',
  ].join('\r\n'),
);

describe('copie dans les envoyés', () => {
  it('range le message, déjà lu, dans le dossier des envoyés', async () => {
    const boite = uneBoite();
    await avecUnClient(boite, (client) => client.mailboxCreate('Sent'));

    await creerLaCopieDansLesEnvoyes(boite)(MESSAGE);

    const ranges = await avecUnClient(boite, async (client) => {
      await client.mailboxOpen('Sent');
      const messages = [];
      for await (const { source, flags } of client.fetch('1:*', { source: true, flags: true })) {
        messages.push({ source: source?.toString(), lu: flags?.has('\\Seen') });
      }
      return messages;
    });
    expect(ranges).toEqual([{ source: MESSAGE.toString(), lu: true }]);
  });

  it('échoue dans une boîte sans dossier des envoyés, sans en créer', async () => {
    const boite = uneBoite();
    await expect(creerLaCopieDansLesEnvoyes(boite)(MESSAGE)).rejects.toThrow(
      'Aucun dossier \\Sent dans cette boîte.',
    );
    const dossiers = await avecUnClient(boite, (client) => client.list());
    expect(dossiers.map(({ path }) => path)).toEqual(['INBOX']);
  });
});
