import type { GabaritDeFormulaire, LecteurSources } from '@findandfill/application';
import type {
  Classeur,
  ModeleDeFormulaire,
  SourceDuModele,
  ValeurCellule,
} from '@findandfill/domain';
import type { DepositaireDeBrouillon, Horloge } from '@mailhelper/application';
import {
  BoiteEnMemoire,
  DepositaireEnMemoire,
  depositaireEnPanne,
  unCourriel,
  unInstant,
} from '@mailhelper/application/testing';
import type { Courriel, PieceJointe } from '@mailhelper/domain';
import { apresUnEchec } from '@relaismetier/domain';
import { describe, expect, it, vi } from 'vitest';

import { creerLesCasDUsageDesBoites } from './boites.js';
import { preparerLesCommandes, type PreparationDesCommandes } from './commandes.js';
import {
  JournalDesCommandesEnMemoire,
  JournalDuTableauDeBordEnMemoire,
  JournalEnMemoire,
  suivie,
  uneCommande,
  unTraitement,
  verifierLeContratDuJournalDesCommandes,
} from './testing/index.js';
import { creerLeTri } from './tri.js';

verifierLeContratDuJournalDesCommandes('en mémoire', () =>
  Promise.resolve(new JournalDesCommandesEnMemoire()),
);

const DIRECTION = 'direction@atelier-thermique.test';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const ENTETES_DEVIS = ['N° devis', 'Client', 'Objet', 'Date de signature'];
const ENTETES_LIGNES = ['N° devis', 'Référence', 'Désignation', 'Quantité', 'Fournisseur'];
const SOURCES: readonly SourceDuModele[] = [
  { id: 'devis', libelle: 'Devis', empreinte: { onglet: 'Devis signés', entetes: ENTETES_DEVIS } },
  { id: 'lignes', libelle: 'Lignes', empreinte: { onglet: 'Lignes', entetes: ENTETES_LIGNES } },
];

/** L'export, tel que le lecteur de FindAndFill l'aurait lu. */
const unExport = (lignes: ValeurCellule[][]): Classeur => ({
  feuilles: [
    {
      nom: 'Devis signés',
      lignes: [
        ENTETES_DEVIS,
        ['D-1', 'Claire Girard', 'Chaudière', '2027-02-20'],
        ['D-2', 'Pierre Fournier', 'Radiateurs', '24/02/2027'],
      ],
    },
    { nom: 'Lignes', lignes: [ENTETES_LIGNES, ...lignes] },
  ],
});

const EXPORTS: Readonly<Record<string, Classeur>> = {
  'export.xlsx': unExport([
    ['D-1', 'CH-24', 'Chaudière gaz', 1, 'Distri'],
    ['D-1', 'MO', 'Pose', 1, ''],
    ['D-1', 'VE-08', 'Vase', 2, 'Hydro'],
    ['D-1', 'RO-15', 'Robinet', 3, 'Distri'],
    [],
    // Une ligne plus courte que les en-têtes (cellules finales vides) : sans fournisseur.
    ['D-2', 'XX'],
    ['D-2', 'RA-15', 'Radiateur', 4, 'Hydro'],
  ]),
  'inconnu.xlsx': unExport([
    ['D-1', 'CH-24', 'Chaudière gaz', 1, 'Distri'],
    ['D-1', 'XX-1', 'Pièce', 1, 'Inconnu SA'],
  ]),
  'main-d-oeuvre.xlsx': unExport([['D-1', 'MO', 'Pose', 1, '']]),
  'sans-fournisseur.xlsx': {
    feuilles: [
      { nom: 'Devis signés', lignes: [ENTETES_DEVIS] },
      {
        nom: 'Lignes',
        lignes: [
          ['N° devis', 'Référence', 'Désignation', 'Quantité'],
          ['D-1', 'CH-24', 'Chaudière gaz', 1],
        ],
      },
    ],
  },
  'signature-illisible.xlsx': {
    feuilles: [
      {
        nom: 'Devis signés',
        lignes: [ENTETES_DEVIS, ['D-1', 'Claire Girard', 'Chaudière', 'hier'], []],
      },
      { nom: 'Lignes', lignes: [ENTETES_LIGNES, ['D-1', 'CH-24', 'Chaudière gaz', 1, 'Distri']] },
    ],
  },
  'sans-date.xlsx': {
    feuilles: [
      {
        nom: 'Devis signés',
        lignes: [
          ['N° devis', 'Client', 'Objet'],
          ['D-1', 'Claire', 'X'],
        ],
      },
      { nom: 'Lignes', lignes: [ENTETES_LIGNES, ['D-1', 'CH-24', 'Chaudière gaz', 1, 'Distri']] },
    ],
  },
  'sans-devis.xlsx': { feuilles: [{ nom: 'Lignes', lignes: [ENTETES_LIGNES] }] },
  'sans-lignes.xlsx': { feuilles: [{ nom: 'Devis signés', lignes: [ENTETES_DEVIS] }] },
  'modifie.xlsx': { feuilles: [{ nom: 'Articles', lignes: [ENTETES_LIGNES] }] },
};

const lecteur: LecteurSources = {
  lire: ({ nom }) => {
    const classeur = EXPORTS[nom];
    return classeur === undefined
      ? Promise.reject(new Error('illisible'))
      : Promise.resolve(classeur);
  },
};

/** Gabarit factice : le « classeur » rempli est le JSON des cellules écrites. */
const gabarit: GabaritDeFormulaire = {
  onglets: () => ['Bon'],
  colonne: () => new Map(),
  contenu: () => 'vide',
  ecrireDesValeurs: (cellules) =>
    Promise.resolve(
      new TextEncoder().encode(
        JSON.stringify(
          Object.fromEntries(cellules.map(({ adresse, valeur }) => [adresse, valeur])),
        ),
      ),
    ),
};

const modele = (derniereLigne = 9): ModeleDeFormulaire => ({
  nom: 'Bon',
  sources: SOURCES,
  parametres: ['commande', 'date', 'devis', 'fournisseur'],
  champs: [
    {
      id: 'numero',
      nature: 'parametre',
      parametre: 'commande',
      cible: { onglet: 'Bon', adresse: 'B1' },
    },
    { id: 'date', nature: 'parametre', parametre: 'date', cible: { onglet: 'Bon', adresse: 'B2' } },
    {
      id: 'chantier',
      nature: 'colonne',
      source: 'devis',
      filtres: [{ colonne: 'N° devis', operateur: 'egal', parametre: 'devis' }],
      colonne: 'Objet',
      type: 'texte',
      cible: { onglet: 'Bon', adresse: 'B3' },
    },
  ],
  tableaux: [
    {
      id: 'articles',
      source: 'lignes',
      filtres: [
        { colonne: 'N° devis', operateur: 'egal', parametre: 'devis' },
        { colonne: 'Fournisseur', operateur: 'egal', parametre: 'fournisseur' },
      ],
      cible: { onglet: 'Bon', premiereLigne: 5, derniereLigne },
      colonnes: [
        { colonne: 'Référence', type: 'texte', vers: 'A' },
        { colonne: 'Quantité', type: 'nombre', vers: 'C' },
      ],
    },
  ],
});

const fournisseur = (code: string, nom: string, adresse: string, derniereLigne?: number) => ({
  code,
  nom,
  adresse: unCourriel({ expediteur: { nom, adresse } }).expediteur,
  gabarit: { nom: `${code}.xlsx`, octets: new Uint8Array([1]) },
  modele: modele(derniereLigne),
});

const unePreparation = (
  surcharge: Partial<PreparationDesCommandes> = {},
): PreparationDesCommandes => ({
  depositaire: new DepositaireEnMemoire(),
  boiteDesBrouillons: 'commandes',
  expediteursAutorises: [DIRECTION],
  devis: SOURCES[0]?.empreinte ?? { entetes: [] },
  lignes: SOURCES[1]?.empreinte ?? { entetes: [] },
  fournisseurs: [
    fournisseur('distritherm', 'Distri', 'commandes@distritherm.test'),
    fournisseur('hydropieces', 'Hydro', 'ventes@hydropieces.test'),
  ],
  lecteur,
  ouvreur: { ouvrir: () => Promise.resolve(gabarit) },
  fuseau: 'Europe/Paris',
  journal: new JournalDesCommandesEnMemoire(),
  signatures: new JournalDuTableauDeBordEnMemoire(),
  ...surcharge,
});

const unClasseur = (nom: string, type = XLSX): PieceJointe => ({
  nom,
  type,
  contenu: new Uint8Array([7]),
});

const unTransfert = (piecesJointes: readonly PieceJointe[], de = DIRECTION) =>
  unCourriel({
    id: 'transfert-export',
    expediteur: { nom: 'Julien Mercier', adresse: de },
    objet: 'TR: Export des devis signés',
    piecesJointes,
  });

/** Le 26 février 2027 à 0 h 30, heure de Paris : la veille en UTC. */
const MAINTENANT = Date.parse('2027-02-25T23:30:00Z');
const horloge: Horloge = { maintenant: () => unInstant(MAINTENANT) };

function preparer(
  piecesJointes: readonly PieceJointe[] = [unClasseur('export.xlsx')],
  {
    preparation = unePreparation(),
    de = DIRECTION,
  }: {
    preparation?: PreparationDesCommandes;
    de?: string;
  } = {},
) {
  const signalerUnePanne = vi.fn();
  const { journal } = preparation;
  const etat = preparerLesCommandes(unTransfert(piecesJointes, de), {
    preparation,
    horloge,
    signalerUnePanne,
    apresUnEchec: (cause) => apresUnEchec(0, cause),
  });
  return { etat, journal, signalerUnePanne };
}

const depotsDe = ({ depositaire }: PreparationDesCommandes) =>
  depositaire instanceof DepositaireEnMemoire ? depositaire.depots : [];

const lireLeBon = (contenu: Uint8Array | undefined): unknown =>
  JSON.parse(new TextDecoder().decode(contenu));

describe('preparerLesCommandes', () => {
  it('prépare un bon par devis et par fournisseur, rempli et joint, adressé au fournisseur', async () => {
    const preparation = unePreparation();
    const { etat, journal } = preparer(undefined, { preparation });

    expect(await etat).toEqual({ kind: 'brouillon-depose', motif: '3 bon(s) de commande' });
    const depots = depotsDe(preparation);
    expect(
      depots.map(({ brouillon }) => [brouillon.a.adresse, brouillon.objet, brouillon.enReponseA]),
    ).toEqual([
      ['commandes@distritherm.test', 'Commande BC-1-1', 'transfert-export'],
      ['ventes@hydropieces.test', 'Commande BC-1-2', 'transfert-export'],
      ['ventes@hydropieces.test', 'Commande BC-2-1', 'transfert-export'],
    ]);
    expect(depots[0]?.brouillon.corps).toContain('notre bon de commande BC-1-1');
    expect(depots[0]?.piecesJointes.map(({ nom, type }) => [nom, type])).toEqual([
      ['BC-1-1.xlsx', XLSX],
    ]);
    // Le bon de Distri : ses seuls articles, la date du jour à Paris, le chantier du devis.
    expect(lireLeBon(depots[0]?.piecesJointes[0]?.contenu)).toEqual({
      B1: { nature: 'texte', texte: 'BC-1-1' },
      B2: { nature: 'texte', texte: '26/02/2027' },
      B3: { nature: 'texte', texte: 'Chaudière' },
      A5: { nature: 'texte', texte: 'CH-24' },
      C5: { nature: 'nombre', nombre: 1 },
      A6: { nature: 'texte', texte: 'RO-15' },
      C6: { nature: 'nombre', nombre: 3 },
    });
    expect(await journal.lireLesCommandes('commandes')).toEqual(
      [
        uneCommande({ numero: 'BC-1-1', devis: 'D-1', prepareeLe: MAINTENANT }),
        uneCommande({
          numero: 'BC-1-2',
          devis: 'D-1',
          fournisseur: 'hydropieces',
          a: 'ventes@hydropieces.test',
          prepareeLe: MAINTENANT,
        }),
        uneCommande({
          numero: 'BC-2-1',
          devis: 'D-2',
          fournisseur: 'hydropieces',
          a: 'ventes@hydropieces.test',
          prepareeLe: MAINTENANT,
        }),
      ].map(suivie),
    );
  });

  it('ne prépare jamais deux fois le même bon, l’export étant transféré deux fois', async () => {
    const preparation = unePreparation();
    await preparer(undefined, { preparation }).etat;
    expect(await preparer(undefined, { preparation }).etat).toEqual({
      kind: 'brouillon-depose',
      motif: '0 bon(s) de commande',
    });
    expect(depotsDe(preparation)).toHaveLength(3);
  });

  it('reconnaît un classeur à son type comme à son nom', async () => {
    const parLeType = unClasseur(
      'export.xlsx',
      'Application/VND.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(await preparer([parLeType]).etat).toMatchObject({ kind: 'brouillon-depose' });
    // Reconnu par son nom : c'est sa lecture qui échoue ici, pas son absence.
    const parLeNom = unClasseur('export.XLSX', 'application/octet-stream');
    const etat = await preparer([parLeNom]).etat;
    expect(etat.kind === 'mis-de-cote' && etat.cause).toMatch(
      /^« export\.XLSX » n’a pas pu être lu/u,
    );
  });

  it.each<[string, readonly PieceJointe[], string, string]>([
    [
      'un expéditeur non autorisé',
      [unClasseur('export.xlsx')],
      'pirate@exemple.test',
      'Export transféré par pirate@exemple.test',
    ],
    [
      'aucun classeur',
      [unClasseur('devis.pdf', 'application/pdf')],
      DIRECTION,
      'Aucun classeur Excel joint',
    ],
    [
      'plusieurs classeurs',
      [unClasseur('export.xlsx'), unClasseur('autre.xlsx')],
      DIRECTION,
      'Plusieurs classeurs joints (« export.xlsx », « autre.xlsx »)',
    ],
    [
      'un classeur illisible',
      [unClasseur('abime.xlsx')],
      DIRECTION,
      '« abime.xlsx » n’a pas pu être lu',
    ],
    [
      'un export de structure inconnue',
      [unClasseur('modifie.xlsx')],
      DIRECTION,
      '« modifie.xlsx » n’a pas la structure de l’export des devis signés (onglet « Devis signés » introuvable (onglets présents : « Articles ») ; onglet « Lignes » introuvable (onglets présents : « Articles »))',
    ],
    [
      'un export sans l’onglet des devis',
      [unClasseur('sans-devis.xlsx')],
      DIRECTION,
      '« sans-devis.xlsx » n’a pas la structure de l’export des devis signés (onglet « Devis signés » introuvable (onglets présents : « Lignes »))',
    ],
    [
      'un export sans l’onglet des lignes',
      [unClasseur('sans-lignes.xlsx')],
      DIRECTION,
      '« sans-lignes.xlsx » n’a pas la structure de l’export des devis signés (onglet « Lignes » introuvable (onglets présents : « Devis signés »))',
    ],
    [
      'un export sans article à commander',
      [unClasseur('main-d-oeuvre.xlsx')],
      DIRECTION,
      '« main-d-oeuvre.xlsx » ne contient aucune ligne de devis à commander',
    ],
  ])('met de côté, sans tentative consommée, %s', async (_cas, piecesJointes, de, debut) => {
    const preparation = unePreparation();
    const etat = await preparer(piecesJointes, { preparation, de }).etat;
    expect(etat).toMatchObject({ kind: 'mis-de-cote', tentatives: 0 });
    expect(etat.kind === 'mis-de-cote' && etat.cause.startsWith(debut)).toBe(true);
    expect(depotsDe(preparation)).toEqual([]);
  });

  it('lit comme sans fournisseur une colonne que l’empreinte ne nomme pas', async () => {
    const sansFournisseur = {
      onglet: 'Lignes',
      entetes: ['N° devis', 'Référence', 'Désignation', 'Quantité'],
    };
    const etat = await preparer([unClasseur('sans-fournisseur.xlsx')], {
      preparation: unePreparation({ lignes: sansFournisseur }),
    }).etat;
    expect(etat.kind === 'mis-de-cote' && etat.cause).toMatch(
      /^« sans-fournisseur\.xlsx » ne contient aucune ligne de devis à commander/u,
    );
  });

  it('prépare les autres bons, et met de côté l’export d’un fournisseur inconnu', async () => {
    const preparation = unePreparation();
    const etat = await preparer([unClasseur('inconnu.xlsx')], { preparation }).etat;
    expect(etat).toEqual({
      kind: 'mis-de-cote',
      cause:
        '1 bon(s) préparé(s), en brouillon. Non préparés, à passer à la main : devis D-1 : fournisseur « Inconnu SA » absent de config/commandes.json.',
      tentatives: 0,
    });
    expect(depotsDe(preparation)).toHaveLength(1);
  });

  it('refuse un bon trop long pour son gabarit, sans le réserver', async () => {
    const preparation = unePreparation({
      fournisseurs: [
        fournisseur('distritherm', 'Distri', 'commandes@distritherm.test', 5),
        fournisseur('hydropieces', 'Hydro', 'ventes@hydropieces.test'),
      ],
    });
    const { etat, journal } = preparer(undefined, { preparation });
    expect(await etat).toEqual({
      kind: 'mis-de-cote',
      cause:
        '2 bon(s) préparé(s), en brouillon. Non préparés, à passer à la main : BC-1-1 : 2 articles, pour 1 lignes dans le gabarit.',
      tentatives: 0,
    });
    const numeros = (await journal.lireLesCommandes('commandes')).map(({ numero }) => numero);
    expect(numeros).toEqual(['BC-1-2', 'BC-2-1']);
  });

  it('retente l’export après une panne, sans refaire les bons déjà déposés', async () => {
    let restants = 1;
    const depots = new DepositaireEnMemoire();
    const depositaire: DepositaireDeBrouillon = {
      deposer: (depot) => {
        if (restants === 0) return depositaireEnPanne().deposer(depot);
        restants -= 1;
        return depots.deposer(depot);
      },
    };
    const journal = new JournalDesCommandesEnMemoire();
    const premier = preparer(undefined, { preparation: unePreparation({ depositaire, journal }) });
    expect(await premier.etat).toEqual({ kind: 'a-trier', tentatives: 1 });
    expect(premier.signalerUnePanne).toHaveBeenCalledOnce();
    expect((await journal.lireLesCommandes('commandes')).map(({ numero }) => numero)).toEqual([
      'BC-1-1',
    ]);

    restants = 5;
    expect(
      await preparer(undefined, { preparation: unePreparation({ depositaire, journal }) }).etat,
    ).toEqual({ kind: 'brouillon-depose', motif: '2 bon(s) de commande' });
    expect(depots.depots.map(({ brouillon }) => brouillon.objet)).toEqual([
      'Commande BC-1-1',
      'Commande BC-1-2',
      'Commande BC-2-1',
    ]);
  });
});

describe('par le tri', () => {
  const uneBoite = (preparation: PreparationDesCommandes, courriels: readonly Courriel[]) => ({
    id: 'envoi-commandes',
    adresse: 'envoi-commandes@atelier-thermique.test',
    parallelisme: 2,
    reception: new BoiteEnMemoire(courriels),
    envoyes: new BoiteEnMemoire([]),
    depositaire: new DepositaireEnMemoire(),
    commandes: preparation,
  });

  it('prépare les bons même sans clé d’API : aucun modèle de langage n’y sert', async () => {
    const preparation = unePreparation();
    const transfert = unCourriel({
      ...unTransfert([unClasseur('export.xlsx')]),
      recuLe: MAINTENANT - 3_600_000,
    });
    const boite = uneBoite(preparation, [transfert]);
    const journal = new JournalEnMemoire();
    const dependances = { boites: [boite], journal, horloge, signalerUnePanne: vi.fn() };
    await creerLesCasDUsageDesBoites(dependances).relever('envoi-commandes');

    const compte = await creerLeTri({ ...dependances, modeles: null }).trier('envoi-commandes');
    expect(compte).toMatchObject({ ok: true, value: { desactive: false, brouillons: 1 } });
    expect(depotsDe(preparation)).toHaveLength(3);
  });

  it('consomme une tentative quand le dépôt d’un bon échoue', async () => {
    const preparation = unePreparation({ depositaire: depositaireEnPanne() });
    const transfert = unCourriel({
      ...unTransfert([unClasseur('export.xlsx')]),
      recuLe: MAINTENANT - 3_600_000,
    });
    const journal = new JournalEnMemoire();
    const dependances = {
      boites: [uneBoite(preparation, [transfert])],
      journal,
      horloge,
      signalerUnePanne: vi.fn(),
    };
    await creerLesCasDUsageDesBoites(dependances).relever('envoi-commandes');
    expect(
      await creerLeTri({ ...dependances, modeles: null }).trier('envoi-commandes'),
    ).toMatchObject({ ok: true, value: { aRetenter: 1 } });
  });

  it('consomme une tentative pour un export disparu de la boîte', async () => {
    const journal = new JournalEnMemoire();
    await journal.inscrireLesNouveaux([
      unTraitement({ boite: 'envoi-commandes', idCourriel: 'disparu', recuLe: MAINTENANT }),
    ]);
    const tri = creerLeTri({
      boites: [uneBoite(unePreparation(), [])],
      journal,
      horloge,
      modeles: null,
      signalerUnePanne: vi.fn(),
    });
    expect(await tri.trier('envoi-commandes')).toMatchObject({ ok: true, value: { aRetenter: 1 } });
  });
});

describe('signatures des devis, pour le tableau de bord', () => {
  const signaturesDe = ({ signatures }: PreparationDesCommandes) =>
    signatures instanceof JournalDuTableauDeBordEnMemoire ? [...signatures.signatures] : [];

  it('note la date de signature de chaque devis de l’export, écrite à l’ISO ou en français', async () => {
    const preparation = unePreparation();
    await preparer(undefined, { preparation }).etat;
    expect(signaturesDe(preparation)).toEqual([
      ['D-1', '2027-02-20'],
      ['D-2', '2027-02-24'],
    ]);
  });

  it('note aussi les devis sans article à commander', async () => {
    const preparation = unePreparation();
    await preparer([unClasseur('main-d-oeuvre.xlsx')], { preparation }).etat;
    expect(signaturesDe(preparation)).toHaveLength(2);
  });

  it('prépare les bons, mais signale une date de signature illisible', async () => {
    const preparation = unePreparation();
    const etat = await preparer([unClasseur('signature-illisible.xlsx')], { preparation }).etat;
    expect(etat).toEqual({
      kind: 'mis-de-cote',
      cause:
        '1 bon(s) préparé(s), en brouillon. Date de signature illisible, à compter à la main au tableau de bord : D-1 (« hier »).',
      tentatives: 0,
    });
    expect(signaturesDe(preparation)).toEqual([]);
  });

  it('lit comme illisible une date que l’empreinte ne nomme pas', async () => {
    const preparation = unePreparation({
      devis: { onglet: 'Devis signés', entetes: ['N° devis', 'Client', 'Objet'] },
    });
    const etat = await preparer([unClasseur('sans-date.xlsx')], { preparation }).etat;
    expect(etat.kind === 'mis-de-cote' && etat.cause).toMatch(/: D-1 \(« {2}»\)\.$/u);
  });

  it('retente l’export si les signatures ne peuvent pas être notées, sans préparer de bon', async () => {
    const preparation = unePreparation({
      signatures: { noterLesSignatures: () => Promise.reject(new Error('base injoignable')) },
    });
    const { etat, signalerUnePanne } = preparer(undefined, { preparation });
    expect(await etat).toMatchObject({ kind: 'a-trier' });
    expect(signalerUnePanne).toHaveBeenCalledWith(new Error('base injoignable'));
    expect(depotsDe(preparation)).toEqual([]);
  });
});
