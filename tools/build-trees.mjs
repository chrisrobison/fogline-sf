// San Francisco Street Tree Inventory (CSV) -> public/data/trees.json. Only for refreshing the trees.
//   node tools/build-trees.mjs San_Francisco_Street_Tree_Inventory.csv
// Data: https://data.sf.gov/d/tkzw-k3nq, San Francisco Public Works, public domain (PDDL).
import { readFileSync, writeFileSync } from 'node:fs';

/** The shapes the game can draw, in the order meshes.js numbers them. First match wins; anything else is a broadleaf. */
const SHAPES = [
  ['broad', /$^/],
  ['upright', /Lophostemon|Tristaniopsis|Pyrus|Ginkgo|Liquidambar|Laurus|Geijera|Maytenus|Afrocarpus|Podocarp|Lyonothamnus|Acer rubrum|Crataegus|Zelkova|Tilia/],
  ['dense', /Pittosporum|Magnolia|Ficus|Ligustrum|Arbutus|Eriobotrya|Quercus|Ceratonia|Syzygium|Myoporum|Lagunaria/],
  ['plum', /Prunus cerasifera|Acer palmatum/],
  ['blossom', /Prunus|Malus|Albizia|Cercis/],
  ['redbloom', /Metrosideros|Corymbia ficifolia|Callistemon|Eucalyptus ficifolia/],
  ['purple', /Jacaranda|Ceanothus/],
  ['gum', /Eucalyptus|Corymbia|Melaleuca|Acacia|Agonis|Schinus|Leptospermum|Casuarina/],
  ['silver', /Olea/],
  ['fanpalm', /Washingtonia|Trachycarpus|Chamaerops/],
  ['datepalm', /Phoenix|Syagrus|Cordyline|Butia|Howea|Archontophoenix|palm/i],
  ['cypress', /Cupressus|Pinus|Metasequoia|Sequoia/],
  ['conifer', /Juniperus|Cryptomeria|Cedrus|Thuja|Araucaria/],
];

function rows(text) {
  const out = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') f += c; else if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); out.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); out.push(row); }
  return out;
}

const [head, ...body] = rows(readFileSync(process.argv[2], 'utf8'));
const col = n => head.indexOf(n), SP = col('species'), LAT = col('latitude'), LON = col('longitude'), DBH = col('mapdbh');
const trees = [];
for (const r of body) {
  const lat = +r[LAT], lon = -r[LON], species = r[SP] || '';
  if (!(lat > 37.6 && lat < 37.85 && lon > 122.3 && lon < 122.55) || /Planting [Ss]ite|Stump|Private shrub/.test(species)) continue;
  const shape = Math.max(0, SHAPES.findIndex(s => s[1].test(species)));
  // Trunk diameter in inches. Missing or absurd values become a modest street tree.
  let d = Math.round(+r[DBH]); if (!(d > 0 && d < 80)) d = 7;
  trees.push([Math.round(lat * 1e5), Math.round(lon * 1e5), shape, d]);
}
trees.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
// Latitude is stored as the step from the tree before it, which keeps the file small.
let last = 3760000; const flat = [];
for (const [lat, lon, s, d] of trees) { flat.push(lat - last, lon - 12230000, s, d); last = lat; }
writeFileSync(new URL('../public/data/trees.json', import.meta.url), JSON.stringify({ shapes: SHAPES.map(s => s[0]), trees: flat }));
console.log(trees.length, 'trees', SHAPES.map((s, i) => `${s[0]} ${trees.filter(t => t[2] === i).length}`).join(', '));
