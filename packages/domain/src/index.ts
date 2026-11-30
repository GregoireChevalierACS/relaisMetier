// API publique du domaine. Chaque concept arrive avec la phase qui en a besoin (voir ROADMAP.md).
export {
  apresUnEchec,
  cleDeTraitement,
  etatInitial,
  tentativesDe,
  TENTATIVES_MAXIMALES,
  type CleDeTraitement,
  type EtatDeTraitement,
  type Traitement,
} from './Traitement.js';
export {
  alerteDue,
  causeDeLaPanne,
  INTERVALLE_ENTRE_DEUX_ALERTES_EN_MILLISECONDES,
  LONGUEUR_MAXIMALE_D_UNE_CAUSE,
  type PanneDeWorkflow,
} from './Alerte.js';
export {
  expediteurAutorise,
  messageDuRefus,
  objetDuBrouillon,
  totauxCoherents,
  type DevisLu,
  type RefusDuDevis,
} from './Accompagnement.js';
export {
  ajouterJours,
  dimancheDePaques,
  estOuvre,
  heureDans,
  jourDans,
  joursFeries,
  premierJourOuvre,
  type Absence,
  type Calendrier,
  type Jour,
} from './Calendrier.js';
export {
  ECART_MINIMAL_EN_JOURS,
  envoiPossible,
  HEURES_D_ENVOI,
  relanceDue,
  RELANCES,
  sequenceDeRelance,
  type FaitDeRelance,
  type RangDeRelance,
  type SequenceDeRelance,
} from './SequenceDeRelance.js';
export {
  dateEnToutesLettres,
  finDeValidite,
  objetDeLaRelance,
  objetDeLaRelanceDeCommande,
  texteDeLaRelance,
  texteDeLaRelanceDeCommande,
} from './TexteDeRelance.js';
export {
  messageDesBonsRefuses,
  messageDuRefusDeLExport,
  numeroDuBon,
  objetDuBon,
  texteDuBon,
  type BonRefuse,
  type RefusDeLExport,
} from './Commande.js';
export {
  descriptionDuSuivi,
  issueDeLaReponse,
  numerosCites,
  type ClassementDeReponse,
  type EtatAnnonce,
  type EtatDeCommande,
  type IssueDeLaReponse,
} from './SuiviDeCommande.js';
export {
  cleDuCourrier,
  courriersDuContrat,
  echeanceDuContrat,
  heureEnToutesLettres,
  lireUneHeure,
  lireUnJour,
  messageDesContratsRefuses,
  messageDuRefusDesContrats,
  moisSuivant,
  objetDuCourrier,
  rendezVousEnToutesLettres,
  texteDuCourrier,
  type ContratLu,
  type ContratRefuse,
  type CourrierDuContrat,
  type RefusDesContrats,
  type RendezVous,
} from './Rappel.js';
