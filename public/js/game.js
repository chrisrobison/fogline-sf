// The world and its rules: owns every live thing and steps it.
import { Player } from './player.js';
import { Population } from './population.js';
import { Police } from './police.js';
import { Missions } from './missions.js';
import { Props } from './props.js';
import { circleBox, collideVehicles, Vehicle } from './vehicle.js';
import { clamp, lerp, dist, segPoint, headingTo, damp } from './math.js';

export const DAY_SECONDS = 24 * 60;       // one game day lasts 24 real minutes

export class Game {
  constructor({ atlas, city, data, hud, audio, store }) {
    Object.assign(this, { atlas, city, data, hud, audio, store });
    this.time = 0; this.hour = 16.4; this.fog = 0.25; this.fogWant = 0.25; this.vehicles = []; this.people = []; this.parts = []; this.tracers = []; this.cash = 120; this.noHeat = false;
    this.stats = { km: 0, cars: 0, shots: 0, busted: 0, wasted: 0, air: 0 }; this.scene = null; this.fade = 0;
    const s = data.places.start, p = this.place(s.at, 'walk'); this.player = new Player(this, p.x, p.y, p.z, p.yaw); this.props = new Props(this); this.pop = new Population(this); this.police = new Police(this); this.pop.fresh = true;
    this.missions = new Missions(this);
    const c = this.place(s.car, 'park'); const v = new Vehicle('muscle', c.x, c.y, c.z, c.yaw, [0.12, 0.27, 0.18]); this.pop.spawnParked(this.focus); this.vehicles = this.vehicles.filter(q => dist(q.x, q.z, v.x, v.z) > 13); this.vehicles.push(v);
  }
  get focus() { return this.player.car || this.player; }

  // --- queries used across modules -------------------------------------------------
  ground(x, z, y) { return this.atlas.ground(x, z, y); }
  /** Ground plus kerb height, for feet. */
  floor(x, z, y = 1e9) {
    const g = this.atlas.ground(x, z, y); let on = false, road = false;
    this.atlas.edgeGrid.near(x, z, 1, e => { if (e.fwy) return; const p = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z), s = p.t * e.len; if (p.d < e.hw) road = true; else if (p.d < e.hw + e.sw && s >= e.trimA && s <= e.len - e.trimB) on = true; });
    return g + (on && !road ? 0.15 : 0);
  }
  /** Snap a [lat, lon] from the data files onto the street network. mode: road, walk or park. */
  place(at, mode = 'road') {
    const [x, z] = this.atlas.proj(at), q = this.atlas.nearestEdge(x, z, 250); if (!q) return { x, z, y: this.atlas.terrain(x, z), yaw: 0 };
    const e = q.e, sd = e.one || (((x - e.A.x) * -e.dz + (z - e.A.z) * e.dx) > 0 ? 1 : -1), s = clamp(q.t * e.len, Math.min(e.trimA + 6, e.len / 2), Math.max(e.len - e.trimB - 6, e.len / 2)), o = mode === 'walk' ? e.hw + e.sw * 0.55 : mode === 'park' ? e.hw - 1.1 : e.lanePos.at(-1);
    const X = e.A.x + e.dx * s - e.dz * o * sd, Z = e.A.z + e.dz * s + e.dx * o * sd; return { x: X, z: Z, y: e.deck ? e.A.y + (e.B.y - e.A.y) * s / e.len : this.floor(X, Z, 1e9), yaw: e.yaw + (sd < 0 ? Math.PI : 0), e };
  }
  /** Is the player up on a freeway or bridge? */
  onDeck() { const f = this.focus; return f.y - this.atlas.terrain(f.x, f.z) > 3; }
  inView(x, z) { const c = this.player.cam, dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz); return d < 320 && (dx * Math.sin(c.yaw) - dz * Math.cos(c.yaw)) / (d || 1) > 0.42; }
  solidAt(x, y, z, r = 0.05) { return this.city.solids.near(x, z, r, b => y < b.y1 && y > b.y0 && !b.rail && !!circleBox(x, z, r, b)); }
  clearLine(ax, ay, az, bx, by, bz) { const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 1.2); for (let i = 1; i < n; i++) { const t = i / n, x = lerp(ax, bx, t), y = lerp(ay, by, t), z = lerp(az, bz, t); if (y < this.ground(x, z, y + 1) || this.solidAt(x, y, z)) return false; } return true; }
  raycast(x, y, z, d, max) {
    let end = max, hit = false; for (let k = 0.5; k < max; k += 0.45) { const X = x + d[0] * k, Y = y + d[1] * k, Z = z + d[2] * k; if (Y < this.ground(X, Z, Y + 1) || this.solidAt(X, Y, Z)) { end = k; hit = true; break; } }
    const out = { hit }; for (const p of this.people) { if (p.state === 'dead') continue; const cy = p.y + (p.down ? 0.3 : 1.0), t = (p.x - x) * d[0] + (cy - y) * d[1] + (p.z - z) * d[2]; if (t < 0.3 || t > end) continue; const ex = x + d[0] * t - p.x, ey = y + d[1] * t - cy, ez = z + d[2] * t - p.z; if (Math.hypot(ex, ez) < 0.48 && Math.abs(ey) < (p.down ? 0.6 : 0.95)) { end = t; out.person = p; out.vehicle = null; out.hit = true; } }
    for (const v of this.vehicles) { if (v === this.player.car) continue; const t = (v.x - x) * d[0] + (v.y + 0.8 - y) * d[1] + (v.z - z) * d[2]; if (t < 0 || t - v.R > end) continue; const s = Math.sin(v.yaw), c = Math.cos(v.yaw); for (let k = Math.max(0, t - v.R); k < Math.min(end, t + v.R); k += 0.15) { const px = x + d[0] * k - v.x, py = y + d[1] * k - v.y, pz = z + d[2] * k - v.z; if (py > 0.1 && py < v.spec.h && Math.abs(px * c + pz * s) < v.spec.wid / 2 && Math.abs(px * s - pz * c) < v.spec.len / 2) { end = k; out.vehicle = v; out.person = null; out.hit = true; break; } } }
    out.x = x + d[0] * end; out.y = y + d[1] * end; out.z = z + d[2] * end; return out;
  }

  // --- the step ------------------------------------------------------------------------
  update(dt, inp) {
    this.time += dt; this.hour = (this.hour + dt * 24 / DAY_SECONDS) % 24; this.fogT = (this.fogT || 0) - dt;
    if (this.fogT <= 0) { this.fogT = 50 + Math.random() * 70; const h = this.hour, m = h > 17 || h < 9.5; this.fogWant = Math.random() < (m ? 0.6 : 0.2) ? 0.55 + Math.random() * 0.45 : Math.random() * 0.3; }
    this.fog += ((this.missions.fog ?? this.fogWant) - this.fog) * damp(0.05, dt);
    if (this.scene) { this.scene.t += dt; inp = inp.none; }
    const p = this.player; p.update(dt, inp); this.pop.update(dt); this.police.update(dt);
    for (const v of this.vehicles) { if (!v.asleep && !v.driver && !v.ai) v.step(dt, IDLE, this); else if (v.asleep && v.hp <= 0 && !v.dead) v.asleep = false; }
    collideVehicles(this.vehicles, (a, b, sp, x, z) => this.carHit(a, b, sp, x, z)); this.runOver(); this.props.update(dt); this.missions.update(dt, inp); this.effects(dt);
    if (p.hp < 40 && p.state !== 'dead' && this.time - (this.lastHurt || 0) > 8) p.hp = Math.min(40, p.hp + dt * 2);
    if ((this.saveT = (this.saveT ?? 60) - dt) <= 0 && !this.missions.active && !this.police.stars && !this.after) { this.saveT = 60; this.store.save(this); }
    if (this.after && (this.after.t -= dt) <= 0) { const f = this.after.f; this.after = null; f(); }
  }

  carHit(a, b, sp, x, z) {
    a.bumped = b.bumped = this.time;
    const mine = a === this.player.car ? a : b === this.player.car ? b : null; if (sp > 2.5) { this.crash(x, a.y + 0.7, z, sp, mine || a); }
    const tough = sp > 4 ? (sp - 4) * 1.7 : 0; const soak = v => (v === this.player.car ? 0.5 : 1); a.hurt(soak(a) * tough * Math.min(1.5, b.spec.mass / a.spec.mass), b.driver); b.hurt(soak(b) * tough * Math.min(1.5, a.spec.mass / b.spec.mass), a.driver);
    if (mine && sp > 3) { const o = mine === a ? b : a; const fault = mine.speed > o.speed + 2 && this.time - (this.lastBump || -9) > 1.5; if (fault) this.lastBump = this.time;   // being rammed is not a crime
      if (!fault) { /* no charge */ } else if (o.ai?.type === 'cop') this.police.crime(0.1 + sp * 0.01, x, z, true); else if (o.ai?.type === 'traffic') { this.police.crime(sp > 9 ? 0.16 : 0.04, x, z); o.ai.mood = 1.5; if (Math.random() < 0.3) this.audio.horn(o); } }
  }
  runOver() {
    for (const v of this.vehicles) { if (v.speed < 3.2) continue; const s = Math.sin(v.yaw), c = Math.cos(v.yaw); for (const p of this.people) { if (p.down || Math.abs(p.x - v.x) > 7 || Math.abs(p.z - v.z) > 7 || Math.abs(p.y - v.y) > 1.6) continue; for (const o of v.spots) if (dist(v.x + s * o, v.z - c * o, p.x, p.z) < v.r + 0.25) { const sp = v.speed; p.knock(v.vx * 0.85, v.vz * 0.85, sp > 7 ? sp * 4 : 8); this.audio.thud(clamp(sp / 20, 0.3, 1)); if (v.driver === 'player') { this.pop.panic(p.x, p.z, 26); this.police.crime(p.role === 'cop' ? 1.1 : 0.7, p.x, p.z, p.role === 'cop'); this.loot(p); } break; } } }
  }
  hitPerson(p, dmg, by, vx, vz) {
    p.hp -= dmg; if (p.hp <= 0 || dmg > 30 || by.weapon === 'fists' && p.hp < 25) { p.hp = Math.max(p.hp, p.hp > 0 ? p.hp : -1); p.knock(vx, vz, 0); if (p.hp <= 0) p.state = 'dead'; } else if (p.role === 'ped') { p.state = 'flee'; p.t = 0; p.fear = this.player; }
    if (by === this.player) { this.police.crime(p.role === 'cop' ? 1.2 : p.state === 'dead' ? 0.8 : 0.4, p.x, p.z, p.role === 'cop'); this.pop.panic(p.x, p.z, 24); if (p.down) this.loot(p); }
  }
  loot(p) { if (p.hp <= 0 && !p.looted && p.role === 'ped') { p.looted = true; this.missions.drop(p.x, p.z, 8 + Math.floor(Math.random() * 40)); } }

  hurtPlayer(n) {
    const p = this.player; if (p.state === 'dead' || this.scene || this.safe > this.time) return; this.lastHurt = this.time; const a = Math.min(p.armor, n * 0.8); p.armor -= a; p.hp -= n - a; this.hud.hurt(n);
    if (p.hp <= 0) { p.hp = 0; if (p.car) p.exit(true); p.state = 'dead'; p.t = 0; p.air = true; p.vy = 2; this.wasted(); }
  }
  wasted() { if (this.after) return; this.stats.wasted++; this.missions.fail('You got flattened'); this.hud.big('Wiped out', 'The hospital sent a bill for $' + Math.min(this.cash, 100)); this.audio.sting(false); this.after = { t: 3.6, f: () => { this.cash = Math.max(0, this.cash - 100); this.respawn(this.data.places.hospitals); } }; }
  busted() { if (this.after) return; this.stats.busted++; this.missions.fail('You were arrested'); const p = this.player; if (p.car) p.exit(true); p.state = 'idle'; const lost = Math.min(this.cash, 150); this.hud.big('Booked', `Bail cost $${lost} and your weapons`); this.audio.sting(false); this.after = { t: 3.2, f: () => { this.cash -= lost; p.guns = { fists: 1 }; p.weapon = 'fists'; this.respawn(this.data.places.stations); } }; this.noHeat = true; }
  fishedOut() { if (this.after) return; const p = this.player; this.hud.big('Fished out', 'The Bay is 54 degrees and it wants your car'); this.audio.splash(); this.missions.fail('You went for a swim'); p.wet = 0; p.state = 'idle'; p.y = -1; p.vy = 0; this.after = { t: 2.6, f: () => { let a = 0; for (let r = 20; r < 600; r += 12) for (a = 0; a < 6.28; a += 0.5) { const q = this.atlas.nearestEdge(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, 14); if (q && !q.e.deck) { p.x = q.x; p.z = q.z; this.settle(q.x, q.z); return; } } this.respawn(this.data.places.hospitals); } }; }
  respawn(list) { const p = this.player; let best = null, bd = 1e9; for (const at of list) { const q = this.place(at, 'walk'), d = dist(q.x, q.z, p.x, p.z); if (d < bd) bd = d, best = q; } p.hp = 100; this.settle(best.x, best.z, best.yaw); this.hour = (this.hour + 2) % 24; }
  /** Put the player down somewhere with a clean slate. */
  settle(x, z, yaw = 0) { const p = this.player; if (p.car) { p.car.driver = null; p.car = null; } Object.assign(p, { x, z, y: this.floor(x, z, 1e9), vx: 0, vy: 0, vz: 0, state: 'walk', tilt: 0, air: false, yaw, speed: 0 }); p.hp = Math.max(p.hp, 50); p.cam.yaw = yaw; p.cam.pitch = -0.1; this.police.clear(); this.noHeat = false; this.safe = this.time + 2; this.pop.fresh = true; this.hud.blink(); this.audio.radioOn(false); this.store.save(this); }

  // --- effects ----------------------------------------------------------------------------
  crash(x, y, z, sp, v) { this.sparks(x, y, z, Math.min(14, sp)); if (dist(x, z, this.focus.x, this.focus.z) < 90) this.audio.crash(clamp(sp / 22, 0.15, 1), dist(x, z, this.focus.x, this.focus.z)); }
  landed(v, air, hit) { if (v === this.player.car) { this.audio.thud(clamp(hit / 14, 0.3, 1)); if (air > 0.75) { const best = air > this.stats.air; this.stats.air = Math.max(best ? air : 0, this.stats.air); const cash = Math.round(air * 40); this.cash += cash; this.hud.toast(`${best ? 'Best air yet' : 'Air'}: ${air.toFixed(1)}s  +$${cash}`); } } this.dust(v.x, v.y + 0.2, v.z, 6); }
  part(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, kind = 0, grav = 0) { if (this.parts.length < 700) this.parts.push({ x, y, z, vx, vy, vz, life, t: 0, size, grow, r, g, b, a, kind, grav }); }
  sparks(x, y, z, n) { for (let i = 0; i < n; i++) this.part(x, y, z, (Math.random() - 0.5) * 9, Math.random() * 5, (Math.random() - 0.5) * 9, 0.25 + Math.random() * 0.3, 0.22, -0.2, 1, 0.7, 0.3, 1, 1, 12); }
  dust(x, y, z, n, c = 0.55) { for (let i = 0; i < n; i++) this.part(x, y, z, (Math.random() - 0.5) * 2.5, Math.random() * 1.2, (Math.random() - 0.5) * 2.5, 0.6 + Math.random() * 0.5, 0.5, 1.8, c, c, c * 0.95, 0.35); }
  tracer(ax, ay, az, bx, by, bz) { this.audio.shot(dist(ax, az, this.focus.x, this.focus.z)); this.part(ax, ay, az, 0, 0, 0, 0.06, 0.9, 0, 1, 0.8, 0.45, 1, 1); const d = Math.hypot(bx - ax, by - ay, bz - az), n = Math.min(26, Math.ceil(d / 1.4)); for (let i = 1; i < n; i++) { const t = i / n; this.part(lerp(ax, bx, t), lerp(ay, by, t), lerp(az, bz, t), 0, 0, 0, 0.05 + t * 0.03, 0.13, 0, 1, 0.85, 0.55, 0.7, 1); } }
  explode(x, y, z, src) {
    this.audio.boom(dist(x, z, this.focus.x, this.focus.z)); for (let i = 0; i < 26; i++) this.part(x, y, z, (Math.random() - 0.5) * 13, Math.random() * 9, (Math.random() - 0.5) * 13, 0.5 + Math.random() * 0.5, 2.2, 3, 1, 0.5, 0.14, 0.9, 1, 3); for (let i = 0; i < 22; i++) this.part(x, y, z, (Math.random() - 0.5) * 7, 2 + Math.random() * 5, (Math.random() - 0.5) * 7, 1.6 + Math.random() * 1.8, 1.6, 2.6, 0.1, 0.09, 0.09, 0.7); this.sparks(x, y, z, 14);
    this.player.cam.shake = Math.max(this.player.cam.shake, clamp(1.3 - dist(x, z, this.focus.x, this.focus.z) / 45, 0, 0.8));
    if (src) { src.vy = 7; src.y += 0.3; src.spin = 1.5; if (src === this.player.car) { src.driver = null; this.player.car = null; this.player.y = src.y; this.hurtPlayer(999); } if (src.hitBy === this.player || src.hitBy === 'player') this.police.crime(src.ai?.type === 'cop' ? 1 : 0.7, x, z, true); if (src.ai && src.kind !== 'robo') src.ai = null; else src.ai = null; }
    for (const v of this.vehicles) if (v !== src) { const d = dist(v.x, v.z, x, z); if (d < 9) { const k = (1 - d / 9), q = 9 * k / v.spec.mass; v.asleep = false; v.vx += (v.x - x) / (d + 0.1) * q; v.vz += (v.z - z) / (d + 0.1) * q; v.vy += 4 * k; v.y += 0.12; v.hurt(95 * k, src?.hitBy); } }
    for (const p of this.people) { const d = dist(p.x, p.z, x, z); if (d < 8 && !p.down) p.knock((p.x - x) / (d + 0.1) * 9, (p.z - z) / (d + 0.1) * 9, 90 * (1 - d / 8)); } const pd = dist(this.player.x, this.player.z, x, z); if (pd < 8 && !this.player.car) { this.hurtPlayer(85 * (1 - pd / 8)); if (this.player.state !== 'dead') this.player.knock((this.player.x - x), (this.player.z - z), 0); } this.pop.panic(x, z, 55);
  }
  effects(dt) {
    for (const v of this.vehicles) {
      const h = v.hp / v.spec.hp, rx = -Math.cos(v.yaw), s = Math.sin(v.yaw), nose = v.spec.len * 0.36; if (dist(v.x, v.z, this.focus.x, this.focus.z) > 130) continue;
      if (h < 0.4 && Math.random() < dt * (h < 0.2 ? 16 : 7)) { const c = h < 0.2 ? 0.12 : 0.6; this.part(v.x + s * nose, v.y + 1, v.z + rx * nose, v.vx * 0.3, 1.6, v.vz * 0.3, 1.1, 0.5, 1.6, c, c, c, 0.4); }
      if ((v.fire > 0 || v.dead && v.age - (v.diedAt || v.age) < 12) && Math.random() < dt * 34) this.part(v.x + s * (Math.random() - 0.3) * nose * 2 + (Math.random() - 0.5), v.y + 0.9, v.z + rx * (Math.random() - 0.3) * nose * 2, 0, 2.6, 0, 0.5, 1.2, 0.4, 1, 0.45, 0.12, 0.8, 1);
      if (v.slip > 3.4 && v.air <= 0 && Math.random() < dt * 40) for (const k of [-1, 1]) this.part(v.x - s * nose - rx * k * 0.7, v.y + 0.15, v.z - rx * nose + s * k * 0.7, v.vx * 0.12, 0.5, v.vz * 0.12, 0.9, 0.5, 2.1, 0.75, 0.75, 0.76, 0.26);
    }
    let n = 0; for (const p of this.parts) { p.t += dt; if (p.t >= p.life) continue; p.vy -= p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.size = Math.max(0.02, p.size + p.grow * dt); this.parts[n++] = p; } this.parts.length = n;
  }

  draw(R, night) {
    const f = this.focus, c = this.player.cam;
    const cam = this.sceneCam, clear = v => !(this.scene && cam && dist(v.x, v.z, cam.x, cam.z) < 4.5);
    for (const v of this.vehicles) if (dist(v.x, v.z, c.x, c.z) < 280 && clear(v)) v.draw(R, night); for (const p of this.people) if (dist(p.x, p.z, c.x, c.z) < 110) p.draw(R); if (!this.player.car) this.player.draw(R);
    this.props.draw(R); this.pop.drawSignals(R, f); this.missions.draw(R); for (const p of this.parts) { const a = p.a * (1 - p.t / p.life); R.sprite(p.kind, p.x, p.y, p.z, p.size, p.r, p.g, p.b, a); }
  }
  headlights(night) { const v = this.player.car; if (!v || v.dead || night < 0.25) return null; const s = Math.sin(v.yaw), q = Math.cos(v.yaw), p = v.pitch - 0.1, L = v.spec.len / 2; return { p: [v.x + s * L, v.y + 0.85, v.z - q * L], d: [s * Math.cos(p), Math.sin(p), -q * Math.cos(p)], on: 1 }; }
}
const IDLE = { gas: 0, steer: 0, hand: false };
