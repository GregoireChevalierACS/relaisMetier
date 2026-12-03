import { ENTREPRISE, FOURNISSEURS } from './entreprise.js';
import { nouveauClasseur, normaliser } from './excel.js';

// Les gabarits, tels que l'entreprise les aurait faits dans Excel : le bon de commande standard,
// celui que Distri'Therm demande à ses clients d'utiliser (phase 6), et le tableau de bord
// hebdomadaire (phase 7). Fictifs et générés, pour que leurs octets soient reproductibles ;
// versionnés dans config/gabarits/, que le service remplit avec les modèles de config/modeles/.

export const GABARITS = {
  standard: 'bon-de-commande.xlsx',
  distritherm: 'bon-de-commande-distritherm.xlsx',
  tableauDeBord: 'tableau-de-bord.xlsx',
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

const DATE = 'dd/mm/yyyy';

/**
 * Le tableau de bord : la semaine écoulée (lignes 4 à 8), les huit dernières semaines (lignes 12 à
 * 19), et leurs totaux en formules, que le remplissage n'écrase jamais.
 */
export async function gabaritDuTableauDeBord(): Promise<Buffer> {
  const classeur = nouveauClasseur();
  const tableau = classeur.addWorksheet('Tableau de bord');
  tableau.columns = [{ width: 18 }, { width: 14 }, { width: 15 }, { width: 16 }, { width: 14 }];
  tableau.getCell('A1').value = 'TABLEAU DE BORD HEBDOMADAIRE';
  tableau.getCell('A1').font = { bold: true, size: 16 };
  tableau.getCell('A2').value = ENTREPRISE.nom;
  const entete: readonly [string, string][] = [
    ['A4', 'Semaine du'],
    ['A5', 'au'],
    ['A6', 'Devis envoyés'],
    ['A7', 'Relances faites'],
    ['A8', 'Devis signés'],
  ];
  for (const [adresse, libelle] of entete) {
    tableau.getCell(adresse).value = libelle;
    tableau.getCell(adresse).font = GRAS;
  }
  tableau.getCell('B4').numFmt = DATE;
  tableau.getCell('B5').numFmt = DATE;
  tableau.getCell('A10').value = 'Les huit dernières semaines';
  tableau.getCell('A10').font = GRAS;
  tableau.getRow(11).values = [
    'Semaine du',
    'au',
    'Devis envoyés',
    'Relances faites',
    'Devis signés',
  ];
  tableau.getRow(11).font = GRAS;
  for (let ligne = 12; ligne <= 19; ligne += 1) {
    tableau.getCell(`A${String(ligne)}`).numFmt = DATE;
    tableau.getCell(`B${String(ligne)}`).numFmt = DATE;
  }
  tableau.getCell('A20').value = 'Total';
  tableau.getCell('A20').font = GRAS;
  for (const colonne of ['C', 'D', 'E']) {
    tableau.getCell(`${colonne}20`).value = { formula: `SUM(${colonne}12:${colonne}19)` };
  }
  return normaliser(await classeur.xlsx.writeBuffer());
}

export const genererLesGabarits = async (): Promise<ReadonlyMap<string, Buffer>> =>
  new Map([
    [GABARITS.standard, await gabaritStandard()],
    [GABARITS.distritherm, await gabaritDistritherm()],
    [GABARITS.tableauDeBord, await gabaritDuTableauDeBord()],
  ]);
