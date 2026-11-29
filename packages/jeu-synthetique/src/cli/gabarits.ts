// Écrit les gabarits des bons de commande dans config/gabarits/, versionnés avec le service.
// Un test vérifie que les fichiers versionnés sont ceux que produit ce générateur.
//
// Usage : pnpm generer:gabarits

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { genererLesGabarits } from '../gabarits.js';
import { DOSSIER_DES_GABARITS } from './dossier.js';

await mkdir(DOSSIER_DES_GABARITS, { recursive: true });
for (const [nom, contenu] of await genererLesGabarits()) {
  await writeFile(join(DOSSIER_DES_GABARITS, nom), contenu);
  console.log(`✔ ${join('config', 'gabarits', nom)}`);
}
