// Workouts for beginners around 60. Rowing steps: sec, res (1-15), spm [low, high], say.
// Exercise steps (no rower): sec, name, say.
'use strict';

const m = x => Math.round(x * 60);

const WORKOUTS = [
  {
    id: 'tehnica', type: 'row', level: 'Început',
    title: 'Prima lecție pe aparat',
    desc: 'Exersăm tehnica, foarte ușor. Ideal pentru primele zile.',
    steps: [
      { sec: m(2), res: 1, spm: [14, 20], name: 'Încălzire', say: 'Încălzire. Vâslește ușor, fără grabă. Relaxează umerii.' },
      { sec: m(2), res: 1, spm: [16, 20], name: 'Ordinea la tragere', say: 'La tragere, ordinea e: picioarele, apoi spatele, apoi brațele.' },
      { sec: m(2), res: 1, spm: [16, 20], name: 'Ordinea la revenire', say: 'La revenire, invers: brațele întâi, apoi corpul, apoi genunchii.' },
      { sec: m(2), res: 2, spm: [16, 22], name: 'Ritmul', say: 'Trage hotărât, revino încet. Unu la tragere. Doi, trei la revenire.' },
      { sec: m(2), res: 1, spm: [14, 20], name: 'Răcire', say: 'Răcire. Vâslește foarte ușor și respiră adânc.' },
    ],
  },
  {
    id: 'usor15', type: 'row', level: 'Ușor',
    title: 'Plimbare ușoară',
    desc: '15 minute într-un ritm comod.',
    steps: [
      { sec: m(3), res: 1, spm: [16, 20], name: 'Încălzire', say: 'Începem cu încălzirea. Vâslește ușor.' },
      { sec: m(3), res: 2, spm: [18, 22], name: 'Ritm comod', say: 'Ritm comod. Ar trebui să poți vorbi fără să gâfâi.' },
      { sec: m(3), res: 3, spm: [18, 22], name: 'Puțin mai greu', say: 'Rezistența crește puțin. Păstrează același ritm.' },
      { sec: m(3), res: 2, spm: [18, 22], name: 'Ritm comod', say: 'Revenim la rezistența ușoară. Spatele drept.' },
      { sec: m(3), res: 1, spm: [14, 20], name: 'Răcire', say: 'Răcire. Încetinește și respiră adânc.' },
    ],
  },
  {
    id: 'intervale', type: 'row', level: 'Mediu',
    title: 'Intervale blânde',
    desc: '20 de minute: patru reprize mai grele, cu odihnă activă între ele.',
    steps: [
      { sec: m(4), res: 2, spm: [16, 20], name: 'Încălzire', say: 'Încălzire de patru minute. Ușor și relaxat.' },
      ...[1, 2, 3, 4].flatMap(i => [
        { sec: 90, res: 4, spm: [18, 24], name: `Repriza ${i} din 4`, say: i === 1 ? 'Prima repriză. Împinge mai hotărât cu picioarele.' : `Repriza ${i}. Picioarele lucrează, brațele doar termină mișcarea.` },
        { sec: 90, res: 2, spm: [16, 20], name: 'Odihnă activă', say: 'Odihnă activă. Vâslește ușor și respiră.' },
      ]),
      { sec: m(4), res: 1, spm: [14, 20], name: 'Răcire', say: 'Gata cu reprizele. Răcire ușoară.' },
    ],
  },
  {
    id: 'anduranta', type: 'row', level: 'Mediu',
    title: 'Rezistență 25 de minute',
    desc: 'Efort constant, moderat. Pentru zilele în care vă simțiți în formă.',
    steps: [
      { sec: m(4), res: 2, spm: [16, 20], name: 'Încălzire', say: 'Încălzire. Vâslește ușor.' },
      { sec: m(6), res: 3, spm: [18, 22], name: 'Ritm constant', say: 'Ritm constant. Găsește un ritm pe care îl poți ține mult timp.' },
      { sec: m(5), res: 4, spm: [18, 22], name: 'Puțin mai greu', say: 'Rezistența crește puțin. Respiră regulat.' },
      { sec: m(6), res: 3, spm: [18, 22], name: 'Ritm constant', say: 'Înapoi la ritmul constant. Umerii relaxați.' },
      { sec: m(4), res: 1, spm: [14, 20], name: 'Răcire', say: 'Răcire. Ai făcut o treabă foarte bună.' },
    ],
  },
  {
    id: 'forta', type: 'row', level: 'Mediu',
    title: 'Forță ușoară',
    desc: 'Trageri mai rare și mai grele, pentru picioare și spate.',
    steps: [
      { sec: m(4), res: 2, spm: [16, 20], name: 'Încălzire', say: 'Încălzire. Vâslește ușor.' },
      ...[1, 2, 3, 4, 5].flatMap(i => [
        { sec: 60, res: 6, spm: [14, 18], name: `Forță ${i} din 5`, say: i === 1 ? 'Rezistență mai mare. Trageri rare și puternice, din picioare. Spatele drept.' : `Forță, repriza ${i}. Rar și puternic.` },
        { sec: 90, res: 2, spm: [16, 20], name: 'Odihnă activă', say: 'Odihnă activă. Ușor.' },
      ]),
      { sec: m(3), res: 1, spm: [14, 20], name: 'Răcire', say: 'Răcire. Încetinește și respiră adânc.' },
    ],
  },
  {
    id: 'mobilitate', type: 'ex', level: 'Fără aparat',
    title: 'Mobilitate și echilibru',
    desc: '10 minute de exerciții lângă un scaun. Nu e nevoie de aparat.',
    steps: [
      { sec: 60, name: 'Marș pe loc', say: 'Mărșăluiește pe loc, ridicând ușor genunchii. Ține-te de spătarul scaunului dacă ai nevoie.' },
      { sec: 40, name: 'Rotiri de umeri', say: 'Rotește umerii înapoi, încet și larg.' },
      { sec: 45, name: 'Ridicări de pe scaun', say: 'Stai pe scaun, cu tălpile pe podea. Ridică-te fără să te ajuți cu mâinile, apoi așază-te încet.' },
      { sec: 20, name: 'Pauză', say: 'Pauză. Respiră.' },
      { sec: 40, name: 'Flotări la perete', say: 'Sprijină palmele de perete, la nivelul umerilor. Îndoaie coatele și apropie pieptul de perete, apoi împinge înapoi.' },
      { sec: 30, name: 'Echilibru: piciorul stâng', say: 'Ține-te de scaun și ridică piciorul drept. Stai pe piciorul stâng.' },
      { sec: 30, name: 'Echilibru: piciorul drept', say: 'Acum schimbă. Stai pe piciorul drept.' },
      { sec: 40, name: 'Ridicări pe vârfuri', say: 'Ține-te de scaun. Ridică-te pe vârfuri, apoi coboară încet.' },
      { sec: 20, name: 'Pauză', say: 'Pauză. Respiră.' },
      { sec: 45, name: 'Ridicări de pe scaun', say: 'Încă o dată ridicări de pe scaun. Încet și controlat.' },
      { sec: 40, name: 'Întindere gambe', say: 'Mâinile pe perete, un picior în spate cu călcâiul pe podea. Schimbă piciorul la jumătate.' },
      { sec: 40, name: 'Întindere piept', say: 'Prinde mâinile la spate și deschide ușor pieptul. Fără durere.' },
      { sec: 40, name: 'Respirație', say: 'Inspiră adânc pe nas, expiră încet pe gură. Relaxează-te.' },
    ],
  },
];

const LESSON = [
  { title: 'Așezarea', anim: 'catch', say: 'Așază-te pe scaunul aparatului. Pune picioarele pe pedale și strânge cureaua peste partea lată a labei piciorului. Prinde mânerul cu ambele mâini, palmele în jos, fără să strângi tare.' },
  { title: 'Poziția de start', anim: 'catch', say: 'Aceasta este poziția de start. Genunchii îndoiți, gambele aproape verticale. Brațele întinse, spatele drept, aplecat puțin înainte din șolduri.' },
  { title: 'Împinge cu picioarele', anim: 'legs', say: 'Tragerea începe cu picioarele. Împinge în pedale, ca și cum te-ai ridica. Brațele rămân întinse.' },
  { title: 'Corpul, apoi brațele', anim: 'drive', say: 'Când picioarele sunt aproape întinse, lasă-te puțin pe spate și trage mânerul spre partea de jos a pieptului. Coatele merg pe lângă corp.' },
  { title: 'Revenirea', anim: 'recovery', say: 'Revino în ordine inversă. Întâi întinde brațele, apoi apleacă ușor corpul înainte, apoi îndoaie genunchii și alunecă încet spre pedale.' },
  { title: 'Ritmul', anim: 'full', say: 'Tragerea e hotărâtă, revenirea e lentă, cam de două ori mai lungă. Numără: unu la tragere, doi, trei la revenire. La început, șaisprezece până la douăzeci de trageri pe minut sunt perfecte.' },
  { title: 'Atenție', anim: 'full', say: 'Ține spatele drept și umerii relaxați. Nu trage cu brațele la început. Dacă simți durere, amețeală sau lipsă de aer, oprește-te imediat.' },
];
