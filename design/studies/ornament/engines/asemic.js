// asemic.js — a generative cursive writing system with four hands, and a way back to sense.
// The same word in the same hand is always the same shape; `resolve` (0…1) morphs every stroke
// from the asemic ductus into a legible single-stroke letter, letter by letter.
// draw(target, { text, hand }, { resolve, xh, measure, lines })
import { pen, opts, rng, hash, TAU, lerp, clamp, smooth, dSwell, dCircle, dLine, spline, resample } from '../lib/core.js';

// ── the legible skeletons: x-height 1, ascender 1.9, descender −0.9, y up. "|" lifts the pen.
const RAW = {
  a: [1.0, '.74,.8 .48,1 .18,.8 .1,.42 .26,.06 .5,.03 .72,.3 .77,.98 .77,.98 .77,.3 .86,.04 1,.1'],
  b: [0.95, '.14,1.9 .14,1.9 .14,.1 .14,.1 .14,.6 .34,.96 .6,.98 .8,.6 .7,.14 .44,0 .14,.14'],
  c: [0.85, '.78,.76 .56,1 .28,.92 .1,.52 .24,.1 .5,0 .8,.2'],
  d: [1.0, '.74,.8 .48,1 .18,.8 .1,.42 .26,.06 .5,.03 .72,.3 .78,1.9 .78,1.9 .78,.3 .86,.04 1,.1'],
  e: [0.9, '.14,.5 .5,.52 .78,.66 .68,.94 .44,1 .16,.78 .1,.42 .26,.08 .52,0 .82,.2'],
  f: [0.72, '.82,1.7 .62,1.92 .4,1.7 .36,1.2 .36,0 .36,0|.1,1 .66,1'],
  g: [0.98, '.74,.8 .48,1 .18,.8 .1,.42 .26,.06 .5,.03 .72,.3 .77,.98 .77,.98 .77,-.4 .6,-.84 .32,-.88 .12,-.62'],
  h: [1.0, '.14,1.9 .14,1.9 .14,0 .14,0 .14,.55 .34,.92 .58,1 .76,.8 .78,.3 .86,.04 1,.1'],
  i: [0.5, '.1,.8 .24,1 .24,1 .24,.3 .32,.04 .5,.1|.23,1.4 .26,1.47'],
  j: [0.5, '.1,.8 .26,1 .26,1 .26,-.45 .12,-.84 -.12,-.8|.25,1.4 .28,1.47'],
  k: [0.92, '.14,1.9 .14,1.9 .14,0 .14,0|.72,1 .18,.46 .18,.46 .8,0'],
  l: [0.45, '.14,1.9 .14,1.9 .14,.3 .22,.04 .42,.1'],
  m: [1.32, '.1,.8 .2,1 .2,1 .2,0 .2,0 .2,.6 .36,.94 .54,.98 .64,.7 .64,0 .64,0 .64,.6 .8,.94 .98,.98 1.08,.7 1.08,.3 1.16,.04 1.3,.1'],
  n: [1.0, '.1,.8 .2,1 .2,1 .2,0 .2,0 .2,.6 .38,.94 .6,.98 .74,.72 .74,.3 .82,.04 .98,.1'],
  o: [0.98, '.5,1 .22,.86 .1,.5 .24,.1 .5,0 .76,.14 .88,.5 .76,.88 .5,1 .5,1'],
  p: [1.0, '.1,.8 .2,1 .2,1 .2,-.88 .2,-.88 .2,.6 .4,.96 .64,.98 .84,.6 .74,.14 .48,0 .2,.14'],
  q: [0.95, '.74,.8 .48,1 .18,.8 .1,.42 .26,.06 .5,.03 .72,.3 .77,.98 .77,.98 .77,-.88'],
  r: [0.74, '.1,.8 .2,1 .2,1 .2,0 .2,0 .2,.6 .36,.92 .56,1 .72,.86'],
  s: [0.82, '.7,.82 .5,1 .26,.94 .2,.72 .42,.54 .64,.36 .62,.1 .4,0 .14,.14'],
  t: [0.68, '.3,1.5 .3,1.5 .3,.3 .38,.04 .52,0 .7,.12|.08,1 .6,1'],
  u: [1.0, '.1,.8 .2,1 .2,1 .2,.34 .3,.06 .5,.02 .7,.3 .76,1 .76,1 .76,.3 .84,.04 1,.1'],
  v: [0.88, '.08,1 .08,1 .44,0 .44,0 .82,1 .82,1'],
  w: [1.22, '.08,1 .08,1 .34,0 .34,0 .6,.9 .6,.9 .86,0 .86,0 1.14,1 1.14,1'],
  x: [0.88, '.1,1 .1,1 .78,0 .78,0|.78,1 .1,0'],
  y: [0.98, '.1,1 .1,1 .2,.34 .3,.06 .5,.02 .7,.3 .76,1 .76,1 .76,-.4 .6,-.84 .32,-.88 .12,-.62'],
  z: [0.9, '.12,1 .12,1 .78,1 .78,1 .12,0 .12,0 .82,0'],
  0: [1.0, '.5,1.6 .2,1.3 .12,.8 .22,.2 .5,0 .78,.2 .88,.8 .8,1.3 .5,1.6 .5,1.6'],
  1: [0.8, '.2,1.2 .5,1.6 .5,1.6 .5,0'],
  2: [0.95, '.16,1.2 .4,1.6 .7,1.4 .7,1 .14,0 .14,0 .84,0'],
  3: [0.95, '.16,1.4 .5,1.6 .76,1.3 .46,.86 .46,.86 .8,.5 .56,0 .14,.2'],
  4: [1.0, '.66,0 .66,0 .66,1.6 .66,1.6 .1,.5 .1,.5 .9,.5'],
  5: [0.95, '.76,1.6 .76,1.6 .22,1.6 .22,1.6 .18,.9 .5,1 .8,.6 .6,.06 .14,.14'],
  6: [0.95, '.7,1.6 .34,1.2 .14,.5 .3,.06 .6,.04 .8,.4 .6,.84 .3,.8 .16,.5'],
  7: [0.95, '.12,1.6 .12,1.6 .84,1.6 .84,1.6 .36,0'],
  8: [1.0, '.5,.86 .2,1.2 .5,1.6 .8,1.2 .5,.86 .16,.44 .5,0 .84,.44 .5,.86'],
  9: [0.95, '.82,1.1 .66,.78 .36,.78 .2,1.14 .44,1.56 .74,1.4 .84,1 .7,.3 .3,0'],
};
const MARKS = {                                           // punctuation: fixed in every hand, so the rhythm of a sentence survives
  '.': [0.4, [[[0.14, 0.02], [0.17, 0.06]]]], ',': [0.4, [[[0.2, 0.1], [0.12, -0.28]]]], ';': [0.4, [[[0.2, 0.1], [0.12, -0.28]], [[0.18, 0.7], [0.21, 0.74]]]],
  ':': [0.4, [[[0.16, 0.04], [0.19, 0.08]], [[0.16, 0.7], [0.19, 0.74]]]], '—': [1.3, [[[0.08, 0.48], [1.2, 0.48]]]], '–': [0.9, [[[0.08, 0.48], [0.8, 0.48]]]], '-': [0.55, [[[0.1, 0.46], [0.45, 0.46]]]],
  '’': [0.3, [[[0.2, 1.75], [0.1, 1.4]]]], '‘': [0.3, [[[0.1, 1.4], [0.2, 1.75]]]], "'": [0.3, [[[0.2, 1.75], [0.1, 1.4]]]],
  '“': [0.5, [[[0.1, 1.4], [0.2, 1.75]], [[0.3, 1.4], [0.4, 1.75]]]], '”': [0.5, [[[0.2, 1.75], [0.1, 1.4]], [[0.4, 1.75], [0.3, 1.4]]]],
  '?': [0.8, [[[0.14, 1.5], [0.36, 1.85], [0.64, 1.6], [0.44, 1.0], [0.4, 0.5]], [[0.4, 0.02], [0.43, 0.06]]]], '!': [0.4, [[[0.2, 1.85], [0.2, 0.5]], [[0.2, 0.02], [0.23, 0.06]]]],
  '(': [0.45, [[[0.36, 2.0], [0.14, 0.9], [0.36, -0.3]]]], ')': [0.45, [[[0.1, 2.0], [0.32, 0.9], [0.1, -0.3]]]], '…': [1.1, [[[0.14, 0.02], [0.17, 0.06]], [[0.5, 0.02], [0.53, 0.06]], [[0.86, 0.02], [0.89, 0.06]]]],
  '*': [0.5, [[[0.1, 1.5], [0.4, 1.8]], [[0.4, 1.5], [0.1, 1.8]]]], '@': [1.0, [[[0.62, 0.62], [0.42, 0.8], [0.3, 0.5], [0.5, 0.3], [0.64, 0.6], [0.7, 0.3], [0.9, 0.5], [0.8, 1.0], [0.44, 1.14], [0.12, 0.74], [0.2, 0.2], [0.56, 0], [0.86, 0.12]]]],
};
const K = 34;
const parse = s => s.trim().split(/\s+/).map(p => p.split(',').map(Number));
const SK = {};
for (const [ch, [w, d]] of Object.entries(RAW)) {
  const strokes = d.split('|').map(parse);
  SK[ch] = { w, main: resample(spline(strokes[0], 8), K), extra: strokes.slice(1) };
}

// ── the hands
export const HANDS = {
  claude: { name: 'Claude', slant: 0.22, nib: 0.62, contrast: 0.72, weight: 1, connect: true, asc: 0.3, desc: 0.24, loops: 0.35, dia: 0.22, pitch: 0.42, xr: 1, ascH: 1.9, descH: -0.9, round: 0.5, drift: 0, gap: 0.62, swash: 0.12 },
  codex: { name: 'Codex', slant: 0, nib: 0, contrast: 0.12, weight: 0.95, connect: false, asc: 0.22, desc: 0, loops: 0, dia: 0.26, pitch: 0.36, xr: 1.2, ascH: 1.6, descH: -0.5, round: 0.06, drift: 0, gap: 0.62, swash: 0, lattice: true, rule: true },
  antigravity: { name: 'Antigravity', slant: 0.4, nib: 0.9, contrast: 0.84, weight: 1.2, connect: true, asc: 0.27, desc: 0.36, loops: 0.85, dia: 0.3, pitch: 0.6, xr: 0.84, ascH: 2.5, descH: -1.45, round: 0.62, drift: 0.16, gap: 0.9, swash: 0.6 },
  archive: { name: 'The archive', slant: 0.1, nib: 0.38, contrast: 0.92, weight: 0.92, connect: true, asc: 0.24, desc: 0.3, loops: 0.1, dia: 0.15, pitch: 0.32, xr: 1.22, ascH: 1.75, descH: -0.8, round: 0.22, drift: 0, gap: 0.5, swash: 0.2, tilde: true },
};

// one letter of one hand: a ductus of down-strokes joined by hairlines
const cache = new Map();
function glyph(handId, ch) {
  const key = handId + ch; if (cache.has(key)) return cache.get(key);
  const H = HANDS[handId], r = rng(hash('asemic|' + key));
  if (H.lattice) {                                        // codex: a walk on a 3×3 lattice — a script that was designed, not written
    const cols = [0.06, 0.36, 0.66], rows = [0, 0.5, 1];
    let i = r.i(0, 2), j = r.pick([0, 2, 2, 1]); const c = [[cols[i], rows[j]]], seen = new Set([i + ',' + j]);
    const steps = r.pick([2, 3, 3, 4, 4, 5]);
    for (let k = 0; k < steps; k++) {
      const moves = [];
      for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
        const ni = i + di, nj = j + dj; if ((!di && !dj) || ni < 0 || ni > 2 || nj < 0 || nj > 2) continue;
        if (Math.abs(di) === 2 && Math.abs(dj) === 1 || Math.abs(dj) === 2 && Math.abs(di) === 1) continue;  // keep to orthogonals and true diagonals
        moves.push([ni, nj, seen.has(ni + ',' + nj) ? 0.15 : di && dj ? 0.7 : 1]);
      }
      let t = r() * moves.reduce((s, m) => s + m[2], 0), m = moves[0];
      for (const mv of moves) { t -= mv[2]; if (t <= 0) { m = mv; break; } }
      i = m[0]; j = m[1]; seen.add(i + ',' + j); c.push([cols[i], rows[j]]);
    }
    if (r.bool(H.asc)) { const top = c.reduce((a, p) => (p[1] > a[1] ? p : a)); const k = c.indexOf(top); c.splice(k + 1, 0, [top[0], H.ascH], [top[0], top[1]]); }  // a riser
    const g = { w: 0.86 + (r() - 0.5) * 0.12, main: resample(c, K), dia: null, hard: true };
    if (r.bool(H.dia)) g.dia = { type: r.pick(['dot', 'bar', 'ring']), x: r.pick(cols) + 0.02, y: r.bool(0.5) ? 1.4 : -0.42 };
    cache.set(key, g); return g;
  }
  const n = r.pick([1, 1, 2, 2, 2, 3]), adv = (0.3 + H.pitch * n) * (0.9 + r() * 0.2) * (H.connect ? 1 : 1.12);
  const c = [[0, H.connect ? 0.12 : 0.5]];
  for (let k = 0; k < n; k++) {
    const x = 0.22 + k * H.pitch;
    const top = r.bool(H.asc) ? H.ascH : r.bool(0.16) ? 0.62 : 1, bot = r.bool(H.desc) ? H.descH : 0;
    const bow = (r() - 0.5) * 2 * H.round, lean = (r() - 0.5) * 0.12;
    if (top > 1.2 && r.bool(H.loops)) c.push([x + 0.2, top * 0.62], [x + 0.1, top], [x - 0.08, top * 0.8]);       // ascender loop
    else if (H.round < 0.1) c.push([x, top], [x, top]);                                                           // a hard corner
    else c.push([x - 0.06, top * 0.86], [x + lean, top]);
    if (H.bar && r.bool(H.bar)) c.push([x + 0.26, top], [x + 0.26, top], [x, top], [x, top]);                    // codex: a ruled flag
    c.push([x + bow * 0.34, (top + bot) / 2 + (r() - 0.5) * 0.2]);
    if (bot < -0.2 && r.bool(H.loops + 0.3)) c.push([x + lean, bot * 0.8], [x - 0.22, bot], [x - 0.2, bot * 0.4]); // descender loop
    else if (H.round < 0.1) c.push([x, bot], [x, bot]);
    else c.push([x + lean * 0.5, bot + 0.04], [x + 0.14, bot + 0.02]);
  }
  c.push([adv, H.connect ? 0.12 : 0.02]);
  const g = { w: adv, main: resample(spline(c, 6), K), dia: null };
  if (r.bool(H.dia)) g.dia = { type: H.tilde ? 'tilde' : r.pick(H.connect ? ['dot', 'acute', 'breve', 'dots'] : ['dot', 'bar', 'ring']), x: adv * r.f(0.3, 0.6), y: 1.38 + r() * 0.2 };
  cache.set(key, g); return g;
}

const W = 640;
export function draw(target, data, options) {
  const o = opts(options, { resolve: 0, xh: 12, lead: 3.5, height: 400, margin: 26 });
  const text = String(data.text || ''), handId = HANDS[data.hand] ? data.hand : 'archive', H = HANDS[handId];
  const icon = (o.size || W) < 60;
  const HT = icon ? W : o.height, P = pen(target, { ...o, width: W, height: HT });
  const xh = icon ? 130 : o.xh * H.xr, lead = xh * o.lead / Math.sqrt(H.xr) * Math.max(1, (H.ascH - H.descH) / 3.1), base = xh * 0.2 * H.weight, floor = P.px * 0.7;
  const words = icon ? [text.split(/\s+/).sort((a, b) => b.length - a.length)[0].slice(0, 3)] : text.split(/\s+/).filter(Boolean);
  let cx = o.margin, cy = icon ? W * 0.62 : o.margin + xh * 2.2, wi = 0;
  const fills = [], ghost = [], dots = [], ruled = new Map();
  const nib = H.nib;
  // a run of pen-down points (in glyph units) → a swelling stroke on the page
  const emit = (run, ox, oy, fade = 1) => {
    if (run.length < 2) return;
    const pts = run.map(p => [ox + (p[0] + H.slant * p[1]) * xh, oy - p[1] * xh]);
    const wd = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], th = Math.atan2(b[1] - a[1], b[0] - a[0]);
      return Math.max(floor, base * (1 - H.contrast + H.contrast * Math.abs(Math.sin(th + nib)))) * fade;
    });
    for (let i = 1; i < wd.length - 1; i++) wd[i] = (wd[i - 1] + wd[i] * 2 + wd[i + 1]) / 4;
    wd[0] *= 0.6; wd[wd.length - 1] *= 0.45;
    fills.push(dSwell(pts, wd, pts.length < 400));
  };
  for (const word of words) {
    // measure, then break the line if needed
    const letters = [...word].map((ch, li) => {
      const lc = ch.toLowerCase(), isCap = ch !== lc, hv = hash(word + '|' + li + '|' + wi) % 1000 / 1000;
      const rz = MARKS[ch] ? 1 : smooth(clamp((o.resolve - hv * 0.68) / 0.32));
      if (MARKS[ch]) return { mark: MARKS[ch], w: MARKS[ch][0], rz: 1 };
      const A = glyph(handId, lc), R = SK[lc];
      if (!R) return { A, R: A, w: A.w, rz: 0, cap: isCap };
      return { A, R, w: lerp(A.w, R.w + (H.connect ? 0.02 : 0.16), rz) * (isCap ? 1.3 : 1), rz, cap: isCap };
    });
    const ww = letters.reduce((s, l) => s + l.w, 0) * xh;
    if (cx + ww > W - o.margin && cx > o.margin) { cx = o.margin; cy += lead; }
    if (cy > HT - o.margin * 0.6) break;
    const dy = H.drift ? Math.sin(wi * 1.7 + (hash(word) % 10)) * H.drift * xh : 0;
    let x = cx, run = [], runX = x;
    const flush = () => { emit(run, runX, cy + dy); run = []; };
    letters.forEach((L, li) => {
      if (L.mark) { flush(); for (const st of L.mark[1]) emit(st.length > 2 ? spline(st, 6) : st, x, cy + dy); x += L.w * xh; return; }
      const sc = L.cap ? 1.3 : 1, off = (x - runX) / xh;
      const M = L.A.main.map((p, i) => [(lerp(p[0], L.R.main[i][0], L.rz)) * sc, lerp(p[1], L.R.main[i][1], L.rz) * sc]);
      // join to the previous letter when the pen is already near the baseline on its way right
      const prev = run[run.length - 1], joinable = H.connect && prev && prev[1] < 0.62 && prev[1] > -0.25 && M[0][1] < 1.25 && (off + M[0][0] - prev[0]) > -0.12 && (off + M[0][0] - prev[0]) < 0.7;
      if (!joinable) { flush(); runX = x; }
      const o2 = (x - runX) / xh;
      for (const p of M) run.push([p[0] + o2, p[1]]);
      // crosses and dots of the real letter grow in as it resolves; the hand's own diacritics fade out
      if (L.R.extra && L.rz > 0.35) for (const st of L.R.extra) { const k = (L.rz - 0.35) / 0.65, mx = (st[0][0] + st[st.length - 1][0]) / 2; emit(st.map(p => [(mx + (p[0] - mx) * k) * sc + o2, p[1] * sc]), runX, cy + dy, 0.9 * k + 0.1); }
      const dia = L.A.dia;
      if (dia && L.rz < 0.9) {
        const f = 1 - L.rz, gx = x + (dia.x + H.slant * dia.y) * xh, gy = cy + dy - dia.y * xh, u = xh * 0.16;
        if (dia.type === 'dot') dots.push([gx, gy, base * 0.62 * f]);
        else if (dia.type === 'dots') dots.push([gx - u, gy, base * 0.5 * f], [gx + u, gy, base * 0.5 * f]);
        else if (dia.type === 'ring') ghost.push([dCircle(gx, gy, u * 0.9), f]);
        else { const st = dia.type === 'acute' ? [[-0.1, -0.1], [0.16, 0.2]] : dia.type === 'breve' ? [[-0.2, 0.12], [0, -0.06], [0.2, 0.12]] : dia.type === 'tilde' ? [[-0.3, 0], [-0.1, 0.12], [0.12, -0.04], [0.34, 0.1]] : [[-0.24, 0], [0.24, 0]]; emit((st.length > 2 ? spline(st, 5) : st).map(p => [(gx - runX) / xh + p[0] - H.slant * (dia.y + p[1]), dia.y + p[1]]), runX, cy + dy, f); }
      }
      x += L.w * xh;
    });
    // a swash on some word endings, in the hands that have one
    if (H.swash && o.resolve < 0.6 && run.length && hash(word + 'sw') % 100 < H.swash * 100 && word.length > 2 && !MARKS[word[word.length - 1]]) {
      const e = run[run.length - 1], f = 1 - o.resolve / 0.6;
      for (const p of spline([[e[0] + 0.25 * f, e[1] + 0.1], [e[0] + 0.7 * f, e[1] + 0.55 * f], [e[0] + 0.3 * f, e[1] + 1.2 * f], [e[0] - 0.4 * f, e[1] + 1.5 * f]], 6)) run.push(p);
    }
    flush();
    ruled.set(cy, [ruled.has(cy) ? ruled.get(cy)[0] : cx, x]);
    cx = x + H.gap * xh; wi++;
  }
  P.fill(fills.join(''));
  if (H.rule && !icon) P.stroke([...ruled].map(([y, [a, b]]) => dLine(a - xh * 0.2, y + xh * 0.22, b + xh * 0.1, y + xh * 0.22)).join(''), Math.max(floor, base * 0.22), { o: 0.55 });
  for (const [d, f] of ghost) P.stroke(d, base * 0.35, { o: f });
  for (const [x, y, rr] of dots) P.fill(dCircle(x, y, Math.max(0.1, rr)));
  return P.end();
}

const SAMPLE = 'A blank is not experienced as empty, and will not be read as empty.';
export const meta = {
  id: 'asemic', n: 'V', title: 'Asemic hands', kicker: 'Four scripts that can be deciphered',
  blurb: 'Each agent writes its unread memory in a hand of its own, and the archive keeps a clerk’s hand for what nobody has opened. The script is not noise: every letter of the alphabet has one fixed ductus in each hand, so a word keeps its shape, a repeated word repeats, and length, rhythm and punctuation are true. Decipherment is a single parameter. Ines’s own words are never set in it.',
  legend: [
    ['a word-shape', 'the word itself: same letters, same strokes, in that hand'],
    ['letter', 'one to three down-strokes joined by hairlines (Codex: a 2–5 step walk on a lattice); ascenders, descenders, loops and bows fixed per letter and hand'],
    ['punctuation', 'kept as written, in every hand'],
    ['hand', 'whose memory it is — Claude: round chancery · Codex: unjoined letters walked on a 3×3 lattice, sitting on a ruled line · Antigravity: steep, looped, drifting off the line · the archive: compressed clerk’s hand with abbreviation strokes'],
    ['thick and thin', 'direction of the stroke against a fixed nib angle'],
    ['resolve', '0: sealed · 1: read. Letters cross over one at a time, in an order fixed by the word'],
    ['marks above', 'belong to the hand, and fall away as a letter is read'],
  ],
  box: [W, 400],
  fullBox: o => [W, o.height || 400],
  styles: ['pen'],
  controls: [{ key: 'resolve', label: 'resolve', type: 'range', min: 0, max: 1, step: 0.01, value: 0 }, { key: 'xh', label: 'size', type: 'range', min: 4, max: 26, step: 0.5, value: 12 }],
  items: A => [].concat(...['claude', 'codex', 'antigravity', 'archive'].map(hd => [{ id: hd + '|sample', label: HANDS[hd].name + ' — the thesis of d-01' }])).concat(A.summons.map(s => ({ id: s.agent + '|' + s.id, label: `${s.id} · ${s.agent} — gloss` })), A.agents.map(a => ({ id: a.id + '|self', label: a.short + ' — on itself' }))),
  data: (A, id) => {
    const [hand, ref] = String(id).split('|');
    if (ref === 'sample' || !ref) return { hand, text: A.get('d-01').thesis };
    if (ref === 'self') return { hand, text: hand === 'archive' ? A.get('cx-u-01').text : A.agent(hand).self };
    if (ref.startsWith('w:')) return { hand, text: ref.slice(2) };
    const s = A.get(ref); return { hand, text: s && s.residue ? s.residue.gloss : SAMPLE };
  },
  plate: A => ({
    cols: 4, capH: 26, gap: 18, box: [W, 400],
    cells: [
      ...['claude', 'codex', 'antigravity', 'archive'].map(hd => ({ item: hd + '|sample', options: { height: 400, xh: 15.5, margin: 20 }, caption: `the hand of ${HANDS[hd].name === 'The archive' ? 'the archive' : HANDS[hd].name}` })),
      ...['claude', 'codex', 'antigravity', 'archive'].map(hd => ({ item: hd + '|self', options: { height: 400, xh: 8.4, lead: 3.3, margin: 20 }, caption: `${hd === 'archive' ? 'the archive' : HANDS[hd].name}, a paragraph` })),
      ...[0.35, 0.6, 0.85, 1].map(rz => ({ item: 'claude|s-01', options: { height: 400, xh: 14.5, resolve: rz, margin: 20 }, caption: `Claude’s gloss on Melville’s footnote, resolve ${rz}` })),
    ],
  }),
  icon: A => ({ item: 'antigravity|w:sea' }),
};
