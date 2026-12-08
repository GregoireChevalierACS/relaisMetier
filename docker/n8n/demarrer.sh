#!/bin/sh
# Point d'entrée de n8n : démarre n8n, puis (ré)enregistre l'identifiant du service et le SMTP des
# alertes dès qu'il répond. Le contrôle de santé n'est vert qu'une fois l'enregistrement réussi
# (fichier témoin) : `docker compose up --wait` rend la main avec des identifiants à jour.
#
# Après le démarrage, et non avant : depuis n8n 3, seul `n8n start` crée la clé de chiffrement
# active d'une base neuve, sans laquelle la CLI refuse d'importer un identifiant.
set -eu

TEMOIN=/tmp/identifiants-enregistres
rm -f "$TEMOIN"

# Détaché deux fois : rattaché à tini (processus 1), qui le récupère une fois fini, et non à n8n,
# qui laisserait un processus zombie.
#
# /healthz répond avant que n8n ait fini de démarrer, et parfois avant qu'il ait créé sa clé de
# chiffrement : l'enregistrement est alors réessayé. Au bout de 30 échecs, il abandonne, et n8n
# reste en mauvaise santé.
( (
  until wget -q -O /dev/null http://localhost:5678/healthz; do sleep 1; done
  essai=1
  until /bin/sh /scripts/initialiser.sh; do
    if [ "$essai" -ge 30 ]; then
      echo "✖ Identifiants non enregistrés après $essai essais : n8n reste en mauvaise santé." >&2
      exit 1
    fi
    echo "Identifiants pas encore enregistrés (essai $essai), nouvel essai dans 2 s." >&2
    essai=$((essai + 1))
    sleep 2
  done
  touch "$TEMOIN"
) & )

# Les secrets ne servent qu'à l'enregistrement, lancé ci-dessus avec sa propre copie : le processus
# de n8n ne les a pas dans son environnement.
unset SECRET_PARTAGE SMTP_HOTE SMTP_PORT SMTP_UTILISATEUR SMTP_MOT_DE_PASSE SMTP_TLS
exec /docker-entrypoint.sh
