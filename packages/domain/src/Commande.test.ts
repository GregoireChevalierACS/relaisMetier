import { describe, expect, it } from 'vitest';

import {
  messageDesBonsRefuses,
  messageDuRefusDeLExport,
  numeroDuBon,
  objetDuBon,
  texteDuBon,
  type RefusDeLExport,
} from './Commande.js';

describe('numeroDuBon', () => {
  it('reprend le numéro du devis, suivi du rang du fournisseur', () => {
    expect(numeroDuBon('D-2027-0001', 1)).toBe('BC-2027-0001-1');
    expect(numeroDuBon('D-2027-0001', 2)).toBe('BC-2027-0001-2');
  });

  it('ne remplace que le préfixe du devis', () => {
    expect(numeroDuBon('2027-D-0001', 1)).toBe('2027-D-0001-1');
  });
});

describe('le mail du bon', () => {
  it('nomme le bon dans l’objet, et le devis dans le texte', () => {
    expect(objetDuBon('BC-2027-0001-1')).toBe('Commande BC-2027-0001-1');
    expect(texteDuBon('BC-2027-0001-1', 'D-2027-0001')).toBe(
      [
        'Bonjour,',
        'Veuillez trouver ci-joint notre bon de commande BC-2027-0001-1, pour le chantier de notre devis D-2027-0001.',
        'Merci de nous confirmer la disponibilité des articles et la date de livraison.',
        'Cordialement,',
      ].join('\n\n'),
    );
  });
});

describe('messageDuRefusDeLExport', () => {
  const A_LA_MAIN = 'Aucun bon de commande n’a été préparé : passez ces commandes à la main.';

  it.each<[RefusDeLExport, string]>([
    [
      { kind: 'expediteur-non-autorise', adresse: 'pirate@exemple.test' },
      'Export transféré par pirate@exemple.test, qui n’est pas autorisé à faire préparer des commandes.',
    ],
    [
      { kind: 'aucun-classeur' },
      'Aucun classeur Excel joint : transférez l’export des devis signés, en .xlsx.',
    ],
    [
      { kind: 'plusieurs-classeurs', fichiers: ['a.xlsx', 'b.xlsx'] },
      'Plusieurs classeurs joints (« a.xlsx », « b.xlsx ») : transférez l’export seul.',
    ],
    [
      { kind: 'classeur-illisible', fichier: 'export.xlsx' },
      '« export.xlsx » n’a pas pu être lu : le fichier est abîmé, ou n’est pas un classeur Excel.',
    ],
    [
      {
        kind: 'export-modifie',
        fichier: 'export.xlsx',
        details: ['onglet « Lignes » introuvable', 'colonne ajoutée'],
      },
      '« export.xlsx » n’a pas la structure de l’export des devis signés (onglet « Lignes » introuvable ; colonne ajoutée). Le logiciel de devis a peut-être changé son export : faites mettre à jour config/commandes.json.',
    ],
    [
      { kind: 'aucun-devis', fichier: 'export.xlsx' },
      '« export.xlsx » ne contient aucune ligne de devis à commander.',
    ],
  ])('explique le refus %j, et dit quoi faire', (refus, debut) => {
    expect(messageDuRefusDeLExport(refus)).toBe(`${debut} ${A_LA_MAIN}`);
  });
});

describe('messageDesBonsRefuses', () => {
  it('dit combien de bons ont été préparés, et lesquels manquent', () => {
    expect(
      messageDesBonsRefuses(
        [
          { kind: 'fournisseur-inconnu', devis: 'D-2027-0001', fournisseur: 'Inconnu SA' },
          {
            kind: 'bon-invalide',
            numero: 'BC-2027-0003-1',
            details: ['36 articles pour 20 lignes'],
          },
        ],
        2,
      ),
    ).toBe(
      '2 bon(s) préparé(s), en brouillon. Non préparés, à passer à la main : devis D-2027-0001 : fournisseur « Inconnu SA » absent de config/commandes.json ; BC-2027-0003-1 : 36 articles pour 20 lignes.',
    );
  });

  it('dit qu’aucun bon n’a été préparé', () => {
    expect(
      messageDesBonsRefuses([{ kind: 'bon-invalide', numero: 'BC-1', details: ['a', 'b'] }], 0),
    ).toBe('Aucun bon n’a été préparé. Non préparés, à passer à la main : BC-1 : a ; b.');
  });

  it('dit quelles signatures ne sont pas comptées au tableau de bord', () => {
    expect(
      messageDesBonsRefuses([], 3, [
        { devis: 'D-1', valeur: 'hier' },
        { devis: 'D-2', valeur: '' },
      ]),
    ).toBe(
      '3 bon(s) préparé(s), en brouillon. Date de signature illisible, à compter à la main au tableau de bord : D-1 (« hier »), D-2 («  »).',
    );
    expect(
      messageDesBonsRefuses([{ kind: 'fournisseur-inconnu', devis: 'D-1', fournisseur: 'X' }], 0, [
        { devis: 'D-1', valeur: 'hier' },
      ]),
    ).toBe(
      'Aucun bon n’a été préparé. Non préparés, à passer à la main : devis D-1 : fournisseur « X » absent de config/commandes.json. Date de signature illisible, à compter à la main au tableau de bord : D-1 (« hier »).',
    );
  });
});
