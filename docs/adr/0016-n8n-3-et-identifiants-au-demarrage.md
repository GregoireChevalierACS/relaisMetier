# 0016 — n8n 3 : identifiants enregistrés après le démarrage de n8n

- **Date :** 2026-12-08
- **Statut :** acceptée. Remplace le conteneur `n8n-init` de l'[ADR 0001](0001-n8n-orchestre-le-service-decide.md) et l'image `n8nio/n8n:2.49.3` de l'[ADR 0003](0003-versions-de-l-outillage.md).

## Contexte

Dependabot propose n8n 3.4.1, première version stable de la 3.x (PR #29). La liste officielle des changements cassants de la 3.0 ne touche aucun de nos nœuds : déclencheur planifié, requête HTTP, If, Set, envoi de courriel et déclencheur d'erreur. Nos workflows se réexportent à l'identique.

Un changement nous touche en revanche : la rotation des clés de chiffrement, désormais active par défaut. n8n garde ses clés de chiffrement en base, et seules les commandes `start`, `worker` et `webhook` créent la clé active d'une base neuve. Or le conteneur `n8n-init` enregistrait l'identifiant du service **avant** le démarrage de n8n. Sur une base neuve, `n8n import:credentials` échouait donc : « No active encryption key found ». C'est ce qui faisait échouer le smoke test de la PR #29.

Faire passer `n8n-init` après n8n ne suffisait pas : `docker compose up --wait` rend la main pendant qu'un conteneur ponctuel tourne encore. Rien ne garantissait alors que l'identifiant était enregistré quand les scripts commençaient à exécuter des workflows.

## Décision

- **L'enregistrement se fait dans le conteneur n8n**, par son point d'entrée `docker/n8n/demarrer.sh`. Le script démarre n8n, attend qu'il réponde, puis lance `initialiser.sh`, qui enregistre l'identifiant du service et le SMTP des alertes, comme avant. Le conteneur `n8n-init` disparaît.
- **L'enregistrement est réessayé**, toutes les 2 secondes, jusqu'à 30 fois. `/healthz` répond dès que le serveur HTTP écoute, parfois avant que n8n ait créé sa clé active : c'est ce qu'a montré la première CI de cette PR, alors que l'essai local avait réussi du premier coup.
- **n8n n'est en bonne santé qu'une fois l'enregistrement réussi**, grâce à un fichier témoin vérifié par son contrôle de santé. `up --wait`, les scripts et la mise à jour ([ADR 0015](0015-mise-a-jour-et-retour-arriere.md)) attendent donc des identifiants à jour, et un enregistrement raté se voit comme un n8n malade.
- **Les secrets ne restent pas dans l'environnement de n8n.** `SECRET_PARTAGE` et les variables `SMTP_*` sont retirées avant le lancement de n8n ; seul l'enregistrement, lancé avant, en garde une copie. Il est détaché deux fois, pour être rattaché à `tini` (le processus 1), qui le récupère une fois fini.
- **La rotation des clés reste active**, comme n8n le prévoit par défaut. Les clés étant en base, la sauvegarde les emporte. L'essai de restauration vérifie toujours que n8n déchiffre ses identifiants sur une pile neuve.
- **Image `n8nio/n8n:3.4.1`**, sortie le 26 novembre 2026, après la quarantaine de 3 jours.

## Conséquences

- Il n'y a plus de retour possible en 2.x une fois la base migrée, sauf en restaurant une sauvegarde faite avant : `pnpm mettre-a-jour` la fait lui-même, et `pnpm revenir` la remet.
- Sur une installation existante, l'ancien conteneur `n8n-init` deviendrait orphelin : `pnpm mettre-a-jour` lance `up --remove-orphans`, qui l'enlève.
- n8n 3 applique par défaut une politique de sécurité du contenu (CSP). Derrière Caddy, la vérification de démonstration passe sans réglage.
- Les montées de n8n restent manuelles : la PR Dependabot donne la version, et le smoke test et les essais de la CI la valident.

## Essais

- **Pile neuve en 3.4.1** : smoke test complet, essai de restauration, et identifiants déchiffrés sur une pile neuve.
- **Base existante de 2.49.3 passée en 3.4.1** : n8n migre et retrouve ses 4 workflows ; il réenregistre l'identifiant du service et déchiffre les 2 identifiants créés sous 2.x.
- **En 2.49.3**, le nouveau point d'entrée fonctionne aussi.

## Alternatives écartées

- **Désactiver la rotation des clés** (`N8N_ENV_FEAT_ENCRYPTION_KEY_ROTATION=false`) : un drapeau absent de la documentation, et une protection en moins.
- **`n8n-init` après n8n, attendu par chaque script** (`docker compose wait`) : une attente à ajouter partout, et `docker compose up -d --wait` lancé à la main n'attendrait toujours pas.
- **Rester en 2.x** : la 3.x est la version stable depuis la 3.4.1, et Dependabot la reproposerait à chaque passage.
