// Règles d'architecture vérifiées en CI sur le graphe complet des dépendances.
// ESLint (no-restricted-imports) ne voit qu'un fichier à la fois ; ici, on voit les cycles et les
// dépendances transitives.

const TESTS = '\\.test\\.ts$|/testing/';

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'domaine-pur',
      comment:
        'Le domaine ne dépend que de lui-même : ni paquet npm, ni module Node, ni autre paquet du dépôt.',
      severity: 'error',
      // Les tests, eux, ont droit à leurs outils (vitest, fast-check).
      from: { path: '^packages/domain/src', pathNot: TESTS },
      to: { pathNot: '^packages/domain/src' },
    },
    {
      name: 'application-sans-infrastructure',
      comment:
        "La couche application ne connaît que le domaine et zod. Les adapters (IMAP, Claude, PDF, Excel, PostgreSQL, HTTP) dépendent d'elle, pas l'inverse.",
      severity: 'error',
      from: { path: '^packages/application/src', pathNot: TESTS },
      to: {
        pathNot: [
          '^packages/application/src',
          '^packages/domain/src',
          '^vendor/[^/]+/packages/(domain|application)/src',
          'node_modules/zod/',
        ],
      },
    },
    {
      name: 'api-publique-seulement',
      comment:
        "Un paquet n'importe un autre paquet du dépôt que par ses points d'entrée (index.ts, et testing/index.ts réservé aux tests), jamais par ses fichiers internes.",
      severity: 'error',
      from: { path: '^(packages|apps)/([^/]+)/' },
      to: {
        path: '^packages/([^/]+)/src/(?!(testing/)?index\\.ts$)',
        pathNot: '^packages/$2/',
      },
    },
    {
      name: 'api-publique-des-sous-modules',
      comment:
        "mailHelper et FindAndFill ne sont consommés que par leurs points d'entrée : leurs fichiers internes peuvent changer sans prévenir.",
      severity: 'error',
      from: { path: '^(packages|apps)/' },
      to: {
        path: '^vendor/[^/]+/packages/[^/]+/src/(?!(testing/)?index\\.ts$)',
        // Le point d'entrée « /pdf » de FindAndFill (exports de son package.json), séparé pour
        // que seuls ses utilisateurs chargent pdf.js.
        pathNot: '^vendor/FindAndFill/packages/adapters-fichiers/src/pdf-texte\\.ts$',
      },
    },
    {
      name: 'llm-confine',
      comment:
        "Seul l'adapter llm parle au modèle de langage. Exception : la commande d'évaluation, qui crée le client comme main.ts.",
      severity: 'error',
      from: { pathNot: '^apps/service/src/(llm/|main\\.ts$|evaluation/evaluer\\.ts$)' },
      to: { path: 'node_modules/@anthropic-ai/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'imap-confine',
      comment:
        'Seuls les adapters imap (celui du service et celui de mailHelper) ouvrent une connexion aux boîtes. Exceptions, jamais livrées : les tests de bout en bout, qui inspectent GreenMail, la commande qui y charge le jeu synthétique, et les boîtes de test du banc de pointe.',
      severity: 'error',
      from: {
        pathNot: [
          '^apps/service/src/(imap/|main\\.ts$)',
          '^vendor/mailHelper/packages/imap/src/',
          '\\.test\\.ts$',
          '^packages/jeu-synthetique/src/cli/charger\\.ts$',
          '^apps/service/src/evaluation/pointe/greenmail\\.ts$',
        ],
      },
      to: { path: 'node_modules/imapflow/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'smtp-confine',
      comment:
        "Seul l'adapter smtp envoie des courriels, et seulement des relances. mailHelper compose ses brouillons avec nodemailer, sans jamais rien envoyer.",
      severity: 'error',
      from: { path: '^(packages|apps)/', pathNot: '^apps/service/src/(smtp/|main\\.ts$)' },
      to: { path: 'node_modules/nodemailer/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'base-de-donnees-confinee',
      comment: "Seul l'adapter database touche PostgreSQL.",
      severity: 'error',
      from: { pathNot: '^apps/service/src/(database/|main\\.ts$)' },
      to: { path: 'node_modules/(pg|postgres)/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'pas-de-cycle',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'production-independante-des-tests',
      comment:
        'Le code livré ne doit jamais importer un fichier de test, une doublure ou le jeu synthétique.',
      severity: 'error',
      // Le jeu synthétique et le banc d'évaluation sont eux-mêmes des outils de test, jamais
      // bundlés dans le service (seul main.ts l'est) : ils l'importent librement.
      from: { pathNot: `${TESTS}|^packages/jeu-synthetique/|^apps/service/src/evaluation/` },
      to: { path: `${TESTS}|^packages/jeu-synthetique/` },
    },
    {
      name: 'production-sans-dependance-de-dev',
      severity: 'error',
      from: { path: '^(packages|apps)/[^/]+/src', pathNot: TESTS },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'pas-de-fourre-tout',
      comment:
        'Pas de fichier utils, helpers ou common : un nom vague cache une responsabilité mal définie.',
      severity: 'error',
      from: {},
      // Seulement notre code : les paquets npm nomment leurs dossiers comme ils l'entendent.
      to: { path: '/(utils?|helpers?|common|misc)(\\.ts|/)', pathNot: 'node_modules/' },
    },
    {
      name: 'pas-d-orphelin',
      comment: "Un module que personne n'importe est du code mort.",
      severity: 'error',
      from: {
        orphan: true,
        pathNot: [
          '\\.test\\.ts$',
          '\\.config\\.(ts|mjs)$',
          '/index\\.ts$',
          '\\.d\\.ts$',
          '/main\\.ts$',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Les builds et rapports du dépôt, jamais ceux des dépendances : un paquet dont le point d'entrée
    // est dans dist/ (imapflow…) doit rester visible des règles de confinement.
    exclude: {
      path: [
        '^(dist|coverage|reports|\\.stryker-tmp)/',
        '^(packages|apps)/[^/]+/(dist|coverage|reports|\\.stryker-tmp)/',
        '^vendor/[^/]+/packages/[^/]+/(dist|coverage|reports|\\.stryker-tmp)/',
      ],
    },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      // Mêmes conditions que les tests : un paquet du dépôt se résout vers ses sources.
      conditionNames: ['source', 'import', 'types', 'default'],
      exportsFields: ['exports'],
    },
  },
};
