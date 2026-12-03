import { randomUUID } from 'node:crypto';

import { unCourriel, unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, type ConnexionImap } from '@mailhelper/imap';
import { describe, expect, it, vi } from 'vitest';

import {
  creerLExpediteurDuTableauDeBord,
  creerLExpediteurSmtp,
  type ServeurSmtp,
} from './expediteurSmtp.js';

// Contre le serveur SMTP de GreenMail, qui distribue chaque message à son destinataire : la boîte
// du client est lue ensuite par IMAP, comme il la lirait.

const HOTE = process.env['GREENMAIL_HOTE'] ?? '127.0.0.1';
const SERVEUR: ServeurSmtp = {
  hote: HOTE,
  port: Number(process.env['GREENMAIL_PORT_SMTP'] ?? '3025'),
  securise: false,
  utilisateur: 'devis@atelier-thermique.test',
  motDePasse: 'test',
};
const boiteDe = (utilisateur: string): ConnexionImap => ({
  hote: HOTE,
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
  securise: false,
  utilisateur,
  motDePasse: 'test',
});

const EXPEDITEUR = { nom: 'Atelier Thermique Démo', adresse: 'devis@atelier-thermique.test' };
const uneRelance = (adresse: string) => ({
  a: unCourriel({ expediteur: { nom: 'Mme Claire Girard', adresse } }).expediteur,
  objet: 'Relance : votre devis D-2027-0001 (Remplacement de chaudière)',
  corps: 'Bonjour,\n\nAvez-vous pu prendre connaissance de notre devis ?\n\nCordialement,',
});

describe('expéditeur SMTP des relances', () => {
  it('envoie la relance au client, et range le même message dans les envoyés', async () => {
    const client = `client-${randomUUID()}@exemple.test`;
    const copies: Buffer[] = [];
    const expediteur = creerLExpediteurSmtp({
      serveur: SERVEUR,
      expediteur: EXPEDITEUR,
      copierDansLesEnvoyes: (message) => {
        copies.push(message);
        return Promise.resolve();
      },
      signalerUnePanne: vi.fn(),
    });

    await expediteur.envoyer(uneRelance(client));

    const { courriels } = await creerLaBoiteImap({ connexion: boiteDe(client) }).listerLesRecents({
      depuis: unInstant(Date.parse('2020-01-01T00:00:00Z')),
      limite: 10,
    });
    expect(courriels).toHaveLength(1);
    expect(courriels[0]).toMatchObject({
      expediteur: EXPEDITEUR,
      objet: 'Relance : votre devis D-2027-0001 (Remplacement de chaudière)',
      corps: 'Bonjour,\n\nAvez-vous pu prendre connaissance de notre devis ?\n\nCordialement,',
    });
    expect(copies).toHaveLength(1);
    const messageId = /^Message-ID: (.+)$/im.exec(copies[0]?.toString() ?? '')?.[1];
    expect(messageId).toMatch(/^<.+@.+>\r?$/);
  });

  it('signale une copie qui échoue, sans faire échouer l’envoi déjà parti', async () => {
    const signalerUnePanne = vi.fn();
    const panne = new Error('IMAP injoignable');
    const expediteur = creerLExpediteurSmtp({
      serveur: SERVEUR,
      expediteur: EXPEDITEUR,
      copierDansLesEnvoyes: () => Promise.reject(panne),
      signalerUnePanne,
    });
    await expect(
      expediteur.envoyer(uneRelance(`client-${randomUUID()}@exemple.test`)),
    ).resolves.toBeUndefined();
    expect(signalerUnePanne).toHaveBeenCalledWith(panne);
  });

  it('échoue quand le serveur SMTP est injoignable, sans rien copier', async () => {
    const copierDansLesEnvoyes = vi.fn(() => Promise.resolve());
    const expediteur = creerLExpediteurSmtp({
      serveur: { ...SERVEUR, port: 1 },
      expediteur: { nom: null, adresse: EXPEDITEUR.adresse },
      copierDansLesEnvoyes,
      signalerUnePanne: vi.fn(),
    });
    await expect(expediteur.envoyer(uneRelance('client@exemple.test'))).rejects.toThrow();
    expect(copierDansLesEnvoyes).not.toHaveBeenCalled();
  });
});

describe('expéditeur SMTP du tableau de bord', () => {
  it('envoie le tableau à chaque destinataire, le classeur joint', async () => {
    const [direction, gerant] = [randomUUID(), randomUUID()].map((id) => `${id}@exemple.test`);
    const copies: Buffer[] = [];
    const expediteur = creerLExpediteurDuTableauDeBord({
      serveur: SERVEUR,
      expediteur: EXPEDITEUR,
      copierDansLesEnvoyes: (message) => {
        copies.push(message);
        return Promise.resolve();
      },
      signalerUnePanne: vi.fn(),
    });
    const destinataire = (adresse: string) =>
      unCourriel({ expediteur: { nom: 'Direction', adresse } }).expediteur;

    await expediteur.envoyer({
      a: [destinataire(direction ?? ''), destinataire(gerant ?? '')],
      objet: 'Tableau de bord de la semaine du 22 février 2027 au 28 février 2027',
      corps: 'Bonjour,',
      classeur: {
        nom: 'tableau-de-bord-2027-02-22.xlsx',
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        contenu: new Uint8Array([1, 2, 3]),
      },
    });

    for (const adresse of [direction, gerant]) {
      const { courriels } = await creerLaBoiteImap({
        connexion: boiteDe(adresse ?? ''),
      }).listerLesRecents({ depuis: unInstant(Date.parse('2020-01-01T00:00:00Z')), limite: 10 });
      expect(courriels).toHaveLength(1);
      expect(courriels[0]?.piecesJointes.map(({ nom, contenu }) => [nom, [...contenu]])).toEqual([
        ['tableau-de-bord-2027-02-22.xlsx', [1, 2, 3]],
      ]);
    }
    expect(copies).toHaveLength(1);
  });
});
