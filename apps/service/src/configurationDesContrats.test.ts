import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COLONNES_DES_CONTRATS } from '@relaismetier/application';
import { describe, expect, it } from 'vitest';

import { ConfigurationInvalide } from './configuration.js';
import {
  FICHIER_DES_CONTRATS_PAR_DEFAUT,
  lireLaConfigurationDesContrats,
} from './configurationDesContrats.js';

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));

describe('lireLaConfigurationDesContrats', () => {
  it('lit config/contrats.json par défaut, qui nomme toutes les colonnes lues', () => {
    expect(FICHIER_DES_CONTRATS_PAR_DEFAUT).toBe('config/contrats.json');
    const empreinte = lireLaConfigurationDesContrats({}, (chemin) =>
      readFileSync(join(RACINE, chemin), 'utf8'),
    );
    expect(empreinte.onglet).toBe('Contrats');
    expect(COLONNES_DES_CONTRATS.every((colonne) => empreinte.entetes.includes(colonne))).toBe(
      true,
    );
  });

  const lire = (contenu: string) => () =>
    lireLaConfigurationDesContrats({ FICHIER_DES_CONTRATS: 'contrats.json' }, (chemin) => {
      expect(chemin).toBe('contrats.json');
      return contenu;
    });

  it.each([
    ['un fichier qui n’est pas du JSON', '{', '- fichier illisible, ou qui n’est pas du JSON'],
    [
      'un onglet vide',
      JSON.stringify({ export: { onglet: '', entetes: ['N° contrat'] } }),
      '- export.onglet est obligatoire',
    ],
    [
      'une clé inconnue',
      JSON.stringify({ export: { onglet: 'Contrats', entetes: ['N° contrat'] }, autre: 1 }),
      'Unrecognized key',
    ],
    [
      'des colonnes manquantes',
      JSON.stringify({ export: { onglet: 'Contrats', entetes: ['N° contrat', 'Client'] } }),
      '- export.entetes doit nommer les colonnes « Courriel », « Équipement », « Dernière visite », « Rendez-vous », « Heure du rendez-vous »',
    ],
  ])('refuse %s, en nommant le fichier', (_cas, contenu, probleme) => {
    expect(lire(contenu)).toThrow(ConfigurationInvalide);
    expect(lire(contenu)).toThrow('Configuration des contrats invalide (contrats.json) :\n');
    expect(lire(contenu)).toThrow(probleme);
  });
});
