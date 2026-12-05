import { ImapFlow } from 'imapflow';

// Les boîtes de GreenMail, vues par le banc de pointe : il les vide avant chaque passe et y dépose
// les courriels au fil de la semaine. Outil de test, jamais livré : GreenMail tourne sans
// authentification, chaque compte est créé à la première connexion.

export interface BoitesDeTest {
  /** Vide tous les dossiers de la boîte : réception, brouillons, envoyés. */
  vider(adresse: string): Promise<void>;
  /** Dépose un courriel dans la réception, daté de l'instant du dépôt. */
  deposer(adresse: string, eml: Buffer): Promise<void>;
  /** Retire de la réception ses `nombre` plus anciens courriels. */
  retirerLesPlusAnciens(adresse: string, nombre: number): Promise<void>;
  fermer(): Promise<void>;
}

export interface ServeurDeTest {
  readonly hote: string;
  readonly port: number;
}

export function ouvrirLesBoitesDeTest({ hote, port }: ServeurDeTest): BoitesDeTest {
  const connexions = new Map<string, Promise<ImapFlow>>();
  const connexion = (adresse: string): Promise<ImapFlow> => {
    let ouverte = connexions.get(adresse);
    if (ouverte === undefined) {
      const client = new ImapFlow({
        host: hote,
        port,
        secure: false,
        auth: { user: adresse, pass: 'pointe' },
        logger: false,
      });
      ouverte = client.connect().then(() => client);
      connexions.set(adresse, ouverte);
    }
    return ouverte;
  };

  return {
    async vider(adresse) {
      const client = await connexion(adresse);
      for (const { path } of await client.list()) {
        const dossier = await client.mailboxOpen(path);
        if (dossier.exists > 0) await client.messageDelete('1:*');
      }
    },
    async deposer(adresse, eml) {
      const client = await connexion(adresse);
      await client.append('INBOX', eml);
    },
    async retirerLesPlusAnciens(adresse, nombre) {
      if (nombre <= 0) return;
      const client = await connexion(adresse);
      await client.mailboxOpen('INBOX');
      await client.messageDelete(`1:${String(nombre)}`);
    },
    async fermer() {
      const clients = await Promise.all(connexions.values());
      connexions.clear();
      await Promise.all(clients.map((client) => client.logout()));
    },
  };
}
