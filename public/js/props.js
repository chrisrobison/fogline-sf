// Trees, street lamps and traffic lights that can be knocked down.
// Standing ones are part of the static city; a fallen one is hidden there and animated here until the player is long gone.
import { PALMS } from './trees.js';
import { mat, pose, clamp, damp, dist } from './math.js';

/** need: closing speed (m/s) that fells it. tough: momentum it takes from the car. dmg: damage scale. h: height, r: trunk radius. */
const POST = {
  lamp:   { need: 5, tough: 4.5, dmg: 0.7, h: 5.6, r: 0.14 },
  signal: { need: 4.5, tough: 4, dmg: 0.65, h: 3.6, r: 0.14 },
  stop:   { need: 3.5, tough: 1.8, dmg: 0.35, h: 2.6, r: 0.08 },
  oneway: { need: 3.5, tough: 1.8, dmg: 0.35, h: 2.8, r: 0.08 },
  busstop: { need: 3.5, tough: 1.8, dmg: 0.35, h: 3, r: 0.08 },
  limit:   { need: 3.5, tough: 1.8, dmg: 0.35, h: 2.8, r: 0.08 },
  shelter: { need: 4.5, tough: 4, dmg: 0.5, h: 2.6, r: 0.3 },
  meter:   { need: 2.5, tough: 0.6, dmg: 0.12, h: 1.3, r: 0.1 },
  hedge:  { need: 2, tough: 0.25, dmg: 0, h: 1.2, r: 0.3 },
  street: { need: 5, tough: 4.5, dmg: 0.75, h: 4, r: 0.18 },
  palm:   { need: 8, tough: 8, dmg: 1.05, h: 8, r: 0.3 },
  big:    { need: 11, tough: 11, dmg: 1.3, h: 6, r: 0.32 },
};
const kindOf = p => p.type !== 'tree' ? POST[p.type] : p.s < 0.5 ? POST.hedge : PALMS.has(p.kind) ? POST.palm : p.s > 1.6 ? POST.big : POST.street;

export class Props {
  constructor(game) { this.g = game; this.fallen = []; this.tick = 0; }

  /** A car's edge is touching a prop; (nx, nz) points from prop to car. Returns true if it held firm. */
  strike(v, p, nx, nz) {
    const g = this.g, k = kindOf(p), vn = -(v.vx * nx + v.vz * nz);
    // Traffic keeping its lane may brush a kerbside post; only cars knocked off course do damage.
    if (v.ai?.type === 'traffic' && k.need < 8 && g.time - (v.bumped ?? -9) > 3) return false;
    if (vn < k.need / Math.sqrt(v.spec.mass / 1.4)) return k !== POST.hedge;
    const loss = Math.min(vn * 0.55, k.tough / v.spec.mass), speed = v.speed;
    this.fell(p, k, Math.atan2(v.vx, -v.vz), speed, v.vx * 0.3, v.vz * 0.3);
    v.vx += nx * loss; v.vz += nz * loss;
    v.spin = clamp(v.spin + (nx * Math.cos(v.yaw) + nz * Math.sin(v.yaw)) * loss * 0.12, -2.5, 2.5);
    if (k.dmg) { v.hurt(k.dmg * (3 + vn * 0.55)); g.crash(p.x, v.y + 0.8, p.z, Math.max(6, vn * 0.8)); }
    return false;
  }

  fell(p, k, heading, speed, vx, vz) {
    p.mesh ||= p.type; p.m ||= pose(mat(), p.x, p.y + 0.1, p.z, p.yaw);
    p.down = { k, dx: Math.sin(heading), dz: -Math.cos(heading), a: 0.04, w: clamp(speed * 0.13, 0.9, 3.4), vx, vz, x: p.x, z: p.z, t: 0, still: false, m: mat() };
    this.fallen.push(p); const y = p.y + (p.type === 'tree' ? k.h * p.s * 0.8 : 0.6);
    if (this.g.headless) { /* each browser plays this from the fell report */ } else if (p.type === 'tree') this.g.fx.leaves(p.x, y, p.z, vx, vz); else this.g.fx.sparks(p.x, y, p.z, 12);
    this.g.onFell?.(p, heading, speed, vx, vz);
  }
  /** Fell a prop that the server says has fallen. */
  replay(p, heading, speed, vx, vz) { if (!p.down) this.fell(p, kindOf(p), heading, speed, vx, vz); }
  /** Would a post give way to a car closing at this speed? */
  gives(v, p, vn) { return vn >= kindOf(p).need / Math.sqrt(v.spec.mass / 1.4) || kindOf(p) === POST.hedge; }

  update(dt) {
    const g = this.g;
    for (const p of this.fallen) {
      const d = p.down; d.t += dt; if (d.still) continue;
      const h = d.k.h * (p.type === 'tree' ? p.s : 1), slide = Math.exp(-3.5 * dt); d.vx *= slide; d.vz *= slide;
      const nx = d.x + d.vx * dt, nz = d.z + d.vz * dt; if (!g.solidAt(nx, p.y + 0.6, nz, 0.3)) { d.x = nx; d.z = nz; }
      const base = g.atlas.terrain(d.x, d.z), tip = g.atlas.terrain(d.x + d.dx * h, d.z + d.dz * h), flat = Math.PI / 2 - Math.atan2(tip - base, h) - (p.type === 'tree' ? 0.12 : 0.02);
      d.w += Math.sin(d.a) * 5.5 * dt; const a = d.a + d.w * dt, reach = Math.sin(a) * h, top = base + Math.cos(a) * h;
      const wall = d.a > 0.12 && (g.solidAt(d.x + d.dx * reach, top, d.z + d.dz * reach) || g.solidAt(d.x + d.dx * reach * 0.6, base + (top - base) * 0.6, d.z + d.dz * reach * 0.6));
      if (wall || a >= flat) {
        if (!d.hit) { d.hit = true; if (!g.headless) { if (d.k.dmg) g.fx.thud(0.8, d.x, d.z); g.fx.dust(d.x + d.dx * reach * 0.7, (wall ? top : tip) + 0.3, d.z + d.dz * reach * 0.7, 6); } }
        d.a = wall ? d.a : flat; d.w *= -0.22; if (Math.abs(d.w) < 0.25) { d.w = 0; if (Math.hypot(d.vx, d.vz) < 0.1) d.still = true; }
      } else d.a = a;
      if (d.t > 8) d.still = true;
      this.pose(p, base);
    }
    // City crews work out of sight.
    this.tick -= dt; if (this.tick <= 0) { this.tick = 2; for (const p of this.fallen) if (!p.gone && !g.replica && ((p.down.t > 45 && g.away(p.x, p.z) > 230) || this.fallen.length > 90 && p === this.fallen[0]) && !g.inView(p.x, p.z)) { p.gone = true; g.onStood?.(p); } if (g.headless) { for (const p of this.fallen) if (p.gone) p.down = null, p.gone = false; this.fallen = this.fallen.filter(p => p.down); } }
  }

  /** Tip the prop's standing matrix about its base, toward the way it was hit. */
  pose(p, base) {
    const d = p.down, m = d.m, o = p.m, ax = d.dz, az = -d.dx, c = Math.cos(d.a), s = Math.sin(d.a), t = 1 - c;
    for (let i = 0; i < 12; i += 4) { const x = o[i], y = o[i + 1], z = o[i + 2], q = (ax * x + az * z) * t; m[i] = x * c - az * y * s + ax * q; m[i + 1] = y * c + (az * x - ax * z) * s; m[i + 2] = z * c + ax * y * s + az * q; }
    m[12] = d.x; m[13] = base + (p.type === 'tree' ? Math.sin(d.a) * 0.15 : 0.05); m[14] = d.z; m[15] = 1;
  }

  draw(R) {
    for (const p of this.fallen) {
      if (p.slot && !p.hidden) { R.showProp(p, false); p.hidden = true; }
      const c = p.t || [1, 1, 1, 0]; R.draw(p.mesh, p.down.m, c[0], c[1], c[2], 0, 0, 0, 0, 1);
    }
    if (this.fallen.some(p => p.gone)) { for (const p of this.fallen) if (p.gone) this.stand(R, p); this.fallen = this.fallen.filter(p => p.down); }
  }
  stand(R, p) { if (p.hidden) R.showProp(p, true); p.hidden = p.gone = false; p.down = null; }
  reset(R) { for (const p of this.fallen) this.stand(R, p); this.fallen = []; }
  /** Where the road should be dark because its lamp is down. */
  dark(f) { return this.fallen.filter(p => p.type === 'lamp').map(p => [p.x + Math.sin(p.yaw) * 1.7, p.z - Math.cos(p.yaw) * 1.7]).sort((a, b) => dist(...a, f.x, f.z) - dist(...b, f.x, f.z)).slice(0, 16); }
}
/** Trunk radius used for contact. */
export const girth = p => kindOf(p).r;
