import type { EtatSuivi, JournalDesCommandes } from '@relaismetier/application';
import type { IdDeCourriel } from '@mailhelper/domain';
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
  envoi_id_courriel: z
    .custom<IdDeCourriel>((valeur) => typeof valeur === 'string' && valeur !== '')
    .nullable(),
  envoyee_le: z.date().nullable(),
  nouvelles_le: z.date().nullable(),
};
const schemaDeRelance = z.object({
  numero: z.string(),
  rang: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  faite_le: z.date(),
});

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
      // Le bon et ses relances partent ensemble : un bon refait repart de zéro.
      await pool.query(
        `WITH bon AS (DELETE FROM commandes WHERE numero = $1 RETURNING boite, numero)
         DELETE FROM relances r USING bon WHERE r.boite = bon.boite AND r.numero = bon.numero`,
        [numero],
      );
    },

    async noterLEnvoi(numero, { idCourriel, envoyeLe }) {
      await pool.query(
        `UPDATE commandes SET envoi_id_courriel = $2, envoyee_le = $3
         WHERE numero = $1 AND (envoyee_le IS NULL OR envoyee_le > $3)`,
        [numero, idCourriel, new Date(envoyeLe)],
      );
    },

    async noterDesNouvelles(numero, recuLe) {
      await pool.query(
        `UPDATE commandes SET nouvelles_le = $2
         WHERE numero = $1 AND (nouvelles_le IS NULL OR nouvelles_le < $2)`,
        [numero, new Date(recuLe)],
      );
    },

    async reserverLaRelance(numero, rang, faiteLe) {
      const { rowCount } = await pool.query(
        `INSERT INTO relances (boite, numero, rang, faite_le)
         SELECT boite, numero, $2, $3 FROM commandes WHERE numero = $1
         ON CONFLICT DO NOTHING`,
        [numero, rang, new Date(faiteLe)],
      );
      return rowCount === 1;
    },

    async libererLaRelance(numero, rang) {
      await pool.query(
        `DELETE FROM relances r USING commandes c
         WHERE c.numero = $1 AND r.boite = c.boite AND r.numero = c.numero AND r.rang = $2`,
        [numero, rang],
      );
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
                to_char(date_annoncee, 'YYYY-MM-DD') AS date_annoncee, reponse_le,
                envoi_id_courriel, envoyee_le, nouvelles_le
         FROM commandes WHERE boite = $1 ORDER BY preparee_le, numero`,
        [boite],
      );
      const relances = await pool.query(
        `SELECT numero, rang, faite_le FROM relances
         WHERE boite = $1 AND numero IN (SELECT numero FROM commandes WHERE boite = $1)
         ORDER BY rang`,
        [boite],
      );
      const lu = z.array(schemaDeLigne).safeParse(rows);
      const faites = z.array(schemaDeRelance).safeParse(relances.rows);
      if (!lu.success || !faites.success) {
        throw new StockCorrompu('Ligne du journal des commandes invalide.');
      }
      const faitesLes = faites.data;
      return lu.data.map((ligne) => ({
        numero: ligne.numero,
        boite: ligne.boite,
        devis: ligne.devis,
        fournisseur: ligne.fournisseur,
        a: ligne.a,
        prepareeLe: ligne.preparee_le.getTime(),
        etat: etatDeLaLigne(ligne),
        reponseLe: ligne.reponse_le?.getTime() ?? null,
        envoi:
          ligne.envoi_id_courriel === null || ligne.envoyee_le === null
            ? null
            : { idCourriel: ligne.envoi_id_courriel, envoyeLe: ligne.envoyee_le.getTime() },
        nouvellesLe: ligne.nouvelles_le?.getTime() ?? null,
        relances: faitesLes
          .filter((relance) => relance.numero === ligne.numero)
          .map(({ rang, faite_le }) => ({ rang, faiteLe: faite_le.getTime() })),
      }));
    },
  };
}
