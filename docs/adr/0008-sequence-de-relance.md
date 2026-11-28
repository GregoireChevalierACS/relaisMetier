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

## Alternatives écartées

- **Une machine à états stockée** (« relance 1 faite », « en attente de la 2 »…) mise à jour à chaque relevé : deux relevés simultanés ou un fait arrivé en retard la rendraient fausse, et il faudrait la réparer à la main.
- **Rattraper en sautant les relances en retard** (ne faire que la plus récente échue) : plus court, mais le client recevrait « dernière relance » sans avoir eu la première.
- **Échéances en jours ouvrés** (J+3 ouvrés) : plus difficile à expliquer à l'utilisateur. Les échéances restent en jours calendaires, seul le jour d'envoi est décalé.
- **Une bibliothèque de dates** (date-fns, Temporal en polyfill) : le domaine resterait pur, mais pour quatre fonctions, une dépendance de plus à suivre.
