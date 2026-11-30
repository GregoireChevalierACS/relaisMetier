import { z } from 'zod';

import { ConfigurationInvalide } from './configuration.js';

/** Une boîte partagée, telle que décrite dans le fichier des boîtes, avec son mot de passe. */
export interface ConfigurationDeBoite {
  readonly id: string;
  readonly adresse: string;
  /** Nom affiché comme expéditeur des brouillons. */
  readonly nom: string;
  readonly parallelisme: number;
  readonly imap: {
    readonly hote: string;
    readonly port: number;
    readonly securise: boolean;
    readonly utilisateur: string;
    readonly motDePasse: string;
  };
  /**
   * Présent pour l'adresse dédiée aux devis : chaque devis PDF qu'on y transfère donne un
   * brouillon au client, déposé dans la boîte `brouillonsDans`.
   */
  readonly accompagnement: {
    readonly brouillonsDans: string;
    readonly expediteursAutorises: readonly string[];
  } | null;
  /**
   * Présent pour l'adresse dédiée aux commandes : l'export des devis signés qu'on y transfère
   * donne un bon de commande par devis et par fournisseur, déposé dans la boîte `brouillonsDans`.
   */
  readonly commandes: {
    readonly brouillonsDans: string;
    readonly expediteursAutorises: readonly string[];
  } | null;
  /**
   * Présent pour l'adresse dédiée aux contrats d'entretien : l'export qu'on y transfère chaque mois
   * donne les rappels et confirmations de rendez-vous, déposés dans la boîte `brouillonsDans`.
   */
  readonly rappels: {
    readonly brouillonsDans: string;
    readonly expediteursAutorises: readonly string[];
  } | null;
  /**
   * Pour la boîte d'où partent les devis : les devis PDF de ses « Envoyés » sont relancés tant
   * que le client ne répond pas, en brouillon ou par envoi (interrupteur ouvert). false sinon.
   */
  readonly relances: false | 'brouillon' | 'envoi';
  /** Serveur d'envoi, avec les identifiants de la boîte : exigé en mode envoi. */
  readonly smtp: {
    readonly hote: string;
    readonly port: number;
    readonly securise: boolean;
  } | null;
}

export const FICHIER_DES_BOITES_PAR_DEFAUT = 'config/boites.json';

/** « devis-2 » → BOITE_DEVIS_2_MOT_DE_PASSE. */
export const variableDuMotDePasse = (id: string): string =>
  `BOITE_${id.toUpperCase().replace(/-/g, '_')}_MOT_DE_PASSE`;

/** Une adresse dédiée : on y transfère un document, le brouillon part d'une autre boîte. */
const schemaDAdresseDediee = z.strictObject({
  brouillonsDans: z.string().min(1, { error: 'est obligatoire' }),
  expediteursAutorises: z
    .array(z.email({ error: 'adresse invalide' }))
    .min(1, { error: 'doit nommer au moins une adresse' }),
});

const schemaDeBoite = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, { error: 'minuscules, chiffres et - seulement' }),
  adresse: z.email({ error: 'adresse invalide' }),
  nom: z.string().min(1, { error: 'est obligatoire' }),
  parallelisme: z
    .number({ error: 'doit être un nombre' })
    .int({ error: 'doit être un entier' })
    .min(1, { error: 'doit être compris entre 1 et 10' })
    .max(10, { error: 'doit être compris entre 1 et 10' })
    .default(2),
  imap: z.strictObject({
    hote: z.string().min(1, { error: 'est obligatoire' }),
    port: z.number({ error: 'doit être un nombre' }).int().min(1).max(65535),
    securise: z.boolean({ error: 'doit valoir true ou false' }),
    utilisateur: z.string().min(1, { error: 'est obligatoire' }),
  }),
  accompagnement: schemaDAdresseDediee.nullable().default(null),
  commandes: schemaDAdresseDediee.nullable().default(null),
  rappels: schemaDAdresseDediee.nullable().default(null),
  relances: z
    .union([z.literal(false), z.literal('brouillon'), z.literal('envoi')], {
      error: 'doit valoir false, "brouillon" ou "envoi"',
    })
    .default(false),
  smtp: z
    .strictObject({
      hote: z.string().min(1, { error: 'est obligatoire' }),
      port: z.number({ error: 'doit être un nombre' }).int().min(1).max(65535),
      securise: z.boolean({ error: 'doit valoir true ou false' }),
    })
    .nullable()
    .default(null),
});

/** Les usages d'une adresse dédiée : on y transfère un document, les brouillons partent d'ailleurs. */
const CHAMPS_DEDIES = ['accompagnement', 'commandes', 'rappels'] as const;

const estDediee = (boite: Pick<z.infer<typeof schemaDeBoite>, (typeof CHAMPS_DEDIES)[number]>) =>
  CHAMPS_DEDIES.some((champ) => boite[champ] !== null);

const schemaDesBoites = z
  .array(schemaDeBoite)
  .min(1, { error: 'doit décrire au moins une boîte' })
  .refine((boites) => new Set(boites.map(({ id }) => id)).size === boites.length, {
    error: 'contient deux boîtes avec le même identifiant',
  })
  .superRefine((boites, contexte) => {
    // Les brouillons d'une adresse dédiée partent d'une autre boîte décrite, ordinaire.
    const ordinaires = new Set(boites.filter((b) => !estDediee(b)).map(({ id }) => id));
    for (const [index, boite] of boites.entries()) {
      const champs = CHAMPS_DEDIES.filter((champ) => boite[champ] !== null);
      if (champs.length > 1) {
        contexte.addIssue({
          code: 'custom',
          path: [index],
          message: `ne peut servir qu’à un seul usage dédié (${champs.join(', ')})`,
        });
      }
      for (const champ of CHAMPS_DEDIES) {
        const dediee = boite[champ];
        if (dediee !== null && !ordinaires.has(dediee.brouillonsDans)) {
          contexte.addIssue({
            code: 'custom',
            path: [index, champ, 'brouillonsDans'],
            message: 'doit nommer une autre boîte décrite, sans adresse dédiée',
          });
        }
      }
    }
  })
  .superRefine((boites, contexte) => {
    // L'adresse dédiée n'envoie rien elle-même : ses devis partent de la boîte des brouillons.
    for (const [index, boite] of boites.entries()) {
      const { relances, smtp } = boite;
      if (estDediee(boite) && relances !== false) {
        contexte.addIssue({
          code: 'custom',
          path: [index, 'relances'],
          message: 'doit valoir false pour une adresse dédiée : relancez depuis brouillonsDans',
        });
      }
      if (relances === 'envoi' && smtp === null) {
        contexte.addIssue({
          code: 'custom',
          path: [index, 'smtp'],
          message: 'est obligatoire pour envoyer les relances',
        });
      }
    }
  });

const invalide = (problemes: readonly string[]): ConfigurationInvalide =>
  new ConfigurationInvalide(
    `Configuration des boîtes invalide :\n${problemes.map((p) => `- ${p}`).join('\n')}`,
  );

/**
 * Lit le fichier des boîtes (versionné, sans secret) et le mot de passe de chacune dans
 * l'environnement. Comme pour le reste de la configuration, un message d'erreur nomme ce qui
 * manque, jamais une valeur reçue.
 */
export function lireLesBoites(
  env: Readonly<Record<string, string | undefined>>,
  lireUnFichier: (chemin: string) => string,
): ConfigurationDeBoite[] {
  const chemin = env['FICHIER_DES_BOITES'] ?? FICHIER_DES_BOITES_PAR_DEFAUT;
  let contenu: unknown;
  try {
    contenu = JSON.parse(lireUnFichier(chemin));
  } catch {
    throw invalide([`${chemin} est illisible ou n'est pas du JSON`]);
  }

  const lu = schemaDesBoites.safeParse(contenu);
  if (!lu.success) {
    throw invalide(
      lu.error.issues.map(({ path, message }) => `${['boites', ...path].join('.')} ${message}`),
    );
  }

  const boites = lu.data.map((boite) => ({
    ...boite,
    imap: { ...boite.imap, motDePasse: env[variableDuMotDePasse(boite.id)] ?? '' },
  }));
  const sansMotDePasse = boites.filter(({ imap }) => imap.motDePasse === '');
  if (sansMotDePasse.length > 0) {
    throw invalide(sansMotDePasse.map(({ id }) => `${variableDuMotDePasse(id)} est obligatoire`));
  }
  return boites;
}
