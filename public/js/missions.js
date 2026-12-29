// Runs everything with a goal: story missions, races, taxi fares, pickups, garages. All content comes from data/*.json.
// The Board is what everyone shares: the story and its progress, pickups and foghorns. Each player has a Missions,
// which is their view of the Board plus what is theirs alone: a race or a fare, their route and their prompts.
import { Person } from './people.js';
import { Vehicle } from './vehicle.js';
import { drivePath } from './routes.js';
import { mat, pose, dist, clamp } from './math.js';

const COL = { mission: [1, 0.78, 0.2], race: [0.25, 0.85, 1], goal: [1, 0.35, 0.55], shop: [0.45, 1, 0.6], fare: [1, 0.85, 0.2] };
const ICON = { pistol: [0.25, 0.27, 0.3], smg: [0.15, 0.16, 0.18], armor: [0.2, 0.4, 0.7], health: [0.85, 0.2, 0.2], cash: [0.3, 0.7, 0.35], horn: [0.85, 0.65, 0.2] };

export class Board {
  constructor(g) {
    this.g = g; this.done = new Set(); this.horns = new Set(); this.best = {}; this.story = null; this.fog = null; this.items = []; this.actors = {};
    const d = g.data; this.list = d.missions.missions; this.races = d.missions.races.map(r => ({ ...r, pos: g.place(r.at) })); this.sprays = d.places.respray.map(at => g.place(at));
    for (const [k, c] of Object.entries(d.missions.cast)) { const q = g.place(c.at, 'walk'), p = new Person(q.x, q.y, q.z, q.yaw + Math.PI / 2, { role: 'cast', top: c.top, hair: c.hair }); p.state = 'idle'; p.keep = true; this.actors[k] = p; }
    for (const p of d.places.pickups) { const q = g.place(p.at, 'walk'); this.items.push({ type: p.type, price: p.price || 0, x: q.x, y: q.y, z: q.z, off: 0 }); }
    d.places.horns.forEach((at, i) => { const q = g.place(at, 'walk'); this.items.push({ type: 'horn', id: i, x: q.x, y: q.y, z: q.z, off: 0 }); });
  }
  available() { return this.story ? [] : this.list.filter(m => !this.done.has(m.id) && (m.needs || []).every(n => this.done.has(n))); }
  /** Who is on a job: everyone for the story, one player for a race or a fare. */
  crew(a) { return a.owner ? [a.owner] : this.g.players; }
  /** Those whose screen is showing this job: a race or fare of your own hides the story. */
  watching(a) { return this.crew(a).filter(p => (p.missions.solo || this.story) === a); }

  start(m, kind, by) {
    const a = { m, kind, i: -1, t: 0, targets: [], owner: kind === 'mission' ? null : by, hot: new Set() };
    if (a.owner) by.missions.solo = a; else this.story = a;
    for (const p of this.watching(a)) { p.missions.path = null; p.hud.big(m.title, kind === 'race' ? 'Reach every checkpoint' : ''); p.audio.sting(true, true); } this.next(a, by);
  }
  /** Move a job on a step; `by` is whoever finished the last one. */
  next(a, by) {
    const g = this.g; if (!g.players.includes(by)) by = g.players[0]; a.i++; this.clearTargets(a); const s = a.m.steps[a.i]; if (!s) return this.pass(a); a.t = s.time || 0; a.step = s; for (const p of this.watching(a)) { p.hud.objective(s.text || ''); p.missions.path = null; }
    const near = r => [by, ...this.crew(a).filter(p => p !== by && dist(p.focus.x, p.focus.z, by.focus.x, by.focus.z) < r)];
    if (s.do === 'talk') { if (s.lines) { const scene = a.scene = { t: 0, lines: s.lines, k: -1, angle: null, job: a, by }; for (const p of near(25)) p.scene = scene; this.advance(scene); } }
    else if (s.do === 'goto') { const p = s.pos || g.place(s.at); a.targets = [{ x: p.x, y: p.y, z: p.z, r: s.r || 5.5 }]; }
    else if (s.do === 'collect') { a.targets = s.at.map(at => { const p = g.place(at); return { x: p.x, y: p.y, z: p.z, r: 4.5, take: true }; }); a.total = a.targets.length; }
    else if (s.do === 'race') { a.clock = 0; a.k = 0; a.pts = s.points.map(at => g.place(at)); this.raceTargets(a); }
    else if (s.do === 'enter') { const p = g.place(s.at, s.kind === 'cable' ? 'road' : 'park'); this.clearSpot(p); const v = new Vehicle(s.kind, p.x, p.y, p.z, p.yaw); v.keep = true; g.vehicles.push(v); a.ride = v; a.targets = [v]; }
    else if (s.do === 'destroy') { a.foes = s.at.map(at => { const p = g.place(at); this.clearSpot(p); const e = p.e, v = new Vehicle(s.kind, p.x, p.y, p.z, p.yaw, s.color); v.ai = { type: s.ai, e, from: Math.abs(p.yaw - e.yaw) < 0.1 ? e.A : e.B, lane: 0, next: null, stuck: 0, back: 0, bold: 0, mood: 1 }; if (s.tough) v.hp *= s.tough; v.keep = true; g.vehicles.push(v); return v; }); a.targets = a.foes; }
    else if (s.do === 'wanted') { for (const p of near(60)) { p.police.set(s.stars + 0.2); a.hot.add(p); } this.next(a, by); }
    else if (s.do === 'weather') { if (s.fog != null) { this.fog = s.fog; g.fog = Math.max(g.fog, s.fog * 0.8); } if (s.hour != null) { g.hour = s.hour; for (const p of g.players) p.hud.blink(); } this.next(a, by); }
    else if (s.do === 'lose') { for (const p of this.crew(a)) if (p.police.stars) a.hot.add(p); if (!this.chased(a)) this.next(a, by); }
  }
  chased(a) { return [...a.hot].some(p => this.g.players.includes(p) && p.police.stars > 0); }
  clearSpot(p) { const g = this.g; g.vehicles = g.vehicles.filter(v => v.driver || dist(v.x, v.z, p.x, p.z) > 9); }
  advance(s) {
    s.k++; s.t = 0; const a = s.job;
    if (s.k >= s.lines.length) { for (const p of this.g.players) if (p.scene === s) p.scene = null; for (const p of this.crew(a)) p.hud.say(null); a.scene = null; this.next(a, s.by); }
    else for (const p of this.crew(a)) { p.hud.say(...s.lines[s.k]); p.audio.blip(s.lines[s.k][0]); }
  }
  raceTargets(a) { a.targets = a.pts.slice(a.k, a.k + 1).map(p => ({ x: p.x, y: p.y, z: p.z, r: 11 })); for (const p of this.watching(a)) { p.hud.objective(`Checkpoint ${a.k + 1} of ${a.pts.length}`); p.missions.path = null; } }
  clearTargets(a) { for (const v of a.foes || []) if (v.dead) v.keep = false; a.targets = []; }

  pass(a) {
    const g = this.g, crew = this.crew(a); this.end(a);
    if (a.kind === 'mission') { this.done.add(a.m.id); for (const p of crew) { p.cash += a.m.pay; p.hud.big('Done and dusted', `+$${a.m.pay}`); } if (this.done.size === this.list.length) setTimeout(() => { for (const p of g.players) p.hud.toast('Story complete. The city is still open.'); }, 5000); }
    for (const p of crew) {
      if (a.kind === 'race') { const t = a.clock, old = this.best[a.m.id], rec = !old || t < old, cash = t < a.m.par ? 600 : 200; p.cash += cash; if (rec) this.best[a.m.id] = t; p.hud.big(clock(t), `${rec ? 'Personal best' : 'Best ' + clock(old)}  +$${cash}`); p.store.score(a.m.id, t).then(r => r && p.hud.toast(`You are #${r.rank} on the ${a.m.title} board`)); }
      if (a.kind === 'fare') { const m = p.missions; p.cash += a.m.pay; m.streak++; p.hud.toast(`Fare paid: +$${a.m.pay}`); if (p.car?.kind === 'taxi') m.after = 1.5; }
      p.audio.sting(true); p.store.save(g, p);
    }
  }
  fail(a, why) {
    if (!a) return; const crew = this.crew(a); for (const p of this.g.players) if (p.scene?.job === a) p.scene = null; this.end(a);
    for (const p of crew) { p.hud.say(null); p.missions.streak = 0; p.hud.toast(`${a.m.title} failed. ${why}.`, true); p.audio.sting(false); }
  }
  end(a) {
    for (const v of [a.ride, ...(a.foes || [])]) if (v) { v.keep = false; if (v.ai?.type === 'flee') v.ai.type = 'traffic'; } if (a.guest) a.guest.keep = false; const shown = this.watching(a);
    if (a.owner) a.owner.missions.solo = null; else { this.story = null; this.fog = null; } a.targets = [];
    for (const p of shown) { const rest = p.missions.active; p.missions.path = null; p.hud.objective(rest?.step.text || ''); p.hud.timer(null); }
  }
  /** Forget the job in hand, keeping what has been finished. */
  reset() { if (this.story) this.end(this.story); this.story = null; this.fog = null; }
  drop(x, z, y, n) { this.items.push({ type: 'cash', n, x, y: this.g.floor(x, z, y + 2), z, off: 0, temp: 40 }); }

  /** The parts of a job that happen once, however many are on it. */
  tick(a, dt) {
    const g = this.g, s = a.step; if (a.scene) { a.scene.t += dt; if (a.scene.t > 9 && (g.players.length > 1 || g.player.scene !== a.scene)) this.advance(a.scene); return; }   // never wait for someone who is not there
    if (a.owner && a.owner.state === 'dead') return;
    if (s.time) { a.t -= dt; for (const p of this.watching(a)) p.hud.timer(a.t); if (a.t <= 0) return this.fail(a, 'Out of time'); }
    else if (s.do === 'race') { const p = a.owner; a.clock += dt; p.hud.timer(a.clock); if (!p.car) { a.foot = (a.foot || 0) + dt; if (a.foot > 12) return this.fail(a, 'You left your car'); } else a.foot = 0; }
    else for (const p of this.watching(a)) p.hud.timer(null);
    if (a.ride?.dead) return this.fail(a, 'The vehicle was destroyed'); if (a.kind === 'fare' && a.owner.car?.kind !== 'taxi') return this.fail(a, 'You left the taxi');
    if (s.do === 'destroy') { const n = a.targets.length; a.targets = a.targets.filter(v => !v.dead && v.y > -3); if (a.targets.length < n) for (const p of this.watching(a)) { p.audio.ping(); p.missions.path = null; } if (!a.targets.length) this.next(a, g.players[0]); }
    else if (s.do === 'lose' && !this.chased(a)) this.next(a, [...a.hot].find(p => g.players.includes(p)) || g.players[0]);
  }
  update(dt) {
    const g = this.g; if (!g.players.length) return;
    for (const c of Object.values(this.actors)) if (g.away(c.x, c.z) < 60) { c.hp = 60; if (c.down) c.tumble(dt, g); else c.state = 'idle'; if (!g.people.includes(c)) g.people.push(c); }
    if (this.story) this.tick(this.story, dt); for (const p of g.players) if (p.missions.solo) this.tick(p.missions.solo, dt);
    for (const i of this.items) { if (i.off > 0) i.off -= dt; else if (i.temp && (i.temp -= dt) <= 0) i.off = 1e9; }
    this.items = this.items.filter(i => i.off < 1e8);
  }
}

export class Missions {
  constructor(g, player) { this.g = g; this.p = player; this.board = g.board; this.solo = null; this.waypoint = null; this.path = null; this.near = null; this.streak = 0; this.after = 0; this.m = mat(); }
  get active() { return this.solo || this.board.story; }
  get targets() { return this.active?.targets || []; }
  get done() { return this.board.done; }
  get best() { return this.board.best; }
  available() { return this.solo ? [] : this.board.available(); }
  /** Bring a player who has just joined up to date with the story. */
  join() { const a = this.active; if (a) this.p.hud.objective(a.step.text || ''); }
  leave() { if (this.solo) this.board.fail(this.solo, 'You left'); }
  /** Down, arrested or in the Bay. Your own job is over; the story carries on while anyone is still up. */
  lost(why) { if (this.solo) return this.board.fail(this.solo, why); if (this.g.players.every(q => q === this.p || q.after)) this.board.fail(this.board.story, why); }
  /** Things worth drawing on the maps: [{x, z, c, label}]. */
  blips() {
    const out = [], b = this.board; if (this.waypoint) out.push({ ...this.waypoint, c: '#c58cff', label: '' });
    if (this.active) { for (const t of this.targets) out.push({ x: t.x, z: t.z, c: '#ff5a8c', label: '', far: true }); return out; }
    const seen = new Set(); for (const m of this.available()) if (!seen.has(m.giver)) { seen.add(m.giver); const a = b.actors[m.giver]; out.push({ x: a.x, z: a.z, c: '#ffc733', label: this.g.data.missions.cast[m.giver].name[0], far: true }); }
    for (const r of b.races) out.push({ x: r.pos.x, z: r.pos.z, c: '#40d9ff', label: '' }); for (const s of b.sprays) out.push({ x: s.x, z: s.z, c: '#73ff99', label: '' });
    for (const i of b.items) if (i.price && !i.off) out.push({ x: i.x, z: i.z, c: '#ffffff', label: '' }); return out;
  }
  advanceTalk() { if (this.p.scene) this.board.advance(this.p.scene); }
  entered(v) { const a = this.board.story; if (a?.step.do === 'enter' && v === a.ride) this.board.next(a, this.p); else if (v.kind === 'taxi' && !this.active) this.p.hud.toast('Press T to pick up fares'); }

  /** A taxi fare is just a generated two-step mission. */
  fare() {
    const g = this.g, me = this.p, f = me.focus, spot = (lo, hi) => { for (let k = 0; k < 60; k++) { const a = Math.random() * 6.283, r = lo + Math.random() * (hi - lo), q = g.atlas.nearestEdge(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, 80); if (q && !q.e.deck && q.e.len > 16 && q.e.w > 0 && g.atlas.shore(q.x, q.z) > 12) { const s = q.e.len / 2, o = q.e.lanePos.at(-1); return { x: q.e.A.x + q.e.dx * s - q.e.dz * o, z: q.e.A.z + q.e.dz * s + q.e.dx * o, e: q.e, s }; } } return null; };
    const a = spot(60, 200), b = spot(450, 1700); if (!a || !b) return; a.y = g.ground(a.x, a.z, 1e9); b.y = g.ground(b.x, b.z, 1e9); const d = dist(a.x, a.z, b.x, b.z), zone = g.atlas.zoneAt(b.x, b.z).name;
    this.board.start({ title: 'Fare', pay: Math.round(30 + d * 0.13 + this.streak * 12), steps: [{ do: 'goto', pos: a, text: 'Pick up the fare', kind: 'taxi' }, { do: 'goto', pos: b, text: `Take them to ${zone}`, kind: 'taxi', time: Math.round(28 + d / 8.5) }] }, 'fare', me);
    const e = a.e, o = e.hw + 1.4, x = e.A.x + e.dx * a.s - e.dz * o, z = e.A.z + e.dz * a.s + e.dx * o, p = new Person(x, g.floor(x, z), z, e.yaw - Math.PI / 2); p.role = 'cast'; p.state = 'idle'; p.keep = true; g.people.push(p); this.solo.guest = p;
  }

  update(dt, inp) {
    const g = this.g, p = this.p, b = this.board, f = p.focus, stopped = !p.car || p.car.speed < 4; this.near = null;
    if (p.scene || p.state === 'dead') return;
    if (this.after > 0 && (this.after -= dt) <= 0 && p.car?.kind === 'taxi' && !this.solo) return this.fare();
    if (!b.story && !this.solo) for (const m of b.available()) { const c = b.actors[m.giver]; if (dist(c.x, c.z, f.x, f.z) < 4.6 && Math.abs(c.y - f.y) < 4 && stopped) { if (p.police.stars) { this.near = 'Lose the cops first'; break; } this.near = `Talk to ${g.data.missions.cast[m.giver].name}`; if (inp.hit('action')) { c.yaw = Math.atan2(f.x - c.x, c.z - f.z); if (!p.car) p.yaw = c.yaw + Math.PI; return b.start(m, 'mission', p); } break; } }
    // With others about, the story in hand need not stop you racing or driving a fare.
    if (!this.solo && (!b.story || g.players.length > 1)) {
      if (p.car) for (const r of b.races) if (dist(r.pos.x, r.pos.z, f.x, f.z) < 7) { this.near = `Start race: ${r.title}`; if (inp.hit('action')) return b.start({ ...r, steps: [{ do: 'race', points: r.points }] }, 'race', p); }
      if (p.car?.kind === 'taxi' && inp.hit('job')) return this.fare();
    }
    const a = this.active; if (a && !a.scene) this.check(a);
    if (p.car) for (const s of b.sprays) if (dist(s.x, s.z, f.x, f.z) < 6 && (p.car.hp < p.car.spec.hp * 0.98 || p.police.stars > 0)) { this.near = 'Respray and repair, $150'; if (inp.hit('action')) { if (p.cash < 150) p.hud.toast('Not enough cash', true); else { p.cash -= 150; p.car.hp = p.car.spec.hp; p.car.fire = 0; if (!p.car.spec.color) p.car.color = [Math.random() * 0.8, Math.random() * 0.6, Math.random() * 0.8]; p.police.clear(); p.hud.blink(); p.audio.spray(); } } }
    for (const i of b.items) { if (i.off > 0) continue; if (i.type === 'horn' && b.horns.has(i.id)) continue; const d = dist(i.x, i.z, f.x, f.z); if (d < (p.car ? (i.type === 'horn' || i.type === 'cash' ? 3.8 : 0) : 1.3) && Math.abs(i.y - f.y) < 3) this.take(i, inp); }
    this.guideT = (this.guideT || 0) - dt; if (this.guideT <= 0 && !g.headless) { this.guideT = 0.8; this.guide(f); }
  }
  /** Has this player just reached something on the job? */
  check(a) {
    const g = this.g, p = this.p, b = this.board, f = p.focus, s = a.step;
    if (s.do === 'goto') { const t = a.targets[0], ride = s.kind, ok = ride ? p.car?.kind === s.kind : s.car ? !!p.car : true; if (dist(t.x, t.z, f.x, f.z) < t.r && Math.abs(t.y - f.y) < 5) { if (!ok) this.near = ride ? 'Get back in the vehicle' : 'You need a car for this'; else if (a.kind !== 'fare' || p.car.speed < 2.5) { if (a.guest && a.i === 0) { g.people.splice(g.people.indexOf(a.guest), 1); g.fx.door(f.x, f.z); } p.audio.ping(); b.next(a, p); } } }
    else if (s.do === 'collect') { const n = a.targets.length; a.targets = a.targets.filter(t => dist(t.x, t.z, f.x, f.z) > t.r); if (a.targets.length < n) { for (const q of b.watching(a)) { q.audio.ping(); q.hud.toast(`${a.total - a.targets.length} of ${a.total}`); q.missions.path = null; } if (!a.targets.length) b.next(a, p); } }
    else if (s.do === 'race') { const t = a.targets[0]; if (p.car && dist(t.x, t.z, f.x, f.z) < t.r) { a.k++; p.audio.ping(); a.k >= a.pts.length ? b.next(a, p) : b.raceTargets(a); } }
  }
  take(i, inp) {
    const g = this.g, p = this.p, b = this.board, names = { pistol: 'pistol', smg: 'SMG', armor: 'armor' };
    if (i.price) { this.near = `Buy ${names[i.type]}, $${i.price}`; if (!inp.hit('action')) return; if (p.cash < i.price) return p.hud.toast('Not enough cash', true); p.cash -= i.price; }
    if (i.type === 'health') { if (p.hp >= 100) return; p.hp = 100; i.off = 60; } else if (i.type === 'armor') { p.armor = 100; i.off = 4; } else if (i.type === 'cash') { p.cash += i.n; p.hud.toast(`+$${i.n}`); i.off = 1e9; }
    else if (i.type === 'horn') { b.horns.add(i.id); p.cash += 250; const n = b.horns.size, t = g.data.places.horns.length; p.hud.toast(`Brass foghorn ${n} of ${t}  +$250`); p.audio.foghorn(); if (n === t) { p.cash += 5000; p.hud.big('Full brass section', 'All foghorns found  +$5000'); } p.store.save(g, p); }
    else { p.guns[i.type] = (p.guns[i.type] || 0) + (i.type === 'pistol' ? 60 : 180); p.weapon = i.type; i.off = 3; } p.audio.ping();
  }
  /** Road route to the current goal, for the minimap. */
  guide(f) { const g = this.g; let t = this.waypoint; if (t && dist(t.x, t.z, f.x, f.z) < 25) t = this.waypoint = null; if (!t && this.targets.length) t = this.targets.reduce((a, b) => dist(a.x, a.z, f.x, f.z) < dist(b.x, b.z, f.x, f.z) ? a : b); if (!t || dist(t.x, t.z, f.x, f.z) < 30) { this.path = null; return; } this.path = drivePath(g.atlas, { x: f.x, z: f.z, y: f.y, yaw: this.p.car?.speed > 3 ? f.yaw : null }, t); }

  draw(R) {
    const g = this.g, f = this.p.focus, b = this.board, T = g.time, beam = (x, y, z, w, c, h = 26) => { R.sprite(2, x, y, z, w, ...c, 0.55, h); R.sprite(1, x, y + 0.5, z, w * 1.3, ...c, 0.35); };
    for (const t of this.targets) { if (t instanceof Vehicle) { if (t !== this.p.car) { R.sprite(1, t.x, t.y + t.spec.h + 1.3 + Math.sin(T * 4) * 0.2, t.z, 1.6, ...COL.goal, 1); R.sprite(2, t.x, t.y + 2, t.z, 0.8, ...COL.goal, 0.5, 22); } } else beam(t.x, t.y, t.z, (t.r || 5) * 0.9, COL.goal, 40); }
    if (!this.active) { for (const m of this.available()) { const c = b.actors[m.giver]; if (dist(c.x, c.z, f.x, f.z) < 500) beam(c.x, c.y, c.z, 1.8, COL.mission); } for (const r of b.races) if (dist(r.pos.x, r.pos.z, f.x, f.z) < 400) beam(r.pos.x, r.pos.y, r.pos.z, 5, COL.race); }
    for (const s of b.sprays) if (dist(s.x, s.z, f.x, f.z) < 300) beam(s.x, s.y, s.z, 4, COL.shop, 9);
    for (const i of b.items) if (!(i.off > 0) && !(i.type === 'horn' && b.horns.has(i.id)) && dist(i.x, i.z, f.x, f.z) < 140) { const c = ICON[i.type]; R.draw(i.type === 'horn' ? 'cone' : 'crate', pose(this.m, i.x, i.y + 0.45 + Math.sin(T * 2 + i.x) * 0.12, i.z, T * 1.6, i.type === 'horn' ? 1.2 : 0, 0, i.type === 'horn' ? 0.6 : i.type === 'cash' ? 0.5 : 0.8), ...c, 0.6); R.sprite(1, i.x, i.y + 0.8, i.z, 1.5, ...c, 0.6); }
  }
  dump() { const b = this.board; return { done: [...b.done], horns: [...b.horns], best: b.best }; }
  load(d) { const b = this.board; b.done = new Set(d.done); b.horns = new Set(d.horns); b.best = d.best || {}; }
}
export const clock = t => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0')}.${Math.floor(Math.max(0, t) * 10 % 10)}`;
