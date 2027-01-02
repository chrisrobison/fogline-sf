// What the server and the browsers say to each other. Both sides import this, so they cannot disagree.
// Messages are JSON. A snapshot carries only the things that changed since the last one that player was sent.
export const VERSION = 2;
export const TICK = 1 / 60, SNAP_EVERY = 3;                       // the world steps at 60 Hz and is reported at 20
export const SEE = { vehicle: 290, person: 150 };                 // metres; just past what is drawn
/** Keys the server needs to know about, as bits. The radio and the camera are the browser's own business. */
export const KEYS = ['fire', 'aim', 'jump', 'sprint', 'horn', 'enter', 'action', 'job', 'w1', 'w2', 'w3', 'wnext'];
export const STATES = ['walk', 'down', 'dead', 'flee', 'idle'];
export const LOOKS = [[0.68, 0.22, 0.12], [0.16, 0.42, 0.66], [0.86, 0.66, 0.16], [0.24, 0.52, 0.3], [0.52, 0.26, 0.6], [0.9, 0.9, 0.86], [0.12, 0.62, 0.6], [0.86, 0.36, 0.56]];

const r = (n, k = 100) => Math.round(n * k) / k;

export const packVehicle = v => [v.id, v.kind, ...v.color.map(c => r(c)), r(v.x), r(v.y), r(v.z), r(v.yaw, 1000), r(v.pitch, 1000), r(v.roll + v.lean, 1000), r(v.vx), r(v.vz), r(v.steer), Math.round(v.hp),
  (v.siren ? 1 : 0) | (v.dead ? 2 : 0) | (v.brake ? 4 : 0) | (v.driver || v.ai ? 8 : 0) | (v.fire > 0 ? 16 : 0), r(v.air > 0 ? v.air : 0), r(v.slip, 10), v.route || ''];
export function unpackVehicle(a) {
  const [id, kind, cr, cg, cb, x, y, z, yaw, pitch, roll, vx, vz, steer, hp, f, air, slip, route] = a;
  return { id, kind, color: [cr, cg, cb], x, y, z, yaw, pitch, roll, vx, vz, steer, hp, siren: !!(f & 1), dead: !!(f & 2), brake: f & 4 ? 1 : 0, driven: !!(f & 8), fire: f & 16 ? 1 : 0, air, slip, route };
}

export const packPerson = p => [p.id, r(p.x), r(p.y), r(p.z), r(p.yaw), r(p.speed, 10), r(p.tilt), STATES.indexOf(p.state), p.aim ? 1 : 0, r(Math.max(0, p.punch || 0))];
export function unpackPerson(a) { const [id, x, y, z, yaw, speed, tilt, s, aim, punch] = a; return { id, x, y, z, yaw, speed, tilt, state: STATES[s], aim, punch }; }
/** Sent once per person, the first time they come into view. */
export const packLook = p => ({ skin: p.skin, hair: p.hair, top: p.top, legs: p.legs, hat: p.hat, h: r(p.h), role: p.role });

/** Every post and tree that can be knocked down, in an order both sides build the same way. */
export const propList = city => [...city.oneways, ...city.trees, ...city.lamps, ...city.signals, ...city.stops, ...city.busStops, ...city.shelters, ...city.meters, ...city.limitSigns];

/** A display name, tidied. Empty if there is nothing left. */
export const cleanName = s => (typeof s === 'string' ? s.replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20).trim() : '');
