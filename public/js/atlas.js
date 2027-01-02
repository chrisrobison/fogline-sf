// Turns data/city.json (land) and data/streets.json (roads) into terrain and a road graph.
// Pure functions, no DOM: runs in Node for the tests too.
import { Grid, clamp, segPoint, smooth, dist, headingTo } from './math.js';

/** Road classes: 0 alley, 1 street, 2 avenue, 3 freeway, 4 ramp. */
const HALF_WIDTH = [3.4, 5.5, 8.5, 10.6, 3.9];
const LANES = [[1.6], [2], [2, 5.2], [2, 5.5, 8.9], [0]];             // two-way: metres right of centre, inner lane first
const LANES_ONE_WAY = [[0], [-1.7, 1.7], [-5.2, -1.8, 1.8, 5.2], [-1.9, 1.9], [0]];
export const SIDEWALK = 3, ALLEY_WALK = 1.6;
const CELL = 10;                                                    // height grid resolution
const DECK = 7.5;                                                   // freeway height above the streets it crosses

export function buildAtlas(data, streets, grading = null) {
  const kx = 88000 * data.scale / 10000, kz = 111000 * data.scale / 10000, [olat, olon] = data.origin;
  /** [lat, lon] in ten-thousandths of a degree -> [x, z] metres. */
  const proj = ([lat, lon]) => [(olon - lon) * kx, (olat - lat) * kz];
  const [x0, z0] = proj([data.bounds.north, data.bounds.west]), [x1, z1] = proj([data.bounds.south, data.bounds.east]);
  const atlas = { proj, bounds: { x0, z0, x1, z1 } };
  const roads = readRoads(streets, data, proj);

  // --- terrain ---------------------------------------------------------------
  const coast = data.coast.map(p => p.map(proj)), up = data.height;
  const hills = data.hills.map(([name, lat, lon, h, r]) => { const [x, z] = proj([lat, lon]); return { name, x, z, h: h * up, s: r * data.scale }; });
  const parks = data.parks.map(([name, trees, pts]) => { const poly = pts.map(proj), xs = poly.map(p => p[0]), zs = poly.map(p => p[1]); return { name, trees, poly, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }; });
  const zones = data.zones.map(([name, lat, lon, style, lo, hi]) => { const [x, z] = proj([lat, lon]); return { name, x, z, style, lo, hi }; });
  const nx = Math.ceil((x1 - x0) / CELL) + 1, nz = Math.ceil((z1 - z0) / CELL) + 1;
  const H = new Float32Array(nx * nz), shore = shoreField(coast, x0, z0, nx, nz);
  // Wherever the city has a street there is ground to hold it up.
  for (const r of roads) if (r.w < 3 && !r.deck) for (let i = 0; i + 1 < r.pts.length; i++) {
    const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
    for (let j = Math.max(0, Math.floor((Math.min(az, bz) - 30 - z0) / CELL)); j <= Math.min(nz - 1, Math.ceil((Math.max(az, bz) + 30 - z0) / CELL)); j++) for (let k = Math.max(0, Math.floor((Math.min(ax, bx) - 30 - x0) / CELL)); k <= Math.min(nx - 1, Math.ceil((Math.max(ax, bx) + 30 - x0) / CELL)); k++) { const q = j * nx + k; if (shore[q] < 26) shore[q] = Math.max(shore[q], 26 - segPoint(x0 + k * CELL, z0 + j * CELL, ax, az, bx, bz).d); }
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const d = shore[j * nx + i]; H[j * nx + i] = d < 0 ? Math.max(-9, d * 0.35) : Math.min(3, 0.4 + d * 0.16); }
  for (const k of hills) { const R = k.s * 3.7, q2 = 2 * k.s * k.s;
    for (let j = Math.max(0, Math.floor((k.z - R - z0) / CELL)); j < Math.min(nz, (k.z + R - z0) / CELL); j++) for (let i = Math.max(0, Math.floor((k.x - R - x0) / CELL)); i < Math.min(nx, (k.x + R - x0) / CELL); i++) { const d = shore[j * nx + i]; if (d > 0) H[j * nx + i] += k.h * Math.exp(-((x0 + i * CELL - k.x) ** 2 + (z0 + j * CELL - k.z) ** 2) / q2) * smooth(0, 80, d); } }
  const sample = (f, x, z) => {
    const u = clamp((x - x0) / CELL, 0, nx - 1.001), v = clamp((z - z0) / CELL, 0, nz - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * nx + i;
    return (f[k] * (1 - a) + f[k + 1] * a) * (1 - b) + (f[k + nx] * (1 - a) + f[k + nx + 1] * a) * b;
  };
  Object.assign(atlas, { H, nx, nz, CELL, parks, zones, coast });
  atlas.terrain = (x, z) => sample(H, x, z);
  atlas.shore = (x, z) => sample(shore, x, z);
  atlas.zoneAt = (x, z) => { let b, bd = 1e18; for (const q of zones) { const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < bd) bd = d, b = q; } return b; };
  atlas.parkAt = (x, z) => parks.find(p => x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1 && inside(p.poly, x, z));

  Object.assign(atlas, buildGraph(roads, atlas));
  if (grading) regrade(atlas, grading);
  raiseDecks(atlas); railDecks(atlas);
  // Van Ness has red bus lanes down its middle, from Lombard to Mission.
  const [, north] = proj([7995, 4245]), [, south] = proj([7752, 4193]); for (const e of atlas.edges) e.brt = e.name === 'Van Ness Ave' && e.A.z > north && e.A.z < south;

  const deckY = (e, t) => e.A.y + (e.B.y - e.A.y) * t;
  /** Ground height for something at height y: a bridge or freeway deck if you are on it, else terrain. */
  atlas.ground = (x, z, y = 1e9) => {
    let best = sample(H, x, z);
    atlas.deckGrid.near(x, z, 0.1, e => {
      if (x < e.x0 || x > e.x1 || z < e.z0 || z > e.z1) return;
      const p = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z); if (p.d > e.hw + 1) return;
      const dy = deckY(e, p.t); if (dy > best && y > dy - 2.5) best = dy;
    });
    return best;
  };
  /**
   * Nearest road edge: {e, t, d, x, z} or null. Give y to match the level you are on
   * (deck or street below); leave it out for streets and bridges only; 'any' for everything.
   */
  atlas.nearestEdge = (x, z, r = 60, y) => {
    let best = null;
    atlas.edgeGrid.near(x, z, r, e => {
      if (y === undefined && e.fwy) return;
      const p = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z); if (p.d > r || (best && p.d >= best.d)) return;
      if (typeof y === 'number' && (e.deck ? Math.abs(deckY(e, p.t) - y) > 3.5 : y - sample(H, p.x, p.z) > 4.5)) return;
      best = { e, ...p };
    });
    return best;
  };
  return atlas;
}

function readRoads(streets, data, proj) {
  const roads = streets.rows.map(r => {
    const pts = []; let x = 0, y = 0; for (let i = 4; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; pts.push(proj([8350 - y * 0.05, 5200 - x * 0.05])); }
    const f = r[3]; return { name: streets.names[r[0]], w: r[1], one: r[2] === 2 ? -1 : r[2], pts, fwy: r[1] >= 3, deck: r[1] >= 3, cable: !!(f & 1), trees: f & 2 ? 'palm' : null, crooked: !!(f & 4), arterial: !!(f & 8) };
  });
  for (const b of data.bridges) roads.push({ name: b.n, w: b.w, one: 0, pts: b.p.map(proj), deck: !!b.deck, heights: b.deck, arterial: b.w === 2 });
  return roads;
}

function buildGraph(roads, atlas) {
  const nodes = [], edges = [], at = new Map(), chains = [];
  const nodeAt = (p, weld) => {
    const k = Math.round(p[0] * 4) + ',' + Math.round(p[1] * 4); let n = at.get(k); if (n) return n;
    if (weld) { n = nodes.find(q => Math.abs(q.x - p[0]) < 14 && Math.abs(q.z - p[1]) < 14); if (n) return n; }
    n = { id: nodes.length, x: p[0], z: p[1], y: atlas.terrain(p[0], p[1]), edges: [], chains: [] }; nodes.push(n); at.set(k, n); return n;
  };
  const add = (r, a, b, c) => {
    const w = r.w, e = { id: edges.length, A: a, B: b, name: r.name, w, hw: r.crooked ? 2.6 : w === 3 && r.one ? 5.4 : HALF_WIDTH[w], sw: r.crooked ? 0 : w === 0 ? ALLEY_WALK : SIDEWALK, one: r.one, deck: r.deck, fwy: r.fwy, trees: r.trees, cable: r.cable, crooked: r.crooked, arterial: r.arterial, bridge: r.name.endsWith('Bridge'), rank: w >= 3 ? 5 : w === 2 ? 3 : r.arterial ? 2 : w, chain: c };
    e.lanePos = (r.one ? LANES_ONE_WAY : LANES)[w]; e.lanes = e.lanePos.length; e.len = dist(a.x, a.z, b.x, b.z); e.dx = (b.x - a.x) / e.len; e.dz = (b.z - a.z) / e.len; e.yaw = headingTo(e.dx, e.dz); e.trimA = e.trimB = 0;
    const m = e.hw + 2; e.x0 = Math.min(a.x, b.x) - m; e.x1 = Math.max(a.x, b.x) + m; e.z0 = Math.min(a.z, b.z) - m; e.z1 = Math.max(a.z, b.z) + m;
    edges.push(e); a.edges.push(e); b.edges.push(e); c.edges.push(e); c.len += e.len;
  };
  for (const r of roads) {
    const c = { edges: [], len: 0, one: r.one, rank: 0 }; let prev = null;
    r.pts.forEach((p, i) => { const n = nodeAt(p, !!r.heights || r.name === 'Vista Point'); if (r.heights?.[i] != null) { n.y = r.heights[i]; n.fixed = true; } if (prev && prev !== n) add(r, prev, n, c); prev = n; });
    if (!c.edges.length) continue; c.A = c.edges[0].A; c.B = c.edges.at(-1).B; c.rank = c.edges[0].rank; chains.push(c); c.A.chains.push(c); if (c.B !== c.A) c.B.chains.push(c);
  }
  for (const n of nodes) {
    n.joint = n.edges.length === 2 && n.edges[0] !== n.edges[1]; n.deck = n.edges.every(e => e.deck);
    const drive = n.edges.filter(e => !e.fwy);
    n.signal = !n.deck && n.edges.length >= 3 && drive.some(e => e.arterial || e.w === 2) && drive.filter(e => e.w > 0).length >= 3 && !n.edges.some(e => e.crooked);
    n.stop = !n.deck && !n.signal && n.edges.length >= 3 && drive.filter(e => e.w > 0).length >= 3 && !n.edges.some(e => e.crooked);
    if (n.joint) { miter(n); continue; }
    // How far each road must stop short of the junction centre so kerbs do not cross it.
    for (const e of n.edges) {
      let t = 0; const dir = e.A === n ? 1 : -1;
      for (const f of n.edges) if (f !== e) {
        const fd = f.A === n ? 1 : -1, cos = (e.dx * f.dx + e.dz * f.dz) * dir * fd, sin = Math.abs(e.dx * f.dz - e.dz * f.dx);
        if (sin > 0.15) t = Math.max(t, (f.hw + e.hw * Math.max(cos, 0)) / sin);
      }
      t = clamp(t, 0, Math.min(24, e.len * 0.45)); if (dir === 1) e.trimA = t; else e.trimB = t;
    }
  }
  // Distance along each road, so lamps and trees keep their spacing round bends.
  for (const c of chains) { let s = -c.edges[0].trimA; for (const e of c.edges) { e.phase = s; s += e.len; } }
  const edgeGrid = new Grid(60), deckGrid = new Grid(40);
  for (const e of edges) { edgeGrid.add(e, e.x0 - 6, e.z0 - 6, e.x1 + 6, e.z1 + 6); if (e.deck) deckGrid.add(e, e.x0, e.z0, e.x1, e.z1); }
  return { nodes, edges, chains, edgeGrid, deckGrid };
}

/** At a bend, both pieces share one mitred cross-section, so kerbs and lines run through unbroken. */
function miter(n) {
  const [e, f] = n.edges, a = e.B === n ? 1 : -1, b = f.A === n ? 1 : -1;          // directions through the joint
  const u = [e.dx * a, e.dz * a], v = [f.dx * b, f.dz * b], r = [-u[1] - v[1], u[0] + v[0]], l = Math.hypot(...r) || 1, cos = Math.max(0.5, (r[0] * -u[1] + r[1] * u[0]) / l), m = [r[0] / l / cos, r[1] / l / cos];
  n.bend = Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1));
  const put = (g, s) => { const q = [m[0] * s, m[1] * s]; if (g.A === n) g.mA = q; else g.mB = q; }; put(e, a); put(f, b);
}

/** Apply data/grade.json: the cut and fill that levels streets from kerb to kerb (tools/build-grade.mjs). */
function regrade(atlas, { nx, nz, unit, runs }) {
  if (nx !== atlas.nx || nz !== atlas.nz) throw new Error('grade.json is for another map: run tools/build-grade.mjs');
  for (let i = 0, q = 0; i < runs.length;) { q += runs[i++]; for (let n = runs[i++]; n > 0; n--) atlas.H[q++] += runs[i++] * unit; }
  for (const n of atlas.nodes) if (!n.fixed) n.y = atlas.terrain(n.x, n.z);
}

/** Give freeways a smooth profile: clear of the streets below, down to street level where ramps land. */
function raiseDecks(atlas) {
  const ns = atlas.nodes.filter(n => n.edges.some(e => e.fwy)), low = new Map();
  for (const n of ns) { const t = atlas.terrain(n.x, n.z); low.set(n, t); n.main = n.edges.some(e => e.w === 3); if (n.fixed) continue; if (!n.deck) { n.fixed = true; n.y = t; continue; } n.want = n.edges.some(e => e.bridge) ? Math.max(44, t + 4) : Math.max(t, 0.5) + DECK; n.y = n.want; }
  // No ramp steeper than 15%: how high a deck can be depends on how far it is from the ground.
  const cap = new Map(ns.map(n => [n, n.fixed && !n.deck ? n.y : 1e9])); for (let again = true; again;) { again = false; for (const n of ns) for (const e of n.edges) { const o = other(e, n), v = cap.get(n) + e.len * 0.15; if (cap.has(o) && v < cap.get(o) - 0.01) { cap.set(o, v); again = true; } } }
  for (let pass = 0; pass < 160; pass++) for (const n of ns) {
    if (n.fixed) continue; let s = 0, w = 0;
    for (const e of n.edges) { const o = other(e, n), k = 1 / Math.max(4, e.len) * (e.w === 3 ? 4 : 1); if (n.main && e.w !== 3) continue; s += o.y * k; w += k; }
    const avg = w ? s / w : n.y; n.y = Math.min(Math.max(n.main ? avg * 0.8 + n.want * 0.2 : avg, low.get(n) + 0.3), Math.max(cap.get(n), low.get(n) + 0.3));
  }
}
/** Work out where each deck needs a barrier: everywhere but the mouths of ramps, joins, and where it would stand in another road. */
function railDecks(atlas) {
  for (const e of atlas.edges) if (e.deck) {
    e.rails = [];
    for (const side of [-1, 1]) {
      let from = null; const n = Math.max(1, Math.round(e.len / 3));
      for (let i = 0; i <= n; i++) {
        const s = Math.min(e.len, (i + 0.5) * e.len / n), o = (e.hw + 0.7) * side, x = e.A.x + e.dx * s - e.dz * o, z = e.A.z + e.dz * s + e.dx * o, y = e.A.y + (e.B.y - e.A.y) * s / e.len;
        let open = i === n || (!e.A.deck && s < 13) || (!e.B.deck && s > e.len - 13);
        if (!open) atlas.edgeGrid.near(x, z, 1, q => { if (q === e) return; const p = segPoint(x, z, q.A.x, q.A.z, q.B.x, q.B.z); if (p.d < q.hw + 0.35 && Math.abs((q.deck ? q.A.y + (q.B.y - q.A.y) * p.t : atlas.terrain(x, z)) - y) < 2.5) open = true; });
        if (!open && from == null) from = i * e.len / n; if (open && from != null) { e.rails.push([side, from, i * e.len / n]); from = null; }
      }
    }
  }
}

/** Is a point inside a polygon? */
export function inside(poly, x, z) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; }
  return c;
}
/** Signed distance to the nearest shore over the whole grid, positive on land. */
function shoreField(polys, x0, z0, nx, nz) {
  const f = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * CELL, z = z0 + j * CELL; let d = 1e18, land = false;
    for (const p of polys) for (let a = 0, b = p.length - 1, on = false; a < p.length; b = a++) {
      const ax = p[b][0], az = p[b][1], bx = p[a][0], bz = p[a][1], dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1), u = x - ax - dx * t, v = z - az - dz * t, q = u * u + v * v;
      if (q < d) d = q; if ((bz > z) !== (az > z) && x < dx * (z - bz) / dz + bx) on = !on; if (a === p.length - 1 && on) land = true;
    }
    d = Math.sqrt(d); f[j * nx + i] = land ? d : -d;
  }
  return f;
}

const shortName = n => (/^\d/.test(n) ? n : n.replace(/ (St|Ave|Blvd|Dr|Way|Rd|Ter|Pl|Ct|Ln)$/, ''));
/** The first street that crosses this one beyond node n, coming along edge e: its name, or null at a dead end. */
function crossingBeyond(e, n) {
  const seen = new Set([e]);
  for (let cur = e, i = 0; i < 40; i++) {
    const cross = crossingAt(n, e.name); if (cross) return cross;
    const dir = (f, from) => (f.A === from ? [f.dx, f.dz] : [-f.dx, -f.dz]), [ix, iz] = dir(cur, other(cur, n));
    let next = null, best = -2;
    for (const f of n.edges) if (f.name === e.name && !seen.has(f)) { const [x, z] = dir(f, n), k = x * ix + z * iz; if (k > best) best = k, next = f; }
    if (!next) return null; seen.add(next); cur = next; n = other(next, n);
  }
  return null;
}
/** The widest other street meeting at node n. Alleys and freeways do not count. */
function crossingAt(n, name) {
  let best = null; for (const f of n.edges) if (f.name !== name && f.w > 0 && f.w < 3 && (!best || f.w > best.w)) best = f;
  return best && best.name;
}
/** Where along its street a point from nearestEdge() is: "at Faxon", "between Capitol & Faxon" or "near Capitol". */
export function whereabouts({ e, t }) {
  if (e.fwy) return '';
  const n = t < 0.5 ? e.A : e.B, here = Math.min(t, 1 - t) * e.len < 12 && crossingAt(n, e.name); if (here) return 'at ' + shortName(here);
  const a = crossingBeyond(e, e.A), b = crossingBeyond(e, e.B);
  if (a && b && a !== b) { const [x, y] = shortName(a) === shortName(b) ? [a, b] : [shortName(a), shortName(b)]; return `between ${x} & ${y}`; }
  return a || b ? 'near ' + shortName(a || b) : '';
}

/** Point on an edge measured from node `from`, `s` metres along, offset `side` metres to the right. */
export function along(e, from, s, side, out = {}) {
  const f = e.A === from ? 1 : -1, dx = e.dx * f, dz = e.dz * f;
  out.x = from.x + dx * s - dz * side; out.z = from.z + dz * s + dx * side; out.dx = dx; out.dz = dz; return out;
}
export const other = (e, n) => (e.A === n ? e.B : e.A);
/** May traffic enter this road at node `from`? */
export const legal = (e, from) => !e.one || (e.one === 1) === (e.A === from);
