// Romanian voice + workout engine.
'use strict';

const Speaker = {
  enabled: true, voice: null, voicesLoaded: false, onChange: null,
  init() {
    if (!this.supported()) return;
    const pick = () => {
      const vs = speechSynthesis.getVoices();
      if (vs.length) this.voicesLoaded = true;
      this.voice = vs.find(v => /^ro/i.test(v.lang) && /google/i.test(v.name)) || vs.find(v => /^ro/i.test(v.lang)) || null;
      if (this.onChange) this.onChange();
    };
    pick();
    speechSynthesis.onvoiceschanged = pick;
  },
  supported() { return 'speechSynthesis' in window; },
  hasRomanian() { return !!this.voice; },
  // Only true once the voice list has loaded (Android loads it late) and has no Romanian voice.
  missingRomanian() { return !this.supported() || (this.voicesLoaded && !this.voice); },
  say(text, interrupt = false) {
    if (!this.enabled || !this.supported() || !text) return;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ro-RO';
    if (this.voice) u.voice = this.voice;
    u.rate = 0.95;
    speechSynthesis.speak(u);
  },
  stop() { if (this.supported()) speechSynthesis.cancel(); },
};

// Romanian counting: 1 minut, 2 minute, 20 de minute.
const ro = (n, one, many) => {
  n = Math.round(n);
  if (n === 1) return `1 ${one}`;
  const r = n % 100;
  return n !== 0 && (r === 0 || r >= 20) ? `${n} de ${many}` : `${n} ${many}`;
};
const fmtTime = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const FRESH_MS = 5000;     // data or heart rate older than this is not used
const LINK_LOST_S = 15;    // no data this long: pause (data also stops ~6.5 s after the start command)
const NO_HR_S = 30;        // no heart rate this long: say so and cap the resistance
const NO_HR_CAP = 4;
const ROW_TIPS = ['Foarte bine. Picioarele fac cea mai mare parte din efort.', 'Spatele drept, umerii jos și relaxați.',
  'Respiră regulat. Expiră când tragi, nu ține aerul.', 'Bine! Ritmul e foarte bun.'];

// Runs one workout. Time is measured with the clock, so a slow timer doesn't stretch the workout.
// Safety comes first on every tick: heart rate, then connection, then the plan and the coaching.
class WorkoutRun {
  constructor(def, { rower, settings, onUpdate, onFinish }) {
    this.def = def; this.rower = rower; this.settings = settings;
    this.onUpdate = onUpdate; this.onFinish = onFinish;
    this.total = def.steps.reduce((a, s) => a + s.sec, 0);
    this.elapsed = 0; this.stepIdx = -1; this.stepElapsed = 0;
    this.paused = false; this.pauseReason = null; this.done = false; this.starting = false;
    this.startedAt = Date.now(); this.lastTickAt = Date.now();
    this.data = null; this.lastStrokes = null; this.strokes = 0; this.lastStrokeAt = 0;
    this.distance = 0; this.hrSum = 0; this.hrTime = 0; this.hrMax = 0; this.hrSamples = []; this.hrSeenAt = 0;
    this.lastCoachAt = -99; this.saidHalf = false; this.alert = null;
    this.userOffset = settings.resAdjust || 0;  // person's level from "Cum a fost?", then "Mai ușor" / "Mai greu"
    this.hrPauses = 0;
    this.hrCap = null;          // ceiling after a high heart rate, kept across steps until it recovers
    this.lastHrCutAt = -1e9; this.overSince = null; this.okSince = null; this.relaxSaid = false;
    this.noHrSaid = false; this.lastTalkTestAt = 0; this.failSaid = false;
    this.targetRes = null; this.resSetAt = -1e9; this.resState = 'ok'; this.resResends = 0; this.resGaveUp = false;
    this.lastButtonAt = -1e9; this.limitedBy = null;
  }

  get isRow() { return this.def.type === 'row'; }
  get step() { return this.def.steps[this.stepIdx]; }
  get stepRemaining() { return this.step ? this.step.sec - this.stepElapsed : 0; }
  get limit() { return this.settings.hrLimit; }

  async start() {
    Speaker.say(`Începem: ${this.def.title}.`, true);
    if (this.isRow && this.rower) {
      this.starting = true; this.onUpdate(this);
      try { await this.rower.startSession(); } catch (e) { console.warn(e); }
      this.starting = false;
    }
    if (this.done) return;                       // stopped while the rower was getting ready
    this.startedAt = this.lastTickAt = Date.now();
    this._nextStep(0);
    this.timer = setInterval(() => this._tick(), 1000);
    this.onUpdate(this);
  }

  pause(reason = 'user', silent = false) {
    if (this.done) return;
    this.paused = true; this.pauseReason = reason;
    if (reason === 'user' && !silent) Speaker.say('Pauză.', true);
    this.onUpdate(this);
  }

  // Returns false when it can't continue yet (no connection).
  resume() {
    if (this.done || !this.paused) return true;
    if (this.isRow && this.rower && !this.rower.connected) {
      this._say('Aparatul nu este conectat. Apasă „Reconectează”.', true, true);
      this.onUpdate(this); return false;
    }
    const afterHr = this.pauseReason === 'hr';
    this.paused = false; this.pauseReason = null; this.lastTickAt = Date.now();
    if (afterHr) {
      this.overSince = null; this.lastHrCutAt = this.elapsed;
      Speaker.say(this.hr() > this.limit ? 'Pulsul e încă mare. Vâslește foarte ușor.' : 'Continuăm, foarte ușor.', true);
    } else Speaker.say('Continuăm.', true);
    this.onUpdate(this);
    return true;
  }

  stop(completed = false) {
    if (this.done) return;
    this.done = true; clearInterval(this.timer);
    if (this.isRow && this.rower) { this.rower.endSession(); this.rower.setResistance(1); }
    this.onFinish(this, completed);
  }

  onData(d) {
    this.data = d;
    if (d.hr > 30) { this.hrSamples.push([d.at, d.hr]); this.hrSeenAt = d.at; }
    while (this.hrSamples.length && d.at - this.hrSamples[0][0] > FRESH_MS) this.hrSamples.shift();
    if (d.button === 8 || d.button === 9) this.lastButtonAt = this.elapsed;
    // Strokes count only while the workout runs. A lower counter means the console was reset: nothing to add.
    if (this.lastStrokes !== null && d.strokes > this.lastStrokes) {
      if (!this.paused) this.strokes += d.strokes - this.lastStrokes;
      this.lastStrokeAt = d.at;
    }
    this.lastStrokes = d.strokes;
  }

  // Heart rate: median of the last 5 s (one odd reading doesn't count), 0 if none.
  hr(now = Date.now()) {
    const v = this.hrSamples.filter(s => now - s[0] < FRESH_MS).map(s => s[1]).sort((a, b) => a - b);
    return v.length ? v[v.length >> 1] : 0;
  }
  hrMissing(now = Date.now()) { return !this.hr(now) && now - Math.max(this.hrSeenAt, this.startedAt) > NO_HR_S * 1000; }
  fresh(now = Date.now()) { return this.data && now - this.data.at < FRESH_MS ? this.data : null; }

  summary() {
    return {
      date: new Date().toISOString(), id: this.def.id, title: this.def.title, type: this.def.type,
      seconds: Math.round(this.elapsed), meters: Math.round(this.distance), strokes: this.strokes,
      avgHr: this.hrTime ? Math.round(this.hrSum / this.hrTime) : 0, maxHr: this.hrMax,
    };
  }

  // "Mai ușor" / "Mai greu": from the level asked last, not from the console's late reading.
  nudge(delta) {
    if (!this.isRow || this.done || !this.step) return;
    const now = Date.now(), cur = this.targetRes || this.step.res, ceil = this._ceiling(now);
    if (delta < 0 && cur <= 1) { Speaker.say('Ești deja la cel mai ușor nivel. Poți vâsli mai rar.', true); return; }
    const want = Math.max(1, Math.min(15, cur + delta));
    if (delta > 0 && want > ceil) {
      Speaker.say(this.limitedBy === 'nohr' ? `Nu am pulsul, așa că nu urc peste ${NO_HR_CAP}.` : `Pulsul e încă mare. Rămânem la ${cur}.`, true);
      return;
    }
    this.userOffset = want - this.step.res;
    this._setRes(want);
    Speaker.say(`Rezistența ${want}.`, true);
    this.onUpdate(this);
  }

  // Before "Oprește" is confirmed: ease the machine at once.
  easeNow() { if (this.isRow) this._setRes(1); }

  _say(text, interrupt = false, alert = false) {
    Speaker.say(text, interrupt);
    if (alert) this.alert = { text, at: this.elapsed };
    this.lastCoachAt = this.elapsed;
  }

  _ceiling(now) {
    let c = 15; this.limitedBy = null;
    if (this.hrCap !== null && this.hrCap < c) { c = this.hrCap; this.limitedBy = 'hr'; }
    if (this.hrMissing(now) && NO_HR_CAP < c) { c = NO_HR_CAP; this.limitedBy = 'nohr'; }
    return c;
  }
  _applyRes(now) {
    if (!this.step) return;
    const lvl = Math.max(1, Math.min(15, this.step.res + this.userOffset, this._ceiling(now)));
    if (lvl !== this.targetRes) this._setRes(lvl);
  }
  _setRes(level) {
    this.targetRes = level; this.resSetAt = this.elapsed; this.resState = 'pending';
    this.resResends = 0; this.resGaveUp = false;
    if (!this.rower) return;
    Promise.resolve(this.rower.setResistance(level)).then(ok => {
      if (this.targetRes === level && this.resState === 'pending') this.resState = ok ? 'ok' : 'failed';
      if (!this.done) this.onUpdate(this);
    });
  }

  _nextStep(carry) {
    this.stepIdx++; this.stepElapsed = carry;
    if (this.stepIdx >= this.def.steps.length) { this._finish(); return; }
    if (this.isRow) this._applyRes(Date.now());
    Speaker.say(this.step.say);
    this.lastCoachAt = this.elapsed; this.stepChanged = true;
  }

  _finish() {
    const min = Math.round(this.elapsed / 60);
    let msg = `Antrenament terminat. Bravo! Ai lucrat ${ro(min, 'minut', 'minute')}.`;
    if (this.isRow && this.distance > 50) msg = `Antrenament terminat. Bravo! Ai vâslit ${ro(Math.round(this.distance / 10) * 10, 'metru', 'metri')} în ${ro(min, 'minut', 'minute')}.`;
    Speaker.say(msg);
    this.stop(true);
  }

  _tick() {
    const now = Date.now();
    const dt = Math.min(120, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;
    if (this.done) return;
    if (this.isRow && this.rower) this._watchLink(now);
    if (!this.paused && this.isRow && this._safety(now)) { this.onUpdate(this); return; }
    if (this.paused) { this.onUpdate(this); return; }

    const prevRem = this.stepRemaining;
    this.elapsed += dt; this.stepElapsed += dt;
    if (this.isRow) this._integrate(now, dt);
    this.stepChanged = false;
    while (!this.done && this.stepRemaining <= 0) this._nextStep(this.stepElapsed - this.step.sec);
    if (this.done) return;
    if (this.isRow) { this._applyRes(now); this._checkResistance(now); }
    if (!this.stepChanged) this._coach(now, prevRem);
    this.onUpdate(this);
  }

  _integrate(now, dt) {
    const d = this.fresh(now);
    // Distance only from a live pace while strokes keep coming (the console keeps the last pace when you stop).
    if (d && d.pace > 0 && now - this.lastStrokeAt < 6000) this.distance += dt * 500 / d.pace;
    const hr = this.hr(now);
    if (hr) { this.hrSum += hr * dt; this.hrTime += dt; this.hrMax = Math.max(this.hrMax, hr); }
  }

  // Returns true when it paused the workout: nothing else may happen on this tick.
  _safety(now) {
    const limit = this.limit; if (!limit) return false;
    const hr = this.hr(now);
    if (!hr) { this.overSince = null; this._noHeartRate(now); return false; }
    if (this.noHrSaid) { this.noHrSaid = false; this._say('Am din nou pulsul.'); }

    if (hr > limit) { if (this.overSince === null) this.overSince = this.elapsed; } else this.overSince = null;
    // Far above the limit, or above it for 2 minutes even with less resistance: stop and rest.
    if (hr >= limit + 10 || (this.overSince !== null && this.elapsed - this.overSince >= 120)) {
      this.hrCap = 1; this.relaxSaid = false; this._setRes(1); this.hrPauses++;
      this.pause('hr');
      this._say('Pulsul este prea mare. Oprește-te și odihnește-te. Apasă „Continuă” când te simți bine.', true, true);
      return true;
    }
    // Above the limit: lower the ceiling now and every 45 s while it stays high. Kept across steps.
    if (hr > limit) {
      this.okSince = null;
      if (this.elapsed - this.lastHrCutAt >= 45) {
        this.lastHrCutAt = this.elapsed; this.relaxSaid = false;
        const cur = this.targetRes || 1;
        this.hrCap = Math.max(1, cur - 2);
        this._applyRes(now);
        this._say(cur > 1 ? 'Pulsul a crescut. Reduc rezistența. Respiră liniștit și vâslește mai rar.'
          : 'Pulsul a crescut. Vâslește mai rar și respiră liniștit.', true, true);
      }
      return false;
    }
    // Recovered (5 below the limit): raise the ceiling one level per minute.
    if (this.hrCap !== null && hr < limit - 5) {
      if (this.okSince === null) this.okSince = this.elapsed;
      else if (this.elapsed - this.okSince >= 60) {
        this.okSince = this.elapsed; this.hrCap++;
        if (this.hrCap >= 15) this.hrCap = null;
        if (!this.relaxSaid && this.step && this.step.res + this.userOffset > (this.targetRes || 1)) {
          this.relaxSaid = true; this._say('Pulsul a scăzut. Revin treptat la rezistența din plan.');
        }
      }
    } else if (hr >= limit - 5) this.okSince = null;
    return false;
  }

  _noHeartRate(now) {
    if (!this.hrMissing(now) || !this.fresh(now)) return;   // no data at all is a connection problem
    if (!this.noHrSaid) {
      this.noHrSaid = true; this.lastTalkTestAt = this.elapsed;
      this._say('Nu primesc pulsul. Verifică centura: strânsă pe piept și umezită. Până atunci, vâslește într-un ritm în care poți vorbi.', false, true);
    } else if (this.elapsed - this.lastTalkTestAt >= 180) {
      this.lastTalkTestAt = this.elapsed;
      this._say('Poți vorbi în propoziții întregi? Dacă nu, încetinește.');
    }
  }

  _watchLink(now) {
    const last = Math.max(this.data ? this.data.at : 0, this.startedAt);
    const lost = !this.rower.connected || now - last > LINK_LOST_S * 1000;
    if (lost && !this.paused) {
      this.failSaid = false;
      this.pause('link');
      this._say('Legătura cu aparatul s-a întrerupt. Încerc să mă reconectez.', true, true);
    } else if (this.pauseReason === 'link') {
      if (this.rower.state === 'failed' && !this.failSaid) {
        this.failSaid = true;
        this._say('Nu reușesc să mă reconectez. Trage de mâner ca să pornească consola, apoi apasă „Reconectează”.', true, true);
      } else if (!lost && now - last < 2000) {
        this.paused = false; this.pauseReason = null; this.alert = null;
        this._say('Aparatul este din nou conectat. Continuăm.', true);
      }
    }
  }

  // The console reports a new level ~6.5 s late. A different level after that: the console's own
  // buttons (keep the choice, within the safety ceiling) or a lost command (send it again, twice).
  _checkResistance(now) {
    const d = this.fresh(now);
    if (!d || this.targetRes === null || !this.rower) return;
    if (d.resistance === this.targetRes) { this.resState = 'ok'; return; }
    if (this.elapsed - this.resSetAt < 10) return;
    if (this.elapsed - this.lastButtonAt < 20) {
      const lvl = Math.max(1, Math.min(d.resistance, this._ceiling(now)));
      this.userOffset = lvl - this.step.res;
      if (lvl === d.resistance) { this.targetRes = lvl; this.resState = 'ok'; this.rower.adoptLevel(lvl); this._say(`Am înțeles: rezistența ${lvl}.`); }
      else { this._setRes(lvl); this._say(`Rămânem la rezistența ${lvl}, ca pulsul să nu urce.`); }
      return;
    }
    if (this.resGaveUp) return;
    if (this.resResends >= 2) {
      this.resGaveUp = true; this.resState = 'failed';
      this._say(`Aparatul nu a schimbat rezistența. Poți pune ${this.targetRes} de pe butoanele lui.`, false, true);
      return;
    }
    this.resResends++; this.resSetAt = this.elapsed; this.resState = 'pending';
    const lvl = this.targetRes;
    Promise.resolve(this.rower.resend(lvl)).then(ok => { if (this.targetRes === lvl && this.resState === 'pending') this.resState = ok ? 'ok' : 'failed'; });
  }

  _coach(now, prevRem) {
    const s = this.step; if (!s) return;
    const rem = this.stepRemaining, next = this.def.steps[this.stepIdx + 1];
    if (prevRem > 10 && rem <= 10 && s.sec >= 30) { this._say(next ? `Încă zece secunde. Urmează: ${next.name}.` : 'Încă zece secunde.'); return; }
    if (!this.saidHalf && this.elapsed >= this.total / 2) { this.saidHalf = true; this._say('Ai trecut de jumătate. Bravo!'); return; }
    if (!this.isRow) return;
    if (this.stepElapsed < 25 || this.elapsed - this.lastCoachAt < 25) return;
    const d = this.fresh(now); if (!d) return;
    if (now - Math.max(this.lastStrokeAt, this.startedAt) > 20000) { this._say('Când ești gata, vâslește mai departe. Ușor, fără grabă.'); return; }
    if (!d.spm) return;
    if (d.spm > s.spm[1] + 2) { this._say('Mai rar. Trage hotărât, apoi revino încet spre pedale.'); return; }
    if (d.spm < s.spm[0] - 3) { this._say('Poți trage puțin mai des, dacă te simți bine.'); return; }
    if (this.elapsed - this.lastCoachAt > 90) this._say(ROW_TIPS[Math.floor(this.elapsed / 90) % ROW_TIPS.length]);
  }
}
