// Boot, menu and the frame loop.
import { createGL } from './gl.js';
import { buildAtlas } from './atlas.js';
import { buildCity } from './city.js';
import { buildLandmarks } from './landmarks.js';
import { Renderer } from './render.js';
import { Game, STILL } from './game.js';
import { findServer, connect, Replica } from './net.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { GameAudio } from './audio.js';
import { Store } from './store.js';
import { clock } from './missions.js';
import { clamp, damp } from './math.js';

const $ = id => document.getElementById(id), OPT = 'fogline.opts';
const opts = { vol: 0.7, mus: 0.6, sens: 1, gfx: 'auto', name: '', ...(() => { try { return JSON.parse(localStorage.getItem(OPT)); } catch { return {}; } })() };
const canvas = $('view'), audio = new GameAudio(), store = new Store('api'), input = new Input(canvas);
let renderer, atlas, city, data, hud, game, playing = false, last = 0, slow = 0, night = 0, server = null;

const breathe = msg => { $('load').textContent = msg; return new Promise(r => setTimeout(r, 30)); };
const json = async f => { const r = await fetch(`data/${f}.json`); if (!r.ok) throw new Error(`Could not load data/${f}.json`); return r.json(); };

async function boot() {
  const gl = createGL(canvas), [map, streets, places, missions, ...real] = await Promise.all(['city', 'streets', 'places', 'missions', 'buildings', 'buildings-osm'].map(json)); data = { places, missions };
  await breathe('Surveying the hills'); atlas = buildAtlas(map, streets, await json('grade')); const marks = buildLandmarks(atlas);
  await breathe('Building fifty thousand houses'); city = buildCity(atlas, marks.reserved, real, await json('trees'), await json('shops'), { muni: await json('muni'), curb: await json('curb') });
  await breathe('Rolling in the fog'); renderer = new Renderer(gl, atlas, city, marks); hud = new Hud(atlas); city.parts = city.roofs = city.shapes = null; newGame();
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); pause(); keep(); $('net').textContent = 'The graphics driver restarted. Reload the page to carry on from your last save.'; renderer = null; });
  requestAnimationFrame(frame); $('load').hidden = true; $('nav').hidden = false; $('go').focus();
  findServer().then(url => { server = url; $('together').hidden = !url; });
  await store.connect(opts.name); const save = await store.load(); if (save) { $('go').textContent = 'Continue'; $('fresh').hidden = false; if (!playing) apply(save); }
  $('net').textContent = store.online ? 'Connected. Saves and race times are kept on the server.' : 'Playing offline. Your progress is saved in this browser.';
}
function newGame() { use(new Game({ atlas, city, data, hud, audio, store })); }
function use(next) { game?.props.reset(renderer); game = next; game.input = input; hud.say(null); hud.objective(''); hud.timer(null); window.game = game; window.step = step; }
/** Save the solo game. A shared city is kept by its server. */
function keep() { if (game && !game.replica) store.save(game); }

// --- the shared city -----------------------------------------------------------------------------------
async function together() {
  if (game.replica) return alone('');
  const button = $('together'); button.disabled = true; audio.start(); $('net').textContent = 'Joining the shared city…';
  try {
    const link = await connect(server, opts.name); if (game.greeted) keep();
    link.onclose = () => alone('Lost the connection to the shared city.');
    use(new Replica({ atlas, city, data, hud, audio }, link)); game.greeted = true;
    button.textContent = 'Leave shared city'; $('fresh').hidden = true; $('net').textContent = 'In the shared city. It carries on while this menu is open.'; play();
  } catch (e) { $('net').textContent = e.message; }
  button.disabled = false;
}
/** Back to your own city, as you left it. */
async function alone(why) {
  if (hud.open) hud.toggleMap(game, false); game.leave(); if (playing) pause(); newGame(); $('together').textContent = 'Play together'; const save = await store.load(); if (save && !game.replica) apply(save);
  $('go').textContent = save ? 'Continue' : 'Play'; $('fresh').hidden = !save; $('net').textContent = why || 'Back in your own city.';
}
function apply(s) {
  try { game.cash = s.cash; game.hour = s.hour; Object.assign(game.stats, s.stats); game.missions.load(s.missions); const p = game.player; p.guns = s.guns; p.hp = s.hp; p.armor = s.armor; if (s.x != null) { const q = atlas.nearestEdge(s.x, s.z, 200); const e = q?.e; if (e && !e.deck) { const o = (e.hw + 1.6), x = q.x - e.dz * o, z = q.z + e.dx * o; game.vehicles = game.vehicles.filter(v => v.slot == null); game.pop.parked.clear(); Object.assign(p, { x, z, y: game.floor(x, z) }); p.fresh = true; } } } catch (e) { console.warn('Save could not be read; starting fresh.', e); }
}

function play() { audio.start(); audio.setVolume(opts.vol); audio.music = opts.mus; playing = true; input.live = true; input.flush(); $('menu').hidden = true; $('hud').hidden = false; canvas.focus(); if (matchMedia('(pointer: coarse)').matches && !input.touch) { input.enableTouch($('touch')); document.body.classList.add('touch'); } if (input.touch) $('touch').hidden = false; else try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* click to look instead */ }
  if (!game.greeted) { game.greeted = true; if (!game.missions.done.size) { hud.toast('F to get in the green car'); hud.toast('M for the city map'); hud.toast('Mags is waiting at the yellow light'); } } }
function pause() { if (!playing) return; playing = false; input.live = false; input.held.clear(); keep(); document.exitPointerLock?.(); $('menu').hidden = false; $('hud').hidden = true; $('touch').hidden = true; $('go').textContent = 'Continue'; $('fresh').hidden = !!game.replica; $('go').focus(); }

/** Advance the world by dt seconds in stable slices. */
function step(dt) {
  if (game.replica) { game.update(dt, playing && !hud.open ? input : STILL); input.flush(); return; }
  const n = Math.max(1, Math.ceil(dt / (1 / 60 + 0.001))); for (let i = 0; i < n; i++) { if (game.scene) { if ((input.hit('action') || input.hit('fire') || input.hit('jump')) && game.scene.t > 0.25) { game.missions.advanceTalk(); input.flush(); } } game.update(dt / n, input); if (i === 0) input.flush(); }
}

function frame(now) {
  requestAnimationFrame(frame); if (!renderer) return; const real = (now - last) / 1000 || 0.016, dt = Math.min(0.05, real); last = now; input.poll(dt);
  if (playing && input.hit('map')) { hud.toggleMap(game); input.flush(); } if (playing && input.hit('pause')) { if (hud.open) hud.toggleMap(game, false); else pause(); input.flush(); }
  const run = playing && !hud.open; if (game.replica) step(Math.min(0.2, real)); else if (run) step(dt); draw(dt, now / 1000, run); audio.update(run ? game : null, dt, !run); if (run) hud.update(game, dt); else input.flush();
  if (run && opts.gfx === 'auto') { slow += ((dt > 0.0215 ? 1 : dt < 0.0175 ? -0.35 : 0) - slow) * 0.02; if (slow > 0.5 && renderer.scale > 0.5) { renderer.scale -= 0.1; renderer.ao = renderer.scale > 0.75; renderer.far = Math.max(800, renderer.far - 120); slow = 0; } else if (slow < -0.33 && renderer.scale < 1) { renderer.scale += 0.05; renderer.ao = renderer.scale > 0.75; slow = 0; } }
}
/** Conversation shot: the first angle with nothing in the way, then a slow drift. */
function sceneCamera(p) {
  const f = game.focus, s = game.scene, at = a => { const x = f.x + Math.sin(a) * 5, z = f.z + Math.cos(a) * 5; return { x, z, y: Math.max(f.y + 1.9, game.ground(x, z, f.y + 2) + 0.7), tx: f.x, ty: f.y + 1.25, tz: f.z, fov: 0.85 }; };
  const clear = c => !game.solidAt(c.x, c.y, c.z, 0.5) && game.clearLine(c.x, c.y, c.z, f.x, f.y + 1.5, f.z) && !city.trunks.near(c.x, c.z, 4.5, q => q.type === 'tree' && Math.hypot(q.x - c.x, q.z - c.z) < 3.6) && !game.vehicles.some(v => v !== p.car && Math.hypot(v.x - c.x, v.z - c.z) < 4);
  if (s.angle == null) { const base = -p.yaw - 0.6; s.angle = [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4, 3.1].map(d => base + d).find(a => clear(at(a))) ?? false; s.drift = 0; }
  if (s.angle === false) return null; s.drift += 0.0009; const c = at(s.angle + Math.min(0.4, s.drift)); game.sceneCam = c; return clear(c) ? c : at(s.angle);
}
function draw(dt, t, run) {
  const p = game.player; let cam;
  if (run || hud.open || game.greeted) { p.camera(run || game.replica ? dt : 0); cam = p.cam; if (game.scene) cam = sceneCamera(p) || p.cam; }
  else { const a = t * 0.035 + 2.2, [cx, cz] = atlas.proj([7985, 4090]), x = cx + Math.sin(a) * 330, z = cz + Math.cos(a) * 330; cam = { x, y: 128, z, tx: cx - Math.cos(a) * 130, ty: 32, tz: cz + Math.sin(a) * 130, fov: 0.95 }; }
  const L = renderer.lighting(game.hour, game.fog); night = L.night; game.draw(renderer, night); const f = run || game.greeted ? game.focus : { x: cam.tx, y: 20, z: cam.tz };
  renderer.render(cam, { hour: game.hour, time: game.time + (run || game.replica ? 0 : t), fogginess: game.fog, focus: [f.x + Math.sin(p.cam.yaw) * 45, f.y, f.z - Math.cos(p.cam.yaw) * 45], head: game.headlights(night), dark: game.props.dark(game.focus) });
  $('names').hidden = !(game.replica && playing && !hud.open); if (!$('names').hidden) game.labels($('names'), cam, canvas);
}

// --- menu wiring ----------------------------------------------------------------------------------
$('go').onclick = play; $('together').onclick = together; $('fresh').onclick = e => { if (e.target.dataset.sure) { store.wipe(); newGame(); e.target.dataset.sure = ''; e.target.textContent = 'Start over'; play(); } else { e.target.dataset.sure = 1; e.target.textContent = 'Erase this save and start over?'; } };
for (const b of document.querySelectorAll('[data-panel]')) b.onclick = () => { for (const q of document.querySelectorAll('[data-panel]')) { const on = q === b && $(q.dataset.panel).hidden; $(q.dataset.panel).hidden = !on; q.setAttribute('aria-expanded', on); } if (b.dataset.panel === 'boards') board(data.missions.races[0].id); };
async function board(id) {
  $('tabs').replaceChildren(...data.missions.races.map(r => { const b = document.createElement('button'); b.textContent = r.title; b.setAttribute('aria-pressed', r.id === id); b.onclick = () => board(r.id); return b; }));
  const rows = await store.board(id), note = s => { const l = document.createElement('li'); l.className = 'note'; l.textContent = s; return l; }, mine = game.missions.best[id];
  $('scores').replaceChildren(...(rows?.length ? rows.map(r => { const l = document.createElement('li'), t = document.createElement('span'); l.textContent = r.name; t.textContent = clock(r.ms / 1000); l.append(t); return l; }) : [note(rows ? 'No times yet. The board is yours to open.' : 'Shared times need the PHP server.')]), ...(mine ? [note(`Your best: ${clock(mine)}`)] : []));
}
const bind = (id, key, f) => { const e = $(id); e.value = opts[key]; e.addEventListener('input', () => { opts[key] = e.type === 'range' ? +e.value : e.value; try { localStorage.setItem(OPT, JSON.stringify(opts)); } catch { /* fine */ } f(opts[key]); }); f(opts[key]); };
bind('o-vol', 'vol', v => audio.setVolume(v)); bind('o-mus', 'mus', v => { audio.music = v; }); bind('o-sens', 'sens', v => { input.sens = v; }); bind('o-gfx', 'gfx', v => { if (renderer) { renderer.scale = v === 'low' ? 0.6 : 1; renderer.ao = v !== 'low'; renderer.far = v === 'low' ? 850 : 1500; } }); bind('o-name', 'name', () => {}); $('o-name').addEventListener('change', e => { if (e.target.value.trim()) store.rename(e.target.value).catch(() => {}); });
$('say').addEventListener('click', () => input.press('action')); addEventListener('pointerdown', e => { if (game?.scene && e.pointerType === 'touch') input.press('action'); });
document.addEventListener('visibilitychange', () => { if (document.hidden && playing) pause(); });
boot().then(() => { hud.onClose = () => hud.toggleMap(game, false); if (opts.gfx === 'low') { renderer.ao = false; renderer.scale = 0.6; renderer.far = 850; } }).catch(e => { console.error(e); $('load').textContent = e.message; $('load').className = 'err'; });
