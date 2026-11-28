import type { FragmentDeTexte, ModeleDeLecturePdf, TexteDuPdf } from '@findandfill/domain';
import type { PieceJointe } from '@mailhelper/domain';
import { vi } from 'vitest';

// Un devis PDF de test, sans PDF : le texte qu'un lecteur en aurait extrait, et le modèle qui le
// lit. Partagé par les tests de l'accompagnement et des relances.

/** Une ligne « libellé : valeur » du devis, en un fragment, à la hauteur donnée. */
export const ligne = (texte: string, y: number, x = 50): FragmentDeTexte => ({
  page: 1,
  x,
  y,
  largeur: 6 * texte.length,
  hauteur: 10,
  texte,
});

export interface ContenuDUnDevis {
  readonly numero?: string;
  readonly totalTtc?: string;
  readonly courriel?: string;
  readonly libelleTtc?: string;
}

/** Le texte d'un devis, tel qu'un lecteur PDF l'aurait extrait. */
export const unTexte = ({
  numero = 'D-2027-0001',
  totalTtc = '5 133,63 €',
  courriel = 'claire.girard@exemple.test',
  libelleTtc = 'Total TTC',
}: ContenuDUnDevis = {}): TexteDuPdf => ({
  pages: 1,
  fragments: [
    ligne('Mme Claire Girard', 50, 300),
    ligne(courriel, 62, 300),
    ligne(`N° : ${numero}`, 100),
    ligne('Date : 01/02/2027', 115),
    ligne('Validité : 90 jours', 130),
    ligne('Objet : Remplacement de chaudière', 145),
    ligne('Total HT', 300, 400),
    ligne('4 866,00 €', 300, 500),
    ligne(libelleTtc, 318, 400),
    ligne(totalTtc, 318, 500),
    ligne('Reste à charge', 336, 400),
    ligne('4 463,63 €', 336, 500),
  ],
});

const ancre = (id: string, texte: string, x: number, y: number) => ({
  id,
  texte,
  position: { page: 1, x, y },
});
export const apres = (id: string, type: 'texte' | 'montant' | 'date' | 'entier') => ({
  zone: { nature: 'apres-ancre' as const, ancre: id },
  type,
});
const CLIENT = { page: 1, x: 290, y: 45, largeur: 250, hauteur: 30 };

export const MODELE: ModeleDeLecturePdf = {
  tolerance: 2,
  ancres: [
    ancre('numero', 'N°', 50, 100),
    ancre('date', 'Date', 50, 115),
    ancre('validite', 'Validité', 50, 130),
    ancre('objet', 'Objet', 50, 145),
    ancre('ht', 'Total HT', 400, 300),
    ancre('ttc', 'Total TTC', 400, 318),
    ancre('reste', 'Reste à charge', 400, 336),
  ],
  champs: {
    numero: apres('numero', 'texte'),
    date: apres('date', 'date'),
    validiteEnJours: apres('validite', 'entier'),
    objet: apres('objet', 'texte'),
    client: { zone: { nature: 'rectangle', rectangle: CLIENT, ligne: 0 }, type: 'texte' },
    courrielDuClient: {
      zone: { nature: 'rectangle', rectangle: CLIENT, ligne: -1 },
      type: 'texte',
    },
    totalHt: apres('ht', 'montant'),
    totalTtc: apres('ttc', 'montant'),
    resteACharge: apres('reste', 'montant'),
  },
};

/** Lecteur PDF de test : le « PDF » est le nom d'un texte préparé ; « corrompu » est illisible. */
export const unLecteur = (textes: Record<string, TexteDuPdf>) => ({
  lire: vi.fn(({ octets }: { octets: Uint8Array }) => {
    const texte = textes[new TextDecoder().decode(octets)];
    return texte === undefined ? Promise.reject(new Error('PDF corrompu')) : Promise.resolve(texte);
  }),
});

export const unPdf = (
  contenu: string,
  nom = 'D-2027-0001.pdf',
  type = 'application/pdf',
): PieceJointe => ({
  nom,
  type,
  contenu: new TextEncoder().encode(contenu),
});
