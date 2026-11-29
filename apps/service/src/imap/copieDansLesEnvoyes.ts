import type { ConnexionImap } from '@mailhelper/imap';
import { ImapFlow } from 'imapflow';

/**
 * Range un message envoyé par SMTP dans le dossier « Envoyés » de la boîte, déjà lu : comme s'il
 * était parti d'une messagerie, l'utilisateur y retrouve chaque relance envoyée. Une boîte sans
 * dossier des envoyés est mal configurée : c'est une panne, pas un dossier à créer.
 */
export function creerLaCopieDansLesEnvoyes(
  connexion: ConnexionImap,
): (message: Buffer) => Promise<void> {
  return async (message) => {
    const client = new ImapFlow({
      host: connexion.hote,
      port: connexion.port,
      secure: connexion.securise,
      auth: { user: connexion.utilisateur, pass: connexion.motDePasse },
      logger: false,
    });
    await client.connect();
    try {
      const envoyes = (await client.list()).find(({ specialUse }) => specialUse === '\\Sent');
      if (envoyes === undefined) throw new Error('Aucun dossier \\Sent dans cette boîte.');
      await client.append(envoyes.path, message, ['\\Seen']);
    } finally {
      await client.logout();
    }
  };
}
