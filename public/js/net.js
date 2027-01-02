// Playing in a shared city. The server runs the rules; this keeps a copy of the world good enough to draw and hear.
// Your own car and feet move at once and are then eased towards what the server says. Everything else is shown a tenth
// of a second late, gliding between the server's reports.
import { Game } from './game.js';
import { EFFECTS } from './fx.js';
import { WEAPONS } from './player.js';
import { Person } from './people.js';
import { Vehicle, collideVehicles } from './vehicle.js';
import { VERSION, TICK, KEYS, STATES, LOOKS, unpackVehicle, unpackPerson, propList } from './protocol.js';
import { mat, mul, perspective, lookAt, clamp, lerp, angDiff } from './math.js';

const HUD = ['toast', 'big', 'say', 'carName', 'hurt', 'blink', 'wanted'], AUDIO = ['sting', 'blip', 'ping', 'splash', 'spray', 'foghorn'];
const DELAY = 0.1, MUTE = { hud: new Proxy({}, { get: () => () => {} }), audio: new Proxy({}, { get: () => () => {} }), store: { save() {}, score: async () => null } };

/** The shared server this page can join, as a WebSocket address, or null. ?server=wss://host/ws overrides. */
export async function findServer() {
  const asked = new URLSearchParams(location.search).get('server'); if (asked) return /^wss?:\/\//.test(asked) ? asked : null;
  try { const res = await fetch('mp.json', { cache: 'no-store' }); if (!res.ok) return null; const u = new URL((await res.json()).ws, location.href); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; return u.href; } catch { return null; }
}
/** A secret that keeps your progress on one server. Each server gets its own, so none can pose as you on another. */
function token(url) {
  const key = `fogline.mp.${url}`;
  try { const old = localStorage.getItem(key); if (old) return old; } catch { /* private mode */ }
  const t = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(key, t); } catch { /* a guest, then */ }
  return t;
}
/** Connect and be let in. Resolves with {socket, welcome}; messages that follow queue until someone takes them. */
export function connect(url, name) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url), link = { socket, welcome: null, queue: [], onmessage: null, onclose: null, why: '' };
    const wait = setTimeout(() => { socket.close(); reject(new Error('The server did not answer.')); }, 10000);
    socket.onopen = () => socket.send(JSON.stringify({ t: 'join', v: VERSION, name, token: token(url) }));
    socket.onmessage = e => {
      const m = JSON.parse(e.data);
      if (link.welcome) return link.onmessage ? link.onmessage(m) : void link.queue.push(m);
      clearTimeout(wait); if (m.t === 'welcome') { link.welcome = m; resolve(link); } else { link.why = m.why; reject(new Error(m.why || 'The server refused.')); }
    };
    socket.onclose = () => { clearTimeout(wait); if (link.welcome) link.onclose?.(); else reject(new Error(link.why || 'Could not reach the server.')); };
  });
}

export class Replica extends Game {
  constructor({ atlas, city, data, hud, audio }, link) {
    super({ atlas, city, data, audio }); this.replica = true; this.link = link;
    const w = link.welcome, me = this.me = this.addPlayer({ hud, audio, store: MUTE.store, name: w.name, look: { top: LOOKS[w.look] } });
    Object.assign(me, { x: w.x, y: w.y, z: w.z, yaw: w.yaw }); me.cam.yaw = w.yaw; me.pid = w.id;
    this.cars = new Map(); this.folk = new Map(); this.others = new Map(); this.time = w.time; this.latest = w.time; this.seq = 0; this.history = []; this.owed = 0; this.taps = new Set(); this.job = null;
    this.fixed = this.board.items.slice(); this.propsById = propList(city);
    this.ghost = { city, ground: (x, z, y) => this.ground(x, z, y), props: { strike: (v, p, nx, nz) => !this.props.gives(v, p, -(v.vx * nx + v.vz * nz)) }, explode() {} };
    for (const e of w.fallen) this.fell(e);
    link.onmessage = m => this.message(m); for (const m of link.queue.splice(0)) this.message(m);
  }
  fell([id, ...how]) { const p = this.propsById[id]; if (p) this.props.replay(p, ...how); }
  send(m) { const s = this.link.socket; if (s.readyState === 1 && s.bufferedAmount < 1 << 16) s.send(JSON.stringify(m)); }
  leave() { this.link.onclose = null; this.link.socket.close(); this.names?.replaceChildren(); }

  // --- what the server says -----------------------------------------------------------------------------
  message(m) {
    if (m.t !== 's') return; const t = this.latest = m.time, me = this.me; this.hour = m.hour; this.fog = m.fog;
    for (const k of m.gone) (k[0] === 'v' ? this.cars : this.folk).delete(+k.slice(1));
    for (const row of m.v) {
      const u = unpackVehicle(row); let e = this.cars.get(u.id);
      if (!e) { const v = new Vehicle(u.kind, u.x, u.y, u.z, u.yaw, u.color); v.id = u.id; v.route = u.route; v.pitch = u.pitch; v.roll = u.roll; this.cars.set(u.id, e = { v, buf: [] }); }
      sample(e.buf, t, u);
    }
    for (const row of m.p) {
      const u = unpackPerson(row); let e = this.folk.get(u.id);
      if (!e) { const look = m.looks[u.id]; if (!look) continue; const p = new Person(u.x, u.y, u.z, u.yaw, look); p.id = u.id; this.folk.set(u.id, e = { p, buf: [] }); }
      sample(e.buf, t, u);
    }
    const here = new Set();
    for (const [pid, name, look, x, y, z, yaw, speed, tilt, state, aim, punch, car] of m.players) {
      if (pid === me.pid) continue; here.add(pid); let e = this.others.get(pid);
      if (!e) { const p = this.addPlayer({ ...MUTE, name, look: { top: LOOKS[look] } }); Object.assign(p, { pid, x, y, z, yaw }); this.others.set(pid, e = { p, buf: [] }); }
      e.car = car; sample(e.buf, t, { x, y, z, yaw, speed, tilt, state: STATES[state], aim, punch });
    }
    for (const [pid, e] of this.others) if (!here.has(pid)) { this.others.delete(pid); this.players.splice(this.players.indexOf(e.p), 1); }
    this.vehicles = [...this.cars.values()].map(e => e.v); this.people = [...this.folk.values()].map(e => e.p);
    if (m.board) this.boardSays(m.board);
    this.mineSays(m.me, m.ack);
    for (const [kind, a, b] of m.ev) {
      if (kind === 'fx' && EFFECTS.includes(a)) { if (a !== 'horn' || b[0] !== me.car?.id) this.fx[a](...b); }
      else if (kind === 'hud' && HUD.includes(a)) me.hud[a](...b);
      else if (kind === 'audio' && AUDIO.includes(a)) me.audio[a](...b);
    }
    for (const [kind, ...rest] of m.ev) { if (kind === 'fell') this.fell(rest); else if (kind === 'stood') { const p = this.propsById[rest[0]]; if (p?.down) p.gone = true; } }
  }
  boardSays(b) {
    const board = this.board, mine = this.me.missions; board.done = new Set(b.done); board.horns = new Set(b.horns); board.best = b.best;
    const stub = () => ({ step: {}, targets: [] }); board.story = b.story ? stub() : null; mine.solo = b.solo ? stub() : null; this.job = b.job; mine.path = null;
    const off = new Set(b.off); this.fixed.forEach((i, n) => { i.off = off.has(n) ? 1 : 0; }); board.items = [...this.fixed, ...b.cash.map(([x, y, z]) => ({ type: 'cash', x, y, z, off: 0, price: 0 }))];
  }
  /** My own numbers, and where the server had me after the input it last acted on. */
  mineSays(s, ack) {
    const p = this.me, car = s.car ? this.cars.get(s.car) : null;
    const changed = (p.car?.id || 0) !== (car ? s.car : 0) || p.warp !== s.warp || (p.state === 'walk') !== (s.state === 'walk');
    if (p.car && p.car !== car?.v) { p.car.driver = null; p.car = null; }
    if (car) { p.car = car.v; car.v.driver = p; car.v.asleep = false; }
    Object.assign(p, { hp: s.hp, armor: s.armor, cash: s.cash, guns: s.guns, weapon: WEAPONS[s.weapon] ? s.weapon : 'fists', warp: s.warp, state: s.state });
    p.police.heat = s.heat; p.police.cool = s.cool; p.missions.near = s.near; p.hud.objective(s.objective); p.hud.timer(s.timer);
    p.scene = s.scene ? p.scene || { t: 0, angle: null } : null;
    const u = car && car.buf.at(-1).u, truth = car ? { x: u.x, y: u.y, z: u.z, yaw: u.yaw, vx: u.vx, vz: u.vz } : { x: s.x, y: s.y, z: s.z, yaw: s.yaw, vx: 0, vz: 0 };
    if (car) Object.assign(car.v, { hp: u.hp, dead: u.dead, fire: u.fire ? car.v.fire || 0.01 : 0, siren: u.siren, color: u.color });
    const body = p.car || p, past = this.history.find(h => h.seq === ack), free = p.car || s.state === 'walk';
    const ex = past ? truth.x - past.x : 0, ez = past ? truth.z - past.z : 0, ey = past ? truth.y - past.y : 0;
    if (changed || !free || Math.hypot(ex, ez) > 5 || Math.abs(ey) > 4) {
      Object.assign(body, { x: truth.x, y: truth.y, z: truth.z, yaw: truth.yaw });
      if (car) Object.assign(body, { vx: truth.vx, vz: truth.vz, vy: s.lift, pitch: u.pitch, roll: u.roll, lean: 0, air: u.air, spin: 0 }); else Object.assign(p, { vx: s.vx, vy: s.vy, vz: s.vz, air: !!s.air, tilt: s.tilt, speed: s.speed });
      this.history.length = 0;
    } else if (past) {
      const k = 0.12, dx = ex * k, dz = ez * k, dy = ey * k, dyaw = angDiff(truth.yaw, past.yaw) * k, dvx = car ? (truth.vx - past.vx) * 0.25 : 0, dvz = car ? (truth.vz - past.vz) * 0.25 : 0;
      body.x += dx; body.y += dy; body.z += dz; if (car) { body.yaw += dyaw; body.vx += dvx; body.vz += dvz; }
      for (const h of this.history) if (h.seq >= ack) h.x += dx, h.y += dy, h.z += dz, h.yaw += dyaw, h.vx += dvx, h.vz += dvz;
    }
    while (this.history.length && this.history[0].seq < ack) this.history.shift();
    if (p.car) Object.assign(p, { x: p.car.x, y: p.car.y, z: p.car.z, yaw: p.car.yaw });
  }

  // --- each frame ------------------------------------------------------------------------------------------
  update(dt, inp) {
    const p = this.me, c = p.cam;
    c.yaw += inp.lookX; c.pitch = clamp(c.pitch + inp.lookY, -1.1, 0.75); c.idle = inp.lookX || inp.lookY ? 0 : c.idle + dt;
    for (const k of [...KEYS, 'radio', 'view']) if (inp.hit(k)) this.taps.add(k);
    this.owed = Math.min(0.2, this.owed + dt); for (; this.owed >= TICK; this.owed -= TICK) this.stepSelf(inp);
    // Watch the world from a fixed distance behind the newest report, nudging the clock rather than jumping it.
    const want = this.latest - DELAY; this.time += dt; this.time = Math.abs(want - this.time) > 0.5 ? want : this.time + (want - this.time) * Math.min(1, dt * 2);
    this.hour = (this.hour + dt * 24 / (24 * 60)) % 24; if (p.scene) p.scene.t += dt;
    this.glide(dt); this.props.update(dt); this.fx.update(dt);
    if (this.job) { const a = p.missions.active; if (a) { a.step.time = this.job.time; a.targets = this.job.targets.flatMap(t => (t.v ? this.cars.get(t.v)?.v || [] : t)); } }
    this.guideT = (this.guideT || 0) - dt; if (this.guideT <= 0) { this.guideT = 0.8; p.missions.guide(p.focus); }
  }
  /** One 60th of a second of my own input: send it, and act it out without waiting. */
  stepSelf(inp) {
    const p = this.me, c = p.cam, taps = this.taps, live = !p.scene, mx = live ? inp.moveX : 0, my = live ? inp.moveY : 0, gas = live ? inp.gas : 0;
    let h = 0, e = 0; KEYS.forEach((k, i) => { if (inp.down(k)) h |= 1 << i; if (taps.has(k)) e |= 1 << i; });
    this.send({ t: 'i', s: ++this.seq, a: [mx, my, gas, c.yaw, c.pitch, c.mode], h, e });
    if (taps.has('view')) c.mode = (c.mode + 1) % 3;
    if (taps.has('radio') && p.car) p.hud.toast(p.audio.nextStation());
    if (taps.has('horn') && p.car && p.car.kind !== 'police') p.audio.horn(p.car, true);
    p.cool -= TICK; p.punch = Math.max(0, p.punch - TICK);
    if (p.car) {
      const v = p.car; v.step(TICK, { gas, steer: mx, hand: live && inp.down('jump') }, this.ghost);
      const near = this.vehicles.filter(q => q !== v && Math.abs(q.x - v.x) < 16 && Math.abs(q.z - v.z) < 16); collideVehicles([v, ...near], () => {});
      Object.assign(p, { x: v.x, y: v.y, z: v.z, yaw: v.yaw }); p.aim = 0;
    } else if (p.state === 'walk') {
      const W = WEAPONS[p.weapon], gun = p.weapon !== 'fists';
      if (live && (W.auto ? inp.down('fire') : taps.has('fire')) && p.cool <= 0) { p.cool = W.rate; p.fired = gun; if (!gun) p.punch = 0.3; else c.shake = Math.max(c.shake, 0.09); }
      p.aim = gun && (live && inp.down('aim') || p.cool > -0.6 && p.fired) ? 1 : 0;
      p.stride(TICK, this, { moveX: mx, moveY: my, down: k => live && inp.down(k), hit: k => live && taps.has(k) }); p.shove(this);
    }
    const b = p.car || p; this.history.push({ seq: this.seq, x: b.x, y: b.y, z: b.z, yaw: b.yaw, vx: b.vx, vz: b.vz }); if (this.history.length > 180) this.history.shift();
    taps.clear();
  }
  /** Move everything that is not me between the last two reports either side of the clock. */
  glide(dt) {
    const at = this.time, mine = this.me.car;
    for (const { v, buf } of this.cars.values()) {
      v.age += dt; if (v.dead) v.diedAt ||= v.age; if (v === mine) continue;
      const u = buf.at(-1).u; between(v, buf, at); v.hp = u.hp; v.dead = u.dead; v.fire = u.fire; v.siren = u.siren; v.brake = u.brake; v.color = u.color; v.air = u.air; v.slip = u.slip; v.steer = u.steer; v.driver = u.driven || null;
      v.wheel += v.forward * dt / (v.spec.wr || 0.35);
    }
    for (const e of [...this.folk.values(), ...this.others.values()]) {
      const p = e.p, was = p.state; between(p, e.buf, at); const u = e.buf.at(-1).u; p.state = u.state; p.aim = u.aim; p.punch = u.punch;
      p.t = p.state === was ? p.t + dt : 0; p.phase += p.speed * dt * 2.7;
      if (e.car !== undefined) p.car = this.cars.get(e.car)?.v || null;
    }
  }

  /** Names over the heads of other players. */
  labels(box, cam, canvas) {
    this.names = box; const W = canvas.clientWidth, H = canvas.clientHeight, m = this.vp ||= { P: mat(), V: mat(), o: mat() };
    perspective(m.P, cam.fov, W / H, 0.35, 4200); lookAt(m.V, cam.x, cam.y, cam.z, cam.tx, cam.ty, cam.tz); const o = mul(m.o, m.P, m.V);
    const list = [...this.others.values()]; while (box.children.length > list.length) box.lastChild.remove(); while (box.children.length < list.length) box.append(document.createElement('div'));
    list.forEach(({ p }, i) => {
      const f = p.focus, y = f.y + (p.car ? p.car.spec.h + 0.7 : 2.15), w = o[3] * f.x + o[7] * y + o[11] * f.z + o[15], el = box.children[i], far = Math.hypot(f.x - cam.x, f.z - cam.z);
      el.hidden = w < 0.5 || far > 240; if (el.hidden) return;
      el.textContent = p.name; el.style.transform = `translate(${((o[0] * f.x + o[4] * y + o[8] * f.z + o[12]) / w + 1) * W / 2}px, ${(1 - (o[1] * f.x + o[5] * y + o[9] * f.z + o[13]) / w) * H / 2}px) translate(-50%, -100%)`;
    });
  }
}

/** Add a report to an entity's short history. A thing that had not changed was not reported, so it stood still till now. */
function sample(buf, t, u) {
  const last = buf.at(-1); if (last && t - last.t > 0.075) buf.push({ t: t - 0.05, u: last.u });
  buf.push({ t, u }); if (buf.length > 12) buf.splice(0, buf.length - 12);
}
function between(o, buf, at) {
  while (buf.length > 2 && buf[1].t <= at) buf.shift();
  const a = buf[0], b = buf[1] || a, far = Math.hypot(b.u.x - a.u.x, b.u.z - a.u.z) > 12, k = far ? 1 : clamp((at - a.t) / (b.t - a.t || 1), 0, 1), A = a.u, B = b.u;
  o.x = lerp(A.x, B.x, k); o.y = lerp(A.y, B.y, k); o.z = lerp(A.z, B.z, k); o.yaw = A.yaw + angDiff(B.yaw, A.yaw) * k;
  if ('vx' in B) { o.vx = B.vx; o.vz = B.vz; o.pitch = lerp(A.pitch, B.pitch, k); o.roll = lerp(A.roll, B.roll, k); o.lean = 0; }
  else { o.speed = B.speed; o.tilt = lerp(A.tilt, B.tilt, k); }
}