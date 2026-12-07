# 0014 — Sauvegarde et restauration : vidages des deux bases, vérifiés par leur restauration

- **Date :** 2026-12-07
- **Statut :** acceptée

## Contexte

La phase 9 demande une sauvegarde quotidienne de PostgreSQL et des workflows. Elle demande aussi un essai de restauration documenté : une sauvegarde doit se restaurer sur une autre machine.

PostgreSQL contient deux bases ([ADR 0004](0004-journal-postgresql-et-migrations.md)). La base `n8n` contient les workflows, les identifiants (chiffrés par `N8N_ENCRYPTION_KEY`), l'historique des exécutions et le compte propriétaire. La base `relais` contient le journal du service. Les workflows sont aussi versionnés dans le dépôt, mais l'instance peut avoir des modifications non exportées.

## Décision

- **Un vidage par base**, par `pg_dump --format=custom` lancé dans le conteneur `postgres`. Le format est compressé, et sa version est toujours celle du serveur. On sauvegarde la base entière de n8n, et pas seulement l'export de sa CLI : identifiants, historique et compte propriétaire en font partie.
- **Les workflows aussi en JSON**, exportés par la CLI de n8n (`workflows.json`) : ils se lisent et se comparent sans PostgreSQL. Ils serviront aussi au retour arrière d'une mise à jour de n8n.
- **n8n et le service arrêtés pendant les vidages**, une vingtaine de secondes, puis relancés même en cas d'échec. Les deux bases sont ainsi cohérentes entre elles, et le nombre de lignes relevé est exactement celui des vidages. Le relevé toutes les 5 minutes rattrape un passage manqué.
- **Un manifeste par sauvegarde** : la date, les images de n8n et de PostgreSQL, l'empreinte SHA-256 de chaque fichier, et le nombre de lignes de chaque table des deux bases.
- **Un dossier daté qui n'apparaît qu'une fois complet** : il est écrit sous un nom provisoire, puis renommé. Seules les 14 sauvegardes les plus récentes sont gardées.
- **Une restauration qui se vérifie elle-même.** `pnpm restaurer` contrôle les empreintes avant de toucher à quoi que ce soit. Il recrée chaque base vide, avec le rôle du `.env` de la machine. Il y restaure le vidage, puis compare le nombre de lignes de chaque table au manifeste. Il exige `--remplacer`, car les données en place sont perdues.
- **Quotidienne par le cron du serveur**, et non par n8n : la sauvegarde doit marcher même quand n8n est en panne, et n8n n'a pas accès à Docker.
- **Un essai de restauration à chaque CI**, `pnpm sauvegarde:verifier`. Il sauvegarde la pile en marche, puis la restaure dans un projet Compose à part, aux volumes neufs. Il vérifie que n8n y relit les mêmes workflows et déchiffre tous ses identifiants avec la clé du `.env`. Le projet de l'essai est ensuite supprimé, volumes compris.

## Conséquences

- La restauration demande le `.env` du serveur sauvegardé, sinon les identifiants de n8n sont illisibles. Le `.env` se garde à part, jamais avec les sauvegardes.
- Les sauvegardes restent sur le serveur : une copie ailleurs est à organiser soi-même (README).
- Une sauvegarde qui échoue ne se voit que dans `sauvegardes/journal.log`, ou par le courriel du cron s'il est configuré. Elle n'alerte pas par n8n.
- Restaurer sous une version de n8n plus ancienne que celle de la sauvegarde échouerait : la base a déjà été migrée. `pnpm restaurer` signale toute image différente de celle du manifeste.
- Tout le contenu d'un vidage passe par la mémoire du script. Cela va pour la taille de la démonstration (moins d'un Mo), pas pour une base de plusieurs Go.

## Alternatives écartées

- **Une copie des volumes Docker** : il faut arrêter PostgreSQL, et la copie n'est lisible que par la même version majeure.
- **L'archivage continu des journaux de PostgreSQL** (WAL, pgBackRest) : une restauration à la seconde près, sans rapport avec le besoin d'une démonstration.
- **Un conteneur de sauvegarde planifié dans la pile** : son image devrait contenir à la fois `pg_dump` et la CLI de n8n.
- **Sauvegarder par un workflow n8n** : n8n n'a pas accès à Docker, et une panne de n8n arrêterait la sauvegarde.
