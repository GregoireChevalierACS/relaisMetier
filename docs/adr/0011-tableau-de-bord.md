# 0011 — Tableau de bord hebdomadaire : faits comptés, gabarit FindAndFill, envoi direct à la direction

- **Date :** 2026-12-01
- **Statut :** acceptée

## Contexte

La direction veut savoir, chaque semaine, combien de devis sont partis, combien ont été relancés et combien ont été signés. Ces chiffres se comptent aujourd'hui à la main, dans les boîtes et dans le logiciel de devis. La feuille de route exclut toute interface web à maintenir : le tableau doit être un classeur Excel, rempli par gabarit et envoyé le lundi.

## Décision

- **Les chiffres sont comptés sur des faits datés, rien n'est tenu à jour à part.** Un devis envoyé est compté à son premier envoi, toutes boîtes (table `devis_envoyes`, ADR 0008) ; une relance, le jour où elle a été faite (table `relances`, celles des devis seulement, pas des commandes) ; un devis signé, à sa date de signature. Chaque jour est celui de l'entreprise (`Europe/Paris`). Le même ensemble de faits redonne toujours les mêmes chiffres.
- **Les signatures viennent de l'export des devis signés** déjà transféré à `envoi-commandes@` (ADR 0009) : sa lecture note désormais la date de signature de chaque devis (table `devis_signes`, migration 9), y compris ceux sans article à commander. La première date fait foi, un export cumulé ne compte rien deux fois. Une date illisible n'est pas devinée : le transfert est mis de côté avec un message qui la nomme, les bons sont préparés quand même.
- **La semaine va du lundi au dimanche.** Le lundi, le tableau porte sur la semaine écoulée, et reprend les sept d'avant pour la tendance (`semainesEcoulees`, dans le domaine).
- **Le classeur est rempli par FindAndFill**, avec son moteur de formulaires (comme les bons, ADR 0009) : le service construit en mémoire un onglet « Semaines » (une ligne par semaine), que le modèle [config/modeles/tableau-de-bord.json](../../config/modeles/tableau-de-bord.json) recopie dans le gabarit [config/gabarits/tableau-de-bord.xlsx](../../config/gabarits/tableau-de-bord.xlsx). Les garanties de FindAndFill s'appliquent : aucune formule écrasée (les totaux du gabarit en sont), un tableau trop long refusé plutôt que tronqué. Le gabarit est généré par le jeu synthétique, comme ceux des bons.
- **n8n déclenche, le service envoie.** Le workflow « Envoyer le tableau de bord » appelle `POST /tableau-de-bord` chaque lundi à 8 h (fuseau `Europe/Paris`). Le service envoie le classeur par SMTP, depuis la boîte nommée dans [config/tableau-de-bord.json](../../config/tableau-de-bord.json) (qui doit avoir son serveur SMTP), aux destinataires qui y sont listés, et en range une copie dans ses « Envoyés ». Seul l'adapter SMTP envoie (règle `smtp-confine`).
- **Une semaine ne part qu'une fois** : elle est réservée en base (table `tableaux_de_bord`, clé primaire : son lundi) avant l'envoi. Un déclenchement rejoué répond `envoye: false` ; un envoi qui échoue libère la semaine, et n8n réessaie (502), puis le workflow d'erreur alerte l'administrateur.
- **L'envoi direct est permis sans interrupteur** : c'est un message interne, adressé à la direction, jamais à un client ni à un fournisseur. La règle « l'outil propose, l'humain envoie » vise ce qu'un tiers peut voir ; l'interrupteur `ENVOI_DES_RELANCES` ne s'applique donc pas.

## Conséquences

- Le jour de référence du jeu synthétique est un lundi (1er mars 2027) : son manifeste donne les chiffres attendus des huit semaines, recomptés à la main dans son test (la semaine du 22 février : 1 devis envoyé, 5 relances, 1 devis signé). Un test de bout en bout inscrit les faits du jeu dans PostgreSQL, envoie le tableau par le SMTP de GreenMail, et relit le classeur reçu.
- Un devis signé n'est compté que si son export a été transféré : un export oublié laisse la semaine sans signature, jusqu'au transfert suivant (qui cumule les semaines) — mais le tableau déjà parti ne change plus.

## Alternatives écartées

- **Un tableau de bord web** (page, ou interface de n8n) : exclu par la feuille de route, et une interface de plus à maintenir et à sécuriser.
- **Un brouillon à envoyer à la main** : plus prudent, mais quelqu'un doit y penser chaque lundi ; le destinataire est interne.
- **Faire envoyer le classeur par n8n** (nœud Email, comme les alertes) : il faudrait passer le fichier du service à n8n, et le service ne saurait plus si le tableau est parti.
- **Écrire le classeur avec ExcelJS dans relaisMetier** : plus court, mais sans la vérification des formules ni la provenance des valeurs ; remplir un gabarit est le métier de FindAndFill.
- **Compter les signés d'après les réponses des clients** : une réponse n'est pas une signature ; seul le logiciel de devis le sait, et son export le dit.
