// Levels San Francisco's streets from kerb to kerb and writes the change to the ground as data/grade.json.
// Run it again whenever streets.json or the hills in city.json change: node tools/build-grade.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { buildAtlas } from '../public/js/atlas.js';
import { clamp } from '../public/js/math.js';

const data = f => new URL('../public/data/' + f, import.meta.url), read = f => JSON.parse(readFileSync(data(f)));
const atlas = buildAtlas(read('city.json'), read('streets.json')), raw = Float32Array.from(atlas.H), UNIT = 0.05;

/**
 * Cut and fill the ground so that streets are level from kerb to kerb and climb only along their
 * length, with junctions level both ways. Each rule says how far apart in height two points may be
 * (nothing across a street, up to the steepest grade along it); going round the rules repeatedly
 * moves the grid as little as it takes to satisfy them.
 */
function gradeStreets(atlas, { passes = 800, step = 6, steepest = 0.32 } = {}) {
  const { H, nx, nz, CELL } = atlas, { x0, z0 } = atlas.bounds, cells = [], weights = [], limits = [], at = [0, 0, 0, 0, 0, 0, 0, 0], w = [0, 0, 0, 0, 0, 0, 0, 0];
  let m = 0;
  const corner = (x, z, sign) => {
    const u = clamp((x - x0) / CELL, 0, nx - 1.001), v = clamp((z - z0) / CELL, 0, nz - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * nx + i;
    for (let c = 0; c < 4; c++) {
      const q = k + (c & 1) + (c >> 1) * nx, f = sign * (c & 1 ? a : 1 - a) * (c >> 1 ? b : 1 - b);
      let s = 0; while (s < m && at[s] !== q) s++; if (s < m) w[s] += f; else { at[m] = q; w[m++] = f; }
    }
  };
  const dry = (x, z) => atlas.shore(x, z) > 0;
  const rule = (x, z, cx, cz, limit = 0) => {
    if (!dry(x, z) || !dry(cx, cz)) return;
    m = 0; corner(x, z, 1); corner(cx, cz, -1); let g = 0; for (let s = 0; s < m; s++) g += w[s] * w[s];
    if (g < 1e-6) return;
    for (let s = 0; s < 8; s++) { cells.push(s < m ? at[s] : 0); weights.push(s < m ? w[s] : 0); }
    limits.push(limit, 1 / Math.max(g, 0.05));
  };
  for (const e of atlas.edges) if (!e.deck && !e.crooked) {
    const n = Math.max(1, Math.round(e.len / step)), ds = e.len / n, far = e.hw + e.sw * 0.7; let px, pz;
    for (let i = 0; i <= n; i++) {
      const x = e.A.x + e.dx * ds * i, z = e.A.z + e.dz * ds * i;
      for (const o of [-far, -e.hw * 0.5, e.hw * 0.5, far]) rule(x - e.dz * o, z + e.dx * o, x, z);
      if (i) rule(x, z, px, pz, steepest * ds); px = x; pz = z;
    }
  }
  for (const n of atlas.nodes) if (!n.deck && !n.joint && n.edges.length >= 3) {
    const R = Math.max(...n.edges.map(e => e.hw));
    for (let k = 0; k < 8; k++) rule(n.x + Math.cos(k * Math.PI / 4) * R, n.z + Math.sin(k * Math.PI / 4) * R, n.x, n.z);
  }
  const C = Int32Array.from(cells), W = Float32Array.from(weights), L = Float32Array.from(limits);
  for (let pass = 0; pass < passes; pass++) for (let r = 0; r < L.length / 2; r++) {
    const k = r * 8; let d = 0; for (let s = 0; s < 8; s++) d += W[k + s] * H[C[k + s]];
    const lim = L[r * 2]; if (d > lim) d -= lim; else if (d < -lim) d += lim; else continue;
    d *= L[r * 2 + 1]; for (let s = 0; s < 8; s++) H[C[k + s]] -= d * W[k + s];
  }
}

gradeStreets(atlas);
// Runs of changed cells: cells to skip since the last run, how many follow, then their changes.
const d = Array.from(atlas.H, (h, i) => Math.round((h - raw[i]) / UNIT) || 0), runs = [];
for (let i = 0, last = 0; i < d.length; i++) if (d[i]) {
  let j = i; while (j < d.length && (d[j] || d[j + 1] || d[j + 2])) j++;
  runs.push(i - last, j - i); for (; i < j; i++) runs.push(d[i]); last = i--;
}
writeFileSync(data('grade.json'), JSON.stringify({ _readme: 'Made by tools/build-grade.mjs: changes to the ground that level the streets from kerb to kerb.', nx: atlas.nx, nz: atlas.nz, unit: UNIT, runs }) + '\n');
console.log(`${d.filter(Boolean).length} of ${d.length} grid points moved`);
