import type { Horloge } from '@mailhelper/application';
import {
  BoiteEnMemoire,
  boiteEnPanne,
  DepositaireEnMemoire,
  unCourriel,
  unInstant,
} from '@mailhelper/application/testing';
import type { BrouillonADeposer, DepositaireDeBrouillon } from '@mailhelper/application';
import type { Courriel, PieceJointe } from '@mailhelper/domain';
import {
  ajouterJours,
  texteDeLaRelance,
  type Calendrier,
  type RangDeRelance,
} from '@relaismetier/domain';
import { describe, expect, it, vi } from 'vitest';

import type { BoiteGeree } from './boites.js';
import type { ExpediteurDeRelances, RelanceAEnvoyer } from './ports.js';
import { creerLesRelances } from './relances.js';
import {
  JournalDesRelancesEnMemoire,
  MODELE,
  unDevisLu,
  unEnvoiDeDevis,
  unLecteur,
  unPdf,
  unTexte,
  verifierLeContratDuJournalDesRelances,
} from './testing/index.js';

verifierLeContratDuJournalDesRelances('en mémoire', () =>
  Promise.resolve(new JournalDesRelancesEnMemoire()),
);

const PARIS: Calendrier = { fuseau: 'Europe/Paris', absences: [] };
const UN_JOUR = 86_400_000;
/** Le lundi 1er février 2027 à 10 h, heure de Paris : le devis part. */
const ENVOYE_LE = Date.parse('2027-02-01T09:00:00Z');
const CLIENT = 'claire.girard@exemple.test';

const LECTURE = {
  lecteur: unLecteur({ reference: unTexte(), renomme: unTexte({ libelleTtc: 'Montant TTC' }) }),
  modele: MODELE,
};

const unEnvoi = (
  piecesJointes: readonly PieceJointe[] = [unPdf('reference')],
  recuLe = ENVOYE_LE,
  id = 'envoi-1',
): Courriel =>
  unCourriel({
    id,
    expediteur: { nom: 'Atelier Thermique Démo', adresse: 'devis@atelier-thermique.test' },
    objet: 'Votre devis D-2027-0001',
    recuLe,
    piecesJointes,
  });

const unMessageDe = (adresse: string, recuLe: number, id = 'recu-1'): Courriel =>
  unCourriel({ id, expediteur: { nom: null, adresse }, objet: 'RE: Votre devis', recuLe });

interface Boite {
  readonly envoyes?: readonly Courriel[];
  readonly recus?: readonly Courriel[];
  readonly depositaire?: DepositaireDeBrouillon;
  /** null pour une boîte d'où ne partent pas de devis. */
  readonly relances?: BoiteGeree['relances'] | null;
}

const uneBoite = ({
  envoyes = [unEnvoi()],
  recus = [],
  depositaire = new DepositaireEnMemoire(),
  relances = LECTURE,
}: Boite = {}): BoiteGeree => ({
  id: 'devis',
  adresse: 'devis@atelier-thermique.test',
  parallelisme: 2,
  reception: new BoiteEnMemoire(recus),
  envoyes: new BoiteEnMemoire(envoyes),
  depositaire,
  ...(relances === null ? {} : { relances }),
});

/** Les relances d'une boîte, avec une horloge qu'on avance à la main. */
function desRelances(boite: BoiteGeree, journal = new JournalDesRelancesEnMemoire()) {
  let instant = ENVOYE_LE + 3 * 3_600_000;
  const horloge: Horloge = { maintenant: () => unInstant(instant) };
  const signalerUnePanne = vi.fn();
  const relances = creerLesRelances({
    boites: [boite],
    journal,
    horloge,
    calendrier: PARIS,
    signalerUnePanne,
  });
  return {
    relances,
    journal,
    signalerUnePanne,
    allerAu: (iso: string) => {
      instant = Date.parse(iso);
    },
    /** Une relève par jour à 10 h, du jour de l'envoi au jour donné compris. */
    async releverChaqueJourJusquau(dernierJour: string) {
      const jours: string[] = [];
      for (let jour = '2027-02-01'; jour <= dernierJour; jour = ajouterJours(jour, 1)) {
        instant = Date.parse(`${jour}T09:00:00Z`);
        const compte = await relances.relancer('devis');
        if (compte.ok && compte.value.relances > 0) jours.push(jour);
      }
      return jours;
    },
  };
}

const depotsDe = (boite: BoiteGeree): readonly BrouillonADeposer[] =>
  boite.depositaire instanceof DepositaireEnMemoire ? boite.depositaire.depots : [];

const relanceAttendue = (rang: RangDeRelance, jour: string): BrouillonADeposer => ({
  brouillon: {
    a: unCourriel({ expediteur: { nom: 'Mme Claire Girard', adresse: CLIENT } }).expediteur,
    objet: 'Relance : votre devis D-2027-0001 (Remplacement de chaudière)',
    corps: texteDeLaRelance(rang, unDevisLu(), jour),
    enReponseA: unEnvoi().id,
  },
  piecesJointes: [],
});

describe('relancer', () => {
  it('répond « boîte inconnue » pour un identifiant inconnu', async () => {
    expect(await desRelances(uneBoite()).relances.relancer('inconnue')).toEqual({
      ok: false,
      error: { kind: 'boite-inconnue' },
    });
  });

  it('ne lit rien d’une boîte d’où ne partent pas de devis', async () => {
    const envoyes = new BoiteEnMemoire([unEnvoi()]);
    const ordinaire = { ...uneBoite({ relances: null }), envoyes };
    const compte = await desRelances(ordinaire).relances.relancer('devis');
    expect(compte).toMatchObject({ ok: true, value: { desactive: true, relances: 0 } });
    expect(envoyes.criteres).toEqual([]);
  });

  it('répond « boîte injoignable » et signale la panne, sans en exposer la cause', async () => {
    const relances = desRelances({ ...uneBoite(), envoyes: boiteEnPanne() });
    expect(await relances.relances.relancer('devis')).toEqual({
      ok: false,
      error: { kind: 'boite-injoignable' },
    });
    expect(relances.signalerUnePanne).toHaveBeenCalledOnce();
  });

  it('ouvre une séquence pour le devis envoyé, sans relancer le jour même', async () => {
    expect(await desRelances(uneBoite()).relances.relancer('devis')).toEqual({
      ok: true,
      value: {
        desactive: false,
        mode: 'brouillon',
        devisEnvoyes: 1,
        pdfNonLus: 0,
        messagesDeClients: 0,
        envoisDeCommandes: 0,
        nouvellesDeFournisseurs: 0,
        enCours: 1,
        relances: 0,
        differees: 0,
        dejaFaites: 0,
        echecs: 0,
      },
    });
  });

  it('relance à J+3, J+10 et J+21, puis plus', async () => {
    const boite = uneBoite();
    const relances = desRelances(boite);
    expect(await relances.releverChaqueJourJusquau('2027-03-31')).toEqual([
      '2027-02-04',
      '2027-02-11',
      '2027-02-22',
    ]);
    expect(depotsDe(boite)).toEqual([
      relanceAttendue(1, '2027-02-04'),
      relanceAttendue(2, '2027-02-11'),
      relanceAttendue(3, '2027-02-22'),
    ]);
    expect(await relances.relances.relancer('devis')).toMatchObject({
      ok: true,
      value: { enCours: 0, relances: 0 },
    });
  });

  it('garde le calendrier du premier envoi d’un devis renvoyé', async () => {
    const renvoi = unEnvoi([unPdf('reference')], ENVOYE_LE + 2 * UN_JOUR, 'envoi-2');
    const boite = uneBoite({ envoyes: [unEnvoi(), renvoi] });
    expect(await desRelances(boite).releverChaqueJourJusquau('2027-03-31')).toEqual([
      '2027-02-04',
      '2027-02-11',
      '2027-02-22',
    ]);
  });

  it('ne relance plus le client qui a répondu, quelle que soit la casse de son adresse', async () => {
    const boite = uneBoite({
      recus: [
        unMessageDe('Claire.Girard@Exemple.test', ENVOYE_LE + 5 * UN_JOUR),
        unMessageDe('voisin@exemple.test', ENVOYE_LE + 4 * UN_JOUR, 'recu-2'),
      ],
    });
    expect(await desRelances(boite).releverChaqueJourJusquau('2027-03-31')).toEqual(['2027-02-04']);
  });

  it('ne compte pas comme une réponse la demande du client, antérieure au devis', async () => {
    const boite = uneBoite({ recus: [unMessageDe(CLIENT, ENVOYE_LE - UN_JOUR)] });
    const relances = desRelances(boite);
    expect(await relances.relances.relancer('devis')).toMatchObject({
      value: { messagesDeClients: 1, enCours: 1 },
    });
    expect(await relances.releverChaqueJourJusquau('2027-02-28')).toHaveLength(3);
  });

  it('ignore les PDF envoyés qui ne sont pas des devis lisibles, et les autres fichiers', async () => {
    const boite = uneBoite({
      envoyes: [
        unEnvoi([unPdf('renomme', 'D-2027-0001-v2.pdf'), unPdf('logo', 'logo.png', 'image/png')]),
      ],
    });
    expect(await desRelances(boite).relances.relancer('devis')).toMatchObject({
      value: { devisEnvoyes: 0, pdfNonLus: 1, enCours: 0 },
    });
  });

  it('attend son heure pour un fait daté après maintenant', async () => {
    const relances = desRelances(uneBoite());
    relances.allerAu('2027-02-01T08:59:59Z');
    expect(await relances.relances.relancer('devis')).toMatchObject({
      value: { devisEnvoyes: 0, enCours: 0 },
    });
  });

  it('ne relance qu’une fois quand deux relèves se chevauchent', async () => {
    const boite = uneBoite();
    const relances = desRelances(boite);
    await relances.relances.relancer('devis');
    relances.allerAu('2027-02-04T09:00:00Z');
    const comptes = await Promise.all([
      relances.relances.relancer('devis'),
      relances.relances.relancer('devis'),
    ]);
    expect(comptes.map((compte) => (compte.ok ? compte.value.dejaFaites : null)).sort()).toEqual([
      0, 1,
    ]);
    expect(depotsDe(boite)).toHaveLength(1);
  });

  it('libère une relance dont le dépôt échoue, et la retente à la relève suivante', async () => {
    const depots: BrouillonADeposer[] = [];
    const deposer = vi
      .fn<(depot: BrouillonADeposer) => Promise<void>>()
      .mockRejectedValueOnce(new Error('serveur injoignable'))
      .mockImplementation((depot) => {
        depots.push(depot);
        return Promise.resolve();
      });
    const relances = desRelances(uneBoite({ depositaire: { deposer } }));
    await relances.relances.relancer('devis');
    relances.allerAu('2027-02-04T09:00:00Z');

    expect(await relances.relances.relancer('devis')).toMatchObject({
      value: { relances: 0, echecs: 1 },
    });
    expect(relances.signalerUnePanne).toHaveBeenCalledOnce();
    expect(await relances.relances.relancer('devis')).toMatchObject({
      value: { relances: 1, echecs: 0 },
    });
    expect(depots).toEqual([relanceAttendue(1, '2027-02-04')]);
  });

  describe('en mode envoi', () => {
    const unExpediteur = () => {
      const envoyees: RelanceAEnvoyer[] = [];
      const envoyer = vi.fn((relance: RelanceAEnvoyer) => {
        envoyees.push(relance);
        return Promise.resolve();
      });
      return { envoyees, envoi: { envoyer } };
    };
    const enEnvoi = (envoi: ExpediteurDeRelances) => uneBoite({ relances: { ...LECTURE, envoi } });

    it('envoie la relance au client au lieu de déposer un brouillon', async () => {
      const { envoyees, envoi } = unExpediteur();
      const boite = enEnvoi(envoi);
      expect(await desRelances(boite).releverChaqueJourJusquau('2027-03-31')).toEqual([
        '2027-02-04',
        '2027-02-11',
        '2027-02-22',
      ]);
      const { brouillon } = relanceAttendue(1, '2027-02-04');
      expect(envoyees[0]).toEqual({
        a: brouillon.a,
        objet: brouillon.objet,
        corps: brouillon.corps,
      });
      expect(envoyees).toHaveLength(3);
      expect(depotsDe(boite)).toEqual([]);
    });

    it('attend les heures de bureau, sans réserver la relance d’ici là', async () => {
      const { envoyees, envoi } = unExpediteur();
      const relances = desRelances(enEnvoi(envoi));
      await relances.relances.relancer('devis');
      // Jeudi 4 février, 0 h 05 à Paris : la relance est due, mais pas avant 9 h.
      relances.allerAu('2027-02-03T23:05:00Z');
      expect(await relances.relances.relancer('devis')).toMatchObject({
        value: { mode: 'envoi', relances: 0, differees: 1 },
      });
      relances.allerAu('2027-02-04T08:00:00Z');
      expect(await relances.relances.relancer('devis')).toMatchObject({
        value: { relances: 1, differees: 0 },
      });
      expect(envoyees).toHaveLength(1);
    });

    it('libère une relance dont l’envoi échoue, et la retente', async () => {
      const envoyer = vi
        .fn<(relance: RelanceAEnvoyer) => Promise<void>>()
        .mockRejectedValueOnce(new Error('SMTP injoignable'))
        .mockResolvedValue(undefined);
      const relances = desRelances(enEnvoi({ envoyer }));
      await relances.relances.relancer('devis');
      relances.allerAu('2027-02-04T09:00:00Z');
      expect(await relances.relances.relancer('devis')).toMatchObject({ value: { echecs: 1 } });
      expect(await relances.relances.relancer('devis')).toMatchObject({ value: { relances: 1 } });
      expect(envoyer).toHaveBeenCalledTimes(2);
    });
  });

  it('signale un devis inscrit sans adresse valide, et ne dépose rien', async () => {
    const journal = new JournalDesRelancesEnMemoire();
    await journal.inscrireLesEnvois([
      unEnvoiDeDevis({ devis: unDevisLu({ courrielDuClient: 'pas une adresse' }) }),
    ]);
    const boite = uneBoite({ envoyes: [] });
    const relances = desRelances(boite, journal);
    relances.allerAu('2027-02-04T09:00:00Z');
    expect(await relances.relances.relancer('devis')).toMatchObject({ value: { echecs: 1 } });
    expect(relances.signalerUnePanne).toHaveBeenCalledWith(
      new Error('Adresse du client du devis D-2027-0001 invalide.'),
    );
    expect(depotsDe(boite)).toEqual([]);
  });
});
