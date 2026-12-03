import type { JournalDuTableauDeBord } from '@relaismetier/application';
import type { Pool } from 'pg';
import { z } from 'zod';

import { StockCorrompu } from './journalPostgres.js';

// Les lignes sont relues, jamais crues : une ligne invalide est une panne, pas un fait.
const schemaDesFaits = z.object({
  envois: z.array(z.date()),
  relances: z.array(z.date()),
  signatures: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)),
});

/**
 * Journal du tableau de bord dans PostgreSQL. Les envois et relances sont ceux des relances
 * (ADR 0008) ; les signatures, celles lues dans l'export des devis signés. Une semaine est réservée
 * par l'insertion de sa ligne : la clé primaire fait échouer le second de deux déclenchements
 * simultanés, sans verrou ni transaction (concurrence optimiste).
 */
export function creerLeJournalDuTableauDeBordPostgres(pool: Pool): JournalDuTableauDeBord {
  return {
    async noterLesSignatures(signatures) {
      if (signatures.length === 0) return;
      await pool.query(
        `INSERT INTO devis_signes (numero, signe_le)
         SELECT DISTINCT ON (numero) numero, signe_le
         FROM unnest($1::text[], $2::date[]) WITH ORDINALITY AS t (numero, signe_le, rang)
         ORDER BY numero, rang
         ON CONFLICT DO NOTHING`,
        [signatures.map(({ devis }) => devis), signatures.map(({ signeLe }) => signeLe)],
      );
    },

    async lireLesFaits({ instant, jour }) {
      // Le premier envoi de chaque numéro, toutes boîtes ; les relances d'un devis envoyé, pas
      // celles des commandes (table commune, ADR 0009). Les dates sont relues en texte : un
      // `date` converti par le pilote dépendrait du fuseau de la machine.
      const { rows } = await pool.query(
        `SELECT
           ARRAY(SELECT premier FROM (SELECT min(envoye_le) AS premier FROM devis_envoyes
                                      GROUP BY numero) p
                 WHERE premier >= $1 ORDER BY premier) AS envois,
           ARRAY(SELECT r.faite_le FROM relances r
                 WHERE r.faite_le >= $1
                   AND EXISTS (SELECT 1 FROM devis_envoyes d
                               WHERE d.boite = r.boite AND d.numero = r.numero)
                 ORDER BY r.faite_le) AS relances,
           ARRAY(SELECT signe_le::text FROM devis_signes WHERE signe_le >= $2::date
                 ORDER BY signe_le) AS signatures`,
        [new Date(instant), jour],
      );
      const lu = schemaDesFaits.safeParse(rows[0]);
      if (!lu.success) throw new StockCorrompu('Faits du tableau de bord invalides.');
      return {
        envois: lu.data.envois.map((date) => date.getTime()),
        relances: lu.data.relances.map((date) => date.getTime()),
        signatures: lu.data.signatures,
      };
    },

    async reserverLaSemaine(lundi, envoyeLe) {
      const { rowCount } = await pool.query(
        'INSERT INTO tableaux_de_bord (semaine, envoye_le) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [lundi, new Date(envoyeLe)],
      );
      return rowCount === 1;
    },

    async libererLaSemaine(lundi) {
      await pool.query('DELETE FROM tableaux_de_bord WHERE semaine = $1', [lundi]);
    },
  };
}
