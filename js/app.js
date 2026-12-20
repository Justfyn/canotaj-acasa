// UI glue.
'use strict';

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('canotaj.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { localStorage.setItem('canotaj.' + k, JSON.stringify(v)); },
};

const settings = Object.assign({ age: 62, hrLimit: null, voice: true, demo: false, safetyOk: false }, store.get('settings', {}));
if (!settings.hrLimit) settings.hrLimit = Math.round((220 - settings.age) * 0.7);
const saveSettings = () => store.set('settings', settings);

let rower = null;          // DomyosRower or SimRower
let run = null;            // WorkoutRun
let selected = null;       // workout definition
let wakeLock = null;
let lastData = null;
const lastHr = { v: 0, at: 0 };

// ---------- navigation ----------
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  window.scrollTo(0, 0);
  if (id !== 'lesson') { figure.stop(); }
  if (id === 'workouts') renderWorkouts();
  if (id === 'history') renderHistory();
  if (id === 'settings') renderSettings();
  if (id === 'lesson') showLesson(lessonIdx);
  if (id === 'home') renderStatus();
}
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.go === 'home' || b.dataset.go === 'workouts') Speaker.stop();
  show(b.dataset.go);
}));

// ---------- connection ----------
function renderStatus(state) {
  const el = $('status');
  const connected = rower && rower.connected;
  if (settings.demo) { el.className = 'status demo'; el.textContent = 'Mod demonstrație (fără aparat)'; }
  else if (state === 'reconnecting') { el.className = 'status off'; el.textContent = 'Aparat: se reconectează…'; }
  else if (connected) { el.className = 'status on'; el.textContent = 'Aparat: conectat ✓'; }
  else { el.className = 'status off'; el.textContent = 'Aparat: neconectat'; }
  $('btnConnect').style.display = connected || settings.demo ? 'none' : 'block';
  if (!settings.demo && !DomyosRower.supported())
    $('connectHelp').textContent = 'Acest browser nu poate folosi Bluetooth. Deschideți aplicația în Chrome pe Android.';
}

function attachRower(r) {
  rower = r;
  r.addEventListener('data', e => {
    lastData = e.detail;
    if (e.detail.hr > 30) { lastHr.v = e.detail.hr; lastHr.at = Date.now(); }
    if (run) run.onData(e.detail);
  });
  r.addEventListener('status', e => {
    renderStatus(e.detail);
    if (run && e.detail === 'disconnected') Speaker.say('Legătura cu aparatul s-a întrerupt. Încerc să reconectez.');
    if (run && e.detail === 'connected') Speaker.say('Aparatul este din nou conectat.');
  });
}

async function connect() {
  if (settings.demo) { if (!rower || !(rower instanceof SimRower)) { attachRower(new SimRower()); await rower.connect(); } return true; }
  if (!DomyosRower.supported()) { renderStatus(); return false; }
  try {
    $('connectHelp').textContent = '';
    $('btnConnect').textContent = 'Se conectează…';
    const r = new DomyosRower();
    attachRower(r);
    await r.connect();
    Speaker.say('Aparatul este conectat.');
    return true;
  } catch (e) {
    console.warn('connect failed', e);
    window.lastConnectError = `${e.name}: ${e.message}`;
    $('connectHelp').textContent = e.name === 'NotFoundError'
      ? 'Aparatul nu a fost găsit sau nu a fost ales. Trageți de mâner ca să porniți consola, apoi încercați din nou.'
      : 'Nu s-a putut conecta. Trageți de mâner ca să porniți consola, apoi încercați din nou.';
    return false;
  } finally {
    $('btnConnect').textContent = 'Conectează aparatul';
    renderStatus();
  }
}
$('btnConnect').addEventListener('click', connect);

// ---------- workouts ----------
const totalMin = w => Math.round(w.steps.reduce((a, s) => a + s.sec, 0) / 60);

function renderWorkouts() {
  const list = $('workoutList'); list.innerHTML = '';
  for (const w of WORKOUTS) {
    const d = document.createElement('div'); d.className = 'wcard';
    d.innerHTML = `<h3></h3><div><span class="badge"></span><span class="meta"></span></div><p class="meta"></p>`;
    d.querySelector('h3').textContent = w.title;
    d.querySelector('.badge').textContent = w.level;
    d.querySelector('span.meta').textContent = ro(totalMin(w), 'minut', 'minute');
    d.querySelector('p.meta').textContent = w.desc;
    d.addEventListener('click', () => openDetail(w));
    list.appendChild(d);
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
  $('detailWarn').textContent = needRower ? 'Aparatul nu este conectat. Apăsați Începe ca să-l conectați.' : '';
  show('detail');
}

$('btnStart').addEventListener('click', async () => {
  const w = selected; if (!w) return;
  if (w.type === 'row' && !(rower && rower.connected)) {
    const ok = await connect();
    if (!ok) { $('detailWarn').textContent = 'Aparatul nu s-a conectat. Trageți de mâner ca să porniți consola, apoi încercați din nou.'; return; }
  }
  startRun(w);
});

async function startRun(w) {
  show('run');
  $('runTitle').textContent = w.title;
  $('runTiles').style.display = w.type === 'row' ? 'grid' : 'none';
  $('resBtns').style.display = w.type === 'row' ? 'flex' : 'none';
  $('btnPause').textContent = 'Pauză';
  $('runSay').textContent = '';
  $('runSay').className = w.type === 'row' ? 'say' : 'say ex-text';
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
  run = new WorkoutRun(w, { rower: w.type === 'row' ? rower : null, settings, onUpdate: renderRun, onFinish: finishRun });
  if (rower instanceof SimRower) rower.paused = false;
  await run.start();
}

function renderRun(r) {
  const s = r.step; if (!s) return;
  $('runStep').textContent = s.name;
  $('runRemaining').textContent = fmtTime(r.stepRemaining);
  $('runProgress').style.width = `${Math.min(100, r.elapsed / r.total * 100)}%`;
  $('runTotal').textContent = `Pasul ${r.stepIdx + 1} din ${r.def.steps.length} · au trecut ${fmtTime(r.elapsed)} din ${fmtTime(r.total)}`;
  $('btnPause').textContent = r.paused ? 'Continuă' : 'Pauză';
  if (r.isRow) {
    const d = lastData;
    const hr = Date.now() - lastHr.at < 15000 ? lastHr.v : 0; // hide strap dropouts up to 15 s
    $('vHr').textContent = hr || '–';
    $('tileHr').classList.toggle('hot', hr > settings.hrLimit);
    $('vSpm').textContent = d && d.spm ? d.spm : '–';
    const recentlySet = r.resSetAt !== undefined && r.elapsed - r.resSetAt < 9;
    $('vRes').textContent = recentlySet ? r.targetRes : (d ? d.resistance : (r.targetRes || '–'));
    $('vDist').textContent = Math.round(r.distance);
  }
}

function finishRun(r, completed) {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  const sum = r.summary();
  if (sum.seconds >= 60) { const h = store.get('history', []); h.unshift(sum); store.set('history', h.slice(0, 500)); }
  run = null;
  const parts = [`${completed ? 'Ați terminat' : 'Ați oprit'} „${sum.title}” după ${ro(Math.max(1, Math.round(sum.seconds / 60)), 'minut', 'minute')}.`];
  if (sum.type === 'row') {
    if (sum.meters) parts.push(`Distanță: ${ro(sum.meters, 'metru', 'metri')}.`);
    if (sum.avgHr) parts.push(`Puls mediu: ${sum.avgHr}, maxim: ${sum.maxHr}.`);
  }
  $('doneText').textContent = parts.join(' ');
  show('done');
}

$('btnPause').addEventListener('click', () => {
  if (!run) return;
  if (run.paused) { run.resume(); if (rower instanceof SimRower) rower.paused = false; }
  else { run.pause(); if (rower instanceof SimRower) rower.paused = true; }
});
$('btnStop').addEventListener('click', () => {
  if (!run) return;
  if (confirm('Opriți antrenamentul?')) { Speaker.say('Antrenament oprit.', true); run.stop(false); }
});
const nudgeRes = delta => {
  if (!run || !run.isRow) return;
  const cur = (lastData && lastData.resistance) || run.targetRes || 1;
  run.resOffset += delta;
  run._setRes(cur + delta);
};
$('resDown').addEventListener('click', () => nudgeRes(-1));
$('resUp').addEventListener('click', () => nudgeRes(1));

// Show what the coach says.
const _say = Speaker.say.bind(Speaker);
Speaker.say = (text, interrupt) => { if (text) $('runSay').textContent = text; _say(text, interrupt); };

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
  const h = store.get('history', []);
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
    const card = document.createElement('div'); card.className = 'wcard';
    const extra = [x.meters ? `${x.meters} m` : '', x.avgHr ? `puls mediu ${x.avgHr}` : ''].filter(Boolean).join(' · ');
    card.innerHTML = `<h3></h3><div class="meta"></div>`;
    card.querySelector('h3').textContent = x.title;
    card.querySelector('.meta').textContent =
      `${d.toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' })} · ${Math.round(x.seconds / 60)} min${extra ? ' · ' + extra : ''}`;
    list.appendChild(card);
  }
}

// ---------- settings ----------
function renderSettings() {
  $('setAge').value = settings.age;
  $('setHr').value = settings.hrLimit;
  $('setVoice').checked = settings.voice;
  $('setDemo').checked = settings.demo;
  const max = 220 - settings.age;
  $('hrHint').textContent = `Puls maxim estimat: ${max}. Pentru început se recomandă sub ${Math.round(max * 0.7)} (70%). Medicul poate recomanda altă limită.`;
  $('voiceHint').textContent = Speaker.hasRomanian() ? '' :
    'Nu am găsit o voce în limba română. Pe Android: Setări › Sistem › Limbi › Transformare text în vorbire › Motorul Google › instalați limba română.';
}
$('setAge').addEventListener('change', e => {
  const a = parseInt(e.target.value, 10); if (!(a >= 30 && a <= 99)) return;
  settings.age = a; settings.hrLimit = Math.round((220 - a) * 0.7); saveSettings(); renderSettings();
});
$('setHr').addEventListener('change', e => {
  const v = parseInt(e.target.value, 10); if (!(v >= 80 && v <= 180)) return;
  settings.hrLimit = v; saveSettings(); renderSettings();
});
$('setVoice').addEventListener('change', e => { settings.voice = e.target.checked; Speaker.enabled = settings.voice; saveSettings(); });
$('voiceTest').addEventListener('click', () => Speaker.say('Bună ziua! Eu sunt antrenorul dumneavoastră. Spatele drept și umerii relaxați.', true));
$('setDemo').addEventListener('change', async e => {
  settings.demo = e.target.checked; saveSettings();
  if (rower) { rower.disconnect(); rower = null; }
  if (settings.demo) await connect();
  renderStatus();
});

// ---------- start ----------
Speaker.init();
Speaker.enabled = settings.voice;
$('safetyOk').addEventListener('click', () => { settings.safetyOk = true; saveSettings(); show('home'); });
if (settings.demo) connect();
show(settings.safetyOk ? 'home' : 'safety');
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
