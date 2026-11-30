import { describe, expect, it } from 'vitest';

import { creerAlea } from './alea.js';
import {
  contratsAuTransfert,
  courriersAttendus,
  instantDuTransfertDesContrats,
  TRANSFERTS_DES_CONTRATS,
  versEmlDuTransfertDesContrats,
} from './contrats.js';
import { BOITES, DIRECTION } from './entreprise.js';
import { genererLeModele } from './modele.js';

describe('contrats d’entretien, de février à mars', () => {
  const { contrats } = genererLeModele(creerAlea(42));
  const resume = (rang: number) =>
    (courriersAttendus(contrats)[rang]?.courriers ?? []).map((courrier) =>
      courrier.nature === 'rappel'
        ? `rappel ${courrier.contrat} ${courrier.echeance}`
        : `confirmation ${courrier.contrat} ${courrier.rendezVous.jour} ${courrier.rendezVous.heure}`,
    );

  it('donne en février les rappels de février et mars, et confirme les deux rendez-vous pris', () => {
    expect(resume(0)).toEqual([
      'rappel CE-0002 2027-02-07',
      'rappel CE-0003 2027-03-01',
      'confirmation CE-0014 2027-03-02 10:00',
      'rappel CE-0015 2027-03-27',
      'rappel CE-0026 2027-02-06',
      'confirmation CE-0027 2027-03-17 14:30',
    ]);
  });

  it('donne en mars les rappels d’avril, sans rappeler deux fois l’échéance du 27 mars', () => {
    expect(resume(1)).toEqual([
      'confirmation CE-0003 2027-04-06 09:00',
      'confirmation CE-0004 2027-04-20 11:00',
      'rappel CE-0016 2027-04-22',
      'rappel CE-0028 2027-04-16',
    ]);
  });

  it('adresse chaque courrier au client du contrat', () => {
    const parNumero = new Map(contrats.map(({ numero, client }) => [numero, client.courriel]));
    for (const courrier of courriersAttendus(contrats).flatMap(({ courriers }) => courriers)) {
      expect(courrier.a).toBe(parNumero.get(courrier.contrat));
    }
  });

  it('note en mars les visites faites, et leur prochaine échéance', () => {
    const enMars = contratsAuTransfert(contrats, 1).find(({ numero }) => numero === 'CE-0014');
    expect(enMars).toMatchObject({
      derniereVisite: '2027-03-02',
      echeance: '2028-03-02',
      rendezVous: null,
    });
  });

  it('transfère chaque export à envoi-contrats@, le classeur joint', () => {
    const [fevrier] = TRANSFERTS_DES_CONTRATS;
    if (fevrier === undefined) throw new Error('aucun transfert');
    const texte = versEmlDuTransfertDesContrats(42, fevrier, Buffer.from('classeur')).toString();
    expect(texte).toContain(
      'Message-ID: <jeu-42-transfert-contrats-2027-02@jeu.relaismetier.test>',
    );
    expect(texte).toMatch(new RegExp(`^From: .+<${DIRECTION.adresse}>$`, 'mu'));
    expect(texte).toMatch(new RegExp(`^To: .+<${BOITES['envoi-contrats']}>$`, 'mu'));
    expect(texte).toMatch(/^Date: Fri, 26 Feb 2027 08:00:00 \+0100$/mu);
    expect(texte).toContain('filename="contrats-entretien-2027-02.xlsx"');
    expect(texte).toContain(Buffer.from('classeur').toString('base64'));
    expect(instantDuTransfertDesContrats('2027-03-26')).toBe(Date.parse('2027-03-26T07:00:00Z'));
  });
});
