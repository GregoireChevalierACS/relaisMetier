# 0013 — Frontal HTTPS de démonstration : Caddy devant n8n, dans une surcouche

- **Date :** 2026-12-07
- **Statut :** acceptée

## Contexte

La phase 9 installe la démonstration sur un VPS. L'interface de n8n doit y être servie en HTTPS. Le service ne doit jamais être exposé ([ADR 0001](0001-n8n-orchestre-le-service-decide.md)). En développement, rien ne change : n8n reste sur `127.0.0.1:5678`, en HTTP.

## Décision

- **Caddy en frontal, pour n8n seulement.** Son unique site est `DOMAINE_N8N`, mandaté vers `n8n:5678`. Le service n'y a aucune route et ne publie toujours aucun port : il reste joignable par n8n seul, sur le réseau interne.
- **Certificat obtenu et renouvelé par Caddy**, auprès de Let's Encrypt, sans adresse de contact. Les certificats vivent dans un volume (`caddy-donnees`), pour ne pas en redemander un à chaque recréation du conteneur. Avec `DOMAINE_N8N=localhost`, Caddy signe le certificat avec son autorité interne : c'est ainsi que la configuration se vérifie en local et en CI.
- **Une surcouche Compose**, `compose.demonstration.yaml`, ajoutée à `compose.yaml` sur le serveur. Elle ajoute Caddy (ports 80 et 443, plus 443/UDP pour HTTP/3) et retire le port publié de n8n (`ports: !reset []`). Elle règle aussi n8n pour son mandataire : cookie sécurisé, `N8N_HOST`, `N8N_PROTOCOL=https`, `WEBHOOK_URL` et `N8N_PROXY_HOPS=1`.
- **En-têtes de sécurité** posés par Caddy : HSTS (un an), `nosniff`, `X-Frame-Options: DENY` et `Referrer-Policy: no-referrer`. L'en-tête `Server` est retiré.
- **Vérifié par un script**, `pnpm demonstration:verifier`, en local comme en CI. Il démarre la surcouche avec `DOMAINE_N8N=localhost`, sur les ports 8080 et 8443. Il vérifie :
  - le certificat, contre l'autorité de Caddy ;
  - les en-têtes ;
  - la redirection de HTTP vers HTTPS ;
  - la fermeture du port 5678 ;
  - l'absence de port publié par le service ;
  - que `/sante` ne mène pas au service.

  Sans `--arreter`, il remet ensuite la pile de développement.

## Conséquences

- Sur le serveur, `.env` déclare `COMPOSE_FILE=compose.yaml:compose.demonstration.yaml`. Compose le lit lui-même, si bien que chaque commande prend la surcouche, celles des scripts `pnpm` comprises. Sans cette ligne, `pnpm n8n:importer` recréerait n8n avec sa configuration de développement.
- Le nom de domaine doit pointer vers le serveur, et les ports 80 et 443 doivent être ouverts, avant le premier démarrage. Sinon Let's Encrypt refuse le certificat, et Caddy réessaie.
- HSTS engage le domaine pour un an : il ne pourra plus être servi en HTTP simple aux navigateurs qui l'ont vu.
- GreenMail reste publié sur `127.0.0.1` du serveur, comme en local : la démonstration n'utilise que des boîtes de test.

## Alternatives écartées

- **Nginx et Certbot** : deux conteneurs, une configuration plus longue, et un renouvellement à planifier soi-même.
- **Traefik** : sa configuration par étiquettes Docker disperse le frontal dans `compose.yaml`, et dépend du socket Docker.
- **Le HTTPS de n8n lui-même** (`N8N_SSL_KEY`, `N8N_SSL_CERT`) : il faudrait obtenir et renouveler le certificat à côté, et n8n serait exposé directement.
- **Le frontal dans `compose.yaml`** : le développement aurait besoin d'un domaine, ou de passer par une autorité locale pour ouvrir n8n.
