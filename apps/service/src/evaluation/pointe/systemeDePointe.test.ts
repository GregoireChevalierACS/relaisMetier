import { describe, expect, it } from 'vitest';

import { USAGE_NUL } from '../cout.js';
import {
  coutDeLUsage,
  creerLeProtocole,
  DEFINITION_DE_LA_POINTE,
  lireLesValeurs,
  resultatDeLaPointe,
  RETARD_ADMISSIBLE,
} from './systemeDePointe.js';

const MINUTE = 60_000;
const SANS_DUREE = { tri: [], redaction: [] };
const VALEURS = {
  volume: 3,
  partARediger: 0.6,
  parallelisme: 2,
  latenceDeTri: 1.5,
  latenceDeRedaction: 8,
};

describe('système de pointe', () => {
  it('annonce les valeurs par défaut de la phase 8 : une pointe triple', () => {
    const defauts = Object.fromEntries(
      DEFINITION_DE_LA_POINTE.parametres.map(({ nom, defaut }) => [nom, defaut]),
    );
    expect(defauts).toEqual(VALEURS);
    expect(lireLesValeurs(defauts)).toEqual(VALEURS);
  });

  it.each([
    { ...VALEURS, volume: 0 },
    { ...VALEURS, partARediger: 2 },
    { ...VALEURS, parallelisme: 1.5 },
    { ...VALEURS, latenceDeTri: -1 },
    { ...VALEURS, latenceDeRedaction: 'vite' },
  ])('refuse les valeurs %j', (valeurs) => {
    expect(() => lireLesValeurs(valeurs)).toThrow();
  });

  it("chiffre l'usage de chaque modèle, et refuse un modèle sans prix", () => {
    const million = { ...USAGE_NUL, input_tokens: 1_000_000 };
    expect(
      coutDeLUsage(
        new Map([
          ['claude-haiku-5-5', million],
          ['claude-sonnet-5-5', million],
        ]),
      ),
    ).toBeCloseTo(2.1);
    expect(coutDeLUsage(new Map())).toBe(0);
    expect(() => coutDeLUsage(new Map([['inconnu', million]]))).toThrow(
      'Prix inconnu pour le modèle inconnu.',
    );
  });

  it('mesure les retards en minutes, et la tenue au seuil de 15 minutes', () => {
    const mesures = { cycles: 3, cyclesTropLongs: 1, dureeDesCycles: 90 * 1_000 };
    expect(
      resultatDeLaPointe(
        { ...mesures, retards: [3 * MINUTE, RETARD_ADMISSIBLE] },
        { cout: 1.25, appels: 7, durees: { tri: [1_000, 2_000], redaction: [9_000] } },
      ),
    ).toEqual({
      retardMaximal: 15,
      retardMoyen: 9,
      tenue: 'tenue',
      cout: 1.25,
      appels: 7,
      cyclesTropLongs: 1,
      dureeReelle: 1.5,
      latenceDuTri: 1.5,
      latenceDeLaRedaction: 9,
    });
    expect(
      resultatDeLaPointe(
        { ...mesures, retards: [RETARD_ADMISSIBLE + 1] },
        { cout: 0, appels: 0, durees: SANS_DUREE },
      )['tenue'],
    ).toBe('retard');
    expect(
      resultatDeLaPointe({ ...mesures, retards: [] }, { cout: 0, appels: 0, durees: SANS_DUREE }),
    ).toMatchObject({
      retardMaximal: 0,
      retardMoyen: 0,
      tenue: 'tenue',
      latenceDuTri: 0,
      latenceDeLaRedaction: 0,
    });
  });
});

describe('protocole de batchTester', () => {
  function unProtocole(simuler: (valeurs: unknown, graine: number) => Promise<unknown>) {
    const lignes: string[] = [];
    const protocole = creerLeProtocole(simuler, (ligne) => lignes.push(ligne));
    const messages = () => lignes.map((ligne): unknown => JSON.parse(ligne));
    return { protocole, lignes, messages };
  }

  it('annonce la définition sur une ligne', () => {
    const { protocole, lignes, messages } = unProtocole(() => Promise.resolve({}));
    protocole.annoncer();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]?.endsWith('\n')).toBe(true);
    expect(messages()).toEqual([{ definition: DEFINITION_DE_LA_POINTE }]);
  });

  it('répond à chaque demande, une itération après l’autre, dans l’ordre reçu', async () => {
    const debuts: number[] = [];
    let enCours = 0;
    const { protocole, messages } = unProtocole(async (_, graine) => {
      enCours += 1;
      debuts.push(enCours);
      await new Promise((resolve) => setTimeout(resolve, graine === 1 ? 20 : 0));
      enCours -= 1;
      return { graine };
    });
    await Promise.all([
      protocole.recevoir('{"id":1,"valeurs":{},"graine":1}'),
      protocole.recevoir('{"id":2,"valeurs":{},"graine":2}'),
    ]);
    expect(debuts).toEqual([1, 1]);
    expect(messages()).toEqual([
      { id: 1, resultat: { graine: 1 } },
      { id: 2, resultat: { graine: 2 } },
    ]);
  });

  it("transmet l'échec d'une itération, puis continue", async () => {
    const { protocole, messages } = unProtocole((_, graine) =>
      graine === 1
        ? Promise.reject(new Error('pile arrêtée'))
        : graine === 2
          ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- un rejet qui n'est pas une Error doit aussi être rapporté
            Promise.reject('texte brut')
          : Promise.resolve({ ok: true }),
    );
    await protocole.recevoir('{"id":1,"valeurs":{},"graine":1}');
    await protocole.recevoir('{"id":2,"valeurs":{},"graine":2}');
    await protocole.recevoir('{"id":3,"valeurs":{},"graine":3}');
    expect(messages()).toEqual([
      { id: 1, erreur: 'pile arrêtée' },
      { id: 2, erreur: 'texte brut' },
      { id: 3, resultat: { ok: true } },
    ]);
  });

  it("ignore une ligne qui n'est pas une demande", async () => {
    const { protocole, lignes } = unProtocole(() => Promise.resolve({}));
    await protocole.recevoir('bonjour');
    await protocole.recevoir('{"id":"x"}');
    expect(lignes).toEqual([]);
  });
});
