import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { lecteurPdf } from '@findandfill/adapters-fichiers/pdf';
import { unCourriel } from '@mailhelper/application/testing';
import { lireLeDevisTransfere } from '@relaismetier/application';
import { messageDuRefus } from '@relaismetier/domain';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { describe, expect, it } from 'vitest';

import { ConfigurationInvalide } from './configuration.js';
import { FICHIER_DU_MODELE_DE_DEVIS_PAR_DEFAUT, lireLeModeleDeDevis } from './modeleDeDevis.js';

const MODELE_VERSIONNE = fileURLToPath(
  new URL('../../../config/modeles/devis.json', import.meta.url),
);
const lireLeFichier = (chemin: string) => readFileSync(chemin, 'utf8');
const versionne = () =>
  lireLeModeleDeDevis({ FICHIER_DU_MODELE_DE_DEVIS: MODELE_VERSIONNE }, lireLeFichier);

const unModele = (surcharges: Record<string, unknown> = {}) => ({
  tolerance: 3,
  ancres: [{ id: 'numero', texte: 'N°', position: { page: 1, x: 50, y: 100 } }],
  champs: { numero: { zone: { nature: 'apres-ancre', ancre: 'numero' }, type: 'texte' } },
  ...surcharges,
});
const lire = (contenu: unknown) => () =>
  lireLeModeleDeDevis({}, () => (typeof contenu === 'string' ? contenu : JSON.stringify(contenu)));

describe('lireLeModeleDeDevis', () => {
  it('lit le modèle versionné, et config/modeles/devis.json par défaut', () => {
    expect(Object.keys(versionne().champs)).toHaveLength(9);
    const lus: string[] = [];
    lireLeModeleDeDevis({}, (chemin) => {
      lus.push(chemin);
      return JSON.stringify(unModele());
    });
    expect(lus).toEqual([FICHIER_DU_MODELE_DE_DEVIS_PAR_DEFAUT]);
  });

  it('refuse un fichier qui n’est pas du JSON', () => {
    expect(lire('{')).toThrow(ConfigurationInvalide);
    expect(lire('{')).toThrow('fichier illisible, ou qui n’est pas du JSON');
  });

  it('refuse un modèle mal formé, en nommant le champ en cause', () => {
    expect(lire(unModele({ tolerance: 'trois' }))).toThrow(/- tolerance : /);
    expect(
      lire(unModele({ champs: { numero: { zone: { nature: 'cercle' }, type: 'texte' } } })),
    ).toThrow(/- champs\.numero\.zone\.nature : /);
  });

  it.each([
    [{ champs: {} }, 'ne lit aucun champ'],
    [{ tolerance: -1 }, 'tolérance invalide'],
    [
      {
        ancres: [
          { id: 'numero', texte: 'N°', position: { page: 1, x: 0, y: 0 }, tolerance: -1 },
          { id: 'numero', texte: ' ', position: { page: 1, x: 0, y: 0 } },
        ],
      },
      '- ancre « numero » : tolérance invalide\n- ancre « numero » en double\n- ancre « numero » sans texte',
    ],
    [
      { champs: { total: { zone: { nature: 'apres-ancre', ancre: 'ttc' }, type: 'montant' } } },
      'champ « total » : ancre « ttc » inconnue',
    ],
    [
      {
        champs: {
          client: {
            zone: {
              nature: 'rectangle',
              rectangle: { page: 1, x: 0, y: 0, largeur: 0, hauteur: 10 },
              ligne: -1,
            },
            type: 'texte',
          },
        },
      },
      'champ « client » : rectangle invalide',
    ],
  ])('refuse un modèle incohérent (%j)', (surcharges, message) => {
    expect(lire(unModele(surcharges))).toThrow(message);
  });
});

describe('le modèle versionné sur les devis du jeu synthétique', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const accompagnement = {
    depositaire: { deposer: () => Promise.resolve() },
    expediteursAutorises: ['direction@atelier-thermique.test'],
    lecteur: lecteurPdf,
    modele: versionne(),
  };
  const transferer = (fichier: string, nom: string) =>
    lireLeDevisTransfere(
      unCourriel({
        expediteur: { nom: null, adresse: 'direction@atelier-thermique.test' },
        piecesJointes: [
          { nom, type: 'application/pdf', contenu: new Uint8Array(fichiers.get(fichier) ?? []) },
        ],
      }),
      accompagnement,
    );

  it.each(jeu.manifeste.devis.filter((devis) => devis.miseEnPage === 'reference'))(
    'lit au centime $attendu.numero, adressé à son client',
    async ({ fichier, attendu }) => {
      const lu = await transferer(fichier, `${attendu.numero}.pdf`);
      const { client } = attendu;
      expect(lu).toMatchObject({
        ok: true,
        value: {
          devis: {
            numero: attendu.numero,
            date: attendu.date,
            validiteEnJours: attendu.validiteJours,
            objet: attendu.objet,
            client: `${client.civilite} ${client.prenom} ${client.nom}`,
            courrielDuClient: client.courriel,
            totalHt: attendu.totalHt,
            totalTtc: attendu.totalTtc,
            resteACharge: attendu.resteACharge,
          },
          client: { adresse: client.courriel },
        },
      });
    },
  );

  it('refuse la mise en page modifiée, avec un message clair, sans rien lire', async () => {
    const [variante] = jeu.manifeste.devis.filter((devis) => devis.miseEnPage === 'variante');
    const lu = await transferer(variante?.fichier ?? '', 'D-2027-0001-v2.pdf');
    expect(lu).toEqual({
      ok: false,
      error: {
        kind: 'mise-en-page-inconnue',
        fichier: 'D-2027-0001-v2.pdf',
        introuvables: ['N°', 'Désignation', 'Total HT', 'Total TTC', 'Reste à charge'],
        deplaces: ['Tél.'],
        sansTexte: false,
      },
    });
    expect(lu.ok ? '' : messageDuRefus(lu.error)).toContain(
      'sa mise en page ne correspond pas au modèle de lecture',
    );
  });
});
