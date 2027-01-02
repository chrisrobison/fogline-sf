// Scene renderer. Static city geometry is chunked and culled; everything that moves goes through draw().
import { program, buffer, attribs } from './gl.js';
import * as S from './shaders.js';
import { buildMeshes } from './meshes.js';
import { mat, mul, perspective, ortho, lookAt, pose, clamp, lerp, smooth, segPoint, triangulate, TAU } from './math.js';

const NEAR = 0.35, FARPLANE = 4200, GROVE = 64, LEAFY = 70, CHUNK = 240, SHADOW = 2048, FRAME_FLOATS = 32 + 28 + 16, WIDE = 420;
const MODEL_LAYOUT = [[0, 3], [1, 3], [2, 4]], INST_LAYOUT = [[4, 4], [5, 4], [6, 4], [7, 4], [8, 4], [9, 4]], INST = 24;

const BLANK = new Float32Array(16);

/** Where to cut a strip `len` long so that straight pieces stay within 8 cm of the heights at(s) gives, and under 9 m. */
function breaks(len, at) {
  const step = len / Math.max(1, Math.ceil(len / 1.5)), h = [], out = [];
  for (let i = 0; i * step <= len + 1e-6; i++) h.push(at(i * step));
  for (let from = 0, i = 2; i < h.length; i++) {
    let bad = (i - from) * step > 9;
    for (let k = from + 1; k < i && !bad; k++) bad = h[k].some((y, q) => Math.abs(y - (h[from][q] + (h[i][q] - h[from][q]) * (k - from) / (i - from))) > 0.08);
    if (bad) out.push((from = i - 1) * step);
  }
  return out;
}

/**
 * Level junctions put the surfaces of crossing roads at exactly the same height, where they flicker
 * between each other (worst at night, when each has its own lamp light). Give every road a layer no
 * other road at either of its ends has, wider roads above narrower, to be drawn that hair higher.
 */
function stack({ edges }) {
  const layer = new Array(edges.length).fill(-1);
  for (const e of [...edges].sort((a, b) => a.w - b.w || a.id - b.id)) {
    const used = new Set([...e.A.edges, ...e.B.edges].map(f => layer[f.id]));
    let k = 0; while (used.has(k)) k++; layer[e.id] = k;
  }
  return layer;
}

export class Renderer {
  constructor(gl, atlas, city, landmarks) {
    this.gl = gl; this.atlas = atlas; this.scale = 1; this.far = 1500; this.glowList = [...landmarks.glows];
    this.prog = {
      terrain: program(gl, S.terrainVS, S.terrainFS), road: program(gl, S.roadVS, S.roadFS), build: program(gl, S.buildVS, S.buildFS), model: program(gl, S.modelVS, S.modelFS),
      water: program(gl, S.waterVS, S.waterFS), sky: program(gl, S.skyVS, S.skyFS), sprite: program(gl, S.spriteVS, S.spriteFS),
      buildD: program(gl, S.buildVS, S.depthFS), shape: program(gl, S.shapeVS, S.buildFS), shapeD: program(gl, S.shapeVS, S.depthFS), modelD: program(gl, S.modelVS, S.depthFS),
      ao: program(gl, S.screenVS, S.aoFS), aoApply: program(gl, S.screenVS, S.aoApplyFS), copy: program(gl, S.screenVS, S.copyFS),
    };
    this.uProj = gl.getUniformLocation(this.prog.ao, 'uProj'); this.ao = true; this.SM2 = mat(); this.wideAt = null;
    this.uInv = gl.getUniformLocation(this.prog.sky, 'uInv'); this.uZen = gl.getUniformLocation(this.prog.sky, 'uZen');
    this.uOut = gl.getUniformLocation(this.prog.road, 'uOut'); this.uOutN = gl.getUniformLocation(this.prog.road, 'uOutN'); gl.useProgram(this.prog.road); gl.uniform1i(gl.getUniformLocation(this.prog.road, 'uEdges'), 1); gl.uniform1i(gl.getUniformLocation(this.prog.road, 'uAsphalt'), 3);
    this.asphalt = this.texture('textures/asphalt.jpg', 3);
    this.uR = gl.getUniformLocation(this.prog.sprite, 'uR'); this.uU = gl.getUniformLocation(this.prog.sprite, 'uU');
    this.frame = new Float32Array(FRAME_FLOATS); this.ubo = [0, 1].map(() => { const b = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, b); gl.bufferData(gl.UNIFORM_BUFFER, FRAME_FLOATS * 4, gl.DYNAMIC_DRAW); return b; });
    this.empty = gl.createVertexArray(); this.P = mat(); this.V = mat(); this.VP = mat(); this.SP = mat(); this.SV = mat(); this.SM = mat(); this.inv = mat();

    // shadow map
    [this.shadowTex, this.shadowFbo] = this.depthTarget(SHADOW, SHADOW, true);
    [this.wideTex, this.wideFbo] = this.depthTarget(SHADOW, SHADOW, true);
    for (const p of Object.values(this.prog)) { const u = gl.getUniformLocation(p, 'uShadow2'); if (u) { gl.useProgram(p); gl.uniform1i(u, 2); } }

    // meshes and their dynamic instance batches
    this.mesh = {};
    for (const [name, m] of Object.entries(buildMeshes())) {
      const v = buffer(gl, m.v), ib = gl.createBuffer(), vao = gl.createVertexArray(), inst = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW);
      attribs(gl, v, MODEL_LAYOUT); attribs(gl, inst, INST_LAYOUT, 1);
      this.mesh[name] = { v, ib, n: m.i.length, vao, inst, data: new Float32Array(INST * 16), count: 0 };
    }
    gl.bindVertexArray(null);
    this.chunks = new Map(); this.buildTerrain(); this.buildRoads(); this.buildBuildings(city); this.buildShapes(city.shapes); this.buildProps(city);
    this.landmarks = this.staticModels(landmarks.inst);
    // sprites
    this.spr = { vao: gl.createVertexArray(), buf: gl.createBuffer(), data: new Float32Array(10 * 4096), n: 0 };
    gl.bindVertexArray(this.spr.vao); attribs(gl, buffer(gl, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5])), [[0, 2]]); attribs(gl, this.spr.buf, [[4, 4], [5, 4], [6, 2]], 1);
    this.waterVao = gl.createVertexArray(); gl.bindVertexArray(this.waterVao); attribs(gl, buffer(gl, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1])), [[0, 2]]); gl.bindVertexArray(null);
    gl.enable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
  }

  /** A repeating texture, plain grey until the file arrives. */
  texture(url, unit) {
    const { gl } = this, tex = gl.createTexture(), bind = () => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };
    bind(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255])); gl.activeTexture(gl.TEXTURE0);
    const img = new Image();
    img.onload = () => {
      bind(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const a = gl.getExtension('EXT_texture_filter_anisotropic'); if (a) gl.texParameterf(gl.TEXTURE_2D, a.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(a.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      gl.activeTexture(gl.TEXTURE0);
    };
    img.src = url; return tex;
  }

  depthTarget(w, h, compare) {
    const { gl } = this, tex = gl.createTexture(), fbo = gl.createFramebuffer(), f = compare ? gl.LINEAR : gl.NEAREST;
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (compare) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [tex, fbo];
  }

  /** The scene is drawn off screen, smoothed by multisampling, so its depth can be read for ambient occlusion. */
  targets(w, h) {
    const { gl } = this; if (this.rt && this.rt.w === w && this.rt.h === h) return this.rt;
    if (this.rt) { const o = this.rt; for (const f of [o.fbo, o.flatFbo, o.aoFbo, o.outFbo]) gl.deleteFramebuffer(f); for (const b of [o.color, o.depth]) gl.deleteRenderbuffer(b); for (const t of [o.depthTex, o.aoTex, o.outTex]) gl.deleteTexture(t); }
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), rb = (fmt, at) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); return b; };
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); const color = rb(gl.RGBA8, gl.COLOR_ATTACHMENT0), depth = rb(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
    const [depthTex, flatFbo] = this.depthTarget(w, h, false), aw = Math.ceil(w / 2), ah = Math.ceil(h / 2), aoTex = gl.createTexture(), aoFbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, aoTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, aw, ah);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, aoFbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoTex, 0);
    const outTex = gl.createTexture(), outFbo = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, outTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outTex, 0);
    return this.rt = { w, h, aw, ah, fbo, color, depth, depthTex, flatFbo, aoTex, aoFbo, outTex, outFbo };
  }

  occlude(rt) {
    const { gl, prog } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rt.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, rt.flatFbo); gl.blitFramebuffer(0, 0, rt.w, rt.h, 0, 0, rt.w, rt.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(this.empty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.aoFbo); gl.viewport(0, 0, rt.aw, rt.ah); gl.useProgram(prog.ao); gl.bindTexture(gl.TEXTURE_2D, rt.depthTex); gl.uniform4f(this.uProj, this.P[0], this.P[5], NEAR, FARPLANE); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo); gl.viewport(0, 0, rt.w, rt.h); gl.useProgram(prog.aoApply); gl.bindTexture(gl.TEXTURE_2D, rt.aoTex); gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.SRC_COLOR); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
  }

  /** The wide shadow map only changes when the player has moved on or the sun has, so it is redrawn then. */
  wideShadow(L, fx, fy, fz) {
    const { gl, prog } = this, w = this.wideAt, d = L.dir;
    if (w && Math.hypot(fx - w[0], fz - w[1]) < 45 && Math.abs(d[0] - w[2]) + Math.abs(d[1] - w[3]) < 0.006) return;
    this.wideAt = [fx, fz, d[0], d[1]];
    lookAt(this.SV, fx + d[0] * 900, fy + d[1] * 900, fz + d[2] * 900, fx, fy, fz); ortho(this.SP, WIDE, WIDE, 1, 1900); mul(this.SM2, this.SP, this.SV);
    this.frame.set(this.SM2, 0); this.ubuf(1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.wideFbo); gl.viewport(0, 0, SHADOW, SHADOW); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 4); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo[1]);
    const near = [...this.chunks.values()].filter(c => Math.abs(c.x - fx) < WIDE + 200 && Math.abs(c.z - fz) < WIDE + 200);
    gl.useProgram(prog.buildD); for (const c of near) this.drawBuildings(c); gl.useProgram(prog.shapeD); for (const c of near) this.drawShapes(c);
    gl.useProgram(prog.modelD); for (const g of this.groves) if (Math.hypot(g.x - fx, g.z - fz) < 300) this.drawStatic(g.far); this.drawStatic(this.landmarks); gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  chunk(x, z) {
    const i = Math.floor(x / CHUNK), j = Math.floor(z / CHUNK), k = i + ',' + j; let c = this.chunks.get(k);
    if (!c) this.chunks.set(k, c = { x: (i + 0.5) * CHUNK, z: (j + 0.5) * CHUNK, y0: 0, y1: 20, r: CHUNK * 0.85, props: [] });
    return c;
  }

  buildTerrain() {
    const { gl, atlas: a } = this, { H, nx, nz, CELL, bounds: b } = a, n = CHUNK / CELL;
    const gold = [0.66, 0.58, 0.36], green = [0.30, 0.42, 0.20], lawn = [0.38, 0.52, 0.25], sand = [0.80, 0.72, 0.56], pave = [0.56, 0.55, 0.52], yard = [0.42, 0.43, 0.32], rock = [0.45, 0.41, 0.36], bed = [0.20, 0.30, 0.30];
    const lerp3 = (p, q, t) => p.map((v, i) => lerp(v, q[i], t));
    const low = new Float32Array(nx * nz), col = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = b.x0 + i * CELL, z = b.z0 + j * CELL, k = j * nx + i, d = a.shore(x, z), h = H[k];
      let c;
      if (d < 0) c = lerp3(sand, bed, clamp(-d / 25, 0, 1));
      else {
        const park = a.parkAt(x, z), hx = Math.abs(a.terrain(x + 5, z) - a.terrain(x - 5, z)) / 10, hz = Math.abs(a.terrain(x, z + 5) - a.terrain(x, z - 5)) / 10, slope = Math.hypot(hx, hz);
        const e = a.nearestEdge(x, z, 48);
        if (park?.name === 'Ocean Beach' || (d < 14 && x < -1800)) c = sand;
        else if (park) { c = park.trees > 0.3 ? lerp3(green, lawn, park.trees > 0.8 ? 0.25 : 0.8) : gold; c = lerp3(c, rock, smooth(0.38, 0.6, slope)); }
        else if (e) c = e.d < e.e.hw + 9 ? pave : yard; else c = lerp3(gold, green, 0.35);
        if (d < 12 && park?.name !== 'Ocean Beach') c = lerp3(rock, c, d / 14);
        if (e && !e.e.deck && e.d < e.e.hw + 3 + CELL) low[k] = 0.22;
      }
      col.set(c, k * 3);
    }
    const idx = []; const w = n + 1;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const p = j * w + i; idx.push(p, p + w, p + 1, p + 1, p + w, p + w + 1); }
    const ib = gl.createBuffer(); this.terrainN = idx.length; gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    const hAt = (i, j) => H[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
    // Terrain chunks have their own tiling aligned to the height grid.
    this.terrain = [];
    for (let cj = 0; cj < nz - 1; cj += n) for (let ci = 0; ci < nx - 1; ci += n) {
      const v = []; let y0 = 1e9, y1 = -1e9;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const I = Math.min(ci + i, nx - 1), J = Math.min(cj + j, nz - 1), k = J * nx + I, h = H[k]; y0 = Math.min(y0, h); y1 = Math.max(y1, h);
        v.push(b.x0 + I * CELL, h - low[k], b.z0 + J * CELL, (hAt(I - 1, J) - hAt(I + 1, J)) / (2 * CELL), 1, (hAt(I, J - 1) - hAt(I, J + 1)) / (2 * CELL), col[k * 3], col[k * 3 + 1], col[k * 3 + 2]);
      }
      if (y1 < -8.9) continue;
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao); attribs(gl, buffer(gl, new Float32Array(v)), [[0, 3], [1, 3], [2, 3]]); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bindVertexArray(null);
      this.terrain.push({ x: b.x0 + (ci + n / 2) * CELL, z: b.z0 + (cj + n / 2) * CELL, y0, y1, r: CHUNK * 0.71, vao });
    }
  }

  buildRoads() {
    const { gl, atlas: a } = this, out = new Map(), W = 512;
    const put = (x, z) => { const c = this.chunk(x, z); let l = out.get(c); if (!l) out.set(c, l = { f: [], b: [], i: [], n: 0 }); return l; };
    // Two texels per edge: half width, length, trims; then lamp phase, flags. The shader looks them up by edge id.
    const info = new Float32Array(W * Math.ceil((a.edges.length + 3) * 2 / W) * 4), JOIN = -99;
    const flagsOf = e => (e.brt ? 256 : 0) | (e.cable ? 1 : 0) | (e.bridge && !e.fwy && e.deck ? 2 : 0) | (e.A.signal ? 4 : 0) | (e.B.signal ? 8 : 0) | (e.crooked ? 16 : 0) | (e.one ? 32 : 0) | (e.fwy ? 64 : 0) | (e.w === 0 ? 128 : 0);
    for (const e of a.edges) info.set([e.hw, e.len, e.A.joint ? JOIN : e.trimA, e.B.joint ? JOIN : e.trimB, e.phase, flagsOf(e), e.sw, 0], e.id * 8);
    [0, 64, 16].forEach((f, k) => info.set([1, 0, 1, 1, 0, f, 3, 0], (a.edges.length + k) * 8));      // junction discs: street, deck, brick
    this.roadTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.roadTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, info.length / 4 / W, 0, gl.RGBA, gl.FLOAT, info); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    const nrm = (x, z) => { const u = a.terrain(x - 4, z) - a.terrain(x + 4, z), v = a.terrain(x, z - 4) - a.terrain(x, z + 4), l = Math.hypot(u, 8, v); return [u / l, 8 / l, v / l]; };
    const vert = (l, x, y, z, o, s, id, N, kind) => { l.f.push(x, y, z, o, s, id); l.b.push(N[0] * 127, N[1] * 127, N[2] * 127, kind); return l.n++; };
    const layers = stack(a);
    for (const e of a.edges) {
      const L = e.len, lift = layers[e.id] * 0.004, right = [-e.dz, e.dx], mA = e.mA || right, mB = e.mB || right, h = lerpY(e);
      /** Point at t along the edge, o metres right, using the mitred ends. */
      const at = (t, o) => [lerp(e.A.x + mA[0] * o, e.B.x + mB[0] * o, t), lerp(e.A.z + mA[1] * o, e.B.z + mB[1] * o, t)];
      // Cross-sections close enough together that the road never cuts through a crest or hangs over a dip.
      const cuts = e.deck ? null : breaks(L, s => [-e.hw, 0, e.hw].map(o => { const p = at(s / L, o); return a.terrain(p[0], p[1]); }));
      const strip = (s0, s1, o0, o1, h0, h1, kind, N0) => {
        if (s1 - s0 < 0.05) return; const n = Math.max(1, Math.ceil((s1 - s0) / 9)); let prev = null, l = null;
        const ss = cuts ? [s0, ...cuts.filter(s => s > s0 + 0.2 && s < s1 - 0.2), s1] : Array.from({ length: n + 1 }, (_, i) => lerp(s0, s1, i / n));
        for (let i = 0; i < ss.length; i++) {
          const s = ss[i], t = s / L, p = at(t, o0), q = at(t, o1); if (i === 0 || !l) l = put(e.A.x, e.A.z);
          const y = (u, o) => (e.deck ? h(t) : a.terrain(u[0], u[1])), N = u => N0 || (e.deck ? [0, 1, 0] : nrm(u[0], u[1]));
          const c = [vert(l, p[0], y(p) + h0 + lift, p[1], o0, s, e.id, N(p), kind), vert(l, q[0], y(q) + h1 + lift, q[1], o1, s, e.id, N(q), kind)];
          if (prev) l.i.push(prev[0], prev[1], c[0], c[0], prev[1], c[1]); prev = c;
        }
      };
      const mouth = (n, t) => (e.crooked && n.edges.some(q => !q.crooked) ? Math.min(t, 7) : 0); for (const [o0, o1] of [[-e.hw, 0], [0, e.hw]]) strip(mouth(e.A, e.trimA), L - mouth(e.B, e.trimB), o0, o1, 0, 0, 0);
      const hw = e.hw, side = k => [right[0] * k, 0, right[1] * k];
      if (e.sw && !e.fwy) { const s0 = e.trimA, s1 = L - e.trimB, w = hw + e.sw - (e.deck ? 1.2 : 0); strip(s0, s1, hw, w, 0.15, 0.15, 1); strip(s0, s1, -w, -hw, 0.15, 0.15, 1); strip(s0, s1, hw, hw, 0, 0.15, 2, side(-1)); strip(s0, s1, -hw, -hw, 0.15, 0, 2, side(1));
        if (!e.deck) { strip(s0, s1, w, w, 0.15, -0.5, 2, side(1)); strip(s0, s1, -w, -w, -0.5, 0.15, 2, side(-1)); } }     // the pavement's outer face
      if (e.fwy) { // slab and concrete barriers
        strip(0, L, hw + 0.9, -hw - 0.9, -1.1, -1.1, 3, [0, -1, 0]);
        for (const k of [-1, 1]) { const I = hw * k, O = (hw + 0.9) * k; k > 0 ? strip(0, L, O, O, 0, -1.1, 3, side(1)) : strip(0, L, O, O, -1.1, 0, 3, side(-1)); k > 0 ? strip(0, L, I, O, 0, 0, 3) : strip(0, L, O, I, 0, 0, 3); }
        for (const [k, s0, s1] of e.rails) { const i = (hw + 0.45) * k, o = (hw + 0.9) * k; if (k > 0) { strip(s0, s1, i, i, 0, 0.95, 3, side(-1)); strip(s0, s1, i, o, 0.95, 0.95, 3); strip(s0, s1, o, o, 0.95, 0, 3, side(1)); } else { strip(s0, s1, i, i, 0.95, 0, 3, side(1)); strip(s0, s1, o, i, 0.95, 0.95, 3); strip(s0, s1, o, o, 0, 0.95, 3, side(-1)); } }
      }
    }
    // Junction discs hide the wedges between roads meeting at an angle.
    for (const n of a.nodes) if (!n.joint && n.edges.length) {
      const l = put(n.x, n.z), R = Math.max(...n.edges.map(e => e.hw)) * 1.02, id = a.edges.length + (n.deck && n.edges.every(e => e.fwy) ? 1 : n.edges.every(e => e.crooked) ? 2 : 0), V = (k, q) => { const x = n.x + Math.cos(k / 10 * TAU) * q, z = n.z + Math.sin(k / 10 * TAU) * q; return vert(l, x, (n.deck ? n.y : a.terrain(x, z)) - 0.012, z, 0, 0, id, n.deck ? [0, 1, 0] : nrm(x, z), 0); };
      const c = V(0, 0), ring = Array.from({ length: 10 }, (_, k) => V(k, R)); for (let k = 0; k < 10; k++) l.i.push(c, ring[(k + 1) % 10], ring[k]);
    }
    for (const [c, l] of out) {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao); attribs(gl, buffer(gl, new Float32Array(l.f)), [[0, 3], [1, 3]]); buffer(gl, new Int8Array(l.b)); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.BYTE, false, 0, 0);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(l.i), gl.STATIC_DRAW); c.road = vao; c.roadN = l.i.length;
    }
    gl.bindVertexArray(null);
  }

  buildBuildings(city) {
    const { gl } = this;
    const face = (p, n) => p.flatMap(q => [...q, ...n]), cube = [], idx = [], quad = (q, n) => { const k = cube.length / 6; cube.push(...face(q, n)); idx.push(k, k + 1, k + 2, k, k + 2, k + 3); };
    const h = 0.5; quad([[-h, 1, -h], [-h, 1, h], [h, 1, h], [h, 1, -h]], [0, 1, 0]); quad([[-h, 0, -h], [-h, 1, -h], [h, 1, -h], [h, 0, -h]], [0, 0, -1]); quad([[h, 0, h], [h, 1, h], [-h, 1, h], [-h, 0, h]], [0, 0, 1]); quad([[h, 0, -h], [h, 1, -h], [h, 1, h], [h, 0, h]], [1, 0, 0]); quad([[-h, 0, h], [-h, 1, h], [-h, 1, -h], [-h, 0, -h]], [-1, 0, 0]);
    const cb = buffer(gl, new Float32Array(cube)), ci = gl.createBuffer(); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ci); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    const pr = [], t = (a, b, c, n) => pr.push(...a, ...n, ...b, ...n, ...c, ...n), A = [-h, 0, -h], B = [h, 0, -h], C = [h, 0, h], D = [-h, 0, h], R0 = [0, 1, -h], R1 = [0, 1, h];
    t(A, R0, B, [0, 0, -1]); t(C, R1, D, [0, 0, 1]); t(B, R0, R1, [1, 0.5, 0]); t(B, R1, C, [1, 0.5, 0]); t(D, R1, R0, [-1, 0.5, 0]); t(D, R0, A, [-1, 0.5, 0]);
    const pb = buffer(gl, new Float32Array(pr)), layout = [[4, 4], [5, 4], [6, 4], [7, 2]];
    const group = (list, f, key, base, ib) => {
      const by = new Map(); for (const p of list) { const c = this.chunk(p.x, p.z); let l = by.get(c); if (!l) by.set(c, l = []); l.push(...f(p)); c.y1 = Math.max(c.y1, p.y1 || 0); }
      for (const [c, l] of by) { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); attribs(gl, base, [[0, 3], [1, 3]]); attribs(gl, buffer(gl, new Float32Array(l)), layout, 1); if (ib) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); c[key] = vao; c[key + 'N'] = l.length / 14; }
      gl.bindVertexArray(null);
    };
    group(city.parts, p => [p.x, p.z, p.c, p.s, p.w, p.d, p.y0, p.y1, ...p.col, p.style, p.seed, p.base], 'bld', cb, ci);
    group(city.roofs, p => [p.x, p.z, p.c, p.s, p.w + 0.3, p.d + 0.3, p.y0, p.y0 + p.h, ...p.col, 8, 0, p.y0], 'roof', pb);
  }

  /** Buildings with real outlines, one vertex buffer per chunk. 40 bytes a vertex. */
  buildShapes(shapes) {
    const { gl } = this, by = new Map(), BYTES = 40; for (const b of shapes) { const c = this.chunk(b.x, b.z); let l = by.get(c); if (!l) by.set(c, l = []); l.push(b); c.y1 = Math.max(c.y1, b.y1); }
    for (const [c, l] of by) {
      const roofs = l.map(b => triangulate(b.poly)), nv = l.reduce((s, b) => s + b.poly.length * 5, 0), ni = l.reduce((s, b, k) => s + b.poly.length * 6 + roofs[k].length, 0), buf = new ArrayBuffer(nv * BYTES), F = new Float32Array(buf), B = new Uint8Array(buf), I = new Int8Array(buf), idx = new Uint32Array(ni); let v = 0, i = 0;
      const vert = (b, x, y, z, nx, ny, nz, front, u, w, style) => { const f = v * 10, k = v * BYTES; F[f] = x; F[f + 1] = y; F[f + 2] = z; I[k + 12] = nx * 127; I[k + 13] = ny * 127; I[k + 14] = nz * 127; I[k + 15] = front ? 127 : 0; F[f + 4] = u; F[f + 5] = w; F[f + 6] = b.base; F[f + 7] = b.y1; for (let q = 0; q < 3; q++) B[k + 32 + q] = b.col[q] * 255; B[k + 35] = style; B[k + 36] = b.seed * 255; return v++; };
      l.forEach((b, k) => {
        const p = b.poly, n = p.length; for (let q = 0; q < n; q++) { const A = p[q], C = p[(q + 1) % n], w = Math.hypot(C[0] - A[0], C[1] - A[1]), nx = (C[1] - A[1]) / w, nz = -(C[0] - A[0]) / w, st = w < 1.5 ? 6 : b.style;
          const a = vert(b, A[0], b.y0, A[1], nx, 0, nz, b.front[q], -w / 2, w, st); vert(b, C[0], b.y0, C[1], nx, 0, nz, b.front[q], w / 2, w, st); vert(b, C[0], b.y1, C[1], nx, 0, nz, b.front[q], w / 2, w, st); vert(b, A[0], b.y1, A[1], nx, 0, nz, b.front[q], -w / 2, w, st);
          idx.set([a, a + 2, a + 1, a, a + 3, a + 2], i); i += 6; }
        const at = v; for (const q of p) vert(b, q[0], b.y1, q[1], 0, 1, 0, false, 0, 1, b.style); for (let q = 0; q < roofs[k].length; q += 3) { idx[i++] = at + roofs[k][q]; idx[i++] = at + roofs[k][q + 2]; idx[i++] = at + roofs[k][q + 1]; }
      });
      c.shape = gl.createVertexArray(); gl.bindVertexArray(c.shape); buffer(gl, F); const at = (loc, n, type, norm, off) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, type, norm, BYTES, off); };
      at(0, 3, gl.FLOAT, false, 0); at(1, 4, gl.BYTE, true, 12); at(4, 4, gl.FLOAT, false, 16); at(5, 4, gl.UNSIGNED_BYTE, true, 32); at(6, 4, gl.UNSIGNED_BYTE, true, 36);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); c.shapeN = ni;
    }
    gl.bindVertexArray(null);
  }

  /** Upload a fixed list of model instances: [{mesh, m, t, p}] -> draw records. */
  staticModels(list) {
    const { gl } = this, by = {}, out = [];
    for (const i of list) { const l = by[i.mesh] ||= []; i.slot = { at: l.length * 4 }; l.push(...i.m, ...i.t, ...i.p); }
    for (const [name, l] of Object.entries(by)) {
      const m = this.mesh[name], vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); attribs(gl, m.v, MODEL_LAYOUT); const buf = buffer(gl, new Float32Array(l)); attribs(gl, buf, INST_LAYOUT, 1); for (const i of list) if (i.mesh === name) i.slot.buf = buf;
      out.push({ vao, n: m.n, count: l.length / INST });
    }
    gl.bindVertexArray(null); return out;
  }
  buildProps(city) {
    const by = new Map(), add = (x, z, i) => { const c = this.chunk(x, z); let l = by.get(c); if (!l) by.set(c, l = []); l.push(i); };
    // Trees have their own small cells, so only the few close by are drawn leaf by leaf.
    const cells = new Map();
    for (const t of city.trees) {
      Object.assign(t, { mesh: 'tree' + t.kind, m: pose(mat(), t.x, t.y - 0.1, t.z, t.seed * TAU, 0, 0, t.s, t.s * (0.92 + t.seed * 0.16), t.s), t: [0.9 + t.seed * 0.2, 0.92 + (t.seed * 7 % 1) * 0.16, 0.9 + (t.seed * 3 % 1) * 0.2, 0], p: [0, 0, 0, 0] });
      const i = Math.floor(t.x / GROVE), j = Math.floor(t.z / GROVE), k = i + ',' + j; let c = cells.get(k); if (!c) cells.set(k, c = { x: (i + 0.5) * GROVE, z: (j + 0.5) * GROVE, list: [] });
      c.list.push(t);
    }
    this.groves = [...cells.values()].map(c => {
      const far = c.list.map(t => ({ mesh: 'treeFar' + t.kind, m: t.m, t: t.t, p: t.p }));
      const g = { x: c.x, z: c.z, near: this.staticModels(c.list), far: this.staticModels(far) }; c.list.forEach((t, i) => { t.slot2 = far[i].slot; }); return g;
    });
    for (const l of city.lamps) add(l.x, l.z, Object.assign(l, { mesh: 'lamp', m: pose(mat(), l.x, l.y, l.z, l.yaw), t: [1, 1, 1, 0], p: [0, 0, 0, 0] }));
    for (const p of city.pillars) add(p.x, p.z, { mesh: 'cyl', m: pose(mat(), p.x, p.y, p.z, 0, 0, 0, 1.5, p.h, 1.5), t: [0.6, 0.59, 0.56, 0], p: [0, 0, 0, 0] });
    const still = [1, 1, 1, 0], caps = [[0.45, 0.47, 0.5, 0], [0.16, 0.5, 0.24, 0], [0.95, 0.76, 0.1, 0], [0.75, 0.1, 0.08, 0], [0.12, 0.12, 0.13, 0]];
    for (const [list, mesh, lift] of [[city.busStops, () => 'busstop', 0.1], [city.shelters, () => 'shelter', 0.1], [city.meters, () => 'meter', 0.1], [city.limitSigns, q => 'limit' + q.mph, 0.1]])
      for (const q of list) { const t = q.type === 'meter' ? caps[q.cap] : still; add(q.x, q.z, Object.assign(q, { mesh: mesh(q), m: pose(mat(), q.x, q.y + lift, q.z, q.yaw), t, p: [0, 0, 0, 0] })); }
    for (const q of city.parklets) add(q.x, q.z, { mesh: 'parklet', m: pose(mat(), q.x, q.y + 0.02, q.z, q.yaw, 0, q.tilt), t: still, p: [0, 0, 0, 0] });
    for (const [c, l] of by) c.props = this.staticModels(l);
    this.lamps = city.lamps;
  }

  /** Hide or restore one static prop by blanking its matrix in place. */
  showProp(p, on) { const { gl } = this; for (const s of [p.slot, p.slot2]) if (s) { gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferSubData(gl.ARRAY_BUFFER, s.at, on ? p.m : BLANK); } }

  /** Queue one instance of a mesh for this frame. */
  draw(name, m, r = 1, g = 1, b = 1, a = 0, p0 = 0, p1 = 0, p2 = 0, p3 = 0) {
    const q = this.mesh[name]; let o = q.count * INST; if (o + INST > q.data.length) { const n = new Float32Array(q.data.length * 2); n.set(q.data); q.data = n; }
    const d = q.data; d.set(m, o); o += 16; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a; d[o + 4] = p0; d[o + 5] = p1; d[o + 6] = p2; d[o + 7] = p3; q.count++;
  }
  /** A soft dark patch on the ground under something w wide and len long. */
  contact(x, y, z, w, len, yaw, pitch = 0, a = 0.5) {
    const s = this.spr; if (s.n >= 4096) return; const o = s.n++ * 10, d = s.data;
    d[o] = x; d[o + 1] = y + 0.05; d[o + 2] = z; d[o + 3] = w; d[o + 4] = yaw; d[o + 5] = len; d[o + 6] = pitch; d[o + 7] = a; d[o + 8] = 3; d[o + 9] = 0;
  }
  /** A strip of rubber on the road: the same flat quad as contact(), but solid from end to end. */
  mark(x, y, z, w, len, yaw, pitch, a) {
    const s = this.spr; if (s.n >= 4096) return; this.contact(x, y, z, w, len, yaw, pitch, a); s.data[(s.n - 1) * 10 + 8] = 4;
  }
  /** Queue a billboard. kind: 0 smoke, 1 glow, 2 upright beam of height h. */
  sprite(kind, x, y, z, size, r, g, b, a, h = 0) {
    const s = this.spr; if (s.n >= 4096) return; const o = s.n++ * 10, d = s.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size; d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = a; d[o + 8] = kind; d[o + 9] = h;
  }

  resize() {
    const c = this.gl.canvas, dpr = Math.min(devicePixelRatio || 1, 1.75) * this.scale, w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  /** Sun, sky and fog for an hour of the day. */
  lighting(hour, fogginess) {
    const a = (hour - 6.2) / 12 * Math.PI, el = Math.sin(a), day = smooth(-0.06, 0.22, el), night = 1 - smooth(-0.1, 0.12, el), dusk = Math.exp(-((el - 0.04) ** 2) / 0.03);
    let d = [Math.cos(a), el, 0.42]; if (el < -0.02) d = [-Math.cos(a) * 0.6, 0.8, -0.35];
    const l = Math.hypot(...d), mix = (n, y, k) => n.map((v, i) => lerp(lerp(v, y[i], day), k[i], dusk * 0.75));
    return { dir: d.map(v => v / l), night, day, dusk,
      sun: el < -0.02 ? [0.13, 0.17, 0.27] : mix([0, 0, 0], [2.25, 2.02, 1.7], [2.3, 1.05, 0.42]), amb: mix([0.085, 0.105, 0.18], [0.50, 0.60, 0.74], [0.36, 0.33, 0.42]),
      fog: mix([0.022, 0.026, 0.045], [0.56, 0.68, 0.80], [0.74, 0.44, 0.33]), zen: mix([0.004, 0.007, 0.02], [0.12, 0.29, 0.60], [0.15, 0.20, 0.42]), bank: fogginess };
  }

  /** cam: {x,y,z,tx,ty,tz,fov}; env: {hour, time, fogginess, focus:[x,y,z], head:{...}|null} */
  render(cam, env) {
    const { gl, frame: F, prog } = this; this.resize();
    const W = gl.canvas.width, Hh = gl.canvas.height, L = this.lighting(env.hour, env.fogginess);
    perspective(this.P, cam.fov, W / Hh, NEAR, FARPLANE); lookAt(this.V, cam.x, cam.y, cam.z, cam.tx, cam.ty, cam.tz); mul(this.VP, this.P, this.V);
    this.wideShadow(L, ...env.focus);
    // Shadow camera snapped to texels so edges do not crawl.
    const R = 105, [fx, fy, fz] = env.focus, dx = L.dir[0], dy = L.dir[1], dz = L.dir[2];
    lookAt(this.SV, dx * 220, dy * 220, dz * 220, 0, 0, 0); ortho(this.SP, R, R, 1, 460);
    const sv = this.SV, step = 2 * R / SHADOW, lx = sv[0] * fx + sv[4] * fy + sv[8] * fz, ly = sv[1] * fx + sv[5] * fy + sv[9] * fz, lz = sv[2] * fx + sv[6] * fy + sv[10] * fz;
    sv[12] -= Math.round(lx / step) * step; sv[13] -= Math.round(ly / step) * step; sv[14] -= lz; mul(this.SM, this.SP, sv);
    F.set(this.SM, 0); F.set(this.SM, 16);
    F.set([cam.x, cam.y, cam.z, env.time, ...L.dir, L.night, ...L.sun, 0.00052 + L.night * 0.0001, ...L.amb, 0.013 * L.bank, ...L.fog, lerp(-2900, -100, L.bank)], 32);
    if (env.head) F.set([...env.head.p, env.head.on * Math.max(L.night, 0.0), ...env.head.d, 0], 52); else F.fill(0, 52, 60);
    F.set(this.SM2, 60);
    // The std140 block has 7 vec4 after the first two matrices, then the wide shadow matrix.
    this.ubuf(1); F.set(this.VP, 0); this.ubuf(0);

    for (const m of Object.values(this.mesh)) if (m.count) { gl.bindBuffer(gl.ARRAY_BUFFER, m.inst); gl.bufferData(gl.ARRAY_BUFFER, m.data.subarray(0, m.count * INST), gl.DYNAMIC_DRAW); }

    const near = [...this.chunks.values()].filter(c => Math.abs(c.x - fx) < R + 190 && Math.abs(c.z - fz) < R + 190);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo); gl.viewport(0, 0, SHADOW, SHADOW); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo[1]);
    gl.useProgram(prog.buildD); for (const c of near) this.drawBuildings(c); gl.useProgram(prog.shapeD); for (const c of near) this.drawShapes(c); gl.useProgram(prog.modelD); for (const c of near) this.drawStatic(c.props); for (const g of this.groves) if (Math.hypot(g.x - fx, g.z - fz) < R + 60) this.drawStatic(g.far); this.drawDynamic(); this.drawStatic(this.landmarks); gl.disable(gl.POLYGON_OFFSET_FILL);

    const rt = this.targets(W, Hh); gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo); gl.viewport(0, 0, W, Hh); gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo[0]); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.wideTex); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    const vp = this.VP, vis = (c, far) => { const d = Math.hypot(c.x - cam.x, c.z - cam.z); if (d - c.r > far) return false; const y = clamp(cam.y, c.y0, c.y1), r = c.r + (c.y1 - c.y0) * 0.6;
      const cx = vp[0] * c.x + vp[4] * y + vp[8] * c.z + vp[12], cw = vp[3] * c.x + vp[7] * y + vp[11] * c.z + vp[15]; const k = Math.hypot(this.P[0], 1) * r; return cw > -r && Math.abs(cx) < cw + k * 1.05; };
    const all = [...this.chunks.values()].filter(c => vis(c, this.far)).sort((p, q) => (p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 - (q.x - cam.x) ** 2 - (q.z - cam.z) ** 2);
    gl.useProgram(prog.model); this.drawDynamic(); this.drawStatic(this.landmarks);
    for (const c of all) if (Math.hypot(c.x - cam.x, c.z - cam.z) < this.far * 0.42 + c.r) this.drawStatic(c.props);
    for (const g of this.groves) { const d = Math.hypot(g.x - cam.x, g.z - cam.z); if (d < this.far * 0.42 + GROVE && (d < GROVE || vis({ x: g.x, z: g.z, y0: 0, y1: 120, r: GROVE }, this.far))) this.drawStatic(d < LEAFY ? g.near : g.far); }
    gl.useProgram(prog.build); for (const c of all) this.drawBuildings(c); gl.useProgram(prog.shape); for (const c of all) this.drawShapes(c);
    gl.useProgram(prog.road); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.roadTex); gl.activeTexture(gl.TEXTURE0); const out = env.dark || []; gl.uniform1i(this.uOutN, out.length); if (out.length) gl.uniform2fv(this.uOut, out.flat()); for (const c of all) if (c.road) { gl.bindVertexArray(c.road); gl.drawElements(gl.TRIANGLES, c.roadN, gl.UNSIGNED_INT, 0); }
    gl.useProgram(prog.terrain); for (const c of this.terrain) if (vis(c, 3400)) { gl.bindVertexArray(c.vao); gl.drawElements(gl.TRIANGLES, this.terrainN, gl.UNSIGNED_SHORT, 0); }
    gl.useProgram(prog.water); gl.bindVertexArray(this.waterVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.useProgram(prog.sky); invert(this.inv, this.VP); gl.uniformMatrix4fv(this.uInv, false, this.inv); gl.uniform3fv(this.uZen, L.zen); gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (this.ao) this.occlude(rt);
    this.glows(cam, env, L);
    const s = this.spr; if (s.n) { gl.useProgram(prog.sprite); const v = this.V; gl.uniform4f(this.uR, v[0], v[4], v[8], 0); gl.uniform4f(this.uU, v[1], v[5], v[9], 0); gl.bindVertexArray(s.vao); gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferData(gl.ARRAY_BUFFER, s.data.subarray(0, s.n * 10), gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n); gl.depthMask(true); gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rt.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, rt.outFbo); gl.blitFramebuffer(0, 0, W, Hh, 0, 0, W, Hh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.useProgram(prog.copy); gl.bindTexture(gl.TEXTURE_2D, rt.outTex); gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(null); s.n = 0; for (const m of Object.values(this.mesh)) m.count = 0;
    return L;
  }
  ubuf(i) { const { gl } = this; gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo[i]); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, this.frame); }
  drawStatic(list) { const { gl } = this; for (const s of list) { gl.bindVertexArray(s.vao); gl.drawElementsInstanced(gl.TRIANGLES, s.n, gl.UNSIGNED_INT, 0, s.count); } }
  drawDynamic() { const { gl } = this; for (const m of Object.values(this.mesh)) if (m.count) { gl.bindVertexArray(m.vao); gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0, m.count); } }
  drawBuildings(c) { const { gl } = this; if (c.bld) { gl.bindVertexArray(c.bld); gl.drawElementsInstanced(gl.TRIANGLES, 30, gl.UNSIGNED_SHORT, 0, c.bldN); } if (c.roof) { gl.bindVertexArray(c.roof); gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, c.roofN); } }
  drawShapes(c) { const { gl } = this; if (c.shape) { gl.bindVertexArray(c.shape); gl.drawElements(gl.TRIANGLES, c.shapeN, gl.UNSIGNED_INT, 0); } }
  glows(cam, env, L) {
    for (const [x, y, z, s, c, mode] of this.glowList) { let k = L.night * 0.9 + 0.1; if (mode === 'blink') k *= (Math.sin(env.time * 2.4) > 0 ? 1 : 0.15); if (mode === 'sweep') k *= 0.2 + 2 * Math.max(0, Math.cos(env.time * 0.9)) ** 12; if (mode === 'steady') k = L.night; if (k > 0.02) this.sprite(1, x, y, z, s * (1 + Math.hypot(x - cam.x, z - cam.z) * 0.0015), ...c, k); }
    if (L.night > 0.05) for (const l of this.lamps) { if (l.down) continue; const d = (l.x - cam.x) ** 2 + (l.z - cam.z) ** 2; if (d < 340 * 340) this.sprite(1, l.x + Math.sin(l.yaw) * 1.5, l.y + 5.4, l.z - Math.cos(l.yaw) * 1.5, 1.9 + Math.sqrt(d) * 0.006, 1, 0.68, 0.34, L.night * 0.75); }
  }
}

const lerpY = e => t => lerp(e.A.y, e.B.y, t);

/** General 4x4 inverse. */
function invert(o, m) {
  const [a, b, c, d, e, f, g, h, i, j, k, l, n, p, q, r] = m;
  const A = a * f - b * e, B = a * g - c * e, C = a * h - d * e, D = b * g - c * f, E = b * h - d * f, F = c * h - d * g, G = i * p - j * n, H = i * q - k * n, I = i * r - l * n, J = j * q - k * p, K = j * r - l * p, M = k * r - l * q, t = 1 / (A * M - B * K + C * J + D * I - E * H + F * G);
  o[0] = (f * M - g * K + h * J) * t; o[1] = (c * K - b * M - d * J) * t; o[2] = (p * F - q * E + r * D) * t; o[3] = (k * E - j * F - l * D) * t; o[4] = (g * I - e * M - h * H) * t; o[5] = (a * M - c * I + d * H) * t; o[6] = (q * C - n * F - r * B) * t; o[7] = (i * F - k * C + l * B) * t;
  o[8] = (e * K - f * I + h * G) * t; o[9] = (b * I - a * K - d * G) * t; o[10] = (n * E - p * C + r * A) * t; o[11] = (j * C - i * E - l * A) * t; o[12] = (f * H - e * J - g * G) * t; o[13] = (a * J - b * H + c * G) * t; o[14] = (p * B - n * D - q * A) * t; o[15] = (i * D - j * B + k * A) * t;
  return o;
}
