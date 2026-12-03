// Les commandes fournisseurs (phase 6) : l'export des devis signés, transféré à l'adresse dédiée,
// donne un bon de commande par devis et par fournisseur, en brouillon, adressé au fournisseur, le
// bon rempli joint. Ce qui ne peut pas être préparé avec certitude est refusé, avec un message qui
// dit quoi faire.

/**
 * « BC-2027-0001-2 » : le devis, puis le rang du fournisseur parmi ceux du devis, dans l'ordre de
 * ses lignes. Déduit des données, jamais d'un compteur : un export transféré deux fois, ou un
 * export cumulé, redonne les mêmes numéros, et aucun bon n'est préparé deux fois.
 */
export const numeroDuBon = (devis: string, rang: number): string =>
  `${devis.replace(/^D-/u, 'BC-')}-${String(rang)}`;

export const objetDuBon = (numero: string): string => `Commande ${numero}`;

/** Le corps du mail qui accompagne le bon : écrit d'avance, il ne dit rien que le bon ne dise. */
export const texteDuBon = (numero: string, devis: string): string =>
  [
    'Bonjour,',
    `Veuillez trouver ci-joint notre bon de commande ${numero}, pour le chantier de notre devis ${devis}.`,
    'Merci de nous confirmer la disponibilité des articles et la date de livraison.',
    'Cordialement,',
  ].join('\n\n');

export type RefusDeLExport =
  | { readonly kind: 'expediteur-non-autorise'; readonly adresse: string }
  | { readonly kind: 'aucun-classeur' }
  | { readonly kind: 'plusieurs-classeurs'; readonly fichiers: readonly string[] }
  | { readonly kind: 'classeur-illisible'; readonly fichier: string }
  | {
      readonly kind: 'export-modifie';
      readonly fichier: string;
      readonly details: readonly string[];
    }
  | { readonly kind: 'aucun-devis'; readonly fichier: string };

/** Un bon qui n'a pas pu être préparé, et pourquoi. */
export type BonRefuse =
  | { readonly kind: 'fournisseur-inconnu'; readonly devis: string; readonly fournisseur: string }
  | { readonly kind: 'bon-invalide'; readonly numero: string; readonly details: readonly string[] };

const A_LA_MAIN = 'Aucun bon de commande n’a été préparé : passez ces commandes à la main.';

export function messageDuRefusDeLExport(refus: RefusDeLExport): string {
  switch (refus.kind) {
    case 'expediteur-non-autorise':
      return `Export transféré par ${refus.adresse}, qui n’est pas autorisé à faire préparer des commandes. ${A_LA_MAIN}`;
    case 'aucun-classeur':
      return `Aucun classeur Excel joint : transférez l’export des devis signés, en .xlsx. ${A_LA_MAIN}`;
    case 'plusieurs-classeurs':
      return `Plusieurs classeurs joints (${refus.fichiers.map((f) => `« ${f} »`).join(', ')}) : transférez l’export seul. ${A_LA_MAIN}`;
    case 'classeur-illisible':
      return `« ${refus.fichier} » n’a pas pu être lu : le fichier est abîmé, ou n’est pas un classeur Excel. ${A_LA_MAIN}`;
    case 'export-modifie':
      return `« ${refus.fichier} » n’a pas la structure de l’export des devis signés (${refus.details.join(' ; ')}). Le logiciel de devis a peut-être changé son export : faites mettre à jour config/commandes.json. ${A_LA_MAIN}`;
    case 'aucun-devis':
      return `« ${refus.fichier} » ne contient aucune ligne de devis à commander. ${A_LA_MAIN}`;
  }
}

/**
 * Un devis signé dont la date de signature ne se lit pas : ses bons sont préparés, mais il n'est
 * pas compté au tableau de bord.
 */
export interface SignatureIllisible {
  readonly devis: string;
  readonly valeur: string;
}

/**
 * Les bons refusés d'un export dont les autres bons ont, eux, été préparés, et les devis dont la
 * signature n'a pas pu être notée.
 */
export function messageDesBonsRefuses(
  bons: readonly BonRefuse[],
  prepares: number,
  signatures: readonly SignatureIllisible[] = [],
): string {
  const details = bons.map((bon) =>
    bon.kind === 'fournisseur-inconnu'
      ? `devis ${bon.devis} : fournisseur « ${bon.fournisseur} » absent de config/commandes.json`
      : `${bon.numero} : ${bon.details.join(' ; ')}`,
  );
  const faits =
    prepares === 0
      ? 'Aucun bon n’a été préparé.'
      : `${String(prepares)} bon(s) préparé(s), en brouillon.`;
  return [
    faits,
    ...(details.length === 0 ? [] : [`Non préparés, à passer à la main : ${details.join(' ; ')}.`]),
    ...(signatures.length === 0
      ? []
      : [
          `Date de signature illisible, à compter à la main au tableau de bord : ${signatures.map(({ devis, valeur }) => `${devis} (« ${valeur} »)`).join(', ')}.`,
        ]),
  ].join(' ');
}
