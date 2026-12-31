// Swaps in the modelled cars from data/cars.json (see tools/build-cars.mjs). Anything not in the file, or the whole
// lot if the file cannot be had, keeps its procedural shape. Looks only: the server never loads this.
import { CARS } from './meshes.js';

export async function loadCarModels() {
  try { const r = await fetch('data/cars.json'); return r.ok ? await r.json() : {}; } catch { return {}; }
}

/** Replace meshes in place: flat-shaded, ten floats a corner, as meshes.js builds them. */
export function useCarModels(meshes, models) {
  for (const [kind, { wr, wheels, palette, t }] of Object.entries(models)) {
    if (!CARS[kind]) continue;
    const v = new Float32Array(t.length / 10 * 30); let o = 0;
    for (let i = 0; i < t.length; i += 10) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz, col] = t.slice(i, i + 10);
      const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
      const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx], l = Math.hypot(...n) || 1;
      for (const p of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) { v.set([...p, n[0] / l, n[1] / l, n[2] / l, ...palette[col]], o); o += 10; }
    }
    meshes[kind] = { v, i: Uint32Array.from({ length: v.length / 10 }, (_, k) => k) };
    Object.assign(CARS[kind], { wheels, wr });
  }
  return meshes;
}
