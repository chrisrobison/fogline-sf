// Everyone on two legs: player body, pedestrians, officers. Movement, animation, drawing.
import { mat, pose, limb, clamp, damp, angDiff, headingTo, pick, TAU } from './math.js';
import { circleBox } from './vehicle.js';

const SKIN = [[0.94, 0.78, 0.66], [0.82, 0.62, 0.48], [0.64, 0.45, 0.33], [0.44, 0.30, 0.22], [0.32, 0.22, 0.17]];
const HAIR = [[0.1, 0.08, 0.07], [0.25, 0.16, 0.1], [0.5, 0.36, 0.2], [0.7, 0.68, 0.66], [0.75, 0.3, 0.15], [0.3, 0.5, 0.6]];
const TOPS = [[0.2, 0.25, 0.35], [0.75, 0.72, 0.68], [0.6, 0.2, 0.2], [0.25, 0.4, 0.3], [0.85, 0.6, 0.25], [0.35, 0.3, 0.45], [0.15, 0.15, 0.16], [0.9, 0.45, 0.35], [0.4, 0.6, 0.7]];
const LEGS = [[0.17, 0.22, 0.34], [0.13, 0.13, 0.14], [0.5, 0.44, 0.34], [0.3, 0.3, 0.32], [0.25, 0.32, 0.45]];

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
    const s = this.h, base = pose(this.m ||= mat(), this.x, this.y + (this.tilt < -0.3 ? 0.16 : 0), this.z, this.yaw, this.tilt), l = this.lm ||= mat(), w = clamp(this.speed / 5.5, 0, 1), sw = Math.sin(this.phase) * (0.35 + w * 0.6) * Math.min(1, this.speed), bob = Math.abs(Math.cos(this.phase)) * 0.05 * w, lean = w * 0.12;
    const part = (mesh, x, y, z, rx, sx, sy, sz, c, ry) => R.draw(mesh, limb(l, base, x * s, (y + bob) * s, z * s, rx, sx * s, sy * s, sz * s, ry), c[0], c[1], c[2]);
    if (!this.air && !this.down) R.contact(this.x, this.y, this.z, 0.95 * s, 0.85 * s, this.yaw, 0, 0.45);
    const flail = this.down && this.air ? Math.sin(this.t * 14) * 0.9 : 0;
    const leg = (x, rx) => { part('limb', x, 0.9, 0, rx, 0.17, 0.89, 0.19, this.legs); part('shoe', x, 0.9, 0, rx, 0.17, 0.89, 0.19, this.legs); };
    leg(-0.1, sw + flail); leg(0.1, -sw - flail);
    part('torso', 0, 0.83, 0, -lean, 0.42, 0.66, 0.25, this.top); part('limb', 0, 1.56, -lean * 0.55, 0, 0.11, 0.13, 0.12, this.skin); part('head', 0, 1.5, -lean * 0.6, 0, 0.22, 0.27, 0.24, this.skin);
    if (this.hat) part('head', 0, 1.67, 0.005 - lean * 0.6, 0, 0.27, 0.13, 0.31, this.hat); else { part('head', 0, 1.64, 0.022 - lean * 0.6, 0, 0.245, 0.135, 0.255, this.hair); part('head', 0, 1.52, 0.055 - lean * 0.6, 0, 0.225, 0.2, 0.17, this.hair); }
    const sleeve = this.sleeve ||= this.top.map(c => c * 0.82), hands = this.state === 'flee' ? 2.4 : 0, p = this.punch > 0 ? 1.5 * Math.sin(this.punch / 0.3 * Math.PI) : 0;
    const arm = (x, rx) => { part('limb', x, 1.42, 0, rx, 0.12, 0.58, 0.13, sleeve); part('hand', x, 1.42, 0, rx, 0.12, 0.58, 0.13, this.skin); };
    arm(-0.255, hands ? hands + sw * 0.4 : -sw * 0.8 - flail); arm(0.255, this.aim ? Math.PI / 2 : p || (hands ? hands - sw * 0.4 : sw * 0.8 + flail));
    if (this.aim) { limb(l, base, 0.265 * s, 1.45 * s, -0.66 * s, 0, 1.3, 1.3, 1.3); R.draw('gun', l); }
  }
}
