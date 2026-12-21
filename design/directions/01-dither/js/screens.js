// screens.js — the four threshold maps, device-pixel tiles, and stepped (12 fps) transitions.
// Everything textured in the DOM comes from here, so every screen is exact at any display scale:
// one cell is always a whole number of device pixels.
(function () {
  'use strict';
  const S = (window.SCR = {});

  S.dpr = () => window.devicePixelRatio || 1;
  // u: device pixels in one design pixel, rounded, so a "1 px cell" is the same physical size at 1x and 2x
  S.u = () => Math.max(1, Math.round(S.dpr()));

  /* ---------- threshold maps: rank 0..N-1 per cell; ink is laid where rank/N < coverage ---------- */

  function bayer(n) {
    let m = [[0]];
    for (let i = 0; i < n; i++) {
      const s = m.length, r = Array.from({ length: s * 2 }, () => new Array(s * 2));
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        const v = 4 * m[y][x];
        r[y][x] = v; r[y][x + s] = v + 2; r[y + s][x] = v + 3; r[y + s][x + s] = v + 1;
      }
      m = r;
    }
    return m;
  }
  const B8 = bayer(3);

  function rankBy(n, score) {           // highest score takes ink first
    const cells = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) cells.push({ x, y, s: score(x, y) });
    cells.sort((a, b) => b.s - a.s);
    const out = new Float32Array(n * n);
    cells.forEach((c, i) => { out[c.y * n + c.x] = (i + 0.5) / (n * n); });
    return out;
  }

  function blueNoise(n = 64, sigma = 1.9, seed = 7) {   // greedy void-and-cluster (see dossier 3.3)
    const N = n * n, rank = new Float32Array(N).fill(-1), energy = new Float32Array(N);
    let s = seed >>> 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < N; i++) energy[i] = rnd() * 1e-6;
    const R = Math.ceil(sigma * 4), kern = [];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++)
      kern.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))]);
    let next = Math.floor(rnd() * N);
    for (let r = 0; r < N; r++) {
      rank[next] = (r + 0.5) / N;
      const px = next % n, py = (next / n) | 0;
      for (const [dx, dy, k] of kern) energy[((py + dy + n) % n) * n + ((px + dx + n) % n)] += k;
      let best = Infinity;
      for (let i = 0; i < N; i++) if (rank[i] < 0 && energy[i] < best) { best = energy[i]; next = i; }
    }
    return rank;
  }

  S.maps = {
    // the press: ordered dither
    bayer: { n: 8, t: rankBy(8, (x, y) => -B8[y][x]) },
    // Claude: amplitude-modulated round dot on a 45-degree lattice (centres at 0,0 and 4,4)
    dot: { n: 8, t: rankBy(8, (x, y) => {
      const a = x + 0.5, b = y + 0.5;
      return Math.cos(Math.PI * (a + b) / 4) + Math.cos(Math.PI * (a - b) / 4) - B8[y][x] * 1e-4;
    }) },
    // Codex: diagonal line screen, pitch 4; the line thickens with coverage
    line: { n: 8, t: rankBy(8, (x, y) => -(((x + y) % 4) * 100 + B8[y][x])) },
    // Antigravity: frequency-modulated stipple
    stipple: { n: 64, t: blueNoise(64) },
  };
  S.agentScreen = { claude: 'dot', codex: 'line', antigravity: 'stipple', press: 'bayer' };
  S.screenName = { dot: 'AM DOT 45°', line: 'LINE 45°', stipple: 'FM STIPPLE', bayer: 'ORDERED 8×8' };

  /* ---------- tiles ---------- */

  const cache = new Map();
  // A 1-bit tile of `screen` at ink coverage `level` (0..1); `cell` in design px. Returns { url, css }.
  S.tile = function (screen, level, cell = 1, color = '#000', rows = 0) {
    const m = S.maps[screen];
    const cd = Math.max(1, Math.round(cell * S.u()));           // cell in device px
    const q = Math.max(0, Math.min(64, Math.round(level * 64)));
    const key = [screen, q, cd, color, rows].join('|');
    let hit = cache.get(key);
    if (hit) return hit;
    const W = m.n * cd, H = (rows || m.n) * cd;
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const g = cv.getContext('2d'); g.fillStyle = color;
    for (let y = 0; y < (rows || m.n); y++) for (let x = 0; x < m.n; x++)
      if (m.t[y * m.n + x] < q / 64) g.fillRect(x * cd, y * cd, cd, cd);
    hit = { url: `url(${cv.toDataURL()})`, w: W / S.dpr(), h: H / S.dpr() };
    cache.set(key, hit);
    return hit;
  };

  // Fill an element with a screen in its current colour (mask over currentColor).
  S.fill = function (el, screen, level, cell = 1) {
    if (level >= 0.999) { el.style.webkitMaskImage = el.style.maskImage = 'none'; el.style.background = 'currentColor'; return; }
    const t = S.tile(screen, level, cell);
    el.style.background = 'currentColor';
    el.style.webkitMaskImage = el.style.maskImage = t.url;
    el.style.webkitMaskSize = el.style.maskSize = `${t.w}px ${t.h}px`;
    el.style.webkitMaskRepeat = el.style.maskRepeat = 'repeat';
  };

  // Declarative: <i class="scr" data-scr="dot" data-k="0.8" data-cell="1">
  S.scan = function (root = document) {
    root.querySelectorAll('[data-scr]').forEach(el => {
      S.fill(el, el.dataset.scr, parseFloat(el.dataset.k || '0.5'), parseFloat(el.dataset.cell || '1'));
    });
  };

  // Coloured rule tiles for underlines inside running text (a mask would hide the words).
  S.installRules = function () {
    const cs = getComputedStyle(document.body), ink = cs.getPropertyValue('--m').trim() || '#f30';
    const root = document.documentElement.style;
    for (const s of ['dot', 'line', 'stipple']) {
      const t = S.tile(s, s === 'dot' ? 0.42 : s === 'line' ? 0.5 : 0.4, 1, ink, s === 'dot' ? 4 : 3);
      root.setProperty(`--rule-${s}`, t.url);
      root.setProperty(`--rule-${s}-size`, `${t.w}px ${t.h}px`);
    }
    root.setProperty('--dpx', `${1 / S.dpr()}px`);
    root.setProperty('--u', `${S.u() / S.dpr()}px`);
    // Departure Mono: nearest size at which one font pixel is a whole number of device pixels
    const n = Math.max(1, Math.round(11 * S.dpr() / 11));
    root.setProperty('--bit', `${11 * n / S.dpr()}px`);
  };

  /* ---------- stepped time ---------- */

  S.fps = 12;
  S.speed = 1;                                   // tours may raise this
  // Call fn(i, frames) for i = 1..frames at 12 fps. Resolves when done.
  S.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  S.steps = function (frames, fn, fps = S.fps) {
    if (S.reduced) { fn(frames, frames); return Promise.resolve(); }   // the last frame only, no motion
    return new Promise(res => {
      let i = 0;
      const tick = () => { i++; const r = fn(i, frames); if (r === false || i >= frames) res(); else setTimeout(tick, 1000 / fps / S.speed); };   // fn may return false to stop
      setTimeout(tick, 1000 / fps / S.speed);
    });
  };
  S.wait = ms => new Promise(r => setTimeout(r, ms / S.speed));

  // Ordered dissolve over an element: cover it by threshold rank, run swap(), uncover.
  S.dissolve = async function (el, swap, { frames = 4, cell = 4, screen = 'bayer' } = {}) {
    const cs = getComputedStyle(el);
    if (cs.position === 'static') el.style.position = 'relative';
    const v = document.createElement('i');
    v.className = 'veil';
    el.appendChild(v);
    await S.steps(frames, i => S.fill(v, screen, i / frames, cell));
    v.remove();
    const next = swap ? await swap() : null;
    (next && next.nodeType ? next : el).appendChild(v);
    S.fill(v, screen, 1, cell);
    await S.steps(frames, i => S.fill(v, screen, 1 - i / frames, cell));
    v.remove();
  };

  // Snap an element's box to whole device pixels (fractional positions blur a screen).
  S.snap = v => Math.round(v * S.dpr()) / S.dpr();

  // CPU dither of any scalar field into a canvas, 1 bit, anchored to the canvas.
  // fn(u, v, cx, cy) -> ink coverage 0..1.
  S.field = function (canvas, wCss, hCss, fn, { screen = 'bayer', cell = 1, ink = '#000' } = {}) {
    const cd = Math.max(1, Math.round(cell * S.u())), dpr = S.dpr();
    const W = Math.round(wCss * dpr), H = Math.round(hCss * dpr);
    canvas.width = W; canvas.height = H;
    canvas.style.width = W / dpr + 'px'; canvas.style.height = H / dpr + 'px';
    const g = canvas.getContext('2d'), m = S.maps[screen];
    g.clearRect(0, 0, W, H); g.fillStyle = ink;
    const cols = Math.ceil(W / cd), rows = Math.ceil(H / cd);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++)
      if (fn((x + 0.5) / cols, (y + 0.5) / rows, x, y) > m.t[(y % m.n) * m.n + (x % m.n)]) g.fillRect(x * cd, y * cd, cd, cd);
    return g;
  };

  // Bitmap lettering. Type is set at 1/cell of its size and each low-resolution pixel is thresholded
  // against a screen, so display type has a resolution, exactly like a picture: the press can print a
  // title at the cell of her knowledge, or an agent's claim at the density of its confidence (k).
  // maxW (css px) wraps to lines. Returns the canvas.
  S.letter = function (canvas, text, o = {}) {
    const { font = 'Newsreader', weight = 600, px = 120, cell = 4, ink = '#000', screen = 'bayer', italic = false, k = 1, lead = 1.08, maxW = 0, align = 'left' } = o;
    const dpr = S.dpr(), cd = Math.max(1, Math.round(cell * S.u())), fs = Math.max(4, Math.round(px * dpr / cd));
    const g0 = document.createElement('canvas').getContext('2d');
    const f = `${italic ? 'italic ' : ''}${weight} ${fs}px "${font}"`;
    g0.font = f;
    let lines = [text];
    if (maxW) {
      const lim = maxW * dpr / cd; lines = []; let cur = '';
      for (const w of String(text).split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (cur && g0.measureText(t).width > lim) { lines.push(cur); cur = w; } else cur = t; }
      if (cur) lines.push(cur);
    }
    const lw = lines.map(l => g0.measureText(l).width), W = Math.ceil(Math.max(...lw) + fs * 0.12);
    const lh = Math.round(fs * lead), H = Math.ceil(lh * (lines.length - 1) + fs * 1.3);
    g0.canvas.width = W; g0.canvas.height = H; g0.font = f; g0.fillStyle = '#000';
    lines.forEach((l, i) => g0.fillText(l, align === 'right' ? W - lw[i] - fs * 0.05 : fs * 0.05, Math.round(fs * 1.0 + i * lh)));
    const data = g0.getImageData(0, 0, W, H).data, mm = S.maps[screen];
    canvas.width = W * cd; canvas.height = H * cd; canvas.style.width = W * cd / dpr + 'px'; canvas.style.height = H * cd / dpr + 'px';
    const g = canvas.getContext('2d'); g.clearRect(0, 0, canvas.width, canvas.height); g.fillStyle = ink;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = data[(y * W + x) * 4 + 3] / 255 * k;
      if (a > 0.02 && a > mm.t[(y % mm.n) * mm.n + (x % mm.n)]) g.fillRect(x * cd, y * cd, cd, cd);
    }
    canvas.dataset.text = text; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', text);
    return canvas;
  };

  S.onDprChange = function (cb) {
    const arm = () => matchMedia(`(resolution: ${S.dpr()}dppx)`)
      .addEventListener('change', () => { cache.clear(); cb(); arm(); }, { once: true });
    arm();
  };
  S.clearCache = () => cache.clear();
})();
