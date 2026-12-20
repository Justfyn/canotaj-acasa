// Domyos Rower 500B (console C3.2) over Web Bluetooth. Protocol reverse-engineered and tested 2026-12-20.
// Data: 26-byte frames f0 bc ..., ~4 per second, last byte = sum mod 256.
// Commands: echoed by the console with cmd + 0x10. Frames > 20 bytes go in 20-byte pieces,
// written back to back without response (with response, the console often drops the frame).
// Notifications may arrive split (20-byte MTU on Android), so frames are reassembled.
'use strict';

const UART_SERVICE = '49535343-fe7d-4ae5-8fa9-9fafd205e455';
const UART_TX = '49535343-8841-43f4-a8d4-ecbe34729bb3'; // we write
const UART_RX = '49535343-1e4d-4bd9-ba61-23c647249616'; // rower notifies

const sleep = ms => new Promise(r => setTimeout(r, ms));
const ffs = n => Array(n).fill('ff').join(' ');
const bytes = s => Uint8Array.from(s.trim().split(/\s+/).map(x => parseInt(x, 16)));
const sum8 = (b, n) => { let s = 0; for (let i = 0; i < n; i++) s += b[i]; return s & 0xff; };
const clampRes = l => Math.max(1, Math.min(15, Math.round(l)));

// Handshake + "start workout" (all echoed by the console). Resets the console's counters.
const HANDSHAKE = [
  'f0 c8 01 b9', 'f0 c9 b9', 'f0 a3 93', 'f0 a4 94', 'f0 a5 95', 'f0 ab 9b', 'f0 c4 03 b7',
  `f0 ad ${ffs(16)} 01 ff ff ff 8b`,
  `f0 cb 02 00 08 ${ffs(13)} 01 00 00 01 ff ff ff ff b6`,
  `f0 ad ff ff 00 05 ${ffs(7)} 00 00 ff ff ff 01 ff ff ff 94`,
  `f0 cb ${ffs(12)} 01 00 14 01 ff ff ff ff ff ff ff ff bd`,
].map(bytes);

function resistanceFrame(level) {
  const f = bytes(`f0 ad ${ffs(8)} 00 ${ffs(7)} 01 ff ff ff 00`); // index 17 must be ff
  f[10] = level;
  f[22] = sum8(f, 22);
  return f;
}

function parseData(b) {
  return {
    at: Date.now(),
    strokes: (b[2] << 8) | b[3],
    powerW: ((b[4] << 8) | b[5]) / 1000,
    pace: (b[6] << 8) | b[7],          // seconds per 500 m, 0 = stopped
    spm: b[9],
    kcal: (b[10] << 8) | b[11],
    resistance: b[14],                  // updates ~6.5 s after a resistance command
    hr: b[18],                          // 0 = no strap signal (frequent dropouts)
    button: b[22],                      // 8 = up, 9 = down pressed on the console
  };
}

// Joins notification pieces into whole frames. Only f0 bc (data) and f0 bd (resistance echo) are kept.
const FRAME_LEN = { 0xbc: 26, 0xbd: 23 };
class FrameAssembler {
  constructor() { this.buf = []; }
  push(chunk) {
    for (const x of chunk) this.buf.push(x);
    const out = [];
    while (this.buf.length) {
      const i = this.buf.indexOf(0xf0);
      if (i < 0) { this.buf.length = 0; break; }
      if (i > 0) this.buf.splice(0, i);
      if (this.buf.length < 2) break;
      const len = FRAME_LEN[this.buf[1]];
      if (!len) { this.buf.shift(); continue; }          // a reply we don't use: resync
      if (this.buf.length < len) break;                  // wait for the rest
      const f = Uint8Array.from(this.buf.slice(0, len));
      if (sum8(f, len - 1) === f[len - 1]) { out.push(f); this.buf.splice(0, len); }
      else this.buf.shift();                             // corrupt or lost piece: resync
    }
    if (this.buf.length > 128) this.buf = this.buf.slice(-64);
    return out;
  }
}

class DomyosRower extends EventTarget {
  constructor() {
    super();
    this.device = null; this.tx = null; this.rx = null;
    this.q = Promise.resolve(); this.resChain = Promise.resolve();
    this.asm = new FrameAssembler(); this.echoWaiters = [];
    this.wantConnected = false; this.sessionActive = false; this.abortSession = false;
    this.wantedRes = null; this.confirmedRes = null; this.lastDataAt = 0;
    this.state = 'disconnected'; this.reconnecting = false; this.needPicker = false;
    this._onValue = this._onValue.bind(this);
  }
  static supported() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }
  get connected() { return !!(this.device && this.device.gatt && this.device.gatt.connected && this.tx); }
  _status(s) { this.state = s; this.dispatchEvent(new CustomEvent('status', { detail: s })); }

  // Needs a user tap: Chrome shows the device picker. Nothing may be awaited before requestDevice.
  async connect() {
    if (this.device && this.device.gatt.connected) { this.wantConnected = false; this.device.gatt.disconnect(); }
    const dev = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Domyos' }], optionalServices: [UART_SERVICE],
    });
    if (dev !== this.device) dev.addEventListener('gattserverdisconnected', () => { if (dev === this.device) this._onDisconnect(); });
    this.device = dev; this.wantConnected = true; this.needPicker = false;
    await this._open();
  }

  async _open() {
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(UART_SERVICE);
    const tx = await svc.getCharacteristic(UART_TX);
    const rx = await svc.getCharacteristic(UART_RX);
    if (this.rx) this.rx.removeEventListener('characteristicvaluechanged', this._onValue);
    rx.addEventListener('characteristicvaluechanged', this._onValue);
    await rx.startNotifications();
    this.rx = rx; this.asm = new FrameAssembler(); this.tx = tx; this.lastDataAt = Date.now();
    this._status('connected');
  }

  _onValue(e) {
    const v = e.target.value;
    for (const f of this.asm.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))) {
      if (f[1] === 0xbc) { this.lastDataAt = Date.now(); this.dispatchEvent(new CustomEvent('data', { detail: parseData(f) })); }
      else if (f[1] === 0xbd) this._onEcho(f);
    }
  }

  _onDisconnect() {
    this.tx = null;
    this._failEchoes();
    if (!this.wantConnected) { this._status('disconnected'); return; }
    this._reconnectLoop();
  }

  // Keeps trying for about 1.5 minutes, then reports 'failed'.
  async _reconnectLoop() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this._status('reconnecting');
    for (const d of [1000, 2000, 3000, 5000, 5000, 5000, 10000, 10000, 10000, 10000, 10000, 10000]) {
      if (!this.wantConnected || this.connected) break;
      await sleep(d);
      if (!this.wantConnected || this.connected) break;
      try { await this._open(); await this._restore(); break; } catch (e) { /* retry */ }
    }
    this.reconnecting = false;
    if (this.wantConnected && !this.connected) this._status('failed');
  }

  // "Reconectează" button or a later "Conectează": reuses the device, no picker. Resolves true when connected.
  async reconnect() {
    if (!this.device) return false;
    this.wantConnected = true;
    if (this.connected && Date.now() - this.lastDataAt < 5000) return true;
    if (this.connected) this.device.gatt.disconnect();   // connected but silent: start over
    else this._reconnectLoop();
    for (let i = 0; i < 60 && this.wantConnected; i++) {  // wait up to 30 s for the loop
      if (this.connected && this.state === 'connected') return true;
      if (this.state === 'failed') return false;
      await sleep(500);
    }
    return this.connected;
  }

  // After a reconnect the console needs the session again, then the wanted level.
  async _restore() {
    if (this.sessionActive) await this.startSession();
    if (this.wantedRes) { this.confirmedRes = null; await this.setResistance(this.wantedRes); }
  }

  disconnect() {
    this.wantConnected = false;
    if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
  }

  // Writes are serialized; a failed write doesn't block the ones after it.
  _write(frame) {
    const p = this.q.catch(() => {}).then(async () => {
      const tx = this.tx;
      if (!tx) throw new Error('not connected');
      for (let o = 0; o < frame.length; o += 20) {
        const piece = frame.slice(o, o + 20);
        if (tx.writeValueWithoutResponse) await tx.writeValueWithoutResponse(piece);
        else await tx.writeValue(piece);
      }
    });
    this.q = p;
    return p;
  }

  _waitEcho(match, ms) {
    let w;
    const promise = new Promise(resolve => {
      w = { match, resolve, timer: setTimeout(() => this._settle(w, false), ms) };
      this.echoWaiters.push(w);
    });
    w.promise = promise;
    return w;
  }
  _settle(w, ok) {
    const i = this.echoWaiters.indexOf(w);
    if (i < 0) return;
    this.echoWaiters.splice(i, 1); clearTimeout(w.timer); w.resolve(ok);
  }
  _onEcho(f) { for (const w of [...this.echoWaiters]) if (w.match(f)) this._settle(w, true); }
  _failEchoes() { for (const w of [...this.echoWaiters]) this._settle(w, false); }

  async startSession() {
    this.sessionActive = true; this.abortSession = false;
    for (const f of HANDSHAKE) {
      if (this.abortSession) return;
      await this._write(f);
      await sleep(150);
    }
    await sleep(300);
  }
  endSession() { this.sessionActive = false; this.abortSession = true; }

  // Last request wins: rapid taps collapse into the newest level. Resolves true when the console echoed it.
  setResistance(level) {
    level = clampRes(level);
    this.wantedRes = level;
    this.resChain = this.resChain.then(() => this._applyRes()).catch(() => {});
    return this.resChain.then(() => this.confirmedRes === level);
  }
  async _applyRes() {
    let tries = 0, last = null;
    for (;;) {
      const lvl = this.wantedRes;
      if (lvl === null || lvl === this.confirmedRes) return;
      if (lvl !== last) { tries = 0; last = lvl; }
      if (tries >= 3 || !this.tx) return;
      tries++;
      this.confirmedRes = null;   // once a command is out, the level is unknown until the console echoes one
      const w = this._waitEcho(f => f[10] === lvl, 800);
      try { await this._write(resistanceFrame(lvl)); } catch (e) { this._settle(w, false); return; }
      if (await w.promise) this.confirmedRes = lvl;
    }
  }
  resend(level) { this.confirmedRes = null; return this.setResistance(level || this.wantedRes || 1); }
  adoptLevel(level) { this.wantedRes = this.confirmedRes = level; } // changed with the console's own buttons
}

// Demo machine for trying the app without the rower.
// Test hooks: hrMode 'normal' | 'high' | 'none', silent (no data), button (8/9 = console button).
class SimRower extends EventTarget {
  constructor() {
    super(); this.timer = null; this.res = 1; this.strokes = 0; this.hr = 72; this.t = 0;
    this.paused = false; this.hrMode = 'normal'; this.silent = false; this.button = 0; this.state = 'disconnected';
  }
  static supported() { return true; }
  get connected() { return !!this.timer; }
  async connect() { if (!this.timer) this.timer = setInterval(() => this._tick(), 300); this.state = 'connected'; this.dispatchEvent(new CustomEvent('status', { detail: 'connected' })); }
  async reconnect() { await this.connect(); return true; }
  disconnect() { clearInterval(this.timer); this.timer = null; this.state = 'disconnected'; this.dispatchEvent(new CustomEvent('status', { detail: 'disconnected' })); }
  async startSession() { this.strokes = 0; await sleep(300); }
  endSession() {}
  async setResistance(level) { this.res = clampRes(level); return true; }
  resend(level) { return this.setResistance(level || this.res); }
  adoptLevel(level) { this.res = level; }
  _tick() {
    if (this.silent) return;
    this.t += 0.3;
    const rowing = !this.paused;
    const spm = rowing ? Math.round(19 + 2 * Math.sin(this.t / 7)) : 0;
    this.strokes += spm / 60 * 0.3;
    const pace = rowing ? Math.round(330 - this.res * 9 + 10 * Math.sin(this.t / 5)) : 0;
    const target = this.hrMode === 'high' ? 140 : (rowing ? 82 + this.res * 3 : 70);
    this.hr += (target - this.hr) * (this.hrMode === 'high' ? 0.2 : 0.01);
    const v = pace ? 500 / pace : 0;
    this.dispatchEvent(new CustomEvent('data', { detail: {
      at: Date.now(), strokes: Math.floor(this.strokes), powerW: 2.8 * v * v * v, pace, spm, kcal: 0,
      resistance: this.res, hr: this.hrMode === 'none' ? 0 : Math.round(this.hr), button: this.button,
    } }));
  }
}
