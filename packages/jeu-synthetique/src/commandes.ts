import { depuisIso } from './dates.js';
import { dateRfc5322, encoderEnMots, formaterAdresse } from './eml.js';
import { BOITES, DIRECTION, FOURNISSEURS, type CodeFournisseur } from './entreprise.js';
import { enBase64 } from './envoyes.js';
import type { Modele } from './modele.js';

// Commandes fournisseurs (phase 6) : la direction transfère à envoi-commandes@ l'export des devis
// signés ; chaque devis signé donne un bon de commande par fournisseur dont il contient des
// articles, en brouillon dans commandes@, adressé au fournisseur, le bon rempli joint.

/** Un article commandé : une ligne du devis signé, chez son fournisseur. */
export interface ArticleCommande {
  readonly reference: string;
  readonly designation: string;
  readonly quantite: number;
}

export interface BonAttendu {
  /** « BC-2027-0001-1 » : le devis, puis le rang du fournisseur dans ses lignes. */
  readonly numero: string;
  readonly devis: string;
  readonly fournisseur: CodeFournisseur;
  readonly a: string;
  readonly articles: readonly ArticleCommande[];
}

/** Le numéro d'un bon, déduit du devis et du rang de son fournisseur : jamais deux fois le même. */
export const numeroDuBon = (devis: string, rang: number): string =>
  `${devis.replace(/^D-/, 'BC-')}-${String(rang)}`;

/** Les bons attendus de chaque devis signé, dans l'ordre de l'export, fournisseurs compris. */
export function bonsAttendus(modele: Modele): BonAttendu[] {
  const signes = new Set(modele.devisSignes.map(({ numero }) => numero));
  return modele.devis
    .filter(({ numero }) => signes.has(numero))
    .flatMap((devis) => {
      const fournisseurs = [
        ...new Set(
          devis.lignes.flatMap(({ fournisseur }) => (fournisseur === null ? [] : [fournisseur])),
        ),
      ];
      return fournisseurs.map((fournisseur, index): BonAttendu => ({
        numero: numeroDuBon(devis.numero, index + 1),
        devis: devis.numero,
        fournisseur,
        a: FOURNISSEURS[fournisseur].courriel,
        articles: devis.lignes
          .filter((ligne) => ligne.fournisseur === fournisseur)
          .map(({ reference, designation, quantite }) => ({ reference, designation, quantite })),
      }));
    });
}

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
