// Romanian voice + workout engine.
'use strict';

const Speaker = {
  enabled: true,
  voice: null,
  init() {
    if (!('speechSynthesis' in window)) return;
    const pick = () => {
      const vs = speechSynthesis.getVoices();
      this.voice = vs.find(v => /^ro/i.test(v.lang) && /google/i.test(v.name)) || vs.find(v => /^ro/i.test(v.lang)) || null;
    };
    pick();
    speechSynthesis.onvoiceschanged = pick;
  },
  hasRomanian() { return !!this.voice; },
  say(text, interrupt = false) {
    if (!this.enabled || !('speechSynthesis' in window) || !text) return;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ro-RO';
    if (this.voice) u.voice = this.voice;
    u.rate = 0.95;
    speechSynthesis.speak(u);
  },
  stop() { if ('speechSynthesis' in window) speechSynthesis.cancel(); },
};

// Romanian counting: 1 minut, 2 minute, 20 de minute.
const ro = (n, one, many) => {
  n = Math.round(n);
  if (n === 1) return `1 ${one}`;
  const r = n % 100;
  return n !== 0 && (r === 0 || r >= 20) ? `${n} de ${many}` : `${n} ${many}`;
};
const fmtTime = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

class WorkoutRun {
  constructor(def, { rower, settings, onUpdate, onFinish }) {
    this.def = def; this.rower = rower; this.settings = settings;
    this.onUpdate = onUpdate; this.onFinish = onFinish;
    this.total = def.steps.reduce((a, s) => a + s.sec, 0);
    this.elapsed = 0; this.stepIdx = -1; this.stepElapsed = 0;
    this.paused = false; this.done = false;
    this.data = null; this.lastStrokeAt = 0; this.lastStrokes = null; this.strokes = 0;
    this.distance = 0; this.hrSum = 0; this.hrN = 0; this.hrMax = 0;
    this.lastCoachAt = -99; this.lastHrActionAt = -999; this.resOffset = 0; this.saidHalf = false;
    this.targetRes = null;
  }

  get isRow() { return this.def.type === 'row'; }
  get step() { return this.def.steps[this.stepIdx]; }
  get stepRemaining() { return this.step ? this.step.sec - this.stepElapsed : 0; }

  async start() {
    if (this.isRow && this.rower && this.rower.connected) {
      try { await this.rower.startSession(); } catch (e) { console.warn(e); }
    }
    Speaker.say(`Începem: ${this.def.title}.`, true);
    this._nextStep();
    this.timer = setInterval(() => this._tick(), 1000);
    this.onUpdate(this);
  }

  pause() { this.paused = true; Speaker.say('Pauză.', true); this.onUpdate(this); }
  resume() { this.paused = false; Speaker.say('Continuăm.', true); this.onUpdate(this); }
  stop(completed = false) {
    clearInterval(this.timer); this.done = true;
    if (this.isRow && this.rower && this.rower.connected) this.rower.setResistance(1);
    this.onFinish(this, completed);
  }

  onData(d) {
    this.data = d;
    if (this.lastStrokes !== null && d.strokes > this.lastStrokes) { this.strokes += d.strokes - this.lastStrokes; this.lastStrokeAt = this.elapsed; }
    if (this.lastStrokes !== null && d.strokes < this.lastStrokes) this.lastStrokeAt = this.elapsed; // console counter reset
    this.lastStrokes = d.strokes;
  }

  summary() {
    return {
      date: new Date().toISOString(), id: this.def.id, title: this.def.title, type: this.def.type,
      seconds: Math.round(this.elapsed), meters: Math.round(this.distance), strokes: this.strokes,
      avgHr: this.hrN ? Math.round(this.hrSum / this.hrN) : 0, maxHr: this.hrMax,
    };
  }

  _setRes(level) {
    level = Math.max(1, Math.min(15, level));
    this.targetRes = level;
    this.resSetAt = this.elapsed; // the rower reports the new level ~6 s later
    if (this.rower && this.rower.connected) this.rower.setResistance(level);
  }

  _nextStep() {
    this.stepIdx++; this.stepElapsed = 0; this.resOffset = 0;
    if (this.stepIdx >= this.def.steps.length) { this._finish(); return; }
    const s = this.step;
    if (this.isRow) this._setRes(s.res);
    Speaker.say(s.say);
    this.lastCoachAt = this.elapsed;
  }

  _finish() {
    const min = Math.round(this.elapsed / 60);
    let msg = `Antrenament terminat. Bravo! Ai lucrat ${ro(min, 'minut', 'minute')}.`;
    if (this.isRow && this.distance > 50) msg = `Antrenament terminat. Bravo! Ai vâslit ${ro(Math.round(this.distance / 10) * 10, 'metru', 'metri')} în ${ro(min, 'minut', 'minute')}.`;
    Speaker.say(msg);
    this.stop(true);
  }

  _tick() {
    if (this.paused || this.done) return;
    this.elapsed++; this.stepElapsed++;
    const d = this.data;
    if (this.isRow && d) {
      if (d.pace > 0 && this.elapsed - this.lastStrokeAt < 8) this.distance += 500 / d.pace;
      if (d.hr > 30) { this.hrSum += d.hr; this.hrN++; this.hrMax = Math.max(this.hrMax, d.hr); }
    }
    this._coach();
    if (this.stepRemaining <= 0) this._nextStep();
    if (!this.done) this.onUpdate(this);
  }

  _coach() {
    const s = this.step; if (!s) return;
    const rem = this.stepRemaining;
    const next = this.def.steps[this.stepIdx + 1];
    if (rem === 10 && s.sec >= 30) { Speaker.say(next ? `Încă zece secunde. Urmează: ${next.name}.` : 'Încă zece secunde.'); this.lastCoachAt = this.elapsed; return; }
    if (!this.saidHalf && this.elapsed >= this.total / 2) { this.saidHalf = true; Speaker.say('Ai trecut de jumătate. Bravo!'); this.lastCoachAt = this.elapsed; return; }
    if (!this.isRow) return;

    const d = this.data;
    const limit = this.settings.hrLimit;
    // Heart rate safety
    if (d && d.hr > 30 && limit) {
      if (d.hr > limit + 15) {
        this.pause();
        Speaker.say('Pulsul e prea mare. Oprește-te și odihnește-te. Apasă Continuă când te simți bine.', true);
        return;
      }
      if (d.hr > limit && this.elapsed - this.lastHrActionAt > 60) {
        this.lastHrActionAt = this.elapsed;
        this.resOffset -= 2;
        this._setRes(s.res + this.resOffset);
        Speaker.say('Pulsul e puțin cam mare. Ușurez rezistența. Respiră liniștit și vâslește mai rar.');
        this.lastCoachAt = this.elapsed;
        return;
      }
    }
    if (this.stepElapsed < 25 || this.elapsed - this.lastCoachAt < 25) return;
    // Stopped rowing
    if (this.elapsed - this.lastStrokeAt > 20) {
      Speaker.say('Când ești gata, continuă să vâslești. Ușor, fără grabă.');
      this.lastCoachAt = this.elapsed; return;
    }
    if (!d || !d.spm) return;
    if (d.spm > s.spm[1] + 2) { Speaker.say('Mai rar. Trage hotărât, apoi revino încet spre pedale.'); this.lastCoachAt = this.elapsed; return; }
    if (d.spm < s.spm[0] - 3) { Speaker.say('Poți trage puțin mai des, dacă te simți bine.'); this.lastCoachAt = this.elapsed; return; }
    if (this.elapsed - this.lastCoachAt > 90) {
      const tips = ['Foarte bine. Picioarele fac cea mai mare parte din efort.', 'Spatele drept, umerii jos și relaxați.', 'Respiră regulat. Expiră la tragere.', 'Bine! Ritmul e foarte bun.'];
      Speaker.say(tips[Math.floor(this.elapsed / 90) % tips.length]);
      this.lastCoachAt = this.elapsed;
    }
  }
}
