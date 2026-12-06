import { z } from 'zod';

import { coutEnDollars, type Usage } from '../cout.js';
import type { MesuresDuRejeu } from './rejeu.js';

// Le banc de pointe vu par batchTester (ADR 0012) : sa définition, la lecture des valeurs d'une
// itération, ses mesures, et le protocole JSON ligne par ligne des systèmes externes.

/** Critère de la phase 8 : aucun courriel ne doit attendre son tri plus de 15 minutes. */
export const RETARD_ADMISSIBLE = 15 * 60_000;

export const DEFINITION_DE_LA_POINTE = {
  nom: 'Tenue en pointe (relaisMetier)',
  version: '1.1.0',
  parametres: [
    {
      kind: 'nombre',
      nom: 'volume',
      libelle: 'Volume (× semaine ordinaire de 50 courriels)',
      min: 0.5,
      max: 10,
      pas: 0.5,
      defaut: 3,
    },
    {
      kind: 'nombre',
      nom: 'partARediger',
      libelle: 'Part des courriels à rédiger',
      min: 0,
      max: 1,
      pas: 0.05,
      defaut: 0.6,
    },
    {
      kind: 'entier',
      nom: 'parallelisme',
      libelle: 'Parallélisme du tri, par boîte',
      min: 1,
      max: 10,
      defaut: 2,
    },
    {
      kind: 'nombre',
      nom: 'latenceDeTri',
      libelle: "Latence d'un tri (s)",
      min: 0.1,
      max: 10,
      pas: 0.1,
      defaut: 1.5,
    },
    {
      kind: 'nombre',
      nom: 'latenceDeRedaction',
      libelle: "Latence d'une rédaction (s)",
      min: 0.5,
      max: 60,
      pas: 0.5,
      defaut: 8,
    },
  ],
  mesures: [
    { kind: 'nombre', nom: 'retardMaximal', libelle: 'Retard maximal', unite: 'min' },
    { kind: 'nombre', nom: 'retardMoyen', libelle: 'Retard moyen', unite: 'min' },
    {
      kind: 'categorie',
      nom: 'tenue',
      libelle: 'Tenue (retard maximal ≤ 15 min)',
      categories: ['tenue', 'retard'],
    },
    { kind: 'nombre', nom: 'cout', libelle: 'Coût estimé de la semaine', unite: '$' },
    { kind: 'nombre', nom: 'appels', libelle: 'Appels au modèle' },
    { kind: 'nombre', nom: 'cyclesTropLongs', libelle: 'Cycles de plus de 5 minutes' },
    { kind: 'nombre', nom: 'dureeReelle', libelle: 'Durée réelle des cycles', unite: 'min' },
    { kind: 'nombre', nom: 'latenceDuTri', libelle: "Latence moyenne d'un tri", unite: 's' },
    {
      kind: 'nombre',
      nom: 'latenceDeLaRedaction',
      libelle: "Latence moyenne d'une rédaction",
      unite: 's',
    },
  ],
} as const;

const schemaDesValeurs = z.object({
  volume: z.number().positive(),
  partARediger: z.number().min(0).max(1),
  parallelisme: z.int().min(1).max(10),
  latenceDeTri: z.number().nonnegative(),
  latenceDeRedaction: z.number().nonnegative(),
});

export type ValeursDeLaPointe = z.infer<typeof schemaDesValeurs>;

/** Les valeurs d'une itération ; batchTester les a déjà vérifiées contre la définition. */
export const lireLesValeurs = (valeurs: unknown): ValeursDeLaPointe =>
  schemaDesValeurs.parse(valeurs);

/** Coût en dollars de l'usage relevé, modèle par modèle. */
export function coutDeLUsage(usageParModele: ReadonlyMap<string, Usage>): number {
  let total = 0;
  for (const [modele, usage] of usageParModele) {
    const cout = coutEnDollars(modele, usage);
    if (cout === null) throw new Error(`Prix inconnu pour le modèle ${modele}.`);
    total += cout;
  }
  return total;
}

const enMinutes = (millisecondes: number): number => millisecondes / 60_000;

/** Moyenne en secondes, 0 sans valeur. */
const moyenneEnSecondes = (durees: readonly number[]): number =>
  durees.length === 0 ? 0 : durees.reduce((somme, d) => somme + d, 0) / durees.length / 1_000;

export interface ReleveDeLaPasse {
  readonly cout: number;
  readonly appels: number;
  /** Durées des réponses du modèle, en millisecondes. */
  readonly durees: { readonly tri: readonly number[]; readonly redaction: readonly number[] };
}

export function resultatDeLaPointe(
  { retards, cyclesTropLongs, dureeDesCycles }: MesuresDuRejeu,
  { cout, appels, durees }: ReleveDeLaPasse,
): Record<string, number | string> {
  const retardMaximal = Math.max(0, ...retards);
  const total = retards.reduce((somme, retard) => somme + retard, 0);
  return {
    retardMaximal: enMinutes(retardMaximal),
    retardMoyen: retards.length === 0 ? 0 : enMinutes(total / retards.length),
    tenue: retardMaximal <= RETARD_ADMISSIBLE ? 'tenue' : 'retard',
    cout,
    appels,
    cyclesTropLongs,
    dureeReelle: enMinutes(dureeDesCycles),
    latenceDuTri: moyenneEnSecondes(durees.tri),
    latenceDeLaRedaction: moyenneEnSecondes(durees.redaction),
  };
}

const schemaDeLaDemande = z.object({ id: z.number(), valeurs: z.unknown(), graine: z.number() });

export type SimulerUneIteration = (valeurs: unknown, graine: number) => Promise<unknown>;

/**
 * Protocole des systèmes externes de batchTester : la définition d'abord, puis une réponse par
 * demande. Les itérations passent une à une, dans l'ordre reçu : elles partagent la même pile.
 */
export function creerLeProtocole(simuler: SimulerUneIteration, ecrire: (ligne: string) => void) {
  let file = Promise.resolve();
  const envoyer = (message: unknown) => {
    ecrire(`${JSON.stringify(message)}\n`);
  };
  return {
    annoncer: () => {
      envoyer({ definition: DEFINITION_DE_LA_POINTE });
    },
    recevoir: (ligne: string): Promise<void> => {
      file = file.then(async () => {
        let demande: z.infer<typeof schemaDeLaDemande>;
        try {
          demande = schemaDeLaDemande.parse(JSON.parse(ligne));
        } catch {
          // Une ligne qui n'est pas une demande (une trace) n'appelle pas de réponse.
          return;
        }
        try {
          envoyer({ id: demande.id, resultat: await simuler(demande.valeurs, demande.graine) });
        } catch (erreur) {
          envoyer({
            id: demande.id,
            erreur: erreur instanceof Error ? erreur.message : String(erreur),
          });
        }
      });
      return file;
    },
  };
}
