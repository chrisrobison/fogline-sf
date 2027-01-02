// Fills the blocks: buildings, street trees, lamps, and collision boxes. Pure and deterministic.
import { Grid, rng, segPoint, clamp, pick, inPoly, mat, pose } from './math.js';
import { SHOPS } from './shops.js';
import { inside, along, legal, other } from './atlas.js';
import { TREES } from './trees.js';
import { applyLimits, buildTransit } from './muni.js';

const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
const PALETTE = {
  tower: [0x8c9aa6, 0xb9b2a4, 0x6f8494, 0xd2c8b6, 0x9d8f80, 0x55697a, 0xc4c9cb].map(hex),
  mid: [0xc9b79c, 0xb98f72, 0xd8cbb2, 0x9f7f6a, 0xa9a59a, 0xd9b48a, 0x8f9a94].map(hex),
  vic: [0x7fa7b8, 0xe3b7a0, 0xd9cf9b, 0x9bb08c, 0xc98f8f, 0xa593b8, 0xe9e2d0, 0x6f8fae, 0xd98d63, 0x89b5a5, 0xefd5b0].map(hex),
  stucco: [0xf0d9c0, 0xe8c7b8, 0xd6e0d4, 0xf2e6bf, 0xc9d8e2, 0xe9cfd6, 0xf3efe4, 0xd9c5a0, 0xbfd5cf].map(hex),
  ware: [0x9a5f4b, 0xa8745a, 0x8b8a84, 0xb5a68f, 0x7c5a4c, 0x6d7a80].map(hex),
  shop: [0xd2a25f, 0xb9604a, 0xe0c998, 0x7f9f8d, 0xc77f58, 0xd8d0be, 0x9f5a56, 0x6e8c9c].map(hex),
};
/** Facade ids understood by the building shader. */
export const STYLE = { tower: 0, mid: 1, vic: 2, stucco: 3, ware: 4, shop: 5, plain: 6, glass: 7, store: 9, showroom: 10, dining: 11, service: 12 };
const DIMS = { tower: [20, 30, 20, 26], mid: [13, 20, 16, 20], vic: [7.5, 9, 13, 17], stucco: [7.5, 9.5, 12, 15], ware: [16, 30, 17, 24], shop: [8.5, 14, 14, 18] };

/** Oriented box collider/building. yaw is the heading its front faces; w across, d deep. */
export function box(x, z, yaw, w, d, y0, y1, extra) {
  const c = Math.cos(yaw), s = Math.sin(yaw), ex = Math.abs(c) * w / 2 + Math.abs(s) * d / 2, ez = Math.abs(s) * w / 2 + Math.abs(c) * d / 2;
  return { x, z, yaw, c, s, w, d, y0, y1, x0: x - ex, x1: x + ex, z0: z - ez, z1: z + ez, ...extra };
}
/** Separating-axis overlap test for two boxes, with a margin. */
export function overlap(a, b, m = 0) {
  if (a.x1 + m < b.x0 || b.x1 + m < a.x0 || a.z1 + m < b.z0 || b.z1 + m < a.z0) return false;
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const [p, q] of [[a, b], [b, a]]) {
    const cc = Math.abs(p.c * q.c + p.s * q.s), ss = Math.abs(p.c * q.s - p.s * q.c);
    if (Math.abs(dx * p.c + dz * p.s) > (p.w + q.w * cc + q.d * ss) / 2 + m) return false;
    if (Math.abs(dx * p.s - dz * p.c) > (p.d + q.w * ss + q.d * cc) / 2 + m) return false;
  }
  return true;
}
/** Does box a, grown by m, touch the outline of b? */
function touches(a, b, m) {
  if (a.x1 + m < b.x0 || b.x1 + m < a.x0 || a.z1 + m < b.z0 || b.z1 + m < a.z0) return false;
  const hw = a.w / 2 + m, hd = a.d / 2 + m, L = b.poly.map(([x, z]) => [(x - a.x) * a.c + (z - a.z) * a.s, (z - a.z) * a.c - (x - a.x) * a.s]);
  for (let i = 0, j = L.length - 1; i < L.length; j = i++) { let t0 = 0, t1 = 1; for (const [k, h] of [[0, hw], [1, hd]]) { const p = L[j][k], d = L[i][k] - p; if (Math.abs(d) < 1e-9) { if (Math.abs(p) > h) t1 = -1; continue; } const u = (-h - p) / d, v = (h - p) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); } if (t0 <= t1) return true; }
  return inPoly(b.poly, a.x, a.z);
}
function roadBlocks(b, e, m) {
  // Distance from an edge's centreline to the box, sampled in the box's own frame.
  const q = segPoint(b.x, b.z, e.A.x, e.A.z, e.B.x, e.B.z);
  if (q.d > Math.hypot(b.w, b.d) / 2 + e.hw + m) return false;
  const half = (Math.hypot(b.w, b.d) / 2 + e.hw + m) / e.len, t0 = Math.max(0, q.t - half), t1 = Math.min(1, q.t + half), n = Math.ceil((t1 - t0) * e.len / 3) || 1;
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * i / n, dx = e.A.x + (e.B.x - e.A.x) * t - b.x, dz = e.A.z + (e.B.z - e.A.z) * t - b.z;
    const u = Math.max(0, Math.abs(dx * b.c + dz * b.s) - b.w / 2), v = Math.max(0, Math.abs(dx * b.s - dz * b.c) - b.d / 2);
    if (Math.hypot(u, v) < e.hw + m) return true;
  }
  return false;
}

/** What grows in the parks, commonest first: cypress and gum, then whatever else. */
const PARK = [11, 11, 11, 7, 7, 0, 2, 12];
/** Is a point within a solid, box or outline? */
const within = (b, x, z) => b.poly ? inPoly(b.poly, x, z) : Math.abs((x - b.x) * b.c + (z - b.z) * b.s) < b.w / 2 + 0.4 && Math.abs((z - b.z) * b.c - (x - b.x) * b.s) < b.d / 2 + 0.4;

/** Shapes to try on a lot, [depth, width] factors: real blocks are often shallower than a building would like. */
const FITS = [[1, 1], [0.72, 1], [0.52, 1], [0.6, 0.62], [0.42, 0.8]];

/**
 * @param reserved boxes kept clear for landmarks
 * @param real data/buildings.json and data/buildings-osm.json: true outlines for part of the city
 * @param inventory data/trees.json: the city's street trees
 * @param shops data/shops.json: where the city's walk-in businesses trade
 */
export function buildCity(atlas, reserved = [], real = [], inventory = null, shops = null, { muni = null, curb = null } = {}) {
  applyLimits(atlas, curb);
  const r = rng(415), solids = new Grid(40), buildings = [], parts = [], roofs = [], trees = [], lamps = [];
  const addSolid = b => solids.add(b, b.x0, b.z0, b.x1, b.z1);
  const keep = new Grid(40); for (const b of reserved) keep.add(b, b.x0, b.z0, b.x1, b.z1);
  const free = (b, m) => {
    if (atlas.shore(b.x, b.z) < 14) return false;
    if (keep.near(b.x, b.z, 30, q => overlap(b, q, 1))) return false;
    if (solids.near(b.x, b.z, Math.max(b.w, b.d) / 2 + 2, q => (q.poly ? touches(b, q, m) : overlap(b, q, m)))) return false;
    return !atlas.edgeGrid.near(b.x, b.z, 30, e => roadBlocks(b, e, e.fwy ? 1.5 : e.sw - 0.15));
  };

  const trade = new Grid(20), signs = new Grid(40);
  for (const [x, z, kind, name] of shops?.rows || []) { const q = { x: x / 10, z: z / 10, kind, name }; trade.add(q, q.x, q.z, q.x, q.z); }
  /** The businesses that trade along a wall centred on (x, z), w wide and facing heading yaw, left to right along it. */
  const tenants = (x, z, yaw, w) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), found = [];
    trade.near(x, z, w / 2 + 8, q => { const dx = q.x - x, dz = q.z - z, u = dx * c + dz * s, out = dx * s - dz * c; if (Math.abs(u) < w / 2 + 1.5 && out > -4 && out < 6) found.push({ u, kind: q.kind, q }); });
    return found.sort((a, b) => a.u - b.u);
  };
  /** Split a ground floor into shop units, each with its window, sign and perhaps an awning. */
  function storefronts(x, z, yaw, w, base, low, found, seed, wall) {
    // A business is named over one shopfront only, so a wall with few businesses still to name has fewer, wider units.
    const free = found.filter(f => !f.q.named), list = free.length ? free : found;
    const c = Math.cos(yaw), s = Math.sin(yaw), even = clamp(Math.round(w / 4.5), 1, 6), n = free.length ? Math.max(1, Math.min(free.length, Math.max(even, Math.floor(w / 3.2)), 9)) : even, unit = w / n;
    const at = (u, out) => [x + c * u + s * out, z + s * u - c * out];
    const slab = (u, out, width, depth, y0, y1, style, col, sd, ground) => { const [px, pz] = at(u, out); parts.push({ x: px, z: pz, yaw, c, s, w: width, d: depth, y0, y1, style, col, seed: sd, base: ground }); };
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) * unit - w / 2, t = list[Math.floor((i + 0.5) / n * list.length)], k = SHOPS[t.kind], name = (free.length && t.q.name) || k.word, sd = (seed * 7.31 + i * 0.37) % 1;
      // Each unit stands at the height of its own piece of pavement, so a row of them steps down a hill.
      const ground = atlas.terrain(...at(u, 0.4)) + 0.15;
      slab(u, 0.06, unit - 0.08, 0.16, low, ground + 3.15, STYLE[k.window], k.col, sd, ground);
      // Downhill of the building's floor, plain wall fills from the shop up to the first storey.
      if (base > ground + 0.05) slab(u, 0.05, unit, 0.14, ground + 3.15, base + 3.2, STYLE.plain, wall, sd, ground);
      if (k.awning && sd < 0.75) slab(u, 0.55, unit - 0.5, 0.85, ground + 2.33, ground + 2.47, STYLE.plain, k.col.map(q => q * (sd < 0.4 ? 0.8 : 1.15)), sd, ground);
      const [px, pz] = at(u, 0.17);
      if (free.length) t.q.named = true;
      signs.add({ x: px, y: ground + 2.76, z: pz, yaw, room: unit - 0.4, name }, px, pz, px, pz);
    }
  }

  const shapes = []; for (const f of real) placeReal(f.rows);
  const small = real.find(f => f.low);
  /** Height of the small buildings really found here; 0 for open ground, null outside the surveyed area. */
  const surveyed = (x, z) => {
    if (!small) return null; const [x0, z0, x1, z1] = small.area; if (x < x0 || x > x1 || z < z0 || z > z1) return null;
    const i = Math.floor((x - x0) / small.cell), j = Math.floor((z - z0) / small.cell), at = (a, b) => (a < 0 || b < 0 || a >= small.across ? 0 : small.low[b * small.across + a] || 0), here = at(i, j); if (here) return here / 10;
    return Math.max(at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1)) / 10;
  };

  // Avenues first so the best corners go to the big streets.
  for (const e of [...atlas.edges].sort((a, b) => b.rank - a.rank || a.id - b.id)) {
    if (e.deck || e.bridge || e.crooked) continue;
    for (const side of [-1, 1]) {
      const front = side > 0 ? e.yaw - Math.PI / 2 : e.yaw + Math.PI / 2;   // buildings face the street
      let s = Math.min(e.trimA, 9), first = true;
      while (s < e.len - 6) {
        const px = e.A.x + e.dx * s, pz = e.A.z + e.dz * s, zone = atlas.zoneAt(px, pz);
        const D = DIMS[zone.style]; if (!D) { s += 20; continue; }
        let w = D[0] + (D[1] - D[0]) * r(); const d = D[2] + (D[3] - D[2]) * r(); let placed = null;
        const lawn = zone.style === 'stucco' ? 1.6 : 0;
        for (const [f, slim] of FITS) { if (slim < 1) w = Math.max(6, w * slim);
          const off = e.hw + e.sw + lawn + d * f / 2;
          const x = e.A.x + e.dx * (s + w / 2) - e.dz * off * side, z = e.A.z + e.dz * (s + w / 2) + e.dx * off * side;
          const b = box(x, z, front, w - 0.12, d * f, 0, 0);
          const park = atlas.parkAt(x, z);
          if (!park && (b.known = surveyed(x, z)) !== 0 && free(b, -0.05)) { placed = b; break; }
        }
        if (!placed) { s += 4; first = true; continue; }
        const corner = first || s + w > e.len - 18; first = false;
        raise(placed, zone, corner);
        s += w;
      }
    }
  }

  /** Real buildings: rows that share a number are parts of one building and stand on the same ground. */
  function placeReal(rows) {
    for (let i = 0; i < rows.length;) {
      const set = []; for (const id = rows[i][2]; i < rows.length && rows[i][2] === id; i++) { const q = rows[i], poly = []; let x = 0, z = 0; for (let k = 3; k < q.length; k += 2) { x += q[k]; z += q[k + 1]; poly.push([x / 10, z / 10]); }
        let a = 0; poly.forEach((p, k) => { const n = poly[(k + 1) % poly.length]; a += p[0] * n[1] - n[0] * p[1]; }); if (a < 0) poly.reverse();
        const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]); set.push({ poly, area: Math.abs(a / 2), h: q[0] / 10, from: q[1] / 10, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }); }
      if (set.some(b => reserved.some(q => touches(q, b, 0.5)))) continue;
      let lo = 1e9, hi = -1e9; for (const b of set) for (const p of b.poly) { const y = atlas.terrain(...p); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      const big = set.reduce((p, q) => (q.area > p.area ? q : p)), top = Math.max(...set.map(b => b.h)), x = (big.x0 + big.x1) / 2, z = (big.z0 + big.z1) / 2, zone = atlas.zoneAt(x, z).style, seed = r();
      const st = top > 22 ? (r() < 0.4 ? 'glass' : 'tower') : zone === 'ware' ? 'ware' : top < 9 && big.area < 420 ? 'vic' : 'mid', col = pick(PALETTE[st === 'glass' ? 'tower' : st], r);
      for (const b of set) {
        Object.assign(b, { x, z, y0: b.from ? hi + b.from : lo - 1, y1: hi + b.h, base: hi, style: STYLE[st], kind: st, col, seed }); shapes.push(b);
        if (b.y0 < hi + 6) { addSolid(b); buildings.push(b); }
        // Each wall knows whether it faces a street: that is where the shopfronts and doors go.
        b.front = b.poly.map((p, k) => { const n = b.poly[(k + 1) % b.poly.length], l = Math.hypot(n[0] - p[0], n[1] - p[1]) || 1, mx = (p[0] + n[0]) / 2 + (n[1] - p[1]) / l * 2, mz = (p[1] + n[1]) / 2 - (n[0] - p[0]) / l * 2; return !!atlas.edgeGrid.near(mx, mz, 20, e => !e.deck && segPoint(mx, mz, e.A.x, e.A.z, e.B.x, e.B.z).d < e.hw + e.sw + 2); });
        if (b.y0 < hi) b.poly.forEach((p, k) => { const n = b.poly[(k + 1) % b.poly.length], l = Math.hypot(n[0] - p[0], n[1] - p[1]); if (!b.front[k] || l < 3.5) return;
          const yaw = Math.atan2((n[1] - p[1]) / l, (n[0] - p[0]) / l), mx = (p[0] + n[0]) / 2, mz = (p[1] + n[1]) / 2, found = tenants(mx, mz, yaw, l); if (found.length) storefronts(mx, mz, yaw, l, hi, lo - 1, found, seed + k * 0.13, col); });
      }
      const w = Math.sqrt(big.area) * 0.32; if (set.length < 3 && top > 12 && w > 3 && inPoly(big.poly, x - w, z - w) && inPoly(big.poly, x + w, z + w)) parts.push({ x, z, yaw: 0, c: 1, s: 0, w, d: w, y0: big.y1, y1: big.y1 + 2.6, style: STYLE.plain, col: [0.42, 0.43, 0.44], seed, base: hi });
    }
  }

  function raise(b, zone, corner) {
    const c = b.c, s = b.s;
    let lo = 1e9, hi = -1e9;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const h = atlas.terrain(b.x + c * u * b.w / 2 - s * v * b.d / 2, b.z + s * u * b.w / 2 + c * v * b.d / 2); lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    const fx = b.x + s * b.d / 2, fz = b.z - c * b.d / 2, found = tenants(fx, fz, b.yaw, b.w);
    // Shop districts are only shops where something really trades; elsewhere they are flats.
    let style = zone.style; if (style === 'shop' && !found.length) style = 'vic';
    let h = zone.lo + (zone.hi - zone.lo) * (style === 'tower' ? r() ** 1.7 : r());
    if (b.known) { h = clamp(b.known * (0.9 + 0.2 * r()), 6, 24); if (style === 'tower') style = h > 12 ? 'mid' : 'shop'; }
    const floor = style === 'tower' ? 3.8 : 3.2; h = Math.round(h / floor) * floor + 0.6;
    b.y0 = lo - 1; b.y1 = hi + h; b.base = hi; b.style = style;
    b.col = pick(PALETTE[style], r); b.seed = r();
    addSolid(b); buildings.push(b);
    const v = v0 => v0.map(q => clamp(q, 0, 1));
    if (found.length) storefronts(fx, fz, b.yaw, b.w, hi, lo - 1, found, b.seed, b.col);
    const part = (u, vz, w, d, y0, y1, st, col = b.col) => parts.push({ x: b.x + c * u + s * vz, z: b.z + s * u - c * vz, yaw: b.yaw, c, s, w, d, y0, y1, style: STYLE[st], col, seed: b.seed, base: hi });
    if (style === 'tower') {
      const setback = h > 60 && r() < 0.6;
      if (setback) {
        const cut = hi + h * (0.45 + r() * 0.3);
        part(0, 0, b.w, b.d, b.y0, cut, r() < 0.45 ? 'glass' : 'tower'); part(0, 0, b.w * 0.72, b.d * 0.72, cut, b.y1, 'tower');
      } else part(0, 0, b.w, b.d, b.y0, b.y1, r() < 0.45 ? 'glass' : 'tower');
      part(0, 0, b.w * 0.4, b.d * 0.4, b.y1, b.y1 + 3, 'plain', [0.42, 0.43, 0.44]);
      return;
    }
    part(0, 0, b.w, b.d, b.y0, b.y1, style);
    const trim = v(b.col.map(q => q * 0.55 + 0.45));
    if (style === 'vic') {
      const right = r() < 0.5 ? 1 : -1;
      part(right * b.w * 0.2, b.d / 2 + 0.35, b.w * 0.42, 0.9, hi + 3.3, b.y1 - 0.2, 'vic');      // bay window
      part(0, b.d / 2 + 0.2, b.w, 0.7, b.y1 - 0.5, b.y1 + 0.25, 'plain', trim);                    // cornice
      if (!found.length) for (let k = 0; k < 5; k++) part(-right * b.w * 0.24, b.d / 2 + 1.42 - k * 0.29, 1.4, 0.3, b.y0, hi + 0.18 * (k + 1), 'plain', [0.62, 0.6, 0.56]); // the stoop's steps
      if (r() < 0.6) roofs.push({ x: b.x, z: b.z, c, s, w: b.w, d: b.d, y0: b.y1, h: 2 + r() * 1.4, col: v(b.col.map(q => q * 0.45)), wall: b.col });
    } else if (style === 'stucco') {
      part(b.w * 0.16, b.d / 2 + 0.25, b.w * 0.5, 0.6, hi + 3, b.y1 - 0.8, 'stucco');
      part(0, b.d / 2 + 0.1, b.w, 0.4, b.y1 - 0.1, b.y1 + 0.5, 'plain', r() < 0.4 ? [0.68, 0.36, 0.26] : trim);
    } else if (style === 'shop') {
      part(0, b.d / 2 + 0.1, b.w, 0.5, b.y1 - 0.4, b.y1 + 0.3, 'plain', trim);
    } else if (style === 'mid') {
      part(0, 0, b.w + 0.5, b.d + 0.5, b.y1 - 0.5, b.y1 + 0.4, 'plain', trim);
      if (r() < 0.4) waterTank(b, part);
    } else if (r() < 0.35) waterTank(b, part);
  }
  function waterTank(b, part) { part(b.w * (r() - 0.5) * 0.5, b.d * (r() - 0.5) * 0.5, 2.6, 2.6, b.y1, b.y1 + 3.2, 'plain', [0.42, 0.33, 0.27]); }

  // --- street furniture ---------------------------------------------------------
  const tree = (x, z, kind, scale) => trees.push({ x, z, y: atlas.terrain(x, z), kind, s: scale, seed: r() });
  for (const e of atlas.edges) {
    if (e.crooked) for (let s = 0; s < e.len; s += 2.2) for (const side of [-1, 1]) {   // clipped hedges between the switchbacks
      const o = e.hw + 0.9, x = e.A.x + e.dx * s - e.dz * o * side, z = e.A.z + e.dz * s + e.dx * o * side;
      if (!crossing(x, z, e)) trees.push({ x, z, y: atlas.terrain(x, z) - 0.75, kind: 2, s: 0.36, seed: r() });
    }
    if (e.deck || e.crooked) continue;
    const zone = atlas.zoneAt((e.A.x + e.B.x) / 2, (e.A.z + e.B.z) / 2);
    const density = e.trees === 'palm' ? 1 : { tower: 0.3, mid: 0.4, vic: 0.55, stucco: 0.28, ware: 0.15, shop: 0.4, none: 0.2 }[zone.style];
const walk = 0.3 + e.sw * 0.17, run = (gap, start, f) => { for (let k = Math.max(0, Math.ceil((e.phase + e.trimA - start) / gap)); start + k * gap - e.phase < e.len - e.trimB; k++) { const s = start + k * gap - e.phase; if (s >= e.trimA) f(s, k); } };
    const at = (s, o) => [e.A.x + e.dx * s - e.dz * o, e.A.z + e.dz * s + e.dx * o];
    // The palm boulevards are planted by hand; every other street tree comes from the inventory, or is guessed if there is none.
    const palm = e.trees === 'palm';
    if (palm || !inventory) run(15, 6, s => { for (const side of [-1, 1]) if (r() < density * (e.w ? 1 : 0.3)) { const [x, z] = at(s, (e.hw + walk) * side); if (atlas.shore(x, z) > 6 && !crossing(x, z, e)) tree(x, z, palm ? 10 : 0, (palm ? 1.3 : 0.7) + r() * 0.3); } });
    // Lamps every 30 m on alternate sides. The road shader paints their light with the same arithmetic.
    run(30, 3, (s, k) => { const side = k % 2 ? 1 : -1, [x, z] = at(s, (e.hw + walk) * side); if (atlas.shore(x, z) > 2 && !crossing(x, z, e)) lamps.push({ x, z, y: atlas.terrain(x, z), yaw: e.yaw - side * Math.PI / 2 }); });
  }
  function crossing(x, z, own) { return atlas.edgeGrid.near(x, z, 12, e => e !== own && !e.fwy && segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z).d < e.hw + 0.3); }

  if (inventory) streetTrees(inventory);
  /** Real trees, moved to the kerb: the map is half size but its streets are full width. */
  function streetTrees({ trees: list }) {
    const taken = new Grid(16), p = [0, 0];
    for (const t of trees) taken.add(t, t.x, t.z, t.x, t.z);
    for (let i = 0, lat = 3760000; i < list.length; i += 4) {
      lat += list[i]; p[0] = (lat - 3700000) / 10; p[1] = (list[i + 1] + 30000) / 10;     // ten-thousandths past 37 N, 122 W
      let [x, z] = atlas.proj(p); const shape = list[i + 2], dbh = list[i + 3];
      let best = null, bd = 26, along = 0, off = 0;
      atlas.edgeGrid.near(x, z, 26, e => { if (e.deck || e.fwy || e.crooked) return; const q = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z); if (q.d < bd) { bd = q.d; best = e; along = q.t * e.len; off = (x - e.A.x) * -e.dz + (z - e.A.z) * e.dx; } });
      if (best) {
        const e = best, kerb = e.hw + 0.3 + e.sw * 0.17;
        if (Math.abs(off) < kerb + 1.5) { const s = clamp(along, e.trimA, Math.max(e.trimA, e.len - e.trimB)), o = off < 0 ? -kerb : kerb; x = e.A.x + e.dx * s - e.dz * o; z = e.A.z + e.dz * s + e.dx * o; }
        if (crossing(x, z, null)) continue;
      }
      if (atlas.shore(x, z) < 4 || taken.near(x, z, 4.5, q => Math.hypot(q.x - x, q.z - z) < 4.5)) continue;
      if (solids.near(x, z, 1, b => !b.rail && within(b, x, z))) continue;
      // Height is not in the inventory, so it is judged from the kind of tree and the thickness of its trunk.
      const tall = 2.5 + (TREES[shape].tall - 2.5) * (1 - Math.exp(-dbh / 14));
      tree(x, z, shape, tall / 6 * (0.9 + r() * 0.2)); taken.add(trees.at(-1), x, z, x, z);
    }
  }

  // Park trees on a jittered grid.
  for (const p of atlas.parks) if (p.trees) {
    const xs = p.poly.map(q => q[0]), zs = p.poly.map(q => q[1]);
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 17) for (let z = Math.min(...zs); z < Math.max(...zs); z += 17) {
      if (r() > p.trees * 0.62) continue;
      const tx = x + r() * 13, tz = z + r() * 13;
      if (!inside(p.poly, tx, tz) || atlas.shore(tx, tz) < 12) continue;
      if (atlas.edgeGrid.near(tx, tz, 16, e => segPoint(tx, tz, e.A.x, e.A.z, e.B.x, e.B.z).d < e.hw + 4)) continue;
      if (keep.near(tx, tz, 8, q => tx > q.x0 - 3 && tx < q.x1 + 3 && tz > q.z0 - 3 && tz < q.z1 + 3)) continue;
      tree(tx, tz, pick(PARK, r), 0.9 + r() * 0.8);
    }
  }
  for (const b of reserved) if (!b.soft) addSolid(b);
  // Deck barriers and the columns that hold freeways up.
  const pillars = [];
  for (const e of atlas.edges) if (e.deck) {
    const y = s => e.A.y + (e.B.y - e.A.y) * s / e.len;
    // Short pieces, so a barrier on a ramp follows the slope instead of walling off whatever passes below.
    for (const [side, from, to] of e.rails) for (let n = Math.ceil(Math.max((to - from) / 24, Math.abs(y(to) - y(from)) / 0.8)) || 1, i = 0; i < n; i++) {
      const s0 = from + (to - from) * i / n, s1 = from + (to - from) * (i + 1) / n, o = (e.hw + 0.7) * side, m = (s0 + s1) / 2, x = e.A.x + e.dx * m - e.dz * o, z = e.A.z + e.dz * m + e.dx * o, lo = Math.min(y(s0), y(s1)), low = lo - atlas.terrain(x, z) < 2.5 && !e.bridge && !atlas.edgeGrid.near(x, z, 14, q => q !== e && segPoint(x, z, q.A.x, q.A.z, q.B.x, q.B.z).d < q.hw + (s1 - s0) / 2);
      addSolid(box(x, z, e.yaw, 0.5, s1 - s0, low ? lo - 4 : lo - 0.6, Math.max(y(s0), y(s1)) + 1.15, { rail: true }));
    }
    if (e.bridge) continue;
    for (let k = Math.ceil((e.phase + 6) / 26); k * 26 - e.phase < e.len; k++) { const s = k * 26 - e.phase; if (s < 0) continue;
      for (const o of e.hw > 8 ? [-6, 6] : e.hw > 5 ? [-2.6, 2.6] : [0]) { const x = e.A.x + e.dx * s - e.dz * o, z = e.A.z + e.dz * s + e.dx * o, g = atlas.terrain(x, z), h = y(s) - 1.2 - g; if (h < 2.2 || atlas.edgeGrid.near(x, z, 14, q => (!q.deck && segPoint(x, z, q.A.x, q.A.z, q.B.x, q.B.z).d < q.hw + 1.2) || (q.deck && q !== e && Math.min(q.A.y, q.B.y) < y(s) - 1 && segPoint(x, z, q.A.x, q.A.z, q.B.x, q.B.z).d < q.hw + 1.2))) continue; pillars.push({ x, z, y: g - 1, h: h + 1, yaw: e.yaw }); addSolid(box(x, z, e.yaw, 1.5, 1.5, g - 1, g + h)); } }
  }
  const trunks = new Grid(20);
  const signals = [], at = {};
  const stops = [];
  for (const n of atlas.nodes) if (n.signal || n.stop) {
    // At a three-way stop only the side street stops.
    const out = e => (e.A === n ? 1 : -1), into = n.edges.filter(e => !e.deck && e.w > 0 && legal(e, other(e, n))), stem = n.stop && n.edges.length === 3 ? n.edges.map(e => [e, Math.min(...n.edges.filter(f => f !== e).map(f => (e.dx * f.dx + e.dz * f.dz) * out(e) * out(f)))]).sort((p, q) => q[1] - p[1])[0][0] : null;
    n.halt = new Set(); for (const e of into) { if (stem && e !== stem) continue; n.halt.add(e);
      along(e, n, (e.A === n ? e.trimA : e.trimB) + 0.4, -(e.hw + 0.3 + e.sw * 0.17), at); if (atlas.shore(at.x, at.z) < 1) continue;
      (n.signal ? signals : stops).push({ x: at.x, z: at.z, y: atlas.terrain(at.x, at.z), yaw: Math.atan2(at.dx, -at.dz), dx: at.dx, dz: at.dz, n, e }); }
  }
  // One-way signs stand where a cross street meets the road, pointing the way it runs.
  const oneways = [];
  for (const n of atlas.nodes) if (!n.joint && !n.deck && n.edges.length > 1) for (const e of n.edges) {
    if (!e.one || e.deck || e.fwy || e.w === 0 || e.len < 14 || !n.edges.some(q => q !== e && !q.deck && Math.abs(q.dx * e.dx + q.dz * e.dz) < 0.75)) continue;
    const leaves = legal(e, n); if (!leaves && n.edges.some(q => q !== e && q.name === e.name && legal(q, n))) continue;   // one per junction is plenty
    // The left corner of a road you may enter has no stop sign; at the other end step back from the cross street's.
    along(e, n, (e.A === n ? e.trimA : e.trimB) + (leaves ? 0.9 : 3.6), (e.hw + 0.3 + e.sw * 0.17) * (leaves ? -1 : 1), at); if (atlas.shore(at.x, at.z) < 1) continue;
    const k = leaves ? 1 : -1; oneways.push({ x: at.x, z: at.z, y: atlas.terrain(at.x, at.z), yaw: Math.atan2(at.dx * k, -at.dz * k) - Math.PI / 2, e });
  }
  // Muni's stops and their shelters, then what else lines the kerb.
  const busStops = [], shelters = [], parklets = [], meters = [], limitSigns = [];
  const inRoad = (x, z) => atlas.edgeGrid.near(x, z, 14, e => !e.deck && segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z).d < e.hw);
  for (const [X, Z, Y, shelter, routes] of muni?.stops || []) {
    const x = X / 10, z = Z / 10, yaw = Y / 100, c = Math.cos(yaw), s = Math.sin(yaw);
    busStops.push({ x, z, y: atlas.terrain(x, z), yaw, routes });
    if (!shelter) continue;
    // Behind the flag and back along the pavement, if nothing is there already.
    const sx = x - c * 2.4 - s * 0.9, sz = z - s * 2.4 + c * 0.9, b = box(sx, sz, yaw, 3.2, 1.2, 0, 1);
    if (!inRoad(sx, sz) && !solids.near(sx, sz, 4, q => (q.poly ? touches(b, q, 0) : overlap(b, q, 0)))) shelters.push({ x: sx, z: sz, y: atlas.terrain(sx, sz), yaw });
  }
  for (const [X, Z, Y] of curb?.parklets || []) {
    const x = X / 10, z = Z / 10, y = atlas.terrain(x, z), p = box(x, z, Y / 100, 5, 1.9, y - 1, y + 0.9);
    // It leans with the hill it is built on.
    p.y = y; p.tilt = Math.atan2(atlas.terrain(x + p.c * 2.5, z + p.s * 2.5) - atlas.terrain(x - p.c * 2.5, z - p.s * 2.5), 5); addSolid(p); parklets.push(p);
  }
  const furniture = new Grid(20); for (const q of [...stops, ...signals, ...oneways, ...lamps, ...shelters]) furniture.add(q, q.x, q.z, q.x, q.z);
  for (const t of trees) furniture.add(t, t.x, t.z, t.x, t.z);
  for (const [X, Z, Y, cap] of curb?.meters || []) {
    const x = X / 10, z = Z / 10;
    if (furniture.near(x, z, 2, q => Math.hypot(q.x - x, q.z - z) < 0.9) || parklets.some(p => Math.abs(p.x - x) < 4 && Math.abs(p.z - z) < 4)) continue;
    meters.push({ x, z, y: atlas.terrain(x, z), yaw: Y / 100, cap });
  }
  // A speed limit is posted where it changes: on the right, just past the junction.
  const straightest = (n, e) => { let best = null, b = 0.5; for (const q of n.edges) { if (q === e || q.deck || q.fwy || !q.w) continue; const k = -(q.dx * (q.A === n ? 1 : -1) * e.dx * (e.A === n ? 1 : -1) + q.dz * (q.A === n ? 1 : -1) * e.dz * (e.A === n ? 1 : -1)); if (k > b) b = k, best = q; } return best; };
  const posted = new Grid(30);
  for (const e of atlas.edges) if (!e.deck && !e.fwy && e.w && e.sw) for (const n of [e.A, e.B]) {
    const prev = straightest(n, e); if (!legal(e, n) || !prev || prev.limit === e.limit) continue;
    along(e, n, Math.min(e.len * 0.6, (e.A === n ? e.trimA : e.trimB) + 3), e.hw + 0.45, at);
    if (atlas.shore(at.x, at.z) < 1 || inRoad(at.x, at.z) || posted.near(at.x, at.z, 12, q => q.mph === e.limit && Math.hypot(q.x - at.x, q.z - at.z) < 12)) continue;
    const sign = { x: at.x, z: at.z, y: atlas.terrain(at.x, at.z), yaw: Math.atan2(-at.dx, at.dz), mph: e.limit }; posted.add(sign, at.x, at.z, at.x, at.z); limitSigns.push(sign);
  }
  // Nobody plants a tree in front of a sign.
  const seen = new Grid(20); for (const q of [...stops, ...signals, ...oneways, ...busStops, ...shelters, ...limitSigns]) seen.add(q, q.x, q.z, q.x, q.z);
  for (let i = trees.length; i--;) { const t = trees[i]; if (t.s > 0.5 && seen.near(t.x, t.z, 4, q => Math.hypot(q.x - t.x, q.z - t.z) < 4)) { trees[i] = trees.at(-1); trees.pop(); } }
  for (const [type, list] of [['oneway', oneways], ['tree', trees], ['lamp', lamps], ['signal', signals], ['stop', stops], ['busstop', busStops], ['shelter', shelters], ['meter', meters], ['limit', limitSigns]]) for (const t of list) { t.type = type; trunks.add(t, t.x, t.z, t.x, t.z); }
  return { signs, busStops, shelters, meters, parklets, limitSigns, transit: buildTransit(muni), buildings, shapes, parts, roofs, trees, lamps, signals, stops, oneways, pillars, solids, trunks };
}
