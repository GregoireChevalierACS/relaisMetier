import { join } from 'node:path';

import { EMPREINTE_DES_SEMAINES } from '@relaismetier/application';
import { describe, expect, it } from 'vitest';

import { ConfigurationInvalide } from './configuration.js';
import type { ConfigurationDeBoite } from './configurationDesBoites.js';
import { lireLaConfigurationDuTableauDeBord } from './configurationDuTableauDeBord.js';

const SMTP = { hote: 'smtp.exemple.test', port: 587, securise: false };

const uneBoite = (id: string, smtp: ConfigurationDeBoite['smtp']): ConfigurationDeBoite => ({
  id,
  adresse: `${id}@atelier-thermique.test`,
  nom: 'Atelier Thermique Démo',
  parallelisme: 1,
  imap: {
    hote: 'imap.exemple.test',
    port: 993,
    securise: true,
    utilisateur: `${id}@atelier-thermique.test`,
    motDePasse: 'secret',
  },
  accompagnement: null,
  commandes: null,
  rappels: null,
  relances: false,
  smtp,
});

const BOITES = [uneBoite('devis', SMTP), uneBoite('accueil', null)];

const TABLEAU = {
  envoyeDepuis: 'devis',
  destinataires: [{ nom: 'Direction', adresse: 'direction@atelier-thermique.test' }],
  gabarit: 'gabarits/tableau.xlsx',
  modele: 'modeles/tableau.json',
};
const MODELE = {
  nom: 'Tableau de bord',
  parametres: ['du', 'au'],
  champs: [
    { id: 'du', nature: 'parametre', parametre: 'du', cible: { onglet: 'T', adresse: 'B1' } },
  ],
  tableaux: [
    {
      id: 'semaines',
      source: 'semaines',
      filtres: [],
      cible: { onglet: 'T', premiereLigne: 4, derniereLigne: 11 },
      colonnes: [{ colonne: 'Devis signés', type: 'nombre', vers: 'B' }],
    },
  ],
};

/** Des fichiers en mémoire, sous conf/ : tableau-de-bord.json, le modèle et le gabarit. */
function lire({
  tableau = TABLEAU,
  modele = MODELE,
  env = { FICHIER_DU_TABLEAU_DE_BORD: join('conf', 'tableau-de-bord.json') },
}: { tableau?: unknown; modele?: unknown; env?: Record<string, string> } = {}) {
  const fichiers = new Map<string, string>([
    [
      env['FICHIER_DU_TABLEAU_DE_BORD'] ?? 'config/tableau-de-bord.json',
      typeof tableau === 'string' ? tableau : JSON.stringify(tableau),
    ],
    [join('conf', 'modeles', 'tableau.json'), JSON.stringify(modele)],
    [join('config', 'modeles', 'tableau.json'), JSON.stringify(modele)],
  ]);
  return () =>
    lireLaConfigurationDuTableauDeBord(
      env,
      BOITES,
      (chemin) => {
        const contenu = fichiers.get(chemin);
        if (contenu === undefined) throw new Error(`absent : ${chemin}`);
        return contenu;
      },
      (chemin) => {
        if (!chemin.endsWith(join('gabarits', 'tableau.xlsx'))) throw new Error('absent');
        return new Uint8Array([1, 2]);
      },
    );
}

describe('lireLaConfigurationDuTableauDeBord', () => {
  it('lit la boîte d’envoi, les destinataires, le gabarit et le modèle, sa source ajoutée', () => {
    const { boite, configuration } = lire()();
    expect(boite.id).toBe('devis');
    expect(boite.smtp).toEqual(SMTP);
    expect(configuration.destinataires.map(({ adresse }) => adresse)).toEqual([
      'direction@atelier-thermique.test',
    ]);
    expect(configuration.gabarit).toEqual({
      nom: 'gabarits/tableau.xlsx',
      octets: new Uint8Array([1, 2]),
    });
    expect(configuration.modele.sources).toEqual([
      { id: 'semaines', libelle: 'Semaines', empreinte: EMPREINTE_DES_SEMAINES },
    ]);
  });

  it('lit config/tableau-de-bord.json par défaut', () => {
    expect(lire({ env: {} })().boite.id).toBe('devis');
  });

  it.each<[string, Parameters<typeof lire>[0], string]>([
    ['un fichier qui n’est pas du JSON', { tableau: '{' }, 'fichier illisible'],
    [
      'un tableau sans destinataire',
      { tableau: { ...TABLEAU, destinataires: [] } },
      'destinataires doit nommer au moins un destinataire',
    ],
    [
      'une boîte inconnue',
      { tableau: { ...TABLEAU, envoyeDepuis: 'direction' } },
      'envoyeDepuis : boîte « direction » inconnue',
    ],
    [
      'une boîte sans serveur SMTP',
      { tableau: { ...TABLEAU, envoyeDepuis: 'accueil' } },
      'envoyeDepuis : la boîte « accueil » n’a pas de serveur SMTP',
    ],
    [
      'une adresse refusée',
      { tableau: { ...TABLEAU, destinataires: [{ nom: 'Direction', adresse: 'direction' }] } },
      'adresse de « Direction » invalide',
    ],
    [
      'un modèle qui lit une colonne absente des semaines',
      {
        modele: {
          ...MODELE,
          tableaux: [
            { ...MODELE.tableaux[0], colonnes: [{ colonne: 'CA', type: 'montant', vers: 'C' }] },
          ],
        },
      },
      '« semaines » : colonne « CA » absente de la source',
    ],
    [
      'un modèle qui attend un paramètre que le service ne donne pas',
      { modele: { ...MODELE, parametres: ['du', 'au', 'boite'] } },
      'paramètre « boite » inconnu : le service ne donne que du, au',
    ],
    [
      'un gabarit introuvable',
      { tableau: { ...TABLEAU, gabarit: 'gabarits/autre.xlsx' } },
      'gabarit « gabarits/autre.xlsx » illisible',
    ],
  ])('refuse %s, en le nommant', (_cas, fichiers, message) => {
    expect(lire(fichiers)).toThrow(ConfigurationInvalide);
    expect(lire(fichiers)).toThrow(message);
  });
});
