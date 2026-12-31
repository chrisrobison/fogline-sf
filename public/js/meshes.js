// Models are built here from boxes, lofts and lathes. Most cars are then swapped for modelled ones (carmodels.js).
import { TAU } from './math.js';

/** Material ids, matched in shaders.js modelFS. */
export const MAT = { plain: 0, paint: 1, glass: 2, head: 3, tail: 4, red: 5, blue: 6, leaf: 7, lamp: 8, tint: 10 };
const C = { black: [0.07, 0.07, 0.08], dark: [0.16, 0.17, 0.18], grey: [0.5, 0.51, 0.53], chrome: [0.78, 0.79, 0.8], white: [1, 1, 1], wood: [0.45, 0.27, 0.14] };

/** Strokes for the few letters the city's signs need, on a grid 4 wide and 6 high. */
const GLYPH = { S: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3, 3, 3, 4, 2, 4, 1, 3, 0, 1, 0, 0, 1]], T: [[0, 6, 4, 6], [2, 6, 2, 0]], O: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0]], P: [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3]], N: [[0, 0, 0, 6, 4, 0, 4, 6]], E: [[4, 0, 0, 0, 0, 6, 4, 6], [0, 3, 3, 3]], W: [[0, 6, 1, 0, 2, 4, 3, 0, 4, 6]], A: [[0, 0, 2, 6, 4, 0], [0.8, 2, 3.2, 2]], Y: [[0, 6, 2, 3, 4, 6], [2, 3, 2, 0]] };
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
  /** Cylinder along x, for wheels. */
  axle(x0, x1, r, seg, col, hub) {
    const p = (x, a, q = r) => [x, Math.cos(a / seg * TAU) * q, Math.sin(a / seg * TAU) * q];
    for (let j = 0; j < seg; j++) {
      this.quad(p(x0, j), p(x0, j + 1), p(x1, j + 1), p(x1, j), col, 0);
      for (const [x, f] of [[x0, 0], [x1, 1]]) { const a = [x, 0, 0], b = p(x, j), c = p(x, j + 1); f ? this.tri(a, b, c, col, 0) : this.tri(a, c, b, col, 0);
        const e = x + (f ? 0.012 : -0.012), h = [e, 0, 0], u = p(e, j, r * 0.6), w = p(e, j + 1, r * 0.6); f ? this.tri(h, u, w, j % 2 ? hub : C.dark, 0) : this.tri(h, w, u, j % 2 ? hub : C.dark, 0); }
    }
    return this;
  }
  blob(cx, cy, cz, rx, ry, col, m, seg = 7) { const N = 4, pr = []; for (let k = 0; k <= N; k++) { const a = -Math.PI / 2 + Math.PI * k / N; pr.push([Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return this.lathe(pr, seg, col, m, cx, cz); }
  /** Flat polygon given as [right, up] pairs on a sign face, turned to face outwards whatever its winding. */
  poly(p, f, col) { const q = p.map(f), area = p.reduce((s, a, i) => { const c = p[(i + 1) % p.length]; return s + a[0] * c[1] - c[0] * a[1]; }, 0); if (area < 0) q.reverse(); for (let i = 1; i + 1 < q.length; i++) this.tri(q[0], q[i], q[i + 1], col, 0); return this; }
  /** Sign lettering: each stroke is one quad. h is the letter height, centred on (u, v). */
  text(str, f, u, v, h, col) {
    const k = h / 6, step = 5.6 * k, x0 = u - (str.length * step - 1.6 * k) / 2, w = 0.55 * k;
    [...str].forEach((c, n) => { for (const line of GLYPH[c] || []) for (let i = 0; i + 3 < line.length; i += 2) {
      const [a, b, c1, d] = line.slice(i, i + 4), l = Math.hypot(c1 - a, d - b), dx = (c1 - a) / l * w, dy = (d - b) / l * w, X = x0 + n * step, P = (p, q, s, t) => [X + p * k + s, v + (q - 3) * k + t];
      this.poly([P(a, b, -dx - dy, -dy + dx), P(a, b, -dx + dy, -dy - dx), P(c1, d, dx + dy, dy - dx), P(c1, d, dx - dy, dy + dx)], f, col); } });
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
  bus:     { len: 11, wid: 2.55, h: 3.05, mass: 8, top: 26, acc: 4, grip: 6, hp: 320, seats: 'Muni bus', color: [0.72, 0.16, 0.18], build: bus() },
  cable:   { len: 7.6, wid: 2.3, h: 3.1, mass: 6, top: 18, acc: 4, grip: 9, hp: 300, seats: 'Cable Car', color: [0.5, 0.1, 0.12], build: cableCar() },
};

function car(o) {
  return s => {
    const b = new Builder(), L = s.len / 2, W = s.wid / 2, lift = o.high ? 0.42 : o.low ? 0.2 : 0.28, y = o.belt, H = s.h;
    const nose = y - (o.low ? 0.24 : 0.16), wr = o.high ? 0.4 : 0.34, fz = -L + 0.85, rz = L - 0.85;
    // lower body, front to back
    b.loft([[-L, lift + 0.12, nose - 0.12, W * 0.82, W * 0.74], [-L + 0.18, lift, nose, W * 0.95, W * 0.86], [-L + o.hood, lift - 0.04, y, W, W * 0.9], [L - Math.max(o.trunk, 0.3), lift - 0.04, y + 0.03, W, W * 0.9], [L - 0.12, lift, y - 0.02, W * 0.96, W * 0.86], [L, lift + 0.12, y - 0.16, W * 0.86, W * 0.78]], C.white, MAT.paint);
    // cabin: glass wedge with painted roof
    const f0 = -L + o.hood - 0.08, f1 = f0 + (o.low ? 0.95 : 0.62), r1 = L - o.trunk - (o.trunk > 0.5 ? 0.45 : 0.12), r0 = L - o.trunk + 0.02, w0 = W * 0.88, w1 = W * 0.7;
    const top = H - 0.05, A = [[-w0, y, f0], [w0, y, f0], [w0, y, r0], [-w0, y, r0]], B = [[-w1, top, f1], [w1, top, f1], [w1, top, r1], [-w1, top, r1]];
    for (let k = 0; k < 4; k++) { const n = (k + 1) % 4; b.quad(A[k], B[k], B[n], A[n], C.black, MAT.glass); }
    b.box(-w1 - 0.02, w1 + 0.02, top - 0.02, H, f1 - 0.04, r1 + 0.04, C.white, MAT.paint, 0.06, 0.08);
    for (const sx of [-1, 1]) for (const z of [(f1 + r1) / 2 - 0.02]) b.quad([sx * w0 * 1.005, y, z - 0.07], [sx * w1 * 1.01, top, z - 0.05], [sx * w1 * 1.01, top, z + 0.05], [sx * w0 * 1.005, y, z + 0.07], C.white, MAT.paint), b.quad([sx * w0 * 1.005, y, z + 0.07], [sx * w1 * 1.01, top, z + 0.05], [sx * w1 * 1.01, top, z - 0.05], [sx * w0 * 1.005, y, z - 0.07], C.white, MAT.paint);
    // trim: bumpers, lamps, plates, arches, mirrors, grille
    b.box(-W * 0.86, W * 0.86, lift, lift + 0.2, -L - 0.07, -L + 0.12, C.dark, 0); b.box(-W * 0.88, W * 0.88, lift, lift + 0.2, L - 0.12, L + 0.07, C.dark, 0);
    b.box(-W * 0.36, W * 0.36, lift + 0.22, nose - 0.14, -L - 0.02, -L + 0.05, C.black, 0);
    for (const sx of [-1, 1]) {
      const p = (a, c) => sx > 0 ? [a, c] : [-c, -a];
      b.box(...p(W * 0.42, W * 0.78), nose - 0.3, nose - 0.14, -L - 0.03, -L + 0.2, C.white, MAT.head); b.box(...p(W * 0.44, W * 0.84), y - 0.34, y - 0.18, L - 0.2, L + 0.02, C.white, MAT.tail);
      b.box(...p(W * 0.92, W * 1.1), y + 0.02, y + 0.15, f0 + 0.3, f0 + 0.44, C.white, MAT.paint);
      for (const z of [fz, rz]) b.box(...p(W * 0.8, W * 1.012), lift - 0.05, wr * 2 + 0.05, z - wr - 0.06, z + wr + 0.06, C.black, 0, 0, 0.12);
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
    s.wheels = [[-W + 0.14, 0.38, -L + 0.95, 1], [W - 0.14, 0.38, -L + 0.95, 1], [-W + 0.14, 0.38, L - 1, 0], [W - 0.14, 0.38, L - 1, 0]]; s.wr = 0.38; return b.done();
  };
}
function bus() {
  return s => {
    const b = new Builder(), L = s.len / 2, W = s.wid / 2, H = s.h;
    b.box(-W, W, 0.35, 1.25, -L, L, C.white, MAT.paint); b.box(-W * 0.985, W * 0.985, 1.25, 2.4, -L + 0.03, L - 0.03, C.black, MAT.glass); b.box(-W, W, 2.4, H, -L, L, [1.25, 1.25, 1.25], MAT.paint, 0.12, 0.12);
    for (let z = -L + 1.6; z < L; z += 1.6) for (const sx of [-1, 1]) b.box(sx > 0 ? W * 0.97 : -W, sx > 0 ? W : -W * 0.97, 1.25, 2.4, z - 0.07, z + 0.07, C.white, MAT.paint);
    b.box(-0.8, 0.8, 2.45, 2.75, -L - 0.03, -L + 0.05, [1, 0.6, 0.2], MAT.lamp);
    for (const sx of [-1, 1]) { b.box(sx > 0 ? 0.75 : -1.1, sx > 0 ? 1.1 : -0.75, 0.65, 0.85, -L - 0.04, -L, C.white, MAT.head); b.box(sx > 0 ? 0.9 : -1.15, sx > 0 ? 1.15 : -0.9, 0.7, 1.05, L, L + 0.04, C.white, MAT.tail); }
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
    s.wheels = [[-0.55, 0.3, -L + 1.6, 0], [0.55, 0.3, -L + 1.6, 0], [-0.55, 0.3, L - 1.6, 0], [0.55, 0.3, L - 1.6, 0]]; s.wr = 0.3; return b.done();
  };
}

/** Build all meshes: name -> {v, i}. */
export function buildMeshes() {
  const m = {}, B = f => { const b = new Builder(); f(b); return b.done(); };
  for (const [k, s] of Object.entries(CARS)) m[k] = s.build(s);
  m.wheel = B(b => b.axle(-0.5, 0.5, 1, 12, C.black, C.chrome));
  m.limb = B(b => b.box(-0.5, 0.5, -1, 0, -0.5, 0.5, C.white, MAT.tint, 0.06, 0.06));         // hangs from its joint
  m.torso = B(b => b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, C.white, MAT.tint, -0.08, 0.02));
  m.head = B(b => { b.box(-0.5, 0.5, 0, 0.9, -0.5, 0.5, C.white, MAT.tint, 0.08, 0.06); });
  // Unit primitives for landmarks: footprint 1x1 (or diameter 1), height 0..1.
  m.cube = B(b => b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, C.white, MAT.tint));
  m.cyl = B(b => b.lathe([[0.5, 0], [0.5, 1], [0, 1]], 18, C.white, MAT.tint));
  m.cone = B(b => b.lathe([[0.5, 0], [0, 1]], 14, C.white, MAT.tint));
  m.dome = B(b => b.lathe([0, 1, 2, 3, 4, 5].map(k => [Math.cos(k / 5 * Math.PI / 2) * 0.5, Math.sin(k / 5 * Math.PI / 2)]), 18, C.white, MAT.tint));
  m.pyr = B(b => b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, C.white, MAT.tint, 0.485, 0.485));
  m.taper = B(b => b.lathe([[0.5, 0], [0.5, 0.35], [0.46, 0.7], [0.36, 0.93], [0.3, 1], [0, 1]], 20, C.white, MAT.tint));
  const bark = [0.33, 0.25, 0.19];
  m.tree0 = B(b => { b.lathe([[0.2, 0], [0.13, 2.4]], 5, bark, 0); b.blob(0, 4, 0, 1.9, 1.7, [0.32, 0.5, 0.24], MAT.leaf); b.blob(0.9, 3.4, 0.5, 1.2, 1.1, [0.26, 0.44, 0.2], MAT.leaf, 6); b.blob(-0.8, 3.6, -0.6, 1.2, 1.2, [0.36, 0.53, 0.25], MAT.leaf, 6); });
  m.tree1 = B(b => { b.lathe([[0.32, 0], [0.22, 1], [0.2, 8.4]], 6, [0.46, 0.38, 0.3], 0); b.blob(0, 8.4, 0, 0.5, 0.5, [0.4, 0.42, 0.2], MAT.leaf, 6);
    for (let k = 0; k < 11; k++) { const a = k / 11 * TAU, c = Math.cos(a), s = Math.sin(a), P = (r, y, w) => [[c * r - s * w, 8.5 + y, s * r + c * w], [c * r + s * w, 8.5 + y, s * r - c * w]], q = [P(0.1, 0.2, 0.1), P(1.2, 0.75, 0.36), P(2.2, 0.35, 0.3), P(2.9, -0.7, 0.05)];
      for (let j = 0; j < 3; j++) { const [A, D] = q[j], [E, F] = q[j + 1]; b.quad(A, D, F, E, [0.3, 0.47, 0.2], MAT.leaf); b.quad(E, F, D, A, [0.24, 0.4, 0.17], MAT.leaf); } } });
  m.tree2 = B(b => { b.lathe([[0.32, 0], [0.16, 4.5]], 5, bark, 0); for (const [x, y, z, r] of [[0, 6.3, 0, 2.3], [1.3, 5.1, 0.7, 1.7], [-1.4, 5.5, -0.5, 1.6], [0.2, 7.2, -0.4, 1.4]]) b.blob(x, y, z, r, r * 0.45, [0.16, 0.33, 0.2], MAT.leaf); });
  m.lamp = B(b => { b.lathe([[0.13, 0], [0.09, 0.7], [0.055, 5.6]], 5, [0.2, 0.24, 0.24], 0); b.box(-0.04, 0.04, 5.5, 5.58, -1.5, 0.05, [0.2, 0.24, 0.24], 0); b.box(-0.12, 0.12, 5.4, 5.5, -1.75, -1.2, C.white, MAT.lamp); });
  m.signal = B(b => { b.lathe([[0.09, 0], [0.07, 3.6]], 5, C.dark, 0); b.box(-0.17, 0.17, 2.7, 3.6, -0.17, 0.17, C.black, 0); });
  m.stop = B(b => { const Y = 2.45, front = face(-1, Y, -0.07), back = face(1, Y, -0.045), oct = r => Array.from({ length: 8 }, (_, k) => [Math.sin((k + 0.5) / 8 * TAU) * r, Math.cos((k + 0.5) / 8 * TAU) * r]);
    b.lathe([[0.04, 0], [0.04, 2.85]], 5, C.grey, 0); b.poly(oct(0.5), back(0), C.grey); b.poly(oct(0.5), front(0), C.white); b.poly(oct(0.46), front(0.008), [0.72, 0.04, 0.05]); b.text('STOP', front(0.016), 0, 0, 0.22, C.white); });
  // Local +x is the way traffic flows; both sides of the plate point there.
  m.oneway = B(b => { b.lathe([[0.04, 0], [0.04, 2.95]], 5, C.grey, 0); b.box(-0.62, 0.62, 2.5, 2.9, -0.02, 0.02, C.black, 0, 0, 0);
    for (const k of [-1, 1]) { const f = face(k, 2.7, 0.045 * k), a = k, P = [[-0.57, -0.1], [0.27, -0.1], [0.27, -0.17], [0.57, 0], [0.27, 0.17], [0.27, 0.1], [-0.57, 0.1]].map(([u, v]) => [u * a, v]);
      b.poly([[-0.62, -0.2], [0.62, -0.2], [0.62, 0.2], [-0.62, 0.2]], f(0), C.black); b.poly([P[0], P[1], P[5], P[6]], f(0.006), C.white); b.poly([P[2], P[3], P[4]], f(0.006), C.white); b.text('ONE WAY', f(0.012), -0.1 * a, 0, 0.125, C.black); } });
  m.gun = B(b => { b.box(-0.02, 0.02, 0, 0.07, -0.24, 0.02, C.dark, 0); b.box(-0.02, 0.02, -0.1, 0.02, -0.03, 0.03, C.black, 0); });
  m.crate = B(b => { b.box(-0.35, 0.35, 0, 0.5, -0.25, 0.25, C.white, MAT.tint); b.box(-0.37, 0.37, 0.2, 0.3, -0.27, 0.27, C.white, 0); });
  m.boat = B(b => { b.loft([[-9, 0.4, 2, 0.2, 0.6], [-4, -0.4, 1.7, 2, 2.6], [8, -0.4, 1.6, 2.2, 2.6]], C.white, MAT.tint); b.box(-1.6, 1.6, 1.6, 4, -2, 5, [0.9, 0.9, 0.9], 0, 0.2, 0.3); });
  return m;
}
