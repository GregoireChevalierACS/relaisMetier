import { describe, expect, it } from 'vitest';

import {
  cleDuCourrier,
  courriersDuContrat,
  echeanceDuContrat,
  heureEnToutesLettres,
  lireUneHeure,
  lireUnJour,
  messageDesContratsRefuses,
  messageDuRefusDesContrats,
  moisSuivant,
  objetDuCourrier,
  rendezVousEnToutesLettres,
  texteDuCourrier,
  type ContratLu,
  type CourrierDuContrat,
  type RefusDesContrats,
} from './Rappel.js';

const unContrat = (contrat: Partial<ContratLu> = {}): ContratLu => ({
  numero: 'CE-0003',
  client: 'Mme Claire Martin',
  courriel: 'claire.martin@exemple.test',
  equipement: 'Chaudière gaz',
  derniereVisite: '2026-03-12',
  rendezVous: null,
  ...contrat,
});

describe('echeanceDuContrat', () => {
  it('tombe un an après la dernière visite', () => {
    expect(echeanceDuContrat('2026-03-12')).toBe('2027-03-12');
    expect(echeanceDuContrat('2026-12-31')).toBe('2027-12-31');
  });

  it('ramène au 28 février une visite faite un 29 février', () => {
    expect(echeanceDuContrat('2028-02-29')).toBe('2029-02-28');
  });
});

describe('moisSuivant', () => {
  it('passe au mois suivant, et à l’année suivante après décembre', () => {
    expect(moisSuivant('2027-02')).toBe('2027-03');
    expect(moisSuivant('2027-09')).toBe('2027-10');
    expect(moisSuivant('2027-12')).toBe('2028-01');
  });
});

describe('courriersDuContrat', () => {
  const kinds = (courriers: readonly CourrierDuContrat[]) => courriers.map(({ kind }) => kind);

  it.each([
    ['ce mois-ci, passée', '2026-02-03'],
    ['ce mois-ci, à venir', '2026-02-27'],
    ['le mois suivant', '2026-03-31'],
  ])('rappelle une échéance %s, sans rendez-vous', (_cas, derniereVisite) => {
    const contrat = unContrat({ derniereVisite });
    expect(courriersDuContrat(contrat, '2027-02-26')).toEqual([
      { kind: 'rappel', contrat, echeance: echeanceDuContrat(derniereVisite) },
    ]);
  });

  it.each([
    ['du mois précédent', '2026-01-31'],
    ['dans deux mois', '2026-04-01'],
    ['l’an prochain', '2027-03-12'],
  ])('ne rappelle pas une échéance %s', (_cas, derniereVisite) => {
    expect(courriersDuContrat(unContrat({ derniereVisite }), '2027-02-26')).toEqual([]);
  });

  it('rappelle les échéances de janvier dans l’export de décembre', () => {
    expect(
      kinds(courriersDuContrat(unContrat({ derniereVisite: '2027-01-15' }), '2027-12-20')),
    ).toEqual(['rappel']);
  });

  it('confirme un rendez-vous pris, sans rappeler l’échéance', () => {
    const rendezVous = { jour: '2027-03-10', heure: '14:30' };
    const contrat = unContrat({ rendezVous });
    expect(courriersDuContrat(contrat, '2027-02-26')).toEqual([
      { kind: 'confirmation', contrat, rendezVous },
    ]);
  });

  it('confirme un rendez-vous dès la veille, pas le jour même', () => {
    const rendezVous = { jour: '2027-03-10', heure: '14:30' };
    const contrat = unContrat({ rendezVous });
    expect(kinds(courriersDuContrat(contrat, '2027-03-09'))).toEqual(['confirmation']);
    expect(courriersDuContrat(contrat, '2027-03-10')).toEqual([]);
  });

  it('rappelle une échéance dont le rendez-vous est antérieur à la dernière visite', () => {
    // La visite a eu lieu : le rendez-vous resté dans l'export n'est plus celui de l'échéance.
    const contrat = unContrat({ rendezVous: { jour: '2026-03-12', heure: '09:00' } });
    expect(kinds(courriersDuContrat(contrat, '2027-02-26'))).toEqual(['rappel']);
  });
});

describe('cleDuCourrier', () => {
  it('distingue les rappels par échéance, et les confirmations par rendez-vous', () => {
    const contrat = unContrat();
    expect(cleDuCourrier({ kind: 'rappel', contrat, echeance: '2027-03-12' })).toBe(
      'rappel:CE-0003:2027-03-12',
    );
    expect(
      cleDuCourrier({
        kind: 'confirmation',
        contrat,
        rendezVous: { jour: '2027-03-10', heure: '14:30' },
      }),
    ).toBe('confirmation:CE-0003:2027-03-10T14:30');
  });
});

describe('lireUnJour', () => {
  it.each([
    ['2027-03-02', '2027-03-02'],
    ['02/03/2027', '2027-03-02'],
    ['2/3/2027', '2027-03-02'],
    [' 29/02/2028 ', '2028-02-29'],
    [' 2027-03-02 ', '2027-03-02'],
  ])('lit « %s »', (texte, jour) => {
    expect(lireUnJour(texte)).toBe(jour);
  });

  it.each([
    '',
    '31/04/2027',
    '29/02/2027',
    '2027-3-2',
    '02/03/27',
    'mardi',
    '2027-03-02 10:00',
    '12027-03-02',
    'a2027-03-02',
    '102/03/2027',
    '02/03/20271',
    '00/03/2027',
  ])('refuse « %s »', (texte) => {
    expect(lireUnJour(texte)).toBeNull();
  });
});

describe('lireUneHeure', () => {
  it.each([
    ['14:30', '14:30'],
    ['14h30', '14:30'],
    ['14 h 30', '14:30'],
    ['9 h', '09:00'],
    ['9H', '09:00'],
    [' 14:30 ', '14:30'],
    ['0:05', '00:05'],
    ['23:59', '23:59'],
  ])('lit « %s »', (texte, heure) => {
    expect(lireUneHeure(texte)).toBe(heure);
  });

  it.each(['', '24:00', '12:60', '14', '14:3', 'midi', '14:30:00', '114:30'])(
    'refuse « %s »',
    (texte) => {
      expect(lireUneHeure(texte)).toBeNull();
    },
  );
});

describe('le rendez-vous en toutes lettres', () => {
  it('omet les minutes d’une heure pile', () => {
    expect(heureEnToutesLettres('09:00')).toBe('9 h');
    expect(heureEnToutesLettres('14:30')).toBe('14 h 30');
    expect(heureEnToutesLettres('10:05')).toBe('10 h 05');
  });

  it('donne le jour de la semaine', () => {
    expect(rendezVousEnToutesLettres({ jour: '2027-03-02', heure: '10:00' })).toBe(
      'mardi 2 mars 2027 à 10 h',
    );
    expect(rendezVousEnToutesLettres({ jour: '2027-04-01', heure: '14:30' })).toBe(
      'jeudi 1er avril 2027 à 14 h 30',
    );
  });
});

describe('le courrier', () => {
  const rappel = (echeance: string): CourrierDuContrat => ({
    kind: 'rappel',
    contrat: unContrat({ equipement: 'Pompe à chaleur air/eau' }),
    echeance,
  });
  const confirmation: CourrierDuContrat = {
    kind: 'confirmation',
    contrat: unContrat(),
    rendezVous: { jour: '2027-03-10', heure: '14:30' },
  };

  it('nomme l’équipement dans l’objet du rappel, et le rendez-vous dans celui de la confirmation', () => {
    expect(objetDuCourrier(rappel('2027-03-12'))).toBe(
      'Entretien annuel de votre pompe à chaleur air/eau',
    );
    expect(objetDuCourrier(confirmation)).toBe(
      'Confirmation de votre rendez-vous du mercredi 10 mars 2027 à 14 h 30',
    );
  });

  it('annonce une échéance à venir, ou celle du jour même', () => {
    const texte = [
      'Bonjour,',
      'L’entretien annuel de votre pompe à chaleur air/eau est à prévoir pour le 12 mars 2027 (contrat CE-0003).',
      'Pour convenir d’un rendez-vous, répondez simplement à ce message en nous indiquant vos disponibilités.',
      'Cordialement,',
    ].join('\n\n');
    expect(texteDuCourrier(rappel('2027-03-12'), '2027-02-26')).toBe(texte);
    expect(texteDuCourrier(rappel('2027-03-12'), '2027-03-12')).toBe(texte);
  });

  it('rappelle une échéance passée', () => {
    expect(texteDuCourrier(rappel('2027-02-03'), '2027-02-26')).toBe(
      [
        'Bonjour,',
        'Sauf erreur de notre part, l’entretien annuel de votre pompe à chaleur air/eau était dû le 3 février 2027 (contrat CE-0003).',
        'Pour convenir d’un rendez-vous, répondez simplement à ce message en nous indiquant vos disponibilités.',
        'Cordialement,',
      ].join('\n\n'),
    );
  });

  it('confirme le rendez-vous', () => {
    expect(texteDuCourrier(confirmation, '2027-02-26')).toBe(
      [
        'Bonjour,',
        'Nous vous confirmons notre rendez-vous du mercredi 10 mars 2027 à 14 h 30, pour l’entretien annuel de votre chaudière gaz (contrat CE-0003).',
        'Si ce créneau ne vous convient plus, répondez à ce message : nous vous en proposerons un autre.',
        'Cordialement,',
      ].join('\n\n'),
    );
  });
});

describe('messageDuRefusDesContrats', () => {
  const AUCUN = 'Aucun rappel ni confirmation n’a été préparé.';

  it.each<[RefusDesContrats, string]>([
    [
      { kind: 'expediteur-non-autorise', adresse: 'inconnu@exemple.test' },
      `Export transféré par inconnu@exemple.test, qui n’est pas autorisé à faire préparer des rappels. ${AUCUN}`,
    ],
    [
      { kind: 'aucun-classeur' },
      `Aucun classeur Excel joint : transférez l’export des contrats d’entretien, en .xlsx. ${AUCUN}`,
    ],
    [
      { kind: 'plusieurs-classeurs', fichiers: ['a.xlsx', 'b.xlsx'] },
      `Plusieurs classeurs joints (« a.xlsx », « b.xlsx ») : transférez l’export seul. ${AUCUN}`,
    ],
    [
      { kind: 'classeur-illisible', fichier: 'contrats.xlsx' },
      `« contrats.xlsx » n’a pas pu être lu : le fichier est abîmé, ou n’est pas un classeur Excel. ${AUCUN}`,
    ],
    [
      { kind: 'export-modifie', fichier: 'contrats.xlsx', details: ['colonne A', 'colonne B'] },
      `« contrats.xlsx » n’a pas la structure de l’export des contrats (colonne A ; colonne B). Le logiciel a peut-être changé son export : faites mettre à jour config/contrats.json. ${AUCUN}`,
    ],
    [
      { kind: 'aucun-contrat', fichier: 'contrats.xlsx' },
      `« contrats.xlsx » ne contient aucun contrat. ${AUCUN}`,
    ],
  ])('explique le refus %j', (refus, message) => {
    expect(messageDuRefusDesContrats(refus)).toBe(message);
  });
});

describe('messageDesContratsRefuses', () => {
  const refuses = [
    { contrat: 'CE-0003', raisons: ['courriel invalide', 'heure illisible'] },
    { contrat: 'ligne 9', raisons: ['numéro absent'] },
  ];

  it('dit ce qui a été préparé, et ce qui reste à faire à la main', () => {
    expect(messageDesContratsRefuses(refuses, 2)).toBe(
      '2 rappel(s) ou confirmation(s) préparé(s), en brouillon. Contrats illisibles, à traiter à la main : CE-0003 : courriel invalide, heure illisible ; ligne 9 : numéro absent.',
    );
    expect(messageDesContratsRefuses(refuses, 0)).toBe(
      'Aucun courrier n’a été préparé. Contrats illisibles, à traiter à la main : CE-0003 : courriel invalide, heure illisible ; ligne 9 : numéro absent.',
    );
  });
});
