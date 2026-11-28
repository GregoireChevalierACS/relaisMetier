import type { IdDeCourriel } from '@mailhelper/domain';
import {
  regrouperLesDevisEnSuivi,
  schemaDuDevis,
  type JournalDesRelances,
} from '@relaismetier/application';
import type { Pool } from 'pg';
import { z } from 'zod';

import { StockCorrompu } from './journalPostgres.js';

// Les lignes sont relues, jamais crues : une ligne invalide est une panne, pas un fait.
const schemaDEnvoi = z.object({
  boite: z.string(),
  id_courriel: z.custom<IdDeCourriel>((valeur) => typeof valeur === 'string' && valeur !== ''),
  envoye_le: z.date(),
  devis: schemaDuDevis,
});
const schemaDeMessage = z.object({ de: z.string(), recu_le: z.date() });
const schemaDeRelance = z.object({
  numero: z.string(),
  rang: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  faite_le: z.date(),
});

function lire<T>(schema: z.ZodType<T>, lignes: readonly unknown[]): T[] {
  const lu = z.array(schema).safeParse(lignes);
  if (!lu.success) throw new StockCorrompu('Ligne du journal des relances invalide.');
  return lu.data;
}

/**
 * Journal des relances dans PostgreSQL. Une relance est réservée par l'insertion de sa ligne
 * (boîte, devis, rang) : la clé primaire fait échouer la seconde de deux relèves simultanées, sans
 * verrou ni transaction (concurrence optimiste).
 */
export function creerLeJournalDesRelancesPostgres(pool: Pool): JournalDesRelances {
  return {
    async inscrireLesEnvois(envois) {
      if (envois.length === 0) return;
      await pool.query(
        `INSERT INTO devis_envoyes (boite, id_courriel, numero, envoye_le, devis)
         SELECT boite, id_courriel, numero, envoye_le, devis::jsonb
         FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[], $5::text[])
           AS t (boite, id_courriel, numero, envoye_le, devis)
         ON CONFLICT DO NOTHING`,
        [
          envois.map(({ boite }) => boite),
          envois.map(({ idCourriel }) => idCourriel),
          envois.map(({ devis }) => devis.numero),
          envois.map(({ envoyeLe }) => new Date(envoyeLe)),
          envois.map(({ devis }) => JSON.stringify(devis)),
        ],
      );
    },

    async inscrireLesMessages(messages) {
      if (messages.length === 0) return;
      await pool.query(
        `INSERT INTO messages_des_clients (boite, id_courriel, de, recu_le)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[])
         ON CONFLICT DO NOTHING`,
        [
          messages.map(({ boite }) => boite),
          messages.map(({ idCourriel }) => idCourriel),
          messages.map(({ de }) => de),
          messages.map(({ recuLe }) => new Date(recuLe)),
        ],
      );
    },

    async lireLesDevisEnSuivi(boite, depuis) {
      // Seuls les devis envoyés pour la première fois depuis `depuis`, avec tous leurs envois.
      const { rows } = await pool.query(
        `SELECT boite, id_courriel, envoye_le, devis FROM devis_envoyes
         WHERE boite = $1 AND numero IN (
           SELECT numero FROM devis_envoyes WHERE boite = $1
           GROUP BY numero HAVING min(envoye_le) >= $2
         )`,
        [boite, new Date(depuis)],
      );
      const envois = lire(schemaDEnvoi, rows).map(
        ({ boite: deLaBoite, id_courriel: idCourriel, envoye_le, devis }) => ({
          boite: deLaBoite,
          idCourriel,
          envoyeLe: envoye_le.getTime(),
          devis,
        }),
      );
      const clients = [...new Set(envois.map(({ devis }) => devis.courrielDuClient.toLowerCase()))];
      const numeros = [...new Set(envois.map(({ devis }) => devis.numero))];
      const [messages, relances] = await Promise.all([
        pool.query(
          'SELECT de, recu_le FROM messages_des_clients WHERE boite = $1 AND de = ANY($2)',
          [boite, clients],
        ),
        pool.query(
          'SELECT numero, rang, faite_le FROM relances WHERE boite = $1 AND numero = ANY($2)',
          [boite, numeros],
        ),
      ]);
      return regrouperLesDevisEnSuivi(
        envois,
        lire(schemaDeMessage, messages.rows).map(({ de, recu_le }) => ({
          de,
          recuLe: recu_le.getTime(),
        })),
        lire(schemaDeRelance, relances.rows).map(({ numero, rang, faite_le }) => ({
          numero,
          rang,
          faiteLe: faite_le.getTime(),
        })),
        depuis,
      );
    },

    async reserverLaRelance({ boite, numero, rang }, faiteLe) {
      const { rowCount } = await pool.query(
        `INSERT INTO relances (boite, numero, rang, faite_le) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [boite, numero, rang, new Date(faiteLe)],
      );
      return rowCount === 1;
    },

    async libererLaRelance({ boite, numero, rang }) {
      await pool.query('DELETE FROM relances WHERE boite = $1 AND numero = $2 AND rang = $3', [
        boite,
        numero,
        rang,
      ]);
    },
  };
}
