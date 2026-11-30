import { FOURNISSEURS, type CodeFournisseur } from './entreprise.js';
import type { Modele } from './modele.js';
import { etatAttendu, type EtatAttendu } from './suivi.js';

// Les bons de commande attendus (phase 6) : un par devis signé et par fournisseur dont il contient
// des articles, et l'état où les réponses du fournisseur doivent le laisser.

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
  /** L'état de la commande après les réponses de son fournisseur (scénario de suivi.ts). */
  readonly suivi: EtatAttendu | null;
}

/** Le numéro d'un bon, déduit du devis et du rang de son fournisseur : jamais deux fois le même. */
export const numeroDuBon = (devis: string, rang: number): string =>
  `${devis.replace(/^D-/, 'BC-')}-${String(rang)}`;

/** Les bons attendus de chaque devis signé, dans l'ordre de l'export, fournisseurs compris. */
export function bonsAttendus(modele: Modele): BonAttendu[] {
  const signes = new Set(modele.devisSignes.map(({ numero }) => numero));
  const bons = modele.devis
    .filter(({ numero }) => signes.has(numero))
    .flatMap((devis) => {
      const fournisseurs = [
        ...new Set(
          devis.lignes.flatMap(({ fournisseur }) => (fournisseur === null ? [] : [fournisseur])),
        ),
      ];
      return fournisseurs.map((fournisseur, index): Omit<BonAttendu, 'suivi'> => ({
        numero: numeroDuBon(devis.numero, index + 1),
        devis: devis.numero,
        fournisseur,
        a: FOURNISSEURS[fournisseur].courriel,
        articles: devis.lignes
          .filter((ligne) => ligne.fournisseur === fournisseur)
          .map(({ reference, designation, quantite }) => ({ reference, designation, quantite })),
      }));
    });
  return bons.map((bon, rang) => ({ ...bon, suivi: etatAttendu(rang, bons.length) }));
}
