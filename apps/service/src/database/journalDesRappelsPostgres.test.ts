import {
  unCourrierReserve,
  verifierLeContratDuJournalDesRappels,
} from '@relaismetier/application/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { creerLeJournalDesRappelsPostgres } from './journalDesRappelsPostgres.js';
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

verifierLeContratDuJournalDesRappels('PostgreSQL', async () =>
  creerLeJournalDesRappelsPostgres((await uneBaseMigree()).pool),
);

describe('journal des rappels PostgreSQL', () => {
  it('garde la boîte, le contrat et l’instant de préparation', async () => {
    const { pool } = await uneBaseMigree();
    await creerLeJournalDesRappelsPostgres(pool).reserverLeCourrier(unCourrierReserve());
    const { rows } = await pool.query('SELECT cle, boite, contrat, prepare_le FROM rappels');
    const { cle, boite, contrat, prepareLe } = unCourrierReserve();
    expect(rows).toEqual([{ cle, boite, contrat, prepare_le: new Date(prepareLe) }]);
  });
});
