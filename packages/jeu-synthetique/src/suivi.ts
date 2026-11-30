// Le suivi des commandes (phase 6) : ce que les fournisseurs répondent aux bons du jeu, dans
// l'ordre où ils le font. Un scénario écrit, et non tiré : un bon reste sans nouvelles (il sera
// relancé), les autres reçoivent une ou plusieurs réponses, et la dernière qui annonce un état fait
// foi. Les réponses « autre » (question,
// facture) ne changent pas la commande : elles sont laissées à l'humain.

export type NatureDeReponse = 'confirme' | 'rupture' | 'delai' | 'autre';

interface ReponseCommune {
  /**
   * Rang du bon dans les bons attendus (bonsAttendus), à partir de 0. Une graine qui donne moins
   * de bons que le scénario n'en cite reporte la réponse sur un bon existant (modulo).
   */
  readonly bon: number;
  /** Instant de réception, ISO 8601 UTC : après le transfert de l'export, le 26 février. */
  readonly le: string;
}

export type ReponseDuScenario = ReponseCommune &
  (
    | {
        readonly nature: 'confirme' | 'rupture' | 'delai';
        /** Date annoncée : la livraison, ou la fin de la rupture. */
        readonly date: string;
      }
    | {
        readonly nature: 'autre';
        /** Une question qui attend une réponse, ou une facture. */
        readonly sujet: 'creneau' | 'facture';
      }
  );

export const SCENARIO_DES_FOURNISSEURS: readonly ReponseDuScenario[] = [
  { bon: 0, nature: 'confirme', le: '2027-02-26T13:10:00Z', date: '2027-03-04' },
  { bon: 1, nature: 'rupture', le: '2027-02-26T14:40:00Z', date: '2027-03-12' },
  // Le bon de rang 2 n'a jamais de réponse ; celui de rang 5 est confirmé, puis en rupture.
  { bon: 5, nature: 'confirme', le: '2027-02-26T15:20:00Z', date: '2027-03-03' },
  { bon: 3, nature: 'delai', le: '2027-02-26T16:05:00Z', date: '2027-03-10' },
  { bon: 4, nature: 'confirme', le: '2027-02-26T16:50:00Z', date: '2027-03-05' },
  { bon: 5, nature: 'rupture', le: '2027-02-26T17:30:00Z', date: '2027-03-15' },
  // Le lendemain : un report après confirmation, une question, une rupture après report, une facture.
  { bon: 0, nature: 'delai', le: '2027-02-27T08:15:00Z', date: '2027-03-08' },
  { bon: 4, nature: 'autre', le: '2027-02-27T09:00:00Z', sujet: 'creneau' },
  { bon: 3, nature: 'rupture', le: '2027-02-27T09:45:00Z', date: '2027-03-19' },
  { bon: 0, nature: 'autre', le: '2027-02-27T10:30:00Z', sujet: 'facture' },
];

/** État d'une commande après les réponses de son fournisseur : la dernière qui en annonce un. */
export interface EtatAttendu {
  readonly etat: 'confirmee' | 'rupture' | 'delai';
  readonly date: string;
}

const ETATS = { confirme: 'confirmee', rupture: 'rupture', delai: 'delai' } as const;

/** Les réponses du scénario au bon de ce rang, parmi `nombre` bons, dans l'ordre du scénario. */
export const reponsesAuBon = (rang: number, nombre: number): readonly ReponseDuScenario[] =>
  SCENARIO_DES_FOURNISSEURS.filter(({ bon }) => bon % nombre === rang);

export function etatAttendu(rang: number, nombre: number): EtatAttendu | null {
  let etat: EtatAttendu | null = null;
  for (const reponse of reponsesAuBon(rang, nombre)) {
    if (reponse.nature === 'autre') continue;
    etat = { etat: ETATS[reponse.nature], date: reponse.date };
  }
  return etat;
}
