// Scratch helpers for the graph-rendering dossier tests. Classic script → global AX.
(function (root) {
  const AX = {};

  AX.mulberry32 = function (a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  };

  // Synthetic community graph: zipf-sized communities, hubby intra-community links, ~12% bridges.
  AX.makeTestGraph = function (N = 10000, E = 40000, C = 48, seed = 7) {
    const rnd = AX.mulberry32(seed);
    const comm = new Uint16Array(N), year = new Float32Array(N);
    const w = new Float64Array(C); let ws = 0;
    for (let c = 0; c < C; c++) { w[c] = 1 / Math.pow(c + 1, 0.8); ws += w[c]; }
    const members = Array.from({ length: C }, () => []);
    for (let i = 0; i < N; i++) {
      let r = rnd() * ws, c = 0;
      while (c < C - 1 && (r -= w[c]) > 0) c++;
      comm[i] = c; members[c].push(i);
      year[i] = 1850 + Math.floor(rnd() * rnd() * 176);
    }
    const src = new Uint32Array(E), dst = new Uint32Array(E), etype = new Uint8Array(E);
    const pick = (c) => { const m = members[c]; return m[Math.floor(m.length * Math.pow(rnd(), 2.5))]; };
    for (let e = 0; e < E; e++) {
      const a = Math.floor(rnd() * N);
      let b = a, guard = 0;
      while (b === a && guard++ < 8) b = rnd() < 0.88 ? pick(comm[a]) : pick(Math.floor(rnd() * C));
      if (b === a) b = (a + 1) % N;
      src[e] = a; dst[e] = b; etype[e] = Math.floor(rnd() * 4);
    }
    const degree = new Uint16Array(N);
    for (let e = 0; e < E; e++) { degree[src[e]]++; degree[dst[e]]++; }
    return { N, E, C, comm, year, src, dst, etype, degree };
  };

  // ---------------------------------------------------------------------------------------------
  // Recipe 2a — community-seeded layout. Returns { x, y, cx, cy, cr } (typed arrays).
  AX.communityLayout = function (g, opts = {}) {
    const { N, E, comm, src, dst, degree } = g;
    const spacing = opts.spacing ?? 9;       // target world distance between neighbours in a cluster
    const iters = opts.iters ?? 40;
    const GA = Math.PI * (3 - Math.sqrt(5)); // golden angle
    let C = 0; for (let i = 0; i < N; i++) if (comm[i] >= C) C = comm[i] + 1;

    // 1. community sizes, radii, and the inter-community weight matrix
    const size = new Uint32Array(C); for (let i = 0; i < N; i++) size[comm[i]]++;
    const cr = new Float32Array(C); for (let c = 0; c < C; c++) cr[c] = spacing * Math.sqrt(size[c] / Math.PI) * 1.15 + spacing;
    const W = new Float32Array(C * C);
    for (let e = 0; e < E; e++) { const a = comm[src[e]], b = comm[dst[e]]; if (a !== b) { W[a * C + b]++; W[b * C + a]++; } }

    // 2. cluster centres: phyllotaxis seed (largest in the middle), then a tiny O(C^2) force sim
    const order = Array.from({ length: C }, (_, c) => c).sort((a, b) => size[b] - size[a]);
    const cx = new Float32Array(C), cy = new Float32Array(C);
    let area = 0; for (let c = 0; c < C; c++) area += cr[c] * cr[c];
    const R0 = Math.sqrt(area) * 1.25;
    order.forEach((c, k) => { const r = R0 * Math.sqrt((k + 0.5) / C), t = k * GA; cx[c] = r * Math.cos(t); cy[c] = r * Math.sin(t); });
    for (let it = 0; it < 300; it++) {
      const alpha = 1 - it / 300;
      for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
        let dx = cx[b] - cx[a], dy = cy[b] - cy[a]; const d = Math.hypot(dx, dy) + 1e-6; dx /= d; dy /= d;
        const min = (cr[a] + cr[b]) * 1.08;
        let f = 0;
        if (d < min) f -= (min - d) * 0.5;                                    // collide
        f += 0.02 * alpha * Math.min(W[a * C + b], 40) * (d - min) / (1 + size[a] + size[b]) * 40; // related clusters attract
        const ma = size[b] / (size[a] + size[b]), mb = 1 - ma;                // small clusters move more
        cx[a] += dx * f * ma; cy[a] += dy * f * ma; cx[b] -= dx * f * mb; cy[b] -= dy * f * mb;
      }
      for (let c = 0; c < C; c++) { cx[c] *= 1 - 0.01 * alpha; cy[c] *= 1 - 0.01 * alpha; } // weak gravity keeps it compact
    }

    // 3. nodes inside clusters: phyllotaxis disc, hubs at the centre
    const x = new Float32Array(N), y = new Float32Array(N);
    const byDeg = Array.from({ length: N }, (_, i) => i).sort((a, b) => degree[b] - degree[a]);
    const seen = new Uint32Array(C);
    for (const i of byDeg) {
      const c = comm[i], k = seen[c]++;
      const r = (cr[c] - spacing) * Math.sqrt((k + 0.5) / size[c]), t = k * GA + c;
      x[i] = cx[c] + r * Math.cos(t); y[i] = cy[c] + r * Math.sin(t);
    }

    // 4. relaxation: edge springs + short-range repulsion on a uniform grid + pull toward own cluster centre
    AX.relax(x, y, g, { iters, cell: spacing * 1.6, cx, cy, ideal: spacing * 2.2 });
    return { x, y, cx, cy, cr };
  };

  AX.relax = function (x, y, g, o) {
    const { N, E, src, dst, comm } = g;
    const cell = o.cell, cell2 = cell * cell, inv = 1 / cell;
    const fx = new Float32Array(N), fy = new Float32Array(N), next = new Int32Array(N);
    let head = new Int32Array(1);
    for (let it = 0; it < o.iters; it++) {
      const alpha = 1 - it / o.iters, maxStep = cell * 0.5 * alpha + 0.01;
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (let i = 0; i < N; i++) { if (x[i] < minx) minx = x[i]; if (x[i] > maxx) maxx = x[i]; if (y[i] < miny) miny = y[i]; if (y[i] > maxy) maxy = y[i]; }
      const gw = Math.floor((maxx - minx) * inv) + 1, gh = Math.floor((maxy - miny) * inv) + 1;
      if (head.length < gw * gh) head = new Int32Array(gw * gh);
      head.fill(-1, 0, gw * gh);
      for (let i = 0; i < N; i++) {                         // build linked-list grid
        const ci = Math.floor((x[i] - minx) * inv) + gw * Math.floor((y[i] - miny) * inv);
        next[i] = head[ci]; head[ci] = i;
      }
      fx.fill(0); fy.fill(0);
      for (let i = 0; i < N; i++) {                         // repulsion: only the 3×3 neighbourhood
        const gx = Math.floor((x[i] - minx) * inv), gy = Math.floor((y[i] - miny) * inv);
        for (let oy = -1; oy <= 1; oy++) {
          const yy = gy + oy; if (yy < 0 || yy >= gh) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const xx = gx + ox; if (xx < 0 || xx >= gw) continue;
            for (let j = head[xx + gw * yy]; j >= 0; j = next[j]) {
              if (j <= i) continue;                          // each pair once
              let dx = x[j] - x[i], dy = y[j] - y[i]; const d2 = dx * dx + dy * dy;
              if (d2 >= cell2) continue;
              if (d2 < 1e-6) { dx = (i % 7) - 3 + 0.5; dy = (j % 5) - 2 + 0.5; }
              const d = Math.sqrt(dx * dx + dy * dy), f = 0.5 * (1 - d / cell) * cell / d;
              fx[i] -= dx * f; fy[i] -= dy * f; fx[j] += dx * f; fy[j] += dy * f;
            }
          }
        }
      }
      for (let e = 0; e < E; e++) {                         // springs (weaker across clusters)
        const a = src[e], b = dst[e]; const dx = x[b] - x[a], dy = y[b] - y[a];
        const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
        const k = comm[a] === comm[b] ? 0.06 : 0.004;
        const f = k * (d - o.ideal) / d;
        fx[a] += dx * f; fy[a] += dy * f; fx[b] -= dx * f; fy[b] -= dy * f;
      }
      for (let i = 0; i < N; i++) {                         // cluster gravity + clamped step
        const c = comm[i];
        let sx = fx[i] + (o.cx[c] - x[i]) * 0.02, sy = fy[i] + (o.cy[c] - y[i]) * 0.02;
        const s = Math.sqrt(sx * sx + sy * sy);
        if (s > maxStep) { sx *= maxStep / s; sy *= maxStep / s; }
        x[i] += sx; y[i] += sy;
      }
    }
  };

  // ---------------------------------------------------------------------------------------------
  // GL helpers
  AX.program = function (gl, vs, fs, name = 'program') {
    const mk = (type, srcText) => {
      const s = gl.createShader(type); gl.shaderSource(s, srcText); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error(`[${name}] ${type === gl.VERTEX_SHADER ? 'VS' : 'FS'} compile: ${gl.getShaderInfoLog(s)}`);
      }
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(`[${name}] link: ${gl.getProgramInfoLog(p)}`);
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  };

  AX.target = function (gl, w, h, internal = gl.RGBA16F, filter = gl.LINEAR) {
    const fmt = { [gl.RGBA16F]: [gl.RGBA, gl.HALF_FLOAT], [gl.RGBA32F]: [gl.RGBA, gl.FLOAT], [gl.RGBA8]: [gl.RGBA, gl.UNSIGNED_BYTE], [gl.R16F]: [gl.RED, gl.HALF_FLOAT] }[internal];
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, fmt[0], fmt[1], null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE) console.error('FBO incomplete 0x' + st.toString(16));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  };

  // Full-screen triangle VS shared by every post pass.
  AX.FS_TRI = `#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  root.AX = AX;
})(typeof window !== 'undefined' ? window : globalThis);
