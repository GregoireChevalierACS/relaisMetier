import { describe, expect, it } from 'vitest';

import type { DevisLu } from './Accompagnement.js';
import {
  dateEnToutesLettres,
  finDeValidite,
  objetDeLaRelance,
  objetDeLaRelanceDeCommande,
  texteDeLaRelance,
  texteDeLaRelanceDeCommande,
} from './TexteDeRelance.js';

const DEVIS: DevisLu = {
  numero: 'D-2027-0001',
  date: '2027-02-01',
  validiteEnJours: 30,
  objet: 'Remplacement de chaudière',
  client: 'Mme Claire Girard',
  courrielDuClient: 'claire.girard@exemple.test',
  totalHt: 100_000,
  totalTtc: 110_000,
  resteACharge: 60_000,
};

describe('dateEnToutesLettres', () => {
  it.each([
    ['2027-02-01', '1er février 2027'],
    ['2027-02-09', '9 février 2027'],
    ['2027-01-31', '31 janvier 2027'],
    ['2027-12-25', '25 décembre 2027'],
    ['2027-08-15', '15 août 2027'],
  ])('%s → %s', (jour, attendu) => {
    expect(dateEnToutesLettres(jour)).toBe(attendu);
  });
});

describe('finDeValidite', () => {
  it('ajoute la durée de validité à la date du devis', () => {
    expect(finDeValidite(DEVIS)).toBe('2027-03-03');
  });
});

describe('objetDeLaRelance', () => {
  it('nomme le devis et son objet', () => {
    expect(objetDeLaRelance(DEVIS)).toBe(
      'Relance : votre devis D-2027-0001 (Remplacement de chaudière)',
    );
  });
});

describe('texteDeLaRelance', () => {
  it('rappelle le devis à la première relance', () => {
    expect(texteDeLaRelance(1, DEVIS, '2027-02-04')).toBe(
      [
        'Bonjour,',
        'Nous vous avons adressé le 1er février 2027 notre devis D-2027-0001 : Remplacement de chaudière. Avez-vous pu en prendre connaissance ?',
        'Nous restons à votre disposition pour toute question, ou pour l’adapter à votre projet.',
        'Cordialement,',
      ].join('\n\n'),
    );
  });

  it('propose d’en parler à la deuxième', () => {
    expect(texteDeLaRelance(2, DEVIS, '2027-02-11')).toBe(
      [
        'Bonjour,',
        'Je me permets de revenir vers vous au sujet de notre devis D-2027-0001 du 1er février 2027 : Remplacement de chaudière.',
        'Souhaitez-vous que nous en parlions, par téléphone ou lors d’une visite ?',
        'Cordialement,',
      ].join('\n\n'),
    );
  });

  it.each([
    ['avant la fin de validité', '2027-02-22'],
    ['le dernier jour de validité', '2027-03-03'],
  ])('annonce la dernière relance et la fin de validité, %s', (_cas, aujourdhui) => {
    expect(texteDeLaRelance(3, DEVIS, aujourdhui)).toBe(
      [
        'Bonjour,',
        'Sans nouvelles de votre part, voici notre dernier message au sujet de notre devis D-2027-0001 du 1er février 2027 : Remplacement de chaudière.',
        'Il reste valable jusqu’au 3 mars 2027. N’hésitez pas à nous répondre si votre projet tient toujours.',
        'Cordialement,',
      ].join('\n\n'),
    );
  });

  it('propose un nouveau devis quand celui-ci n’est plus valable', () => {
    expect(texteDeLaRelance(3, DEVIS, '2027-03-04')).toContain(
      'Sa validité a pris fin le 3 mars 2027 : nous pouvons vous en établir un nouveau si votre projet tient toujours.',
    );
  });
});

describe('relance d’une commande', () => {
  it('nomme la commande dans l’objet', () => {
    expect(objetDeLaRelanceDeCommande('BC-2027-0003-1')).toBe('Relance : commande BC-2027-0003-1');
  });

  it.each([
    [
      1,
      [
        'Nous vous avons adressé le 26 février 2027 notre commande BC-2027-0003-1.',
        'Pouvez-vous nous en confirmer la bonne réception, et la date de livraison ?',
      ],
    ],
    [
      2,
      [
        'Sans nouvelles de notre commande BC-2027-0003-1 du 26 février 2027, pouvez-vous nous dire où elle en est ?',
      ],
    ],
    [
      3,
      [
        'Notre commande BC-2027-0003-1 du 26 février 2027 attend toujours votre confirmation.',
        'Sans réponse de votre part, nous devrons nous adresser à un autre fournisseur.',
      ],
    ],
  ] as const)('écrit la relance %i', (rang, paragraphes) => {
    expect(texteDeLaRelanceDeCommande(rang, 'BC-2027-0003-1', '2027-02-26')).toBe(
      ['Bonjour,', ...paragraphes, 'Cordialement,'].join('\n\n'),
    );
  });
});
