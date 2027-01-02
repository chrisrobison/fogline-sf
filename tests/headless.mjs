// Stand-ins for running the game without a browser.
import { readFileSync } from 'node:fs';
import { buildAtlas } from '../public/js/atlas.js';
import { buildLandmarks } from '../public/js/landmarks.js';
import { buildCity } from '../public/js/city.js';

const read = f => JSON.parse(readFileSync(new URL(`../public/data/${f}.json`, import.meta.url)));
export function loadWorld() {
  const atlas = buildAtlas(read('city'), read('streets'), read('grade')), city = buildCity(atlas, buildLandmarks(atlas).reserved, [read('buildings'), read('buildings-osm')], read('trees'), read('shops'), { muni: read('muni'), curb: read('curb') });
  return { atlas, city, data: { places: read('places'), missions: read('missions') } };
}
const deaf = () => new Proxy({}, { get: () => () => {} });
export const recorder = () => ({ hud: deaf(), audio: deaf(), fx: Object.assign(deaf(), { update() {} }), store: { save() {}, score: async () => null } });
export function pad() { const i = { tap: null, hit: k => i.tap === k, down: () => false, moveX: 0, moveY: 0, gas: 0, lookX: 0, lookY: 0 }; return i; }
