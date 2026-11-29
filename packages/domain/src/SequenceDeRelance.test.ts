import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ajouterJours, estOuvre, jourDans, type Calendrier } from './Calendrier.js';
import {
  ECART_MINIMAL_EN_JOURS,
  envoiPossible,
  HEURES_D_ENVOI,
  relanceDue,
  RELANCES,
  sequenceDeRelance,
  type FaitDeRelance,
  type RangDeRelance,
  type SequenceDeRelance,
} from './SequenceDeRelance.js';

const PARIS: Calendrier = { fuseau: 'Europe/Paris', absences: [] };
const UN_JOUR = 86_400_000;

const a = (instant: string): number => Date.parse(instant);
const envoye = (instant: string): FaitDeRelance => ({ kind: 'devis-envoye', instant: a(instant) });
const reponse = (instant: string): FaitDeRelance => ({
  kind: 'reponse-du-client',
  instant: a(instant),
});
const relance = (rang: RangDeRelance, instant: string): FaitDeRelance => ({
  kind: 'relance-faite',
  rang,
  instant: a(instant),
});
const prochaine = (rang: RangDeRelance, le: string): SequenceDeRelance => ({
  kind: 'en-cours',
  prochaine: { rang, le },
});

// Le mardi 9 février 2027 à 10 h, heure de Paris.
const MARDI = '2027-02-09T09:00:00Z';

describe('sequenceDeRelance', () => {
  it('n’existe pas sans devis envoyé', () => {
    expect(sequenceDeRelance([], PARIS)).toEqual({ kind: 'sans-envoi' });
    expect(sequenceDeRelance([reponse(MARDI)], PARIS)).toEqual({ kind: 'sans-envoi' });
  });

  it('prévoit les relances à J+3, J+10 et J+21, puis s’arrête', () => {
    expect(RELANCES.map(({ apresJours }) => apresJours)).toEqual([3, 10, 21]);
    const faits = [envoye(MARDI)];
    expect(sequenceDeRelance(faits, PARIS)).toEqual(prochaine(1, '2027-02-12'));
    faits.push(relance(1, '2027-02-12T09:00:00Z'));
    expect(sequenceDeRelance(faits, PARIS)).toEqual(prochaine(2, '2027-02-19'));
    faits.push(relance(2, '2027-02-19T09:00:00Z'));
    expect(sequenceDeRelance(faits, PARIS)).toEqual(prochaine(3, '2027-03-02'));
    faits.push(relance(3, '2027-03-02T09:00:00Z'));
    expect(sequenceDeRelance(faits, PARIS)).toEqual({
      kind: 'terminee',
      raison: 'relances-epuisees',
    });
  });

  it('compte les jours dans le fuseau de l’entreprise', () => {
    // 23 h 30 UTC le mardi : mercredi à Paris, donc J+3 un samedi, reporté au lundi.
    expect(sequenceDeRelance([envoye('2027-02-09T23:30:00Z')], PARIS)).toEqual(
      prochaine(1, '2027-02-15'),
    );
  });

  it('reporte au lundi une relance qui tombe un week-end', () => {
    expect(sequenceDeRelance([envoye('2027-02-10T09:00:00Z')], PARIS)).toEqual(
      prochaine(1, '2027-02-15'),
    );
  });

  it('reporte au lendemain une relance qui tombe un jour férié', () => {
    // Envoyé le lundi 3 mai 2027 : J+3 est l'Ascension.
    expect(sequenceDeRelance([envoye('2027-05-03T08:00:00Z')], PARIS)).toEqual(
      prochaine(1, '2027-05-07'),
    );
  });

  it('reporte après une absence déclarée, puis respecte l’écart avec la relance suivante', () => {
    const conges: Calendrier = { ...PARIS, absences: [{ du: '2027-02-15', au: '2027-02-26' }] };
    const faits = [envoye(MARDI), relance(1, '2027-02-12T09:00:00Z')];
    // J+10 tombe pendant l'absence : premier jour ouvré après, le lundi 1er mars.
    expect(sequenceDeRelance(faits, conges)).toEqual(prochaine(2, '2027-03-01'));
    // J+21 (le 2 mars) serait le lendemain : la troisième attend l'écart minimal.
    expect(ECART_MINIMAL_EN_JOURS).toBe(3);
    faits.push(relance(2, '2027-03-01T09:00:00Z'));
    expect(sequenceDeRelance(faits, conges)).toEqual(prochaine(3, '2027-03-04'));
  });

  it('reprend les relances en retard une à une, sans en sauter', () => {
    // Le service a été arrêté jusqu'au 25 février : la première relance est toujours due.
    const faits = [envoye(MARDI)];
    expect(relanceDue(sequenceDeRelance(faits, PARIS), '2027-02-25')).toBe(1);
    faits.push(relance(1, '2027-02-25T09:00:00Z'));
    // J+10 est passé, mais pas l'écart minimal : le dimanche 28, donc le lundi 1er mars.
    expect(sequenceDeRelance(faits, PARIS)).toEqual(prochaine(2, '2027-03-01'));
  });

  it('compte l’écart depuis la relance la plus récente, quel que soit l’ordre des faits', () => {
    const faits = [
      relance(2, '2027-03-01T09:00:00Z'),
      relance(1, '2027-02-12T09:00:00Z'),
      envoye(MARDI),
    ];
    expect(sequenceDeRelance(faits, PARIS)).toEqual(prochaine(3, '2027-03-04'));
  });

  it('part du premier envoi d’un devis envoyé deux fois', () => {
    const premier = envoye(MARDI);
    const second = envoye('2027-02-16T09:00:00Z');
    expect(sequenceDeRelance([second, premier], PARIS)).toEqual(prochaine(1, '2027-02-12'));
    expect(sequenceDeRelance([premier, second], PARIS)).toEqual(prochaine(1, '2027-02-12'));
  });

  it('s’arrête à la première réponse du client, même avant toute relance', () => {
    expect(sequenceDeRelance([envoye(MARDI), reponse('2027-02-09T09:00:00.001Z')], PARIS)).toEqual({
      kind: 'terminee',
      raison: 'reponse-du-client',
    });
  });

  it('s’arrête à une réponse reçue après les trois relances', () => {
    const faits = [
      envoye(MARDI),
      relance(1, '2027-02-12T09:00:00Z'),
      relance(2, '2027-02-19T09:00:00Z'),
      relance(3, '2027-03-02T09:00:00Z'),
      reponse('2027-03-03T09:00:00Z'),
    ];
    expect(sequenceDeRelance(faits, PARIS)).toEqual({
      kind: 'terminee',
      raison: 'reponse-du-client',
    });
  });

  it.each([
    ['avant l’envoi', '2027-02-08T15:00:00Z'],
    ['au même instant que l’envoi', MARDI],
  ])('ignore un message du client %s', (_cas, instant) => {
    expect(sequenceDeRelance([reponse(instant), envoye(MARDI)], PARIS)).toEqual(
      prochaine(1, '2027-02-12'),
    );
  });
});

describe('relanceDue', () => {
  const enCours = prochaine(2, '2027-02-19');

  it.each([
    ['la veille', '2027-02-18', null],
    ['le jour prévu', '2027-02-19', 2],
    ['après le jour prévu', '2027-02-25', 2],
  ])('%s : %s', (_cas, jour, attendu) => {
    expect(relanceDue(enCours, jour)).toBe(attendu);
  });

  it.each<SequenceDeRelance>([
    { kind: 'sans-envoi' },
    { kind: 'terminee', raison: 'reponse-du-client' },
    { kind: 'terminee', raison: 'relances-epuisees' },
  ])('ne demande rien pour une séquence %j', (sequence) => {
    expect(relanceDue(sequence, '2030-01-01')).toBeNull();
  });
});

describe('envoiPossible', () => {
  const conges: Calendrier = { ...PARIS, absences: [{ du: '2027-02-15', au: '2027-02-19' }] };

  it.each([
    ['à 8 h 59, un mardi', '2027-02-09T07:59:59Z', PARIS, false],
    ['à 9 h, un mardi', '2027-02-09T08:00:00Z', PARIS, true],
    ['à 17 h 59, un mardi', '2027-02-09T16:59:59Z', PARIS, true],
    ['à 18 h, un mardi', '2027-02-09T17:00:00Z', PARIS, false],
    ['à 10 h, un samedi', '2027-02-13T09:00:00Z', PARIS, false],
    ['à 10 h, l’Ascension', '2027-05-06T08:00:00Z', PARIS, false],
    ['à 10 h, pendant une absence', '2027-02-16T09:00:00Z', conges, false],
  ])('%s : %s', (_cas, instant, calendrier, attendu) => {
    expect(HEURES_D_ENVOI).toEqual({ de: 9, a: 18 });
    expect(envoiPossible(Date.parse(instant), calendrier)).toBe(attendu);
  });
});

// --- Propriétés -----------------------------------------------------------------------------

/** Un instant d'envoi entre 2026 et 2029. */
const unEnvoi = fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2029, 11, 31) });

const desAbsences = (envoi: number) =>
  fc.array(
    fc
      .record({ debut: fc.integer({ min: -5, max: 40 }), duree: fc.integer({ min: 0, max: 10 }) })
      .map(({ debut, duree }) => {
        const du = ajouterJours(jourDans(PARIS.fuseau, envoi), debut);
        return { du, au: ajouterJours(du, duree) };
      }),
    { maxLength: 3 },
  );

const unFait = (envoi: number): fc.Arbitrary<FaitDeRelance> => {
  const instant = fc.integer({ min: envoi - 5 * UN_JOUR, max: envoi + 40 * UN_JOUR });
  return fc.oneof(
    instant.map((i): FaitDeRelance => ({ kind: 'devis-envoye', instant: i })),
    instant.map((i): FaitDeRelance => ({ kind: 'reponse-du-client', instant: i })),
    fc
      .record({ rang: fc.constantFrom<RangDeRelance>(1, 2, 3), instant })
      .map(({ rang, instant: i }): FaitDeRelance => ({ kind: 'relance-faite', rang, instant: i })),
  );
};

/** Un historique quelconque d'un devis, dans l'ordre où il a été relevé, et un calendrier. */
const unHistorique = unEnvoi.chain((envoi) =>
  fc.record({
    faits: fc
      .array(unFait(envoi), { maxLength: 8 })
      .map((autres): FaitDeRelance[] => [{ kind: 'devis-envoye', instant: envoi }, ...autres]),
    calendrier: desAbsences(envoi).map((absences): Calendrier => ({ ...PARIS, absences })),
  }),
);

/** Une simulation relève trois mois jour par jour : moins de tirages que les autres propriétés. */
const SIMULATIONS = { numRuns: 50 };

interface RelanceSimulee {
  readonly rang: RangDeRelance;
  readonly jour: string;
  readonly instant: number;
}

/**
 * Le service relevé chaque jour à la même heure pendant trois mois : chaque relance due est faite
 * aussitôt. Seuls les faits déjà survenus sont connus au moment du relevé.
 */
function simuler(envoi: number, calendrier: Calendrier, reponseLe: number | null = null) {
  const faits: FaitDeRelance[] = [{ kind: 'devis-envoye', instant: envoi }];
  if (reponseLe !== null) faits.push({ kind: 'reponse-du-client', instant: reponseLe });
  const relances: RelanceSimulee[] = [];
  for (let jour = 0; jour < 90; jour += 1) {
    const instant = envoi + jour * UN_JOUR;
    const connus = faits.filter((fait) => fait.instant <= instant);
    const aujourdhui = jourDans(calendrier.fuseau, instant);
    const rang = relanceDue(sequenceDeRelance(connus, calendrier), aujourdhui);
    if (rang !== null) {
      faits.push({ kind: 'relance-faite', rang, instant });
      relances.push({ rang, jour: aujourdhui, instant });
    }
  }
  return relances;
}

describe('sequenceDeRelance : propriétés', () => {
  it('donne la même séquence quel que soit l’ordre d’arrivée des faits, même répétés', () => {
    fc.assert(
      fc.property(
        unHistorique.chain(({ faits, calendrier }) =>
          fc.record({
            faits: fc.constant(faits),
            calendrier: fc.constant(calendrier),
            autreOrdre: fc.shuffledSubarray([...faits, ...faits.slice(0, 3)], {
              minLength: faits.length + Math.min(faits.length, 3),
            }),
          }),
        ),
        ({ faits, calendrier, autreOrdre }) => {
          expect(sequenceDeRelance(autreOrdre, calendrier)).toEqual(
            sequenceDeRelance(faits, calendrier),
          );
        },
      ),
    );
  });

  it('s’arrête toujours dès qu’une réponse du client suit l’envoi', () => {
    fc.assert(
      fc.property(
        unHistorique,
        fc.integer({ min: 1, max: 60 * UN_JOUR }),
        ({ faits, calendrier }, apres) => {
          const envoi = Math.min(
            ...faits.flatMap((fait) => (fait.kind === 'devis-envoye' ? [fait.instant] : [])),
          );
          const avecReponse: FaitDeRelance[] = [
            ...faits,
            { kind: 'reponse-du-client', instant: envoi + apres },
          ];
          expect(sequenceDeRelance(avecReponse, calendrier)).toEqual({
            kind: 'terminee',
            raison: 'reponse-du-client',
          });
        },
      ),
    );
  });

  it('sans réponse, fait les trois relances, chacune un jour ouvré, à son échéance au plus tôt', () => {
    fc.assert(
      fc.property(
        unEnvoi.chain((envoi) => fc.tuple(fc.constant(envoi), desAbsences(envoi))),
        ([envoi, absences]) => {
          const calendrier: Calendrier = { ...PARIS, absences };
          const relances = simuler(envoi, calendrier);
          const jourDEnvoi = jourDans(calendrier.fuseau, envoi);

          expect(relances.map(({ rang }) => rang)).toEqual([1, 2, 3]);
          relances.forEach(({ jour }, index) => {
            expect(estOuvre(jour, calendrier)).toBe(true);
            expect(jour >= ajouterJours(jourDEnvoi, RELANCES[index]?.apresJours ?? 0)).toBe(true);
            const precedente = relances[index - 1];
            if (precedente !== undefined) {
              expect(jour >= ajouterJours(precedente.jour, ECART_MINIMAL_EN_JOURS)).toBe(true);
            }
          });
        },
      ),
      SIMULATIONS,
    );
  });

  it('fait les relances dues avant la réponse du client, et aucune après', () => {
    fc.assert(
      fc.property(unEnvoi, fc.integer({ min: 1, max: 40 * UN_JOUR }), (envoi, apres) => {
        const reponseLe = envoi + apres;
        expect(simuler(envoi, PARIS, reponseLe)).toEqual(
          simuler(envoi, PARIS).filter(({ instant }) => instant < reponseLe),
        );
      }),
      SIMULATIONS,
    );
  });
});

describe('une semaine type', () => {
  it('relance un devis envoyé le mardi 9 février 2027 à J+3, J+10 et J+21', () => {
    expect(simuler(a(MARDI), PARIS).map(({ rang, jour }) => ({ rang, jour }))).toEqual([
      { rang: 1, jour: '2027-02-12' },
      { rang: 2, jour: '2027-02-19' },
      { rang: 3, jour: '2027-03-02' },
    ]);
  });

  it('ne relance plus le client qui a répondu le lendemain de la première relance', () => {
    expect(simuler(a(MARDI), PARIS, a('2027-02-13T08:00:00Z'))).toEqual([
      { rang: 1, jour: '2027-02-12', instant: a('2027-02-12T09:00:00Z') },
    ]);
  });
});
