// All sound is synthesised with Web Audio: engine, sirens, foghorns and three radio stations that write themselves.
import { clamp, lerp, pick } from './math.js';

const hz = m => 440 * 2 ** ((m - 69) / 12);
/** Stations: chords as MIDI notes, plus sixteen-step drum patterns. */
const STATIONS = [
  { name: 'KFOG-ish 104.5 · Surf & Garage', bpm: 152, wave: 'sawtooth', chords: [[40, 52, 55, 59], [45, 57, 60, 64], [40, 52, 55, 59], [47, 59, 63, 66]], kick: 'x.....x.x.x.....', snare: '....x..x....x...', hat: 'x.x.x.x.x.x.x.x.', bass: 'x.x.x.x.x.x.xx.x', lead: 0.55, scale: [64, 67, 69, 71, 74, 76, 79], cut: 1900 },
  { name: 'Bay 88.1 · Slow Slaps', bpm: 94, wave: 'square', chords: [[33, 57, 60, 64], [33, 57, 60, 64], [29, 53, 57, 60], [31, 55, 59, 62]], kick: 'x..x..x...x.x...', snare: '....x.......x..x', hat: 'xxx.xxx.xxx.xxxx', bass: 'x..x..x...x.....', lead: 0.25, scale: [69, 72, 74, 76, 79], cut: 700 },
  { name: 'Radio Karl 90.3 · Fog Lounge', bpm: 78, wave: 'triangle', chords: [[38, 57, 60, 65], [43, 55, 59, 65], [36, 55, 59, 64], [45, 55, 60, 64]], kick: 'x.......x.x.....', snare: '....x.......x...', hat: '..x...x...x...x.', bass: 'x.....x.x.......', lead: 0.35, scale: [67, 69, 72, 74, 76, 79, 81], cut: 1100 },
];

/** Car horns are two notes about a major third apart; bigger vehicles sit lower. Hz. */
const HORNS = { hatch: [440, 554], robo: [466, 587], sedan: [405, 510], taxi: [415, 523], sports: [420, 528], police: [400, 504], muscle: [349, 440], suv: [360, 452], van: [311, 392], bus: [233, 294, 370] };
/** How other drivers honk: [seconds on, seconds off] per tap. */
const HONKS = [[[0.13, 0.09], [0.2, 0]], [[0.3, 0]], [[0.12, 0.08], [0.12, 0.08], [0.4, 0]], [[0.85, 0]]];

export class GameAudio {
  constructor() { this.on = false; this.station = 0; this.vol = 0.7; this.music = 0.6; this.step = 0; }
  start() {
    if (this.on) { this.ctx.resume?.(); return; } const C = window.AudioContext || window.webkitAudioContext; if (!C) return; const c = this.ctx = new C(); this.on = true;
    this.out = c.createDynamicsCompressor(); this.master = c.createGain(); this.master.gain.value = this.vol; this.out.connect(this.master).connect(c.destination); this.radio = c.createGain(); this.radio.gain.value = 0; this.radio.connect(this.out);
    const n = this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // A short slap off the buildings, for horns.
    this.echo = c.createGain(); this.echo.gain.value = 0.22; const dl = c.createDelay(0.5), df = c.createBiquadFilter(), fb = c.createGain(); dl.delayTime.value = 0.12; df.type = 'lowpass'; df.frequency.value = 1700; fb.gain.value = 0.3; this.echo.connect(dl).connect(df).connect(this.out); df.connect(fb).connect(dl);
    const loop = (type, f, q) => { const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = n; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0; s.connect(b).connect(g).connect(this.out); s.start(); return { b, g }; };
    this.wind = loop('lowpass', 420, 0.4); this.skid = loop('bandpass', 1500, 2.2);
    this.eng = { a: c.createOscillator(), b: c.createOscillator(), f: c.createBiquadFilter(), g: c.createGain() }; this.eng.a.type = 'sawtooth'; this.eng.b.type = 'square'; this.eng.f.type = 'lowpass'; this.eng.g.gain.value = 0; this.eng.a.connect(this.eng.f); this.eng.b.connect(this.eng.f); this.eng.f.connect(this.eng.g).connect(this.out); this.eng.a.start(); this.eng.b.start();
    this.sir = { o: c.createOscillator(), g: c.createGain() }; this.sir.o.type = 'triangle'; this.sir.g.gain.value = 0; this.sir.o.connect(this.sir.g).connect(this.out); this.sir.o.start(); this.nextT = c.currentTime + 0.1;
  }
  setVolume(v) { this.vol = v; if (this.on) this.master.gain.value = v; }
  /** Per-frame: engine note, siren, skid and the radio sequencer. */
  update(g, dt, paused) {
    if (!this.on) return; const c = this.ctx, t = c.currentTime, set = (p, v, k = 0.06) => p.setTargetAtTime(v, t, k); const v = g?.player.car; this.g = g;
    if (this.held && (paused || !v || !g.input?.down('horn'))) { this.held(); this.held = null; }
    if (paused || !g) { set(this.eng.g.gain, 0); set(this.sir.g.gain, 0); set(this.skid.g.gain, 0); set(this.wind.g.gain, 0.01); set(this.radio.gain, 0); this.sequence(false); return; }
    if (v && !v.dead) { const s = Math.abs(v.forward) / v.spec.top, gear = Math.min(4, Math.floor(s * 5)), rpm = v.kind === 'robo' ? 0.4 + s * 2.4 : 0.28 + (s * 5 - gear) * 0.55 + gear * 0.1, base = v.spec.len > 7 ? 38 : v.kind === 'robo' ? 210 : 58; set(this.eng.a.frequency, base * (1 + rpm * 2.1)); set(this.eng.b.frequency, base * 0.5 * (1 + rpm * 2.1)); set(this.eng.f.frequency, 260 + rpm * 900 + (g.input?.gas > 0 ? 500 : 0)); set(this.eng.g.gain, v.kind === 'cable' ? 0.015 : v.kind === 'robo' ? 0.02 : 0.05 + (g.input?.gas > 0 ? 0.035 : 0)); set(this.skid.g.gain, v.air <= 0 ? clamp((v.slip - 3) * 0.035, 0, 0.16) : 0); set(this.wind.g.gain, 0.012 + clamp(v.speed / 60, 0, 1) * 0.12); if (v.kind === 'cable' && Math.random() < dt * 0.4) this.bell(); }
    else { set(this.eng.g.gain, 0); set(this.skid.g.gain, 0); set(this.wind.g.gain, 0.02); }
    let best = 1e9; for (const q of g.vehicles) if (q.siren && !q.dead) best = Math.min(best, Math.hypot(q.x - g.focus.x, q.z - g.focus.z)); set(this.sir.g.gain, best < 260 ? 0.06 / (1 + best * 0.03) : 0, 0.15); this.sir.o.frequency.setTargetAtTime(g.time % 1.1 < 0.55 ? 960 : 700, t, 0.12);
    this.hornT = (this.hornT ?? 20) - dt; if (this.hornT < 0) { this.hornT = 22 + Math.random() * 30; if (g.fog > 0.45) this.foghorn(0.35); } set(this.radio.gain, v ? this.music * 0.5 : 0, 0.2); this.sequence(!!v);
  }
  radioOn() { /* gain follows the car in update() */ }
  nextStation() { this.station = (this.station + 1) % (STATIONS.length + 1); this.step = 0; return this.station === STATIONS.length ? 'Radio off' : STATIONS[this.station].name; }
  sequence(play) {
    const c = this.ctx, S = STATIONS[this.station]; if (!play || !S) { this.nextT = c.currentTime + 0.05; return; } if (this.nextT < c.currentTime - 0.2) this.nextT = c.currentTime + 0.05; const len = 60 / S.bpm / 4;
    while (this.nextT < c.currentTime + 0.18) {
      const k = this.step % 16, bar = Math.floor(this.step / 16), ch = S.chords[bar % S.chords.length], t = this.nextT + (k % 2 ? len * 0.12 : 0); if (this.station && k === 0 && bar % 8 === 0) this.mel = null;
      if (S.kick[k] === 'x') this.tone(t, 'sine', 130, 42, 0.16, 0.6, this.radio); if (S.snare[k] === 'x') { this.noise(t, 'highpass', 1400, 0.13, 0.3, this.radio); this.tone(t, 'triangle', 230, 150, 0.08, 0.2, this.radio); } if (S.hat[k] === 'x') this.noise(t, 'highpass', 7500, k % 4 === 2 ? 0.07 : 0.03, 0.12, this.radio);
      if (S.bass[k] === 'x') this.tone(t, S.wave === 'triangle' ? 'triangle' : 'sawtooth', hz(ch[0]), hz(ch[0]), len * 1.8, 0.3, this.radio, 480);
      if (this.station === 2 ? k === 0 || k === 10 : this.station === 1 ? k === 0 : k % 4 === 2) for (const n of ch.slice(1)) this.tone(t, S.wave, hz(n), hz(n), this.station ? len * 9 : len * 1.3, 0.075, this.radio, S.cut);
      // A four-bar lead phrase that repeats, then gets rewritten.
      if (bar % 16 >= 4) { if (!this.mel || (this.step % 256) === 64) this.mel = Array.from({ length: 64 }, (_, i) => (Math.random() < S.lead * (i % 2 ? 0.35 : 1) ? pick(S.scale) : 0)); const n = this.mel[this.step % 64]; if (n) this.tone(t, this.station === 1 ? 'triangle' : S.wave, hz(n), hz(n) * (this.station ? 1 : 1.004), len * 2.4, 0.1, this.radio, 2400); }
      this.nextT += len; this.step++;
    }
  }
  tone(t, type, f0, f1, len, vol, to = this.out, cut) { const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0008, t + len); if (cut) { const b = c.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = cut; o.connect(b).connect(g); } else o.connect(g); g.connect(to); o.start(t); o.stop(t + len + 0.02); }
  noise(t, type, f, len, vol, to = this.out, f1) { const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noiseBuf; b.type = type; b.frequency.setValueAtTime(f, t); if (f1) b.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len); s.connect(b).connect(g).connect(to); s.start(t, Math.random()); s.stop(t + len); }
  get t() { return this.ctx.currentTime; }
  shot(d) { if (this.on) { const v = 0.4 / (1 + d * 0.04); this.noise(this.t, 'lowpass', 5200, 0.16, v, this.out, 500); this.tone(this.t, 'square', 190, 60, 0.07, v * 0.5); } }
  boom(d) { if (this.on) { const v = 1.1 / (1 + d * 0.02); this.noise(this.t, 'lowpass', 1800, 1.4, v, this.out, 70); this.tone(this.t, 'sine', 95, 26, 0.9, v); } }
  crash(k, d) { if (this.on && this.t - (this.lc || 0) > 0.07) { this.lc = this.t; const v = k * 0.7 / (1 + d * 0.05); this.noise(this.t, 'bandpass', 900 + Math.random() * 900, 0.16 + k * 0.4, v); this.tone(this.t, 'square', 130, 50, 0.12, v * 0.4); if (k > 0.5) this.noise(this.t + 0.05, 'highpass', 4200, 0.4, v * 0.3); } }
  thud(k) { if (this.on) { this.tone(this.t, 'sine', 120, 40, 0.15, k * 0.7); this.noise(this.t, 'lowpass', 600, 0.1, k * 0.4); } }
  swing() { if (this.on) this.noise(this.t, 'bandpass', 700, 0.12, 0.15, this.out, 1600); }
  door() { if (this.on) { this.noise(this.t, 'lowpass', 500, 0.09, 0.5); this.tone(this.t, 'sine', 90, 60, 0.1, 0.4); } }
  splash() { if (this.on) this.noise(this.t, 'lowpass', 2500, 1.2, 0.6, this.out, 200); }
  spray() { if (this.on) this.noise(this.t, 'highpass', 5000, 0.9, 0.25); }
  ping() { if (this.on) { this.tone(this.t, 'sine', 880, 880, 0.12, 0.2); this.tone(this.t + 0.08, 'sine', 1320, 1320, 0.2, 0.2); } }
  bell() { if (this.on) for (const k of [0, 0.16, 0.42]) { this.tone(this.t + k, 'sine', 1240, 1236, 0.7, 0.12); this.tone(this.t + k, 'sine', 3130, 3120, 0.3, 0.05); } }
  blip(who) { if (this.on) { const f = { Mags: 260, Dez: 150, Noor: 330, Rafi: 190 }[who] || 220; for (let i = 0; i < 5; i++) this.tone(this.t + i * 0.075, 'triangle', f * (0.9 + Math.random() * 0.3), f, 0.06, 0.14, this.out, 900); } }
/** Sound a vehicle's horn. The player's lasts as long as the key is held; other drivers tap or lean on it. */
  horn(v, mine) {
    if (!this.on) return; if (v.kind === 'cable') return this.bell(); if (mine) { this.held?.(); this.held = this.hornVoice(v, this.t, 0.3, 0, 0); return; }
    if (this.t < (this.hornFree || 0)) return; const f = this.g?.focus || v, yaw = this.g?.player.cam.yaw || 0, dx = v.x - f.x, dz = v.z - f.z, d = Math.hypot(dx, dz); if (d > 170) return;
    const taps = pick(HONKS), pan = (dx * Math.cos(yaw) + dz * Math.sin(yaw)) / (d + 6); let t = this.t; for (const [on, off] of taps) { this.hornVoice(v, t, 0.24 / (1 + d * 0.035), d, pan)(t + on); t += on + off; } this.hornFree = t + 0.5;
  }
  /** Start one horn blast; returns a function that ends it (now, or at a given time). */
  hornVoice(v, t, vol, d, pan) {
    const c = this.ctx, g = c.createGain(), b = c.createBiquadFilter(), p = c.createStereoPanner(), tune = 1 + ((v.id * 37) % 11 - 5) * 0.008;   // no two cars quite match
    b.type = 'lowpass'; b.frequency.value = 7000 / (1 + d * 0.03); p.pan.value = clamp(pan, -0.8, 0.8); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.014); g.connect(b).connect(p); p.connect(this.out); p.connect(this.echo);
    const os = (HORNS[v.kind] || HORNS.sedan).map(f => { const o = c.createOscillator(); f *= tune; o.setPeriodicWave(this.hornWave(f)); o.frequency.setValueAtTime(f * 0.965, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.035); o.connect(g); o.start(t); return o; });
    return (end = this.t) => { end = Math.max(end, t + 0.09); g.gain.setValueAtTime(vol, end); g.gain.linearRampToValueAtTime(0, end + 0.045); for (const o of os) o.stop(end + 0.06); };
  }
  /** A steel diaphragm: strong fundamental, then a brassy hump of overtones around 2.3 kHz. */
  hornWave(f) { const n = Math.min(32, Math.floor(7000 / f)), im = new Float32Array(n + 1); for (let k = 1; k <= n; k++) im[k] = 0.5 / k + 0.34 * Math.exp(-(((k * f - 2300) / 1050) ** 2)); return this.ctx.createPeriodicWave(new Float32Array(n + 1), im); }
  foghorn(v = 0.6) { if (this.on) { this.tone(this.t, 'sawtooth', 92, 88, 2.4, v * 0.6, this.out, 260); this.tone(this.t + 2.7, 'sawtooth', 73, 70, 2.8, v * 0.6, this.out, 220); } }
  sting(good, soft) { if (this.on) (good ? [60, 64, 67, 72] : [55, 54, 50, 43]).forEach((n, i) => this.tone(this.t + i * 0.13, 'triangle', hz(n), hz(n), i === 3 ? 0.9 : 0.3, soft ? 0.12 : 0.25)); }
}
