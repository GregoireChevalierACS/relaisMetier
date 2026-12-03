import { dirname, join } from 'node:path';

import { verifierModeleDeFormulaire, type ModeleDeFormulaire } from '@findandfill/domain';
import { creerCorrespondant } from '@mailhelper/domain';
import {
  EMPREINTE_DES_SEMAINES,
  PARAMETRES_DU_TABLEAU,
  SOURCE_DES_SEMAINES,
  type ConfigurationDuTableauDeBord,
} from '@relaismetier/application';
import { z } from 'zod';

import { ConfigurationInvalide } from './configuration.js';
import type { ConfigurationDeBoite } from './configurationDesBoites.js';
import { decrireLeProblemeDuModele, schemaDuModele } from './modeleDeFormulaire.js';

/** La boîte d'où part le tableau, ses destinataires, son gabarit et son modèle (phase 7). */
export const FICHIER_DU_TABLEAU_DE_BORD_PAR_DEFAUT = 'config/tableau-de-bord.json';

const schemaDuTableau = z.strictObject({
  envoyeDepuis: z.string().min(1, { error: 'est obligatoire' }),
  destinataires: z
    .array(z.strictObject({ nom: z.string().min(1), adresse: z.string() }))
    .min(1, { error: 'doit nommer au moins un destinataire' }),
  gabarit: z.string().regex(/\.xlsx$/iu, { error: 'doit être un classeur .xlsx' }),
  modele: z.string().regex(/\.json$/iu, { error: 'doit être un fichier .json' }),
});

export interface TableauDeBordConfigure {
  /** La boîte d'où part le tableau : elle a son serveur SMTP. */
  readonly boite: ConfigurationDeBoite & {
    readonly smtp: NonNullable<ConfigurationDeBoite['smtp']>;
  };
  readonly configuration: ConfigurationDuTableauDeBord;
}

/**
 * Lit et vérifie la configuration du tableau de bord : une configuration fausse empêche le service
 * de démarrer, plutôt que de faire échouer l'envoi du lundi. Les chemins du gabarit et du modèle
 * se lisent depuis le dossier du fichier.
 */
export function lireLaConfigurationDuTableauDeBord(
  env: Readonly<Record<string, string | undefined>>,
  boites: readonly ConfigurationDeBoite[],
  lireUnTexte: (chemin: string) => string,
  lireDesOctets: (chemin: string) => Uint8Array,
): TableauDeBordConfigure {
  const chemin = env['FICHIER_DU_TABLEAU_DE_BORD'] ?? FICHIER_DU_TABLEAU_DE_BORD_PAR_DEFAUT;
  const dossier = dirname(chemin);
  const invalide = (fichier: string, problemes: readonly string[]): ConfigurationInvalide =>
    new ConfigurationInvalide(
      `Configuration du tableau de bord invalide (${fichier}) :\n${problemes.map((p) => `- ${p}`).join('\n')}`,
    );
  const lireDuJson = <T>(fichier: string, schema: z.ZodType<T>): T => {
    let contenu: unknown;
    try {
      contenu = JSON.parse(lireUnTexte(fichier));
    } catch {
      throw invalide(fichier, ['fichier illisible, ou qui n’est pas du JSON']);
    }
    const lu = schema.safeParse(contenu);
    if (!lu.success) {
      throw invalide(
        fichier,
        lu.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`),
      );
    }
    return lu.data;
  };

  const lu = lireDuJson(chemin, schemaDuTableau);
  const boite = boites.find(({ id }) => id === lu.envoyeDepuis);
  if (boite === undefined) {
    throw invalide(chemin, [`envoyeDepuis : boîte « ${lu.envoyeDepuis} » inconnue`]);
  }
  const { smtp } = boite;
  if (smtp === null) {
    throw invalide(chemin, [`envoyeDepuis : la boîte « ${boite.id} » n’a pas de serveur SMTP`]);
  }
  const destinataires = lu.destinataires.map((saisie) => {
    const destinataire = creerCorrespondant(saisie);
    // mailHelper valide l'adresse, comme celle de tout destinataire.
    if (!destinataire.ok) throw invalide(chemin, [`adresse de « ${saisie.nom} » invalide`]);
    return destinataire.value;
  });

  const fichierDuModele = join(dossier, lu.modele);
  const modele: ModeleDeFormulaire = {
    ...lireDuJson(fichierDuModele, schemaDuModele),
    sources: [{ id: SOURCE_DES_SEMAINES, libelle: 'Semaines', empreinte: EMPREINTE_DES_SEMAINES }],
  };
  const inattendus = modele.parametres.filter(
    (parametre) => !PARAMETRES_DU_TABLEAU.some((connu) => connu === parametre),
  );
  const erreurs = [
    ...verifierModeleDeFormulaire(modele).map((probleme) =>
      decrireLeProblemeDuModele(probleme, SOURCE_DES_SEMAINES),
    ),
    ...inattendus.map(
      (parametre) =>
        `paramètre « ${parametre} » inconnu : le service ne donne que ${PARAMETRES_DU_TABLEAU.join(', ')}`,
    ),
  ];
  if (erreurs.length > 0) throw invalide(fichierDuModele, erreurs);

  let octets: Uint8Array;
  try {
    octets = lireDesOctets(join(dossier, lu.gabarit));
  } catch {
    throw invalide(chemin, [`gabarit « ${lu.gabarit} » illisible`]);
  }
  return {
    boite: { ...boite, smtp },
    configuration: { modele, gabarit: { nom: lu.gabarit, octets }, destinataires },
  };
}
