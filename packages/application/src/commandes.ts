import {
  preparerFormulaire,
  type FichierEntrant,
  type LecteurSources,
  type OuvreurDeFormulaire,
} from '@findandfill/application';
import {
  repererTableau,
  texteCellule,
  type ChangementStructure,
  type Classeur,
  type EmpreinteSource,
  type ModeleDeFormulaire,
  type ValeurCellule,
} from '@findandfill/domain';
import type { DepositaireDeBrouillon, Horloge, PieceJointe } from '@mailhelper/application';
import type { Correspondant, Courriel } from '@mailhelper/domain';
import {
  expediteurAutorise,
  jourDans,
  lireUnJour,
  messageDesBonsRefuses,
  messageDuRefusDeLExport,
  numeroDuBon,
  objetDuBon,
  texteDuBon,
  type BonRefuse,
  type EtatDeTraitement,
  type RefusDeLExport,
  type SignatureIllisible,
} from '@relaismetier/domain';

import { decrireLErreurDeFormulaire, decrireLeChangement } from './erreursDeFormulaire.js';
import type { JournalDesCommandes, RegistreDesSignatures, SignatureDeDevis } from './ports.js';

/** Un fournisseur : son nom tel que l'export l'écrit, son adresse, son gabarit et son modèle. */
export interface FournisseurConnu {
  readonly code: string;
  readonly nom: string;
  readonly adresse: Correspondant;
  readonly gabarit: FichierEntrant;
  /** Modèle de formulaire FindAndFill, sources de l'export comprises. */
  readonly modele: ModeleDeFormulaire;
}

/**
 * Ce qui fait d'une boîte l'adresse dédiée aux commandes : l'export des devis signés qu'on y
 * transfère donne un bon de commande par devis et par fournisseur, déposé en brouillon dans la
 * boîte d'où partent les commandes.
 */
export interface PreparationDesCommandes {
  readonly depositaire: DepositaireDeBrouillon;
  /** Identifiant de la boîte des brouillons, commandes@ par exemple. */
  readonly boiteDesBrouillons: string;
  readonly expediteursAutorises: readonly string[];
  /** L'onglet des devis signés : la date de signature de chacun, pour le tableau de bord. */
  readonly devis: EmpreinteSource;
  /** L'onglet des lignes de l'export : de quoi savoir quels bons préparer. */
  readonly lignes: EmpreinteSource;
  readonly fournisseurs: readonly FournisseurConnu[];
  readonly lecteur: LecteurSources;
  readonly ouvreur: OuvreurDeFormulaire;
  /** Fuseau de l'entreprise : la date écrite sur le bon. */
  readonly fuseau: string;
  /** Les bons déjà préparés : aucun ne l'est deux fois. */
  readonly journal: JournalDesCommandes;
  /** Les signatures lues dans l'export, comptées au tableau de bord. */
  readonly signatures: RegistreDesSignatures;
}

/** Les colonnes de l'onglet des devis signés que lit le service. */
export const COLONNES_DES_DEVIS_SIGNES = ['N° devis', 'Date de signature'] as const;

export interface DependancesDesCommandes {
  readonly preparation: PreparationDesCommandes;
  readonly horloge: Horloge;
  readonly signalerUnePanne: (erreur: unknown) => void;
  /** Consomme une tentative : retenté au prochain passage, ou mis de côté après trop d'échecs. */
  readonly apresUnEchec: (cause: string) => EtatDeTraitement;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const estUnClasseur = ({ nom, type }: PieceJointe): boolean =>
  type.toLowerCase() === XLSX || /\.xlsx$/iu.test(nom);

const refus = (raison: RefusDeLExport): EtatDeTraitement => ({
  kind: 'mis-de-cote',
  cause: messageDuRefusDeLExport(raison),
  tentatives: 0,
});

/** « 2027-02-26 » → « 26/02/2027 », la date telle qu'on l'écrit sur un bon. */
const enDateFrancaise = (jour: string): string => jour.split('-').reverse().join('/');

/**
 * Les signatures de l'onglet des devis signés : une date illisible est signalée, pas devinée.
 */
function signaturesLues(
  classeur: Classeur,
  devis: EmpreinteSource,
):
  | { readonly ok: false; readonly changements: readonly ChangementStructure[] }
  | {
      readonly ok: true;
      readonly lues: readonly SignatureDeDevis[];
      readonly illisibles: readonly SignatureIllisible[];
    } {
  const reperage = repererTableau(classeur, devis);
  if (!reperage.ok) return reperage;
  const { feuille, ligneEntetes, colonnes } = reperage.tableau;
  const lire = (valeurs: readonly ValeurCellule[], colonne: string) =>
    texteCellule(valeurs[colonnes.get(colonne) ?? -1] ?? null);
  const lues: SignatureDeDevis[] = [];
  const illisibles: SignatureIllisible[] = [];
  for (const valeurs of feuille.lignes.slice(ligneEntetes + 1)) {
    const numero = lire(valeurs, 'N° devis');
    if (numero === '') continue;
    const valeur = lire(valeurs, 'Date de signature');
    const signeLe = lireUnJour(valeur);
    if (signeLe === null) illisibles.push({ devis: numero, valeur });
    else lues.push({ devis: numero, signeLe });
  }
  return { ok: true, lues, illisibles };
}

/**
 * Les bons à préparer : pour chaque devis, ses fournisseurs dans l'ordre où ses lignes les citent.
 * Une ligne sans fournisseur (main d'œuvre) n'en demande aucun.
 */
function bonsAPreparer(
  classeur: Classeur,
  lignes: EmpreinteSource,
):
  | { readonly ok: false; readonly changements: readonly ChangementStructure[] }
  | { readonly ok: true; readonly parDevis: ReadonlyMap<string, readonly string[]> } {
  const reperage = repererTableau(classeur, lignes);
  if (!reperage.ok) return reperage;
  const { feuille, ligneEntetes, colonnes } = reperage.tableau;
  // Une colonne que l'empreinte ne nomme pas se lit vide : aucun bon n'en sort.
  const lire = (valeurs: readonly ValeurCellule[], colonne: string) =>
    texteCellule(valeurs[colonnes.get(colonne) ?? -1] ?? null);
  const parDevis = new Map<string, string[]>();
  for (const valeurs of feuille.lignes.slice(ligneEntetes + 1)) {
    const devis = lire(valeurs, 'N° devis');
    const fournisseur = lire(valeurs, 'Fournisseur');
    if (devis === '' || fournisseur === '') continue;
    const fournisseurs = parDevis.get(devis) ?? [];
    if (!fournisseurs.includes(fournisseur)) parDevis.set(devis, [...fournisseurs, fournisseur]);
  }
  return { ok: true, parDevis };
}

/**
 * Prépare les bons de commande d'un export transféré : un par devis signé et par fournisseur,
 * rempli par FindAndFill dans le gabarit du fournisseur, et déposé en brouillon, le bon joint.
 * Un bon déjà préparé ne l'est pas deux fois. Ce qui empêche de préparer un bon avec certitude
 * (fournisseur inconnu, bon trop long pour son gabarit…) est mis de côté avec son message ; les
 * autres bons de l'export sont préparés.
 */
export async function preparerLesCommandes(
  courriel: Courriel,
  { preparation, horloge, signalerUnePanne, apresUnEchec }: DependancesDesCommandes,
): Promise<EtatDeTraitement> {
  const { journal } = preparation;
  const { adresse } = courriel.expediteur;
  if (!expediteurAutorise(adresse, preparation.expediteursAutorises)) {
    return refus({ kind: 'expediteur-non-autorise', adresse });
  }
  const classeurs = courriel.piecesJointes.filter(estUnClasseur);
  const [joint, ...autres] = classeurs;
  if (joint === undefined) return refus({ kind: 'aucun-classeur' });
  if (autres.length > 0) {
    return refus({ kind: 'plusieurs-classeurs', fichiers: classeurs.map(({ nom }) => nom) });
  }
  const fichier: FichierEntrant = { nom: joint.nom, octets: joint.contenu };

  let classeur: Classeur;
  try {
    classeur = await preparation.lecteur.lire(fichier);
  } catch {
    return refus({ kind: 'classeur-illisible', fichier: fichier.nom });
  }
  const signatures = signaturesLues(classeur, preparation.devis);
  const aPreparer = bonsAPreparer(classeur, preparation.lignes);
  if (!signatures.ok || !aPreparer.ok) {
    return refus({
      kind: 'export-modifie',
      fichier: fichier.nom,
      details: [
        ...(signatures.ok ? [] : signatures.changements),
        ...(aPreparer.ok ? [] : aPreparer.changements),
      ].map(decrireLeChangement),
    });
  }
  try {
    // Notées avant les bons : un devis sans article à commander (main d'œuvre) est signé aussi.
    await preparation.signatures.noterLesSignatures(signatures.lues);
  } catch (erreur) {
    signalerUnePanne(erreur);
    return apresUnEchec('échec : préparation des bons de commande');
  }
  if (aPreparer.parDevis.size === 0) return refus({ kind: 'aucun-devis', fichier: fichier.nom });

  const maintenant = horloge.maintenant();
  const date = enDateFrancaise(jourDans(preparation.fuseau, maintenant));
  const parNom = new Map(
    preparation.fournisseurs.map((fournisseur) => [fournisseur.nom, fournisseur]),
  );
  const refuses: BonRefuse[] = [];
  let prepares = 0;

  for (const [devis, noms] of aPreparer.parDevis) {
    for (const [index, nom] of noms.entries()) {
      const fournisseur = parNom.get(nom);
      if (fournisseur === undefined) {
        refuses.push({ kind: 'fournisseur-inconnu', devis, fournisseur: nom });
        continue;
      }
      const numero = numeroDuBon(devis, index + 1);
      const reserve = await journal.reserverLaCommande({
        numero,
        boite: preparation.boiteDesBrouillons,
        devis,
        fournisseur: fournisseur.code,
        a: fournisseur.adresse.adresse,
        prepareeLe: maintenant,
      });
      // Préparé par un transfert précédent : rien à refaire.
      if (!reserve) continue;

      try {
        const bon = await preparerFormulaire(
          {
            modele: fournisseur.modele,
            // L'export fournit toutes les sources du modèle (ses onglets).
            sources: new Map(fournisseur.modele.sources.map(({ id }) => [id, fichier])),
            parametres: new Map([
              ['commande', numero],
              ['date', date],
              ['devis', devis],
              ['fournisseur', nom],
            ]),
            gabarit: fournisseur.gabarit,
          },
          { lecteur: preparation.lecteur, ouvreur: preparation.ouvreur },
        );
        if (!bon.ok) {
          await journal.libererLaCommande(numero);
          refuses.push({
            kind: 'bon-invalide',
            numero,
            details: bon.erreurs.map(decrireLErreurDeFormulaire),
          });
          continue;
        }
        await preparation.depositaire.deposer({
          brouillon: {
            a: fournisseur.adresse,
            objet: objetDuBon(numero),
            corps: texteDuBon(numero, devis),
            enReponseA: courriel.id,
          },
          piecesJointes: [{ nom: `${numero}.xlsx`, type: XLSX, contenu: await bon.confirmer() }],
        });
        prepares += 1;
      } catch (erreur) {
        // Boîte injoignable… : ce bon est libéré, et l'export retenté. Les bons déjà déposés
        // restent réservés : ils ne seront pas refaits.
        await journal.libererLaCommande(numero);
        signalerUnePanne(erreur);
        return apresUnEchec('échec : préparation des bons de commande');
      }
    }
  }

  if (refuses.length > 0 || signatures.illisibles.length > 0) {
    return {
      kind: 'mis-de-cote',
      cause: messageDesBonsRefuses(refuses, prepares, signatures.illisibles),
      tentatives: 0,
    };
  }
  return { kind: 'brouillon-depose', motif: `${String(prepares)} bon(s) de commande` };
}
