// Doublures et contrats de la couche application : réservés aux tests (règle
// production-independante-des-tests).
export {
  unTraitement,
  verifierLeContratDuJournal,
  type FabriqueDeJournal,
} from './contratDuJournal.js';
export { JournalEnMemoire, journalEnPanne } from './journalEnMemoire.js';
export {
  ClasseurScripte,
  RedacteurDAccompagnementScripte,
  RedacteurScripte,
  TrieurScripte,
} from './modeles.js';
export { JournalDesAlertesEnMemoire, verifierLeContratDuJournalDesAlertes } from './alertes.js';
export {
  apres,
  ligne,
  MODELE,
  unLecteur,
  unPdf,
  unTexte,
  type ContenuDUnDevis,
} from './devisDeTest.js';
export {
  JournalDesRelancesEnMemoire,
  unDevisLu,
  unEnvoiDeDevis,
  verifierLeContratDuJournalDesRelances,
} from './relances.js';
export {
  JournalDesCommandesEnMemoire,
  suivie,
  uneCommande,
  verifierLeContratDuJournalDesCommandes,
} from './commandes.js';
export {
  JournalDesRappelsEnMemoire,
  unCourrierReserve,
  verifierLeContratDuJournalDesRappels,
} from './rappels.js';
export {
  JournalDuTableauDeBordEnMemoire,
  verifierLeContratDuJournalDuTableauDeBord,
} from './tableauDeBord.js';
