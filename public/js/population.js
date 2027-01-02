// Keeps the streets alive around the player: traffic, parked cars, signals, pedestrians.
import { Vehicle } from './vehicle.js';
import { Person } from './people.js';
import { along, other, legal } from './atlas.js';
import { pointAt, project, routeTurn } from './muni.js';
import { mat, pose, clamp, angDiff, headingTo, segPoint, pick, dist, damp } from './math.js';

const CRUISE = [7, 11, 15, 24, 14], KINDS = ['sedan', 'sedan', 'hatch', 'hatch', 'suv', 'suv', 'robo', 'taxi', 'van', 'sedan', 'muscle', 'sports', 'hatch', 'suv'];
const P = {}, Q = {};

/** Traffic light for a road at a junction: 'g', 'y' or 'r'. */
export function signalFor(n, e, time) {
  if (!n.signal) return 'g';
  const main = (n.main ||= n.edges.reduce((a, b) => (b.rank > a.rank ? b : a))), axis = Math.abs(Math.sin(e.yaw - main.yaw)) > 0.7 ? 1 : 0, t = (time + n.id * 5.3) % 20;
  return axis === 0 ? (t < 8 ? 'g' : t < 9.5 ? 'y' : 'r') : (t >= 10.5 && t < 18.5 ? 'g' : t >= 18.5 ? 'y' : 'r');
}

export class Population {
  constructor(game) { this.g = game; this.parked = new Map(); this.density = 1; }

  update(dt) {
    const g = this.g;
    this.tick = (this.tick || 0) - dt; if (this.tick <= 0) { this.tick = 0.25; for (const p of g.players) { this.spawnParked(p); this.spawnTraffic(p); this.spawnBuses(p); this.spawnPeds(p); } this.cull(); }
    for (const v of g.vehicles) if (v.ai?.type === 'traffic' || v.ai?.type === 'flee') this.drive(v, dt);
    for (const p of g.people) if (p.role === 'ped') this.walk(p, dt);
  }

  // --- traffic -------------------------------------------------------------------
  spawnTraffic(pl) {
    const g = this.g, f = pl.focus, want = Math.round(26 * this.density), have = g.vehicles.filter(v => v.ai?.type === 'traffic' && !v.ai.route && (g.players.length < 2 || dist(v.x, v.z, f.x, f.z) < 260)).length; if (have >= want) return;
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * 6.283, r = 70 + Math.random() * 150, up = g.onDeck(f), q = g.atlas.nearestEdge(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, 60, up || Math.random() < 0.15 ? 'any' : undefined); if (!q || q.e.crooked || (up && !q.e.deck && Math.random() < 0.7) || (q.e.w === 0 && Math.random() < 0.7)) continue;
      const seen = g.inView(q.x, q.z), d = g.away(q.x, q.z); if (d < 60 || (seen && d < 170)) continue;
      const from = q.e.one ? (q.e.one === 1 ? q.e.A : q.e.B) : Math.random() < 0.5 ? q.e.A : q.e.B; this.putOnRoad(q.e, from, q.e.len * (from === q.e.A ? q.t : 1 - q.t)); break;
    }
  }
  /** Buses run only on Muni's lines, a few of them around each player. */
  spawnBuses(pl) {
    const g = this.g, f = pl.focus, want = Math.round(3 * this.density), out = g.vehicles.filter(v => v.ai?.route && dist(v.x, v.z, f.x, f.z) < 260); if (out.length >= want) return;
    const near = []; g.city.transit.samples.near(f.x, f.z, 220, q => { near.push(q); });
    for (let k = 0; k < 8 && near.length; k++) {
      const q = pick(near), d = g.away(q.x, q.z); if (d < 60 || d > 230 || (g.inView(q.x, q.z) && d < 170) || out.some(v => v.route === q.r.name && dist(v.x, v.z, q.x, q.z) < 90)) continue;
      const on = g.atlas.nearestEdge(q.x, q.z, 10); if (!on || on.e.deck || Math.abs(on.e.dx * q.dx + on.e.dz * q.dz) < 0.8) continue;
      const e = on.e, from = e.dx * q.dx + e.dz * q.dz > 0 ? e.A : e.B, v = this.putOnRoad(e, from, e.len * (from === e.A ? on.t : 1 - on.t), 'bus'); if (!v) continue;
      v.route = q.r.name; Object.assign(v.ai, { route: q.r, s: q.s, halt: Math.max(0, q.r.stops.findIndex(s => s > q.s + 12)), dwell: 0, lost: 0, mood: 1 }); break;
    }
  }
  /** Keep a bus's place on its line, and say how fast it may go on the way to its next stop. */
  ride(v, ai, dt, want) {
    const r = ai.route, at = project(r, v.x, v.z, ai.s - 10, ai.s + 35);
    if (at.d < 22) { ai.s = Math.max(ai.s, at.s); ai.lost = 0; } else ai.lost += dt;
    ai.lane = ai.e.brt ? 0 : ai.e.lanes - 1;
    if (ai.lost > 4 || ai.s > r.len - 8) { ai.route = null; return want; }
    const halt = r.stops[ai.halt]; if (halt === undefined) return want;
    const d = halt - ai.s - 3; if (d < -6) { ai.halt++; ai.dwell = 0; return want; }
    if (d > 2) return Math.min(want, Math.sqrt(5 * (d - 1)));
    if (Math.abs(v.forward) < 0.8 && (ai.dwell += dt) > 4) { ai.halt++; ai.dwell = 0; return want; }
    return 0;
  }
  putOnRoad(e, from, s, kind, type = 'traffic') {
    const g = this.g; kind ||= e.cable && Math.random() < 0.3 ? 'cable' : e.w < 2 && Math.random() < 0.6 ? pick(KINDS.slice(0, 9)) : pick(KINDS); if (e.w === 0 && kind === 'van') kind = 'hatch';
    // Now and then a patrol car, which takes an interest in speeding.
    if (type === 'traffic' && kind !== 'bus' && kind !== 'cable' && Math.random() < 0.03) kind = 'police';
    const lane = Math.floor(Math.random() * e.lanes); along(e, from, s, e.lanePos[lane], P); if (g.vehicles.some(v => dist(v.x, v.z, P.x, P.z) < 9)) return null;
    const y = e.deck ? e.A.y + (e.B.y - e.A.y) * (e.A === from ? s / e.len : 1 - s / e.len) : g.atlas.terrain(P.x, P.z), v = new Vehicle(kind, P.x, y, P.z, headingTo(P.dx, P.dz));
    v.ai = { type, e, from, lane, next: null, stuck: 0, back: 0, bold: 0, mood: 0.85 + Math.random() * 0.35 }; const v0 = e.w === 3 ? 20 : 6; v.vx = P.dx * v0; v.vz = P.dz * v0; v.pitch = Math.atan2(e.B.y - e.A.y, e.len) * (e.A === from ? 1 : -1); g.vehicles.push(v); return v;
  }
  /** Follow the road through its bends to the next real junction: {n, e, from, d} with d metres beyond this piece. */
  chainEnd(e, from) { let d = 0, n = other(e, from); for (let k = 0; k < 40 && n.joint && d < 160; k++) { const f = n.edges[0] === e ? n.edges[1] : n.edges[0]; from = n; e = f; d += e.len; n = other(e, from); } return { n, e, from, d }; }
  /** Choose the road after a junction: mostly straight on, always legal, and no U-turn unless it is a dead end. */
  chooseNext(ai, v, end) {
    const { n, e } = end;
    if (ai.route) { const q = routeTurn(ai.route, ai.s, n, e); if (q) return q; ai.route = null; }
    const all = n.edges.filter(q => q !== e), opts = all.filter(q => legal(q, n)); if (!opts.length) return all.length && e.one ? pick(all) : e;
    const inYaw = e.B === n ? e.yaw : e.yaw + Math.PI, bend = q => Math.abs(angDiff(q.A === n ? q.yaw : q.yaw + Math.PI, inYaw));
    if (v.kind === 'cable') { const c = opts.filter(q => q.cable && bend(q) < 0.8); return c[0] || opts.sort((p, q) => bend(p) - bend(q))[0]; }
    const ok = opts.filter(q => bend(q) < 2.2 && !(v.kind === 'bus' && q.w === 0) && !q.crooked), list = ok.length ? ok : opts;
    if (ai.type === 'flee') { const p = this.g.nearest(v.x, v.z)?.focus || v; return list.reduce((b, q) => { const o = other(q, n), sc = dist(o.x, o.z, p.x, p.z) - bend(q) * 25 + q.rank * 14 + Math.random() * 30; return sc > b.s ? { s: sc, e: q } : b; }, { s: -1e9 }).e; }
    const straight = list.reduce((p, q) => bend(q) < bend(p) ? q : p); if (Math.random() < (e.fwy ? 0.8 : 0.62)) return straight; const major = list.filter(q => q.w > 0); return pick(major.length ? major : list);
  }
  drive(v, dt) {
    const g = this.g, ai = v.ai, input = { gas: 0, steer: 0, hand: false }, flee = ai.type === 'flee', vf = v.forward; let { e, from } = ai, n = other(e, from);
    const pos = () => ((v.x - from.x) * (n.x - from.x) + (v.z - from.z) * (n.z - from.z)) / e.len; let s = pos();
    // Slide along the pieces of a bending road.
    for (let k = 0; k < 4 && n.joint && s > e.len - 0.5; k++) { e = ai.e = n.edges[0] === e ? n.edges[1] : n.edges[0]; from = ai.from = n; n = other(e, from); s = pos(); }
    const end = this.chainEnd(e, from), last = end.e, N = end.n; if (!ai.next || ai.at !== N) { ai.next = this.chooseNext(ai, v, end); ai.at = N; } const nx = ai.next;
    const trim = last.B === N ? last.trimB : last.trimA, left = e.len - s + end.d - trim, nTrim = nx.A === N ? nx.trimA : nx.trimB, o2 = other(nx, N), ux = (o2.x - N.x) / nx.len, uz = (o2.z - N.z) / nx.len, sn = (v.x - N.x) * ux + (v.z - N.z) * uz, bend = Math.abs(angDiff(headingTo(ux, uz), headingTo(N.x - end.from.x, N.z - end.from.z)));
    if (!N.joint && ((left < 1 && sn > nTrim - 1.5) || left < -trim - 3)) { ai.e = nx; ai.from = N; ai.next = null; ai.lane = nx.fwy !== last.fwy ? nx.lanes - 1 : Math.min(ai.lane, nx.lanes - 1); return this.drive2(v, dt, input); }
    let want = (e.fwy || e.w === 0 ? CRUISE[e.w] : e.limit * 0.447) * ai.mood * (flee ? (e.fwy ? 1.35 : 1.75) : 1); if (e.crooked) want = 4; if (v.kind === 'cable') want = 7;
    // Steer at a point ahead, measured along the road, round bends and through the junction.
    let look = 4.5 + Math.max(0, vf) * 0.42, ce = e, cf = from, cs = s;
    for (;;) { const cn = other(ce, cf), stop = cn === N ? (last.B === N ? last.trimB : last.trimA) : 0, room = ce.len - stop - cs, lane = ce.lanePos[Math.min(ai.lane, ce.lanes - 1)]; if (look <= room) { along(ce, cf, cs + look, lane, P); break; } look -= Math.max(0, room); if (cn === N) { along(nx, N, nTrim + look * 0.6, nx.lanePos[Math.min(ai.lane, nx.lanes - 1)], P); break; } cf = cn; ce = cn.edges[0] === ce ? cn.edges[1] : cn.edges[0]; cs = 0; }
    // Ease off for bends and turns.
    for (let d = e.len - s, q = e, m = n, k = 0; m.joint && d < 45 && k < 8; k++) { if (m.bend > 0.22) want = Math.min(want, Math.sqrt((3 + 2.8 / m.bend) ** 2 * (flee ? 2 : 1) + 9 * Math.max(0, d))); const f = m.edges[0] === q ? m.edges[1] : m.edges[0]; d += f.len; m = other(f, m); q = f; }
    if (bend > 0.45 && left < 45) want = Math.min(want, Math.sqrt((flee ? 90 : 34) + 9 * Math.max(0, left)));
    if (!flee && left < 60) { const sig = signalFor(N, last, g.time); if ((sig === 'r' || (sig === 'y' && left > 9)) && left > -1.5) want = Math.min(want, Math.sqrt(8 * Math.max(0, left - 6.5))); if (left > -1.5 && left < 7 && sig === 'r') want = 0; if (N.stop && N.halt.has(last) && left > 0) want = Math.min(want, Math.sqrt(6 + 7 * Math.max(0, left - 4))); }
    if (ai.route) want = this.ride(v, ai, dt, want);
    // Look for anything in the way.
    const gap = ai.bold > 0 ? 99 : this.clearAhead(v, flee ? 6 : 9 + vf * (e.fwy ? 1.3 : 1)); if (gap < 90) want = Math.min(want, gap < 1.2 ? 0 : Math.sqrt(9 * gap));
    ai.bold -= dt; if (gap < 3 && vf < 0.6) { ai.wait = (ai.wait || 0) + dt; if (ai.wait > 5 + v.id % 4) { ai.bold = 2.2; ai.wait = 0; if (Math.random() < 0.6) g.fx.horn(v.id); } } else if (vf > 2) ai.wait = 0;
    const err = angDiff(headingTo(P.x - v.x, P.z - v.z), v.yaw);
    if (want > 3 && Math.abs(vf) < 0.7 && gap > 3) { ai.stuck += dt; if (ai.stuck > 1.6) { ai.back = 1.3; ai.stuck = 0; } } else ai.stuck = Math.max(0, ai.stuck - dt);
    if (ai.back > 0) { ai.back -= dt; input.gas = -0.8; input.steer = -Math.sign(err || 1); } else { input.steer = clamp(err * 2.4, -1, 1); if (Math.abs(err) > 0.8) want = Math.min(want, 5); input.gas = clamp((want - vf) * 0.45, -1, 1); if (vf < 0.7 && input.gas < 0) { input.gas = 0; input.hand = true; } }
    v.step(dt, input, g);
  }
  drive2(v, dt, input) { input.gas = 0.2; v.step(dt, input, this.g); }
  /** Metres of clear road ahead of a vehicle's bumper (99 = clear). */
  clearAhead(v, range) {
    const g = this.g, s = Math.sin(v.yaw), c = Math.cos(v.yaw), nose = v.spec.len / 2, w = v.spec.wid / 2; let best = 99;
    const test = (x, z, r) => { const dx = x - v.x, dz = z - v.z, f = dx * s - dz * c; if (f < nose * 0.5 || f > range + nose + r) return; if (Math.abs(dx * c + dz * s) < w + 0.25 + Math.min(r, 1.1)) best = Math.min(best, Math.max(0, f - nose - r)); };
    for (const o of g.vehicles) if (o !== v && Math.abs(o.x - v.x) < range + 9 && Math.abs(o.z - v.z) < range + 9 && Math.abs(o.y - v.y) < 3) { const a = Math.abs(Math.cos(o.yaw - v.yaw)); const os = Math.sin(o.yaw), oc = Math.cos(o.yaw); for (const p of o.spots) test(o.x + os * p, o.z - oc * p, o.r + a * 0.2); }
    for (const p of g.people) if (Math.abs(p.x - v.x) < range + 4 && Math.abs(p.z - v.z) < range + 4 && Math.abs(p.y - v.y) < 3) test(p.x, p.z, 0.7); for (const p of g.onFoot()) if (Math.abs(p.y - v.y) < 3) test(p.x, p.z, 0.7);
    return best;
  }

  // --- parked cars: deterministic slots, so the same car waits where you left the block ---------
  spawnParked(pl) {
    const g = this.g, f = pl.focus, many = g.players.length > 1; let near = 0; if (many) { for (const v of this.parked.values()) if (dist(v.x, v.z, f.x, f.z) < 130) near++; } const full = () => (many ? near : this.parked.size) > 46 * this.density; if (full()) return;
    g.atlas.edgeGrid.near(f.x, f.z, 130, e => {
      if (e.deck || e.w === 0 || e.crooked || e.name === 'Great Hwy') return;
      for (let s = e.A.joint ? 3 : e.trimA + 11, k = 0; s < e.len - (other(e, e.A).joint ? 3 : e.trimB + 9); s += 6.6, k++) for (const side of [-1, 1]) {
        const h = ((e.id * 92821 + k * 68917 + (side + 1) * 31337) >>> 3) % 100; if (h > 34) continue; const key = e.id * 1000 + k * 2 + (side > 0 ? 1 : 0); if (this.parked.has(key)) continue;
        along(e, e.A, s, side * (e.hw - 1.12), P); const d = dist(P.x, P.z, f.x, f.z); if (d > 125 || (d < 90 && !pl.fresh && g.inView(P.x, P.z)) || full()) continue;
        if (g.vehicles.some(v => dist(v.x, v.z, P.x, P.z) < 5)) continue;
        const v = new Vehicle(KINDS[h % 12 === 7 ? 0 : h % 12], P.x, g.atlas.terrain(P.x, P.z), P.z, e.yaw + ((e.one ? e.one < 0 : side < 0) ? Math.PI : 0)); const Y = 1.2; if (g.city.parklets.some(q => dist(q.x, q.z, P.x, P.z) < 5) || g.city.busStops.some(q => dist(q.x, q.z, P.x, P.z) < 6)) continue; v.pitch = Math.atan2(g.ground(P.x + Math.sin(v.yaw) * 2, P.z - Math.cos(v.yaw) * 2, v.y + Y) - g.ground(P.x - Math.sin(v.yaw) * 2, P.z + Math.cos(v.yaw) * 2, v.y + Y), 4);
        v.slot = key; this.parked.set(key, v); g.vehicles.push(v); near++;
      }
    });
    pl.fresh = false;
  }

  // --- pedestrians ---------------------------------------------------------------------------------
  spawnPeds(pl) {
    const g = this.g, f = pl.focus, z = g.atlas.zoneAt(f.x, f.z), busy = { tower: 1.2, shop: 1.2, mid: 1, vic: 0.7, ware: 0.6, stucco: 0.45, none: 0.15 }[z.style], want = Math.round(26 * busy * this.density), have = g.people.filter(p => p.role === 'ped' && (g.players.length < 2 || dist(p.x, p.z, f.x, f.z) < 135)).length; if (have >= want) return;
    for (let k = 0; k < 5; k++) {
      const a = Math.random() * 6.283, r = 25 + Math.random() * 75, q = g.atlas.nearestEdge(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, 40); if (!q || q.e.crooked) continue; const d = g.away(q.x, q.z); if (g.inView(q.x, q.z) && d < 75) continue;
      const side = Math.random() < 0.5 ? -1 : 1, from = Math.random() < 0.5 ? q.e.A : q.e.B, s = q.e.len * (from === q.e.A ? q.t : 1 - q.t); along(q.e, from, s, side * (q.e.hw + q.e.sw * 0.55), P); if (g.atlas.shore(P.x, P.z) < 2 && !q.e.deck) continue;
      const p = new Person(P.x, g.floor(P.x, P.z, q.e.deck ? 1e9 : g.atlas.terrain(P.x, P.z) + 1), P.z, headingTo(P.dx, P.dz)); p.path = { e: q.e, from, side }; p.pace = 1.1 + Math.random() * 0.7; g.people.push(p); break;
    }
  }
  walk(p, dt) {
    const g = this.g; if (p.tumble(dt, g)) return; p.t += dt;
    if (p.state === 'flee') { const d = p.fear || g.nearest(p.x, p.z) || p; p.move(dt, g, headingTo(p.x - d.x, p.z - d.z) + Math.sin(p.phase * 0.2) * 0.5, 5.2); if (p.t > 9) { p.state = 'walk'; p.path = null; } return; }
    if (p.state === 'idle') { p.move(dt, g, p.yaw, 0); return; }
    let w = p.path; if (!w) { const q = g.atlas.nearestEdge(p.x, p.z, 60); if (!q) { p.gone = true; return; } const e = q.e, side = ((p.x - e.A.x) * -e.dz + (p.z - e.A.z) * e.dx) > 0 ? 1 : -1; w = p.path = { e, from: e.A, side }; }
    const { e, from, side } = w, n = other(e, from), fx = (n.x - from.x) / e.len, fz = (n.z - from.z) / e.len, s = (p.x - from.x) * fx + (p.z - from.z) * fz, trim = e.B === n ? e.trimB : e.trimA;
    if (s > e.len - Math.max(trim, n.joint ? 0.5 : 2)) { // turn the corner: keep to the same side of the pavement
      const opts = n.edges.filter(q => !q.crooked && !q.fwy && (q !== e || n.edges.length === 1)), q = pick(opts.length ? opts : [e]); p.path = { e: q, from: n, side: n.joint || Math.random() < 0.7 ? side : -side }; return;
    }
    along(e, from, Math.max(s + 2.5, (e.A === from ? e.trimA : e.trimB) + 1), side * (e.hw + e.sw * 0.55), P); let pace = p.pace;
    for (const v of g.vehicles) if (v.speed > 7 && Math.abs(v.x - p.x) < 9 && Math.abs(v.z - p.z) < 9) { const t = ((p.x - v.x) * v.vx + (p.z - v.z) * v.vz) / v.speed; if (t > 0 && segPoint(p.x, p.z, v.x, v.z, v.x + v.vx, v.z + v.vz).d < 1.6 && v.driver) { p.state = 'flee'; p.t = 5; p.fear = v; } }
    p.move(dt, g, headingTo(P.x - p.x, P.z - p.z), pace, 5);
  }
  /** Scare everyone in earshot. */
  panic(x, z, r) { for (const p of this.g.people) if (p.role === 'ped' && !p.down && dist(p.x, p.z, x, z) < r) { p.state = 'flee'; p.t = 0; p.fear = { x, z }; } }

  cull() {
    const g = this.g;
    g.vehicles = g.vehicles.filter(v => { if (v.keep || v.driver) return true; const d = g.away(v.x, v.z), wreck = v.dead && v.age > (v.diedAt ||= v.age) + 25, far = d > (v.ai ? 260 : 210) || (d > 130 && v.ai?.type === 'traffic' && !v.ai.route && !g.inView(v.x, v.z) && Math.random() < 0.08) || (wreck && !g.inView(v.x, v.z)) || v.y < -7; if (far && v.slot != null) this.parked.delete(v.slot); return !far; });
    const there = new Set(g.vehicles); for (const [k, v] of this.parked) if (v.driver || v.dead || !there.has(v)) { if (!there.has(v) || g.away(v.x, v.z) > 200) this.parked.delete(k); }
    g.people = g.people.filter(p => p.keep || !(p.gone || g.away(p.x, p.z) > 135 || (p.state === 'dead' && p.t > 14)));
  }

  drawSignals(R, f) {
    for (const [list, mesh] of [['stops', 'stop'], ['oneways', 'oneway']]) for (const p of this.near(f, list)) if (!p.down) { p.m ||= pose(mat(), p.x, p.y + 0.1, p.z, p.yaw); p.mesh = mesh; R.draw(mesh, p.m); }
    for (const p of this.near(f, 'signals')) {
      p.m ||= pose(mat(), p.x, p.y + 0.1, p.z, p.yaw); p.mesh = 'signal'; if (p.down) continue; R.draw('signal', p.m);
      const s = signalFor(p.n, p.e, this.g.time), c = s === 'g' ? [0.1, 1, 0.45] : s === 'y' ? [1, 0.65, 0.1] : [1, 0.1, 0.06], y = p.y + (s === 'g' ? 2.98 : s === 'y' ? 3.25 : 3.52), x = p.x + p.dx * 0.25, z = p.z + p.dz * 0.25;
      R.sprite(1, x, y, z, 1.15, ...c, 1); R.sprite(1, x, y, z, 0.4, 1, 1, 1, 0.7);
    }
  }
  /** Street signs around the player, refreshed twice a second. */
  near(f, kind) { const c = (this.cache ||= {})[kind] ||= { t: -9, l: [] }; if (this.g.time - c.t > 0.5 || c.t > this.g.time) { c.t = this.g.time; c.l = this.g.city[kind].filter(n => Math.abs(n.x - f.x) < 150 && Math.abs(n.z - f.z) < 150); } return c.l; }
}
