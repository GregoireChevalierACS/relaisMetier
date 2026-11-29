import type { JournalDesCommandes } from '@relaismetier/application';
import type { Pool } from 'pg';
import { z } from 'zod';

import { StockCorrompu } from './journalPostgres.js';

// Les lignes sont relues, jamais crues : une ligne invalide est une panne.
const schemaDeLigne = z.object({
  numero: z.string(),
  boite: z.string(),
  devis: z.string(),
  fournisseur: z.string(),
  a: z.string(),
  preparee_le: z.date(),
});

/**
 * Journal des commandes dans PostgreSQL. Un bon est réservé par l'insertion de sa ligne : la clé
 * primaire (son numéro) fait échouer la seconde de deux préparations simultanées.
 */
export function creerLeJournalDesCommandesPostgres(pool: Pool): JournalDesCommandes {
  return {
    async reserverLaCommande({ numero, boite, devis, fournisseur, a, prepareeLe }) {
      const { rowCount } = await pool.query(
        `INSERT INTO commandes (numero, boite, devis, fournisseur, a, preparee_le)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
        [numero, boite, devis, fournisseur, a, new Date(prepareeLe)],
      );
      return rowCount === 1;
    },

    async libererLaCommande(numero) {
      await pool.query('DELETE FROM commandes WHERE numero = $1', [numero]);
    },

    async lireLesCommandes(boite) {
      const { rows } = await pool.query(
        `SELECT numero, boite, devis, fournisseur, a, preparee_le FROM commandes
         WHERE boite = $1 ORDER BY preparee_le, numero`,
        [boite],
      );
      const lu = z.array(schemaDeLigne).safeParse(rows);
      if (!lu.success) throw new StockCorrompu('Ligne du journal des commandes invalide.');
      return lu.data.map(({ preparee_le, ...commande }) => ({
        ...commande,
        prepareeLe: preparee_le.getTime(),
      }));
    },
  };
}
