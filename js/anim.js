// Side-view rowing figure. Poses are joint positions; frames are interpolated between them.
'use strict';

const POSES = {
  catch:   { hip: [250, 150], knee: [298, 102], shoulder: [292, 84], elbow: [318, 102], hand: [342, 118], head: [306, 64] },
  legs:    { hip: [175, 150], knee: [248, 138], shoulder: [205, 80], elbow: [235, 100], hand: [262, 116], head: [218, 60] },
  finish:  { hip: [165, 150], knee: [245, 147], shoulder: [145, 82], elbow: [130, 118], hand: [182, 112], head: [143, 60] },
  armsOut: { hip: [168, 150], knee: [246, 147], shoulder: [205, 82], elbow: [235, 100], hand: [262, 116], head: [218, 62] },
};
const FOOT = [338, 160];

// Each sequence: [pose, seconds to reach it from the previous one]
const SEQUENCES = {
  catch: [['catch', 1]],
  legs: [['catch', 0.8], ['legs', 1.0], ['legs', 0.6], ['catch', 0.01]],
  drive: [['legs', 0.8], ['finish', 1.0], ['finish', 0.6], ['legs', 0.01]],
  recovery: [['finish', 0.8], ['armsOut', 0.9], ['catch', 1.4], ['catch', 0.6], ['finish', 0.01]],
  full: [['catch', 0.3], ['legs', 0.6], ['finish', 0.4], ['armsOut', 0.7], ['catch', 1.3]],
};
const PHASE_LABEL = { catch: 'Start', legs: 'Picioarele', finish: 'Corpul și brațele', armsOut: 'Revenire' };

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

class RowerFigure {
  constructor(svg) {
    this.svg = svg; this.seq = SEQUENCES.full; this.t0 = performance.now(); this.raf = null;
    svg.setAttribute('viewBox', '0 0 400 200');
    svg.innerHTML = `
      <rect x="40" y="168" width="330" height="8" rx="4" fill="#9aa5b1"/>
      <rect x="330" y="120" width="60" height="56" rx="10" fill="#4a5560"/>
      <circle cx="362" cy="140" r="16" fill="#2c343c"/>
      <rect x="326" y="150" width="14" height="18" fill="#4a5560"/>
      <line id="chain" stroke="#2c343c" stroke-width="3"/>
      <rect id="seat" width="56" height="10" rx="4" fill="#2c343c"/>
      <polyline id="leg" fill="none" stroke="#1f6feb" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
      <line id="torso" stroke="#1f6feb" stroke-width="18" stroke-linecap="round"/>
      <polyline id="arm" fill="none" stroke="#3b8cff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
      <circle id="head" r="15" fill="#f2c9a0"/>
      <rect id="handle" width="8" height="22" rx="3" fill="#111"/>`;
    this.el = id => svg.querySelector('#' + id);
  }
  play(name) { this.seq = SEQUENCES[name] || SEQUENCES.full; this.t0 = performance.now(); if (!this.raf) this._loop(); }
  stop() { cancelAnimationFrame(this.raf); this.raf = null; }
  _loop() { this.raf = requestAnimationFrame(() => { this._draw(); this._loop(); }); }
  _poseAt(sec) {
    const seq = this.seq;
    const total = seq.reduce((a, s) => a + s[1], 0);
    let t = sec % total, prev = POSES[seq[seq.length - 1][0]];
    for (const [name, dur] of seq) {
      const target = POSES[name];
      if (t <= dur) {
        const k = ease(dur ? t / dur : 1), out = {};
        for (const j in target) out[j] = lerp(prev[j], target[j], k);
        return { pose: out, label: PHASE_LABEL[name] };
      }
      t -= dur; prev = target;
    }
    return { pose: POSES.catch, label: '' };
  }
  _draw() {
    const { pose: p, label } = this._poseAt((performance.now() - this.t0) / 1000);
    const set = (id, attrs) => { const e = this.el(id); for (const k in attrs) e.setAttribute(k, attrs[k]); };
    const pts = a => a.map(q => q.join(',')).join(' ');
    set('seat', { x: p.hip[0] - 28, y: 158 });
    set('leg', { points: pts([p.hip, p.knee, FOOT]) });
    set('torso', { x1: p.hip[0], y1: p.hip[1], x2: p.shoulder[0], y2: p.shoulder[1] });
    set('arm', { points: pts([p.shoulder, p.elbow, p.hand]) });
    set('head', { cx: p.head[0], cy: p.head[1] });
    set('handle', { x: p.hand[0] - 4, y: p.hand[1] - 11 });
    set('chain', { x1: p.hand[0], y1: p.hand[1], x2: 350, y2: 138 });
    if (this.onPhase && label !== this._lastLabel) { this._lastLabel = label; this.onPhase(label); }
  }
}
