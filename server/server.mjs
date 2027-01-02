// The shared city. Serves the game and runs the world:  node server/server.mjs
// PORT (8080), HOST (all), FOGLINE_PLAYERS (8), FOGLINE_PVP (1), FOGLINE_WORLD (storage/world.json),
// FOGLINE_ORIGINS: comma-separated pages allowed to connect besides this server's own, or * for any.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildAtlas } from '../public/js/atlas.js';
import { buildLandmarks } from '../public/js/landmarks.js';
import { buildCity } from '../public/js/city.js';
import { TICK } from '../public/js/protocol.js';
import { accept } from './ws.mjs';
import { Room } from './room.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PUBLIC = join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg' };
const env = process.env, read = f => JSON.parse(readFileSync(join(PUBLIC, 'data', `${f}.json`), 'utf8'));

const atlas = buildAtlas(read('city'), read('streets'), read('grade')), city = buildCity(atlas, buildLandmarks(atlas).reserved, [read('buildings'), read('buildings-osm')], read('trees'), read('shops'), { muni: read('muni'), curb: read('curb') });
const room = new Room({ world: { atlas, city, data: { places: read('places'), missions: read('missions') } }, file: env.FOGLINE_WORLD || join(ROOT, 'storage', 'world.json'), max: Number(env.FOGLINE_PLAYERS) || 8, pvp: env.FOGLINE_PVP !== '0', log: m => console.log(m) });

const zipped = new Map();
const server = createServer(async (req, res) => {
  const reply = (code, headers = {}, body = '') => { res.writeHead(code, { 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(req.method === 'HEAD' ? '' : body); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405);
  let path; try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return reply(400); }
  if (path === '/mp.json') return reply(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }, JSON.stringify({ ws: '/ws', players: room.seats.size, max: room.max }));
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(PUBLIC, path)), type = TYPES[extname(file)];
  if (!file.startsWith(PUBLIC + sep) || !type) return reply(404);
  try {
    const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || ''); let body = await readFile(file);
    if (gz) { let z = zipped.get(file); if (!z || !z.from.equals(body)) zipped.set(file, z = { from: body, to: gzipSync(body) }); body = z.to; }
    reply(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) }, body);
  } catch { reply(404); }
});

server.maxConnections = 200;
const origins = (env.FOGLINE_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
server.on('upgrade', (req, socket, head) => {
  // A proxy on this machine that rewrites Host says what the browser asked for in X-Forwarded-Host.
  const local = /^(::ffff:)?127\.|^::1$/.test(socket.remoteAddress), host = (local && req.headers['x-forwarded-host']?.split(',').pop().trim()) || req.headers.host;
  const from = req.headers.origin, own = from && URL.canParse(from) && new URL(from).host === host;
  if (req.url !== '/ws' || head.length || (from && !own && !origins.includes('*') && !origins.includes(from))) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  const ws = accept(req, socket); if (ws) room.connect(ws);
});

// Step the world at a steady rate. If the machine falls far behind, let the time go rather than spiral.
let last = performance.now(), owed = 0;
setInterval(() => { const now = performance.now(); owed = Math.min(0.25, owed + (now - last) / 1000); last = now; for (; owed >= TICK; owed -= TICK) room.tick(); }, 8);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const s of room.seats) room.keep(s, s.player); room.flush(); process.exit(0); });

server.listen(Number(env.PORT) || 8080, env.HOST || undefined, () => console.log(`Fogline: open http://localhost:${server.address().port}`));
