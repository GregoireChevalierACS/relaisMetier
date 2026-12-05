import { describe, expect, it } from 'vitest';

import { BOITES } from './entreprise.js';
import {
  COURRIELS_PAR_SEMAINE,
  genererUneSemaineDePointe,
  MARQUE_A_REDIGER,
  versEmlDePointe,
  type ArriveeDePointe,
} from './pointe.js';

const JOUR = 24 * 3_600_000;
const POINTE = { volume: 3, partARediger: 0.6 };

describe('semaine de pointe', () => {
  const semaine = genererUneSemaineDePointe(7, POINTE);

  it('compte le volume demandé, en courriels de la semaine ordinaire', () => {
    expect(semaine).toHaveLength(3 * COURRIELS_PAR_SEMAINE);
    expect(genererUneSemaineDePointe(7, { volume: 1.5, partARediger: 0.6 })).toHaveLength(75);
  });

  it('redonne la même semaine pour la même graine, une autre pour une autre graine', () => {
    expect(genererUneSemaineDePointe(7, POINTE)).toEqual(semaine);
    expect(genererUneSemaineDePointe(8, POINTE)).not.toEqual(semaine);
  });

  it("range les courriels par ordre d'arrivée, numérotés, sur la semaine, entre 7 h et 20 h", () => {
    expect(semaine.map(({ numero }) => numero)).toEqual(semaine.map((_, index) => index + 1));
    for (const [index, { arriveLe }] of semaine.entries()) {
      expect(arriveLe).toBeGreaterThanOrEqual(semaine[index - 1]?.arriveLe ?? 0);
      expect(arriveLe).toBeLessThan(7 * JOUR);
      const heure = (arriveLe % JOUR) / 3_600_000;
      expect(heure).toBeGreaterThanOrEqual(7);
      expect(heure).toBeLessThan(20);
    }
  });

  it('charge le lundi plus que le samedi', () => {
    const duJour = (jour: number) =>
      semaine.filter(({ arriveLe }) => Math.floor(arriveLe / JOUR) === jour).length;
    expect(duJour(0)).toBeGreaterThan(duJour(5));
  });

  it('respecte à peu près la part à rédiger, et la marque dans le texte', () => {
    const grande = genererUneSemaineDePointe(1, { volume: 10, partARediger: 0.6 });
    const aRediger = grande.filter(({ rediger }) => rediger);
    expect(aRediger.length / grande.length).toBeGreaterThan(0.5);
    expect(aRediger.length / grande.length).toBeLessThan(0.7);
    for (const { rediger, corps } of grande) expect(MARQUE_A_REDIGER.test(corps)).toBe(rediger);
    expect(
      genererUneSemaineDePointe(1, { volume: 1, partARediger: 0 }).some((a) => a.rediger),
    ).toBe(false);
    expect(
      genererUneSemaineDePointe(1, { volume: 1, partARediger: 1 }).every((a) => a.rediger),
    ).toBe(true);
  });

  it('répartit les courriels entre devis@ et accueil@', () => {
    expect(new Set(semaine.map(({ boite }) => boite))).toEqual(new Set(['devis', 'accueil']));
  });

  it.each([
    [{ volume: 0, partARediger: 0.5 }, 'Volume invalide : 0.'],
    [{ volume: Number.NaN, partARediger: 0.5 }, 'Volume invalide : NaN.'],
    [{ volume: 1, partARediger: 1.5 }, 'Part à rédiger invalide : 1.5.'],
    [{ volume: 1, partARediger: -0.1 }, 'Part à rédiger invalide : -0.1.'],
  ])('refuse les réglages %j', (reglages, message) => {
    expect(() => genererUneSemaineDePointe(1, reglages)).toThrow(message);
  });
});

describe('courriel de pointe', () => {
  const arrivee: ArriveeDePointe = {
    numero: 12,
    boite: 'accueil',
    arriveLe: JOUR + 8 * 3_600_000,
    rediger: true,
    de: { nom: 'Léa Martin', adresse: 'lea.martin@exemple.test' },
    objet: 'Entretien annuel de la chaudière',
    corps: 'Bonjour,\n\nRéf. dossier : R-0012',
  };
  const lundi = Date.UTC(2027, 1, 14, 23);

  it('est adressé à sa boîte, daté de son arrivée, identifié par la passe et le numéro', () => {
    const eml = versEmlDePointe(arrivee, { passe: 'abc', lundi }).toString();
    expect(eml).toContain('Message-ID: <pointe-abc-0012@jeu.relaismetier.test>\r\n');
    expect(eml).toContain('Date: Tue, 16 Feb 2027 08:00:00 +0100\r\n');
    expect(eml).toContain(`<${BOITES.accueil}>`);
    expect(eml).toContain('Subject: =?UTF-8?B?');
    expect(eml.endsWith('\r\n\r\nBonjour,\r\n\r\nRéf. dossier : R-0012\r\n')).toBe(true);
  });

  it("change de Message-ID d'une passe à l'autre", () => {
    expect(versEmlDePointe(arrivee, { passe: 'a', lundi }).toString()).not.toBe(
      versEmlDePointe(arrivee, { passe: 'b', lundi }).toString(),
    );
  });
});
