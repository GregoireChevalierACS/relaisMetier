# 0012 — Banc de pointe : la vraie pile, un faux Claude, une semaine rejouée par cycles

- **Date :** 2026-12-04
- **Statut :** acceptée

## Contexte

La phase 8 demande de prouver qu'une semaine de pointe (trois fois le volume ordinaire) est traitée sans qu'aucun courriel n'attende plus de 15 minutes, et d'en chiffrer le coût d'API. Elle demande aussi de choisir le parallélisme par défaut du tri. batchTester sait lancer un système externe, maintenant aussi un système lent, gardé dans son propre projet (son ADR 0004).

Un modèle de files d'attente aurait été rapide et déterministe, mais il n'aurait fait que prédire la tenue du service. Rejouer une semaine sur la vraie pile avec la vraie API aurait coûté le prix d'une semaine à chaque point d'un balayage.

## Décision

- **La vraie pile, sauf Claude.** Le service, PostgreSQL et GreenMail tournent comme en production, dans une surcouche (`compose.pointe.yaml`). Le service y trie avec une clé factice et une autre adresse d'API (`URL_DE_L_API_CLAUDE`), qui vise un faux Claude lancé par le banc sur la machine.
- **Le faux Claude imite l'API Messages.** Il répond au tri et à la rédaction dans le format attendu par les adapters du service (vérifié avec leurs vrais trieur et rédacteur). Sa latence est un paramètre de la passe. Son usage est estimé à partir de la longueur des textes (3,5 caractères par jeton), cache de la consigne de rédaction compris, puis chiffré avec les prix de l'évaluation. Il juge une réponse attendue d'après la référence du dossier que porte chaque courriel de la semaine (`R-…` ou `S-…`).
- **Une semaine de pointe générée par graine.** Le jeu synthétique produit `volume × 50` courriels de clients pour devis@ et accueil@. Le lundi et les débuts de matinée y sont plus chargés. La part des courriels qui demandent une rédaction est un réglage.
- **Rejouée comme n8n la traiterait.** Toutes les 5 minutes, le banc relève chaque boîte puis les trie, par les mêmes routes HTTP. Entre deux cycles, le temps est virtuel : les heures creuses sont sautées et les courriels arrivés sont déposés dans GreenMail. Pendant un cycle, le temps est réel : la durée mesurée fait avancer l'horloge, et un cycle de plus de 5 minutes repousse le suivant. Le retard d'un courriel va de son arrivée à la fin du tri qui l'a traité, les plus anciens d'abord. Comme en production, la réception ne garde que 72 heures de courriels. n8n est arrêté pendant le banc.
- **Un système externe de batchTester.** `batchtester/pointe/systeme.json` lance le banc, une itération à la fois et avec une heure par itération au plus. Paramètres : volume, part à rédiger, parallélisme, latences du tri et de la rédaction. Mesures : retards maximal et moyen, tenue (retard maximal ≤ 15 min), coût estimé, appels, cycles trop longs, durée réelle.
- **Le coût est recalé par une passe réelle**, lancée sciemment et une seule fois, sur la semaine de pointe par défaut. Avec `API_DU_BANC=reelle`, le faux Claude devient un relais. Il transmet chaque requête du service à la vraie API, avec la clé de `.env` (le service, lui, garde la clé factice), et relève les latences et l'usage réels. Une seule passe est permise par lancement. Les latences et le nombre de caractères par jeton du faux Claude seront corrigés d'après elle. Chaque passe, fausse ou réelle, rapporte aussi les latences moyennes du tri et de la rédaction.

## Conséquences

- Un point de balayage ne coûte rien, mais il dure le temps réel des cycles : quelques minutes par passe.
- Le banc ne redonne pas exactement les mêmes mesures pour la même graine, car les durées varient d'une passe à l'autre. batchTester le tolère pour un système gardé hors de son dépôt.
- Le résultat ne vaut que pour la latence supposée de l'API. C'est pourquoi elle est un paramètre, et la passe réelle la mesure.
- Pendant le banc, le service est publié sur `127.0.0.1:3300` et la pile n'a pas de n8n. On revient à la pile normale avec `docker compose up -d --force-recreate service n8n`.

## Alternatives écartées

- **Un modèle de files d'attente dans batchTester** : rapide, mais il ne fait que prédire la tenue du service, sans la vérifier.
- **La vraie API à chaque passe** : le coût d'une semaine de pointe par point de balayage.
- **Rejouer la semaine en temps réel** : une semaine par passe.
- **Piloter le banc par n8n** : son déclenchement toutes les 5 minutes ne se compresse pas, et la CLI n8n met plusieurs secondes à démarrer pour chaque appel.
