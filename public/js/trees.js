// Tree shapes, one per family in data/trees.json (tools/build-trees.mjs has the species lists).
// Each is 6 m tall at scale 1 and comes twice: leaf by leaf for close up, a few lumps for the distance.
import { TAU, rng } from './math.js';

const BARK = [0.30, 0.23, 0.18], PALE = [0.55, 0.50, 0.42];
/** tall: typical full-grown height in metres. canopy lumps are [x, y, z, radius, flattening]. */
export const TREES = [
  { name: 'broad', tall: 18, leaf: [0.34, 0.47, 0.19], trunk: [PALE, 0.17, 2.6], lumps: [[0, 4.1, 0, 1.55, 0.95], [1, 3.6, 0.5, 1.05, 0.85], [-0.95, 3.8, -0.5, 1.1, 0.9], [0.1, 5.0, -0.2, 1, 0.9], [-0.3, 3.3, 0.9, 0.85, 0.8]] },
  { name: 'upright', tall: 10, leaf: [0.25, 0.42, 0.18], trunk: [BARK, 0.13, 2.4], lumps: [[0, 3.4, 0, 1.05, 1.1], [0, 4.5, 0, 0.95, 1.15], [0.45, 3.9, 0.35, 0.7, 1], [-0.45, 4, -0.3, 0.7, 1]] },
  { name: 'dense', tall: 9, leaf: [0.16, 0.31, 0.14], trunk: [BARK, 0.15, 2.3], lumps: [[0, 3.9, 0, 1.7, 0.95], [0.7, 3.4, 0.4, 1, 0.85], [-0.7, 4.3, -0.3, 1, 0.85]] },
  { name: 'plum', tall: 6.5, leaf: [0.34, 0.11, 0.17], trunk: [BARK, 0.13, 2.3], lumps: [[0, 3.9, 0, 1.6, 0.9], [0.9, 3.7, -0.4, 0.95, 0.85], [-0.8, 4.3, 0.4, 0.95, 0.85]] },
  { name: 'blossom', tall: 6.5, leaf: [0.93, 0.62, 0.70], trunk: [BARK, 0.13, 2.3], lumps: [[0, 3.9, 0, 1.65, 0.75], [1.05, 4.1, 0.3, 1, 0.75], [-1, 4, -0.4, 1, 0.75], [0, 4.7, 0, 0.9, 0.75]] },
  { name: 'redbloom', tall: 10, leaf: [0.17, 0.32, 0.16], bloom: [0.78, 0.10, 0.07], trunk: [BARK, 0.15, 2.3], lumps: [[0, 3.9, 0, 1.65, 0.95], [0.85, 3.5, 0.5, 0.95, 0.85], [-0.8, 4.4, -0.3, 1, 0.85]] },
  { name: 'purple', tall: 11, leaf: [0.45, 0.36, 0.76], trunk: [PALE, 0.14, 2.6], lumps: [[0, 4.2, 0, 1.4, 0.7], [1.2, 4, 0.5, 0.95, 0.65], [-1.15, 4.4, -0.5, 0.95, 0.65], [0.2, 4.9, -0.3, 0.8, 0.7]] },
  { name: 'gum', tall: 18, leaf: [0.33, 0.44, 0.27], trunk: [PALE, 0.14, 3.2], sparse: 0.7, lumps: [[0, 4.2, 0, 1.05, 1.2], [0.85, 4.8, 0.4, 0.75, 1.1], [-0.8, 3.5, -0.4, 0.75, 1.15], [0.1, 5.3, -0.2, 0.65, 1.1], [0.6, 3.2, -0.5, 0.6, 1]] },
  { name: 'silver', tall: 6.5, leaf: [0.47, 0.53, 0.39], trunk: [BARK, 0.19, 2.1], lumps: [[0, 3.7, 0, 1.6, 0.85], [0.9, 3.4, 0.4, 0.95, 0.8], [-0.85, 4, -0.4, 0.95, 0.8]] },
  { name: 'fanpalm', tall: 18, leaf: [0.34, 0.45, 0.20], trunk: [PALE, 0.13, 5.0], fronds: [18, 1.25, 0.7] },
  { name: 'datepalm', tall: 11, leaf: [0.27, 0.42, 0.17], trunk: [[0.40, 0.32, 0.24], 0.3, 3.9], fronds: [20, 2.6, 0.55] },
  { name: 'cypress', tall: 17, leaf: [0.14, 0.28, 0.19], trunk: [BARK, 0.2, 2.6], lumps: [[0, 4.6, 0, 1.9, 0.42], [1.1, 3.7, 0.6, 1.3, 0.4], [-1.15, 4, -0.5, 1.25, 0.4], [0.2, 5.5, -0.3, 1.2, 0.42], [-0.2, 3.1, -0.3, 0.9, 0.4]] },
  { name: 'conifer', tall: 9, leaf: [0.17, 0.33, 0.21], trunk: [BARK, 0.14, 1.2], lumps: [[0, 1.9, 0, 1.35, 0.6], [0, 2.9, 0, 1.15, 0.65], [0, 3.9, 0, 0.9, 0.75], [0, 4.8, 0, 0.65, 0.85], [0, 5.5, 0, 0.35, 1.3]] },
];
export const PALMS = new Set([9, 10]);

const unit = r => { const y = r() * 2 - 1, a = r() * TAU, k = Math.sqrt(1 - y * y); return [Math.cos(a) * k, y, Math.sin(a) * k]; };
const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** An icosahedron, roughened, lit as if round: the middle of a canopy up close and all of it from afar. */
function lump(b, [x, y, z, rad, flat], k, col, m, r) {
  const t = 1.618, V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(v => { const n = norm(v), q = k * (0.82 + r() * 0.36); return { n, p: [x + n[0] * rad * q, y + n[1] * rad * q * flat, z + n[2] * rad * q] }; });
  for (const [a, c, d] of [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]])
    b.smooth([V[a].p, V[c].p, V[d].p], [V[a].n, V[c].n, V[d].n], col, m);
}
/** Sprays of leaves over the surface of a lump: thin diamonds, seen from both sides. */
function leaves(b, [x, y, z, rad, flat], col, bloom, n, size, leafM, r) {
  for (let i = 0; i < n; i++) {
    const d = unit(r), q = 0.72 + r() * 0.42, p = [x + d[0] * rad * q, y + d[1] * rad * q * flat, z + d[2] * rad * q];
    const u = norm(cross(d, unit(r))), w = cross(d, u), tilt = (r() - 0.5) * 0.9, len = (0.15 + r() * 0.11) * size, wid = len * 0.55;
    const P = (a, c, lift) => [p[0] + u[0] * a + w[0] * c + d[0] * lift, p[1] + u[1] * a + w[1] * c + d[1] * lift, p[2] + u[2] * a + w[2] * c + d[2] * lift];
    const A = P(-len, 0, -tilt * len), B = P(0, wid, 0), C = P(len, 0, tilt * len), D = P(0, -wid, 0), N = norm([d[0], d[1] + 0.35, d[2]]);
    const s = 0.8 + 0.3 * Math.max(0, d[1]) + r() * 0.2, c = (bloom && r() < 0.22 ? bloom : col).map(v => v * s);
    for (const t of [[A, B, C], [A, C, B], [A, C, D], [A, D, C]]) b.smooth(t, [N, N, N], c, leafM);
  }
}
/** A palm frond arching out from the head, made of leaflets. */
function frond(b, a, len, droop, top, col, leafM, detail, r) {
  const c = Math.cos(a), s = Math.sin(a), rise = 0.25 + r() * 0.9, at = t => [c * len * t, top + len * (rise * t - (droop + rise * 0.6) * t * t), s * len * t];
  const n = detail ? 9 : 3;
  for (let i = 0; i < n; i++) {
    const p = at(i / n), q = at((i + 1) / n), w = len * 0.2 * (1 - i / n * 0.75), N = [c * 0.25, 1, s * 0.25], k = 0.85 + r() * 0.3, cc = col.map(v => v * k);
    for (const side of [-1, 1]) {
      const tip = [q[0] - s * w * side, q[1] - w * 0.35, q[2] + c * w * side], end = detail ? [p[0] + (q[0] - p[0]) * 0.55, p[1] + (q[1] - p[1]) * 0.55, p[2] + (q[2] - p[2]) * 0.55] : q;
      b.smooth([p, end, tip], [N, N, N], cc, leafM); b.smooth([p, tip, end], [N, N, N], cc, leafM);
    }
  }
}

export function treeMesh(b, kind, detail, leafM) {
  const t = TREES[kind], r = rng(1000 + kind), [bark, girth, stem] = t.trunk, seg = detail ? 8 : 5;
  // A tall kind is this mesh scaled up, so its leaves are made smaller and more numerous to match.
  const grown = Math.max(1, (2.5 + (t.tall - 2.5) * 0.4) / 6);
  if (t.fronds) {
    const [n, len, droop] = t.fronds, top = stem;
    b.tube([[0, 0, 0, girth * 1.25], [0, 0.35, 0, girth], [0, top, 0, girth * 0.75]], seg, bark, 0);
    for (let i = 0; i < n; i++) frond(b, i / n * TAU + r() * 0.3, len * (0.85 + r() * 0.3), droop, top, t.leaf, leafM, detail, r);
    lump(b, [0, top, 0, girth * 1.5, 1.3], 1, t.leaf.map(v => v * 0.7), leafM, r);
    return;
  }
  b.tube([[0, 0, 0, girth * 1.35], [0, 0.3, 0, girth], [0, stem, 0, girth * 0.72], [0, stem + 0.9, 0, girth * 0.4]], seg, bark, 0);
  if (detail) for (const [x, y, z] of t.lumps.slice(0, 4)) b.tube([[0, stem * 0.85, 0, girth * 0.5], [x * 0.75, Math.max(stem, y - 0.4), z * 0.75, girth * 0.16]], 4, bark, 0);
  for (const l of t.lumps) {
    if (!detail) { lump(b, l, 1.02, t.bloom ? t.leaf.map((v, i) => v * 0.8 + t.bloom[i] * 0.2) : t.leaf, leafM, r); continue; }
    lump(b, l, t.sparse ? 0.4 : 0.6, t.leaf.map(v => v * 0.68), leafM, r);
    leaves(b, l, t.leaf, t.bloom, Math.round((60 * l[3] * l[3] * (t.sparse || 1) + 25) * grown ** 1.3), 1 / grown, leafM, r);
  }
}
