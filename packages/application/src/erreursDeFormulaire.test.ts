import type { ErreurDePreparationDeFormulaire } from '@findandfill/application';
import type { ChangementStructure } from '@findandfill/domain';
import { describe, expect, it } from 'vitest';

import { decrireLErreurDeFormulaire, decrireLeChangement } from './erreursDeFormulaire.js';

describe('decrireLeChangement', () => {
  it.each<[ChangementStructure, string]>([
    [
      { nature: 'onglet-introuvable', onglet: 'Lignes', ongletsDisponibles: ['Devis', 'Articles'] },
      'onglet « Lignes » introuvable (onglets présents : « Devis », « Articles »)',
    ],
    [{ nature: 'entetes-introuvables' }, 'ligne d’en-têtes introuvable'],
    [{ nature: 'colonnes-ajoutees', colonnes: ['Prix'] }, 'colonnes ajoutées : « Prix »'],
    [
      { nature: 'colonnes-supprimees', colonnes: ['Quantité', 'Fournisseur'] },
      'colonnes disparues : « Quantité », « Fournisseur »',
    ],
    [
      { nature: 'colonnes-deplacees', colonnes: ['Référence'] },
      'colonnes déplacées : « Référence »',
    ],
  ])('décrit %j', (changement, texte) => {
    expect(decrireLeChangement(changement)).toBe(texte);
  });
});

describe('decrireLErreurDeFormulaire', () => {
  it.each<[ErreurDePreparationDeFormulaire, string]>([
    [{ nature: 'fichier-illisible', fichier: 'bon.xlsx', detail: 'zip' }, '« bon.xlsx » illisible'],
    [{ nature: 'source-absente', source: 'lignes' }, 'source « lignes » absente'],
    [
      {
        nature: 'structure-modifiee',
        source: 'lignes',
        changements: [
          { nature: 'entetes-introuvables' },
          { nature: 'colonnes-ajoutees', colonnes: ['Prix'] },
        ],
      },
      'export modifié (ligne d’en-têtes introuvable, colonnes ajoutées : « Prix »)',
    ],
    [
      { nature: 'parametre-manquant', element: 'numero', parametre: 'commande' },
      'paramètre « commande » manquant',
    ],
    [
      { nature: 'source-inconnue', element: 'client', source: 'contrats' },
      'source « contrats » inconnue du modèle',
    ],
    [
      { nature: 'colonne-inconnue', element: 'articles', colonne: 'Prix' },
      'colonne « Prix » inconnue',
    ],
    [
      { nature: 'onglet-cible-introuvable', element: 'articles', onglet: 'Bon' },
      'onglet « Bon » absent du gabarit',
    ],
    [{ nature: 'aucune-ligne', element: 'articles' }, 'rien à écrire pour « articles »'],
    [
      { nature: 'plusieurs-lignes', element: 'client', lignes: [2, 5] },
      'plusieurs lignes pour « client » (lignes 2, 5)',
    ],
    [
      { nature: 'trop-de-lignes', element: 'articles', lignes: 36, capacite: 20 },
      '36 articles, pour 20 lignes dans le gabarit',
    ],
    [
      {
        nature: 'valeur-illisible',
        element: 'articles',
        ligne: 4,
        colonne: 'Quantité',
        type: 'nombre',
        valeur: 'beaucoup',
      },
      'ligne 4, « Quantité » : « beaucoup » n’est pas un nombre',
    ],
    [
      { nature: 'cible-formule', element: 'numero', onglet: 'Bon', adresse: 'C33' },
      'la cellule C33 du gabarit contient une formule',
    ],
    [
      { nature: 'cible-en-double', element: 'numero', onglet: 'Bon', adresse: 'B4' },
      'la cellule B4 du gabarit est remplie deux fois',
    ],
  ])('décrit %j', (erreur, texte) => {
    expect(decrireLErreurDeFormulaire(erreur)).toBe(texte);
  });

  it.each([
    ['texte', 'un texte'],
    ['montant', 'un montant'],
    ['date', 'une date'],
  ] as const)('nomme le type %s', (type, nom) => {
    expect(
      decrireLErreurDeFormulaire({
        nature: 'valeur-illisible',
        element: 'e',
        ligne: 2,
        colonne: 'C',
        type,
        valeur: 'v',
      }),
    ).toBe(`ligne 2, « C » : « v » n’est pas ${nom}`);
  });
});
