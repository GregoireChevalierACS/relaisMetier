import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lecteurSources } from '@findandfill/adapters-fichiers';
import type { Horloge } from '@mailhelper/application';
import { unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import { creerLesCasDUsageDesBoites, creerLeTri, type BoiteGeree } from '@relaismetier/application';
import { JournalDesRappelsEnMemoire, JournalEnMemoire } from '@relaismetier/application/testing';
import { rendezVousEnToutesLettres } from '@relaismetier/domain';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { describe, expect, it, vi } from 'vitest';

import { lireLaConfigurationDesContrats } from '../configurationDesContrats.js';

// De bout en bout, contre un vrai serveur IMAP (GreenMail) : les exports des contrats d'entretien
// du jeu synthétique, transférés à envoi-contrats@ fin février puis fin mars, donnent dans
// accueil@ les rappels et confirmations qu'attend le manifeste, sans doublon d'un mois à l'autre.
// Aucun modèle de langage n'y sert.

const connexion = (utilisateur: string): ConnexionImap => ({
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
  securise: false,
  utilisateur,
  motDePasse: 'test',
});

async function avecUnClient<T>(
  { hote, port, utilisateur, motDePasse }: ConnexionImap,
  agir: (client: ImapFlow) => Promise<T>,
): Promise<T> {
  const client = new ImapFlow({
    host: hote,
    port,
    secure: false,
    auth: { user: utilisateur, pass: motDePasse },
    logger: false,
  });
  await client.connect();
  try {
    return await agir(client);
  } finally {
    await client.logout();
  }
}

const lireLesBrouillons = (acces: ConnexionImap): Promise<ParsedMail[]> =>
  avecUnClient(acces, async (client) => {
    const dossier = (await client.list()).find(({ specialUse }) => specialUse === '\\Drafts');
    if (dossier === undefined) return [];
    await client.mailboxOpen(dossier.path);
    const sources: Buffer[] = [];
    for await (const message of client.fetch('1:*', { source: true })) {
      if (message.source !== undefined) sources.push(message.source);
    }
    return Promise.all(sources.map((source) => simpleParser(source)));
  });

const RACINE = fileURLToPath(new URL('../../../../', import.meta.url));
const CONTRATS = lireLaConfigurationDesContrats({}, (chemin) =>
  readFileSync(join(RACINE, chemin), 'utf8'),
);

describe('rappels et confirmations des contrats d’entretien, par IMAP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const { transfertsDesContrats } = jeu.manifeste;
  const equipements = new Map(
    jeu.manifeste.exports.contrats.parMois
      .flatMap(({ attendu }) => attendu)
      .map(({ numero, equipement }) => [numero, equipement]),
  );
  /** « Chaudière gaz » → « chaudière gaz », tel que l'objet du rappel l'écrit. */
  const equipementDe = (numero: string) => {
    const equipement = equipements.get(numero) ?? '';
    return `${equipement.charAt(0).toLowerCase()}${equipement.slice(1)}`;
  };

  it('prépare chaque mois les courriers attendus, sans refaire ceux du mois précédent', async () => {
    const dediee = connexion(`envoi-contrats-${randomUUID()}@exemple.test`);
    const accueil = connexion(`accueil-${randomUUID()}@exemple.test`);
    const boite: BoiteGeree = {
      id: 'envoi-contrats',
      adresse: dediee.utilisateur,
      parallelisme: 1,
      reception: creerLaBoiteImap({ connexion: dediee }),
      envoyes: creerLaBoiteImap({ connexion: dediee, dossier: 'envoyes' }),
      depositaire: creerLeDepositaireImap({
        connexion: dediee,
        expediteur: { nom: null, adresse: dediee.utilisateur },
      }),
      rappels: {
        depositaire: creerLeDepositaireImap({
          connexion: accueil,
          expediteur: { nom: 'Atelier Thermique Démo', adresse: accueil.utilisateur },
        }),
        boiteDesBrouillons: 'accueil',
        expediteursAutorises: ['direction@atelier-thermique.test'],
        contrats: CONTRATS,
        lecteur: lecteurSources,
        fuseau: 'Europe/Paris',
        journal: new JournalDesRappelsEnMemoire(),
      },
    };
    let instant = 0;
    const horloge: Horloge = { maintenant: () => unInstant(instant) };
    const journal = new JournalEnMemoire();
    const signalerUnePanne = vi.fn();
    const dependances = { boites: [boite], journal, horloge, signalerUnePanne };
    const releve = creerLesCasDUsageDesBoites(dependances);
    // Sans clé d'API : les rappels n'en demandent aucune.
    const tri = creerLeTri({ ...dependances, modeles: null });

    let deposes = 0;
    for (const { fichier, recuLe, attendu } of transfertsDesContrats) {
      const source = fichiers.get(fichier) ?? Buffer.alloc(0);
      await avecUnClient(dediee, (client) => client.append('INBOX', source, [], new Date(recuLe)));
      // Relevé et trié une heure après le transfert.
      instant = Date.parse(recuLe) + 3_600_000;
      expect(await releve.relever('envoi-contrats')).toMatchObject({
        ok: true,
        value: { nouveaux: 1 },
      });
      expect(await tri.trier('envoi-contrats')).toMatchObject({
        ok: true,
        value: { traites: 1, brouillons: 1, misDeCote: 0, causes: [] },
      });

      const nouveaux = (await lireLesBrouillons(accueil)).slice(deposes);
      deposes += nouveaux.length;
      const lus = nouveaux.map(({ to, subject, text }) => ({
        a: to && 'value' in to ? to.value[0]?.address : null,
        nature: subject?.startsWith('Confirmation') === true ? 'confirmation' : 'rappel',
        contrat: /contrat (CE-\d{4})/u.exec(text ?? '')?.[1],
        objet: subject,
      }));
      expect(lus).toEqual(
        attendu.courriers.map((courrier) => ({
          a: courrier.a,
          nature: courrier.nature,
          contrat: courrier.contrat,
          objet:
            courrier.nature === 'confirmation'
              ? `Confirmation de votre rendez-vous du ${rendezVousEnToutesLettres(courrier.rendezVous)}`
              : `Entretien annuel de votre ${equipementDe(courrier.contrat)}`,
        })),
      );
    }
    expect(signalerUnePanne).not.toHaveBeenCalled();
    expect(deposes).toBe(10);
  }, 60_000);
});
