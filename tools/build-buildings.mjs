// Turns public building data into the two files the game loads. Only needed to refresh or widen the area.
//   node tools/build-buildings.mjs datasf.json building.geojson building_part.geojson
//
// datasf.json   https://data.sf.gov/resource/ynuv-fyni.json?$select=area_id,hgt_median_m,shape&$limit=200000   (public domain, PDDL)
// *.geojson     Overture Maps "building" and "building_part" for the same area (OpenStreetMap contributors, ODbL)
//
// The two sources go to separate files because their licences differ. Coordinates are baked against streets.json: the
// game's streets are wider than half scale, so each block is squeezed to fit. Run this again if the streets change.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildAtlas, inside } from '../public/js/atlas.js';
import { segPoint, clamp } from '../public/js/math.js';

const AREA = { south: 37.777, north: 37.8085, west: -122.4225, east: -122.387 };   // Van Ness to the Bay, the Wharf to the ballpark
const SMALL = 6.5;          // narrower than this at half scale and a house looks like a toy: the game makes its own instead
const CELL = 20;            // grid of small-building heights
const ROW = [2.9, 5.2, 7];  // real distance from centreline to building front at half scale, by road class

const [cityFile, osmFile, partFile] = process.argv.slice(2); if (!partFile) { console.error('Usage: node tools/build-buildings.mjs datasf.json building.geojson building_part.geojson'); process.exit(1); }
const data = f => new URL('../public/data/' + f, import.meta.url), read = f => JSON.parse(readFileSync(f)), atlas = buildAtlas(read(data('city.json')), read(data('streets.json')));
const project = ([lon, lat]) => atlas.proj([(lat - 37) * 1e4, (-lon - 122) * 1e4]), [ax, az] = project([AREA.west, AREA.north]), [bx, bz] = project([AREA.east, AREA.south]);

/** Heights shrink more the taller they are, so towers keep their proportions at half scale while shops stay enterable. */
const height = h => h * (0.55 + 0.35 * Math.exp(-h / 25));
const area = p => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const centre = p => { let x = 0, z = 0, s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = a[0] * b[1] - b[0] * a[1]; x += (a[0] + b[0]) * c; z += (a[1] + b[1]) * c; s += c; } return Math.abs(s) < 1e-6 ? p[0] : [x / 3 / s, z / 3 / s]; };
const narrow = p => { let best = [1e9, 0]; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t), u = p.map(q => q[0] * c + q[1] * s), v = p.map(q => q[1] * c - q[0] * s), W = Math.max(...u) - Math.min(...u), D = Math.max(...v) - Math.min(...v); if (W * D < best[0]) best = [W * D, Math.min(W, D)]; } return best[1]; };
/** Douglas-Peucker on a closed ring. */
function simplify(p, tol) {
  const keep = (i, j, out) => { let m = tol, k = -1; for (let q = i + 1; q < j; q++) { const d = segPoint(...p[q], ...p[i], ...p[j % p.length]).d; if (d > m) m = d, k = q; } if (k > 0) { keep(i, k, out); out.push(k); keep(k, j, out); } };
  let far = 0, fd = 0; p.forEach((q, i) => { const d = Math.hypot(q[0] - p[0][0], q[1] - p[0][1]); if (d > fd) fd = d, far = i; }); if (!far) return [];
  const o = [0]; keep(0, far, o); o.push(far); keep(far, p.length, o); return o.map(i => p[i]);
}
const ring = c => { const p = c.map(project); if (Math.hypot(p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]) < 0.01) p.pop(); const s = p.length > 2 ? simplify(p, 0.35) : []; return s.length > 2 ? s : null; };
const rings = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(c => ring(c[0])).filter(Boolean);

/** Move a point away from the streets around it: right at the kerb, fading to nothing towards the middle of the block. */
function squeeze([x, z]) {
  const near = new Map(); atlas.edgeGrid.near(x, z, 26, e => { if (e.deck) return; const q = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z), o = near.get(e.name); if (!o || q.d < o.d) near.set(e.name, { ...q, e }); });
  let dx = 0, dz = 0; for (const { d, e, x: qx, z: qz } of near.values()) { const from = ROW[e.w], to = e.hw + e.sw + 0.15, m = (to - from) * clamp(1 - (d - from) / 16, 0, 1) + (d < from ? from - d : 0); if (m > 0 && d > 0.05) { dx += (x - qx) / d * m; dz += (z - qz) / d * m; } }
  return [x + dx, z + dz];
}
function blocked(p) {
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
    for (let k = 0; k < n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n; if (atlas.edgeGrid.near(x, z, 14, e => segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z).d < e.hw + (e.fwy ? 1.5 : e.sw - 0.4))) return true; } }
  const [cx, cz] = centre(p); return !!atlas.edgeGrid.near(cx, cz, 30, e => { for (const t of [0, 0.5, 1]) if (inside(p, e.A.x + (e.B.x - e.A.x) * t, e.A.z + (e.B.z - e.A.z) * t)) return true; });
}
const shrink = (p, [cx, cz], k) => p.map(([x, z]) => [cx + (x - cx) * k, cz + (z - cz) * k]);
/** Squeeze a group of shapes that belong together, then shrink until it clears every road. Null if it never does. */
function fit(shapes) {
  let s = shapes.map(p => p.map(squeeze)); const c = centre(s[0]); if (atlas.shore(...c) < 10 || atlas.parkAt(...c)) return null;
  for (let k = 0; k < 7; k++) { if (!s.some(blocked)) return s; s = s.map(p => shrink(p, c, 0.94)); } return null;
}
const pack = (p, h, base, group) => { const o = [Math.round(h * 10), Math.round(base * 10), group]; let x = 0, z = 0; for (const q of p) { const X = Math.round(q[0] * 10), Z = Math.round(q[1] * 10); o.push(X - x, Z - z); x = X; z = Z; } return o; };
const within = ([x, z]) => x > ax && x < bx && z > az && z < bz;

// --- the city's own survey ---------------------------------------------------------------
const city = []; for (const b of read(cityFile)) if (b.shape && +b.hgt_median_m > 2) for (const c of b.shape.coordinates) { const [lon, lat] = c[0][0]; if (lon < AREA.west - 0.002 || lon > AREA.east + 0.002 || lat < AREA.south - 0.002 || lat > AREA.north + 0.002) continue; const p = ring(c[0]); if (!p) continue; const m = centre(p); if (within(m)) city.push({ p, h: +b.hgt_median_m, m }); }

// --- OpenStreetMap: detailed towers, and anything tall the survey is too old to know ---------
const parts = new Map(); for (const f of read(partFile).features) { const q = f.properties, h = q.height ?? (q.num_floors ? q.num_floors * 3.6 : 0); if (h > 2) for (const p of rings(f.geometry)) { if (!parts.has(q.building_id)) parts.set(q.building_id, []); parts.get(q.building_id).push({ p, h, base: q.min_height || 0 }); } }
const osm = [], names = [];
for (const f of read(osmFile).features) {
  const q = f.properties, H = q.height || 0, outline = rings(f.geometry)[0]; if (!outline || q.min_height > 3) continue; const m = centre(outline); if (!within(m)) continue;
  const old = city.filter(b => inside(outline, ...b.m) || inside(b.p, ...m)), known = Math.max(0, ...old.map(b => b.h)), detail = (parts.get(q.id) || []).filter(d => Math.abs(area(d.p)) > 4).sort((a, b) => a.base - b.base || b.h - a.h);
  if (!(detail.length > 1 && Math.max(H, ...detail.map(d => d.h)) > 25) && !(H > 38 && known < H * 0.6)) continue; if (Math.abs(area(outline)) < 40) continue;
  const floor = detail.filter(d => d.base < 3).reduce((s, d) => s + Math.abs(area(d.p)), 0), shapes = [...detail];
  if (floor < Math.abs(area(outline)) * 0.7) shapes.unshift({ p: outline, h: detail.length ? Math.max(6, Math.min(known || 1e9, ...detail.map(d => d.h))) : H, base: 0 });
  osm.push({ shapes, outline }); names.push(q.name || '?'); for (const b of old) b.gone = true;
}

// --- write ----------------------------------------------------------------------------------
let dropped = 0; const taken = [], rows = [], osmRows = [], gw = Math.ceil((bx - ax) / CELL), gd = Math.ceil((bz - az) / CELL), sum = new Float32Array(gw * gd), weight = new Float32Array(gw * gd);
osm.forEach((o, i) => { const s = fit([o.outline, ...o.shapes.map(d => d.p)]); if (!s) { dropped++; return; } o.shapes.forEach((d, k) => osmRows.push(pack(s[k + 1], height(d.h), d.base ? height(d.base) : 0, i))); });
let n = 0; for (const b of city) if (!b.gone) {
  const round = b.p.reduce((s, q, i) => { const o = b.p[(i + 1) % b.p.length]; return s + Math.hypot(o[0] - q[0], o[1] - q[1]); }, 0); if (atlas.shore(...b.m) < 90 && Math.abs(area(b.p)) * 16 < round * round * 0.17) continue;   // fishing piers are not buildings
  if (narrow(b.p) >= SMALL) { const s = fit([b.p]); if (s && narrow(s[0]) >= SMALL * 0.8) { rows.push(pack(s[0], height(b.h), 0, n++)); continue; } dropped++; }
  const [x, z] = squeeze(b.m), i = Math.floor((x - ax) / CELL), j = Math.floor((z - az) / CELL), a = Math.abs(area(b.p)); if (i >= 0 && j >= 0 && i < gw && j < gd) { sum[j * gw + i] += height(b.h) * a; weight[j * gw + i] += a; }
}
const file = (f, readme, extra, list) => { const s = '{\n"_readme": ' + JSON.stringify(readme) + ',\n' + Object.entries(extra).map(([k, v]) => `"${k}": ${JSON.stringify(v)},\n`).join('') + '"rows": [\n' + list.map(r => JSON.stringify(r)).join(',\n') + '\n]}\n'; writeFileSync(data(f), s); console.log(f, list.length, 'shapes', (s.length / 1024).toFixed(0) + ' KB'); };
const format = 'Made by tools/build-buildings.mjs. Rows: [height, start height above ground, building number, x, z, dx, dz, ...] in tenths of a game metre. ';
file('buildings.json', format + 'Larger buildings from DataSF Building Footprints (public domain, PDDL). low: heights of the small ones on a grid, 0 where nothing stands.', { area: [ax, az, bx, bz].map(v => +v.toFixed(1)), cell: CELL, across: gw, low: [...sum].map((v, i) => (weight[i] ? Math.round(v / weight[i] * 10) : 0)) }, rows);
file('buildings-osm.json', format + 'Newer and more detailed towers. (c) OpenStreetMap contributors, via Overture Maps, under the Open Database License (ODbL) 1.0.', {}, osmRows);
console.log({ surveyed: city.length, osmBuildings: osm.length, dropped }); console.log(names.filter(s => s !== '?').join(', '));
