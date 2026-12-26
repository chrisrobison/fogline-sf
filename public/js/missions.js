// Runs everything with a goal: story missions, races, taxi fares, pickups, garages. All content comes from data/*.json.
import { Person } from './people.js';
import { Vehicle } from './vehicle.js';
import { drivePath } from './routes.js';
import { mat, pose, dist, clamp } from './math.js';

const COL = { mission: [1, 0.78, 0.2], race: [0.25, 0.85, 1], goal: [1, 0.35, 0.55], shop: [0.45, 1, 0.6], fare: [1, 0.85, 0.2] };
const ICON = { pistol: [0.25, 0.27, 0.3], smg: [0.15, 0.16, 0.18], armor: [0.2, 0.4, 0.7], health: [0.85, 0.2, 0.2], cash: [0.3, 0.7, 0.35], horn: [0.85, 0.65, 0.2] };

export class Missions {
  constructor(g) {
    this.g = g; this.done = new Set(); this.horns = new Set(); this.best = {}; this.active = null; this.targets = []; this.path = null; this.waypoint = null; this.fog = null; this.items = []; this.actors = {}; this.near = null; this.m = mat();
    const d = g.data; this.list = d.missions.missions; this.races = d.missions.races.map(r => ({ ...r, pos: g.place(r.at) })); this.sprays = d.places.respray.map(at => g.place(at));
    for (const [k, c] of Object.entries(d.missions.cast)) { const q = g.place(c.at, 'walk'), p = new Person(q.x, q.y, q.z, q.yaw + Math.PI / 2, { role: 'cast', top: c.top, hair: c.hair }); p.state = 'idle'; p.keep = true; this.actors[k] = p; }
    for (const p of d.places.pickups) { const q = g.place(p.at, 'walk'); this.items.push({ type: p.type, price: p.price || 0, x: q.x, y: q.y, z: q.z, off: 0 }); }
    d.places.horns.forEach((at, i) => { const q = g.place(at, 'walk'); this.items.push({ type: 'horn', id: i, x: q.x, y: q.y, z: q.z, off: 0 }); });
  }
  available() { return this.active ? [] : this.list.filter(m => !this.done.has(m.id) && (m.needs || []).every(n => this.done.has(n))); }
  /** Things worth drawing on the maps: [{x, z, c, label}]. */
  blips() {
    const out = []; if (this.waypoint) out.push({ ...this.waypoint, c: '#c58cff', label: '' });
    if (this.active) { for (const t of this.targets) out.push({ x: t.x, z: t.z, c: '#ff5a8c', label: '', far: true }); return out; }
    const seen = new Set(); for (const m of this.available()) if (!seen.has(m.giver)) { seen.add(m.giver); const a = this.actors[m.giver]; out.push({ x: a.x, z: a.z, c: '#ffc733', label: this.g.data.missions.cast[m.giver].name[0], far: true }); }
    for (const r of this.races) out.push({ x: r.pos.x, z: r.pos.z, c: '#40d9ff', label: '' }); for (const s of this.sprays) out.push({ x: s.x, z: s.z, c: '#73ff99', label: '' });
    for (const i of this.items) if (i.price && !i.off) out.push({ x: i.x, z: i.z, c: '#ffffff', label: '' }); return out;
  }

  start(m, kind = 'mission') { this.active = { m, kind, i: -1, t: 0 }; this.path = null; this.g.hud.big(m.title, kind === 'race' ? 'Reach every checkpoint' : ''); this.g.audio.sting(true, true); this.next(); }
  next() {
    const a = this.active, g = this.g; a.i++; this.clearTargets(); const s = a.m.steps[a.i]; if (!s) return this.pass(); a.t = s.time || 0; a.step = s; g.hud.objective(s.text || '');
    if (s.do === 'talk') { if (s.lines) { g.scene = { t: 0, lines: s.lines, k: -1, angle: null }; this.advanceTalk(); } }
    else if (s.do === 'goto') { const p = s.pos || g.place(s.at); this.targets = [{ x: p.x, y: p.y, z: p.z, r: s.r || 5.5 }]; }
    else if (s.do === 'collect') { this.targets = s.at.map(at => { const p = g.place(at); return { x: p.x, y: p.y, z: p.z, r: 4.5, take: true }; }); a.total = this.targets.length; }
    else if (s.do === 'race') { a.clock = 0; a.k = 0; a.pts = s.points.map(at => g.place(at)); this.raceTargets(); }
    else if (s.do === 'enter') { const p = g.place(s.at, s.kind === 'cable' ? 'road' : 'park'); this.clearSpot(p); const v = new Vehicle(s.kind, p.x, p.y, p.z, p.yaw); v.keep = true; g.vehicles.push(v); a.ride = v; this.targets = [v]; }
    else if (s.do === 'destroy') { a.foes = s.at.map(at => { const p = g.place(at); this.clearSpot(p); const e = p.e, v = new Vehicle(s.kind, p.x, p.y, p.z, p.yaw, s.color); v.ai = { type: s.ai, e, from: Math.abs(p.yaw - e.yaw) < 0.1 ? e.A : e.B, lane: 0, next: null, stuck: 0, back: 0, bold: 0, mood: 1 }; if (s.tough) v.hp *= s.tough; v.keep = true; g.vehicles.push(v); return v; }); this.targets = a.foes; }
    else if (s.do === 'wanted') { g.police.set(s.stars + 0.2); this.next(); }
    else if (s.do === 'weather') { if (s.fog != null) { this.fog = s.fog; g.fog = Math.max(g.fog, s.fog * 0.8); } if (s.hour != null) { g.hour = s.hour; g.hud.blink(); } this.next(); }
    else if (s.do === 'lose' && g.police.stars === 0) this.next();
    this.path = null;
  }
  clearSpot(p) { const g = this.g; g.vehicles = g.vehicles.filter(v => v === g.player.car || dist(v.x, v.z, p.x, p.z) > 9); }
  advanceTalk() { const g = this.g, s = g.scene; s.k++; s.t = 0; if (s.k >= s.lines.length) { g.scene = null; g.hud.say(null); this.next(); } else { g.hud.say(...s.lines[s.k]); g.audio.blip(s.lines[s.k][0]); } }
  raceTargets() { const a = this.active; this.targets = a.pts.slice(a.k, a.k + 1).map(p => ({ x: p.x, y: p.y, z: p.z, r: 11 })); this.g.hud.objective(`Checkpoint ${a.k + 1} of ${a.pts.length}`); this.path = null; }
  clearTargets() { for (const v of this.active?.foes || []) if (v.dead) v.keep = false; this.targets = []; }
  entered(v) { const a = this.active; if (a?.step?.do === 'enter' && v === a.ride) this.next(); else if (v.kind === 'taxi' && !a) this.g.hud.toast('Press T to pick up fares'); }

  pass() {
    const g = this.g, a = this.active; this.end(); if (a.kind === 'mission') { this.done.add(a.m.id); g.cash += a.m.pay; g.hud.big('Done and dusted', `+$${a.m.pay}`); if (this.done.size === this.list.length) setTimeout(() => g.hud.toast('Story complete. The city is still open.'), 5000); }
    if (a.kind === 'race') { const t = a.clock, old = this.best[a.m.id], rec = !old || t < old, cash = t < a.m.par ? 600 : 200; g.cash += cash; if (rec) this.best[a.m.id] = t; g.hud.big(clock(t), `${rec ? 'Personal best' : 'Best ' + clock(old)}  +$${cash}`); g.store.score(a.m.id, t).then(r => r && g.hud.toast(`You are #${r.rank} on the ${a.m.title} board`)); }
    if (a.kind === 'fare') { g.cash += a.m.pay; this.streak = (this.streak || 0) + 1; g.hud.toast(`Fare paid: +$${a.m.pay}`); if (g.player.car?.kind === 'taxi') this.after = 1.5; }
    g.audio.sting(true); g.store.save(g);
  }
  fail(why) { const a = this.active; if (!a) return; const g = this.g; g.scene = null; g.hud.say(null); this.end(); this.streak = 0; g.hud.toast(`${a.m.title} failed. ${why}.`, true); g.audio.sting(false); }
  end() { const a = this.active; for (const v of [a.ride, ...(a.foes || [])]) if (v) { v.keep = false; if (v.ai?.type === 'flee') v.ai.type = 'traffic'; } if (a.guest) a.guest.keep = false; this.active = null; this.targets = []; this.path = null; this.fog = null; this.g.hud.objective(''); this.g.hud.timer(null); }

  /** A taxi fare is just a generated two-step mission. */
  fare() {
    const g = this.g, f = g.focus, spot = (lo, hi) => { for (let k = 0; k < 60; k++) { const a = Math.random() * 6.283, r = lo + Math.random() * (hi - lo), q = g.atlas.nearestEdge(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, 80); if (q && !q.e.deck && q.e.len > 16 && q.e.w > 0 && g.atlas.shore(q.x, q.z) > 12) { const s = q.e.len / 2, o = q.e.lanePos.at(-1); return { x: q.e.A.x + q.e.dx * s - q.e.dz * o, z: q.e.A.z + q.e.dz * s + q.e.dx * o, e: q.e, s }; } } return null; };
    const a = spot(60, 200), b = spot(450, 1700); if (!a || !b) return; a.y = g.ground(a.x, a.z, 1e9); b.y = g.ground(b.x, b.z, 1e9); const d = dist(a.x, a.z, b.x, b.z), zone = g.atlas.zoneAt(b.x, b.z).name;
    this.start({ title: 'Fare', pay: Math.round(30 + d * 0.13 + (this.streak || 0) * 12), steps: [{ do: 'goto', pos: a, text: 'Pick up the fare', kind: 'taxi' }, { do: 'goto', pos: b, text: `Take them to ${zone}`, kind: 'taxi', time: Math.round(28 + d / 8.5) }] }, 'fare');
    const e = a.e, o = e.hw + 1.4, x = e.A.x + e.dx * a.s - e.dz * o, z = e.A.z + e.dz * a.s + e.dx * o, p = new Person(x, g.floor(x, z), z, e.yaw - Math.PI / 2); p.role = 'cast'; p.state = 'idle'; p.keep = true; g.people.push(p); this.active.guest = p;
  }
  drop(x, z, n) { this.items.push({ type: 'cash', n, x, y: this.g.floor(x, z, this.g.focus.y + 2), z, off: 0, temp: 40 }); }

  update(dt, inp) {
    const g = this.g, p = g.player, f = g.focus, a = this.active, stopped = !p.car || p.car.speed < 4; this.near = null;
    if (g.scene) return; if (p.state === 'dead') return;
    for (const c of Object.values(this.actors)) if (dist(c.x, c.z, f.x, f.z) < 60) { c.hp = 60; if (c.down) c.tumble(dt, g); else c.state = 'idle'; if (!g.people.includes(c)) g.people.push(c); }
    if (this.after > 0 && (this.after -= dt) <= 0 && p.car?.kind === 'taxi' && !a) return this.fare();
    if (!a) {
      for (const m of this.available()) { const c = this.actors[m.giver]; if (dist(c.x, c.z, f.x, f.z) < 4.6 && Math.abs(c.y - f.y) < 4 && stopped) { if (g.police.stars) { this.near = 'Lose the cops first'; break; } this.near = `Talk to ${g.data.missions.cast[m.giver].name}`; if (inp.hit('action')) { c.yaw = Math.atan2(f.x - c.x, c.z - f.z); if (!p.car) p.yaw = c.yaw + Math.PI; return this.start(m); } break; } }
      if (p.car) for (const r of this.races) if (dist(r.pos.x, r.pos.z, f.x, f.z) < 7) { this.near = `Start race: ${r.title}`; if (inp.hit('action')) return this.start({ ...r, steps: [{ do: 'race', points: r.points }] }, 'race'); }
      if (p.car?.kind === 'taxi' && inp.hit('job')) return this.fare();
    } else this.run(a, dt, f, p);
    if (p.car) for (const s of this.sprays) if (dist(s.x, s.z, f.x, f.z) < 6 && (p.car.hp < p.car.spec.hp * 0.98 || g.police.stars > 0)) { this.near = 'Respray and repair, $150'; if (inp.hit('action')) { if (g.cash < 150) g.hud.toast('Not enough cash', true); else { g.cash -= 150; p.car.hp = p.car.spec.hp; p.car.fire = 0; if (!p.car.spec.color) p.car.color = [Math.random() * 0.8, Math.random() * 0.6, Math.random() * 0.8]; g.police.clear(); g.hud.blink(); g.audio.spray(); } } }
    for (const i of this.items) { if (i.off > 0) { i.off -= dt; continue; } if (i.temp && (i.temp -= dt) <= 0) { i.off = 1e9; continue; } if (i.type === 'horn' && this.horns.has(i.id)) continue; const d = dist(i.x, i.z, f.x, f.z); if (d < (p.car ? (i.type === 'horn' || i.type === 'cash' ? 3.8 : 0) : 1.3) && Math.abs(i.y - f.y) < 3) this.take(i, inp); }
    this.items = this.items.filter(i => i.off < 1e8);
    this.guideT = (this.guideT || 0) - dt; if (this.guideT <= 0) { this.guideT = 0.8; this.guide(f); }
  }
  run(a, dt, f, p) {
    const g = this.g, s = a.step; if (s.time) { a.t -= dt; g.hud.timer(a.t); if (a.t <= 0) return this.fail('Out of time'); } else if (s.do === 'race') { a.clock += dt; g.hud.timer(a.clock); if (!p.car) { a.foot = (a.foot || 0) + dt; if (a.foot > 12) return this.fail('You left your car'); } else a.foot = 0; } else g.hud.timer(null);
    const ride = s.kind && s.do !== 'enter' && s.do !== 'destroy'; if (a.ride?.dead) return this.fail('The vehicle was destroyed'); if (a.kind === 'fare' && (!p.car || p.car.kind !== 'taxi')) return this.fail('You left the taxi');
    if (s.do === 'goto') { const t = this.targets[0], ok = ride ? p.car?.kind === s.kind : s.car ? !!p.car : true; if (dist(t.x, t.z, f.x, f.z) < t.r && Math.abs(t.y - f.y) < 5) { if (!ok) this.near = ride ? 'Get back in the vehicle' : 'You need a car for this'; else if (a.kind !== 'fare' || p.car.speed < 2.5) { if (a.guest) { if (a.i === 0) { g.people.splice(g.people.indexOf(a.guest), 1); g.audio.door(); } } g.audio.ping(); this.next(); } } }
    else if (s.do === 'collect') { const n = this.targets.length; this.targets = this.targets.filter(t => dist(t.x, t.z, f.x, f.z) > t.r); if (this.targets.length < n) { g.audio.ping(); g.hud.toast(`${a.total - this.targets.length} of ${a.total}`); this.path = null; } if (!this.targets.length) this.next(); }
    else if (s.do === 'race') { const t = this.targets[0]; if (p.car && dist(t.x, t.z, f.x, f.z) < t.r) { a.k++; g.audio.ping(); a.k >= a.pts.length ? this.next() : this.raceTargets(); } }
    else if (s.do === 'destroy') { const n = this.targets.length; this.targets = this.targets.filter(v => !v.dead && v.y > -3); if (this.targets.length < n) { g.audio.ping(); this.path = null; } if (!this.targets.length) this.next(); }
    else if (s.do === 'lose') { if (g.police.stars === 0) this.next(); }
  }
  take(i, inp) {
    const g = this.g, p = g.player, names = { pistol: 'pistol', smg: 'SMG', armor: 'armor' };
    if (i.price) { this.near = `Buy ${names[i.type]}, $${i.price}`; if (!inp.hit('action')) return; if (g.cash < i.price) return g.hud.toast('Not enough cash', true); g.cash -= i.price; }
    if (i.type === 'health') { if (p.hp >= 100) return; p.hp = 100; i.off = 60; } else if (i.type === 'armor') { p.armor = 100; i.off = 4; } else if (i.type === 'cash') { g.cash += i.n; g.hud.toast(`+$${i.n}`); i.off = 1e9; }
    else if (i.type === 'horn') { this.horns.add(i.id); g.cash += 250; const n = this.horns.size, t = g.data.places.horns.length; g.hud.toast(`Brass foghorn ${n} of ${t}  +$250`); g.audio.foghorn(); if (n === t) { g.cash += 5000; g.hud.big('Full brass section', 'All foghorns found  +$5000'); } g.store.save(g); }
    else { p.guns[i.type] = (p.guns[i.type] || 0) + (i.type === 'pistol' ? 60 : 180); p.weapon = i.type; i.off = 3; } g.audio.ping();
  }
  /** Road route to the current goal, for the minimap. */
  guide(f) { const g = this.g; let t = this.waypoint; if (t && dist(t.x, t.z, f.x, f.z) < 25) t = this.waypoint = null; if (!t && this.targets.length) t = this.targets.reduce((a, b) => dist(a.x, a.z, f.x, f.z) < dist(b.x, b.z, f.x, f.z) ? a : b); if (!t || dist(t.x, t.z, f.x, f.z) < 30) { this.path = null; return; } this.path = drivePath(g.atlas, { x: f.x, z: f.z, y: f.y, yaw: g.player.car?.speed > 3 ? f.yaw : null }, t); }

  draw(R) {
    const g = this.g, f = g.focus, T = g.time, beam = (x, y, z, w, c, h = 26) => { R.sprite(2, x, y, z, w, ...c, 0.55, h); R.sprite(1, x, y + 0.5, z, w * 1.3, ...c, 0.35); };
    for (const t of this.targets) { if (t instanceof Vehicle) { if (t !== g.player.car) R.sprite(1, t.x, t.y + t.spec.h + 1.3 + Math.sin(T * 4) * 0.2, t.z, 1.6, ...COL.goal, 1); if (t !== g.player.car) R.sprite(2, t.x, t.y + 2, t.z, 0.8, ...COL.goal, 0.5, 22); } else beam(t.x, t.y, t.z, (t.r || 5) * 0.9, COL.goal, 40); }
    if (!this.active) { for (const m of this.available()) { const c = this.actors[m.giver]; if (dist(c.x, c.z, f.x, f.z) < 500) beam(c.x, c.y, c.z, 1.8, COL.mission); } for (const r of this.races) if (dist(r.pos.x, r.pos.z, f.x, f.z) < 400) beam(r.pos.x, r.pos.y, r.pos.z, 5, COL.race); }
    for (const s of this.sprays) if (dist(s.x, s.z, f.x, f.z) < 300) beam(s.x, s.y, s.z, 4, COL.shop, 9);
    for (const i of this.items) if (!(i.off > 0) && !(i.type === 'horn' && this.horns.has(i.id)) && dist(i.x, i.z, f.x, f.z) < 140) { const c = ICON[i.type]; R.draw(i.type === 'horn' ? 'cone' : 'crate', pose(this.m, i.x, i.y + 0.45 + Math.sin(T * 2 + i.x) * 0.12, i.z, T * 1.6, i.type === 'horn' ? 1.2 : 0, 0, i.type === 'horn' ? 0.6 : i.type === 'cash' ? 0.5 : 0.8), ...c, 0.6); R.sprite(1, i.x, i.y + 0.8, i.z, 1.5, ...c, 0.6); }
  }
  dump() { return { done: [...this.done], horns: [...this.horns], best: this.best }; }
  load(d) { this.done = new Set(d.done); this.horns = new Set(d.horns); this.best = d.best || {}; }
}
export const clock = t => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0')}.${Math.floor(Math.max(0, t) * 10 % 10)}`;
