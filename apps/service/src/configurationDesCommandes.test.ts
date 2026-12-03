import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FOURNISSEURS } from '@relaismetier/jeu-synthetique';
import { describe, expect, it } from 'vitest';

import { ConfigurationInvalide } from './configuration.js';
import {
  FICHIER_DES_COMMANDES_PAR_DEFAUT,
  lireLaConfigurationDesCommandes,
} from './configurationDesCommandes.js';

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));

describe('lireLaConfigurationDesCommandes : la configuration versionnée', () => {
  const configuration = lireLaConfigurationDesCommandes(
    {},
    (chemin) => readFileSync(join(RACINE, chemin), 'utf8'),
    (chemin) => readFileSync(join(RACINE, chemin)),
  );

  it('lit config/commandes.json par défaut', () => {
    expect(FICHIER_DES_COMMANDES_PAR_DEFAUT).toBe('config/commandes.json');
    expect(configuration.lignes.onglet).toBe('Lignes');
  });

  it('décrit chaque fournisseur du jeu synthétique, sous le nom qu’écrit l’export', () => {
    expect(
      configuration.fournisseurs.map(({ code, nom, adresse }) => [code, nom, adresse.adresse]),
    ).toEqual(Object.values(FOURNISSEURS).map(({ code, nom, courriel }) => [code, nom, courriel]));
  });

  it('partage un modèle et un gabarit entre les fournisseurs qui utilisent le bon standard', () => {
    const [distritherm, hydropieces, granules] = configuration.fournisseurs;
    expect(hydropieces?.modele).toBe(granules?.modele);
    expect(hydropieces?.gabarit.octets).toBe(granules?.gabarit.octets);
    expect(distritherm?.modele.nom).toBe("Bon de commande Distri'Therm");
    expect(distritherm?.modele.sources.map(({ id }) => id)).toEqual(['devis', 'lignes']);
  });
});

const EXPORT = {
  devis: { onglet: 'Devis signés', entetes: ['N° devis', 'Objet', 'Date de signature'] },
  lignes: { onglet: 'Lignes', entetes: ['N° devis', 'Référence', 'Fournisseur'] },
};
const MODELE = {
  nom: 'Bon',
  parametres: ['commande', 'devis', 'fournisseur'],
  champs: [
    {
      id: 'numero',
      nature: 'parametre',
      parametre: 'commande',
      cible: { onglet: 'Bon', adresse: 'B2' },
    },
  ],
  tableaux: [
    {
      id: 'articles',
      source: 'lignes',
      filtres: [
        { colonne: 'N° devis', operateur: 'egal', parametre: 'devis' },
        { colonne: 'Fournisseur', operateur: 'different', valeur: '' },
      ],
      cible: { onglet: 'Bon', premiereLigne: 5, derniereLigne: 9 },
      colonnes: [{ colonne: 'Référence', type: 'texte', vers: 'A' }],
    },
  ],
};
const FOURNISSEUR = {
  code: 'distri',
  nom: 'Distri',
  courriel: 'commandes@distri.test',
  gabarit: 'gabarits/bon.xlsx',
  modele: 'modeles/bon.json',
};

/** Des fichiers en mémoire, sous conf/ : commandes.json, le modèle et le gabarit. */
function lire({
  commandes = { export: EXPORT, fournisseurs: [FOURNISSEUR] },
  modele = MODELE,
}: { commandes?: unknown; modele?: unknown } = {}) {
  const fichiers = new Map<string, string>([
    [
      join('conf', 'commandes.json'),
      typeof commandes === 'string' ? commandes : JSON.stringify(commandes),
    ],
    [join('conf', 'modeles', 'bon.json'), JSON.stringify(modele)],
    [join('conf', 'modeles', 'casse.json'), '{'],
  ]);
  return () =>
    lireLaConfigurationDesCommandes(
      { FICHIER_DES_COMMANDES: join('conf', 'commandes.json') },
      (chemin) => {
        const contenu = fichiers.get(chemin);
        if (contenu === undefined) throw new Error(`absent : ${chemin}`);
        return contenu;
      },
      (chemin) => {
        if (chemin !== join('conf', 'gabarits', 'bon.xlsx')) throw new Error(`absent : ${chemin}`);
        return new Uint8Array([1, 2]);
      },
    );
}

describe('lireLaConfigurationDesCommandes', () => {
  it('lit les chemins depuis le dossier du fichier, et ajoute au modèle les sources de l’export', () => {
    const [fournisseur] = lire()().fournisseurs;
    expect(fournisseur?.gabarit).toEqual({
      nom: 'gabarits/bon.xlsx',
      octets: new Uint8Array([1, 2]),
    });
    expect(fournisseur?.modele.sources).toEqual([
      { id: 'devis', libelle: 'Devis signés', empreinte: EXPORT.devis },
      { id: 'lignes', libelle: 'Lignes des devis signés', empreinte: EXPORT.lignes },
    ]);
  });

  it.each<[string, Parameters<typeof lire>[0], string]>([
    ['un fichier qui n’est pas du JSON', { commandes: 'pas du json' }, 'fichier illisible'],
    [
      'un fournisseur sans gabarit .xlsx',
      { commandes: { export: EXPORT, fournisseurs: [{ ...FOURNISSEUR, gabarit: 'bon.pdf' }] } },
      'fournisseurs.0.gabarit doit être un classeur .xlsx',
    ],
    [
      'un export qui ne nomme pas le fournisseur des lignes',
      {
        commandes: {
          export: { ...EXPORT, lignes: { onglet: 'Lignes', entetes: ['Devis', 'Référence'] } },
          fournisseurs: [FOURNISSEUR],
        },
      },
      'export.lignes doit nommer les colonnes « N° devis », « Fournisseur »',
    ],
    [
      'un export qui ne nomme pas la date de signature des devis',
      {
        commandes: {
          export: {
            ...EXPORT,
            devis: { onglet: 'Devis signés', entetes: ['N° devis', 'Signé le'] },
          },
          fournisseurs: [FOURNISSEUR],
        },
      },
      'export.devis doit nommer les colonnes « Date de signature »',
    ],
    [
      'deux fournisseurs de même nom ou de même code',
      { commandes: { export: EXPORT, fournisseurs: [FOURNISSEUR, FOURNISSEUR] } },
      'deux fournisseurs ont le même code : « distri »',
    ],
    [
      'un modèle illisible',
      {
        commandes: {
          export: EXPORT,
          fournisseurs: [{ ...FOURNISSEUR, modele: 'modeles/casse.json' }],
        },
      },
      'casse.json) :\n- fichier illisible',
    ],
    [
      'un modèle mal formé',
      { modele: { ...MODELE, champs: [{ id: 'x', nature: 'formule' }] } },
      'champs.0.nature',
    ],
    [
      'un modèle qui lit une colonne absente de l’export',
      {
        modele: {
          ...MODELE,
          tableaux: [
            { ...MODELE.tableaux[0], colonnes: [{ colonne: 'Prix', type: 'montant', vers: 'B' }] },
          ],
        },
      },
      '« articles » : colonne « Prix » absente de la source',
    ],
    [
      'un modèle qui attend un paramètre que le service ne donne pas',
      { modele: { ...MODELE, parametres: [...MODELE.parametres, 'chantier'] } },
      'paramètre « chantier » inconnu : le service ne donne que commande, date, devis, fournisseur',
    ],
    [
      'un gabarit introuvable',
      {
        commandes: {
          export: EXPORT,
          fournisseurs: [{ ...FOURNISSEUR, gabarit: 'gabarits/autre.xlsx' }],
        },
      },
      'gabarit « gabarits/autre.xlsx » illisible',
    ],
    [
      'une adresse refusée',
      { commandes: { export: EXPORT, fournisseurs: [{ ...FOURNISSEUR, courriel: 'distri' }] } },
      'adresse de « Distri » invalide',
    ],
  ])('refuse %s, en le nommant', (_cas, fichiers, message) => {
    expect(lire(fichiers)).toThrow(ConfigurationInvalide);
    expect(lire(fichiers)).toThrow(message);
  });

  it('décrit chaque problème d’un modèle, et d’une structure d’export mal décrite', () => {
    const fautif = {
      ...MODELE,
      parametres: ['commande', 'commande'],
      champs: [
        {
          id: 'numero',
          nature: 'parametre',
          parametre: 'commande',
          cible: { onglet: 'Bon', adresse: 'B0' },
        },
        {
          id: 'numero',
          nature: 'colonne',
          source: 'contrats',
          filtres: [{ colonne: 'N° devis', operateur: 'egal', parametre: 'devis' }],
          colonne: 'Client',
          type: 'texte',
          cible: { onglet: 'Bon', adresse: 'B3' },
        },
      ],
      tableaux: [{ ...MODELE.tableaux[0], colonnes: [] }],
    };
    const doublee = {
      ...EXPORT,
      devis: {
        onglet: 'Devis signés',
        entetes: ['N° devis', 'Date de signature', 'Date de signature'],
      },
      lignes: { onglet: 'Lignes', entetes: ['N° devis', 'Fournisseur', 'Fournisseur'] },
    };
    const message = (() => {
      try {
        lire({ commandes: { export: doublee, fournisseurs: [FOURNISSEUR] }, modele: fautif })();
        return '';
      } catch (erreur) {
        return erreur instanceof Error ? erreur.message : '';
      }
    })();
    for (const ligne of [
      'identifiant « numero » en double',
      'identifiant « commande » en double',
      'source « devis » : en-tête « Date de signature » en double',
      'source « lignes » : en-tête « Fournisseur » en double',
      '« numero » : source « contrats » inconnue (devis ou lignes)',
      '« articles » : paramètre « devis » non déclaré',
      '« articles » : tableau sans colonne',
      '« numero » : adresse invalide (B0)',
    ]) {
      expect(message).toContain(`- ${ligne}`);
    }
    expect(lire({ modele: { ...MODELE, champs: [], tableaux: [] } })).toThrow('- ne remplit rien');
  });

  it('signale deux fournisseurs de même nom', () => {
    const autre = { ...FOURNISSEUR, code: 'autre' };
    expect(lire({ commandes: { export: EXPORT, fournisseurs: [FOURNISSEUR, autre] } })).toThrow(
      'deux fournisseurs ont le même nom : « Distri »',
    );
  });
});
