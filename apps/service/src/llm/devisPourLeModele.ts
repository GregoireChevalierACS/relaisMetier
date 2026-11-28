import type { DevisLu } from '@relaismetier/domain';

const EUROS = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

/** 513363 centimes → « 5 133,63 € », avec les espaces insécables de l'usage français. */
export const enEuros = (centimes: number): string => EUROS.format(centimes / 100);

/** « 2027-02-01 » → « 01/02/2027 ». */
const enDateFrancaise = (iso: string): string => iso.split('-').reverse().join('/');

/**
 * Un champ lu dans un PDF qui fermerait la balise pourrait se faire passer pour la fin des données
 * et glisser une consigne : toute balise devis du texte est neutralisée.
 */
export const neutraliserLaBaliseDevis = (texte: string): string =>
  texte.replace(/<(\/?devis\b)/giu, '‹$1');

/**
 * Le devis tel que le modèle le lit : les seuls champs lus dans le PDF, encadrés dans une balise
 * qu'il ne peut pas fermer. Ni le PDF, ni le courriel transféré, ni l'adresse du client ne lui
 * sont montrés.
 */
export function devisPourLeModele(devis: DevisLu): string {
  const aides = devis.totalTtc - devis.resteACharge;
  return [
    '<devis>',
    `Numéro : ${neutraliserLaBaliseDevis(devis.numero)}`,
    `Date : ${enDateFrancaise(devis.date)}`,
    `Validité : ${String(devis.validiteEnJours)} jours`,
    `Objet : ${neutraliserLaBaliseDevis(devis.objet)}`,
    `Client : ${neutraliserLaBaliseDevis(devis.client)}`,
    `Total HT : ${enEuros(devis.totalHt)}`,
    `Total TTC : ${enEuros(devis.totalTtc)}`,
    ...(aides > 0
      ? [
          `Aides estimées déduites : ${enEuros(aides)}`,
          `Reste à charge : ${enEuros(devis.resteACharge)}`,
        ]
      : []),
    '</devis>',
  ].join('\n');
}
