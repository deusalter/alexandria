/* Everything the Atlas writes: the names of the lands, set into the land like on a map and growing with it, and the titles of the
   notes, which come as you go nearer and never lie on one another. */
import { hex, mix } from './dress.js';

const MOST = 150, // titles at once
  CELL = 7,
  KEPT = 900; // titles kept as small pictures
const ease = (v, goal, dt, s) => { const x = v + (goal - v) * (1 - Math.exp(-dt / s)); return Math.abs(x - goal) < 0.02 ? goal : x; };
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A long title ends after a whole word, unless that would leave next to nothing of it. */
const cut = (s, n) => {
  if (s.length <= n) return s;
  const whole = s.slice(0, n - 1).replace(/[\s,·:;—-]+\S*$/, '');
  return (whole.length > n * 0.55 ? whole : s.slice(0, n - 1)) + '…';
};

export function createNames(canvas, init) {
  let { nodes, lands, size, rank, edges = [], landOf = null } = init;
  const pen = canvas.getContext('2d');
  let look = null, inks = null, w = 1, h = 1, dpr = 1, unit = 1;
  // Precompute inter-land outgoing edges per top-level land so titles sit on the side with fewest lines.
  const topOf = k => { while (k >= 0 && lands[k].parent >= 0) k = lands[k].parent; return k; };
  let landTin = new Int32Array(0), landTout = new Int32Array(0);
  const isAncOf = (anc, k) => anc >= 0 && k >= 0 && landTin[anc] <= landTin[k] && landTout[k] <= landTout[anc];
  let extEdges = [], shown = new Float32Array(0), landShown = new Float32Array(0), said = [], order = [], noteOrder = [];
  let topIdx = new Int32Array(0), bookIdx = [];
  let worldGeom = null, worldGeomGen = -1, worldGeomAt = null;
  let layEdgeBuf = [], layBotBuf = [];
  let wantMark = new Uint8Array(0), wantStamp = 0, activeShown = [];
  const landMetricsCache = new Map();
  const landSprites = new Map();
  const landSpriteByLand = new Map();
  const LAND_SPRITES_MAX = 220;
  function clearLandCaches() {
    measured.clear();
    landMetricsCache.clear();
    landSprites.clear();
    landSpriteByLand.clear();
  }
  function rebuild(next, preserve = false) {
    const oldShownById = preserve ? new Map(nodes.map((n, i) => [n.id, shown[i] || 0])) : null;
    const oldLandShownById = preserve ? new Map(lands.map((l, k) => [l.id, landShown[k] || 0])) : null;
    const oldSaidById = preserve ? new Map(lands.map((l, k) => [l.id, said[k]])) : null;
    nodes = next.nodes;
    lands = next.lands;
    size = next.size;
    rank = next.rank;
    edges = next.edges || [];
    landOf = next.landOf || null;
    extEdges = lands.map(() => []);
    if (landOf && edges.length) {
      for (const e of edges) {
        if (e.source === e.target) continue;
        const ta = topOf(landOf[e.source]), tb = topOf(landOf[e.target]);
        if (ta >= 0 && tb >= 0 && ta !== tb) {
          extEdges[ta].push([e.source, e.target]);
          extEdges[tb].push([e.target, e.source]);
        }
      }
    }
    shown = new Float32Array(nodes.length);
    activeShown = [];
    if (oldShownById) nodes.forEach((n, i) => { const v = oldShownById.get(n.id); if (v) { shown[i] = v; activeShown.push(i); } });
    landShown = new Float32Array(lands.length);
    if (oldLandShownById) lands.forEach((l, k) => { const v = oldLandShownById.get(l.id); if (v) landShown[k] = v; });
    said = lands.map(l => (oldSaidById?.get(l.id) ? { ...oldSaidById.get(l.id) } : { px: 0, dx: NaN, dy: NaN, side: null }));
    order = nodes.map((_, i) => i).sort((a, b) => rank[b] - rank[a] || a - b);
    noteOrder = [];
    for (let i = 0; i < nodes.length; i++) if (nodes[i].type === 'note') noteOrder.push(i);
    noteOrder.sort((a, b) => rank[b] - rank[a] || a - b);
    topIdx = new Int32Array(lands.length);
    for (let k = 0; k < lands.length; k++) topIdx[k] = topOf(k);
    landTin = new Int32Array(lands.length);
    landTout = new Int32Array(lands.length);
    let eulerClock = 1;
    const visitEuler = k => {
      landTin[k] = eulerClock++;
      const kids = lands[k].kids;
      for (let ki = 0; ki < kids.length; ki++) visitEuler(kids[ki]);
      landTout[k] = eulerClock++;
    };
    for (let k = 0; k < lands.length; k++) if (lands[k].parent < 0) visitEuler(k);
    bookIdx = [];
    for (let i = 0; i < nodes.length; i++) if (nodes[i].type === 'work' || nodes[i].type === 'manuscript' || nodes[i].type === 'scene') bookIdx.push(i);
    wantMark = new Uint8Array(nodes.length);
    wantStamp = 0;
    worldGeom = null; worldGeomGen = -1; worldGeomAt = null;
    layEdgeBuf = lands.map(() => new Float32Array(12));
    layBotBuf = lands.map(() => new Float32Array(12));
    clearLandCaches();
  }
  const sprites = new Map();
  let freshLimit = 48; // titles written anew in one picture: throttled during active zoom so no frame stalls
  let fresh = 0, firstFrame = true;
  const boxes = []; // of the names of lands as they stand now: [land, left, top, right, bottom]
  const landTexts = new Map(); // land index -> rendered label string (for tests & inspection)
  const landInfo = new Map(); // land index -> { px, x, y, wide, high, alpha, neighbour, text }
  const titleBoxes = new Map(); // node index -> [left, top, right, bottom]
  let taken = new Uint8Array(1), tw = 1, th = 1;
  const NCELL = 12;
  let ntw = 1, nth = 1, noteGridTop = new Uint16Array(1), noteGridLand = new Uint16Array(1), bookGrid = new Uint8Array(1);
  let bookCellHead = new Int32Array(1);
  const ECELL = 10;
  let etw = 1, eth = 1, edgeGrid = new Uint16Array(1), edgeGridSig = '';
  const DCELL = 24;
  let dtw = 1, dth = 1, dotHead = new Int32Array(1), dotNext = new Int32Array(0);
  let dotBox = new Float32Array(0); // 4 floats per node: l, t, r, b in screen px (NaN if off-screen)
  const block = (l, t, r, b) => {
    for (let y = Math.max(0, t / CELL | 0); y <= Math.min(th - 1, b / CELL | 0); y++) taken.fill(1, y * tw + Math.max(0, l / CELL | 0), y * tw + Math.min(tw - 1, r / CELL | 0) + 1);
  };
  const free = (l, t, r, b) => {
    for (let y = Math.max(0, t / CELL | 0); y <= Math.min(th - 1, b / CELL | 0); y++) for (let x = Math.max(0, l / CELL | 0), e = Math.min(tw - 1, r / CELL | 0); x <= e; x++) if (taken[y * tw + x]) return false;
    return true;
  };
  const faceOf = i => (nodes[i].type === 'work' ? look.faces.book : look.faces.note);
  /** A title as a small picture: written once, then only laid down. */
  function sprite(i, full, px, strong) {
    const title = nodes[i].label || '';
    const key = `${nodes[i].id}|${title}|${full ? 1 : 0}|${px}|${strong ? 1 : 0}`;
    let s = sprites.get(key);
    if (s) return sprites.delete(key), sprites.set(key, s), s;
    if (!strong && fresh >= freshLimit) return null;
    fresh++;
    const said = full ? cut(title, 90) : cut(title, 30);
    const font = `${nodes[i].type === 'work' ? 'italic ' : ''}${strong ? 600 : 500} ${px}px ${faceOf(i)}`;
    pen.font = font;
    const wide = Math.ceil(pen.measureText(said).width), pad = 5, high = Math.ceil(px * 1.35);
    const c = document.createElement('canvas');
    c.width = Math.ceil((wide + 2 * pad) * dpr); c.height = Math.ceil((high + 2 * pad) * dpr);
    const p = c.getContext('2d');
    p.scale(dpr, dpr); p.font = font; p.textBaseline = 'alphabetic'; p.lineJoin = 'round';
    p.strokeStyle = inks.halo; p.lineWidth = 4.5; p.strokeText(said, pad, pad + px * 1.02);
    p.fillStyle = strong ? inks.ink : inks.title; p.fillText(said, pad, pad + px * 1.02);
    s = { c, w: wide + 2 * pad, h: high + 2 * pad, pad };
    sprites.set(key, s);
    if (sprites.size > KEPT) sprites.delete(sprites.keys().next().value);
    return s;
  }
  const measured = new Map(); // how wide a land's name is at 100 px
  rebuild(init, false);
  const SMALL = 19; // from here on the letters of the theme's titles can be read; below it the letters you write in are clearer
  const landFont = (l, px, small = px < SMALL) => `${look.theme === 'selvedge' || l.depth ? 500 : 400} ${px}px ${small ? look.faces.note : look.faces.land}`;
  const spaced = l => (l.depth ? 0.02 : 0.09);
  const landWide = (l, small = false) => {
    const key = (small ? 's ' : 'l ') + l.id;
    if (!measured.has(key)) {
      pen.font = landFont(l, 100, small); pen.letterSpacing = `${spaced(l) * 100}px`;
      measured.set(key, pen.measureText(l.name).width / 100);
      pen.letterSpacing = '0px';
    }
    return measured.get(key);
  };
  /** Precompute normalized (per-px) word & two-line split widths once per land/font so zoom frames make zero measureText calls. */
  const landMetrics = (l, small = false) => {
    const key = (small ? 's ' : 'l ') + l.id;
    let m = landMetricsCache.get(key);
    if (m) return m;
    const full = landWide(l, small);
    const words = String(l.name || '').trim().split(/\s+/).filter(Boolean);
    pen.font = landFont(l, 100, small); pen.letterSpacing = `${spaced(l) * 100}px`;
    const space = pen.measureText(' ').width / 100;
    const ellip = pen.measureText('…').width / 100;
    const wordW = words.map(wd => pen.measureText(wd).width / 100);
    const splits = [];
    if (words.length >= 2) {
      for (let s = 1; s < words.length; s++) {
        const l1 = words.slice(0, s).join(' ');
        const l2 = words.slice(s).join(' ');
        const w1 = pen.measureText(l1).width / 100;
        const w2 = pen.measureText(l2).width / 100;
        splits.push({ lines: [l1, l2], w1, w2, mx: Math.max(w1, w2), bal: Math.abs(w1 - w2) });
      }
      splits.sort((a, b) => a.mx - b.mx || a.bal - b.bal);
    }
    const splits3 = [];
    if (words.length >= 3) {
      for (let s1 = 1; s1 < words.length - 1; s1++) {
        const l1 = words.slice(0, s1).join(' ');
        const w1 = pen.measureText(l1).width / 100;
        for (let s2 = s1 + 1; s2 < words.length; s2++) {
          const l2 = words.slice(s1, s2).join(' ');
          const l3 = words.slice(s2).join(' ');
          const w2 = pen.measureText(l2).width / 100;
          const w3 = pen.measureText(l3).width / 100;
          const mx = Math.max(w1, w2, w3);
          const mn = Math.min(w1, w2, w3);
          splits3.push({ lines: [l1, l2, l3], mx, bal: mx - mn });
        }
      }
      splits3.sort((a, b) => a.mx - b.mx || a.bal - b.bal);
    }
    pen.letterSpacing = '0px';
    m = { full, words, wordW, space, ellip, splits, splits3 };
    landMetricsCache.set(key, m);
    return m;
  };
  const renderLandSprite = (k, l, lines, wide, high, lineStep, usePx, on, col, zooming, freshLands) => {
    const qPx = Math.round(usePx * 2) / 2;
    const small = usePx < SMALL;
    const textKey = lines.join('\n');
    const key = `${l.id}|${textKey}|${qPx}|${small ? 1 : 0}|${on ? 1 : 0}|${col}`;
    let sp = landSprites.get(key);
    if (sp) {
      landSprites.delete(key);
      landSprites.set(key, sp);
      landSpriteByLand.set(k, sp);
      return { sp, stale: false };
    }
    const prev = landSpriteByLand.get(k);
    // While wheeling/zooming (or past the per-frame sprite budget), reuse the last rasterized sprite scaled smoothly
    // so large strokeText glyphs never stall zoom frames; re-rasterize crisp once the wheel rests.
    if (prev && prev.textKey === textKey && prev.on === on && prev.col === col && prev.small === small
        && prev.px >= usePx * 0.5 && prev.px <= usePx * 2.0
        && (zooming || freshLands.count >= freshLands.limit)) {
      return { sp: prev, stale: true };
    }
    freshLands.count++;
    const font = landFont(l, qPx, small);
    const ls = `${spaced(l) * qPx}px`;
    pen.font = font;
    pen.letterSpacing = ls;
    let measuredWide = wide;
    for (let li = 0; li < lines.length; li++) {
      const lw = pen.measureText(lines[li]).width;
      if (lw > measuredWide) measuredWide = lw;
    }
    pen.letterSpacing = '0px';
    const pad = Math.ceil(Math.max(10, qPx * 0.35));
    const cw = Math.max(2, Math.ceil(measuredWide + 2 * pad));
    const ch = Math.max(2, Math.ceil(high + 2 * pad));
    const c = document.createElement('canvas');
    c.width = Math.ceil(cw * dpr);
    c.height = Math.ceil(ch * dpr);
    const p = c.getContext('2d');
    p.scale(dpr, dpr);
    p.textBaseline = 'middle';
    p.textAlign = 'center';
    p.lineJoin = 'round';
    p.font = font;
    p.letterSpacing = ls;
    const cx = cw / 2 + (spaced(l) * qPx) / 2;
    const cy = ch / 2;
    const y0 = cy - ((lines.length - 1) * lineStep) / 2;
    for (let li = 0; li < lines.length; li++) {
      const ly = y0 + li * lineStep;
      p.strokeStyle = inks.paper; p.lineWidth = Math.max(6, qPx * 0.28); p.strokeText(lines[li], cx, ly);
      p.fillStyle = p.strokeStyle = col; p.fillText(lines[li], cx, ly);
      if (look.fine && !small) { p.lineWidth = 0.35 + qPx * 0.009; p.strokeText(lines[li], cx, ly); }
    }
    sp = { c, w: cw, h: ch, px: qPx, small, textKey, on, col };
    landSprites.set(key, sp);
    if (landSprites.size > LAND_SPRITES_MAX) landSprites.delete(landSprites.keys().next().value);
    landSpriteByLand.set(k, sp);
    return { sp, stale: false };
  };
  /** Precompute world-space land bounds, 12-bin own/child height envelopes, and external edge side counts once per position change. */
  function computeWorldGeom(at, n0) {
    const n = 12;
    const out = new Array(lands.length);
    for (let i = lands.length - 1; i >= 0; i--) {
      const l = lands[i];
      let left = Infinity, right = -Infinity, topMin = Infinity, botMax = -Infinity;
      const own = l.own;
      for (let oi = 0; oi < own.length; oi++) {
        const j = own[oi], x = at[2 * j], y = at[2 * j + 1], r = size[j];
        if (x < left) left = x; if (x > right) right = x;
        if (y - r < topMin) topMin = y - r;
        if (y + r > botMax) botMax = y + r;
      }
      for (let ki = 0; ki < l.kids.length; ki++) {
        const c = out[l.kids[ki]];
        if (c.left < left) left = c.left; if (c.right > right) right = c.right;
        if (c.topMin < topMin) topMin = c.topMin; if (c.botMax > botMax) botMax = c.botMax;
      }
      if (left > right) left = right = at[2 * (n0 + i)];
      if (topMin > botMax) topMin = botMax = at[2 * (n0 + i) + 1];
      const edge = new Float32Array(n).fill(Infinity), botEdge = new Float32Array(n).fill(-Infinity), span = Math.max(1, right - left);
      const put = (x0, x1, y) => { for (let s = Math.max(0, Math.floor(((x0 - left) / span) * n)), e = Math.min(n - 1, Math.floor(((x1 - left) / span) * n)); s <= e; s++) if (y < edge[s]) edge[s] = y; };
      const putB = (x0, x1, y) => { for (let s = Math.max(0, Math.floor(((x0 - left) / span) * n)), e = Math.min(n - 1, Math.floor(((x1 - left) / span) * n)); s <= e; s++) if (y > botEdge[s]) botEdge[s] = y; };
      for (let oi = 0; oi < own.length; oi++) {
        const j = own[oi], x = at[2 * j], y = at[2 * j + 1], r = size[j];
        put(x, x, y - r); putB(x, x, y + r);
      }
      for (let ki = 0; ki < l.kids.length; ki++) {
        const c = out[l.kids[ki]];
        const cSpan = c.right - c.left;
        for (let s = 0; s < n; s++) {
          if (c.edge[s] < Infinity) put(c.left + (cSpan * s) / n, c.left + (cSpan * (s + 0.9)) / n, c.edge[s]);
          if (c.botEdge[s] > -Infinity) putB(c.left + (cSpan * s) / n, c.left + (cSpan * (s + 0.9)) / n, c.botEdge[s]);
        }
      }
      let counts = null;
      if (!l.depth && l.name && extEdges[i].length > 0) {
        const cx = (left + right) / 2, cy = (topMin + botMax) / 2;
        counts = { top: 0, bottom: 0, right: 0, left: 0 };
        const list = extEdges[i], stride = Math.max(1, Math.floor(list.length / 48));
        for (let idx = 0; idx < list.length; idx += stride) {
          const dst = list[idx][1];
          const dx = at[2 * dst] - cx, dy = at[2 * dst + 1] - cy;
          if (Math.abs(dy) >= Math.abs(dx)) {
            if (dy < 0) counts.top++; else counts.bottom++;
          } else {
            if (dx > 0) counts.right++; else counts.left++;
          }
        }
      }
      out[i] = { left, right, topMin, botMax, span, edge, botEdge, counts };
    }
    return out;
  }
  /** The names of the lands at this zoom, each right above what lies on its land: { px, x, y } in the world, y the middle of the
      line. A land's name stands above the names in it. */
  function lay(at, k, n0, posGen = null) {
    if (!look) return null;
    if (!worldGeom || posGen == null || posGen !== worldGeomGen || at !== worldGeomAt) {
      worldGeom = computeWorldGeom(at, n0);
      worldGeomGen = posGen ?? -1;
      worldGeomAt = at;
    }
    const all = new Array(lands.length), n = 12;
    for (let i = lands.length - 1; i >= 0; i--) {
      const l = lands[i], g = worldGeom[i], full = l.name ? landWide(l) : 0, half = (l.reach || l.r) * k;
      const least = (l.depth ? 11.5 : 14) * unit, named = !l.depth || ((l.depth === 1 || l.r > 60) && half > 24);
      const px = l.name ? Math.max(named ? least : 0, Math.min(Math.min(l.em, (1.7 * l.inner) / full) * k, 92)) : 0, wide = l.name && px < SMALL ? landWide(l, true) : full;
      const { left, right, topMin, botMax, span } = g;
      const edge = layEdgeBuf[i], botEdge = layBotBuf[i];
      edge.set(g.edge);
      botEdge.set(g.botEdge);
      const put = (x0, x1, y) => { for (let s = Math.max(0, Math.floor(((x0 - left) / span) * n)), e = Math.min(n - 1, Math.floor(((x1 - left) / span) * n)); s <= e; s++) if (y < edge[s]) edge[s] = y; };
      for (let ki = 0; ki < l.kids.length; ki++) {
        const c = all[l.kids[ki]];
        if (c.shown) put(c.x - c.w / 2, c.x + c.w / 2, c.y - (c.px * 0.62) / k);
      }
      const wRaw = (wide * px) / k;
      const w = l.name && l.name.includes(' ') && wRaw > Math.max(span * 1.15, (px * 12) / k)
        ? Math.min(wRaw, Math.max(span * 1.1, wRaw * 0.56))
        : wRaw;
      let x = (left + right) / 2, top = Infinity, bot = -Infinity;
      for (let s = 0; s < n; s++) {
        if (left + (span * (s + 1)) / n >= x - w / 2 && left + (span * s) / n <= x + w / 2) {
          if (edge[s] < top) top = edge[s];
          if (botEdge[s] > bot) bot = botEdge[s];
        }
      }
      if (top === Infinity) top = topMin;
      if (bot === -Infinity) bot = botMax;
      // Keep top-level land titles just outside the outer contour, scaled so tiny groups keep their names close.
      const shore = l.depth ? 10 : Math.max(22, Math.min(58, 16 + Math.sqrt(Math.max(1, l.all)) * 9));
      let y = top - shore - (px * 0.55) / k;
      if (g.counts) {
        const cx = (left + right) / 2, cy = (topMin + botMax) / 2, counts = g.counts;
        const prev = said[i].side;
        const sidePen = w > span * 1.15 ? 3.5 : 0.85;
        const sides = [
          { side: 'top', score: counts.top + (prev === 'top' ? -2.5 : 0), x: cx, y: top - shore - (px * 0.55) / k },
          { side: 'bottom', score: counts.bottom + 0.35 + (prev === 'bottom' ? -2.5 : 0), x: cx, y: bot + shore + (px * 0.55) / k },
          { side: 'right', score: counts.right + sidePen + (prev === 'right' ? -2.5 : 0), x: right + shore + w / 2, y: cy },
          { side: 'left', score: counts.left + sidePen + (prev === 'left' ? -2.5 : 0), x: left - shore - w / 2, y: cy },
        ];
        sides.sort((a, b) => a.score - b.score);
        said[i].side = sides[0].side;
        x = sides[0].x;
        y = sides[0].y;
      }
      all[i] = { px, x, w, y, shore, side: said[i].side || 'top', left, right, topMin, botMax, edge, botEdge, named, half, shown: !!l.name && (named || px > 11) };
    }
    return all;
  }
  return {
    boxes, landTexts, landInfo, titleBoxes, lay,
    update(next) { rebuild(next, true); },
    shownTitles: () => shown,
    shownLands: () => landShown,
    dress(d) {
      look = d; sprites.clear(); clearLandCaches();
      inks = { paper: hex(d.ground), halo: hex(d.ground) + 'e0', ink: hex(d.ink), title: hex(mix(d.ink, d.ground, 0.12)), soft: hex(d.soft) };
    },
    size(W, H, D) {
      w = W; h = H; dpr = D; unit = Math.max(1, Math.min(1.35, H / 950));
      canvas.width = Math.round(W * D); canvas.height = Math.round(H * D);
      tw = Math.ceil(W / CELL) + 1; th = Math.ceil(H / CELL) + 1; taken = new Uint8Array(tw * th);
      ntw = Math.ceil(W / NCELL) + 1; nth = Math.ceil(H / NCELL) + 1;
      noteGridTop = new Uint16Array(ntw * nth); noteGridLand = new Uint16Array(ntw * nth);
      bookGrid = new Uint8Array(ntw * nth);
      bookCellHead = new Int32Array(ntw * nth);
      etw = Math.ceil(W / ECELL) + 1; eth = Math.ceil(H / ECELL) + 1;
      edgeGrid = new Uint16Array(etw * eth); edgeGridSig = '';
      dtw = Math.ceil(W / DCELL) + 1; dth = Math.ceil(H / DCELL) + 1;
      dotHead = new Int32Array(dtw * dth);
      sprites.clear(); landSprites.clear(); landSpriteByLand.clear();
    },
    fontsCame() { sprites.clear(); clearLandCaches(); },
    /** How wide and high the name of a land is in the world, for the place it keeps free. */
    ofLand(l) { return [Math.min(l.em * landWide(l), 1.7 * l.inner), l.em]; },
    /** Returns true while something still comes or goes. */
    frame({ at, cam, near, lit, seen, dim, focus, hoverLand, dt, tint, n0, keep, close = [], right: end = w, notes = [], fading = [], reduced = false, posGen = null, zooming = false, hereLand = -1, wholeK = 0, straitBends = null, straitBendsGen = 0 }) {
      let moving = false;
      freshLimit = zooming ? 10 : 36;
      const freshLands = { count: 0, limit: zooming ? 6 : 16 };
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (fading.length) {
        pen.save();
        for (const f of fading) {
          const sx = (f.x - cam.x) * cam.k + w / 2, sy = (f.y - cam.y) * cam.k + h / 2;
          if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
          const a = Math.max(0, Math.min(1, f.t));
          const rad = Math.max(1, f.r * near * (0.35 + 0.65 * a));
          pen.globalAlpha = a * a * 0.85;
          pen.fillStyle = f.col || inks.soft;
          pen.beginPath();
          pen.arc(sx, sy, rad, 0, Math.PI * 2);
          pen.fill();
        }
        pen.restore();
      }
      taken.fill(0);
      fresh = 0;
      for (const [l, t, r, b] of keep) block(l, t, r, b);
      const laying = lay(at, cam.k, n0, posGen);
      const X = i => (at[2 * i] - cam.x) * cam.k + w / 2, Y = i => (at[2 * i + 1] - cam.y) * cam.k + h / 2;
      // The title you are looking at comes first: no other name lies in its way.
      const titlePx = i => Math.round((nodes[i].type === 'work' ? 14 : rank[i] > 6 ? 14 : 12.5) * unit * 2) / 2;
      // At the edge of the window a title moves inwards, so that none is cut off.
      const inside = (x, s) => Math.max(4 - s.pad, Math.min(end + s.pad - 4 - s.w, x - s.w / 2));
      if (focus >= 0) {
        const s = sprite(focus, true, titlePx(focus), true), top = Y(focus) + size[focus] * near + 1, left = inside(X(focus), s);
        block(left + 1, top + 2, left + s.w - 1, top + s.h - 4);
      }
      // ---------- plan agent marks first (block their words before lands/notes so nothing lies over anything)
      const plannedMarks = [];
      const islandBoxes = [];
      if (notes.length) {
        const agentInk = by => {
          const k = by === 'codex' ? 'codex' : by === 'antigravity' ? 'antigravity' : 'claude';
          const fallback = look.night
            ? { claude: '#ed9470', codex: '#78d4bd', antigravity: '#a3b5fa' }[k]
            : { claude: '#a8452b', codex: '#2e7061', antigravity: '#4757ad' }[k];
          try {
            const doc = window.parent !== window ? window.parent.document.documentElement : document.documentElement;
            const v = doc.ownerDocument.defaultView.getComputedStyle(doc).getPropertyValue(`--p-${k}`).trim();
            return v || fallback;
          } catch { return fallback; }
        };
        const pointsOf = item => {
          const pts = [];
          const pushLand = k => {
            if (k < 0 || k >= lands.length) return;
            const go = x => { for (const i of lands[x].own) pts.push([X(i), Y(i)]); for (const c of lands[x].kids) go(c); };
            go(k);
            if (!pts.length) pts.push([X(n0 + k), Y(n0 + k)]);
          };
          if (Array.isArray(item.nodes)) for (const i of item.nodes) pts.push([X(i), Y(i)]);
          else if (typeof item.node === 'number' && item.node >= 0) pts.push([X(item.node), Y(item.node)]);
          else if (typeof item.land === 'number' && item.land >= 0) pushLand(item.land);
          else if (Array.isArray(item.lands)) for (const k of item.lands) pushLand(k);
          return pts;
        };
        const organicHull = (pts, pad) => {
          if (pts.length === 1) {
            const [cx, cy] = pts[0], out = [];
            for (let a = 0; a < 12; a++) out.push([cx + Math.cos((a / 12) * Math.PI * 2) * pad, cy + Math.sin((a / 12) * Math.PI * 2) * pad]);
            return out;
          }
          if (pts.length === 2) {
            const [ax, ay] = pts[0], [bx, by] = pts[1], dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1;
            const ux = dx / d, uy = dy / d, nx = -uy, ny = ux, out = [];
            for (let a = 0; a < 6; a++) { const t = -Math.PI / 2 + (a / 5) * Math.PI; out.push([bx + (ux * Math.cos(t) + nx * Math.sin(t)) * pad, by + (uy * Math.cos(t) + ny * Math.sin(t)) * pad]); }
            for (let a = 0; a < 6; a++) { const t = Math.PI / 2 + (a / 5) * Math.PI; out.push([ax + (ux * Math.cos(t) + nx * Math.sin(t)) * pad, ay + (uy * Math.cos(t) + ny * Math.sin(t)) * pad]); }
            return out;
          }
          const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
          const lo = [], hi = [];
          for (const p of s) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
          for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
          lo.pop(); hi.pop();
          const hull = lo.concat(hi);
          if (hull.length < 3) return organicHull([s[0], s[s.length - 1]], pad);
          let cx = 0, cy = 0;
          for (const [x, y] of hull) { cx += x; cy += y; }
          cx /= hull.length; cy /= hull.length;
          return hull.map(([x, y]) => {
            const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1;
            return [x + (dx / d) * pad, y + (dy / d) * pad];
          });
        };
        const clampBox = (l, t, tw_, th_) => {
          const clean = l >= 6 && l + tw_ <= end - 6 && t >= 6 && t + th_ <= h - 6;
          const cl = Math.max(6, Math.min(Math.max(6, end - tw_ - 6), l));
          const ct = Math.max(6, Math.min(Math.max(6, h - th_ - 6), t));
          return { box: [cl, ct, cl + tw_, ct + th_], clean };
        };
        const pickFreeBox = cands => {
          for (const c of cands) if (c.clean && free(c.box[0], c.box[1], c.box[2], c.box[3])) return c;
          for (const c of cands) if (free(c.box[0], c.box[1], c.box[2], c.box[3])) return c;
          for (const c of cands) if (c.clean) return c;
          return cands[0];
        };
        for (const item of notes) {
          if (item.kind === 'island' && typeof item.land === 'number' && item.land >= 0) {
            const x = X(n0 + item.land), y = Y(n0 + item.land);
            const alpha = item.alpha != null ? item.alpha : 1;
            if (alpha < 0.02) continue;
            const px = Math.round(13 * unit);
            const label = cut(item.text || '', 22);
            pen.font = `500 ${px}px ${look.faces.note}`;
            const textHalf = Math.ceil(pen.measureText(label).width / 2) + 12;
            const rad = Math.max(24, Math.min(68, Math.max(18 + Math.sqrt(Math.max(1, item.count || 1)) * 4.5, textHalf)));
            if (x + rad < 0 || x - rad > end || y + rad < 0 || y - rad > h) continue;
            const box = [item.land, x - rad, y - rad, x + rad, y + rad];
            islandBoxes.push(box);
            block(box[1] - 3, box[2] - 3, box[3] + 3, box[4] + 3);
            plannedMarks.push({ kind: 'island', item, label, px, x, y, rad, alpha });
            continue;
          }
          const col = agentInk(item.by);
          const pts = pointsOf(item);
          if (!pts.length) continue;
          if (item.kind === 'ring' || item.kind === 'name') {
            const hull = organicHull(pts, item.kind === 'ring' ? 20 : 16);
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [hx, hy] of hull) { if (hx < minX) minX = hx; if (hx > maxX) maxX = hx; if (hy < minY) minY = hy; if (hy > maxY) maxY = hy; }
            const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
            let labelPlan = null;
            if (item.text) {
              const txt = cut(item.text, 60);
              const px = Math.round(13 * unit);
              pen.font = `600 ${px}px ${look.faces.note}`;
              const tw_ = Math.ceil(pen.measureText(txt).width) + 8, th_ = Math.ceil(px * 1.35) + 4;
              const cands = [
                clampBox(cx - tw_ / 2, minY - th_ - 5, tw_, th_), // above
                clampBox(cx - tw_ / 2, maxY + 5, tw_, th_),       // below
                clampBox(maxX + 7, cy - th_ / 2, tw_, th_),       // right
                clampBox(minX - tw_ - 7, cy - th_ / 2, tw_, th_), // left
              ];
              const chosen = pickFreeBox(cands);
              block(chosen.box[0], chosen.box[1], chosen.box[2], chosen.box[3]);
              labelPlan = { txt, px, box: chosen.box };
            }
            plannedMarks.push({ kind: item.kind, item, col, hull, labelPlan });
          } else if (item.kind === 'arrow') {
            const [tx, ty] = pts[0];
            const nr = typeof item.node === 'number' && item.node >= 0 ? size[item.node] * near : 8;
            const r = nr + 9;
            const txt = item.text ? cut(item.text, 90) : '';
            // Same size as a prominent note title so the arrow's words read immediately.
            const px = Math.round(14 * unit * 2) / 2;
            pen.font = `600 ${px}px ${look.faces.note}`;
            const tw_ = txt ? Math.ceil(pen.measureText(txt).width) + 14 : 0;
            const th_ = txt ? Math.ceil(px * 1.45) + 6 : 0;
            // Count visible nodes inside a candidate label box so arrow words land in open space away from dots & lines.
            const crowdOf = box => {
              let hits = 0;
              const pad = 10;
              for (let j = 0; j < n0; j++) {
                if (seen[j] < 0.3) continue;
                const nx = X(j), ny = Y(j);
                if (nx >= box[0] - pad && nx <= box[2] + pad && ny >= box[1] - pad && ny <= box[3] + pad) hits++;
              }
              return hits;
            };
            const makeCand = (dx, dy, reach) => {
              const d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
              const x1 = tx + ux * r, y1 = ty + uy * r;
              let x0 = x1 + ux * reach, y0 = y1 + uy * reach;
              let l = x0 + 6, t_ = y0 - th_ / 2;
              if (dx < -0.2) l = x0 - tw_ - 6;
              else if (Math.abs(dx) <= 0.2) { l = x0 - tw_ / 2; t_ = dy < 0 ? y0 - th_ - 5 : y0 + 5; }
              const { box, clean } = clampBox(l, t_, tw_, th_);
              if (!clean && txt) {
                x0 = Math.max(box[0], Math.min(box[2], x1));
                y0 = Math.max(box[1], Math.min(box[3], y1));
              }
              const isFree = !txt || free(box[0], box[1], box[2], box[3]);
              const crowd = txt ? crowdOf(box) : 0;
              const dist = Math.hypot((box[0] + box[2]) / 2 - tx, (box[1] + box[3]) / 2 - ty);
              return { tx, ty, nr, x0, y0, x1, y1, box, clean, isFree, crowd, dist };
            };
            const dirs = [[1, -0.65], [-1, -0.65], [0, -1], [0, 1], [1, 0.65], [-1, 0.65], [1, 0], [-1, 0]];
            const cands = [];
            for (const reach of [54, 86, 122]) for (const [dx, dy] of dirs) cands.push(makeCand(dx, dy, reach));
            cands.sort((a, b) =>
              (b.clean - a.clean) ||
              (b.isFree - a.isFree) ||
              (a.crowd - b.crowd) ||
              (a.dist - b.dist)
            );
            const chosen = cands[0];
            if (txt) block(chosen.box[0], chosen.box[1], chosen.box[2], chosen.box[3]);
            plannedMarks.push({ kind: 'arrow', item, col, txt, px, ...chosen });
          }
        }
        // Draw soft organic ring/gather territories underneath land & note titles so contours never cover words.
        const traceSpline = hull => {
          pen.beginPath();
          const m = hull.length;
          const startX = (hull[m - 1][0] + hull[0][0]) / 2, startY = (hull[m - 1][1] + hull[0][1]) / 2;
          pen.moveTo(startX, startY);
          for (let i = 0; i < m; i++) {
            const p = hull[i], q = hull[(i + 1) % m];
            pen.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
          }
          pen.closePath();
        };
        pen.save();
        pen.lineJoin = 'round';
        pen.lineCap = 'round';
        for (const pm of plannedMarks) {
          if (pm.kind !== 'ring' && pm.kind !== 'name') continue;
          traceSpline(pm.hull);
          pen.globalAlpha = look.night ? 0.08 : 0.065;
          pen.fillStyle = pm.col;
          pen.fill();
          // Draw the contour in the hand of the theme (`look.lay`).
          pen.strokeStyle = pm.col;
          if (look.lay === 5) { // cloth: running stitch
            pen.globalAlpha = 0.85; pen.lineWidth = 1.4; pen.setLineDash([5, 4]); pen.stroke(); pen.setLineDash([]);
          } else if (look.lay === 4 || look.lay === 2) { // light / paper: soft glow + fine shore
            pen.globalAlpha = 0.22; pen.lineWidth = 5; pen.stroke();
            pen.globalAlpha = 0.82; pen.lineWidth = 1.25; pen.stroke();
          } else { // chart / engraved / screen / stone: cartographic shore + faint echo
            pen.globalAlpha = 0.26; pen.lineWidth = 3.6; pen.stroke();
            pen.globalAlpha = 0.86; pen.lineWidth = pm.kind === 'ring' ? 1.45 : 1.15; pen.stroke();
          }
        }
        pen.restore();
      }
      // What it is tied to, when that is little, comes before the small lands, but not over the name of a large one.
      const firsts = new Set(), large = boxes.filter(b => b[4] - b[2] > SMALL * 1.2);
      for (const i of close.sort((a, b) => rank[b] - rank[a])) {
        const x = X(i), y = Y(i), s = i !== focus && seen[i] > 0.4 && x > 0 && x < end && y > 0 && y < h && sprite(i, false, titlePx(i), false);
        if (!s || firsts.has(i)) continue;
        const left = inside(x, s), top = y + size[i] * near + 1, right = left + s.w, foot = top + s.h;
        if (large.some(b => left < b[3] && right > b[1] && top < b[4] && foot > b[2]) || !free(left + 5, top + 3, right - 5, foot - 6)) continue;
        block(left + 1, top + 2, right - 1, foot - 4); firsts.add(i);
      }
      const wrapLandNameCut = (l, pxTry, maxPx) => {
        const m = landMetrics(l, pxTry < SMALL);
        const { words, wordW, space, ellip } = m;
        if (!words.length) return { lines: [''], wide: 0 };
        if (m.full * pxTry <= maxPx) return { lines: [l.name], wide: m.full * pxTry };
        const maxU = maxPx / pxTry;
        let line1 = '', w1 = 0, i = 0;
        while (i < words.length) {
          const nw = i ? w1 + space + wordW[i] : wordW[i];
          if (i && nw > maxU) break;
          line1 = i ? `${line1} ${words[i]}` : words[i];
          w1 = nw;
          i++;
        }
        if (i === 0) { line1 = words[0]; w1 = wordW[0]; i = 1; }
        if (w1 > maxU) {
          pen.font = landFont(l, pxTry);
          pen.letterSpacing = `${spaced(l) * pxTry}px`;
          let cut1 = line1;
          while (cut1.length > 4 && pen.measureText(cut1 + '…').width > maxPx) cut1 = cut1.slice(0, -1);
          const out1 = cut1.replace(/[\s,·:;—-]+$/, '') + '…';
          const outW = pen.measureText(out1).width;
          pen.letterSpacing = '0px';
          return { lines: [out1], wide: outW };
        }
        if (i >= words.length) return { lines: [line1], wide: w1 * pxTry };
        let full2W = 0;
        for (let j = i; j < words.length; j++) full2W += (j > i ? space : 0) + wordW[j];
        if (full2W <= maxU) return { lines: [line1, words.slice(i).join(' ')], wide: Math.max(w1, full2W) * pxTry };
        let line2 = '', w2 = 0;
        for (let j = i; j < words.length; j++) {
          const nw = line2 ? w2 + space + wordW[j] : wordW[j];
          if (nw + ellip > maxU) break;
          line2 = line2 ? `${line2} ${words[j]}` : words[j];
          w2 = nw;
        }
        if (line2) {
          const out2 = line2.replace(/[\s,·:;—-]+$/, '') + '…';
          return { lines: [line1, out2], wide: Math.max(w1, w2 + ellip) * pxTry };
        }
        pen.font = landFont(l, pxTry);
        pen.letterSpacing = `${spaced(l) * pxTry}px`;
        let tok = words[i];
        while (tok.length > 3 && pen.measureText(tok + '…').width > maxPx) tok = tok.slice(0, -1);
        const out2 = tok.replace(/[\s,·:;—-]+$/, '') + '…';
        const outW2 = pen.measureText(out2).width;
        pen.letterSpacing = '0px';
        return { lines: [line1, out2], wide: Math.max(w1 * pxTry, outW2) };
      };
      // ---------- the lands
      boxes.length = 0;
      landTexts.clear();
      landInfo.clear();
      titleBoxes.clear();
      const invK = 1 / Math.max(1e-5, cam.k);
      const visL = cam.x - (w / 2 + 40) * invK, visR = cam.x + (end - w / 2 + 40) * invK;
      const visT = cam.y - (h / 2 + 40) * invK, visB = cam.y + (h / 2 + 40) * invK;

      // Screen-space note occupancy grid (so no land name lies over another group's notes)
      // and exact screen bounding boxes of every visible node mark (so no title lies over another note, manuscript or book icon).
      noteGridTop.fill(0);
      noteGridLand.fill(0);
      if (dotNext.length < n0) dotNext = new Int32Array(n0);
      if (dotBox.length < n0 * 4) dotBox = new Float32Array(n0 * 4);
      dotHead.fill(-1);
      for (let i = 0; i < n0; i++) {
        dotBox[4 * i] = NaN;
        if (seen[i] < 0.35) continue;
        const wx = at[2 * i], wy = at[2 * i + 1];
        if (wx < visL || wx > visR || wy < visT || wy > visB) continue;
        const sx = (wx - cam.x) * cam.k + w / 2, sy = (wy - cam.y) * cam.k + h / 2;
        if (sx < -20 || sx > end + 20 || sy < -20 || sy > h + 20) continue;
        const tp = nodes[i].type;
        const br = Math.max(size[i] * near, 0.95) * (i === focus ? 1.22 : 1);
        const dhw = (tp === 'work' ? br * 0.74 : tp === 'manuscript' || tp === 'scene' ? br * 0.8 : br) + 3;
        const dhh = br + 3;
        dotBox[4 * i] = sx - dhw; dotBox[4 * i + 1] = sy - dhh; dotBox[4 * i + 2] = sx + dhw; dotBox[4 * i + 3] = sy + dhh;
        const dcx = Math.max(0, Math.min(dtw - 1, (sx / DCELL) | 0));
        const dcy = Math.max(0, Math.min(dth - 1, (sy / DCELL) | 0));
        const dIdx = dcy * dtw + dcx;
        dotNext[i] = dotHead[dIdx];
        dotHead[dIdx] = i;
        const nr = Math.max(size[i] * near, 2.2) + 3;
        const nl = landOf ? landOf[i] : -1;
        const tl = nl >= 0 ? topIdx[nl] : -1;
        const tVal = tl >= 0 ? tl + 1 : 0xFFFE;
        const lVal = nl >= 0 ? nl + 1 : 0xFFFE;
        const gx0 = Math.max(0, ((sx - nr) / NCELL) | 0), gx1 = Math.min(ntw - 1, ((sx + nr) / NCELL) | 0);
        const gy0 = Math.max(0, ((sy - nr) / NCELL) | 0), gy1 = Math.min(nth - 1, ((sy + nr) / NCELL) | 0);
        for (let gy = gy0; gy <= gy1; gy++) {
          const row = gy * ntw;
          for (let gx = gx0; gx <= gx1; gx++) {
            const idx = row + gx;
            const prevT = noteGridTop[idx];
            if (prevT === 0) noteGridTop[idx] = tVal;
            else if (prevT !== tVal) noteGridTop[idx] = 0xFFFF;
            const prevL = noteGridLand[idx];
            if (prevL === 0) noteGridLand[idx] = lVal;
            else if (prevL !== lVal) noteGridLand[idx] = 0xFFFF;
          }
        }
      }
      const hitsOtherDot = (l, t, r, b, selfIdx = -1) => {
        const gx0 = Math.max(0, ((l - 22) / DCELL) | 0), gx1 = Math.min(dtw - 1, ((r + 22) / DCELL) | 0);
        const gy0 = Math.max(0, ((t - 22) / DCELL) | 0), gy1 = Math.min(dth - 1, ((b + 22) / DCELL) | 0);
        let solid = 0, passage = 0;
        for (let gy = gy0; gy <= gy1; gy++) {
          const row = gy * dtw;
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let j = dotHead[row + gx]; j >= 0; j = dotNext[j]) {
              if (j === selfIdx) continue;
              const dl = dotBox[4 * j];
              if (l < dotBox[4 * j + 2] && r > dl && t < dotBox[4 * j + 3] && b > dotBox[4 * j + 1]) {
                if (nodes[j].type === 'passage') passage++;
                else solid++;
              }
            }
          }
        }
        return { solid, passage };
      };
      const bookMarks = [];
      bookGrid.fill(0);
      bookCellHead.fill(-1);
      const bookEntryMark = [];
      const bookEntryNext = [];
      for (let bi = 0; bi < bookIdx.length; bi++) {
        const i = bookIdx[bi];
        if (seen[i] < 0.35) continue;
        const wx = at[2 * i], wy = at[2 * i + 1];
        if (wx < visL || wx > visR || wy < visT || wy > visB) continue;
        const bx = (wx - cam.x) * cam.k + w / 2, by = (wy - cam.y) * cam.k + h / 2;
        const br = Math.max(size[i] * near, 0.95) * (i === focus ? 1.22 : 1);
        const hw = br * (nodes[i].type === 'work' ? 0.74 : 0.8) + 3.5, hh = br + 3.5;
        if (bx + hw < 0 || bx - hw > end || by + hh < 0 || by - hh > h) continue;
        const ml = bx - hw, mt = by - hh, mr = bx + hw, mb = by + hh;
        const mi = bookMarks.length;
        bookMarks.push([i, ml, mt, mr, mb]);
        const gx0 = Math.max(0, (ml / NCELL) | 0), gx1 = Math.min(ntw - 1, (mr / NCELL) | 0);
        const gy0 = Math.max(0, (mt / NCELL) | 0), gy1 = Math.min(nth - 1, (mb / NCELL) | 0);
        for (let gy = gy0; gy <= gy1; gy++) {
          const row = gy * ntw;
          for (let gx = gx0; gx <= gx1; gx++) {
            const cIdx = row + gx;
            bookGrid[cIdx] = 1;
            const eIdx = bookEntryMark.length;
            bookEntryMark.push(mi);
            bookEntryNext.push(bookCellHead[cIdx]);
            bookCellHead[cIdx] = eIdx;
          }
        }
      }
      const hitsBookMark = (l, t, r, b, selfIdx = -1) => {
        if (!bookMarks.length) return false;
        const gx0 = Math.max(0, (l / NCELL) | 0), gx1 = Math.min(ntw - 1, (r / NCELL) | 0);
        const gy0 = Math.max(0, (t / NCELL) | 0), gy1 = Math.min(nth - 1, (b / NCELL) | 0);
        for (let gy = gy0; gy <= gy1; gy++) {
          const row = gy * ntw;
          for (let gx = gx0; gx <= gx1; gx++) {
            const cIdx = row + gx;
            if (!bookGrid[cIdx]) continue;
            for (let eIdx = bookCellHead[cIdx]; eIdx >= 0; eIdx = bookEntryNext[eIdx]) {
              const m = bookMarks[bookEntryMark[eIdx]];
              if (m[0] === selfIdx) continue;
              if (l < m[3] && r > m[1] && t < m[4] && b > m[2]) return true;
            }
          }
        }
        return false;
      };
      // Cached screen-space edge density grid (10 px cells) so names choose their quietest side away from crossing lines.
      const eSig = `${posGen ?? -1}|${Math.round(cam.x * 2)}|${Math.round(cam.y * 2)}|${Math.round(cam.k * 200)}|${w}|${h}|${straitBendsGen}`;
      if (eSig !== edgeGridSig && !zooming) {
        edgeGridSig = eSig;
        edgeGrid.fill(0);
        const E = edges.length;
        const stride = E > 480 ? Math.max(1, Math.floor(E / 480)) : 1;
        for (let ei = 0; ei < E; ei += stride) {
          const e = edges[ei];
          if (e.source === e.target || seen[e.source] < 0.35 || seen[e.target] < 0.35) continue;
          const ax = (at[2 * e.source] - cam.x) * cam.k + w / 2, ay = (at[2 * e.source + 1] - cam.y) * cam.k + h / 2;
          const bx = (at[2 * e.target] - cam.x) * cam.k + w / 2, by = (at[2 * e.target + 1] - cam.y) * cam.k + h / 2;
          if (Math.max(ax, bx) < -60 || Math.min(ax, bx) > end + 60 || Math.max(ay, by) < -60 || Math.min(ay, by) > h + 60) continue;
          const ta = landOf ? topIdx[landOf[e.source]] ?? -1 : -1;
          const tb = landOf ? topIdx[landOf[e.target]] ?? -1 : -1;
          const far = ta >= 0 && tb >= 0 && ta !== tb;
          const guessed = e.kind === 'mentions' || e.kind === 'echoes' || e.kind === 'inferred' || e.kind === 'bridges';
          if (guessed && far && (!lands[ta]?.name || !lands[tb]?.name)) continue;
          const wt = guessed ? 1 : far ? 6 : 3;
          const spanPx = Math.hypot(bx - ax, by - ay);
          if (far) {
            const pairKey = ta < tb ? `${ta} ${tb}` : `${tb} ${ta}`;
            const rawBend = straitBends?.get(pairKey) ?? 0.10;
            const howX = ta < tb ? rawBend : -rawBend;
            const laX = (at[2 * (n0 + ta)] - cam.x) * cam.k + w / 2, laY = (at[2 * (n0 + ta) + 1] - cam.y) * cam.k + h / 2;
            const lbX = (at[2 * (n0 + tb)] - cam.x) * cam.k + w / 2, lbY = (at[2 * (n0 + tb) + 1] - cam.y) * cam.k + h / 2;
            const gx = lbX - laX, gy = lbY - laY, gl = Math.max(Math.hypot(gx, gy), 0.001);
            const sx = (laX + lbX) * 0.5 + (-gy / gl) * howX * Math.min(gl, 900) * 1.6;
            const sy = (laY + lbY) * 0.5 + (gx / gl) * howX * Math.min(gl, 900) * 1.6;
            const samples = Math.max(12, Math.min(56, Math.ceil(spanPx / 8)));
            for (let st = 1; st < samples; st++) {
              const t = st / samples, u = 1 - t;
              const spx = u * u * laX + 2 * u * t * sx + t * t * lbX;
              const spy = u * u * laY + 2 * u * t * sy + t * t * lbY;
              const wA = 1 - step(0, 0.42, t);
              const wB = step(0.58, 1, t);
              const px = spx + (ax - laX) * wA + (bx - lbX) * wB;
              const py = spy + (ay - laY) * wA + (by - lbY) * wB;
              if (px < 0 || px >= end || py < 0 || py >= h) continue;
              if ((px - ax) * (px - ax) + (py - ay) * (py - ay) < 225 || (px - bx) * (px - bx) + (py - by) * (py - by) < 225) continue;
              const gxi = (px / ECELL) | 0, gyi = (py / ECELL) | 0;
              const idx = gyi * etw + gxi;
              if (edgeGrid[idx] < 60000) edgeGrid[idx] += wt;
            }
          } else {
            const dx = bx - ax, dy = by - ay, len = Math.max(spanPx, 0.001);
            const bend = 0.035 * (ei % 2 ? 1 : -1) * Math.min(len, 900);
            const mx = (ax + bx) * 0.5 + (-dy / len) * bend * 2;
            const my = (ay + by) * 0.5 + (dx / len) * bend * 2;
            const samples = Math.max(8, Math.min(40, Math.ceil(spanPx / 8)));
            for (let st = 1; st < samples; st++) {
              const t = st / samples, u = 1 - t;
              const px = u * u * ax + 2 * u * t * mx + t * t * bx;
              const py = u * u * ay + 2 * u * t * my + t * t * by;
              if (px < 0 || px >= end || py < 0 || py >= h) continue;
              if ((px - ax) * (px - ax) + (py - ay) * (py - ay) < 225 || (px - bx) * (px - bx) + (py - by) * (py - by) < 225) continue;
              const gxi = (px / ECELL) | 0, gyi = (py / ECELL) | 0;
              const idx = gyi * etw + gxi;
              if (edgeGrid[idx] < 60000) edgeGrid[idx] += wt;
            }
          }
        }
      }
      const edgeScore = (l, t, r, b) => {
        const gx0 = Math.max(0, (l / ECELL) | 0), gx1 = Math.min(etw - 1, (r / ECELL) | 0);
        const gy0 = Math.max(0, (t / ECELL) | 0), gy1 = Math.min(eth - 1, (b / ECELL) | 0);
        let sum = 0;
        for (let gy = gy0; gy <= gy1; gy++) {
          const row = gy * etw;
          for (let gx = gx0; gx <= gx1; gx++) sum += edgeGrid[row + gx];
        }
        return sum;
      };
      const otherNotesScore = (k, l, t, r, b) => {
        const gx0 = Math.max(0, (l / NCELL) | 0), gx1 = Math.min(ntw - 1, (r / NCELL) | 0);
        const gy0 = Math.max(0, (t / NCELL) | 0), gy1 = Math.min(nth - 1, (b / NCELL) | 0);
        let hits = 0;
        if (lands[k].depth === 0) {
          const ownT = k + 1;
          for (let gy = gy0; gy <= gy1; gy++) {
            const row = gy * ntw;
            for (let gx = gx0; gx <= gx1; gx++) {
              const v = noteGridTop[row + gx];
              if (v !== 0 && v !== ownT) hits++;
            }
          }
        } else {
          for (let gy = gy0; gy <= gy1; gy++) {
            const row = gy * ntw;
            for (let gx = gx0; gx <= gx1; gx++) {
              const v = noteGridLand[row + gx];
              if (v === 0) continue;
              if (v === 0xFFFF || v === 0xFFFE || !isAncOf(k, v - 1)) hits++;
            }
          }
        }
        return hits;
      };

      // Identify the land you currently stand in (explicit breadcrumb land or zoomed viewport center).
      let standing = hereLand >= 0 && hereLand < lands.length && lands[hereLand]?.name ? hereLand : -1;
      if (standing < 0 && wholeK > 0 && cam.k > wholeK * 1.45) {
        const mx = end / 2, my = h / 2;
        let bestK = -1, bestDepth = -1, bestDist = Infinity;
        for (let k = 0; k < lands.length; k++) {
          const l = lands[k];
          if (!l.name || l.there < 0.2) continue;
          const g = laying[k];
          const ll = (g.left - cam.x) * cam.k + w / 2, lr = (g.right - cam.x) * cam.k + w / 2;
          const lt = (g.topMin - cam.y) * cam.k + h / 2, lb = (g.botMax - cam.y) * cam.k + h / 2;
          if (lr - ll < 140 || lb - lt < 100) continue;
          if (mx >= ll - 24 && mx <= lr + 24 && my >= lt - 24 && my <= lb + 24) {
            const d = Math.hypot((ll + lr) / 2 - mx, (lt + lb) / 2 - my);
            if (l.depth > bestDepth || (l.depth === bestDepth && d < bestDist)) {
              bestK = k; bestDepth = l.depth; bestDist = d;
            }
          }
        }
        standing = bestK;
      }

      // Place what you stand in (and its children) before neighbours so it is always largest and claims clear space first.
      const landOrder = [];
      if (standing >= 0) {
        const insideList = [], ancList = [], nbTopList = [], nbSubList = [];
        for (let k = 0; k < lands.length; k++) {
          if (!lands[k].name) continue;
          if (k === standing) landOrder.push(k);
          else if (isAncOf(standing, k)) insideList.push(k);
          else if (isAncOf(k, standing)) ancList.push(k);
          else if (lands[k].depth === 0 || lands[k].parent === lands[standing].parent) nbTopList.push(k);
          else nbSubList.push(k);
        }
        insideList.sort((a, b) => lands[a].depth - lands[b].depth || lands[b].all - lands[a].all);
        landOrder.push(...insideList, ...ancList, ...nbTopList, ...nbSubList);
      } else {
        for (let k = 0; k < lands.length; k++) if (lands[k].name) landOrder.push(k);
      }

      const winCap = Math.max(140, Math.min(end - 24, end * 0.42));
      const signpostCap = Math.max(20, Math.min(26, Math.round(22 * unit)));
      const subSignpostCap = Math.max(13, Math.min(16, Math.round(14 * unit)));
      let standingMaxPx = 0;

      // Screen-space contour rectangles for every land (including shut islands) so a land's name
      // never stands nearer to another land than to its own, nor floats detached in empty space.
      const islandRectByLand = new Map();
      for (let ii = 0; ii < islandBoxes.length; ii++) {
        const ib = islandBoxes[ii];
        islandRectByLand.set(ib[0], { l: ib[1], t: ib[2], r: ib[3], b: ib[4], w: Math.max(1, ib[3] - ib[1]), h: Math.max(1, ib[4] - ib[2]), shut: true });
      }
      const landBounds = new Array(lands.length);
      const activeBounds = [];
      const activeTopBounds = [];
      for (let j = 0; j < lands.length; j++) {
        const ib = islandRectByLand.get(j);
        let rb = null;
        if (ib) {
          rb = ib;
        } else if (lands[j].there >= 0.05) {
          const g = laying[j];
          const l = (g.left - cam.x) * cam.k + w / 2, r = (g.right - cam.x) * cam.k + w / 2;
          const t = (g.topMin - cam.y) * cam.k + h / 2, b = (g.botMax - cam.y) * cam.k + h / 2;
          rb = { l, t, r, b, w: Math.max(1, r - l), h: Math.max(1, b - t), shut: false };
        }
        if (rb) {
          landBounds[j] = rb;
          activeBounds.push(j);
          if (lands[j].depth === 0 || rb.shut) activeTopBounds.push(j);
        }
      }
      const ptToRectSq = (px, py, R) => {
        const dx = px < R.l ? R.l - px : px > R.r ? px - R.r : 0;
        const dy = py < R.t ? R.t - py : py > R.b ? py - R.b : 0;
        return dx * dx + dy * dy;
      };
      const rectToRectSq = (bl, bt, br, bb, R) => {
        const dx = br < R.l ? R.l - br : bl > R.r ? bl - R.r : 0;
        const dy = bb < R.t ? R.t - bb : bt > R.b ? bt - R.b : 0;
        return dx * dx + dy * dy;
      };
      const ownsSpot = (k, cx, cy, bl, bt, br, bb, maxEdgeGap, isNb, isEdgeSignpost = false) => {
        const ownR = landBounds[k];
        if (!ownR) return true;
        // Edge signposts for partially or wholly off-screen neighbours stand at the viewport edge pointing toward them;
        // do not reject them for their off-screen distance or for standing beside the viewport-filling land you are inside.
        if (isEdgeSignpost) {
          const checkList = lands[k].depth === 0 ? activeTopBounds : activeBounds;
          const kTin = landTin[k], kTout = landTout[k];
          for (let ai = 0; ai < checkList.length; ai++) {
            const j = checkList[ai];
            if (j === k || j === standing || isAncOf(standing, j)) continue;
            const jTin = landTin[j], jTout = landTout[j];
            if ((kTin <= jTin && jTout <= kTout) || (jTin <= kTin && kTout <= jTout)) continue;
            const otherR = landBounds[j];
            // Only guard against sitting directly on top of another visible neighbour's contour.
            if (rectToRectSq(bl, bt, br, bb, otherR) <= 4) return false;
          }
          return true;
        }
        const ownEdgeSq = rectToRectSq(bl, bt, br, bb, ownR);
        // Never float detached in empty space away from own land.
        if (ownEdgeSq > maxEdgeGap * maxEdgeGap) return false;
        const ownCenterSq = ptToRectSq(cx, cy, ownR);
        const maxCenterReach = isNb
          ? Math.max(96, Math.max(ownR.w, ownR.h) * 0.65 + 48)
          : Math.max(68, Math.max(ownR.w, ownR.h) * 0.52 + 30);
        if (ownCenterSq > maxCenterReach * maxCenterReach) return false;
        // Never drift diagonally off a corner of own land when not clamped for an off-screen neighbour.
        if (!isNb && (cx < ownR.l - 18 || cx > ownR.r + 18) && (cy < ownR.t - 18 || cy > ownR.b + 18)) return false;
        const ownCenterD = Math.sqrt(ownCenterSq);
        const ownEdgeD = Math.sqrt(ownEdgeSq);
        const cLim = ownCenterD + 4, cLimSq = cLim * cLim;
        const eLim = Math.max(2, ownEdgeD + 2), eLimSq = eLim * eLim;
        const checkList = lands[k].depth === 0 ? activeTopBounds : activeBounds;
        const kTin = landTin[k], kTout = landTout[k];
        for (let ai = 0; ai < checkList.length; ai++) {
          const j = checkList[ai];
          if (j === k) continue;
          if (isNb && (j === standing || isAncOf(standing, j))) continue;
          const jTin = landTin[j], jTout = landTout[j];
          if ((kTin <= jTin && jTout <= kTout) || (jTin <= kTin && kTout <= jTout)) continue;
          const otherR = landBounds[j];
          // Quick axis reject before squared distance computation
          const edx = br < otherR.l ? otherR.l - br : bl > otherR.r ? bl - otherR.r : 0;
          if (edx > eLim) {
            const cdx = cx < otherR.l ? otherR.l - cx : cx > otherR.r ? cx - otherR.r : 0;
            if (cdx > cLim) continue;
          }
          const edy = bb < otherR.t ? otherR.t - bb : bt > otherR.b ? bt - otherR.b : 0;
          if (edx * edx + edy * edy <= eLimSq) return false;
          if (ptToRectSq(cx, cy, otherR) <= cLimSq) return false;
        }
        return true;
      };

      for (let oi = 0; oi < landOrder.length; oi++) {
        const k = landOrder[oi];
        const l = lands[k];
        // The largest lands always say who they are; those in them as soon as they are large enough to be looked for.
        const { px: size_, named, half, x: wx, y: wy, shore: worldShore, side: prefSide, left: wl, right: wr, topMin: wt, botMax: wb } = laying[k], s = said[k], ax = wx - at[2 * (n0 + k)], ay = wy - at[2 * (n0 + k) + 1], ease_ = Number.isNaN(s.dx) ? 1 : 1 - Math.exp(-dt / 0.12);
        if (Number.isNaN(s.dx)) (s.dx = ax), (s.dy = ay);
        s.dx += (ax - s.dx) * ease_; s.dy += (ay - s.dy) * ease_;
        const stillDrifting = (Math.abs(ax - s.dx) + Math.abs(ay - s.dy)) * cam.k > 0.35;
        if (!stillDrifting) { s.dx = ax; s.dy = ay; }
        let x = X(n0 + k) + s.dx * cam.k, y = Y(n0 + k) + s.dy * cam.k;
        const small = l.depth ? 10.5 : 9; // smaller than this nobody reads it
        let goal = l.there * (named ? 1 : step(small, small + 3.5, size_)) * (1 - step(Math.max(w, h) * 0.62, Math.max(w, h) * 1.05, half));
        if (l.depth === 0) goal = l.there * (1 - step(Math.max(w, h) * 0.75, Math.max(w, h) * 1.3, half));
        if (firstFrame) landShown[k] = reduced ? goal : goal > 0.02 ? Math.max(landShown[k], goal * 0.9) : 0;
        else landShown[k] = reduced ? goal : ease(landShown[k], goal, dt, 0.045);

        // Skip layout & measurement completely for faded-out or far off-screen lands.
        if (goal < 0.02 && landShown[k] < 0.02) continue;
        const landL = (wl - cam.x) * cam.k + w / 2, landR = (wr - cam.x) * cam.k + w / 2;
        const landT = (wt - cam.y) * cam.k + h / 2, landB = (wb - cam.y) * cam.k + h / 2;
        const landVisible = landR > 0 && landL < end && landB > 0 && landT < h;
        if (!landVisible && (x + winCap < -24 || x - winCap > end + 24 || y + 120 < -24 || y - 120 > h + 24)) continue;

        const isHere = standing >= 0 && k === standing;
        const isInside = standing >= 0 && isAncOf(standing, k);
        const isAnc = standing >= 0 && !isHere && isAncOf(k, standing);
        const isNeighbour = standing >= 0 && !isInside && !isAnc;
        const isNeighbourSub = isNeighbour && l.depth > 0 && l.parent !== lands[standing].parent;

        // Neighbours' sub-folders that barely peek into the edge stay silent so only calm signposts appear.
        if (isNeighbourSub) {
          const fullW = Math.max(1, landR - landL), fullH = Math.max(1, landB - landT);
          const visW = Math.max(0, Math.min(end, landR) - Math.max(0, landL));
          const visH = Math.max(0, Math.min(h, landB) - Math.max(0, landT));
          if (visW / fullW < 0.35 || visH / fullH < 0.35) {
            landShown[k] = Math.min(landShown[k], 0.02);
            continue;
          }
        }

        let effectiveSize = size_;
        let localCap = winCap;
        if (isHere) {
          effectiveSize = Math.min(size_, Math.round(58 * unit));
        } else if (isInside) {
          const childCap = l.parent === standing
            ? (standingMaxPx > 0 ? Math.min(Math.round(32 * unit), Math.max(20, standingMaxPx - 6)) : Math.round(34 * unit))
            : Math.round(22 * unit);
          effectiveSize = Math.min(size_, childCap);
          localCap = Math.min(winCap, Math.max(140, end * 0.28));
        } else if (isAnc) {
          effectiveSize = Math.min(size_, Math.round(24 * unit));
          localCap = Math.min(winCap, Math.max(140, end * 0.24));
        } else if (isNeighbourSub) {
          const cap = standingMaxPx > 0 ? Math.min(subSignpostCap, Math.max(12, standingMaxPx - 8)) : subSignpostCap;
          effectiveSize = Math.min(size_, cap);
          localCap = Math.min(winCap, Math.max(120, Math.min(165 * unit, end * 0.16)));
        } else if (isNeighbour) {
          const cap = standingMaxPx > 0 ? Math.min(signpostCap, Math.max(18, standingMaxPx - 4)) : signpostCap;
          effectiveSize = Math.min(size_, cap);
          localCap = Math.min(winCap, Math.max(240 * unit, end * 0.26));
        }

        const visLandL = Math.max(6, landL), visLandR = Math.min(end - 6, landR);
        const visLandT = Math.max(6, landT), visLandB = Math.min(h - 6, landB);
        const visCx = visLandL <= visLandR ? (visLandL + visLandR) / 2 : Math.max(6, Math.min(end - 6, x));
        const visCy = visLandT <= visLandB ? (visLandT + visLandB) / 2 : Math.max(6, Math.min(h - 6, y));
        const landCx = (landL + landR) / 2, landCy = (landT + landB) / 2;
        const shoreScreen = Math.max(8, Math.min(26, (worldShore || (l.depth ? 10 : 24)) * cam.k));
        const maxEdgeGap = l.depth ? 18 : Math.max(24, shoreScreen + 14);
        const groupWide = Math.min(localCap, Math.max(isNeighbour ? 120 : 160, isNeighbour ? Math.max(0, visLandR - visLandL) : landR - landL));
        const minPx = Math.max(10.5, (l.depth ? 10.5 : 12) * unit);

        const makeBox = (pxTry, lns, wd) => {
          const stepY = pxTry * 1.15;
          return { px: pxTry, lines: lns, wide: wd, high: pxTry + (lns.length - 1) * stepY, lineStep: stepY };
        };
        const isEdgeSignpost = isNeighbour && (!landVisible || landL < 0 || landR > end || landT < 0 || landB > h);
        const tryPlace = (m, strictNotes) => {
          if (m.wide > end - 12) return null;
          const inBounds = (cx, cy) => cx - m.wide / 2 >= 4 && cx + m.wide / 2 <= end - 4 && cy - m.high * 0.55 >= 4 && cy + m.high * 0.55 <= h - 4;
          const cands = [];
          const padY = l.depth ? 8 : Math.max(10, Math.min(18, shoreScreen * 0.7));
          const padX = l.depth ? 8 : Math.max(10, Math.min(18, shoreScreen * 0.7));
          const clampX = v => Math.max(6 + m.wide / 2, Math.min(end - 6 - m.wide / 2, v));
          const clampY = v => Math.max(6 + m.high / 2, Math.min(h - 6 - m.high / 2, v));
          if (isNeighbour) {
            // Keep neighbour signposts anchored cleanly at their own visible edge or facing wall, never pulled across the viewport.
            const edgeX = clampX(landVisible ? visCx : landCx);
            const edgeY = clampY(landVisible ? visCy : landCy);
            if (Math.abs(x - visCx) <= Math.max(80, Math.max(0, visLandR - visLandL) * 0.5 + m.wide * 0.5)
                && Math.abs(y - visCy) <= Math.max(80, Math.max(0, visLandB - visLandT) * 0.5 + m.high * 0.5)) {
              cands.push([clampX(x), clampY(y)]);
            }
            if (landL >= end) cands.push([end - 6 - m.wide / 2 - 4, edgeY]);
            if (landR <= 0) cands.push([6 + m.wide / 2 + 4, edgeY]);
            if (landT >= h) cands.push([edgeX, h - 6 - m.high / 2 - 4]);
            if (landB <= 0) cands.push([edgeX, 6 + m.high / 2 + 4]);
            if (landT > 6 + m.high + padY && landT < h) cands.push([edgeX, landT - padY - m.high / 2]);
            if (landB < h - 6 - m.high - padY && landB > 0) cands.push([edgeX, landB + padY + m.high / 2]);
            if (visCx < end / 2) {
              if (landL < 60) cands.push([6 + m.wide / 2 + 4, edgeY]);
              if (landR < end - m.wide - 14 && landR > 0) cands.push([landR + padX + m.wide / 2, edgeY]);
            } else {
              if (landR > end - 60) cands.push([end - 6 - m.wide / 2 - 4, edgeY]);
              if (landL > m.wide + 14 && landL < end) cands.push([landL - padX - m.wide / 2, edgeY]);
            }
            cands.push([edgeX, edgeY]);
          } else {
            // Anchor every side directly to this land's own contour using this candidate's actual width/height.
            const topCand = [clampX(landVisible ? visCx : landCx), landT - padY - m.high / 2];
            const botCand = [clampX(landVisible ? visCx : landCx), landB + padY + m.high / 2];
            const rightCand = [landR + padX + m.wide / 2, clampY(landVisible ? visCy : landCy)];
            const leftCand = [landL - padX - m.wide / 2, clampY(landVisible ? visCy : landCy)];
            const bySide = { top: topCand, bottom: botCand, right: rightCand, left: leftCand };
            const sideOrder = [prefSide || 'top', 'top', 'bottom', 'right', 'left'];
            const seenSide = new Set();
            for (const sd of sideOrder) {
              if (seenSide.has(sd) || !bySide[sd]) continue;
              seenSide.add(sd);
              cands.push(bySide[sd]);
            }
            // When zoomed into this folder and its top contour is near/above the viewport edge, keep its title near the top edge rather than dropping onto subfolders.
            if (isHere && landT - padY - m.high / 2 < 4) {
              cands.push([clampX(visCx), clampY(landT - padY - m.high / 2)]);
            }
            // Also try left/right-aligned along top & bottom edges (still hugging own land) if centered is blocked.
            const topEdgeY = landT - padY - m.high / 2;
            const botEdgeY = landB + padY + m.high / 2;
            if (landR - landL > 20) {
              cands.push([clampX(landL + m.wide / 2), topEdgeY]);
              cands.push([clampX(landR - m.wide / 2), topEdgeY]);
              cands.push([clampX(landL + m.wide / 2), botEdgeY]);
              cands.push([clampX(landR - m.wide / 2), botEdgeY]);
            }
            if (landB - landT > 40) {
              cands.push([landR + padX + m.wide / 2, clampY(landT + m.high / 2)]);
              cands.push([landR + padX + m.wide / 2, clampY(landB - m.high / 2)]);
              cands.push([landL - padX - m.wide / 2, clampY(landT + m.high / 2)]);
              cands.push([landL - padX - m.wide / 2, clampY(landB - m.high / 2)]);
            }
            if (landVisible) cands.push([clampX(visCx), clampY(visCy)]);
          }
          let bestClear = null, bestClearScore = Infinity;
          let bestFallback = null, bestScore = Infinity;
          for (let ci = 0; ci < cands.length; ci++) {
            const [cx, cy] = cands[ci];
            const bl = cx - m.wide / 2, bt = cy - m.high * 0.45, br = cx + m.wide / 2, bb = cy + m.high * 0.45;
            if (!inBounds(cx, cy) || !free(bl, bt, br, bb)) continue;
            if (!ownsSpot(k, cx, cy, bl, bt, br, bb, maxEdgeGap, isNeighbour, isEdgeSignpost)) continue;
            const bm = hitsBookMark(bl, bt, br, bb);
            const ns = otherNotesScore(k, bl, bt, br, bb);
            const es = edgeScore(bl, bt, br, bb);
            if (!bm && ns === 0) {
              const sc = es * 15 + ci * 0.4;
              if (sc < bestClearScore) { bestClearScore = sc; bestClear = { x: cx, y: cy, ...m }; }
              if (es === 0 && ci === 0) return bestClear;
            } else if (!strictNotes) {
              const sc = ns * 4 + (bm ? 100 : 0) + es * 3 + ci * 0.2;
              if (sc < bestScore) { bestScore = sc; bestFallback = { x: cx, y: cy, ...m }; }
            }
          }
          if (bestClear) return bestClear;
          return strictNotes ? null : bestFallback;
        };

        // Strict placement order:
        // 1. Natural size: try all sides on 1 line, then 2 lines, then 3 lines.
        // 2. Smaller sizes down to minPx: at each size try 1 line, then 2 lines, then 3 lines across all sides.
        // 3. Only for names longer than ~30 characters that still could not wrap whole, allow a clean ellipsis cut.
        // 4. Otherwise leave the name out until you come nearer (never place it nearer to another land).
        const tryWholeAt = (pxTry, maxW, strictNotes) => {
          const m = landMetrics(l, pxTry < SMALL);
          const singleW = m.full * pxTry;
          if (singleW <= maxW) {
            const p1 = tryPlace(makeBox(pxTry, [l.name], singleW), strictNotes);
            if (p1) return p1;
          }
          if (m.splits.length) {
            for (let si = 0; si < Math.min(2, m.splits.length); si++) {
              const sp = m.splits[si];
              if (sp.mx * pxTry <= maxW) {
                const p2 = tryPlace(makeBox(pxTry, sp.lines, sp.mx * pxTry), strictNotes);
                if (p2) return p2;
              }
            }
          }
          if (m.splits3.length) {
            for (let si = 0; si < Math.min(2, m.splits3.length); si++) {
              const sp = m.splits3[si];
              if (sp.mx * pxTry <= maxW) {
                const p3 = tryPlace(makeBox(pxTry, sp.lines, sp.mx * pxTry), strictNotes);
                if (p3) return p3;
              }
            }
          }
          return null;
        };

        const sizes = [];
        const topPx = Math.max(minPx, effectiveSize);
        for (let p = topPx; p >= minPx - 0.1; p *= 0.84) {
          sizes.push(Math.max(minPx, p));
          if (p <= minPx + 0.4) break;
        }
        const searchLayout = (strictNotes) => {
          // 1. At natural size: first try all sides on 1 line, then 2 lines, then 3 lines.
          let res = tryWholeAt(topPx, localCap, strictNotes);
          if (res) return res;
          // 2. Step down to smaller sizes (trying 1, 2, then 3 lines across all sides at each size).
          for (let si = 1; si < sizes.length; si++) {
            res = tryWholeAt(sizes[si], localCap, strictNotes);
            if (res) return res;
          }
          // 3. Only if > 30 chars (e.g. unbreakable single token or very long heading) still could not fit whole:
          if (l.name.length > 30) {
            for (let si = sizes.length - 1; si >= 0; si--) {
              const p = sizes[si];
              const cutRes = wrapLandNameCut(l, p, Math.min(localCap, Math.max(groupWide, 180)));
              res = tryPlace(makeBox(p, cutRes.lines, cutRes.wide), strictNotes);
              if (res) return res;
            }
          }
          // 4. Leave out until you come nearer.
          return null;
        };
        // First pass always requires zero overlap with other groups' notes and book marks.
        // Neighbours never fall back onto another group's notes; current/whole-view lands only fall back with minimal overlap.
        let chosenLayout = searchLayout(true);
        if (!chosenLayout && !isNeighbour) chosenLayout = searchLayout(false);
        if (!chosenLayout) {
          landShown[k] = Math.min(landShown[k], 0.02);
          continue;
        }
        const { px: usePx, lines, wide, high, lineStep } = chosenLayout;
        x = chosenLayout.x; y = chosenLayout.y;
        if (goal >= 0.02 && (stillDrifting || Math.abs(landShown[k] - goal) > 1e-3)) moving = true;
        if (landShown[k] < 0.02) continue;
        if (isInside && usePx > standingMaxPx) standingMaxPx = usePx;
        const on = hoverLand === k;
        const col = on ? inks.ink : tint[k];
        const quietMul = isNeighbourSub ? 0.52 : isNeighbour ? 0.62 : isAnc ? 0.65 : 1;
        const finalAlpha = landShown[k] * (on ? 1 : (l.depth ? 0.86 : 0.95) * quietMul * (1 - 0.45 * dim * (l.lit ? 0 : 1)));
        pen.globalAlpha = finalAlpha;
        const { sp, stale } = renderLandSprite(k, l, lines, wide, high, lineStep, usePx, on, col, zooming, freshLands);
        if (stale && !zooming) moving = true;
        const sc = stale ? usePx / sp.px : 1;
        const dw = sp.w * sc, dh = sp.h * sc;
        pen.drawImage(sp.c, x - dw / 2, y - dh / 2, dw, dh);
        const box = [k, x - wide / 2 - 4, y - high * 0.6, x + wide / 2 + 4, y + high * 0.6];
        boxes.push(box); block(box[1], box[2], box[3], box[4]);
        const joinedText = lines.join('\n');
        landTexts.set(k, joinedText);
        landInfo.set(k, { px: usePx, x, y, wide, high, alpha: finalAlpha, neighbour: isNeighbour, subNeighbour: isNeighbourSub, text: joinedText });
      }
      // ---------- the notes
      let laid = 0;
      wantStamp = (wantStamp + 1) & 255;
      if (wantStamp === 0) { wantMark.fill(0); wantStamp = 1; }
      const nextActiveShown = [];
      const place = (i, full, strong, trySides = false) => {
        const wx = at[2 * i], wy = at[2 * i + 1];
        if (wx < visL || wx > visR || wy < visT || wy > visB) return false;
        const x = (wx - cam.x) * cam.k + w / 2, y = (wy - cam.y) * cam.k + h / 2;
        const px = titlePx(i), s = sprite(i, full, px, strong), r = size[i] * near;
        if (!s) return (moving = true), false;
        const isBook = nodes[i].type === 'work';
        const isMs = nodes[i].type === 'manuscript' || nodes[i].type === 'scene';
        let left = inside(x, s), top = y + r + (isBook ? 4 : 1);
        if (isBook || isMs || trySides || !zooming) {
          // Pick the quietest mark-free, line-free side around the node so connections and neighbouring marks never cross letters.
          const gapY = isBook || isMs ? 4 : 2;
          const gapX = isBook ? r * 0.74 + 5 : isMs ? r * 0.8 + 5 : r + 4;
          const sh = s.h - 4;
          const cands = [
            [inside(x, s), y + r + gapY, 0],
            [x + gapX - 2, y - sh / 2, 0.3],
            [x - gapX - (s.w - 2), y - sh / 2, 0.5],
            [inside(x, s), y - r - gapY - sh, 0.7],
            [x + gapX - 2, y + r * 0.55, 6],
            [x - gapX - (s.w - 2), y + r * 0.55, 6.2],
            [x + gapX - 2, y - r * 0.55 - sh, 6.4],
            [x - gapX - (s.w - 2), y - r * 0.55 - sh, 6.6],
          ];
          let picked = null, bestSc = Infinity;
          let strongFallback = null, strongBest = Infinity;
          for (let ci = 0; ci < cands.length; ci++) {
            const [cl, ct, sidePen] = cands[ci];
            const bl = cl + 2, bt = ct, br = cl + s.w - 2, bb = ct + sh;
            if (bl < 4 || br > end - 4 || bt < 4 || bb > h - 4) continue;
            const dh = hitsOtherDot(bl, bt, br, bb, i);
            const es = edgeScore(bl, bt, br, bb);
            if (strong) {
              const sc = dh.solid * 500 + es * 25 + dh.passage * 4 + sidePen;
              if (sc < strongBest) { strongBest = sc; strongFallback = [cl, ct]; }
            }
            if (dh.solid > 0 || hitsBookMark(bl, bt, br, bb, i)) continue;
            if (!strong && !firsts.has(i) && !free(cl + 5, ct + 3, cl + s.w - 5, ct + s.h - 6)) continue;
            const sc = es * 25 + dh.passage * 4 + sidePen;
            if (sc < bestSc) { bestSc = sc; picked = [cl, ct]; }
            if (sc <= 0.1) break;
          }
          if (!picked && strong) picked = strongFallback || [cands[0][0], cands[0][1]];
          if (!picked) return false;
          left = picked[0]; top = picked[1];
        } else {
          if (!strong && (hitsOtherDot(left + 2, top, left + s.w - 2, top + s.h - 4, i).solid > 0 || hitsBookMark(left + 2, top, left + s.w - 2, top + s.h - 4, i))) return false;
          if (!strong && !firsts.has(i) && !free(left + 5, top + 3, left + s.w - 5, top + s.h - 6)) return false;
        }
        block(left + 1, top + 2, left + s.w - 1, top + s.h - 4);
        titleBoxes.set(i, [left + 2, top, left + s.w - 2, top + s.h - 4]);
        wantMark[i] = wantStamp;
        nextActiveShown.push(i);
        if (shown[i] < 1) {
          shown[i] = reduced ? 1 : firstFrame ? Math.max(shown[i], 0.78) : ease(shown[i], 1, dt, 0.06);
          moving ||= shown[i] < 1;
        }
        pen.globalAlpha = shown[i] * (strong ? 1 : 1 - 0.86 * dim * (1 - lit[i])) * seen[i];
        pen.drawImage(s.c, left, top - s.pad * 0.4, s.w, s.h);
        laid++;
        return true;
      };
      if (focus >= 0) place(focus, true, true);
      for (const i of firsts) if (wantMark[i] !== wantStamp) place(i, false, false);
      // At rest, the biggest tied note on the map (and any peer standout hubs) always keeps its name readable where room allows.
      if (dim <= 0.05 && noteOrder.length) {
        let topNote = -1;
        for (let oi = 0; oi < noteOrder.length; oi++) {
          const i = noteOrder[oi];
          if (seen[i] >= 0.4 && rank[i] > 0) { topNote = i; break; }
        }
        if (topNote >= 0) {
          if (wantMark[topNote] !== wantStamp) place(topNote, false, false, true);
          const bar = Math.max(4, rank[topNote] * 0.72);
          let extra = 0;
          for (let oi = 0; oi < noteOrder.length && extra < 2; oi++) {
            const i = noteOrder[oi];
            if (i === topNote) continue;
            if (rank[i] < bar) break;
            if (wantMark[i] !== wantStamp && seen[i] >= 0.4 && place(i, false, false, true)) extra++;
          }
        }
      }
      const gate = 2.15 / Math.max(0.05, cam.k * 0.62 + cam.k ** 0.5 * 0.38);
      const useFullTitle = !zooming && cam.k > 5;
      // those that stand out first, then those that were there a moment ago, then the weightiest
      if (dim > 0.05) for (let oi = 0; oi < order.length; oi++) { const i = order[oi]; if (laid > 60) break; if (i !== focus && lit[i] > 0.5 && seen[i] > 0.4) place(i, false, false); }
      for (let pass = 0; pass < 2 && laid < MOST; pass++)
        for (let oi = 0; oi < order.length; oi++) {
          if (laid >= MOST) break;
          const i = order[oi];
          if (wantMark[i] === wantStamp || seen[i] < 0.4 || 1 + rank[i] * 0.34 < gate || (pass === 0) !== shown[i] > 0.3) continue;
          place(i, useFullTitle, false);
        }
      for (let ai = 0; ai < activeShown.length; ai++) {
        const i = activeShown[ai];
        if (wantMark[i] !== wantStamp) shown[i] = 0;
      }
      activeShown = nextActiveShown;
      // ---------- draw pre-planned agent labels, arrows, and shut islands into their reserved boxes
      if (plannedMarks.length) {
        for (const ib of islandBoxes) boxes.push(ib);
        pen.save();
        pen.lineJoin = 'round';
        pen.lineCap = 'round';
        for (const pm of plannedMarks) {
          if (pm.kind === 'island') {
            const { item, label, px, x, y, rad, alpha } = pm;
            const col = item.color || tint[item.land] || inks.ink;
            pen.globalAlpha = 0.94 * alpha;
            pen.beginPath(); pen.arc(x, y, rad, 0, Math.PI * 2);
            pen.fillStyle = hex(look.ground); pen.fill();
            pen.globalAlpha = 0.16 * alpha; pen.fillStyle = col; pen.fill();
            pen.globalAlpha = 0.9 * alpha; pen.strokeStyle = col; pen.lineWidth = 1.6; pen.stroke();
            pen.textAlign = 'center'; pen.textBaseline = 'middle';
            pen.font = `500 ${px}px ${look.faces.note}`;
            pen.fillStyle = hoverLand === item.land ? inks.ink : col;
            pen.fillText(label, x, y - 5);
            pen.font = `500 ${Math.round(10.5 * unit)}px ${look.faces.note}`;
            pen.fillStyle = inks.soft;
            pen.fillText(String(item.count || 0), x, y + 10);
          } else if ((pm.kind === 'ring' || pm.kind === 'name') && pm.labelPlan) {
            const { txt, px, box } = pm.labelPlan;
            const lx = (box[0] + box[2]) / 2, ly = (box[1] + box[3]) / 2;
            pen.globalAlpha = 0.96;
            pen.font = `600 ${px}px ${look.faces.note}`;
            pen.textAlign = 'center'; pen.textBaseline = 'middle';
            pen.strokeStyle = inks.halo; pen.lineWidth = 4;
            pen.strokeText(txt, lx, ly);
            pen.fillStyle = pm.col;
            pen.fillText(txt, lx, ly);
          } else if (pm.kind === 'arrow') {
            const { col, txt, px, tx, ty, nr, x0, y0, x1, y1, box } = pm;
            const ang = Math.atan2(y1 - y0, x1 - x0);
            const hl = 11.5, ha = 0.42;
            // Clear paper casing under the ring, shaft, and arrowhead so the arrow is the clearest line on the map.
            pen.globalAlpha = 0.92;
            pen.strokeStyle = inks.paper;
            pen.lineWidth = 6.5;
            pen.beginPath(); pen.arc(tx, ty, nr + 4.5, 0, Math.PI * 2); pen.stroke();
            pen.beginPath(); pen.moveTo(x0, y0); pen.lineTo(x1, y1); pen.stroke();
            // Agent-ink target ring, shaft, and arrowhead.
            pen.globalAlpha = 1;
            pen.strokeStyle = col; pen.fillStyle = col;
            pen.lineWidth = 2.1;
            pen.beginPath(); pen.arc(tx, ty, nr + 4.5, 0, Math.PI * 2); pen.stroke();
            pen.lineWidth = 2.6;
            pen.beginPath(); pen.moveTo(x0, y0); pen.lineTo(x1 - Math.cos(ang) * 4, y1 - Math.sin(ang) * 4); pen.stroke();
            pen.beginPath();
            pen.moveTo(x1, y1);
            pen.lineTo(x1 - Math.cos(ang - ha) * hl, y1 - Math.sin(ang - ha) * hl);
            pen.lineTo(x1 - Math.cos(ang + ha) * hl, y1 - Math.sin(ang + ha) * hl);
            pen.closePath(); pen.fill();
            if (txt) {
              const lx = (box[0] + box[2]) / 2, ly = (box[1] + box[3]) / 2;
              pen.font = `600 ${px}px ${look.faces.note}`;
              pen.textAlign = 'center'; pen.textBaseline = 'middle';
              pen.globalAlpha = 0.92;
              pen.fillStyle = inks.paper;
              pen.fillRect(box[0] + 1, box[1] + 1, box[2] - box[0] - 2, box[3] - box[1] - 2);
              pen.globalAlpha = 1;
              pen.strokeStyle = inks.paper; pen.lineWidth = 5;
              pen.strokeText(txt, lx, ly);
              pen.fillStyle = col;
              pen.fillText(txt, lx, ly);
            }
          }
        }
        pen.restore();
      }
      pen.globalAlpha = 1;
      firstFrame = false;
      return moving;
    },
  };
}
