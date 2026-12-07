# 0015 — Mise à jour et retour arrière : un commit par version, une sauvegarde avant chaque bascule

- **Date :** 2026-12-07
- **Statut :** acceptée

## Contexte

La phase 9 demande de mettre à jour n8n et le service, avec un retour arrière. Sur le serveur, la version de la pile est fixée par le dépôt : l'image de n8n est épinglée dans `compose.yaml`, et le service est construit depuis ses sources. Dependabot propose ces montées de version par pull request, comme la #29 (n8n 3.x).

Au démarrage, n8n et le service font migrer leurs bases, et seulement vers l'avant. Après une mise à jour, l'ancien code ne relit donc plus la base. Revenir à l'ancienne image ne suffit pas : il faut aussi revenir à l'ancienne base.

## Décision

- **Une version, c'est un commit du dépôt.** Le serveur suit le dépôt en « HEAD détachée » : il est placé sur le commit visé (`origin/main` par défaut, ou un commit, une branche, une étiquette), sous-modules compris.
- **Chaque sauvegarde note son commit** dans son manifeste ([ADR 0014](0014-sauvegarde-et-restauration.md)). Une sauvegarde suffit alors à retrouver une version entière : le code et les bases qui vont ensemble.
- **`pnpm mettre-a-jour`** refuse de partir si des fichiers suivis ont été modifiés sur le serveur. Sinon :
  1. il sauvegarde ;
  2. il place la copie de travail sur la version visée ;
  3. il reconstruit la pile et attend la bonne santé de chaque conteneur (`up --build --wait`) ;
  4. il importe les workflows de la nouvelle version.
- **Retour arrière automatique au premier échec.** Si une étape échoue :
  1. le script revient au commit de la sauvegarde ;
  2. il reconstruit l'image du service ;
  3. il restaure les bases, en vérifiant leurs tables ;
  4. il relance toute la pile.

  Si ce retour échoue aussi, le script donne la commande pour le refaire à la main.

- **`pnpm revenir <sauvegarde> --remplacer`** fait le même retour plus tard, quand un défaut apparaît après une mise à jour réussie.
- **Un essai à chaque CI**, `pnpm mise-a-jour:verifier`. Il fabrique deux commits par-dessus celui en place, avec `git commit-tree` et un index temporaire, sans toucher aux branches :
  - le même contenu sous un autre commit : la mise à jour doit réussir ;
  - une version dont le contrôle de santé du service échoue toujours : la mise à jour doit revenir seule au commit et aux bases d'avant.

  La copie de travail retrouve ensuite sa branche.

## Conséquences

- Un retour arrière perd tout ce qui a été écrit depuis la sauvegarde : relevés, brouillons, exécutions de n8n. Pour une mise à jour ratée, c'est quelques minutes. Pour `pnpm revenir`, c'est tout ce qui a été écrit depuis la mise à jour.
- La mise à jour coupe la pile le temps de la sauvegarde et de la reconstruction : quelques minutes.
- La bonne santé que la mise à jour attend, ce sont les contrôles de santé de Compose. Un défaut qu'ils ne voient pas se rattrape par `pnpm revenir`.
- Une montée de version **majeure** de PostgreSQL (la #28, PostgreSQL 19) ne passe pas par ce chemin : la nouvelle version ne relit pas l'ancien volume. La mise à jour échouerait au démarrage, puis reviendrait en arrière. Il faut sauvegarder, repartir d'un volume vide, puis restaurer.
- Le serveur reste en « HEAD détachée ». C'est voulu : on n'y développe pas, et le commit en place est noté à chaque sauvegarde.

## Alternatives écartées

- **Seulement changer l'image et la remettre en cas d'échec** : les bases ont déjà migré, et l'ancienne image ne les relit pas.
- **Des migrations réversibles** : n8n n'en propose pas, et pour le service, ce serait tenir deux chemins pour une démonstration.
- **Un déploiement bleu-vert** (deux piles, bascule par Caddy) : les deux piles se partageraient les mêmes boîtes et la même base, pour un gain inutile à cette échelle.
- **Mettre à jour par Watchtower ou par un équivalent** : les images y changent seules, sans sauvegarde avant, sans import des workflows et sans retour arrière.
