import { dateRfc5322, encoderEnMots, formaterAdresse } from './eml.js';
import { DIRECTION } from './entreprise.js';
import { enBase64 } from './envoyes.js';

// Les exports transférés par la direction à une adresse dédiée, le classeur joint : les devis
// signés (phase 6), les contrats d'entretien (phase 7).

export interface ExportTransfere {
  readonly messageId: string;
  readonly instant: number;
  readonly a: { readonly nom: string; readonly adresse: string };
  readonly objet: string;
  readonly texte: string;
  /** Nom du classeur joint. */
  readonly fichier: string;
  readonly classeur: Buffer;
}

export function versEmlDUnExportTransfere({
  messageId,
  instant,
  a,
  objet,
  texte,
  fichier,
  classeur,
}: ExportTransfere): Buffer {
  const frontiere = '=_relaismetier_transfert_export';
  const lignes = [
    `Message-ID: ${messageId}`,
    `Date: ${dateRfc5322(instant)}`,
    `From: ${formaterAdresse(DIRECTION)}`,
    `To: ${formaterAdresse(a)}`,
    `Subject: ${encoderEnMots(objet)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${frontiere}"`,
    '',
    `--${frontiere}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    texte,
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
