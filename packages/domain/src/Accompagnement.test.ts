import { describe, expect, it } from 'vitest';

import {
  expediteurAutorise,
  messageDuRefus,
  objetDuBrouillon,
  totauxCoherents,
  type DevisLu,
} from './Accompagnement.js';

const unDevis = (surcharges: Partial<DevisLu> = {}): DevisLu => ({
  numero: 'D-2027-0001',
  date: '2027-02-01',
  validiteEnJours: 90,
  objet: 'Remplacement de chaudière',
  client: 'Mme Claire Girard',
  courrielDuClient: 'claire.girard@exemple.test',
  totalHt: 486_600,
  totalTtc: 513_363,
  resteACharge: 446_363,
  ...surcharges,
});

describe('expediteurAutorise', () => {
  it('accepte une adresse autorisée, sans tenir compte de la casse', () => {
    expect(expediteurAutorise('Direction@Atelier.test', ['direction@atelier.test'])).toBe(true);
    expect(
      expediteurAutorise('direction@atelier.test', ['autre@a.test', 'DIRECTION@atelier.test']),
    ).toBe(true);
  });

  it('refuse toute autre adresse, et tout le monde sans liste', () => {
    expect(expediteurAutorise('pirate@exemple.test', ['direction@atelier.test'])).toBe(false);
    expect(expediteurAutorise('direction@atelier.test', [])).toBe(false);
  });
});

describe('totauxCoherents', () => {
  it('accepte des totaux qui montent du HT au TTC puis descendent au reste à charge', () => {
    expect(totauxCoherents(unDevis())).toBe(true);
    expect(totauxCoherents(unDevis({ totalHt: 0, totalTtc: 0, resteACharge: 0 }))).toBe(true);
    expect(totauxCoherents(unDevis({ totalHt: 100, totalTtc: 100, resteACharge: 100 }))).toBe(true);
  });

  it.each([
    ['un HT négatif', { totalHt: -1 }],
    ['un HT supérieur au TTC', { totalHt: 513_364 }],
    ['un reste à charge négatif', { resteACharge: -1 }],
    ['un reste à charge supérieur au TTC', { resteACharge: 513_364 }],
  ])('refuse %s', (_cas, surcharges) => {
    expect(totauxCoherents(unDevis(surcharges))).toBe(false);
  });
});

describe('objetDuBrouillon', () => {
  it('donne le numéro et l’objet du devis', () => {
    expect(objetDuBrouillon(unDevis())).toBe('Votre devis D-2027-0001 : Remplacement de chaudière');
  });
});

describe('messageDuRefus', () => {
  it('nomme les libellés introuvables et déplacés, et dit quoi faire', () => {
    expect(
      messageDuRefus({
        kind: 'mise-en-page-inconnue',
        fichier: 'D-2027-0001-v2.pdf',
        introuvables: ['N°', 'Total TTC'],
        deplaces: ['Tél.'],
        sansTexte: false,
      }),
    ).toBe(
      'Le devis « D-2027-0001-v2.pdf » n’a pas été lu : sa mise en page ne correspond pas au modèle de lecture (libellés introuvables : « N° », « Total TTC » ; libellés déplacés : « Tél. »). Aucun brouillon n’a été préparé : envoyez ce devis à la main. Si le logiciel de devis a changé, le modèle (config/modeles/devis.json) doit être mis à jour.',
    );
  });

  it('ne cite que les libellés introuvables, ou que les déplacés', () => {
    const refus = { kind: 'mise-en-page-inconnue', fichier: 'a.pdf', sansTexte: false } as const;
    expect(messageDuRefus({ ...refus, introuvables: ['N°'], deplaces: [] })).toContain(
      '(libellés introuvables : « N° »)',
    );
    expect(messageDuRefus({ ...refus, introuvables: [], deplaces: ['Tél.'] })).toContain(
      '(libellés déplacés : « Tél. »)',
    );
  });

  it.each([
    [
      { kind: 'expediteur-non-autorise', adresse: 'pirate@exemple.test' },
      'Transfert ignoré : pirate@exemple.test ne fait pas partie des adresses autorisées à faire préparer un devis.',
    ],
    [
      { kind: 'aucun-pdf' },
      'Aucun devis PDF joint au courriel transféré : joignez le PDF du devis, puis transférez-le à nouveau.',
    ],
    [
      { kind: 'plusieurs-pdf', fichiers: ['a.pdf', 'b.pdf'] },
      'Plusieurs PDF joints (« a.pdf », « b.pdf ») : transférez un seul devis par courriel.',
    ],
    [
      { kind: 'pdf-illisible', fichier: 'a.pdf' },
      'Le fichier « a.pdf » n’est pas un PDF lisible. Aucun brouillon n’a été préparé : envoyez ce devis à la main.',
    ],
    [
      {
        kind: 'mise-en-page-inconnue',
        fichier: 'a.pdf',
        introuvables: [],
        deplaces: [],
        sansTexte: true,
      },
      'Le devis « a.pdf » ne contient aucun texte (PDF scanné ?) : il ne peut pas être lu. Aucun brouillon n’a été préparé : envoyez ce devis à la main.',
    ],
    [
      { kind: 'champs-illisibles', fichier: 'a.pdf', champs: ['totalTtc', 'date'] },
      'Le devis « a.pdf » n’a pas été lu : champs vides ou illisibles (« totalTtc », « date »). Aucun brouillon n’a été préparé : envoyez ce devis à la main.',
    ],
    [
      { kind: 'totaux-incoherents', fichier: 'a.pdf' },
      'Le devis « a.pdf » n’a pas été lu : ses totaux sont incohérents (HT, TTC, reste à charge). Aucun brouillon n’a été préparé : envoyez ce devis à la main.',
    ],
    [
      { kind: 'client-sans-adresse', fichier: 'a.pdf' },
      'Le devis « a.pdf » ne donne pas d’adresse de courriel valide pour le client. Aucun brouillon n’a été préparé : envoyez ce devis à la main.',
    ],
  ] as const)('explique le refus %j', (refus, message) => {
    expect(messageDuRefus(refus)).toBe(message);
  });
});
