// One shared city: runs the rules for everyone in it and tells each browser what it can see.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Game } from '../public/js/game.js';
import { EFFECTS } from '../public/js/fx.js';
import { WEAPONS } from '../public/js/player.js';
import { VERSION, TICK, SNAP_EVERY, SEE, KEYS, STATES, LOOKS, packVehicle, packPerson, packLook, propList, cleanName } from '../public/js/protocol.js';

const num = (v, lo, hi, or = 0) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
const r = n => Math.round(n * 100) / 100;

export class Room {
  constructor({ world, file = null, max = 8, pvp = true, log = () => {} }) {
    this.world = world; this.file = file; this.max = max; this.log = log; this.seats = new Set(); this.ticks = 0;
    this.saved = { board: null, players: {} };
    if (file) try { this.saved = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`Cannot read ${file}: ${e.message}`); }

    const fx = { update() {} }; for (const name of EFFECTS) fx[name] = (...args) => this.all(['fx', name, args.map(a => (typeof a === 'number' ? r(a) : a))]);
    const game = this.game = new Game({ ...world, fx, pvp }); game.headless = true;
    this.props = propList(world.city); this.propId = new Map(this.props.map((p, i) => [p, i])); this.fallen = new Map();
    game.onFell = (p, ...how) => { const e = [this.propId.get(p), ...how.map(r)]; this.fallen.set(p, e); this.all(['fell', ...e]); };
    game.onStood = p => { this.fallen.delete(p); this.all(['stood', this.propId.get(p)]); };
    if (this.saved.board) game.board.best = this.saved.board.best || {}, game.board.done = new Set(this.saved.board.done), game.board.horns = new Set(this.saved.board.horns);
  }
  all(event) { for (const s of this.seats) s.events.push(event); }
  dirty() { this.unsaved = true; }
  flush() {
    if (!this.file || !this.unsaved) return; this.unsaved = false; const b = this.game.board;
    this.saved.board = { done: [...b.done], horns: [...b.horns], best: b.best };
    mkdirSync(dirname(this.file), { recursive: true }); writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved)); renameSync(`${this.file}.tmp`, this.file);
  }

  /** A new connection. Nothing happens until it says who it is. */
  connect(ws) {
    let seat = null, count = 0, since = Date.now();
    const patience = setTimeout(() => ws.close(1008), 10000); patience.unref?.();
    ws.onmessage = text => {
      const now = Date.now(); if (now - since > 1000) since = now, count = 0; if (++count > 400) return ws.close(1008);
      let m; try { m = JSON.parse(text); } catch { return ws.close(1003); }
      if (!seat) { if (m?.t !== 'join') return ws.close(1002); clearTimeout(patience); seat = this.join(ws, m); }
      else if (m?.t === 'i') this.input(seat, m);
    };
    ws.onclose = () => { clearTimeout(patience); if (seat) this.leave(seat); seat = null; };
  }

  join(ws, m) {
    const refuse = why => { ws.send(JSON.stringify({ t: 'no', why })); ws.close(); return null; };
    if (m.v !== VERSION) return refuse('This page is out of date. Reload it.');
    if (this.seats.size >= this.max) return refuse('That city is full.');
    const game = this.game, taken = new Set([...this.seats].map(s => s.name)), base = cleanName(m.name) || 'Rafi'; let name = base; for (let i = 2; taken.has(name); i++) name = `${base.slice(0, 17)} ${i}`;
    let key = typeof m.token === 'string' && m.token.length >= 16 ? createHash('sha256').update(m.token).digest('hex') : null; if ([...this.seats].some(s => s.key === key)) key = null;   // the same person twice plays the second as a guest
    const used = new Set([...this.seats].map(s => s.look)); const look = LOOKS.findIndex((_, i) => !used.has(i));

    const seat = { ws, key, name, look: Math.max(0, look), queue: [], filling: true, low: 99, held: 0, edges: 0, axes: [0, 0, 0], ack: 0, heard: 0, events: [], sent: new Map(), boardSent: '', objective: '', timer: null };
    const event = (...e) => { if (seat.events.length < 400) seat.events.push(e); };
    const hud = { objective: s => { seat.objective = s; }, timer: t => { seat.timer = t; } }; for (const f of ['toast', 'big', 'say', 'carName', 'hurt', 'blink', 'wanted']) hud[f] = (...a) => event('hud', f, a);
    const audio = { radioOn() {}, horn() {}, nextStation() {} }; for (const f of ['sting', 'blip', 'ping', 'splash', 'spray', 'foghorn']) audio[f] = (...a) => event('audio', f, a);
    const store = { save: (g, p) => this.keep(seat, p), score: async () => null };

    for (const s of this.seats) s.events.push(['hud', 'toast', [`${name} joined`]]);
    const first = !this.seats.size, p = seat.player = game.addPlayer({ hud, audio, store, name, look: { top: LOOKS[seat.look] } });
    this.restore(p, key && this.saved.players[key]); this.seats.add(seat); if (first) game.startCar(); p.missions.join();
    ws.send(JSON.stringify({ t: 'welcome', v: VERSION, id: p.pid, name, look: seat.look, x: r(p.x), y: r(p.y), z: r(p.z), yaw: r(p.yaw), time: r(game.time), fallen: [...this.fallen.values()] }));
    this.log(`${name} joined (${this.seats.size}/${this.max})`);
    return seat;
  }
  restore(p, save) {
    if (!save) return; const g = this.game;
    p.cash = save.cash; p.guns = { ...save.guns }; p.hp = save.hp; p.armor = save.armor; Object.assign(p.stats, save.stats);
    const q = save.x == null ? null : g.atlas.nearestEdge(save.x, save.z, 200);
    if (q && !q.e.deck) { const o = q.e.hw + 1.6, x = q.x - q.e.dz * o, z = q.z + q.e.dx * o; Object.assign(p, { x, z, y: g.floor(x, z) }); }
  }
  keep(seat, p) {
    if (!seat.key) return this.dirty(); const f = p.focus, wet = this.game.atlas.shore(f.x, f.z) < 6 || this.game.onDeck(f);
    this.saved.players[seat.key] = { name: seat.name, at: Date.now(), cash: p.cash, guns: p.guns, hp: Math.max(40, Math.round(p.hp)), armor: Math.round(p.armor), stats: p.stats, x: wet ? null : r(f.x), z: wet ? null : r(f.z) };
    this.dirty();
  }
  leave(seat) {
    if (!this.seats.delete(seat)) return; const p = seat.player;
    this.keep(seat, p); if (p.after) { /* left while down: the bill still comes */ this.saved.players[seat.key] && (this.saved.players[seat.key].cash = Math.max(0, p.cash - 100)); }
    this.game.removePlayer(p); for (const s of this.seats) s.events.push(['hud', 'toast', [`${seat.name} left`]]); this.flush();
    this.log(`${seat.name} left (${this.seats.size}/${this.max})`);
  }

  input(seat, m) {
    if (!Array.isArray(m.a) || seat.queue.length > 90) return;
    seat.queue.push({ s: num(m.s, 0, Number.MAX_SAFE_INTEGER), a: [num(m.a[0], -1, 1), num(m.a[1], -1, 1), num(m.a[2], -1, 1)], yaw: num(m.a[3], -1e6, 1e6, seat.player.cam.yaw), pitch: num(m.a[4], -1.1, 0.75), mode: num(m.a[5], 0, 2) | 0, h: m.h | 0, e: m.e | 0 });
  }
  /**
   * The next input to act on, one per step, so that the server moves you exactly as your browser did. Inputs arrive in
   * clumps, so a few are held in hand; only what is never needed, a second's worth of surplus, is thrown away.
   */
  take(seat) {
    const q = seat.queue, p = seat.player; let edges = 0;
    if (seat.filling && q.length >= 3) seat.filling = false;
    seat.low = Math.min(seat.low, q.length);
    if (this.ticks % 60 === 0) { for (let n = Math.min(seat.low - 4, q.length - 1); n > 0; n--) edges |= q.shift().e; seat.low = 99; }
    while (q.length > 30) edges |= q.shift().e;
    const next = seat.filling ? null : q.shift();
    if (next) { seat.ack = next.s; seat.held = next.h; seat.axes = next.a; seat.edges = next.e | edges; seat.heard = this.ticks; Object.assign(p.cam, { yaw: next.yaw, pitch: next.pitch, mode: next.mode }); }
    else { seat.filling = true; seat.edges = edges; if (this.ticks - seat.heard > 30) seat.held = 0, seat.axes = [0, 0, 0]; }
    const has = (bits, k) => { const i = KEYS.indexOf(k); return i >= 0 && !!(bits & 1 << i); }, { held, edges: tapped, axes } = seat;
    return { hit: k => has(tapped, k), down: k => has(held, k), moveX: axes[0], moveY: axes[1], gas: axes[2], lookX: 0, lookY: 0 };
  }

  tick() {
    if (!this.seats.size) return; this.ticks++; const game = this.game, inputs = new Map();
    for (const s of this.seats) { const inp = this.take(s), p = s.player; inputs.set(p, inp); if (p.scene && p.scene.t > 0.25 && (inp.hit('action') || inp.hit('fire') || inp.hit('jump'))) p.missions.advanceTalk(); }
    game.update(TICK, inputs);
    for (const s of this.seats) { const p = s.player; p.cam.idle = 0; p.camera(TICK); }
    if (this.ticks % SNAP_EVERY === 0) this.report();
    if (this.ticks % 600 === 0) { for (const s of this.seats) this.keep(s, s.player); this.flush(); }
  }

  report() {
    const game = this.game, cars = game.vehicles.map(v => [v, null]), folk = game.people.map(p => [p, null]);
    const row = (cache, pack) => cache[1] ||= JSON.stringify(pack(cache[0]));                  // packed once, however many look
    const others = JSON.stringify([...this.seats].map(s => { const p = s.player; return [p.pid, s.name, s.look, r(p.x), r(p.y), r(p.z), r(p.yaw), r(p.speed), r(p.tilt), STATES.indexOf(p.state), p.aim ? 1 : 0, r(Math.max(0, p.punch || 0)), p.car?.id || 0]; }));
    for (const seat of this.seats) {
      if (seat.ws.backlog > 1 << 20) { if ((seat.behind = (seat.behind || 0) + 1) > 100) seat.ws.close(1008); continue; }   // skip: nothing is marked as sent
      seat.behind = 0;
      const p = seat.player, f = p.focus, v = [], q = [], looks = {}, live = new Set();
      const near = (e, d) => (e.x - f.x) ** 2 + (e.z - f.z) ** 2 < d * d;
      const add = (list, key, text) => { live.add(key); if (seat.sent.get(key) !== text) { seat.sent.set(key, text); list.push(text); } };
      for (const c of cars) if (near(c[0], SEE.vehicle) || (c[0].driver && c[0].driver !== p) || game.board.story?.targets.includes(c[0])) add(v, `v${c[0].id}`, row(c, packVehicle));
      for (const c of folk) if (near(c[0], SEE.person)) { if (!seat.sent.has(`p${c[0].id}`)) looks[c[0].id] = packLook(c[0]); add(q, `p${c[0].id}`, row(c, packPerson)); }
      const gone = []; for (const k of seat.sent.keys()) if (!live.has(k)) { seat.sent.delete(k); gone.push(k); }

      const board = this.boardFor(p), mine = {
        x: r(p.x), y: r(p.y), z: r(p.z), yaw: r(p.yaw), vx: r(p.vx), vy: r(p.vy), vz: r(p.vz), air: p.air ? 1 : 0, speed: r(p.speed), tilt: r(p.tilt), state: p.state, warp: p.warp,
        hp: r(p.hp), armor: r(p.armor), cash: p.cash, guns: p.guns, weapon: Object.hasOwn(WEAPONS, p.weapon) ? p.weapon : 'fists', car: p.car?.id || 0, lift: p.car ? r(p.car.vy) : 0,
        heat: r(p.police.heat), cool: r(p.police.cool), near: p.missions.near, scene: p.scene ? 1 : 0, objective: seat.objective, timer: seat.timer == null ? null : r(seat.timer),
      };
      const head = JSON.stringify({ t: 's', time: r(game.time), hour: Math.round(game.hour * 1000) / 1000, fog: r(game.fog), ack: seat.ack, me: mine, looks, gone, ev: seat.events, board: board === seat.boardSent ? undefined : JSON.parse(board) });
      seat.boardSent = board; seat.events = [];
      seat.ws.send(`${head.slice(0, -1)},"players":${others},"v":[${v.join(',')}],"p":[${q.join(',')}]}`);
    }
  }
  /** What a player needs to draw the job they are on. */
  boardFor(p) {
    const b = this.game.board, a = p.missions.active, spot = t => (t.spec ? { v: t.id } : { x: r(t.x), y: r(t.y), z: r(t.z), r: t.r });
    return JSON.stringify({ done: [...b.done], horns: [...b.horns], best: b.best, story: !!b.story, solo: !!p.missions.solo, job: a ? { targets: a.targets.map(spot), time: a.step.time ? 1 : 0 } : null,
      off: b.items.flatMap((i, n) => (!i.temp && i.off > 0 ? [n] : [])), cash: b.items.filter(i => i.temp && !(i.off > 0)).map(i => [r(i.x), r(i.y), r(i.z)]) });
  }
}
