import { ENTREPRISE, FOURNISSEURS } from './entreprise.js';
import { nouveauClasseur, normaliser } from './excel.js';

// Les gabarits des bons de commande (phase 6), tels que l'entreprise les aurait faits dans Excel :
// un bon standard, et celui que Distri'Therm demande à ses clients d'utiliser. Fictifs et
// générés, pour que leurs octets soient reproductibles ; versionnés dans config/gabarits/, que le
// service remplit avec les modèles de config/modeles/.

export const GABARITS = {
  standard: 'bon-de-commande.xlsx',
  distritherm: 'bon-de-commande-distritherm.xlsx',
} as const;

const GRAS = { bold: true } as const;

/** Le bon standard : en-tête, articles des lignes 12 à 31, et le total des quantités en formule. */
export async function gabaritStandard(): Promise<Buffer> {
  const classeur = nouveauClasseur();
  const bon = classeur.addWorksheet('Bon de commande');
  bon.columns = [{ width: 18 }, { width: 52 }, { width: 12 }];
  bon.getCell('A1').value = 'BON DE COMMANDE';
  bon.getCell('A1').font = { bold: true, size: 16 };
  bon.getCell('A2').value = `${ENTREPRISE.nom}, ${ENTREPRISE.adresse.join(', ')}`;
  const entete: readonly [string, string][] = [
    ['A4', 'N° de commande'],
    ['A5', 'Date'],
    ['A6', 'Fournisseur'],
    ['A7', 'Chantier'],
    ['A8', 'Client'],
    ['A9', 'Devis'],
  ];
  for (const [adresse, libelle] of entete) {
    bon.getCell(adresse).value = libelle;
    bon.getCell(adresse).font = GRAS;
  }
  bon.getRow(11).values = ['Référence', 'Désignation', 'Quantité'];
  bon.getRow(11).font = GRAS;
  bon.getCell('B33').value = 'Total des quantités';
  bon.getCell('C33').value = { formula: 'SUM(C12:C31)' };
  bon.getCell('A35').value =
    `Livraison : ${ENTREPRISE.adresse.join(', ')}. Merci de confirmer la disponibilité et le délai.`;
  return normaliser(await classeur.xlsx.writeBuffer());
}

/** Le bon de Distri'Therm : sa propre mise en page, code article avant la quantité et le libellé. */
export async function gabaritDistritherm(): Promise<Buffer> {
  const classeur = nouveauClasseur();
  const bon = classeur.addWorksheet('Commande');
  bon.columns = [{ width: 4 }, { width: 16 }, { width: 8 }, { width: 50 }];
  bon.getCell('B1').value = `${FOURNISSEURS.distritherm.nom} : bon de commande client`;
  bon.getCell('B1').font = { bold: true, size: 14 };
  const entete: readonly [string, string][] = [
    ['B3', 'Client'],
    ['B4', 'Votre référence'],
    ['B5', 'Date'],
    ['B6', 'Réf. chantier'],
  ];
  for (const [adresse, libelle] of entete) {
    bon.getCell(adresse).value = libelle;
    bon.getCell(adresse).font = GRAS;
  }
  bon.getCell('C3').value = ENTREPRISE.nom;
  bon.getRow(8).values = ['', 'Code article', 'Qté', 'Libellé'];
  bon.getRow(8).font = GRAS;
  bon.getCell('B24').value = `Commande à adresser à ${FOURNISSEURS.distritherm.courriel}`;
  return normaliser(await classeur.xlsx.writeBuffer());
}

export const genererLesGabarits = async (): Promise<ReadonlyMap<string, Buffer>> =>
  new Map([
    [GABARITS.standard, await gabaritStandard()],
    [GABARITS.distritherm, await gabaritDistritherm()],
  ]);
