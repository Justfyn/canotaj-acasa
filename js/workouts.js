// Workouts for beginners around 60. Rowing steps: sec, res (1-15), spm [low, high], say.
// Exercise steps (no rower): sec, name, say. Durations shown in the app are computed from the steps.
'use strict';

const m = x => Math.round(x * 60);

const WORKOUTS = [
  {
    id: 'tehnica', type: 'row', level: 'Început',
    title: 'Prima lecție pe aparat',
    desc: 'Exersăm tehnica, foarte ușor. Ideal pentru primele zile.',
    steps: [
      { sec: m(3), res: 1, spm: [14, 20], name: 'Încălzire', say: 'Încălzire. Vâslește ușor, fără grabă. Relaxează umerii.' },
      { sec: m(2), res: 1, spm: [16, 20], name: 'Ordinea la tragere', say: 'La tragere, ordinea e: picioarele, apoi corpul, apoi brațele.' },
      { sec: m(2), res: 1, spm: [16, 20], name: 'Ordinea la întoarcere', say: 'La întoarcere, invers: întâi brațele, apoi corpul, apoi genunchii.' },
      { sec: m(2), res: 2, spm: [16, 22], name: 'Ritmul', say: 'Trage hotărât, revino încet. Unu la tragere. Doi, trei la întoarcere.' },
      { sec: m(3), res: 1, spm: [14, 20], name: 'Revenire după efort', say: 'Revenire după efort. Vâslește foarte ușor și respiră adânc.' },
    ],
  },
  {
    id: 'usor15', type: 'row', level: 'Ușor',
    title: 'Plimbare ușoară',
    desc: 'Un ritm comod, în care poți vorbi. Următorul pas după prima lecție.',
    steps: [
      { sec: m(3), res: 1, spm: [16, 20], name: 'Încălzire', say: 'Începem cu încălzirea. Vâslește ușor.' },
      { sec: m(3), res: 2, spm: [18, 22], name: 'Ritm comod', say: 'Ritm comod. Ar trebui să poți vorbi fără să gâfâi.' },
      { sec: m(3), res: 3, spm: [18, 22], name: 'Puțin mai greu', say: 'Rezistența crește puțin. Păstrează același ritm.' },
      { sec: m(3), res: 2, spm: [18, 22], name: 'Ritm comod', say: 'Revenim la rezistența ușoară. Spatele drept.' },
      { sec: m(3), res: 1, spm: [14, 20], name: 'Revenire după efort', say: 'Revenire după efort. Încetinește și respiră adânc.' },
    ],
  },
  {
    id: 'intervale', type: 'row', level: 'Mediu',
    title: 'Intervale blânde',
    desc: 'Patru reprize puțin mai grele, cu odihnă activă între ele. Când plimbarea ușoară ți se pare comodă.',
    steps: [
      { sec: m(5), res: 2, spm: [16, 20], name: 'Încălzire', say: 'Încălzire de cinci minute. Ușor și relaxat.' },
      ...[1, 2, 3, 4].flatMap(i => [
        { sec: 90, res: 4, spm: [18, 24], name: `Repriza ${i} din 4`, say: i === 1 ? 'Prima repriză. Împinge mai hotărât cu picioarele.' : `Repriza ${i}. Picioarele lucrează, brațele doar termină mișcarea.` },
        { sec: 90, res: 2, spm: [16, 20], name: 'Odihnă activă', say: 'Odihnă activă. Vâslește ușor și respiră.' },
      ]),
      { sec: m(4), res: 1, spm: [14, 20], name: 'Revenire după efort', say: 'Gata cu reprizele. Vâslește ușor și respiră adânc.' },
    ],
  },
  {
    id: 'anduranta', type: 'row', level: 'Mediu',
    title: 'Anduranță',
    desc: 'Efort constant, moderat. Pentru zilele în care te simți în formă.',
    steps: [
      { sec: m(5), res: 2, spm: [16, 20], name: 'Încălzire', say: 'Încălzire. Vâslește ușor.' },
      { sec: m(6), res: 3, spm: [18, 22], name: 'Ritm constant', say: 'Ritm constant. Găsește un ritm pe care îl poți ține mult timp.' },
      { sec: m(5), res: 4, spm: [18, 22], name: 'Puțin mai greu', say: 'Rezistența crește puțin. Respiră regulat.' },
      { sec: m(5), res: 3, spm: [18, 22], name: 'Ritm constant', say: 'Înapoi la ritmul constant. Umerii relaxați.' },
      { sec: m(4), res: 1, spm: [14, 20], name: 'Revenire după efort', say: 'Revenire după efort. Ai lucrat foarte bine.' },
    ],
  },
  {
    id: 'forta', type: 'row', level: 'Avansat',
    title: 'Forță ușoară',
    desc: 'Trageri mai rare și mai grele, pentru picioare și spate. Abia după câteva săptămâni de antrenament.',
    steps: [
      { sec: m(5), res: 2, spm: [16, 20], name: 'Încălzire', say: 'Încălzire. Vâslește ușor.' },
      ...[1, 2, 3, 4].flatMap(i => [
        { sec: 60, res: 5, spm: [14, 18], name: `Forță ${i} din 4`, say: i === 1 ? 'Rezistență mai mare. Trageri rare și puternice, din picioare. Spatele drept. Expiră când tragi, nu-ți ține respirația.' : `Forță, repriza ${i}. Rar și puternic. Nu-ți ține respirația.` },
        { sec: 90, res: 2, spm: [16, 20], name: 'Odihnă activă', say: 'Odihnă activă. Ușor.' },
      ]),
      { sec: m(4), res: 1, spm: [14, 20], name: 'Revenire după efort', say: 'Revenire după efort. Încetinește și respiră adânc.' },
    ],
  },
  {
    id: 'mobilitate', type: 'ex', level: 'Fără aparat',
    title: 'Mobilitate și echilibru',
    desc: 'Exerciții lângă un scaun stabil, fără rotile, sprijinit de perete. Nu e nevoie de aparat.',
    steps: [
      { sec: 60, name: 'Mers pe loc', say: 'Pune lângă tine un scaun stabil, fără rotile, sprijinit de perete. Mergi pe loc, ridicând ușor genunchii. Ține-te de spătar dacă ai nevoie.' },
      { sec: 40, name: 'Rotiri de umeri', say: 'Rotește umerii înapoi, încet și larg.' },
      { sec: 45, name: 'Ridicări de pe scaun', say: 'Stai pe scaun, cu tălpile pe podea. Ridică-te, apoi așază-te încet. Dacă e greu, ajută-te cu mâinile.' },
      { sec: 20, name: 'Pauză', say: 'Pauză. Respiră.' },
      { sec: 40, name: 'Flotări la perete', say: 'Sprijină palmele de perete, la nivelul umerilor. Îndoaie coatele și apropie pieptul de perete, apoi împinge înapoi.' },
      { sec: 40, name: 'Echilibru: piciorul stâng', say: 'Ține-te cu o mână de spătarul scaunului. Ridică puțin piciorul drept și stai pe stângul câteva secunde, apoi pune-l jos. Repetă.' },
      { sec: 40, name: 'Echilibru: piciorul drept', say: 'Acum invers. Ține-te de scaun, ridică puțin piciorul stâng câteva secunde, apoi pune-l jos. Repetă.' },
      { sec: 40, name: 'Ridicări pe vârfuri', say: 'Ține-te de scaun. Ridică-te pe vârfuri, apoi coboară încet.' },
      { sec: 20, name: 'Pauză', say: 'Pauză. Respiră.' },
      { sec: 45, name: 'Ridicări de pe scaun', say: 'Încă o dată ridicări de pe scaun. Încet și controlat. Folosește mâinile dacă ai nevoie.' },
      { sec: 30, name: 'Întinderea gambei stângi', say: 'Mâinile pe perete. Piciorul stâng în spate, cu călcâiul pe podea. Simți o întindere ușoară în gambă.' },
      { sec: 30, name: 'Întinderea gambei drepte', say: 'Acum piciorul drept în spate, cu călcâiul pe podea.' },
      { sec: 40, name: 'Deschiderea pieptului', say: 'Prinde mâinile la spate și deschide ușor pieptul. Fără durere.' },
      { sec: 40, name: 'Respirație', say: 'Inspiră adânc pe nas, expiră încet pe gură. Relaxează-te.' },
    ],
  },
];

// 8 weeks, 3 sessions a week with a rest day between them. Builds from technique to longer and harder rowing;
// mobility once or twice a week. A session felt as "Greu" (or a heart-rate stop) is repeated, not skipped.
const PLAN = [
  ['tehnica', 'mobilitate', 'tehnica'],
  ['tehnica', 'usor15', 'mobilitate'],
  ['usor15', 'mobilitate', 'usor15'],
  ['usor15', 'intervale', 'mobilitate'],
  ['intervale', 'usor15', 'mobilitate'],
  ['intervale', 'anduranta', 'mobilitate'],
  ['anduranta', 'intervale', 'mobilitate'],
  ['anduranta', 'forta', 'intervale'],
];
const PLAN_STEPS = PLAN.flat();
// After the 8 weeks, weeks 6-8 repeat ("menținere").
function planSession(idx) {
  const n = PLAN_STEPS.length, i = idx < n ? idx : n - 9 + ((idx - n) % 9);
  return { idx, i, week: Math.floor(i / 3) + 1, day: (i % 3) + 1, done: idx >= n, workout: WORKOUTS.find(w => w.id === PLAN_STEPS[i]) };
}

const LESSON = [
  { title: 'Așezarea', anim: 'catch', say: 'Așază-te pe scaunul aparatului. Pune picioarele pe pedale și strânge cureaua peste partea cea mai lată a labei piciorului. Prinde mânerul cu ambele mâini, palmele în jos, fără să-l strângi tare.' },
  { title: 'Poziția de start', anim: 'catch', say: 'Aceasta este poziția de start. Genunchii îndoiți, gambele aproape verticale. Brațele întinse, spatele drept, aplecat puțin înainte din șolduri. Umerii jos, relaxați.' },
  { title: 'Împinge cu picioarele', anim: 'legs', say: 'Tragerea începe cu picioarele. Împinge în pedale, ca și cum te-ai ridica în picioare. Brațele rămân întinse.' },
  { title: 'Corpul, apoi brațele', anim: 'drive', say: 'Când picioarele sunt aproape întinse, lasă-te puțin pe spate, doar puțin, apoi trage mânerul spre partea de jos a pieptului. Coatele merg pe lângă corp.' },
  { title: 'Întoarcerea', anim: 'recovery', say: 'Te întorci în ordine inversă. Întâi întinzi brațele, apoi apleci ușor corpul înainte. Abia după ce mânerul a trecut de genunchi, îndoi genunchii și aluneci încet spre pedale.' },
  { title: 'Ritmul', anim: 'full', say: 'Tragerea e hotărâtă, întoarcerea e lentă, cam de două ori mai lungă. Numără: unu la tragere, doi, trei la întoarcere. La început, șaisprezece până la douăzeci de trageri pe minut sunt perfecte.' },
  { title: 'Atenție', anim: 'full', say: 'Ține spatele drept și umerii relaxați. Nu trage cu brațele la început. Expiră când tragi, nu-ți ține respirația. Dacă simți durere, amețeală sau lipsă de aer, oprește-te imediat.' },
];
