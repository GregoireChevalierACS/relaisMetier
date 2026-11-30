import type { Horloge } from '@mailhelper/application';
import {
  BoiteEnMemoire,
  DepositaireEnMemoire,
  unCourriel,
  unInstant,
} from '@mailhelper/application/testing';
import type { Courriel } from '@mailhelper/domain';
import { describe, expect, it, vi } from 'vitest';

import { creerLesCasDUsageDesBoites, type BoiteGeree } from './boites.js';
import {
  ClasseurScripte,
  JournalDesCommandesEnMemoire,
  JournalEnMemoire,
  RedacteurDAccompagnementScripte,
  RedacteurScripte,
  TrieurScripte,
  uneCommande,
} from './testing/index.js';
import { creerLeTri } from './tri.js';

const FOURNISSEUR = 'commandes@distritherm.test';
/** Le vendredi 26 février 2027 à 15 h, heure de Paris. */
const RECUE_LE = Date.parse('2027-02-26T14:00:00Z');
const horloge: Horloge = { maintenant: () => unInstant(RECUE_LE + 3_600_000) };

const uneReponse = (id: string, objet: string, { de = FOURNISSEUR, recuLe = RECUE_LE } = {}) =>
  unCourriel({
    id,
    expediteur: { nom: 'Sandrine Morel', adresse: de },
    objet,
    corps: 'Bonjour,\n\nMerci pour votre commande.',
    recuLe,
  });

/** La boîte commandes@, deux bons de Distri'Therm préparés, et les réponses reçues. */
async function unTri(courriels: readonly Courriel[], classements: ReadonlyMap<string, unknown>) {
  const commandes = new JournalDesCommandesEnMemoire();
  await commandes.reserverLaCommande(uneCommande({ numero: 'BC-2027-0001-1' }));
  await commandes.reserverLaCommande(uneCommande({ numero: 'BC-2027-0003-1' }));
  const boite: BoiteGeree = {
    id: 'commandes',
    adresse: 'commandes@atelier-thermique.test',
    parallelisme: 1,
    reception: new BoiteEnMemoire(courriels),
    envoyes: new BoiteEnMemoire([]),
    depositaire: new DepositaireEnMemoire(),
    suiviDesCommandes: { journal: commandes, fuseau: 'Europe/Paris' },
  };
  const journal = new JournalEnMemoire();
  const signalerUnePanne = vi.fn();
  const classeur = new ClasseurScripte(classements);
  const trieur = new TrieurScripte(undefined, { reponseAttendue: false, motif: 'Information.' });
  const dependances = { boites: [boite], journal, horloge, signalerUnePanne };
  await creerLesCasDUsageDesBoites(dependances).relever('commandes');
  const tri = creerLeTri({
    ...dependances,
    modeles: {
      trieur,
      redacteur: new RedacteurScripte(),
      redacteurDAccompagnement: new RedacteurDAccompagnementScripte(),
      classeur,
    },
  });
  return { tri, commandes, classeur, trieur, signalerUnePanne };
}

const etats = async (commandes: JournalDesCommandesEnMemoire) =>
  (await commandes.lireLesCommandes('commandes')).map(({ numero, etat }) => [numero, etat]);

describe('suivi des commandes par le tri', () => {
  it('met à jour la commande citée, puis trie la réponse comme les autres courriels', async () => {
    const confirmation = uneReponse('r1', 'Confirmation de commande BC-2027-0001-1');
    const { tri, commandes, trieur } = await unTri(
      [confirmation],
      new Map([['r1', { nature: 'confirme', date: '2027-03-04' }]]),
    );
    expect(await tri.trier('commandes')).toMatchObject({
      ok: true,
      value: {
        sansReponse: 1,
        commandes: ['BC-2027-0001-1 : confirmée, livraison le 04/03/2027'],
      },
    });
    expect(await etats(commandes)).toEqual([
      ['BC-2027-0001-1', { kind: 'confirmee', livraisonLe: '2027-03-04' }],
      ['BC-2027-0003-1', { kind: 'preparee' }],
    ]);
    expect(trieur.appels).toEqual(['r1']);
  });

  it('ne classe pas un courriel qui ne vient pas d’un fournisseur de la boîte', async () => {
    const { tri, classeur } = await unTri(
      [uneReponse('r1', 'Commande BC-2027-0001-1', { de: 'client@exemple.test' })],
      new Map(),
    );
    expect(await tri.trier('commandes')).toMatchObject({ ok: true, value: { commandes: [] } });
    expect(classeur.appels).toEqual([]);
  });

  it.each([
    ['qui n’existe pas', '2027-02-30'],
    ['écrite en toutes lettres', '4 mars 2027'],
  ])('ne croit pas une date %s, et ne change rien', async (_cas, date) => {
    const { tri, commandes } = await unTri(
      [uneReponse('r1', 'Commande BC-2027-0001-1')],
      new Map([['r1', { nature: 'confirme', date }]]),
    );
    expect(await tri.trier('commandes')).toMatchObject({ ok: true, value: { commandes: [] } });
    expect((await etats(commandes))[0]).toEqual(['BC-2027-0001-1', { kind: 'preparee' }]);
  });

  it('applique les réponses successives d’un bon : la dernière fait foi', async () => {
    const recente = uneReponse('r2', 'Report de livraison - commande BC-2027-0001-1', {
      recuLe: RECUE_LE + 60_000,
    });
    const ancienne = uneReponse('r1', 'Confirmation de commande BC-2027-0001-1');
    const { tri, commandes } = await unTri(
      [recente, ancienne],
      new Map([
        ['r1', { nature: 'confirme', date: '2027-03-04' }],
        ['r2', { nature: 'delai', date: '2027-03-08' }],
      ]),
    );
    // L'ordre inverse (la plus récente traitée d'abord) est vérifié par le contrat du journal.
    expect(await tri.trier('commandes')).toMatchObject({ ok: true, value: { traites: 2 } });
    expect((await etats(commandes))[0]).toEqual([
      'BC-2027-0001-1',
      { kind: 'delai', livraisonLe: '2027-03-08' },
    ]);
  });

  it('ne note rien pour une réponse plus ancienne que la dernière enregistrée', async () => {
    const { tri, commandes } = await unTri(
      [uneReponse('r1', 'Confirmation de commande BC-2027-0001-1')],
      new Map([['r1', { nature: 'confirme', date: '2027-03-04' }]]),
    );
    const report = { kind: 'delai', livraisonLe: '2027-03-08' } as const;
    await commandes.enregistrerLaReponse('BC-2027-0001-1', report, RECUE_LE + 60_000);
    expect(await tri.trier('commandes')).toMatchObject({ ok: true, value: { commandes: [] } });
    expect((await etats(commandes))[0]).toEqual(['BC-2027-0001-1', report]);
  });

  it('consomme une tentative quand le classement sort de son schéma, sans le signaler', async () => {
    const { tri, signalerUnePanne } = await unTri(
      [uneReponse('r1', 'Commande BC-2027-0001-1')],
      new Map([['r1', { nature: 'livree' }]]),
    );
    expect(await tri.trier('commandes')).toMatchObject({
      ok: true,
      value: { aRetenter: 1, commandes: [] },
    });
    expect(signalerUnePanne).not.toHaveBeenCalled();
  });

  it('consomme une tentative et signale la panne du modèle de classement', async () => {
    const panne = new Error('surcharge');
    const { tri, signalerUnePanne, trieur } = await unTri(
      [uneReponse('r1', 'Commande BC-2027-0001-1')],
      new Map([['r1', panne]]),
    );
    expect(await tri.trier('commandes')).toMatchObject({ ok: true, value: { aRetenter: 1 } });
    expect(signalerUnePanne).toHaveBeenCalledWith(panne);
    expect(trieur.appels).toEqual([]);
  });
});
