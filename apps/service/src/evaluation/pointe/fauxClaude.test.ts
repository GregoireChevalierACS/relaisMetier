import { createServer, type IncomingHttpHeaders } from 'node:http';
import { text } from 'node:stream/consumers';

import { unCourriel } from '@mailhelper/application/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  creerLeRedacteurClaude,
  creerLeTrieurClaude,
  type ParametresDuModele,
  type ReponseDuModele,
} from '../../llm/modelesClaude.js';
import {
  DUREE_DU_CACHE,
  demarrerUnFauxClaude,
  jetons,
  JETONS_MINIMAUX_EN_CACHE,
  type FauxClaude,
} from './fauxClaude.js';

const LATENCES = { tri: 1_000, redaction: 8_000 };

/** Ce que les adapters du service lisent d'une réponse de l'API. */
const schemaDeLaReponse = z.object({
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string() })),
});

const ouverts: FauxClaude[] = [];
afterEach(async () => {
  await Promise.all(ouverts.splice(0).map((faux) => faux.fermer()));
});

/** Un faux Claude sans attente réelle, dont on lit les attentes demandées et l'horloge. */
async function unFauxClaude() {
  const attentes: number[] = [];
  const horloge = { maintenant: 0 };
  const faux = await demarrerUnFauxClaude({
    latences: LATENCES,
    attendre: (millisecondes) => {
      attentes.push(millisecondes);
      return Promise.resolve();
    },
    maintenant: () => horloge.maintenant,
  });
  ouverts.push(faux);
  const adresse = `http://127.0.0.1:${String(faux.port)}`;
  const poster = (corps: string, chemin = '/v1/messages?beta=true') =>
    fetch(`${adresse}${chemin}`, { method: 'POST', body: corps });
  // Les vraies requêtes du service, construites par ses adapters Claude.
  const envoyer = async (parametres: ParametresDuModele): Promise<ReponseDuModele> => {
    const reponse = await poster(JSON.stringify(parametres));
    return schemaDeLaReponse.parse(await reponse.json());
  };
  return { faux, attentes, horloge, adresse, poster, envoyer };
}

const avecReference = (reference: string) =>
  unCourriel({ corps: `Bonjour,\n\nRéf. dossier : ${reference}\n\nMerci` });

describe('faux Claude du banc de pointe', () => {
  it('trie selon la référence du dossier, après la latence du tri', async () => {
    const { envoyer, attentes } = await unFauxClaude();
    const trieur = creerLeTrieurClaude(envoyer, { modele: 'claude-haiku-5-5' });
    expect(await trieur.trier(avecReference('R-0001'))).toMatchObject({ reponseAttendue: true });
    expect(await trieur.trier(avecReference('S-0002'))).toMatchObject({ reponseAttendue: false });
    expect(attentes).toEqual([1_000, 1_000]);
  });

  it('rédige un brouillon, après la latence de la rédaction, réglable entre deux passes', async () => {
    const { faux, envoyer, attentes } = await unFauxClaude();
    const redacteur = creerLeRedacteurClaude(envoyer, {
      modele: 'claude-sonnet-5-5',
      reponsesFrequentes: 'Horaires : du lundi au vendredi.',
    });
    const redaction = await redacteur.rediger(avecReference('R-0003'));
    expect(JSON.stringify(redaction)).toMatch(/^\{"texte":"Bonjour,/u);
    faux.regler({ tri: 10, redaction: 20 });
    await redacteur.rediger(avecReference('R-0004'));
    expect(attentes).toEqual([8_000, 20]);
  });

  it('compte appels et usage par modèle, et les oublie à la remise à zéro', async () => {
    const { faux, envoyer } = await unFauxClaude();
    await creerLeTrieurClaude(envoyer, { modele: 'tri' }).trier(avecReference('R-0001'));
    await creerLeTrieurClaude(envoyer, { modele: 'tri' }).trier(avecReference('R-0002'));
    const { appels, usageParModele, durees } = faux.releve();
    expect(appels).toBe(2);
    expect(durees).toEqual({ tri: [0, 0], redaction: [] });
    const usage = usageParModele.get('tri');
    expect(usage?.input_tokens).toBeGreaterThan(100);
    expect(usage?.output_tokens).toBeGreaterThan(10);
    expect(usage?.cache_creation_input_tokens).toBe(0);
    faux.remettreAZero();
    expect(faux.releve()).toEqual({
      appels: 0,
      usageParModele: new Map(),
      durees: { tri: [], redaction: [] },
    });
  });

  it('met en cache une longue consigne de rédaction, pendant 5 minutes après chaque lecture', async () => {
    const { faux, envoyer, horloge } = await unFauxClaude();
    const redacteur = creerLeRedacteurClaude(envoyer, {
      modele: 'redaction',
      reponsesFrequentes: 'x'.repeat(JETONS_MINIMAUX_EN_CACHE * 4),
    });
    const usage = async () => {
      faux.remettreAZero();
      // La remise à zéro vide aussi le cache : on rejoue la requête précédente pour le remplir.
      await redacteur.rediger(avecReference('R-0001'));
      return faux.releve().usageParModele.get('redaction');
    };
    const premiere = await usage();
    expect(premiere?.cache_creation_input_tokens).toBeGreaterThan(JETONS_MINIMAUX_EN_CACHE);
    expect(premiere?.cache_read_input_tokens).toBe(0);

    await redacteur.rediger(avecReference('R-0002'));
    horloge.maintenant += DUREE_DU_CACHE - 1;
    await redacteur.rediger(avecReference('R-0003'));
    const lues = faux.releve().usageParModele.get('redaction');
    expect(lues?.cache_read_input_tokens).toBe(2 * (premiere?.cache_creation_input_tokens ?? 0));

    horloge.maintenant += DUREE_DU_CACHE;
    await redacteur.rediger(avecReference('R-0004'));
    expect(faux.releve().usageParModele.get('redaction')?.cache_creation_input_tokens).toBe(
      2 * (premiere?.cache_creation_input_tokens ?? 0),
    );
  });

  it('ne met pas en cache une consigne trop courte, ni une consigne sans demande de cache', async () => {
    const { faux, poster } = await unFauxClaude();
    const schemaDeTri = { schema: { properties: { reponseAttendue: { type: 'boolean' } } } };
    const consigne = 'x'.repeat(JETONS_MINIMAUX_EN_CACHE * 4);
    await poster(JSON.stringify({ model: 'm', system: consigne, output_format: schemaDeTri }));
    await poster(
      JSON.stringify({ model: 'm', system: [{ text: consigne }], output_format: schemaDeTri }),
    );
    await poster(JSON.stringify({ model: 'm', output_format: schemaDeTri }));
    const usage = faux.releve().usageParModele.get('m');
    expect(usage?.cache_creation_input_tokens).toBe(0);
    expect(usage?.cache_read_input_tokens).toBe(0);
    expect(usage?.input_tokens).toBeGreaterThan(2 * jetons(consigne));
  });

  it.each([
    ['une autre route', '{}', '/v1/models', 404],
    ['un corps illisible', '{pas du json', undefined, 400],
    [
      'une autre demande (classement)',
      '{"model":"m","output_format":{"nature":{}}}',
      undefined,
      400,
    ],
    ['une requête sans modèle', '{"output_format":{"reponseAttendue":{}}}', undefined, 400],
  ])('refuse %s', async (_, corps, chemin, statut) => {
    const { faux, poster } = await unFauxClaude();
    const reponse = await poster(corps, chemin);
    expect(reponse.status).toBe(statut);
    expect(await reponse.json()).toMatchObject({ type: 'error' });
    expect(faux.releve().appels).toBe(0);
  });

  it('refuse une autre méthode que POST', async () => {
    const { adresse } = await unFauxClaude();
    expect((await fetch(`${adresse}/v1/messages`)).status).toBe(404);
  });

  it('attend vraiment, par défaut', async () => {
    const faux = await demarrerUnFauxClaude({ latences: { tri: 30, redaction: 30 } });
    ouverts.push(faux);
    const debut = performance.now();
    await fetch(`http://127.0.0.1:${String(faux.port)}/v1/messages`, {
      method: 'POST',
      body: '{"model":"m","output_format":{"reponseAttendue":{}}}',
    });
    expect(performance.now() - debut).toBeGreaterThanOrEqual(25);
  });

  it('estime les jetons à raison de 3,5 caractères par jeton', () => {
    expect(jetons('')).toBe(0);
    expect(jetons('abcdefg')).toBe(2);
    expect(jetons('abcdefgh')).toBe(3);
  });
});

describe('faux Claude en relais vers la vraie API', () => {
  interface RecueEnAmont {
    readonly url: string;
    readonly enTetes: IncomingHttpHeaders;
    readonly corps: string;
  }

  /** Une « vraie API » locale : elle note chaque requête et répond ce qu'on lui dit. */
  async function uneApi(
    reponse: { statut: number; corps: string },
    horloge: { maintenant: number },
  ) {
    const recues: RecueEnAmont[] = [];
    const serveur = createServer((requete, sortie) => {
      void text(requete).then((corps) => {
        recues.push({ url: String(requete.url), enTetes: requete.headers, corps });
        // La réponse de l'API prend 900 ms.
        horloge.maintenant += 900;
        sortie.writeHead(reponse.statut, { 'content-type': 'application/json' });
        sortie.end(reponse.corps);
      });
    });
    await new Promise<void>((resolve) => serveur.listen(0, '127.0.0.1', resolve));
    const { port } = z.object({ port: z.number() }).parse(serveur.address());
    const fermer = () =>
      new Promise<void>((resolve) => {
        serveur.closeAllConnections();
        serveur.close(() => {
          resolve();
        });
      });
    return { url: `http://127.0.0.1:${String(port)}`, recues, fermer };
  }

  async function unRelais(reponse: { statut: number; corps: string }) {
    const horloge = { maintenant: 0 };
    const api = await uneApi(reponse, horloge);
    const attentes: number[] = [];
    const faux = await demarrerUnFauxClaude({
      latences: LATENCES,
      attendre: (millisecondes) => {
        attentes.push(millisecondes);
        return Promise.resolve();
      },
      maintenant: () => horloge.maintenant,
      relais: { url: api.url, cleDApi: 'sk-ant-vraie' },
    });
    ouverts.push({
      ...faux,
      fermer: () => Promise.all([faux.fermer(), api.fermer()]).then(() => undefined),
    });
    const poster = (corps: string, enTetes: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${String(faux.port)}/v1/messages?beta=true`, {
        method: 'POST',
        headers: { 'x-api-key': 'cle-factice', ...enTetes },
        body: corps,
      });
    return { faux, api, poster, attentes };
  }

  const TRI = JSON.stringify({ model: 'claude-haiku-5-5', output_format: { reponseAttendue: {} } });
  const REPONSE_DE_L_API = JSON.stringify({
    id: 'msg_1',
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text: '{"reponseAttendue":false,"motif":"Remerciements."}' }],
    stop_reason: 'end_turn',
    // Champs du cache à null ou absents : comptés zéro.
    usage: { input_tokens: 812, output_tokens: 37, cache_read_input_tokens: null },
  });

  it("transmet la requête avec la vraie clé, rend la réponse de l'API, et relève usage et latence", async () => {
    const { faux, api, poster, attentes } = await unRelais({
      statut: 200,
      corps: REPONSE_DE_L_API,
    });
    const reponse = await poster(TRI, {
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'structured-outputs-2025-11-13',
    });
    expect(reponse.status).toBe(200);
    expect(await reponse.text()).toBe(REPONSE_DE_L_API);
    expect(api.recues).toHaveLength(1);
    const [recue] = api.recues;
    expect(recue?.url).toBe('/v1/messages?beta=true');
    expect(recue?.corps).toBe(TRI);
    expect(recue?.enTetes).toMatchObject({
      'x-api-key': 'sk-ant-vraie',
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'structured-outputs-2025-11-13',
    });
    expect(faux.releve()).toEqual({
      appels: 1,
      usageParModele: new Map([
        [
          'claude-haiku-5-5',
          {
            input_tokens: 812,
            output_tokens: 37,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        ],
      ]),
      durees: { tri: [900], redaction: [] },
    });
    // Le relais n'ajoute aucune latence simulée.
    expect(attentes).toEqual([]);
  });

  it("ne transmet que les en-têtes de l'API présents", async () => {
    const { api, poster } = await unRelais({ statut: 200, corps: REPONSE_DE_L_API });
    await poster(TRI);
    const [recue] = api.recues;
    expect(recue?.enTetes['x-api-key']).toBe('sk-ant-vraie');
    expect(recue?.enTetes).not.toHaveProperty('anthropic-version');
    expect(recue?.enTetes).not.toHaveProperty('anthropic-beta');
  });

  it.each([
    ['une erreur de l’API', 529, '{"type":"error","error":{"type":"overloaded_error"}}'],
    ['une réponse illisible', 200, 'pas du json'],
    ['une réponse sans usage', 200, '{"model":"m"}'],
  ])('rend %s telle quelle, sans la compter', async (_, statut, corps) => {
    const { faux, poster } = await unRelais({ statut, corps });
    const reponse = await poster(TRI);
    expect(reponse.status).toBe(statut);
    expect(await reponse.text()).toBe(corps);
    expect(faux.releve().appels).toBe(0);
  });

  it("refuse sur place ce qui n'est ni un tri ni une rédaction, sans rien transmettre", async () => {
    const { api, poster } = await unRelais({ statut: 200, corps: REPONSE_DE_L_API });
    expect((await poster('{"model":"m","output_format":{"nature":{}}}')).status).toBe(400);
    expect(api.recues).toEqual([]);
  });
});
