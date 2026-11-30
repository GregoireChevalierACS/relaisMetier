import type { BrouillonADeposer, DepositaireDeBrouillon, Horloge } from '@mailhelper/application';
import {
  BoiteEnMemoire,
  DepositaireEnMemoire,
  unCourriel,
  unInstant,
} from '@mailhelper/application/testing';
import type { Courriel } from '@mailhelper/domain';
import {
  ajouterJours,
  texteDeLaRelanceDeCommande,
  type Calendrier,
  type RangDeRelance,
} from '@relaismetier/domain';
import { describe, expect, it, vi } from 'vitest';

import type { BoiteGeree } from './boites.js';
import { creerLesRelances } from './relances.js';
import {
  JournalDesCommandesEnMemoire,
  JournalDesRelancesEnMemoire,
  MODELE,
  unLecteur,
  uneCommande,
} from './testing/index.js';

const PARIS: Calendrier = { fuseau: 'Europe/Paris', absences: [] };
const FOURNISSEUR = 'ventes@hydropieces.test';
const NUMERO = 'BC-2027-0003-1';
/** Le vendredi 26 février 2027 à 9 h 30, heure de Paris : l'équipe envoie le bon. */
const ENVOYE_LE = Date.parse('2027-02-26T08:30:00Z');

const leBonEnvoye = (recuLe = ENVOYE_LE): Courriel =>
  unCourriel({
    id: 'bon-envoye',
    expediteur: { nom: 'Atelier Thermique Démo', adresse: 'commandes@atelier-thermique.test' },
    objet: `Commande ${NUMERO}`,
    corps: `Veuillez trouver ci-joint notre bon de commande ${NUMERO}.`,
    recuLe,
  });

const unMessage = (id: string, de: string, objet: string, recuLe: number): Courriel =>
  unCourriel({ id, expediteur: { nom: null, adresse: de }, objet, corps: 'Bonjour,', recuLe });

async function desRelances({
  envoyes = [leBonEnvoye()],
  recus = [],
  depositaire = new DepositaireEnMemoire(),
  a = FOURNISSEUR,
}: {
  envoyes?: readonly Courriel[];
  recus?: readonly Courriel[];
  depositaire?: DepositaireDeBrouillon;
  a?: string;
} = {}) {
  const commandes = new JournalDesCommandesEnMemoire();
  await commandes.reserverLaCommande(
    uneCommande({ numero: NUMERO, devis: 'D-2027-0003', fournisseur: 'hydropieces', a }),
  );
  const boite: BoiteGeree = {
    id: 'commandes',
    adresse: 'commandes@atelier-thermique.test',
    parallelisme: 1,
    reception: new BoiteEnMemoire(recus),
    envoyes: new BoiteEnMemoire(envoyes),
    depositaire,
    relances: { lecteur: unLecteur({}), modele: MODELE },
    suiviDesCommandes: { journal: commandes, fuseau: 'Europe/Paris' },
  };
  let instant = ENVOYE_LE;
  const horloge: Horloge = { maintenant: () => unInstant(instant) };
  const signalerUnePanne = vi.fn();
  const relances = creerLesRelances({
    boites: [boite],
    journal: new JournalDesRelancesEnMemoire(),
    horloge,
    calendrier: PARIS,
    signalerUnePanne,
  });
  return {
    relances,
    commandes,
    signalerUnePanne,
    /** Une relève par jour à 10 h, du jour de l'envoi au jour donné : les jours de relance. */
    async releverChaqueJourJusquau(dernierJour: string) {
      const jours: string[] = [];
      for (let jour = '2027-02-26'; jour <= dernierJour; jour = ajouterJours(jour, 1)) {
        instant = Date.parse(`${jour}T09:00:00Z`);
        const compte = await relances.relancer('commandes');
        if (compte.ok && compte.value.relances > 0) jours.push(jour);
      }
      return jours;
    },
  };
}

const depotsDe = (depositaire: DepositaireEnMemoire) =>
  depositaire.depots.map(({ brouillon }) => brouillon);

describe('relancer les commandes sans nouvelles', () => {
  it('relance à J+3, J+10 et J+21 un bon envoyé resté sans nouvelles du fournisseur', async () => {
    const depositaire = new DepositaireEnMemoire();
    const suivi = await desRelances({ depositaire });
    expect(await suivi.releverChaqueJourJusquau('2027-03-31')).toEqual([
      '2027-03-01',
      '2027-03-08',
      '2027-03-19',
    ]);
    const attendue = (rang: RangDeRelance) => ({
      a: unCourriel({ expediteur: { nom: null, adresse: FOURNISSEUR } }).expediteur,
      objet: `Relance : commande ${NUMERO}`,
      corps: texteDeLaRelanceDeCommande(rang, NUMERO, '2027-02-26'),
      enReponseA: leBonEnvoye().id,
    });
    expect(depotsDe(depositaire)).toEqual([attendue(1), attendue(2), attendue(3)]);
  });

  it('rend compte des envois et des nouvelles vus', async () => {
    const suivi = await desRelances({
      recus: [unMessage('r1', FOURNISSEUR, `Confirmation ${NUMERO}`, ENVOYE_LE + 3_600_000)],
    });
    expect(await suivi.relances.relancer('commandes')).toMatchObject({
      ok: true,
      value: { envoisDeCommandes: 1, nouvellesDeFournisseurs: 0, enCours: 1 },
    });
  });

  it('ne relance plus une commande dont le fournisseur a donné des nouvelles', async () => {
    const nouvelles = unMessage(
      'r1',
      FOURNISSEUR,
      `Question sur ${NUMERO}`,
      ENVOYE_LE + 86_400_000,
    );
    const suivi = await desRelances({ recus: [nouvelles] });
    expect(await suivi.releverChaqueJourJusquau('2027-03-31')).toEqual([]);
    const [commande] = await suivi.commandes.lireLesCommandes('commandes');
    expect(commande?.nouvellesLe).toBe(ENVOYE_LE + 86_400_000);
  });

  it.each([
    ['une autre adresse que celle du fournisseur', 'voisin@exemple.test', `Au sujet de ${NUMERO}`],
    ['son fournisseur, sans citer la commande', FOURNISSEUR, 'Nos nouveaux tarifs'],
    ['son fournisseur, citant une autre commande', FOURNISSEUR, 'Commande BC-2027-0001-2'],
  ])('ne compte pas comme des nouvelles un message de %s', async (_cas, de, objet) => {
    const suivi = await desRelances({ recus: [unMessage('r1', de, objet, ENVOYE_LE + 3_600_000)] });
    expect(await suivi.releverChaqueJourJusquau('2027-03-01')).toEqual(['2027-03-01']);
  });

  it('ne relance pas un bon que l’équipe n’a pas encore envoyé', async () => {
    const suivi = await desRelances({ envoyes: [] });
    expect(await suivi.releverChaqueJourJusquau('2027-03-31')).toEqual([]);
  });

  it('libère une relance dont le dépôt échoue, et la retente', async () => {
    const depots: BrouillonADeposer[] = [];
    const deposer = vi
      .fn<(depot: BrouillonADeposer) => Promise<void>>()
      .mockRejectedValueOnce(new Error('boîte injoignable'))
      .mockImplementation((depot) => {
        depots.push(depot);
        return Promise.resolve();
      });
    const suivi = await desRelances({ depositaire: { deposer } });
    expect(await suivi.releverChaqueJourJusquau('2027-03-02')).toEqual(['2027-03-02']);
    expect(suivi.signalerUnePanne).toHaveBeenCalledOnce();
    expect(depots).toHaveLength(1);
  });

  it('signale une commande dont l’adresse du fournisseur est invalide, sans rien déposer', async () => {
    const depositaire = new DepositaireEnMemoire();
    const suivi = await desRelances({ depositaire, a: 'pas une adresse' });
    expect(await suivi.releverChaqueJourJusquau('2027-03-01')).toEqual([]);
    expect(suivi.signalerUnePanne).toHaveBeenCalledWith(
      new Error(`Adresse du fournisseur de ${NUMERO} invalide.`),
    );
    expect(depotsDe(depositaire)).toEqual([]);
  });
});
