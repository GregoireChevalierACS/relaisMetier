import type { DevisEnSuivi, EnvoiDeDevis, MessageDUnClient, RelanceFaite } from './ports.js';

/**
 * Regroupe les faits d'une boîte par devis : le premier envoi (le plus ancien) ouvre la séquence,
 * les messages du client du devis et les relances faites s'y rattachent. Seuls les devis envoyés
 * pour la première fois depuis `depuis` sont rendus, du plus ancien au plus récent. Partagé par
 * tous les journaux des relances, pour qu'ils regroupent exactement de la même façon.
 */
export function regrouperLesDevisEnSuivi(
  envois: readonly EnvoiDeDevis[],
  messages: readonly Pick<MessageDUnClient, 'de' | 'recuLe'>[],
  relances: readonly (RelanceFaite & { readonly numero: string })[],
  depuis: number,
): DevisEnSuivi[] {
  const parNumero = new Map<string, EnvoiDeDevis[]>();
  const ordonnes = [...envois].sort(
    (a, b) =>
      a.envoyeLe - b.envoyeLe ||
      a.idCourriel.localeCompare(b.idCourriel) ||
      a.devis.numero.localeCompare(b.devis.numero),
  );
  for (const envoi of ordonnes) {
    parNumero.set(envoi.devis.numero, [...(parNumero.get(envoi.devis.numero) ?? []), envoi]);
  }
  return [...parNumero.values()].flatMap(([premierEnvoi, ...autres]): DevisEnSuivi[] => {
    if (premierEnvoi === undefined || premierEnvoi.envoyeLe < depuis) return [];
    const client = premierEnvoi.devis.courrielDuClient.toLowerCase();
    const numero = premierEnvoi.devis.numero;
    return [
      {
        premierEnvoi,
        autresEnvois: autres.map(({ envoyeLe }) => envoyeLe),
        messagesDuClient: messages
          .filter(({ de }) => de === client)
          .map(({ recuLe }) => recuLe)
          .sort((a, b) => a - b),
        relances: relances
          .filter((relance) => relance.numero === numero)
          .map(({ rang, faiteLe }) => ({ rang, faiteLe }))
          .sort((a, b) => a.rang - b.rang),
      },
    ];
  });
}
