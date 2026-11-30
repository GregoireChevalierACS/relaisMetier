import type { Jour } from './Calendrier.js';

// Le suivi d'une commande fournisseur (phase 6) : chaque réponse du fournisseur, classée, met la
// commande à jour. Le numéro de la commande est lu dans le courriel, jamais donné par le modèle de
// langage ; le modèle ne dit que la nature de la réponse et la date qu'elle annonce.

export type EtatDeCommande =
  | { readonly kind: 'preparee' }
  | { readonly kind: 'confirmee'; readonly livraisonLe: Jour }
  | { readonly kind: 'rupture'; readonly disponibleLe: Jour }
  | { readonly kind: 'delai'; readonly livraisonLe: Jour };

/** Un état annoncé par le fournisseur : tout, sauf « préparée ». */
export type EtatAnnonce = Exclude<EtatDeCommande, { readonly kind: 'preparee' }>;

/** Ce que le modèle dit d'une réponse : sa nature, et la date annoncée (AAAA-MM-JJ) s'il y en a une. */
export interface ClassementDeReponse {
  readonly nature: 'confirme' | 'rupture' | 'delai' | 'autre';
  readonly date: Jour | null;
}

/** Les numéros de bon cités dans un texte, sans doublon, dans l'ordre où ils apparaissent. */
export const numerosCites = (texte: string): readonly string[] => [
  ...new Set(texte.match(/\bBC-\d{4}-\d{4}-\d+\b/gu) ?? []),
];

export type IssueDeLaReponse =
  | { readonly kind: 'mise-a-jour'; readonly numero: string; readonly etat: EtatAnnonce }
  | {
      readonly kind: 'laissee-a-l-humain';
      readonly raison:
        | 'autre'
        | 'aucune-commande-citee'
        | 'plusieurs-commandes-citees'
        | 'date-manquante'
        | 'date-anterieure';
    };

/**
 * L'issue d'une réponse de fournisseur. Elle met la commande à jour seulement si elle cite une et
 * une seule de ses commandes, et si le classement est sûr : une nature connue, et une date
 * annoncée qui ne précède pas la réponse. Tout le reste est laissé à l'humain, sans rien changer.
 */
export function issueDeLaReponse(
  cites: readonly string[],
  commandesDuFournisseur: ReadonlySet<string>,
  classement: ClassementDeReponse,
  recueLe: Jour,
): IssueDeLaReponse {
  const siennes = cites.filter((numero) => commandesDuFournisseur.has(numero));
  const [numero, ...autres] = siennes;
  if (numero === undefined) return { kind: 'laissee-a-l-humain', raison: 'aucune-commande-citee' };
  if (autres.length > 0)
    return { kind: 'laissee-a-l-humain', raison: 'plusieurs-commandes-citees' };
  const { nature, date } = classement;
  if (nature === 'autre') return { kind: 'laissee-a-l-humain', raison: 'autre' };
  if (date === null) return { kind: 'laissee-a-l-humain', raison: 'date-manquante' };
  if (date < recueLe) return { kind: 'laissee-a-l-humain', raison: 'date-anterieure' };
  const etat: EtatAnnonce =
    nature === 'rupture'
      ? { kind: 'rupture', disponibleLe: date }
      : { kind: nature === 'confirme' ? 'confirmee' : 'delai', livraisonLe: date };
  return { kind: 'mise-a-jour', numero, etat };
}

/** « BC-2027-0001-1 : livraison le 08/03/2027 » : le suivi tel qu'il s'affiche dans n8n. */
export function descriptionDuSuivi(numero: string, etat: EtatDeCommande): string {
  const enFrancais = (jour: Jour) => jour.split('-').reverse().join('/');
  switch (etat.kind) {
    case 'preparee':
      return `${numero} : préparée, sans réponse du fournisseur`;
    case 'confirmee':
      return `${numero} : confirmée, livraison le ${enFrancais(etat.livraisonLe)}`;
    case 'delai':
      return `${numero} : reportée, livraison le ${enFrancais(etat.livraisonLe)}`;
    case 'rupture':
      return `${numero} : en rupture jusqu’au ${enFrancais(etat.disponibleLe)}, à décider`;
  }
}
