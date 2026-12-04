import { describe, expect, it } from 'vitest';

import {
  CYCLES_DE_VIDANGE,
  INTERVALLE_DU_RELEVE,
  rejouerLaSemaine,
  type ArriveeARejouer,
  type CompteRenduDuTri,
  type PiloteDuRejeu,
} from './rejeu.js';

const SECONDE = 1_000;
const MINUTE = 60 * SECONDE;

interface Service {
  /** Courriels traités par appel au tri, comme LIMITE_DE_TRI. */
  readonly limite?: number;
  /** Durée réelle du traitement d'un courriel. */
  readonly parCourriel?: number;
  /** Remplace le compte rendu du tri. */
  readonly trier?: (aTrier: number) => CompteRenduDuTri;
}

/** Un service simulé : il trie les courriels livrés, en faisant avancer une horloge réelle simulée. */
function unPilote({ limite = 20, parCourriel = 0, trier }: Service = {}) {
  let horloge = 0;
  const livres = new Map<string, number>();
  const appels: string[] = [];
  const pilote: PiloteDuRejeu<ArriveeARejouer> = {
    livrer: (arrivees, debut) => {
      appels.push(`livrer ${String(arrivees.length)} à ${String(debut / MINUTE)} min`);
      for (const { boite } of arrivees) livres.set(boite, (livres.get(boite) ?? 0) + 1);
      return Promise.resolve();
    },
    relever: (boite) => {
      appels.push(`relever ${boite}`);
      return Promise.resolve();
    },
    trier: (boite) => {
      appels.push(`trier ${boite}`);
      const aTrier = Math.min(limite, livres.get(boite) ?? 0);
      const compteRendu = trier?.(aTrier) ?? { traites: aTrier, aRetenter: 0 };
      livres.set(boite, (livres.get(boite) ?? 0) - compteRendu.traites + compteRendu.aRetenter);
      horloge += compteRendu.traites * parCourriel;
      return Promise.resolve(compteRendu);
    },
    maintenant: () => horloge,
  };
  return { pilote, appels };
}

const arrivees = (boite: string, ...minutes: number[]): ArriveeARejouer[] =>
  minutes.map((minute) => ({ boite, arriveLe: minute * MINUTE }));

describe('rejeu de la semaine', () => {
  it('ne fait rien pour une semaine vide', async () => {
    const { pilote, appels } = unPilote();
    expect(await rejouerLaSemaine([], ['a'], pilote)).toEqual({
      retards: [],
      cycles: 0,
      cyclesTropLongs: 0,
      dureeDesCycles: 0,
    });
    expect(appels).toEqual([]);
  });

  it('traite chaque courriel au cycle qui suit son arrivée, en sautant les heures creuses', async () => {
    const { pilote, appels } = unPilote({ parCourriel: SECONDE });
    const mesures = await rejouerLaSemaine(arrivees('a', 12, 2, 600), ['a'], pilote);
    expect(mesures).toEqual({
      retards: [3 * MINUTE + SECONDE, 3 * MINUTE + SECONDE, SECONDE],
      cycles: 3,
      cyclesTropLongs: 0,
      dureeDesCycles: 3 * SECONDE,
    });
    expect(appels.filter((appel) => appel.startsWith('trier'))).toHaveLength(3);
  });

  it('relève toutes les boîtes, puis les trie toutes, comme n8n', async () => {
    const { pilote, appels } = unPilote();
    await rejouerLaSemaine([...arrivees('a', 1), ...arrivees('b', 2)], ['a', 'b'], pilote);
    expect(appels).toEqual(['livrer 2 à 5 min', 'relever a', 'relever b', 'trier a', 'trier b']);
  });

  it('écoule une file en plusieurs cycles, et un cycle trop long repousse le suivant', async () => {
    // 30 courriels à 1 min ; 20 par tri ; 20 s chacun : le premier cycle dure 400 s.
    const { pilote } = unPilote({ parCourriel: 20 * SECONDE });
    const mesures = await rejouerLaSemaine(
      arrivees('a', ...Array.from({ length: 30 }, () => 1)),
      ['a'],
      pilote,
    );
    const premier = 5 * MINUTE + 400 * SECONDE - MINUTE;
    // Fin du premier cycle à 11 min 40 : le suivant part à 15 min et dure 200 s.
    const second = 15 * MINUTE + 200 * SECONDE - MINUTE;
    expect(mesures.retards).toEqual([
      ...Array.from({ length: 20 }, () => premier),
      ...Array.from({ length: 10 }, () => second),
    ]);
    expect(mesures).toMatchObject({ cycles: 2, cyclesTropLongs: 1, dureeDesCycles: 600 * SECONDE });
    expect(400 * SECONDE).toBeGreaterThan(INTERVALLE_DU_RELEVE);
  });

  it('garde en file les courriels à retenter, traités à un cycle suivant', async () => {
    let premier = true;
    const { pilote } = unPilote({
      trier: (aTrier) => {
        const compteRendu = premier
          ? { traites: aTrier, aRetenter: 1 }
          : { traites: aTrier, aRetenter: 0 };
        premier = false;
        return compteRendu;
      },
    });
    const mesures = await rejouerLaSemaine(arrivees('a', 0, 0), ['a'], pilote);
    expect(mesures.retards).toEqual([0, 5 * MINUTE]);
    expect(mesures.cycles).toBe(2);
  });

  it('refuse un courriel destiné à une boîte non rejouée', async () => {
    const { pilote } = unPilote();
    await expect(rejouerLaSemaine(arrivees('x', 0), ['a'], pilote)).rejects.toThrow(
      'Boîte non rejouée : x.',
    );
  });

  it('échoue si les files ne se vident pas après la dernière arrivée', async () => {
    const { pilote, appels } = unPilote({ trier: () => ({ traites: 0, aRetenter: 0 }) });
    await expect(rejouerLaSemaine(arrivees('a', 0), ['a'], pilote)).rejects.toThrow(
      `Files non résorbées ${String(CYCLES_DE_VIDANGE)} cycles après la dernière arrivée.`,
    );
    expect(appels.filter((appel) => appel.startsWith('trier'))).toHaveLength(CYCLES_DE_VIDANGE);
  });
});
