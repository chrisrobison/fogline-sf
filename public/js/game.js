// The world and its rules: owns every live thing and steps it. Any number of people can be playing;
// alone, there is one player and this all runs in the browser. Shared, the server runs it and browsers only watch.
import { Player } from './player.js';
import { Population } from './population.js';
import { Board } from './missions.js';
import { Props } from './props.js';
import { Effects } from './fx.js';
import { circleBox, collideVehicles, Vehicle } from './vehicle.js';
import { clamp, lerp, dist, segPoint, damp, mat, pose } from './math.js';
import { lettering } from './shops.js';
import { busLettering } from './muni.js';

export const DAY_SECONDS = 24 * 60;       // one game day lasts 24 real minutes

export class Game {
  /** With hud, audio and store it makes the one local player. Without them it starts empty, for addPlayer(). */
  constructor({ atlas, city, data, hud, audio, store, fx, pvp = true }) {
    Object.assign(this, { atlas, city, data, pvp });
    this.time = 0; this.hour = 16.4; this.fog = 0.25; this.fogWant = 0.25; this.vehicles = []; this.people = []; this.players = []; this.nextPlayer = 1;
    this.fx = fx || new Effects(audio, this); this.props = new Props(this); this.pop = new Population(this); this.board = new Board(this);
    if (hud) { this.addPlayer({ hud, audio, store }); this.startCar(); }
  }
  addPlayer({ hud, audio, store, name = '', look }) {
    const s = this.data.places.start, p = this.place(s.at, 'walk'), i = this.players.length, side = i ? 1.2 * (i % 2 ? 1 : -1) * Math.ceil(i / 2) : 0;
    const pl = new Player(this, p.x + Math.cos(p.yaw) * side, p.y, p.z + Math.sin(p.yaw) * side, p.yaw, { hud, audio, store, name, look }); pl.pid = this.nextPlayer++; this.players.push(pl); return pl;
  }
  removePlayer(pl) {
    const i = this.players.indexOf(pl); if (i < 0) return; pl.police.clear(); pl.missions.leave(); if (pl.car) { pl.car.driver = null; pl.car = null; } this.players.splice(i, 1);
    if (!this.players.length) this.board.reset();
  }
  /** The green car the story starts beside, with clear space around it. */
  startCar() {
    const c = this.place(this.data.places.start.car, 'park'), v = new Vehicle('muscle', c.x, c.y, c.z, c.yaw, [0.12, 0.27, 0.18]);
    for (const p of this.players) this.pop.spawnParked(p); this.vehicles = this.vehicles.filter(q => q.driver || dist(q.x, q.z, v.x, v.z) > 13); this.vehicles.push(v); return v;
  }

  // The local player's view of things. Screen code uses these; the rules always say which player they mean.
  get player() { return this.players[0]; }
  get focus() { return this.player.focus; }
  get police() { return this.player.police; }
  get missions() { return this.player.missions; }
  get stats() { return this.player.stats; }
  get scene() { return this.player.scene; }
  get cash() { return this.player.cash; }
  set cash(n) { this.player.cash = n; }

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
  /** Is this up on a freeway or bridge? */
  onDeck(f) { return f.y - this.atlas.terrain(f.x, f.z) > 3; }
  /** Can any player see this spot? */
  inView(x, z) { return this.players.some(p => { const c = p.cam, dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz); return d < 320 && (dx * Math.sin(c.yaw) - dz * Math.cos(c.yaw)) / (d || 1) > 0.42; }); }
  /** The player closest to a spot, or null when nobody is playing. */
  nearest(x, z) { let best = null, bd = Infinity; for (const p of this.players) { const d = dist(p.focus.x, p.focus.z, x, z); if (d < bd) bd = d, best = p; } return best; }
  /** How far a spot is from anyone. */
  away(x, z) { const p = this.nearest(x, z); return p ? dist(p.focus.x, p.focus.z, x, z) : Infinity; }
  /** Players standing in the open, where they can be hit or run over. */
  onFoot() { return this.players.filter(p => !p.car && p.state !== 'dead'); }
  solidAt(x, y, z, r = 0.05) { return this.city.solids.near(x, z, r, b => y < b.y1 && y > b.y0 && !b.rail && !!circleBox(x, z, r, b)); }
  clearLine(ax, ay, az, bx, by, bz) { const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 1.2); for (let i = 1; i < n; i++) { const t = i / n, x = lerp(ax, bx, t), y = lerp(ay, by, t), z = lerp(az, bz, t); if (y < this.ground(x, z, y + 1) || this.solidAt(x, y, z)) return false; } return true; }
  raycast(x, y, z, d, max, by) {
    let end = max, hit = false; for (let k = 0.5; k < max; k += 0.45) { const X = x + d[0] * k, Y = y + d[1] * k, Z = z + d[2] * k; if (Y < this.ground(X, Z, Y + 1) || this.solidAt(X, Y, Z)) { end = k; hit = true; break; } }
    const out = { hit }; for (const p of [...this.people, ...this.onFoot()]) { if (p === by || p.state === 'dead') continue; const cy = p.y + (p.down ? 0.3 : 1.0), t = (p.x - x) * d[0] + (cy - y) * d[1] + (p.z - z) * d[2]; if (t < 0.3 || t > end) continue; const ex = x + d[0] * t - p.x, ey = y + d[1] * t - cy, ez = z + d[2] * t - p.z; if (Math.hypot(ex, ez) < 0.48 && Math.abs(ey) < (p.down ? 0.6 : 0.95)) { end = t; out.person = p; out.vehicle = null; out.hit = true; } }
    for (const v of this.vehicles) { if (by && v === by.car) continue; const t = (v.x - x) * d[0] + (v.y + 0.8 - y) * d[1] + (v.z - z) * d[2]; if (t < 0 || t - v.R > end) continue; const s = Math.sin(v.yaw), c = Math.cos(v.yaw); for (let k = Math.max(0, t - v.R); k < Math.min(end, t + v.R); k += 0.15) { const px = x + d[0] * k - v.x, py = y + d[1] * k - v.y, pz = z + d[2] * k - v.z; if (py > 0.1 && py < v.spec.h && Math.abs(px * c + pz * s) < v.spec.wid / 2 && Math.abs(px * s - pz * c) < v.spec.len / 2) { end = k; out.vehicle = v; out.person = null; out.hit = true; break; } } }
    out.x = x + d[0] * end; out.y = y + d[1] * end; out.z = z + d[2] * end; return out;
  }

  // --- the step ------------------------------------------------------------------------
  /** inputs: what each player is pressing. One player's input alone will do when there is one player. */
  update(dt, inputs) {
    this.time += dt; this.hour = (this.hour + dt * 24 / DAY_SECONDS) % 24; this.fogT = (this.fogT || 0) - dt;
    if (this.fogT <= 0) { this.fogT = 50 + Math.random() * 70; const h = this.hour, m = h > 17 || h < 9.5; this.fogWant = Math.random() < (m ? 0.6 : 0.2) ? 0.55 + Math.random() * 0.45 : Math.random() * 0.3; }
    this.fog += ((this.board.fog ?? this.fogWant) - this.fog) * damp(0.05, dt);
    const each = this.players.map(p => { const inp = inputs.get ? inputs.get(p) || STILL : inputs; return [p, p.scene ? inp.none || STILL : inp]; });
    for (const [p, inp] of each) p.update(dt, inp);
    this.pop.update(dt); for (const p of this.players) p.police.update(dt);
    for (const v of this.vehicles) { if (!v.asleep && !v.driver && !v.ai) v.step(dt, IDLE, this); else if (v.asleep && v.hp <= 0 && !v.dead) v.asleep = false; }
    collideVehicles(this.vehicles, (a, b, sp, x, z) => this.carHit(a, b, sp, x, z)); this.runOver(); this.props.update(dt); this.board.update(dt); for (const [p, inp] of each) p.missions.update(dt, inp); this.fx.update(dt);
    for (const p of this.players) {
      if (p.hp < 40 && p.state !== 'dead' && this.time - p.lastHurt > 8) p.hp = Math.min(40, p.hp + dt * 2);
      if ((p.saveT -= dt) <= 0 && !p.missions.active && !p.police.stars && !p.after) { p.saveT = 60; p.store.save(this, p); }
      if (p.after && (p.after.t -= dt) <= 0) { const f = p.after.f; p.after = null; f(); }
    }
  }

  carHit(a, b, sp, x, z) {
    a.bumped = b.bumped = this.time;
    if (sp > 2.5) this.fx.crash(x, a.y + 0.7, z, sp);
    const tough = sp > 4 ? (sp - 4) * 1.7 : 0; const soak = v => (v.driver ? 0.5 : 1); a.hurt(soak(a) * tough * Math.min(1.5, b.spec.mass / a.spec.mass), b.driver); b.hurt(soak(b) * tough * Math.min(1.5, a.spec.mass / b.spec.mass), a.driver);
    if (sp > 3) for (const [mine, o] of [[a, b], [b, a]]) { const p = mine.driver; if (!p) continue; const fault = mine.speed > o.speed + 2 && this.time - p.lastBump > 1.5; if (!fault) continue; p.lastBump = this.time;   // being rammed is not a crime
      if (o.ai?.type === 'cop') p.police.crime(0.1 + sp * 0.01, x, z, true); else if (o.ai?.type === 'traffic') { p.police.crime(sp > 9 ? 0.16 : 0.04, x, z); o.ai.mood = 1.5; if (Math.random() < 0.3) this.fx.horn(o.id); } }
  }
  runOver() {
    for (const v of this.vehicles) {
      if (v.speed < 3.2) continue; const s = Math.sin(v.yaw), c = Math.cos(v.yaw), d = v.driver;
      for (const p of this.people) { if (p.down || Math.abs(p.x - v.x) > 7 || Math.abs(p.z - v.z) > 7 || Math.abs(p.y - v.y) > 1.6) continue; for (const o of v.spots) if (dist(v.x + s * o, v.z - c * o, p.x, p.z) < v.r + 0.25) { const sp = v.speed; p.knock(v.vx * 0.85, v.vz * 0.85, sp > 7 ? sp * 4 : 8); this.fx.thud(clamp(sp / 20, 0.3, 1), p.x, p.z); if (d) { this.pop.panic(p.x, p.z, 26); d.police.crime(p.role === 'cop' ? 1.1 : 0.7, p.x, p.z, p.role === 'cop'); this.loot(p); } break; } }
    }
  }
  hitPerson(p, dmg, by, vx, vz) {
    if (p.role === 'player') { if (!this.pvp) return; this.hurtPlayer(p, dmg); if (dmg > 30 && p.state !== 'dead') p.knock(vx, vz, 0); by.police.crime(p.state === 'dead' ? 0.8 : 0.4, p.x, p.z); return; }
    p.hp -= dmg; if (p.hp <= 0 || dmg > 30 || by.weapon === 'fists' && p.hp < 25) { p.hp = Math.max(p.hp, p.hp > 0 ? p.hp : -1); p.knock(vx, vz, 0); if (p.hp <= 0) p.state = 'dead'; } else if (p.role === 'ped') { p.state = 'flee'; p.t = 0; p.fear = by; }
    by.police.crime(p.role === 'cop' ? 1.2 : p.state === 'dead' ? 0.8 : 0.4, p.x, p.z, p.role === 'cop'); this.pop.panic(p.x, p.z, 24); if (p.down) this.loot(p);
  }
  loot(p) { if (p.hp <= 0 && !p.looted && p.role === 'ped') { p.looted = true; this.board.drop(p.x, p.z, p.y, 8 + Math.floor(Math.random() * 40)); } }

  hurtPlayer(p, n) {
    if (p.state === 'dead' || p.scene || p.safe > this.time) return; p.lastHurt = this.time; const a = Math.min(p.armor, n * 0.8); p.armor -= a; p.hp -= n - a; p.hud.hurt(n);
    if (p.hp <= 0) { p.hp = 0; if (p.car) p.exit(true); p.state = 'dead'; p.t = 0; p.air = true; p.vy = 2; this.wasted(p); }
  }
  wasted(p) { if (p.after) return; p.stats.wasted++; p.missions.lost('You got flattened'); p.hud.big('Wiped out', 'The hospital sent a bill for $' + Math.min(p.cash, 100)); p.audio.sting(false); p.after = { t: 3.6, f: () => { p.cash = Math.max(0, p.cash - 100); this.respawn(p, this.data.places.hospitals); } }; }
  busted(p) { if (p.after) return; p.stats.busted++; p.missions.lost('You were arrested'); if (p.car) p.exit(true); p.state = 'idle'; const lost = Math.min(p.cash, 150); p.hud.big('Booked', `Bail cost $${lost} and your weapons`); p.audio.sting(false); p.after = { t: 3.2, f: () => { p.cash -= lost; p.guns = { fists: 1 }; p.weapon = 'fists'; this.respawn(p, this.data.places.stations); } }; p.noHeat = true; }
  fishedOut(p) { if (p.after) return; p.hud.big('Fished out', 'The Bay is 54 degrees and it wants your car'); p.audio.splash(); p.missions.lost('You went for a swim'); p.wet = 0; p.state = 'idle'; p.y = -1; p.vy = 0; p.after = { t: 2.6, f: () => { let a = 0; for (let r = 20; r < 600; r += 12) for (a = 0; a < 6.28; a += 0.5) { const q = this.atlas.nearestEdge(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, 14); if (q && !q.e.deck) { p.x = q.x; p.z = q.z; this.settle(p, q.x, q.z); return; } } this.respawn(p, this.data.places.hospitals); } }; }
  respawn(p, list) { let best = null, bd = 1e9; for (const at of list) { const q = this.place(at, 'walk'), d = dist(q.x, q.z, p.x, p.z); if (d < bd) bd = d, best = q; } p.hp = 100; this.settle(p, best.x, best.z, best.yaw); if (this.players.length === 1) this.hour = (this.hour + 2) % 24; }
  /** Put a player down somewhere with a clean slate. */
  settle(p, x, z, yaw = 0) { if (p.car) { p.car.driver = null; p.car = null; } Object.assign(p, { x, z, y: this.floor(x, z, 1e9), vx: 0, vy: 0, vz: 0, state: 'walk', tilt: 0, air: false, yaw, speed: 0 }); p.hp = Math.max(p.hp, 50); p.cam.yaw = yaw; p.cam.pitch = -0.1; p.warp++; p.police.clear(); p.noHeat = false; p.safe = this.time + 2; p.fresh = true; p.hud.blink(); p.audio.radioOn(false); p.store.save(this, p); }

  // --- what vehicles report ---------------------------------------------------------------
  crash(x, y, z, sp) { this.fx.crash(x, y, z, sp); }
  burning(v) { v.driver.hud.toast('Your car is on fire. Get out!', true); }
  landed(v, air, hit) { const p = v.driver; if (p) { this.fx.thud(clamp(hit / 14, 0.3, 1), v.x, v.z); if (air > 0.75) { const best = air > p.stats.air; p.stats.air = Math.max(best ? air : 0, p.stats.air); const cash = Math.round(air * 40); p.cash += cash; p.hud.toast(`${best ? 'Best air yet' : 'Air'}: ${air.toFixed(1)}s  +$${cash}`); } } this.fx.dust(v.x, v.y + 0.2, v.z, 6); }
  explode(x, y, z, src) {
    this.fx.blast(x, y, z); const driver = src?.driver;
    if (src) { src.vy = 7; src.y += 0.3; src.spin = 1.5; if (driver) { src.driver = null; driver.car = null; driver.y = src.y; this.hurtPlayer(driver, 999); } const by = src.hitBy; if (by?.police) by.police.crime(src.ai?.type === 'cop' ? 1 : 0.7, x, z, true); src.ai = null; }
    for (const v of this.vehicles) if (v !== src) { const d = dist(v.x, v.z, x, z); if (d < 9) { const k = (1 - d / 9), q = 9 * k / v.spec.mass; v.asleep = false; v.vx += (v.x - x) / (d + 0.1) * q; v.vz += (v.z - z) / (d + 0.1) * q; v.vy += 4 * k; v.y += 0.12; v.hurt(95 * k, src?.hitBy); } }
    for (const p of this.people) { const d = dist(p.x, p.z, x, z); if (d < 8 && !p.down) p.knock((p.x - x) / (d + 0.1) * 9, (p.z - z) / (d + 0.1) * 9, 90 * (1 - d / 8)); }
    for (const p of this.onFoot()) { const d = dist(p.x, p.z, x, z); if (d < 8 && p !== driver) { this.hurtPlayer(p, 85 * (1 - d / 8)); if (p.state !== 'dead') p.knock(p.x - x, p.z - z, 0); } }
    this.pop.panic(x, z, 55);
  }

  draw(R, night) {
    const f = this.focus, c = this.player.cam;
    const cam = this.sceneCam, clear = v => !(this.scene && cam && dist(v.x, v.z, cam.x, cam.z) < 4.5);
    for (const v of this.vehicles) if (dist(v.x, v.z, c.x, c.z) < 280 && clear(v)) v.draw(R, night); for (const p of this.people) if (dist(p.x, p.z, c.x, c.z) < 110) p.draw(R); for (const p of this.players) if (!p.car && dist(p.x, p.z, c.x, c.z) < 280) p.draw(R);
    for (const v of this.vehicles) if (v.route && dist(v.x, v.z, c.x, c.z) < 90) busLettering(R, v, v.matrix());
    // The route numbers on a stop's flag, for those close enough to read.
    this.city.trunks.near(c.x, c.z, 35, p => {
      if (p.type !== 'busstop' || p.down) return;
      p.letters ||= p.routes.split(' ').slice(0, 6).flatMap((name, i, all) => { const row = i >> 1, right = all.length === 1 || (i === all.length - 1 && i % 2 === 0) ? 0 : (i % 2 ? 0.16 : -0.16);
        return lettering(name, 0.7).flatMap(([ch, dx, , sx, sy]) => [1, -1].map(k => ({ mesh: 'glyph' + ch, m: pose(mat(), p.x - Math.cos(p.yaw) * (right + dx * 0.4) * k + Math.sin(p.yaw) * 0.04 * k, p.y + 2.8 - row * 0.15, p.z - Math.sin(p.yaw) * (right + dx * 0.4) * k - Math.cos(p.yaw) * 0.04 * k, p.yaw + (k < 0 ? Math.PI : 0), 0, 0, sx * 0.4, sy * 0.4, 1) }))); });
      for (const l of p.letters) R.draw(l.mesh, l.m, 0.08, 0.08, 0.1, 0.8);
    });
    // Signs are lettered the first time they come into view.
    this.city.signs.near(c.x, c.z, 75, s => {
      s.letters ||= lettering(s.name, s.room).map(([ch, right, up, sx, sy]) => ({ mesh: 'glyph' + ch, m: pose(mat(), s.x - Math.cos(s.yaw) * right, s.y + up, s.z - Math.sin(s.yaw) * right, s.yaw, 0, 0, sx, sy, 1) }));
      for (const l of s.letters) R.draw(l.mesh, l.m, 1, 0.97, 0.9, 0.8);
    });
    this.props.draw(R); this.pop.drawSignals(R, f); this.missions.draw(R); this.fx.draw(R);
  }
  headlights(night) { const v = this.player.car; if (!v || v.dead || night < 0.25) return null; const s = Math.sin(v.yaw), q = Math.cos(v.yaw), p = v.pitch - 0.1, L = v.spec.len / 2; return { p: [v.x + s * L, v.y + 0.85, v.z - q * L], d: [s * Math.cos(p), Math.sin(p), -q * Math.cos(p)], on: 1 }; }
}
const IDLE = { gas: 0, steer: 0, hand: false };
export const STILL = { hit: () => false, down: () => false, moveX: 0, moveY: 0, gas: 0, lookX: 0, lookY: 0 };
