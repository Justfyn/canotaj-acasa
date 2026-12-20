// Domyos Rower 500B (console C3.2) over Web Bluetooth. Protocol reverse-engineered and tested 2026-12-20.
// Data: 26-byte notifications f0 bc ..., ~4 per second, last byte = sum mod 256.
// Commands: echoed by the console with cmd + 0x10. Frames > 20 bytes go in 20-byte pieces,
// written back to back without response (with response, the console often drops the frame).
'use strict';

const UART_SERVICE = '49535343-fe7d-4ae5-8fa9-9fafd205e455';
const UART_TX = '49535343-8841-43f4-a8d4-ecbe34729bb3'; // we write
const UART_RX = '49535343-1e4d-4bd9-ba61-23c647249616'; // rower notifies

const sleep = ms => new Promise(r => setTimeout(r, ms));
const ffs = n => Array(n).fill('ff').join(' ');
const bytes = s => Uint8Array.from(s.trim().split(/\s+/).map(x => parseInt(x, 16)));
const sum8 = (b, n) => { let s = 0; for (let i = 0; i < n; i++) s += b[i]; return s & 0xff; };

// Handshake + "start workout" (all echoed by the console). Resets console counters.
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

function parsePacket(b) {
  if (b.length !== 26 || b[0] !== 0xf0 || b[1] !== 0xbc || sum8(b, 25) !== b[25]) return null;
  return {
    strokes: (b[2] << 8) | b[3],
    powerW: ((b[4] << 8) | b[5]) / 1000,
    pace: (b[6] << 8) | b[7],          // seconds per 500 m, 0 = stopped
    spm: b[9],
    kcal: (b[10] << 8) | b[11],
    resistance: b[14],
    hr: b[18],                          // 0 = no strap signal
    button: b[22],                      // 8 = up, 9 = down
  };
}

class DomyosRower extends EventTarget {
  constructor() { super(); this.device = null; this.tx = null; this.q = Promise.resolve(); this.echo = null; this.wantConnected = false; }
  static supported() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }
  get connected() { return !!(this.device && this.device.gatt && this.device.gatt.connected && this.tx); }

  async connect() {
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Domyos' }], optionalServices: [UART_SERVICE],
    });
    this.device.addEventListener('gattserverdisconnected', () => this._onDisconnect());
    this.wantConnected = true;
    await this._open();
  }

  async _open() {
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(UART_SERVICE);
    this.tx = await svc.getCharacteristic(UART_TX);
    const rx = await svc.getCharacteristic(UART_RX);
    rx.addEventListener('characteristicvaluechanged', e => {
      const v = e.target.value;
      this._onBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    });
    await rx.startNotifications();
    this.dispatchEvent(new CustomEvent('status', { detail: 'connected' }));
  }

  async _onDisconnect() {
    this.tx = null;
    this.dispatchEvent(new CustomEvent('status', { detail: 'disconnected' }));
    for (let i = 0; i < 5 && this.wantConnected; i++) {
      await sleep(1500);
      try {
        this.dispatchEvent(new CustomEvent('status', { detail: 'reconnecting' }));
        await this._open();
        return;
      } catch (e) { /* retry */ }
    }
  }

  disconnect() { this.wantConnected = false; if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); }

  _onBytes(b) {
    const d = parsePacket(b);
    if (d) { this.dispatchEvent(new CustomEvent('data', { detail: d })); return; }
    if (this.echo && b[0] === 0xf0 && b[1] === this.echo.cmd && (this.echo.check ? this.echo.check(b) : true)) {
      this.echo.resolve(true); this.echo = null;
    }
  }

  // Pieces go back to back without response, or the console drops the frame.
  _write(frame) {
    this.q = this.q.then(async () => {
      if (!this.tx) throw new Error('not connected');
      for (let o = 0; o < frame.length; o += 20) {
        const piece = frame.slice(o, o + 20);
        if (this.tx.writeValueWithoutResponse) await this.tx.writeValueWithoutResponse(piece);
        else await this.tx.writeValue(piece);
      }
    });
    return this.q;
  }

  _waitEcho(cmd, check, ms) {
    return new Promise(resolve => {
      this.echo = { cmd, check, resolve };
      setTimeout(() => { if (this.echo && this.echo.resolve === resolve) { this.echo = null; resolve(false); } }, ms);
    });
  }

  async startSession() {
    for (const f of HANDSHAKE) { await this._write(f); await sleep(150); }
    await sleep(300);
  }

  async setResistance(level) {
    level = Math.max(1, Math.min(15, Math.round(level)));
    for (let attempt = 0; attempt < 3; attempt++) {
      const echoed = this._waitEcho(0xbd, b => b[10] === level, 800);
      try { await this._write(resistanceFrame(level)); } catch (e) { return false; }
      if (await echoed) return true;
    }
    return false;
  }
}

// Demo machine for trying the app without the rower.
class SimRower extends EventTarget {
  constructor() { super(); this.timer = null; this.res = 1; this.strokes = 0; this.hr = 72; this.t = 0; this.paused = false; }
  get connected() { return !!this.timer; }
  async connect() {
    this.timer = setInterval(() => this._tick(), 300);
    this.dispatchEvent(new CustomEvent('status', { detail: 'connected' }));
  }
  disconnect() { clearInterval(this.timer); this.timer = null; this.dispatchEvent(new CustomEvent('status', { detail: 'disconnected' })); }
  async startSession() { this.strokes = 0; }
  async setResistance(level) { this.res = Math.max(1, Math.min(15, level)); return true; }
  _tick() {
    this.t += 0.3;
    const rowing = !this.paused;
    const spm = rowing ? Math.round(19 + 2 * Math.sin(this.t / 7)) : 0;
    this.strokes += spm / 60 * 0.3;
    const pace = rowing ? Math.round(330 - this.res * 9 + 10 * Math.sin(this.t / 5)) : 0;
    this.hr += ((rowing ? 82 + this.res * 3 : 70) - this.hr) * 0.01;
    const v = pace ? 500 / pace : 0;
    this.dispatchEvent(new CustomEvent('data', { detail: {
      strokes: Math.floor(this.strokes), powerW: 2.8 * v * v * v, pace, spm, kcal: 0,
      resistance: this.res, hr: Math.round(this.hr), button: 0,
    } }));
  }
}
