import { randomUUID } from 'node:crypto';

import { HorlogeFixe, unInstant } from '@mailhelper/application/testing';
import { creerLaBoiteImap, creerLeDepositaireImap, type ConnexionImap } from '@mailhelper/imap';
import {
  creerLesCasDUsageDesBoites,
  creerLeTri,
  type BoiteGeree,
  type ClasseurDeReponses,
} from '@relaismetier/application';
import {
  JournalDesCommandesEnMemoire,
  JournalEnMemoire,
  RedacteurDAccompagnementScripte,
  RedacteurScripte,
  TrieurScripte,
} from '@relaismetier/application/testing';
import { genererLeJeu, GRAINE_PAR_DEFAUT } from '@relaismetier/jeu-synthetique';
import { ImapFlow } from 'imapflow';
import { describe, expect, it, vi } from 'vitest';

// De bout en bout, contre un vrai serveur IMAP (GreenMail) : les 10 réponses des fournisseurs du
// jeu synthétique, reçues dans commandes@, mettent à jour les 6 bons préparés. Le classement par
// le modèle est simulé par un classeur parfait (celui des attendus du jeu) : ce test vérifie la
// chaîne autour du modèle (numéro lu dans le courriel, dernière réponse qui fait foi, « autre »
// sans effet), pas le modèle lui-même, que mesure l'évaluation.

const connexion = (utilisateur: string): ConnexionImap => ({
  hote: process.env['GREENMAIL_HOTE'] ?? '127.0.0.1',
  port: Number(process.env['GREENMAIL_PORT_IMAP'] ?? '3143'),
  securise: false,
  utilisateur,
  motDePasse: 'test',
});

describe('suivi des commandes par les réponses des fournisseurs, par IMAP', async () => {
  const jeu = await genererLeJeu(GRAINE_PAR_DEFAUT);
  const fichiers = new Map(jeu.fichiers.map(({ chemin, contenu }) => [chemin, contenu]));
  const reponses = jeu.manifeste.courriels.filter(({ boite }) => boite === 'commandes');
  const bons = jeu.manifeste.transfertsDExports[0]?.attendu.bons ?? [];

  it('donne à chaque commande l’état annoncé par la dernière réponse de son fournisseur', async () => {
    const commandes = connexion(`commandes-${randomUUID()}@exemple.test`);
    const client = new ImapFlow({
      host: commandes.hote,
      port: commandes.port,
      secure: false,
      auth: { user: commandes.utilisateur, pass: commandes.motDePasse },
      logger: false,
    });
    await client.connect();
    for (const { fichier } of reponses) {
      const source = fichiers.get(fichier) ?? Buffer.alloc(0);
      const date = new Date(/^Date: (.+)$/m.exec(source.toString())?.[1] ?? 0);
      await client.append('INBOX', source, [], date);
    }
    await client.logout();

    // Les bons préparés la veille, comme par l'export transféré (commandesImap.test.ts).
    const journalDesCommandes = new JournalDesCommandesEnMemoire();
    for (const { numero, devis, fournisseur, a } of bons) {
      await journalDesCommandes.reserverLaCommande({
        numero,
        boite: 'commandes',
        devis,
        fournisseur,
        a,
        prepareeLe: Date.parse('2027-02-26T08:00:00Z'),
      });
    }
    const appels: string[] = [];
    const classeur: ClasseurDeReponses = {
      classer: (courriel) => {
        appels.push(courriel.objet);
        const attendu = reponses.find(({ objet }) => objet === courriel.objet)?.attendu;
        return Promise.resolve({
          nature: attendu?.reponseFournisseur,
          date: attendu?.dateAnnoncee ?? null,
        });
      },
    };
    const boite: BoiteGeree = {
      id: 'commandes',
      adresse: commandes.utilisateur,
      parallelisme: 2,
      reception: creerLaBoiteImap({ connexion: commandes }),
      envoyes: creerLaBoiteImap({ connexion: commandes, dossier: 'envoyes' }),
      depositaire: creerLeDepositaireImap({
        connexion: commandes,
        expediteur: { nom: 'Atelier Thermique Démo', adresse: commandes.utilisateur },
      }),
      suiviDesCommandes: { journal: journalDesCommandes, fuseau: 'Europe/Paris' },
    };
    const horloge = new HorlogeFixe(unInstant(Date.parse('2027-02-27T12:00:00Z')));
    const journal = new JournalEnMemoire();
    const signalerUnePanne = vi.fn();
    await creerLesCasDUsageDesBoites({
      boites: [boite],
      journal,
      horloge,
      signalerUnePanne,
    }).relever('commandes');
    const tri = creerLeTri({
      boites: [boite],
      journal,
      horloge,
      signalerUnePanne,
      modeles: {
        trieur: new TrieurScripte(undefined, { reponseAttendue: false, motif: 'Information.' }),
        redacteur: new RedacteurScripte(),
        redacteurDAccompagnement: new RedacteurDAccompagnementScripte(),
        classeur,
      },
    });

    const compte = await tri.trier('commandes');
    expect(compte).toMatchObject({ ok: true, value: { traites: 10, aRetenter: 0, misDeCote: 0 } });
    expect(signalerUnePanne).not.toHaveBeenCalled();
    expect(appels).toHaveLength(10);
    // Huit réponses annoncent un état ; les deux « autre » ne changent rien.
    expect(compte.ok && compte.value.commandes).toHaveLength(8);

    const suivis = await journalDesCommandes.lireLesCommandes('commandes');
    const ETATS = { confirmee: 'confirmee', rupture: 'rupture', delai: 'delai' } as const;
    expect(
      suivis.map(({ numero, etat }) => ({
        numero,
        etat: etat.kind,
        date:
          etat.kind === 'rupture'
            ? etat.disponibleLe
            : etat.kind === 'preparee'
              ? null
              : etat.livraisonLe,
      })),
    ).toEqual(
      bons.map(({ numero, suivi }) => ({
        numero,
        etat: suivi === null ? 'preparee' : ETATS[suivi.etat],
        date: suivi?.date ?? null,
      })),
    );
    // Rejoué, le tri ne reclasse rien.
    expect(await tri.trier('commandes')).toMatchObject({ ok: true, value: { traites: 0 } });
  }, 60_000);
});
