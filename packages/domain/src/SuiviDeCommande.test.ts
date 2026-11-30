import { describe, expect, it } from 'vitest';

import {
  descriptionDuSuivi,
  issueDeLaReponse,
  numerosCites,
  type ClassementDeReponse,
  type EtatDeCommande,
} from './SuiviDeCommande.js';

describe('numerosCites', () => {
  it('trouve les numéros de bon d’un texte, une fois chacun, dans l’ordre', () => {
    expect(
      numerosCites(
        'Commande BC-2027-0001-2 (et non BC-2027-0001-1). Rappel : BC-2027-0001-2, BC-2027-0007-12.',
      ),
    ).toEqual(['BC-2027-0001-2', 'BC-2027-0001-1', 'BC-2027-0007-12']);
  });

  it.each(['', 'BC-2027-0001', 'XBC-2027-0001-1', 'BC-27-0001-1', 'BC-2027-0001-1x'])(
    'ne voit aucun numéro dans « %s »',
    (texte) => {
      expect(numerosCites(texte)).toEqual([]);
    },
  );
});

describe('issueDeLaReponse', () => {
  const SIENNES = new Set(['BC-2027-0001-1', 'BC-2027-0007-2']);
  const RECUE_LE = '2027-02-26';
  const issue = (cites: readonly string[], classement: ClassementDeReponse, recueLe = RECUE_LE) =>
    issueDeLaReponse(cites, SIENNES, classement, recueLe);

  it.each<[ClassementDeReponse['nature'], EtatDeCommande]>([
    ['confirme', { kind: 'confirmee', livraisonLe: '2027-03-04' }],
    ['delai', { kind: 'delai', livraisonLe: '2027-03-04' }],
    ['rupture', { kind: 'rupture', disponibleLe: '2027-03-04' }],
  ])('met à jour la commande citée par une réponse « %s »', (nature, etat) => {
    expect(issue(['BC-2027-0001-1'], { nature, date: '2027-03-04' })).toEqual({
      kind: 'mise-a-jour',
      numero: 'BC-2027-0001-1',
      etat,
    });
  });

  it('accepte une date annoncée le jour même de la réponse', () => {
    expect(issue(['BC-2027-0001-1'], { nature: 'confirme', date: RECUE_LE })).toMatchObject({
      kind: 'mise-a-jour',
    });
  });

  it('ignore les numéros cités qui ne sont pas des commandes de ce fournisseur', () => {
    expect(
      issue(['BC-2027-0003-1', 'BC-2027-0007-2'], { nature: 'delai', date: '2027-03-09' }),
    ).toMatchObject({ kind: 'mise-a-jour', numero: 'BC-2027-0007-2' });
  });

  it.each<[string, readonly string[], ClassementDeReponse, string]>([
    [
      'aucune de ses commandes',
      ['BC-2027-0003-1'],
      { nature: 'confirme', date: '2027-03-04' },
      'aucune-commande-citee',
    ],
    [
      'deux de ses commandes',
      ['BC-2027-0001-1', 'BC-2027-0007-2'],
      { nature: 'confirme', date: '2027-03-04' },
      'plusieurs-commandes-citees',
    ],
    ['une réponse « autre »', ['BC-2027-0001-1'], { nature: 'autre', date: null }, 'autre'],
    [
      'une confirmation sans date',
      ['BC-2027-0001-1'],
      { nature: 'confirme', date: null },
      'date-manquante',
    ],
    [
      'une date antérieure à la réponse',
      ['BC-2027-0001-1'],
      { nature: 'delai', date: '2027-02-25' },
      'date-anterieure',
    ],
  ])('laisse à l’humain, sans rien changer, %s', (_cas, cites, classement, raison) => {
    expect(issue(cites, classement)).toEqual({ kind: 'laissee-a-l-humain', raison });
  });
});

describe('descriptionDuSuivi', () => {
  it.each<[EtatDeCommande, string]>([
    [{ kind: 'preparee' }, 'BC-1 : préparée, sans réponse du fournisseur'],
    [{ kind: 'confirmee', livraisonLe: '2027-03-04' }, 'BC-1 : confirmée, livraison le 04/03/2027'],
    [{ kind: 'delai', livraisonLe: '2027-03-08' }, 'BC-1 : reportée, livraison le 08/03/2027'],
    [
      { kind: 'rupture', disponibleLe: '2027-03-12' },
      'BC-1 : en rupture jusqu’au 12/03/2027, à décider',
    ],
  ])('décrit %j', (etat, texte) => {
    expect(descriptionDuSuivi('BC-1', etat)).toBe(texte);
  });
});
