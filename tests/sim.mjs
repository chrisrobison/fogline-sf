// The rules, played with no screen: one player as in the browser, then two as on the server. Run: node tests/sim.mjs
import { loadWorld, pad, recorder } from './headless.mjs';
import { Game } from '../public/js/game.js';
import { Vehicle } from '../public/js/vehicle.js';
import { pointAt } from '../public/js/muni.js';

let fails = 0; const ok = (what, pass, note = '') => { if (!pass) fails++; console.log(pass ? '  ok    ' : '  FAIL  ', what, note); };
const world = loadWorld();
const run = (game, seconds, inputs = new Map()) => { for (let i = 0; i < seconds * 60; i++) { game.update(1 / 60, inputs); for (const k of inputs.values()) k.tap = null; } };
const press = (game, p, key) => { const i = pad(); i.tap = key; run(game, 1 / 60, new Map([[p, i]])); };
const putAt = (game, p, t) => { if (p.car) { Object.assign(p.car, { x: t.x, y: t.y, z: t.z, vx: 0, vz: 0, vy: 0 }); } Object.assign(p, { x: t.x, y: t.y, z: t.z }); };
const talk = (game, p) => { for (let i = 0; i < 20 && p.scene; i++) p.missions.advanceTalk(); };

// --- alone, the way the browser builds it ---------------------------------------------------
{
  const local = recorder(), game = new Game({ ...world, ...local }), p = game.player;
  ok('one local player with a car beside them', game.players.length === 1 && game.vehicles.some(v => v.kind === 'muscle' && Math.hypot(v.x - p.x, v.z - p.z) < 25));
  run(game, 5); ok('the streets fill', game.vehicles.length > 20 && game.people.length > 5, `${game.vehicles.length} cars, ${game.people.length} people`);
  const car = game.vehicles.find(v => v.kind === 'muscle' && !v.ai); putAt(game, p, { x: car.x + 2, y: car.y, z: car.z }); press(game, p, 'enter');
  ok('get in', p.car === car && car.driver === p);
  const at = { x: car.x, z: car.z }, drive = pad(); drive.gas = 1; run(game, 2, new Map([[p, drive]])); ok('drive', Math.hypot(car.x - at.x, car.z - at.z) > 5);
  const mags = game.board.actors.mags; game.police.clear(); putAt(game, p, { x: mags.x + 2, y: mags.y, z: mags.z }); run(game, 0.1); ok('offered a talk', /Talk to Mags/.test(p.missions.near), p.missions.near);
  press(game, p, 'action'); ok('story starts with a conversation', !!game.scene && game.missions.active?.m.id === 'starter'); talk(game, p); ok('then an objective', !game.scene && game.missions.targets.length === 1);
  putAt(game, p, game.missions.targets[0]); run(game, 0.2); talk(game, p); ok('second leg is timed', game.missions.active.step.time === 290);
  putAt(game, p, game.missions.targets[0]); run(game, 0.2); ok('mission passes and pays', game.missions.done.has('starter') && game.cash >= 620, `$${game.cash}`);
  game.police.set(2.2); run(game, 6); ok('police turn out', game.vehicles.some(v => v.ai?.type === 'cop'));
  game.hurtPlayer(p, 999); ok('can be flattened', p.state === 'dead'); run(game, 5); ok('and patched up', p.hp === 100 && !game.police.stars && !game.vehicles.some(v => v.ai?.type === 'cop'));
}

// --- Muni and the speed limits ----------------------------------------------------------------
{
  const local = recorder(), game = new Game({ ...world, ...local }), p = game.player, c = world.city;
  ok('the kerbs are furnished', c.busStops.length > 2000 && c.meters.length > 8000 && c.shelters.length > 400 && c.parklets.length > 10, `${c.busStops.length} stops, ${c.meters.length} meters`);
  ok('posted limits reach the streets', world.atlas.edges.some(e => e.limit === 35) && world.atlas.edges.some(e => e.limit === 20));
  // Stand on a busy line and watch the buses for three minutes.
  const route = c.transit.routes.find(r => r.name === '38'), at = pointAt(route, route.len / 2), q = world.atlas.nearestEdge(at.x, at.z, 20);
  Object.assign(p, { x: q.x, y: world.atlas.terrain(q.x, q.z), z: q.z }); p.safe = 1e9;
  const seen = new Set(), pulled = new Set(); let moved = 0;
  for (let i = 0; i < 360; i++) { run(game, 0.5); for (const v of game.vehicles) if (v.route) { seen.add(v.id); if (v.ai?.dwell > 1) pulled.add(v.id + ':' + v.ai.halt); if (v.speed > 4) moved++; } }
  ok('buses run their routes', seen.size >= 2 && moved > 50, `${seen.size} buses`);
  ok('and pull in at stops', pulled.size >= 3, `${pulled.size} stops made`);
  const car = new Vehicle('sports', p.x + 3, p.y, p.z, 0), cruiser = new Vehicle('police', p.x + 20, p.y, p.z, 0);
  cruiser.ai = { type: 'traffic', e: q.e, from: q.e.A }; game.vehicles.push(car, cruiser); p.car = car; car.driver = p; car.vx = q.e.dx * 30; car.vz = q.e.dz * 30;
  game.police.clear(); game.police.radar(car, car);
  ok('a patrol car clocks a speeder', game.police.stars === 1 && cruiser.ai.type === 'cop');
}

// --- two of them, the way the server builds it ----------------------------------------------
{
  const fx = recorder().fx, game = new Game({ ...world, fx }); game.headless = true;
  const a = game.addPlayer({ ...recorder(), name: 'Ann' }), b = game.addPlayer({ ...recorder(), name: 'Bo' }); game.startCar();
  run(game, 3); ok('two players share a world', game.players.length === 2 && Math.hypot(a.x - b.x, a.z - b.z) > 0.5);
  game.settle(b, ...(() => { const q = game.place([7560, 4700], 'walk'); return [q.x, q.z]; })()); run(game, 4);
  const around = p => game.vehicles.filter(v => Math.hypot(v.x - p.x, v.z - p.z) < 200).length, peds = p => game.people.filter(q => Math.hypot(q.x - p.x, q.z - p.z) < 130).length;
  ok('each has traffic around them', around(a) > 15 && around(b) > 15, `${around(a)} and ${around(b)}`); ok('and people', peds(a) > 2 && peds(b) > 2, `${peds(a)} and ${peds(b)}`);
  a.police.set(2.2); run(game, 6); const cops = p => game.vehicles.filter(v => v.ai?.type === 'cop' && v.ai.of === p.police).length;
  ok('the police chase the one who is wanted', cops(a) > 0 && cops(b) === 0 && b.police.stars === 0); a.police.clear(); ok('and stand down', cops(a) === 0);
  const dez = game.board.actors.dez, mags = game.board.actors.mags; game.settle(a, mags.x + 2, mags.z); game.settle(b, mags.x - 2, mags.z); a.y = b.y = mags.y; run(game, 0.2);
  press(game, a, 'action'); ok('both hear the briefing', game.board.story?.m.id === 'starter' && a.scene && a.scene === b.scene); talk(game, a); ok('both get the objective', !a.scene && !b.scene && b.missions.targets.length === 1);
  const car = game.vehicles.find(v => v.kind === 'muscle' && !v.ai) || game.startCar(); putAt(game, b, { x: car.x + 2, y: car.y, z: car.z }); press(game, b, 'enter'); ok('second player takes a car', car.driver === b);
  putAt(game, b, game.board.story.targets[0]); run(game, 0.2); talk(game, a); talk(game, b); putAt(game, b, game.board.story.targets[0]); run(game, 0.2); ok('either can finish it; both are paid', game.board.done.has('starter') && a.cash >= 620 && b.cash >= 620, `$${a.cash} $${b.cash}`);
  b.police.clear(); const race = game.board.races[0]; putAt(game, b, race.pos); run(game, 0.1); press(game, b, 'action'); ok('a race is your own', b.missions.solo?.kind === 'race' && !a.missions.active);
  putAt(game, a, { x: b.x + 3, y: b.y, z: b.z }); a.safe = 0; const hp = a.hp; game.hitPerson(a, 26, b, 0, 0); ok('players can hurt each other', a.hp < hp);
  game.pvp = false; const hp2 = a.hp; game.hitPerson(a, 26, b, 0, 0); ok('unless that is off', a.hp === hp2);
  b.missions.lost('test'); Object.assign(a, { x: b.x + 200 }); const story = game.board.list.find(m => m.id === 'grip'); game.board.start(story, 'mission', b); ok('a briefing for one who then leaves', !!b.scene && !a.scene);
  game.removePlayer(b); run(game, 45); ok('still plays out', !game.board.story.scene && game.board.story.step.do === 'enter', game.board.story.step.do);
  run(game, 1); ok('leaving frees the car', car.driver === null && game.players.length === 1 && dez);
  ok('the story waits for whoever is left', !!game.board.story); game.removePlayer(a); ok('an empty world forgets the job, not the progress', !game.board.story && game.board.done.has('starter'));
}
process.exit(fails ? 1 : 0);
