import type { PieceJointe } from '@mailhelper/application';
import type { Correspondant, Courriel, IdDeCourriel } from '@mailhelper/domain';
import type {
  CleDeTraitement,
  DevisLu,
  EtatAnnonce,
  EtatDeCommande,
  EtatDeTraitement,
  Jour,
  RangDeRelance,
  Traitement,
} from '@relaismetier/domain';

/**
 * Le journal des courriels relevés : ce qui garantit qu'un courriel relu deux fois (n8n réessaie,
 * deux relevés se chevauchent) n'est traité qu'une fois. Contrat vérifié par
 * `verifierLeContratDuJournal`, pour la doublure en mémoire comme pour PostgreSQL.
 */
export interface JournalDesTraitements {
  /**
   * Inscrit les traitements dont la clé est encore inconnue, ignore les autres sans les modifier,
   * et renvoie les clés effectivement inscrites. Atomique par clé : deux inscriptions simultanées
   * de la même clé n'en retiennent qu'une.
   */
  inscrireLesNouveaux(traitements: readonly Traitement[]): Promise<ReadonlySet<CleDeTraitement>>;
  lire(cle: CleDeTraitement): Promise<Traitement | null>;
  /**
   * Réserve, jusqu'à `maintenant + duree`, les plus anciens courriels à trier de la boîte, et les
   * renvoie. Deux réservations simultanées sont disjointes : deux tris qui se chevauchent ne
   * traitent jamais le même courriel. Une réservation expirée (tri interrompu) est reprise.
   */
  reserverLesATrier(reservation: ReservationDeTri): Promise<readonly Traitement[]>;
  /** Enregistre l'issue du tri d'un courriel réservé, et lève sa réservation. */
  terminer(cle: CleDeTraitement, etat: EtatDeTraitement): Promise<void>;
}

export interface ReservationDeTri {
  readonly boite: string;
  readonly limite: number;
  readonly maintenant: number;
  readonly dureeEnMillisecondes: number;
}

/**
 * Décide si un courriel attend une réponse (petit modèle). La réponse est une donnée externe,
 * renvoyée telle quelle (`unknown`) et validée par la couche application.
 */
export interface Trieur {
  trier(courriel: Courriel): Promise<unknown>;
}

/**
 * Classe la réponse d'un fournisseur à une commande (petit modèle) : sa nature et la date qu'elle
 * annonce. Validé par `schemaDeClassement` ; le numéro de la commande, lui, est lu dans le courriel.
 */
export interface ClasseurDeReponses {
  classer(courriel: Courriel): Promise<unknown>;
}

/** Rédige le corps d'une réponse à un courriel (modèle plus grand), validé de même. */
export interface Redacteur {
  rediger(courriel: Courriel): Promise<unknown>;
}

/**
 * Rédige le mail qui accompagne un devis, à partir des seuls champs lus dans son PDF (jamais du
 * PDF brut). Réponse validée par `schemaDeRedaction`, comme pour la rédaction des réponses.
 */
export interface RedacteurDAccompagnement {
  rediger(devis: DevisLu): Promise<unknown>;
}

/**
 * Les alertes déjà envoyées, par cause : de quoi n'en envoyer qu'une par heure. Contrat vérifié par
 * `verifierLeContratDuJournalDesAlertes`.
 */
export interface JournalDesAlertes {
  /**
   * Compte une occurrence de la cause et dit si une alerte est due (règle du domaine,
   * `alerteDue`) ; si oui, la marque envoyée à `maintenant`. Atomique : deux pannes simultanées de
   * même cause ne donnent qu'une alerte.
   */
  enregistrer(
    cause: string,
    maintenant: number,
  ): Promise<{ readonly due: boolean; readonly occurrences: number }>;
}

/** Un devis trouvé dans le dossier « Envoyés » d'une boîte : il ouvre une séquence de relance. */
export interface EnvoiDeDevis {
  readonly boite: string;
  /** Identifiant du message envoyé dans la boîte, d'où partira la relance. */
  readonly idCourriel: IdDeCourriel;
  readonly envoyeLe: number;
  /** Les champs lus dans le PDF joint ; `numero` identifie la séquence. */
  readonly devis: DevisLu;
}

/** Un message reçu d'un client qui a un devis en suivi : il arrête sa séquence. */
export interface MessageDUnClient {
  readonly boite: string;
  readonly idCourriel: string;
  /** Adresse de l'expéditeur, en minuscules. */
  readonly de: string;
  readonly recuLe: number;
}

export interface RelanceFaite {
  readonly rang: RangDeRelance;
  readonly faiteLe: number;
}

/** Tous les faits connus d'un devis : de quoi recalculer sa séquence (`sequenceDeRelance`). */
export interface DevisEnSuivi {
  /** Le premier envoi du devis : un devis renvoyé garde sa séquence. */
  readonly premierEnvoi: EnvoiDeDevis;
  readonly autresEnvois: readonly number[];
  /** Instants des messages reçus du client du devis, dans la même boîte. */
  readonly messagesDuClient: readonly number[];
  readonly relances: readonly RelanceFaite[];
}

export interface CleDeRelance {
  readonly boite: string;
  readonly numero: string;
  readonly rang: RangDeRelance;
}

/**
 * Les faits des relances : devis envoyés, messages des clients, relances faites. Aucune séquence
 * n'y est stockée, elle est recalculée à chaque fois. Contrat vérifié par
 * `verifierLeContratDuJournalDesRelances`, pour la doublure en mémoire comme pour PostgreSQL.
 */
export interface JournalDesRelances {
  /** Inscrit les envois encore inconnus (par boîte, message et numéro), ignore les autres. */
  inscrireLesEnvois(envois: readonly EnvoiDeDevis[]): Promise<void>;
  /** Inscrit les messages encore inconnus (par boîte et message), ignore les autres. */
  inscrireLesMessages(messages: readonly MessageDUnClient[]): Promise<void>;
  /** Les devis de la boîte envoyés pour la première fois depuis `depuis`, avec leurs faits. */
  lireLesDevisEnSuivi(boite: string, depuis: number): Promise<readonly DevisEnSuivi[]>;
  /**
   * Réserve une relance avant de la faire. Vrai si cet appel l'obtient ; faux si elle l'était
   * déjà. Atomique : de deux relèves simultanées, une seule obtient la relance.
   */
  reserverLaRelance(cle: CleDeRelance, faiteLe: number): Promise<boolean>;
  /** Libère une relance réservée dont le dépôt a échoué : elle sera retentée. */
  libererLaRelance(cle: CleDeRelance): Promise<void>;
}

/** Une relance prête à partir : le destinataire vient du devis, le texte du domaine. */
export interface RelanceAEnvoyer {
  readonly a: Correspondant;
  readonly objet: string;
  readonly corps: string;
}

/**
 * Envoie une relance au client, par SMTP. Le seul envoi automatique du projet : jamais une
 * réponse, seulement une relance, et seulement pour une boîte en mode envoi, interrupteur ouvert.
 */
export interface ExpediteurDeRelances {
  envoyer(relance: RelanceAEnvoyer): Promise<void>;
}

/** Un bon de commande préparé, en brouillon, pour un fournisseur. */
export interface CommandePreparee {
  /** « BC-2027-0001-2 » : unique, déduit du devis et du rang du fournisseur. */
  readonly numero: string;
  /** La boîte où le brouillon est déposé, d'où partira la commande. */
  readonly boite: string;
  readonly devis: string;
  /** Code du fournisseur, tel que décrit dans config/commandes.json. */
  readonly fournisseur: string;
  readonly a: string;
  readonly prepareeLe: number;
}

/**
 * Les commandes préparées : ce qui garantit qu'un bon n'est préparé qu'une fois, même si l'export
 * est transféré deux fois ou cumule les semaines. Contrat vérifié par
 * `verifierLeContratDuJournalDesCommandes`, pour la doublure en mémoire comme pour PostgreSQL.
 */
export interface JournalDesCommandes {
  /**
   * Réserve un bon avant de le préparer. Vrai si cet appel l'obtient ; faux s'il l'était déjà.
   * Atomique : de deux préparations simultanées, une seule obtient le bon.
   */
  reserverLaCommande(commande: CommandePreparee): Promise<boolean>;
  /** Libère un bon dont la préparation a échoué : il sera retenté. */
  libererLaCommande(numero: string): Promise<void>;
  /** Les commandes de la boîte et leur suivi, de la plus ancienne à la plus récente. */
  lireLesCommandes(boite: string): Promise<readonly CommandeSuivie[]>;
  /**
   * Enregistre ce qu'une réponse du fournisseur dit de la commande, si elle est plus récente que
   * la dernière enregistrée ; sinon ne change rien. Vrai si la commande a été mise à jour. Les
   * réponses peuvent donc être traitées dans n'importe quel ordre, et rejouées.
   */
  enregistrerLaReponse(numero: string, etat: EtatSuivi, reponseLe: number): Promise<boolean>;
  /** Note l'envoi du bon par l'équipe (vu dans « Envoyés ») : le premier envoi est gardé. */
  noterLEnvoi(numero: string, envoi: EnvoiDeCommande): Promise<void>;
  /** Note un message du fournisseur qui cite la commande : le plus récent est gardé. */
  noterDesNouvelles(numero: string, recuLe: number): Promise<void>;
  /**
   * Réserve une relance de la commande avant de la faire. Vrai si cet appel l'obtient ; faux si
   * elle l'était déjà, ou si la commande est inconnue. Atomique, comme pour les devis.
   */
  reserverLaRelance(numero: string, rang: RangDeRelance, faiteLe: number): Promise<boolean>;
  /** Libère une relance dont le dépôt ou l'envoi a échoué : elle sera retentée. */
  libererLaRelance(numero: string, rang: RangDeRelance): Promise<void>;
}

/** Le bon tel qu'il est parti : le message des « Envoyés », d'où partira la relance. */
export interface EnvoiDeCommande {
  readonly idCourriel: IdDeCourriel;
  readonly envoyeLe: number;
}

/** Un état annoncé par le fournisseur : tout, sauf « préparée ». */
export type EtatSuivi = EtatAnnonce;

/** Une commande, et ce que son fournisseur en a dit en dernier. */
export interface CommandeSuivie extends CommandePreparee {
  readonly etat: EtatDeCommande;
  /** Instant de la réponse qui a donné cet état, ou null sans réponse. */
  readonly reponseLe: number | null;
  /** Le premier envoi du bon, ou null tant que l'équipe ne l'a pas envoyé. */
  readonly envoi: EnvoiDeCommande | null;
  /** Le dernier message du fournisseur qui cite la commande, quel qu'il soit, ou null. */
  readonly nouvellesLe: number | null;
  readonly relances: readonly RelanceFaite[];
}

/** Un rappel ou une confirmation, réservé avant d'être déposé en brouillon. */
export interface CourrierReserve {
  /** `cleDuCourrier` : un rappel par échéance, une confirmation par rendez-vous. */
  readonly cle: string;
  /** La boîte où le brouillon est déposé. */
  readonly boite: string;
  readonly contrat: string;
  readonly prepareLe: number;
}

/**
 * Les rappels et confirmations préparés : ce qui garantit qu'aucun n'est préparé deux fois, d'un
 * export au suivant. Contrat vérifié par `verifierLeContratDuJournalDesRappels`, pour la doublure
 * en mémoire comme pour PostgreSQL.
 */
export interface JournalDesRappels {
  /**
   * Réserve un courrier avant de le déposer. Vrai si cet appel l'obtient ; faux s'il l'était déjà.
   * Atomique : de deux préparations simultanées, une seule obtient le courrier.
   */
  reserverLeCourrier(courrier: CourrierReserve): Promise<boolean>;
  /** Libère un courrier dont le dépôt a échoué : il sera retenté. */
  libererLeCourrier(cle: string): Promise<void>;
}

/** Un devis signé, lu dans l'export des devis signés : il compte au tableau de bord. */
export interface SignatureDeDevis {
  readonly devis: string;
  readonly signeLe: Jour;
}

/** Ce que la lecture de l'export des devis signés retient pour le tableau de bord. */
export interface RegistreDesSignatures {
  /** Note les signatures encore inconnues ; un devis déjà noté garde sa première date. */
  noterLesSignatures(signatures: readonly SignatureDeDevis[]): Promise<void>;
}

/** Les faits que compte le tableau de bord, à partir d'un instant et d'un jour donnés. */
export interface FaitsDuTableauDeBord {
  /** Instant du premier envoi de chaque devis, toutes boîtes : un devis renvoyé compte une fois. */
  readonly envois: readonly number[];
  /** Instant de chaque relance de devis faite ; celles des commandes ne comptent pas. */
  readonly relances: readonly number[];
  /** Jour de chaque signature notée. */
  readonly signatures: readonly Jour[];
}

/**
 * Les faits du tableau de bord, et les semaines déjà envoyées : ce qui garantit qu'un tableau ne
 * part qu'une fois, même si n8n rejoue le déclenchement. Contrat vérifié par
 * `verifierLeContratDuJournalDuTableauDeBord`, pour la doublure en mémoire comme pour PostgreSQL.
 */
export interface JournalDuTableauDeBord extends RegistreDesSignatures {
  /** Les envois et relances à partir de `instant`, les signatures à partir de `jour`. */
  lireLesFaits(depuis: {
    readonly instant: number;
    readonly jour: Jour;
  }): Promise<FaitsDuTableauDeBord>;
  /**
   * Réserve l'envoi du tableau de la semaine (par son lundi). Vrai si cet appel l'obtient ; faux
   * s'il l'était déjà. Atomique : de deux déclenchements simultanés, un seul envoie.
   */
  reserverLaSemaine(lundi: Jour, envoyeLe: number): Promise<boolean>;
  /** Libère une semaine dont l'envoi a échoué : il sera retenté. */
  libererLaSemaine(lundi: Jour): Promise<void>;
}

/** Le tableau de bord prêt à partir, le classeur joint. */
export interface TableauAEnvoyer {
  readonly a: readonly Correspondant[];
  readonly objet: string;
  readonly corps: string;
  readonly classeur: PieceJointe;
}

/** Envoie le tableau de bord à la direction, par SMTP : un message interne, jamais à un client. */
export interface ExpediteurDuTableauDeBord {
  envoyer(tableau: TableauAEnvoyer): Promise<void>;
}
