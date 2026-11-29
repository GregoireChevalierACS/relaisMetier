import { verifierLeContratDuJournalDesCommandes } from '@relaismetier/application/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { creerLeJournalDesCommandesPostgres } from './journalDesCommandesPostgres.js';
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

verifierLeContratDuJournalDesCommandes('PostgreSQL', async () =>
  creerLeJournalDesCommandesPostgres((await uneBaseMigree()).pool),
);

describe('journal des commandes PostgreSQL', () => {
  it('signale une ligne modifiée à la main comme une panne', async () => {
    const { pool } = await uneBaseMigree();
    await pool.query('ALTER TABLE commandes ALTER COLUMN preparee_le TYPE text');
    await pool.query(
      "INSERT INTO commandes VALUES ('BC-1', 'commandes', 'D-1', 'distritherm', 'a@b.test', 'hier')",
    );
    await expect(
      creerLeJournalDesCommandesPostgres(pool).lireLesCommandes('commandes'),
    ).rejects.toThrow(StockCorrompu);
  });
});
