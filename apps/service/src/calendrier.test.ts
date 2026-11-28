import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { FICHIER_DU_CALENDRIER_PAR_DEFAUT, lireLeCalendrier } from './calendrier.js';
import { ConfigurationInvalide } from './configuration.js';

const ENV = { FICHIER_DU_CALENDRIER: 'calendrier.json' };

const unFichier = (contenu: unknown) => (chemin: string) => {
  if (chemin !== 'calendrier.json') throw new Error(`fichier inattendu : ${chemin}`);
  return typeof contenu === 'string' ? contenu : JSON.stringify(contenu);
};

const lire = (contenu: unknown) => () => lireLeCalendrier(ENV, unFichier(contenu));

describe('lireLeCalendrier', () => {
  it('lit le fuseau et les absences, sans leur motif', () => {
    expect(
      lire({
        fuseau: 'Europe/Paris',
        absences: [
          { du: '2027-08-09', au: '2027-08-20', motif: 'Congés d’été' },
          { du: '2027-12-24', au: '2027-12-24' },
        ],
      })(),
    ).toEqual({
      fuseau: 'Europe/Paris',
      absences: [
        { du: '2027-08-09', au: '2027-08-20' },
        { du: '2027-12-24', au: '2027-12-24' },
      ],
    });
  });

  it('lit le calendrier versionné, par défaut', () => {
    const racine = fileURLToPath(new URL('../../../', import.meta.url));
    const calendrier = lireLeCalendrier({}, (chemin) => readFileSync(`${racine}${chemin}`, 'utf8'));
    expect(FICHIER_DU_CALENDRIER_PAR_DEFAUT).toBe('config/calendrier.json');
    expect(calendrier.fuseau).toBe('Europe/Paris');
  });

  it.each([
    ['un fichier qui n’est pas du JSON', 'pas du json', 'fichier illisible'],
    [
      'un fuseau inconnu',
      { fuseau: 'Europe/Orleans', absences: [] },
      'fuseau n’est pas un fuseau horaire connu',
    ],
    [
      'une date mal écrite',
      { fuseau: 'UTC', absences: [{ du: '09/08/2027', au: '2027-08-20' }] },
      'absences.0.du doit être une date AAAA-MM-JJ',
    ],
    [
      'une date qui n’existe pas',
      { fuseau: 'UTC', absences: [{ du: '2027-02-27', au: '2027-02-30' }] },
      'absences.0.au n’est pas une date du calendrier',
    ],
    [
      'un mois qui n’existe pas',
      { fuseau: 'UTC', absences: [{ du: '2027-13-01', au: '2027-13-02' }] },
      'absences.0.du n’est pas une date du calendrier',
    ],
    [
      'une absence à l’envers',
      { fuseau: 'UTC', absences: [{ du: '2027-08-20', au: '2027-08-09' }] },
      'absences.0 se termine avant de commencer',
    ],
    ['un champ inconnu', { fuseau: 'UTC', absences: [], feries: [] }, 'Unrecognized key'],
  ])('refuse %s, en le nommant', (_cas, contenu, message) => {
    expect(lire(contenu)).toThrow(ConfigurationInvalide);
    expect(lire(contenu)).toThrow(message);
  });
});
