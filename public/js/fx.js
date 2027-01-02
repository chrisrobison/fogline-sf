// What the world looks and sounds like when things happen: particles, bangs and camera shake.
// The rules call these by name. A game with a screen runs them; the server only records the calls and sends them on.
import { clamp, lerp, dist } from './math.js';

/** Every effect the rules may ask for. The server records these; a client will run nothing else. */
export const EFFECTS = ['sparks', 'dust', 'leaves', 'tracer', 'blast', 'crash', 'thud', 'swing', 'door', 'horn'];

const MARKS = 1400, MARK_LIFE = 90;                                  // pieces of skid mark kept, and for how many seconds

export class Effects {
  /** world() gives {focus, player, vehicles}: whoever is watching. */
  constructor(audio, world) { this.audio = audio; this.world = world; this.parts = []; this.marks = []; this.marked = this.time = 0; }
  far(x, z) { const f = this.world.focus; return dist(x, z, f.x, f.z); }

  part(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, kind = 0, grav = 0) { if (this.parts.length < 700) this.parts.push({ x, y, z, vx, vy, vz, life, t: 0, size, grow, r, g, b, a, kind, grav }); }
  sparks(x, y, z, n) { if (this.far(x, z) > 250) return; for (let i = 0; i < n; i++) this.part(x, y, z, (Math.random() - 0.5) * 9, Math.random() * 5, (Math.random() - 0.5) * 9, 0.25 + Math.random() * 0.3, 0.22, -0.2, 1, 0.7, 0.3, 1, 1, 12); }
  dust(x, y, z, n, c = 0.55) { if (this.far(x, z) > 250) return; for (let i = 0; i < n; i++) this.part(x, y, z, (Math.random() - 0.5) * 2.5, Math.random() * 1.2, (Math.random() - 0.5) * 2.5, 0.6 + Math.random() * 0.5, 0.5, 1.8, c, c, c * 0.95, 0.35); }
  leaves(x, y, z, vx, vz) { if (this.far(x, z) > 250) return; for (let i = 0; i < 12; i++) this.part(x + (Math.random() - 0.5) * 2, y + Math.random(), z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 4 + vx, Math.random() * 3, (Math.random() - 0.5) * 4 + vz, 0.9 + Math.random() * 0.7, 0.22, 0.05, 0.24, 0.42, 0.14, 0.9, 0, 5); }
  tracer(ax, ay, az, bx, by, bz) { this.audio.shot(this.far(ax, az)); this.part(ax, ay, az, 0, 0, 0, 0.06, 0.9, 0, 1, 0.8, 0.45, 1, 1); const d = Math.hypot(bx - ax, by - ay, bz - az), n = Math.min(26, Math.ceil(d / 1.4)); for (let i = 1; i < n; i++) { const t = i / n; this.part(lerp(ax, bx, t), lerp(ay, by, t), lerp(az, bz, t), 0, 0, 0, 0.05 + t * 0.03, 0.13, 0, 1, 0.85, 0.55, 0.7, 1); } }
  blast(x, y, z) {
    const d = this.far(x, z); this.audio.boom(d); const c = this.world.player.cam; c.shake = Math.max(c.shake, clamp(1.3 - d / 45, 0, 0.8)); if (d > 300) return;
    for (let i = 0; i < 26; i++) this.part(x, y, z, (Math.random() - 0.5) * 13, Math.random() * 9, (Math.random() - 0.5) * 13, 0.5 + Math.random() * 0.5, 2.2, 3, 1, 0.5, 0.14, 0.9, 1, 3); for (let i = 0; i < 22; i++) this.part(x, y, z, (Math.random() - 0.5) * 7, 2 + Math.random() * 5, (Math.random() - 0.5) * 7, 1.6 + Math.random() * 1.8, 1.6, 2.6, 0.1, 0.09, 0.09, 0.7); this.sparks(x, y, z, 14);
  }
  crash(x, y, z, sp) { this.sparks(x, y, z, Math.min(14, sp)); const d = this.far(x, z); if (d < 90) this.audio.crash(clamp(sp / 22, 0.15, 1), d); }
  thud(k, x, z) { const d = this.far(x, z); if (d < 90) this.audio.thud(k / (1 + d * 0.05)); }
  swing(x, z) { if (this.far(x, z) < 30) this.audio.swing(); }
  door(x, z) { if (this.far(x, z) < 30) this.audio.door(); }
  horn(id) { const v = this.world.vehicles.find(q => q.id === id); if (v) this.audio.horn(v); }

  /** Rubber left by the back wheels of a car that is braking hard or sliding, one piece every 0.7 m. */
  skid(v) {
    if (v.air > 0 || v.dead || !(v.slip > 3.4 || (v.driver && v.brake && Math.hypot(v.vx, v.vz) > 9))) { v.skid = null; return; }
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const now = v.spec.wheels.filter(w => !w[3]).map(([x, , z]) => [v.x + c * x - s * z, v.y - Math.tan(v.pitch) * z, v.z + s * x + c * z]);
    if (!v.skid) { v.skid = now; return; }
    const step = Math.hypot(now[0][0] - v.skid[0][0], now[0][2] - v.skid[0][2]); if (step < 0.7) return;
    if (step < 4) now.forEach(([x, y, z], i) => {                               // further than that, the car was moved, not driven
      const [px, py, pz] = v.skid[i], dx = x - px, dy = y - py, dz = z - pz, flat = Math.hypot(dx, dz);
      this.marks[this.marked++ % MARKS] = { x: (x + px) / 2, y: (y + py) / 2, z: (z + pz) / 2, len: Math.hypot(flat, dy), yaw: Math.atan2(dx, -dz), pitch: Math.atan2(dy, flat), born: this.time };
    });
    v.skid = now;
  }

  /** Smoke, fire and tyre smoke follow from the state of each car, so nothing needs to be told about them. */
  update(dt) {
    const f = this.world.focus; this.time += dt;
    for (const v of this.world.vehicles) {
      const h = v.hp / v.spec.hp, rx = -Math.cos(v.yaw), s = Math.sin(v.yaw), nose = v.spec.len * 0.36; if (dist(v.x, v.z, f.x, f.z) > 130) continue;
      this.skid(v);
      if (h < 0.4 && Math.random() < dt * (h < 0.2 ? 16 : 7)) { const c = h < 0.2 ? 0.12 : 0.6; this.part(v.x + s * nose, v.y + 1, v.z + rx * nose, v.vx * 0.3, 1.6, v.vz * 0.3, 1.1, 0.5, 1.6, c, c, c, 0.4); }
      if ((v.fire > 0 || v.dead && v.age - (v.diedAt || v.age) < 12) && Math.random() < dt * 34) this.part(v.x + s * (Math.random() - 0.3) * nose * 2 + (Math.random() - 0.5), v.y + 0.9, v.z + rx * (Math.random() - 0.3) * nose * 2, 0, 2.6, 0, 0.5, 1.2, 0.4, 1, 0.45, 0.12, 0.8, 1);
      if (v.slip > 3.4 && v.air <= 0 && Math.random() < dt * 40) for (const k of [-1, 1]) this.part(v.x - s * nose - rx * k * 0.7, v.y + 0.15, v.z - rx * nose + s * k * 0.7, v.vx * 0.12, 0.5, v.vz * 0.12, 0.9, 0.5, 2.1, 0.75, 0.75, 0.76, 0.26);
    }
    let n = 0; for (const p of this.parts) { p.t += dt; if (p.t >= p.life) continue; p.vy -= p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.size = Math.max(0.02, p.size + p.grow * dt); this.parts[n++] = p; } this.parts.length = n;
  }
  draw(R) {
    const f = this.world.focus;
    for (const m of this.marks) { const a = Math.min(0.55, (MARK_LIFE - (this.time - m.born)) / 30); if (a > 0 && Math.abs(m.x - f.x) < 110 && Math.abs(m.z - f.z) < 110) R.mark(m.x, m.y, m.z, 0.26, m.len, m.yaw, m.pitch, a); }
    for (const p of this.parts) { const a = p.a * (1 - p.t / p.life); R.sprite(p.kind, p.x, p.y, p.z, p.size, p.r, p.g, p.b, a); }
  }
}
