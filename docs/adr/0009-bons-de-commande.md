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

## Alternatives écartées

- **Une nouvelle règle dans le moteur mensuel de FindAndFill** : ses règles additionnent des montants, et son type de cellule (en centimes) sert à l'éditeur et à l'aperçu de l'application de bureau. Un moteur voisin, de formulaires, garde les mêmes garanties sans rien changer pour elle.
- **Écrire les bons avec ExcelJS dans relaisMetier** : plus court, mais sans la vérification de structure ni la provenance des valeurs, et le remplissage de gabarits est le métier de FindAndFill.
- **Un compteur de bons en base** : un export rejoué aurait reçu de nouveaux numéros, et l'idempotence aurait demandé de retrouver le devis et le fournisseur de chaque bon déjà fait.
- **Un dossier surveillé** pour l'export : plus automatique, mais il faut un partage de fichiers entre le poste du logiciel de devis et le serveur ; le transfert par mail ne demande rien de plus que la phase 4.
