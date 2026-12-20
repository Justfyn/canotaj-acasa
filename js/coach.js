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
const HR_BACK_S = 15;      // after a strap dropout, trust the pulse again only after this long of steady readings
const RECONNECT_EVERY_MS = 30000;
const EASY_STEP = /^(Încălzire|Revenire|Odihnă)/;   // warm-up, cool-down, rest: the profile never makes them harder
const ROW_TIPS = ['Foarte bine. Picioarele fac cea mai mare parte din efort.', 'Spatele drept, umerii jos și relaxați.',
  'Respiră regulat. Expiră când tragi, nu-ți ține respirația.', 'Bine! Ritmul e foarte bun.'];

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
    this.stepBump = 0;          // "Mai greu" in a warm-up/cool-down/rest step: only for that step
    this.hrPauses = 0;
    this.stopPending = null;    // "Oprește?" is open: everything waits, nothing gets harder
    this.hrLost = false; this.hrBackSince = null; this.lastAutoReconnectAt = -1e15;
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

  // Returns false when it can't continue yet (no connection, or the pulse is still above the limit).
  resume() {
    if (this.done || !this.paused) return true;
    if (this.stopPending) return false;
    if (this.isRow && this.rower && !this.rower.connected) {
      this._say('Aparatul nu este conectat. Apasă „Reconectează”.', true, true);
      this.onUpdate(this); return false;
    }
    const afterHr = this.pauseReason === 'hr', hr = this.hr();
    if (afterHr && hr > this.limit) {
      this._say(`Pulsul e încă ${hr}. Mai odihnește-te până scade sub ${this.limit}.`, true, true);
      this.onUpdate(this); return false;
    }
    this.paused = false; this.pauseReason = null; this.lastTickAt = Date.now();
    if (afterHr) { this.overSince = null; this.lastHrCutAt = this.elapsed; this.alert = null; Speaker.say('Continuăm, foarte ușor.', true); }
    else Speaker.say('Continuăm.', true);
    this.onUpdate(this);
    return true;
  }

  // "Oprește": lower the resistance at once and hold everything (timer, levels, reconnection resume) until the answer.
  requestStop() {
    if (this.done || this.stopPending) return;
    this.stopPending = { paused: this.paused, reason: this.pauseReason };
    this.paused = true; this.pauseReason = 'stop';
    if (this.isRow) this._setRes(1, true);
    this.onUpdate(this);
  }
  // "Nu, continui": back to how it was before the question.
  cancelStop() {
    const was = this.stopPending; if (!was || this.done) return;
    this.stopPending = null;
    if (was.paused) { this.pauseReason = was.reason; this.onUpdate(this); return; }   // a 'link' pause resumes by itself
    if (this.isRow && this.rower && !this.rower.connected) {
      this.pauseReason = 'link'; this.failSaid = false;
      this._say('Aștept legătura cu aparatul. Continuăm când revine.', true, true);
      this.onUpdate(this); return;
    }
    this.pauseReason = 'user'; this.resume();
  }

  stop(completed = false) {
    if (this.done) return;
    this.done = true; clearInterval(this.timer);
    if (this.isRow && this.rower) { this.rower.endSession(); this.rower.resend(1); }   // always sent, even if 1 looks confirmed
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
  // No usable pulse: missing now, or back after a dropout but not steady for long enough yet.
  noHr(now = Date.now()) { return this.hrLost || this.hrMissing(now); }
  _hrSteady(now) { return this.hrSamples.filter(s => now - s[0] < FRESH_MS).length >= 4; }
  // The pulse is (or was just) too high: coach gently, never ask for more effort.
  _hrHigh(now) { return this.hrCap !== null || (this.limit && this.hr(now) > this.limit); }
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
    if (delta > 0 && this.paused) { Speaker.say('Mai întâi apasă „Continuă”.', true); return; }
    const now = Date.now(), cur = this.targetRes || this._planned(), ceil = this._ceiling(now);
    if (delta < 0 && cur <= 1) { Speaker.say('Ești deja la cel mai ușor nivel. Poți vâsli mai rar.', true); return; }
    const want = Math.max(1, Math.min(15, cur + delta));
    if (delta > 0 && want > ceil) {
      Speaker.say(this.limitedBy === 'nohr' ? `Nu primesc pulsul, așa că nu urc peste ${NO_HR_CAP}.` : `Pulsul e încă mare. Rămânem la ${cur}.`, true);
      return;
    }
    if (delta < 0 && this._easy()) this.userOffset--;   // "easier" also counts for the rest; "harder" in a warm-up stays there
    this._setOffsetFor(want);
    this._setRes(want);
    Speaker.say(`Rezistența ${want}.`, true);
    this.onUpdate(this);
  }

  // Planned level of a step for this person. Warm-up, cool-down and rest only ever get easier from the profile.
  _easy(s = this.step) { return !!s && (s.easy || EASY_STEP.test(s.name)); }
  _offset(s = this.step) { return this._easy(s) ? Math.min(0, this.userOffset) + this.stepBump : this.userOffset; }
  _planned(s = this.step) { return Math.max(1, Math.min(15, s.res + this._offset(s))); }
  _setOffsetFor(level) {
    if (this._easy()) this.stepBump = level - this.step.res - Math.min(0, this.userOffset);
    else this.userOffset = level - this.step.res;
  }

  _say(text, interrupt = false, alert = false) {
    Speaker.say(text, interrupt);
    if (alert) this.alert = { text, at: this.elapsed };
    this.lastCoachAt = this.elapsed;
  }

  _ceiling(now) {
    let c = 15; this.limitedBy = null;
    if (this.hrCap !== null && this.hrCap < c) { c = this.hrCap; this.limitedBy = 'hr'; }
    if (this.noHr(now) && NO_HR_CAP < c) { c = NO_HR_CAP; this.limitedBy = 'nohr'; }
    return c;
  }
  // Never while paused: a pause (stop question, pulse, lost link) must not make the machine harder.
  _applyRes(now) {
    if (!this.step || this.paused) return;
    const lvl = Math.max(1, Math.min(this._planned(), this._ceiling(now)));
    if (lvl !== this.targetRes) this._setRes(lvl);
  }
  // force: send even if the rower thinks it is already at that level (used for every lowering to 1 for safety).
  _setRes(level, force = false) {
    this.targetRes = level; this.resSetAt = this.elapsed; this.resState = 'pending';
    this.resResends = 0; this.resGaveUp = false;
    if (!this.rower) return;
    Promise.resolve(force ? this.rower.resend(level) : this.rower.setResistance(level)).then(ok => {
      if (this.targetRes === level && this.resState === 'pending') this.resState = ok ? 'ok' : 'failed';
      if (!this.done) this.onUpdate(this);
    });
  }

  _nextStep(carry) {
    this.stepIdx++; this.stepElapsed = carry; this.stepBump = 0;
    if (this.stepIdx >= this.def.steps.length) { this._finish(); return; }
    this.stepChanged = true;
    if (this.paused) return;                      // e.g. "Oprește" pressed during start-up: no level, no talk
    if (this.isRow) this._applyRes(Date.now());
    Speaker.say(this._stepCue());
    this.lastCoachAt = this.elapsed;
  }
  // A harder step while the pulse is high: don't read out "pull hard", say why it stays easy.
  _stepCue() {
    const s = this.step;
    if (this.isRow && !this._easy(s) && this._hrHigh(Date.now())) return `${s.name}. Pulsul e încă mare, așa că rămânem ușor. Vâslește rar și liniștit.`;
    return s.say;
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
    if (this.isRow) { const h = this.hr(now); if (h > this.hrMax) this.hrMax = h; }   // also the pulse that caused a stop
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
    if (hr) { this.hrSum += hr * dt; this.hrTime += dt; }
  }

  // Returns true when it paused the workout: nothing else may happen on this tick.
  _safety(now) {
    const limit = this.limit; if (!limit) return false;
    const hr = this.hr(now);
    if (!hr) { this.overSince = null; this.okSince = null; this.hrBackSince = null; this._noHeartRate(now); return false; }
    if (this.hrLost) {   // back after a dropout: keep the no-pulse ceiling until the readings are steady for a while
      if (!this._hrSteady(now)) this.hrBackSince = null;
      else if (this.hrBackSince === null) this.hrBackSince = this.elapsed;
      else if (this.elapsed - this.hrBackSince >= HR_BACK_S) { this.hrLost = false; this.noHrSaid = false; this._say('Am din nou pulsul.'); }
    }

    if (hr > limit) { if (this.overSince === null) this.overSince = this.elapsed; } else this.overSince = null;
    // Far above the limit, or above it for 2 minutes even with less resistance: stop and rest.
    if (hr >= limit + 10 || (this.overSince !== null && this.elapsed - this.overSince >= 120)) {
      this.hrCap = 1; this.relaxSaid = false; this._setRes(1, true); this.hrPauses++;
      this.pause('hr');
      this._say(`Pulsul este prea mare. Oprește-te și odihnește-te. Apasă „Continuă” când pulsul scade sub ${limit}.`, true, true);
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
        if (!this.relaxSaid && this.step && this._planned() > (this.targetRes || 1)) {
          this.relaxSaid = true; this._say('Pulsul a scăzut. Revin treptat la rezistența din plan.');
        }
      }
    } else if (hr >= limit - 5) this.okSince = null;
    return false;
  }

  _noHeartRate(now) {
    if (!this.hrMissing(now) || !this.fresh(now)) return;   // no data at all is a connection problem
    if (!this.noHrSaid) {
      this.noHrSaid = true; this.hrLost = true; this.lastTalkTestAt = this.elapsed;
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
      this._autoReconnect(now);
    } else if (this.pauseReason === 'link') {
      if (!lost && now - last < 2000) {          // fresh data again: carry on
        this.paused = false; this.pauseReason = null; this.alert = null;
        this._say('Aparatul este din nou conectat. Continuăm.', true);
        return;
      }
      if (this.rower.state === 'failed' && !this.failSaid) {
        this.failSaid = true;
        this._say('Nu reușesc să mă reconectez. Trage de mâner ca să pornească consola, apoi apasă „Reconectează”.', true, true);
      }
      this._autoReconnect(now);
    }
  }
  // Connected but silent, or the automatic retries gave up: try again every 30 s (no device list needed).
  _autoReconnect(now) {
    if (!this.rower.reconnect || this.rower.state === 'reconnecting' || now - this.lastAutoReconnectAt < RECONNECT_EVERY_MS) return;
    this.lastAutoReconnectAt = now;
    Promise.resolve(this.rower.reconnect()).catch(() => {});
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
      this._setOffsetFor(lvl);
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
    const calm = this._hrHigh(now);
    if (calm && d.spm > s.spm[0]) { this._say('Pulsul e încă mare. Vâslește rar și respiră liniștit.'); return; }
    if (d.spm > s.spm[1] + 2) { this._say('Mai rar. Trage hotărât, apoi revino încet spre pedale.'); return; }
    if (calm) return;                              // never ask for more while the pulse is high
    if (d.spm < s.spm[0] - 3) { this._say('Poți trage puțin mai des, dacă te simți bine.'); return; }
    if (this.elapsed - this.lastCoachAt > 90) this._say(ROW_TIPS[Math.floor(this.elapsed / 90) % ROW_TIPS.length]);
  }
}
