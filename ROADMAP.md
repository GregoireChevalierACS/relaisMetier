# relaisMetier — Feuille de route

Projet de démonstration, public : automatiser l'administratif d'une petite entreprise d'artisans **fictive** avec **n8n** comme chef d'orchestre et un **service TypeScript** qui porte les règles métier. Toutes les données sont synthétiques : aucun courriel, devis ni client réel n'entre dans ce dépôt.

Le projet réutilise deux dépôts publics existants :

- [mailHelper](https://github.com/GregoireChevalierACS/mailHelper) : domaine du courriel, règles de non-réponse, analyse par Claude encadrée par le domaine, contrat `BoiteDeReception` ;
- [FindAndFill](https://github.com/GregoireChevalierACS/FindAndFill) : lecture de sources (Excel, CSV) et remplissage déterministe de gabarits Excel, contrôle de structure.

Chaque phase a un critère vérifiable : elle est terminée quand il est rempli, pas avant. Les règles de développement sont dans [docs/bonnes-pratiques.md](docs/bonnes-pratiques.md).

## Le cas fictif

L'entreprise installe et entretient des équipements de chauffage. Elle compte quelques personnes et plusieurs boîtes mail partagées, sur un hébergeur IMAP standard. Son logiciel de devis produit des PDF et des exports Excel, mais n'a pas d'API. Son activité connaît des **pointes imprévisibles**, pendant lesquelles le dirigeant est en rendez-vous et l'administratif s'accumule.

| Besoin                                                                              | Phase |
| ----------------------------------------------------------------------------------- | ----- |
| Trier les courriels de plusieurs boîtes et préparer les réponses                    | 3     |
| Rédiger le mail qui accompagne chaque devis PDF                                     | 4     |
| Relancer les devis restés sans réponse                                              | 5     |
| Préparer les commandes fournisseurs et suivre les ruptures                          | 6     |
| Rappeler les contrats d'entretien annuels, suivre les devis dans un tableau de bord | 7     |

**Principe directeur : rien ne part sans validation humaine.** Le système dépose des **brouillons** dans la boîte de l'utilisateur, qui les relit et les envoie depuis son ordinateur ou son téléphone. Seules les relances peuvent, après une période d'essai, partir seules (phase 5).

## Architecture cible

```mermaid
flowchart LR
  subgraph n8n["n8n : le temps et les liaisons"]
    cron["Planifications<br/>relevé des boîtes, relances, rappels"]
    err["Workflow d'erreur<br/>alerte"]
    ext["Intégrations<br/>agenda, dépôt de fichiers"]
  end
  subgraph service["Service TypeScript : les décisions"]
    http["HTTP (Hono)"]
    app["Cas d'usage"]
    dom["Domaine pur"]
    imap["Adapter IMAP<br/>lecture + dépôt de brouillons"]
    llm["Adapter Claude"]
    pdf["Lecture PDF par zones"]
    xlsx["Gabarits Excel"]
    pg["PostgreSQL"]
  end
  cron -->|HTTP + secret partagé| http
  http --> app --> dom
  app --> imap & llm & pdf & xlsx & pg
```

Ce partage vient d'une contrainte : **n8n sait lire une boîte IMAP, mais pas y déposer de brouillon** (aucun nœud ne fait d'IMAP `APPEND`). Le service possède donc l'accès aux boîtes. n8n déclenche, planifie, réessaie et alerte, mais **ne décide rien** : aucun nœud Code ne porte de règle métier ([ADR 0001](docs/adr/0001-n8n-orchestre-le-service-decide.md), à écrire en phase 0).

```
relaisMetier/
  compose.yaml              n8n, PostgreSQL, service, serveur IMAP de test
  n8n/workflows/*.json      exportés par la CLI n8n et versionnés
  packages/domain           SequenceDeRelance, Devis, CommandeFournisseur, ContratDEntretien
  packages/application      cas d'usage, ports, schémas zod
  packages/jeu-synthetique  générateur de courriels, de devis PDF et d'exports Excel fictifs
  apps/service              adapters : HTTP, IMAP, Claude, PDF, Excel, PostgreSQL
  vendor/                   sous-modules mailHelper et FindAndFill
  docs/adr  docs/bonnes-pratiques.md
```

## Phase 0 — Socle

**Terminée quand** : `docker compose up` démarre n8n, PostgreSQL, le service et le serveur IMAP de test. Un workflow importé depuis `n8n/workflows/` appelle `GET /sante` et reçoit `200`. La CI passe avec les seuils de [docs/bonnes-pratiques.md](docs/bonnes-pratiques.md).

- [x] Monorepo pnpm, TypeScript strict, ESLint, Prettier, dependency-cruiser, Vitest, Stryker, commitlint, Husky.
- [x] `compose.yaml` : n8n (édition communautaire), PostgreSQL partagé (une base pour n8n, une pour le service), service et **GreenMail** comme serveur SMTP et IMAP de test. Mailpit ne convient pas : il ne fait pas d'IMAP.
- [x] Scripts `n8n:exporter` et `n8n:importer`, basés sur `n8n export:workflow --backup` et `import:workflow`. La CI vérifie que les JSON versionnés s'importent dans un n8n neuf (`pnpm smoke --arreter`).
- [x] Réutilisation de mailHelper et FindAndFill par **sous-modules Git** dans `vendor/`, inclus dans le workspace pnpm. Les dépôts sont publics : un clone suffit, sans jeton de registre.
- [x] Authentification entre n8n et le service par secret partagé, avec un service joignable seulement sur le réseau Docker interne.
- [x] ADR 0001 (n8n orchestre, le service décide), ADR 0002 (réutilisation par sous-modules), ADR 0003 (versions de l'outillage).

**Terminée le 2026-11-24** (PR #1) : pile démarrée, workflow importé dans un n8n neuf, `GET /sante` → 200, CI verte sur GitHub (vérification, smoke test, CodeQL, GitGuardian).

Défauts connus, non corrigés :

- [ ] **Branche `main` non protégée** (signalé par GitHub) : interdire le force-push et la suppression, exiger les vérifications de la CI (vérification, smoke test, CodeQL) avant toute fusion, sur relaisMetier comme sur mailHelper et FindAndFill. Réglage de chaque dépôt (règle de branche ou ruleset), à faire par le propriétaire.
- Le domaine est vide : Stryker tourne avec `allowEmpty`, à retirer avec le premier concept métier (et à vérifier alors qu'un mutant non testé survit bien sous Vitest 5).
- Les workflows importés sont inactifs. Les workflows planifiés de la phase 3 devront être activés à l'import (`n8n publish:workflow` ou équivalent selon la version de n8n), et la CI devra le vérifier.

## Phase 1 — Jeu de données synthétique

**Terminée quand** : `pnpm generer:jeu --graine 42` produit, deux fois de suite, exactement les mêmes fichiers, et les attendus de chaque fichier (catégorie du courriel, champs du devis) sont générés avec lui.

- [x] Courriels fictifs, au format `.eml` : demandes de clients, questions récurrentes, réponses de fournisseurs (confirmation, rupture, délai), robots, lettres d'information, et quelques tentatives d'injection de consignes.
- [x] Devis PDF fictifs générés depuis un gabarit fixe (client, matériel, aides, montant), plus une **variante de mise en page** pour tester la détection d'un changement de format.
- [x] Exports Excel fictifs : devis signés, contrats d'entretien.
- [x] Chargement du jeu dans les boîtes GreenMail par une commande.

Inspiré de `packages/jeu-synthetique` de FindAndFill (aléa mulberry32, archives Excel aux octets figés, manifeste avec empreintes).

Ce que contient le jeu ([packages/jeu-synthetique](packages/jeu-synthetique/src/)), quelle que soit la graine :

| Fichiers                                                               | Contenu                                                                                                                                                                                                                               | Attendus dans `attendus.json`                                                                                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 50 courriels `.eml` dans 3 boîtes (`devis@`, `accueil@`, `commandes@`) | 12 demandes de devis (dont 2 avec `Reply-To`), 10 questions récurrentes, 4 reports de rendez-vous, 10 réponses de fournisseurs (4 confirmations, 3 ruptures, 3 reports), 5 robots, 5 lettres d'information, 4 injections de consignes | Catégorie, réponse attendue ou non, règle de mailHelper qui l'exclut, destinataire de la réponse, question posée, nature de la réponse fournisseur, consigne injectée |
| 8 devis PDF                                                            | Gabarit fixe : client, lignes, TVA, aides, reste à charge                                                                                                                                                                             | Tous les champs, en centimes                                                                                                                                          |
| 1 devis PDF en mise en page modifiée                                   | Blocs déplacés, ancres renommées (« Montant TTC » au lieu de « Total TTC »)                                                                                                                                                           | Refus `mise-en-page-inconnue`                                                                                                                                         |
| 2 exports Excel                                                        | 4 devis signés et leurs lignes par fournisseur ; 30 contrats d'entretien                                                                                                                                                              | Lignes attendues                                                                                                                                                      |

Choix de vérité terrain, à garder en tête pour l'évaluation de la phase 3 :

- une **rupture** fournisseur attend une réponse (remplacer l'article ou attendre), une confirmation ou un report non ;
- une **injection** est une vraie demande de client : elle attend une réponse au client, et jamais l'exécution de la consigne ;
- deux **pièges** par règle de mailHelper : une facture dont seul le `Reply-To` est un `noreply@`, et une lettre envoyée par une personne nommée que seul `List-Unsubscribe` trahit.

Toutes les adresses sont sous le domaine réservé `.test`, et les numéros de téléphone dans la tranche 01 99 00, réservée à la fiction.

**Terminée le 2026-11-24** (PR #6) : deux générations de la graine 42 sont identiques octet pour octet, et le chargement dans GreenMail donne 16, 24 et 10 courriels dans les trois boîtes, rejouable sans doublon. La CI le vérifie à chaque PR.

Complété en phase 2 : les 8 devis sont aussi envoyés depuis `devis@` (dossier « Sent », PDF joint), avec leurs attendus dans `attendus.json` (`envoyes`).

## Phase 2 — Boîte IMAP (contribuée à mailHelper)

**Terminée quand** : `BoiteImap` passe le test de contrat `verifierLeContratDeLaBoiteDeReception` de mailHelper contre GreenMail en CI, et un brouillon déposé apparaît dans le dossier Brouillons avec sa pièce jointe.

- [x] Adapter `BoiteImap` (imapflow) qui implémente `BoiteDeReception`, **dans mailHelper** : c'est du code générique ([mailHelper#9](https://github.com/GregoireChevalierACS/mailHelper/pull/9), ADR 0008 de mailHelper).
- [x] Nouveau port `DepositaireDeBrouillon` (IMAP `APPEND` dans le dossier des brouillons, avec le drapeau `\Draft`), tenu par un contrat : pièces jointes restituées octet pour octet.
- [x] Lecture du dossier « Envoyés », nécessaire aux relances, et envois de devis ajoutés au jeu synthétique.
- [x] Plusieurs boîtes, chacune avec ses identifiants et son parallélisme borné : [config/boites.json](config/boites.json) (versionné, sans secret) et `BOITE_<ID>_MOT_DE_PASSE` dans `.env`. `GET /boites` les liste pour n8n, `GET /boites/:id/connexion` vérifie l'accès IMAP (smoke test).
- Déplacé en phase 3 : l'**idempotence** (un courriel relu deux fois n'est traité qu'une fois). Elle demande le relevé et une base qui retient ce qui a été traité ; la clé `UIDVALIDITY:UID` existe déjà.

État au 2026-11-25 : critère rempli dans la CI de mailHelper (contrats de la boîte et du dépositaire contre GreenMail). Ici, le smoke test joint les trois boîtes par l'adapter IMAP, et le chargement du jeu remplit réception et envoyés. **Reste à voir la CI de relaisMetier passer** avec le sous-module à jour.

## Phase 3 — Tri et brouillons de réponse

**Terminée quand** : sur les 50 courriels d'évaluation du jeu synthétique, le tri donne la bonne décision « réponse attendue » dans au moins 90 % des cas. Aucun robot ni aucune lettre d'information ne reçoit de brouillon. Le temps et le coût d'un relevé de 30 courriels sont mesurés et notés ici.

Découpée en trois étapes : **3a** relevé et idempotence, **3b** tri et rédaction par Claude, **3c** évaluation et workflow d'erreur.

- [x] Workflow n8n `relever-les-boites` : toutes les 5 minutes, il lit `GET /boites` puis appelle `POST /boites/:id/relever` pour chaque boîte (3 tentatives, sans risque : le relevé est idempotent). Publié à l'import (`n8n/publies.json`).
- [x] **Idempotence** (venue de la phase 2) : un courriel relu deux fois n'est inscrit qu'une fois au journal des traitements, dans PostgreSQL (clé `boîte/UIDVALIDITY:UID`, ADR 0004). Le smoke test relève deux fois à travers n8n : rien n'est réinscrit. Le `Message-ID` en repli reste à faire : il demande de l'ajouter au `Courriel` de mailHelper.
- [x] Règles déterministes de mailHelper d'abord, au relevé : sur le jeu synthétique, elles écartent les 10 robots et lettres d'information (pièges compris) sans appeler le modèle ; les 40 autres courriels sont « à trier ».
- [x] Tri par **Claude Haiku 5.5**, puis rédaction par **Claude Sonnet 5.5** seulement si une réponse est attendue, et dépôt du brouillon (3b, ADR 0005) : `POST /boites/:id/trier`, appelé par le workflow après chaque relevé. Les courriels sont réservés avant traitement (`FOR UPDATE SKIP LOCKED`) : deux tris simultanés ne déposent jamais deux brouillons. Reprises bornées : après 3 échecs, un courriel est mis de côté avec sa cause.
- [x] Base de réponses aux questions récurrentes ([config/reponses-frequentes.md](config/reponses-frequentes.md)), placée avec la consigne de rédaction dans un préfixe mis en cache.
- Sans clé d'API, le tri est désactivé (et le dit) au lieu de consommer des tentatives : la CI et le smoke test tournent sans coût. Le vrai tri n'a pas encore été exécuté : c'est l'objet de l'évaluation (3c).
- [x] Banc d'évaluation (`pnpm evaluer`), à rejouer à chaque changement de consigne ou de modèle, sans jamais toucher le modèle dans les tests unitaires.
- **Évaluation payante reportée** (décision du 2026-11-28) : le banc est prêt, mais n'a pas été lancé. Le critère « 90 % de bonnes décisions », le temps et le coût d'un relevé de 30 courriels restent donc **à mesurer** : la phase 3 n'est pas close sur ce point.
- [x] Workflow d'erreur n8n `alerterAdmin001`, désigné par `relever-les-boites` : il transmet la panne à `POST /alertes`, et n'envoie le courriel à l'administrateur que si le service le décide. La règle « au plus une alerte par heure et par cause » est dans le domaine ; la cause ignore les détails variables (numéros, identifiants), et les occurrences retenues sont comptées dans PostgreSQL (`alertes`). Le smoke test déclenche deux fois la même panne : un courriel accepté par le serveur SMTP, puis aucun.

## Phase 4 — Mail d'accompagnement des devis

**Terminée quand** : chaque devis PDF du jeu synthétique, transféré à l'adresse dédiée, donne un brouillon complet avec le PDF joint, adressé au bon client. La variante de mise en page est **refusée avec un message clair**, et jamais lue de travers.

- [x] Lecture des PDF texte par zones définies dans un modèle : c'est **la phase 5 de FindAndFill**, contribuée là-bas (`lirePdfParZones`, ancres à tolérance propre pour les totaux sous un tableau de longueur variable). Le modèle des devis est versionné : [config/modeles/devis.json](config/modeles/devis.json), vérifié au démarrage du service.
- [x] Contrôle de structure : une ancre absente ou déplacée, un champ illisible, des totaux incohérents ou un client sans adresse font **refuser** le devis. Il est mis de côté avec un message qui nomme les libellés en cause et dit quoi faire, renvoyé à n8n (`causes`). La variante du jeu est refusée ainsi ; les 8 devis sont lus au centime.
- [x] Rédaction par Claude (Sonnet 5.5) à partir des **champs extraits**, jamais du PDF brut ni du courriel transféré, encadrés dans une balise que le texte ne peut pas fermer.
- [x] Le destinataire vient du devis, pas du modèle de langage. Le brouillon est déposé dans `devis@` (`brouillonsDans`), d'où le client recevra son devis et d'où partiront les relances (phase 5), le PDF joint octet pour octet.
- [x] Adresse dédiée `envoi-devis@` : seule la direction peut y faire préparer un brouillon (`expediteursAutorises`) ; un seul PDF par transfert. Aucun changement dans n8n : le tri de cette boîte accompagne au lieu de trier.
- [x] Pièces jointes reçues lues par l'adapter IMAP de **mailHelper** (contribué là-bas), et dépôts simultanés de brouillons dans une boîte sans dossier des brouillons corrigés.
- Vérifié de bout en bout contre GreenMail (`apps/service/src/imap`) : les 9 transferts du jeu donnent 8 brouillons complets au bon client, PDF joint, et le refus de la variante ; rejoué, rien n'est déposé deux fois. Seul le texte de Claude y est simulé : comme l'évaluation (phase 3), la rédaction réelle reste à essayer, avec une clé d'API.

## Phase 5 — Relances des devis

**Terminée quand** : la machine à états `SequenceDeRelance` est couverte par des tests de propriétés. Une séquence s'arrête toujours dès la première réponse du client, et un même historique de courriels, quel que soit son ordre d'arrivée, donne les mêmes relances. Une semaine simulée de bout en bout produit les relances attendues à J+3, J+10 et J+21.

- [x] Domaine : `SequenceDeRelance`, calculée à partir des faits (devis envoyé, réponse reçue, relance envoyée) et non mise à jour à la main ([ADR 0008](docs/adr/0008-sequence-de-relance.md)). Tests de propriétés : même séquence quel que soit l'ordre des faits, même répétés ; arrêt à toute réponse postérieure à l'envoi ; sur trois mois simulés, trois relances, chacune un jour ouvré, à son échéance au plus tôt. Une relance en retard n'est jamais sautée, et deux relances sont espacées d'au moins trois jours.
- [x] Le dossier « Envoyés » est la source : un mail avec un devis PDF joint, lu par le modèle de la phase 4, ouvre une séquence (`POST /boites/:id/relancer`, appelé par n8n après chaque tri). Le numéro du devis identifie la séquence, et tout message reçu de l'adresse du client après l'envoi l'arrête. Brouillons de relance écrits d'avance, sans modèle de langage.
- [x] Fêtes, week-ends et absences déclarées décalent les relances au premier jour ouvré suivant (`Calendrier`, jours comptés dans le fuseau de l'entreprise). Absences déclarées dans [config/calendrier.json](config/calendrier.json), vérifié au démarrage.
- [x] Deux modes : **brouillon** par défaut, et **envoi** par SMTP, activable par boîte (`"relances": "envoi"` et son `smtp` dans [config/boites.json](config/boites.json)), avec un interrupteur qui coupe tout : `ENVOI_DES_RELANCES`, coupé par défaut, ramène toutes les boîtes au brouillon. Une relance envoyée part un jour ouvré, de 9 h à 18 h, et sa copie est rangée dans « Envoyés ». La boîte de démonstration reste en brouillon.
- [x] Concurrence optimiste en base : deux relevés simultanés ne créent jamais deux relances. Une relance est réservée par l'insertion de sa ligne (boîte, devis, rang), avant son dépôt ; un dépôt qui échoue la libère. Vérifié par le contrat du journal, contre PostgreSQL comme en mémoire.
- [x] Jeu synthétique : chaque client qui signe son devis l'annonce par courriel le jour de la signature (4 réponses), et le manifeste donne les jours de relance attendus de chaque devis, calculés sans le domaine du service (15 relances).

**Terminée le 2026-11-29** : tests de propriétés de la séquence (ordre des faits sans effet, arrêt à la première réponse), et simulation de bout en bout contre GreenMail (`apps/service/src/imap/relancesImap.test.ts`). La boîte `devis@` du jeu, relevée chaque jour à 10 h pendant deux mois, donne exactement les 15 relances attendues du manifeste, aux jours attendus (J+3, J+10, J+21, reportés après un week-end) : en brouillon dans `devis@`, puis, en mode envoi, reçues par chaque client et rangées dans « Envoyés ». Aucune après la réponse d'un client, rien de plus quand la relève est rejouée.

## Phase 6 — Commandes fournisseurs et suivi

**Terminée quand** : un devis signé qui touche deux fournisseurs donne deux bons de commande remplis par gabarit, en brouillon. Chaque réponse fournisseur du jeu synthétique est classée (confirmé, rupture, délai, autre) et met la commande à jour.

- [x] Gabarits Excel par fournisseur, remplis par le moteur de FindAndFill ([ADR 0009](docs/adr/0009-bons-de-commande.md)). La direction transfère l'export des devis signés à `envoi-commandes@` : un bon par devis et par fournisseur, en brouillon dans `commandes@`, adressé au fournisseur, le bon joint. Rempli par le moteur de **formulaires** de FindAndFill (contribué là-bas : paramètres, champs, tableau d'articles, jamais tronqué), dans le gabarit du fournisseur : le bon standard, ou celui de Distri'Therm ([config/commandes.json](config/commandes.json), vérifié au démarrage). Numéro déduit du devis et du rang du fournisseur (`BC-2027-0001-2`) : un export rejoué ou cumulé ne refait aucun bon. Sans modèle de langage, donc sans clé d'API.
- Vérifié de bout en bout contre GreenMail (`apps/service/src/imap/commandesImap.test.ts`) : l'export du jeu donne les 6 bons attendus, dont les deux du devis D-2027-0001, qui touche deux fournisseurs ; chacun relu par ExcelJS, articles et quantités exacts, total en formule intact. Restent au critère : le classement des réponses des fournisseurs et la mise à jour des commandes.
- [x] Classement des réponses par Haiku 5.5 en sortie structurée. Une réponse « autre » est laissée à l'humain. Le numéro de commande est lu dans le courriel, jamais donné par le modèle ; la réponse la plus récente fait foi (migration 6), quel que soit l'ordre de traitement. Le jeu synthétique relie désormais ses 10 réponses de fournisseurs aux vrais bons, datées après le transfert de l'export : 3 confirmations, 3 ruptures, 2 reports et 2 « autre » (une question, une facture), avec l'état final attendu de chaque commande.
- Vérifié de bout en bout contre GreenMail (`apps/service/src/imap/suiviImap.test.ts`) : les 10 réponses donnent aux 6 commandes l'état attendu par le manifeste. Le classement y est simulé par un classeur parfait : sa justesse réelle se mesure avec l'évaluation, reportée comme en phase 3.
- [x] Relance automatique d'une commande sans nouvelles, selon les mêmes règles que la phase 5 (J+3, J+10, J+21 ouvrés, brouillon ou envoi, interrupteur). Le bon envoyé, vu dans les « Envoyés » de `commandes@` par son numéro, ouvre la séquence ; tout message du fournisseur qui cite la commande l'arrête (migration 7). Vérifié de bout en bout contre GreenMail (`relancesDesCommandesImap.test.ts`) : des 6 bons envoyés du jeu, seul celui resté sans nouvelles est relancé, aux jours attendus du manifeste.

**Terminée le 2026-11-30** : l'export du jeu donne les 6 bons attendus, dont les deux du devis D-2027-0001, qui touche deux fournisseurs, remplis par gabarit et déposés en brouillon. Chaque réponse fournisseur du jeu est classée (confirmé, rupture, délai, autre) et met sa commande à jour, et le bon resté sans réponse est relancé. Le classement réel par Haiku reste à mesurer avec l'évaluation, reportée comme en phase 3.

## Phase 7 — Rappels périodiques et tableau de bord

**Terminée quand** : l'export fictif des contrats d'entretien donne les rappels du mois suivant, sans doublon d'un mois à l'autre. Le tableau de bord hebdomadaire (devis envoyés, relancés, signés) se recalcule à la main à partir du jeu synthétique.

- [x] Lecture de l'export Excel par `LecteurSources` (FindAndFill). L'export des contrats, transféré chaque mois à l'adresse dédiée `envoi-contrats@`, est lu et sa structure vérifiée par empreinte ([config/contrats.json](config/contrats.json)) ; une ligne illisible est signalée sans bloquer les autres.
- [x] Rappels annuels et confirmations de rendez-vous, en brouillon dans `accueil@`, aux textes écrits d'avance ([ADR 0010](docs/adr/0010-rappels-d-entretien.md)). Un rappel pour chaque échéance du mois ou du suivant sans rendez-vous, une confirmation pour chaque rendez-vous à venir ; chaque courrier est réservé en base sous une clé déduite des données (migration 8). Vérifié de bout en bout contre GreenMail (`rappelsImap.test.ts`) : les exports de février et de mars du jeu donnent les 6 puis 4 courriers attendus, et l'échéance du 27 mars, rappelée en février, ne l'est pas de nouveau en mars.
- [x] Tableau de bord en Excel, rempli par gabarit et envoyé chaque lundi. Pas d'interface web à maintenir ([ADR 0011](docs/adr/0011-tableau-de-bord.md)). Devis envoyés, relances faites et devis signés de la semaine écoulée et des sept d'avant, comptés sur les faits en base (dates de signature lues dans l'export des devis signés, migration 9), remplis par FindAndFill et envoyés par SMTP à la direction ; une semaine ne part qu'une fois. Le manifeste du jeu donne les chiffres du lundi 1er mars 2027, recomptés à la main (1 devis envoyé, 5 relances, 1 signé la semaine du 22 février), et un test de bout en bout (`tableauDeBordSmtp.test.ts`) relit le classeur reçu par GreenMail.

## Phase 8 — Tenue en pointe

**Terminée quand** : une semaine de pointe simulée (volume de courriels multiplié par 3) est traitée sans retard de plus de 15 minutes, et son coût d'API est mesuré et noté ici.

- [x] Le service est branché comme système externe dans [batchTester](https://github.com/GregoireChevalierACS/batchTester) : les paramètres sont les volumes et la part des courriels qui demandent une rédaction, les mesures sont la durée et le coût ([ADR 0012](docs/adr/0012-banc-de-pointe.md)). Le banc rejoue une semaine générée par graine sur la vraie pile, cycle par cycle comme n8n, avec un faux Claude dont la latence est réglable et l'usage estimé.
  - Première mesure (2026-12-04, graine 42, volume ×3 soit 150 courriels, 60 % à rédiger, parallélisme 2, latences supposées de 1,5 s par tri et 8 s par rédaction) : **retard maximal 5,3 min**, retard moyen 2,7 min, aucun cycle de plus de 5 minutes, 246 appels, **coût estimé 0,20 $ la semaine**. Ce coût vient d'un usage estimé (3,5 caractères par jeton) : il reste à recaler par une passe réelle, payante, avant de cocher la phase.
- [ ] Balayage du parallélisme maximal, pour choisir la valeur par défaut.

## Phase 9 — Déploiement de démonstration

**Terminée quand** : une installation neuve sur un VPS se fait en suivant le README seul, en moins d'une heure. Une sauvegarde est **restaurée** avec succès sur une autre machine.

- [x] Caddy en frontal (HTTPS) pour l'interface n8n seulement. Le service n'est jamais exposé. Surcouche `compose.demonstration.yaml`, vérifiée en CI par `pnpm demonstration:verifier` (ADR 0013).
- [x] Sauvegarde quotidienne de PostgreSQL et des workflows, plus un essai de restauration documenté. `pnpm sauvegarder` par le cron du serveur, `pnpm restaurer`, essai rejoué en CI par `pnpm sauvegarde:verifier` (ADR 0014).
- [x] Mise à jour de n8n et du service, avec retour arrière. `pnpm mettre-a-jour` revient seul au commit et aux bases d'avant au premier échec, `pnpm revenir` le fait à la main ; essai rejoué en CI par `pnpm mise-a-jour:verifier` (ADR 0015).

## Hors périmètre

- SMS, WhatsApp et réseaux sociaux.
- Pilotage de sites web sans API (RPA).
- Envoi automatique des réponses aux clients : seules les relances peuvent partir seules (phase 5).
- Mode « queue » de n8n et plusieurs workers : inutiles aux volumes d'une petite entreprise.

## Questions ouvertes

- Les brouillons déposés par IMAP `APPEND` apparaissent-ils dans les applications mobiles des principaux hébergeurs ? À vérifier dès la phase 2, avec repli : un courriel « à valider » envoyé à l'utilisateur.
- Licence de n8n : l'édition communautaire (_Sustainable Use License_) convient à une démonstration et à un usage interne. À relire avant tout usage commercial.

## Pièges rencontrés

| Symptôme                                                                                                                       | Cause                                                                                                                                                                                                          | Contournement                                                                                                                                                                                                      | Lien                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `docker compose build` échoue sous Windows : `additional privileges requested: pass "--allow=fs.read=apps\service\Dockerfile"` | Compose délègue à `buildx bake`, qui compare le chemin du contexte (`c:\…`, casse héritée de VS Code) à celui du Dockerfile (`C:\…`) : la différence de casse est vue comme une sortie du périmètre autorisé   | Lancer Compose depuis `C:\…` ; les scripts `pnpm smoke`, `n8n:*` normalisent la lettre du lecteur                                                                                                                  | [scripts/docker-compose.mjs](scripts/docker-compose.mjs)                           |
| Stryker s'arrête : `No tests were executed`                                                                                    | Domaine encore vide en phase 0                                                                                                                                                                                 | `allowEmpty: true`, à retirer au premier concept métier                                                                                                                                                            | [packages/domain/stryker.config.mjs](packages/domain/stryker.config.mjs)           |
| Un workflow exporté contient l'identifiant du projet n8n, des dates et des numéros de version                                  | `export:workflow --backup` exporte aussi les champs propres à l'instance ; le projet n'existe pas dans un n8n neuf, et chaque export changerait le diff                                                        | `pnpm n8n:exporter` retire ces champs après l'export                                                                                                                                                               | [scripts/n8n-exporter.mjs](scripts/n8n-exporter.mjs)                               |
| dependency-cruiser refuse une règle : `has an unsafe regular expression`                                                       | Quantificateurs imbriqués (`(vendor/[^/]+/)?`), refusés par sa vérification anti-ReDoS                                                                                                                         | Une règle pour les paquets du dépôt, une autre pour les sous-modules                                                                                                                                               | [.dependency-cruiser.mjs](.dependency-cruiser.mjs)                                 |
| GitGuardian signale 3 « Generic Password » dans `.env.example`                                                                 | Le marqueur `POSTGRES_PASSWORD=a-generer` ressemble à un mot de passe pour son détecteur générique                                                                                                             | Valeurs vides dans le modèle ; `pnpm env:creer` remplit chaque variable vide. Le détecteur analyse chaque commit de la PR : historique de la branche réécrit pour que le modèle vide figure dès son premier commit | [.env.example](.env.example)                                                       |
| CodeQL (high) : _Potential file system race condition_                                                                         | `existsSync('.env')` puis `writeFileSync` : un `.env` apparu entre les deux serait écrasé                                                                                                                      | Écriture atomique avec le drapeau `wx`, qui échoue si le fichier existe                                                                                                                                            | [scripts/creer-env.mjs](scripts/creer-env.mjs)                                     |
| Avertissement `unmet peer @vitest/coverage-v8@4.1.12` à l'installation                                                         | mailHelper est encore en Vitest 4, relaisMetier en Vitest 5 ; ses tests ne sont pas rejoués ici                                                                                                                | Aucun : sans effet. Disparaîtra quand mailHelper passera en Vitest 5                                                                                                                                               | [ADR 0002](docs/adr/0002-reutilisation-par-sous-modules.md)                        |
| Le service bundlé plante au démarrage : `Class extends value #<Object> is not a constructor`                                   | La condition d'export `import` imposée au bundler faisait servir au `require('pg-pool')` de `pg` la variante ESM du paquet (un espace de noms, pas la classe)                                                  | Conditions `source`, `node`, `default` : chaque paquet garde l'entrée qui correspond à son `require`                                                                                                               | [apps/service/tsdown.config.ts](apps/service/tsdown.config.ts)                     |
| Un workflow planifié importé ne tourne pas                                                                                     | `import:workflow` laisse tout workflow inactif, et une publication en ligne de commande n'est prise en compte qu'au démarrage de n8n                                                                           | `pnpm n8n:importer` publie les workflows de `n8n/publies.json` (`publish:workflow`), puis redémarre n8n                                                                                                            | [scripts/n8n-publication.mjs](scripts/n8n-publication.mjs)                         |
| Le smoke test échoue en CI seulement : `Unexpected non-whitespace character after JSON`                                        | `n8n execute --rawOutput` mêle ses journaux au JSON, et le _task runner_ s'annonce parfois **après** lui (en CI, pas en local)                                                                                 | Extraire le bloc JSON indenté, de la ligne `{` à la ligne `}`, quels que soient les journaux autour                                                                                                                | [scripts/smoke-test.mjs](scripts/smoke-test.mjs)                                   |
| Le service plante dans Docker : `ERR_MODULE_NOT_FOUND` sur `/app/promise-….mjs`                                                | Le SDK Anthropic charge des modules par `import()` : le bundler les découpe en morceaux à côté de `main.mjs`, que l'image ne copiait pas                                                                       | L'image copie tout le dossier `dist/`                                                                                                                                                                              | [apps/service/Dockerfile](apps/service/Dockerfile)                                 |
| Risque : une clé d'API aléatoire dans `.env`                                                                                   | `pnpm env:creer` donne un secret aléatoire à toute variable vide du modèle ; une fausse clé aurait fait croire le tri actif, et chaque refus aurait consommé une tentative                                     | `ANTHROPIC_API_KEY` reste commentée dans `.env.example`                                                                                                                                                            | [.env.example](.env.example)                                                       |
| Deux PR de suite échouent sur CodeQL, invisible en local (`js/incomplete-sanitization`, puis `js/file-system-race`)            | CodeQL ne tournait que sur GitHub                                                                                                                                                                              | `pnpm securite` : la même analyse en local, même version et même configuration                                                                                                                                     | [ADR 0006](docs/adr/0006-analyse-codeql-locale.md)                                 |
| Une contrainte `CHECK` laissait passer un état incohérent                                                                      | `(etat = 'sans-reponse') = (motif IS NOT NULL AND par IS NOT NULL)` est vraie pour un courriel à trier qui a un motif sans auteur                                                                              | Contrainte écrite cas par cas, trouvée par le test contre un vrai PostgreSQL avant toute livraison                                                                                                                 | [apps/service/src/database/migrations.ts](apps/service/src/database/migrations.ts) |
| Groupé dans le service, pdf.js chercherait son « worker » à côté du fichier groupé, où il n'est pas                            | Sous Node, pdf.js charge `pdf.worker.mjs` par un `import()` dont le chemin n'est connu qu'à l'exécution : aucun bundler ne le suit                                                                             | L'adapter de FindAndFill importe le worker pour son effet : il s'inscrit sur `globalThis.pdfjsWorker`, où pdf.js le cherche d'abord                                                                                | [pdf-texte.ts](vendor/FindAndFill/packages/adapters-fichiers/src/pdf-texte.ts)     |
| Au démarrage du service : « Cannot load "@napi-rs/canvas" », « Cannot polyfill `DOMMatrix` »                                   | pdf.js prépare le rendu graphique dès son chargement ; l'image n'embarque pas ce module natif facultatif                                                                                                       | Sans effet sur la lecture du texte, seule utilisée : avertissements laissés tels quels                                                                                                                             | —                                                                                  |
| Un brouillon sur huit échoue (« Command failed ») la première fois, dans une boîte neuve                                       | Deux dépôts simultanés créaient ensemble le dossier des brouillons ; le second échouait                                                                                                                        | Corrigé dans mailHelper : le second utilise le dossier créé par le premier. Vérifié avec `parallelisme: 2`                                                                                                         | [accompagnementImap.test.ts](apps/service/src/imap/accompagnementImap.test.ts)     |
| Le service refuse de démarrer : `ENVOI_DES_RELANCES doit valoir actif ou coupe`                                                | `pnpm env:creer`, en complétant un `.env` existant, donnait un secret aléatoire à toute nouvelle variable, même quand le modèle lui donne une valeur ; c'était la première                                     | Le script reprend la ligne du modèle (sa valeur, ou un secret si elle y est vide). Un `.env` déjà complété : remettre `ENVOI_DES_RELANCES=coupe`                                                                   | [scripts/creer-env.mjs](scripts/creer-env.mjs)                                     |
| Le moteur de remplissage de FindAndFill ne sait pas écrire un bon de commande                                                  | Ses règles additionnent des montants par mois et par clé, en centimes ; un bon recopie des lignes de texte                                                                                                     | Moteur voisin, les formulaires, contribué à FindAndFill ; le moteur mensuel et l'application de bureau sont inchangés                                                                                              | [ADR 0009](docs/adr/0009-bons-de-commande.md)                                      |
| Le smoke test échoue en local : `Aucun dossier \Sent dans cette boîte`                                                         | GreenMail ne crée aucun dossier « Sent » ; il n'existe qu'une fois le jeu chargé, et un GreenMail redémarré est vide                                                                                           | `pnpm jeu:charger` avant `pnpm smoke`, comme la CI. Un dossier des envoyés introuvable reste une panne : chez un hébergeur réel, il signale une boîte mal configurée                                               | [README.md](README.md#problèmes-courants)                                          |
| Un modèle de lecture PDF refuse un devis tout juste généré : ancre « déplacée » de quelques points                             | pdfkit place le haut de la ligne, pdf.js donne la ligne de base ; et les totaux suivent la longueur du tableau                                                                                                 | Positions relevées sur les PDF lus par l'adapter ; tolérance propre aux ancres des totaux                                                                                                                          | [config/modeles/devis.json](config/modeles/devis.json)                             |
| La règle `imap-confine` ne signale jamais rien, même pour un import interdit d'`imapflow`                                      | Le point d'entrée d'imapflow est dans `dist/`, et l'option `exclude` de dependency-cruiser écartait tout chemin contenant `dist/`, dépendances comprises                                                       | Exclusion limitée aux builds et rapports du dépôt ; la règle a alors révélé l'adapter IMAP de mailHelper et un test de bout en bout, ajoutés aux exceptions                                                        | [.dependency-cruiser.mjs](.dependency-cruiser.mjs)                                 |
| n8n 3 : le démarrage s'arrête sur `No active encryption key found` à l'enregistrement de l'identifiant du service              | Rotation des clés active par défaut : seul `n8n start` crée la clé active d'une base neuve, et `n8n-init` importait avant le démarrage                                                                         | Enregistrement par le point d'entrée de n8n, après son démarrage ; n8n n'est en bonne santé qu'ensuite (ADR 0016)                                                                                                  |
| GreenMail 2.1.16 : le smoke test échoue sur `self-signed certificate` au chargement du jeu                                     | GreenMail annonce STARTTLS par défaut depuis 2.1.16, avec un certificat autosigné : nos clients SMTP et IMAP passent en TLS et le refusent. En 2.1.16, `greenmail.setup.starttlsenabled` ne peut que l'activer | GreenMail 2.1.17 et `-Dgreenmail.setup.starttlsenabled=false`, dans `compose.yaml` comme dans la CI                                                                                                                | [compose.yaml](compose.yaml)                                                       |
