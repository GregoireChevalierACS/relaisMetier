import type { ErreurDePreparationDeFormulaire } from '@findandfill/application';
import type { ChangementStructure, TypeDeValeur } from '@findandfill/domain';

// Les erreurs de FindAndFill, dites avec les mots de l'utilisateur : elles finissent dans le
// message laissé à l'équipe (compte rendu du tri, dans n8n).

const entreGuillemets = (textes: readonly string[]): string =>
  textes.map((texte) => `« ${texte} »`).join(', ');

export function decrireLeChangement(changement: ChangementStructure): string {
  switch (changement.nature) {
    case 'onglet-introuvable':
      return `onglet « ${changement.onglet} » introuvable (onglets présents : ${entreGuillemets(changement.ongletsDisponibles)})`;
    case 'entetes-introuvables':
      return 'ligne d’en-têtes introuvable';
    case 'colonnes-ajoutees':
      return `colonnes ajoutées : ${entreGuillemets(changement.colonnes)}`;
    case 'colonnes-supprimees':
      return `colonnes disparues : ${entreGuillemets(changement.colonnes)}`;
    case 'colonnes-deplacees':
      return `colonnes déplacées : ${entreGuillemets(changement.colonnes)}`;
  }
}

const TYPES: Readonly<Record<TypeDeValeur, string>> = {
  texte: 'un texte',
  nombre: 'un nombre',
  montant: 'un montant',
  date: 'une date',
};

export function decrireLErreurDeFormulaire(erreur: ErreurDePreparationDeFormulaire): string {
  switch (erreur.nature) {
    case 'fichier-illisible':
      return `« ${erreur.fichier} » illisible`;
    case 'source-absente':
      return `source « ${erreur.source} » absente`;
    case 'structure-modifiee':
      return `export modifié (${erreur.changements.map(decrireLeChangement).join(', ')})`;
    case 'parametre-manquant':
      return `paramètre « ${erreur.parametre} » manquant`;
    case 'source-inconnue':
      return `source « ${erreur.source} » inconnue du modèle`;
    case 'colonne-inconnue':
      return `colonne « ${erreur.colonne} » inconnue`;
    case 'onglet-cible-introuvable':
      return `onglet « ${erreur.onglet} » absent du gabarit`;
    case 'aucune-ligne':
      return `rien à écrire pour « ${erreur.element} »`;
    case 'plusieurs-lignes':
      return `plusieurs lignes pour « ${erreur.element} » (lignes ${erreur.lignes.join(', ')})`;
    case 'trop-de-lignes':
      return `${String(erreur.lignes)} articles, pour ${String(erreur.capacite)} lignes dans le gabarit`;
    case 'valeur-illisible':
      return `ligne ${String(erreur.ligne)}, « ${erreur.colonne} » : « ${erreur.valeur} » n’est pas ${TYPES[erreur.type]}`;
    case 'cible-formule':
      return `la cellule ${erreur.adresse} du gabarit contient une formule`;
    case 'cible-en-double':
      return `la cellule ${erreur.adresse} du gabarit est remplie deux fois`;
  }
}
