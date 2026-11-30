import type { EtatSuivi, JournalDesCommandes } from '@relaismetier/application';
import type { EtatDeCommande } from '@relaismetier/domain';
import type { Pool } from 'pg';
import { z } from 'zod';

import { StockCorrompu } from './journalPostgres.js';

const commun = {
  numero: z.string(),
  boite: z.string(),
  devis: z.string(),
  fournisseur: z.string(),
  a: z.string(),
  preparee_le: z.date(),
};

// Les lignes sont relues, jamais crues : une ligne invalide est une panne.
const schemaDeLigne = z.discriminatedUnion('etat', [
  z.object({
    ...commun,
    etat: z.literal('preparee'),
    date_annoncee: z.null(),
    reponse_le: z.null(),
  }),
  z.object({
    ...commun,
    etat: z.enum(['confirmee', 'rupture', 'delai']),
    date_annoncee: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    reponse_le: z.date(),
  }),
]);

function etatDeLaLigne(ligne: z.infer<typeof schemaDeLigne>): EtatDeCommande {
  switch (ligne.etat) {
    case 'preparee':
      return { kind: 'preparee' };
    case 'rupture':
      return { kind: 'rupture', disponibleLe: ligne.date_annoncee };
    case 'confirmee':
    case 'delai':
      return { kind: ligne.etat, livraisonLe: ligne.date_annoncee };
  }
}

const dateAnnoncee = (etat: EtatSuivi): string =>
  etat.kind === 'rupture' ? etat.disponibleLe : etat.livraisonLe;

/**
 * Journal des commandes dans PostgreSQL. Un bon est réservé par l'insertion de sa ligne : la clé
 * primaire (son numéro) fait échouer la seconde de deux préparations simultanées. Une réponse du
 * fournisseur n'est écrite que si elle est plus récente que la dernière : la condition est dans
 * l'UPDATE lui-même, sans verrou ni relecture.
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

    async enregistrerLaReponse(numero, etat, reponseLe) {
      const { rowCount } = await pool.query(
        `UPDATE commandes SET etat = $2, date_annoncee = $3, reponse_le = $4
         WHERE numero = $1 AND (reponse_le IS NULL OR reponse_le < $4)`,
        [numero, etat.kind, dateAnnoncee(etat), new Date(reponseLe)],
      );
      return rowCount === 1;
    },

    async lireLesCommandes(boite) {
      // La date annoncée est relue en texte : un « date » de PostgreSQL deviendrait un minuit local.
      const { rows } = await pool.query(
        `SELECT numero, boite, devis, fournisseur, a, preparee_le, etat,
                to_char(date_annoncee, 'YYYY-MM-DD') AS date_annoncee, reponse_le
         FROM commandes WHERE boite = $1 ORDER BY preparee_le, numero`,
        [boite],
      );
      const lu = z.array(schemaDeLigne).safeParse(rows);
      if (!lu.success) throw new StockCorrompu('Ligne du journal des commandes invalide.');
      return lu.data.map((ligne) => ({
        numero: ligne.numero,
        boite: ligne.boite,
        devis: ligne.devis,
        fournisseur: ligne.fournisseur,
        a: ligne.a,
        prepareeLe: ligne.preparee_le.getTime(),
        etat: etatDeLaLigne(ligne),
        reponseLe: ligne.reponse_le?.getTime() ?? null,
      }));
    },
  };
}
