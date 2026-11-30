import { unCourriel } from '@mailhelper/application/testing';
import { describe, expect, it } from 'vitest';

import type { RangDeRelance } from '@relaismetier/domain';

import type {
  CommandePreparee,
  CommandeSuivie,
  EnvoiDeCommande,
  EtatSuivi,
  JournalDesCommandes,
} from '../ports.js';

/** Journal des commandes en mémoire, tenu par le même contrat que PostgreSQL. */
export class JournalDesCommandesEnMemoire implements JournalDesCommandes {
  private readonly commandes = new Map<string, CommandeSuivie>();

  reserverLaCommande(commande: CommandePreparee): Promise<boolean> {
    // Synchrone entre deux await : rien ne peut s'intercaler, comme une contrainte d'unicité.
    if (this.commandes.has(commande.numero)) return Promise.resolve(false);
    this.commandes.set(commande.numero, suivie(commande));
    return Promise.resolve(true);
  }

  enregistrerLaReponse(numero: string, etat: EtatSuivi, reponseLe: number): Promise<boolean> {
    const commande = this.commandes.get(numero);
    if (commande === undefined || (commande.reponseLe ?? -Infinity) >= reponseLe) {
      return Promise.resolve(false);
    }
    this.commandes.set(numero, { ...commande, etat, reponseLe });
    return Promise.resolve(true);
  }

  noterLEnvoi(numero: string, envoi: EnvoiDeCommande): Promise<void> {
    const commande = this.commandes.get(numero);
    if (commande !== undefined && (commande.envoi?.envoyeLe ?? Infinity) > envoi.envoyeLe) {
      this.commandes.set(numero, { ...commande, envoi });
    }
    return Promise.resolve();
  }

  noterDesNouvelles(numero: string, recuLe: number): Promise<void> {
    const commande = this.commandes.get(numero);
    if (commande !== undefined && (commande.nouvellesLe ?? -Infinity) < recuLe) {
      this.commandes.set(numero, { ...commande, nouvellesLe: recuLe });
    }
    return Promise.resolve();
  }

  reserverLaRelance(numero: string, rang: RangDeRelance, faiteLe: number): Promise<boolean> {
    const commande = this.commandes.get(numero);
    if (commande === undefined || commande.relances.some((relance) => relance.rang === rang)) {
      return Promise.resolve(false);
    }
    const relances = [...commande.relances, { rang, faiteLe }].sort((a, b) => a.rang - b.rang);
    this.commandes.set(numero, { ...commande, relances });
    return Promise.resolve(true);
  }

  libererLaRelance(numero: string, rang: RangDeRelance): Promise<void> {
    const commande = this.commandes.get(numero);
    if (commande !== undefined) {
      const relances = commande.relances.filter((relance) => relance.rang !== rang);
      this.commandes.set(numero, { ...commande, relances });
    }
    return Promise.resolve();
  }

  libererLaCommande(numero: string): Promise<void> {
    this.commandes.delete(numero);
    return Promise.resolve();
  }

  lireLesCommandes(boite: string): Promise<readonly CommandeSuivie[]> {
    return Promise.resolve(
      [...this.commandes.values()]
        .filter((commande) => commande.boite === boite)
        .sort((a, b) => a.prepareeLe - b.prepareeLe || a.numero.localeCompare(b.numero)),
    );
  }
}

const PREPAREE_LE = Date.parse('2027-02-26T08:00:00Z');

/** Une commande telle qu'elle est préparée : sans réponse du fournisseur. */
export const suivie = (commande: CommandePreparee): CommandeSuivie => ({
  ...commande,
  etat: { kind: 'preparee' },
  reponseLe: null,
  envoi: null,
  nouvellesLe: null,
  relances: [],
});

export const uneCommande = (surcharge: Partial<CommandePreparee> = {}): CommandePreparee => ({
  numero: 'BC-2027-0001-1',
  boite: 'commandes',
  devis: 'D-2027-0001',
  fournisseur: 'distritherm',
  a: 'commandes@distritherm.test',
  prepareeLe: PREPAREE_LE,
  ...surcharge,
});

/** Comportement exigé de tout journal des commandes : la doublure comme PostgreSQL. */
export function verifierLeContratDuJournalDesCommandes(
  nom: string,
  fabriquer: () => Promise<JournalDesCommandes>,
): void {
  describe(`contrat du journal des commandes : ${nom}`, () => {
    it('réserve un bon une seule fois, et le rend tel quel', async () => {
      const journal = await fabriquer();
      expect(await journal.reserverLaCommande(uneCommande())).toBe(true);
      expect(
        await journal.reserverLaCommande(uneCommande({ a: 'autre@exemple.test', devis: 'D-9' })),
      ).toBe(false);
      expect(await journal.lireLesCommandes('commandes')).toEqual([suivie(uneCommande())]);
    });

    it('rend les commandes de la boîte, de la plus ancienne à la plus récente', async () => {
      const journal = await fabriquer();
      const plusTard = uneCommande({ numero: 'BC-2027-0001-2', prepareeLe: PREPAREE_LE + 1 });
      const memeInstant = uneCommande({ numero: 'BC-2027-0003-1' });
      await journal.reserverLaCommande(plusTard);
      await journal.reserverLaCommande(memeInstant);
      await journal.reserverLaCommande(uneCommande());
      await journal.reserverLaCommande(uneCommande({ numero: 'BC-9', boite: 'devis' }));
      expect(await journal.lireLesCommandes('commandes')).toEqual(
        [uneCommande(), memeInstant, plusTard].map(suivie),
      );
    });

    it('ne donne un bon qu’à une seule de plusieurs réservations simultanées', async () => {
      const journal = await fabriquer();
      const reponses = await Promise.all(
        Array.from({ length: 5 }, () => journal.reserverLaCommande(uneCommande())),
      );
      expect(reponses.filter(Boolean)).toHaveLength(1);
    });

    it('libère un bon pour qu’il soit retenté, sans toucher aux autres', async () => {
      const journal = await fabriquer();
      const autre = uneCommande({ numero: 'BC-2027-0001-2' });
      await journal.reserverLaCommande(uneCommande());
      await journal.reserverLaCommande(autre);
      await journal.libererLaCommande('BC-2027-0001-1');
      expect(await journal.lireLesCommandes('commandes')).toEqual([suivie(autre)]);
      expect(await journal.reserverLaCommande(uneCommande())).toBe(true);
    });

    const CONFIRMEE: EtatSuivi = { kind: 'confirmee', livraisonLe: '2027-03-04' };
    const REPORTEE: EtatSuivi = { kind: 'delai', livraisonLe: '2027-03-08' };
    const EN_RUPTURE: EtatSuivi = { kind: 'rupture', disponibleLe: '2027-03-12' };
    const etatDe = async (journal: JournalDesCommandes) =>
      (await journal.lireLesCommandes('commandes')).map(({ etat, reponseLe }) => ({
        etat,
        reponseLe,
      }));

    it('enregistre la réponse du fournisseur, et la relit à l’identique', async () => {
      const journal = await fabriquer();
      await journal.reserverLaCommande(uneCommande());
      for (const etat of [CONFIRMEE, REPORTEE, EN_RUPTURE]) {
        const reponseLe = PREPAREE_LE + (etat === CONFIRMEE ? 1 : etat === REPORTEE ? 2 : 3);
        expect(await journal.enregistrerLaReponse('BC-2027-0001-1', etat, reponseLe)).toBe(true);
        expect(await etatDe(journal)).toEqual([{ etat, reponseLe }]);
      }
    });

    it('garde la réponse la plus récente, quel que soit l’ordre de traitement', async () => {
      const journal = await fabriquer();
      await journal.reserverLaCommande(uneCommande());
      expect(await journal.enregistrerLaReponse('BC-2027-0001-1', REPORTEE, PREPAREE_LE + 2)).toBe(
        true,
      );
      // Plus ancienne, ou rejouée : rien ne change.
      expect(await journal.enregistrerLaReponse('BC-2027-0001-1', CONFIRMEE, PREPAREE_LE + 1)).toBe(
        false,
      );
      expect(
        await journal.enregistrerLaReponse('BC-2027-0001-1', EN_RUPTURE, PREPAREE_LE + 2),
      ).toBe(false);
      expect(await etatDe(journal)).toEqual([{ etat: REPORTEE, reponseLe: PREPAREE_LE + 2 }]);
    });

    it('ignore la réponse à une commande inconnue', async () => {
      const journal = await fabriquer();
      expect(await journal.enregistrerLaReponse('BC-9', CONFIRMEE, PREPAREE_LE)).toBe(false);
      expect(await journal.lireLesCommandes('commandes')).toEqual([]);
    });

    const unEnvoi = (envoyeLe: number, id = 'envoi-1'): EnvoiDeCommande => ({
      idCourriel: unCourriel({ id }).id,
      envoyeLe,
    });
    const faitsDe = async (journal: JournalDesCommandes) =>
      (await journal.lireLesCommandes('commandes')).map(({ envoi, nouvellesLe, relances }) => ({
        envoi,
        nouvellesLe,
        relances,
      }));

    it('garde le premier envoi du bon, et les dernières nouvelles du fournisseur', async () => {
      const journal = await fabriquer();
      await journal.reserverLaCommande(uneCommande());
      await journal.noterLEnvoi('BC-2027-0001-1', unEnvoi(PREPAREE_LE + 2, 'relance'));
      await journal.noterLEnvoi('BC-2027-0001-1', unEnvoi(PREPAREE_LE + 1));
      await journal.noterLEnvoi('BC-2027-0001-1', unEnvoi(PREPAREE_LE + 3, 'autre'));
      await journal.noterDesNouvelles('BC-2027-0001-1', PREPAREE_LE + 5);
      await journal.noterDesNouvelles('BC-2027-0001-1', PREPAREE_LE + 4);
      // Une commande inconnue n'est pas créée.
      await journal.noterLEnvoi('BC-9', unEnvoi(PREPAREE_LE));
      await journal.noterDesNouvelles('BC-9', PREPAREE_LE);
      expect(await faitsDe(journal)).toEqual([
        { envoi: unEnvoi(PREPAREE_LE + 1), nouvellesLe: PREPAREE_LE + 5, relances: [] },
      ]);
    });

    it('réserve chaque relance d’une commande une fois, et la libère', async () => {
      const journal = await fabriquer();
      await journal.reserverLaCommande(uneCommande());
      expect(await journal.reserverLaRelance('BC-2027-0001-1', 2, PREPAREE_LE + 2)).toBe(true);
      expect(await journal.reserverLaRelance('BC-2027-0001-1', 1, PREPAREE_LE + 1)).toBe(true);
      expect(await journal.reserverLaRelance('BC-2027-0001-1', 1, PREPAREE_LE + 3)).toBe(false);
      expect(await journal.reserverLaRelance('BC-9', 1, PREPAREE_LE)).toBe(false);
      expect((await faitsDe(journal))[0]?.relances).toEqual([
        { rang: 1, faiteLe: PREPAREE_LE + 1 },
        { rang: 2, faiteLe: PREPAREE_LE + 2 },
      ]);
      await journal.libererLaRelance('BC-2027-0001-1', 1);
      await journal.libererLaRelance('BC-9', 1);
      expect((await faitsDe(journal))[0]?.relances).toEqual([
        { rang: 2, faiteLe: PREPAREE_LE + 2 },
      ]);
    });

    it('ne donne une relance de commande qu’à une seule de plusieurs réservations', async () => {
      const journal = await fabriquer();
      await journal.reserverLaCommande(uneCommande());
      const reponses = await Promise.all(
        Array.from({ length: 5 }, () =>
          journal.reserverLaRelance('BC-2027-0001-1', 1, PREPAREE_LE),
        ),
      );
      expect(reponses.filter(Boolean)).toHaveLength(1);
    });

    it('oublie le suivi d’un bon libéré', async () => {
      const journal = await fabriquer();
      await journal.reserverLaCommande(uneCommande());
      await journal.enregistrerLaReponse('BC-2027-0001-1', CONFIRMEE, PREPAREE_LE + 1);
      await journal.libererLaCommande('BC-2027-0001-1');
      await journal.reserverLaCommande(uneCommande());
      expect(await etatDe(journal)).toEqual([{ etat: { kind: 'preparee' }, reponseLe: null }]);
    });
  });
}
