// Hand-placed landmarks. Each returns instances of unit meshes plus boxes the city generator must keep clear.
import { mat, pose, segPoint, TAU } from './math.js';
import { box } from './city.js';

export function buildLandmarks(atlas) {
  const inst = [], reserved = [], glows = [];
  const put = (mesh, x, y, z, yaw, sx, sy, sz, col, o = {}) => inst.push({ mesh, x, z, m: pose(mat(), x, y, z, yaw, o.pitch || 0, o.roll || 0, sx, sy, sz), t: [...col, o.glow || 0], p: [0, 0, 0, o.win || 0] });
  const clear = (x, z) => { let d = 60; atlas.edgeGrid.near(x, z, 60, e => { d = Math.min(d, segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z).d - e.hw - e.sw * 0.5); }); return d; };
  /** Ground at a place. With a radius, shuffle to the nearest spot in a block with that much room. */
  const at = (lat, lon, r = 0) => {
    const [x, z] = atlas.proj([lat, lon]); let best = [x, z], score = r ? Math.min(clear(x, z), r) : 0;
    if (r) for (let k = 1; k < 420 && score < r; k++) { const a = k * 2.4, q = Math.sqrt(k) * 5, u = x + Math.cos(a) * q, v = z + Math.sin(a) * q; if (atlas.shore(u, v) < 14) continue; const c = Math.min(clear(u, v), r); if (c > score + 0.5) score = c, best = [u, v]; }
    return [best[0], atlas.terrain(...best), best[1]];
  };
  const keep = (x, z, yaw, w, d, y0, y1, soft) => reserved.push(box(x, z, yaw, w, d, y0, y1, { soft }));
  /** Beam between two points. */
  const beam = (a, b, t, col, o) => { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], h = Math.hypot(dx, dz), L = Math.hypot(h, dy); put('cube', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - t / 2, (a[2] + b[2]) / 2, Math.atan2(dx, -dz), t, t, L, col, { ...o, pitch: Math.atan2(dy, h) }); };
  const orange = [0.78, 0.24, 0.13], steel = [0.62, 0.66, 0.7], cream = [0.9, 0.86, 0.76], red = [0.75, 0.2, 0.16];

  { // The pyramid
    const [x, y, z] = at(7952, 4027, 19); put('pyr', x, y - 1, z, 0.13, 36, 142, 36, [0.93, 0.92, 0.88], { win: 0.9 });
    for (const s of [-1, 1]) put('cube', x + s * 5.4, y + 62, z, 0.13, 3.5, 44, 7, [0.9, 0.89, 0.86]); put('pyr', x, y + 118, z, 0.13, 6.5, 27, 6.5, [0.8, 0.84, 0.86], { glow: 1.5 }); keep(x, z, 0.13, 32, 32, -5, y + 90);
  }
  { // The tall one
    const [x, y, z] = at(7898, 3969, 19); put('taper', x, y - 1, z, -0.75, 36, 168, 36, [0.72, 0.79, 0.84], { win: 0.8 }); put('cyl', x, y + 158, z, 0, 22.5, 11, 22.5, [0.75, 0.85, 0.95], { glow: 1.4 }); keep(x, z, -0.75, 33, 33, -5, y + 168);
  }
  { // Tower on Telegraph Hill
    const [x, y, z] = at(8024, 4058, 9); put('cyl', x, y - 2, z, 0, 15, 4, 15, cream); put('cyl', x, y, z, 0, 9, 32, 9, cream, { glow: 0.5 }); put('cyl', x, y + 32, z, 0, 8, 5, 8, [0.75, 0.71, 0.62], { win: 1, glow: 0.7 }); put('cyl', x, y + 37, z, 0, 9, 1, 9, cream); keep(x, z, 0, 14, 14, -5, y + 38);
  }
  let ferry;
  { // Ferry terminal and clock tower
    const [x, y, z] = at(7957, 3932, 10), yaw = 0.72 + Math.PI; ferry = [x, z]; const c = Math.cos(yaw), s = Math.sin(yaw);
    put('cube', x, y - 2, z, yaw, 88, 13, 17, cream, { win: 0.8 }); put('cube', x, y + 11, z, yaw, 92, 1, 19, [0.55, 0.56, 0.55]);
    put('cube', x, y, z, yaw, 9, 38, 9, cream, { glow: 0.25 }); put('cube', x, y + 38, z, yaw, 7, 8, 7, cream, { win: 1 }); put('cube', x, y + 46, z, yaw, 5, 6, 5, cream, { glow: 0.8 }); put('pyr', x, y + 52, z, yaw, 5, 8, 5, [0.5, 0.55, 0.5]);
    for (const k of [-1, 1]) { put('cube', x + s * k * 4.6, y + 29, z - c * k * 4.6, yaw, 6, 6, 0.4, [1, 1, 0.95], { glow: 1.6 }); put('cube', x + s * k * 4.9, y + 32, z - c * k * 4.9, yaw, 0.35, 2.4, 0.2, [0.1, 0.1, 0.1]); put('cube', x + s * k * 4.9 + c * 0.8, y + 31.8, z - c * k * 4.9 + s * 0.8, yaw, 1.7, 0.35, 0.2, [0.1, 0.1, 0.1]); }
    keep(x, z, yaw, 90, 18, -5, y + 14);
  }
  { // Three-legged antenna tower
    const [x, y, z] = at(7552, 4527, 20); const P = (k, r, h) => [x + Math.cos(k / 3 * TAU) * r, y + h, z + Math.sin(k / 3 * TAU) * r], lv = [[0, 17], [32, 12], [64, 8.5], [96, 10.5], [142, 11.5]];
    for (let k = 0; k < 3; k++) for (let j = 0; j < 4; j++) { const col = j % 2 ? [0.92, 0.92, 0.9] : red; beam(P(k, lv[j][1], lv[j][0]), P(k, lv[j + 1][1], lv[j + 1][0]), j > 2 ? 1.1 : 2.2, col); if (j) beam(P(k, lv[j][1], lv[j][0]), P(k + 1, lv[j][1], lv[j][0]), 2, col); if (j < 3) beam(P(k, lv[j][1], lv[j][0]), P(k + 1, lv[j + 1][1], lv[j + 1][0]), 0.6, col); }
    for (let k = 0; k < 3; k++) glows.push([...P(k, 11.5, 143), 5, [1, 0.1, 0.05], 'blink'], [...P(k, 10.5, 96), 4, [1, 0.1, 0.05], 'blink']); keep(x, z, 0, 38, 38, -5, y + 10);
  }
  { // City Hall
    const [x, y, z] = at(7793, 4193, 25), yaw = Math.PI / 2 - 0.15; put('cube', x, y - 2, z, yaw, 50, 18, 27, cream, { win: 0.7 }); put('cube', x, y + 16, z, yaw, 20, 5, 20, cream);
    for (let k = -4; k <= 4; k++) put('cyl', x + Math.sin(yaw) * 15 + Math.cos(yaw) * k * 2.6, y, z - Math.cos(yaw) * 15 + Math.sin(yaw) * k * 2.6, 0, 1.3, 14, 1.3, cream);
    put('cyl', x, y + 21, z, 0, 17, 11, 17, cream, { win: 0.9, glow: 0.2 }); put('dome', x, y + 32, z, 0, 18, 12, 18, [0.42, 0.5, 0.52], { glow: 0.4 }); put('cyl', x, y + 43, z, 0, 3, 5, 3, [0.86, 0.7, 0.3], { glow: 1 }); put('cone', x, y + 48, z, 0, 2.5, 6, 2.5, [0.86, 0.7, 0.3], { glow: 1 }); keep(x, z, yaw, 52, 32, -5, y + 20);
  }
  { // Rotunda by the lagoon
    const [x, y, z] = at(8020, 4484, 36), clay = [0.8, 0.6, 0.45]; put('cyl', x, y - 1, z, 0, 26, 1.8, 26, clay);
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU, X = x + Math.cos(a) * 10, Z = z + Math.sin(a) * 10; put('cube', X, y, Z, a, 3, 17, 3, clay, { glow: 0.3 }); reserved.push(box(X, Z, a, 3, 3, -5, y + 17)); }
    put('cyl', x, y + 15, z, 0, 25, 6, 25, clay); put('cyl', x, y + 21, z, 0, 22, 2, 22, [0.72, 0.52, 0.4]); put('dome', x, y + 23, z, 0, 21, 9, 21, [0.78, 0.5, 0.33], { glow: 0.4 });
    for (let k = -5; k <= 5; k++) { const a = Math.PI + k * 0.17, X = x + Math.cos(a) * 34, Z = z + Math.sin(a) * 34; put('cyl', X, y, Z, 0, 1.6, 10, 1.6, clay); put('cube', X, y + 10, Z, a, 2.5, 1.5, 6.5, clay); } keep(x, z, 0, 30, 30, -5, 0, true);
  }
  { // Waterfront ballpark
    const [x, y, z] = at(7786, 3893, 40), brick = [0.62, 0.33, 0.25]; put('cyl', x, y - 0.8, z, 0, 60, 1, 60, [0.24, 0.46, 0.2]); put('cube', x - 6, y + 0.1, z - 6, 0.78, 17, 0.15, 17, [0.62, 0.42, 0.28]);
    for (let k = 0; k < 20; k++) { const a = k / 20 * TAU; if (k > 0 && k < 5) continue; const h = 11 + 9 * Math.max(0, -Math.cos(a - 0.4)), X = x + Math.cos(a) * 34, Z = z + Math.sin(a) * 34, yaw = a + Math.PI / 2; put('cube', X, y - 2, Z, yaw, 11.2, h + 2, 8, brick, { win: 0.7 }); put('cube', x + Math.cos(a) * 29, y, z + Math.sin(a) * 29, yaw, 9.5, h * 0.5, 5, [0.2, 0.33, 0.28]); reserved.push(box(X, Z, yaw, 11.2, 8, -5, y + h)); }
    for (const a of [0.9, 2.4, 3.6, 5]) { const X = x + Math.cos(a) * 40, Z = z + Math.sin(a) * 40; put('cube', X, y, Z, a, 0.9, 34, 0.9, steel); put('cube', X, y + 32, Z, a + Math.PI / 2, 9, 5, 0.8, [0.9, 0.9, 0.9], { glow: 2 }); } keep(x, z, 0, 74, 74, -5, 0, true);
  }
  { // Wheel in the park
    const [x, y, z] = at(7703, 4680, 18), R = 15; for (let k = 0; k < 20; k++) { const a = k / 20 * TAU, b = (k + 1) / 20 * TAU, P = (q, o) => [x + Math.cos(q) * R, y + R + 3 + Math.sin(q) * R, z + o]; for (const o of [-1, 1]) beam(P(a, o), P(b, o), 0.35, [0.95, 0.95, 0.95], { glow: 1.2 }); if (k % 2) beam([x, y + R + 3, z], P(a, 0), 0.2, [0.9, 0.9, 0.9]); put('cube', x + Math.cos(a) * R, y + R + 1 + Math.sin(a) * R, z, 0, 1.6, 2, 2, [[0.8, 0.25, 0.2], [0.2, 0.5, 0.6], [0.9, 0.7, 0.25]][k % 3], { glow: 0.6 }); }
    for (const o of [-3, 3]) for (const s of [-8, 8]) beam([x + s, y, z + o], [x, y + R + 3, z + o * 0.6], 0.6, [0.9, 0.9, 0.9]); keep(x, z, 0, 18, 8, -5, y + 6);
  }
  { // Windmill
    const [x, y, z] = at(7705, 5095, 8); put('cyl', x, y - 1, z, 0, 10, 6, 10, [0.55, 0.52, 0.47]); put('cone', x, y + 5, z, 0, 9, 24, 9, [0.42, 0.32, 0.25]); put('dome', x, y + 15, z, 0, 5.5, 4, 5.5, [0.5, 0.56, 0.5]);
    for (let k = 0; k < 4; k++) { const a = k * TAU / 4 + 0.5; beam([x - 3.6, y + 16, z], [x - 3.6, y + 16 + Math.sin(a) * 13, z + Math.cos(a) * 13], 0.8, [0.92, 0.9, 0.85]); } keep(x, z, 0, 9, 9, -5, y + 20);
  }
  { // Restaurant on the cliff
    const [x, y, z] = at(7784, 5140, 14); put('cube', x, y - 9, z, 0.1, 15, 17, 34, [0.94, 0.93, 0.9], { win: 0.8 }); put('cube', x, y + 8, z, 0.1, 17, 0.8, 36, [0.5, 0.52, 0.55]); keep(x, z, 0.1, 15, 34, -9, y + 8);
  }
  { // The Rock
    const [x, y, z] = at(8268, 4230); put('cube', x, y - 3, z, 0.4, 46, 14, 17, [0.76, 0.72, 0.62], { win: 0.9 }); put('cube', x - 26, y - 6, z - 14, 0.4, 16, 12, 12, [0.7, 0.66, 0.58], { win: 0.9 }); put('cyl', x + 28, y - 4, z + 9, 0, 4, 24, 4, [0.92, 0.92, 0.9]); put('cyl', x + 28, y + 20, z + 9, 0, 4.6, 2, 4.6, [0.3, 0.3, 0.3], { glow: 2 }); glows.push([x + 28, y + 22, z + 9, 16, [1, 0.95, 0.8], 'sweep']);
  }
  { // Gate on Grant
    const g = atlas.edges.filter(e => e.name === 'Grant Ave').sort((a, b) => Math.abs((a.A.z + a.B.z) / 2 - at(7906, 4056)[2]) - Math.abs((b.A.z + b.B.z) / 2 - at(7906, 4056)[2]))[0];
    if (g) { const s = g.A.z > g.B.z ? g.trimA + 5 : g.len - g.trimB - 5, x = g.A.x + g.dx * s, z = g.A.z + g.dz * s, y = atlas.terrain(x, z), jade = [0.16, 0.45, 0.36];
      for (const k of [-1, 1]) { const o = (g.hw + 0.9) * k, X = x - g.dz * o, Z = z + g.dx * o; put('cube', X, y - 1, Z, g.yaw, 1.3, 7.5, 1.6, [0.72, 0.68, 0.6]); reserved.push(box(X, Z, g.yaw, 1.3, 1.6, -5, y + 7)); }
      put('cube', x, y + 6, z, g.yaw, 14.5, 0.9, 1.4, [0.7, 0.14, 0.12], { glow: 0.6 }); put('cube', x, y + 6.9, z, g.yaw, 17, 0.5, 4, jade); put('cube', x, y + 7.4, z, g.yaw, 10, 1.1, 1.4, [0.75, 0.55, 0.2], { glow: 0.5 }); put('cube', x, y + 8.5, z, g.yaw, 12, 0.5, 3.6, jade); put('cube', x, y + 9, z, g.yaw, 8, 0.6, 1.2, jade); }
  }
  // Pier sheds along the northeast waterfront.
  const piers = []; for (const e of atlas.edges.filter(q => q.name === 'The Embarcadero')) for (let k = 0; k * 62 - e.phase < e.len; k++) {
    const s = k * 62 - e.phase; if (s < 0) continue; for (const sx of [-1, 1]) { let o = 16; const P = q => [e.A.x + e.dx * s - e.dz * q * sx, e.A.z + e.dz * s + e.dx * q * sx];
      while (o < 75 && atlas.shore(...P(o)) > 3) o += 3; if (o >= 75) continue; const [x, z] = P(o + 36), yaw = e.yaw + Math.PI / 2; if (atlas.shore(x, z) > -18 || piers.some(p => Math.hypot(p[0] - x, p[1] - z) < 50) || Math.hypot(x - ferry[0], z - ferry[1]) < 85) continue; piers.push([x, z]);
      put('cube', x, -2, z, yaw, 26, 3.4, 76, [0.45, 0.43, 0.4]); put('cube', x, 1.4, z, yaw, 20, 8, 66, [0.86, 0.85, 0.8], { win: 0.6 }); put('cube', x, 9.4, z, yaw, 21, 0.8, 67, [0.5, 0.52, 0.52]); }
  }
  for (let k = 0; k < 14; k++) { const a = k * 2.399, x = atlas.bounds.x1 - 700 + Math.cos(a) * 600, z = -1500 + k * 260; if (atlas.shore(x, z) < -60) inst.push({ mesh: 'boat', x, z, m: pose(mat(), x, 0, z, a, 0, 0, 1.4), t: [0.92, 0.92, 0.9, 0.2], p: [0, 0, 0, 0] }); }
  for (let k = 0; k < 9; k++) { const x = -1350 + k * 480, z = -2800 + (k * 137 % 600); if (atlas.shore(x, z) < -40) inst.push({ mesh: 'boat', x, z, m: pose(mat(), x, 0, z, k * 1.7, 0, 0, 1), t: [0.92, 0.92, 0.9, 0.2], p: [0, 0, 0, 0] }); }

  suspension('Golden Gate Bridge', [[8143, 0], [8214, 0]], 150, orange, 1);
  suspension('Bay Bridge', [[7905, 0], [7945, 0], [7988, 0], [8030, 0], [8070, 0]], 98, steel, 0);

  function suspension(name, towers, top, col, art) {
    const edges = atlas.edges.filter(e => e.name === name && e.deck), lit = { glow: art ? 0.35 : 0.5 };
    const pt = z => { for (const e of edges) { const t = (z - e.A.z) / (e.B.z - e.A.z); if (t >= 0 && t <= 1) return { x: e.A.x + (e.B.x - e.A.x) * t, y: e.A.y + (e.B.y - e.A.y) * t, z, e }; } return null; };
    const O = (p, o) => [p.x - p.e.dz * o, p.z + p.e.dx * o], hw = edges[0].hw + 1.7, T = towers.map(([lat]) => pt(atlas.proj([lat, 0])[1])).filter(Boolean);
    for (const e of edges) { const steps = Math.ceil(e.len / 12); for (let i = 0; i < steps; i++) { const a = i / steps, b = (i + 1) / steps, P = (t, o, dy) => [e.A.x + (e.B.x - e.A.x) * t - e.dz * o, e.A.y + (e.B.y - e.A.y) * t + dy, e.A.z + (e.B.z - e.A.z) * t + e.dx * o];
      for (const o of [-hw, hw]) { beam(P(a, o, 1.1), P(b, o, 1.1), 0.22, col, lit); beam(P(a, o, 0.55), P(b, o, 0.55), 0.12, col); beam(P(a, o, -2.4), P(b, o, -2.4), 0.6, col); beam(P(a, o, i % 2 ? -0.2 : -4), P(b, o, i % 2 ? -4 : -0.2), 0.35, col); }
      beam(P(a, 0, -0.75), P(b, 0, -0.75), 0.2, col); put('cube', ...((q) => [q[0], q[1] - 1.3, q[2]])(P((a + b) / 2, 0, 0)), e.yaw, hw * 2, 1, e.len / steps + 0.4, [0.35, 0.35, 0.36]); } }
    for (const t of T) { const yaw = t.e.yaw; for (const s of [-1, 1]) { const [X, Z] = O(t, s * (hw + 1)); let w = art ? 4.6 : 3.4; for (let k = 0; k < 4; k++) { const y0 = k ? t.y + (top - t.y) * (k - 1) / 3 : -4, y1 = t.y + (top - t.y) * k / 3; put('cube', X, y0, Z, yaw, w * 0.75, y1 - y0, w, col, lit); w *= 0.88; } reserved.push(box(X, Z, yaw, 3.4, 4.6, t.y - 3, top)); put('cube', X, -6, Z, yaw, 9, 9, 12, [0.6, 0.58, 0.55]); }
      for (let k = 1; k <= (art ? 4 : 3); k++) put('cube', t.x, t.y + (top - t.y) * k / (art ? 4 : 3) - (art ? 6 : 3), t.z, yaw, hw * 2 + 2, art ? 5.5 : 2.5, art ? 2.6 : 2, col, lit); glows.push([t.x, top + 2, t.z, 7, [1, 0.12, 0.05], 'blink']); }
    // Main cables: a parabola between towers, straight to the anchors.
    const ends = [edges[0], edges.at(-1)].map((e, i) => { const n = i ? e.B : e.A; return { x: n.x, y: n.y + 1, z: n.z, e }; });
    const st = [ends[0], ...T, ends[1]].sort((p, q) => p.z - q.z);
    for (let k = 0; k + 1 < st.length; k++) { const a = st[k], b = st[k + 1], mid = T.includes(a) && T.includes(b), n = Math.max(6, Math.ceil(Math.abs(b.z - a.z) / 14)), ya = T.includes(a) ? top : a.y, yb = T.includes(b) ? top : b.y; let prev = [];
      for (let i = 0; i <= n; i++) { const t = i / n, p = pt(a.z + (b.z - a.z) * t) || (i ? b : a), sag = 4 * t * (1 - t), y = mid ? top - sag * (top - p.y - 3.5) : ya + (yb - ya) * t - sag * 9; for (const s of [-1, 1]) { const [X, Z] = O(p, s * hw), q = [X, Math.max(y, p.y + 1), Z]; if (prev[s + 1]) beam(prev[s + 1], q, art ? 0.75 : 0.5, col, lit); prev[s + 1] = q; if (y > p.y + 2) beam([X, p.y, Z], [X + 0.01, y, Z], 0.12, col); if (!art && i % 2) glows.push([X, y, Z, 2, [1, 0.95, 0.85], 'steady']); } } }
  }
  return { inst, reserved, glows };
}
