// Wanted level, pursuit cars, officers on foot, arrests.
import { Person } from './people.js';
import { Vehicle } from './vehicle.js';
import { along } from './atlas.js';
import { drivePath } from './routes.js';
import { clamp, angDiff, headingTo, dist } from './math.js';

const P = {};
const UNIFORM = { top: [0.1, 0.13, 0.24], legs: [0.09, 0.1, 0.16], hat: [0.08, 0.1, 0.18], role: 'cop' };

export class Police {
  /** One per player: your wanted level, and the cars and officers after you. */
  constructor(game, player) { this.g = game; this.p = player; this.heat = 0; this.cool = 0; this.arrest = 0; this.tick = 0; }
  get stars() { return Math.min(5, Math.floor(this.heat)); }
  /** Report a crime worth `n` stars at a place; ignored if nobody could have seen it. */
  crime(n, x, z, loud) {
    const g = this.g; if (this.p.noHeat) return; const seen = loud || this.stars > 0 || g.people.some(p => !p.down && dist(p.x, p.z, x, z) < 40); if (!seen) return;
    const before = this.stars; this.heat = Math.min(5.9, this.heat + n); this.cool = 0; if (this.stars > before) this.p.hud.wanted(this.stars, true);
  }
  set(n) { this.heat = n; this.cool = 0; this.p.hud.wanted(this.stars, n > 0); }
  clear() { this.heat = 0; this.cool = 0; this.arrest = 0; for (const v of this.g.vehicles) if (v.ai?.type === 'cop' && v.ai.of === this) { v.siren = false; v.ai = { type: 'traffic', e: null }; this.release(v); } for (const p of this.g.people) if (p.role === 'cop' && (p.of || this) === this) { p.of = null; p.role = 'ped'; p.state = 'walk'; p.path = null; p.pace = 1.4; p.aim = 0; } this.p.hud.wanted(0); }
  release(v) { const q = this.g.atlas.nearestEdge(v.x, v.z, 80, v.y); if (!q) { v.ai = null; return; } const f = Math.cos(q.e.yaw - v.yaw) > 0; v.ai = { type: 'traffic', e: q.e, from: f ? q.e.A : q.e.B, lane: 0, next: null, stuck: 0, back: 0, bold: 0, mood: 1 }; }

  update(dt) {
    const g = this.g, pl = this.p, f = pl.focus, stars = this.stars;
    // An officer pulled from a car has no one to answer to until somebody is wanted.
    for (const p of g.people) if (p.role === 'cop' && !p.of && g.nearest(p.x, p.z) === pl) p.of = this;
    const cops = g.vehicles.filter(v => v.ai?.type === 'cop' && v.ai.of === this && !v.dead), feet = g.people.filter(p => p.role === 'cop' && p.of === this && !p.down);
    if (this.heat > 0) {
      const near = [...cops, ...feet].some(c => dist(c.x, c.z, f.x, f.z) < 62); this.seen = near;
      if (stars === 0) { this.heat = Math.max(0, this.heat - dt * 0.03); }
      else if (near) this.cool = 0; else { this.cool += dt; if (this.cool > 9 + stars * 4) { pl.hud.toast('You lost them'); this.clear(); } }
      this.tick -= dt; if (stars > 0 && this.tick <= 0) { this.tick = 1.4; if (cops.length < [0, 2, 3, 4, 5, 6][stars]) this.spawnCar(f, stars); }
    }
    if (this.heat === 0 && pl.car && !pl.missions.active) this.radar(f, pl.car);
    for (const v of cops) this.pursue(v, dt, f, stars);
    let grab = false; for (const p of g.people) if (p.role === 'cop' && p.of === this) grab = this.officer(p, dt, f, stars) || grab;
    if (grab && !pl.down) { this.arrest += dt; if (this.arrest > 1.3) { this.arrest = 0; g.busted(pl); } } else this.arrest = Math.max(0, this.arrest - dt * 2);
  }

  /** A patrol car that sees you well over the limit pulls out after you. */
  radar(f, car) {
    const mph = car.speed * 2.237; if (mph < 35) return;
    const q = this.g.atlas.nearestEdge(car.x, car.z, 20, car.y); if (!q || q.e.fwy || mph < q.e.limit + 20) return;
    const v = this.g.vehicles.find(v => v.kind === 'police' && v !== car && v.ai?.type === 'traffic' && !v.dead && dist(v.x, v.z, car.x, car.z) < 40); if (!v) return;
    v.ai = { type: 'cop', of: this, path: [], think: 0, stuck: 0, back: 0, crew: 1 }; v.siren = true;
    this.crime(1, car.x, car.z, true); this.p.hud.toast(`Clocked at ${Math.round(mph)} in a ${q.e.limit} zone`);
  }

  spawnCar(f, stars) {
    const g = this.g;
    for (let k = 0; k < 14; k++) {
      const a = Math.random() * 6.283, r = 95 + Math.random() * 110, q = g.atlas.nearestEdge(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, 60, g.onDeck(f) ? 'any' : undefined); if (!q) continue; const d = dist(q.x, q.z, f.x, f.z); if (d < 80 || (g.inView(q.x, q.z) && d < 150)) continue;
      const from = dist(q.e.A.x, q.e.A.z, f.x, f.z) > dist(q.e.B.x, q.e.B.z, f.x, f.z) ? q.e.A : q.e.B; along(q.e, from, q.e.len * 0.5, q.e.lanePos.at(-1), P); if (g.vehicles.some(v => dist(v.x, v.z, P.x, P.z) < 9)) continue;
      const heavy = stars >= 4 && Math.random() < 0.5, v = new Vehicle(heavy ? 'suv' : 'police', P.x, q.e.deck ? (q.e.A.y + q.e.B.y) / 2 : g.atlas.terrain(P.x, P.z), P.z, headingTo(P.dx, P.dz), heavy ? [0.06, 0.07, 0.09] : null);
      v.ai = { type: 'cop', of: this, path: [], think: 0, stuck: 0, back: 0, crew: 2 }; v.siren = true; g.vehicles.push(v); return v;
    }
  }

  pursue(v, dt, f, stars) {
    const g = this.g, ai = v.ai, pl = this.p, input = { gas: 0, steer: 0, hand: false }, d = dist(v.x, v.z, f.x, f.z), vf = v.forward, car = pl.car, ts = car ? car.speed : 0;
    ai.think -= dt; if (ai.think <= 0) { ai.think = 0.9; ai.path = d > 38 ? (drivePath(g.atlas, v, f) || []).slice(1, -1) : []; }
    let tx = f.x, tz = f.z, want = 60; while (ai.path.length && dist(ai.path[0].x, ai.path[0].z, v.x, v.z) < 13) ai.path.shift();
    if (ai.path.length) { const n = ai.path[0], m = ai.path[1]; tx = n.x; tz = n.z; const dn = dist(v.x, v.z, n.x, n.z); if (m) { const bend = Math.abs(angDiff(headingTo(m.x - n.x, m.z - n.z), headingTo(n.x - v.x, n.z - v.z))); if (bend > 0.4) want = Math.sqrt(70 + 15 * dn); } }
    else if (car) { const lead = clamp(d / 30, 0, 0.9); tx += car.vx * lead; tz += car.vz * lead; }
    if (stars < 2 && car && d < 26) want = Math.min(want, ts + 3 + d * 0.15);   // one star: tail, do not ram
    const err = angDiff(headingTo(tx - v.x, tz - v.z), v.yaw); if (Math.abs(err) > 0.9) want = Math.min(want, 9); if (d < 13 && ts < 3) want = 0; else if (ts < 5 && d < 60) want = Math.min(want, Math.sqrt(12 * Math.max(0.5, d - 9)));
    if (want > 3 && Math.abs(vf) < 0.8) { ai.stuck += dt; if (ai.stuck > 1.1) { ai.back = 1.3; ai.stuck = 0; } } else ai.stuck = 0;
    if (ai.back > 0) { ai.back -= dt; input.gas = -1; input.steer = -Math.sign(err || 1); } else { input.steer = clamp(err * 2.3, -1, 1); input.gas = clamp((want - vf) * 0.4, -1, 1); if (vf < 0.7 && input.gas < 0) { input.gas = 0; input.hand = true; } if (Math.abs(err) > 1.1 && vf > 11) input.hand = true; }
    v.step(dt, input, g);
    if (ai.crew > 0 && stars > 0 && d < 17 && v.speed < 2.5 && ts < 4 && !pl.down) { ai.crew--; ai.think = 0.5; const s = ai.crew ? 1 : -1, x = v.x + Math.cos(v.yaw) * 1.6 * s, z = v.z + Math.sin(v.yaw) * 1.6 * s, p = new Person(x, g.floor(x, z, v.y + 1), z, v.yaw, UNIFORM); p.hp = 90; p.of = this; p.car = v; p.reload = 1 + Math.random(); g.people.push(p); }
  }

  /** Returns true while this officer has hands on the player. */
  officer(p, dt, f, stars) {
    const g = this.g, pl = this.p; if (p.tumble(dt, g)) { if (p.state === 'flee') p.state = 'walk'; return false; }
    if (p.state === 'flee') p.state = 'walk'; const d = dist(p.x, p.z, f.x, f.z), car = pl.car, yaw = headingTo(f.x - p.x, f.z - p.z); p.punch = 0;
    if (d > 45) { const v = p.car; if (v && !v.dead && v.ai && dist(v.x, v.z, p.x, p.z) < 4) { v.ai.crew = Math.min(2, (v.ai.crew || 0) + 1); p.gone = true; g.people.splice(g.people.indexOf(p), 1); return false; } if (v && !v.dead && d > 60) { p.aim = 0; p.move(dt, g, headingTo(v.x - p.x, v.z - p.z), 5.4); return false; } }
    const armed = stars >= 2 && !pl.down, close = car ? 2.9 : 1.5, stop = armed && d < 24 && d > 8 && g.clearLine(p.x, p.y + 1.5, p.z, f.x, f.y + 1, f.z); p.aim = armed && d < 34 ? 1 : 0;
    if (stop) { p.yaw = yaw; p.move(dt, g, yaw, 0); } else p.move(dt, g, yaw, d > close * 0.8 ? 5.6 : 0);
    p.reload -= dt; if (armed && d < 34 && p.reload <= 0) { p.reload = 0.7 + Math.random() * 1.1; if (g.clearLine(p.x, p.y + 1.5, p.z, f.x, f.y + 1, f.z)) { const hit = Math.random() < clamp(0.62 - d * 0.011 - (car ? car.speed : pl.speed) * 0.025, 0.06, 0.6); g.fx.tracer(p.x + Math.sin(p.yaw) * 0.8, p.y + 1.42, p.z - Math.cos(p.yaw) * 0.8, f.x + (hit ? 0 : 1.4 * (Math.random() - 0.5) * 3), f.y + 1.1, f.z + (hit ? 0 : (Math.random() - 0.5) * 3)); if (hit) car ? car.hurt(5) : g.hurtPlayer(pl, 6); } }
    return d < close && (!car || car.speed < 2.2) && !pl.air;
  }
}
