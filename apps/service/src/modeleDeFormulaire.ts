import type { ProblemeDeFormulaire } from '@findandfill/domain';
import { z } from 'zod';

// Les modèles de formulaire FindAndFill versionnés dans config/modeles/ (bons de commande, tableau
// de bord) : leurs champs et tableaux seulement, le service leur ajoute leurs sources.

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

/** Un modèle de formulaire, sans ses sources : le service les décrit une seule fois. */
export const schemaDuModele = z.strictObject({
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

/** Un problème du modèle, dit à qui corrige la configuration ; `sources` nomme les sources connues. */
export function decrireLeProblemeDuModele(probleme: ProblemeDeFormulaire, sources: string): string {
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
      return `« ${probleme.element} » : source « ${probleme.source} » inconnue (${sources})`;
    case 'colonne-inconnue':
      return `« ${probleme.element} » : colonne « ${probleme.colonne} » absente de la source`;
    case 'parametre-inconnu':
      return `« ${probleme.element} » : paramètre « ${probleme.parametre} » non déclaré`;
    case 'tableau-sans-colonne':
      return `« ${probleme.element} » : tableau sans colonne`;
    case 'cible-invalide':
      return `« ${probleme.element} » : ${probleme.champ} invalide (${probleme.valeur})`;
  }
}
