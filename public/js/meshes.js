// Every model in the game is built here from boxes, lofts and lathes. No asset files.
import { TAU, clamp, lerp } from './math.js';
import { TREES, treeMesh } from './trees.js';

/** Material ids, matched in shaders.js modelFS. */
export const MAT = { plain: 0, paint: 1, glass: 2, head: 3, tail: 4, red: 5, blue: 6, leaf: 7, lamp: 8, tint: 10 };
const C = { black: [0.07, 0.07, 0.08], dark: [0.16, 0.17, 0.18], grey: [0.5, 0.51, 0.53], chrome: [0.78, 0.79, 0.8], white: [1, 1, 1], wood: [0.45, 0.27, 0.14] };

/** Strokes for the city's lettering, on a grid 4 wide and 6 high. */
const GLYPH = { S: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3, 3, 3, 4, 2, 4, 1, 3, 0, 1, 0, 0, 1]], T: [[0, 6, 4, 6], [2, 6, 2, 0]], O: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0]], P: [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3]], N: [[0, 0, 0, 6, 4, 0, 4, 6]], E: [[4, 0, 0, 0, 0, 6, 4, 6], [0, 3, 3, 3]], W: [[0, 6, 1, 0, 2, 4, 3, 0, 4, 6]], A: [[0, 0, 2, 6, 4, 0], [0.8, 2, 3.2, 2]], B: [[0, 0, 0, 6, 3, 6, 4, 5, 3, 3, 0, 3], [3, 3, 4, 2, 4, 1, 3, 0, 0, 0]], C: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1]], D: [[0, 0, 0, 6, 2, 6, 4, 4, 4, 2, 2, 0, 0, 0]], F: [[0, 0, 0, 6, 4, 6], [0, 3, 3, 3]], G: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 3, 2, 3]], H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]], I: [[2, 0, 2, 6], [1, 0, 3, 0], [1, 6, 3, 6]], K: [[0, 0, 0, 6], [4, 6, 0, 2.5], [1.3, 3.5, 4, 0]], L: [[0, 6, 0, 0, 4, 0]], M: [[0, 0, 0, 6, 2, 3, 4, 6, 4, 0]], Q: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0], [2.5, 1.5, 4, 0]], R: [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3], [2, 3, 4, 0]], U: [[0, 6, 0, 1, 1, 0, 3, 0, 4, 1, 4, 6]], Y: [[0, 6, 2, 3, 4, 6], [2, 3, 2, 0]],
  J: [[4, 6, 4, 1, 3, 0, 1, 0, 0, 1]], V: [[0, 6, 2, 0, 4, 6]], X: [[0, 0, 4, 6], [0, 6, 4, 0]], Z: [[0, 6, 4, 6, 0, 0, 4, 0]],
  0: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0], [1, 1.5, 3, 4.5]], 1: [[1, 5, 2, 6, 2, 0], [1, 0, 3, 0]], 2: [[0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 0, 0, 4, 0]],
  3: [[0, 6, 4, 6, 2, 3.5, 3, 3.5, 4, 2.5, 4, 1, 3, 0, 1, 0, 0, 1]], 4: [[3, 0, 3, 6, 0, 2, 4, 2]], 5: [[4, 6, 0, 6, 0, 3.5, 3, 3.5, 4, 2.5, 4, 1, 3, 0, 0, 0]],
  6: [[4, 6, 2, 6, 0, 4, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 3, 3, 0, 3]], 7: [[0, 6, 4, 6, 1, 0]],
  8: [[1, 3, 0, 4, 0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 1, 3, 0, 2, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 3, 3]], 9: [[4, 3, 1, 3, 0, 4, 0, 5, 1, 6, 3, 6, 4, 5, 4, 2, 2, 0, 0, 0]],
  '&': [[4, 0, 1, 4, 1, 5, 2, 6, 3, 5, 3, 4, 0, 2, 0, 1, 1, 0, 2, 0, 4, 3]], "'": [[2, 6, 2, 4.5]], '.': [[1.7, 0, 2.3, 0]], '-': [[1, 3, 3, 3]], '!': [[2, 6, 2, 2], [2, 0.5, 2, 0]] };
/** Maps [right, up] as a reader sees them onto a plate facing z = side, at height y. lift stacks layers. */
const face = (side, y, z) => lift => ([u, v]) => [u * side, y + v, z + lift * side];

class Builder {
  constructor() { this.v = []; this.i = []; }
  quad(a, b, c, d, col, m) { this.tri(a, b, c, col, m); this.tri(a, c, d, col, m); }
  tri(a, b, c, col, m) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (l < 1e-9) return; nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c]) { this.i.push(this.i.length); this.v.push(...p, nx, ny, nz, ...col, m); }
  }
  /** A triangle with its own vertex normals, for round things. */
  smooth(p, n, col, m) { for (let k = 0; k < 3; k++) { this.i.push(this.i.length); this.v.push(...p[k], ...n[k], ...col, m); } }
  /** A tapering round limb through [x, y, z, radius] points, bottom to top. */
  tube(path, seg, col, m) {
    const ring = ([x, y, z, r], j) => { const a = j / seg * TAU, c = Math.cos(a), s = Math.sin(a); return [[x + c * r, y, z + s * r], [c, 0, s]]; };
    for (let k = 0; k + 1 < path.length; k++) for (let j = 0; j < seg; j++) { const [a, b, c, d] = [ring(path[k], j), ring(path[k + 1], j), ring(path[k + 1], j + 1), ring(path[k], j + 1)]; this.smooth([a[0], b[0], c[0]], [a[1], b[1], c[1]], col, m); this.smooth([a[0], c[0], d[0]], [a[1], c[1], d[1]], col, m); }
    return this;
  }
  /** A smooth surface through rows of points. Normals are averaged across neighbours, so it shades as one curved skin.
      wrap joins each row's end to its start. */
  skin(rows, col, m, wrap = true) {
    const R = rows.length, C = rows[0].length, at = (i, j) => rows[clamp(i, 0, R - 1)][wrap ? (j + C) % C : clamp(j, 0, C - 1)];
    const N = rows.map((row, i) => row.map((_, j) => { const a = at(i + 1, j), b = at(i - 1, j), c = at(i, j + 1), d = at(i, j - 1), u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      const n = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]], l = Math.hypot(...n) || 1; return n.map(x => x / l); }));
    for (let i = 0; i + 1 < R; i++) for (let j = 0; j < (wrap ? C : C - 1); j++) {
      const k = (j + 1) % C, P = [rows[i][j], rows[i][k], rows[i + 1][k], rows[i + 1][j]], n = [N[i][j], N[i][k], N[i + 1][k], N[i + 1][j]];
      this.smooth([P[0], P[1], P[2]], [n[0], n[1], n[2]], col, m); this.smooth([P[0], P[2], P[3]], [n[0], n[2], n[3]], col, m);
    }
    return this;
  }
  /** A round-ended shape up the y axis through [y, radius x, radius z] rings, bottom to top. */
  round(prof, seg, col, m, ox = 0, oz = 0) { return this.skin(prof.map(([y, rx, rz = rx]) => Array.from({ length: seg }, (_, j) => { const a = -j / seg * TAU; return [ox + Math.cos(a) * rx, y, oz + Math.sin(a) * rz]; })), col, m); }
  /** Axis box; top may be inset (tx,tz) for tapered shapes. */
  box(x0, x1, y0, y1, z0, z1, col = C.white, m = 0, tx = 0, tz = 0) {
    const a = [x0, y0, z0], b = [x1, y0, z0], c = [x1, y0, z1], d = [x0, y0, z1], e = [x0 + tx, y1, z0 + tz], f = [x1 - tx, y1, z0 + tz], g = [x1 - tx, y1, z1 - tz], h = [x0 + tx, y1, z1 - tz];
    this.quad(e, h, g, f, col, m); this.quad(a, e, f, b, col, m); this.quad(c, g, h, d, col, m); this.quad(b, f, g, c, col, m); this.quad(d, h, e, a, col, m); this.quad(a, b, c, d, col, m);
    return this;
  }
  /** Loft along z through sections [z, yBottom, yTop, halfWidthBottom, halfWidthTop], front (most negative z) first. */
  loft(secs, col = C.white, m = MAT.paint, caps = true) {
    const ring = s => [[-s[3], s[1], s[0]], [-s[3], s[1] + (s[2] - s[1]) * 0.55, s[0]], [-s[4], s[2], s[0]], [s[4], s[2], s[0]], [s[3], s[1] + (s[2] - s[1]) * 0.55, s[0]], [s[3], s[1], s[0]]];
    for (let k = 0; k + 1 < secs.length; k++) { const A = ring(secs[k]), B = ring(secs[k + 1]); for (let j = 0; j < 6; j++) { const n = (j + 1) % 6; this.quad(A[j], B[j], B[n], A[n], col, m); } }
    if (caps) { const A = ring(secs[0]), B = ring(secs.at(-1)); for (let j = 1; j < 5; j++) { this.tri(A[0], A[j], A[j + 1], col, m); this.tri(B[0], B[j + 1], B[j], col, m); } }
    return this;
  }
  /** Lathe around y from profile [[r, y], ...] bottom to top. */
  lathe(prof, seg, col = C.white, m = 0, ox = 0, oz = 0) {
    for (let k = 0; k + 1 < prof.length; k++) for (let j = 0; j < seg; j++) {
      const p = (q, a) => [ox + Math.cos(a / seg * TAU) * q[0], q[1], oz + Math.sin(a / seg * TAU) * q[0]];
      this.quad(p(prof[k], j), p(prof[k + 1], j), p(prof[k + 1], j + 1), p(prof[k], j + 1), col, m);
    }
    return this;
  }
  /** A tyre with rounded shoulders and a spoked rim: radius 1, width 1 along x. */
  wheel(seg = 20) {
    const p = (x, r, j) => [x, Math.cos(j / seg * TAU) * r, Math.sin(j / seg * TAU) * r];
    this.skin([[-0.4, 0.62], [-0.5, 0.74], [-0.47, 0.93], [-0.33, 1], [0.33, 1], [0.47, 0.93], [0.5, 0.74], [0.4, 0.62]].map(([x, r]) => Array.from({ length: seg }, (_, j) => p(x, r, j))), C.black, 0);
    for (const k of [-1, 1]) for (let j = 0; j < seg; j++) {
      const ring = (x0, r0, x1, r1, col) => { const q = [p(x0 * k, r0, j), p(x1 * k, r1, j), p(x1 * k, r1, j + 1), p(x0 * k, r0, j + 1)]; if (k < 0) q.reverse(); this.quad(...q, col, 0); };
      const spoke = j % 4 < 2;
      ring(0.4, 0.62, 0.5, 0.58, C.chrome); ring(0.5, 0.58, 0.44, 0.5, C.grey);
      ring(0.44, 0.5, spoke ? 0.46 : 0.3, 0.16, spoke ? C.chrome : C.dark); ring(spoke ? 0.46 : 0.3, 0.16, 0.5, 0, C.grey);
    }
    return this;
  }
  blob(cx, cy, cz, rx, ry, col, m, seg = 7) { const N = 4, pr = []; for (let k = 0; k <= N; k++) { const a = -Math.PI / 2 + Math.PI * k / N; pr.push([Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return this.lathe(pr, seg, col, m, cx, cz); }
  /** Flat polygon given as [right, up] pairs on a sign face, turned to face outwards whatever its winding. */
  poly(p, f, col, m = 0) { const q = p.map(f), area = p.reduce((s, a, i) => { const c = p[(i + 1) % p.length]; return s + a[0] * c[1] - c[0] * a[1]; }, 0); if (area < 0) q.reverse(); for (let i = 1; i + 1 < q.length; i++) this.tri(q[0], q[i], q[i + 1], col, m); return this; }
  /** Sign lettering: each stroke is one quad. h is the letter height, centred on (u, v). */
  text(str, f, u, v, h, col, m = 0) {
    const k = h / 6, step = 5.6 * k, x0 = u - (str.length * step - 1.6 * k) / 2, w = 0.55 * k;
    [...str].forEach((c, n) => { for (const line of GLYPH[c] || []) for (let i = 0; i + 3 < line.length; i += 2) {
      const [a, b, c1, d] = line.slice(i, i + 4), l = Math.hypot(c1 - a, d - b), dx = (c1 - a) / l * w, dy = (d - b) / l * w, X = x0 + n * step, P = (p, q, s, t) => [X + p * k + s, v + (q - 3) * k + t];
      this.poly([P(a, b, -dx - dy, -dy + dx), P(a, b, -dx + dy, -dy - dx), P(c1, d, dx + dy, dy - dx), P(c1, d, dx - dy, dy + dx)], f, col, m); } });
    return this;
  }
  done() { return { v: new Float32Array(this.v), i: new Uint32Array(this.i) }; }
}

/** Vehicle body dimensions and handling live together so a new car is one entry. Speeds in m/s. */
export const CARS = {
  sedan:   { len: 4.6, wid: 1.86, h: 1.45, mass: 1.4, top: 40, acc: 9, grip: 7.5, hp: 100, seats: 'Marlowe', cost: 0, build: car({ hood: 1.25, trunk: 0.95, belt: 0.95 }) },
  hatch:   { len: 3.9, wid: 1.76, h: 1.5, mass: 1.1, top: 36, acc: 8.5, grip: 8.2, hp: 85, seats: 'Pixel', build: car({ hood: 0.95, trunk: 0.15, belt: 0.95 }) },
  sports:  { len: 4.4, wid: 1.95, h: 1.18, mass: 1.3, top: 56, acc: 15, grip: 9.5, hp: 95, seats: 'Vista GT', build: car({ hood: 1.35, trunk: 0.7, belt: 0.78, low: true, spoiler: true }) },
  muscle:  { len: 4.8, wid: 1.95, h: 1.32, mass: 1.6, top: 50, acc: 13.5, grip: 6.4, hp: 120, seats: 'Filbert 390', build: car({ hood: 1.65, trunk: 0.8, belt: 0.88, stripe: true }) },
  suv:     { len: 4.8, wid: 2.0, h: 1.85, mass: 2.1, top: 38, acc: 8, grip: 6.8, hp: 140, seats: 'Headlander', build: car({ hood: 1.15, trunk: 0.1, belt: 1.12, high: true }) },
  taxi:    { len: 4.7, wid: 1.88, h: 1.5, mass: 1.5, top: 42, acc: 9.5, grip: 7.6, hp: 110, seats: 'Yellow Cab', color: [0.95, 0.68, 0.1], build: car({ hood: 1.25, trunk: 0.95, belt: 0.95, sign: true }) },
  police:  { len: 4.8, wid: 1.92, h: 1.5, mass: 1.7, top: 52, acc: 13, grip: 8.4, hp: 150, seats: 'SFPD Interceptor', color: [0.93, 0.94, 0.96], build: car({ hood: 1.3, trunk: 0.95, belt: 0.96, police: true }) },
  robo:    { len: 4.4, wid: 1.9, h: 1.62, mass: 1.6, top: 34, acc: 8, grip: 8, hp: 90, seats: 'Ghostwheel', color: [0.95, 0.96, 0.98], build: car({ hood: 0.85, trunk: 0.1, belt: 1, lidar: true }) },
  van:     { len: 5.4, wid: 2.05, h: 2.35, mass: 2.4, top: 34, acc: 6.5, grip: 6.2, hp: 150, seats: 'Mission Van', build: van() },
  bus:     { len: 11, wid: 2.55, h: 3.05, mass: 8, top: 26, acc: 4, grip: 6, hp: 320, seats: 'Muni bus', color: [0.8, 0.81, 0.83], build: bus() },
  cable:   { len: 7.6, wid: 2.3, h: 3.1, mass: 6, top: 18, acc: 4, grip: 9, hp: 300, seats: 'Cable Car', color: [0.5, 0.1, 0.12], build: cableCar() },
};

function car(o) {
  return s => {
    const b = new Builder(), L = s.len / 2, W = s.wid / 2, lift = o.high ? 0.42 : o.low ? 0.2 : 0.28, y = o.belt, H = s.h;
    const nose = y - (o.low ? 0.24 : 0.16), wr = o.high ? 0.4 : 0.34, fz = -L + 0.85, rz = L - 0.85;
    // Lower body: cross sections every few centimetres, lifted over each wheel to make real arches.
    const along = pts => z => { let i = 1; while (i < pts.length - 1 && z > pts[i][0]) i++; const [z0, v0] = pts[i - 1], [z1, v1] = pts[i]; return lerp(v0, v1, clamp((z - z0) / (z1 - z0 || 1), 0, 1)); };
    const top = along([[-L, nose - 0.16], [-L + 0.1, nose - 0.04], [-L + 0.35, nose + 0.04], [-L + o.hood, y], [L - Math.max(o.trunk, 0.3), y + 0.03], [L - 0.14, y - 0.02], [L, y - 0.16]]);
    const wide = along([[-L, W * 0.74], [-L + 0.12, W * 0.88], [-L + 0.5, W * 0.99], [-L + 1.2, W], [L - 0.9, W], [L - 0.3, W * 0.96], [L, W * 0.82]]);
    const low = along([[-L, lift + 0.13], [-L + 0.22, lift], [L - 0.22, lift], [L, lift + 0.13]]);
    const R = wr + 0.075, arch = z => { let v = low(z); for (const w of [fz, rz]) if (Math.abs(z - w) < R) v = Math.max(v, wr + Math.sqrt(R * R - (z - w) ** 2)); return v; };
    const zs = [-L, -L + 0.04, -L + 0.12, -L + 0.22, -L + 0.4, -L + o.hood, L - Math.max(o.trunk, 0.3), L - 0.3, L - 0.14, L - 0.04, L, 0];
    for (const w of [fz, rz]) for (let k = 0; k <= 10; k++) zs.push(w + Math.cos(k / 10 * Math.PI) * R);
    zs.sort((p, q) => p - q);
    const section = z => { const t = top(z), w = wide(z), bt = Math.min(arch(z), t - 0.12), u = f => bt + (t - bt) * f;
      const half = [[w * 0.5, bt], [w * 0.95, bt], [w * 0.99, u(0.18)], [w, u(0.55)], [w * 0.975, u(0.84)], [w * 0.9, t - 0.012], [w * 0.55, t + 0.022]];
      return [[0, bt, z], ...half.map(([x, v]) => [x, v, z]), [0, t + 0.035, z], ...half.reverse().map(([x, v]) => [-x, v, z])]; };
    const rows = zs.map(section);
    b.skin(rows, C.white, MAT.paint);
    for (const [row, z, dir] of [[rows[0], -L, -1], [rows.at(-1), L, 1]]) { const c = [0, (low(z) + top(z)) / 2, z + dir * 0.015]; row.forEach((p, j) => { const q = row[(j + 1) % row.length]; dir < 0 ? b.tri(c, q, p, C.white, MAT.paint) : b.tri(c, p, q, C.white, MAT.paint); }); }
    for (const z of [fz, rz]) b.box(-W + 0.3, W - 0.3, wr * 0.8, wr + R - 0.02, z - R, z + R, C.black, 0);       // wheel wells
    // Cabin: a rounded glasshouse, a painted roof over it and the pillars that hold it up.
    const f0 = -L + o.hood - 0.1, f1 = f0 + (o.low ? 1.0 : 0.66), r1 = L - o.trunk - (o.trunk > 0.5 ? 0.45 : 0.14), r0 = L - o.trunk + 0.04, w0 = W * 0.89, w1 = W * 0.7;
    const roof = along([[f0, y], [f1 - 0.2, H - 0.13], [f1 + 0.1, H - 0.035], [(f1 + r1) / 2, H - 0.015], [r1 - 0.1, H - 0.035], [r1 + 0.12, H - 0.13], [r0, y + 0.02]]);
    const cz = [f0, lerp(f0, f1, 0.35), lerp(f0, f1, 0.7), f1, f1 + 0.1, (f1 + r1) / 2, r1 - 0.1, r1, lerp(r1, r0, 0.35), lerp(r1, r0, 0.7), r0];
    const sideAt = t => lerp(w0, w1, clamp((t - y) / (H - y), 0, 1));
    const cabin = z => { const t = roof(z), w = sideAt(t), half = [[w0, y - 0.03], [lerp(w0, w, 0.5) * 1.008, (y + t) / 2], [w, t - 0.045], [w * 0.82, t]]; return [...half.map(([x, v]) => [x, v, z]), [0, t + 0.02, z], ...half.reverse().map(([x, v]) => [-x, v, z])]; };
    b.skin(cz.map(cabin), C.black, MAT.glass, false);
    b.skin(cz.filter(z => z >= f1 - 0.01 && z <= r1 + 0.01).map(z => cabin(z).slice(2, 7).map(([x, v, q]) => [x * 1.012, v + 0.012, q])), C.white, MAT.paint, false);
    const pillar = (z0, z1, r) => { for (const sx of [-1, 1]) b.tube([[sx * w0 * 1.004, y - 0.02, z0, r], [sx * lerp(w0, sideAt(roof(z1)), 0.5) * 1.012, (y + roof(z1)) / 2, lerp(z0, z1, 0.55), r], [sx * sideAt(roof(z1)) * 1.004, roof(z1) - 0.035, z1, r]], 6, C.white, MAT.paint); };
    pillar(f0, f1, 0.035); pillar((f1 + r1) / 2 - 0.02, (f1 + r1) / 2, 0.045); pillar(r0, r1, o.trunk > 0.5 ? 0.05 : 0.07);
    // Door gaps and handles.
    for (const sx of [-1, 1]) for (const z of [f0 + 0.28, (f1 + r1) / 2, r1 + 0.02]) { if (z > rz - R && z < rz + R) continue; const x = sx * (wide(z) + 0.004); b.box(x - 0.004, x + 0.004, low(z) + 0.14, top(z) - 0.09, z - 0.008, z + 0.008, C.dark, 0); if (z < r1) b.box(x - 0.012, x + 0.012, y - 0.13, y - 0.1, z + 0.14, z + 0.3, C.chrome, 0); }
    // trim: bumpers, lamps, plates, arches, mirrors, grille
    b.box(-W * 0.86, W * 0.86, lift, lift + 0.2, -L - 0.07, -L + 0.12, C.dark, 0); b.box(-W * 0.88, W * 0.88, lift, lift + 0.2, L - 0.12, L + 0.07, C.dark, 0);
    b.box(-W * 0.36, W * 0.36, lift + 0.22, nose - 0.14, -L - 0.02, -L + 0.05, C.black, 0);
    for (const sx of [-1, 1]) {
      const p = (a, c) => sx > 0 ? [a, c] : [-c, -a];
      b.box(...p(W * 0.42, W * 0.78), nose - 0.3, nose - 0.14, -L - 0.03, -L + 0.2, C.white, MAT.head); b.box(...p(W * 0.44, W * 0.84), y - 0.34, y - 0.18, L - 0.2, L + 0.02, C.white, MAT.tail);
      b.box(...p(W * 0.92, W * 1.1), y + 0.02, y + 0.15, f0 + 0.3, f0 + 0.44, C.white, MAT.paint);
      b.box(...p(W * 0.9, W * 1.01), lift - 0.04, lift + 0.08, fz + wr, rz - wr, C.dark, 0);
    }
    if (o.spoiler) { b.box(-W * 0.9, W * 0.9, y + 0.22, y + 0.27, L - 0.35, L - 0.02, C.white, MAT.paint); for (const x of [-0.6, 0.55]) b.box(x, x + 0.05, y - 0.05, y + 0.23, L - 0.24, L - 0.12, C.dark, 0); }
    if (o.stripe) for (const x of [-0.3, 0.1]) b.box(x, x + 0.2, H, H + 0.006, f1, r1, C.white, 0);
    if (o.sign) b.box(-0.32, 0.32, H, H + 0.2, (f1 + r1) / 2 - 0.12, (f1 + r1) / 2 + 0.12, [1, 0.9, 0.6], MAT.lamp);
    if (o.police) {
      b.box(-0.6, -0.02, H, H + 0.13, (f1 + r1) / 2 - 0.16, (f1 + r1) / 2 + 0.12, C.white, MAT.red); b.box(0.02, 0.6, H, H + 0.13, (f1 + r1) / 2 - 0.16, (f1 + r1) / 2 + 0.12, C.white, MAT.blue);
      for (const sx of [-1, 1]) b.box(sx > 0 ? W * 0.98 : -W * 1.015, sx > 0 ? W * 1.015 : -W * 0.98, lift + 0.12, y - 0.1, fz + wr + 0.08, rz - wr - 0.08, [0.07, 0.08, 0.12], 0);
    }
    if (o.lidar) { b.lathe([[0.3, H - 0.02], [0.3, H + 0.1], [0.2, H + 0.32], [0, H + 0.36]], 10, C.dark, 0); b.box(-0.34, 0.34, H + 0.02, H + 0.05, f1 - 0.02, f1 + 0.03, [0.3, 0.9, 1], MAT.lamp); }
    s.head = [-0.6, 0.6].map(k => [W * k, nose - 0.22, -L - 0.1]); s.tail = [-0.64, 0.64].map(k => [W * k, y - 0.26, L + 0.1]);
    s.wheels = [[-W + 0.13, wr, fz, 1], [W - 0.13, wr, fz, 1], [-W + 0.13, wr, rz, 0], [W - 0.13, wr, rz, 0]]; s.wr = wr;
    return b.done();
  };
}
function van() {
  return s => {
    const b = new Builder(), L = s.len / 2, W = s.wid / 2, H = s.h;
    b.loft([[-L, 0.42, 0.95, W * 0.9, W * 0.84], [-L + 0.7, 0.32, 1.2, W, W * 0.94], [-L + 1.5, 0.32, H, W, W * 0.86], [L - 0.05, 0.32, H, W, W * 0.88], [L, 0.4, H - 0.08, W * 0.97, W * 0.85]]);
    b.quad([-W * 0.85, 1.28, -L + 0.76], [-W * 0.78, H - 0.14, -L + 1.38], [W * 0.78, H - 0.14, -L + 1.38], [W * 0.85, 1.28, -L + 0.76], C.black, MAT.glass);
    for (const sx of [-1, 1]) { const x = sx * (W + 0.004), p = [[x, 1.3, -L + 1.35], [x * 0.95, 2, -L + 1.55], [x * 0.95, 2, -L + 2.4], [x, 1.3, -L + 2.4]]; if (sx > 0) p.reverse(); b.quad(p[3], p[2], p[1], p[0], C.black, MAT.glass);
      b.box(sx > 0 ? W * 0.5 : -W * 0.84, sx > 0 ? W * 0.84 : -W * 0.5, 0.72, 0.9, -L - 0.03, -L + 0.1, C.white, MAT.head); b.box(sx > 0 ? W * 0.72 : -W * 0.92, sx > 0 ? W * 0.92 : -W * 0.72, 0.8, 1.15, L - 0.1, L + 0.02, C.white, MAT.tail); }
    b.box(-W * 0.92, W * 0.92, 0.32, 0.55, -L - 0.08, -L + 0.1, C.dark, 0); b.box(-W * 0.92, W * 0.92, 0.32, 0.5, L - 0.1, L + 0.08, C.dark, 0); b.box(-0.02, 0.02, 0.55, H - 0.2, L, L + 0.012, C.dark, 0);
    s.head = [-0.67, 0.67].map(k => [W * k, 0.81, -L - 0.1]); s.tail = [-0.82, 0.82].map(k => [W * k, 0.975, L + 0.1]);
    s.wheels = [[-W + 0.14, 0.38, -L + 0.95, 1], [W - 0.14, 0.38, -L + 0.95, 1], [-W + 0.14, 0.38, L - 1, 0], [W - 0.14, 0.38, L - 1, 0]]; s.wr = 0.38; return b.done();
  };
}
function bus() {
  return s => {
    const b = new Builder(), L = s.len / 2, W = s.wid / 2, H = s.h;
    b.box(-W, W, 0.35, 1.25, -L, L, C.white, MAT.paint); b.box(-W * 0.985, W * 0.985, 1.25, 2.4, -L + 0.03, L - 0.03, C.black, MAT.glass); b.box(-W, W, 2.4, H, -L, L, C.white, MAT.paint, 0.12, 0.12);
    // Muni's red: across the front, along the roof, and sweeping up each side to the tail.
    const red = [0.74, 0.09, 0.12];
    b.box(-W - 0.006, W + 0.006, 0.35, 1.25, -L - 0.012, -L + 0.5, red, 0); b.box(-W - 0.006, W + 0.006, 2.4, 2.46, -L - 0.012, L + 0.012, red, 0); b.box(-W + 0.1, W - 0.1, H - 0.01, H + 0.03, -L + 0.14, L - 0.14, red, 0);
    b.box(-W - 0.006, W + 0.006, 0.35, 2.4, L - 0.4, L + 0.012, red, 0);
    for (const sx of [-1, 1]) { const x = sx * (W + 0.008), sweep = [[-L + 0.5, 0.35, 0.62], [-1.5, 0.35, 0.55], [1.2, 0.48, 0.78], [3.2, 0.72, 1.12], [L - 0.4, 1.0, 1.25]];
      for (let i = 0; i + 1 < sweep.length; i++) { const [z0, a0, b0] = sweep[i], [z1, a1, b1] = sweep[i + 1], q = [[x, a0, z0], [x, b0, z0], [x, b1, z1], [x, a1, z1]]; if (sx < 0) q.reverse(); b.quad(...q, red, 0); } }
    for (let z = -L + 1.6; z < L; z += 1.6) for (const sx of [-1, 1]) b.box(sx > 0 ? W * 0.97 : -W, sx > 0 ? W : -W * 0.97, 1.25, 2.4, z - 0.07, z + 0.07, C.white, MAT.paint);
    // Blank destination signs; muni.js writes the route on them.
    b.box(-0.8, 0.8, 2.45, 2.75, -L - 0.06, -L + 0.15, C.black, 0); b.box(-0.5, 0.5, 2.45, 2.75, L - 0.15, L + 0.06, C.black, 0);
    for (const sx of [-1, 1]) { b.box(sx > 0 ? 0.75 : -1.1, sx > 0 ? 1.1 : -0.75, 0.65, 0.85, -L - 0.04, -L, C.white, MAT.head); b.box(sx > 0 ? 0.9 : -1.15, sx > 0 ? 1.15 : -0.9, 0.7, 1.05, L, L + 0.04, C.white, MAT.tail); }
    s.head = [-0.925, 0.925].map(x => [x, 0.75, -L - 0.1]); s.tail = [-1.025, 1.025].map(x => [x, 0.875, L + 0.1]);
    s.wheels = [[-W + 0.16, 0.48, -L + 2.3, 1], [W - 0.16, 0.48, -L + 2.3, 1], [-W + 0.16, 0.48, L - 2.8, 0], [W - 0.16, 0.48, L - 2.8, 0]]; s.wr = 0.48; return b.done();
  };
}
function cableCar() {
  return s => {
    const b = new Builder(), L = s.len / 2, W = s.wid / 2, cream = [0.93, 0.83, 0.6];
    b.box(-W, W, 0.4, 0.62, -L, L, C.wood, 0); b.box(-W * 0.8, W * 0.8, 0.62, 1.35, -L + 0.2, L - 0.4, C.white, MAT.paint); b.box(-W * 0.82, W * 0.82, 1.35, 1.45, -L + 0.18, L - 0.38, cream, 0);
    b.box(-W * 0.78, W * 0.78, 1.45, 2.35, 0.3, L - 0.5, C.black, MAT.glass);
    for (let z = -L + 0.3; z < L; z += 0.98) for (const sx of [-1, 1]) b.box(sx * W * 0.8 - 0.05, sx * W * 0.8 + 0.05, 1.4, 2.55, z - 0.05, z + 0.05, cream, 0);
    b.box(-W * 1.02, W * 1.02, 2.5, 2.68, -L - 0.1, L + 0.1, cream, 0); b.box(-W * 0.6, W * 0.6, 2.68, 2.95, -L + 0.4, L - 0.4, C.white, MAT.paint); b.box(-W * 0.68, W * 0.68, 2.95, 3.05, -L + 0.2, L - 0.2, C.grey, 0);
    b.box(-0.14, 0.14, 1, 1.28, -L + 0.12, -L + 0.22, C.white, MAT.head); b.box(-0.6, 0.6, 2.3, 2.5, -L - 0.03, -L + 0.05, [1, 0.8, 0.4], MAT.lamp); b.box(0.5, 0.7, 0.8, 1, L - 0.4, L - 0.36, C.white, MAT.tail);
    for (const sx of [-1, 1]) b.box(sx * W - 0.14, sx * W + 0.14, 0.32, 0.4, -L + 0.4, 0, C.wood, 0);
    s.head = [[0, 1.14, -L + 0.06]]; s.tail = [[0.6, 0.9, L - 0.3]];
    s.wheels = [[-0.55, 0.3, -L + 1.6, 0], [0.55, 0.3, -L + 1.6, 0], [-0.55, 0.3, L - 1.6, 0], [0.55, 0.3, L - 1.6, 0]]; s.wr = 0.3; return b.done();
  };
}

/** Build all meshes: name -> {v, i}. */
export function buildMeshes() {
  const m = {}, B = f => { const b = new Builder(); f(b); return b.done(); };
  for (const [k, s] of Object.entries(CARS)) m[k] = s.build(s);
  m.wheel = B(b => b.wheel());
  for (const ch of Object.keys(GLYPH)) m['glyph' + ch] = B(b => b.text(ch, face(-1, 0, 0)(0), 0, 0, 0.38, C.white, MAT.tint));
  // People: every part fits a unit box, so people.js can size them. Each limb segment hangs from its own joint, with rounded ends that overlap at knees and elbows.
  const seg = rings => B(b => b.round(rings, 8, C.white, MAT.tint));
  m.limb = seg([[-0.98, 0], [-0.95, 0.28], [-0.75, 0.34], [-0.52, 0.4], [-0.47, 0.37], [-0.2, 0.47], [-0.05, 0.5], [0.02, 0.38], [0.04, 0]]);
  m.thigh = seg([[-1.08, 0], [-1.04, 0.26], [-0.9, 0.36], [-0.5, 0.43], [-0.15, 0.5], [0.02, 0.4], [0.06, 0]]);
  m.shin = seg([[-1, 0], [-0.97, 0.3], [-0.75, 0.36], [-0.35, 0.49], [-0.1, 0.45], [0.02, 0.38], [0.09, 0]]);
  m.uarm = seg([[-1.09, 0], [-1.04, 0.28], [-0.9, 0.37], [-0.45, 0.44], [-0.08, 0.5], [0.04, 0.38], [0.08, 0]]);
  m.farm = seg([[-1.02, 0], [-0.98, 0.28], [-0.7, 0.34], [-0.25, 0.45], [0, 0.42], [0.09, 0.25], [0.11, 0]]);
  // Shoe hangs from the ankle and hand from the wrist, both in metres of height.
  m.shoe = B(b => b.round([[-0.08, 0], [-0.07, 0.5, 0.75], [-0.026, 0.52, 0.78], [0.01, 0.36, 0.5], [0.028, 0]], 10, C.dark, 0, 0, -0.22));
  m.hand = seg([[-0.121, 0], [-0.104, 0.24, 0.34], [-0.052, 0.34, 0.44], [-0.011, 0.25, 0.3], [0.006, 0]]);
  m.pelvis = seg([[0, 0], [0.08, 0.24, 0.3], [0.35, 0.45, 0.48], [0.7, 0.48, 0.48], [1, 0.4, 0.42], [1.03, 0]]);
  m.dot = seg([[-0.5, 0], [-0.35, 0.36], [0, 0.5], [0.35, 0.36], [0.5, 0]]);       // eyes, brows, nose, mouth
  m.torso = B(b => b.round([[0, 0], [0.03, 0.4, 0.46], [0.22, 0.38, 0.42], [0.45, 0.43, 0.47], [0.68, 0.53, 0.52], [0.85, 0.56, 0.46], [0.94, 0.46, 0.36], [0.99, 0.2, 0.24], [1.01, 0]], 12, C.white, MAT.tint));
  m.head = B(b => b.round([[0, 0], [0.06, 0.26, 0.28], [0.2, 0.42, 0.44], [0.42, 0.5, 0.5], [0.64, 0.49, 0.5], [0.8, 0.38, 0.4], [0.89, 0.2, 0.22], [0.92, 0]], 12, C.white, MAT.tint));
  // Unit primitives for landmarks: footprint 1x1 (or diameter 1), height 0..1.
  m.cube = B(b => b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, C.white, MAT.tint));
  m.cyl = B(b => b.lathe([[0.5, 0], [0.5, 1], [0, 1]], 18, C.white, MAT.tint));
  m.cone = B(b => b.lathe([[0.5, 0], [0, 1]], 14, C.white, MAT.tint));
  m.dome = B(b => b.lathe([0, 1, 2, 3, 4, 5].map(k => [Math.cos(k / 5 * Math.PI / 2) * 0.5, Math.sin(k / 5 * Math.PI / 2)]), 18, C.white, MAT.tint));
  m.pyr = B(b => b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, C.white, MAT.tint, 0.485, 0.485));
  m.taper = B(b => b.lathe([[0.5, 0], [0.5, 0.35], [0.46, 0.7], [0.36, 0.93], [0.3, 1], [0, 1]], 20, C.white, MAT.tint));
  for (let k = 0; k < TREES.length; k++) { m['tree' + k] = B(b => treeMesh(b, k, true, MAT.leaf)); m['treeFar' + k] = B(b => treeMesh(b, k, false, MAT.leaf)); }
  m.lamp = B(b => { b.lathe([[0.13, 0], [0.09, 0.7], [0.055, 5.6]], 5, [0.2, 0.24, 0.24], 0); b.box(-0.04, 0.04, 5.5, 5.58, -1.5, 0.05, [0.2, 0.24, 0.24], 0); b.box(-0.12, 0.12, 5.4, 5.5, -1.75, -1.2, C.white, MAT.lamp); });
  m.signal = B(b => { b.lathe([[0.09, 0], [0.07, 3.6]], 5, C.dark, 0); b.box(-0.17, 0.17, 2.7, 3.6, -0.17, 0.17, C.black, 0); });
  m.stop = B(b => { const Y = 2.45, front = face(-1, Y, -0.07), back = face(1, Y, -0.045), oct = r => Array.from({ length: 8 }, (_, k) => [Math.sin((k + 0.5) / 8 * TAU) * r, Math.cos((k + 0.5) / 8 * TAU) * r]);
    b.lathe([[0.04, 0], [0.04, 2.85]], 5, C.grey, 0); b.poly(oct(0.5), back(0), C.grey); b.poly(oct(0.5), front(0), C.white); b.poly(oct(0.46), front(0.008), [0.72, 0.04, 0.05]); b.text('STOP', front(0.016), 0, 0, 0.22, C.white); });
  // Local +x is the way traffic flows; both sides of the plate point there.
  m.oneway = B(b => { b.lathe([[0.04, 0], [0.04, 2.95]], 5, C.grey, 0); b.box(-0.62, 0.62, 2.5, 2.9, -0.02, 0.02, C.black, 0, 0, 0);
    for (const k of [-1, 1]) { const f = face(k, 2.7, 0.045 * k), a = k, P = [[-0.57, -0.1], [0.27, -0.1], [0.27, -0.17], [0.57, 0], [0.27, 0.17], [0.27, 0.1], [-0.57, 0.1]].map(([u, v]) => [u * a, v]);
      b.poly([[-0.62, -0.2], [0.62, -0.2], [0.62, 0.2], [-0.62, 0.2]], f(0), C.black); b.poly([P[0], P[1], P[5], P[6]], f(0.006), C.white); b.poly([P[2], P[3], P[4]], f(0.006), C.white); b.text('ONE WAY', f(0.012), -0.1 * a, 0, 0.125, C.black); } });
  // Street furniture. A mesh's -z side faces the road.
  const post = [0.2, 0.22, 0.23], muniRed = [0.74, 0.09, 0.12];
  m.busstop = B(b => { b.lathe([[0.045, 0], [0.045, 2.5]], 6, post, 0); b.lathe([[0.062, 1.1], [0.062, 1.75]], 6, [0.93, 0.76, 0.12], 0); b.box(-0.34, 0.34, 2.4, 3.2, -0.03, 0.03, [0.93, 0.93, 0.9], 0);
    for (const k of [-1, 1]) { const f = face(k, 2.8, 0.036 * k); b.poly([[-0.34, 0.13], [0.34, 0.13], [0.34, 0.4], [-0.34, 0.4]], f(0), muniRed); b.text('MUNI', f(0.006), 0, 0.265, 0.17, C.white); } });
  m.shelter = B(b => { for (const x of [-1.55, 1.55]) b.box(x - 0.05, x + 0.05, -0.6, 2.5, 0.45, 0.55, post, 0); b.box(-1.5, 1.5, 0.45, 2.15, 0.49, 0.52, C.black, MAT.glass); b.box(-1.5, 1.5, 0.45, 0.55, 0.47, 0.55, post, 0); b.box(-1.5, 1.5, 2.15, 2.22, 0.47, 0.55, post, 0);
    b.box(-1.25, 1.25, 0.5, 0.58, 0.12, 0.44, C.wood, 0); for (const x of [-1.1, 1.1]) b.box(x - 0.04, x + 0.04, -0.6, 0.5, 0.2, 0.36, post, 0);
    // The wave in the roof.
    for (let i = 0; i < 12; i++) { const y = k => 2.52 + Math.sin(k / 12 * TAU * 1.5) * 0.13, x = k => -1.7 + k * 3.4 / 12, a = [x(i), y(i), -0.7], q = [x(i + 1), y(i + 1), -0.7], c = [x(i + 1), y(i + 1), 0.65], d = [x(i), y(i), 0.65];
      b.quad(a, d, c, q, muniRed, 0); b.quad(a, q, c, d, muniRed, 0); b.quad(a, q, [q[0], q[1] - 0.08, q[2]], [a[0], a[1] - 0.08, a[2]], muniRed, 0); } });
  // The head takes the cap colour.
  m.meter = B(b => { b.lathe([[0.04, 0], [0.04, 0.95]], 6, post, 0); b.round([[0.92, 0], [0.95, 0.11, 0.08], [1.18, 0.13, 0.09], [1.29, 0.09, 0.07], [1.32, 0]], 8, C.white, MAT.tint); b.box(-0.07, 0.07, 1.06, 1.18, -0.096, -0.08, C.black, MAT.glass); });
  // A deck built out over the parking lane, level with the pavement.
  m.parklet = B(b => { const wood = [0.52, 0.36, 0.22], green = [0.2, 0.42, 0.18];
    b.box(-2.5, 2.5, 0, 0.17, -0.95, 0.95, wood, 0);
    for (const [x0, x1] of [[-2.5, -2.1], [2.1, 2.5]]) { b.box(x0, x1, 0.17, 0.7, -0.95, 0.95, wood, 0); b.box(x0 + 0.04, x1 - 0.04, 0.7, 0.92, -0.9, 0.9, green, 0); }
    b.box(-2.1, 2.1, 0.17, 0.55, -0.95, -0.72, wood, 0); b.box(-2.05, 2.05, 0.55, 0.72, -0.93, -0.75, green, 0); b.box(-2.1, 2.1, 0.95, 1.0, -0.86, -0.82, post, 0);
    for (let x = -2.1; x <= 2.11; x += 0.7) b.box(x - 0.02, x + 0.02, 0.55, 0.95, -0.86, -0.82, post, 0);
    for (const x of [-1, 1]) { b.lathe([[0.03, 0.17], [0.03, 0.9]], 5, post, 0, x, 0.1); b.lathe([[0.38, 0.9], [0.38, 0.95], [0, 0.95]], 10, [0.85, 0.85, 0.82], 0, x, 0.1);
      for (const k of [-0.62, 0.62]) { b.box(x + k - 0.18, x + k + 0.18, 0.55, 0.62, -0.08, 0.28, wood, 0); b.box(x + k + Math.sign(k) * 0.14, x + k + Math.sign(k) * 0.2, 0.62, 1.1, -0.08, 0.28, wood, 0); b.box(x + k - 0.03, x + k + 0.03, 0.17, 0.55, 0.07, 0.13, post, 0); } }
    b.lathe([[0.035, 0.17], [0.035, 2.4]], 5, post, 0, 0, 0.35); b.lathe([[1.15, 2.2], [0, 2.65]], 10, [0.86, 0.3, 0.22], 0, 0, 0.35); b.lathe([[0, 2.25], [1.15, 2.2]], 10, [0.7, 0.24, 0.18], 0, 0, 0.35); });
  for (const mph of [15, 20, 25, 30, 35, 40, 45]) m['limit' + mph] = B(b => { const f = face(-1, 2.35, -0.05);
    b.lathe([[0.04, 0], [0.04, 2.7]], 5, C.grey, 0); b.box(-0.36, 0.36, 1.86, 2.84, -0.03, 0.01, C.grey, 0); b.poly([[-0.36, -0.49], [0.36, -0.49], [0.36, 0.49], [-0.36, 0.49]], f(0), C.white);
    b.text('SPEED', f(0.008), 0, 0.33, 0.14, C.black); b.text('LIMIT', f(0.008), 0, 0.14, 0.14, C.black); b.text(String(mph), f(0.008), 0, -0.22, 0.38, C.black); });
  m.gun = B(b => { b.box(-0.02, 0.02, 0, 0.07, -0.24, 0.02, C.dark, 0); b.box(-0.02, 0.02, -0.1, 0.02, -0.03, 0.03, C.black, 0); });
  m.crate = B(b => { b.box(-0.35, 0.35, 0, 0.5, -0.25, 0.25, C.white, MAT.tint); b.box(-0.37, 0.37, 0.2, 0.3, -0.27, 0.27, C.white, 0); });
  m.boat = B(b => { b.loft([[-9, 0.4, 2, 0.2, 0.6], [-4, -0.4, 1.7, 2, 2.6], [8, -0.4, 1.6, 2.2, 2.6]], C.white, MAT.tint); b.box(-1.6, 1.6, 1.6, 4, -2, 5, [0.9, 0.9, 0.9], 0, 0.2, 0.3); });
  return m;
}
