// Rejeu d'une semaine de pointe (ADR 0012), cycle par cycle, comme n8n la traiterait : toutes les
// 5 minutes, relevé de chaque boîte, puis tri de chaque boîte. Le temps est virtuel entre deux
// cycles (les heures creuses sont sautées) et réel pendant un cycle : sa durée mesurée fait avancer
// l'horloge de la semaine, et un cycle plus long que l'intervalle repousse le suivant.

/** Intervalle du relevé dans n8n (workflow « Relever les boîtes »). */
export const INTERVALLE_DU_RELEVE = 5 * 60_000;

/** Cycles accordés, après la dernière arrivée, pour vider les files ; au-delà, le rejeu échoue. */
export const CYCLES_DE_VIDANGE = 48;

export interface ArriveeARejouer {
  readonly boite: string;
  /** Instant d'arrivée, en millisecondes depuis le début de la semaine. */
  readonly arriveLe: number;
}

/** Ce que POST /boites/:id/trier rapporte, et qui sert au rejeu. */
export interface CompteRenduDuTri {
  readonly traites: number;
  readonly aRetenter: number;
}

/** Ce que le rejeu pilote : les boîtes de test, le service et une horloge réelle. */
export interface PiloteDuRejeu<A extends ArriveeARejouer> {
  /**
   * Dépose les courriels arrivés dans leurs boîtes, avant le cycle qui commence à `debut` (hors
   * du temps mesuré).
   */
  livrer(arrivees: readonly A[], debut: number): Promise<void>;
  relever(boite: string): Promise<void>;
  trier(boite: string): Promise<CompteRenduDuTri>;
  /** Millisecondes réelles, croissantes. */
  maintenant(): number;
}

export interface MesuresDuRejeu {
  /** Pour chaque courriel traité, millisecondes entre son arrivée et la fin du tri qui l'a traité. */
  readonly retards: readonly number[];
  readonly cycles: number;
  /** Cycles plus longs que l'intervalle du relevé : ils ont repoussé le suivant. */
  readonly cyclesTropLongs: number;
  /** Durée réelle de tous les cycles, livraisons exclues. */
  readonly dureeDesCycles: number;
}

const prochainCycle = (instant: number): number =>
  Math.ceil(instant / INTERVALLE_DU_RELEVE) * INTERVALLE_DU_RELEVE;

export async function rejouerLaSemaine<A extends ArriveeARejouer>(
  arrivees: readonly A[],
  boites: readonly string[],
  pilote: PiloteDuRejeu<A>,
): Promise<MesuresDuRejeu> {
  const aVenir = [...arrivees].sort((a, b) => a.arriveLe - b.arriveLe);
  /** Par boîte, les instants d'arrivée des courriels livrés et pas encore traités. */
  const files = new Map<string, number[]>(boites.map((boite) => [boite, []]));
  const enAttente = () => [...files.values()].some((file) => file.length > 0);
  const fileDe = (boite: string): number[] => {
    const file = files.get(boite);
    if (file === undefined) throw new Error(`Boîte non rejouée : ${boite}.`);
    return file;
  };
  const retards: number[] = [];
  let cycles = 0;
  let cyclesTropLongs = 0;
  let dureeDesCycles = 0;
  let cyclesDepuisLaDerniereArrivee = 0;
  let horloge = 0;

  for (;;) {
    const suivante = aVenir[0];
    if (suivante === undefined && !enAttente()) break;
    // Rien à traiter : on saute au cycle qui suit la prochaine arrivée.
    const debut =
      suivante !== undefined && !enAttente()
        ? Math.max(prochainCycle(horloge), prochainCycle(suivante.arriveLe))
        : prochainCycle(horloge);

    const livrees: A[] = [];
    while (aVenir[0] !== undefined && aVenir[0].arriveLe <= debut) {
      const arrivee = aVenir[0];
      aVenir.shift();
      fileDe(arrivee.boite).push(arrivee.arriveLe);
      livrees.push(arrivee);
    }
    if (livrees.length > 0) await pilote.livrer(livrees, debut);
    if (aVenir.length > 0) cyclesDepuisLaDerniereArrivee = 0;
    else if (++cyclesDepuisLaDerniereArrivee > CYCLES_DE_VIDANGE) {
      throw new Error(
        `Files non résorbées ${String(CYCLES_DE_VIDANGE)} cycles après la dernière arrivée.`,
      );
    }

    const depart = pilote.maintenant();
    for (const boite of boites) await pilote.relever(boite);
    for (const boite of boites) {
      const { traites, aRetenter } = await pilote.trier(boite);
      const fin = debut + (pilote.maintenant() - depart);
      // Le tri réserve les courriels par ordre d'inscription : les plus anciens d'abord.
      for (const arriveLe of fileDe(boite).splice(0, traites - aRetenter)) {
        retards.push(fin - arriveLe);
      }
    }
    const duree = pilote.maintenant() - depart;
    cycles += 1;
    dureeDesCycles += duree;
    if (duree > INTERVALLE_DU_RELEVE) cyclesTropLongs += 1;
    // Le cycle suivant part au premier déclenchement de n8n après la fin de celui-ci.
    horloge = debut + Math.max(duree, 1);
  }
  return { retards, cycles, cyclesTropLongs, dureeDesCycles };
}
