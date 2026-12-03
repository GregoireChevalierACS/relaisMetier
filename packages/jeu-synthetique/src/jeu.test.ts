import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { BOITES } from './entreprise.js';
import { CHEMINS, FICHIER_DU_MANIFESTE, genererLeJeu, type Jeu } from './jeu.js';

const parChemin = (jeu: Jeu): Map<string, Buffer> =>
  new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));

describe('genererLeJeu', async () => {
  const jeu = await genererLeJeu(42);
  const fichiers = parChemin(jeu);

  it('donne exactement les mêmes fichiers pour la même graine', async () => {
    const encore = await genererLeJeu(42);
    expect(parChemin(encore)).toEqual(fichiers);
  });

  it('donne un autre jeu pour une autre graine', async () => {
    const autre = parChemin(await genererLeJeu(7));
    expect(autre.get(FICHIER_DU_MANIFESTE)).not.toEqual(fichiers.get(FICHIER_DU_MANIFESTE));
  });

  it('écrit 50 courriels reçus, 8 envois de devis, 6 bons envoyés, 4 réponses, 12 transferts, 8 devis, une variante, 3 exports et le manifeste', () => {
    expect([...fichiers.keys()].filter((c) => c.startsWith('courriels/'))).toHaveLength(50);
    expect([...fichiers.keys()].filter((c) => c.startsWith('envoyes/devis/'))).toHaveLength(8);
    expect([...fichiers.keys()].filter((c) => c.startsWith('envoyes/commandes/'))).toHaveLength(6);
    expect([...fichiers.keys()].filter((c) => c.startsWith('reponses/'))).toHaveLength(4);
    expect([...fichiers.keys()].filter((c) => c.startsWith('transferts/'))).toHaveLength(12);
    expect([...fichiers.keys()].filter((c) => c.endsWith('.pdf'))).toHaveLength(9);
    expect(fichiers.has(CHEMINS.devisSignes)).toBe(true);
    expect(fichiers.has(CHEMINS.contrats('2027-02'))).toBe(true);
    expect(fichiers.has(CHEMINS.contrats('2027-03'))).toBe(true);
    expect(fichiers.size).toBe(93);
  });

  it('écrit dans le manifeste l’empreinte de chaque autre fichier', () => {
    const { empreintes } = jeu.manifeste;
    expect(Object.keys(empreintes).sort()).toEqual(
      [...fichiers.keys()].filter((c) => c !== FICHIER_DU_MANIFESTE).sort(),
    );
    for (const [chemin, empreinte] of Object.entries(empreintes)) {
      expect(
        createHash('sha256')
          .update(fichiers.get(chemin) ?? '')
          .digest('hex'),
      ).toBe(empreinte);
    }
  });

  it('écrit le manifeste tel qu’il est renvoyé', () => {
    expect(JSON.parse(fichiers.get(FICHIER_DU_MANIFESTE)?.toString() ?? '')).toEqual(jeu.manifeste);
  });

  it('range chaque courriel dans le dossier de sa boîte, avec un Message-ID unique', () => {
    const { courriels } = jeu.manifeste;
    for (const courriel of courriels) {
      expect(courriel.fichier.startsWith(`courriels/${courriel.boite}/`)).toBe(true);
      expect(fichiers.get(courriel.fichier)?.toString()).toContain(
        `Message-ID: ${courriel.messageId}`,
      );
      expect(fichiers.get(courriel.fichier)?.toString()).toContain(
        `<${jeu.manifeste.boites[courriel.boite]}>`,
      );
    }
    expect(new Set(courriels.map((c) => c.messageId)).size).toBe(courriels.length);
    expect(jeu.manifeste.boites).toEqual(BOITES);
  });

  it('attend les champs de chaque devis, et le refus de la mise en page modifiée', () => {
    const variantes = jeu.manifeste.devis.filter((d) => d.miseEnPage === 'variante');
    expect(variantes).toEqual([
      {
        fichier: CHEMINS.variante('D-2027-0001'),
        miseEnPage: 'variante',
        numero: 'D-2027-0001',
        attendu: { refus: 'mise-en-page-inconnue' },
      },
    ]);
    for (const devis of jeu.manifeste.devis) expect(fichiers.has(devis.fichier)).toBe(true);
  });

  it('envoie chaque devis à son client depuis la boîte devis@, PDF joint', () => {
    expect(jeu.manifeste.envoyes).toHaveLength(8);
    for (const envoi of jeu.manifeste.envoyes) {
      const devis = jeu.manifeste.devis.find(
        (d) => d.miseEnPage === 'reference' && d.attendu.numero === envoi.devis,
      );
      expect(devis?.miseEnPage === 'reference' ? devis.attendu.client.courriel : null).toBe(
        envoi.destinataire,
      );
      const texte = fichiers.get(envoi.fichier)?.toString() ?? '';
      expect(texte).toContain(`Message-ID: ${envoi.messageId}`);
      expect(texte).toContain(`filename="${envoi.devis}.pdf"`);
      expect(envoi.envoyeLe < jeu.manifeste.jourDeReference).toBe(true);
    }
  });

  it('fait répondre le client de chaque devis signé, le jour de la signature, au message d’envoi', () => {
    const { reponsesAuxDevis, envoyes, exports } = jeu.manifeste;
    expect(reponsesAuxDevis.map(({ devis, recueLe }) => [devis, recueLe.slice(0, 10)])).toEqual(
      exports.devisSignes.attendu.map(({ numero, dateDeSignature }) => [numero, dateDeSignature]),
    );
    for (const reponse of reponsesAuxDevis) {
      const envoi = envoyes.find(({ devis }) => devis === reponse.devis);
      expect(reponse.de).toBe(envoi?.destinataire);
      const texte = fichiers.get(reponse.fichier)?.toString() ?? '';
      expect(texte).toContain(`Message-ID: ${reponse.messageId}`);
      expect(texte).toContain(`<${reponse.de}>`);
      expect(texte).toContain(`In-Reply-To: ${envoi?.messageId ?? ''}`);
      expect(reponse.recueLe > (envoi?.envoyeLe ?? '')).toBe(true);
    }
  });

  it('attend trois relances pour chaque devis sans réponse, et aucune après la réponse', () => {
    expect(jeu.manifeste.relances.map(({ devis, a, jours }) => ({ devis, a, jours }))).toEqual([
      { devis: 'D-2027-0001', a: 'claire.girard@exemple.test', jours: ['2027-02-04'] },
      {
        devis: 'D-2027-0002',
        a: 'nicolas.girard@exemple.test',
        jours: ['2027-02-08', '2027-02-15', '2027-02-25'],
      },
      { devis: 'D-2027-0003', a: 'pierre.fournier@courriel.test', jours: ['2027-02-10'] },
      {
        devis: 'D-2027-0004',
        a: 'camille.martin@messagerie.test',
        jours: ['2027-02-15', '2027-02-22', '2027-03-03'],
      },
      { devis: 'D-2027-0005', a: 'jean.laurent@exemple.test', jours: [] },
      {
        devis: 'D-2027-0006',
        a: 'camille.robert@exemple.test',
        jours: ['2027-02-19', '2027-02-26', '2027-03-09'],
      },
      { devis: 'D-2027-0007', a: 'marie.bonnet@messagerie.test', jours: ['2027-02-22'] },
      {
        devis: 'D-2027-0008',
        a: 'julien.girard@messagerie.test',
        jours: ['2027-02-25', '2027-03-04', '2027-03-15'],
      },
    ]);
  });

  it('ne place aucune relance attendue un jour férié, que le calcul du jeu ignore', () => {
    const FERIES_2027 = ['2027-01-01', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-08'];
    const jours = jeu.manifeste.relances.flatMap((relances) => relances.jours);
    expect(jours.filter((jour) => FERIES_2027.includes(jour))).toEqual([]);
    expect(jours.every((jour) => jour < '2027-05-01')).toBe(true);
  });

  it('transfère l’export des devis signés à envoi-commandes@, et attend un bon par fournisseur', () => {
    const [transfert, ...autres] = jeu.manifeste.transfertsDExports;
    expect(autres).toEqual([]);
    const texte = fichiers.get(transfert?.fichier ?? '')?.toString() ?? '';
    expect(texte).toContain('From: "Julien Mercier" <direction@atelier-thermique.test>');
    expect(texte).toContain(`<${jeu.manifeste.boites['envoi-commandes']}>`);
    expect(texte).toContain('filename="devis-signes.xlsx"');
    // Le classeur joint est, octet pour octet, l'export des devis signés.
    const base64 = /\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--[^\r\n]*--\r\n$/.exec(texte)?.[1] ?? '';
    expect(
      Buffer.from(base64.replace(/\r\n/g, ''), 'base64').equals(
        fichiers.get(CHEMINS.devisSignes) ?? Buffer.alloc(0),
      ),
    ).toBe(true);
    expect(
      transfert?.attendu.bons.map(({ numero, fournisseur, a, articles }) => [
        numero,
        fournisseur,
        a,
        articles.map(({ reference, quantite }) => `${reference} × ${String(quantite)}`),
      ]),
    ).toEqual([
      ['BC-2027-0001-1', 'distritherm', 'commandes@distritherm.test', ['DT-CHC-24 × 1']],
      [
        'BC-2027-0001-2',
        'hydropieces',
        'ventes@hydropieces.test',
        ['HP-VEN-60 × 1', 'HP-RT-15 × 3'],
      ],
      ['BC-2027-0003-1', 'hydropieces', 'ventes@hydropieces.test', ['HP-RAD-1500 × 4']],
      ['BC-2027-0005-1', 'hydropieces', 'ventes@hydropieces.test', ['HP-RAD-1500 × 4']],
      ['BC-2027-0007-1', 'granules', 'contact@granules-plateau.test', ['GP-PG-9 × 1']],
      ['BC-2027-0007-2', 'hydropieces', 'ventes@hydropieces.test', ['HP-CD-80 × 1']],
    ]);
  });

  it('envoie chaque bon depuis commandes@, et ne relance que celui resté sans nouvelles', () => {
    const { bonsEnvoyes, relancesDesCommandes } = jeu.manifeste;
    for (const envoi of bonsEnvoyes) {
      const texte = fichiers.get(envoi.fichier)?.toString() ?? '';
      expect(texte).toContain(`Message-ID: ${envoi.messageId}`);
      expect(texte).toContain(`Subject: Commande ${envoi.commande}`);
      expect(texte).toContain(`To: ${envoi.a}`);
      expect(envoi.envoyeLe).toBe('2027-02-26T08:30:00.000Z');
    }
    expect(relancesDesCommandes.filter(({ jours }) => jours.length > 0)).toEqual([
      {
        commande: 'BC-2027-0003-1',
        boite: 'commandes',
        a: 'ventes@hydropieces.test',
        jours: ['2027-03-01', '2027-03-08', '2027-03-19'],
      },
    ]);
    expect(relancesDesCommandes).toHaveLength(bonsEnvoyes.length);
  });

  it('attend l’état de chaque commande après les réponses de son fournisseur', () => {
    const [transfert] = jeu.manifeste.transfertsDExports;
    expect(transfert?.attendu.bons.map(({ numero, suivi }) => [numero, suivi])).toEqual([
      ['BC-2027-0001-1', { etat: 'delai', date: '2027-03-08' }],
      ['BC-2027-0001-2', { etat: 'rupture', date: '2027-03-12' }],
      // Sans nouvelles de son fournisseur : relancé (relancesDesCommandes).
      ['BC-2027-0003-1', null],
      ['BC-2027-0005-1', { etat: 'rupture', date: '2027-03-19' }],
      ['BC-2027-0007-1', { etat: 'confirmee', date: '2027-03-05' }],
      ['BC-2027-0007-2', { etat: 'rupture', date: '2027-03-15' }],
    ]);
  });

  it('transfère chaque devis, et la variante, à envoi-devis@ depuis la direction, PDF joint', () => {
    const { transferts } = jeu.manifeste;
    expect(transferts.map(({ pieceJointe }) => pieceJointe)).toEqual([
      ...jeu.manifeste.envoyes.map(({ devis }) => `${devis}.pdf`),
      'D-2027-0001-v2.pdf',
    ]);
    for (const transfert of transferts) {
      const texte = fichiers.get(transfert.fichier)?.toString() ?? '';
      expect(texte).toContain(`Message-ID: ${transfert.messageId}`);
      expect(texte).toContain('From: "Julien Mercier" <direction@atelier-thermique.test>');
      expect(texte).toContain(`<${jeu.manifeste.boites['envoi-devis']}>`);
      expect(texte).toContain(`filename="${transfert.pieceJointe}"`);
      // Le PDF joint est, octet pour octet, celui du devis ou de sa variante.
      const base64 = /\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--[^\r\n]*--\r\n$/.exec(texte)?.[1] ?? '';
      const pdf = Buffer.from(base64.replace(/\r\n/g, ''), 'base64');
      const source =
        'refus' in transfert.attendu
          ? CHEMINS.variante(transfert.devis)
          : CHEMINS.devis(transfert.devis);
      expect(pdf.equals(fichiers.get(source) ?? Buffer.alloc(0))).toBe(true);
    }
  });

  it('attend un brouillon au client dans devis@ pour chaque devis, et le refus de la variante', () => {
    const attendus = jeu.manifeste.transferts.map(({ attendu }) => attendu);
    expect(attendus.at(-1)).toEqual({ refus: 'mise-en-page-inconnue' });
    for (const [index, envoi] of jeu.manifeste.envoyes.entries()) {
      expect(attendus[index]).toEqual({
        brouillon: { boite: 'devis', a: envoi.destinataire, pieceJointe: `${envoi.devis}.pdf` },
      });
    }
  });

  it('attend le tableau de bord du lundi 1er mars, recompté à la main', () => {
    // Envois : D-0001 à D-0003 la semaine du 1er février, D-0004 et D-0005 celle du 8, D-0006 et
    // D-0007 celle du 15, D-0008 le 22. Relances : le 4 ; le 8 et le 10 ; deux le 15 et le 19 ;
    // deux le 22, deux le 25 et le 26 (celles de mars viendront après). Une signature par semaine :
    // les 7, 10, 15 et 25 février.
    const { envoyeLe, semaines } = jeu.manifeste.tableauDeBord;
    expect(envoyeLe).toBe('2027-03-01');
    expect(semaines.map(({ du, au }) => [du, au])[0]).toEqual(['2027-01-04', '2027-01-10']);
    expect(
      semaines.map(({ du, devisEnvoyes, relances, devisSignes }) => [
        du,
        devisEnvoyes,
        relances,
        devisSignes,
      ]),
    ).toEqual([
      ['2027-01-04', 0, 0, 0],
      ['2027-01-11', 0, 0, 0],
      ['2027-01-18', 0, 0, 0],
      ['2027-01-25', 0, 0, 0],
      ['2027-02-01', 3, 1, 1],
      ['2027-02-08', 2, 2, 1],
      ['2027-02-15', 2, 3, 1],
      ['2027-02-22', 1, 5, 1],
    ]);
  });
});
