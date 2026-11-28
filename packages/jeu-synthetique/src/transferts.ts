import { BOITES, DIRECTION } from './entreprise.js';
import { dateRfc5322, encoderEnMots, formaterAdresse } from './eml.js';
import { depuisIso } from './dates.js';
import { enBase64 } from './envoyes.js';
import type { Devis } from './modele.js';

// Devis transférés à l'adresse dédiée envoi-devis@ par la direction, PDF joint : chacun doit
// donner, dans la boîte devis@, un brouillon adressé au client du devis, le PDF joint (phase 4).

/** Heure du transfert : 8 h, heure d'Orléans, avant l'envoi au client (9 h UTC, envoyes.ts). */
const HEURE_DU_TRANSFERT_UTC = 7;

export const messageIdDeTransfert = (graine: number, fichier: string): string =>
  `<jeu-${String(graine)}-transfert-${fichier.replace(/\.pdf$/, '')}@jeu.relaismetier.test>`;

export const instantDuTransfert = (devis: Devis): number =>
  depuisIso(devis.date) + HEURE_DU_TRANSFERT_UTC * 3_600_000;

/**
 * Le transfert d'un devis : un court mot de la direction, et le PDF sous le nom `fichier`. La
 * frontière est fixe : le même devis donne toujours les mêmes octets.
 */
export function versEmlDeTransfert(
  graine: number,
  devis: Devis,
  pdf: Buffer,
  fichier: string,
): Buffer {
  const frontiere = `=_relaismetier_transfert_${fichier}`;
  const lignes = [
    `Message-ID: ${messageIdDeTransfert(graine, fichier)}`,
    `Date: ${dateRfc5322(instantDuTransfert(devis))}`,
    `From: ${formaterAdresse(DIRECTION)}`,
    `To: ${formaterAdresse({ nom: 'Envoi des devis', adresse: BOITES['envoi-devis'] })}`,
    `Subject: ${encoderEnMots(`TR: Devis ${devis.numero}`)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${frontiere}"`,
    '',
    `--${frontiere}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Devis à envoyer au client, merci.',
    '',
    DIRECTION.nom,
    `--${frontiere}`,
    `Content-Type: application/pdf; name="${fichier}"`,
    `Content-Disposition: attachment; filename="${fichier}"`,
    'Content-Transfer-Encoding: base64',
    '',
    ...enBase64(pdf),
    `--${frontiere}--`,
  ];
  return Buffer.from(`${lignes.join('\r\n')}\r\n`);
}
