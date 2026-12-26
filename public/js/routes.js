// Shortest drive through the city: A* over whole roads, with a binary heap.
import { dist } from './math.js';

const SPEED = [1.7, 1.15, 0.85, 0.5, 0.7];     // cost per metre by road class: prefer the big ones
const cost = (c, from) => c.len * SPEED[c.edges[0].w] * (c.one && (c.one === 1) !== (c.A === from) ? 2.2 : 1);

/** Route between two points {x, z, y?, yaw?}: a list of points to steer by, or null. */
export function drivePath(atlas, from, to, reach = 160) {
  const a = atlas.nearestEdge(from.x, from.z, reach, from.y) || atlas.nearestEdge(from.x, from.z, reach), b = atlas.nearestEdge(to.x, to.z, reach, to.y) || atlas.nearestEdge(to.x, to.z, reach); if (!a || !b) return null;
  if (a.e.chain === b.e.chain) return stretch(a, b, from, to);
  const ca = a.e.chain, cb = b.e.chain, sa = position(a), sb = position(b), h = n => dist(n.x, n.z, to.x, to.z) * 0.5;
  const g = new Map(), came = new Map(), done = new Set(), heap = [], goal = {};
  const push = (n, v, via) => { if (v >= (g.get(n) ?? 1e12)) return; g.set(n, v); came.set(n, via); insert(heap, { n, f: v + (n === goal ? 0 : h(n)) }); };
  const k = SPEED[a.e.w], wrong = (c, forward) => (c.one && (c.one === 1) !== forward ? 2.2 : 1);
  // Turning round costs something, and on a freeway a lot: better to carry on to the next exit.
  const ahead = from.yaw == null ? 0 : Math.cos(from.yaw - a.e.yaw), turn = away => ahead * away < -0.5 ? (a.e.fwy ? 900 : 60) : 0;
  push(ca.B, (ca.len - sa) * k * wrong(ca, true) + turn(1), null); push(ca.A, sa * k * wrong(ca, false) + turn(-1), null);
  while (heap.length) {
    const { n } = remove(heap); if (done.has(n)) continue; done.add(n);
    if (n === goal) break; const v = g.get(n);
    if (n === cb.A) push(goal, v + sb * SPEED[b.e.w] * wrong(cb, true), { n, c: cb }); if (n === cb.B) push(goal, v + (cb.len - sb) * SPEED[b.e.w] * wrong(cb, false), { n, c: cb });
    for (const c of n.chains) { const m = c.A === n ? c.B : c.A; if (!done.has(m)) push(m, v + cost(c, n), { n, c }); }
  }
  if (!came.has(goal)) return null;
  const steps = []; let end = came.get(goal); const last = end.n; for (let n = last; came.get(n); n = came.get(n).n) steps.push({ c: came.get(n).c, to: n, from: came.get(n).n });
  steps.reverse(); const first = steps[0]?.from || last, out = [from, ...part(ca, sa, first === ca.B ? ca.len : 0)];
  for (const s of steps) out.push(...points(s.c, s.from).slice(1)); out.push(...part(cb, last === cb.A ? 0 : cb.len, sb), to); return out;
}
const position = q => { let s = 0; for (const e of q.e.chain.edges) { if (e === q.e) return s + q.t * e.len; s += e.len; } return s; };
const points = (c, from) => { const l = [c.edges[0].A, ...c.edges.map(e => e.B)]; return c.A === from ? l : l.reverse(); };
/** Bends of a road strictly between two distances along it, then its end if that is where we go. */
function part(c, s0, s1) { const out = []; let s = 0; const all = [[0, c.edges[0].A]]; for (const e of c.edges) { s += e.len; all.push([s, e.B]); } const lo = Math.min(s0, s1), hi = Math.max(s0, s1); for (const [d, n] of all) if (d > lo + 0.5 && d < hi - 0.5 || (d === s1 && (s1 === 0 || Math.abs(s1 - c.len) < 1e-6))) out.push(n); return s1 < s0 ? out.reverse() : out; }
const stretch = (a, b, from, to) => [from, ...part(a.e.chain, position(a), position(b)), to];

function insert(h, x) { let i = h.push(x) - 1; while (i) { const p = (i - 1) >> 1; if (h[p].f <= x.f) break; h[i] = h[p]; i = p; } h[i] = x; }
function remove(h) { const top = h[0], x = h.pop(); if (h.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= h.length) break; if (c + 1 < h.length && h[c + 1].f < h[c].f) c++; if (h[c].f >= x.f) break; h[i] = h[c]; i = c; } h[i] = x; } return top; }
