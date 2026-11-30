import { describe, expect, it } from 'vitest';

import type { CourrierReserve, JournalDesRappels } from '../ports.js';

/** Journal des rappels en mémoire, tenu par le même contrat que PostgreSQL. */
export class JournalDesRappelsEnMemoire implements JournalDesRappels {
  readonly courriers = new Map<string, CourrierReserve>();

  reserverLeCourrier(courrier: CourrierReserve): Promise<boolean> {
    // Synchrone entre deux await : rien ne peut s'intercaler, comme une contrainte d'unicité.
    if (this.courriers.has(courrier.cle)) return Promise.resolve(false);
    this.courriers.set(courrier.cle, courrier);
    return Promise.resolve(true);
  }

  libererLeCourrier(cle: string): Promise<void> {
    this.courriers.delete(cle);
    return Promise.resolve();
  }
}

export const unCourrierReserve = (surcharge: Partial<CourrierReserve> = {}): CourrierReserve => ({
  cle: 'rappel:CE-0003:2027-03-12',
  boite: 'accueil',
  contrat: 'CE-0003',
  prepareLe: Date.parse('2027-02-26T08:00:00Z'),
  ...surcharge,
});

/** Comportement exigé de tout journal des rappels : la doublure comme PostgreSQL. */
export function verifierLeContratDuJournalDesRappels(
  nom: string,
  fabriquer: () => Promise<JournalDesRappels>,
): void {
  describe(`contrat du journal des rappels : ${nom}`, () => {
    it('réserve un courrier une seule fois', async () => {
      const journal = await fabriquer();
      expect(await journal.reserverLeCourrier(unCourrierReserve())).toBe(true);
      expect(await journal.reserverLeCourrier(unCourrierReserve({ boite: 'devis' }))).toBe(false);
      expect(
        await journal.reserverLeCourrier(unCourrierReserve({ cle: 'rappel:CE-0003:2028-03-12' })),
      ).toBe(true);
    });

    it('ne donne un courrier qu’à une seule de plusieurs réservations simultanées', async () => {
      const journal = await fabriquer();
      const reponses = await Promise.all(
        Array.from({ length: 5 }, () => journal.reserverLeCourrier(unCourrierReserve())),
      );
      expect(reponses.filter(Boolean)).toHaveLength(1);
    });

    it('libère un courrier pour qu’il soit retenté, sans toucher aux autres', async () => {
      const journal = await fabriquer();
      const autre = unCourrierReserve({ cle: 'confirmation:CE-0004:2027-03-10T14:30' });
      await journal.reserverLeCourrier(unCourrierReserve());
      await journal.reserverLeCourrier(autre);
      await journal.libererLeCourrier(unCourrierReserve().cle);
      expect(await journal.reserverLeCourrier(unCourrierReserve())).toBe(true);
      expect(await journal.reserverLeCourrier(autre)).toBe(false);
    });
  });
}
