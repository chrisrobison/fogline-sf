// Bakes Kenney's Car Kit (CC0, https://kenney.nl/assets/car-kit) into public/data/cars.json.
//   node tools/build-cars.mjs "path/to/kit/Models/GLB format"
// Wheels are only measured: the game draws its own so they can spin and steer.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARS, MAT } from '../public/js/meshes.js';
import { readFileSync } from 'node:fs';
import {inflateSync} from 'node:zlib';
function png(file){const b=readFileSync(file);let p=8,w,h,type,idat=[],plte;while(p<b.length){const n=b.readUInt32BE(p),t=b.toString('latin1',p+4,p+8),d=b.subarray(p+8,p+8+n);if(t==='IHDR'){w=d.readUInt32BE(0);h=d.readUInt32BE(4);type=d[9];if(d[8]!==8||d[12])throw Error('png');}if(t==='PLTE')plte=d;if(t==='IDAT')idat.push(d);p+=12+n;}
const bpp={2:3,6:4,3:1}[type],raw=inflateSync(Buffer.concat(idat)),out=Buffer.alloc(w*h*bpp),L=w*bpp;for(let y=0;y<h;y++){const f=raw[y*(L+1)];for(let x=0;x<L;x++){const v=raw[y*(L+1)+1+x],a=x>=bpp?out[y*L+x-bpp]:0,c=y?out[(y-1)*L+x]:0,d=x>=bpp&&y?out[(y-1)*L+x-bpp]:0;let q=0;if(f===1)q=a;else if(f===2)q=c;else if(f===3)q=(a+c)>>1;else if(f===4){const m=a+c-d,pa=Math.abs(m-a),pc=Math.abs(m-c),pd=Math.abs(m-d);q=pa<=pc&&pa<=pd?a:pc<=pd?c:d;}out[y*L+x]=v+q;}}
return (u,v)=>{const x=Math.min(w-1,Math.max(0,Math.floor(u*w))),y=Math.min(h-1,Math.max(0,Math.floor(v*h))),i=(y*w+x)*bpp;return type===3?[...plte.subarray(out[i]*3,out[i]*3+3)]:[out[i],out[i+1],out[i+2]];};}
function glb(file){const b=readFileSync(file),jl=b.readUInt32LE(12),j=JSON.parse(b.toString('utf8',20,20+jl)),bin=b.subarray(28+jl);
const acc=i=>{const a=j.accessors[i],v=j.bufferViews[a.bufferView],n={SCALAR:1,VEC2:2,VEC3:3}[a.type],S={5126:4,5123:2,5125:4,5121:1}[a.componentType],stride=v.byteStride||n*S,o=(v.byteOffset||0)+(a.byteOffset||0);return Array.from({length:a.count},(_,k)=>Array.from({length:n},(_,c)=>{const at=o+k*stride+c*S;return a.componentType===5126?bin.readFloatLE(at):a.componentType===5123?bin.readUInt16LE(at):a.componentType===5125?bin.readUInt32LE(at):bin[at];}));};
const parts=[];const walk=(i,off)=>{const n=j.nodes[i];if(n.rotation||n.scale||n.matrix)throw Error('transform in '+file);const t=(n.translation||[0,0,0]).map((v,k)=>v+off[k]);if(n.mesh!=null){const tris=[];for(const p of j.meshes[n.mesh].primitives){const P=acc(p.attributes.POSITION),U=acc(p.attributes.TEXCOORD_0),I=acc(p.indices).map(x=>x[0]);for(let k=0;k<I.length;k+=3){const ids=I.slice(k,k+3);tris.push({p:ids.map(q=>P[q].map((v,c)=>v+t[c])),uv:[0,1].map(c=>ids.reduce((s,q)=>s+U[q][c],0)/3)});}}parts.push({name:n.name,at:t,tris});}(n.children||[]).forEach(c=>walk(c,t));};
j.scenes[j.scene||0].nodes.forEach(i=>walk(i,[0,0,0]));return parts;}

// Which kit model stands in for which car. The rest (muscle, robo, bus, cable car) stay procedural.
const USE = { sedan: 'sedan', hatch: 'hatchback-sports', sports: 'sedan-sports', suv: 'suv', taxi: 'taxi', police: 'police', van: 'van' };
const dir = process.argv[2]; if (!dir) throw new Error('Give the folder that holds the .glb files');
const tex = png(join(dir, 'Textures', 'colormap.png')), isWheel = n => /^wheel-(front|back)-(left|right)$/.test(n);
const lum = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b, vivid = c => Math.max(...c) - Math.min(...c) > 60;
const area = ([a, b, c]) => { const u = b.map((v, i) => v - a[i]), v = c.map((x, i) => x - a[i]); return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; };

/** The palette says what a face is. p is the triangle's centre as the kit has it: +z forward, about 1.4 to the nose. */
function lamp([r, g, b], [, y, z], police) {
  if (b >= 254 && r <= 246 && g >= 238) return MAT.glass;
  if (police && r > 220 && g < 110 && b < 75 && (y > 1.15 || z > 1.35)) return MAT.red;
  if (police && b > 190 && r < 110 && (y > 1.15 || z > 1.35)) return MAT.blue;
  if (r === 255 && g >= 196 && b < 63 && z > 0.9) return MAT.head;
  if (r > 200 && g < 90 && b < 75 && z < -0.9) return MAT.tail;
  return null;
}

const out = {};
for (const [kind, name] of Object.entries(USE)) {
  const spec = CARS[kind], parts = glb(join(dir, `${name}.glb`)), all = parts.flatMap(p => p.tris.flatMap(t => t.p));
  const span = k => Math.max(...all.map(p => p[k])) - Math.min(...all.map(p => p[k]));
  const scale = [spec.wid / span(0), spec.h / span(1), spec.len / span(2)];
  const tris = parts.filter(p => !isWheel(p.name)).flatMap(p => p.tris).map(t => ({ p: t.p, c: tex(...t.uv), mid: [0, 1, 2].map(k => (t.p[0][k] + t.p[1][k] + t.p[2][k]) / 3) }));

  // The body colour is the most widespread vivid one. Police keep their black and white, so only the white takes paint.
  const sizes = new Map(); for (const t of tris) if (vivid(t.c) && lamp(t.c, t.mid) == null) sizes.set(t.c.join(), (sizes.get(t.c.join()) || 0) + area(t.p));
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0].split(',').map(Number);
  const near = c => vivid(c) && Math.hypot(...[0, 1, 2].map(k => c[k] / lum(c) - body[k] / lum(body))) < 0.35;
  const palette = [], index = new Map(), t = [];
  for (const tri of tris) {
    let m = lamp(tri.c, tri.mid, kind === 'police'), col = tri.c.map(v => v / 255);
    if (m == null && kind === 'police' && !vivid(tri.c) && lum(tri.c) > 190) m = MAT.paint;
    else if (m == null && kind !== 'police' && body && near(tri.c)) { m = MAT.paint; col = Array(3).fill(Math.min(1.25, lum(tri.c) / lum(body))); }
    const entry = [...col.map(v => Math.round(v * 50) / 50), m ?? MAT.plain], key = entry.join();
    if (!index.has(key)) index.set(key, palette.push(entry) - 1);
    // Turn to face -z, the game's forward.
    t.push(...tri.p.flatMap(p => [-p[0] * scale[0], p[1] * scale[1], -p[2] * scale[2]].map(v => Math.round(v * 1000) / 1000)), index.get(key));
  }
  const tyres = parts.filter(p => isWheel(p.name)), wr = +(tyres[0].at[1] * scale[1]).toFixed(3);
  const x = +(spec.wid / 2 - 0.13).toFixed(3), wheels = tyres.map(w => { const front = w.at[2] > 0; return [(w.at[0] > 0 ? -1 : 1) * x, wr, +(-w.at[2] * scale[2]).toFixed(3), front ? 1 : 0]; });
  out[kind] = { wr, wheels, palette, t };
  console.log(kind.padEnd(7), name.padEnd(17), `${t.length / 10} triangles`);
}
writeFileSync(fileURLToPath(new URL('../public/data/cars.json', import.meta.url)), JSON.stringify(out));
