// The player: on foot, at the wheel, and the camera that follows.
import { Person } from './people.js';
import { circleBox } from './vehicle.js';
import { Police } from './police.js';
import { Missions } from './missions.js';
import { clamp, damp, angDiff, headingTo, lerp, dist } from './math.js';

export const WEAPONS = {
  fists: { name: 'Fists', rate: 0.42, dmg: 22, range: 1.7 },
  pistol: { name: 'Pistol', rate: 0.28, dmg: 26, range: 90, spread: 0.008, mag: 60 },
  smg: { name: 'SMG', rate: 0.085, dmg: 13, range: 75, spread: 0.028, auto: true, mag: 180 },
};

export class Player extends Person {
  /** hud, audio and store are where this player's messages, sounds and saves go. */
  constructor(game, x, y, z, yaw, { hud, audio, store, name = '', look = {} } = {}) {
    super(x, y, z, yaw, { role: 'player', skin: [0.72, 0.52, 0.4], hair: [0.12, 0.09, 0.08], top: [0.68, 0.22, 0.12], legs: [0.16, 0.2, 0.3], h: 1, ...look });
    this.g = game; this.hud = hud; this.audio = audio; this.store = store; this.name = name; this.hp = 100; this.armor = 0; this.car = null; this.guns = { fists: 1 }; this.weapon = 'fists'; this.cool = 0; this.enterT = 0; this.wet = 0;
    this.cash = 120; this.stats = { km: 0, cars: 0, shots: 0, busted: 0, wasted: 0, air: 0 }; this.police = new Police(game, this); this.missions = new Missions(game, this);
    this.scene = null; this.after = null; this.safe = 0; this.noHeat = false; this.lastHurt = 0; this.lastBump = -9; this.saveT = 60; this.fresh = true; this.warp = 0;
    this.cam = { yaw, pitch: -0.12, dist: 5, x, y: y + 3, z: z + 5, idle: 9, mode: 0, shake: 0, fov: 1.05 };
  }
  /** Where the action is: the car if there is one. */
  get focus() { return this.car || this; }

  update(dt, inp) {
    const g = this.g, c = this.cam;
    c.yaw += inp.lookX; c.pitch = clamp(c.pitch + inp.lookY, -1.1, 0.75); c.idle = inp.lookX || inp.lookY ? 0 : c.idle + dt;
    this.cool -= dt; this.punch = Math.max(0, this.punch - dt); this.enterT -= dt;
    if (inp.hit('view')) c.mode = (c.mode + 1) % 3;
    if (this.state === 'dead') { this.tumble(dt, g); return; }
    if (inp.hit('enter') && this.enterT <= 0 && !this.down) { this.car ? this.exit() : this.enter(); return; }
    if (this.car) return this.driveCar(dt, inp);
    if (this.y < -1.4) { this.wet += dt; if (this.wet > 0.5) { g.fishedOut(this); return; } } else this.wet = 0;
    if (this.tumble(dt, g)) { if (this.state === 'down' && this.t > 1.6) this.state = 'walk'; return; }
    if (this.state !== 'walk') this.state = 'walk';
    if (this.fall) { if (this.fall > 14) g.hurtPlayer(this, (this.fall - 13) * 9); this.fall = 0; }
    for (const [k, w] of [['w1', 'fists'], ['w2', 'pistol'], ['w3', 'smg']]) if (inp.hit(k) && this.guns[w]) this.weapon = w;
    if (inp.hit('wnext')) { const l = Object.keys(WEAPONS).filter(w => this.guns[w]); this.weapon = l[(l.indexOf(this.weapon) + 1) % l.length]; }
    const W = WEAPONS[this.weapon], gun = this.weapon !== 'fists'; this.aim = gun && (inp.down('aim') || this.cool > -0.6 && this.fired) ? 1 : 0;
    this.stride(dt, g, inp);
    if ((W.auto ? inp.down('fire') : inp.hit('fire')) && this.cool <= 0) this.attack(W, gun);
    for (const v of g.vehicles) if (v.speed > 4.5 && (g.pvp || !v.driver) && Math.abs(v.y - this.y) < 1.6) for (const o of v.spots) if (dist(v.x + Math.sin(v.yaw) * o, v.z - Math.cos(v.yaw) * o, this.x, this.z) < v.r + 0.3) { g.hurtPlayer(this, v.speed * 1.7); if (this.state !== 'dead') this.knock(v.vx * 0.8, v.vz * 0.8, 0); g.fx.thud(0.7, this.x, this.z); return; }
    this.shove(g);
  }

  /** Walking, running and jumping. The browser runs this too, to move you before the server answers. */
  stride(dt, world, inp) {
    const c = this.cam, mx = inp.moveX, my = inp.moveY, m = Math.min(1, Math.hypot(mx, my)), yaw = c.yaw + Math.atan2(mx, my), sp = m * (inp.down('sprint') && !this.aim ? 7.4 : this.aim ? 2.4 : 4.6);
    if (inp.hit('jump') && !this.air) { this.vy = 6.2; this.y += 0.05; this.air = true; }
    this.move(dt, world, m > 0.05 ? yaw : this.yaw, sp, 13); if (this.aim) { this.yaw += angDiff(c.yaw, this.yaw) * damp(20, dt); }
  }
  /** Parked and slow cars are solid to someone on foot. */
  shove(g) {
    for (const v of g.vehicles) if (Math.abs(v.y - this.y) < 1.4) for (const o of v.spots) { const X = v.x + Math.sin(v.yaw) * o, Z = v.z - Math.cos(v.yaw) * o, d = dist(X, Z, this.x, this.z), q = v.r + 0.28 - d; if (q > 0 && d > 0.01) { this.x += (this.x - X) / d * q; this.z += (this.z - Z) / d * q; } }
  }

  attack(W, gun) {
    const g = this.g, c = this.cam; this.cool = W.rate; this.fired = gun; this.stats.shots++;
    if (!gun) { this.punch = 0.3; g.fx.swing(this.x, this.z); const t = [...g.people, ...g.onFoot()].find(p => p !== this && !p.down && dist(p.x, p.z, this.x, this.z) < W.range && Math.abs(angDiff(headingTo(p.x - this.x, p.z - this.z), this.yaw)) < 1.1); if (t) { g.hitPerson(t, W.dmg, this, Math.sin(this.yaw) * 2, -Math.cos(this.yaw) * 2); g.fx.thud(0.5, t.x, t.z); } return; }
    if (--this.guns[this.weapon] <= 0) { delete this.guns[this.weapon]; this.weapon = this.guns.pistol ? 'pistol' : 'fists'; }
    this.yaw = c.yaw; const j = () => (Math.random() - 0.5) * 2 * W.spread, yaw = c.yaw + j(), pit = c.pitch + 0.035 + j(), d = [Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)];
    const hx = this.x + Math.sin(this.yaw) * 0.9 + Math.cos(this.yaw) * 0.26, hz = this.z - Math.cos(this.yaw) * 0.9 + Math.sin(this.yaw) * 0.26, hy = this.y + 1.44, back = Math.max(0, (this.x - c.x) * d[0] + (this.z - c.z) * d[2]);
    const h = g.raycast(c.x + d[0] * back, c.y + d[1] * back, c.z + d[2] * back, d, W.range, this); g.fx.tracer(hx, hy, hz, h.x, h.y, h.z); c.shake = Math.max(c.shake, 0.09); c.pitch += 0.006;
    if (h.person) { g.hitPerson(h.person, W.dmg * (h.y > h.person.y + 1.45 ? 2.5 : 1), this, d[0] * 2.5, d[2] * 2.5); }
    else if (h.vehicle) { h.vehicle.hurt(W.dmg * 0.55, this); g.fx.sparks(h.x, h.y, h.z, 5); if (h.vehicle.ai?.type === 'cop') this.police.crime(0.5, h.x, h.z, true); else if (h.vehicle.ai?.type === 'traffic') h.vehicle.ai.mood = 1.9; }
    else if (h.hit) g.fx.dust(h.x, h.y, h.z, 3);
    g.pop.panic(this.x, this.z, 45); this.police.crime(0.12, this.x, this.z);
  }

  enter() {
    const g = this.g; let best = null, bd = 9; for (const v of g.vehicles) { if (v.dead || v.fire > 0 || v.driver && !g.pvp) continue; const s = Math.sin(v.yaw), c = Math.cos(v.yaw), dx = this.x - v.x, dz = this.z - v.z, f = Math.abs(dx * s - dz * c) - v.spec.len / 2, r = Math.abs(dx * c + dz * s) - v.spec.wid / 2, d = Math.hypot(Math.max(0, f), Math.max(0, r)); if (d < 2.3 && d < bd && v.speed < 9) bd = d, best = v; }
    if (!best) return; const v = best, ai = v.ai; this.enterT = 0.5;
    const other = v.driver;
    if (other) { other.exit(true); other.knock(-Math.cos(v.yaw) * 3, -Math.sin(v.yaw) * 3, 0); other.hud.toast(`${this.name || 'Someone'} took your car`, true); }
    else if (ai) {
      const cop = ai?.type === 'cop', p = new Person(v.x - Math.cos(v.yaw) * (v.r + 0.8), v.y + 0.1, v.z - Math.sin(v.yaw) * (v.r + 0.8), v.yaw, cop ? { top: [0.1, 0.13, 0.24], legs: [0.09, 0.1, 0.16], hat: [0.08, 0.1, 0.18], role: 'cop' } : {});
      if (v.kind !== 'robo') { p.state = 'down'; p.t = 1.4; p.air = false; if (cop) { p.hp = 90; p.reload = 2; p.car = null; } g.people.push(p); }
      this.police.crime(cop ? 1.3 : 0.55, v.x, v.z); v.ai = null; v.siren = false;
    } else if (v.kind === 'police') this.police.crime(1, v.x, v.z);
    if (v.slot != null) { g.pop.parked.delete(v.slot); v.slot = null; }
    this.car = v; v.driver = this; v.asleep = false; g.fx.door(v.x, v.z); this.hud.carName(v.spec.seats); this.audio.radioOn(true); this.cam.idle = 2; this.stats.cars++; this.missions.entered(v);
  }
  exit(force) {
    const g = this.g, v = this.car; if (!v) return; if (v.speed > 14 && !force) { this.hud.toast('Slow down first'); return; }
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw); let spot = null;
    for (const [r, f] of [[-1, 0], [1, 0], [0, 1.4], [0, -1.4]]) { const k = r ? v.spec.wid / 2 + 0.6 : 0, l = f * (v.spec.len / 2), x = v.x + c * r * k + s * l, z = v.z + s * r * k - c * l; if (!g.city.solids.near(x, z, 0.5, b => b.y1 > v.y + 0.5 && b.y0 < v.y + 1.5 && !!circleBox(x, z, 0.35, b))) { spot = [x, z]; break; } }
    [this.x, this.z] = spot || [v.x, v.z]; if (!spot) this.y = v.y + 2; else this.y = g.floor(this.x, this.z, v.y + 1); this.vx = this.vz = this.vy = 0; this.yaw = v.yaw - Math.PI / 2; this.speed = 0; this.tilt = 0; this.state = 'walk'; this.air = false;
    v.driver = null; this.car = null; this.enterT = 0.5; g.fx.door(v.x, v.z); this.audio.radioOn(false);
  }

  driveCar(dt, inp) {
    const g = this.g, v = this.car, c = this.cam; if (v.kind === 'police' && inp.hit('horn')) { v.siren = !v.siren; } else if (inp.hit('horn')) { this.audio.horn(v, true); if (g.players.length > 1) g.fx.horn(v.id); for (const p of g.people) if (p.role === 'ped' && !p.down && dist(p.x, p.z, v.x, v.z) < 14) { p.state = 'flee'; p.t = 6; p.fear = v; } }
    if (inp.hit('radio')) this.hud.toast(this.audio.nextStation());
    v.step(dt, { gas: inp.gas, steer: inp.moveX, hand: inp.down('jump') }, g); this.x = v.x; this.y = v.y; this.z = v.z; this.yaw = v.yaw; this.speed = 0; if (inp.gas) v.asleep = false;
    if (v.impact > 0) { if (v.impact > 9) g.hurtPlayer(this, (v.impact - 9) * 0.45); c.shake = Math.max(c.shake, Math.min(0.5, v.impact * 0.02)); v.impact = 0; }
    if (v.air > 0.25) { this.airTop = v.air; } this.stats.km += v.speed * dt / 1000;
    if (v.y < -1.2) { v.hp = 0; v.dead = true; v.driver = null; this.car = null; g.fishedOut(this); }
    if (v.dead && this.car) { this.car = null; v.driver = null; }
  }

  /** Follow camera with wall avoidance. */
  camera(dt) {
    const g = this.g, c = this.cam, v = this.car, aim = this.aim && !v; let hx, hy, hz, want, fov = 1.05;
    if (v) {
      const sp = v.speed, dir = v.forward < -2 && c.idle > 1 ? v.yaw : sp > 5 ? headingTo(v.vx, v.vz) : v.yaw; if (c.idle > 1.1) { c.yaw += angDiff(v.forward < -3 ? v.yaw : dir, c.yaw) * damp(3.4, dt); c.pitch += (-0.17 + v.pitch * 0.55 - c.pitch) * damp(2.5, dt); }
      hx = v.x; hz = v.z; hy = v.y + v.spec.h + 0.35; want = [v.spec.len * 0.95 + 2.1, v.spec.len * 1.5 + 4, 0][c.mode] + sp * 0.035; fov = 1.05 + clamp(sp / 60, 0, 1) * 0.28;
      if (c.mode === 2) { const s = Math.sin(v.yaw), q = Math.cos(v.yaw), L = v.spec.len * 0.16; c.x = v.x + s * L; c.y = v.y + v.spec.h * 0.98 + 0.12; c.z = v.z - q * L; const yaw = c.idle > 1.1 ? v.yaw : c.yaw, p = c.idle > 1.1 ? v.pitch * 0.9 - 0.04 : c.pitch; c.fov += (fov + 0.12 - c.fov) * damp(5, dt); return this.look(c, yaw, p, dt); }
    } else { const side = aim ? 0.62 : 0.25; hx = this.x + Math.cos(c.yaw) * side; hz = this.z + Math.sin(c.yaw) * side; hy = this.y + 1.62; want = aim ? 1.9 : c.mode === 1 ? 7 : 4.5; if (aim) fov = 0.85; }
    const s = Math.sin(c.yaw), q = Math.cos(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch); let d = want;
    for (let k = 0.4; k <= want; k += 0.3) { const x = hx - s * cp * k, y = hy - sp * k, z = hz + q * cp * k; if (g.solidAt(x, y, z, 0.22) || y < g.ground(x, z, hy) + 0.25) { d = Math.max(0.35, k - 0.35); break; } }
    c.dist = d < c.dist ? d : c.dist + (d - c.dist) * damp(5, dt); c.x = hx - s * cp * c.dist; c.y = Math.max(hy - sp * c.dist, g.ground(hx - s * cp * c.dist, hz + q * cp * c.dist, hy) + 0.3); c.z = hz + q * cp * c.dist; c.fov += (fov - c.fov) * damp(6, dt);
    this.look(c, c.yaw, c.pitch + (v ? 0.06 : 0.035), dt);
  }
  look(c, yaw, pitch, dt) {
    c.shake *= Math.exp(-6 * dt); const j = () => (Math.random() - 0.5) * c.shake; c.tx = c.x + Math.sin(yaw) * Math.cos(pitch) + j() * 0.3; c.ty = c.y + Math.sin(pitch) + j() * 0.3; c.tz = c.z - Math.cos(yaw) * Math.cos(pitch) + j() * 0.3;
  }
}
