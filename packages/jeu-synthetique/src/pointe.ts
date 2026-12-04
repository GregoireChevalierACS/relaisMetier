import { creerAlea, type Alea } from './alea.js';
import { CHANTIERS } from './chantiers.js';
import type { Adresse } from './courriels.js';
import { dateRfc5322, encoderEnMots, formaterAdresse } from './eml.js';
import { BOITES, ENTREPRISE } from './entreprise.js';
import { tirerDesPersonnes, type Personne } from './personnes.js';

// Une semaine de pointe, pour mesurer la tenue en charge (phase 8) : des courriels de clients
// seulement, ceux qui passent par le tri et la rédaction. Le volume et la part de courriels qui
// demandent une réponse sont des réglages ; les contenus, les auteurs et les heures d'arrivée sont
// tirés de la graine.

/** Courriels de clients d'une semaine ordinaire, comme les 50 de l'évaluation : volume 1. */
export const COURRIELS_PAR_SEMAINE = 50;

export interface ReglagesDeLaPointe {
  /** Multiplicateur de la semaine ordinaire : 3 pour une pointe triple. */
  readonly volume: number;
  /** Part des courriels qui demandent une réponse écrite, donc une rédaction, dans [0, 1]. */
  readonly partARediger: number;
}

export type BoiteDePointe = 'devis' | 'accueil';

export interface ArriveeDePointe {
  readonly numero: number;
  readonly boite: BoiteDePointe;
  /** Millisecondes écoulées depuis le lundi à minuit, heure locale. */
  readonly arriveLe: number;
  /** Vrai si le courriel demande une réponse écrite (ce que doit conclure le tri). */
  readonly rediger: boolean;
  readonly de: Adresse;
  readonly objet: string;
  readonly corps: string;
}

const MINUTE = 60_000;
const HEURE = 60 * MINUTE;
const JOUR = 24 * HEURE;

/**
 * Poids de chaque jour, du lundi au dimanche : le lundi rattrape le week-end, le samedi est
 * calme, le dimanche presque vide.
 */
const POIDS_DES_JOURS = [1.5, 1.1, 1, 1, 0.9, 0.3, 0.1] as const;

/** Poids de chaque heure de 7 h à 19 h : pointe à l'ouverture et au retour de la pause. */
const POIDS_DES_HEURES = [0.5, 1.6, 1.8, 1.4, 1.1, 0.6, 0.7, 1.3, 1.2, 1, 0.9, 0.7, 0.4] as const;
const PREMIERE_HEURE = 7;

function tirerSelonLesPoids(alea: Alea, poids: readonly number[]): number {
  const total = poids.reduce((somme, p) => somme + p, 0);
  let seuil = alea.suivant() * total;
  for (const [rang, p] of poids.slice(0, -1).entries()) {
    seuil -= p;
    if (seuil < 0) return rang;
  }
  // Le dernier rang prend le reste, arrondis flottants compris.
  return poids.length - 1;
}

const nomComplet = (personne: Personne): string => `${personne.prenom} ${personne.nom}`;

interface Contenu {
  readonly boite: BoiteDePointe;
  readonly objet: string;
  readonly corps: string;
}

/** Courriels qui demandent une réponse : devis, question, rendez-vous, panne. */
const A_REDIGER: readonly ((alea: Alea) => Contenu)[] = [
  (alea) => {
    const chantier = alea.choisir(CHANTIERS);
    return {
      boite: 'devis',
      objet: `Demande de devis ${chantier.equipement}`,
      corps: `Bonjour,\n\nPourriez-vous m'établir un devis pour ${chantier.objet.charAt(0).toLowerCase()}${chantier.objet.slice(1)} ? Je suis disponible en semaine pour une visite.`,
    };
  },
  () => ({
    boite: 'accueil',
    objet: 'Entretien annuel de la chaudière',
    corps:
      "Bonjour,\n\nJe souhaite prendre rendez-vous pour l'entretien annuel de ma chaudière. Quelles sont vos disponibilités le mois prochain ?",
  }),
  () => ({
    boite: 'accueil',
    objet: 'Plus de chauffage depuis ce matin',
    corps:
      "Bonjour,\n\nNotre chaudière s'est mise en sécurité ce matin et nous n'avons plus de chauffage. Pouvez-vous passer rapidement ? Que faut-il vérifier en attendant ?",
  }),
  () => ({
    boite: 'accueil',
    objet: 'Question sur votre zone d’intervention',
    corps:
      'Bonjour,\n\nIntervenez-vous dans ma commune, à une trentaine de kilomètres d’Orléans ? Et sous quel délai pour un dépannage ?',
  }),
  (alea) => {
    const chantier = alea.choisir(CHANTIERS);
    return {
      boite: 'devis',
      objet: `Question sur votre devis ${chantier.equipement}`,
      corps:
        "Bonjour,\n\nMerci pour votre devis. Pouvez-vous me préciser le montant des aides déduites et le délai d'intervention si je signe cette semaine ?",
    };
  },
];

/** Courriels qui n'attendent aucune réponse : remerciements, accusés de réception. */
const SANS_REPONSE: readonly ((alea: Alea) => Contenu)[] = [
  () => ({
    boite: 'devis',
    objet: 'Bien reçu',
    corps:
      "Bonjour,\n\nJ'ai bien reçu votre devis, je le regarde avec mon conjoint ce week-end. Inutile de me répondre.",
  }),
  () => ({
    boite: 'accueil',
    objet: "Merci pour l'intervention",
    corps:
      "Bonjour,\n\nUn grand merci au technicien passé hier, tout fonctionne parfaitement. Bonne journée à toute l'équipe.",
  }),
  () => ({
    boite: 'accueil',
    objet: 'Rendez-vous noté',
    corps: "Bonjour,\n\nC'est noté pour le rendez-vous de mardi, j'ai bien reçu la confirmation.",
  }),
];

/**
 * Les courriels d'une semaine de pointe, par ordre d'arrivée. La même graine et les mêmes
 * réglages redonnent exactement la même semaine.
 */
export function genererUneSemaineDePointe(
  graine: number,
  { volume, partARediger }: ReglagesDeLaPointe,
): ArriveeDePointe[] {
  if (!(volume > 0)) throw new RangeError(`Volume invalide : ${String(volume)}.`);
  if (!(partARediger >= 0 && partARediger <= 1)) {
    throw new RangeError(`Part à rédiger invalide : ${String(partARediger)}.`);
  }
  const alea = creerAlea(graine);
  const nombre = Math.round(volume * COURRIELS_PAR_SEMAINE);
  // Un client peut écrire plusieurs fois dans la semaine.
  const clients = tirerDesPersonnes(alea, Math.min(nombre, 200));
  const brouillons = Array.from({ length: nombre }, () => {
    const rediger = alea.suivant() < partARediger;
    const contenu = alea.choisir(rediger ? A_REDIGER : SANS_REPONSE)(alea);
    const client = alea.choisir(clients);
    const arriveLe =
      tirerSelonLesPoids(alea, POIDS_DES_JOURS) * JOUR +
      (PREMIERE_HEURE + tirerSelonLesPoids(alea, POIDS_DES_HEURES)) * HEURE +
      alea.entier(0, HEURE - 1);
    return { contenu, client, rediger, arriveLe };
  });
  return brouillons
    .sort((a, b) => a.arriveLe - b.arriveLe)
    .map(({ contenu, client, rediger, arriveLe }, index) => {
      const numero = index + 1;
      // La référence du dossier dit au faux Claude du banc si une réponse est attendue ; un vrai
      // modèle, lui, en juge par le texte.
      const reference = `${rediger ? 'R' : 'S'}-${String(numero).padStart(4, '0')}`;
      return {
        numero,
        boite: contenu.boite,
        arriveLe,
        rediger,
        de: { nom: nomComplet(client), adresse: client.courriel },
        objet: contenu.objet,
        corps: `${contenu.corps}\n\nRéf. dossier : ${reference}\n\nCordialement,\n${nomComplet(client)}\n${client.telephone}`,
      };
    });
}

/** Marque, dans le texte d'un courriel, d'une réponse attendue (voir genererUneSemaineDePointe). */
export const MARQUE_A_REDIGER = /Réf\. dossier : R-\d{4}/u;

export interface EnvoiDePointe {
  /** Identifie la passe : deux passes de même graine ne doivent pas partager leurs Message-ID. */
  readonly passe: string;
  /** Instant UTC du lundi à minuit de la semaine rejouée, pour l'en-tête Date. */
  readonly lundi: number;
}

/** Le courriel au format RFC 5322, adressé à sa boîte partagée. */
export function versEmlDePointe(arrivee: ArriveeDePointe, { passe, lundi }: EnvoiDePointe): Buffer {
  const lignes = [
    `Message-ID: <pointe-${passe}-${String(arrivee.numero).padStart(4, '0')}@jeu.relaismetier.test>`,
    `Date: ${dateRfc5322(lundi + arrivee.arriveLe)}`,
    `From: ${formaterAdresse(arrivee.de)}`,
    `To: ${formaterAdresse({ nom: ENTREPRISE.nom, adresse: BOITES[arrivee.boite] })}`,
    `Subject: ${encoderEnMots(arrivee.objet)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    ...arrivee.corps.split('\n'),
  ];
  return Buffer.from(`${lignes.join('\r\n')}\r\n`);
}
