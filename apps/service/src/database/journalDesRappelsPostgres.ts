import type { JournalDesRappels } from '@relaismetier/application';
import type { Pool } from 'pg';

/**
 * Journal des rappels dans PostgreSQL. Un courrier est réservé par l'insertion de sa ligne : la
 * clé primaire fait échouer la seconde de deux préparations simultanées, sans verrou ni
 * transaction (concurrence optimiste).
 */
export function creerLeJournalDesRappelsPostgres(pool: Pool): JournalDesRappels {
  return {
    async reserverLeCourrier({ cle, boite, contrat, prepareLe }) {
      const { rowCount } = await pool.query(
        `INSERT INTO rappels (cle, boite, contrat, prepare_le) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [cle, boite, contrat, new Date(prepareLe)],
      );
      return rowCount === 1;
    },

    async libererLeCourrier(cle) {
      await pool.query('DELETE FROM rappels WHERE cle = $1', [cle]);
    },
  };
}
