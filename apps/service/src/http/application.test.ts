import {
  BoiteEnMemoire,
  boiteEnPanne,
  DepositaireEnMemoire,
  HorlogeFixe,
  INSTANT_DE_REFERENCE,
  unCourriel,
} from '@mailhelper/application/testing';
import type { BoiteDeReception } from '@mailhelper/application';
import {
  creerLesAlertes,
  creerLesRelances,
  creerLeTri,
  creerLesCasDUsageDesBoites,
  type BoiteGeree,
  type CasDUsageDuTableauDeBord,
  type JournalDesTraitements,
  type Modeles,
} from '@relaismetier/application';
import {
  ClasseurScripte,
  JournalDesAlertesEnMemoire,
  JournalDesRelancesEnMemoire,
  JournalEnMemoire,
  journalEnPanne,
  RedacteurDAccompagnementScripte,
  RedacteurScripte,
  TrieurScripte,
} from '@relaismetier/application/testing';
import { describe, expect, it, vi } from 'vitest';

import { creerLApplication } from './application.js';
import { EN_TETE_DU_SECRET } from './authentification.js';

const SECRET = 'secret-de-test-suffisamment-long-0123';

const COMPTE_RENDU = {
  semaine: { du: '2027-02-22', au: '2027-02-28' },
  envoye: true,
  devisEnvoyes: 2,
  relances: 1,
  devisSignes: 1,
};
const TABLEAU_ENVOYE: CasDUsageDuTableauDeBord = {
  envoyer: () => Promise.resolve({ ok: true, value: COMPTE_RENDU }),
};

const uneBoite = (
  id: string,
  reception: BoiteDeReception = new BoiteEnMemoire([]),
): BoiteGeree => ({
  id,
  adresse: `${id}@atelier-thermique.test`,
  parallelisme: 2,
  reception,
  envoyes: new BoiteEnMemoire([]),
  depositaire: new DepositaireEnMemoire(),
});

/** La même application qu'en production : seules les boîtes, en mémoire, changent. */
function uneApplication(
  signalerUnePanne: (erreur: unknown) => void = vi.fn(),
  journal: JournalDesTraitements = new JournalEnMemoire(),
  modeles: Modeles | null = {
    trieur: new TrieurScripte(),
    redacteur: new RedacteurScripte(),
    redacteurDAccompagnement: new RedacteurDAccompagnementScripte(),
    classeur: new ClasseurScripte(),
  },
  tableauDeBord: CasDUsageDuTableauDeBord = TABLEAU_ENVOYE,
) {
  const gerees = [
    uneBoite('devis', new BoiteEnMemoire([unCourriel({ recuLe: INSTANT_DE_REFERENCE })])),
    uneBoite('accueil', boiteEnPanne()),
  ];
  const horloge = new HorlogeFixe();
  const boites = creerLesCasDUsageDesBoites({ boites: gerees, journal, horloge, signalerUnePanne });
  const tri = creerLeTri({ boites: gerees, journal, horloge, modeles, signalerUnePanne });
  const alertes = creerLesAlertes({
    journal: new JournalDesAlertesEnMemoire(),
    horloge,
    a: 'admin@exemple.test',
    de: 'alertes@exemple.test',
  });
  const relances = creerLesRelances({
    boites: gerees,
    journal: new JournalDesRelancesEnMemoire(),
    horloge,
    calendrier: { fuseau: 'Europe/Paris', absences: [] },
    signalerUnePanne,
  });
  return creerLApplication({
    secretPartage: SECRET,
    boites,
    tri,
    relances,
    alertes,
    tableauDeBord,
    signalerUnePanne,
  });
}

const authentifiee = (secret = SECRET): RequestInit => ({
  headers: { [EN_TETE_DU_SECRET]: secret },
});

describe('GET /sante', () => {
  it('répond 200 avec le secret partagé', async () => {
    const reponse = await uneApplication().request('/sante', authentifiee());

    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({ statut: 'ok' });
  });

  it.each([
    ['sans secret', {}],
    ['avec un mauvais secret', authentifiee('mauvais')],
  ])('répond 401 en Problem Details %s', async (_cas, init) => {
    const reponse = await uneApplication().request('/sante', init);

    expect(reponse.status).toBe(401);
    expect(reponse.headers.get('content-type')).toBe('application/problem+json');
    expect(await reponse.json()).toEqual({
      type: 'urn:relaismetier:probleme:non-authentifie',
      title: 'Secret partagé absent ou invalide',
      status: 401,
    });
  });
});

describe('route inconnue', () => {
  it('répond 404 en Problem Details', async () => {
    const reponse = await uneApplication().request('/inconnue', authentifiee());

    expect(reponse.status).toBe(404);
    expect(await reponse.json()).toMatchObject({ type: 'urn:relaismetier:probleme:introuvable' });
  });

  it("ne révèle pas l'existence d'une route sans le secret", async () => {
    const reponse = await uneApplication().request('/inconnue');

    expect(reponse.status).toBe(401);
  });
});

describe('panne', () => {
  it("répond 500 sans exposer le détail, et signale l'erreur", async () => {
    const signalerUnePanne = vi.fn();
    const application = uneApplication(signalerUnePanne);
    const panne = new Error('détail interne à ne pas divulguer');
    application.get('/en-panne', () => {
      throw panne;
    });

    const reponse = await application.request('/en-panne', authentifiee());

    expect(reponse.status).toBe(500);
    expect(await reponse.text()).not.toContain('détail interne');
    expect(signalerUnePanne).toHaveBeenCalledWith(panne);
  });
});

describe('GET /boites', () => {
  it('liste les boîtes configurées, sans leurs accès', async () => {
    const reponse = await uneApplication().request('/boites', authentifiee());

    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual([
      { id: 'devis', adresse: 'devis@atelier-thermique.test' },
      { id: 'accueil', adresse: 'accueil@atelier-thermique.test' },
    ]);
  });
});

describe('GET /boites/:id/connexion', () => {
  it('répond 200 avec le nombre de courriels récents', async () => {
    const reponse = await uneApplication().request('/boites/devis/connexion', authentifiee());

    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({ statut: 'ok', courrielsRecents: 1 });
  });

  it('répond 404 pour une boîte inconnue', async () => {
    const reponse = await uneApplication().request('/boites/inconnue/connexion', authentifiee());

    expect(reponse.status).toBe(404);
    expect(await reponse.json()).toMatchObject({
      type: 'urn:relaismetier:probleme:boite-inconnue',
    });
  });

  it('répond 502 pour une boîte injoignable, sans en exposer la cause', async () => {
    const signalerUnePanne = vi.fn();
    const reponse = await uneApplication(signalerUnePanne).request(
      '/boites/accueil/connexion',
      authentifiee(),
    );

    expect(reponse.status).toBe(502);
    const texte = await reponse.text();
    expect(texte).toContain('urn:relaismetier:probleme:boite-injoignable');
    expect(texte).not.toContain('réseau coupé');
    expect(signalerUnePanne).toHaveBeenCalledOnce();
  });
});

describe('POST /boites/:id/relever', () => {
  it('relève la boîte et rend compte de ce qui a été fait', async () => {
    const reponse = await uneApplication().request('/boites/devis/relever', {
      method: 'POST',
      ...authentifiee(),
    });

    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({
      lus: 1,
      nouveaux: 1,
      dejaConnus: 0,
      sansReponse: 0,
      aTrier: 1,
      illisibles: 0,
    });
  });

  it('ne refait rien quand n8n rejoue le même relevé', async () => {
    const application = uneApplication();
    const relever = () =>
      application.request('/boites/devis/relever', { method: 'POST', ...authentifiee() });
    await relever();
    expect(await (await relever()).json()).toMatchObject({ nouveaux: 0, dejaConnus: 1 });
  });

  it.each([
    ['inconnue', 404, 'boite-inconnue'],
    ['accueil', 502, 'boite-injoignable'],
  ])('répond en Problem Details pour la boîte %s', async (id, statut, type) => {
    const reponse = await uneApplication().request(`/boites/${id}/relever`, {
      method: 'POST',
      ...authentifiee(),
    });
    expect(reponse.status).toBe(statut);
    expect(await reponse.json()).toMatchObject({ type: `urn:relaismetier:probleme:${type}` });
  });

  it('répond 500 sans détail quand la base est injoignable', async () => {
    const signalerUnePanne = vi.fn();
    const reponse = await uneApplication(signalerUnePanne, journalEnPanne()).request(
      '/boites/devis/relever',
      {
        method: 'POST',
        ...authentifiee(),
      },
    );
    expect(reponse.status).toBe(500);
    expect(await reponse.text()).not.toContain('base injoignable');
    expect(signalerUnePanne).toHaveBeenCalledOnce();
  });

  it('n’accepte pas un relevé en GET', async () => {
    const reponse = await uneApplication().request('/boites/devis/relever', authentifiee());
    expect(reponse.status).toBe(404);
  });
});

describe('POST /boites/:id/trier', () => {
  const poster = (application: ReturnType<typeof uneApplication>, chemin: string) =>
    application.request(chemin, { method: 'POST', ...authentifiee() });

  it('trie les courriels relevés et rend compte des brouillons déposés', async () => {
    const application = uneApplication();
    await poster(application, '/boites/devis/relever');

    const reponse = await poster(application, '/boites/devis/trier');

    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({
      desactive: false,
      traites: 1,
      sansReponse: 0,
      brouillons: 1,
      aRetenter: 0,
      misDeCote: 0,
      causes: [],
      commandes: [],
    });
  });

  it('dit que le tri est désactivé quand aucune clé d’API n’est configurée', async () => {
    const application = uneApplication(vi.fn(), new JournalEnMemoire(), null);
    const reponse = await poster(application, '/boites/devis/trier');
    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toMatchObject({ desactive: true, traites: 0 });
  });

  it('répond 404 pour une boîte inconnue', async () => {
    const reponse = await poster(uneApplication(), '/boites/inconnue/trier');
    expect(reponse.status).toBe(404);
  });
});

describe('POST /boites/:id/relancer', () => {
  const poster = (chemin: string) =>
    uneApplication().request(chemin, { method: 'POST', ...authentifiee() });

  it('rend compte des relances d’une boîte', async () => {
    const reponse = await poster('/boites/devis/relancer');
    expect(reponse.status).toBe(200);
    // Les boîtes de ce test ne relancent pas : le compte rendu le dit.
    expect(await reponse.json()).toMatchObject({ desactive: true, relances: 0 });
  });

  it.each([['inconnue', 404, 'boite-inconnue']])(
    'répond en Problem Details pour la boîte %s',
    async (id, statut, type) => {
      const reponse = await poster(`/boites/${id}/relancer`);
      expect(reponse.status).toBe(statut);
      expect(await reponse.json()).toMatchObject({ type: `urn:relaismetier:probleme:${type}` });
    },
  );
});

describe('POST /alertes', () => {
  const signalement = {
    workflow: 'Relever les boîtes',
    noeud: 'POST /boites/:id/relever',
    message: 'Boîte injoignable',
    execution: '128',
    lien: null,
  };
  const poster = (application: ReturnType<typeof uneApplication>, corps: string) =>
    application.request('/alertes', {
      method: 'POST',
      headers: { [EN_TETE_DU_SECRET]: SECRET, 'content-type': 'application/json' },
      body: corps,
    });

  it('dit d’envoyer la première alerte, puis plus dans l’heure pour la même cause', async () => {
    const application = uneApplication();

    const premiere = await poster(application, JSON.stringify(signalement));
    expect(premiere.status).toBe(200);
    expect(await premiere.json()).toMatchObject({
      envoyer: true,
      occurrences: 1,
      objet: '[relaisMetier] Échec du workflow « Relever les boîtes »',
    });

    const seconde = await poster(application, JSON.stringify(signalement));
    expect(await seconde.json()).toMatchObject({ envoyer: false, occurrences: 2 });
  });

  it.each([
    ['un corps qui n’est pas du JSON', 'pas du json'],
    ['un champ manquant', JSON.stringify({ ...signalement, workflow: undefined })],
    ['un champ inconnu', JSON.stringify({ ...signalement, destinataire: 'pirate@exemple.test' })],
    ['un workflow vide', JSON.stringify({ ...signalement, workflow: '' })],
  ])('répond 400 en Problem Details pour %s', async (_cas, corps) => {
    const reponse = await poster(uneApplication(), corps);
    expect(reponse.status).toBe(400);
    expect(await reponse.json()).toMatchObject({
      type: 'urn:relaismetier:probleme:requete-invalide',
    });
  });
});

describe('POST /tableau-de-bord', () => {
  const envoyer = (tableauDeBord?: CasDUsageDuTableauDeBord, signalerUnePanne = vi.fn()) =>
    uneApplication(signalerUnePanne, undefined, undefined, tableauDeBord).request(
      '/tableau-de-bord',
      { method: 'POST', ...authentifiee() },
    );

  it('envoie le tableau de la semaine écoulée, et dit ce qu’il contenait', async () => {
    const reponse = await envoyer();
    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual(COMPTE_RENDU);
  });

  it('répond 502 quand l’envoi est impossible, pour que n8n réessaie', async () => {
    const reponse = await envoyer({
      envoyer: () => Promise.resolve({ ok: false, error: { kind: 'envoi-impossible' } }),
    });
    expect(reponse.status).toBe(502);
    expect(await reponse.json()).toMatchObject({
      type: 'urn:relaismetier:probleme:envoi-impossible',
    });
  });

  it('signale un gabarit qui ne se remplit pas, sans en donner le détail à l’appelant', async () => {
    const signalerUnePanne = vi.fn();
    const reponse = await envoyer(
      {
        envoyer: () =>
          Promise.resolve({
            ok: false,
            error: { kind: 'tableau-invalide', details: ['cellule B3 : formule'] },
          }),
      },
      signalerUnePanne,
    );
    expect(reponse.status).toBe(500);
    expect(JSON.stringify(await reponse.json())).not.toContain('B3');
    expect(signalerUnePanne).toHaveBeenCalledWith(
      new Error('Tableau de bord impossible à remplir : cellule B3 : formule'),
    );
  });
});
