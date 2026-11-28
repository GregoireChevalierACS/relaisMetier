// Le mail d'accompagnement d'un devis : un devis PDF transféré à l'adresse dédiée donne un brouillon
// adressé au client du devis, le PDF joint. Ce qui ne peut pas être lu avec certitude est refusé,
// avec un message qui dit quoi faire, jamais deviné.

/** Les champs d'un devis, tels que lus dans son PDF. Montants en centimes. */
export interface DevisLu {
  readonly numero: string;
  /** AAAA-MM-JJ. */
  readonly date: string;
  readonly validiteEnJours: number;
  readonly objet: string;
  /** « Mme Claire Girard » : le destinataire du brouillon, tel qu'écrit sur le devis. */
  readonly client: string;
  readonly courrielDuClient: string;
  readonly totalHt: number;
  readonly totalTtc: number;
  readonly resteACharge: number;
}

export type RefusDuDevis =
  | { readonly kind: 'expediteur-non-autorise'; readonly adresse: string }
  | { readonly kind: 'aucun-pdf' }
  | { readonly kind: 'plusieurs-pdf'; readonly fichiers: readonly string[] }
  | { readonly kind: 'pdf-illisible'; readonly fichier: string }
  | {
      readonly kind: 'mise-en-page-inconnue';
      readonly fichier: string;
      /** Libellés du modèle absents du PDF. */
      readonly introuvables: readonly string[];
      /** Libellés trouvés, mais loin de leur place habituelle. */
      readonly deplaces: readonly string[];
      /** Aucun texte : un PDF scanné, que seule une lecture par OCR saurait lire. */
      readonly sansTexte: boolean;
    }
  | {
      readonly kind: 'champs-illisibles';
      readonly fichier: string;
      readonly champs: readonly string[];
    }
  | { readonly kind: 'totaux-incoherents'; readonly fichier: string }
  | { readonly kind: 'client-sans-adresse'; readonly fichier: string };

/** Seules les adresses de l'entreprise peuvent faire préparer un brouillon à un client. */
export const expediteurAutorise = (adresse: string, autorises: readonly string[]): boolean =>
  autorises.some((autorise) => autorise.toLowerCase() === adresse.toLowerCase());

/**
 * Des totaux lus de travers se trahissent souvent : la TVA et les aides ne font que monter du HT
 * au TTC, puis descendre jusqu'au reste à charge, qui ne peut être négatif.
 */
export const totauxCoherents = ({ totalHt, totalTtc, resteACharge }: DevisLu): boolean =>
  totalHt >= 0 && totalHt <= totalTtc && resteACharge >= 0 && resteACharge <= totalTtc;

export const objetDuBrouillon = ({ numero, objet }: DevisLu): string =>
  `Votre devis ${numero} : ${objet}`;

const entreGuillemets = (textes: readonly string[]): string =>
  textes.map((texte) => `« ${texte} »`).join(', ');

const A_LA_MAIN = 'Aucun brouillon n’a été préparé : envoyez ce devis à la main.';

/** Le message laissé à l'équipe : ce qui empêche de préparer le brouillon, et quoi faire. */
export function messageDuRefus(refus: RefusDuDevis): string {
  switch (refus.kind) {
    case 'expediteur-non-autorise':
      return `Transfert ignoré : ${refus.adresse} ne fait pas partie des adresses autorisées à faire préparer un devis.`;
    case 'aucun-pdf':
      return 'Aucun devis PDF joint au courriel transféré : joignez le PDF du devis, puis transférez-le à nouveau.';
    case 'plusieurs-pdf':
      return `Plusieurs PDF joints (${entreGuillemets(refus.fichiers)}) : transférez un seul devis par courriel.`;
    case 'pdf-illisible':
      return `Le fichier « ${refus.fichier} » n’est pas un PDF lisible. ${A_LA_MAIN}`;
    case 'mise-en-page-inconnue': {
      if (refus.sansTexte) {
        return `Le devis « ${refus.fichier} » ne contient aucun texte (PDF scanné ?) : il ne peut pas être lu. ${A_LA_MAIN}`;
      }
      const details = [
        ...(refus.introuvables.length > 0
          ? [`libellés introuvables : ${entreGuillemets(refus.introuvables)}`]
          : []),
        ...(refus.deplaces.length > 0
          ? [`libellés déplacés : ${entreGuillemets(refus.deplaces)}`]
          : []),
      ];
      return `Le devis « ${refus.fichier} » n’a pas été lu : sa mise en page ne correspond pas au modèle de lecture (${details.join(' ; ')}). ${A_LA_MAIN} Si le logiciel de devis a changé, le modèle (config/modeles/devis.json) doit être mis à jour.`;
    }
    case 'champs-illisibles':
      return `Le devis « ${refus.fichier} » n’a pas été lu : champs vides ou illisibles (${entreGuillemets(refus.champs)}). ${A_LA_MAIN}`;
    case 'totaux-incoherents':
      return `Le devis « ${refus.fichier} » n’a pas été lu : ses totaux sont incohérents (HT, TTC, reste à charge). ${A_LA_MAIN}`;
    case 'client-sans-adresse':
      return `Le devis « ${refus.fichier} » ne donne pas d’adresse de courriel valide pour le client. ${A_LA_MAIN}`;
  }
}
