import type { SaisieDeCorrespondant } from '@mailhelper/domain';
import type { ExpediteurDeRelances, ExpediteurDuTableauDeBord } from '@relaismetier/application';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';

export interface ServeurSmtp {
  readonly hote: string;
  readonly port: number;
  /** TLS dès la connexion (port 465). Sans lui, STARTTLS si le serveur le propose. */
  readonly securise: boolean;
  readonly utilisateur: string;
  readonly motDePasse: string;
}

export interface DependancesExpediteurSmtp {
  readonly serveur: ServeurSmtp;
  /** La boîte d'où part le message, qui figure comme expéditeur. */
  readonly expediteur: SaisieDeCorrespondant;
  /** Range le message envoyé, octet pour octet, dans les « Envoyés » de la boîte. */
  readonly copierDansLesEnvoyes: (message: Buffer) => Promise<void>;
  /** Reçoit l'échec de la copie : le message est parti, il ne doit pas être renvoyé. */
  readonly signalerUnePanne: (erreur: unknown) => void;
}

const versAdresse = ({ nom, adresse }: SaisieDeCorrespondant) =>
  nom === null ? adresse : { name: nom, address: adresse };

interface MessageSmtp {
  readonly a: readonly SaisieDeCorrespondant[];
  readonly objet: string;
  readonly corps: string;
  readonly piecesJointes: readonly {
    readonly nom: string;
    readonly type: string;
    readonly contenu: Uint8Array;
  }[];
}

/**
 * Compose le message une fois : le même, Message-ID compris, part par SMTP et est rangé dans les
 * « Envoyés » de la boîte.
 */
function creerLEnvoiSmtp({
  serveur,
  expediteur,
  copierDansLesEnvoyes,
  signalerUnePanne,
}: DependancesExpediteurSmtp): (message: MessageSmtp) => Promise<void> {
  const transport = nodemailer.createTransport({
    host: serveur.hote,
    port: serveur.port,
    secure: serveur.securise,
    auth: { user: serveur.utilisateur, pass: serveur.motDePasse },
  });
  return async ({ a, objet, corps, piecesJointes }) => {
    const message = await new MailComposer({
      from: versAdresse(expediteur),
      to: a.map(versAdresse),
      subject: objet,
      text: corps,
      attachments: piecesJointes.map(({ nom, type, contenu }) => ({
        filename: nom,
        contentType: type,
        content: Buffer.from(contenu),
      })),
    })
      .compile()
      .build();
    await transport.sendMail({
      envelope: { from: expediteur.adresse, to: a.map(({ adresse }) => adresse) },
      raw: message,
    });
    try {
      await copierDansLesEnvoyes(message);
    } catch (erreur) {
      signalerUnePanne(erreur);
    }
  };
}

/** Envoie les relances par SMTP, au client du devis ou au fournisseur de la commande. */
export function creerLExpediteurSmtp(dependances: DependancesExpediteurSmtp): ExpediteurDeRelances {
  const envoyer = creerLEnvoiSmtp(dependances);
  return {
    envoyer: ({ a, objet, corps }) => envoyer({ a: [a], objet, corps, piecesJointes: [] }),
  };
}

/** Envoie le tableau de bord par SMTP, à la direction, le classeur joint. */
export function creerLExpediteurDuTableauDeBord(
  dependances: DependancesExpediteurSmtp,
): ExpediteurDuTableauDeBord {
  const envoyer = creerLEnvoiSmtp(dependances);
  return {
    envoyer: ({ a, objet, corps, classeur }) =>
      envoyer({ a, objet, corps, piecesJointes: [classeur] }),
  };
}
