import { createHash } from 'node:crypto';

import { creerAlea } from './alea.js';
import { bonsAttendus, type BonAttendu } from './bons.js';
import {
  FICHIER_DE_L_EXPORT_TRANSFERE,
  instantDEnvoiDesBons,
  messageIdDuBonEnvoye,
  versEmlDuBonEnvoye,
  messageIdDuTransfertDeLExport,
  versEmlDuTransfertDeLExport,
} from './commandes.js';
import {
  courriersAttendus,
  fichierDeLExportDesContrats,
  instantDuTransfertDesContrats,
  messageIdDuTransfertDesContrats,
  versEmlDuTransfertDesContrats,
  type CourrierAttendu,
  type EtatDuContrat,
} from './contrats.js';
import { genererLesCourriels, type AttenduDeCourriel } from './courriels.js';
import { JOUR_DE_REFERENCE, versIso } from './dates.js';
import { messageId, versEml } from './eml.js';
import { BOITES, ENTREPRISE, type Boite } from './entreprise.js';
import { instantDEnvoi, messageIdDEnvoi, versEmlDEnvoi } from './envoyes.js';
import { exporterLesContrats, exporterLesDevisSignes, ONGLETS } from './excel.js';
import { genererLeModele, type Devis, type DevisSigne } from './modele.js';
import { genererLeDevisPdf } from './pdf.js';
import {
  instantDeLaReponse,
  joursDeRelance,
  joursDeRelanceDepuis,
  messageIdDeReponse,
  versEmlDeReponse,
} from './reponses.js';
import { tableauDeBordAttendu, type TableauDeBordAttendu } from './tableauDeBord.js';
import { messageIdDeTransfert, versEmlDeTransfert } from './transferts.js';

export const GRAINE_PAR_DEFAUT = 42;

export const FICHIER_DU_MANIFESTE = 'attendus.json';

export const CHEMINS = {
  courriel: (boite: Boite, numero: number): string =>
    `courriels/${boite}/${String(numero).padStart(3, '0')}.eml`,
  devis: (numero: string): string => `devis/${numero}.pdf`,
  variante: (numero: string): string => `devis/variantes/${numero}--mise-en-page-modifiee.pdf`,
  envoi: (numero: string): string => `envoyes/devis/${numero}.eml`,
  reponse: (numero: string): string => `reponses/devis/${numero}.eml`,
  transfert: (fichier: string): string => `transferts/${fichier.replace(/.pdf$/, '')}.eml`,
  transfertDeLExport: 'transferts/devis-signes.eml',
  bonEnvoye: (numero: string): string => `envoyes/commandes/${numero}.eml`,
  devisSignes: 'exports/devis-signes.xlsx',
  contrats: (mois: string): string => `exports/${fichierDeLExportDesContrats(mois)}`,
  transfertDesContrats: (mois: string): string => `transferts/contrats-entretien-${mois}.eml`,
} as const;

export interface CourrielAttendu {
  readonly fichier: string;
  readonly boite: Boite;
  readonly messageId: string;
  readonly objet: string;
  readonly attendu: AttenduDeCourriel;
}

/** Un message du dossier « Envoyés » : l'envoi d'un devis à son client, PDF joint. */
export interface EnvoiAttendu {
  readonly fichier: string;
  readonly boite: Boite;
  readonly messageId: string;
  readonly devis: string;
  readonly destinataire: string;
  /** Instant d'envoi, ISO 8601 UTC. */
  readonly envoyeLe: string;
}

/** La réponse d'un client à son devis, reçue dans devis@ : elle arrête ses relances. */
export interface ReponseAttendue {
  readonly fichier: string;
  readonly boite: 'devis';
  readonly messageId: string;
  readonly devis: string;
  readonly de: string;
  /** Instant de réception, ISO 8601 UTC. */
  readonly recueLe: string;
}

/**
 * Les relances d'un devis, un relevé par jour en semaine : les jours où chacune doit être faite,
 * en brouillon dans devis@ ou envoyée au client, jusqu'à la réponse du client.
 */
export interface RelancesAttendues {
  readonly devis: string;
  readonly boite: 'devis';
  readonly a: string;
  readonly jours: readonly string[];
}

/**
 * Un devis transféré à envoi-devis@, PDF joint, et ce qu'il doit donner : un brouillon dans la
 * boîte devis@, adressé au client du devis avec le PDF joint, ou le refus de la mise en page.
 */
export interface TransfertAttendu {
  readonly fichier: string;
  readonly boite: 'envoi-devis';
  readonly messageId: string;
  readonly devis: string;
  /** Nom du PDF joint au transfert. */
  readonly pieceJointe: string;
  readonly attendu:
    | {
        readonly brouillon: {
          readonly boite: 'devis';
          readonly a: string;
          readonly pieceJointe: string;
        };
      }
    | { readonly refus: 'mise-en-page-inconnue' };
}

/**
 * L'export des devis signés transféré à envoi-commandes@ : il doit donner, dans commandes@, un bon
 * de commande par devis signé et par fournisseur, en brouillon, le bon rempli joint.
 */
export interface TransfertDeLExportAttendu {
  readonly fichier: string;
  readonly boite: 'envoi-commandes';
  readonly messageId: string;
  readonly pieceJointe: string;
  readonly attendu: { readonly bons: readonly BonAttendu[] };
}

/**
 * L'export des contrats d'un mois, transféré à envoi-contrats@ : les rappels et confirmations
 * qu'il doit faire préparer, en brouillon dans accueil@, sans ceux d'un transfert précédent.
 */
export interface TransfertDesContratsAttendu {
  readonly fichier: string;
  readonly boite: 'envoi-contrats';
  readonly messageId: string;
  readonly pieceJointe: string;
  /** Instant de réception, ISO 8601 UTC. */
  readonly recuLe: string;
  readonly attendu: {
    readonly boite: 'accueil';
    readonly courriers: readonly CourrierAttendu[];
  };
}

/** Un bon envoyé par l'équipe depuis commandes@ : il ouvre la relance de la commande. */
export interface BonEnvoye {
  readonly fichier: string;
  readonly boite: 'commandes';
  readonly messageId: string;
  readonly commande: string;
  readonly a: string;
  /** Instant d'envoi, ISO 8601 UTC. */
  readonly envoyeLe: string;
}

/** Les relances d'une commande sans nouvelles de son fournisseur, un relevé par jour. */
export interface RelancesDeCommandeAttendues {
  readonly commande: string;
  readonly boite: 'commandes';
  readonly a: string;
  readonly jours: readonly string[];
}

/** Un devis PDF et ce que sa lecture doit donner : ses champs, ou un refus de la mise en page. */
export type DevisAttendu =
  | { readonly fichier: string; readonly miseEnPage: 'reference'; readonly attendu: Devis }
  | {
      readonly fichier: string;
      readonly miseEnPage: 'variante';
      readonly numero: string;
      readonly attendu: { readonly refus: 'mise-en-page-inconnue' };
    };

export interface Manifeste {
  readonly graine: number;
  readonly mention: string;
  /** Jour où le jeu est relevé : tous ses faits lui sont antérieurs. */
  readonly jourDeReference: string;
  readonly boites: typeof BOITES;
  readonly courriels: readonly CourrielAttendu[];
  readonly envoyes: readonly EnvoiAttendu[];
  readonly reponsesAuxDevis: readonly ReponseAttendue[];
  readonly relances: readonly RelancesAttendues[];
  readonly transferts: readonly TransfertAttendu[];
  readonly transfertsDExports: readonly TransfertDeLExportAttendu[];
  readonly transfertsDesContrats: readonly TransfertDesContratsAttendu[];
  readonly bonsEnvoyes: readonly BonEnvoye[];
  readonly relancesDesCommandes: readonly RelancesDeCommandeAttendues[];
  readonly devis: readonly DevisAttendu[];
  readonly exports: {
    readonly devisSignes: {
      readonly fichier: string;
      readonly onglets: { readonly devis: string; readonly lignes: string };
      readonly attendu: readonly DevisSigne[];
    };
    readonly contrats: {
      readonly onglet: string;
      /** Un export par mois : les contrats, leur dernière visite et leur rendez-vous. */
      readonly parMois: readonly {
        readonly mois: string;
        readonly fichier: string;
        readonly attendu: readonly EtatDuContrat[];
      }[];
    };
  };
  /** Le tableau de bord du jour de référence, un lundi : chaque chiffre se recompte à la main. */
  readonly tableauDeBord: TableauDeBordAttendu;
  /** Empreinte SHA-256 de chaque fichier généré, manifeste exclu. */
  readonly empreintes: Readonly<Record<string, string>>;
}

export interface FichierGenere {
  readonly chemin: string;
  readonly contenu: Buffer;
}

export interface Jeu {
  readonly fichiers: readonly FichierGenere[];
  readonly manifeste: Manifeste;
}

const empreinte = (contenu: Buffer): string => createHash('sha256').update(contenu).digest('hex');

/** Génère tout le jeu en mémoire. Même graine, mêmes octets, manifeste compris. */
export async function genererLeJeu(graine: number): Promise<Jeu> {
  const alea = creerAlea(graine);
  const modele = genererLeModele(alea);
  const courriels = genererLesCourriels(alea, modele);
  // Le premier devis (remplacement de chaudière) existe aussi dans la mise en page modifiée.
  const devisEnVariante = modele.devis.slice(0, 1);

  const fichiers: FichierGenere[] = courriels.map((courriel) => ({
    chemin: CHEMINS.courriel(courriel.boite, courriel.numero),
    contenu: versEml(graine, courriel),
  }));
  const transferts: TransfertAttendu[] = [];
  const reponsesAuxDevis: ReponseAttendue[] = [];
  const relances: RelancesAttendues[] = [];
  const transferer = (devis: Devis, pdf: Buffer, attendu: TransfertAttendu['attendu']) => {
    const pieceJointe = 'refus' in attendu ? `${devis.numero}-v2.pdf` : `${devis.numero}.pdf`;
    const chemin = CHEMINS.transfert(pieceJointe);
    fichiers.push({ chemin, contenu: versEmlDeTransfert(graine, devis, pdf, pieceJointe) });
    transferts.push({
      fichier: chemin,
      boite: 'envoi-devis',
      messageId: messageIdDeTransfert(graine, pieceJointe),
      devis: devis.numero,
      pieceJointe,
      attendu,
    });
  };
  for (const devis of modele.devis) {
    const pdf = await genererLeDevisPdf(devis, 'reference');
    fichiers.push(
      { chemin: CHEMINS.devis(devis.numero), contenu: pdf },
      { chemin: CHEMINS.envoi(devis.numero), contenu: versEmlDEnvoi(graine, devis, pdf) },
    );
    const signe = modele.devisSignes.find(({ numero }) => numero === devis.numero) ?? null;
    if (signe !== null) {
      fichiers.push({
        chemin: CHEMINS.reponse(devis.numero),
        contenu: versEmlDeReponse(graine, devis, signe),
      });
      reponsesAuxDevis.push({
        fichier: CHEMINS.reponse(devis.numero),
        boite: 'devis',
        messageId: messageIdDeReponse(graine, devis.numero),
        devis: devis.numero,
        de: devis.client.courriel,
        recueLe: new Date(instantDeLaReponse(signe)).toISOString(),
      });
    }
    relances.push({
      devis: devis.numero,
      boite: 'devis',
      a: devis.client.courriel,
      jours: joursDeRelance(devis, signe),
    });
    transferer(devis, pdf, {
      brouillon: { boite: 'devis', a: devis.client.courriel, pieceJointe: `${devis.numero}.pdf` },
    });
  }
  for (const devis of devisEnVariante) {
    const pdf = await genererLeDevisPdf(devis, 'variante');
    fichiers.push({ chemin: CHEMINS.variante(devis.numero), contenu: pdf });
    transferer(devis, pdf, { refus: 'mise-en-page-inconnue' });
  }
  const devisSignes = await exporterLesDevisSignes(modele);
  fichiers.push(
    { chemin: CHEMINS.devisSignes, contenu: devisSignes },
    {
      chemin: CHEMINS.transfertDeLExport,
      contenu: versEmlDuTransfertDeLExport(graine, devisSignes),
    },
  );

  // Les contrats d'entretien, exportés et transférés chaque mois : rappels et confirmations.
  const exportsDesContrats: Manifeste['exports']['contrats']['parMois'][number][] = [];
  const transfertsDesContrats: TransfertDesContratsAttendu[] = [];
  for (const { contrats, courriers, ...transfert } of courriersAttendus(modele.contrats)) {
    const classeur = await exporterLesContrats(contrats);
    const fichier = CHEMINS.transfertDesContrats(transfert.mois);
    fichiers.push(
      { chemin: CHEMINS.contrats(transfert.mois), contenu: classeur },
      { chemin: fichier, contenu: versEmlDuTransfertDesContrats(graine, transfert, classeur) },
    );
    exportsDesContrats.push({
      mois: transfert.mois,
      fichier: CHEMINS.contrats(transfert.mois),
      attendu: contrats,
    });
    transfertsDesContrats.push({
      fichier,
      boite: 'envoi-contrats',
      messageId: messageIdDuTransfertDesContrats(graine, transfert.mois),
      pieceJointe: fichierDeLExportDesContrats(transfert.mois),
      recuLe: new Date(instantDuTransfertDesContrats(transfert.jour)).toISOString(),
      attendu: { boite: 'accueil', courriers },
    });
  }

  // Les bons, relus et envoyés par l'équipe le jour du transfert ; relancés sans nouvelles.
  const bons = bonsAttendus(modele);
  const jourDesBons = new Date(instantDEnvoiDesBons()).toISOString().slice(0, 10);
  const bonsEnvoyes = bons.map(({ numero, devis, a }): BonEnvoye => {
    const fichier = CHEMINS.bonEnvoye(numero);
    fichiers.push({ chemin: fichier, contenu: versEmlDuBonEnvoye(graine, numero, devis, a) });
    return {
      fichier,
      boite: 'commandes',
      messageId: messageIdDuBonEnvoye(graine, numero),
      commande: numero,
      a,
      envoyeLe: new Date(instantDEnvoiDesBons()).toISOString(),
    };
  });
  const reponsesDesFournisseurs = courriels.filter(
    ({ attendu }) => attendu.categorie === 'fournisseur',
  );
  const relancesDesCommandes = bons.map(({ numero, a }): RelancesDeCommandeAttendues => {
    // La première nouvelle du fournisseur arrête les relances, quelle qu'elle soit.
    const nouvelles = reponsesDesFournisseurs
      .filter(({ attendu }) => attendu.commande === numero)
      .map(({ envoyeLe }) => new Date(envoyeLe).toISOString().slice(0, 10))
      .sort();
    return {
      commande: numero,
      boite: 'commandes',
      a,
      jours: joursDeRelanceDepuis(jourDesBons, nouvelles[0] ?? null),
    };
  });

  const manifeste: Manifeste = {
    graine,
    mention: ENTREPRISE.mention,
    jourDeReference: JOUR_DE_REFERENCE,
    boites: BOITES,
    courriels: courriels.map((courriel) => ({
      fichier: CHEMINS.courriel(courriel.boite, courriel.numero),
      boite: courriel.boite,
      messageId: messageId(graine, courriel),
      objet: courriel.objet,
      attendu: courriel.attendu,
    })),
    envoyes: modele.devis.map((devis) => ({
      fichier: CHEMINS.envoi(devis.numero),
      boite: 'devis',
      messageId: messageIdDEnvoi(graine, devis.numero),
      devis: devis.numero,
      destinataire: devis.client.courriel,
      envoyeLe: new Date(instantDEnvoi(devis)).toISOString(),
    })),
    reponsesAuxDevis,
    relances,
    transferts,
    bonsEnvoyes,
    relancesDesCommandes,
    transfertsDesContrats,
    transfertsDExports: [
      {
        fichier: CHEMINS.transfertDeLExport,
        boite: 'envoi-commandes',
        messageId: messageIdDuTransfertDeLExport(graine),
        pieceJointe: FICHIER_DE_L_EXPORT_TRANSFERE,
        attendu: { bons },
      },
    ],
    devis: [
      ...modele.devis.map((devis): DevisAttendu => ({
        fichier: CHEMINS.devis(devis.numero),
        miseEnPage: 'reference',
        attendu: devis,
      })),
      ...devisEnVariante.map((devis): DevisAttendu => ({
        fichier: CHEMINS.variante(devis.numero),
        miseEnPage: 'variante',
        numero: devis.numero,
        attendu: { refus: 'mise-en-page-inconnue' },
      })),
    ],
    exports: {
      devisSignes: {
        fichier: CHEMINS.devisSignes,
        onglets: { devis: ONGLETS.devisSignes, lignes: ONGLETS.lignes },
        attendu: modele.devisSignes,
      },
      contrats: { onglet: ONGLETS.contrats, parMois: exportsDesContrats },
    },
    tableauDeBord: tableauDeBordAttendu({
      // Envoyés à 10 h à Paris : le même jour qu'en UTC.
      envois: modele.devis.map((devis) => versIso(instantDEnvoi(devis))),
      relances: relances.flatMap(({ jours }) => jours),
      signatures: modele.devisSignes.map(({ dateDeSignature }) => dateDeSignature),
    }),
    empreintes: Object.fromEntries(
      fichiers.map(({ chemin, contenu }) => [chemin, empreinte(contenu)]),
    ),
  };

  return {
    fichiers: [
      ...fichiers,
      {
        chemin: FICHIER_DU_MANIFESTE,
        contenu: Buffer.from(`${JSON.stringify(manifeste, null, 2)}\n`),
      },
    ],
    manifeste,
  };
}
