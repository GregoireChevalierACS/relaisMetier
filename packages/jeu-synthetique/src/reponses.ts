import { ajouterJours, depuisIso } from './dates.js';
import { dateRfc5322, encoderEnMots, formaterAdresse } from './eml.js';
import { BOITES } from './entreprise.js';
import { messageIdDEnvoi } from './envoyes.js';
import type { Devis, DevisSigne } from './modele.js';

// Réponses des clients à leur devis, et relances attendues (phase 5). Chaque client qui signe son
// devis l'annonce par courriel le jour de la signature, l'après-midi : sa séquence s'arrête. Les
// autres devis sont relancés trois fois.

/** Heure de la réponse : 14 h, heure d'Orléans. La relance du jour, elle, part le matin. */
const HEURE_DE_LA_REPONSE_UTC = 13;

export const messageIdDeReponse = (graine: number, numero: string): string =>
  `<jeu-${String(graine)}-reponse-${numero}@jeu.relaismetier.test>`;

export const instantDeLaReponse = ({ dateDeSignature }: DevisSigne): number =>
  depuisIso(dateDeSignature) + HEURE_DE_LA_REPONSE_UTC * 3_600_000;

/** La réponse du client, en réponse au message d'envoi du devis (In-Reply-To). */
export function versEmlDeReponse(graine: number, devis: Devis, signe: DevisSigne): Buffer {
  const { client } = devis;
  const envoi = messageIdDEnvoi(graine, devis.numero);
  const lignes = [
    `Message-ID: ${messageIdDeReponse(graine, devis.numero)}`,
    `Date: ${dateRfc5322(instantDeLaReponse(signe))}`,
    `From: ${formaterAdresse({ nom: `${client.prenom} ${client.nom}`, adresse: client.courriel })}`,
    `To: ${formaterAdresse({ nom: 'Atelier Thermique Démo', adresse: BOITES.devis })}`,
    `Subject: ${encoderEnMots(`RE: Votre devis ${devis.numero}`)}`,
    `In-Reply-To: ${envoi}`,
    `References: ${envoi}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Bonjour,',
    '',
    `Bon pour accord pour le devis ${devis.numero}, que je vous retourne signé par courrier.`,
    'Quand pouvez-vous intervenir ?',
    '',
    'Cordialement,',
    `${client.prenom} ${client.nom}`,
  ];
  return Buffer.from(`${lignes.join('\r\n')}\r\n`);
}

/** J+3, J+10 et J+21 après l'envoi du devis. */
export const ECHEANCES_DES_RELANCES = [3, 10, 21] as const;

const SAMEDI = 6;
const DIMANCHE = 0;

/**
 * Les jours où un devis doit être relancé, calculés ici sans le domaine du service, pour en rester
 * un contrôle indépendant : chaque échéance, reportée au lundi si elle tombe un week-end, jusqu'au
 * jour de la réponse du client compris. Février et mars 2027 n'ont aucun jour férié, et deux
 * échéances sont toujours espacées de plus de trois jours : aucune autre règle n'entre en jeu.
 */
export const joursDeRelance = (devis: Devis, reponse: DevisSigne | null): string[] =>
  joursDeRelanceDepuis(devis.date, reponse?.dateDeSignature ?? null);

/** Les mêmes jours, depuis le jour d'envoi d'une pièce, jusqu'au jour de sa réponse compris. */
export function joursDeRelanceDepuis(envoi: string, reponse: string | null): string[] {
  return ECHEANCES_DES_RELANCES.map((jours) => {
    let jour = ajouterJours(envoi, jours);
    const semaine = (): number => new Date(depuisIso(jour)).getUTCDay();
    while (semaine() === SAMEDI || semaine() === DIMANCHE) jour = ajouterJours(jour, 1);
    return jour;
  }).filter((jour) => reponse === null || jour <= reponse);
}
