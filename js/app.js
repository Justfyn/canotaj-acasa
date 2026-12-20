// UI glue: screens, people, connection, workout screen, history, settings.
'use strict';

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('canotaj.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('canotaj.' + k, JSON.stringify(v)); return true; } catch (e) { console.warn('storage', e); return false; } },
};
const hrFromAge = age => Math.round((220 - age) * 0.7);

// App settings are shared; each person has an age, a heart-rate limit and a history.
const settings = Object.assign({ voice: true, demo: false, safetyOk: false, bigText: false }, store.get('settings', {}));
const saveSettings = () => store.set('settings', settings);
// Plan fields: planIdx = next session in PLAN_STEPS, resAdjust = -2..+2 from "Cum a fost?", lastPlanAt = day of the last plan session.
const newPerson = (name, age) => ({ id: newId(), name, age, hrLimit: hrFromAge(age), hrCustom: false, planIdx: 0, resAdjust: 0, lastPlanAt: null });
let people = store.get('people', []).map(p => Object.assign({ planIdx: 0, resAdjust: 0, lastPlanAt: null }, p));
let personId = store.get('person', people[0] ? people[0].id : null);
const person = () => people.find(p => p.id === personId) || people[0];
const savePeople = () => { store.set('people', people); store.set('person', personId); };
let idSeq = 0;
function newId() { return 'p' + Date.now().toString(36) + (idSeq++); }
const todayStr = () => new Date().toDateString();
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
const FEEL = { usor: 'ușor', potrivit: 'potrivit', greu: 'greu' };

let rower = null;          // DomyosRower or SimRower
let run = null;            // WorkoutRun
let selected = null;       // workout definition
let wakeLock = null;

// ---------- navigation (Android back button = previous screen) ----------
function render(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  window.scrollTo(0, 0);
  if (id !== 'lesson') figure.stop();
  if (id === 'home') renderHome();
  if (id === 'workouts') renderWorkouts();
  if (id === 'history') renderHistory();
  if (id === 'settings') renderSettings();
  if (id === 'setup') renderSetup();
  if (id === 'plan') renderPlan();
  if (id === 'lesson') showLesson(lessonIdx);
}
const depth = () => (history.state && history.state.depth) || 0;
function go(id, replace = false) {
  const st = { screen: id, depth: replace ? depth() : depth() + 1 };
  if (replace) history.replaceState(st, ''); else history.pushState(st, '');
  render(id);
}
function goBack(fallback) { if (depth() > 0) history.back(); else go(fallback, true); }
function goHome() { if (depth() > 0) history.go(-depth()); else go('home', true); }

window.addEventListener('popstate', e => {
  if (run) {                                   // never leave a running workout by accident
    history.pushState({ screen: 'run', depth: depth() + 1 }, '');
    if (stopOpen()) cancelStop(); else askStop();
    return;
  }
  const id = (e.state && e.state.screen) || 'home';
  render(['run', 'done', 'safety', 'setup'].includes(id) || !$(id) ? 'home' : id);
});
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => { Speaker.stop(); go(b.dataset.go); }));
document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => { Speaker.stop(); goBack(b.dataset.back); }));
$('btnHome').addEventListener('click', goHome);

// ---------- first launch ----------
$('safetyOk').addEventListener('click', () => {
  settings.safetyOk = true; saveSettings();
  go(people.length ? 'home' : 'setup', true);
});
function renderSetup() { voiceHint($('setupVoiceHint')); }
$('setupVoice').addEventListener('click', () => { Speaker.say('Bună! Eu sunt antrenorul tău. Spatele drept și umerii relaxați.', true); setTimeout(() => voiceHint($('setupVoiceHint')), 1500); });
$('setupOk').addEventListener('click', () => {
  const read = (n, a) => ({ name: $(n).value.trim(), age: parseInt($(a).value, 10) });
  const p1 = read('s1Name', 's1Age'), p2 = read('s2Name', 's2Age');
  const ageOk = a => a >= 30 && a <= 99;
  if (!p1.name) { $('setupWarn').textContent = 'Scrie numele.'; return; }
  if (!ageOk(p1.age)) { $('setupWarn').textContent = 'Scrie vârsta (un număr între 30 și 99).'; return; }
  if (p2.name && !ageOk(p2.age)) { $('setupWarn').textContent = `Scrie și vârsta pentru ${p2.name}.`; return; }
  people = [p1, ...(p2.name ? [p2] : [])].map(p => newPerson(p.name, p.age));
  personId = people[0].id; savePeople();
  go('home', true);
});

// ---------- home ----------
function renderHome() {
  const box = $('people'); box.innerHTML = '';
  if (people.length > 1) {
    for (const p of people) {
      const b = document.createElement('button');
      b.className = 'pbtn'; b.textContent = p.name || 'Fără nume';
      b.setAttribute('aria-pressed', String(p.id === person().id));
      b.addEventListener('click', () => { personId = p.id; savePeople(); renderHome(); Speaker.say(`Bună, ${p.name}!`, true); });
      box.appendChild(b);
    }
  } else if (person()) {
    const h = document.createElement('p'); h.className = 'hello'; h.textContent = `Bună, ${person().name}!`; box.appendChild(h);
  }
  renderStatus();
  renderToday();
  $('voiceBanner').hidden = !Speaker.missingRomanian();
}

// "Antrenamentul de azi": the next session of this person's plan.
function renderToday() {
  const p = person(); if (!p) return;
  const s = planSession(p.planIdx), today = p.lastPlanAt === todayStr();
  const yesterday = p.lastPlanAt === new Date(Date.now() - 864e5).toDateString();   // the plan keeps a rest day between sessions
  const rested = today || yesterday;
  const firstTime = p.planIdx === 0 && !store.get('history.' + p.id, []).length;
  $('todayTitle').textContent = `${rested ? 'Următorul' : 'Antrenamentul de azi'}: ${s.workout.title}`;
  $('todayInfo').textContent = today ? 'Azi ai lucrat deja. Următorul antrenament: poimâine.'
    : yesterday ? 'Ieri ai lucrat, azi e zi de pauză. Dacă vrei, fă „Mobilitate și echilibru”.'
    : firstTime ? 'Săptămâna 1 din 8. Înainte, uită-te la „Învață tehnica”.'
    : s.done ? 'Planul e terminat ✓ · menținere'
    : `Săptămâna ${s.week} din 8 · antrenamentul ${s.day} din 3`;
  $('btnToday').classList.toggle('primary', !rested);
  $('btnToday').classList.toggle('rested', rested);
}
$('btnToday').addEventListener('click', () => { const s = planSession(person().planIdx); openDetail(s.workout, s.idx); });

function renderPlan() {
  const p = person(), cur = planSession(p.planIdx);
  $('planTitle').textContent = (people.length > 1 ? `Planul · ${p.name}` : 'Planul de 8 săptămâni') + (cur.done ? ' ✓' : '');
  $('planLevel').textContent = p.resAdjust
    ? `Rezistența e ajustată pentru tine cu ${signed(p.resAdjust)}, după cum ți s-au părut antrenamentele.`
    : 'Rezistența e cea din plan. Se ajustează după ce răspunzi la „Cum a fost?”.';
  const list = $('planList'); list.innerHTML = '';
  PLAN.forEach((week, wi) => {
    const box = document.createElement('div'); box.className = 'week';
    box.innerHTML = '<h3></h3><ol></ol>';
    box.querySelector('h3').textContent = `Săptămâna ${wi + 1}`;
    week.forEach((id, di) => {
      const i = wi * 3 + di, w = WORKOUTS.find(x => x.id === id), li = document.createElement('li');
      const next = i === cur.i, done = cur.done || i < p.planIdx;
      li.className = next ? 'next' : done ? 'done' : '';
      li.textContent = `${next ? '→' : done ? '✓' : '○'} ${w.title} · ${ro(totalMin(w), 'minut', 'minute')}${next ? ' (următorul)' : ''}`;
      box.querySelector('ol').appendChild(li);
    });
    list.appendChild(box);
  });
}
let resetArmedAt = 0;
$('planReset').addEventListener('click', () => {
  const b = $('planReset');
  if (Date.now() - resetArmedAt > 5000) {          // first tap only arms it
    resetArmedAt = Date.now(); b.textContent = 'Apasă din nou ca să reiei planul';
    setTimeout(() => { if (Date.now() - resetArmedAt >= 5000) b.textContent = 'Reia planul de la început'; }, 5100);
    return;
  }
  resetArmedAt = 0; b.textContent = 'Reia planul de la început';
  const p = person(); p.planIdx = 0; p.resAdjust = 0; p.lastPlanAt = null; savePeople(); renderPlan();
});

// ---------- connection ----------
function renderStatus() {
  const el = $('status'), state = rower ? rower.state : 'disconnected';
  if (settings.demo) { el.className = 'status demo'; el.textContent = 'Mod demonstrație (fără aparat)'; }
  else if (rower && rower.connected) { el.className = 'status on'; el.textContent = 'Aparat: conectat ✓'; }
  else if (state === 'reconnecting') { el.className = 'status off'; el.textContent = 'Aparat: se reconectează…'; }
  else { el.className = 'status off'; el.textContent = 'Aparat: neconectat'; }
  $('btnConnect').hidden = !!(settings.demo || (rower && rower.connected));
  if (!settings.demo && !DomyosRower.supported())
    $('connectHelp').textContent = 'Acest browser nu poate folosi Bluetooth. Deschide aplicația în Chrome pe Android.';
}

function attachRower(r) {
  if (rower && rower !== r) rower.disconnect();
  rower = r;
  r.addEventListener('data', e => { if (r === rower && run) run.onData(e.detail); });
  r.addEventListener('status', () => { if (r !== rower) return; renderStatus(); if (run) renderRun(run); });
}

function connectError(e) {
  const m = `${e && e.name}: ${e && e.message}`;
  window.lastConnectError = m;
  if (/adapter|Bluetooth is turned off|unavailable/i.test(m)) return 'Bluetooth-ul este oprit. Pornește-l din bara de sus a telefonului și încearcă din nou.';
  if (e && (e.name === 'SecurityError' || e.name === 'NotAllowedError'))
    return 'Chrome nu are voie să folosească Bluetooth. În setările telefonului, la Chrome, permite „Dispozitive din apropiere”, apoi încearcă din nou.';
  if (e && e.name === 'NotFoundError') return 'Aparatul nu a fost găsit sau nu a fost ales. Trage de mâner ca să pornească consola, apoi încearcă din nou.';
  return 'Nu m-am putut conecta. Trage de mâner ca să pornească consola, apoi încearcă din nou.';
}

let connecting = null;
function connect() {
  if (settings.demo) {
    if (!(rower instanceof SimRower)) attachRower(new SimRower());
    return rower.connect().then(() => { renderStatus(); return true; });
  }
  if (!DomyosRower.supported()) { renderStatus(); return Promise.resolve(false); }
  if (connecting) return connecting;
  $('connectHelp').textContent = ''; $('detailWarn').textContent = '';
  $('btnConnect').textContent = 'Se conectează…';
  connecting = (async () => {
    try {
      if (rower instanceof DomyosRower && rower.device && !rower.needPicker) {
        // Same rower as before: reconnect without the device list.
        if (await rower.reconnect()) return true;
        rower.needPicker = true;                 // next tap shows the device list again
        throw Object.assign(new Error('reconnect failed'), { name: 'NetworkError' });
      }
      const r = rower instanceof DomyosRower ? rower : new DomyosRower();
      attachRower(r);
      await r.connect();                          // shows Chrome's device list
      Speaker.say('Aparatul este conectat.');
      return true;
    } catch (e) {
      console.warn('connect failed', e);
      const msg = connectError(e);
      $('connectHelp').textContent = msg; $('detailWarn').textContent = msg;
      if (run) run.alert = { text: msg, at: run.elapsed };
      return false;
    } finally {
      $('btnConnect').textContent = 'Conectează aparatul';
      connecting = null; renderStatus(); if (run) renderRun(run);
    }
  })();
  return connecting;
}
$('btnConnect').addEventListener('click', connect);
$('btnReconnect').addEventListener('click', connect);

// ---------- workouts ----------
const totalMin = w => Math.round(w.steps.reduce((a, s) => a + s.sec, 0) / 60);

function renderWorkouts() {
  const list = $('workoutList'); list.innerHTML = '';
  for (const w of WORKOUTS) {
    const b = document.createElement('button'); b.className = 'wcard';
    b.innerHTML = '<h3></h3><div><span class="badge"></span><span class="meta"></span></div><p class="meta"></p>';
    b.querySelector('h3').textContent = w.title;
    b.querySelector('.badge').textContent = w.level;
    b.querySelector('span.meta').textContent = ro(totalMin(w), 'minut', 'minute');
    b.querySelector('p.meta').textContent = w.desc;
    b.addEventListener('click', () => openDetail(w));
    list.appendChild(b);
  }
}

let selectedPlan = null;   // plan session index when opened from "Antrenamentul de azi"
function openDetail(w, planIdx = null) {
  const p = person();
  if (planIdx === null && p && planSession(p.planIdx).workout.id === w.id) planIdx = p.planIdx;   // same as the plan's next one
  selected = w; selectedPlan = planIdx;
  const adj = w.type === 'row' ? person().resAdjust : 0;
  const ps = planIdx !== null ? planSession(planIdx) : null;
  $('detailTitle').textContent = w.title;
  $('detailDesc').textContent = (ps ? (ps.done ? 'Din plan (menținere). ' : `Din plan: săptămâna ${ps.week}, antrenamentul ${ps.day}. `) : '')
    + `${w.desc} Durata: ${ro(totalMin(w), 'minut', 'minute')}.`
    + (adj ? ` Rezistența e ajustată pentru tine (${signed(adj)}).` : '');
  const ol = $('detailSteps'); ol.innerHTML = '';
  for (const s of w.steps) {
    const li = document.createElement('li');
    const dur = s.sec >= 60 && s.sec % 60 === 0 ? `${s.sec / 60} min` : `${s.sec} s`;
    const a = EASY_STEP.test(s.name) ? Math.min(0, adj) : adj;   // warm-up, cool-down, rest never made harder
    li.textContent = w.type === 'row' ? `${s.name} – ${dur}, rezistență ${Math.max(1, s.res + a)}` : `${s.name} – ${dur}`;
    ol.appendChild(li);
  }
  const needRower = w.type === 'row' && !(rower && rower.connected) && !settings.demo;
  $('detailWarn').textContent = needRower ? 'Aparatul nu este conectat. Apasă „Începe” și alege aparatul din listă.' : '';
  go('detail');
}

let startPending = false;
$('btnStart').addEventListener('click', async () => {
  const w = selected; if (!w || run || startPending) return;
  startPending = true; $('btnStart').disabled = true;
  try {
    if (w.type === 'row' && !(rower && rower.connected)) { if (!(await connect())) return; }
    if (!run) startRun(w);
  } finally { startPending = false; $('btnStart').disabled = false; }
});

async function lockScreen() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } } catch (e) { /* not available */ }
}

async function startRun(w) {
  const p = person();
  run = new WorkoutRun(w, { rower: w.type === 'row' ? rower : null, settings: { hrLimit: p.hrLimit, resAdjust: w.type === 'row' ? p.resAdjust : 0 }, onUpdate: renderRun, onFinish: finishRun });
  run.personId = p.id; run.planIdx = selectedPlan;
  $('runTitle').textContent = people.length > 1 ? `${w.title} · ${p.name}` : w.title;
  $('runSide').hidden = w.type !== 'row';
  $('runSay').textContent = '';
  $('runSay').className = w.type === 'row' ? 'say' : 'say ex-text';
  go('run');
  renderRun(run);
  lockScreen();
  if (rower instanceof SimRower) rower.paused = false;
  await run.start();
}

function renderRun(r) {
  if (!r || r !== run) return;
  const now = Date.now(), s = r.step;
  $('runStep').textContent = s ? (r.paused ? `${s.name} · pauză` : s.name) : 'Pregătesc aparatul…';
  $('runRemaining').textContent = fmtTime(s ? r.stepRemaining : 0);
  $('runProgress').style.width = `${Math.min(100, r.elapsed / r.total * 100)}%`;
  $('runTotal').textContent = s ? `Pasul ${r.stepIdx + 1} din ${r.def.steps.length} · au trecut ${fmtTime(r.elapsed)} din ${fmtTime(r.total)}` : '';
  $('btnPause').textContent = r.paused ? 'Continuă' : 'Pauză';
  const a = r.alert, showAlert = !!a && ((r.paused && r.pauseReason !== 'user') || r.elapsed - a.at < 20);
  $('runAlert').hidden = !showAlert; $('run').classList.toggle('alerting', showAlert);
  if (showAlert && $('runAlert').textContent !== a.text) $('runAlert').textContent = a.text;
  $('runSay').hidden = showAlert;   // the alert matters more; the coach also says it aloud
  $('btnReconnect').hidden = !(r.isRow && !settings.demo && (r.pauseReason === 'link' || (rower && rower.state === 'failed')));
  $('btnReconnect').textContent = connecting ? 'Se conectează…' : 'Reconectează';
  if (r.isRow) {
    const hr = r.hr(now), d = r.fresh(now);
    $('vHr').textContent = hr || '–';
    $('lHr').textContent = hr ? 'puls' : (r.noHr(now) ? 'fără semnal' : 'caut semnalul');
    $('tileHr').classList.toggle('hot', hr > r.limit);
    $('vSpm').textContent = d && d.spm ? d.spm : '–';
    $('vRes').textContent = r.targetRes || '–';
    $('lRes').textContent = r.resState === 'pending' ? 'rezistență · se setează'
      : r.resState === 'failed' ? 'rezistență · neconfirmată'
      : r.limitedBy === 'hr' ? 'rezistență · redusă'
      : r.limitedBy === 'nohr' ? 'rezistență · max.\u00a04' : 'rezistență';
    $('tileRes').classList.toggle('warn-tile', r.resState === 'failed');
    // A label that wraps (e.g. "rezistență · max. 4" on a narrow phone) gets a smaller number so both fit the tile.
    const lab = $('lRes'); $('tileRes').classList.toggle('two', lab.offsetHeight > parseFloat(getComputedStyle(lab).fontSize) * 1.6);
    $('vDist').textContent = Math.round(r.distance);
  }
}

// History is saved per person. Demo runs and runs under a minute are not saved.
function saveRun(r) {
  if (r.saved || settings.demo) return;
  const sum = r.summary(); if (sum.seconds < 60) return;
  r.saved = true; r.savedDate = sum.date;
  const key = 'history.' + r.personId, h = store.get(key, []);
  h.unshift(sum); store.set(key, h.slice(0, 500));
}

// Plan: a session counts when finished (or 80% done). A heart-rate stop lowers the level and repeats it.
let lastDone = null;
function finishRun(r, completed) {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  closeStop();
  saveRun(r); store.set('draft', null);
  run = null;
  const p = people.find(x => x.id === r.personId);
  const sec = Math.round(r.elapsed), counts = completed || r.elapsed >= 0.8 * r.total;
  const isPlan = r.planIdx !== null && r.planIdx !== undefined && !!p && r.planIdx === p.planIdx;
  let planAdvanced = false;
  if (!settings.demo && p) {
    if (r.hrPauses && r.isRow) p.resAdjust = Math.max(-2, p.resAdjust - 1);
    if (isPlan && counts && !r.hrPauses) { p.planIdx++; planAdvanced = true; }
    if (isPlan && (counts || r.hrPauses)) p.lastPlanAt = todayStr();
    savePeople();
  }
  const dur = sec < 60 ? ro(sec, 'secundă', 'secunde') : ro(Math.round(sec / 60), 'minut', 'minute');
  const parts = [`${completed ? 'Ai terminat' : 'Ai oprit'} „${r.def.title}” după ${dur}.`];
  if (r.isRow) {
    const sum = r.summary();
    if (sum.meters) parts.push(`Distanță: ${ro(sum.meters, 'metru', 'metri')}.`);
    if (sum.avgHr) parts.push(`Puls mediu: ${sum.avgHr}, maxim: ${sum.maxHr}.`);
  }
  if (r.hrPauses) parts.push(`Pulsul a trecut de limită, așa că data viitoare pun rezistența mai mică${isPlan ? ' și repetăm antrenamentul' : ''}.`);
  if (settings.demo) parts.push('Mod demonstrație: antrenamentul nu s-a salvat.');
  else if (sec < 60) parts.push('Antrenamentele mai scurte de un minut nu se salvează în istoric.');
  $('doneText').textContent = parts.join(' ');
  if (planAdvanced) {   // separate, so "Greu" can take it back
    const next = planSession(p.planIdx), s = document.createElement('span');
    s.id = 'doneNext';
    s.textContent = ' ' + (p.planIdx === PLAN_STEPS.length ? 'Ai terminat planul de 8 săptămâni! De acum repetăm ultimele trei săptămâni.'
      : `Următorul din plan: „${next.workout.title}”, poimâine.`);
    $('doneText').appendChild(s);
  }
  const askFeel = sec >= 60 && !r.hrPauses;
  lastDone = { personId: r.personId, isRow: r.isRow, counts, planAdvanced, planIdx: r.planIdx, date: r.savedDate, answered: false };
  $('feelCard').hidden = !askFeel; $('feelBtns').hidden = false; $('feelReply').hidden = true;
  go('done', true);
  if (askFeel) Speaker.say('Cum a fost? Ușor, potrivit sau greu?');
}

// "Cum a fost?": changes the person's resistance level (-2..+2); "Greu" also repeats a plan session.
function giveFeedback(feel) {
  const c = lastDone; if (!c || c.answered) return;
  c.answered = true;
  const p = people.find(x => x.id === c.personId), adj = p ? p.resAdjust : 0;
  let msg;
  if (feel === 'usor') msg = !c.isRow ? 'Bine! Mergem mai departe.'
    : !c.counts ? 'Bine. Rezistența rămâne la fel până termini un antrenament întreg.'
    : adj >= 2 ? 'Bine! Rezistența e deja la cea mai mare ajustare; poți încerca un antrenament mai lung.'
    : 'Bine! Data viitoare pun rezistența puțin mai mare.';
  else if (feel === 'potrivit') msg = c.planAdvanced ? 'Perfect. Continuăm planul.' : 'Perfect.';
  else msg = c.isRow
    ? `Am înțeles. Data viitoare pun rezistența mai mică${c.planAdvanced ? ' și repetăm antrenamentul' : ''}.`
    : `Am înțeles.${c.planAdvanced ? ' Data viitoare îl repetăm.' : ''} Fă exercițiile mai încet și ține-te de scaun.`;
  if (settings.demo) msg += ' (Mod demonstrație: nu se salvează.)';
  else if (p) {
    if (c.isRow && feel === 'usor' && c.counts) p.resAdjust = Math.min(2, adj + 1);
    if (c.isRow && feel === 'greu') p.resAdjust = Math.max(-2, adj - 1);
    if (feel === 'greu' && c.planAdvanced) { p.planIdx = c.planIdx; const n = $('doneNext'); if (n) n.remove(); }
    savePeople();
    if (c.date) {
      const key = 'history.' + p.id, h = store.get(key, []), e = h.find(x => x.date === c.date);
      if (e) { e.feel = feel; store.set(key, h); }
    }
  }
  $('feelBtns').hidden = true; $('feelReply').hidden = false; $('feelReply').textContent = msg;
  Speaker.say(msg, true);
}
document.querySelectorAll('[data-feel]').forEach(b => b.addEventListener('click', () => giveFeedback(b.dataset.feel)));

$('btnPause').addEventListener('click', () => {
  if (!run) return;
  if (run.paused) { if (run.resume() && rower instanceof SimRower) rower.paused = false; }
  else { run.pause('user'); if (rower instanceof SimRower) rower.paused = true; }
});

// Stop: one tap lowers the resistance at once and holds the workout, then asks.
const stopOpen = () => !$('stopDlg').hidden;
function askStop() {
  if (!run || stopOpen()) return;
  run.requestStop();
  Speaker.stop();
  $('stopDlg').hidden = false; $('stopNo').focus();
}
function closeStop() { $('stopDlg').hidden = true; }
function cancelStop() { closeStop(); if (run) run.cancelStop(); }
$('btnStop').addEventListener('click', askStop);
$('stopNo').addEventListener('click', cancelStop);
$('stopYes').addEventListener('click', () => { closeStop(); if (run) { Speaker.say('Antrenament oprit.', true); run.stop(false); } });

$('resDown').addEventListener('click', () => run && run.nudge(-1));
$('resUp').addEventListener('click', () => run && run.nudge(1));

// Screen off or app closed during a workout: keep what was done.
document.addEventListener('visibilitychange', () => {
  if (!run) return;
  if (document.visibilityState === 'visible') { lockScreen(); store.set('draft', null); }
  else if (!settings.demo) store.set('draft', { personId: run.personId, sum: run.summary() });
});
window.addEventListener('pagehide', () => {
  if (!run) return;
  saveRun(run); store.set('draft', null);
  if (run.isRow && rower) rower.resend(1);   // always sent: the app is closing
});
function restoreDraft() {
  const dr = store.get('draft', null);
  if (dr && dr.sum && dr.sum.seconds >= 60) {
    const key = 'history.' + dr.personId, h = store.get(key, []);
    h.unshift(dr.sum); store.set(key, h.slice(0, 500));
  }
  store.set('draft', null);
}

// Show what the coach says.
const _say = Speaker.say.bind(Speaker);
Speaker.say = (text, interrupt) => { if (text && run) $('runSay').textContent = text; _say(text, interrupt); };

// ---------- lesson ----------
const figure = new RowerFigure($('figure'));
figure.onPhase = label => { $('phase').textContent = label; };
let lessonIdx = 0;
function showLesson(i) {
  lessonIdx = Math.max(0, Math.min(LESSON.length - 1, i));
  const st = LESSON[lessonIdx];
  $('lessonTitle').textContent = `${lessonIdx + 1}. ${st.title}`;
  $('lessonText').textContent = st.say;
  $('lessonDots').innerHTML = LESSON.map((_, k) => `<span class="${k === lessonIdx ? 'on' : ''}"></span>`).join('');
  $('lessonPrev').disabled = lessonIdx === 0;
  $('lessonNext').textContent = lessonIdx === LESSON.length - 1 ? 'Exersează ›' : 'Următorul ›';
  figure.play(st.anim);
  Speaker.say(st.say, true);
}
$('lessonPrev').addEventListener('click', () => showLesson(lessonIdx - 1));
$('lessonRepeat').addEventListener('click', () => showLesson(lessonIdx));
$('lessonNext').addEventListener('click', () => {
  if (lessonIdx === LESSON.length - 1) { Speaker.stop(); openDetail(WORKOUTS.find(w => w.id === 'tehnica')); }
  else showLesson(lessonIdx + 1);
});

// ---------- history ----------
function renderHistory() {
  const p = person();
  $('historyTitle').textContent = people.length > 1 ? `Istoric · ${p.name}` : 'Istoric';
  const h = store.get('history.' + p.id, []);
  const weekAgo = Date.now() - 7 * 864e5;
  const week = h.filter(x => new Date(x.date).getTime() > weekAgo);
  const wMin = Math.round(week.reduce((a, x) => a + x.seconds, 0) / 60);
  const wM = week.reduce((a, x) => a + (x.meters || 0), 0);
  $('historySummary').textContent = h.length
    ? `Ultimele 7 zile: ${ro(week.length, 'antrenament', 'antrenamente')}, ${ro(wMin, 'minut', 'minute')}${wM ? `, ${ro(wM, 'metru', 'metri')}` : ''}.`
    : 'Încă nu există antrenamente. Primul e cel mai important!';
  const list = $('historyList'); list.innerHTML = '';
  for (const x of h.slice(0, 60)) {
    const d = new Date(x.date);
    const card = document.createElement('div'); card.className = 'hcard';
    const extra = [x.meters ? `${x.meters} m` : '', x.avgHr ? `puls mediu ${x.avgHr}` : '', x.feel ? FEEL[x.feel] : ''].filter(Boolean).join(' · ');
    card.innerHTML = '<h3></h3><div class="meta"></div>';
    card.querySelector('h3').textContent = x.title;
    card.querySelector('.meta').textContent =
      `${d.toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' })} · ${Math.round(x.seconds / 60)} min${extra ? ' · ' + extra : ''}`;
    list.appendChild(card);
  }
}

// ---------- settings ----------
function voiceHint(el) {
  el.textContent = !Speaker.supported() ? 'Acest browser nu poate vorbi. Folosește Chrome.'
    : Speaker.missingRomanian() ? 'Nu am găsit vocea în limba română. Pe Android: deschide Setări, caută „Transformare text în vorbire”, alege motorul Google și instalează limba română. Apoi pornește din nou aplicația.'
    : '';
}
function renderSettings() {
  const p = person();
  $('personTitle').textContent = people.length > 1 ? `Persoana: ${p.name}` : 'Datele tale';
  $('setName').value = p.name;
  $('setAge').value = p.age;
  $('setHr').value = p.hrLimit;
  const max = 220 - p.age, calc = hrFromAge(p.age);
  $('hrHint').textContent = p.hrCustom
    ? `Limită stabilită de tine (calculat din vârstă: ${calc}). Antrenorul scade rezistența peste ${p.hrLimit} și oprește antrenamentul la ${p.hrLimit + 10}.`
    : `Puls maxim estimat: ${max}. Limita calculată: ${calc} (70%). Dacă iei medicamente pentru inimă sau tensiune, cere-i medicului limita și scrie-o aici.`;
  $('hrReset').hidden = !p.hrCustom;
  $('addPerson').hidden = people.length >= 4;
  $('setVoice').checked = settings.voice;
  $('setBig').checked = settings.bigText;
  $('setDemo').checked = settings.demo;
  voiceHint($('voiceHint'));
}
$('setName').addEventListener('change', e => { const v = e.target.value.trim(); if (v) { person().name = v; savePeople(); } renderSettings(); });
$('setAge').addEventListener('change', e => {
  const a = parseInt(e.target.value, 10), p = person();
  if (a >= 30 && a <= 99) { p.age = a; if (!p.hrCustom) p.hrLimit = hrFromAge(a); savePeople(); }
  renderSettings();
});
$('setHr').addEventListener('change', e => {
  const v = parseInt(e.target.value, 10), p = person();
  if (v >= 80 && v <= 180) { p.hrLimit = v; p.hrCustom = v !== hrFromAge(p.age); savePeople(); }
  renderSettings();
});
$('hrReset').addEventListener('click', () => { const p = person(); p.hrLimit = hrFromAge(p.age); p.hrCustom = false; savePeople(); renderSettings(); });
$('addPerson').addEventListener('click', () => {
  const p = newPerson(`Persoana ${people.length + 1}`, 62);
  people.push(p); personId = p.id; savePeople(); renderSettings();
  $('setName').focus(); $('setName').select();
});
$('setVoice').addEventListener('change', e => { settings.voice = e.target.checked; Speaker.enabled = settings.voice; saveSettings(); });
$('voiceTest').addEventListener('click', () => { Speaker.say('Bună! Eu sunt antrenorul tău. Spatele drept și umerii relaxați.', true); setTimeout(() => voiceHint($('voiceHint')), 1500); });
$('setBig').addEventListener('change', e => { settings.bigText = e.target.checked; saveSettings(); applyBigText(); });
$('setDemo').addEventListener('change', async e => {
  settings.demo = e.target.checked; saveSettings();
  if (rower) { rower.disconnect(); rower = null; }
  if (settings.demo) await connect();
  renderStatus();
});
const applyBigText = () => document.documentElement.classList.toggle('big', !!settings.bigText);

// ---------- start ----------
Speaker.init();
Speaker.enabled = settings.voice;
Speaker.onChange = () => { if ($('home').classList.contains('active')) $('voiceBanner').hidden = !Speaker.missingRomanian(); };
applyBigText();
restoreDraft();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
const first = !settings.safetyOk ? 'safety' : (people.length ? 'home' : 'setup');
history.replaceState({ screen: first, depth: 0 }, '');
render(first);
if (settings.demo) connect();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
