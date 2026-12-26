// Turns San Francisco's official centerline file into public/data/streets.json.
//
//   node tools/build-streets.mjs "Streets_-_Active_and_Retired.csv"
//
// Source: https://data.sfgov.org/d/3psu-pn9h (public domain, PDDL). Run again only when you want newer streets.
// The game never needs this script or the CSV; it reads the finished JSON.
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2]; if (!file) { console.error('Usage: node tools/build-streets.mjs <centerlines.csv>'); process.exit(1); }
const city = JSON.parse(readFileSync(new URL('../public/data/city.json', import.meta.url))), S = city.scale;
const KX = 88000 * S, KZ = 111000 * S;                                      // game metres per degree
const LAYERS = new Set(['STREETS', 'FREEWAYS', 'PARKS', 'PARKS_NPS_PRESIDIO', 'PARKS_NPS_FTMASON', 'STREETS_TI', 'STREETS_YBI', 'STREETS_HUNTERSP']);
const FWY = 3, RAMP = 4;

// --- read ------------------------------------------------------------------------------------
function csv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map(h => h.replace(/^\ufeff/, '').trim()); return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const TYPES = { ST: 'St', AVE: 'Ave', BLVD: 'Blvd', DR: 'Dr', CT: 'Ct', LN: 'Ln', RD: 'Rd', PL: 'Pl', TER: 'Ter', ALY: 'Aly', CIR: 'Cir', HWY: 'Hwy', PKWY: 'Pkwy' };
const SPECIAL = { OFARRELL: "O'Farrell", 'BAY SHORE': 'Bayshore', 'GREAT HWY': 'Great Hwy' };
function title(s) {
  if (/^(HWY 101|HWY 1\b|I-80|I-280)/.test(s) && !/RAMP/.test(s)) return s.replace(/ (NORTH|SOUTH|EAST|WEST)BOUND/, '').replace('HWY', 'Hwy');
  if (/^(HWY|I-)/.test(s)) return s.match(/^(HWY \d+|I-\d+)/)[0].replace('HWY', 'Hwy') + ' ramp';
  for (const [k, v] of Object.entries(SPECIAL)) s = s.replace(k, v);
  return s.split(' ').map(w => TYPES[w] || (w !== w.toUpperCase() || /^I-/.test(w) ? w : /^\d/.test(w) ? w.replace(/^0/, '').toLowerCase() : w[0] + w.slice(1).toLowerCase().replace(/^(c)([a-z])/, (m, a, b) => (w.startsWith('MC') ? a + b.toUpperCase() : m)))).join(' ');
}
const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), length = p => p.slice(1).reduce((s, q, i) => s + D(q, p[i]), 0);
const project = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1))); return [a[0] + dx * t, a[1] + dz * t, t]; };

const nodes = [], byCnn = new Map(), segs = [];
const node = (cnn, p, deck) => { const k = cnn + (deck ? 'f' : ''); let n = byCnn.get(cnn); if (!n) { n = { id: nodes.length, p, up: null, deckOnly: true }; nodes.push(n); byCnn.set(cnn, n); } if (!deck) n.deckOnly = false; return n; };
for (const r of csv(readFileSync(file, 'utf8'))) {
  if (r.active !== 'true' || !LAYERS.has(r.layer) || r.classcode === '') continue;
  const p = [...r.line.matchAll(/(-?\d+\.\d+) (\d+\.\d+)/g)].map(m => [(+m[1] + 122.448) * KX, (37.765 - +m[2]) * KZ]); if (p.length < 2) continue;
  const code = +r.classcode, deck = r.layer === 'FREEWAYS', kind = deck ? (code === 1 && !/RAMP/.test(r.streetname) ? FWY : RAMP) : 0;
  segs.push({ a: node(r.f_node_cnn, p[0], deck), b: node(r.t_node_cnn, p.at(-1), deck), p, name: title(r.streetname), code, kind, type: r.st_type, dir: r.oneway === 'B' ? 3 : r.oneway === 'F' ? 1 : 2 });
}
for (const s of segs) { s.p[0] = s.a.p; s.p[s.p.length - 1] = s.b.p; }
console.log(`read ${segs.length} segments, ${nodes.length} nodes`);

// --- divided roads: the file draws each carriageway; the game wants one road ----------------------
// Give both carriageways nodes at the same places, then weld the pairs.
const grid = new Map(), cell = 40, key = (x, z) => Math.floor(x / cell) + ',' + Math.floor(z / cell);
const index = () => { grid.clear(); for (const s of segs) for (let i = 0; i + 1 < s.p.length; i++) { const [a, b] = [s.p[i], s.p[i + 1]]; for (let x = Math.floor((Math.min(a[0], b[0]) - 18) / cell); x <= Math.floor((Math.max(a[0], b[0]) + 18) / cell); x++) for (let z = Math.floor((Math.min(a[1], b[1]) - 18) / cell); z <= Math.floor((Math.max(a[1], b[1]) + 18) / cell); z++) { const k = x + ',' + z; if (!grid.has(k)) grid.set(k, new Set()); grid.get(k).add(s); } } };
const reach = s => (s.kind === FWY ? 17 : 16), oneWay = s => s.dir !== 3;
index(); const link = [];
for (const n of [...nodes]) {
  const mine = segs.filter(() => false); n.on ||= mine;
}
for (const s of segs) { s.a.on.push(s); s.b.on.push(s); }
for (const n of [...nodes]) for (const s of new Set(n.on.filter(q => oneWay(q) && q.kind !== RAMP))) {
  let best = null;
  for (const q of grid.get(key(...n.p)) || []) {
    if (q === s || q.dead || q.name !== s.name || q.kind !== s.kind || !oneWay(q) || q.a === n || q.b === n) continue;
    for (let i = 0; i + 1 < q.p.length; i++) { const h = project(n.p, q.p[i], q.p[i + 1]), d = D(n.p, h); if (d < reach(s) && (!best || d < best.d)) best = { q, i, h, d }; }
  }
  if (!best) continue; const { q, i, h } = best;
  // Only pair with traffic running the other way.
  const heading = (g, at) => { let j = 0, bd = 1e9; for (let k = 0; k + 1 < g.p.length; k++) { const d = D(at, project(at, g.p[k], g.p[k + 1])); if (d < bd) bd = d, j = k; } const v = [g.p[j + 1][0] - g.p[j][0], g.p[j + 1][1] - g.p[j][1]], l = Math.hypot(...v) || 1, f = g.dir === 1 ? 1 : -1; return [v[0] / l * f, v[1] / l * f]; };
  const u = heading(s, n.p), v = heading(q, h); if (u[0] * v[0] + u[1] * v[1] > -0.7) continue;
  const end = D(h, q.a.p) < 7 ? q.a : D(h, q.b.p) < 7 ? q.b : null; if (end) { link.push([n, end]); continue; }
  const m = { id: nodes.length, p: [h[0], h[1]], up: null, deckOnly: q.a.deckOnly && q.b.deckOnly, on: [] }; nodes.push(m); link.push([n, m]);
  const t = { ...q, a: m, p: [m.p, ...q.p.slice(i + 1)] }; q.p = [...q.p.slice(0, i + 1), m.p]; q.b = m; segs.push(t); m.on.push(q, t);
  t.b.on.push(t); for (let k = 0; k + 1 < t.p.length; k++) for (const w of [t.p[k], t.p[k + 1]]) { const kk = key(...w); if (!grid.has(kk)) grid.set(kk, new Set()); grid.get(kk).add(t); }
}
for (const s of segs) if (s.a !== s.b && length(s.p) < 8.5 && s.kind === 0) link.push([s.a, s.b]);   // crossings of a divided road, tiny jogs
const root = n => { while (n.up) n = n.up; return n; };
for (const n of nodes) n.all = [n.p];
for (const [a, b] of link.sort((p, q) => D(p[0].p, p[1].p) - D(q[0].p, q[1].p))) {
  const x = root(a), y = root(b); if (x === y) continue; if (x.deckOnly !== y.deckOnly) continue; const all = [...x.all, ...y.all]; if (all.some(p => all.some(q => D(p, q) > 23))) continue;
  y.up = x; x.all = all; x.deckOnly = x.deckOnly && y.deckOnly; x.p = all.reduce((s, p) => [s[0] + p[0] / all.length, s[1] + p[1] / all.length], [0, 0]);
}

// --- merge parallel edges between the same two junctions ------------------------------------------------
const sample = (p, n) => { const L = length(p), out = [p[0]]; let i = 0, acc = 0; for (let k = 1; k < n; k++) { const w = L * k / n; while (i + 2 < p.length && acc + D(p[i], p[i + 1]) < w) acc += D(p[i], p[++i]); const l = D(p[i], p[i + 1]) || 1, t = Math.min(1, (w - acc) / l); out.push([p[i][0] + (p[i + 1][0] - p[i][0]) * t, p[i][1] + (p[i + 1][1] - p[i][1]) * t]); } out.push(p.at(-1)); return out; };
const pairs = new Map();
for (const s of segs) {
  let a = root(s.a), b = root(s.b), p = [...s.p], dir = s.dir; if (a === b) { if (length(p) < 45) continue; }
  if (a.id > b.id) { [a, b] = [b, a]; p.reverse(); dir = dir === 3 ? 3 : 3 - dir; }
  p[0] = a.p; p[p.length - 1] = b.p; const k = a.id + ':' + b.id, list = pairs.get(k) || []; if (!list.length) pairs.set(k, list);
  const mid = sample(p, 2)[1], twin = list.find(e => (e.kind === s.kind) && D(sample(e.p, 2)[1], mid) < 19);
  if (!twin) { list.push({ a, b, p, dir, name: s.name, code: s.code, kind: s.kind, type: s.type, n: 1 }); continue; }
  const divided = twin.dir !== 3 && dir !== 3 && (twin.dir | dir) === 3 && twin.name === s.name;
  if (divided) { const n = Math.max(2, Math.ceil(length(p) / 14)), A = sample(twin.p, n), B = sample(p, n); twin.p = A.map((q, i) => [(q[0] + B[i][0]) / 2, (q[1] + B[i][1]) / 2]); twin.divided = true; twin.dir = 3; }
  if (s.code && (s.code < twin.code || !twin.code)) { twin.code = s.code; twin.name = s.name; }
}
let edges = [...pairs.values()].flat();

// --- keep the connected city -----------------------------------------------------------------------------
{ const adj = new Map(); for (const e of edges) for (const n of [e.a, e.b]) { if (!adj.has(n)) adj.set(n, []); adj.get(n).push(e); }
  const seen = new Map(); let c = 0; const size = []; for (const n of adj.keys()) if (!seen.has(n)) { let k = 0; const q = [n]; while (q.length) { const m = q.pop(); if (seen.has(m)) continue; seen.set(m, c); k++; for (const e of adj.get(m)) q.push(e.a === m ? e.b : e.a); } size[c++] = k; }
  // Join any large separate piece (Treasure Island) to the rest by its shortest gap.
  const main = size.indexOf(Math.max(...size)); for (let i = 0; i < size.length; i++) if (i !== main && size[i] > 25) { let b = null; const A = [...adj.keys()].filter(n => seen.get(n) === i), B = [...adj.keys()].filter(n => seen.get(n) === main && !n.deckOnly); for (const a of A) for (const q of B) { const d = D(a.p, q.p); if (!b || d < b.d) b = { d, a, q }; } edges.push({ a: b.a, b: b.q, p: [b.a.p, b.q.p], dir: 3, name: 'Treasure Island Rd', code: 5, kind: 0, type: 'RD', n: 1 }); size[i] = 1e9; console.log(`joined a piece across ${b.d.toFixed(0)} m`); }
  const before = edges.length; edges = edges.filter(e => size[seen.get(e.a)] > 25); console.log(`components kept: ${size.filter(k => k > 25)}; dropped ${before - edges.length} stray edges`); }

// --- widths -------------------------------------------------------------------------------------------------
{ const g = new Map(); for (const e of edges) if (!e.kind) { const q = sample(e.p, 2), u = [e.p.at(-1)[0] - e.p[0][0], e.p.at(-1)[1] - e.p[0][1]], l = Math.hypot(...u) || 1; e.mid = q[1]; e.u = [u[0] / l, u[1] / l]; const k = key(...e.mid); if (!g.has(k)) g.set(k, []); g.get(k).push(e); }
  for (const e of edges) {
    if (e.kind) { e.w = e.kind; continue; }
    e.w = e.code === 2 || e.code === 3 || e.divided ? (e.dir === 3 ? 2 : 1) : 1; if (e.w === 2) continue;
    // Alleys: anything minor squeezed close beside a parallel street.
    let gap = 99; const [cx, cz] = e.mid.map(v => Math.floor(v / cell)); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const q of g.get((cx + i) + ',' + (cz + j)) || []) if (q !== e && Math.abs(q.u[0] * e.u[0] + q.u[1] * e.u[1]) > 0.94) { const v = [q.mid[0] - e.mid[0], q.mid[1] - e.mid[1]], side = Math.abs(v[0] * e.u[1] - v[1] * e.u[0]); if (side > 5 && Math.abs(v[0] * e.u[0] + v[1] * e.u[1]) < 45) gap = Math.min(gap, side); }
    if (['ALY', 'PL', 'LN', 'CT'].includes(e.type) || (e.code >= 5 && gap < 31)) e.w = 0;
  } }

// One width per side street, so a block does not pinch and swell.
{ const vote = new Map(); for (const e of edges) if (e.w < 2) { const v = vote.get(e.name) || [0, 0]; v[e.w] += length(e.p); vote.set(e.name, v); } for (const e of edges) if (e.w < 2 && !e.divided) { const v = vote.get(e.name); e.w = v[0] > v[1] ? 0 : 1; } }

// --- simplify and write ---------------------------------------------------------------------------------------
function simplify(p, tol) { if (p.length < 3) return p; let k = 0, far = 0; for (let i = 1; i < p.length - 1; i++) { const d = D(p[i], project(p[i], p[0], p.at(-1))); if (d > far) far = d, k = i; } return far <= tol ? [p[0], p.at(-1)] : [...simplify(p.slice(0, k + 1), tol).slice(0, -1), ...simplify(p.slice(k), tol)]; }
const names = [...new Set(edges.map(e => e.name))].sort(), at = p => [Math.round((-122.448 + p[0] / KX + 122.52) * 1e6 / 5), Math.round((37.835 - (37.765 - p[1] / KZ)) * 1e6 / 5)];
const LAT = p => (37.765 - p[1] / KZ - 37) * 1e4, LON = p => (0.448 - p[0] / KX) * 1e4;
const cable = e => { const m = sample(e.p, 2)[1], la = LAT(m), lo = LON(m); return e.name === 'California St' && lo > 3965 && lo < 4228 || e.name === 'Powell St' && la < 7953 || e.name === 'Hyde St' && la > 7945 && la < 8075 || e.name === 'Mason St' && la > 7945 && la < 8045; };
for (const e of edges) if (e.name === 'I-80' && LON(sample(e.p, 2)[1]) < 3884) e.name = 'Bay Bridge';
names.push('Bay Bridge'); names.sort();
const out = edges.map(e => {
  const crooked = e.name === 'Lombard St' && length(e.p) > D(e.p[0], e.p.at(-1)) * 1.2 && LON(e.a.p) < 4200 && LON(e.a.p) > 4170; if (crooked) { e.w = 0; e.crooked = true; }
  let p = e.p; if (e.a === e.b) { const h = p.length >> 1; p = p; }
  p = simplify(p, crooked ? 0.35 : 0.9); const min = crooked ? 1.5 : 6; p = p.filter((q, i) => i === 0 || i === p.length - 1 || (D(q, p[i - 1]) > min && D(q, p.at(-1)) > min));
  const q = p.map(at), flat = [...q[0]]; for (let i = 1; i < q.length; i++) flat.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
  const one = e.dir === 3 ? 0 : e.dir === 1 ? 1 : 2, palm = /^(The Embarcadero|Dolores St)$/.test(e.name);
  return [names.indexOf(e.name), e.w, one, (cable(e) ? 1 : 0) | (palm ? 2 : 0) | (crooked ? 4 : 0) | (e.code > 0 && e.code <= 3 ? 8 : 0), ...flat];
});
const json = `{"_readme":"Generated by tools/build-streets.mjs from https://data.sfgov.org/d/3psu-pn9h (PDDL). Row: name index, width class (0 alley 1 street 2 avenue 3 freeway 4 ramp), one-way (1 forward 2 backward), flags (1 cable car 2 palms 4 crooked 8 arterial), then x,y in units of 5e-6 degrees east of -122.52 and south of 37.835, each point relative to the last.",\n"names":${JSON.stringify(names)},\n"rows":[\n${out.map(r => JSON.stringify(r)).join(',\n')}\n]}\n`;
writeFileSync(new URL('../public/data/streets.json', import.meta.url), json);
const count = [0, 0, 0, 0, 0]; edges.forEach(e => count[e.w]++);
console.log(`wrote ${out.length} roads (alley/street/avenue/freeway/ramp ${count}), ${names.length} names, ${edges.filter(e => e.dir !== 3).length} one-way, ${edges.filter(e => e.divided).length} divided, ${edges.filter(e => e.crooked).length} crooked, ${(edges.reduce((s, e) => s + length(e.p), 0) / 1000).toFixed(0)} km, ${out.reduce((s, r) => s + (r.length - 4) / 2, 0)} points, ${(json.length / 1024).toFixed(0)} KB`);
