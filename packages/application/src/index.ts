// API publique de la couche application : cas d'usage, ports et schémas zod des échanges.
export {
  creerLesCasDUsageDesBoites,
  FENETRE_DE_RELEVE_EN_HEURES,
  LIMITE_DE_RELEVE,
  LIMITE_DE_VERIFICATION,
  type BoiteGeree,
  type CasDUsageDesBoites,
  type CompteRenduDeReleve,
  type ConnexionVerifiee,
  type DependancesDesBoites,
  type DescriptionDeBoite,
  type ProblemeDeConnexion,
} from './boites.js';
export type { JournalDesTraitements } from './ports.js';
export type { Redacteur, RedacteurDAccompagnement, ReservationDeTri, Trieur } from './ports.js';
export {
  accompagnerLeDevis,
  lireLeDevisJoint,
  lireLeDevisTransfere,
  schemaDuDevis,
  type AccompagnementDesDevis,
  type DependancesDeLAccompagnement,
  type DevisAAccompagner,
  type LectureDesDevis,
  type RefusDuDevisJoint,
} from './accompagnement.js';
export {
  schemaDeClassement,
  schemaDeRedaction,
  schemaDeTri,
  type Classement,
  type Redaction,
  type Tri,
} from './schemasDuModele.js';
export {
  creerLeTri,
  DUREE_DE_RESERVATION_EN_MILLISECONDES,
  LIMITE_DE_TRI,
  type CasDUsageDuTri,
  type CompteRenduDeTri,
  type DependancesDuTri,
  type Modeles,
} from './tri.js';
export { deciderDuTri, type DecisionDuTri } from './decision.js';
export {
  creerLesAlertes,
  type Alerte,
  type CasDUsageDesAlertes,
  type SignalementDePanne,
} from './alertes.js';
export type { JournalDesAlertes } from './ports.js';
export {
  creerLesRelances,
  DUREE_DE_SUIVI_EN_JOURS,
  type CasDUsageDesRelances,
  type CompteRenduDesRelances,
  type DependancesDesRelances,
} from './relances.js';
export type {
  CleDeRelance,
  DevisEnSuivi,
  EnvoiDeDevis,
  ExpediteurDeRelances,
  JournalDesRelances,
  MessageDUnClient,
  RelanceAEnvoyer,
  RelanceFaite,
} from './ports.js';
export { regrouperLesDevisEnSuivi } from './devisEnSuivi.js';
export {
  COLONNES_DES_DEVIS_SIGNES,
  preparerLesCommandes,
  type DependancesDesCommandes,
  type FournisseurConnu,
  type PreparationDesCommandes,
} from './commandes.js';
export type {
  ClasseurDeReponses,
  CommandePreparee,
  CommandeSuivie,
  EnvoiDeCommande,
  EtatSuivi,
  JournalDesCommandes,
} from './ports.js';
export { decrireLErreurDeFormulaire, decrireLeChangement } from './erreursDeFormulaire.js';
export {
  COLONNES_DES_CONTRATS,
  preparerLesRappels,
  type DependancesDesRappels,
  type PreparationDesRappels,
} from './rappels.js';
export type { CourrierReserve, JournalDesRappels } from './ports.js';
export {
  COLONNES_DES_SEMAINES,
  creerLeTableauDeBord,
  EMPREINTE_DES_SEMAINES,
  PARAMETRES_DU_TABLEAU,
  SOURCE_DES_SEMAINES,
  type CasDUsageDuTableauDeBord,
  type CompteRenduDuTableauDeBord,
  type ConfigurationDuTableauDeBord,
  type DependancesDuTableauDeBord,
  type ProblemeDuTableauDeBord,
} from './tableauDeBord.js';
export type {
  ExpediteurDuTableauDeBord,
  FaitsDuTableauDeBord,
  JournalDuTableauDeBord,
  RegistreDesSignatures,
  SignatureDeDevis,
  TableauAEnvoyer,
} from './ports.js';
