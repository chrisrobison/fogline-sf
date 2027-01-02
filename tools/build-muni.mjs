// Turns DataSF's Muni, kerb and speed data into data/muni.json (bus routes and stops) and data/curb.json (meters, parklets, speed limits).
//   node tools/build-muni.mjs
//
// All public domain (PDDL): Muni Simple Routes (9exe-acju), Muni Stops (i28k-bkz6), Parking Meters (8vzz-qzz9),
// Parklet Permits (jczu-j2ku) and Speed Limits per Street Segment (3t7b-gebn).
// Positions come out in tenths of a game metre, already moved to the game's kerbs.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildAtlas } from '../public/js/atlas.js';
import { segPoint, Grid } from '../public/js/math.js';

const data = f => new URL('../public/data/' + f, import.meta.url), read = f => JSON.parse(readFileSync(data(f)));
const atlas = buildAtlas(read('city.json'), read('streets.json'));
const get = async (id, q) => { const res = await fetch(`https://data.sf.gov/resource/${id}.json?` + new URLSearchParams({ $limit: 100000, ...q })); if (!res.ok) throw new Error(`DataSF ${id} answered ${res.status}`); return res.json(); };
const game = (lon, lat) => atlas.proj([(lat - 37) * 1e4, (-lon - 122) * 1e4]);
const dm = v => Math.round(v * 10);

/** The kerb nearest a point, preferring the street the record names: {x, z, yaw (facing the road), e, s, side}. */
function kerb(x, z, street, out) {
  let best = null, score = 1e9;
  atlas.edgeGrid.near(x, z, 30, e => {
    if (e.deck || e.fwy || !e.sw) return; const p = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z), named = e.name && street.toLowerCase().startsWith(e.name.toLowerCase().split(' ')[0] + ' '), s = p.d + (named ? 0 : 40);
    if (p.d < (named ? 30 : 12) && s < score) { score = s; best = { e, p }; }
  });
  if (!best) return null;
  const { e, p } = best, side = (x - p.x) * -e.dz + (z - p.z) * e.dx < 0 ? -1 : 1;
  // Keep clear of the junction, where this kerb would be in the cross street.
  const s = Math.max(e.trimA + 1.5, Math.min(e.len - e.trimB - 1.5, p.t * e.len)); if (e.len - e.trimA - e.trimB < 3) return null;
  const o = (e.hw + out) * side, X = e.A.x + e.dx * s - e.dz * o, Z = e.A.z + e.dz * s + e.dx * o;
  let clash = atlas.shore(X, Z) < 1; atlas.edgeGrid.near(X, Z, 14, q => { if (q !== e && !q.deck && segPoint(X, Z, q.A.x, q.A.z, q.B.x, q.B.z).d < q.hw + 0.4) clash = true; });
  return clash ? null : { x: X, z: Z, yaw: Math.atan2(e.dz * side, e.dx * side), e, s, side };
}

// --- routes --------------------------------------------------------------------------------------
const RAIL = new Set(['C', 'F', 'J', 'K', 'L', 'M', 'N', 'T', 'PH', 'PM']);        // on stop signs, but not driven by buses
const patterns = (await get('9exe-acju', {})).filter(r => r.pattern_type === 'F' && r.shape);
/** Drop points that add less than `tol` metres of shape. */
const simplify = (p, tol) => {
  if (p.length < 3) return p; let far = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) { const d = segPoint(...p[i], ...p[0], ...p.at(-1)).d; if (d > far) far = d, at = i; }
  return far > tol ? [...simplify(p.slice(0, at + 1), tol).slice(0, -1), ...simplify(p.slice(at), tol)] : [p[0], p.at(-1)];
};
const lines = patterns.map(r => {
  const parts = (r.shape.type === 'MultiLineString' ? r.shape.coordinates : [r.shape.coordinates]).map(l => l.map(([lon, lat]) => game(lon, lat)));
  // Join the pieces end to end, longest run first.
  let path = parts.shift(); const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  while (parts.length) {
    let best = null; parts.forEach((q, i) => { for (const [d, join] of [[gap(path.at(-1), q[0]), () => path.concat(q)], [gap(path.at(-1), q.at(-1)), () => path.concat([...q].reverse())], [gap(q.at(-1), path[0]), () => q.concat(path)], [gap(q[0], path[0]), () => [...q].reverse().concat(path)]]) if (!best || d < best.d) best = { d, i, join }; });
    path = best.join(); parts.splice(best.i, 1);
  }
  return { name: r.route_name.replace(/BUS$/, ''), bus: !RAIL.has(r.route_name) && !/BUS$/.test(r.route_name) && !/^9[01]$/.test(r.route_name), pts: simplify(path, 0.8) };
});
const routes = lines.filter(l => l.bus);

// --- stops ---------------------------------------------------------------------------------------
const passes = new Grid(40);
for (const l of lines) for (let i = 0; i + 1 < l.pts.length; i++) { const [ax, az] = l.pts[i], [bx, bz] = l.pts[i + 1]; passes.add({ ax, az, bx, bz, name: l.name }, Math.min(ax, bx) - 9, Math.min(az, bz) - 9, Math.max(ax, bx) + 9, Math.max(az, bz) + 9); }
const order = (a, b) => (parseInt(a) || 999) - (parseInt(b) || 999) || a.localeCompare(b);
const stops = [];
for (const q of await get('i28k-bkz6', {})) {
  const [x, z] = game(+q.longitude, +q.latitude), street = (q.onstreet || q.stopname || '') + ' ', at = kerb(x, z, street, 0.55); if (!at) continue;
  const served = new Set(); passes.near(x, z, 9, s => { if (segPoint(x, z, s.ax, s.az, s.bx, s.bz).d < 9) served.add(s.name); });
  if (!served.size || stops.some(o => Math.hypot(o.x - at.x, o.z - at.z) < 5)) continue;
  stops.push({ ...at, shelter: q.shelter === '1' && at.e.sw > 2 ? 1 : 0, served: [...served].sort(order) });
}
writeFileSync(data('muni.json'), JSON.stringify({ _readme: 'Made by tools/build-muni.mjs from DataSF Muni routes and stops (PDDL). Tenths of a game metre. routes: [name, [x, z, ...]] in the direction of travel; stops: [x, z, yaw x100, shelter, routes].',
  routes: routes.map(l => [l.name, l.pts.flatMap(([x, z]) => [dm(x), dm(z)])]), stops: stops.map(s => [dm(s.x), dm(s.z), Math.round(s.yaw * 100), s.shelter, s.served.join(' ')]) }));

// --- meters --------------------------------------------------------------------------------------
const CAPS = ['Grey', 'Green', 'Yellow', 'Red', 'Black'];
const meters = [], taken = new Grid(10);
for (const q of await get('8vzz-qzz9', { $select: 'longitude,latitude,street_name,cap_color', $where: "on_offstreet_type='ON' AND active_meter_flag='M'" })) {
  const at = kerb(...game(+q.longitude, +q.latitude), (q.street_name || '').replace(/^0/, '') + ' ', 0.35); if (!at) continue;
  // The city is half size, so about every other space has room for its meter.
  if (taken.near(at.x, at.z, 3.2, o => Math.hypot(o.x - at.x, o.z - at.z) < 3.2) || stops.some(o => o.e === at.e && Math.hypot(o.x - at.x, o.z - at.z) < 6)) continue;
  taken.add(at, at.x, at.z, at.x, at.z); meters.push([dm(at.x), dm(at.z), Math.round(at.yaw * 100), Math.max(0, CAPS.indexOf(q.cap_color))]);
}

// --- parklets ------------------------------------------------------------------------------------
const parklets = [];
for (const q of await get('jczu-j2ku', {})) {
  // A parklet stands in the parking lane, on the road side of the kerb.
  const at = q.longitude && kerb(...game(+q.longitude, +q.latitude), (q.street_name || '') + ' ', -1.05); if (!at || at.e.w === 0 || at.e.len - at.e.trimA - at.e.trimB < 8) continue;
  if (!parklets.some(o => Math.hypot(o[0] / 10 - at.x, o[1] / 10 - at.z) < 7)) parklets.push([dm(at.x), dm(at.z), Math.round(at.yaw * 100)]);
}

// --- speed limits --------------------------------------------------------------------------------
const posted = new Grid(30);
for (const q of await get('3t7b-gebn', { $select: 'speedlimit,shape', $where: 'speedlimit>0 AND speedlimit<70' })) for (const line of q.shape?.coordinates || []) {
  const pts = line.map(([lon, lat]) => game(lon, lat));
  for (let i = 0; i + 1 < pts.length; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; posted.add({ ax, az, bx, bz, mph: +q.speedlimit }, Math.min(ax, bx) - 8, Math.min(az, bz) - 8, Math.max(ax, bx) + 8, Math.max(az, bz) + 8); }
}
const limits = [];
for (const e of atlas.edges) {
  if (e.fwy || e.deck) continue; const x = (e.A.x + e.B.x) / 2, z = (e.A.z + e.B.z) / 2; let best = null, d = 8;
  posted.near(x, z, 8, s => { const p = segPoint(x, z, s.ax, s.az, s.bx, s.bz), l = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1; if (p.d < d && Math.abs((s.bx - s.ax) * e.dx + (s.bz - s.az) * e.dz) / l > 0.9) d = p.d, best = s.mph; });
  if (best && best !== 25) limits.push([dm(x), dm(z), best]);
}
writeFileSync(data('curb.json'), JSON.stringify({ _readme: 'Made by tools/build-muni.mjs from DataSF parking meters, parklet permits and speed limits (PDDL). Tenths of a game metre. meters: [x, z, yaw x100, cap]; parklets: [x, z, yaw x100]; limits: [x, z of a street piece\'s middle, mph] where not 25.', meters, parklets, limits }));
console.log(`${routes.length} bus route directions, ${stops.length} stops (${stops.filter(s => s.shelter).length} sheltered), ${meters.length} meters, ${parklets.length} parklets, ${limits.length} street pieces not 25 mph`);
