import { describe, expect, it } from 'vitest';

import { ConfigurationInvalide } from './configuration.js';
import {
  FICHIER_DES_BOITES_PAR_DEFAUT,
  lireLesBoites,
  variableDuMotDePasse,
} from './configurationDesBoites.js';

const uneBoite = (surcharges: Record<string, unknown> = {}) => ({
  id: 'devis',
  adresse: 'devis@atelier-thermique.test',
  nom: 'Atelier Thermique Démo',
  parallelisme: 3,
  imap: {
    hote: 'greenmail',
    port: 3143,
    securise: false,
    utilisateur: 'devis@atelier-thermique.test',
  },
  ...surcharges,
});

const unFichier =
  (contenu: unknown) =>
  (chemin: string): string => {
    if (chemin !== 'boites.json') throw new Error(`fichier inattendu : ${chemin}`);
    return JSON.stringify(contenu);
  };

const ENV = { FICHIER_DES_BOITES: 'boites.json', BOITE_DEVIS_MOT_DE_PASSE: 'mot-de-passe' };

describe('lireLesBoites', () => {
  it('lit chaque boîte et son mot de passe', () => {
    expect(lireLesBoites(ENV, unFichier([uneBoite()]))).toEqual([
      {
        id: 'devis',
        adresse: 'devis@atelier-thermique.test',
        nom: 'Atelier Thermique Démo',
        parallelisme: 3,
        imap: {
          hote: 'greenmail',
          port: 3143,
          securise: false,
          utilisateur: 'devis@atelier-thermique.test',
          motDePasse: 'mot-de-passe',
        },
        accompagnement: null,
        commandes: null,
        rappels: null,
        relances: false,
        smtp: null,
      },
    ]);
  });

  describe('relances', () => {
    const SMTP = { hote: 'greenmail', port: 3025, securise: false };

    it('relance en brouillon les devis envoyés de la boîte qui le demande', () => {
      const [boite] = lireLesBoites(ENV, unFichier([uneBoite({ relances: 'brouillon' })]));
      expect(boite).toMatchObject({ relances: 'brouillon', smtp: null });
    });

    it('relance par envoi, avec le serveur SMTP de la boîte', () => {
      const [boite] = lireLesBoites(ENV, unFichier([uneBoite({ relances: 'envoi', smtp: SMTP })]));
      expect(boite).toMatchObject({ relances: 'envoi', smtp: SMTP });
    });

    it('exige le serveur SMTP en mode envoi', () => {
      expect(() => lireLesBoites(ENV, unFichier([uneBoite({ relances: 'envoi' })]))).toThrow(
        'boites.0.smtp est obligatoire pour envoyer les relances',
      );
    });

    it.each([true, 'oui'])('refuse la valeur %j', (relances) => {
      expect(() => lireLesBoites(ENV, unFichier([uneBoite({ relances })]))).toThrow(
        'boites.0.relances doit valoir false, "brouillon" ou "envoi"',
      );
    });
  });

  describe('adresse dédiée aux devis', () => {
    const ACCOMPAGNEMENT = {
      brouillonsDans: 'devis',
      expediteursAutorises: ['direction@atelier-thermique.test'],
    };
    const DEDIEE = uneBoite({
      id: 'envoi-devis',
      adresse: 'envoi-devis@atelier-thermique.test',
      accompagnement: ACCOMPAGNEMENT,
    });
    const AVEC_DEDIEE = { ...ENV, BOITE_ENVOI_DEVIS_MOT_DE_PASSE: 'autre' };
    const lire = (boites: unknown[]) => () => lireLesBoites(AVEC_DEDIEE, unFichier(boites));

    it('lit la boîte des brouillons et les expéditeurs autorisés', () => {
      expect(lire([uneBoite(), DEDIEE])()[1]?.accompagnement).toEqual({
        brouillonsDans: 'devis',
        expediteursAutorises: ['direction@atelier-thermique.test'],
      });
    });

    it.each([
      ['une boîte inconnue', { brouillonsDans: 'inconnue' }],
      ['elle-même', { brouillonsDans: 'envoi-devis' }],
    ])('refuse de déposer les brouillons dans %s', (_cas, surcharge) => {
      const boite = { ...DEDIEE, accompagnement: { ...ACCOMPAGNEMENT, ...surcharge } };
      expect(lire([uneBoite(), boite])).toThrow(
        'boites.1.accompagnement.brouillonsDans doit nommer une autre boîte décrite, sans adresse dédiée',
      );
    });

    it('refuse les relances depuis l’adresse dédiée', () => {
      expect(lire([uneBoite(), { ...DEDIEE, relances: 'brouillon' }])).toThrow(
        'boites.1.relances doit valoir false pour une adresse dédiée : relancez depuis brouillonsDans',
      );
    });

    it.each([
      [[], 'doit nommer au moins une adresse'],
      [['direction'], 'adresse invalide'],
    ])('refuse les expéditeurs autorisés %j', (expediteursAutorises, message) => {
      const boite = {
        ...DEDIEE,
        accompagnement: { ...ACCOMPAGNEMENT, expediteursAutorises },
      };
      expect(lire([uneBoite(), boite])).toThrow(message);
    });
  });

  describe('adresse dédiée aux commandes', () => {
    const COMMANDES = {
      brouillonsDans: 'devis',
      expediteursAutorises: ['direction@atelier-thermique.test'],
    };
    const DEDIEE = uneBoite({
      id: 'envoi-commandes',
      adresse: 'envoi-commandes@atelier-thermique.test',
      commandes: COMMANDES,
    });
    const AVEC_DEDIEE = { ...ENV, BOITE_ENVOI_COMMANDES_MOT_DE_PASSE: 'autre' };
    const lire = (boites: unknown[]) => () => lireLesBoites(AVEC_DEDIEE, unFichier(boites));

    it('lit la boîte des brouillons et les expéditeurs autorisés', () => {
      expect(lire([uneBoite(), DEDIEE])()[1]?.commandes).toEqual(COMMANDES);
    });

    it('refuse de déposer ses brouillons dans une autre adresse dédiée', () => {
      const devis = uneBoite({
        id: 'envoi-devis',
        adresse: 'envoi-devis@atelier-thermique.test',
        accompagnement: COMMANDES,
      });
      const versLAutre = { ...DEDIEE, commandes: { ...COMMANDES, brouillonsDans: 'envoi-devis' } };
      expect(() =>
        lireLesBoites(
          { ...AVEC_DEDIEE, BOITE_ENVOI_DEVIS_MOT_DE_PASSE: 'x' },
          unFichier([uneBoite(), devis, versLAutre]),
        ),
      ).toThrow(
        'boites.2.commandes.brouillonsDans doit nommer une autre boîte décrite, sans adresse dédiée',
      );
    });

    it('refuse une adresse qui accompagne les devis et prépare les commandes à la fois', () => {
      expect(lire([uneBoite(), { ...DEDIEE, accompagnement: COMMANDES }])).toThrow(
        'boites.1 ne peut servir qu’à un seul usage dédié (accompagnement, commandes)',
      );
    });

    it('refuse les relances depuis l’adresse dédiée aux commandes', () => {
      expect(lire([uneBoite(), { ...DEDIEE, relances: 'brouillon' }])).toThrow(
        'boites.1.relances doit valoir false pour une adresse dédiée',
      );
    });
  });

  describe('adresse dédiée aux contrats d’entretien', () => {
    const RAPPELS = {
      brouillonsDans: 'devis',
      expediteursAutorises: ['direction@atelier-thermique.test'],
    };
    const DEDIEE = uneBoite({
      id: 'envoi-contrats',
      adresse: 'envoi-contrats@atelier-thermique.test',
      rappels: RAPPELS,
    });
    const AVEC_DEDIEE = { ...ENV, BOITE_ENVOI_CONTRATS_MOT_DE_PASSE: 'autre' };
    const lire = (boites: unknown[]) => () => lireLesBoites(AVEC_DEDIEE, unFichier(boites));

    it('lit la boîte des brouillons et les expéditeurs autorisés', () => {
      expect(lire([uneBoite(), DEDIEE])()[1]?.rappels).toEqual(RAPPELS);
    });

    it('refuse de déposer ses brouillons dans sa propre adresse', () => {
      const versElle = { ...DEDIEE, rappels: { ...RAPPELS, brouillonsDans: 'envoi-contrats' } };
      expect(lire([uneBoite(), versElle])).toThrow(
        'boites.1.rappels.brouillonsDans doit nommer une autre boîte décrite, sans adresse dédiée',
      );
    });

    it('refuse une adresse qui prépare aussi les commandes', () => {
      expect(lire([uneBoite(), { ...DEDIEE, commandes: RAPPELS }])).toThrow(
        'boites.1 ne peut servir qu’à un seul usage dédié (commandes, rappels)',
      );
    });

    it('refuse les relances depuis l’adresse dédiée aux contrats', () => {
      expect(lire([uneBoite(), { ...DEDIEE, relances: 'brouillon' }])).toThrow(
        'boites.1.relances doit valoir false pour une adresse dédiée',
      );
    });
  });

  it('traite deux courriels à la fois par défaut', () => {
    const sansParallelisme = { ...uneBoite(), parallelisme: undefined };
    expect(lireLesBoites(ENV, unFichier([sansParallelisme]))[0]?.parallelisme).toBe(2);
  });

  it('lit config/boites.json quand aucun fichier n’est indiqué', () => {
    const lus: string[] = [];
    const lire = (chemin: string) => {
      lus.push(chemin);
      return JSON.stringify([uneBoite()]);
    };
    lireLesBoites({ BOITE_DEVIS_MOT_DE_PASSE: 'x' }, lire);
    expect(lus).toEqual([FICHIER_DES_BOITES_PAR_DEFAUT]);
  });

  it('nomme la variable du mot de passe d’après l’identifiant', () => {
    expect(variableDuMotDePasse('devis-2')).toBe('BOITE_DEVIS_2_MOT_DE_PASSE');
  });

  it.each([
    [
      'fichier absent',
      () => {
        throw new Error('ENOENT');
      },
      'boites.json est illisible',
    ],
    ['JSON invalide', () => '{', 'boites.json est illisible'],
  ])('refuse un %s', (_cas, lire, message) => {
    expect(() => lireLesBoites(ENV, lire)).toThrow(ConfigurationInvalide);
    expect(() => lireLesBoites(ENV, lire)).toThrow(message);
  });

  it.each([
    ['liste vide', [], 'doit décrire au moins une boîte'],
    ['identifiant en majuscules', [uneBoite({ id: 'Devis' })], 'boites.0.id minuscules'],
    ['adresse invalide', [uneBoite({ adresse: 'devis' })], 'boites.0.adresse adresse invalide'],
    ['parallélisme trop grand', [uneBoite({ parallelisme: 11 })], 'entre 1 et 10'],
    ['parallélisme décimal', [uneBoite({ parallelisme: 1.5 })], 'doit être un entier'],
    [
      'port texte',
      [uneBoite({ imap: { ...uneBoite().imap, port: '993' } })],
      'boites.0.imap.port doit être un nombre',
    ],
    ['champ inconnu', [uneBoite({ motDePasse: 'en clair' })], 'boites.0'],
    ['identifiants en double', [uneBoite(), uneBoite()], 'même identifiant'],
  ])('refuse une %s', (_cas, boites, message) => {
    expect(() => lireLesBoites(ENV, unFichier(boites))).toThrow(message);
  });

  it('exige le mot de passe de chaque boîte, sans jamais afficher de valeur', () => {
    const boites = [
      uneBoite(),
      uneBoite({ id: 'accueil', adresse: 'accueil@atelier-thermique.test' }),
    ];
    expect(() =>
      lireLesBoites({ ...ENV, BOITE_ACCUEIL_MOT_DE_PASSE: '' }, unFichier(boites)),
    ).toThrow(/BOITE_ACCUEIL_MOT_DE_PASSE est obligatoire$/);
    expect(() => lireLesBoites(ENV, unFichier(boites))).not.toThrow('mot-de-passe');
  });
});
