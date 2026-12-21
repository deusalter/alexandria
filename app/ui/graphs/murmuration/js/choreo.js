// Choreography: the agents' hand on the sky. An agent never moves a bird; it gives the flocks a figure.
// Everything an agent does is a directive, { agent, verb, target, params, reason }, run by one executor
// (window.graph.direct(list)). The arrangement is pure presentation and always signed: captions say who
// placed a flock, figures are drawn as a notation track in the agent's colour, and the shore says when the
// flocks stand off her years. A landed bird always goes home: the record is never moved.

export const AGENTS = {
  'claude-code': { id: 'claude-code', short: 'Claude', cls: 'claude', col: '#8b3a17', night: '#f0b48e' },
  codex: { id: 'codex', short: 'Codex', cls: 'codex', col: '#0f5157', night: '#9fd6d6' },
  antigravity: { id: 'antigravity', short: 'Antigravity', cls: 'antigravity', col: '#5c2d66', night: '#dcb2e6' },
};
const AG_ALIAS = { claude: 'claude-code', 'claude-code': 'claude-code', codex: 'codex', antigravity: 'antigravity', ag: 'antigravity' };

// The vocabulary, grouped by the latitude it gives.
export const VERBS = [
  { verb: 'gather', kind: 'composition', does: 'Draws several flocks into one figure (one body, rank, arc or ring) around one of them; flocks in the way are parted.' },
  { verb: 'part', kind: 'composition', does: 'Moves flocks away from one flock by a factor, opening the sky around it.' },
  { verb: 'order', kind: 'composition', does: 'Lays every flock west to east by another measure (birds, agents’ share, tightness, restlessness, ties to a flock). The shore is relabelled and signed.' },
  { verb: 'promote', kind: 'composition', does: 'Brings a flock forward: a larger body, larger birds, as if nearer.' },
  { verb: 'fold', kind: 'composition', does: 'Folds flocks away: thinned, dimmed and smaller. Their records are untouched.' },
  { verb: 'land', kind: 'composition', does: 'Brings a flock down to its roosts, which always stand where the archive puts them.' },
  { verb: 'home', kind: 'composition', does: 'Returns flocks to their own place on the axes, undoing what was done to them.' },
  { verb: 'light', kind: 'appearance', does: 'Sets the sun’s depth below the hills: dusk, late dusk, the blue hour, night.' },
  { verb: 'weather', kind: 'appearance', does: 'Sets the stratus, the haze over the far shore and the wind on the water.' },
  { verb: 'gild', kind: 'appearance', does: 'Lets the last light catch a flock’s wings.' },
  { verb: 'weight', kind: 'appearance', does: 'Thickens or thins a flock’s followers (its mass, not its records).' },
  { verb: 'stream', kind: 'figures', does: 'Sends a strand of birds between two flocks, one bird per real relation; refused where too few relations exist.' },
  { verb: 'name', kind: 'figures', does: 'Draws a figure’s track round a group of flocks and names it, in the agent’s hand.' },
  { verb: 'note', kind: 'figures', does: 'Writes a short marginal note against a flock, signed.' },
  { verb: 'frame', kind: 'camera and time', does: 'Frames the camera on flocks (or the whole sky).' },
  { verb: 'tempo', kind: 'camera and time', does: 'Sets how fast the flocks’ figures unfold (0.25–2).' },
  { verb: 'hold', kind: 'camera and time', does: 'A rest in the sequence, in seconds.' },
  { verb: 'keep', kind: 'keeping', does: 'Keeps the arrangement so far as a named view the owner can return to.' },
  { verb: 'revert', kind: 'keeping', does: 'Returns the sky to how it stood before any agent touched it.' },
];
const VERBSET = new Set(VERBS.map((v) => v.verb));
const HOURS = { dusk: -2.2, 'late dusk': -3.2, afterglow: -3.1, frost: -1.7, 'blue hour': -4.5, squall: -4.4, night: -8.5, 'after sunset': -1.4, haar: -1.15, aurora: -7.6 };
export const MOODS = {
  dusk:      { top: [0.64, 0.66, 1.06], low: [1.32, 0.84, 0.66], warm: [1.74, 0.60, 0.28], glint: 0.76, lights: 0.22, mist: 0.08, aurora: 0.0, deep: [0.010, 0.014, 0.036], glintCol: [1.0, 0.78, 0.46] },
  afterglow: { top: [0.66, 0.46, 0.84], low: [1.46, 0.68, 0.46], warm: [1.84, 0.54, 0.24], glint: 0.96, lights: 0.34, mist: 0.12, aurora: 0.0, deep: [0.022, 0.012, 0.030], glintCol: [1.0, 0.66, 0.38] },
  frost:     { top: [0.64, 0.94, 1.34], low: [0.92, 1.08, 1.22], warm: [1.18, 0.98, 0.82], glint: 0.44, lights: 0.14, mist: 0.00, aurora: 0.0, deep: [0.010, 0.022, 0.044], glintCol: [0.96, 0.98, 1.00] },
  squall:    { top: [0.48, 0.60, 1.30], low: [1.18, 0.80, 1.08], warm: [1.62, 0.64, 0.50], glint: 0.98, lights: 0.78, mist: 0.10, aurora: 0.0, deep: [0.010, 0.014, 0.038], glintCol: [1.0, 0.74, 0.60] },
  night:     { top: [0.52, 0.62, 1.12], low: [0.64, 0.72, 1.04], warm: [1.16, 0.78, 0.46], glint: 0.22, lights: 1.00, mist: 0.06, aurora: 0.0, deep: [0.006, 0.009, 0.022], glintCol: [1.0, 0.78, 0.46] },
  haar:      { top: [0.90, 0.94, 0.98], low: [1.14, 1.10, 1.04], warm: [1.26, 1.16, 1.04], glint: 0.24, lights: 0.06, mist: 0.88, aurora: 0.0, deep: [0.100, 0.115, 0.130], glintCol: [0.96, 0.94, 0.90] },
  aurora:    { top: [0.32, 0.56, 0.92], low: [0.34, 0.72, 0.78], warm: [0.38, 1.05, 0.78], glint: 0.82, lights: 0.96, mist: 0.04, aurora: 1.0, deep: [0.006, 0.020, 0.028], glintCol: [1.0, 0.90, 0.66] },
};
const AG_GLYPH = { 'claude-code': 'C', codex: 'Cx', antigravity: 'Ag' };
const DEFAULT_OVER = { gather: 2.6, part: 2, order: 2.6, promote: 1.6, fold: 1.4, land: 2.6, home: 2, light: 2.4, weather: 2, gild: 1.2, weight: 1, stream: 1.2, name: 0.6, note: 0.6, frame: 2.2, tempo: 0.2, hold: 1, keep: 0, revert: 1.6 };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtN = (n) => Math.round(n).toLocaleString('en-GB');
const listAnd = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);

export function makeChoreo(ctx) {
  const { cl, C, W2, cst, pairs, WX, WX0, TEMPO, REDUCED } = ctx;
  const pairOf = new Map(pairs.map((p, k) => [Math.min(p.a, p.b) * 4096 + Math.max(p.a, p.b), k]));
  const W2of = (a, b) => W2[a * C + b];

  // ---------------------------------------------------------------------------------------------
  // The arrangement state: plain data, computed by folding directives over the untouched sky.
  const baseState = () => ({
    f: cl.map((k) => ({ x: k.hx, y: k.hy, scale: 1, mass: 1, dim: 1, gild: 0, land: 0, by: null, mark: null })),
    pairs: pairs.map((p) => (p.dflt ? 1 : 0)), pairBy: pairs.map(() => null),
    sky: { sun: null, cloud: WX0.cloud, haze: WX0.haze, wind: WX0.wind, mood: 'dusk', mist: null, aurora: null }, skyBy: null,
    tempo: 1, order: null, figures: [], notes: [],
  });
  const isLive = Boolean(typeof window !== 'undefined' && window.ALEXANDRIA && window.ALEXANDRIA.meta && window.ALEXANDRIA.meta.live);
  let state = baseState();
  const log = [];        // { d, text, refused, proposal }
  let cursor = 0;        // how many of the log are applied
  let untouched = false;
  let proposal = null;   // { agent, from, list, t }
  const kept = loadKept();

  // ---------------------------------------------------------------------------------------------
  // Resolving targets
  const byName = (s) => {
    if (s == null) return -1;
    if (typeof s === 'number') return s >= 0 && s < C ? s : -1;
    const f = String(s).toLowerCase().trim();
    let k = cl.find((q) => q.name.toLowerCase() === f || String(q.motif).toLowerCase() === f);
    if (!k) k = cl.find((q) => q.name.toLowerCase().startsWith(f));
    return k ? k.c : -1;
  };
  function flocksOf(t) {
    if (!t) return [];
    if (t === 'all' || t.all) return cl.map((k) => k.c);
    const arr = t.flocks || (t.flock != null ? [t.flock] : t.motif != null ? [t.motif] : []);
    return arr.map(byName).filter((c) => c >= 0);
  }
  const nm = (c) => (cl[c] ? cl[c].name : '');
  const ties = (c) => { const o = []; for (let d = 0; d < C; d++) if (d !== c && W2of(c, d) > 0) o.push([d, W2of(c, d)]); return o.sort((a, b) => b[1] - a[1]); };

  // the far frame in world units, for laying out figures inside it
  function frameBox() {
    const z = ctx.fitZoom(), [fx, fy] = ctx.fit();
    const w = ctx.W() / z, h = ctx.H() / z;
    const isEmb = !!(ctx.embed && ctx.embed());
    const top = (isEmb ? Math.max(24, ctx.H() * 0.04) : Math.max(82, Math.min(100, ctx.H() * 0.09))) / z;
    const bot = Math.max(108, ctx.H() * 0.215) / z;
    return { x0: fx - w / 2 + 40 / z, x1: fx + w / 2 - 40 / z, y0: fy - h / 2 + bot, y1: fy + h / 2 - top, z };
  }
  const ext = (c, s = state) => cl[c].r * cl[c].fscale * 0.9 * Math.sqrt(cl[c].stretch) * s.f[c].scale;
  const clampIn = (c, s) => {
    const B = frameBox(), e = ext(c, s) * 0.8, F = s.f[c];
    F.x = Math.min(Math.max(F.x, B.x0 + e), B.x1 - e); F.y = Math.min(Math.max(F.y, B.y0 + e), B.y1 - e);
  };

  // ---------------------------------------------------------------------------------------------
  // The verbs: each changes the state and returns a plain sentence for the score, or { refused }.
  const A = (d) => AGENTS[AG_ALIAS[d.agent]] || null;
  const V = {
    gather(s, d, ag) {
      const fs = flocksOf(d.target); if (fs.length < 2) return { refused: 'a figure needs at least two flocks' };
      const P = d.params || {}, fig = P.figure || 'one body';
      const anchor = byName(P.around) >= 0 ? byName(P.around) : fs[0];
      const B = frameBox();
      const ax = s.f[anchor].x, ay = s.f[anchor].y;
      let pos = [], arcGeom = null, rankGeom = null;
      if (fig === 'one body') {
        // the bodies overlap into a single murmuration around the anchor, the strongest tie nearest
        const ea = ext(anchor, s);
        pos = fs.map((c, i) => { if (c === anchor) return [ax, ay]; const r = ea * (0.28 + 0.16 * Math.sqrt(i)), th = i * 2.39996 + 0.6; return [ax + r * Math.cos(th) * 1.4, ay + r * Math.sin(th) * 0.8]; });
      } else if (fig === 'rank') {
        // a measured line across the sky, in the given order, evenly spaced
        const y = (B.y0 + B.y1) / 2 + (B.y1 - B.y0) * 0.04, w = (B.x1 - B.x0) * 0.82;
        const xStart = (B.x0 + B.x1) / 2 - w / 2, xEnd = (B.x0 + B.x1) / 2 + w / 2;
        pos = fs.map((c, i) => [fs.length > 1 ? xStart + (i / (fs.length - 1)) * w : (B.x0 + B.x1) / 2, y]);
        rankGeom = { x0: xStart, x1: xEnd, y };
      } else if (fig === 'arc') {
        // a long swoop across the sky, the anchor at its height
        const cx = (B.x0 + B.x1) / 2, R = (B.x1 - B.x0) * 0.62, cy = B.y1 - (B.y1 - B.y0) * 0.16 - R;
        const n = fs.length, a0 = 0.62, i0 = fs.indexOf(anchor);
        const ord = fs.slice(); if (i0 >= 0) { ord.splice(i0, 1); ord.splice(Math.floor(n / 2), 0, anchor); }
        const map = new Map(ord.map((c, i) => [c, i]));
        pos = fs.map((c) => { const t = n > 1 ? map.get(c) / (n - 1) - 0.5 : 0, th = Math.PI / 2 - t * 2 * a0; return [cx + R * Math.cos(th), cy + R * Math.sin(th)]; });
        arcGeom = { cx, cy, R, a0 };
      } else if (fig === 'ring') {
        const R = ext(anchor, s) + Math.max(...fs.map((c) => ext(c, s))) * 1.25;
        let i = 0; pos = fs.map((c) => (c === anchor ? [ax, ay] : (i++, [ax + R * Math.cos(i * 6.2832 / (fs.length - 1)), ay + R * 0.7 * Math.sin(i * 6.2832 / (fs.length - 1))])));
      } else return { refused: `no figure called “${fig}”` };
      fs.forEach((c, i) => { const F = s.f[c]; F.x = pos[i][0]; F.y = pos[i][1]; F.by = ag.id; F.mark = 'placed'; clampIn(c, s); });
      // flocks in the way are parted; for an arc or rank, clear the whole figure corridor so no neighbour brushes the track
      let parted = 0;
      const partedList = [];
      if (rankGeom) {
        const maxMemberE = Math.max(...fs.map((c) => ext(c, s)));
        const bandH = maxMemberE * 1.05 + (B.y1 - B.y0) * 0.085;
        const padX = maxMemberE * 1.15 + 36 / B.z;
        for (const k of cl) {
          if (fs.includes(k.c)) continue;
          const F = s.f[k.c], eK = ext(k.c, s);
          if (F.x < rankGeom.x0 - padX - eK || F.x > rankGeom.x1 + padX + eK) continue;
          const dy = F.y - rankGeom.y;
          const needY = bandH + eK * 1.18;
          if (Math.abs(dy) < needY) {
            const upY = rankGeom.y + needY, dnY = rankGeom.y - needY;
            const canUp = upY <= B.y1 - eK * 0.75, canDn = dnY >= B.y0 + eK * 0.75;
            if (dy >= 0 && canUp) F.y = upY;
            else if (dy < 0 && canDn) F.y = dnY;
            else F.y = canUp ? upY : canDn ? dnY : (dy >= 0 ? B.y1 - eK * 0.75 : B.y0 + eK * 0.75);
            clampIn(k.c, s);
            if (F.mark !== 'parted') { parted++; partedList.push(k.c); }
            F.by = ag.id; F.mark = F.mark || 'parted';
          }
        }
      }
      if (arcGeom) {
        const { cx, cy, R, a0 } = arcGeom;
        const arcBand = Math.max(...fs.map((c) => ext(c, s))) * 0.52;
        const linePad = (B.y1 - B.y0) * 0.08;
        for (const k of cl) {
          if (fs.includes(k.c)) continue;
          const F = s.f[k.c], eK = ext(k.c, s);
          const ang = Math.atan2(F.y - cy, F.x - cx), da = ang - Math.PI / 2;
          if (Math.abs(da) > a0 + 0.16) continue;
          const rad = Math.hypot(F.x - cx, F.y - cy);
          const rLo = R - (arcBand + eK * 1.15);
          const rHi = R + (arcBand + eK * 1.15 + linePad);
          if (rad > rLo && rad < rHi) {
            const upY = cy + rHi * Math.sin(ang);
            const targetR = (rad > R + arcBand * 0.35 && upY <= B.y1 - eK * 0.85) ? rHi : Math.max(R * 0.45, rLo);
            F.x = cx + Math.cos(ang) * targetR;
            F.y = cy + Math.sin(ang) * targetR;
            clampIn(k.c, s);
            if (F.mark !== 'parted') { parted++; partedList.push(k.c); }
            F.by = ag.id; F.mark = F.mark || 'parted';
          }
        }
      }
      for (const k of cl) {
        if (fs.includes(k.c)) continue;
        const F = s.f[k.c];
        for (let pass = 0; pass < 2; pass++) for (const c of fs) {
          const M = s.f[c], dx = F.x - M.x, dy = F.y - M.y, dd = Math.hypot(dx, dy) || 1, need = (ext(c, s) + ext(k.c, s)) * (arcGeom || rankGeom ? 1.04 : 0.88);
          if (dd < need) {
            if (rankGeom) {
              const dir = dy >= 0 ? 1 : -1;
              F.y = M.y + dir * Math.max(need, ext(c, s) * 1.05 + ext(k.c, s) * 1.15);
            } else if (arcGeom && dy <= 0) {
              F.x = M.x + (dx / dd) * need * 0.6; F.y = M.y - Math.max(Math.abs(dy / dd), 0.7) * need;
            } else {
              F.x = M.x + dx / dd * need; F.y = M.y + dy / dd * need;
            }
            clampIn(k.c, s);
            if (F.mark !== 'parted') { parted++; partedList.push(k.c); }
            F.by = ag.id; F.mark = F.mark || 'parted';
          }
        }
      }
      if ((arcGeom || rankGeom) && partedList.length > 1) {
        // gently spread parted flocks outside the figure so they don't pile together or drift back into the corridor
        const rankBandH = rankGeom ? Math.max(...fs.map((c) => ext(c, s))) * 1.05 + (B.y1 - B.y0) * 0.085 : 0;
        for (let pass = 0; pass < 3; pass++) for (let i = 0; i < partedList.length; i++) for (let j = i + 1; j < partedList.length; j++) {
          const A0 = s.f[partedList[i]], B0 = s.f[partedList[j]];
          const dx = B0.x - A0.x, dy = B0.y - A0.y, dd = Math.hypot(dx, dy) || 1;
          const need = (ext(partedList[i], s) + ext(partedList[j], s)) * 0.72;
          if (dd < need) {
            const p = (need - dd) * 0.35;
            A0.x -= dx / dd * p; B0.x += dx / dd * p;
            if (!rankGeom) { A0.y -= dy / dd * p; B0.y += dy / dd * p; }
            clampIn(partedList[i], s); clampIn(partedList[j], s);
          }
        }
        if (rankGeom) {
          for (const c of partedList) {
            const F = s.f[c], eK = ext(c, s), needY = rankBandH + eK * 1.15;
            if (Math.abs(F.y - rankGeom.y) < needY) {
              F.y = F.y >= rankGeom.y ? Math.min(B.y1 - eK * 0.75, rankGeom.y + needY) : Math.max(B.y0 + eK * 0.75, rankGeom.y - needY);
            }
          }
        }
      }
      s.figures = s.figures.filter((g) => !g.flocks.some((c) => fs.includes(c)));
      s.figures.push({ by: ag.id, title: P.title || fig, flocks: fs, kind: fig });
      return `${listAnd(fs.map(nm))} into ${fig === 'one body' ? 'one body' : fig === 'rank' ? 'a rank' : fig === 'arc' ? 'an arc' : 'a ring'} round ${nm(anchor)}${parted ? `, parting ${parted}` : ''}`;
    },
    part(s, d, ag) {
      const fs = flocksOf(d.target), from = byName((d.params || {}).from), by = Math.min(2.5, Math.max(1.05, (d.params || {}).by || 1.5));
      if (from < 0 || !fs.length) return { refused: 'part needs flocks and a flock to part them from' };
      for (const c of fs) { if (c === from) continue; const F = s.f[c]; F.x = s.f[from].x + (F.x - s.f[from].x) * by; F.y = s.f[from].y + (F.y - s.f[from].y) * by; clampIn(c, s); F.by = ag.id; F.mark = 'placed'; }
      return `${fs.length === C ? 'the sky' : listAnd(fs.filter((c) => c !== from).map(nm))} from ${nm(from)}, ×${by.toFixed(1)}`;
    },
    order(s, d, ag) {
      if (!C) return { refused: 'no flocks in the sky' };
      const P = d.params || {}, by = P.by || 'size';
      const of = byName(P.of);
      const M = { size: ['number of birds', (c) => cst[c].size], agents: ['the agents’ share', (c) => cst[c].agentShare], tightness: ['how closely bound within', (c) => cst[c].dens],
        restlessness: ['how recent (restlessness)', (c) => cst[c].newShare], year: ['her years (as untouched)', (c) => cst[c].year], ties: [of >= 0 ? `ties to ${nm(of)}` : 'ties', (c) => (of >= 0 ? (c === of ? Infinity : W2of(of, c)) : cst[c].inter)] };
      if (!M[by]) return { refused: `cannot order by “${by}”` };
      const [label, val] = M[by];
      const x0 = Math.min(...cl.map((k) => k.hx)), x1 = Math.max(...cl.map((k) => k.hx));
      const ord = cl.map((k) => k.c).sort((a, b) => val(a) - val(b));
      ord.forEach((c, r) => { const F = s.f[c]; F.x = x0 + (x1 - x0) * (C > 1 ? r / (C - 1) : 0.5); F.y = cl[c].hy; F.by = ag.id; F.mark = by === 'year' ? null : 'ordered'; });
      if (by === 'year') { for (const k of cl) s.f[k.c].x = k.hx; s.order = null; return 'flocks returned to her years'; }
      const lo = val(ord[0]), hi = val(ord[C - 1]);
      const show = (v) => (by === 'agents' || by === 'restlessness' ? `${Math.round(v * 100)}%` : by === 'tightness' ? v.toFixed(1) : v === Infinity ? '' : fmtN(v));
      s.order = { by: ag.id, label, lo: show(lo), hi: show(by === 'ties' && of >= 0 ? val(ord[Math.max(0, C - 2)]) : hi) };
      return `west to east by ${label}`;
    },
    promote(s, d, ag) {
      const fs = flocksOf(d.target); if (!fs.length) return { refused: 'no such flock' };
      const sc = Math.min(1.7, Math.max(1.05, (d.params || {}).scale || 1.35));
      for (const c of fs) { const F = s.f[c]; F.scale = sc; F.dim = 1; F.mass = 1; F.by = ag.id; F.mark = F.mark === 'placed' ? 'placed' : 'forward'; clampIn(c, s); }
      return `${listAnd(fs.map(nm))} forward, ×${sc.toFixed(2)}`;
    },
    fold(s, d, ag) {
      const fs = flocksOf(d.target); if (!fs.length) return { refused: 'no such flock' };
      for (const c of fs) { const F = s.f[c]; F.dim = 0.42; F.mass = 0.52; F.scale = 0.82; F.gild = 0; F.by = ag.id; F.mark = 'folded'; }
      return `${fs.length > 4 ? `${fs.length} flocks` : listAnd(fs.map(nm))} folded away`;
    },
    land(s, d, ag) {
      const fs = flocksOf(d.target); if (!fs.length) return { refused: 'no such flock' };
      for (const c of fs) { const F = s.f[c]; F.land = 1; F.by = F.by || ag.id; }
      return `${listAnd(fs.map(nm))} down to true roosts`;
    },
    home(s, d, ag) {
      const fs = flocksOf(d.target || 'all');
      for (const c of fs) s.f[c] = { x: cl[c].hx, y: cl[c].hy, scale: 1, mass: 1, dim: 1, gild: 0, land: 0, by: null, mark: null };
      s.figures = s.figures.filter((g) => !g.flocks.some((c) => fs.includes(c)));
      s.notes = s.notes.filter((n) => !fs.includes(n.c));
      if (fs.length === C) s.order = null;
      return `${fs.length === C ? 'every flock' : listAnd(fs.map(nm))} returned`;
    },
    light(s, d, ag) {
      const P = d.params || {}; let sun = P.sun;
      if (sun == null && P.hour) sun = HOURS[P.hour];
      if (sun == null && P.mood && HOURS[P.mood] != null) sun = HOURS[P.mood];
      if (sun == null || !isFinite(sun)) return { refused: 'light needs a sun depth or an hour' };
      s.sky.sun = Math.max(-11, Math.min(-0.6, sun)); s.skyBy = ag.id;
      const moodKey = P.mood || P.season || (P.hour && MOODS[P.hour] ? P.hour : null);
      if (moodKey && MOODS[moodKey]) s.sky.mood = moodKey;
      else if (s.sky.sun <= -7.0) s.sky.mood = 'night';
      else if (s.sky.sun <= -4.1) s.sky.mood = 'squall';
      else if (s.sky.sun <= -2.8) s.sky.mood = 'afterglow';
      else s.sky.mood = 'dusk';
      const moodWord = P.mood || P.hour || Object.entries(HOURS).sort((a, b) => Math.abs(a[1] - s.sky.sun) - Math.abs(b[1] - s.sky.sun))[0][0];
      return `sun ${Math.abs(s.sky.sun).toFixed(1)}° below the hills (${moodWord})`;
    },
    weather(s, d, ag) {
      const P = d.params || {}, w = [];
      if (P.cloud != null) { s.sky.cloud = Math.max(0, Math.min(1, P.cloud)); w.push(s.sky.cloud < 0.15 ? 'clear sky' : s.sky.cloud > 0.7 ? 'heavy stratus' : 'broken stratus'); }
      if (P.haze != null) { s.sky.haze = Math.max(0, Math.min(1, P.haze)); w.push(s.sky.haze > 0.6 ? (isLive ? 'haze over the shore' : 'haze over Fife') : 'sharp shore'); }
      if (P.wind != null) { s.sky.wind = Math.max(0, Math.min(1, P.wind)); w.push(s.sky.wind > 0.6 ? 'wind on the water' : s.sky.wind < 0.15 ? (isLive ? 'still water' : 'still firth') : 'light breeze'); }
      if (P.mist != null) { s.sky.mist = Math.max(0, Math.min(1, P.mist)); w.push(s.sky.mist > 0.5 ? 'sea-haar' : 'light mist'); }
      if (P.aurora != null) { s.sky.aurora = Math.max(0, Math.min(1, P.aurora)); w.push(s.sky.aurora > 0.3 ? 'northern lights' : 'quiet sky'); }
      if (P.mood && MOODS[P.mood]) { s.sky.mood = P.mood; w.push(P.mood); }
      if (!w.length) return { refused: 'weather needs cloud, haze, wind, mist or aurora' };
      s.skyBy = ag.id;
      return `${listAnd(w)}`;
    },
    gild(s, d, ag) {
      const fs = flocksOf(d.target); if (!fs.length) return { refused: 'no such flock' };
      const a = Math.min(1, Math.max(0, (d.params || {}).amount ?? 0.7));
      for (const c of fs) { const F = s.f[c]; F.gild = a; F.by = F.by || ag.id; F.mark = F.mark || 'lit'; }
      return `last light on ${listAnd(fs.map(nm))}`;
    },
    weight(s, d, ag) {
      const fs = flocksOf(d.target); if (!fs.length) return { refused: 'no such flock' };
      const m = Math.min(1, Math.max(0.1, (d.params || {}).mass ?? 0.5));
      for (const c of fs) { const F = s.f[c]; F.mass = m; F.by = F.by || ag.id; F.mark = F.mark || (m < 1 ? 'thinned' : null); }
      return `${m < 1 ? 'thins' : 'restores'} ${listAnd(fs.map(nm))} (${Math.round(m * 100)}%)`;
    },
    stream(s, d, ag) {
      const t = d.target || {}, a = byName(t.from), b = byName(t.to);
      if (a < 0 || b < 0 || a === b) return { refused: 'a stream needs two different flocks' };
      const n = W2of(a, b), k = pairOf.get(Math.min(a, b) * 4096 + Math.max(a, b));
      if (!n) return { refused: `${nm(a)} and ${nm(b)} share no relation, so no stream can fly` };
      if (k === undefined) return { refused: `${nm(a)} and ${nm(b)} share only ${n} relation${n > 1 ? 's' : ''}: too few to fly as a stream` };
      const on = (d.params || {}).on === false ? 0 : 1;
      s.pairs[k] = on; s.pairBy[k] = on ? ag.id : null;
      return `${on ? '' : 'stills '}${nm(a)} ↔ ${nm(b)}: ${fmtN(n)} real relations`;
    },
    name(s, d, ag) {
      const fs = flocksOf(d.target), title = String((d.params || {}).title || '').slice(0, 80);
      if (!fs.length || !title) return { refused: 'name needs flocks and a title' };
      s.figures = s.figures.filter((g) => !(g.flocks.length === fs.length && g.flocks.every((c) => fs.includes(c))));
      s.figures.push({ by: ag.id, title, flocks: fs, kind: 'named' });
      return `“${title}”`;
    },
    note(s, d, ag) {
      const fs = flocksOf(d.target), P = d.params || {}, text = String(P.text || '').slice(0, 140);
      const detail = P.detail ? String(P.detail).slice(0, 160) : null;
      if (!fs.length || !text) return { refused: 'note needs a flock and a text' };
      s.notes = s.notes.filter((n) => n.c !== fs[0]); s.notes.push({ by: ag.id, c: fs[0], text, detail });
      return `${nm(fs[0])}: “${text}”`;
    },
    frame(s, d, ag) { const fs = flocksOf(d.target || 'all'); return fs.length ? `${fs.length === C ? 'the whole sky' : listAnd(fs.map(nm))}` : { refused: 'nothing to frame' }; },
    tempo(s, d, ag) { const r = Math.min(2, Math.max(0.25, (d.params || {}).rate ?? 1)); s.tempo = r; return `${r.toFixed(2)}×`; },
    hold(s, d, ag) { return `${((d.params || {}).for ?? 1).toFixed(1)} s`; },
    keep(s, d, ag) { return `“${(d.params || {}).name || 'a view'}”`; },
    revert(s, d, ag) { const fresh = baseState(); Object.assign(s, fresh); return 'sky returned to untouched'; },
  };

  function applyTo(s, d) {
    if (!d || typeof d !== 'object') return { refused: 'not a directive' };
    const ag = A(d) || (d.agent === 'owner' ? { id: 'owner', short: 'The owner', cls: 'owner', col: '#2a2522' } : null);
    if (!ag) return { refused: `unknown agent “${d.agent}”` };
    if (!VERBSET.has(d.verb)) return { refused: `no verb “${d.verb}” in this sky’s vocabulary` };
    try { const r = V[d.verb](s, d, ag); return typeof r === 'string' ? { text: r } : r; } catch (e) { return { refused: String(e.message || e) }; }
  }
  function stateAt(n) { const s = baseState(); for (let i = 0; i < n; i++) if (!log[i].refused) applyTo(s, log[i].d); return s; }

  // ---------------------------------------------------------------------------------------------
  // The executor + exact batch undo (camera, zoom, selection, sky, weather, flocks, streams, tempo)
  let queue = Promise.resolve(), runId = 0, lastRevertAt = -1e9, nextBatchId = 0, running = 0, easing = false;
  let baseline = null, lastBaseline = null, arrangedSnap = null, restoreBoost = 0;
  const hasApplied = (n = cursor) => n > 0 && log.slice(0, n).some((e) => !e.refused && e.d.verb !== 'revert');
  function captureBaseline(explicit = null) {
    if (hasApplied(cursor)) return;
    if (explicit) { baseline = { ...explicit }; return; }
    if (revertedRecently(1000) && lastBaseline) { baseline = { ...lastBaseline }; return; }
    if (ctx.snapshot) baseline = ctx.snapshot();
  }
  function clearBaseline() { if (!hasApplied(cursor)) baseline = null; }
  function direct(list, opt = {}) {
    if (!Array.isArray(list)) list = [list];
    const id = ++runId;
    const instant = !!opt.instant;
    const batchId = ++nextBatchId;
    running++;
    const run = queue.then(async () => {
      try {
        const refused = [];
        let applied = 0;
        if (cursor < log.length) log.length = cursor;                     // a new batch after stepping back drops the bars after it
        const wasActiveBefore = hasApplied(cursor);
        let batchBefore = opt.before ? { ...opt.before } : (opt.baseline ? { ...opt.baseline } : null);
        if (!batchBefore) {
          if (!wasActiveBefore && revertedRecently(1000) && lastBaseline) batchBefore = { ...lastBaseline };
          else if (ctx.snapshot) batchBefore = ctx.snapshot();
        }
        if (!wasActiveBefore && batchBefore) baseline = { ...batchBefore };
        for (let idx = 0; idx < list.length; idx++) {
          const d = list[idx];
          if (id !== runId && !opt.force) break;
          const camBefore = ctx.snapshot ? ctx.snapshot() : null;
          const s = JSON.parse(JSON.stringify(state));
          const r = applyTo(s, d);
          const entry = { d: JSON.parse(JSON.stringify(d)), text: r.text || '', refused: r.refused || null, proposal: !!opt.proposal, t: Date.now(), batch: batchId, batchBefore, camBefore };
          log.push(entry); cursor = log.length;
          if (r.refused) refused.push({ index: idx, verb: String((d && d.verb) || ''), reason: String(r.refused) });
          else { applied++; state = s; untouched = false; arrangedSnap = null; }
          if (!r.refused && d.verb === 'frame') frameOn(flocksOf(d.target || 'all'), (d.params || {}).over, instant);
          if (!r.refused && d.verb === 'keep') keepView((d.params || {}).name || entry.text);
          if (!r.refused && d.verb === 'revert' && baseline && ctx.restore) { restoreBoost = 1.4; ctx.restore(baseline, instant || REDUCED, false); baseline = null; }
          if (instant) snapNext = true;
          ctx.changed({ fromDirect: true });
          if (!instant) {
            const over = d.verb === 'hold' ? ((d.params || {}).for ?? 1) : ((d.params || {}).over ?? DEFAULT_OVER[d.verb] ?? 1);
            if (!(d.params || {}).with && idx < list.length - 1) await sleep(REDUCED ? Math.min(0.35, over) : over);
          }
        }
        if (!wasActiveBefore && applied === 0) baseline = null;
        if (instant) snapNext = true;
        return { ok: refused.length === 0, applied, refused };
      } finally {
        running = Math.max(0, running - 1);
      }
    });
    queue = run.catch(() => ({ ok: false, applied: 0, refused: [] }));
    return run;
  }
  const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
  function frameOn(fs, over, instant = false) {
    if (!fs.length || fs.length === C) { const [fx, fy] = ctx.fit(); ctx.flyTo(fx, fy, ctx.fitZoom(), instant ? 0 : 1.4); return; }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of fs) { const F = state.f[c], e = ext(c); x0 = Math.min(x0, F.x - e); x1 = Math.max(x1, F.x + e); y0 = Math.min(y0, F.y - e); y1 = Math.max(y1, F.y + e); }
    const z = Math.min((ctx.W() - 160) / Math.max(1, x1 - x0), (ctx.H() * 0.62) / Math.max(1, y1 - y0), ctx.fitZoom() * 1.7);
    ctx.flyTo((x0 + x1) / 2, (y0 + y1) / 2 - ctx.H() * 0.03 / z, Math.max(z, ctx.fitZoom()), instant ? 0 : 1.5);
  }

  // stepping through the score: state is recomputed from the bars, and stepBack/stepForward move by one whole request batch
  function setCursor(n, opt = {}) {
    const prev = cursor;
    const wasActive = hasApplied(prev);
    cursor = Math.max(0, Math.min(log.length, n));
    state = stateAt(cursor);
    untouched = false;
    arrangedSnap = null;
    const nowActive = hasApplied(cursor);
    if (wasActive && !nowActive) {
      restoreBoost = 1.4;
      const b = opt.restoreSnap || baseline;
      lastBaseline = b ? { ...b } : null;
      baseline = null;
      if (b && ctx.restore) ctx.restore(b, REDUCED, false);
    } else if (!wasActive && nowActive) {
      if (!baseline && ctx.snapshot) baseline = ctx.snapshot();
      for (let i = prev; i < Math.min(cursor, log.length); i++) {
        if (log[i] && !log[i].refused && log[i].d.verb === 'frame') frameOn(flocksOf(log[i].d.target || 'all'), 0.6, REDUCED);
      }
    } else if (cursor < prev) {
      restoreBoost = 1.4;
      if (opt.restoreSnap && ctx.restore) {
        ctx.restore(opt.restoreSnap, REDUCED, !opt.fullRestore);
      } else {
        for (let i = cursor; i < Math.min(prev, log.length); i++) {
          if (log[i] && !log[i].refused && log[i].d.verb === 'frame' && log[i].camBefore && ctx.restore) {
            ctx.restore(log[i].camBefore, REDUCED, true);
            break;
          }
        }
      }
    } else if (cursor > prev) {
      for (let i = prev; i < Math.min(cursor, log.length); i++) {
        if (log[i] && !log[i].refused && log[i].d.verb === 'frame') frameOn(flocksOf(log[i].d.target || 'all'), 0.6, REDUCED);
      }
    }
    ctx.changed({ userStep: true });
  }
  function stepBack() {
    let lastApp = -1;
    for (let i = cursor - 1; i >= 0; i--) {
      if (log[i] && !log[i].refused && log[i].d.verb !== 'revert') { lastApp = i; break; }
    }
    if (lastApp < 0) return false;
    runId++;
    if (proposal) proposal = null;
    const bid = log[lastApp].batch;
    let target = lastApp;
    while (target > 0 && log[target - 1] && log[target - 1].batch === bid) target--;
    const beforeSnap = log[target] && log[target].batchBefore;
    if (!hasApplied(target)) target = 0;
    setCursor(target, { restoreSnap: beforeSnap, fullRestore: true });
    return true;
  }
  function stepForward() {
    if (cursor >= log.length) return false;
    const bid = log[cursor] && log[cursor].batch;
    let next = cursor + 1;
    if (bid != null) while (next < log.length && log[next] && log[next].batch === bid) next++;
    setCursor(next);
    return true;
  }
  function revertAll() {
    runId++;
    lastRevertAt = performance.now();
    const b = baseline;
    lastBaseline = b ? { ...b } : null;
    if (proposal) proposal = null;
    cursor = 0;
    state = baseState();
    untouched = false;
    arrangedSnap = null;
    restoreBoost = 1.4;
    baseline = null;
    if (b && ctx.restore) ctx.restore(b, REDUCED, false);
    ctx.changed({ userStep: true });
  }
  function toggleUntouched(on = !untouched) {
    const next = !!on;
    if (next === untouched) return untouched;
    if (next) {
      arrangedSnap = ctx.snapshot ? ctx.snapshot() : null;
      untouched = true;
      restoreBoost = 0.75;
      if (ctx.restore) {
        const [fx, fy] = ctx.fit();
        const target = baseline || { x: fx, y: fy, zoom: ctx.fitZoom(), sel: -1 };
        ctx.restore(target, REDUCED, false);
      }
    } else {
      untouched = false;
      restoreBoost = 0.75;
      const back = arrangedSnap;
      arrangedSnap = null;
      if (back && ctx.restore) ctx.restore(back, REDUCED, false);
    }
    ctx.changed();
    return untouched;
  }
  function revertedRecently(ms = 1000) { return performance.now() - lastRevertAt <= ms; }

  // ---------------------------------------------------------------------------------------------
  // Kept views (localStorage)
  function loadKept() { try { return JSON.parse(localStorage.getItem('murm.views') || '[]'); } catch { return []; } }
  function keepView(name) {
    const list = log.slice(0, cursor).filter((e) => !e.refused && e.d.verb !== 'keep').map((e) => e.d);
    const i = kept.findIndex((v) => v.name === name); const v = { name, directives: list, at: new Date().toISOString().slice(0, 10) };
    if (i >= 0) kept[i] = v; else kept.push(v);
    try { localStorage.setItem('murm.views', JSON.stringify(kept.slice(-9))); } catch { }
    ctx.changed();
  }
  function recall(i) { const v = kept[i]; if (!v) return; runId++; log.length = 0; cursor = 0; state = baseState(); direct([...v.directives.map((d) => ({ ...d, params: { ...(d.params || {}), over: 0.05 } }))]); }

  // ---------------------------------------------------------------------------------------------
  // Each frame: ease the sky toward the state in each agent's temperament.
  //   Claude: a critically damped spring, at reading pace. Codex: measured steps. Antigravity: a loose spring that swings.
  let snapNext = false, codexClock = 0;
  const vel = cl.map(() => [0, 0]), mid = cl.map((k) => [k.cx, k.cy]);
  function update(dt) {
    const S = untouched ? baseState() : state;
    const snap = REDUCED || snapNext; snapNext = false;
    const brisk = restoreBoost > 0;
    if (restoreBoost > 0) restoreBoost = Math.max(0, restoreBoost - dt);
    codexClock += dt; const tick = codexClock > 0.42; if (tick) codexClock = 0;
    let moving = restoreBoost > 0;
    const approach = (cur, tgt, k) => {
      if (Math.abs(tgt - cur) < 1e-3 || k >= 1) return tgt;
      moving = true;
      return cur + (tgt - cur) * k;
    };
    for (const k of cl) {
      const F = S.f[k.c], v = vel[k.c], ox = k.cx, oy = k.cy;
      if (snap) { k.cx = F.x; k.cy = F.y; v[0] = v[1] = 0; mid[k.c] = [F.x, F.y]; }
      else {
        const who = S.f[k.c].by;
        let tx = F.x, ty = F.y, w = brisk ? 9.0 : 3.0, z = 1.0;
        if (!brisk) {
          if (who === 'claude-code') { w = 1.9; z = 1.0; }
          else if (who === 'antigravity') { w = 1.6; z = 0.33; }
          else if (who === 'codex') {
            if (tick) { const m = mid[k.c]; const dx = F.x - m[0], dy = F.y - m[1]; mid[k.c] = Math.hypot(dx, dy) < k.r * 0.05 ? [F.x, F.y] : [m[0] + dx * 0.34, m[1] + dy * 0.34]; }
            [tx, ty] = mid[k.c]; w = 11; z = 1.0;
          }
        }
        if (brisk || who !== 'codex') mid[k.c] = [k.cx, k.cy];
        const h = Math.min(dt, 0.033);
        for (let it = 0; it < Math.ceil(dt / h); it++) {
          const ax = w * w * (tx - k.cx) - 2 * z * w * v[0], ay = w * w * (ty - k.cy) - 2 * z * w * v[1];
          v[0] += ax * h; v[1] += ay * h; k.cx += v[0] * h; k.cy += v[1] * h;
        }
        if (Math.hypot(F.x - k.cx, F.y - k.cy) < 0.15 && Math.hypot(v[0], v[1]) < 0.8) { k.cx = F.x; k.cy = F.y; v[0] = v[1] = 0; }
        else moving = true;
      }
      k.dcx += k.cx - ox; k.dcy += k.cy - oy;
      const e = snap ? 1 : 1 - Math.exp(-dt / (brisk ? 0.11 : 0.7));
      k.scale = approach(k.scale, F.scale, e); k.mass = approach(k.mass, F.mass, e);
      k.dim = approach(k.dim, F.dim, e); k.gild = approach(k.gild, F.gild, e);
      k.aLand = F.land > 0.5;
    }
    const e = snap ? 1 : 1 - Math.exp(-dt / (brisk ? 0.11 : 0.9));
    let pdirty = false;
    pairs.forEach((p, i) => {
      const t = S.pairs[i];
      const sent = S.pairBy[i] ? 1 : 0;
      if (p.sent !== sent) { p.sent = sent; pdirty = true; }
      if (Math.abs(p.onT - t) > 1e-3) { p.onT += (t - p.onT) * (snap ? 1 : 1 - Math.exp(-dt / (brisk ? 0.10 : 0.5))); if (Math.abs(p.onT - t) < 0.004) p.onT = t; else moving = true; pdirty = true; }
    });
    if (pdirty) ctx.uploadPairs();
    WX.cloud = approach(WX.cloud, S.sky.cloud, e); WX.haze = approach(WX.haze, S.sky.haze, e); WX.wind = approach(WX.wind, S.sky.wind, e);
    const mood = MOODS[S.sky.mood] || MOODS.dusk;
    for (let i = 0; i < 3; i++) {
      WX.top[i] = approach(WX.top[i], mood.top[i], e);
      WX.low[i] = approach(WX.low[i], mood.low[i], e);
      WX.warm[i] = approach(WX.warm[i], mood.warm[i], e);
      WX.deep[i] = approach(WX.deep[i], mood.deep[i], e);
      WX.glintCol[i] = approach(WX.glintCol[i], mood.glintCol[i], e);
    }
    WX.glint = approach(WX.glint, mood.glint, e);
    WX.lights = approach(WX.lights, mood.lights, e);
    WX.mist = approach(WX.mist, S.sky.mist != null ? S.sky.mist : mood.mist, e);
    WX.aurora = approach(WX.aurora, S.sky.aurora != null ? S.sky.aurora : mood.aurora, e);
    const sunT = S.sky.sun == null ? ctx.sunBase() : S.sky.sun;
    WX.sun = WX.sun == null ? sunT : approach(WX.sun, sunT, e);
    WX.sunSet = S.sky.sun != null;
    TEMPO.v = approach(TEMPO.v, S.tempo, e);
    easing = moving;
  }

  // ---------------------------------------------------------------------------------------------
  // What a still must say: who arranged what
  // Folded, ordered, parted and thinned flocks show visually (or once on the shore), never repeated as
  // twenty captions across the sky; full wording appears on hover and in describe().
  const MARK = { placed: 'placed by', parted: 'moved aside by', ordered: 'ordered by', forward: 'brought forward by', folded: 'folded away by', lit: 'lit by', thinned: 'thinned by' };
  function markOf(c, opts = false) {
    if (untouched) return null;
    const full = opts === true || (opts && (opts.hover || opts.forDescribe));
    const F = state.f[c]; if (!F.by || !F.mark) return null;
    const ag = AGENTS[F.by]; if (!ag) return null;
    const text = `${MARK[F.mark] || 'arranged by'} ${ag.short}${proposal ? ', proposed' : ''}`;
    if (full) return { ag, text, glyph: AG_GLYPH[F.by] || '', kind: F.mark };
    // At rest: no repeated caption lines under folded, ordered, parted or thinned flocks.
    // Primary arranged flocks (placed, forward, lit) carry only the agent's quiet coloured glyph.
    if (F.mark === 'placed' || F.mark === 'forward' || F.mark === 'lit') {
      return { ag, text: '', glyph: AG_GLYPH[F.by] || '', kind: F.mark };
    }
    return null;
  }
  function isFolded(c) { return !untouched && state.f[c].mark === 'folded'; }
  function noteOf(c) { return untouched ? null : (state.notes.find((n) => n.c === c) || null); }
  function offAxis() {
    if (untouched) return null;
    const who = new Set(); let off = false, parted = 0;
    for (const k of cl) {
      const F = state.f[k.c];
      if (F.mark === 'parted') parted++;
      if (Math.hypot(F.x - k.hx, F.y - k.hy) > k.r * 0.3) { off = true; if (F.by) who.add(F.by); }
    }
    if (!off && !state.order) return null;
    return { order: state.order, who: [...who].map((a) => AGENTS[a]).filter(Boolean), parted, moved: off };
  }
  const agentsInPlay = () => { const s = new Set(); for (const e of log.slice(0, cursor)) if (!e.refused) s.add(AG_ALIAS[e.d.agent]); return [...s].map((a) => AGENTS[a]).filter(Boolean); };
  const active = () => cursor > 0 && !untouched && log.slice(0, cursor).some((e) => !e.refused && e.d.verb !== 'revert');

  // the notation: a figure's track drawn round its flocks, finer and quieter, with labels always clear above birds
  function drawNotation(g, toScreen, zoom, isDarkAt, dpr, clearRects = []) {
    const rects = [];
    if (untouched) return rects;
    const sc = ctx.uiScale ? ctx.uiScale() : 1;
    const darkFn = typeof isDarkAt === 'function' ? isDarkAt : () => !!isDarkAt;
    const pick = (a, y) => (darkFn(y) ? AGENTS[a]?.night : AGENTS[a]?.col) || '#2a2522';
    const topSafe = (ctx.embed && ctx.embed()) ? 24 : Math.round(84 * sc);
    const botSafe = Math.min(ctx.H() - 56, (ctx.horizonY ? ctx.horizonY() : ctx.H() * 0.8) - 18);
    const inkQuery = ctx.inkIn || (() => 0);
    const haloText = (txt, x, y, dark) => {
      g.save();
      g.lineJoin = 'round';
      g.miterLimit = 2;
      g.shadowColor = dark ? 'rgba(10,12,24,.94)' : 'rgba(246,238,226,.96)';
      g.shadowBlur = 8 * dpr;
      g.lineWidth = 2.6 * dpr;
      g.strokeStyle = dark ? 'rgba(10,12,24,.78)' : 'rgba(246,238,226,.86)';
      g.strokeText(txt, x, y);
      g.fillText(txt, x, y);
      g.restore();
    };
    const pendingTitles = [];
    for (const fig of state.figures) {
      const pts = [];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of fig.flocks) {
        const k = cl[c], [sx, sy] = toScreen(k.cx, k.cy), r = ext(c, { f: cl.map((q) => ({ scale: q.scale })) }) * zoom * 1.05 + 12;
        minX = Math.min(minX, sx - r); maxX = Math.max(maxX, sx + r);
        minY = Math.min(minY, sy - r); maxY = Math.max(maxY, sy + r);
        for (let a = 0; a < 24; a++) pts.push([sx + r * Math.cos(a / 24 * 6.2832) * 1.04, sy + r * Math.sin(a / 24 * 6.2832) * 0.84]);
      }
      let sm, closed = true;
      if (fig.kind === 'arc') {
        // a swing is drawn as its flight line: through the flocks, west to east, a little above them
        const cs = fig.flocks.map((c) => { const k = cl[c], [sx, sy] = toScreen(k.cx, k.cy); return [sx, sy - ext(c, { f: cl.map((q) => ({ scale: q.scale })) }) * zoom * 0.95 - 10]; }).sort((a, b) => a[0] - b[0]);
        if (cs.length < 2) continue;
        const a0 = cs[0], a1 = cs[1], z0 = cs[cs.length - 1], z1 = cs[cs.length - 2];
        const line = [[a0[0] - (a1[0] - a0[0]) * 0.22, a0[1] - (a1[1] - a0[1]) * 0.22], ...cs, [z0[0] + (z0[0] - z1[0]) * 0.22, z0[1] + (z0[1] - z1[1]) * 0.22]];
        sm = line; for (let it = 0; it < 3; it++) { const o = [sm[0]]; for (let i = 0; i < sm.length - 1; i++) { const a = sm[i], b = sm[i + 1]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } o.push(sm[sm.length - 1]); sm = o; }
        closed = false;
      } else {
        const hull = convexHull(pts); if (hull.length < 3) continue;
        sm = chaikin(chaikin(hull));
      }
      let top = sm[0], bot = sm[0];
      for (const p of sm) { if (p[1] < top[1]) top = p; if (p[1] > bot[1]) bot = p; }
      g.save();
      g.strokeStyle = pick(fig.by, (top[1] + bot[1]) * 0.5);
      g.lineWidth = (fig.kind === 'arc' ? 0.95 : 0.80) * dpr;
      g.globalAlpha = fig.kind === 'arc' ? 0.74 : 0.52;
      if (fig.kind === 'one body' || fig.kind === 'named') g.setLineDash([5 * dpr, 4 * dpr]);
      g.beginPath(); sm.forEach(([x, y], i) => (i ? g.lineTo(x * dpr, y * dpr) : g.moveTo(x * dpr, y * dpr))); if (closed) g.closePath(); g.stroke();
      g.setLineDash([]);
      if (!closed) { const [x1, y1] = sm[sm.length - 1], [x0, y0] = sm[sm.length - 4]; const L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L; g.beginPath(); g.moveTo((x1 - ux * 8 - uy * 3.5) * dpr, (y1 - uy * 8 + ux * 3.5) * dpr); g.lineTo(x1 * dpr, y1 * dpr); g.lineTo((x1 - ux * 8 + uy * 3.5) * dpr, (y1 - uy * 8 - ux * 3.5) * dpr); g.stroke(); }
      // subtle beat ticks along the track, like marks on a dancer's floor plan
      let acc = 0, nb = 0;
      for (let i = 0; i < sm.length - (closed ? 0 : 1); i++) {
        const [x0, y0] = sm[i], [x1, y1] = sm[(i + 1) % sm.length], L = Math.hypot(x1 - x0, y1 - y0);
        acc += L;
        if (acc > 56) {
          acc = 0; nb++;
          const nx = -(y1 - y0) / (L || 1), ny = (x1 - x0) / (L || 1), tl = nb % 4 === 0 ? 6.5 : 3.5;
          g.beginPath(); g.moveTo(x0 * dpr, y0 * dpr); g.lineTo((x0 + nx * tl) * dpr, (y0 + ny * tl) * dpr); g.stroke();
        }
      }
      g.restore();
      // figure title: placed above the track in open sky clear of birds, clamped strictly inside the viewport, with agent glyph & crisp halo
      const midX = fig.kind === 'rank' ? (minX + maxX) / 2 : top[0];
      const glyph = AG_GLYPH[fig.by] ? `${AG_GLYPH[fig.by]} · ` : '';
      const t1 = fig.title, sig = ` — ${AGENTS[fig.by]?.short || ''}${proposal ? ', a proposal' : ''}`;
      const f0 = `600 ${Math.max(11, 11.5 * sc) * dpr}px "Spectral", serif`;
      const f1 = `italic 400 ${18.5 * sc * dpr}px "Instrument Serif", serif`;
      const f2 = `italic 400 ${13 * sc * dpr}px "Spectral", serif`;
      g.font = f0; const w0 = g.measureText(glyph).width;
      g.font = f1; const w1 = g.measureText(t1).width;
      g.font = f2; const w2 = g.measureText(sig).width;
      const totW = (w0 + w1 + w2) / dpr;
      const clampX = (cx) => Math.max(18, Math.min(cx - totW / 2, ctx.W() - totW - 18));
      const clampY = (y) => Math.max(topSafe, Math.min(y, botSafe));
      const cands = [
        [clampX(midX), clampY(top[1] - 12 * sc)],
        [clampX(midX), clampY(top[1] - 32 * sc)],
        [clampX(minX + totW * 0.55), clampY(top[1] - 14 * sc)],
        [clampX(maxX - totW * 0.55), clampY(top[1] - 14 * sc)],
        [clampX(midX), clampY(bot[1] + 24 * sc)],
      ];
      let bestC = cands[0], bestScore = Infinity;
      for (let ci = 0; ci < cands.length; ci++) {
        const [cx, cy] = cands[ci];
        const rBox = [cx - 6, cy - 20 * sc, cx + totW + 6, cy + 6 * sc];
        let scVal = inkQuery(rBox) * 35 + ci * 14;
        for (const prev of rects) if (rBox[0] < prev[2] && rBox[2] > prev[0] && rBox[1] < prev[3] && rBox[3] > prev[1]) scVal += 5000;
        if (scVal < bestScore) { bestScore = scVal; bestC = cands[ci]; }
      }
      const box = [bestC[0] - 8, bestC[1] - 22 * sc, bestC[0] + totW + 8, bestC[1] + 8 * sc];
      rects.push(box);
      pendingTitles.push({ by: fig.by, bestC, glyph, t1, sig, f0, f1, f2, w0, w1, box });
    }
    // break figure tracks cleanly around every visible flock caption and title box so no line ever cuts through letters
    if (state.figures.length && (clearRects.length || pendingTitles.length)) {
      g.save();
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = '#000';
      const pad = 5;
      for (const r of clearRects) g.fillRect((r[0] - pad) * dpr, (r[1] - pad) * dpr, (r[2] - r[0] + pad * 2) * dpr, (r[3] - r[1] + pad * 2) * dpr);
      for (const pt of pendingTitles) g.fillRect(pt.box[0] * dpr, pt.box[1] * dpr, (pt.box[2] - pt.box[0]) * dpr, (pt.box[3] - pt.box[1]) * dpr);
      g.restore();
    }
    for (const pt of pendingTitles) {
      g.save();
      const tx = pt.bestC[0] * dpr, ty = pt.bestC[1] * dpr, tDark = darkFn(pt.bestC[1]);
      g.globalAlpha = 1;
      g.fillStyle = pick(pt.by, pt.bestC[1]);
      g.font = pt.f0; haloText(pt.glyph, tx, ty - 1 * dpr, tDark);
      g.font = pt.f1; haloText(pt.t1, tx + pt.w0, ty, tDark);
      g.font = pt.f2; haloText(pt.sig, tx + pt.w0 + pt.w1, ty, tDark);
      g.restore();
    }
    // notes: short, legible agent attribution clear of birds (counts stay behind hover)
    for (const n of state.notes) {
      const k = cl[n.c], [sx, sy] = toScreen(k.cx, k.cy), r = ext(n.c, { f: cl.map((q) => ({ scale: q.scale })) }) * zoom;
      g.save();
      g.font = `italic 400 ${14 * sc * dpr}px "Spectral", serif`;
      const glyph = AG_GLYPH[n.by] ? `${AG_GLYPH[n.by]} · ` : '';
      const fullText = `${glyph}${n.text} — ${AGENTS[n.by]?.short}`;
      const words = fullText.split(' '); let line = '', lines = [];
      for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > 280 * sc * dpr && line) { lines.push(line); line = w; } else line = t; }
      lines.push(line);
      const maxW = Math.max(...lines.map((t) => g.measureText(t).width)) / dpr;
      const lineH = Math.round(18 * sc);
      const boxH = lines.length * lineH;
      const rightX = Math.min(sx + r * 0.85 + 24, ctx.W() - maxW - 18);
      const leftX = Math.max(18, sx - r * 0.85 - 24 - maxW);
      const prefY = Math.max(topSafe, Math.min(sy - r * 0.55 - 6, botSafe - boxH));
      const useRight = (sx + r * 0.85 + 24 + maxW < ctx.W() - 18) && inkQuery([rightX, prefY - 14 * sc, rightX + maxW, prefY + boxH]) <= inkQuery([leftX, prefY - 14 * sc, leftX + maxW, prefY + boxH]) + 2;
      const lx2 = useRight ? rightX : leftX;
      const nDark = darkFn(prefY);
      g.strokeStyle = g.fillStyle = pick(n.by, prefY); g.lineWidth = 0.9 * dpr; g.globalAlpha = 0.95;
      const ax0 = useRight ? sx + r * 0.5 : sx - r * 0.5, ax1 = useRight ? lx2 - 5 : lx2 + maxW + 5;
      g.beginPath(); g.moveTo(ax0 * dpr, (sy - r * 0.35) * dpr); g.lineTo(ax1 * dpr, (prefY + 3) * dpr); g.stroke();
      lines.forEach((t, i) => haloText(t, lx2 * dpr, (prefY + i * lineH) * dpr, nDark));
      rects.push([lx2 - 6, prefY - 16 * sc, lx2 + maxW + 6, prefY + boxH + 4]);
      g.restore();
    }
    // streams an agent sent: relation count appears on hover of either endpoint flock, not cluttering the sky at rest
    pairs.forEach((p, i) => {
      const by = state.pairBy[i]; if (!by || p.onT < 0.5) return;
      if (!ctx.isHot || (!ctx.isHot(p.a) && !ctx.isHot(p.b))) return;
      const a = cl[p.a], b = cl[p.b], [x0, y0] = toScreen(a.cx, a.cy), [x1, y1] = toScreen(b.cx, b.cy);
      const sy = Math.max(topSafe, Math.min((y0 + y1) / 2 - 10, botSafe));
      const sDark = darkFn(sy);
      g.save(); g.fillStyle = pick(by, sy); g.font = `italic 400 ${13 * sc * dpr}px "Spectral", serif`;
      const t = `${fmtN(W2of(p.a, p.b))} relations · ${AGENTS[by].short}`;
      const tw = g.measureText(t).width;
      const rLim = ctx.rightClear ? ctx.rightClear(sy) : ctx.W() - 18;
      const sxm = Math.max(18 * dpr, Math.min(((x0 + x1) / 2) * dpr - tw / 2, rLim * dpr - tw));
      haloText(t, sxm, sy * dpr, sDark);
      rects.push([sxm / dpr - 6, sy - 16 * sc, (sxm + tw) / dpr + 6, sy + 6]);
      g.restore();
    });
    return rects;
  }

  // ---------------------------------------------------------------------------------------------
  // What the agent is given: a compact description of the sky, generated live
  function describe() {
    const L = [], sel = ctx.selected(), inView = cl.filter((k) => ctx.inView(k.c));
    L.push(`sky: Murmuration · ${ctx.counts()}`);
    L.push(`encoding (untouched): x = mean year of ${isLive ? 'the archive' : "her and the agents'"} records (${ctx.yearSpan()}); height = agents' share; tight = bound within; stretched = leans to its strongest tie; restless = recent`);
    L.push(`view: ${ctx.zoomWord()} · ${inView.length} of ${C} flocks in view · sun ${(WX.sun ?? -2.2).toFixed(1)}° · cloud ${WX.cloud.toFixed(2)} · wind ${WX.wind.toFixed(2)} · tempo ${TEMPO.v.toFixed(2)}`);
    L.push(`selected: ${sel.node || 'none'} · flock in focus: ${sel.flock >= 0 ? nm(sel.flock) : 'none'}`);
    L.push(`arrangement: ${active() ? `${cursor} bars by ${agentsInPlay().map((a) => a.short).join(', ')}${state.order ? `; ordered by ${state.order.label}` : ''}` : 'untouched'}${untouched ? ' (showing untouched)' : ''}`);
    L.push(`flocks (name · birds · real · year · agents% · strongest ties):`);
    for (const k of cl.slice().sort((a, b) => b.size - a.size)) {
      const t = ties(k.c).slice(0, 3).map(([d, n]) => `${nm(d)} ${n}`).join(', ');
      const m = markOf(k.c, true);
      const yrStr = isLive ? (cst[k.c].year < 0 ? `${Math.round(Math.abs(cst[k.c].year))} BC` : String(Math.round(cst[k.c].year))) : cst[k.c].year.toFixed(1);
      L.push(`  ${k.name} · ${k.size} · ${k.real} · ${yrStr} · ${Math.round(cst[k.c].agentShare * 100)}% · ${t}${ctx.inView(k.c) ? '' : ' · out of view'}${m ? ' · ' + m.text : ''}`);
    }
    L.push(`streams flying: ${pairs.filter((p) => p.onT > 0.5).length} of ${pairs.length} pairs that can carry one${isLive ? '' : ' (≥4 relations)'}`);
    L.push(`verbs: ${VERBS.map((v) => v.verb).join(' ')}`);
    return L.join('\n');
  }

  // ---------------------------------------------------------------------------------------------
  // Requests: each agent answers the same request with its own hand. Generated from the data for any flock.
  const REQUESTS = [
    { id: 'gather', label: (t) => `gather what belongs with ${nm(t)}`, any: true },
    { id: 'light', label: (t) => `make ${nm(t)} the evening’s subject`, any: true },
    { id: 'connect', label: (t) => `show how ${nm(t)} reaches the rest`, any: true },
    { id: 'clear', label: (t) => `clear the sky for ${nm(t)}`, any: true },
    { id: 'order', label: () => 'set the sky in another order', any: false },
    { id: 'night', label: () => 'let the night come', any: false },
    { id: 'haar', label: () => 'let the sea-haar roll in', any: false },
    { id: 'aurora', label: () => 'bring the northern lights', any: false },
  ];
  function compose(agent, req, t) {
    if (!C || t == null || t < 0 || !cl[t]) return [];
    const a = AG_ALIAS[agent], T = nm(t), tie = ties(t);
    const D = (verb, target, params, reason) => ({ agent: a, verb, target, params, reason });
    const yr = (c) => cst[c].year;
    const far = tie.filter(([, n]) => n >= 4).sort((p, q) => Math.abs(yr(q[0]) - yr(t)) - Math.abs(yr(p[0]) - yr(t)));
    const sumN = (arr) => arr.reduce((s, [, n]) => s + n, 0);
    if (req === 'gather') {
      if (a === 'claude-code') {
        const near = tie.slice(0, 3).filter(([, n], i) => i === 0 || n >= tie[0][1] * 0.25);
        const fs = [T, ...near.map(([d]) => nm(d))];
        const unsure = near.length > 1 ? near[near.length - 1][0] : -1;
        return [
          D('tempo', null, { rate: 0.7 }, 'Slower, to watch them join.'),
          D('light', null, { sun: -3.1, mood: 'afterglow', with: true }, isLive ? 'Velvet afterglow behind the hills.' : 'Velvet afterglow behind Fife.'),
          D('weather', null, { cloud: 0.54, haze: 0.42, wind: 0.16, with: true }, isLive ? 'Soft ember stratus over calm water.' : 'Soft ember stratus over a calm firth.'),
          D('gather', { flocks: fs }, { figure: 'one body', around: T, over: 3.4, title: `${T}, and what keeps it company` }, `${fmtN(sumN(near))} shared relations${unsure >= 0 ? `; least sure of ${nm(unsure)}` : ''}.`),
          D('gild', { flock: T }, { amount: 0.5, with: true }, 'A warm rim along its wings.'),
          D('frame', { flocks: fs }, { over: 2.4 }, 'Close enough to see the edges.'),
        ];
      }
      if (a === 'codex') {
        const top = tie.slice(0, 5);
        const fs = [T, ...top.map(([d]) => nm(d))];
        return [
          D('light', null, { sun: -1.7, mood: 'frost', with: true }, 'Clear winter twilight for crisp contrast.'),
          D('weather', null, { cloud: 0.08, haze: 0.04, wind: 0.05 }, isLive ? 'Frost-clear sky and glass-still water.' : 'Frost-clear sky and glass-still firth.'),
          D('gather', { flocks: fs }, { figure: 'rank', around: T, over: 3.0, title: `Ties to ${T}` }, `Top five cross-flock ties by count: ${top.map(([d, n]) => `${nm(d)} ${n}`).join(', ')}.`),
          D('frame', 'all', { over: 2 }, 'The whole rank in one frame.'),
        ];
      }
      const near = tie.slice(0, 2), distant = far.filter(([d]) => !near.some(([e]) => e === d)).slice(0, 2);
      const fs = [T, ...near.map(([d]) => nm(d)), ...distant.map(([d]) => nm(d))];
      return [
        D('tempo', null, { rate: 1.35 }, 'Quicker.'),
        D('light', null, { sun: -4.4, mood: 'squall', with: true }, 'Blue hour breaking through the storm.'),
        D('weather', null, { cloud: 0.72, wind: 0.78, haze: 0.18 }, 'Wind off the firth for a long swing.'),
        D('gather', { flocks: fs }, { figure: 'arc', around: T, over: 3.2, title: 'A long way round' }, distant.length ? `${listAnd(distant.map(([d]) => nm(d)))} ${distant.length > 1 ? 'lie' : 'lies'} years from ${T} yet still answer${distant.length > 1 ? '' : 's'} it.` : `Everything ${T} touches, on one swing.`),
        ...distant.map(([d]) => D('stream', { from: T, to: nm(d) }, { with: true }, 'Real relations along the arc.')),
        D('gild', { flock: T }, { amount: 0.7 }, 'Catch it in the last light.'),
        D('frame', 'all', { over: 2 }, 'Wide, for the whole swing.'),
      ];
    }
    if (req === 'light') {
      if (a === 'claude-code') return [
        D('light', null, { sun: -3.2, mood: 'afterglow', with: true }, 'Late dusk afterglow.'),
        D('weather', null, { cloud: 0.56, haze: 0.44, wind: 0.14, with: true }, 'Warm embers under low cloud.'),
        D('promote', { flock: T }, { scale: 1.32, with: true }, `Bring ${T} forward in the afterglow.`),
        D('gild', { flock: T }, { amount: 0.55, with: true }, 'A touch of light.'),
        D('fold', { flocks: cl.filter((k) => k.c !== t && W2of(t, k.c) < (tie[4]?.[1] || 1)).map((k) => k.name) }, {}, 'Quiet the farthest flocks.'),
        D('note', { flock: T }, { text: 'evening subject', detail: `${fmtN(cl[t].size)} birds · ${fmtN(cl[t].real)} from the archive` }, 'Mark the evening’s subject.'),
        D('frame', { flocks: [T, ...tie.slice(0, 2).map(([d]) => nm(d))] }, {}, 'With its two nearest for scale.'),
      ];
      if (a === 'codex') return [
        D('weather', null, { cloud: 0.06, haze: 0.04, wind: 0.05, with: true }, 'Clear winter air, glass-still water.'),
        D('light', null, { sun: -1.7, mood: 'frost' }, 'Frost light, enough to count by.'),
        D('promote', { flock: T }, { scale: 1.25 }, 'Forward by a quarter.'),
        D('note', { flock: T }, { text: 'measured subject', detail: `${fmtN(cl[t].size)} birds · ${fmtN(cl[t].real)} real · ${fmtN(cst[t].inter)} out · ${fmtN(cst[t].intra)} within` }, 'Mark the subject; raw counts on hover.'),
        D('frame', { flock: T }, {}, 'Framed on the flock.'),
      ];
      return [
        D('light', null, { sun: -4.5, mood: 'squall' }, isLive ? 'Blue-hour squall over the water.' : 'Blue-hour squall over the Forth.'),
        D('weather', null, { cloud: 0.78, wind: 0.68, haze: 0.16 }, 'Heavy parted clouds and wind.'),
        D('promote', { flock: T }, { scale: 1.5 }, 'Much nearer.'),
        D('gild', { flock: T }, { amount: 0.9 }, 'Let it catch the last light.'),
        ...tie.slice(0, 3).filter(([d]) => pairOf.has(Math.min(t, d) * 4096 + Math.max(t, d))).map(([d]) => D('stream', { from: T, to: nm(d) }, { with: true }, 'Its ties, flying.')),
        D('frame', 'all', {}, 'Wide.'),
      ];
    }
    if (req === 'connect') {
      const flyable = (c, d) => pairOf.has(Math.min(c, d) * 4096 + Math.max(c, d));
      if (a === 'claude-code') {
        const near = tie.filter(([d]) => flyable(t, d)).slice(0, 3);
        return [
          D('light', null, { sun: -3.1, mood: 'afterglow', with: true }, 'Warm afterglow to trace its ties.'),
          D('fold', { flocks: cl.filter((k) => k.c !== t && !near.some(([d]) => d === k.c)).map((k) => k.name) }, {}, 'Only its closest ties.'),
          ...near.map(([d, n]) => D('stream', { from: T, to: nm(d) }, { over: 0.8 }, `${n} relations to ${nm(d)}.`)),
          D('frame', { flocks: [T, ...near.map(([d]) => nm(d))] }, {}, 'Close on the four.'),
        ];
      }
      if (a === 'codex') {
        const top = tie.filter(([d]) => flyable(t, d)).slice(0, 5);
        return [
          D('light', null, { sun: -1.7, mood: 'frost', with: true }, 'Frost clarity.'),
          D('weather', null, { cloud: 0.06, haze: 0.04, wind: 0.05, with: true }, 'Clear sky.'),
          D('order', 'all', { by: 'ties', of: T }, `West to east by relations to ${T}, fewest first.`),
          ...top.map(([d]) => D('stream', { from: T, to: nm(d) }, { with: true }, 'Every flyable tie at once.')),
          D('frame', 'all', {}, 'The whole ordered sky.'),
        ];
      }
      const pick = [...tie.filter(([d]) => flyable(t, d)).slice(0, 2), ...far.filter(([d]) => flyable(t, d)).slice(0, 3)].filter((x, i, arr) => arr.findIndex((y) => y[0] === x[0]) === i);
      return [
        D('light', null, { sun: -4.4, mood: 'squall', with: true }, 'Blue hour over the ring.'),
        D('gather', { flocks: [T, ...pick.map(([d]) => nm(d))] }, { figure: 'ring', around: T, title: `What ${T} reaches` }, 'Bring the far ties onto a ring.'),
        ...pick.map(([d]) => D('stream', { from: T, to: nm(d) }, { with: true }, 'Send them all.')),
        D('weather', null, { cloud: 0.72, wind: 0.8 }, 'Wind.'),
        D('frame', { flocks: [T, ...pick.map(([d]) => nm(d))] }, {}, 'On the ring.'),
      ];
    }
    if (req === 'clear') {
      if (a === 'claude-code') return [
        D('light', null, { sun: -3.1, mood: 'afterglow', with: true }, 'Quiet afterglow.'),
        D('fold', { flocks: cl.filter((k) => k.c !== t && k.c !== tie[0]?.[0]).map((k) => k.name) }, {}, `Only ${T} and ${tie[0] ? nm(tie[0][0]) : 'it'}.`),
        D('land', { flock: T }, {}, 'Down to its true roosts.'),
        D('frame', { flock: T }, {}, 'Close.'),
      ];
      if (a === 'codex') {
        const keepN = Math.max(4, Math.round(tie[0]?.[1] * 0.2 || 4));
        const fold = cl.filter((k) => k.c !== t && W2of(t, k.c) < keepN);
        return [
          D('light', null, { sun: -1.7, mood: 'frost', with: true }, 'Clear frost air.'),
          D('weather', null, { cloud: 0.05, haze: 0.04, wind: 0.05, with: true }, isLive ? 'Still water.' : 'Still firth.'),
          D('fold', { flocks: fold.map((k) => k.name) }, {}, `Folded ${fold.length} flocks with fewer than ${keepN} ties to ${T}.`),
          D('frame', 'all', {}, 'Nothing else moved.'),
        ];
      }
      return [
        D('light', null, { sun: -4.4, mood: 'squall', with: true }, 'Blue hour storm break.'),
        D('fold', { flocks: cl.filter((k) => k.c !== t).map((k) => k.name) }, {}, 'All others away.'),
        D('promote', { flock: T }, { scale: 1.6 }, 'Bring it close.'),
        D('weather', null, { cloud: 0.65, wind: 0.85 }, 'Wind-swept sky.'),
        D('gild', { flock: T }, { amount: 0.8 }, ''),
        D('tempo', null, { rate: 1.6 }, 'Restless.'),
        D('frame', { flock: T }, {}, ''),
      ];
    }
    if (req === 'order') {
      if (a === 'codex') return [
        D('light', null, { sun: -1.7, mood: 'frost', with: true }, 'Frost-clear light for a clean measure.'),
        D('weather', null, { cloud: 0.06, haze: 0.05, wind: 0.06, with: true }, isLive ? 'Still water.' : 'Still firth.'),
        D('order', 'all', { by: 'size' }, 'Smallest to the west, by bird count.'),
        D('frame', 'all', {}, ''),
      ];
      if (a === 'claude-code') return [
        D('light', null, { sun: -3.1, mood: 'afterglow', with: true }, 'Warm afterglow across the line.'),
        D('weather', null, { cloud: 0.52, haze: 0.4, wind: 0.16, with: true }, 'Soft dusk cloud.'),
        D('order', 'all', { by: 'tightness' }, 'Ordered by internal density, though not the only measure.'),
        D('tempo', null, { rate: 0.8 }, ''),
        D('frame', 'all', {}, ''),
      ];
      return [
        D('light', null, { sun: -4.3, mood: 'squall', with: true }, 'Blue-hour squall.'),
        D('weather', null, { wind: 0.75, cloud: 0.68, with: true }, 'Wind driving the restlessness.'),
        D('order', 'all', { by: 'restlessness' }, 'Most recent to the east.'),
        D('frame', 'all', {}, ''),
      ];
    }
    if (req === 'night') {
      if (a === 'claude-code') return [D('light', null, { hour: 'blue hour', mood: 'afterglow', over: 4 }, 'Slowly through the afterglow.'), D('light', null, { hour: 'night', mood: 'night', over: 5 }, 'Night, where only real records keep their light.')];
      if (a === 'codex') return [D('light', null, { sun: -8.5, mood: 'night', over: 3 }, 'Sun 8.5° below; only real records glow.'), D('weather', null, { cloud: 0, wind: 0.06 }, 'No cloud, still water.')];
      return [D('weather', null, { cloud: 0.85, wind: 0.65 }, 'Weather first.'), D('light', null, { sun: -9.6, mood: 'night', over: 4 }, 'All the way down.'), D('tempo', null, { rate: 0.5 }, 'Slow it right down.')];
    }
    if (req === 'haar') {
      return [
        D('light', null, { sun: -1.15, mood: 'haar', with: true }, isLive ? 'Pale silver mist rolling over the water.' : 'Pale silver sea-haar rolling up the Forth.'),
        D('weather', null, { cloud: 0.22, haze: 0.92, wind: 0.06, mist: 0.90, with: true }, 'Still pewter water and drifting coastal mist.'),
        D('tempo', null, { rate: 0.58, with: true }, 'Hushed, unhurried drift.'),
        D('frame', 'all', { over: 1.6 }, isLive ? 'The whole water in silver mist.' : 'The whole firth in silver mist.'),
      ];
    }
    if (req === 'aurora') {
      const flyable = (c, d) => pairOf.has(Math.min(c, d) * 4096 + Math.max(c, d));
      const longStreams = far.filter(([d]) => flyable(t, d)).slice(0, 2);
      return [
        D('light', null, { sun: -7.6, mood: 'aurora', with: true }, isLive ? 'Northern lights over the hills.' : 'Winter solstice northern lights over Fife.'),
        D('weather', null, { cloud: 0.14, haze: 0.08, wind: 0.62, aurora: 1.0, with: true }, 'Clear northern sky and wind-rippled emerald water.'),
        D('tempo', null, { rate: 1.38, with: true }, 'Brisk wheeling under the curtains.'),
        ...longStreams.map(([d]) => D('stream', { from: T, to: nm(d) }, { with: true }, 'Long-range real ties luminous against the aurora.')),
        D('frame', 'all', { over: 1.6 }, 'Wide under the northern lights.'),
      ];
    }
    return [];
  }

  // a proposal, in ambient: performed as a preview, kept or dismissed by the owner, never silent
  function propose(agent, req, t) {
    const list = compose(agent, req, t).filter((d) => d.verb !== 'frame');
    if (!list.length) return null;
    proposal = { agent: AG_ALIAS[agent], req, t, from: cursor, list, reason: (list.find((d) => ['gather', 'order', 'promote', 'stream', 'light'].includes(d.verb) && d.reason) || list.find((d) => d.reason) || list[0]).reason };
    direct(list, { proposal: true });
    ctx.changed();
    return proposal;
  }
  function keepProposal() { if (!proposal) return; const name = `${AGENTS[proposal.agent].short}: ${REQUESTS.find((r) => r.id === proposal.req).label(proposal.t)}`; proposal = null; direct([{ agent: 'owner', verb: 'keep', params: { name }, reason: 'Kept from a proposal.' }]); ctx.changed(); }
  function dismissProposal() { if (!proposal) return; const from = proposal.from; proposal = null; runId++; queue = queue.then(() => { setCursor(from); log.length = from; ctx.changed(); }); ctx.changed(); }

  return {
    direct, describe, compose, REQUESTS, propose, keepProposal, dismissProposal, update, markOf, isFolded, noteOf, offAxis, drawNotation, setCursor, stepBack, stepForward, revertAll, revertedRecently, toggleUntouched, recall, captureBaseline, clearBaseline,
    busy: () => running > 0 || easing || !!proposal,
    get log() { return log; }, get cursor() { return cursor; }, get untouched() { return untouched; }, get proposal() { return proposal; }, get state() { return state; }, get kept() { return kept; },
    active, agentsInPlay, byName, json: () => JSON.stringify(log.slice(0, cursor).map((e) => e.d), null, 1),
  };
}

function convexHull(P) {
  const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = []; for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  const up = []; for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function chaikin(P) { const o = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } return o; }
