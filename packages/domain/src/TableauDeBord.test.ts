import { describe, expect, it } from 'vitest';

import {
  indicateursParSemaine,
  lundiDe,
  objetDuTableauDeBord,
  SEMAINES_DU_TABLEAU,
  semaineEcoulee,
  semaineEnToutesLettres,
  semainesEcoulees,
  texteDuTableauDeBord,
} from './TableauDeBord.js';

// Le 1er mars 2027 est un lundi, le 28 février un dimanche.

describe('lundiDe', () => {
  it('donne le lundi de la semaine, le dimanche la clôturant', () => {
    expect(lundiDe('2027-03-01')).toBe('2027-03-01');
    expect(lundiDe('2027-03-03')).toBe('2027-03-01');
    expect(lundiDe('2027-03-06')).toBe('2027-03-01');
    expect(lundiDe('2027-03-07')).toBe('2027-03-01');
    expect(lundiDe('2027-03-08')).toBe('2027-03-08');
    expect(lundiDe('2027-02-28')).toBe('2027-02-22');
  });
});

describe('semaineEcoulee', () => {
  it('est, du lundi au dimanche, la semaine complète d’avant', () => {
    expect(semaineEcoulee('2027-03-01')).toEqual({ du: '2027-02-22', au: '2027-02-28' });
    expect(semaineEcoulee('2027-03-07')).toEqual({ du: '2027-02-22', au: '2027-02-28' });
  });
});

describe('semainesEcoulees', () => {
  it('donne, un lundi, la semaine qui s’est terminée la veille, et celles d’avant', () => {
    expect(semainesEcoulees('2027-03-01', 2)).toEqual([
      { du: '2027-02-15', au: '2027-02-21' },
      { du: '2027-02-22', au: '2027-02-28' },
    ]);
  });

  it('ne compte jamais la semaine en cours, même le dimanche', () => {
    expect(semainesEcoulees('2027-03-07', 1)).toEqual([{ du: '2027-02-22', au: '2027-02-28' }]);
  });

  it('passe d’une année à l’autre', () => {
    expect(semainesEcoulees('2027-01-04', 1)).toEqual([{ du: '2026-12-28', au: '2027-01-03' }]);
  });

  it('reprend huit semaines dans le classeur', () => {
    const semaines = semainesEcoulees('2027-03-01', SEMAINES_DU_TABLEAU);
    expect(semaines).toHaveLength(8);
    expect(semaines[0]).toEqual({ du: '2027-01-04', au: '2027-01-10' });
  });
});

describe('indicateursParSemaine', () => {
  it('compte chaque fait dans sa semaine, bornes comprises', () => {
    const semaines = semainesEcoulees('2027-03-01', 2);
    expect(
      indicateursParSemaine(
        {
          envois: ['2027-02-14', '2027-02-15', '2027-02-21', '2027-02-22'],
          relances: ['2027-02-28', '2027-03-01'],
          signatures: ['2027-02-16', '2027-02-23', '2027-02-24'],
        },
        semaines,
      ),
    ).toEqual([
      { semaine: semaines[0], devisEnvoyes: 2, relances: 0, devisSignes: 1 },
      { semaine: semaines[1], devisEnvoyes: 1, relances: 1, devisSignes: 2 },
    ]);
  });
});

describe('textes du tableau de bord', () => {
  const semaine = { du: '2027-02-22', au: '2027-02-28' };

  it('nomme la semaine dans l’objet', () => {
    expect(semaineEnToutesLettres({ du: '2027-03-01', au: '2027-03-07' })).toBe(
      'du 1er mars 2027 au 7 mars 2027',
    );
    expect(objetDuTableauDeBord(semaine)).toBe(
      'Tableau de bord de la semaine du 22 février 2027 au 28 février 2027',
    );
  });

  it('donne les chiffres de la semaine dans le message', () => {
    expect(texteDuTableauDeBord({ semaine, devisEnvoyes: 3, relances: 2, devisSignes: 1 })).toBe(
      [
        'Bonjour,',
        'Voici le tableau de bord de la semaine du 22 février 2027 au 28 février 2027 :',
        '- devis envoyés : 3\n- relances faites : 2\n- devis signés : 1',
        'Le classeur joint reprend les 8 dernières semaines.',
        'Ce message part automatiquement chaque lundi.',
      ].join('\n\n'),
    );
  });
});
