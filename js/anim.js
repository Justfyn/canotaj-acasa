// Side-view rowing figure. A pose is { seat x, torso lean in degrees (+ forward), arms 0 straight .. 1 pulled in };
// joints are solved from fixed limb lengths, so limbs never stretch between poses.
'use strict';

const BODY = {
  foot: [330, 162], hipY: 132, chain: [350, 128],
  thigh: 60, shin: 62, torso: 70, neck: 20, upper: 42, fore: 40,
};
const POSES = {
  catch:    { seat: 266, lean: 18, arms: 0 },   // knees bent, shins near vertical (12°), arms straight (167°)
  legs:     { seat: 214, lean: 22, arms: 0 },   // legs pushed, body still forward
  body:     { seat: 214, lean: -15, arms: 0 },  // body swung slightly back
  finish:   { seat: 214, lean: -15, arms: 1 },  // handle to the lower ribs
  armsAway: { seat: 214, lean: -15, arms: 0 },
  bodyOver: { seat: 214, lean: 22, arms: 0 },
  slide:    { seat: 266, lean: 18, arms: 0 },   // knees bend last, slide slowly
};
const PHASE_LABEL = {
  catch: 'Poziția de start', legs: 'Picioarele', body: 'Corpul', finish: 'Brațele',
  armsAway: 'Întâi brațele', bodyOver: 'Apoi corpul', slide: 'Apoi genunchii, încet',
};
// Each sequence: [pose, seconds to reach it from the previous one]. Drive ~1 s, recovery ~2 s.
const SEQUENCES = {
  catch: [['catch', 1]],
  legs: [['catch', 0.8], ['legs', 1.0], ['legs', 0.6], ['catch', 0.01]],
  drive: [['legs', 0.8], ['body', 0.5], ['finish', 0.6], ['finish', 0.7], ['legs', 0.01]],
  recovery: [['finish', 0.8], ['armsAway', 0.6], ['bodyOver', 0.6], ['slide', 1.3], ['slide', 0.6], ['finish', 0.01]],
  full: [['catch', 0.3], ['legs', 0.45], ['body', 0.25], ['finish', 0.3], ['armsAway', 0.4], ['bodyOver', 0.4], ['slide', 1.2]],
};

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = a => Math.hypot(a[0], a[1]);
const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

// Middle joint of a two-part limb from a to b. up: the joint with the smaller y (knee); else the lower one (elbow).
function joint(a, b, l1, l2, up) {
  const d = Math.min(len(sub(b, a)), l1 + l2 - 0.01);
  const u = mul(sub(b, a), 1 / (len(sub(b, a)) || 1));
  const cos = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const al = Math.acos(cos);
  const rot = s => [u[0] * Math.cos(s * al) - u[1] * Math.sin(s * al), u[0] * Math.sin(s * al) + u[1] * Math.cos(s * al)];
  const j1 = add(a, mul(rot(1), l1)), j2 = add(a, mul(rot(-1), l1));
  return (j1[1] < j2[1]) === up ? j1 : j2;
}

function solve(p) {
  const B = BODY, a = p.lean * Math.PI / 180;
  const dir = [Math.sin(a), -Math.cos(a)];          // hip → shoulder
  const fwd = [Math.cos(a), Math.sin(a)];           // towards the feet, across the torso
  const hip = [p.seat, B.hipY];
  const knee = joint(hip, B.foot, B.thigh, B.shin, true);
  const shoulder = add(hip, mul(dir, B.torso));
  const head = add(hip, mul(dir, B.torso + B.neck));
  const toChain = sub(B.chain, shoulder);
  const reach = Math.min(B.upper + B.fore - 0.5, len(toChain) - 6);
  const out = add(shoulder, mul(toChain, reach / len(toChain)));            // arms straight towards the handle
  const ribs = add(add(hip, mul(dir, B.torso * 0.55)), mul(fwd, 14));       // handle at the lower ribs
  const hand = add(mul(out, 1 - p.arms), mul(ribs, p.arms));
  const elbow = joint(shoulder, hand, B.upper, B.fore, false);
  return { hip, knee, shoulder, head, hand, elbow };
}

class RowerFigure {
  constructor(svg) {
    this.svg = svg; this.seq = SEQUENCES.full; this.t0 = performance.now(); this.raf = null;
    svg.setAttribute('viewBox', '0 0 400 200');
    svg.innerHTML = `
      <rect x="40" y="172" width="320" height="8" rx="4" fill="#9aa5b1"/>
      <rect x="352" y="112" width="44" height="68" rx="10" fill="#4a5560"/>
      <circle cx="374" cy="138" r="15" fill="#2c343c"/>
      <rect x="324" y="148" width="12" height="26" rx="3" fill="#4a5560"/>
      <line id="chain" stroke="#2c343c" stroke-width="3"/>
      <rect id="seat" width="52" height="10" rx="4" fill="#2c343c"/>
      <polyline id="leg" fill="none" stroke="#1f6feb" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
      <line id="torso" stroke="#1f6feb" stroke-width="18" stroke-linecap="round"/>
      <polyline id="arm" fill="none" stroke="#3b8cff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
      <circle id="head" r="14" fill="#f2c9a0"/>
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
        for (const j in target) out[j] = prev[j] + (target[j] - prev[j]) * k;
        return { pose: out, label: PHASE_LABEL[name] };
      }
      t -= dur; prev = target;
    }
    return { pose: POSES.catch, label: '' };
  }
  _draw() {
    const { pose, label } = this._poseAt((performance.now() - this.t0) / 1000);
    const p = solve(pose);
    const set = (id, attrs) => { const e = this.el(id); for (const k in attrs) e.setAttribute(k, attrs[k]); };
    const pts = a => a.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ');
    set('seat', { x: p.hip[0] - 26, y: BODY.hipY + 6 });
    set('leg', { points: pts([p.hip, p.knee, BODY.foot]) });
    set('torso', { x1: p.hip[0], y1: p.hip[1], x2: p.shoulder[0], y2: p.shoulder[1] });
    set('arm', { points: pts([p.shoulder, p.elbow, p.hand]) });
    set('head', { cx: p.head[0], cy: p.head[1] });
    set('handle', { x: p.hand[0] - 4, y: p.hand[1] - 11 });
    set('chain', { x1: p.hand[0], y1: p.hand[1], x2: BODY.chain[0] + 10, y2: BODY.chain[1] });
    if (this.onPhase && label !== this._lastLabel) { this._lastLabel = label; this.onPhase(label); }
  }
}
