import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ajouterJours,
  dimancheDePaques,
  estOuvre,
  heureDans,
  jourDans,
  joursFeries,
  premierJourOuvre,
  type Calendrier,
} from './Calendrier.js';

const PARIS: Calendrier = { fuseau: 'Europe/Paris', absences: [] };

/** Un jour quelconque entre 1950 et 2150. */
const unJour = fc
  .integer({ min: Date.UTC(1950, 0, 1), max: Date.UTC(2150, 11, 31) })
  .map((instant) => new Date(instant).toISOString().slice(0, 10));

describe('ajouterJours', () => {
  it.each([
    ['2027-02-09', 3, '2027-02-12'],
    ['2027-02-26', 3, '2027-03-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2027-12-30', 3, '2028-01-02'],
    ['2027-03-01', -1, '2027-02-28'],
  ])('%s + %i jours = %s', (jour, jours, attendu) => {
    expect(ajouterJours(jour, jours)).toBe(attendu);
  });
});

describe('jourDans', () => {
  it.each([
    ['2027-02-09T09:00:00Z', 'Europe/Paris', '2027-02-09'],
    // 23 h 30 UTC en hiver : déjà le lendemain à Paris (UTC+1).
    ['2027-02-09T23:30:00Z', 'Europe/Paris', '2027-02-10'],
    // 22 h 30 UTC en été : déjà le lendemain à Paris (UTC+2).
    ['2027-07-01T22:30:00Z', 'Europe/Paris', '2027-07-02'],
    ['2027-07-01T22:30:00Z', 'UTC', '2027-07-01'],
  ])('%s, dans le fuseau %s, est le %s', (instant, fuseau, attendu) => {
    expect(jourDans(fuseau, Date.parse(instant))).toBe(attendu);
  });
});

describe('heureDans', () => {
  it.each([
    ['2027-02-09T07:59:00Z', 'Europe/Paris', 8],
    ['2027-02-09T08:00:00Z', 'Europe/Paris', 9],
    ['2027-07-01T07:00:00Z', 'Europe/Paris', 9],
    ['2027-02-09T23:30:00Z', 'Europe/Paris', 0],
    ['2027-02-09T23:30:00Z', 'UTC', 23],
  ])('%s, dans le fuseau %s, est %i h', (instant, fuseau, attendu) => {
    expect(heureDans(fuseau, Date.parse(instant))).toBe(attendu);
  });
});

describe('dimancheDePaques', () => {
  it.each([
    // Les bornes du calendrier grégorien (22 mars, 25 avril) et les années où la règle simple de
    // Gauss se trompe (1954, 1981, 2049).
    [1818, '1818-03-22'],
    [2285, '2285-03-22'],
    [1943, '1943-04-25'],
    [2038, '2038-04-25'],
    [1954, '1954-04-18'],
    [1981, '1981-04-19'],
    [2049, '2049-04-18'],
    // Années où la somme sous le modulo 30 serait négative sans sa constante.
    [1995, '1995-04-16'],
    [2014, '2014-04-20'],
    [2000, '2000-04-23'],
    [2008, '2008-03-23'],
    [2011, '2011-04-24'],
    [2016, '2016-03-27'],
    [2018, '2018-04-01'],
    [2019, '2019-04-21'],
    [2024, '2024-03-31'],
    [2025, '2025-04-20'],
    [2026, '2026-04-05'],
    [2027, '2027-03-28'],
    [2028, '2028-04-16'],
    [2029, '2029-04-01'],
    [2030, '2030-04-21'],
  ])('%i : %s', (annee, attendu) => {
    expect(dimancheDePaques(annee)).toBe(attendu);
  });

  it('tombe toujours un dimanche, entre le 22 mars et le 25 avril', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1583, max: 4099 }), (annee) => {
        const paques = dimancheDePaques(annee);
        expect(new Date(`${paques}T00:00:00Z`).getUTCDay()).toBe(0);
        expect(paques >= `${String(annee)}-03-22` && paques <= `${String(annee)}-04-25`).toBe(true);
      }),
    );
  });
});

describe('joursFeries', () => {
  it('donne les onze jours fériés de 2027', () => {
    expect(joursFeries(2027)).toEqual([
      '2027-01-01',
      '2027-03-29',
      '2027-05-01',
      '2027-05-08',
      '2027-05-06',
      '2027-05-17',
      '2027-07-14',
      '2027-08-15',
      '2027-11-01',
      '2027-11-11',
      '2027-12-25',
    ]);
  });
});

describe('estOuvre', () => {
  const conges: Calendrier = {
    fuseau: 'Europe/Paris',
    absences: [{ du: '2027-02-15', au: '2027-02-26' }],
  };

  it.each([
    ['un mardi', '2027-02-09', PARIS, true],
    ['un vendredi', '2027-02-12', PARIS, true],
    ['un samedi', '2027-02-13', PARIS, false],
    ['un dimanche', '2027-02-14', PARIS, false],
    ['l’Ascension, un jeudi', '2027-05-06', PARIS, false],
    ['le lundi de Pentecôte', '2027-05-17', PARIS, false],
    ['le 11 novembre 2026, un mercredi', '2026-11-11', PARIS, false],
    ['la veille d’une absence', '2027-02-12', conges, true],
    ['le premier jour d’une absence', '2027-02-15', conges, false],
    ['un jour pendant une absence', '2027-02-19', conges, false],
    ['le dernier jour d’une absence', '2027-02-26', conges, false],
    ['le lendemain ouvré d’une absence', '2027-03-01', conges, true],
  ])('%s (%s) : %s', (_cas, jour, calendrier, attendu) => {
    expect(estOuvre(jour, calendrier)).toBe(attendu);
  });
});

describe('premierJourOuvre', () => {
  it.each([
    ['un jour ouvré reste le même', '2027-02-09', '2027-02-09'],
    ['un samedi donne le lundi', '2027-02-13', '2027-02-15'],
    ['l’Ascension donne le vendredi', '2027-05-06', '2027-05-07'],
    ['le samedi 8 mai donne le lundi', '2027-05-08', '2027-05-10'],
    ['le vendredi 24 décembre 2027 reste le même', '2027-12-24', '2027-12-24'],
    ['le samedi 25 décembre 2027 donne le lundi 27', '2027-12-25', '2027-12-27'],
  ])('%s', (_cas, jour, attendu) => {
    expect(premierJourOuvre(jour, PARIS)).toBe(attendu);
  });

  it('saute une absence et le week-end qui la suit', () => {
    const conges: Calendrier = { ...PARIS, absences: [{ du: '2027-02-15', au: '2027-02-26' }] };
    expect(premierJourOuvre('2027-02-19', conges)).toBe('2027-03-01');
  });

  it('donne le premier jour ouvré à partir du jour donné, pas plus tard', () => {
    fc.assert(
      fc.property(unJour, (jour) => {
        const ouvre = premierJourOuvre(jour, PARIS);
        expect(ouvre >= jour).toBe(true);
        expect(estOuvre(ouvre, PARIS)).toBe(true);
        for (let veille = jour; veille < ouvre; veille = ajouterJours(veille, 1)) {
          expect(estOuvre(veille, PARIS)).toBe(false);
        }
      }),
    );
  });
});
