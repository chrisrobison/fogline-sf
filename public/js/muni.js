// Muni's bus routes over the game's streets, and the posted speed limits. Used by the browser and the server alike.
import { Grid, segPoint, mat, limb, dist } from './math.js';
import { other } from './atlas.js';
import { lettering } from './shops.js';

/** Give every street its posted limit in mph. curb is data/curb.json, which lists only those that are not 25. */
export function applyLimits(atlas, curb) {
  for (const e of atlas.edges) e.limit = 25;
  for (const [x, z, mph] of curb?.limits || []) { const q = atlas.nearestEdge(x / 10, z / 10, 2); if (q) q.e.limit = mph; }
}

/** Routes with distances along them and where each one stops. muni is data/muni.json. */
export function buildTransit(muni) {
  const samples = new Grid(80);
  const routes = (muni?.routes || []).map(([name, flat]) => {
    const pts = [], cum = [0]; for (let i = 0; i < flat.length; i += 2) pts.push([flat[i] / 10, flat[i + 1] / 10]);
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(...pts[i - 1], ...pts[i]));
    const r = { name, pts, cum, len: cum.at(-1), stops: [] };
    for (let s = 20; s < r.len - 60; s += 30) { const p = pointAt(r, s); samples.add({ r, s, x: p.x, z: p.z, dx: p.dx, dz: p.dz }, p.x, p.z, p.x, p.z); }
    return r;
  });
  const named = new Map(); for (const r of routes) (named.get(r.name) || named.set(r.name, []).get(r.name)).push(r);
  for (const [x, z, , , served] of muni?.stops || []) for (const name of served.split(' ')) for (const r of named.get(name) || []) {
    const q = project(r, x / 10, z / 10, 0, r.len), p = pointAt(r, q.s);
    // Buses keep right, so a stop serves the direction that has it on that side.
    if (q.d < 14 && (x / 10 - p.x) * -p.dz + (z / 10 - p.z) * p.dx > -1) r.stops.push(q.s);
  }
  for (const r of routes) r.stops = r.stops.sort((a, b) => a - b).filter((s, i, l) => !i || s - l[i - 1] > 12);
  return { routes, samples };
}

/** Position and direction s metres along a route. */
export function pointAt(r, s) {
  let lo = 0, hi = r.pts.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (r.cum[m] <= s) lo = m; else hi = m - 1; }
  const [ax, az] = r.pts[lo], [bx, bz] = r.pts[lo + 1], l = r.cum[lo + 1] - r.cum[lo] || 1, t = Math.max(0, Math.min(1, (s - r.cum[lo]) / l));
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / l, dz: (bz - az) / l };
}

/** The nearest point of a route between distances `from` and `to`: {s, d}. */
export function project(r, x, z, from, to) {
  let best = { s: from, d: 1e9 };
  for (let i = 0; i + 1 < r.pts.length; i++) {
    if (r.cum[i + 1] < from) continue; if (r.cum[i] > to) break;
    const p = segPoint(x, z, ...r.pts[i], ...r.pts[i + 1]); if (p.d < best.d) best = { s: r.cum[i] + p.t * (r.cum[i + 1] - r.cum[i]), d: p.d };
  }
  return best;
}

/** At junction n, coming along `back`, the road that stays with the route; null if none does. */
export function routeTurn(route, s, n, back) {
  const at = project(route, n.x, n.z, s - 40, s + 220).s, aim = pointAt(route, at + 30); let best = null, score = 28;
  for (const e of n.edges) {
    if (e === back) continue;
    // Look the same distance down each road, following it through its bends.
    let q = e, from = n, left = 30; while (left > q.len) { const to = other(q, from); if (!to.joint) break; left -= q.len; from = to; q = to.edges[0] === q ? to.edges[1] : to.edges[0]; }
    const to = other(q, from), t = Math.min(1, left / q.len), d = dist(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, aim.x, aim.z) + (left > q.len ? left - q.len : 0) * 0.5;
    if (d < score) score = d, best = e;
  }
  return best;
}

/** Route numbers and the name on the sides of a bus. */
export function busLettering(R, v, body) {
  if (!v.route || v.dead) return;
  const L = v.spec.len / 2, W = v.spec.wid / 2 + 0.03, write = (text, y, x, z, turn, size, col) => {
    const c = Math.cos(turn), s = Math.sin(turn);
    for (const [ch, right] of lettering(text, 3)) R.draw('glyph' + ch, limb(_m, body, x - c * right * size, y, z - s * right * size, 0, size, size, 1, turn), ...col);
  };
  write(v.route, 2.58, 0, -L - 0.07, 0, 0.75, [1, 0.72, 0.18, 0.8]); write(v.route, 2.58, 0, L + 0.07, Math.PI, 0.75, [1, 0.72, 0.18, 0.8]);
  for (const side of [1, -1]) { write(v.route, 2.75, side * W, -L + 1.4, side * Math.PI / 2, 0.75, [0.08, 0.08, 0.09, 0.8]); write('MUNI', 0.9, side * W, -L + 2.9, side * Math.PI / 2, 1, [0.72, 0.07, 0.1, 0.8]); }
}
const _m = mat();
