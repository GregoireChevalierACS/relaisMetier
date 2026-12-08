# relaisMetier

Démonstration : automatiser l'administratif d'une petite entreprise d'artisans **fictive**, avec **n8n** comme chef d'orchestre et un **service TypeScript** qui porte les règles métier. Toutes les données sont synthétiques.

- Ce qui est prévu, phase par phase : [ROADMAP.md](ROADMAP.md)
- Comment le code est écrit : [docs/bonnes-pratiques.md](docs/bonnes-pratiques.md)
- Pourquoi : [docs/adr/](docs/adr/)

## Prérequis

- Docker (avec Compose v2)
- Node 24 (version exacte dans `.node-version`) et pnpm, activé par `corepack enable`
- Git

## Démarrage

```sh
git clone --recurse-submodules <url du dépôt>
cd relaisMetier
pnpm install
pnpm env:creer          # crée .env avec des secrets aléatoires (jamais versionné)
docker compose up -d --build --wait
pnpm n8n:importer       # importe les workflows versionnés dans n8n
```

L'interface de n8n est sur <http://127.0.0.1:5678>. Au premier accès, elle demande de créer le compte propriétaire.

Pour vérifier que tout fonctionne de bout en bout :

```sh
pnpm smoke              # démarre la pile, importe les workflows, exécute « Vérifier le service »
```

## Ce que contient la pile

| Conteneur   | Rôle                                                                                             | Accès depuis la machine  |
| ----------- | ------------------------------------------------------------------------------------------------ | ------------------------ |
| `n8n`       | Planifie, déclenche, réessaie, alerte. À chaque démarrage, réenregistre l'identifiant du service | `127.0.0.1:5678`         |
| `service`   | Règles métier, accès aux boîtes (`/sante`, `/boites`, `/boites/:id/…`)                           | aucun (réseau interne)   |
| `postgres`  | Une base `n8n`, une base `relais`, chacune avec son rôle                                         | aucun                    |
| `greenmail` | Serveur SMTP et IMAP de test                                                                     | `127.0.0.1:3025`, `3143` |

Le service n'est joignable que par n8n, et chaque route exige l'en-tête `x-secret-partage` ([ADR 0001](docs/adr/0001-n8n-orchestre-le-service-decide.md)).

Sur le serveur de démonstration, un conteneur `caddy` s'ajoute devant n8n, qui n'est plus publié (voir [Serveur de démonstration](#serveur-de-démonstration)).

## Configuration

Toutes les variables sont décrites dans [.env.example](.env.example). `pnpm env:creer` ne remplace jamais un `.env` existant : il le complète seulement avec les variables apparues depuis dans le modèle.

### Boîtes relevées

Les boîtes partagées sont décrites dans [config/boites.json](config/boites.json) : identifiant, adresse, serveur IMAP, parallélisme. Ce fichier est versionné et ne contient aucun secret. Le mot de passe de chaque boîte vient de `.env` (`BOITE_<ID>_MOT_DE_PASSE`, par exemple `BOITE_DEVIS_MOT_DE_PASSE`).

Le fichier fourni décrit les cinq boîtes de démonstration sur GreenMail. Chez un hébergeur réel, il faut `"port": 993`, `"securise": true` et un mot de passe d'application.

### Tri et brouillons par Claude

Le tri (Claude Haiku 5.5) et la rédaction des brouillons (Claude Sonnet 5.5) demandent une clé de l'API Claude. Ajoutez-la à `.env` (la ligne est commentée dans `.env.example`, pour que `pnpm env:creer` n'y mette pas une valeur aléatoire) :

```sh
ANTHROPIC_API_KEY=sk-ant-…
```

Sans clé, le service relève les boîtes mais ne trie pas : `POST /boites/:id/trier` répond `"desactive": true`, et les courriels restent « à trier ». Chaque appel au modèle est facturé : le smoke test force donc toujours le tri à l'état désactivé. Les réponses aux questions fréquentes, utilisées par la rédaction, sont dans [config/reponses-frequentes.md](config/reponses-frequentes.md) ([ADR 0005](docs/adr/0005-tri-et-redaction-par-claude.md)).

### Envoi des devis

Pour envoyer un devis, transférez son PDF à `envoi-devis@` : un brouillon adressé au client, rédigé par Claude à partir des champs du devis, PDF joint, apparaît dans la boîte `devis@`. Seules les adresses `expediteursAutorises` de [config/boites.json](config/boites.json) sont acceptées, un seul PDF par transfert. Le devis est lu selon le modèle [config/modeles/devis.json](config/modeles/devis.json) ; s'il ne correspond pas (mise en page modifiée, PDF scanné, champ illisible), aucun brouillon n'est préparé, et la cause figure dans le compte rendu du tri, dans n8n ([ADR 0007](docs/adr/0007-accompagnement-des-devis.md)). Comme le tri, l'accompagnement demande une clé d'API.

### Relances des devis

Chaque devis PDF joint à un message du dossier « Envoyés » de `devis@` (`"relances": "brouillon"` dans [config/boites.json](config/boites.json)) ouvre une séquence : sans réponse du client, un brouillon de relance est déposé dans `devis@` à J+3, J+10 puis J+21. Le premier message reçu de l'adresse du client après l'envoi arrête tout. Une relance qui tombe un week-end, un jour férié ou pendant une fermeture déclarée dans [config/calendrier.json](config/calendrier.json) part le premier jour ouvré suivant ([ADR 0008](docs/adr/0008-sequence-de-relance.md)). Les relances sont écrites d'avance, sans Claude : elles ne demandent pas de clé d'API.

Après une période d'essai, une boîte peut envoyer ses relances elle-même : `"relances": "envoi"`, avec son serveur d'envoi (`"smtp": { "hote", "port", "securise" }`, mêmes identifiants qu'en IMAP). Elles partent alors les jours ouvrés de 9 h à 18 h, et leur copie est rangée dans « Envoyés ». Encore faut-il ouvrir l'**interrupteur** : `ENVOI_DES_RELANCES=actif` dans `.env`, puis `docker compose up -d service`. Coupé (`coupe`, la valeur par défaut), il ramène toutes les boîtes au brouillon : rien ne part sans relecture. Le journal du service dit au démarrage ce que fait chaque boîte.

### Commandes fournisseurs

Pour commander les articles des devis signés, transférez l'export Excel des devis signés du logiciel de devis à `envoi-commandes@` : chaque devis donne, dans `commandes@`, un bon de commande en brouillon par fournisseur, adressé au fournisseur, le bon rempli joint ([ADR 0009](docs/adr/0009-bons-de-commande.md)). La structure de l'export et les fournisseurs (nom tel que l'export l'écrit, adresse, gabarit, modèle de bon) sont décrits dans [config/commandes.json](config/commandes.json) ; les gabarits sont dans [config/gabarits/](config/gabarits/), les modèles dans [config/modeles/](config/modeles/). Un bon n'est jamais préparé deux fois, même si l'export est transféré de nouveau. Aucune clé d'API n'est nécessaire.

Les réponses des fournisseurs, reçues dans `commandes@`, mettent à jour leur commande : confirmée, reportée ou en rupture, avec la date annoncée. Claude Haiku les classe (clé d'API nécessaire) ; le numéro de commande est lu dans le courriel. Une question ou une facture ne change rien et reste à traiter par l'équipe. Les commandes mises à jour figurent dans le compte rendu du tri, dans n8n.

Une commande envoyée restée sans nouvelles de son fournisseur est relancée comme un devis : à J+3, J+10 puis J+21, en brouillon (`"relances": "brouillon"` sur la boîte `commandes`), ou par envoi si la boîte et l'interrupteur le permettent. Tout message du fournisseur qui cite la commande arrête ses relances.

### Rappels d'entretien

Chaque mois, transférez l'export Excel des contrats d'entretien à `envoi-contrats@` : `accueil@` reçoit en brouillon un rappel pour chaque échéance du mois ou du mois suivant sans rendez-vous, et une confirmation pour chaque rendez-vous à venir, adressés au client ([ADR 0010](docs/adr/0010-rappels-d-entretien.md)). L'échéance est la date anniversaire de la dernière visite ; le rendez-vous et son heure sont deux colonnes de l'export. La structure de l'export est décrite dans [config/contrats.json](config/contrats.json). Un courrier n'est jamais préparé deux fois, même si l'export du mois suivant couvre encore la même échéance. Les textes sont écrits d'avance : aucune clé d'API n'est nécessaire.

### Tableau de bord

Chaque lundi à 8 h, le workflow « Envoyer le tableau de bord » fait envoyer à la direction le classeur de la semaine écoulée : devis envoyés, relances faites et devis signés, avec les sept semaines d'avant ([ADR 0011](docs/adr/0011-tableau-de-bord.md)). Les chiffres sont comptés sur les faits déjà en base : envois de devis et relances relevés dans les boîtes, dates de signature lues dans l'export des devis signés transféré à `envoi-commandes@`. Le classeur est rempli par FindAndFill dans le gabarit [config/gabarits/tableau-de-bord.xlsx](config/gabarits/tableau-de-bord.xlsx) ; la boîte d'envoi (qui doit avoir son serveur SMTP) et les destinataires sont dans [config/tableau-de-bord.json](config/tableau-de-bord.json). Un tableau ne part qu'une fois par semaine, même si le workflow est relancé.

### Alertes

Quand un workflow échoue, le workflow d'erreur « Alerter l'administrateur » écrit à `ADRESSE_DE_L_ADMINISTRATEUR`, au plus une fois par heure et par cause (le service décide, n8n envoie). Par défaut, les alertes partent par GreenMail vers une adresse fictive ; pour un vrai serveur, décommentez dans `.env` les variables `SMTP_*` de `.env.example`, puis relancez la pile : `n8n-init` réenregistre l'identifiant SMTP à chaque démarrage.

**Sauvegardez `N8N_ENCRYPTION_KEY`** : sans elle, les identifiants enregistrés dans n8n sont illisibles.

## Jeu de données synthétique

Toutes les données du projet sont fictives et générées par graine :

```sh
pnpm generer:jeu --graine 42   # écrit donnees-synthetiques/ (courriels, devis PDF, réponses aux devis, exports Excel, attendus.json)
pnpm jeu:charger               # vide les boîtes de GreenMail, y charge les courriels reçus et les devis envoyés
pnpm generer:gabarits          # régénère les gabarits des bons de commande et du tableau de bord (config/gabarits/)
```

La même graine redonne exactement les mêmes fichiers. Les attendus de chaque fichier (catégorie d'un courriel, champs d'un devis, jours de relance…) sont dans `attendus.json`. Le détail est dans la [feuille de route](ROADMAP.md#phase-1--jeu-de-données-synthétique).

## Banc de pointe

Le banc rejoue une semaine chargée sur la vraie pile, avec un faux Claude à la place de l'API : rien n'est facturé. Il mesure le retard des courriels et le coût qu'aurait eu la semaine ([ADR 0012](docs/adr/0012-banc-de-pointe.md)). Il se lance depuis [batchTester](https://github.com/GregoireChevalierACS/batchTester), cloné à côté de ce dépôt :

```sh
# Depuis batchTester : une passe de la semaine de pointe par défaut (×3, parallélisme 2)
pnpm --silent simuler ../testN8N/batchtester/pointe/systeme.json -n 1 -g 42
# Ou dans l'interface, avec ses balayages (parallélisme, volume…)
BATCHTESTER_SYSTEMES=../testN8N/batchtester pnpm studio
```

Pour recaler le banc sur la vraie API, une passe réelle (**facturée**, une seule par lancement) : `API_DU_BANC=reelle pnpm --silent simuler ../testN8N/batchtester/pointe/systeme.json -n 1 -g 42`. Le faux Claude relaie alors vers l'API avec la clé `ANTHROPIC_API_KEY` de `.env`, et rapporte les latences et le coût réels.

Le banc démarre lui-même la pile avec `compose.pointe.yaml` et arrête n8n, dont le relevé automatique se mêlerait aux cycles. Une passe dure quelques minutes de temps réel. Pour revenir à la pile normale : `docker compose up -d --force-recreate service n8n`.

## Serveur de démonstration

Sur un VPS, la surcouche `compose.demonstration.yaml` place Caddy devant l'interface de n8n. Caddy sert l'interface en HTTPS, avec un certificat Let's Encrypt qu'il obtient et renouvelle seul. n8n n'est plus joignable en direct, et le service ne l'est toujours pas ([ADR 0013](docs/adr/0013-frontal-https-de-demonstration.md)).

Avant le premier démarrage :

1. Faire pointer le nom de domaine (enregistrement A ou AAAA) vers le serveur.
2. Ouvrir les ports 80 et 443 (TCP, plus 443 en UDP pour HTTP/3).
3. Décommenter dans `.env` les deux lignes du serveur de démonstration, et y mettre le domaine :

   ```sh
   DOMAINE_N8N=n8n.exemple.fr
   COMPOSE_FILE=compose.yaml:compose.demonstration.yaml
   ```

   Compose lit `COMPOSE_FILE` lui-même : chaque commande du serveur, celles des scripts `pnpm` comprises, prend alors la surcouche.

```sh
docker compose up -d --build --wait
pnpm n8n:importer
```

L'interface est alors sur `https://<DOMAINE_N8N>`.

Pour vérifier la surcouche en local, sans domaine : `pnpm demonstration:verifier`. Caddy y signe lui-même le certificat de `localhost`, sur les ports 8080 et 8443. Le script remet ensuite la pile de développement.

### Sauvegarde quotidienne

`pnpm sauvegarder` écrit une sauvegarde datée dans `sauvegardes/` (ignoré de git) et n'y garde que les 14 plus récentes (`--garder`). Une sauvegarde contient les deux bases (`n8n.dump`, `relais.dump`), les workflows en JSON (`workflows.json`) et un manifeste : commit du dépôt, images, empreinte de chaque fichier, nombre de lignes de chaque table. n8n et le service sont arrêtés pendant les vidages, une vingtaine de secondes, pour que les deux bases soient cohérentes entre elles ([ADR 0014](docs/adr/0014-sauvegarde-et-restauration.md)).

Pour la lancer chaque nuit, ajouter au cron de l'utilisateur qui gère la pile (`crontab -e`), avec les chemins du serveur (`command -v pnpm`, `pwd`) :

```sh
PATH=/usr/local/bin:/usr/bin:/bin
0 3 * * * cd /srv/relaisMetier && pnpm --silent sauvegarder >> sauvegardes/journal.log 2>&1
```

Deux précautions, que le script ne prend pas pour vous :

- **Copier les sauvegardes ailleurs** (par exemple `rsync` depuis une autre machine) : sur le serveur seul, elles disparaissent avec lui.
- **Garder le `.env` à part**, dans un gestionnaire de mots de passe, jamais avec les sauvegardes. Sans sa `N8N_ENCRYPTION_KEY`, les identifiants enregistrés dans n8n sont illisibles.

### Restaurer sur une autre machine

1. Installer les prérequis et cloner le dépôt (voir [Démarrage](#démarrage)), puis y remettre le `.env` du serveur sauvegardé.
2. Copier le dossier de la sauvegarde sur la machine.
3. Démarrer la base seule, puis restaurer :

   ```sh
   docker compose up -d --wait postgres
   pnpm restaurer chemin/vers/2026-12-07T02-00-00Z --remplacer
   docker compose up -d --build --wait
   ```

`pnpm restaurer` vérifie d'abord l'empreinte de chaque fichier. Il remplace ensuite les deux bases, puis vérifie que chaque table a retrouvé son nombre de lignes. Il signale aussi une image différente de celle de la sauvegarde. n8n rouvre alors avec ses workflows, ses identifiants, son historique et le compte propriétaire.

`pnpm sauvegarde:verifier` rejoue cet essai à chaque CI : il sauvegarde la pile en marche et restaure la sauvegarde sur une pile neuve, à côté. Il vérifie que n8n y relit les mêmes workflows et déchiffre tous ses identifiants.

### Mettre à jour, et revenir en arrière

Une version de la pile, c'est un commit du dépôt : il fixe l'image de n8n, le code du service et les workflows. Pour passer le serveur à la dernière version de `main` :

```sh
pnpm mettre-a-jour            # ou --vers <commit, branche ou étiquette>
```

Le script refuse de partir si des fichiers suivis ont été modifiés sur le serveur. Sinon :

1. Il fait une sauvegarde, qui note le commit en place.
2. Il place la copie de travail sur la version visée, sous-modules compris (en « HEAD détachée »).
3. Il reconstruit la pile et attend que chaque conteneur soit en bonne santé.
4. Il réimporte les workflows.

Au premier échec, il revient seul au commit d'avant **et** aux bases d'avant. n8n et le service font migrer leurs bases dans un seul sens : l'ancien code ne relirait pas une base déjà migrée ([ADR 0015](docs/adr/0015-mise-a-jour-et-retour-arriere.md)).

Si un défaut n'apparaît qu'après une mise à jour réussie, `pnpm revenir` remet le commit et les bases d'une sauvegarde. Le script donne la commande exacte à la fin de chaque mise à jour :

```sh
pnpm revenir sauvegardes/2026-12-07T02-00-00Z --remplacer
```

Tout ce qui a été écrit depuis cette sauvegarde est perdu : relevés, brouillons, exécutions de n8n.

Une montée de version **majeure** de PostgreSQL ne passe pas par `pnpm mettre-a-jour`, car la nouvelle version ne relit pas l'ancien volume. Elle se fait comme une restauration sur une autre machine : sauvegarder, changer l'image, repartir d'un volume vide, restaurer.

`pnpm mise-a-jour:verifier` rejoue deux cas à chaque CI :

- une mise à jour sans changement, qui doit réussir ;
- une mise à jour où le service reste malade, qui doit revenir seule en arrière.

## Modifier un workflow

Les workflows sont du code : `n8n/workflows/*.json` fait foi.

1. Modifier le workflow dans l'interface de n8n.
2. `pnpm n8n:exporter` : réécrit les JSON, sans les champs propres à l'instance (dates, versions, projet).
3. Relire le diff, committer.

`pnpm n8n:importer` remplace les workflows de n8n par ceux du dépôt : une modification non exportée est perdue.

## Commandes de vérification

| Commande                      | Vérifie                                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                   | ESLint typé strict, zéro avertissement                                                                                                                         |
| `pnpm lint:architecture`      | Règles de dépendance (dependency-cruiser)                                                                                                                      |
| `pnpm format:check`           | Formatage Prettier                                                                                                                                             |
| `pnpm typecheck`              | Types de tous les paquets                                                                                                                                      |
| `pnpm test:coverage`          | Tests, avec 100 % de couverture exigés                                                                                                                         |
| `pnpm test:mutation`          | Test de mutation du domaine (seuil 80 %)                                                                                                                       |
| `pnpm build`                  | Bundle du service                                                                                                                                              |
| `pnpm smoke`                  | Pile Docker, workflows importés et publiés, `GET /sante`, boîtes joignables, relevé idempotent                                                                 |
| `pnpm demonstration:verifier` | Surcouche de démonstration : HTTPS par Caddy, en-têtes, redirection, n8n et service non exposés                                                                |
| `pnpm mise-a-jour:verifier`   | Mise à jour réussie, puis mise à jour cassée qui revient seule au commit et aux bases d'avant                                                                  |
| `pnpm sauvegarde:verifier`    | Sauvegarde de la pile restaurée sur une pile neuve : mêmes tables, mêmes workflows, identifiants déchiffrés                                                    |
| `pnpm generer:jeu`            | Jeu synthétique reproductible (`--graine`, `--sortie`)                                                                                                         |
| `pnpm securite`               | Analyse CodeQL `security-and-quality`, la même qu'en CI (2 min, à lancer avant de pousser ; installation : [ADR 0006](docs/adr/0006-analyse-codeql-locale.md)) |

La CI les rejoue toutes, plus `pnpm audit` et le format des commits.

Les tests du journal parlent à un vrai PostgreSQL (ADR 0004). En local, lancer d'abord la base jetable, en mémoire et publiée seulement sur `127.0.0.1:5433` :

```sh
docker compose --profile tests up -d postgres-tests
```

## Contribuer

- `main` n'évolue que par pull request : `git switch -c feat/… origin/main`.
- Format des commits, vérifié par commitlint : `aaaa-mm-jj # N : (type) message`, où N est le numéro du commit dans la journée. Types : `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `build`, `ci`, `style`, `perf`.

## Problèmes courants

| Symptôme                                                                                          | Solution                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `additional privileges requested: pass "--allow=fs.read=…"` à `docker compose build` sous Windows | La lettre du lecteur du dossier courant est en minuscule (`c:\…`, cas de VS Code). Lancer la commande depuis `C:\…`, ou passer par `pnpm smoke`, qui corrige la casse.        |
| `vendor/mailHelper` ou `vendor/FindAndFill` vide                                                  | Le dépôt a été cloné sans `--recurse-submodules` : `git submodule update --init`.                                                                                             |
| `à définir dans .env` au démarrage de Compose                                                     | `pnpm env:creer`.                                                                                                                                                             |
| « Relever les boîtes » échoue, journal du service : `Aucun dossier \Sent dans cette boîte`        | La boîte qui relance n'a pas de dossier des envoyés : c'est le cas d'un GreenMail neuf. `pnpm jeu:charger` le crée ; chez un hébergeur réel, vérifier le dossier « Envoyés ». |
| Le workflow « Vérifier le service » reçoit 401                                                    | `.env` a changé depuis le dernier démarrage : `docker compose up -d` recrée n8n, qui réenregistre l'identifiant à son démarrage.                                              |
| Compose signale `Found orphan containers ([relaismetier-n8n-init-1])`                             | Le conteneur `n8n-init` n'existe plus depuis n8n 3 ([ADR 0016](docs/adr/0016-n8n-3-et-identifiants-au-demarrage.md)) : `docker compose up -d --remove-orphans`.               |
