import type { LecteurSources } from '@findandfill/application';
import type { Classeur, ValeurCellule } from '@findandfill/domain';
import type { DepositaireDeBrouillon, Horloge } from '@mailhelper/application';
import {
  BoiteEnMemoire,
  DepositaireEnMemoire,
  depositaireEnPanne,
  unCourriel,
  unInstant,
} from '@mailhelper/application/testing';
import type { Courriel, PieceJointe } from '@mailhelper/domain';
import { apresUnEchec, texteDuCourrier } from '@relaismetier/domain';
import { describe, expect, it, vi } from 'vitest';

import { creerLesCasDUsageDesBoites } from './boites.js';
import {
  COLONNES_DES_CONTRATS,
  preparerLesRappels,
  type PreparationDesRappels,
} from './rappels.js';
import {
  JournalDesRappelsEnMemoire,
  JournalEnMemoire,
  unTraitement,
  verifierLeContratDuJournalDesRappels,
} from './testing/index.js';
import { creerLeTri } from './tri.js';

verifierLeContratDuJournalDesRappels('en mémoire', () =>
  Promise.resolve(new JournalDesRappelsEnMemoire()),
);

const DIRECTION = 'direction@atelier-thermique.test';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// L'export compte d'autres colonnes, que le service ne lit pas.
const ENTETES = ['N° contrat', 'Client', 'Adresse', ...COLONNES_DES_CONTRATS.slice(2)];

const unExport = (lignes: ValeurCellule[][]): Classeur => ({
  feuilles: [{ nom: 'Contrats', lignes: [ENTETES, ...lignes] }],
});

const DURAND = ['CE-0001', 'M. Paul Durand', '3 rue Haute', 'paul.durand@exemple.test'];
const MARTIN = ['CE-0002', 'Mme Claire Martin', '8 rue Basse', 'claire.martin@exemple.test'];
const SANS_NOM = ['CE-0003', '', '1 place du Marché', 'jean.roux@exemple.test'];
const PETIT = ['CE-0005', 'M. Luc Petit', '5 allée Verte', 'luc.petit@exemple.test'];

const EXPORTS: Readonly<Record<string, Classeur>> = {
  'contrats.xlsx': unExport([
    // Échéance le 12 mars 2027, sans rendez-vous : rappel.
    [...DURAND, 'Chaudière gaz', '2026-03-12', '', ''],
    // Rendez-vous pris le 10 mars : confirmation, pas de rappel.
    [...MARTIN, 'Poêle à granulés', '20/03/2026', '2027-03-10', '14 h 30'],
    [],
    // Échéance passée ce mois-ci : rappel, au client sans nom.
    [...SANS_NOM, 'Pompe à chaleur air/eau', '2026-02-03', '', ''],
    // Échéance en juin : rien.
    [...PETIT, 'Chaudière fioul', '2026-06-01', '', ''],
  ]),
  'illisibles.xlsx': unExport([
    [...DURAND, 'Chaudière gaz', '2026-03-12', '', ''],
    ['CE-0004', 'M. Inconnu', '', 'pas une adresse', '', 'n/a', '2027-03-10', ''],
    ['', 'M. Sans Numéro', '', 'x@exemple.test', 'Chaudière gaz', '2026-03-01', '', '9h'],
    ['CE-0006', 'M. Luc Bon', '', 'luc.bon@exemple.test', '', '2026-03-01', '', ''],
  ]),
  'vide.xlsx': unExport([[], ['', '', '', '', '', '', '', '']]),
  'modifie.xlsx': { feuilles: [{ nom: 'Clients', lignes: [ENTETES] }] },
  'sans-heure.xlsx': {
    feuilles: [
      {
        nom: 'Contrats',
        lignes: [ENTETES.slice(0, -1), [...MARTIN, 'Poêle à granulés', '2026-03-20', '2027-03-10']],
      },
    ],
  },
};

const lecteur: LecteurSources = {
  lire: ({ nom }) => {
    const classeur = EXPORTS[nom];
    return classeur === undefined
      ? Promise.reject(new Error('illisible'))
      : Promise.resolve(classeur);
  },
};

const unePreparation = (surcharge: Partial<PreparationDesRappels> = {}): PreparationDesRappels => ({
  depositaire: new DepositaireEnMemoire(),
  boiteDesBrouillons: 'accueil',
  expediteursAutorises: [DIRECTION],
  contrats: { onglet: 'Contrats', entetes: ENTETES },
  lecteur,
  fuseau: 'Europe/Paris',
  journal: new JournalDesRappelsEnMemoire(),
  ...surcharge,
});

const unClasseur = (nom: string, type = XLSX): PieceJointe => ({
  nom,
  type,
  contenu: new Uint8Array([7]),
});

const unTransfert = (piecesJointes: readonly PieceJointe[], de = DIRECTION) =>
  unCourriel({
    id: 'transfert-contrats',
    expediteur: { nom: 'Julien Mercier', adresse: de },
    objet: 'TR: Export des contrats d’entretien',
    piecesJointes,
  });

/** Le vendredi 26 février 2027 à 8 h, heure de Paris. */
const FEVRIER = Date.parse('2027-02-26T07:00:00Z');
/** Le vendredi 26 mars 2027 à 8 h, heure de Paris : l'export du mois suivant. */
const MARS = Date.parse('2027-03-26T07:00:00Z');

function preparer(
  piecesJointes: readonly PieceJointe[] = [unClasseur('contrats.xlsx')],
  {
    preparation = unePreparation(),
    de = DIRECTION,
    maintenant = FEVRIER,
  }: { preparation?: PreparationDesRappels; de?: string; maintenant?: number } = {},
) {
  const signalerUnePanne = vi.fn();
  const horloge: Horloge = { maintenant: () => unInstant(maintenant) };
  const etat = preparerLesRappels(unTransfert(piecesJointes, de), {
    preparation,
    horloge,
    signalerUnePanne,
    apresUnEchec: (cause) => apresUnEchec(0, cause),
  });
  return { etat, signalerUnePanne };
}

const depotsDe = ({ depositaire }: PreparationDesRappels) =>
  depositaire instanceof DepositaireEnMemoire ? depositaire.depots : [];

const objetsDe = (preparation: PreparationDesRappels) =>
  depotsDe(preparation).map(({ brouillon }) => brouillon.objet);

describe('preparerLesRappels', () => {
  it('rappelle les échéances proches sans rendez-vous, et confirme les rendez-vous', async () => {
    const journal = new JournalDesRappelsEnMemoire();
    const preparation = unePreparation({ journal });
    expect(await preparer(undefined, { preparation }).etat).toEqual({
      kind: 'brouillon-depose',
      motif: '2 rappel(s), 1 confirmation(s)',
    });
    const depots = depotsDe(preparation);
    expect(
      depots.map(({ brouillon, piecesJointes }) => [
        brouillon.a,
        brouillon.objet,
        brouillon.enReponseA,
        piecesJointes,
      ]),
    ).toEqual([
      [
        { nom: 'M. Paul Durand', adresse: 'paul.durand@exemple.test' },
        'Entretien annuel de votre chaudière gaz',
        'transfert-contrats',
        [],
      ],
      [
        { nom: 'Mme Claire Martin', adresse: 'claire.martin@exemple.test' },
        'Confirmation de votre rendez-vous du mercredi 10 mars 2027 à 14 h 30',
        'transfert-contrats',
        [],
      ],
      [
        { nom: null, adresse: 'jean.roux@exemple.test' },
        'Entretien annuel de votre pompe à chaleur air/eau',
        'transfert-contrats',
        [],
      ],
    ]);
    // Le texte écrit d'avance, au jour de Paris : l'échéance du 3 février est passée.
    expect(depots[2]?.brouillon.corps).toBe(
      texteDuCourrier(
        {
          kind: 'rappel',
          contrat: {
            numero: 'CE-0003',
            client: '',
            courriel: 'jean.roux@exemple.test',
            equipement: 'Pompe à chaleur air/eau',
            derniereVisite: '2026-02-03',
            rendezVous: null,
          },
          echeance: '2027-02-03',
        },
        '2027-02-26',
      ),
    );
    expect([...journal.courriers.values()]).toEqual([
      {
        cle: 'rappel:CE-0001:2027-03-12',
        boite: 'accueil',
        contrat: 'CE-0001',
        prepareLe: FEVRIER,
      },
      {
        cle: 'confirmation:CE-0002:2027-03-10T14:30',
        boite: 'accueil',
        contrat: 'CE-0002',
        prepareLe: FEVRIER,
      },
      {
        cle: 'rappel:CE-0003:2027-02-03',
        boite: 'accueil',
        contrat: 'CE-0003',
        prepareLe: FEVRIER,
      },
    ]);
  });

  it('ne refait rien quand l’export est transféré deux fois', async () => {
    const preparation = unePreparation();
    await preparer(undefined, { preparation }).etat;
    expect(await preparer(undefined, { preparation }).etat).toEqual({
      kind: 'brouillon-depose',
      motif: '0 rappel(s), 0 confirmation(s)',
    });
    expect(depotsDe(preparation)).toHaveLength(3);
  });

  it('ne rappelle pas deux fois, d’un mois à l’autre, une échéance restée sans rendez-vous', async () => {
    const preparation = unePreparation();
    await preparer(undefined, { preparation }).etat;
    // En mars, l'échéance du 12 mars est encore proche, mais déjà rappelée ; celle de juin
    // non plus. Le rendez-vous du 10 mars est passé : plus rien à confirmer.
    expect(await preparer(undefined, { preparation, maintenant: MARS }).etat).toEqual({
      kind: 'brouillon-depose',
      motif: '0 rappel(s), 0 confirmation(s)',
    });
    expect(depotsDe(preparation)).toHaveLength(3);
  });

  it('reconnaît un classeur à son type comme à son nom', async () => {
    const parLeType = unClasseur(
      'contrats.xlsx',
      'APPLICATION/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(await preparer([parLeType]).etat).toMatchObject({ kind: 'brouillon-depose' });
    const parLeNom = unClasseur('export.XLSX', 'application/octet-stream');
    const etat = await preparer([parLeNom]).etat;
    expect(etat.kind === 'mis-de-cote' && etat.cause).toMatch(
      /^« export\.XLSX » n’a pas pu être lu/u,
    );
  });

  it.each<[string, readonly PieceJointe[], string, string]>([
    [
      'un expéditeur non autorisé',
      [unClasseur('contrats.xlsx')],
      'pirate@exemple.test',
      'Export transféré par pirate@exemple.test',
    ],
    [
      'aucun classeur',
      [unClasseur('contrats.pdf', 'application/pdf')],
      DIRECTION,
      'Aucun classeur Excel joint',
    ],
    [
      'plusieurs classeurs',
      [unClasseur('contrats.xlsx'), unClasseur('autre.xlsx')],
      DIRECTION,
      'Plusieurs classeurs joints (« contrats.xlsx », « autre.xlsx »)',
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
      '« modifie.xlsx » n’a pas la structure de l’export des contrats (onglet « Contrats » introuvable (onglets présents : « Clients »))',
    ],
    [
      'un export sans contrat',
      [unClasseur('vide.xlsx')],
      DIRECTION,
      '« vide.xlsx » ne contient aucun contrat',
    ],
  ])('met de côté, sans tentative consommée, %s', async (_cas, piecesJointes, de, debut) => {
    const preparation = unePreparation();
    const etat = await preparer(piecesJointes, { preparation, de }).etat;
    expect(etat).toMatchObject({ kind: 'mis-de-cote', tentatives: 0 });
    expect(etat.kind === 'mis-de-cote' && etat.cause.startsWith(debut)).toBe(true);
    expect(depotsDe(preparation)).toEqual([]);
  });

  it('prépare les autres courriers, et met de côté les contrats illisibles', async () => {
    const preparation = unePreparation();
    expect(await preparer([unClasseur('illisibles.xlsx')], { preparation }).etat).toEqual({
      kind: 'mis-de-cote',
      cause:
        '1 rappel(s) ou confirmation(s) préparé(s), en brouillon. Contrats illisibles, à traiter à la main : CE-0004 : courriel invalide, équipement absent, dernière visite illisible, rendez-vous incomplet ou illisible ; ligne 4 : numéro absent, rendez-vous incomplet ou illisible ; CE-0006 : équipement absent.',
      tentatives: 0,
    });
    expect(objetsDe(preparation)).toEqual(['Entretien annuel de votre chaudière gaz']);
  });

  it('lit comme vide une colonne que l’empreinte ne nomme pas', async () => {
    const etat = await preparer([unClasseur('sans-heure.xlsx')], {
      preparation: unePreparation({
        contrats: { onglet: 'Contrats', entetes: ENTETES.slice(0, -1) },
      }),
    }).etat;
    expect(etat.kind === 'mis-de-cote' && etat.cause).toMatch(
      /CE-0002 : rendez-vous incomplet ou illisible\.$/u,
    );
  });

  it('retente l’export après une panne, sans refaire les courriers déjà déposés', async () => {
    let restants = 1;
    const depots = new DepositaireEnMemoire();
    const depositaire: DepositaireDeBrouillon = {
      deposer: (depot) => {
        if (restants === 0) return depositaireEnPanne().deposer(depot);
        restants -= 1;
        return depots.deposer(depot);
      },
    };
    const journal = new JournalDesRappelsEnMemoire();
    const premier = preparer(undefined, { preparation: unePreparation({ depositaire, journal }) });
    expect(await premier.etat).toEqual({ kind: 'a-trier', tentatives: 1 });
    expect(premier.signalerUnePanne).toHaveBeenCalledOnce();
    expect([...journal.courriers.keys()]).toEqual(['rappel:CE-0001:2027-03-12']);

    restants = 5;
    expect(
      await preparer(undefined, { preparation: unePreparation({ depositaire, journal }) }).etat,
    ).toEqual({ kind: 'brouillon-depose', motif: '1 rappel(s), 1 confirmation(s)' });
    expect(depots.depots).toHaveLength(3);
  });
});

describe('par le tri', () => {
  const uneBoite = (preparation: PreparationDesRappels, courriels: readonly Courriel[]) => ({
    id: 'envoi-contrats',
    adresse: 'envoi-contrats@atelier-thermique.test',
    parallelisme: 1,
    reception: new BoiteEnMemoire(courriels),
    envoyes: new BoiteEnMemoire([]),
    depositaire: new DepositaireEnMemoire(),
    rappels: preparation,
  });
  const horloge: Horloge = { maintenant: () => unInstant(FEVRIER) };

  it('prépare les rappels même sans clé d’API : aucun modèle de langage n’y sert', async () => {
    const preparation = unePreparation();
    const transfert = unCourriel({
      ...unTransfert([unClasseur('contrats.xlsx')]),
      recuLe: FEVRIER - 3_600_000,
    });
    const journal = new JournalEnMemoire();
    const dependances = {
      boites: [uneBoite(preparation, [transfert])],
      journal,
      horloge,
      signalerUnePanne: vi.fn(),
    };
    await creerLesCasDUsageDesBoites(dependances).relever('envoi-contrats');

    const compte = await creerLeTri({ ...dependances, modeles: null }).trier('envoi-contrats');
    expect(compte).toMatchObject({ ok: true, value: { desactive: false, brouillons: 1 } });
    expect(depotsDe(preparation)).toHaveLength(3);
  });

  it('consomme une tentative pour un export disparu de la boîte', async () => {
    const journal = new JournalEnMemoire();
    await journal.inscrireLesNouveaux([
      unTraitement({ boite: 'envoi-contrats', idCourriel: 'disparu', recuLe: FEVRIER }),
    ]);
    const tri = creerLeTri({
      boites: [uneBoite(unePreparation(), [])],
      journal,
      horloge,
      modeles: null,
      signalerUnePanne: vi.fn(),
    });
    expect(await tri.trier('envoi-contrats')).toMatchObject({ ok: true, value: { aRetenter: 1 } });
  });
});
