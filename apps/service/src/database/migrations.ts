import type { Pool, PoolClient } from 'pg';

/**
 * Une évolution du schéma. Une migration livrée n'est jamais modifiée : on en ajoute une autre.
 * Chacune se monte et se descend dans une transaction, et les deux sens sont testés.
 */
export interface Migration {
  readonly numero: number;
  readonly nom: string;
  readonly monter: string;
  readonly descendre: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    numero: 1,
    nom: 'journal-des-traitements',
    monter: `
      CREATE TABLE traitements (
        cle          text PRIMARY KEY,
        boite        text NOT NULL,
        id_courriel  text NOT NULL,
        recu_le      timestamptz(3) NOT NULL,
        etat         text NOT NULL CHECK (etat IN ('a-trier', 'sans-reponse')),
        motif        text,
        par          text CHECK (par IN ('regle')),
        -- Version de la ligne : une écriture indique la version lue (concurrence optimiste).
        version      integer NOT NULL DEFAULT 1,
        inscrit_le   timestamptz NOT NULL DEFAULT now(),
        -- Un motif et son auteur ensemble, et seulement pour un courriel sans réponse.
        CHECK (
          (etat = 'sans-reponse' AND motif IS NOT NULL AND par IS NOT NULL)
          OR (etat <> 'sans-reponse' AND motif IS NULL AND par IS NULL)
        )
      );
      CREATE INDEX traitements_a_trier ON traitements (boite, recu_le) WHERE etat = 'a-trier';
    `,
    descendre: 'DROP TABLE traitements;',
  },
  {
    numero: 2,
    nom: 'tri-des-traitements',
    monter: `
      ALTER TABLE traitements
        DROP CONSTRAINT traitements_check,
        DROP CONSTRAINT traitements_etat_check,
        DROP CONSTRAINT traitements_par_check,
        ADD COLUMN tentatives integer NOT NULL DEFAULT 0 CHECK (tentatives >= 0),
        ADD COLUMN cause text,
        -- Réservé par un tri jusqu'à cette date : un autre tri ne le prend pas avant.
        ADD COLUMN reserve_jusqua timestamptz;
      -- Chaque état n'a que les colonnes qui le décrivent.
      ALTER TABLE traitements ADD CONSTRAINT traitements_etat_valide CHECK (
        (etat = 'a-trier' AND motif IS NULL AND par IS NULL AND cause IS NULL)
        OR (etat = 'sans-reponse' AND motif IS NOT NULL AND par IN ('regle', 'modele')
            AND cause IS NULL AND tentatives = 0)
        OR (etat = 'brouillon-depose' AND motif IS NOT NULL AND par IS NULL AND cause IS NULL
            AND tentatives = 0)
        OR (etat = 'mis-de-cote' AND cause IS NOT NULL AND motif IS NULL AND par IS NULL)
      );
    `,
    // Descente possible seulement tant qu'aucun courriel n'a été trié : les nouveaux états n'ont
    // pas d'équivalent dans le schéma précédent, et la contrainte rétablie le refuse.
    descendre: `
      ALTER TABLE traitements
        DROP CONSTRAINT traitements_etat_valide,
        DROP COLUMN reserve_jusqua,
        DROP COLUMN cause,
        DROP COLUMN tentatives,
        ADD CONSTRAINT traitements_etat_check CHECK (etat IN ('a-trier', 'sans-reponse')),
        ADD CONSTRAINT traitements_par_check CHECK (par IN ('regle')),
        ADD CONSTRAINT traitements_check CHECK (
          (etat = 'sans-reponse' AND motif IS NOT NULL AND par IS NOT NULL)
          OR (etat <> 'sans-reponse' AND motif IS NULL AND par IS NULL)
        );
    `,
  },
  {
    numero: 3,
    nom: 'alertes',
    monter: `
      CREATE TABLE alertes (
        cause              text PRIMARY KEY,
        -- Dernière alerte envoyée pour cette cause, ou NULL si aucune ne l'a encore été.
        derniere_alerte_le timestamptz(3),
        occurrences        integer NOT NULL DEFAULT 0 CHECK (occurrences >= 0)
      );
    `,
    descendre: 'DROP TABLE alertes;',
  },
  {
    numero: 4,
    nom: 'relances',
    // Des faits, jamais une séquence : elle est recalculée à chaque relève (ADR 0008).
    monter: `
      CREATE TABLE devis_envoyes (
        boite        text NOT NULL,
        id_courriel  text NOT NULL CHECK (id_courriel <> ''),
        numero       text NOT NULL,
        envoye_le    timestamptz(3) NOT NULL,
        -- Les champs lus dans le PDF joint, dont l'adresse du client (courrielDuClient).
        devis        jsonb NOT NULL,
        PRIMARY KEY (boite, id_courriel, numero)
      );
      CREATE INDEX devis_envoyes_par_numero ON devis_envoyes (boite, numero, envoye_le);
      CREATE TABLE messages_des_clients (
        boite        text NOT NULL,
        id_courriel  text NOT NULL,
        de           text NOT NULL CHECK (de = lower(de)),
        recu_le      timestamptz(3) NOT NULL,
        PRIMARY KEY (boite, id_courriel)
      );
      CREATE INDEX messages_des_clients_par_adresse ON messages_des_clients (boite, de);
      -- Une relance par devis et par rang : la clé primaire départage deux relèves simultanées.
      CREATE TABLE relances (
        boite        text NOT NULL,
        numero       text NOT NULL,
        rang         integer NOT NULL CHECK (rang BETWEEN 1 AND 3),
        faite_le     timestamptz(3) NOT NULL,
        PRIMARY KEY (boite, numero, rang)
      );
    `,
    descendre: 'DROP TABLE relances, messages_des_clients, devis_envoyes;',
  },
  {
    numero: 5,
    nom: 'commandes',
    // Un bon par numéro : la clé primaire départage deux préparations simultanées du même export.
    monter: `
      CREATE TABLE commandes (
        numero       text PRIMARY KEY CHECK (numero <> ''),
        boite        text NOT NULL,
        devis        text NOT NULL,
        fournisseur  text NOT NULL,
        a            text NOT NULL,
        preparee_le  timestamptz(3) NOT NULL
      );
      CREATE INDEX commandes_par_boite ON commandes (boite, preparee_le);
    `,
    descendre: 'DROP TABLE commandes;',
  },
  {
    numero: 6,
    nom: 'suivi-des-commandes',
    // La dernière réponse du fournisseur : son état, la date annoncée, et l'instant de la réponse,
    // qui départage deux réponses (la plus récente fait foi).
    monter: `
      ALTER TABLE commandes
        ADD COLUMN etat text NOT NULL DEFAULT 'preparee',
        ADD COLUMN date_annoncee date,
        ADD COLUMN reponse_le timestamptz(3),
        ADD CONSTRAINT commandes_suivi_valide CHECK (
          (etat = 'preparee' AND date_annoncee IS NULL AND reponse_le IS NULL)
          OR (etat IN ('confirmee', 'rupture', 'delai')
              AND date_annoncee IS NOT NULL AND reponse_le IS NOT NULL)
        );
    `,
    descendre: `
      ALTER TABLE commandes
        DROP CONSTRAINT commandes_suivi_valide,
        DROP COLUMN reponse_le,
        DROP COLUMN date_annoncee,
        DROP COLUMN etat;
    `,
  },
  {
    numero: 7,
    nom: 'relances-des-commandes',
    // Le premier envoi du bon et les dernières nouvelles du fournisseur ; les relances des
    // commandes vont dans la table des relances, sous le numéro du bon.
    monter: `
      ALTER TABLE commandes
        ADD COLUMN envoi_id_courriel text,
        ADD COLUMN envoyee_le timestamptz(3),
        ADD COLUMN nouvelles_le timestamptz(3),
        ADD CONSTRAINT commandes_envoi_valide CHECK (
          (envoi_id_courriel IS NULL) = (envoyee_le IS NULL) AND envoi_id_courriel <> ''
        );
    `,
    descendre: `
      DELETE FROM relances r USING commandes c WHERE r.boite = c.boite AND r.numero = c.numero;
      ALTER TABLE commandes
        DROP CONSTRAINT commandes_envoi_valide,
        DROP COLUMN nouvelles_le,
        DROP COLUMN envoyee_le,
        DROP COLUMN envoi_id_courriel;
    `,
  },
  {
    numero: 8,
    nom: 'rappels',
    // Un rappel par échéance, une confirmation par rendez-vous : la clé, déduite des données,
    // départage deux préparations simultanées et écarte les doublons d'un export au suivant.
    monter: `
      CREATE TABLE rappels (
        cle          text PRIMARY KEY CHECK (cle <> ''),
        boite        text NOT NULL,
        contrat      text NOT NULL,
        prepare_le   timestamptz(3) NOT NULL
      );
    `,
    descendre: 'DROP TABLE rappels;',
  },
  {
    numero: 9,
    nom: 'tableau-de-bord',
    // Les signatures lues dans l'export des devis signés (la première date fait foi), et les
    // semaines dont le tableau est parti : la clé primaire départage deux déclenchements.
    monter: `
      CREATE TABLE devis_signes (
        numero       text PRIMARY KEY CHECK (numero <> ''),
        signe_le     date NOT NULL
      );
      CREATE INDEX devis_signes_par_date ON devis_signes (signe_le);
      CREATE TABLE tableaux_de_bord (
        semaine      date PRIMARY KEY,
        envoye_le    timestamptz(3) NOT NULL
      );
    `,
    descendre: 'DROP TABLE tableaux_de_bord, devis_signes;',
  },
];

/** Verrou consultatif pris par chaque migration : deux services qui démarrent ne migrent pas ensemble. */
const VERROU_DES_MIGRATIONS = 7_211_042;

async function enTransaction<T>(
  pool: Pool,
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [VERROU_DES_MIGRATIONS]);
    const resultat = await action(client);
    await client.query('COMMIT');
    return resultat;
  } catch (erreur) {
    await client.query('ROLLBACK');
    throw erreur;
  } finally {
    client.release();
  }
}

const appliquees = async (client: PoolClient): Promise<Set<number>> => {
  await client.query(
    'CREATE TABLE IF NOT EXISTS migrations (numero integer PRIMARY KEY, nom text NOT NULL, appliquee_le timestamptz NOT NULL DEFAULT now())',
  );
  const { rows } = await client.query<{ numero: number }>('SELECT numero FROM migrations');
  return new Set(rows.map(({ numero }) => numero));
};

/** Applique, dans l'ordre et chacune dans sa transaction, les migrations pas encore appliquées. */
export async function migrer(
  pool: Pool,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<number[]> {
  const faites: number[] = [];
  for (const migration of [...migrations].sort((a, b) => a.numero - b.numero)) {
    const appliquee = await enTransaction(pool, async (client) => {
      if ((await appliquees(client)).has(migration.numero)) return false;
      await client.query(migration.monter);
      await client.query('INSERT INTO migrations (numero, nom) VALUES ($1, $2)', [
        migration.numero,
        migration.nom,
      ]);
      return true;
    });
    if (appliquee) faites.push(migration.numero);
  }
  return faites;
}

/** Descend, de la plus récente à la plus ancienne, les migrations appliquées après `jusqua`. */
export async function annuler(
  pool: Pool,
  jusqua: number,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<number[]> {
  const defaites: number[] = [];
  for (const migration of [...migrations].sort((a, b) => b.numero - a.numero)) {
    if (migration.numero <= jusqua) continue;
    const defaite = await enTransaction(pool, async (client) => {
      if (!(await appliquees(client)).has(migration.numero)) return false;
      await client.query(migration.descendre);
      await client.query('DELETE FROM migrations WHERE numero = $1', [migration.numero]);
      return true;
    });
    if (defaite) defaites.push(migration.numero);
  }
  return defaites;
}
