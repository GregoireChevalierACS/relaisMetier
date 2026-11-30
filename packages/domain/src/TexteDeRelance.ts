import type { DevisLu } from './Accompagnement.js';
import { ajouterJours, type Jour } from './Calendrier.js';
import type { RangDeRelance } from './SequenceDeRelance.js';

// Le texte des relances : écrit d'avance, sans modèle de langage. Une relance ne dit rien que le
// devis ne dise déjà (son numéro, sa date, son objet, sa validité), et ne coûte rien à préparer.

// En UTC, comme les jours du calendrier : minuit UTC reste le même jour partout.
const EN_LETTRES = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });

/** « 2027-02-01 » → « 1er février 2027 ». */
export const dateEnToutesLettres = (jour: Jour): string =>
  EN_LETTRES.format(Date.parse(`${jour}T00:00:00Z`)).replace(/^1 /u, '1er ');

/** Dernier jour où le devis peut être accepté. */
export const finDeValidite = ({ date, validiteEnJours }: DevisLu): Jour =>
  ajouterJours(date, validiteEnJours);

export const objetDeLaRelance = ({ numero, objet }: DevisLu): string =>
  `Relance : votre devis ${numero} (${objet})`;

/**
 * Le corps de la relance. La troisième est la dernière, et le dit ; elle rappelle la fin de
 * validité du devis, ou propose d'en établir un nouveau s'il n'est plus valable `aujourdhui`.
 */
export function texteDeLaRelance(rang: RangDeRelance, devis: DevisLu, aujourdhui: Jour): string {
  const { numero, objet } = devis;
  const du = dateEnToutesLettres(devis.date);
  const fin = finDeValidite(devis);
  const paragraphes = {
    1: [
      `Nous vous avons adressé le ${du} notre devis ${numero} : ${objet}. Avez-vous pu en prendre connaissance ?`,
      'Nous restons à votre disposition pour toute question, ou pour l’adapter à votre projet.',
    ],
    2: [
      `Je me permets de revenir vers vous au sujet de notre devis ${numero} du ${du} : ${objet}.`,
      'Souhaitez-vous que nous en parlions, par téléphone ou lors d’une visite ?',
    ],
    3: [
      `Sans nouvelles de votre part, voici notre dernier message au sujet de notre devis ${numero} du ${du} : ${objet}.`,
      fin < aujourdhui
        ? `Sa validité a pris fin le ${dateEnToutesLettres(fin)} : nous pouvons vous en établir un nouveau si votre projet tient toujours.`
        : `Il reste valable jusqu’au ${dateEnToutesLettres(fin)}. N’hésitez pas à nous répondre si votre projet tient toujours.`,
    ],
  }[rang];
  return ['Bonjour,', ...paragraphes, 'Cordialement,'].join('\n\n');
}

export const objetDeLaRelanceDeCommande = (numero: string): string =>
  `Relance : commande ${numero}`;

/**
 * Le corps de la relance d'une commande restée sans nouvelles du fournisseur. La troisième est
 * la dernière, et dit que l'entreprise se tournera vers un autre fournisseur.
 */
export function texteDeLaRelanceDeCommande(
  rang: RangDeRelance,
  numero: string,
  envoyeeLe: Jour,
): string {
  const du = dateEnToutesLettres(envoyeeLe);
  const paragraphes = {
    1: [
      `Nous vous avons adressé le ${du} notre commande ${numero}.`,
      'Pouvez-vous nous en confirmer la bonne réception, et la date de livraison ?',
    ],
    2: [
      `Sans nouvelles de notre commande ${numero} du ${du}, pouvez-vous nous dire où elle en est ?`,
    ],
    3: [
      `Notre commande ${numero} du ${du} attend toujours votre confirmation.`,
      'Sans réponse de votre part, nous devrons nous adresser à un autre fournisseur.',
    ],
  }[rang];
  return ['Bonjour,', ...paragraphes, 'Cordialement,'].join('\n\n');
}
