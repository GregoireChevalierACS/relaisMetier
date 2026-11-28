import {
  unEnvoiDeDevis,
  verifierLeContratDuJournalDesRelances,
} from '@relaismetier/application/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { creerLeJournalDesRelancesPostgres } from './journalDesRelancesPostgres.js';
import { StockCorrompu } from './journalPostgres.js';
import { migrer } from './migrations.js';
import { uneBaseDeTest, type BaseDeTest } from './testing/baseDeTest.js';

const bases: BaseDeTest[] = [];
afterEach(async () => {
  await Promise.all(bases.splice(0).map((base) => base.fermer()));
});

async function uneBaseMigree(): Promise<BaseDeTest> {
  const base = await uneBaseDeTest();
  bases.push(base);
  await migrer(base.pool);
  return base;
}

verifierLeContratDuJournalDesRelances('PostgreSQL', async () =>
  creerLeJournalDesRelancesPostgres((await uneBaseMigree()).pool),
);

describe('journal des relances PostgreSQL', () => {
  it('n’écrit rien pour des listes vides', async () => {
    const { pool } = await uneBaseMigree();
    const journal = creerLeJournalDesRelancesPostgres(pool);
    await journal.inscrireLesEnvois([]);
    await journal.inscrireLesMessages([]);
    expect(await journal.lireLesDevisEnSuivi('devis', 0)).toEqual([]);
  });

  it.each([
    ['un devis modifié à la main', `UPDATE devis_envoyes SET devis = '{"numero": 1}'`],
    [
      'une relance d’un rang inconnu',
      `INSERT INTO relances VALUES ('devis', 'D-2027-0001', 4, now())`,
    ],
  ])('signale %s comme une panne', async (_cas, modification) => {
    const { pool } = await uneBaseMigree();
    const journal = creerLeJournalDesRelancesPostgres(pool);
    await journal.inscrireLesEnvois([unEnvoiDeDevis()]);
    await pool.query('ALTER TABLE relances DROP CONSTRAINT relances_rang_check');
    await pool.query(modification);
    await expect(journal.lireLesDevisEnSuivi('devis', 0)).rejects.toThrow(StockCorrompu);
  });
});
