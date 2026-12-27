// Small math kit: everything the game needs and nothing else.
// Axes: x = east, y = up, z = south. Headings are compass radians (0 = north, clockwise).

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Frame-rate independent smoothing factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
/** Signed smallest difference a-b between two angles. */
export const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
export const headingTo = (dx, dz) => Math.atan2(dx, -dz);
export const dist2 = (ax, az, bx, bz) => (ax - bx) ** 2 + (az - bz) ** 2;
export const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

/** Deterministic PRNG (mulberry32): the city is identical on every machine. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (arr, r = Math.random) => arr[Math.floor(r() * arr.length)];

/** Closest point on segment ab to p. Returns {t, x, z, d}. */
export function segPoint(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  const x = ax + dx * t, z = az + dz * t;
  return { t, x, z, d: Math.hypot(px - x, pz - z) };
}

/** Uniform-cell spatial hash for static items. */
export class Grid {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(item, x0, z0, x1, z1) {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++)
      for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
        const k = this.key(i, j); let l = this.map.get(k);
        if (!l) this.map.set(k, l = []);
        l.push(item);
      }
  }
  /** Calls fn(item) for candidates near a circle; an item may repeat. Return true from fn to stop. */
  near(x, z, r, fn) {
    const c = this.cell;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++)
      for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
        const l = this.map.get(this.key(i, j));
        if (l) for (const it of l) if (fn(it)) return true;
      }
    return false;
  }
}

/** Is (x, z) inside a polygon of [x, z] points? */
export function inPoly(p, x, z) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [ax, az] = p[i], [bx, bz] = p[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c; }
/** Ear clipping. Takes a simple polygon with positive shoelace area; returns index triples. */
export function triangulate(p) {
  const v = p.map((_, i) => i), out = [], cross = (a, b, c) => (p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0]);
  for (let guard = p.length * p.length; v.length > 3 && guard--;) {
    let cut = -1; for (let i = 0; i < v.length && cut < 0; i++) { const a = v[(i + v.length - 1) % v.length], b = v[i], c = v[(i + 1) % v.length]; if (cross(a, b, c) <= 1e-9) continue; if (!v.some(k => k !== a && k !== b && k !== c && cross(a, b, k) >= 0 && cross(b, c, k) >= 0 && cross(c, a, k) >= 0)) cut = i; }
    if (cut < 0) cut = v.findIndex((b, i) => Math.abs(cross(v[(i + v.length - 1) % v.length], b, v[(i + 1) % v.length])) < 1e-6);   // a flat corner, or a shape that crosses itself
    if (cut < 0) cut = 0; out.push(v[(cut + v.length - 1) % v.length], v[cut], v[(cut + 1) % v.length]); v.splice(cut, 1);
  }
  if (v.length === 3) out.push(...v); return out;
}

// --- column-major 4x4 matrices -------------------------------------------------

export const mat = () => new Float32Array(16);

export function mul(o, a, b) {
  for (let c = 0; c < 4; c++) {
    const x = b[c * 4], y = b[c * 4 + 1], z = b[c * 4 + 2], w = b[c * 4 + 3];
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * x + a[4 + r] * y + a[8 + r] * z + a[12 + r] * w;
  }
  return o;
}
export function perspective(o, fov, aspect, n, f) {
  const t = 1 / Math.tan(fov / 2); o.fill(0);
  o[0] = t / aspect; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
  return o;
}
export function ortho(o, w, h, n, f) {
  o.fill(0); o[0] = 1 / w; o[5] = 1 / h; o[10] = 2 / (n - f); o[14] = (f + n) / (n - f); o[15] = 1;
  return o;
}
export function lookAt(o, ex, ey, ez, tx, ty, tz) {
  let zx = ex - tx, zy = ey - ty, zz = ez - tz; let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = zz, xz = -zx; l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;
  const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
  o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0; o[4] = 0; o[5] = yy; o[6] = zy; o[7] = 0; o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
  o[12] = -(xx * ex + xz * ez); o[13] = -(yx * ex + yy * ey + yz * ez); o[14] = -(zx * ex + zy * ey + zz * ez); o[15] = 1;
  return o;
}
/** Transform from heading/pitch/roll plus scale. Model space: -z forward, +x right. */
export function pose(o, x, y, z, yaw, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx) {
  const cy = Math.cos(yaw), sn = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  // right, up, back after pitch (nose up positive) then heading; roll applied first
  const bx = -sn * cp, by = -sp, bz = cy * cp;
  const ux = -sn * sp, uy = cp, uz = cy * sp;
  const rx = cy, ry = 0, rz = sn;
  const Rx = rx * cr + ux * sr, Ry = ry * cr + uy * sr, Rz = rz * cr + uz * sr;
  const Ux = ux * cr - rx * sr, Uy = uy * cr - ry * sr, Uz = uz * cr - rz * sr;
  o[0] = Rx * sx; o[1] = Ry * sx; o[2] = Rz * sx; o[3] = 0;
  o[4] = Ux * sy; o[5] = Uy * sy; o[6] = Uz * sy; o[7] = 0;
  o[8] = bx * sz; o[9] = by * sz; o[10] = bz * sz; o[11] = 0;
  o[12] = x; o[13] = y; o[14] = z; o[15] = 1;
  return o;
}
/** o = parent * (translate, rotate about x by a, scale) — used for limbs and wheels. */
const _t = mat();
export function limb(o, parent, x, y, z, rx, sx, sy, sz, ry = 0) {
  const c = Math.cos(rx), s = Math.sin(rx), cy = Math.cos(ry), syy = Math.sin(ry);
  _t[0] = cy * sx; _t[1] = 0; _t[2] = syy * sx; _t[3] = 0;
  _t[4] = -syy * s * sy; _t[5] = c * sy; _t[6] = cy * s * sy; _t[7] = 0;
  _t[8] = -syy * c * sz; _t[9] = -s * sz; _t[10] = cy * c * sz; _t[11] = 0;
  _t[12] = x; _t[13] = y; _t[14] = z; _t[15] = 1;
  return mul(o, parent, _t);
}
