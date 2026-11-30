# 0009 — Bons de commande : export transféré, formulaires de FindAndFill, numéros déduits

- **Date :** 2026-11-29
- **Statut :** acceptée

## Contexte

Un devis signé demande de commander ses articles à chacun des fournisseurs concernés, dans le bon de commande que chacun attend. Le logiciel de devis n'a pas d'API : il ne sait que produire un export Excel des devis signés et de leurs lignes (onglets « Devis signés » et « Lignes »). Recopier ces lignes à la main dans chaque bon est long, et une ligne oubliée ou une quantité fausse coûte un chantier retardé.

## Décision

- **Une adresse dédiée, `envoi-commandes@`**, sur le modèle de `envoi-devis@` (ADR 0007) : la direction y transfère l'export (`expediteursAutorises`), un seul classeur par transfert. n8n ne change pas : le tri de cette boîte prépare des bons au lieu de trier, **sans modèle de langage**, donc même sans clé d'API.
- **Un bon par devis signé et par fournisseur**, d'après l'onglet des lignes : une ligne sans fournisseur (main d'œuvre) n'en demande aucun. Le bon est déposé en brouillon dans `commandes@` (`brouillonsDans`), adressé au fournisseur, rempli et joint, avec un texte écrit d'avance.
- **Le numéro du bon est déduit des données** : `BC-2027-0001-2` est le deuxième fournisseur des lignes du devis D-2027-0001. Pas de compteur : un export transféré deux fois, ou un export qui cumule les semaines, redonne les mêmes numéros. Un bon est **réservé** en base (table `commandes`, clé primaire : son numéro) avant d'être préparé ; un échec le libère, et l'export est retenté sans refaire les bons déjà déposés.
- **Le bon est rempli par FindAndFill**, avec son nouveau moteur de **formulaires** (contribué là-bas, ADR 0002) : paramètres (n° de commande, date, devis, fournisseur), champs lus dans l'unique ligne de l'export qui convient, tableau des articles recopié dans le gabarit. Ses garanties s'appliquent : structure de l'export vérifiée, aucune formule écrasée, et un bon trop long pour son gabarit est refusé plutôt que tronqué.
- **La configuration est versionnée et vérifiée au démarrage** : [config/commandes.json](../../config/commandes.json) décrit **une fois** la structure de l'export et chaque fournisseur (son nom tel que l'export l'écrit, son adresse, son gabarit, son modèle de bon) ; les modèles de [config/modeles/](../../config/modeles/) n'ont que leurs champs et tableaux, les sources leur sont ajoutées. Deux mises en page de démonstration : le bon standard, et celui de Distri'Therm. Les gabarits de [config/gabarits/](../../config/gabarits/) sont générés par le jeu synthétique (`pnpm generer:gabarits`), et un test vérifie que les fichiers versionnés sont ceux qu'il produit.
- **Les refus sont des états, pas des pannes** (comme en phase 4) : expéditeur non autorisé, pas ou trop de classeurs, classeur illisible, export de structure inconnue, aucun article à commander. Un fournisseur absent de la configuration ou un bon invalide n'empêche pas les autres bons de l'export : le transfert est mis de côté avec un message qui dit lesquels sont prêts et lesquels passer à la main.

### Suivi des réponses (même phase, second volet)

- **La boîte d'où partent les commandes suit leurs réponses.** Un courriel de `commandes@` dont l'expéditeur est le fournisseur d'une commande de la boîte est d'abord **classé**, puis trié comme les autres : une rupture ou une question appellent toujours une réponse de l'artisan, en brouillon.
- **Le numéro de la commande est lu dans le courriel** (`BC-2027-0001-2`), jamais donné par le modèle. Il doit désigner une et une seule commande de ce fournisseur.
- **Claude Haiku ne fait que classer** : confirmée, rupture, report ou autre, et la date annoncée (AAAA-MM-JJ), en sortie structurée (`schemaDeClassement`). Une date qui n'en est pas une, ou qui précède la réponse, n'est pas crue.
- **Une réponse « autre », ou incertaine, ne change rien** : elle reste au tri, donc à l'humain. Une réponse hors de son schéma consomme une tentative, comme pour le tri.
- **La réponse la plus récente fait foi** : l'état n'est écrit que si la réponse est postérieure à la dernière enregistrée, condition placée dans l'`UPDATE` lui-même (migration 6). Les réponses peuvent donc être traitées dans n'importe quel ordre, et rejouées. Les commandes mises à jour figurent dans le compte rendu du tri (`commandes`), lisible dans n8n.

### Relance des commandes sans nouvelles (même phase, troisième volet)

- **Les règles des devis, telles quelles** (ADR 0008) : relances à J+3, J+10 et J+21 sur les jours ouvrés, rattrapage sans saut, arrêt à la première nouvelle ; brouillon par défaut, envoi si la boîte et l'interrupteur `ENVOI_DES_RELANCES` le permettent. Il suffit de `"relances": "brouillon"` sur la boîte des commandes ; n8n ne change pas (`POST /boites/:id/relancer`).
- **Le bon envoyé ouvre la séquence** : un message des « Envoyés » de la boîte qui cite une de ses commandes (le premier compte ; une relance envoyée le cite aussi, mais plus tard). Un bon que l'équipe n'a pas encore envoyé n'est jamais relancé.
- **Toute nouvelle du fournisseur l'arrête** : un message de son adresse qui cite la commande, quel qu'il soit, question ou facture comprises. Un message qui ne cite pas le numéro ne compte pas : il pourrait concerner une autre commande.
- **Les faits sont dans la table `commandes`** (premier envoi, dernières nouvelles, migration 7), et les relances dans la table `relances` des devis, sous le numéro du bon : la même réservation départage deux relèves simultanées.

## Alternatives écartées

- **Une nouvelle règle dans le moteur mensuel de FindAndFill** : ses règles additionnent des montants, et son type de cellule (en centimes) sert à l'éditeur et à l'aperçu de l'application de bureau. Un moteur voisin, de formulaires, garde les mêmes garanties sans rien changer pour elle.
- **Écrire les bons avec ExcelJS dans relaisMetier** : plus court, mais sans la vérification de structure ni la provenance des valeurs, et le remplissage de gabarits est le métier de FindAndFill.
- **Un compteur de bons en base** : un export rejoué aurait reçu de nouveaux numéros, et l'idempotence aurait demandé de retrouver le devis et le fournisseur de chaque bon déjà fait.
- **Demander le numéro de commande au modèle** : un numéro inventé, ou celui d'une autre commande, mettrait à jour la mauvaise ligne sans que rien ne le trahisse. Le motif du numéro est fixe : il se lit sans modèle.
- **Faire du classement un état du traitement** (« rupture » au lieu de « brouillon déposé ») : le tri a déjà ses états, et une rupture appelle aussi une réponse. Le suivi est un fait de plus, à côté.
- **Un dossier surveillé** pour l'export : plus automatique, mais il faut un partage de fichiers entre le poste du logiciel de devis et le serveur ; le transfert par mail ne demande rien de plus que la phase 4.
