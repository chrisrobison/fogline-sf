// Persistence. Local storage always works; the REST API adds cross-device saves and leaderboards when it is there.
const KEY = 'fogline-sf.v1', ID = 'fogline-sf.player';
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: play on without saving */ } };

export class Store {
  constructor(base = 'api') { this.base = base; this.me = read(ID); this.online = false; }

  async call(method, path, body) {
    const h = { Accept: 'application/json' }; if (body) h['Content-Type'] = 'application/json'; if (this.me?.token) h.Authorization = `Bearer ${this.me.token}`;
    const r = await fetch(`${this.base}/${path}`, { method, headers: h, body: body && JSON.stringify(body), signal: AbortSignal.timeout?.(6000) });
    if (!(r.headers.get('Content-Type') || '').includes('json')) throw new Error('No API here'); const d = r.status === 204 ? null : await r.json(); if (!r.ok) throw Object.assign(new Error(d?.detail || r.statusText), { status: r.status }); return d;
  }
  /** Find the API and make sure we have a player identity. Never throws. */
  async connect(name) {
    try { await this.call('GET', 'health'); if (!this.me) await this.register(name); else await this.call('GET', 'players/me').catch(async e => { if (e.status === 401) { this.me = null; await this.register(name); } else throw e; }); this.online = true; } catch { this.online = false; }
    return this.online;
  }
  async register(name) { const p = await this.call('POST', 'players', { name: name || 'Rafi' }); this.me = { id: p.id, name: p.name, token: p.token }; write(ID, this.me); }
  async rename(name) { if (!this.online) return; const p = await this.call('PATCH', 'players/me', { name }); this.me.name = p.name; write(ID, this.me); }

  snapshot(g, p = g.player) { const f = p.focus, wet = g.atlas.shore(f.x, f.z) < 6; return { v: 1, at: Date.now(), cash: p.cash, hour: g.hour, x: wet ? null : f.x, z: wet ? null : f.z, hp: Math.max(40, Math.round(p.hp)), armor: Math.round(p.armor), guns: p.guns, stats: p.stats, missions: p.missions.dump() }; }
  save(g, p) { const s = this.snapshot(g, p); write(KEY, s); if (this.online) this.call('PUT', 'saves/main', { data: s }).catch(() => { this.online = false; }); }
  /** Newest of the local and remote saves. */
  async load() { const a = read(KEY); let b = null; if (this.online) try { b = (await this.call('GET', 'saves/main')).data; } catch { /* no remote save yet */ } return !a ? b : !b ? a : a.at >= b.at ? a : b; }
  wipe() { try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ } if (this.online) this.call('DELETE', 'saves/main').catch(() => {}); }
  async score(board, seconds) { if (!this.online) return null; try { return await this.call('POST', 'scores', { board, ms: Math.round(seconds * 1000) }); } catch { return null; } }
  async board(board) { if (!this.online) return null; try { return (await this.call('GET', `scores/${board}?limit=10`)).scores; } catch { return null; } }
}
