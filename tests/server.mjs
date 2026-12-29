// The server, end to end: real sockets, real protocol, a throwaway world file. Run: node tests/server.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VERSION, KEYS, unpackVehicle } from '../public/js/protocol.js';

let fails = 0; const ok = (what, pass, note = '') => { if (!pass) fails++; console.log(pass ? '  ok    ' : '  FAIL  ', what, note); };
const dir = mkdtempSync(join(tmpdir(), 'fog-')), port = 8500 + process.pid % 500, file = join(dir, 'world.json');
const start = () => new Promise((done, fail) => {
  const p = spawn(process.execPath, [new URL('../server/server.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FOGLINE_WORLD: file, FOGLINE_PLAYERS: '2' } });
  p.stdout.on('data', d => { if (/open http/.test(d)) done(p); }); p.stderr.pipe(process.stderr); p.on('exit', c => fail(new Error(`server exited ${c}`)));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const join_ = (name, token, extra = {}) => new Promise((done, fail) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), c = { ws, cars: new Map(), snaps: 0, seq: 0, bytes: 0, events: [] };
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', v: VERSION, name, token, ...extra }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data); c.bytes += e.data.length;
    if (m.t === 'no') return done({ ...c, refused: m.why }); if (m.t === 'welcome') { c.welcome = m; return; }
    c.snaps++; c.last = m; c.me = m.me; c.events.push(...m.ev); if (m.board) c.board = m.board; for (const k of m.gone) if (k[0] === 'v') c.cars.delete(+k.slice(1)); for (const row of m.v) c.cars.set(row[0], unpackVehicle(row));
    if (c.snaps === 1) done(c);
  };
  ws.onerror = () => fail(new Error('socket error'));
  /** Hold keys for a while, at 60 inputs a second like a browser. */
  c.hold = async (ms, { a = [0, 0, 0], h = [], tap = [], yaw = c.welcome.yaw } = {}) => { const bits = l => l.reduce((n, k) => n | 1 << KEYS.indexOf(k), 0), end = Date.now() + ms; let first = true; do { ws.send(JSON.stringify({ t: 'i', s: ++c.seq, a: [...a, yaw, -0.1, 0], h: bits(h), e: first ? bits(tap) : 0 })); first = false; await sleep(16); } while (Date.now() < end); };
});

let server = await start();
try {
  const base = `http://127.0.0.1:${port}`;
  ok('serves the game', (await fetch(`${base}/`)).ok && (await fetch(`${base}/js/net.js`)).ok && (await (await fetch(`${base}/mp.json`)).json()).ws === '/ws');
  const out = await Promise.all(['/..%2fserver/server.mjs', '/%2e%2e/README.md', '/api/index.php', '/../storage/world.json'].map(p => fetch(base + p).then(r => r.status)));
  ok('and nothing outside it', out.every(s => s === 404), out.join());

  const a = await join_('Ann', 'a'.repeat(32)), b = await join_('<b>Ann</b>', 'b'.repeat(32));
  ok('two join', a.welcome && b.welcome && a.welcome.id !== b.welcome.id); ok('names are tidied', b.welcome.name === 'bAnn/b', b.welcome.name);
  const full = await join_('Cy', 'c'.repeat(32)); ok('a full city says so', /full/.test(full.refused));
  await a.hold(700); ok('the world is reported', a.cars.size > 5 && a.last.players.length === 2, `${a.cars.size} cars`);

  const at = { x: a.me.x, z: a.me.z }; await a.hold(1000, { a: [0, 1, 0] }); await sleep(150); const walked = Math.hypot(a.me.x - at.x, a.me.z - at.z); ok('walking moves you', walked > 2 && walked < 8, `${walked.toFixed(1)} m`);
  ok('the other sees it', (() => { const p = b.last.players.find(q => q[0] === a.welcome.id); return p && Math.hypot(p[3] - a.me.x, p[5] - a.me.z) < 1; })());
  const before = a.me.x; await a.hold(500, { a: [1e9, 1e9, 1e9], yaw: null }); ok('silly numbers are tamed', Number.isFinite(a.me.x) && Math.abs(a.me.x - before) < 6);
  const n = a.bytes; await a.hold(2000); ok('the stream is modest', (a.bytes - n) / 2 < 120000, `${Math.round((a.bytes - n) / 2000)} kB/s`);

  b.ws.close(); await sleep(400); await a.hold(200); ok('leaving is noticed', a.last.players.length === 1 && a.events.some(e => e[1] === 'toast' && /left/.test(e[2][0])));
  const bad = new WebSocket(`ws://127.0.0.1:${port}/ws`); await new Promise(r => bad.onopen = r); bad.send('x'.repeat(10000)); ok('oversized messages are cut off', await new Promise(r => { bad.onclose = () => r(true); setTimeout(() => r(false), 2000); }));
  const rude = new WebSocket(`ws://127.0.0.1:${port}/ws`); await new Promise(r => rude.onopen = r); rude.send('{"t":"join","v":1,"name":{},"token":5}'); await sleep(300); rude.close(); ok('nonsense does not stop the server', (await fetch(`${base}/mp.json`)).ok);

  const here = { x: a.me.x, z: a.me.z }; a.ws.close(); await sleep(300);
  const saved = JSON.parse(readFileSync(file, 'utf8')); ok('progress is written, without the token', Object.keys(saved.players).length >= 2 && !JSON.stringify(saved).includes('aaaaaaaa'));
  server.removeAllListeners('exit'); server.kill(); await sleep(300); server = await start();
  const again = await join_('Ann', 'a'.repeat(32)); ok('and survives a restart', Math.hypot(again.me.x - here.x, again.me.z - here.z) < 25 && again.me.cash === 120); again.ws.close();
} finally { server.removeAllListeners('exit'); if (server.exitCode === null && !server.killed) { const gone = new Promise(r => server.on('exit', r)); server.kill(); await gone; } rmSync(dir, { recursive: true, force: true }); }
process.exit(fails ? 1 : 0);
