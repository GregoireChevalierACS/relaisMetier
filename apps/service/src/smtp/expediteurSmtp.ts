import type { SaisieDeCorrespondant } from '@mailhelper/domain';
import type { ExpediteurDeRelances } from '@relaismetier/application';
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
  /** La boîte d'où partent les relances, qui figure comme expéditeur. */
  readonly expediteur: SaisieDeCorrespondant;
  /** Range le message envoyé, octet pour octet, dans les « Envoyés » de la boîte. */
  readonly copierDansLesEnvoyes: (message: Buffer) => Promise<void>;
  /** Reçoit l'échec de la copie : la relance est partie, elle ne doit pas être renvoyée. */
  readonly signalerUnePanne: (erreur: unknown) => void;
}

const versAdresse = ({ nom, adresse }: SaisieDeCorrespondant) =>
  nom === null ? adresse : { name: nom, address: adresse };

/**
 * Envoie les relances par SMTP. Le message est composé une fois : le même, Message-ID compris,
 * part au client et est rangé dans les « Envoyés ».
 */
export function creerLExpediteurSmtp({
  serveur,
  expediteur,
  copierDansLesEnvoyes,
  signalerUnePanne,
}: DependancesExpediteurSmtp): ExpediteurDeRelances {
  const transport = nodemailer.createTransport({
    host: serveur.hote,
    port: serveur.port,
    secure: serveur.securise,
    auth: { user: serveur.utilisateur, pass: serveur.motDePasse },
  });
  return {
    async envoyer({ a, objet, corps }) {
      const message = await new MailComposer({
        from: versAdresse(expediteur),
        to: versAdresse(a),
        subject: objet,
        text: corps,
      })
        .compile()
        .build();
      await transport.sendMail({
        envelope: { from: expediteur.adresse, to: [a.adresse] },
        raw: message,
      });
      try {
        await copierDansLesEnvoyes(message);
      } catch (erreur) {
        signalerUnePanne(erreur);
      }
    },
  };
}
