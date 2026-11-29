import { describe, expect, it } from 'vitest';

import type { CommandePreparee, JournalDesCommandes } from '../ports.js';

/** Journal des commandes en mémoire, tenu par le même contrat que PostgreSQL. */
export class JournalDesCommandesEnMemoire implements JournalDesCommandes {
  private readonly commandes = new Map<string, CommandePreparee>();

  reserverLaCommande(commande: CommandePreparee): Promise<boolean> {
    // Synchrone entre deux await : rien ne peut s'intercaler, comme une contrainte d'unicité.
    if (this.commandes.has(commande.numero)) return Promise.resolve(false);
    this.commandes.set(commande.numero, commande);
    return Promise.resolve(true);
  }

  libererLaCommande(numero: string): Promise<void> {
    this.commandes.delete(numero);
    return Promise.resolve();
  }

  lireLesCommandes(boite: string): Promise<readonly CommandePreparee[]> {
    return Promise.resolve(
      [...this.commandes.values()]
        .filter((commande) => commande.boite === boite)
        .sort((a, b) => a.prepareeLe - b.prepareeLe || a.numero.localeCompare(b.numero)),
    );
  }
}

const PREPAREE_LE = Date.parse('2027-02-26T08:00:00Z');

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
      expect(await journal.lireLesCommandes('commandes')).toEqual([uneCommande()]);
    });

    it('rend les commandes de la boîte, de la plus ancienne à la plus récente', async () => {
      const journal = await fabriquer();
      const plusTard = uneCommande({ numero: 'BC-2027-0001-2', prepareeLe: PREPAREE_LE + 1 });
      const memeInstant = uneCommande({ numero: 'BC-2027-0003-1' });
      await journal.reserverLaCommande(plusTard);
      await journal.reserverLaCommande(memeInstant);
      await journal.reserverLaCommande(uneCommande());
      await journal.reserverLaCommande(uneCommande({ numero: 'BC-9', boite: 'devis' }));
      expect(await journal.lireLesCommandes('commandes')).toEqual([
        uneCommande(),
        memeInstant,
        plusTard,
      ]);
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
      expect(await journal.lireLesCommandes('commandes')).toEqual([autre]);
      expect(await journal.reserverLaCommande(uneCommande())).toBe(true);
    });
  });
}
