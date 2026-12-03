import type { Jour } from '@relaismetier/domain';
import { describe, expect, it } from 'vitest';

import type {
  FaitsDuTableauDeBord,
  JournalDesRelances,
  JournalDuTableauDeBord,
  SignatureDeDevis,
} from '../ports.js';
import { JournalDesRelancesEnMemoire, unDevisLu, unEnvoiDeDevis } from './relances.js';

const croissant = (a: number, b: number) => a - b;

/**
 * Journal du tableau de bord en mémoire, tenu par le même contrat que PostgreSQL. Il lit les envois
 * et relances du journal des relances donné, comme PostgreSQL les lit dans la même base.
 */
export class JournalDuTableauDeBordEnMemoire implements JournalDuTableauDeBord {
  readonly signatures = new Map<string, Jour>();
  readonly semaines = new Map<Jour, number>();

  constructor(readonly relances = new JournalDesRelancesEnMemoire()) {}

  noterLesSignatures(signatures: readonly SignatureDeDevis[]): Promise<void> {
    for (const { devis, signeLe } of signatures) {
      if (!this.signatures.has(devis)) this.signatures.set(devis, signeLe);
    }
    return Promise.resolve();
  }

  lireLesFaits({ instant, jour }: { readonly instant: number; readonly jour: Jour }) {
    const { envois, relances } = this.relances.faits();
    const premiers = new Map<string, number>();
    for (const { devis, envoyeLe } of envois) {
      premiers.set(devis.numero, Math.min(premiers.get(devis.numero) ?? Infinity, envoyeLe));
    }
    const deDevis = new Set(envois.map(({ boite, devis }) => `${boite} ${devis.numero}`));
    const faits: FaitsDuTableauDeBord = {
      envois: [...premiers.values()].filter((envoyeLe) => envoyeLe >= instant).sort(croissant),
      relances: relances
        .filter(
          ({ boite, numero, faiteLe }) => deDevis.has(`${boite} ${numero}`) && faiteLe >= instant,
        )
        .map(({ faiteLe }) => faiteLe)
        .sort(croissant),
      signatures: [...this.signatures.values()].filter((signeLe) => signeLe >= jour).sort(),
    };
    return Promise.resolve(faits);
  }

  reserverLaSemaine(lundi: Jour, envoyeLe: number): Promise<boolean> {
    // Synchrone entre deux await : rien ne peut s'intercaler, comme une contrainte d'unicité.
    if (this.semaines.has(lundi)) return Promise.resolve(false);
    this.semaines.set(lundi, envoyeLe);
    return Promise.resolve(true);
  }

  libererLaSemaine(lundi: Jour): Promise<void> {
    this.semaines.delete(lundi);
    return Promise.resolve();
  }
}

const UN_JOUR = 86_400_000;
const LE_1ER_FEVRIER = Date.parse('2027-02-01T09:00:00Z');

/**
 * Comportement exigé de tout journal du tableau de bord : la doublure comme PostgreSQL. Les envois
 * et relances sont inscrits par le journal des relances qui partage ses données.
 */
export function verifierLeContratDuJournalDuTableauDeBord(
  nom: string,
  fabriquer: () => Promise<{
    readonly tableau: JournalDuTableauDeBord;
    readonly relances: JournalDesRelances;
  }>,
): void {
  describe(`contrat du journal du tableau de bord : ${nom}`, () => {
    const depuis = { instant: LE_1ER_FEVRIER, jour: '2027-02-01' };
    const envoi = (numero: string, envoyeLe: number, boite = 'devis', idCourriel = numero) =>
      unEnvoiDeDevis({ boite, idCourriel, envoyeLe, devis: unDevisLu({ numero }) });

    it('compte le premier envoi de chaque devis, toutes boîtes, depuis l’instant donné', async () => {
      const { tableau, relances } = await fabriquer();
      await relances.inscrireLesEnvois([
        envoi('D-2', LE_1ER_FEVRIER + 2 * UN_JOUR, 'autre'),
        envoi('D-1', LE_1ER_FEVRIER),
        // Renvoyé : compté une fois, à son premier envoi.
        envoi('D-1', LE_1ER_FEVRIER + 5 * UN_JOUR, 'devis', 'renvoi'),
        // Envoyé d'abord avant, renvoyé après : déjà compté une semaine précédente.
        envoi('D-0', LE_1ER_FEVRIER - 1),
        envoi('D-0', LE_1ER_FEVRIER + UN_JOUR, 'devis', 'renvoi-0'),
      ]);
      expect((await tableau.lireLesFaits(depuis)).envois).toEqual([
        LE_1ER_FEVRIER,
        LE_1ER_FEVRIER + 2 * UN_JOUR,
      ]);
    });

    it('compte les relances des devis seulement, depuis l’instant donné', async () => {
      const { tableau, relances } = await fabriquer();
      await relances.inscrireLesEnvois([envoi('D-1', LE_1ER_FEVRIER - UN_JOUR)]);
      await relances.reserverLaRelance(
        { boite: 'devis', numero: 'D-1', rang: 2 },
        LE_1ER_FEVRIER + 7 * UN_JOUR,
      );
      await relances.reserverLaRelance({ boite: 'devis', numero: 'D-1', rang: 1 }, LE_1ER_FEVRIER);
      // Avant l'instant donné, ou relance d'une commande (aucun devis de ce numéro).
      await relances.reserverLaRelance(
        { boite: 'devis', numero: 'D-1', rang: 3 },
        LE_1ER_FEVRIER - 1,
      );
      await relances.reserverLaRelance(
        { boite: 'commandes', numero: 'BC-1-1', rang: 1 },
        LE_1ER_FEVRIER + UN_JOUR,
      );
      expect((await tableau.lireLesFaits(depuis)).relances).toEqual([
        LE_1ER_FEVRIER,
        LE_1ER_FEVRIER + 7 * UN_JOUR,
      ]);
    });

    it('garde la première date de chaque signature, à partir du jour donné', async () => {
      const { tableau } = await fabriquer();
      await tableau.noterLesSignatures([
        { devis: 'D-2', signeLe: '2027-02-10' },
        { devis: 'D-1', signeLe: '2027-02-01' },
        { devis: 'D-0', signeLe: '2027-01-31' },
      ]);
      await tableau.noterLesSignatures([{ devis: 'D-2', signeLe: '2027-02-20' }]);
      expect((await tableau.lireLesFaits(depuis)).signatures).toEqual(['2027-02-01', '2027-02-10']);
    });

    it('ne rend rien sans fait', async () => {
      const { tableau } = await fabriquer();
      expect(await tableau.lireLesFaits(depuis)).toEqual({
        envois: [],
        relances: [],
        signatures: [],
      });
    });

    it('réserve une semaine une seule fois, et la libère', async () => {
      const { tableau } = await fabriquer();
      expect(await tableau.reserverLaSemaine('2027-02-22', LE_1ER_FEVRIER)).toBe(true);
      expect(await tableau.reserverLaSemaine('2027-02-22', LE_1ER_FEVRIER + 1)).toBe(false);
      expect(await tableau.reserverLaSemaine('2027-03-01', LE_1ER_FEVRIER)).toBe(true);
      await tableau.libererLaSemaine('2027-02-22');
      expect(await tableau.reserverLaSemaine('2027-02-22', LE_1ER_FEVRIER)).toBe(true);
      expect(await tableau.reserverLaSemaine('2027-03-01', LE_1ER_FEVRIER)).toBe(false);
    });

    it('ne donne une semaine qu’à une seule de plusieurs réservations simultanées', async () => {
      const { tableau } = await fabriquer();
      const reponses = await Promise.all(
        Array.from({ length: 5 }, () => tableau.reserverLaSemaine('2027-02-22', LE_1ER_FEVRIER)),
      );
      expect(reponses.filter(Boolean)).toHaveLength(1);
    });
  });
}
