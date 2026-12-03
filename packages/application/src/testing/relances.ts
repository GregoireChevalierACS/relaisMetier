import { unCourriel } from '@mailhelper/application/testing';
import type { DevisLu } from '@relaismetier/domain';
import { describe, expect, it } from 'vitest';

import type {
  CleDeRelance,
  DevisEnSuivi,
  EnvoiDeDevis,
  JournalDesRelances,
  MessageDUnClient,
  RelanceFaite,
} from '../ports.js';
import { regrouperLesDevisEnSuivi } from '../devisEnSuivi.js';

const ensemble = (...parties: readonly string[]): string => JSON.stringify(parties);

/** Journal des relances en mémoire, tenu par le même contrat que PostgreSQL. */
export class JournalDesRelancesEnMemoire implements JournalDesRelances {
  private readonly envois = new Map<string, EnvoiDeDevis>();
  private readonly messages = new Map<string, MessageDUnClient>();
  private readonly relances = new Map<string, CleDeRelance & RelanceFaite>();

  inscrireLesEnvois(envois: readonly EnvoiDeDevis[]): Promise<void> {
    for (const envoi of envois) {
      const cle = ensemble(envoi.boite, envoi.idCourriel, envoi.devis.numero);
      if (!this.envois.has(cle)) this.envois.set(cle, envoi);
    }
    return Promise.resolve();
  }

  inscrireLesMessages(messages: readonly MessageDUnClient[]): Promise<void> {
    for (const message of messages) {
      const cle = ensemble(message.boite, message.idCourriel);
      if (!this.messages.has(cle)) this.messages.set(cle, message);
    }
    return Promise.resolve();
  }

  lireLesDevisEnSuivi(boite: string, depuis: number): Promise<readonly DevisEnSuivi[]> {
    const deLaBoite = <T extends { readonly boite: string }>(faits: Iterable<T>): T[] =>
      [...faits].filter((fait) => fait.boite === boite);
    return Promise.resolve(
      regrouperLesDevisEnSuivi(
        deLaBoite(this.envois.values()),
        deLaBoite(this.messages.values()),
        deLaBoite(this.relances.values()),
        depuis,
      ),
    );
  }

  reserverLaRelance(cle: CleDeRelance, faiteLe: number): Promise<boolean> {
    // Synchrone entre deux await : rien ne peut s'intercaler, comme une contrainte d'unicité.
    const clef = ensemble(cle.boite, cle.numero, String(cle.rang));
    if (this.relances.has(clef)) return Promise.resolve(false);
    this.relances.set(clef, { ...cle, faiteLe });
    return Promise.resolve(true);
  }

  libererLaRelance(cle: CleDeRelance): Promise<void> {
    this.relances.delete(ensemble(cle.boite, cle.numero, String(cle.rang)));
    return Promise.resolve();
  }

  /** Les envois et relances inscrits : ce que lit le tableau de bord, comme dans la même base. */
  faits(): {
    readonly envois: readonly EnvoiDeDevis[];
    readonly relances: readonly (CleDeRelance & RelanceFaite)[];
  } {
    return { envois: [...this.envois.values()], relances: [...this.relances.values()] };
  }
}

/** Les champs d'un devis lu, pour les tests. */
export const unDevisLu = (surcharge: Partial<DevisLu> = {}): DevisLu => ({
  numero: 'D-2027-0001',
  date: '2027-02-01',
  validiteEnJours: 90,
  objet: 'Remplacement de chaudière',
  client: 'Mme Claire Girard',
  courrielDuClient: 'claire.girard@exemple.test',
  totalHt: 486_600,
  totalTtc: 513_363,
  resteACharge: 446_363,
  ...surcharge,
});

/** L'envoi d'un devis, pour les tests ; l'identifiant passe par mailHelper, seul à le créer. */
export const unEnvoiDeDevis = ({
  boite = 'devis',
  idCourriel = 'envoi-1',
  envoyeLe = ENVOYE_LE,
  devis = unDevisLu(),
}: {
  readonly boite?: string;
  readonly idCourriel?: string;
  readonly envoyeLe?: number;
  readonly devis?: DevisLu;
} = {}): EnvoiDeDevis => ({
  boite,
  idCourriel: unCourriel({ id: idCourriel }).id,
  envoyeLe,
  devis,
});

/** Le 1er février 2027 à 10 h, heure de Paris. */
const ENVOYE_LE = Date.parse('2027-02-01T09:00:00Z');
const UN_JOUR = 86_400_000;

const unMessage = (surcharge: Partial<MessageDUnClient> = {}): MessageDUnClient => ({
  boite: 'devis',
  idCourriel: 'recu-1',
  de: 'claire.girard@exemple.test',
  recuLe: ENVOYE_LE + UN_JOUR,
  ...surcharge,
});

/** Comportement exigé de tout journal des relances : la doublure comme PostgreSQL. */
export function verifierLeContratDuJournalDesRelances(
  nom: string,
  fabriquer: () => Promise<JournalDesRelances>,
): void {
  describe(`contrat du journal des relances : ${nom}`, () => {
    const cle: CleDeRelance = { boite: 'devis', numero: 'D-2027-0001', rang: 1 };

    it('rend un devis inscrit avec ses champs, sans fait encore', async () => {
      const journal = await fabriquer();
      const envoi = unEnvoiDeDevis();
      await journal.inscrireLesEnvois([envoi]);
      expect(await journal.lireLesDevisEnSuivi('devis', ENVOYE_LE)).toEqual([
        { premierEnvoi: envoi, autresEnvois: [], messagesDuClient: [], relances: [] },
      ]);
    });

    it('n’inscrit qu’une fois le même envoi, et garde le premier envoi d’un devis renvoyé', async () => {
      const journal = await fabriquer();
      const renvoi = unEnvoiDeDevis({ idCourriel: 'envoi-2', envoyeLe: ENVOYE_LE + UN_JOUR });
      const premier = unEnvoiDeDevis();
      await journal.inscrireLesEnvois([renvoi, premier]);
      await journal.inscrireLesEnvois([
        premier,
        unEnvoiDeDevis({ envoyeLe: ENVOYE_LE - UN_JOUR, devis: unDevisLu({ objet: 'Autre' }) }),
      ]);
      expect(await journal.lireLesDevisEnSuivi('devis', 0)).toEqual([
        {
          premierEnvoi: premier,
          autresEnvois: [renvoi.envoyeLe],
          messagesDuClient: [],
          relances: [],
        },
      ]);
    });

    it('distingue deux devis joints au même message', async () => {
      const journal = await fabriquer();
      const second = unEnvoiDeDevis({ devis: unDevisLu({ numero: 'D-2027-0002' }) });
      await journal.inscrireLesEnvois([unEnvoiDeDevis(), second]);
      const numeros = (await journal.lireLesDevisEnSuivi('devis', 0)).map(
        ({ premierEnvoi }) => premierEnvoi.devis.numero,
      );
      expect(numeros).toEqual(['D-2027-0001', 'D-2027-0002']);
    });

    it('ne rend que les devis de la boîte envoyés pour la première fois depuis la date donnée', async () => {
      const journal = await fabriquer();
      const ancien = unEnvoiDeDevis({ devis: unDevisLu({ numero: 'D-2026-0099' }) });
      const recent = unEnvoiDeDevis({
        idCourriel: 'envoi-2',
        envoyeLe: ENVOYE_LE + UN_JOUR,
        devis: unDevisLu({ numero: 'D-2027-0002' }),
      });
      await journal.inscrireLesEnvois([
        recent,
        ancien,
        unEnvoiDeDevis({ boite: 'accueil', envoyeLe: ENVOYE_LE + UN_JOUR }),
        // Renvoyé récemment, mais envoyé d'abord avant la date : plus suivi.
        unEnvoiDeDevis({
          idCourriel: 'envoi-3',
          envoyeLe: ENVOYE_LE + 2 * UN_JOUR,
          devis: unDevisLu({ numero: 'D-2026-0099' }),
        }),
      ]);
      const suivis = await journal.lireLesDevisEnSuivi('devis', ENVOYE_LE + 1);
      expect(suivis.map(({ premierEnvoi }) => premierEnvoi)).toEqual([recent]);
    });

    it('rattache à un devis les messages de son client, dans la même boîte seulement', async () => {
      const journal = await fabriquer();
      await journal.inscrireLesEnvois([
        unEnvoiDeDevis({ devis: unDevisLu({ courrielDuClient: 'Claire.Girard@Exemple.test' }) }),
      ]);
      const second = unMessage({ idCourriel: 'recu-2', recuLe: ENVOYE_LE + 2 * UN_JOUR });
      await journal.inscrireLesMessages([second, unMessage()]);
      await journal.inscrireLesMessages([
        unMessage({ recuLe: ENVOYE_LE + 9 * UN_JOUR }),
        unMessage({ boite: 'accueil', idCourriel: 'recu-3' }),
        unMessage({ idCourriel: 'recu-4', de: 'autre@exemple.test' }),
      ]);
      const [suivi] = await journal.lireLesDevisEnSuivi('devis', 0);
      expect(suivi?.messagesDuClient).toEqual([ENVOYE_LE + UN_JOUR, ENVOYE_LE + 2 * UN_JOUR]);
    });

    it('réserve une relance une seule fois, et la rend avec les faits du devis', async () => {
      const journal = await fabriquer();
      await journal.inscrireLesEnvois([unEnvoiDeDevis()]);
      const faiteLe = ENVOYE_LE + 3 * UN_JOUR;
      expect(await journal.reserverLaRelance({ ...cle, rang: 2 }, faiteLe + UN_JOUR)).toBe(true);
      expect(await journal.reserverLaRelance(cle, faiteLe)).toBe(true);
      expect(await journal.reserverLaRelance(cle, faiteLe + UN_JOUR)).toBe(false);
      const [suivi] = await journal.lireLesDevisEnSuivi('devis', 0);
      expect(suivi?.relances).toEqual([
        { rang: 1, faiteLe },
        { rang: 2, faiteLe: faiteLe + UN_JOUR },
      ]);
    });

    it('distingue les relances par boîte, par devis et par rang', async () => {
      const journal = await fabriquer();
      await journal.reserverLaRelance(cle, ENVOYE_LE);
      expect(await journal.reserverLaRelance({ ...cle, boite: 'accueil' }, ENVOYE_LE)).toBe(true);
      expect(await journal.reserverLaRelance({ ...cle, numero: 'D-2027-0002' }, ENVOYE_LE)).toBe(
        true,
      );
      expect(await journal.reserverLaRelance({ ...cle, rang: 3 }, ENVOYE_LE)).toBe(true);
    });

    it('ne donne une relance qu’à une seule de plusieurs réservations simultanées', async () => {
      const journal = await fabriquer();
      const reponses = await Promise.all(
        Array.from({ length: 5 }, () => journal.reserverLaRelance(cle, ENVOYE_LE)),
      );
      expect(reponses.filter(Boolean)).toHaveLength(1);
    });

    it('libère une relance pour qu’elle soit retentée, sans toucher aux autres', async () => {
      const journal = await fabriquer();
      await journal.inscrireLesEnvois([unEnvoiDeDevis()]);
      await journal.reserverLaRelance(cle, ENVOYE_LE);
      await journal.reserverLaRelance({ ...cle, numero: 'D-2027-0002' }, ENVOYE_LE);
      await journal.libererLaRelance(cle);
      expect((await journal.lireLesDevisEnSuivi('devis', 0))[0]?.relances).toEqual([]);
      expect(await journal.reserverLaRelance(cle, ENVOYE_LE)).toBe(true);
      expect(await journal.reserverLaRelance({ ...cle, numero: 'D-2027-0002' }, ENVOYE_LE)).toBe(
        false,
      );
    });
  });
}
