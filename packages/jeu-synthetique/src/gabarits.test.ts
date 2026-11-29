import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { DOSSIER_DES_GABARITS } from './cli/dossier.js';
import { GABARITS, genererLesGabarits } from './gabarits.js';

describe('gabarits des bons de commande', async () => {
  const gabarits = await genererLesGabarits();

  it('donne exactement les mêmes octets à chaque génération', async () => {
    expect(await genererLesGabarits()).toEqual(gabarits);
  });

  it.each(Object.values(GABARITS))(
    'versionne dans config/gabarits/ le fichier %s tel que généré (pnpm generer:gabarits)',
    async (nom) => {
      const versionne = await readFile(join(DOSSIER_DES_GABARITS, nom));
      expect(versionne.equals(gabarits.get(nom) ?? Buffer.alloc(0))).toBe(true);
    },
  );

  it('laisse vides les cellules à remplir, et garde le total en formule', async () => {
    const classeur = new ExcelJS.Workbook();
    await classeur.xlsx.load(new Uint8Array(gabarits.get(GABARITS.standard) ?? []).buffer);
    const bon = classeur.getWorksheet('Bon de commande');
    expect(bon?.getCell('A4').value).toBe('N° de commande');
    expect(bon?.getCell('B4').value).toBeNull();
    expect(bon?.getCell('A12').value).toBeNull();
    expect(bon?.getCell('C33').value).toMatchObject({ formula: 'SUM(C12:C31)' });
  });
});
