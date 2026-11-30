# 0010 — Rappels d'entretien et confirmations de rendez-vous : export mensuel, courriers à clé

- **Date :** 2026-11-30
- **Statut :** acceptée

## Contexte

Chaque contrat d'entretien annuel appelle une visite à la date anniversaire de la précédente. Le logiciel de gestion n'a pas d'API : il ne sait que produire un export Excel des contrats (client, équipement, dernière visite, et le rendez-vous s'il est pris). Prévenir chaque client à temps, puis lui confirmer son rendez-vous, se fait aujourd'hui de mémoire : un rappel oublié, c'est une visite perdue, et un rappel envoyé deux fois agace le client.

## Décision

- **Une adresse dédiée, `envoi-contrats@`**, sur le modèle de `envoi-commandes@` (ADR 0009) : la direction y transfère l'export chaque mois (`expediteursAutorises`), un seul classeur par transfert. Le tri de cette boîte prépare des courriers au lieu de trier, **sans modèle de langage**, donc même sans clé d'API ; n8n ne change pas.
- **L'export est lu par le `LecteurSources` de FindAndFill**, et sa structure vérifiée par empreinte (`repererTableau`) : [config/contrats.json](../../config/contrats.json) décrit l'onglet et les en-têtes, et doit nommer les sept colonnes que le service lit. Un export modifié est refusé avec la liste des changements.
- **Un rappel pour chaque échéance du mois ou du mois suivant**, sans rendez-vous pris depuis la dernière visite. L'échéance est la date anniversaire de la dernière visite. Chaque export couvre ainsi deux mois : un export manqué ne fait perdre aucun rappel.
- **Une confirmation pour chaque rendez-vous à venir** (colonnes « Rendez-vous » et « Heure du rendez-vous », l'heure en texte : une heure Excel se lit comme une date). Le rendez-vous du jour même n'est plus confirmé.
- **Chaque courrier a une clé déduite des données** : un rappel par contrat et par échéance, une confirmation par contrat et par rendez-vous. Il est **réservé** en base (table `rappels`, clé primaire, migration 8) avant d'être déposé ; un échec le libère, et l'export est retenté sans refaire les courriers déjà déposés. Un export transféré deux fois, ou celui du mois suivant qui couvre encore la même échéance, ne refait donc rien ; un rendez-vous déplacé appelle une nouvelle confirmation.
- **Les textes sont écrits d'avance**, comme ceux des relances (ADR 0008) : ils ne disent rien que l'export ne dise. Les courriers sont déposés en brouillon dans `accueil@` (`brouillonsDans`), adressés au client.
- **Les refus sont des états, pas des pannes** : expéditeur non autorisé, pas ou trop de classeurs, classeur illisible, export de structure inconnue, aucun contrat. Une ligne illisible (courriel invalide, date ou heure illisible, rendez-vous incomplet) n'empêche pas les autres courriers : le transfert est mis de côté avec un message qui dit combien sont prêts et quels contrats traiter à la main.

## Conséquences

- Le jeu synthétique transfère deux exports, fin février puis fin mars, et le manifeste donne les courriers de chacun : un rendez-vous pris en février est visité en mars, et l'échéance du 27 mars, déjà rappelée en février, ne l'est pas une seconde fois. Un test de bout en bout contre GreenMail le vérifie.
- Les rendez-vous restent tenus dans le logiciel de gestion : le service n'en prend aucun, il ne fait que prévenir et confirmer.

## Alternatives écartées

- **Les échéances du seul mois suivant** : un export transféré en retard, ou oublié un mois, aurait fait perdre des rappels sans que rien ne le signale.
- **Un rendez-vous pris en réponse au rappel, détecté par le modèle** : il faudrait que l'équipe fixe le rendez-vous ailleurs, puis que le modèle le retrouve dans le courriel ; la colonne de l'export dit la même chose, sans incertitude.
- **Un dossier surveillé** pour l'export : écarté pour la même raison qu'en phase 6 (ADR 0009).
