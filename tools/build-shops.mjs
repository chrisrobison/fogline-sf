// Turns the city's business register into data/shops.json: where the storefronts go and what each one sells.
//   node tools/build-shops.mjs
//
// Source: DataSF "Registered Business Locations" (g8m3-pdis), public domain (PDDL). Commercial districts from "Zoning Map - Zoning Districts" (3i4a-hu95), PDDL.
// The position, kind of trade
// and trading name of each are kept, for the sign over its door; addresses are not.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildAtlas } from '../public/js/atlas.js';
import { segPoint, inPoly } from '../public/js/math.js';

// A shop is kept if enough (itself included) trade within NEAR game metres on its side of the street: few where the
// zoning says the block is commercial, more elsewhere, where a lone registration is usually someone's home.
const NEAR = 30, ZONED = 2, CLUSTER = 5;
const COMMERCIAL = /^(NC|C-|RC-|CRNC|CVR|CCB|RCD)/;       // neighbourhood commercial, downtown and residential-commercial districts
// Kind ids index SHOPS in public/js/shops.js. First match on the NAICS code wins.
const NAICS = [[/^4411|^4412/, 15], [/^722515/, 1], [/^72241|^7224$/, 2], [/^7225/, 0], [/^311811/, 4], [/^44532|^4453/, 5], [/^445/, 3], [/^45611|^44611/, 6], [/^458|^448/, 7], [/^45921|^451211/, 8],
  [/^81211|^812199/, 9], [/^8123/, 10], [/^52211|^52213/, 11], [/^71394/, 12], [/^44414|^44413|^4441/, 13], [/^44|^45/, 14]];
const LICENCE = [[/^RESTAURANT/, 0], [/^BARS/, 2], [/^RETAIL MKTS/, 3]];

const data = f => new URL('../public/data/' + f, import.meta.url), read = f => JSON.parse(readFileSync(data(f)));
const atlas = buildAtlas(read('city.json'), read('streets.json'));
const url = 'https://data.sf.gov/resource/g8m3-pdis.json?' + new URLSearchParams({ $select: 'dba_name,self_reported_naics_code,lic_code_description,full_business_address,location',
  $where: "location_end_date IS NULL AND dba_end_date IS NULL AND location IS NOT NULL AND city='San Francisco'", $order: 'location_start_date DESC', $limit: 300000 });
const res = await fetch(url); if (!res.ok) throw new Error(`DataSF answered ${res.status}`);
const rows = await res.json();
const zr = await fetch('https://data.sf.gov/resource/3i4a-hu95.json?$limit=5000'); if (!zr.ok) throw new Error(`DataSF answered ${zr.status}`);
const districts = (await zr.json()).filter(d => COMMERCIAL.test(d.zoning || '') && d.the_geom).flatMap(d => d.the_geom.coordinates.map(([ring]) => {
  const lons = ring.map(q => q[0]), lats = ring.map(q => q[1]); return { ring, w: Math.min(...lons), e: Math.max(...lons), s: Math.min(...lats), n: Math.max(...lats) }; }));
// A business often geocodes just outside its district, on the kerb, so a few metres around the point count too.
const zoned = (lon, lat) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => { const x = lon + i * 2e-4, y = lat + j * 2e-4; return districts.some(d => x >= d.w && x <= d.e && y >= d.s && y <= d.n && inPoly(d.ring, x, y)); });

/** A trading name as a signwriter would paint it: capitals, without the company suffix or store number, in the letters the game can draw. */
const signName = s => {
  let n = (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[\u2018\u2019`\u00b4]/g, "'").replace(/\+/g, '&').replace(/[^A-Z0-9&'.! -]+/g, ' ');
  n = n.replace(/\b(L\.?L\.?C|L\.?L\.?P|INCORPORATED|INC|CORPORATION|CORP|LTD|L\.P)\b\.?/g, ' ').replace(/\s+/g, ' ').replace(/( (CO|LP|NO\.?|STORE)?\s*\d{2,}| (CO|LP)\.?)$/, '').replace(/^[ .&-]+|[ &-]+$/g, '').trim();
  if (n.length > 36) n = n.slice(0, 37).replace(/ [^ ]*$/, '').slice(0, 36).replace(/[ &-]+$/, '');
  return /[A-Z0-9]{2}/.test(n) ? n : '';
};

const seen = new Set(), found = [];
for (const q of rows) {
  const code = q.self_reported_naics_code || '', lic = q.lic_code_description || '', hit = NAICS.find(([re]) => re.test(code)) || (!code && LICENCE.find(([re]) => re.test(lic))); if (!hit) continue;
  const kind = hit[1], address = (q.full_business_address || '').toLowerCase().replace(/\s+(ste|suite|unit|#|apt|fl)\b.*$/, ''), key = address + '|' + kind; if (seen.has(key)) continue; seen.add(key);
  const [lon, lat] = q.location.coordinates, [x, z] = atlas.proj([(lat - 37) * 1e4, (-lon - 122) * 1e4]);
  // Prefer the street named in the address: a geocode near a corner is often closer to the cross street.
  let best = null, score = 1e9;
  atlas.edgeGrid.near(x, z, 30, e => { if (e.deck || e.fwy) return; const p = segPoint(x, z, e.A.x, e.A.z, e.B.x, e.B.z), named = e.name && address.includes(e.name.toLowerCase()), s = p.d + (named ? 0 : 40); if (p.d < (named ? 30 : 14) && s < score) { score = s; best = { e, p }; } });
  if (!best) continue;
  const { e, p } = best, side = (x - p.x) * -e.dz + (z - p.z) * e.dx < 0 ? -1 : 1, off = e.hw + e.sw;
  found.push({ x: p.x - e.dz * off * side, z: p.z + e.dx * off * side, kind, name: signName(q.dba_name), street: e.name + side, zoned: zoned(lon, lat) });
}
const cells = new Map(), cell = (x, z) => Math.floor(x / NEAR) + ',' + Math.floor(z / NEAR);
for (const s of found) { const k = cell(s.x, s.z); (cells.get(k) || cells.set(k, []).get(k)).push(s); }
const crowd = s => { let n = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of cells.get(cell(s.x + i * NEAR, s.z + j * NEAR)) || []) if (o.street === s.street && Math.hypot(o.x - s.x, o.z - s.z) < NEAR) n++; return n; };
const kept = found.filter(s => crowd(s) >= (s.zoned ? ZONED : CLUSTER));
writeFileSync(data('shops.json'), JSON.stringify({ _readme: 'Made by tools/build-shops.mjs from DataSF Registered Business Locations (PDDL). Rows: [x, z, kind, trading name]; x and z in tenths of a game metre.',
  rows: kept.map(s => [Math.round(s.x * 10), Math.round(s.z * 10), s.kind, s.name]) }));
console.log(`${rows.length} businesses, ${found.length} walk-in, ${kept.length} in clusters`);
const streets = {}; for (const s of kept) { const n = s.street.replace(/-?1$/, ''); streets[n] = (streets[n] || 0) + 1; }
console.log(Object.entries(streets).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([n, c]) => `${n} ${c}`).join(', '));
