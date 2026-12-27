// Keyboard, mouse, gamepad and touch, folded into one set of named actions.
import { clamp } from './math.js';

const KEYS = { KeyW: 'up', ArrowUp: 'up', KeyS: 'dn', ArrowDown: 'dn', KeyA: 'lt', ArrowLeft: 'lt', KeyD: 'rt', ArrowRight: 'rt', Space: 'jump', ShiftLeft: 'sprint', ShiftRight: 'sprint', KeyF: 'enter', KeyE: 'action', Enter: 'action', KeyH: 'horn', KeyR: 'radio', KeyV: 'view', KeyT: 'job', KeyM: 'map', Escape: 'pause', KeyP: 'pause', Digit1: 'w1', Digit2: 'w2', Digit3: 'w3', KeyQ: 'wnext', ControlLeft: 'fire', KeyC: 'aim' };
const PAD = { 0: 'jump', 1: 'wnext', 2: 'action', 3: 'enter', 4: 'horn', 5: 'fire', 8: 'map', 9: 'pause', 10: 'sprint', 11: 'view', 12: 'job', 14: 'radio' };

export class Input {
  constructor(canvas) {
    this.held = new Set(); this.edge = new Set(); this.canvas = canvas; this.dx = this.dy = 0; this.stick = { x: 0, y: 0 }; this.pad = new Set(); this.moveX = this.moveY = this.gas = this.lookX = this.lookY = 0; this.sens = 1; this.touch = false; this.locked = false;
    this.none = { hit: () => false, down: () => false, moveX: 0, moveY: 0, gas: 0, lookX: 0, lookY: 0 };
    addEventListener('keydown', e => { const k = KEYS[e.code]; if (!k || e.metaKey || e.target.matches?.('input')) return; if (!e.repeat) this.press(k); if (this.live) e.preventDefault(); });
    addEventListener('keyup', e => { const k = KEYS[e.code]; if (k) this.held.delete(k); }); addEventListener('blur', () => this.held.clear());
    canvas.addEventListener('mousedown', e => { if (this.touch) return; if (!this.locked && canvas.requestPointerLock) { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* drag still works */ } } this.press(e.button === 2 ? 'aim' : e.button === 0 ? 'fire' : 'x'); this.drag = true; });
    addEventListener('mouseup', e => { this.held.delete(e.button === 2 ? 'aim' : 'fire'); this.drag = false; }); canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (this.locked || this.drag) { this.dx += clamp(e.movementX, -120, 120); this.dy += clamp(e.movementY, -120, 120); } }); canvas.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > 20) this.edge.add('wnext'); }, { passive: true });
    document.addEventListener('pointerlockchange', () => { const was = this.locked; this.locked = document.pointerLockElement === canvas; if (was && !this.locked && this.live && !this.letGo) this.edge.add('pause'); this.letGo = false; });
  }
  /** Free the mouse without that counting as Escape, which pauses the game. */
  freeMouse() { if (document.pointerLockElement) { this.letGo = true; document.exitPointerLock(); } }
  holdMouse() { if (!this.touch) try { this.canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* click to look instead */ } }
  press(k) { this.held.add(k); this.edge.add(k); }
  hit(k) { return this.edge.has(k); }
  down(k) { return this.held.has(k); }

  /** Wire on-screen controls. Called once if the device has touch. */
  enableTouch(root) {
    this.touch = true; root.hidden = false; const st = root.querySelector('.stick'), nub = st.firstElementChild; let id = null, look = null, lx = 0, ly = 0;
    const move = t => { const b = st.getBoundingClientRect(), r = b.width / 2, x = (t.clientX - b.left - r) / r, y = (t.clientY - b.top - r) / r, l = Math.max(1, Math.hypot(x, y)); this.stick = { x: x / l, y: -y / l }; nub.style.transform = `translate(${x / l * r * 0.6}px,${y / l * r * 0.6}px)`; };
    st.addEventListener('pointerdown', e => { id = e.pointerId; st.setPointerCapture(id); move(e); e.preventDefault(); }); st.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
    for (const ev of ['pointerup', 'pointercancel']) st.addEventListener(ev, () => { id = null; this.stick = { x: 0, y: 0 }; nub.style.transform = ''; });
    this.canvas.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') { look = e.pointerId; lx = e.clientX; ly = e.clientY; } }); addEventListener('pointermove', e => { if (e.pointerId === look) { this.dx += (e.clientX - lx) * 2.2; this.dy += (e.clientY - ly) * 2.2; lx = e.clientX; ly = e.clientY; } }); addEventListener('pointerup', e => { if (e.pointerId === look) look = null; });
    for (const b of root.querySelectorAll('button')) { b.addEventListener('pointerdown', e => { e.preventDefault(); this.press(b.dataset.k); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => this.held.delete(b.dataset.k)); }
  }

  /** Read all devices; call once per frame before stepping. */
  poll(dt) {
    const h = k => (this.held.has(k) ? 1 : 0); let mx = h('rt') - h('lt') + this.stick.x, my = h('up') - h('dn') + this.stick.y, gas = h('up') - h('dn') + (this.touch ? 0 : 0) + h('gas') - h('rev'), lx = this.dx * 0.0024 * this.sens, ly = -this.dy * 0.0024 * this.sens; this.dx = this.dy = 0;
    const p = navigator.getGamepads ? [...navigator.getGamepads()].find(q => q?.connected && q.mapping === 'standard') : null;
    if (p) { const dz = v => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86); mx += dz(p.axes[0]); my -= dz(p.axes[1]); lx += dz(p.axes[2]) * 2.8 * dt; ly -= dz(p.axes[3]) * 2 * dt; gas += p.buttons[7].value - p.buttons[6].value; if (p.buttons[7].value > 0.5) { if (!this.pad.has('rt')) this.edge.add('fire'); this.pad.add('rt'); this.held.add('fire'); } else if (this.pad.delete('rt')) this.held.delete('fire'); if (p.buttons[6].value > 0.5) { this.pad.add('lt'); this.held.add('aim'); } else if (this.pad.delete('lt')) this.held.delete('aim');
      for (const [i, k] of Object.entries(PAD)) { const on = p.buttons[i]?.pressed; if (on && !this.pad.has(i)) { this.pad.add(i); this.press(k); } else if (!on && this.pad.delete(i)) this.held.delete(k); } }
    this.moveX = clamp(mx, -1, 1); this.moveY = clamp(my, -1, 1); this.gas = clamp(gas, -1, 1); this.lookX = lx; this.lookY = ly;
  }
  /** Forget one-shot presses once a step has consumed them. */
  flush() { this.edge.clear(); this.lookX = this.lookY = 0; }
}
