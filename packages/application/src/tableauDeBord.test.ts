import type { GabaritDeFormulaire } from '@findandfill/application';
import type { ModeleDeFormulaire } from '@findandfill/domain';
import type { Horloge } from '@mailhelper/application';
import { unCourriel, unInstant } from '@mailhelper/application/testing';
import { describe, expect, it, vi } from 'vitest';

import type { JournalDuTableauDeBord, TableauAEnvoyer } from './ports.js';
import {
  creerLeTableauDeBord,
  EMPREINTE_DES_SEMAINES,
  SOURCE_DES_SEMAINES,
  type DependancesDuTableauDeBord,
} from './tableauDeBord.js';
import {
  JournalDesRelancesEnMemoire,
  JournalDuTableauDeBordEnMemoire,
  unDevisLu,
  unEnvoiDeDevis,
  verifierLeContratDuJournalDuTableauDeBord,
} from './testing/index.js';

verifierLeContratDuJournalDuTableauDeBord('en mémoire', () => {
  const relances = new JournalDesRelancesEnMemoire();
  return Promise.resolve({ tableau: new JournalDuTableauDeBordEnMemoire(relances), relances });
});

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Lundi 1er mars 2027, 8 h à Paris : le tableau de la semaine du 22 au 28 février part. */
const LUNDI = Date.parse('2027-03-01T07:00:00Z');
const horloge: Horloge = { maintenant: () => unInstant(LUNDI) };

const DIRECTION = unCourriel({
  expediteur: { nom: 'Julien Mercier', adresse: 'direction@atelier-thermique.test' },
}).expediteur;

/** Gabarit factice : le « classeur » rempli est le JSON des cellules écrites. */
const gabarit: GabaritDeFormulaire = {
  onglets: () => ['Tableau'],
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

const unModele = (derniereLigne = 13): ModeleDeFormulaire => ({
  nom: 'Tableau de bord',
  sources: [{ id: SOURCE_DES_SEMAINES, libelle: 'Semaines', empreinte: EMPREINTE_DES_SEMAINES }],
  parametres: ['du', 'au'],
  champs: [
    { id: 'du', nature: 'parametre', parametre: 'du', cible: { onglet: 'Tableau', adresse: 'B1' } },
    { id: 'au', nature: 'parametre', parametre: 'au', cible: { onglet: 'Tableau', adresse: 'B2' } },
    {
      id: 'envoyes',
      nature: 'colonne',
      source: SOURCE_DES_SEMAINES,
      filtres: [{ colonne: 'Semaine du', operateur: 'egal', parametre: 'du' }],
      colonne: 'Devis envoyés',
      type: 'nombre',
      cible: { onglet: 'Tableau', adresse: 'B3' },
    },
  ],
  tableaux: [
    {
      id: 'semaines',
      source: SOURCE_DES_SEMAINES,
      filtres: [],
      cible: { onglet: 'Tableau', premiereLigne: 6, derniereLigne },
      colonnes: [
        { colonne: 'Semaine du', type: 'date', vers: 'A' },
        { colonne: 'Devis signés', type: 'nombre', vers: 'E' },
      ],
    },
  ],
});

/** Les faits de février : deux semaines remplies, à Paris. */
async function unJournal(): Promise<JournalDuTableauDeBordEnMemoire> {
  const journal = new JournalDuTableauDeBordEnMemoire();
  const envoi = (numero: string, envoyeLe: string) =>
    unEnvoiDeDevis({
      idCourriel: numero,
      envoyeLe: Date.parse(envoyeLe),
      devis: unDevisLu({ numero }),
    });
  await journal.relances.inscrireLesEnvois([
    envoi('D-1', '2027-02-16T09:00:00Z'),
    // Dimanche 21 à 23 h 30 en UTC : lundi 22 à 0 h 30 à Paris.
    envoi('D-2', '2027-02-21T23:30:00Z'),
    envoi('D-3', '2027-02-25T09:00:00Z'),
  ]);
  await journal.relances.reserverLaRelance(
    { boite: 'devis', numero: 'D-1', rang: 1 },
    Date.parse('2027-02-19T09:00:00Z'),
  );
  await journal.relances.reserverLaRelance(
    { boite: 'devis', numero: 'D-1', rang: 2 },
    Date.parse('2027-02-26T09:00:00Z'),
  );
  await journal.noterLesSignatures([
    { devis: 'D-1', signeLe: '2027-02-23' },
    // Signé le jour du tableau : compté la semaine prochaine.
    { devis: 'D-2', signeLe: '2027-03-01' },
  ]);
  return journal;
}

function creer(surcharge: Partial<DependancesDuTableauDeBord> = {}) {
  const envoyes: TableauAEnvoyer[] = [];
  const signalerUnePanne = vi.fn();
  const dependances: DependancesDuTableauDeBord = {
    configuration: {
      modele: unModele(),
      gabarit: { nom: 'tableau-de-bord.xlsx', octets: new Uint8Array([1]) },
      destinataires: [DIRECTION],
    },
    journal: new JournalDuTableauDeBordEnMemoire(),
    expediteur: {
      envoyer: (tableau) => {
        envoyes.push(tableau);
        return Promise.resolve();
      },
    },
    ouvreur: { ouvrir: () => Promise.resolve(gabarit) },
    horloge,
    fuseau: 'Europe/Paris',
    signalerUnePanne,
    ...surcharge,
  };
  return { tableauDeBord: creerLeTableauDeBord(dependances), envoyes, signalerUnePanne };
}

const lireLeClasseur = (tableau: TableauAEnvoyer | undefined): unknown =>
  JSON.parse(new TextDecoder().decode(tableau?.classeur.contenu));

const SEMAINE = { du: '2027-02-22', au: '2027-02-28' };

describe('creerLeTableauDeBord', () => {
  it('envoie à la direction les chiffres de la semaine écoulée, et des sept d’avant', async () => {
    const journal = await unJournal();
    const { tableauDeBord, envoyes, signalerUnePanne } = creer({ journal });

    expect(await tableauDeBord.envoyer()).toEqual({
      ok: true,
      value: { semaine: SEMAINE, envoye: true, devisEnvoyes: 2, relances: 1, devisSignes: 1 },
    });
    expect(envoyes).toHaveLength(1);
    const [tableau] = envoyes;
    expect(tableau?.a).toEqual([DIRECTION]);
    expect(tableau?.objet).toBe(
      'Tableau de bord de la semaine du 22 février 2027 au 28 février 2027',
    );
    expect(tableau?.corps).toContain(
      '- devis envoyés : 2\n- relances faites : 1\n- devis signés : 1',
    );
    expect(tableau?.classeur.nom).toBe('tableau-de-bord-2027-02-22.xlsx');
    expect(tableau?.classeur.type).toBe(XLSX);
    // Huit semaines, du 4 janvier au 28 février ; seules les deux dernières ont des faits.
    expect(lireLeClasseur(tableau)).toEqual({
      B1: { nature: 'texte', texte: '2027-02-22' },
      B2: { nature: 'texte', texte: '2027-02-28' },
      B3: { nature: 'nombre', nombre: 2 },
      ...Object.fromEntries(
        ['01-04', '01-11', '01-18', '01-25', '02-01', '02-08', '02-15', '02-22'].flatMap(
          (jour, rang) => [
            [`A${String(6 + rang)}`, { nature: 'date', date: `2027-${jour}` }],
            [`E${String(6 + rang)}`, { nature: 'nombre', nombre: jour === '02-22' ? 1 : 0 }],
          ],
        ),
      ),
    });
    expect([...journal.semaines]).toEqual([['2027-02-22', LUNDI]]);
    expect(signalerUnePanne).not.toHaveBeenCalled();
  });

  it('n’envoie pas deux fois le tableau d’une semaine, n8n rejouant le déclenchement', async () => {
    const { tableauDeBord, envoyes } = creer({ journal: await unJournal() });
    await tableauDeBord.envoyer();
    expect(await tableauDeBord.envoyer()).toEqual({
      ok: true,
      value: { semaine: SEMAINE, envoye: false, devisEnvoyes: 2, relances: 1, devisSignes: 1 },
    });
    expect(envoyes).toHaveLength(1);
  });

  it('n’envoie rien d’un gabarit qui ne se remplit pas, et libère la semaine', async () => {
    const journal = new JournalDuTableauDeBordEnMemoire();
    const { tableauDeBord, envoyes } = creer({
      journal,
      configuration: {
        modele: unModele(12),
        gabarit: { nom: 'tableau-de-bord.xlsx', octets: new Uint8Array([1]) },
        destinataires: [DIRECTION],
      },
    });
    expect(await tableauDeBord.envoyer()).toEqual({
      ok: false,
      error: {
        kind: 'tableau-invalide',
        // Le message de FindAndFill dit les lignes du tableau en articles : ceux des bons.
        details: ['8 articles, pour 7 lignes dans le gabarit'],
      },
    });
    expect(envoyes).toEqual([]);
    expect(journal.semaines.size).toBe(0);
  });

  it('libère la semaine si l’envoi échoue : elle sera retentée', async () => {
    const journal = new JournalDuTableauDeBordEnMemoire();
    const panne = new Error('SMTP injoignable');
    const { tableauDeBord, signalerUnePanne } = creer({
      journal,
      expediteur: { envoyer: () => Promise.reject(panne) },
    });
    expect(await tableauDeBord.envoyer()).toEqual({
      ok: false,
      error: { kind: 'envoi-impossible' },
    });
    expect(signalerUnePanne).toHaveBeenCalledWith(panne);
    expect(journal.semaines.size).toBe(0);
  });

  it('ne réserve rien si les faits ne peuvent pas être lus', async () => {
    const panne = new Error('base injoignable');
    const reserver = vi.fn();
    const journal: JournalDuTableauDeBord = {
      noterLesSignatures: () => Promise.resolve(),
      lireLesFaits: () => Promise.reject(panne),
      reserverLaSemaine: reserver,
      libererLaSemaine: () => Promise.resolve(),
    };
    const { tableauDeBord, signalerUnePanne } = creer({ journal });
    expect(await tableauDeBord.envoyer()).toEqual({
      ok: false,
      error: { kind: 'envoi-impossible' },
    });
    expect(signalerUnePanne).toHaveBeenCalledWith(panne);
    expect(reserver).not.toHaveBeenCalled();
  });

  it('signale aussi l’échec de la libération, sans le laisser remonter', async () => {
    const envoi = new Error('SMTP injoignable');
    const liberation = new Error('base injoignable');
    const journal = new JournalDuTableauDeBordEnMemoire();
    journal.libererLaSemaine = () => Promise.reject(liberation);
    const { tableauDeBord, signalerUnePanne } = creer({
      journal,
      expediteur: { envoyer: () => Promise.reject(envoi) },
    });
    expect(await tableauDeBord.envoyer()).toEqual({
      ok: false,
      error: { kind: 'envoi-impossible' },
    });
    expect(signalerUnePanne.mock.calls).toEqual([[envoi], [liberation]]);
  });
});
