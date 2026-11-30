import type { Courriel } from '@mailhelper/domain';
import type { DevisLu } from '@relaismetier/domain';

import type { ClasseurDeReponses, Redacteur, RedacteurDAccompagnement, Trieur } from '../ports.js';

/** Réponse écrite à l'avance, ou panne (une Error est levée au lieu d'être renvoyée). */
type Reponse = unknown;

/** Modèle qui rejoue des réponses écrites à l'avance par identifiant de courriel. */
abstract class ModeleScripte {
  readonly appels: string[] = [];
  enCours = 0;
  maximumSimultane = 0;

  constructor(
    private readonly reponses: ReadonlyMap<string, Reponse>,
    private readonly parDefaut: Reponse,
  ) {}

  protected async repondre(courriel: Courriel): Promise<unknown> {
    this.appels.push(courriel.id);
    this.enCours += 1;
    this.maximumSimultane = Math.max(this.maximumSimultane, this.enCours);
    // Laisse les autres appels démarrer, pour mesurer la concurrence réelle.
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.enCours -= 1;
    const reponse = this.reponses.has(courriel.id)
      ? this.reponses.get(courriel.id)
      : this.parDefaut;
    if (reponse instanceof Error) throw reponse;
    return reponse;
  }
}

export class TrieurScripte extends ModeleScripte implements Trieur {
  constructor(
    reponses: ReadonlyMap<string, Reponse> = new Map(),
    parDefaut: Reponse = { reponseAttendue: true, motif: 'Le client pose une question.' },
  ) {
    super(reponses, parDefaut);
  }

  trier(courriel: Courriel): Promise<unknown> {
    return this.repondre(courriel);
  }
}

export class RedacteurScripte extends ModeleScripte implements Redacteur {
  constructor(
    reponses: ReadonlyMap<string, Reponse> = new Map(),
    parDefaut: Reponse = { texte: 'Bonjour,\n\nNous vous répondons dès que possible.' },
  ) {
    super(reponses, parDefaut);
  }

  rediger(courriel: Courriel): Promise<unknown> {
    return this.repondre(courriel);
  }
}

export class ClasseurScripte extends ModeleScripte implements ClasseurDeReponses {
  constructor(
    reponses: ReadonlyMap<string, Reponse> = new Map(),
    parDefaut: Reponse = { nature: 'autre', date: null },
  ) {
    super(reponses, parDefaut);
  }

  classer(courriel: Courriel): Promise<unknown> {
    return this.repondre(courriel);
  }
}

/** Rédacteur d'accompagnement qui rejoue des réponses écrites à l'avance par numéro de devis. */
export class RedacteurDAccompagnementScripte implements RedacteurDAccompagnement {
  /** Les devis reçus : seuls les champs lus, jamais le PDF. */
  readonly appels: DevisLu[] = [];

  constructor(
    private readonly reponses: ReadonlyMap<string, Reponse> = new Map(),
    private readonly parDefaut: Reponse = {
      texte: 'Bonjour,\n\nVeuillez trouver ci-joint notre devis.',
    },
  ) {}

  rediger(devis: DevisLu): Promise<unknown> {
    this.appels.push(devis);
    const reponse = this.reponses.has(devis.numero)
      ? this.reponses.get(devis.numero)
      : this.parDefaut;
    return reponse instanceof Error ? Promise.reject(reponse) : Promise.resolve(reponse);
  }
}
