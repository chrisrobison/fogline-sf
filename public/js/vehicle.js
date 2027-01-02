// Arcade vehicle physics: one integrator for the player, traffic, police and wrecks.
import { CARS } from './meshes.js';
import { girth } from './props.js';
import { mat, pose, limb, clamp, damp, lerp, segPoint, inPoly } from './math.js';

const G = 13;
const PAINT = [[0.62, 0.08, 0.08], [0.10, 0.22, 0.45], [0.75, 0.76, 0.78], [0.13, 0.14, 0.15], [0.82, 0.80, 0.74], [0.16, 0.34, 0.26], [0.78, 0.45, 0.12], [0.35, 0.45, 0.55], [0.45, 0.18, 0.30], [0.85, 0.72, 0.30]];
let nextId = 1;

export class Vehicle {
  constructor(kind, x, y, z, yaw, color) {
    this.id = nextId++; this.kind = kind; this.spec = CARS[kind]; this.x = x; this.y = y; this.z = z; this.yaw = yaw;
    this.vx = this.vy = this.vz = 0; this.spin = 0; this.pitch = this.roll = 0; this.lean = 0; this.steer = 0; this.wheel = 0;
    this.color = color || this.spec.color || PAINT[this.id * 7 % PAINT.length]; this.hp = this.spec.hp; this.driver = null; this.ai = null;
    this.air = 0; this.slip = 0; this.brake = 0; this.fire = 0; this.dead = false; this.siren = false; this.asleep = true; this.age = 0; this.hitBy = null; this.impact = 0;
    const s = this.spec, r = s.wid / 2, n = s.len > 7 ? 4 : s.len > 5 ? 3 : 2; this.r = r; this.R = Math.hypot(s.len, s.wid) / 2;
    this.spots = Array.from({ length: n }, (_, i) => lerp(-(s.len / 2 - r), s.len / 2 - r, i / (n - 1)));   // collision circles along the body
  }
  get speed() { return Math.hypot(this.vx, this.vz); }
  /** Signed forward speed. */
  get forward() { return this.vx * Math.sin(this.yaw) - this.vz * Math.cos(this.yaw); }
  get damage() { return this.dead ? 1 : clamp(1 - this.hp / this.spec.hp, 0, 1) * 0.6; }

  /** input: {gas -1..1, steer -1..1, hand bool} */
  step(dt, input, world) {
    this.age += dt;
    const s = this.spec, sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    let vf = this.vx * sn - this.vz * cs, vr = this.vx * cs + this.vz * sn;
    const gas = this.dead || this.fire > 0 && !this.driver ? 0 : input.gas, hand = input.hand; this.brake = 0;
    this.steer += (input.steer - this.steer) * damp(Math.abs(input.steer) > Math.abs(this.steer) ? 7 : 11, dt);
    if (this.air <= 0) {
      const gx = (world.ground(this.x + 1.5, this.z, this.y + 1) - world.ground(this.x - 1.5, this.z, this.y + 1)) / 3, gz = (world.ground(this.x, this.z + 1.5, this.y + 1) - world.ground(this.x, this.z - 1.5, this.y + 1)) / 3;
      const slope = clamp(gx * sn - gz * cs, -0.7, 0.7), weak = this.hp < s.hp * 0.25 ? 0.75 : 1;
      if (gas > 0) { if (vf < -0.5) { vf += 17 * dt; this.brake = 1; } else vf += s.acc * weak * gas * Math.max(0, 1 - (vf / (s.top * weak)) ** 2) * dt; }
      else if (gas < 0) { if (vf > 0.6) { vf = Math.max(0, vf + 19 * gas * dt); this.brake = 1; } else if (vf > -11) vf += s.acc * 0.6 * gas * dt; }
      else { const f = (1.1 + Math.abs(vf) * 0.055) * dt; vf = Math.abs(vf) < f ? 0 : vf - Math.sign(vf) * f; }
      if (hand) { const f = 8 * dt; vf = Math.abs(vf) < f ? 0 : vf - Math.sign(vf) * f; this.brake = 1; }
      if (gas !== 0 || Math.abs(vf) > 2.5) vf -= slope * 6.5 * dt;                  // hills matter, but a parked car stays put
      const grip = s.grip * (hand ? 0.38 : 1), want = -vr, max = grip * 1.55 * dt; vr += clamp(want, -max, max); this.slip = Math.abs(vr);
      const lock = lerp(0.62, 0.13, clamp(Math.abs(vf) / 34, 0, 1)), wb = s.len * 0.6;
      let turn = vf / wb * Math.tan(this.steer * lock) * (hand ? 1.75 : 1); const lim = grip * (hand ? 4.2 : 1.45) / Math.max(4, Math.abs(vf)); turn = clamp(turn, -lim, lim);
      this.yaw += (turn + this.spin) * dt; this.spin *= Math.exp(-4.5 * dt); this.lean += (clamp(turn * vf * 0.006, -0.1, 0.1) - this.lean) * damp(7, dt);
    } else { this.yaw += clamp(this.spin, -1.2, 1.2) * dt; this.spin *= Math.exp(-1.5 * dt); this.slip = 0; }
    const s2 = Math.sin(this.yaw), c2 = Math.cos(this.yaw);
    // Velocity stays in the frame it had before the body turned; tyres pull it round next step. That lag is what a slide is.
    this.vx = sn * vf + cs * vr; this.vz = -cs * vf + sn * vr;
    this.x += this.vx * dt; this.z += this.vz * dt; this.wheel += vf * dt / (s.wr || 0.35);

    // Vertical: fly if the road drops away faster than gravity can follow.
    const old = this.y, gy = world.ground(this.x, this.z, this.y + 1.2); this.vy -= G * dt; const by = this.y + this.vy * dt;
    if (by > gy + 0.07) { this.y = by; this.air += dt; }
    else { if (this.air > 0.35) { const hit = -this.vy; if (hit > 11) this.hurt((hit - 11) * 4); world.landed?.(this, this.air, hit); } this.air = 0; const step = gy - old > 0.12 + Math.hypot(this.vx, this.vz) * dt * 0.8; this.vy = step ? 0 : clamp((gy - old) / dt, -14, 14); this.y = gy;   // bumped up a ledge, not launched by a ramp
     if (Math.abs(this.vy) < 0.4) this.vy = 0; }
    if (this.air <= 0) {
      const f = s.len * 0.38, w = s.wid * 0.45, Y = this.y + 1.2, a = world.ground(this.x + s2 * f, this.z - c2 * f, Y), b = world.ground(this.x - s2 * f, this.z + c2 * f, Y), l = world.ground(this.x - c2 * w, this.z - s2 * w, Y), r = world.ground(this.x + c2 * w, this.z + s2 * w, Y);
      const k = damp(14, dt); this.pitch += (Math.atan2(a - b, 2 * f) - this.pitch) * k; this.roll += (Math.atan2(r - l, 2 * w) - this.roll) * k;
    } else this.pitch += (clamp(this.vy * 0.03, -0.5, 0.3) - this.pitch) * damp(1.2, dt);
    this.collideStatic(world);
    if (this.hp <= 0 && !this.dead) { if (!this.fire && this.driver) world.burning?.(this); this.fire += dt; if (this.fire > 5) { this.dead = true; this.fire = 0; world.explode(this.x, this.y + 0.6, this.z, this); } }
    this.asleep = !this.driver && !this.ai && this.speed < 0.15 && this.air <= 0 && this.age > 0.5 && this.hp > 0 && Math.abs(this.spin) < 0.05;
  }

  collideStatic(world) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    for (const o of this.spots) {
      const px = this.x + s * o, pz = this.z - c * o;
      const hit = (nx, nz, depth, soft) => {
        this.x += nx * depth; this.z += nz * depth; const vn = this.vx * nx + this.vz * nz; if (vn >= 0) return;
        this.vx -= nx * vn * 1.22; this.vz -= nz * vn * 1.22; const k = soft ? 1 : 0.985; this.vx *= k; this.vz *= k;
        this.spin += clamp((nx * c + nz * s) * Math.sign(o) * -vn * 0.09, -2.5, 2.5); if (-vn > 5) { this.hurt((-vn - 5) * 1.4); } if (-vn > 2.5) world.crash?.(px, this.y + 0.6, pz, -vn, this);
      };
      world.city.solids.near(px, pz, this.r + 0.5, b => {
        const h = circleBox(px, pz, this.r, b); if (!h || b.y1 <= this.y + 0.35 || b.y0 >= this.y + 1.3) return;
        // A barrier is thin enough to end up astride. Always push towards the side the car's middle is on, or it would be pinned.
        if (b.rail) { const k = Math.sign((this.x - b.x) * b.c + (this.z - b.z) * b.s) || 1; if ((h.nx * b.c + h.nz * b.s) * k < -0.1) return hit(b.c * k, b.s * k, 0.12); }
        hit(h.nx, h.nz, h.d);
      });
      world.city.trunks.near(px, pz, this.r + 0.5, t => { if (t.down) return; const dx = px - t.x, dz = pz - t.z, q = Math.hypot(dx, dz) || 1, d = this.r + girth(t) - q; if (d > 0 && Math.abs(t.y - this.y) < 2.5 && world.props.strike(this, t, dx / q, dz / q)) hit(dx / q, dz / q, d); });
    }
  }
  hurt(n, by) { if (this.dead) return; this.hp -= n; this.impact = Math.max(this.impact, n); if (by) this.hitBy = by; }

  matrix() { return pose(this.m ||= mat(), this.x, this.y + 0.02, this.z, this.yaw, this.pitch, this.roll + this.lean); }
  draw(R, night) {
    const m = this.matrix(), s = this.spec, on = !this.dead && (this.driver || this.ai) && night > 0.25 ? 1 : 0, dk = this.dead ? 0.12 : 1;
    R.draw(this.kind, m, this.color[0] * dk, this.color[1] * dk, this.color[2] * dk, 0, on, this.brake, this.siren ? 1 : 0, this.damage);
    R.contact(this.x, this.y, this.z, s.wid * 1.35, s.len * 1.12, this.yaw, this.pitch, 0.6);
    const w = this.wm ||= mat(); for (const [x, y, z, front] of s.wheels) R.draw('wheel', limb(w, m, x, y, z, -this.wheel, 0.24, s.wr, s.wr, front ? this.steer * 0.45 : 0));
    if (on) { // through the body matrix, so the glows pitch and roll with the lamps
      const glow = (x, y, z, size, r, g, b) => R.sprite(1, m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], size, r, g, b, 0.8);
      for (const p of s.head) glow(...p, 1.5, 1, 0.92, 0.72);
      for (const p of s.tail) glow(...p, this.brake ? 1.3 : 0.7, 1, 0.08, 0.04);
    }
  }
}

/** Circle vs oriented box: null or {nx, nz, d}. */
export function circleBox(px, pz, r, b) {
  if (px < b.x0 - r || px > b.x1 + r || pz < b.z0 - r || pz > b.z1 + r) return null;
  if (b.poly) { // nearest wall of a real outline
    let best = null; for (let p = b.poly, i = 0, j = p.length - 1; i < p.length; j = i++) { const q = segPoint(px, pz, p[j][0], p[j][1], p[i][0], p[i][1]); if (!best || q.d < best.d) { best = q; best.j = j; best.i = i; } }
    const within = inPoly(b.poly, px, pz); if (!within && best.d > r) return null;
    if (best.d < 1e-4) { const p = b.poly, dx = p[best.i][0] - p[best.j][0], dz = p[best.i][1] - p[best.j][1], l = Math.hypot(dx, dz) || 1; return { nx: dz / l, nz: -dx / l, d: r }; }
    const k = within ? -1 : 1; return { nx: (px - best.x) / best.d * k, nz: (pz - best.z) / best.d * k, d: r - best.d * k };
  }
  const dx = px - b.x, dz = pz - b.z, u = dx * b.c + dz * b.s, v = -dx * b.s + dz * b.c, hu = b.w / 2, hv = b.d / 2, cu = clamp(u, -hu, hu), cv = clamp(v, -hv, hv);
  let nu = u - cu, nv = v - cv, q = Math.hypot(nu, nv), d;
  if (q > r) return null;
  if (q > 1e-5) { nu /= q; nv /= q; d = r - q; }
  else { const eu = hu - Math.abs(u), ev = hv - Math.abs(v); if (eu < ev) { nu = Math.sign(u) || 1; nv = 0; d = eu + r; } else { nu = 0; nv = Math.sign(v) || 1; d = ev + r; } }
  return { nx: nu * b.c - nv * b.s, nz: nu * b.s + nv * b.c, d };
}

/** Resolve vehicle-vehicle contacts. onHit(a, b, impactSpeed). */
export function collideVehicles(list, onHit) {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j]; if (a.asleep && b.asleep) continue; const R = a.R + b.R, dx = b.x - a.x, dz = b.z - a.z; if (dx * dx + dz * dz > R * R || Math.abs(a.y - b.y) > 2.2) continue;
    const as = Math.sin(a.yaw), ac = Math.cos(a.yaw), bs = Math.sin(b.yaw), bc = Math.cos(b.yaw);
    for (const p of a.spots) for (const q of b.spots) {
      const nx0 = b.x + bs * q - a.x - as * p, nz0 = b.z - bc * q - a.z + ac * p, d = Math.hypot(nx0, nz0) || 0.01, pen = a.r + b.r - d; if (pen <= 0) continue;
      const nx = nx0 / d, nz = nz0 / d, ma = a.spec.mass, mb = b.spec.mass, t = ma + mb;
      a.x -= nx * pen * mb / t; a.z -= nz * pen * mb / t; b.x += nx * pen * ma / t; b.z += nz * pen * ma / t; b.asleep = a.asleep = false;
      const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz; if (rv >= 0) continue;
      const J = -1.25 * rv * ma * mb / t; a.vx -= nx * J / ma; a.vz -= nz * J / ma; b.vx += nx * J / mb; b.vz += nz * J / mb;
      a.spin = clamp(a.spin - (nx * ac + nz * as) * Math.sign(p) * J / ma * 0.16, -3, 3); b.spin = clamp(b.spin + (nx * bc + nz * bs) * Math.sign(q) * J / mb * 0.16, -3, 3);
      if (-rv > 1.5) onHit(a, b, -rv, a.x + as * p + nx * a.r, a.z - ac * p + nz * a.r);
    }
  }
}
