# 0008 — Relance des devis : une séquence déduite des faits, sur les jours ouvrés

- **Date :** 2026-11-28
- **Statut :** acceptée

## Contexte

Un devis resté sans réponse doit être relancé trois fois, à J+3, J+10 et J+21, puis plus du tout. La relance ne doit jamais partir vers un client qui a déjà répondu, ni un dimanche, un jour férié ou pendant les congés de l'entreprise. Les faits arrivent dans le désordre : le dossier « Envoyés » et la boîte de réception sont relevés séparément, un relevé peut être rejoué, et le service peut être arrêté plusieurs jours.

## Décision

- **La séquence n'est pas un état stocké, c'est un calcul.** `sequenceDeRelance(faits, calendrier)` la déduit à chaque fois de trois sortes de faits : le devis envoyé, les réponses du client, les relances déjà faites. Il n'y a rien à mettre à jour, donc rien à désynchroniser : le même ensemble de faits, dans n'importe quel ordre et même répété, donne la même séquence. C'est vérifié par des tests de propriétés (fast-check).
- **La première réponse du client postérieure à l'envoi arrête tout**, même après les trois relances. Un message du client antérieur à l'envoi (sa demande de devis) ne compte pas. Un devis envoyé deux fois l'a été dès le premier envoi.
- **Les jours sont ceux de l'entreprise** : un instant devient un jour dans le fuseau du calendrier (`Europe/Paris`), pas en UTC. Un devis envoyé à 0 h 30 à Paris l'a été ce jour-là.
- **Une relance qui tombe un jour non ouvré part le premier jour ouvré suivant.** Sont non ouvrés : le samedi, le dimanche, les onze jours fériés nationaux (Pâques calculée, sans les jours propres à l'Alsace-Moselle) et les absences déclarées, bornes comprises.
- **Aucune relance n'est sautée, et deux relances sont espacées d'au moins trois jours.** Après une interruption du service, la relance en retard part dès la reprise, et la suivante attend son échéance et l'écart minimal. Le client ne reçoit jamais deux relances coup sur coup.
- **Le domaine ne dépend que de JavaScript** : `Date.UTC`, `Date.parse` et `Intl.DateTimeFormat`, sans bibliothèque de dates ni `new Date()` (règle du domaine). Le jour de la semaine est calculé depuis le 1er janvier 1970, un jeudi.

### Relève des faits (même phase, second volet)

- **Le dossier « Envoyés » de la boîte est la source.** Chaque PDF joint à un message envoyé est lu par le modèle de lecture de la phase 4 (ADR 0007) : seul un devis lisible ouvre une séquence, et son **numéro** l'identifie, si bien qu'un devis renvoyé garde sa séquence. Le client est celui du devis, comme pour le mail d'accompagnement : un `Courriel` de mailHelper ne porte pas ses destinataires.
- **Une réponse, c'est tout message reçu de l'adresse du client** après l'envoi du devis, dans la même boîte, quelle que soit la casse de l'adresse. Seuls les messages des clients suivis sont gardés en base, avec leur seule date.
- **Les faits sont gardés en base** (`devis_envoyes`, `messages_des_clients`, `relances`) : les dossiers ne sont relus que sur la fenêtre du relevé (72 heures), et un devis reste suivi 90 jours. Un fait daté après l'heure du service est ignoré jusqu'à son heure.
- **Une relance est réservée avant d'être déposée**, par l'insertion de sa ligne (boîte, devis, rang) : la clé primaire départage deux relèves simultanées sans verrou (concurrence optimiste). Un dépôt qui échoue libère la réservation, et la relance est retentée à la relève suivante. Si le service s'arrête entre la réservation et le dépôt, la relance est perdue plutôt que doublée : un client relancé deux fois coûte plus cher qu'une relance manquée.
- **Le texte des relances est écrit d'avance**, sans modèle de langage : il ne dit que ce que dit le devis (numéro, date, objet, validité). La troisième annonce qu'elle est la dernière, et propose un nouveau devis si celui-ci n'est plus valable.

### Mode envoi (même phase, troisième volet)

- **Le brouillon reste la règle.** Une boîte envoie elle-même ses relances seulement si elle le demande (`"relances": "envoi"`, avec son serveur SMTP) **et** si l'interrupteur `ENVOI_DES_RELANCES` est ouvert (`actif`). Coupé, la valeur par défaut, il ramène toutes les boîtes au brouillon ; une valeur mal écrite empêche le service de démarrer plutôt que d'ouvrir l'interrupteur. Les relances sont le seul envoi automatique du projet : jamais une réponse à un client.
- **Une relance envoyée part un jour ouvré, de 9 h à 18 h**, heure de l'entreprise (`envoiPossible`). Due plus tôt, elle est différée sans être réservée, et part à la première relève dans ces heures. Un brouillon, relu avant d'être envoyé, peut être déposé à toute heure.
- **Le message est composé une fois**, envoyé par SMTP avec les identifiants de la boîte, puis le même, Message-ID compris, est rangé, déjà lu, dans « Envoyés » : l'utilisateur y retrouve chaque relance partie. Sans PDF joint, cette copie n'ouvre aucune séquence. Si la copie échoue, la panne est signalée mais la relance reste faite : elle est partie, elle ne doit pas repartir.
- **Seul l'adapter SMTP envoie** (règle `smtp-confine`) ; mailHelper n'utilise nodemailer que pour composer ses brouillons.

## Alternatives écartées

- **Une machine à états stockée** (« relance 1 faite », « en attente de la 2 »…) mise à jour à chaque relevé : deux relevés simultanés ou un fait arrivé en retard la rendraient fausse, et il faudrait la réparer à la main.
- **Rattraper en sautant les relances en retard** (ne faire que la plus récente échue) : plus court, mais le client recevrait « dernière relance » sans avoir eu la première.
- **Échéances en jours ouvrés** (J+3 ouvrés) : plus difficile à expliquer à l'utilisateur. Les échéances restent en jours calendaires, seul le jour d'envoi est décalé.
- **Lire les destinataires du message envoyé** : il aurait fallu les ajouter au `Courriel` de mailHelper, sans dire si le PDF joint est un devis ni lequel.
- **Faire envoyer les relances par n8n** (nœud Email, comme les alertes) : le service ne saurait plus si la relance est partie, et la copie dans « Envoyés » demanderait un second nœud.
- **Un interrupteur en base ou dans n8n**, basculable sans redémarrage : un redémarrage du service prend quelques secondes, et une variable d'environnement ne se modifie pas par erreur depuis une interface.
- **Rédiger les relances avec Claude** : un coût à chaque relance, pour un texte qui ne doit rien inventer.
- **Une bibliothèque de dates** (date-fns, Temporal en polyfill) : le domaine resterait pur, mais pour quatre fonctions, une dépendance de plus à suivre.
