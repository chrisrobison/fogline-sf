// City sanity checks after editing data/*.json. Run: node tests/world.mjs
import { readFileSync } from 'node:fs';
import { buildAtlas, other, legal } from '../public/js/atlas.js';
import { buildLandmarks } from '../public/js/landmarks.js';
import { buildCity } from '../public/js/city.js';
import { drivePath } from '../public/js/routes.js';

const read = f => JSON.parse(readFileSync(new URL(`../public/data/${f}.json`, import.meta.url)));
let fails = 0; const ok = (what, pass, note = '') => { if (!pass) fails++; console.log(pass ? '  ok    ' : '  FAIL  ', what, note); };

const real = [read('buildings'), read('buildings-osm')], atlas = buildAtlas(read('city'), read('streets'), read('grade')), live = atlas.nodes, seen = new Set(), todo = [live[0]];
while (todo.length) { const n = todo.pop(); if (seen.has(n)) continue; seen.add(n); for (const e of n.edges) todo.push(other(e, n)); }
ok('every street connects to every other', seen.size === live.length, `${seen.size}/${live.length} junctions`);
const wet = atlas.edges.filter(e => !e.deck && [0.25, 0.5, 0.75].some(t => atlas.shore(e.A.x + (e.B.x - e.A.x) * t, e.A.z + (e.B.z - e.A.z) * t) < 8));
ok('no one-way street traps traffic', live.every(n => n.edges.length < 2 || n.edges.some(e => legal(e, n))));
const decks = atlas.edges.filter(e => e.w === 3); ok('freeways clear the ground', decks.every(e => e.A.y > atlas.terrain(e.A.x, e.A.z) - 0.1), `${decks.length} pieces`);
ok('no street runs into the water', !wet.length, wet.map(e => e.name).join(', '));
const inventory = JSON.parse(readFileSync(new URL('../public/data/trees.json', import.meta.url)));
const shops = JSON.parse(readFileSync(new URL('../public/data/shops.json', import.meta.url)));
const street = Object.fromEntries(['muni', 'curb'].map(f => [f, JSON.parse(readFileSync(new URL(`../public/data/${f}.json`, import.meta.url)))]));
const city = buildCity(atlas, buildLandmarks(atlas).reserved, real, inventory, shops, street);
ok('blocks are built up', city.buildings.length > 40000, `${city.buildings.length} buildings`);
ok('same city every time', buildCity(atlas, buildLandmarks(atlas).reserved, real, inventory, shops, street).buildings.at(-1).seed === city.buildings.at(-1).seed);

const { missions, races, cast } = read('missions'), places = read('places'), ids = new Set(missions.map(m => m.id));
ok('missions name real people and prerequisites', missions.every(m => cast[m.giver] && (m.needs || []).every(n => ids.has(n))));
const spots = [...missions.flatMap(m => m.steps.flatMap(s => !s.at ? [] : Array.isArray(s.at[0]) ? s.at : [s.at])), ...races.flatMap(r => [r.at, ...r.points]), ...Object.values(cast).map(c => c.at), ...places.hospitals, ...places.stations, ...places.respray, ...places.horns, ...places.pickups.map(p => p.at)];
const lost = spots.filter(s => (atlas.nearestEdge(...atlas.proj(s), 250)?.d ?? 999) > 60);
ok('every place in the data is near a street', !lost.length, JSON.stringify(lost));
const from = (([x, z]) => ({ x, z }))(atlas.proj(places.start.at)), cut = spots.filter(s => { const [x, z] = atlas.proj(s); return !drivePath(atlas, from, { x, z }, 250); }); ok('you can drive to every place in the data', !cut.length, JSON.stringify(cut));
process.exit(fails ? 1 : 0);
