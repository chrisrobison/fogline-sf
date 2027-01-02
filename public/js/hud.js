// DOM heads-up display, minimap and full map.
import { segPoint, clamp, dist } from './math.js';
import { whereabouts } from './atlas.js';
import { clock } from './missions.js';
import { WEAPONS } from './player.js';

const $ = id => document.getElementById(id);

/** Direction arrows along one-way streets. gap and size are in metres; X and Z place a point on the canvas; k is pixels per metre there. */
function oneWayArrows(x, edges, gap, size, X, Z, k, col) {
  x.beginPath(); const r = size * k;
  for (const e of edges) if (e.one && e.w !== 0 && !e.fwy) for (let s = gap - ((e.phase % gap) + gap + gap / 2) % gap; s < e.len; s += gap) {
    const u = e.dx * (e.one === 1 ? 1 : -1), v = e.dz * (e.one === 1 ? 1 : -1), px = X(e.A.x + e.dx * s), pz = Z(e.A.z + e.dz * s);
    x.moveTo(px + u * r, pz + v * r); x.lineTo(px - u * r * 0.7 - v * r * 0.75, pz - v * r * 0.7 + u * r * 0.75); x.lineTo(px - u * r * 0.7 + v * r * 0.75, pz - v * r * 0.7 - u * r * 0.75); x.closePath();
  }
  x.fillStyle = col; x.fill();
}

export class Hud {
  constructor(atlas) { this.atlas = atlas; this.mini = $('mini'); this.big$ = $('big-map'); this.txt = {}; this.zoom = 1; this.ox = this.oz = 0; this.t = 0; this.open = false; this.initMap(); }
  text(id, v) { if (this.txt[id] !== v) { this.txt[id] = v; $(id).textContent = v; } }
  toast(s, bad) { const d = document.createElement('div'); d.textContent = s; if (bad) d.className = 'bad'; const t = $('toasts'); t.append(d); if (t.children.length > 4) t.firstChild.remove(); setTimeout(() => d.remove(), 4300); }
  big(a, b = '') { const e = $('big'); e.children[0].textContent = a; e.children[1].textContent = b; e.classList.remove('on'); void e.offsetWidth; e.classList.add('on'); }
  say(who, line) { const e = $('say'); e.hidden = !who; if (who) { e.children[0].textContent = who; e.children[1].textContent = line; } }
  objective(s) { this.text('objective', s); }
  timer(t) { this.text('timer', t == null ? '' : clock(t)); this.down = t; }
  carName(s) { this.toast(s); }
  hurt(n) { this.hurtA = clamp((this.hurtA || 0) + n / 30, 0.25, 1); }
  blink() { $('shade').animate?.([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], 900); }
  wanted(n, up) { if (up) this.flash = 1.5; }

  update(g, dt) {
    const p = g.player, f = g.focus, stars = g.police.stars, key = stars + (g.police.cool > 0.5 ? 'f' : ''); this.t -= dt; this.hurtA = Math.max(0, (this.hurtA || 0) - dt * 1.5);
    if (this.lastHurt !== this.hurtA) { this.lastHurt = this.hurtA; $('hurt').style.opacity = this.hurtA; }
    if (this.txt.stars !== key) { this.txt.stars = key; const e = $('stars'); e.replaceChildren(); for (let i = 0; i < 5; i++) { if (!stars) break; const s = document.createElement(i < stars ? 'span' : 'i'); s.textContent = '★'; e.append(s); } e.className = key.endsWith('f') ? 'fade' : ''; }
    this.text('cash', '$' + Math.floor(g.cash).toLocaleString('en-US')); const h = Math.floor(g.hour), m = Math.floor(g.hour % 1 * 60); this.text('clock', `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`);
    this.text('gun', p.car ? '' : WEAPONS[p.weapon].name + (p.weapon === 'fists' ? '' : ' ' + p.guns[p.weapon])); $('hp').style.setProperty('--v', p.hp + '%'); $('ar').style.setProperty('--v', p.armor + '%');
    if (this.txt.spd !== (p.car ? Math.round(p.car.speed * 2.237) : -1)) { this.txt.spd = p.car ? Math.round(p.car.speed * 2.237) : -1; $('speed').innerHTML = p.car ? `${this.txt.spd}<small>mph</small>` : ''; }
    $('timer').classList.toggle('low', this.down != null && this.down < 15 && !!g.missions.active?.step?.time); $('cross').classList.toggle('on', !p.car && !!p.aim);
    if (this.t <= 0) { this.t = 0.3; const q = this.atlas.nearestEdge(f.x, f.z, 45, f.y); this.text('street', q ? q.e.name : this.atlas.parkAt(f.x, f.z)?.name || 'Off the map'); this.text('between', q ? whereabouts(q) : ''); this.text('hood', this.atlas.zoneAt(f.x, f.z).name); this.text('limit', q && p.car ? String(q.e.limit) : ''); $('limit').hidden = !(q && p.car && !q.e.fwy); }
    const n = g.missions.near; if (this.txt.near !== n) { this.txt.near = n; const e = $('prompt'); e.replaceChildren(); if (n) { const k = document.createElement('kbd'); k.textContent = 'E'; e.append(k, n); } }
    this.drawMini(g);
  }

  drawMini(g) {
    const c = this.mini, S = c.clientWidth, d = Math.min(devicePixelRatio || 1, 2); if (!S) return; if (c.width !== S * d) c.width = c.height = S * d; const x = c.getContext('2d'), f = g.focus, sp = g.player.car ? g.player.car.speed : 0, k = S / (190 + sp * 5), a = -g.player.cam.yaw, R = S / 2;
    x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = this.atlas.shore(f.x, f.z) < -30 ? '#1d4a57' : '#3d4a43'; x.fillRect(0, 0, S, S); x.translate(R, R); x.rotate(a); x.scale(k, k); x.translate(-f.x, -f.z);
    const reach = R / k * 1.1; x.fillStyle = '#1d4a57'; x.beginPath(); x.rect(f.x - reach * 2, f.z - reach * 2, reach * 4, reach * 4); for (const p of this.atlas.coast) { p.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.closePath(); } x.fill('evenodd');
    x.fillStyle = '#4c7247'; for (const p of this.atlas.parks) if (p.trees > 0.05) { x.beginPath(); p.poly.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.fill(); }
    x.lineCap = 'round'; const seen = new Set(), es = []; this.atlas.edgeGrid.near(f.x, f.z, reach, e => { if (!seen.has(e)) { seen.add(e); es.push(e); } }); x.strokeStyle = '#c9c4b8'; for (const w of [0, 1, 2, 4, 3]) { x.lineWidth = [5, 8, 14, 17, 7][w]; if (w > 2) x.strokeStyle = '#e0a04a'; x.beginPath(); for (const e of es) if (e.w === w) { x.moveTo(e.A.x, e.A.z); x.lineTo(e.B.x, e.B.z); } x.stroke(); }
    oneWayArrows(x, es, 48, 5.2, v => v, v => v, 1, '#2c4650');
    if (g.missions.path) { x.strokeStyle = '#ff5a8c'; x.lineWidth = 5 / k; x.lineJoin = 'round'; x.beginPath(); g.missions.path.forEach((q, i) => (i ? x.lineTo(q.x, q.z) : x.moveTo(q.x, q.z))); x.stroke(); }
    const dot = (X, Z, r, col, far, label) => { const dx = X - f.x, dz = Z - f.z, L = Math.hypot(dx, dz), lim = (R - 9) / k; let px = dx, pz = dz; if (L > lim) { if (!far) return; px *= lim / L; pz *= lim / L; } x.save(); x.translate(f.x + px, f.z + pz); x.rotate(-a); x.scale(1 / k, 1 / k); x.beginPath(); x.arc(0, 0, r, 0, 7); x.fillStyle = col; x.fill(); x.lineWidth = 1.5; x.strokeStyle = '#0b1f27'; x.stroke(); if (label) { x.fillStyle = '#0b1f27'; x.font = '700 12px sans-serif'; x.textAlign = 'center'; x.fillText(label, 0, 4.3); } x.restore(); };
    for (const b of g.missions.blips()) dot(b.x, b.z, b.label ? 9 : 5.5, b.c, b.far, b.label); for (const q of g.players.slice(1)) dot(q.focus.x, q.focus.z, 7, '#f3ece0', true, q.name[0]); for (const v of g.vehicles) if (v.siren) dot(v.x, v.z, 4.5, Math.sin(g.time * 14) > 0 ? '#ff4b4b' : '#5a8cff'); for (const p of g.people) if (p.role === 'cop' && !p.down) dot(p.x, p.z, 3, '#5a8cff');
    x.setTransform(d, 0, 0, d, R * d, R * d); x.rotate(f.yaw + a); x.fillStyle = '#fff'; x.strokeStyle = '#0b1f27'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(0, -9); x.lineTo(6.5, 7); x.lineTo(0, 3.5); x.lineTo(-6.5, 7); x.closePath(); x.fill(); x.stroke();
    x.setTransform(d, 0, 0, d, R * d, R * d); const nx = Math.sin(a) * (R - 10), nz = -Math.cos(a) * (R - 10); x.fillStyle = '#fff'; x.font = '700 13px sans-serif'; x.textAlign = 'center'; x.fillText('N', nx, nz + 5);
  }

  // --- full map ----------------------------------------------------------------------------
  initMap() {
    const c = this.big$; let down = null, moved = 0;
    c.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; moved = 0; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', e => { if (!down) return; const dx = e.clientX - down.x, dy = e.clientY - down.y; moved += Math.abs(dx) + Math.abs(dy); if (moved > 6) { this.ox -= dx / this.k; this.oz -= dy / this.k; this.drawMap(); } down = { x: e.clientX, y: e.clientY }; });
    c.addEventListener('pointerup', e => { if (down && moved <= 6 && this.g) { const x = (e.clientX - c.clientWidth / 2) / this.k + this.ox, z = (e.clientY - c.clientHeight / 2) / this.k + this.oz, q = this.atlas.nearestEdge(x, z, 90), w = this.g.missions.waypoint; this.g.missions.waypoint = !q || (w && dist(w.x, w.z, x, z) < 40) ? null : { x: q.x, z: q.z }; this.g.missions.guide(this.g.focus); this.drawMap(); } down = null; });
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoom = clamp(this.zoom * Math.exp(-e.deltaY * 0.0015), 0.9, 14); this.drawMap(); }, { passive: false }); $('map-close').addEventListener('click', () => this.onClose?.());
  }
  toggleMap(g, on = !this.open) { this.open = on; this.g = g; $('map').hidden = !on; if (!on) g.input.holdMouse(); else { g.input.freeMouse(); this.zoom = 3.2; this.ox = g.focus.x; this.oz = g.focus.z; this.drawMap(); } }
  drawMap() {
    const c = this.big$, d = Math.min(devicePixelRatio || 1, 2), W = c.clientWidth, H = c.clientHeight, b = this.atlas.bounds, g = this.g; c.width = W * d; c.height = H * d; const x = c.getContext('2d'), k = this.k = Math.min(W / (b.x1 - b.x0), H / (b.z1 - b.z0)) * this.zoom; this.ox = clamp(this.ox, b.x0, b.x1); this.oz = clamp(this.oz, b.z0, b.z1);
    const X = v => (v - this.ox) * k + W / 2, Z = v => (v - this.oz) * k + H / 2, poly = p => { x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(X(q[0]), Z(q[1])) : x.moveTo(X(q[0]), Z(q[1])))); x.closePath(); x.fill(); };
    x.scale(d, d); x.fillStyle = '#1d4a57'; x.fillRect(0, 0, W, H); x.fillStyle = '#e9e0cd'; this.atlas.coast.forEach(poly); for (const p of this.atlas.parks) { x.fillStyle = p.name === 'Ocean Beach' ? '#f0d9a4' : '#b9cf9c'; poly(p.poly); }
    x.lineCap = 'round'; for (const w of [0, 1, 2, 4, 3]) for (const pass of [0, 1]) { if (w === 0 && this.zoom < 1.6) continue; x.strokeStyle = pass ? (w > 2 ? '#f0b04c' : w === 2 ? '#fff3cf' : '#ffffff') : w > 2 ? '#9a6420' : '#a99c84'; x.lineWidth = Math.max((pass ? 0.8 : 1.4) + (w === 2 || w === 3 ? 1 : 0), [7, 11, 17, 21, 8][w] * k + (pass ? 0 : 1.5)); x.beginPath(); for (const e of this.atlas.edges) if (e.w === w) { x.moveTo(X(e.A.x), Z(e.A.z)); x.lineTo(X(e.B.x), Z(e.B.z)); } x.stroke(); }
    x.strokeStyle = '#e2542f'; x.lineWidth = Math.max(3, 14 * k); x.beginPath(); for (const e of this.atlas.edges) if (e.bridge && e.deck) { x.moveTo(X(e.A.x), Z(e.A.z)); x.lineTo(X(e.B.x), Z(e.B.z)); } x.stroke();
    if (k > 0.3) { const m = 70 / k; oneWayArrows(x, this.atlas.edges.filter(e => Math.abs((e.A.x + e.B.x) / 2 - this.ox) * k < W / 2 + e.len * k && Math.abs((e.A.z + e.B.z) / 2 - this.oz) * k < H / 2 + e.len * k), clamp(m, 30, 160), clamp(5.5 / k, 3, 12), X, Z, k, '#7a5f3a'); }
    if (g.missions.path) { x.strokeStyle = '#d61f5f'; x.lineWidth = 5; x.lineJoin = 'round'; x.beginPath(); g.missions.path.forEach((q, i) => (i ? x.lineTo(X(q.x), Z(q.z)) : x.moveTo(X(q.x), Z(q.z)))); x.stroke(); }
    x.textAlign = 'center'; const F = '"Avenir Next Condensed","Roboto Condensed","Arial Narrow",sans-serif', placed = [], fits = (X0, Z0, w, h) => { if (placed.some(p => Math.abs(p[0] - X0) < (p[2] + w) / 2 && Math.abs(p[1] - Z0) < (p[3] + h) / 2)) return false; placed.push([X0, Z0, w, h]); return true; };
    x.lineWidth = 4; x.lineJoin = 'round'; x.strokeStyle = '#e9e0cdd0'; x.font = `700 ${clamp(9 + 3 * this.zoom, 12, 20)}px ${F}`; for (const z of this.atlas.zones) { const px = X(z.x), pz = Z(z.z), w = x.measureText(z.name).width; if (px < -90 || px > W + 90 || pz < 0 || pz > H || !fits(px, pz, w + 10, 22)) continue; x.strokeText(z.name, px, pz); x.fillStyle = '#12303a'; x.fillText(z.name, px, pz); }
    if (this.zoom > 2.6) { x.font = `600 13px ${F}`; const seen = {}; for (const e of this.atlas.edges) { if (e.len * k < (e.w === 0 ? 60 : 34) || (this.zoom < 5 && e.rank < 2)) continue; const mx = (e.A.x + e.B.x) / 2, mz = (e.A.z + e.B.z) / 2, px = X(mx), pz = Z(mz); if (px < 0 || px > W || pz < 0 || pz > H) continue; if ((seen[e.name] ||= []).some(q => dist(q[0], q[1], px, pz) < 330) || !fits(px, pz, 60, 18)) continue; seen[e.name].push([px, pz]); let a = e.yaw - Math.PI / 2; if (Math.cos(a) < 0) a += Math.PI; x.save(); x.translate(px, pz); x.rotate(a); x.strokeStyle = '#fff'; x.strokeText(e.name, 0, 4); x.fillStyle = '#4a4336'; x.fillText(e.name, 0, 4); x.restore(); } }
    for (const q of g.missions.blips()) { x.beginPath(); x.arc(X(q.x), Z(q.z), q.label ? 12 : 7, 0, 7); x.fillStyle = q.c; x.fill(); x.lineWidth = 2; x.strokeStyle = '#12303a'; x.stroke(); if (q.label) { x.fillStyle = '#12303a'; x.font = `700 15px ${F}`; x.fillText(q.label, X(q.x), Z(q.z) + 5); } }
    for (const q of g.players.slice(1)) { const o = q.focus; x.beginPath(); x.arc(X(o.x), Z(o.z), 8, 0, 7); x.fillStyle = '#f3ece0'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#12303a'; x.stroke(); x.font = `700 14px ${F}`; x.fillStyle = '#12303a'; x.fillText(q.name, X(o.x), Z(o.z) - 14); }
    const f = g.focus; x.save(); x.translate(X(f.x), Z(f.z)); x.rotate(f.yaw); x.fillStyle = '#e2542f'; x.strokeStyle = '#fff'; x.lineWidth = 2.5; x.beginPath(); x.moveTo(0, -15); x.lineTo(10, 11); x.lineTo(0, 5); x.lineTo(-10, 11); x.closePath(); x.stroke(); x.fill(); x.restore();
  }
}
