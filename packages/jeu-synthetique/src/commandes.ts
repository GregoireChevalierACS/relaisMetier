import { depuisIso } from './dates.js';
import { dateRfc5322, encoderEnMots, formaterAdresse } from './eml.js';
import { BOITES, DIRECTION } from './entreprise.js';
import { enBase64 } from './envoyes.js';

// Commandes fournisseurs (phase 6) : la direction transfère à envoi-commandes@ l'export des devis
// signés ; chaque devis signé donne un bon de commande par fournisseur dont il contient des
// articles, en brouillon dans commandes@, adressé au fournisseur, le bon rempli joint.

/** Le transfert : 8 h à Orléans, le lendemain de la dernière signature du jeu. */
export const JOUR_DU_TRANSFERT_DE_L_EXPORT = '2027-02-26';
const HEURE_DU_TRANSFERT_UTC = 7;
export const FICHIER_DE_L_EXPORT_TRANSFERE = 'devis-signes.xlsx';

export const messageIdDuTransfertDeLExport = (graine: number): string =>
  `<jeu-${String(graine)}-transfert-export@jeu.relaismetier.test>`;

export const instantDuTransfertDeLExport = (): number =>
  depuisIso(JOUR_DU_TRANSFERT_DE_L_EXPORT) + HEURE_DU_TRANSFERT_UTC * 3_600_000;

/** L'export des devis signés, transféré par la direction, le classeur joint. */
export function versEmlDuTransfertDeLExport(graine: number, classeur: Buffer): Buffer {
  const frontiere = '=_relaismetier_transfert_export';
  const fichier = FICHIER_DE_L_EXPORT_TRANSFERE;
  const lignes = [
    `Message-ID: ${messageIdDuTransfertDeLExport(graine)}`,
    `Date: ${dateRfc5322(instantDuTransfertDeLExport())}`,
    `From: ${formaterAdresse(DIRECTION)}`,
    `To: ${formaterAdresse({ nom: 'Envoi des commandes', adresse: BOITES['envoi-commandes'] })}`,
    `Subject: ${encoderEnMots('TR: Export des devis signés')}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${frontiere}"`,
    '',
    `--${frontiere}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Les devis signés de la semaine, pour les commandes.',
    '',
    DIRECTION.nom,
    `--${frontiere}`,
    `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="${fichier}"`,
    `Content-Disposition: attachment; filename="${fichier}"`,
    'Content-Transfer-Encoding: base64',
    '',
    ...enBase64(classeur),
    `--${frontiere}--`,
  ];
  return Buffer.from(`${lignes.join('\r\n')}\r\n`);
}

/** Les bons relus et envoyés par l'équipe : 9 h 30 à Orléans, le jour du transfert de l'export. */
export const instantDEnvoiDesBons = (): number =>
  depuisIso(JOUR_DU_TRANSFERT_DE_L_EXPORT) + (8 * 60 + 30) * 60_000;

export const messageIdDuBonEnvoye = (graine: number, numero: string): string =>
  `<jeu-${String(graine)}-bon-${numero}@jeu.relaismetier.test>`;

/**
 * Le bon tel que l'équipe l'a envoyé depuis commandes@ : le brouillon préparé par le service. Le
 * classeur joint n'y figure pas : le jeu ne remplit pas de gabarit, et le suivi ne lit que le numéro.
 */
export function versEmlDuBonEnvoye(
  graine: number,
  numero: string,
  devis: string,
  a: string,
): Buffer {
  const lignes = [
    `Message-ID: ${messageIdDuBonEnvoye(graine, numero)}`,
    `Date: ${dateRfc5322(instantDEnvoiDesBons())}`,
    `From: ${formaterAdresse({ nom: 'Atelier Thermique Démo', adresse: BOITES.commandes })}`,
    `To: ${a}`,
    `Subject: ${encoderEnMots(`Commande ${numero}`)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Bonjour,',
    '',
    `Veuillez trouver ci-joint notre bon de commande ${numero}, pour le chantier de notre devis ${devis}.`,
    'Merci de nous confirmer la disponibilité des articles et la date de livraison.',
    '',
    'Cordialement,',
  ];
  return Buffer.from(`${lignes.join('\r\n')}\r\n`);
}
