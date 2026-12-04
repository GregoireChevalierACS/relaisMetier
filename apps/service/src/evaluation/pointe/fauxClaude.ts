import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { text } from 'node:stream/consumers';

import { MARQUE_A_REDIGER } from '@relaismetier/jeu-synthetique';
import { z } from 'zod';

import { additionner, USAGE_NUL, type Usage } from '../cout.js';

// Faux Claude du banc de pointe (ADR 0012) : il répond comme l'API Messages, sans rien facturer,
// pour mesurer la tenue du service en charge. Le tri suit la référence du dossier que porte chaque
// courriel de la semaine de pointe ; la latence est réglée par passe ; l'usage est estimé à partir
// de la longueur des textes, pour chiffrer le coût qu'aurait eu la même semaine.

/** Caractères par jeton, en français : une estimation, recalée par une passe réelle. */
export const CARACTERES_PAR_JETON = 3.5;
/** En dessous, l'API ne met pas un préfixe en cache (Sonnet, Opus). */
export const JETONS_MINIMAUX_EN_CACHE = 1_024;
/** Durée de vie d'une entrée du cache, prolongée à chaque lecture. */
export const DUREE_DU_CACHE = 5 * 60_000;

/** Un brouillon de taille ordinaire : quatre phrases. */
const TEXTE_DU_BROUILLON = `Bonjour,

Merci pour votre message. Nous avons bien noté votre demande et un technicien de l'atelier reviendra vers vous [date] pour convenir d'un créneau de visite. Pour préparer l'intervention, pourriez-vous nous indiquer la marque et l'année de votre équipement, ainsi qu'un numéro où vous joindre en journée ?

Si la situation devient urgente d'ici là, notre ligne de dépannage reste ouverte du lundi au samedi.`;

export const jetons = (texte: string): number => Math.ceil(texte.length / CARACTERES_PAR_JETON);

export interface LatencesDuFauxClaude {
  /** Millisecondes avant la réponse d'un tri. */
  readonly tri: number;
  /** Millisecondes avant la réponse d'une rédaction. */
  readonly redaction: number;
}

export interface ReleveDuFauxClaude {
  readonly appels: number;
  readonly usageParModele: ReadonlyMap<string, Usage>;
}

export interface FauxClaude {
  /** Port d'écoute, à reporter dans URL_DE_L_API_CLAUDE. */
  readonly port: number;
  regler(latences: LatencesDuFauxClaude): void;
  releve(): ReleveDuFauxClaude;
  /** Oublie les appels, l'usage et le cache : une nouvelle passe commence. */
  remettreAZero(): void;
  fermer(): Promise<void>;
}

export interface OptionsDuFauxClaude {
  readonly latences: LatencesDuFauxClaude;
  readonly hote?: string;
  /** 0 par défaut : un port libre. */
  readonly port?: number;
  readonly attendre?: (millisecondes: number) => Promise<void>;
  readonly maintenant?: () => number;
}

const schemaDeLaRequete = z.looseObject({
  model: z.string(),
  system: z
    .union([
      z.string(),
      z.array(z.looseObject({ text: z.string(), cache_control: z.unknown().optional() })),
    ])
    .optional(),
});

type Requete = z.infer<typeof schemaDeLaRequete>;

/** Ce qu'on demande au modèle, d'après le schéma de sortie de la requête. */
function natureDeLaDemande(brut: string): 'tri' | 'redaction' | null {
  if (brut.includes('"reponseAttendue":{')) return 'tri';
  if (brut.includes('"texte":{')) return 'redaction';
  return null;
}

const attendreVraiment = (millisecondes: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, millisecondes));

function repondre(reponse: ServerResponse, statut: number, corps: unknown): void {
  reponse.writeHead(statut, { 'content-type': 'application/json' });
  reponse.end(JSON.stringify(corps));
}

const erreur = (message: string) => ({
  type: 'error',
  error: { type: 'invalid_request_error', message },
});

export async function demarrerUnFauxClaude({
  latences: latencesInitiales,
  hote = '127.0.0.1',
  port = 0,
  attendre = attendreVraiment,
  maintenant = Date.now,
}: OptionsDuFauxClaude): Promise<FauxClaude> {
  let latences = latencesInitiales;
  let appels = 0;
  let usageParModele = new Map<string, Usage>();
  /** Préfixe en cache (modèle et consigne) → instant de son expiration. */
  let cache = new Map<string, number>();

  /** L'usage qu'aurait facturé l'API, cache de la consigne compris. */
  function usage(requete: Requete, brut: string, texte: string): Usage {
    const systeme = requete.system ?? [];
    const blocs = typeof systeme === 'string' ? [{ text: systeme }] : systeme;
    const consigne = blocs.map(({ text }) => text).join('\n');
    const jetonsDeLaConsigne = jetons(consigne);
    const entree = Math.max(0, jetons(brut) - jetonsDeLaConsigne);
    const sortie = jetons(JSON.stringify({ texte }));
    const enCache =
      typeof systeme !== 'string' &&
      systeme.some(({ cache_control }) => cache_control !== undefined) &&
      jetonsDeLaConsigne >= JETONS_MINIMAUX_EN_CACHE;
    if (!enCache) {
      return { ...USAGE_NUL, input_tokens: entree + jetonsDeLaConsigne, output_tokens: sortie };
    }
    const cle = `${requete.model}\n${consigne}`;
    const instant = maintenant();
    const lu = (cache.get(cle) ?? 0) > instant;
    cache.set(cle, instant + DUREE_DU_CACHE);
    return {
      input_tokens: entree,
      output_tokens: sortie,
      cache_read_input_tokens: lu ? jetonsDeLaConsigne : 0,
      cache_creation_input_tokens: lu ? 0 : jetonsDeLaConsigne,
    };
  }

  async function traiter(requete: IncomingMessage, reponse: ServerResponse): Promise<void> {
    if (requete.method !== 'POST' || !String(requete.url).startsWith('/v1/messages')) {
      repondre(reponse, 404, erreur(`${String(requete.method)} ${String(requete.url)} inconnue`));
      return;
    }
    const brut = await text(requete);
    let json: unknown;
    try {
      json = JSON.parse(brut);
    } catch {
      repondre(reponse, 400, erreur('corps illisible'));
      return;
    }
    const lue = schemaDeLaRequete.safeParse(json);
    const nature = natureDeLaDemande(brut);
    if (!lue.success || nature === null) {
      repondre(reponse, 400, erreur('ni un tri ni une rédaction'));
      return;
    }
    const texte =
      nature === 'tri'
        ? JSON.stringify({
            reponseAttendue: MARQUE_A_REDIGER.test(brut),
            motif: 'Décision du faux Claude du banc de pointe.',
          })
        : JSON.stringify({ texte: TEXTE_DU_BROUILLON });
    await attendre(nature === 'tri' ? latences.tri : latences.redaction);
    const consomme = usage(lue.data, brut, texte);
    appels += 1;
    usageParModele.set(
      lue.data.model,
      additionner(usageParModele.get(lue.data.model) ?? USAGE_NUL, consomme),
    );
    repondre(reponse, 200, {
      id: `msg_pointe_${String(appels)}`,
      type: 'message',
      role: 'assistant',
      model: lue.data.model,
      content: [{ type: 'text', text: texte }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: consomme,
    });
  }

  const serveur = createServer((requete, reponse) => {
    void traiter(requete, reponse);
  });
  await new Promise<void>((resolve) => serveur.listen(port, hote, resolve));

  return {
    port: z.object({ port: z.number() }).parse(serveur.address()).port,
    regler: (nouvelles) => {
      latences = nouvelles;
    },
    releve: () => ({ appels, usageParModele: new Map(usageParModele) }),
    remettreAZero: () => {
      appels = 0;
      usageParModele = new Map();
      cache = new Map();
    },
    fermer: () =>
      new Promise<void>((resolve) => {
        serveur.closeAllConnections();
        serveur.close(() => {
          resolve();
        });
      }),
  };
}
