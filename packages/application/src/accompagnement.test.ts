import type { FragmentDeTexte, ModeleDeLecturePdf, TexteDuPdf } from '@findandfill/domain';
import {
  BoiteEnMemoire,
  DepositaireEnMemoire,
  depositaireEnPanne,
  HorlogeFixe,
  INSTANT_DE_REFERENCE,
  UNE_HEURE,
  unCourriel,
} from '@mailhelper/application/testing';
import type { PieceJointe } from '@mailhelper/domain';
import { apresUnEchec, cleDeTraitement } from '@relaismetier/domain';
import { describe, expect, it, vi } from 'vitest';

import {
  accompagnerLeDevis,
  lireLeDevisTransfere,
  type AccompagnementDesDevis,
} from './accompagnement.js';
import { creerLesCasDUsageDesBoites } from './boites.js';
import {
  JournalEnMemoire,
  RedacteurDAccompagnementScripte,
  RedacteurScripte,
  TrieurScripte,
} from './testing/index.js';
import { creerLeTri } from './tri.js';

const DIRECTION = 'direction@atelier-thermique.test';

/** Une ligne « libellé : valeur » du devis, en un fragment, à la hauteur donnée. */
const ligne = (texte: string, y: number, x = 50): FragmentDeTexte => ({
  page: 1,
  x,
  y,
  largeur: 6 * texte.length,
  hauteur: 10,
  texte,
});

interface Contenu {
  readonly numero?: string;
  readonly totalTtc?: string;
  readonly courriel?: string;
  readonly libelleTtc?: string;
}

/** Le texte d'un devis, tel qu'un lecteur PDF l'aurait extrait. */
const unTexte = ({
  numero = 'D-2027-0001',
  totalTtc = '5 133,63 €',
  courriel = 'claire.girard@exemple.test',
  libelleTtc = 'Total TTC',
}: Contenu = {}): TexteDuPdf => ({
  pages: 1,
  fragments: [
    ligne('Mme Claire Girard', 50, 300),
    ligne(courriel, 62, 300),
    ligne(`N° : ${numero}`, 100),
    ligne('Date : 01/02/2027', 115),
    ligne('Validité : 90 jours', 130),
    ligne('Objet : Remplacement de chaudière', 145),
    ligne('Total HT', 300, 400),
    ligne('4 866,00 €', 300, 500),
    ligne(libelleTtc, 318, 400),
    ligne(totalTtc, 318, 500),
    ligne('Reste à charge', 336, 400),
    ligne('4 463,63 €', 336, 500),
  ],
});

const ancre = (id: string, texte: string, x: number, y: number) => ({
  id,
  texte,
  position: { page: 1, x, y },
});
const apres = (id: string, type: 'texte' | 'montant' | 'date' | 'entier') => ({
  zone: { nature: 'apres-ancre' as const, ancre: id },
  type,
});
const CLIENT = { page: 1, x: 290, y: 45, largeur: 250, hauteur: 30 };

const MODELE: ModeleDeLecturePdf = {
  tolerance: 2,
  ancres: [
    ancre('numero', 'N°', 50, 100),
    ancre('date', 'Date', 50, 115),
    ancre('validite', 'Validité', 50, 130),
    ancre('objet', 'Objet', 50, 145),
    ancre('ht', 'Total HT', 400, 300),
    ancre('ttc', 'Total TTC', 400, 318),
    ancre('reste', 'Reste à charge', 400, 336),
  ],
  champs: {
    numero: apres('numero', 'texte'),
    date: apres('date', 'date'),
    validiteEnJours: apres('validite', 'entier'),
    objet: apres('objet', 'texte'),
    client: { zone: { nature: 'rectangle', rectangle: CLIENT, ligne: 0 }, type: 'texte' },
    courrielDuClient: {
      zone: { nature: 'rectangle', rectangle: CLIENT, ligne: -1 },
      type: 'texte',
    },
    totalHt: apres('ht', 'montant'),
    totalTtc: apres('ttc', 'montant'),
    resteACharge: apres('reste', 'montant'),
  },
};

/** Lecteur PDF de test : le « PDF » est le nom d'un texte préparé ; « corrompu » est illisible. */
const unLecteur = (textes: Record<string, TexteDuPdf>) => ({
  lire: vi.fn(({ octets }: { octets: Uint8Array }) => {
    const texte = textes[new TextDecoder().decode(octets)];
    return texte === undefined ? Promise.reject(new Error('PDF corrompu')) : Promise.resolve(texte);
  }),
});

const unPdf = (
  contenu: string,
  nom = 'D-2027-0001.pdf',
  type = 'application/pdf',
): PieceJointe => ({
  nom,
  type,
  contenu: new TextEncoder().encode(contenu),
});

const unTransfert = (piecesJointes: readonly PieceJointe[], de = DIRECTION) =>
  unCourriel({
    id: 'transfert-1',
    expediteur: { nom: 'Julien Mercier', adresse: de },
    objet: 'TR: Devis D-2027-0001',
    corps: 'Devis à envoyer au client, merci.',
    piecesJointes,
  });

const TEXTES = {
  reference: unTexte(),
  renomme: unTexte({ libelleTtc: 'Montant TTC' }),
  vide: { pages: 1, fragments: [] },
  illisible: unTexte({ totalTtc: 'à préciser' }),
  incoherent: unTexte({ totalTtc: '100,00 €' }),
  sansAdresse: unTexte({ courriel: 'Claire Girard' }),
  sansLecteur: unTexte({ courriel: 'noreply@exemple.test' }),
};

/** Un accompagnement de test : dépôts gardés en mémoire, lecteur espionné. */
const unAccompagnement = () => ({
  depositaire: new DepositaireEnMemoire(),
  expediteursAutorises: [DIRECTION],
  lecteur: unLecteur(TEXTES),
  modele: MODELE,
});

describe('lireLeDevisTransfere', () => {
  const refus = async (piecesJointes: readonly PieceJointe[], de = DIRECTION) => {
    const lu = await lireLeDevisTransfere(unTransfert(piecesJointes, de), unAccompagnement());
    return lu.ok ? null : lu.error;
  };

  it('lit le devis, et prend le client du devis pour destinataire', async () => {
    const lu = await lireLeDevisTransfere(unTransfert([unPdf('reference')]), unAccompagnement());
    expect(lu).toEqual({
      ok: true,
      value: {
        devis: {
          numero: 'D-2027-0001',
          date: '2027-02-01',
          validiteEnJours: 90,
          objet: 'Remplacement de chaudière',
          client: 'Mme Claire Girard',
          courrielDuClient: 'claire.girard@exemple.test',
          totalHt: 486_600,
          totalTtc: 513_363,
          resteACharge: 446_363,
        },
        client: { nom: 'Mme Claire Girard', adresse: 'claire.girard@exemple.test' },
        pdf: unPdf('reference'),
      },
    });
  });

  it('refuse un transfert venu d’une adresse non autorisée, sans lire le PDF', async () => {
    const accompagnement = unAccompagnement();
    const lu = await lireLeDevisTransfere(
      unTransfert([unPdf('reference')], 'pirate@exemple.test'),
      accompagnement,
    );
    expect(lu).toEqual({
      ok: false,
      error: { kind: 'expediteur-non-autorise', adresse: 'pirate@exemple.test' },
    });
    expect(accompagnement.lecteur.lire).not.toHaveBeenCalled();
  });

  it('reconnaît un PDF à son type ou à son nom, et ignore les autres pièces jointes', async () => {
    expect(await refus([unPdf('logo', 'logo.png', 'image/png')])).toEqual({ kind: 'aucun-pdf' });
    expect(await refus([])).toEqual({ kind: 'aucun-pdf' });
    const parLeNom = unPdf('reference', 'D-2027-0001.PDF', 'application/octet-stream');
    const parLeType = unPdf('reference', 'devis', 'Application/PDF');
    expect(await refus([unPdf('logo', 'logo.png', 'image/png'), parLeNom])).toBeNull();
    expect(await refus([parLeType])).toBeNull();
    expect(await refus([parLeNom, parLeType])).toEqual({
      kind: 'plusieurs-pdf',
      fichiers: ['D-2027-0001.PDF', 'devis'],
    });
  });

  it('refuse un PDF illisible', async () => {
    expect(await refus([unPdf('corrompu', 'abime.pdf')])).toEqual({
      kind: 'pdf-illisible',
      fichier: 'abime.pdf',
    });
  });

  it('refuse une mise en page inconnue en nommant les libellés en cause', async () => {
    expect(await refus([unPdf('renomme', 'v2.pdf')])).toEqual({
      kind: 'mise-en-page-inconnue',
      fichier: 'v2.pdf',
      introuvables: ['Total TTC'],
      deplaces: [],
      sansTexte: false,
    });
    const deplace = {
      pages: 1,
      fragments: TEXTES.reference.fragments.map((f) =>
        f.texte.startsWith('N°') ? { ...f, x: 300 } : f,
      ),
    };
    const accompagnement = { ...unAccompagnement(), lecteur: unLecteur({ deplace }) };
    expect(
      await lireLeDevisTransfere(unTransfert([unPdf('deplace', 'v3.pdf')]), accompagnement),
    ).toMatchObject({ error: { introuvables: [], deplaces: ['N°'], sansTexte: false } });
  });

  it('refuse un PDF sans texte, comme un PDF scanné', async () => {
    expect(await refus([unPdf('vide', 'scan.pdf')])).toMatchObject({
      kind: 'mise-en-page-inconnue',
      sansTexte: true,
    });
  });

  it('refuse un champ illisible, en le nommant', async () => {
    expect(await refus([unPdf('illisible', 'a.pdf')])).toEqual({
      kind: 'champs-illisibles',
      fichier: 'a.pdf',
      champs: ['totalTtc'],
    });
  });

  it('refuse un modèle qui ne donne pas un champ du devis, ou pas du bon type', async () => {
    const sansHt = Object.fromEntries(
      Object.entries(MODELE.champs).filter(([nom]) => nom !== 'totalHt'),
    );
    const lire = (champs: ModeleDeLecturePdf['champs']) =>
      lireLeDevisTransfere(unTransfert([unPdf('reference')]), {
        ...unAccompagnement(),
        modele: { ...MODELE, champs },
      });
    expect(await lire(sansHt)).toMatchObject({
      error: { kind: 'champs-illisibles', champs: ['totalHt'] },
    });
    expect(await lire({ ...MODELE.champs, objet: apres('validite', 'entier') })).toMatchObject({
      error: { kind: 'champs-illisibles', champs: ['objet'] },
    });
    expect(await lire({ ...MODELE.champs, autre: apres('objet', 'texte') })).toMatchObject({
      error: { kind: 'champs-illisibles', champs: ['devis'] },
    });
  });

  it('refuse des totaux incohérents', async () => {
    expect(await refus([unPdf('incoherent', 'a.pdf')])).toEqual({
      kind: 'totaux-incoherents',
      fichier: 'a.pdf',
    });
  });

  it.each(['sansAdresse', 'sansLecteur'])(
    'refuse un client sans adresse utilisable (%s)',
    async (texte) => {
      expect(await refus([unPdf(texte, 'a.pdf')])).toEqual({
        kind: 'client-sans-adresse',
        fichier: 'a.pdf',
      });
    },
  );
});

describe('accompagnerLeDevis', () => {
  const dependances = (
    surcharges: {
      accompagnement?: AccompagnementDesDevis;
      redacteur?: RedacteurDAccompagnementScripte;
    } = {},
  ) => ({
    accompagnement: surcharges.accompagnement ?? unAccompagnement(),
    redacteur: surcharges.redacteur ?? new RedacteurDAccompagnementScripte(),
    signalerUnePanne: vi.fn(),
    apresUnEchec: (cause: string) => apresUnEchec(0, cause),
  });

  it('dépose au client un brouillon rédigé à partir des seuls champs du devis, PDF joint', async () => {
    const accompagnement = unAccompagnement();
    const redacteur = new RedacteurDAccompagnementScripte(
      new Map([['D-2027-0001', { texte: '  Madame,\n\nVoici votre devis.  ' }]]),
    );
    const etat = await accompagnerLeDevis(
      unTransfert([unPdf('reference')]),
      dependances({ accompagnement, redacteur }),
    );

    expect(etat).toEqual({ kind: 'brouillon-depose', motif: 'devis D-2027-0001' });
    expect(redacteur.appels).toEqual([expect.objectContaining({ numero: 'D-2027-0001' })]);
    expect(accompagnement.depositaire.depots).toEqual([
      {
        brouillon: {
          a: { nom: 'Mme Claire Girard', adresse: 'claire.girard@exemple.test' },
          objet: 'Votre devis D-2027-0001 : Remplacement de chaudière',
          corps: 'Madame,\n\nVoici votre devis.',
          enReponseA: 'transfert-1',
        },
        piecesJointes: [unPdf('reference')],
      },
    ]);
  });

  it('met un refus de côté d’emblée, avec son message, sans appeler le modèle', async () => {
    const accompagnement = unAccompagnement();
    const redacteur = new RedacteurDAccompagnementScripte();
    const etat = await accompagnerLeDevis(
      unTransfert([unPdf('renomme', 'D-2027-0001-v2.pdf')]),
      dependances({ accompagnement, redacteur }),
    );

    expect(etat).toMatchObject({ kind: 'mis-de-cote', tentatives: 0 });
    expect(etat.kind === 'mis-de-cote' ? etat.cause : '').toContain(
      '« D-2027-0001-v2.pdf » n’a pas été lu',
    );
    expect(redacteur.appels).toEqual([]);
    expect(accompagnement.depositaire.depots).toEqual([]);
  });

  it.each([
    ['une réponse hors format', { autre: 1 }],
    ['un texte vide', { texte: '  ' }],
  ])('consomme une tentative sur %s de la rédaction', async (_cas, reponse) => {
    const redacteur = new RedacteurDAccompagnementScripte(new Map(), reponse);
    expect(
      await accompagnerLeDevis(unTransfert([unPdf('reference')]), dependances({ redacteur })),
    ).toEqual({ kind: 'a-trier', tentatives: 1 });
  });

  it('signale une panne du modèle ou de la boîte, et consomme une tentative', async () => {
    const enPanne = new RedacteurDAccompagnementScripte(new Map(), new Error('surcharge'));
    const avecModeleEnPanne = dependances({ redacteur: enPanne });
    expect(await accompagnerLeDevis(unTransfert([unPdf('reference')]), avecModeleEnPanne)).toEqual({
      kind: 'a-trier',
      tentatives: 1,
    });
    expect(avecModeleEnPanne.signalerUnePanne).toHaveBeenCalledWith(new Error('surcharge'));

    const boiteEnPanne = dependances({
      accompagnement: { ...unAccompagnement(), depositaire: depositaireEnPanne() },
    });
    const etat = await accompagnerLeDevis(unTransfert([unPdf('reference')]), {
      ...boiteEnPanne,
      apresUnEchec: (cause) => apresUnEchec(2, cause),
    });
    expect(etat).toEqual({
      kind: 'mis-de-cote',
      cause: 'échec : dépôt du brouillon',
      tentatives: 3,
    });
  });

  it('nomme l’étape de la rédaction quand le modèle échoue', async () => {
    const enPanne = new RedacteurDAccompagnementScripte(new Map(), new Error('surcharge'));
    const etat = await accompagnerLeDevis(unTransfert([unPdf('reference')]), {
      ...dependances({ redacteur: enPanne }),
      apresUnEchec: (cause) => apresUnEchec(2, cause),
    });
    expect(etat).toEqual({ kind: 'mis-de-cote', cause: 'échec : rédaction', tentatives: 3 });
  });
});

describe('trier l’adresse dédiée aux devis', () => {
  it('accompagne chaque devis transféré au lieu de le trier, et rend compte des refus', async () => {
    const journal = new JournalEnMemoire();
    const horloge = new HorlogeFixe();
    const accompagnement = unAccompagnement();
    const recu = (id: string, pdf: PieceJointe) =>
      unCourriel({
        id,
        recuLe: INSTANT_DE_REFERENCE - UNE_HEURE,
        expediteur: { nom: 'Julien Mercier', adresse: DIRECTION },
        piecesJointes: [pdf],
      });
    const boite = {
      id: 'envoi-devis',
      adresse: 'envoi-devis@atelier-thermique.test',
      parallelisme: 2,
      reception: new BoiteEnMemoire([
        recu('1', unPdf('reference')),
        recu('2', unPdf('renomme', 'D-2027-0001-v2.pdf')),
      ]),
      envoyes: new BoiteEnMemoire([]),
      depositaire: new DepositaireEnMemoire(),
      accompagnement,
    };
    const signalerUnePanne = vi.fn();
    await creerLesCasDUsageDesBoites({
      boites: [boite],
      journal,
      horloge,
      signalerUnePanne,
    }).relever('envoi-devis');
    const trieur = new TrieurScripte();
    const tri = creerLeTri({
      boites: [boite],
      journal,
      horloge,
      modeles: {
        trieur,
        redacteur: new RedacteurScripte(),
        redacteurDAccompagnement: new RedacteurDAccompagnementScripte(),
      },
      signalerUnePanne,
    });

    expect(await tri.trier('envoi-devis')).toEqual({
      ok: true,
      value: {
        desactive: false,
        traites: 2,
        sansReponse: 0,
        brouillons: 1,
        aRetenter: 0,
        misDeCote: 1,
        causes: [expect.stringContaining('libellés introuvables : « Total TTC »')],
      },
    });
    // Le tri par le modèle n'a pas lieu, et rien n'est déposé dans la boîte dédiée elle-même.
    expect(trieur.appels).toEqual([]);
    expect(boite.depositaire.depots).toEqual([]);
    expect(accompagnement.depositaire.depots).toHaveLength(1);
    expect(await journal.lire(cleDeTraitement('envoi-devis', '1'))).toMatchObject({
      etat: { kind: 'brouillon-depose' },
    });
  });

  it('compte les tentatives d’un accompagnement en échec, pour le retenter', async () => {
    const journal = new JournalEnMemoire();
    const horloge = new HorlogeFixe();
    const boite = {
      id: 'envoi-devis',
      adresse: 'envoi-devis@atelier-thermique.test',
      parallelisme: 1,
      reception: new BoiteEnMemoire([
        unCourriel({
          id: '1',
          recuLe: INSTANT_DE_REFERENCE - UNE_HEURE,
          expediteur: { nom: null, adresse: DIRECTION },
          piecesJointes: [unPdf('reference')],
        }),
      ]),
      envoyes: new BoiteEnMemoire([]),
      depositaire: new DepositaireEnMemoire(),
      accompagnement: unAccompagnement(),
    };
    const signalerUnePanne = vi.fn();
    await creerLesCasDUsageDesBoites({
      boites: [boite],
      journal,
      horloge,
      signalerUnePanne,
    }).relever('envoi-devis');
    const tri = creerLeTri({
      boites: [boite],
      journal,
      horloge,
      modeles: {
        trieur: new TrieurScripte(),
        redacteur: new RedacteurScripte(),
        redacteurDAccompagnement: new RedacteurDAccompagnementScripte(
          new Map(),
          new Error('panne'),
        ),
      },
      signalerUnePanne,
    });

    expect(await tri.trier('envoi-devis')).toMatchObject({ ok: true, value: { aRetenter: 1 } });
    expect(await journal.lire(cleDeTraitement('envoi-devis', '1'))).toMatchObject({
      etat: { kind: 'a-trier', tentatives: 1 },
    });
  });
});
