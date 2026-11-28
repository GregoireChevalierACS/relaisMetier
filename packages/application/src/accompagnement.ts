import type { LecteurPdf } from '@findandfill/application';
import { lirePdfParZones, type ModeleDeLecturePdf } from '@findandfill/domain';
import type { DepositaireDeBrouillon, PieceJointe } from '@mailhelper/application';
import {
  creerCorrespondant,
  err,
  estUneAdresseSansLecteur,
  ok,
  type Correspondant,
  type Courriel,
  type Result,
} from '@mailhelper/domain';
import {
  expediteurAutorise,
  messageDuRefus,
  objetDuBrouillon,
  totauxCoherents,
  type DevisLu,
  type EtatDeTraitement,
  type RefusDuDevis,
} from '@relaismetier/domain';
import { z } from 'zod';

import type { RedacteurDAccompagnement } from './ports.js';
import { schemaDeRedaction } from './schemasDuModele.js';

/**
 * Ce qui fait d'une boîte l'adresse dédiée aux devis : un devis PDF qu'on y transfère donne un
 * brouillon au client, déposé dans la boîte d'où partent les devis (son dossier « Envoyés »
 * ouvrira les relances, phase 5).
 */
export interface AccompagnementDesDevis {
  /** Dépôt dans la boîte d'où partent les devis, devis@ par exemple. */
  readonly depositaire: DepositaireDeBrouillon;
  /** Adresses de l'entreprise autorisées à transférer un devis ; toute autre est refusée. */
  readonly expediteursAutorises: readonly string[];
  readonly lecteur: LecteurPdf;
  /** Modèle de lecture de la mise en page du logiciel de devis (FindAndFill). */
  readonly modele: ModeleDeLecturePdf;
}

/** Ce que le modèle de lecture doit donner : un devis dont chaque champ a le bon type. */
export const schemaDuDevis = z.strictObject({
  numero: z.string(),
  date: z.string(),
  validiteEnJours: z.number().int(),
  objet: z.string(),
  client: z.string(),
  courrielDuClient: z.string(),
  totalHt: z.number().int(),
  totalTtc: z.number().int(),
  resteACharge: z.number().int(),
});

export const estUnPdf = ({ nom, type }: PieceJointe): boolean =>
  type.toLowerCase() === 'application/pdf' || /\.pdf$/iu.test(nom);

export interface DevisAAccompagner {
  readonly devis: DevisLu;
  readonly client: Correspondant;
  readonly pdf: PieceJointe;
}

/** Ce qu'il faut pour lire un devis PDF : le lecteur de texte et le modèle de la mise en page. */
export type LectureDesDevis = Pick<AccompagnementDesDevis, 'lecteur' | 'modele'>;

export type RefusDuDevisJoint = Extract<
  RefusDuDevis,
  {
    kind:
      | 'pdf-illisible'
      | 'mise-en-page-inconnue'
      | 'champs-illisibles'
      | 'totaux-incoherents'
      | 'client-sans-adresse';
  }
>;

/**
 * Lit un devis PDF selon le modèle de sa mise en page. Tout ce qui empêche une lecture certaine
 * est un refus : mise en page inconnue, champ illisible, totaux incohérents, client sans adresse.
 * Sert à l'accompagnement (devis transféré) comme aux relances (devis envoyé).
 */
export async function lireLeDevisJoint(
  pdf: PieceJointe,
  { lecteur, modele }: LectureDesDevis,
): Promise<Result<DevisAAccompagner, RefusDuDevisJoint>> {
  const fichier = pdf.nom;
  let lecture;
  try {
    lecture = lirePdfParZones(await lecteur.lire({ nom: fichier, octets: pdf.contenu }), modele);
  } catch {
    return err({ kind: 'pdf-illisible', fichier });
  }
  if (!lecture.ok) {
    const { changements, erreurs } = lecture;
    if (changements.length > 0) {
      return err({
        kind: 'mise-en-page-inconnue',
        fichier,
        introuvables: changements.flatMap((c) =>
          c.nature === 'ancre-introuvable' ? [c.texte] : [],
        ),
        deplaces: changements.flatMap((c) => (c.nature === 'ancre-deplacee' ? [c.texte] : [])),
        sansTexte: changements.some((c) => c.nature === 'aucun-texte'),
      });
    }
    return err({ kind: 'champs-illisibles', fichier, champs: erreurs.map(({ champ }) => champ) });
  }

  const valeurs = Object.fromEntries(
    Object.entries(lecture.champs).map(([nom, champ]) => [nom, champ.valeur]),
  );
  const devis = schemaDuDevis.safeParse(valeurs);
  if (!devis.success) {
    // Le modèle ne donne pas le devis attendu (champ manquant, mauvais type) : rien n'est deviné.
    const champs = [...new Set(devis.error.issues.map(({ path }) => path.join('.') || 'devis'))];
    return err({ kind: 'champs-illisibles', fichier, champs });
  }
  if (!totauxCoherents(devis.data)) return err({ kind: 'totaux-incoherents', fichier });

  // Le destinataire vient du devis, jamais du modèle de langage ni du courriel.
  const client = creerCorrespondant({
    nom: devis.data.client,
    adresse: devis.data.courrielDuClient,
  });
  if (!client.ok || estUneAdresseSansLecteur(client.value.adresse)) {
    return err({ kind: 'client-sans-adresse', fichier });
  }
  return ok({ devis: devis.data, client: client.value, pdf });
}

/**
 * Lit le devis joint à un transfert : l'expéditeur doit être de l'entreprise, et le transfert ne
 * porter qu'un PDF, lu ensuite par `lireLeDevisJoint`.
 */
export async function lireLeDevisTransfere(
  courriel: Courriel,
  accompagnement: AccompagnementDesDevis,
): Promise<Result<DevisAAccompagner, RefusDuDevis>> {
  const { adresse } = courriel.expediteur;
  if (!expediteurAutorise(adresse, accompagnement.expediteursAutorises)) {
    return err({ kind: 'expediteur-non-autorise', adresse });
  }
  const pdfs = courriel.piecesJointes.filter(estUnPdf);
  const [pdf, ...autres] = pdfs;
  if (pdf === undefined) return err({ kind: 'aucun-pdf' });
  if (autres.length > 0)
    return err({ kind: 'plusieurs-pdf', fichiers: pdfs.map(({ nom }) => nom) });
  return lireLeDevisJoint(pdf, accompagnement);
}

export interface DependancesDeLAccompagnement {
  readonly accompagnement: AccompagnementDesDevis;
  readonly redacteur: RedacteurDAccompagnement;
  /** Reçoit la cause des échecs, qui n'est jamais renvoyée à l'appelant. */
  readonly signalerUnePanne: (erreur: unknown) => void;
  /** Consomme une tentative : retenté au prochain passage, ou mis de côté après trop d'échecs. */
  readonly apresUnEchec: (cause: string) => EtatDeTraitement;
}

/**
 * Accompagne un devis transféré : lecture du PDF, rédaction par le modèle à partir des seuls
 * champs lus (jamais du PDF brut), puis dépôt du brouillon au client, PDF joint. Un refus est mis
 * de côté d'emblée, avec son message : relire le même PDF donnerait le même refus.
 */
export async function accompagnerLeDevis(
  courriel: Courriel,
  { accompagnement, redacteur, signalerUnePanne, apresUnEchec }: DependancesDeLAccompagnement,
): Promise<EtatDeTraitement> {
  const lu = await lireLeDevisTransfere(courriel, accompagnement);
  if (!lu.ok) return { kind: 'mis-de-cote', cause: messageDuRefus(lu.error), tentatives: 0 };
  const { devis, client, pdf } = lu.value;

  let etape = 'rédaction';
  try {
    const redaction = schemaDeRedaction.safeParse(await redacteur.rediger(devis));
    const corps = redaction.success ? redaction.data.texte.trim() : '';
    if (corps === '') return apresUnEchec('réponse de la rédaction invalide');

    etape = 'dépôt du brouillon';
    await accompagnement.depositaire.deposer({
      brouillon: { a: client, objet: objetDuBrouillon(devis), corps, enReponseA: courriel.id },
      piecesJointes: [{ nom: pdf.nom, type: 'application/pdf', contenu: pdf.contenu }],
    });
    return { kind: 'brouillon-depose', motif: `devis ${devis.numero}` };
  } catch (erreur) {
    // Modèle indisponible, boîte injoignable… : retenté au prochain passage.
    signalerUnePanne(erreur);
    return apresUnEchec(`échec : ${etape}`);
  }
}
