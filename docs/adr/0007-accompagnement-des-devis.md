# 0007 — Mail d'accompagnement des devis : adresse dédiée, lecture par zones, refus explicites

- **Date :** 2026-11-28
- **Statut :** acceptée

## Contexte

Le logiciel de devis de l'entreprise produit des PDF, sans API. Envoyer un devis demande d'écrire à chaque fois le même courriel, adressé au client, PDF joint. La phase 4 doit préparer ce brouillon à partir du seul PDF, sans jamais lire de travers un devis dont la mise en page aurait changé : un montant ou un destinataire faux, envoyé par un humain pressé, coûte plus cher qu'un brouillon manquant.

## Décision

- **Une adresse dédiée, `envoi-devis@`**, décrite comme une boîte ordinaire dans [config/boites.json](../../config/boites.json), avec un `accompagnement`. On y transfère le devis à envoyer. Seuls les `expediteursAutorises` (la direction) peuvent y faire préparer un brouillon, et un transfert ne porte qu'un PDF.
- **n8n ne change pas.** La boîte est relevée puis « triée » comme les autres : c'est le service qui décide que, pour cette boîte, trier veut dire accompagner. n8n ne porte toujours aucune règle (ADR 0001).
- **Lecture par zones avec FindAndFill** (`lirePdfParZones`, sa phase 5, contribuée là-bas, ADR 0002). Le modèle de la mise en page est une donnée versionnée, [config/modeles/devis.json](../../config/modeles/devis.json), vérifiée au démarrage : un modèle faux empêche le service de démarrer. Ses **ancres** (« N° », « Total TTC »…) servent d'empreinte : une ancre absente ou déplacée fait refuser le devis, sans qu'aucun champ ne soit lu. Les totaux, dont la hauteur suit la longueur du tableau, ont leur propre tolérance.
- **Les refus sont des états, pas des pannes.** Ancre manquante, champ illisible, totaux incohérents, client sans adresse, expéditeur non autorisé : le transfert est **mis de côté d'emblée**, sans tentative consommée (relire le même PDF donnerait le même refus), avec un message qui nomme la cause et dit quoi faire. Ce message est renvoyé à n8n (`causes`). Les pannes (modèle ou boîte indisponible) restent des échecs retentés, bornés (ADR 0004).
- **Le destinataire vient du devis**, jamais du modèle de langage ni du courriel transféré. **Claude (Sonnet 5.5) ne reçoit que les champs lus**, jamais le PDF : il écrit le corps, pas l'adresse, l'objet ni la pièce jointe.
- **Le brouillon est déposé dans `devis@`** (`brouillonsDans`), pas dans la boîte dédiée : le client reçoit son devis de l'adresse avec laquelle il correspond, et le dossier « Envoyés » de `devis@` ouvrira les relances (phase 5).
- **Les pièces jointes reçues** sont lues par l'adapter IMAP de mailHelper (contribué là-bas). Le même ajout servira à repérer les devis envoyés en phase 5.

## Alternatives écartées

- **Extraction par le modèle de langage**, PDF fourni à Claude : plus souple face à une nouvelle mise en page, mais un montant ou une adresse inventés seraient indétectables. La lecture déterministe refuse au lieu de deviner, et rien n'est payé pour lire.
- **Workflow n8n propre à la boîte dédiée** : il aurait fallu un embranchement dans n8n, donc une règle hors du service, sans tests ni mutation.
- **Nouvel état « refusé » dans le journal** : il aurait demandé une migration pour un état qui se comporte exactement comme « mis de côté » (un humain doit agir) ; la cause porte la différence.
- **Brouillon dans la boîte dédiée** : l'envoi partirait de `envoi-devis@`, que le client ne connaît pas, et échapperait aux relances.

## Conséquences

- Un changement de mise en page du logiciel de devis bloque l'accompagnement jusqu'à la mise à jour du modèle, avec un message explicite pour chaque devis refusé. C'est voulu.
- Vérifié de bout en bout contre GreenMail ([accompagnementImap.test.ts](../../apps/service/src/imap/accompagnementImap.test.ts)) : les 9 transferts du jeu synthétique donnent 8 brouillons complets, au bon client, PDF joint octet pour octet, et le refus de la variante. Le texte de Claude y est simulé : la rédaction réelle reste à essayer avec une clé d'API, comme l'évaluation de la phase 3.
