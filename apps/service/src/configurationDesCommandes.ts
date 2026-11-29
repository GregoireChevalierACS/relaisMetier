import { dirname, join } from 'node:path';

import {
  verifierModeleDeFormulaire,
  type EmpreinteSource,
  type ModeleDeFormulaire,
  type ProblemeDeFormulaire,
} from '@findandfill/domain';
import { creerCorrespondant } from '@mailhelper/domain';
import type { FournisseurConnu } from '@relaismetier/application';
import { z } from 'zod';

import { ConfigurationInvalide } from './configuration.js';

/** L'export des devis signés et les fournisseurs, avec leur gabarit et leur modèle de bon. */
export const FICHIER_DES_COMMANDES_PAR_DEFAUT = 'config/commandes.json';

/** Les paramètres que le service donne à chaque bon : un modèle n'en attend pas d'autres. */
export const PARAMETRES_DU_BON = ['commande', 'date', 'devis', 'fournisseur'] as const;

/** Les colonnes de l'onglet des lignes dont le service tire la liste des bons à préparer. */
const COLONNES_DES_LIGNES = ['N° devis', 'Fournisseur'] as const;

const schemaDEmpreinte = z.strictObject({
  onglet: z.string().min(1),
  entetes: z.array(z.string()).min(1),
});

const schemaDesCommandes = z.strictObject({
  export: z.strictObject({ devis: schemaDEmpreinte, lignes: schemaDEmpreinte }),
  fournisseurs: z
    .array(
      z.strictObject({
        code: z
          .string()
          .regex(/^[a-z][a-z0-9-]*$/u, { error: 'minuscules, chiffres et - seulement' }),
        nom: z.string().min(1, { error: 'est obligatoire' }),
        courriel: z.string().min(1, { error: 'est obligatoire' }),
        gabarit: z.string().regex(/\.xlsx$/iu, { error: 'doit être un classeur .xlsx' }),
        modele: z.string().regex(/\.json$/iu, { error: 'doit être un fichier .json' }),
      }),
    )
    .min(1, { error: 'doit décrire au moins un fournisseur' }),
});

const schemaDeCible = z.strictObject({ onglet: z.string(), adresse: z.string() });
const schemaDeFiltre = z.union([
  z.strictObject({
    colonne: z.string(),
    operateur: z.enum(['egal', 'different']),
    valeur: z.string(),
  }),
  z.strictObject({
    colonne: z.string(),
    operateur: z.enum(['egal', 'different']),
    parametre: z.string(),
  }),
]);
const TYPES = z.enum(['texte', 'nombre', 'montant', 'date']);

/** Un modèle de bon, sans ses sources : ce sont les onglets de l'export, décrits une seule fois. */
const schemaDuModele = z.strictObject({
  nom: z.string().min(1),
  parametres: z.array(z.string()),
  champs: z.array(
    z.discriminatedUnion('nature', [
      z.strictObject({
        id: z.string(),
        nature: z.literal('parametre'),
        parametre: z.string(),
        cible: schemaDeCible,
      }),
      z.strictObject({
        id: z.string(),
        nature: z.literal('colonne'),
        source: z.string(),
        filtres: z.array(schemaDeFiltre),
        colonne: z.string(),
        type: TYPES,
        cible: schemaDeCible,
      }),
    ]),
  ),
  tableaux: z.array(
    z.strictObject({
      id: z.string(),
      source: z.string(),
      filtres: z.array(schemaDeFiltre),
      cible: z.strictObject({
        onglet: z.string(),
        premiereLigne: z.number(),
        derniereLigne: z.number(),
      }),
      colonnes: z.array(z.strictObject({ colonne: z.string(), type: TYPES, vers: z.string() })),
    }),
  ),
});

function decrire(probleme: ProblemeDeFormulaire): string {
  switch (probleme.nature) {
    case 'formulaire-vide':
      return 'ne remplit rien';
    case 'identifiant-en-double':
      return `identifiant « ${probleme.id} » en double`;
    case 'entetes-vides':
      return `source « ${probleme.source} » sans en-tête`;
    case 'entete-en-double':
      return `source « ${probleme.source} » : en-tête « ${probleme.entete} » en double`;
    case 'source-inconnue':
      return `« ${probleme.element} » : source « ${probleme.source} » inconnue (devis ou lignes)`;
    case 'colonne-inconnue':
      return `« ${probleme.element} » : colonne « ${probleme.colonne} » absente de l'export`;
    case 'parametre-inconnu':
      return `« ${probleme.element} » : paramètre « ${probleme.parametre} » non déclaré`;
    case 'tableau-sans-colonne':
      return `« ${probleme.element} » : tableau sans colonne`;
    case 'cible-invalide':
      return `« ${probleme.element} » : ${probleme.champ} invalide (${probleme.valeur})`;
  }
}

export interface ConfigurationDesCommandes {
  readonly lignes: EmpreinteSource;
  readonly fournisseurs: readonly FournisseurConnu[];
}

/**
 * Lit et vérifie l'export, les fournisseurs, leurs modèles de bon et leurs gabarits : une
 * configuration fausse empêche le service de démarrer, plutôt que de refuser chaque export.
 * Les chemins des gabarits et des modèles se lisent depuis le dossier du fichier.
 */
export function lireLaConfigurationDesCommandes(
  env: Readonly<Record<string, string | undefined>>,
  lireUnTexte: (chemin: string) => string,
  lireDesOctets: (chemin: string) => Uint8Array,
): ConfigurationDesCommandes {
  const chemin = env['FICHIER_DES_COMMANDES'] ?? FICHIER_DES_COMMANDES_PAR_DEFAUT;
  const dossier = dirname(chemin);
  const invalide = (fichier: string, problemes: readonly string[]): ConfigurationInvalide =>
    new ConfigurationInvalide(
      `Configuration des commandes invalide (${fichier}) :\n${problemes.map((p) => `- ${p}`).join('\n')}`,
    );
  const lireDuJson = <T>(fichier: string, schema: z.ZodType<T>): T => {
    let contenu: unknown;
    try {
      contenu = JSON.parse(lireUnTexte(fichier));
    } catch {
      throw invalide(fichier, ['fichier illisible, ou qui n’est pas du JSON']);
    }
    const lu = schema.safeParse(contenu);
    if (!lu.success) {
      throw invalide(
        fichier,
        lu.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`),
      );
    }
    return lu.data;
  };

  const { export: lExport, fournisseurs } = lireDuJson(chemin, schemaDesCommandes);
  const problemes: string[] = [];
  const manquantes = COLONNES_DES_LIGNES.filter((c) => !lExport.lignes.entetes.includes(c));
  if (manquantes.length > 0) {
    problemes.push(
      `export.lignes doit nommer les colonnes ${manquantes.map((c) => `« ${c} »`).join(', ')}`,
    );
  }
  for (const [champ, valeurs] of [
    ['code', fournisseurs.map(({ code }) => code)],
    ['nom', fournisseurs.map(({ nom }) => nom)],
  ] as const) {
    for (const valeur of new Set(valeurs.filter((v, i) => valeurs.indexOf(v) !== i))) {
      problemes.push(`deux fournisseurs ont le même ${champ} : « ${valeur} »`);
    }
  }
  if (problemes.length > 0) throw invalide(chemin, problemes);

  const sources = [
    { id: 'devis', libelle: 'Devis signés', empreinte: lExport.devis },
    { id: 'lignes', libelle: 'Lignes des devis signés', empreinte: lExport.lignes },
  ];
  const modeles = new Map<string, ModeleDeFormulaire>();
  const gabarits = new Map<string, Uint8Array>();

  return {
    lignes: lExport.lignes,
    fournisseurs: fournisseurs.map((fournisseur) => {
      const fichierDuModele = join(dossier, fournisseur.modele);
      let modele = modeles.get(fichierDuModele);
      if (modele === undefined) {
        modele = { ...lireDuJson(fichierDuModele, schemaDuModele), sources };
        const inattendus = modele.parametres.filter(
          (parametre) => !PARAMETRES_DU_BON.some((connu) => connu === parametre),
        );
        const erreurs = [
          ...verifierModeleDeFormulaire(modele).map(decrire),
          ...inattendus.map(
            (parametre) =>
              `paramètre « ${parametre} » inconnu : le service ne donne que ${PARAMETRES_DU_BON.join(', ')}`,
          ),
        ];
        if (erreurs.length > 0) throw invalide(fichierDuModele, erreurs);
        modeles.set(fichierDuModele, modele);
      }
      const fichierDuGabarit = join(dossier, fournisseur.gabarit);
      let octets = gabarits.get(fichierDuGabarit);
      if (octets === undefined) {
        try {
          octets = lireDesOctets(fichierDuGabarit);
        } catch {
          throw invalide(chemin, [`gabarit « ${fournisseur.gabarit} » illisible`]);
        }
        gabarits.set(fichierDuGabarit, octets);
      }
      const adresse = creerCorrespondant({ nom: fournisseur.nom, adresse: fournisseur.courriel });
      // mailHelper valide l'adresse, comme celle de tout destinataire de brouillon.
      if (!adresse.ok) throw invalide(chemin, [`adresse de « ${fournisseur.nom} » invalide`]);
      return {
        code: fournisseur.code,
        nom: fournisseur.nom,
        adresse: adresse.value,
        gabarit: { nom: fournisseur.gabarit, octets },
        modele,
      };
    }),
  };
}
