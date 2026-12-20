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
let people = store.get('people', []);
let personId = store.get('person', people[0] ? people[0].id : null);
const person = () => people.find(p => p.id === personId) || people[0];
const savePeople = () => { store.set('people', people); store.set('person', personId); };
const newId = () => 'p' + Date.now().toString(36);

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
  people = [p1, ...(p2.name ? [p2] : [])].map((p, i) => ({ id: newId() + i, name: p.name, age: p.age, hrLimit: hrFromAge(p.age), hrCustom: false }));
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
  $('voiceBanner').hidden = !Speaker.missingRomanian();
}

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

function openDetail(w) {
  selected = w;
  $('detailTitle').textContent = w.title;
  $('detailDesc').textContent = `${w.desc} Durata: ${ro(totalMin(w), 'minut', 'minute')}.`;
  const ol = $('detailSteps'); ol.innerHTML = '';
  for (const s of w.steps) {
    const li = document.createElement('li');
    const dur = s.sec >= 60 && s.sec % 60 === 0 ? `${s.sec / 60} min` : `${s.sec} s`;
    li.textContent = w.type === 'row' ? `${s.name} – ${dur}, rezistență ${s.res}` : `${s.name} – ${dur}`;
    ol.appendChild(li);
  }
  const needRower = w.type === 'row' && !(rower && rower.connected) && !settings.demo;
  $('detailWarn').textContent = needRower ? 'Aparatul nu este conectat. Apasă „Începe” și alege aparatul din listă.' : '';
  go('detail');
}

$('btnStart').addEventListener('click', async () => {
  const w = selected; if (!w || run) return;
  if (w.type === 'row' && !(rower && rower.connected)) { if (!(await connect())) return; }
  startRun(w);
});

async function lockScreen() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } } catch (e) { /* not available */ }
}

async function startRun(w) {
  const p = person();
  run = new WorkoutRun(w, { rower: w.type === 'row' ? rower : null, settings: { hrLimit: p.hrLimit }, onUpdate: renderRun, onFinish: finishRun });
  run.personId = p.id;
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
  $('runAlert').hidden = !showAlert;
  if (showAlert && $('runAlert').textContent !== a.text) $('runAlert').textContent = a.text;
  $('runSay').hidden = showAlert && $('runSay').textContent === a.text;   // don't show the same words twice
  $('btnReconnect').hidden = !(r.isRow && !settings.demo && (r.pauseReason === 'link' || (rower && rower.state === 'failed')));
  $('btnReconnect').textContent = connecting ? 'Se conectează…' : 'Reconectează';
  if (r.isRow) {
    const hr = r.hr(now), d = r.fresh(now);
    $('vHr').textContent = hr || '–';
    $('lHr').textContent = hr ? 'puls' : (r.hrMissing(now) ? 'fără puls' : 'caut pulsul');
    $('tileHr').classList.toggle('hot', hr > r.limit);
    $('vSpm').textContent = d && d.spm ? d.spm : '–';
    $('vRes').textContent = r.targetRes || '–';
    $('lRes').textContent = r.resState === 'pending' ? 'rezistență · se setează'
      : r.resState === 'failed' ? 'rezistență · neconfirmată'
      : r.limitedBy === 'hr' ? 'rezistență · scăzută (puls)'
      : r.limitedBy === 'nohr' ? 'rezistență · max. 4 fără puls' : 'rezistență';
    $('tileRes').classList.toggle('warn-tile', r.resState === 'failed');
    $('vDist').textContent = Math.round(r.distance);
  }
}

// History is saved per person. Demo runs and runs under a minute are not saved.
function saveRun(r) {
  if (r.saved || settings.demo) return;
  const sum = r.summary(); if (sum.seconds < 60) return;
  r.saved = true;
  const key = 'history.' + r.personId, h = store.get(key, []);
  h.unshift(sum); store.set(key, h.slice(0, 500));
}

function finishRun(r, completed) {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  closeStop();
  saveRun(r); store.set('draft', null);
  run = null;
  const sec = Math.round(r.elapsed);
  const dur = sec < 60 ? ro(sec, 'secundă', 'secunde') : ro(Math.round(sec / 60), 'minut', 'minute');
  const parts = [`${completed ? 'Ai terminat' : 'Ai oprit'} „${r.def.title}” după ${dur}.`];
  if (r.isRow) {
    const sum = r.summary();
    if (sum.meters) parts.push(`Distanță: ${ro(sum.meters, 'metru', 'metri')}.`);
    if (sum.avgHr) parts.push(`Puls mediu: ${sum.avgHr}, maxim: ${sum.maxHr}.`);
  }
  if (settings.demo) parts.push('Mod demonstrație: antrenamentul nu s-a salvat.');
  else if (sec < 60) parts.push('Antrenamentele mai scurte de un minut nu se salvează în istoric.');
  $('doneText').textContent = parts.join(' ');
  go('done', true);
}

$('btnPause').addEventListener('click', () => {
  if (!run) return;
  if (run.paused) { if (run.resume() && rower instanceof SimRower) rower.paused = false; }
  else { run.pause('user'); if (rower instanceof SimRower) rower.paused = true; }
});

// Stop: one tap pauses and eases the machine at once, then asks.
let stopWasPaused = false;
const stopOpen = () => !$('stopDlg').hidden;
function askStop() {
  if (!run || stopOpen()) return;
  stopWasPaused = run.paused;
  if (!run.paused) run.pause('user', true);
  run.easeNow();
  Speaker.stop();
  $('stopDlg').hidden = false; $('stopNo').focus();
}
function closeStop() { $('stopDlg').hidden = true; }
function cancelStop() { closeStop(); if (run && !stopWasPaused) run.resume(); }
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
  if (run.isRow && rower) rower.setResistance(1);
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
  $('lessonNext').textContent = lessonIdx === LESSON.length - 1 ? 'Exersează ›' : 'Înainte ›';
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
    const extra = [x.meters ? `${x.meters} m` : '', x.avgHr ? `puls mediu ${x.avgHr}` : ''].filter(Boolean).join(' · ');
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
    ? `Limită pusă de tine (calculat din vârstă: ${calc}). Antrenorul scade rezistența peste ${p.hrLimit} și oprește antrenamentul la ${p.hrLimit + 10}.`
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
  const p = { id: newId(), name: `Persoana ${people.length + 1}`, age: 62, hrLimit: hrFromAge(62), hrCustom: false };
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
