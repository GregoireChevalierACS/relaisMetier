import type { ProblemeDeFormulaire } from '@findandfill/domain';
import { describe, expect, it } from 'vitest';

import { decrireLeProblemeDuModele } from './modeleDeFormulaire.js';

describe('decrireLeProblemeDuModele', () => {
  it.each<[ProblemeDeFormulaire, string]>([
    [{ nature: 'formulaire-vide' }, 'ne remplit rien'],
    [{ nature: 'identifiant-en-double', quoi: 'element', id: 'x' }, 'identifiant « x » en double'],
    [{ nature: 'entetes-vides', source: 'devis' }, 'source « devis » sans en-tête'],
    [
      { nature: 'entete-en-double', source: 'devis', entete: 'Client' },
      'source « devis » : en-tête « Client » en double',
    ],
    [
      { nature: 'source-inconnue', element: 'x', source: 'contrats' },
      '« x » : source « contrats » inconnue (devis ou lignes)',
    ],
    [
      { nature: 'colonne-inconnue', element: 'x', colonne: 'Prix' },
      '« x » : colonne « Prix » absente de la source',
    ],
    [
      { nature: 'parametre-inconnu', element: 'x', parametre: 'devis' },
      '« x » : paramètre « devis » non déclaré',
    ],
    [{ nature: 'tableau-sans-colonne', element: 'x' }, '« x » : tableau sans colonne'],
    [
      { nature: 'cible-invalide', element: 'x', champ: 'adresse', valeur: 'B0' },
      '« x » : adresse invalide (B0)',
    ],
  ])('décrit %j', (probleme, message) => {
    expect(decrireLeProblemeDuModele(probleme, 'devis ou lignes')).toBe(message);
  });
});
