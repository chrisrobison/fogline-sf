// Everyone on two legs: player body, pedestrians, officers. Movement, animation, drawing.
import { mat, pose, limb, clamp, damp, angDiff, headingTo, pick, TAU } from './math.js';
import { circleBox } from './vehicle.js';

const SKIN = [[0.94, 0.78, 0.66], [0.82, 0.62, 0.48], [0.64, 0.45, 0.33], [0.44, 0.30, 0.22], [0.32, 0.22, 0.17]];
const HAIR = [[0.1, 0.08, 0.07], [0.25, 0.16, 0.1], [0.5, 0.36, 0.2], [0.7, 0.68, 0.66], [0.75, 0.3, 0.15], [0.3, 0.5, 0.6]];
const TOPS = [[0.2, 0.25, 0.35], [0.75, 0.72, 0.68], [0.6, 0.2, 0.2], [0.25, 0.4, 0.3], [0.85, 0.6, 0.25], [0.35, 0.3, 0.45], [0.15, 0.15, 0.16], [0.9, 0.45, 0.35], [0.4, 0.6, 0.7]];
const LEGS = [[0.17, 0.22, 0.34], [0.13, 0.13, 0.14], [0.5, 0.44, 0.34], [0.3, 0.3, 0.32], [0.25, 0.32, 0.45]];
const EYE = [0.06, 0.04, 0.035];
// Segment lengths: hip to knee, knee to ankle, shoulder to elbow, elbow to wrist.
const THIGH = 0.43, SHIN = 0.39, UARM = 0.29, FARM = 0.26;

let nextId = 1;

export class Person {
  constructor(x, y, z, yaw, look = {}) {
    this.id = nextId++;
    Object.assign(this, { x, y, z, yaw, vx: 0, vy: 0, vz: 0, speed: 0, phase: Math.random() * 6, hp: 60, state: 'walk', t: 0, tilt: 0, air: false, aim: 0, punch: 0 });
    this.skin = look.skin || pick(SKIN); this.hair = look.hair || pick(HAIR); this.top = look.top || pick(TOPS); this.legs = look.legs || pick(LEGS); this.hat = look.hat; this.h = look.h || 0.93 + Math.random() * 0.13; this.role = look.role || 'ped';
  }
  get down() { return this.state === 'down' || this.state === 'dead'; }

  /** Move toward heading at speed, sliding along walls. */
  move(dt, world, yaw, speed, turn = 10) {
    if (speed > 0.05) this.yaw += angDiff(yaw, this.yaw) * damp(turn, dt);
    this.speed += (speed - this.speed) * damp(12, dt); this.advance(dt, world, Math.sin(yaw) * this.speed, -Math.cos(yaw) * this.speed); this.phase += this.speed * dt * 2.7;
  }
  advance(dt, world, vx, vz) {
    this.x += vx * dt; this.z += vz * dt;
    for (let k = 0; k < 2; k++) world.city.solids.near(this.x, this.z, 0.6, b => { if (b.y1 < this.y + 0.5 || b.y0 > this.y + 1.6) return; const h = circleBox(this.x, this.z, 0.34, b); if (h) { this.x += h.nx * h.d; this.z += h.nz * h.d; } });
    const g = world.floor(this.x, this.z, this.y + 0.7); this.vy -= 18 * dt; this.y += this.vy * dt;
    if (this.y <= g || (!this.air && this.y < g + 0.45 && this.vy <= 0)) { if (this.air && this.vy < -11) this.fall = -this.vy; this.y = g; this.vy = 0; this.air = false; } else this.air = true;
  }
  /** Knocked over by something moving at (vx, vz). */
  knock(vx, vz, dmg) {
    this.hp -= dmg; this.vx = vx; this.vz = vz; this.vy = clamp(Math.hypot(vx, vz) * 0.32, 1, 7); this.y += 0.15; this.air = true; this.state = this.hp <= 0 ? 'dead' : 'down'; this.t = 0; this.speed = 0;
    if (Math.hypot(vx, vz) > 1) this.yaw = headingTo(-vx, -vz);
  }
  /** Tumble, slide to a stop, then get up if able. Returns true while handled. */
  tumble(dt, world) {
    if (!this.down) { this.tilt += (0 - this.tilt) * damp(6, dt); return false; }
    this.t += dt; const k = this.air ? 0.4 : 6; this.vx *= Math.exp(-k * dt); this.vz *= Math.exp(-k * dt); this.advance(dt, world, this.vx, this.vz); this.tilt += (-Math.PI / 2 - this.tilt) * damp(9, dt);
    if (this.state === 'down' && this.t > 2.6) { this.state = 'flee'; this.t = 0; }
    return true;
  }

  draw(R) {
    const s = this.h, base = pose(this.m ||= mat(), this.x, this.y + (this.tilt < -0.3 ? 0.16 : 0), this.z, this.yaw, this.tilt), l = this.lm ||= mat(), w = clamp(this.speed / 5.5, 0, 1), go = Math.min(1, this.speed), sw = Math.sin(this.phase) * (0.35 + w * 0.6) * go, lean = w * 0.12;
    const flail = this.down && this.air ? Math.sin(this.t * 14) * 0.9 : 0, jump = this.air && !this.down;
    // A knee folds while its leg swings forward and stays nearly straight while it carries the weight.
    const legs = [1, -1].map(k => { const hip = k * sw + k * flail + (jump ? 0.35 : 0), swing = Math.max(0, k * Math.cos(this.phase)) ** 1.5; return [hip, jump ? 0.9 : flail ? 0.7 + k * flail * 0.6 : go * (0.08 + (0.85 + w * 0.95) * swing)]; });
    // Lower the hips so the longer-reaching foot stays on the ground; running adds a little spring.
    const bob = this.air || this.down ? 0 : Math.max(...legs.map(([a, k]) => THIGH * Math.cos(a) + SHIN * Math.cos(a - k))) - THIGH - SHIN + Math.abs(Math.sin(this.phase)) * 0.06 * w * w;
    const part = (mesh, x, y, z, rx, sx, sy, sz, c, ry) => R.draw(mesh, limb(l, base, x * s, (y + bob) * s, z * s, rx, sx * s, sy * s, sz * s, ry), c[0], c[1], c[2]);
    if (!this.air && !this.down) R.contact(this.x, this.y, this.z, 0.95 * s, 0.85 * s, this.yaw, 0, 0.45);
    // Hips turn with the leading leg and shoulders against them; weight shifts over the planted foot. A punch throws the shoulder in.
    const punch = this.punch > 0 ? Math.sin(this.punch / 0.3 * Math.PI) : -1, still = this.aim || punch >= 0 || this.down;
    const hipTurn = still ? 0 : sw * 0.16, chest = punch >= 0 ? -0.4 * punch : still ? 0 : -sw * 0.22, shift = still ? 0 : Math.cos(this.phase) * 0.022 * go * (1 - w);
    // A limb is two segments: the lower one starts where the upper one ends. Positive angles swing forward.
    const chain = (x, y, z, ry, a, b, l1, l2, upper, lower, end, c1, c2, c3, w1, w2, d1, d2, ew, ed, ea) => {
      const dx = Math.sin(ry), dz = -Math.cos(ry), y1 = y - l1 * Math.cos(a), r1 = l1 * Math.sin(a), x1 = x + dx * r1, z1 = z + dz * r1, r2 = l2 * Math.sin(b);
      part(upper, x, y, z, a, w1, l1, d1, c1, ry); part(lower, x1, y1, z1, b, w2, l2, d2, c2, ry); part(end, x1 + dx * r2, y1 - l2 * Math.cos(b), z1 + dz * r2, ea, ew, 1, ed, c3, ry);
    };
    legs.forEach(([a, k], n) => { const x = n ? 0.1 : -0.1; chain(shift + x * Math.cos(hipTurn), 0.9, x * Math.sin(hipTurn), 0, a, a - k, THIGH, SHIN, 'thigh', 'shin', 'shoe', this.legs, this.legs, this.legs, 0.17, 0.15, 0.19, 0.17, 0.17, 0.19, (a - k) * 0.35); });
    part('pelvis', shift, 0.82, 0, 0, 0.34, 0.2, 0.24, this.legs, hipTurn);
    part('torso', shift, 0.94, 0, -lean, 0.42, 0.56, 0.25, this.top, chest); part('limb', shift, 1.56, -lean * 0.55, 0, 0.11, 0.13, 0.12, this.skin); part('head', shift, 1.5, -lean * 0.6, 0, 0.22, 0.27, 0.24, this.skin);
    if (this.hat) part('head', shift, 1.67, 0.005 - lean * 0.6, 0, 0.27, 0.13, 0.31, this.hat); else { part('head', shift, 1.64, 0.022 - lean * 0.6, 0, 0.245, 0.135, 0.238, this.hair); part('head', shift, 1.52, 0.055 - lean * 0.6, 0, 0.225, 0.2, 0.17, this.hair); }
    // Face, on the front of the head (-z).
    const dot = (x, y, z, sx, sy, sz, c) => part('dot', shift + x, y, z - lean * 0.6, 0, sx, sy, sz, c), lip = this.lip ||= [this.skin[0] * 0.72, this.skin[1] * 0.48, this.skin[2] * 0.46];
    for (const x of [-0.037, 0.037]) { dot(x, 1.624, -0.112, 0.022, 0.018, 0.014, EYE); dot(x, 1.648, -0.112, 0.042, 0.01, 0.016, this.hair); }
    dot(0, 1.595, -0.12, 0.028, 0.05, 0.034, this.skin); dot(0, 1.554, -0.106, 0.052, 0.013, 0.016, lip);
    const sleeve = this.sleeve ||= this.top.map(c => c * 0.82), hands = this.state === 'flee' ? 2.4 : 0;
    // Shoulders ride the chest's turn, and a swinging hand drifts in across the body.
    const arm = (x, a, bend, ry = 0) => chain(shift + x * Math.cos(chest), 1.42, x * Math.sin(chest), ry, a, a + bend, UARM, FARM, 'uarm', 'farm', 'hand', sleeve, sleeve, this.skin, 0.12, 0.105, 0.13, 0.115, 0.12, 0.13, a + bend);
    // Elbows hang almost straight at rest, fold further the faster someone runs, and open out to punch.
    for (const k of [-1, 1]) {
      const fwd = k * sw * 0.8 + k * flail, bend = 0.15 + go * (0.15 + w * 1.25 + 0.35 * Math.max(0, fwd));
      if (k > 0 && this.aim) arm(0.238, Math.PI / 2, 0);
      else if (k > 0 && punch >= 0) arm(0.238, punch * 1.5, 1.8 * (1 - punch));
      else if (hands) arm(k * 0.238, hands - k * sw * 0.4, 0.55);
      else arm(k * 0.238, fwd, flail ? 0.7 + k * flail * 0.5 : bend, -k * 0.24 * go);
    }
    if (this.aim) { limb(l, base, 0.25 * s, (1.45 + bob) * s, -0.66 * s, 0, 1.3, 1.3, 1.3); R.draw('gun', l); }
  }
}
