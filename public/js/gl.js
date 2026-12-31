// The thinnest useful layer over raw WebGL2.
export function createGL(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('This game needs WebGL 2, which this browser or device does not provide.');
  return gl;
}

export function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      const log = gl.getShaderInfoLog(s), n = +(/0:(\d+)/.exec(log)?.[1] ?? 0);
      throw new Error(`Shader: ${log}\n${src.split('\n').slice(Math.max(0, n - 3), n + 2).join('\n')}`);
    }
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Link: ' + gl.getProgramInfoLog(p));
  const block = gl.getUniformBlockIndex(p, 'Frame'); if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, block, 0);
  const u = gl.getUniformLocation(p, 'uShadow'); if (u) { gl.useProgram(p); gl.uniform1i(u, 0); }
  return p;
}

export function buffer(gl, data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) {
  const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b;
}
/** Describe interleaved float attributes: layout = [[location, size], ...]. */
export function attribs(gl, buf, layout, divisor = 0, offset = 0) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  const stride = layout.reduce((n, l) => n + l[1], 0) * 4;
  for (const [loc, size] of layout) {
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(loc, divisor); offset += size * 4;
  }
}
