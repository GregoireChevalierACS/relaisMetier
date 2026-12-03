import {
  preparerFormulaire,
  type FichierEntrant,
  type LecteurSources,
  type OuvreurDeFormulaire,
} from '@findandfill/application';
import type { Classeur, EmpreinteSource, ModeleDeFormulaire } from '@findandfill/domain';
import type { Horloge } from '@mailhelper/application';
import { err, ok, type Correspondant, type Result } from '@mailhelper/domain';
import {
  ajouterJours,
  indicateursDe,
  indicateursParSemaine,
  jourDans,
  objetDuTableauDeBord,
  SEMAINES_DU_TABLEAU,
  semaineEcoulee,
  semainesEcoulees,
  texteDuTableauDeBord,
  type FaitsDuTableau,
  type IndicateursDeLaSemaine,
  type Semaine,
} from '@relaismetier/domain';

import { decrireLErreurDeFormulaire } from './erreursDeFormulaire.js';
import type { ExpediteurDuTableauDeBord, JournalDuTableauDeBord } from './ports.js';

// Le tableau de bord hebdomadaire (phase 7) : chaque lundi, n8n le demande, et le service compte
// les faits de la semaine écoulée et des précédentes, remplit le gabarit avec FindAndFill, et
// l'envoie à la direction. Une semaine n'est envoyée qu'une fois.

/** L'onglet que le service construit pour FindAndFill : une ligne par semaine. */
export const SOURCE_DES_SEMAINES = 'semaines';
export const COLONNES_DES_SEMAINES = [
  'Semaine du',
  'Semaine au',
  'Devis envoyés',
  'Relances faites',
  'Devis signés',
] as const;
const ONGLET_DES_SEMAINES = 'Semaines';
export const EMPREINTE_DES_SEMAINES: EmpreinteSource = {
  onglet: ONGLET_DES_SEMAINES,
  entetes: [...COLONNES_DES_SEMAINES],
};
/** Les paramètres que le service donne au modèle : les bornes de la semaine écoulée. */
export const PARAMETRES_DU_TABLEAU = ['du', 'au'] as const;

export interface ConfigurationDuTableauDeBord {
  /** Modèle de formulaire FindAndFill, dont la seule source est l'onglet des semaines. */
  readonly modele: ModeleDeFormulaire;
  readonly gabarit: FichierEntrant;
  readonly destinataires: readonly Correspondant[];
}

export interface DependancesDuTableauDeBord {
  readonly configuration: ConfigurationDuTableauDeBord;
  readonly journal: JournalDuTableauDeBord;
  readonly expediteur: ExpediteurDuTableauDeBord;
  readonly ouvreur: OuvreurDeFormulaire;
  readonly horloge: Horloge;
  /** Fuseau de l'entreprise : le jour de chaque fait, et le lundi. */
  readonly fuseau: string;
  /** Reçoit la cause des pannes, qui n'est jamais renvoyée à l'appelant. */
  readonly signalerUnePanne: (erreur: unknown) => void;
}

/** Ce que l'envoi a fait, lisible dans l'exécution n8n. */
export interface CompteRenduDuTableauDeBord {
  readonly semaine: Semaine;
  /** Faux si le tableau de cette semaine était déjà parti : rien n'a été renvoyé. */
  readonly envoye: boolean;
  readonly devisEnvoyes: number;
  readonly relances: number;
  readonly devisSignes: number;
}

export type ProblemeDuTableauDeBord =
  /** Le gabarit ne se remplit pas avec ce modèle : la configuration est à corriger. */
  | { readonly kind: 'tableau-invalide'; readonly details: readonly string[] }
  /** Le serveur SMTP ou la base n'ont pas répondu : retenté au prochain déclenchement. */
  | { readonly kind: 'envoi-impossible' };

export interface CasDUsageDuTableauDeBord {
  envoyer(): Promise<Result<CompteRenduDuTableauDeBord, ProblemeDuTableauDeBord>>;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** L'onglet des semaines, tel que FindAndFill le lirait dans un classeur. */
const versLeClasseur = (indicateurs: readonly IndicateursDeLaSemaine[]): Classeur => ({
  feuilles: [
    {
      nom: ONGLET_DES_SEMAINES,
      lignes: [
        [...COLONNES_DES_SEMAINES],
        ...indicateurs.map(({ semaine, devisEnvoyes, relances, devisSignes }) => [
          semaine.du,
          semaine.au,
          devisEnvoyes,
          relances,
          devisSignes,
        ]),
      ],
    },
  ],
});

export function creerLeTableauDeBord({
  configuration,
  journal,
  expediteur,
  ouvreur,
  horloge,
  fuseau,
  signalerUnePanne,
}: DependancesDuTableauDeBord): CasDUsageDuTableauDeBord {
  return {
    async envoyer() {
      const maintenant = horloge.maintenant();
      const aujourdhui = jourDans(fuseau, maintenant);
      const derniere = semaineEcoulee(aujourdhui);
      const semaines = semainesEcoulees(aujourdhui, SEMAINES_DU_TABLEAU);
      const premierLundi = ajouterJours(derniere.du, -7 * (SEMAINES_DU_TABLEAU - 1));

      let lundiReserve: string | null = null;
      try {
        // Un jour de marge : un instant de la veille en UTC peut tomber le lundi à Paris.
        const lus = await journal.lireLesFaits({
          instant: Date.parse(`${ajouterJours(premierLundi, -1)}T00:00:00Z`),
          jour: premierLundi,
        });
        const faits: FaitsDuTableau = {
          envois: lus.envois.map((instant) => jourDans(fuseau, instant)),
          relances: lus.relances.map((instant) => jourDans(fuseau, instant)),
          signatures: lus.signatures,
        };
        const indicateurs = indicateursParSemaine(faits, semaines);
        const cetteSemaine = indicateursDe(faits, derniere);
        const compteRendu = (envoye: boolean): CompteRenduDuTableauDeBord => ({
          semaine: derniere,
          envoye,
          devisEnvoyes: cetteSemaine.devisEnvoyes,
          relances: cetteSemaine.relances,
          devisSignes: cetteSemaine.devisSignes,
        });

        if (!(await journal.reserverLaSemaine(derniere.du, maintenant))) {
          return ok(compteRendu(false));
        }
        lundiReserve = derniere.du;

        const classeur = versLeClasseur(indicateurs);
        // L'onglet est construit ici, pas lu dans un fichier : le lecteur le rend tel quel.
        const lecteur: LecteurSources = { lire: () => Promise.resolve(classeur) };
        const tableau = await preparerFormulaire(
          {
            modele: configuration.modele,
            sources: new Map([
              [SOURCE_DES_SEMAINES, { nom: 'semaines', octets: new Uint8Array() }],
            ]),
            parametres: new Map([
              ['du', derniere.du],
              ['au', derniere.au],
            ]),
            gabarit: configuration.gabarit,
          },
          { lecteur, ouvreur },
        );
        if (!tableau.ok) {
          await journal.libererLaSemaine(derniere.du);
          return err({
            kind: 'tableau-invalide',
            details: tableau.erreurs.map(decrireLErreurDeFormulaire),
          });
        }
        await expediteur.envoyer({
          a: configuration.destinataires,
          objet: objetDuTableauDeBord(derniere),
          corps: texteDuTableauDeBord(cetteSemaine),
          classeur: {
            nom: `tableau-de-bord-${derniere.du}.xlsx`,
            type: XLSX,
            contenu: await tableau.confirmer(),
          },
        });
        return ok(compteRendu(true));
      } catch (erreur) {
        signalerUnePanne(erreur);
        // Rien n'est parti : la semaine est libérée, et retentée au prochain déclenchement.
        if (lundiReserve !== null) {
          await journal.libererLaSemaine(lundiReserve).catch(signalerUnePanne);
        }
        return err({ kind: 'envoi-impossible' });
      }
    },
  };
}
