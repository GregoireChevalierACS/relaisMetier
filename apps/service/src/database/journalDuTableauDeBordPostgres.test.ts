import { verifierLeContratDuJournalDuTableauDeBord } from '@relaismetier/application/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { creerLeJournalDesRelancesPostgres } from './journalDesRelancesPostgres.js';
import { creerLeJournalDuTableauDeBordPostgres } from './journalDuTableauDeBordPostgres.js';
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

verifierLeContratDuJournalDuTableauDeBord('PostgreSQL', async () => {
  const { pool } = await uneBaseMigree();
  return {
    tableau: creerLeJournalDuTableauDeBordPostgres(pool),
    relances: creerLeJournalDesRelancesPostgres(pool),
  };
});

describe('journal du tableau de bord PostgreSQL', () => {
  it('garde la première de deux dates d’un même devis notées ensemble', async () => {
    const { pool } = await uneBaseMigree();
    const journal = creerLeJournalDuTableauDeBordPostgres(pool);
    await journal.noterLesSignatures([
      { devis: 'D-1', signeLe: '2027-02-10' },
      { devis: 'D-1', signeLe: '2027-02-03' },
    ]);
    await journal.noterLesSignatures([]);
    const { signatures } = await journal.lireLesFaits({ instant: 0, jour: '2027-01-01' });
    expect(signatures).toEqual(['2027-02-10']);
  });

  it('garde l’instant d’envoi de chaque semaine', async () => {
    const { pool } = await uneBaseMigree();
    const envoyeLe = Date.parse('2027-03-01T07:00:00Z');
    await creerLeJournalDuTableauDeBordPostgres(pool).reserverLaSemaine('2027-02-22', envoyeLe);
    const { rows } = await pool.query(
      'SELECT semaine::text AS semaine, envoye_le FROM tableaux_de_bord',
    );
    expect(rows).toEqual([{ semaine: '2027-02-22', envoye_le: new Date(envoyeLe) }]);
  });

  it('refuse un fait illisible plutôt que de le compter', async () => {
    const { pool } = await uneBaseMigree();
    // Une date hors de l'an 9999 se relit avec des chiffres en plus.
    await pool.query("INSERT INTO devis_signes (numero, signe_le) VALUES ('D-1', '12345-01-01')");
    await expect(
      creerLeJournalDuTableauDeBordPostgres(pool).lireLesFaits({ instant: 0, jour: '2027-01-01' }),
    ).rejects.toThrow(StockCorrompu);
  });
});
