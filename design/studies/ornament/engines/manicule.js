// manicule.js — the reader's marginal hand: pointing fists, nota marks, daggers, signes de renvoi.
// One sign per annotation, in three hands (pen, engraved, pixel).   draw(target, signData, options)
import { pen, opts, hash, rng, noise, TAU, clamp, dSwell, dCurve, dPoly, dCircle, spline, Mask } from '../lib/core.js';

const BW = 200, BH = 100;

// ---- a sign is a list of primitives: strokes {p, w, prof?, thin?}, dots {c, r}, fills {f}, hulls {hull} (for shading)
const S = (out, pts, w = 3, x = {}) => out.push({ p: pts.length > 2 && !x.straight ? spline(pts, 8, !!x.closed) : pts, w, ...x });
const D = (out, x, y, r) => out.push({ c: [x, y], r });
const circlePts = (cx, cy, r, n = 20) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(i / n * TAU), cy + r * Math.sin(i / n * TAU)]);

function hand(out, L, cuff, buttons, loops) {
  const W = 88, T = W + 62 + L, HW = 1.5;
  S(out, [[W, 35], [W + 12, 33], [W + 22, 31.5]], HW);
  S(out, [[W + 22, 31.5], [W + 30, 24], [W + 42, 19.5], [W + 53, 20], [W + 57.5, 23.5], [W + 53, 27], [W + 43, 29], [W + 37, 33.5]], HW);          // thumb
  S(out, [[W + 39, 34.5], [W + 50, 36], [T - 10, 37.2], [T - 3, 38.4], [T, 41.2], [T - 3, 44.2], [T - 10, 45.4], [W + 52, 46.2], [W + 44, 46]], HW); // index
  S(out, [[T - 9.5, 38.8], [T - 5, 39.4], [T - 2.4, 41.2]], 0.7, { thin: 1 });                                                                 // the nail
  S(out, [[W + 44, 46], [W + 51, 47.5], [W + 53.5, 51.5], [W + 50, 55.5], [W + 41, 55.5]], HW);
  S(out, [[W + 47, 56.2], [W + 50.5, 59.5], [W + 48, 63.5], [W + 39, 63.6]], HW);
  S(out, [[W + 44.5, 64.2], [W + 46.5, 67.5], [W + 43, 71], [W + 34, 70.6]], HW);
  S(out, [[W + 34, 70.6], [W + 18, 69.4], [W, 66]], HW);
  S(out, [[W + 27, 39], [W + 31.5, 46], [W + 30, 54]], 0.7, { thin: 1 });
  S(out, [[W + 43, 49.5], [W + 46, 51.5]], 0.6, { thin: 1 }); S(out, [[W + 41, 58.6], [W + 44, 60]], 0.6, { thin: 1 });
  out.push({ hull: [[W, 35], [W + 12, 33], [W + 22, 31.5], [W + 30, 24], [W + 42, 19.5], [W + 53, 20], [W + 57.5, 23.5], [W + 53, 27], [W + 43, 29], [W + 39, 34.5], [T - 10, 37.2], [T, 41.2], [T - 10, 45.4], [W + 51, 47.5], [W + 53.5, 51.5], [W + 50, 55.5], [W + 50.5, 59.5], [W + 48, 63.5], [W + 46.5, 67.5], [W + 43, 71], [W + 34, 70.6], [W + 18, 69.4], [W, 66]] });
  // the cuff, one cut per work
  const sx = W - (cuff === 2 ? 14 : 8), ex = W - 46;
  if (cuff === 3) {                                                                 // bare wrist trailing into the pen
    S(out, [[W, 35], [W - 16, 37.5], [W - 34, 36.5], [W - 44, 40]], HW); S(out, [[W, 66], [W - 16, 64], [W - 34, 65.5], [W - 46, 62]], HW);
    out.push({ hull: [[W, 35], [W - 16, 37.5], [W - 34, 36.5], [W - 44, 40], [W - 46, 62], [W - 34, 65.5], [W - 16, 64], [W, 66]] });
  } else {
    if (cuff === 1) { for (let i = 0; i < 5; i++) { const y0 = 31 + i * 7.6; S(out, [[W - 3, y0], [W + 2.6, y0 + 1.6], [W + 3, y0 + 5.6], [W - 3, y0 + 7.6]], 1.1); S(out, [[W - 6, y0 + 1], [W - 3, y0 + 3.8], [W - 6, y0 + 6.6]], 0.6, { thin: 1 }); } S(out, [[W - 8, 30], [W - 8, 70.5]], HW, { straight: 1 }); }
    else { S(out, [[W, 33], [W + 1.2, 50], [W, 68]], HW); S(out, [[sx, 30.5], [sx + 1.2, 50], [sx, 70.5]], HW); S(out, [[W, 33], [sx, 30.5]], 1, { straight: 1 }); S(out, [[W, 68], [sx, 70.5]], 1, { straight: 1 }); }
    S(out, [[sx, 30.5], [W - 28, 27.5], [ex, 29.5]], HW); S(out, [[sx, 70.5], [W - 28, 73.5], [ex, 71.5]], HW); S(out, [[ex, 29.5], [ex + 5.5, 50], [ex, 71.5]], HW);
    out.push({ hull: [[W, 33], [sx, 30.5], [W - 28, 27.5], [ex, 29.5], [ex + 5.5, 50], [ex, 71.5], [W - 28, 73.5], [sx, 70.5], [W, 68]] });
    const nb = clamp(buttons, 0, 6); for (let i = 0; i < nb; i++) D(out, cuff === 2 ? W - 7 : W - 15 - i * 4.6, cuff === 2 ? 50 + (i - (nb - 1) / 2) * 5.6 : 50, 1.25);
    for (let i = 0; i < 3; i++) S(out, [[sx - 3, 38 + i * 10], [W - 26, 36.5 + i * 11], [ex + 6, 38 + i * 10]], 0.55, { thin: 1 });
  }
  if (loops > 0) {                                                                  // the flourish: one loop per sixty characters of note
    const n = Math.min(4, loops), pts = [[ex + 5.5, 50]], x0 = ex + 2, y0 = 54;
    for (let t = 0; t <= n + 0.35; t += 0.06) { const r = 4.2 * (1 - t / (n + 2)); pts.push([x0 - (8.6 * t - r * Math.sin(TAU * t)), y0 + r * (1 - Math.cos(TAU * t)) * 1.5 + t * 1.2]); }
    out.push({ p: pts, w: 1.15, fade: 1 });
  }
}

const asterisk = (out, cx, cy, r) => { for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + i * TAU / 6; S(out, [[cx + Math.cos(a) * r * 0.12, cy + Math.sin(a) * r * 0.12], [cx + Math.cos(a) * r, cy + Math.sin(a) * r]], 1, { straight: 1, prof: t => r * 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.78 + 0.1)), 0.8) }); } };
const dagger = (out, cx, top, bot, dbl) => {
  if (dbl) S(out, [[cx, top + 5], [cx, bot]], 1, { straight: 1, prof: t => 0.6 + 2.1 * Math.sin(Math.PI * t) }); else S(out, [[cx, top + 5], [cx, bot]], 1, { straight: 1, prof: t => 0.3 + 2.7 * Math.pow(1 - t, 0.75) });
  const g = y => S(out, [[cx - 9.5, y], [cx + 9.5, y]], 1, { straight: 1, prof: t => 0.55 + 1.5 * Math.pow(Math.abs(2 * t - 1), 2) });
  g(top + 14); if (dbl) g(bot - 14); D(out, cx, top + 3, 2.5); if (dbl) D(out, cx, bot + 1, 2.5);
};
const brace = (out, x, h) => S(out, [[x + 9, 50 - h], [x + 2.5, 50 - h + 2.5], [x + 1.5, 50 - h / 2], [x, 50 - 5], [x - 6.5, 50], [x, 50 + 5], [x + 1.5, 50 + h / 2], [x + 2.5, 50 + h - 2.5], [x + 9, 50 + h]], 2.6);
const renvoi = (out, form, cx, cy, r, w) => {
  if (form === 0) { S(out, circlePts(cx, cy, r), w, { closed: 0, straight: 1 }); D(out, cx, cy, r * 0.22); }
  else if (form === 1) { S(out, [[cx - r, cy - r], [cx + r, cy + r]], w, { straight: 1 }); S(out, [[cx + r, cy - r], [cx - r, cy + r]], w, { straight: 1 }); for (let i = 0; i < 4; i++) D(out, cx + Math.cos(i * TAU / 4) * r * 0.82, cy + Math.sin(i * TAU / 4) * r * 0.82, r * 0.17); }
  else if (form === 2) { S(out, [[cx + r * 0.6, cy - r], [cx - r * 0.6, cy + r]], w, { straight: 1 }); D(out, cx - r * 0.62, cy - r * 0.5, r * 0.2); D(out, cx + r * 0.62, cy + r * 0.5, r * 0.2); }
  else if (form === 3) { S(out, [[cx - r, cy], [cx + r, cy]], w, { straight: 1 }); S(out, [[cx, cy - r], [cx, cy + r]], w, { straight: 1 }); for (let i = 0; i < 4; i++) D(out, cx + Math.cos(i * TAU / 4 + TAU / 8) * r * 0.72, cy + Math.sin(i * TAU / 4 + TAU / 8) * r * 0.72, r * 0.16); }
  else { D(out, cx, cy - r * 0.5, r * 0.3); D(out, cx - r * 0.66, cy + r * 0.62, r * 0.3); D(out, cx + r * 0.66, cy + r * 0.62, r * 0.3); S(out, [[cx - r, cy - r * 1.2], [cx + r, cy - r * 1.2]], w * 0.9, { straight: 1 }); }
};

function build(d) {
  const out = [];
  const k = d.kind === 'mark' ? d.mark : d.kind, nl = d.noteLen || 0, ql = d.quoteLen || 60, links = d.links || 0;
  if (k === 'highlight' || k === 'index') hand(out, clamp(ql / 5, 4, 44), d.cuff ?? 0, d.motifs ?? 2, Math.ceil(nl / 60));
  else if (k === 'note' || k === 'bracket') {
    const h = 10 + Math.min(19, (k === 'bracket' ? 190 : nl) / 12), x = k === 'bracket' ? 100 : 84; brace(out, x, h);
    if (k === 'note') { S(out, [[x + 20, 60], [x + 20, 40]], 3, { straight: 1 }); S(out, [[x + 20, 40], [x + 34, 60]], 3, { straight: 1 }); S(out, [[x + 34, 60], [x + 34, 40]], 3, { straight: 1 }); S(out, circlePts(x + 43, 43, 3.1, 14), 1.5, { straight: 1 }); S(out, [[x + 39, 50.5], [x + 43, 49], [x + 47, 50.5]], 1.2); for (let i = 0; i < Math.min(3, links); i++) D(out, x + 22 + i * 6, 68, 1.5); }
  } else if (k === 'question') {
    const s = 0.82 + Math.min(0.45, nl / 420), m = p => [100 + (p[0] - 100) * s, 48 + (p[1] - 48) * s];
    S(out, [[89, 40], [92, 30], [101.5, 25], [111, 29], [112.5, 38], [105, 46], [100.5, 53], [100.5, 59]].map(m), 3.4); D(out, ...m([100.5, 69]), 2.9 * s);
    if (links) S(out, [[84, 22], [89, 17.5], [94, 21], [99, 16.5]].map(m), 1.6);
  } else if (k === 'objection' || k === 'dagger' || k === 'ddagger') dagger(out, 100, 50 - (16 + Math.min(12, nl / 18)), 50 + 12 + Math.min(18, nl / 12), k === 'ddagger' || links > 0);
  else if (k === 'crossref') {
    const f = hash(d.to || d.id) % 5; renvoi(out, f, 78, 50, 12, 3); const n = clamp(links, 1, 4);
    for (let i = 0; i < 3 + n * 2; i++) D(out, 98 + i * (30 / (2 + n * 2)), 50, 0.9);
    renvoi(out, f, 140, 50, 8, 2);
  } else if (k === 'asterisk') asterisk(out, 100, 50, 22);
  else if (k === 'asterism') { asterisk(out, 100, 34, 13); asterisk(out, 84, 62, 13); asterisk(out, 116, 62, 13); }
  else if (k === 'section') { S(out, [[108, 31], [101, 25.5], [93.5, 29], [93, 37], [103, 45.5], [107.5, 53.5], [103, 60.5], [98, 62]], 3.6); S(out, [[92, 69], [99, 74.5], [106.5, 71], [107, 63], [97, 54.5], [92.5, 46.5], [97, 39.5], [102, 38]], 3.6); }
  else if (k === 'pilcrow') { out.push({ f: circlePts(96, 38, 10.5, 24) }); S(out, [[102.5, 27.5], [102.5, 76]], 3, { straight: 1, prof: () => 2.6 }); S(out, [[110.5, 27.5], [110.5, 76]], 3, { straight: 1, prof: () => 2.6 }); S(out, [[94, 28], [116, 28]], 1, { straight: 1, prof: () => 1.4 }); }
  else if (k === 'hedera') {
    const leaf = []; for (let i = 0; i <= 48; i++) { const t = i / 48 * TAU, hx = 16 * Math.pow(Math.sin(t), 3), hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); leaf.push([108 - hy * 0.92, 50 + hx * 0.86]); }
    out.push({ f: leaf }); S(out, [[104, 50], [95, 44], [84, 41], [74, 45], [70, 54], [75, 62], [83, 62], [86, 55], [81, 51]], 2, { fade: 1 }); S(out, [[105, 50], [114, 50], [122, 50]], 0.8, { thin: 1, paper: 1 }); S(out, [[110, 50], [114, 44]], 0.8, { thin: 1, paper: 1, straight: 1 }); S(out, [[110, 50], [114, 56]], 0.8, { thin: 1, paper: 1, straight: 1 });
  } else if (k === 'obelus') { S(out, [[80, 50], [120, 50]], 1, { straight: 1, prof: t => 1.2 + 2.6 * Math.sin(Math.PI * t) }); D(out, 100, 39, 3); D(out, 100, 61, 3); }
  return out;
}

export function draw(target, d, options) {
  const o = opts(options, { style: 'pen', flip: false });
  const P = pen(target, { ...o, width: BW, height: BH });
  const prims = build(d), lod = P.lod, nz = noise(hash(d.id || 'm') + (o.seed | 0)), isHand = prims.some(q => q.hull), sc = isHand ? 1 : 1.5;
  const fx = p => { const x = 100 + (p[0] - 100) * sc; return [o.flip ? BW - x : x, 50 + (p[1] - 50) * sc]; };
  if (o.style === 'pixel' || (lod < 1 && o.style !== 'engraved' && !isHand)) {
    const q = lod < 1 ? 5 : 2.5, m = new Mask(BW, BH, q);
    for (const s of prims) {
      if (s.hull) { if (lod < 1) m.poly(s.hull.map(fx)); continue; }
      if (s.c) m.disc(...fx(s.c), Math.max(q * 0.72, s.r * sc)); else if (s.f) m.poly(s.f.map(fx));
      else if (!s.paper && !(lod < 1 && s.thin)) m.stroke(s.p.map(fx), Math.max(q * 0.56, (s.prof ? 1.5 : s.w * 0.42) * sc));
    }
    P.fill(m.dRuns(0, lod < 1 ? 0 : 0.14)); return P.end();
  }
  if (lod < 1 && isHand) { for (const s of prims) if (s.hull) P.fill(dPoly(s.hull.map(fx), true)); return P.end(); }
  const pen_ = o.style === 'pen', nib = 0.62, wob = pen_ ? 0.45 : 0;
  const widths = (s, pts) => pts.map((p, i) => {
    const t = i / (pts.length - 1); if (s.prof) return s.prof(t) * 2 * sc;
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const end = s.fade ? Math.min(1, t * 8) * Math.pow(1 - t, 0.7) + 0.12 : 0.55 + 0.45 * Math.min(1, Math.min(t, 1 - t) * 7);
    return s.w * sc * (s.thin ? 0.8 : 0.34 + 0.86 * Math.abs(Math.sin(ang - nib))) * end;
  });
  const fills = [], hair = [], inl = [], dots = [];
  if (!pen_ && isHand) {                                                            // engraved: hatch the turned-away side of hand and sleeve
    const m = new Mask(BW, BH, 1); for (const s of prims) if (s.hull) m.poly(s.hull.map(fx), 1);
    const top = new Float32Array(BW + 2).fill(-1), bot = new Float32Array(BW + 2).fill(-1);
    for (let x = 0; x <= BW; x++) for (let y = 0; y <= BH; y++) if (m.get(x, y)) { if (top[x] < 0) top[x] = y; bot[x] = y; }
    for (let c = -40; c < BH + 60; c += 1.9) { let run = [], wd = []; const end = () => { if (run.length > 2) fills.push(dSwell(run, wd, false)); run = []; wd = []; };
      for (let x = 0; x <= BW; x += 1.3) { const y = c - x * 0.34, xi = Math.round(x); if (!m.get(x, y) || top[xi] < 0) { end(); continue; } const sh = (y - top[xi]) / Math.max(6, bot[xi] - top[xi]); if (sh < 0.52) { end(); continue; } run.push([x, y]); wd.push(0.2 + 0.85 * (sh - 0.52) / 0.48); } end(); }
  }
  for (const s of prims) {
    if (s.hull) continue;
    if (s.c) { dots.push([fx(s.c), s.r * sc]); continue; }
    if (s.f) { fills.push(dCurve(s.f.map(fx), true)); continue; }
    let pts = s.p.map(fx); if (wob) pts = pts.map(p => [p[0] + nz(p[0] * 0.09, p[1] * 0.09) * wob - wob / 2, p[1] + nz(p[1] * 0.09 + 7, p[0] * 0.09) * wob - wob / 2]);
    if (s.paper) { inl.push(dPoly(pts)); continue; }
    if (!pen_ && isHand) { hair.push([dPoly(pts), s.thin ? 0.45 : 0.75]); continue; }
    if (!pen_ && s.thin) { hair.push([dPoly(pts), 0.5]); continue; }
    fills.push(dSwell(pts, widths(s, pts), false));
    if (!pen_ && !s.thin && !s.fade && (s.prof || s.w >= 2.5)) inl.push(dPoly(pts.slice(2, -2)));
  }
  P.fill(fills.join(''));
  for (const [dd, w] of hair) P.stroke(dd, w);
  for (const [c, r] of dots) P.fill(dCircle(c[0], c[1], r));
  P.flush();
  if (inl.length) P.stroke(inl.join(''), o.style === 'pen' ? 0.8 : 0.55, { color: 'paper' });
  return P.end();
}

export function signOf(A, id) {
  if (String(id).startsWith('mark:')) return { id, kind: 'mark', mark: id.slice(5), cuff: 0, motifs: 3, noteLen: 130, quoteLen: 110 };
  const a = A.get(id) || A.annotations.find(x => x.id === id) || A.annotations[0];
  return { id: a.id, kind: a.kind, quoteLen: (a.quote || '').length, noteLen: (a.note || '').length, motifs: (a.motifs || []).length, links: (a.links || []).length, to: (a.links || [])[0], cuff: hash(a.workId || 'w') % 4, date: a.date };
}

const MARKS = [['index', 'index'], ['asterisk', 'asterisk'], ['asterism', 'asterism'], ['dagger', 'obelisk'], ['ddagger', 'double obelisk'], ['section', 'section'], ['pilcrow', 'pilcrow'], ['hedera', 'hedera'], ['bracket', 'brace'], ['obelus', 'obelus']];
const short = (s, n = 34) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);

export const meta = {
  id: 'manicule', n: 'XI', title: 'The marginal hand', kicker: 'Manicules, renvois and the alphabet of annotation',
  blurb: 'Readers have always drawn in margins: a fist with one long finger, a dagger against a doubtful line, a pair of matching signs tying a note to its place. Here each of the 114 annotations cuts its own sign. The kind chooses the sign; what was marked and what was said about it set its proportions. Three hands are provided, because a reading page, an engraved plate and a 16-pixel gutter need different ink.',
  legend: [
    ['pointing hand', 'a highlight. Length of the finger ← length of the passage marked'],
    ['its cuff', 'one of four cuts, fixed by the work; buttons ← motifs on the annotation'],
    ['flourish from the sleeve', 'a note was attached: one loop per sixty characters'],
    ['brace and N°', 'a note. Height of the brace ← length of the note'],
    ['query', 'a question, larger the longer it runs'],
    ['obelisk', 'an objection. Blade ← length of the objection; doubled if it cites something'],
    ['paired signs joined by points', 'a cross-reference: the sign is chosen by its target, so the same sign recurs wherever that target is cited'],
    ['pen · engraved · pixel', 'the same skeleton written with a slanted nib, cut and shaded, or set on a 2.5-unit grid'],
  ],
  box: [BW, BH],
  styles: ['pen', 'engraved', 'pixel'],
  controls: [{ key: 'flip', label: 'point left', type: 'check', value: false }],
  items: A => A.annotations.map(a => ({ id: a.id, label: a.kind + ' — ' + short(a.quote || a.note || a.id, 40) })).concat(MARKS.map(m => ({ id: 'mark:' + m[0], label: 'mark — ' + m[1] }))),
  data: (A, id) => signOf(A, id),
  plate: A => {
    const kinds = ['highlight', 'note', 'question', 'objection', 'crossref'], first = k => A.annotations.filter(a => a.kind === k).sort((a, b) => (b.note || '').length - (a.note || '').length)[1] || A.annotations.find(a => a.kind === k);
    const cells = [];
    for (const st of ['pen', 'engraved', 'pixel']) for (const k of kinds) cells.push({ item: first(k).id, options: { style: st }, caption: st === 'pen' ? k : k + ', ' + st });
    const pick = [], take = (k, n) => { const l = A.annotations.filter(a => a.kind === k); for (let i = 0; i < n; i++) pick.push(l[Math.floor(i * (l.length - 1) / Math.max(1, n - 1))]); }; take('highlight', 9); take('note', 5); take('question', 3); take('objection', 5); take('crossref', 4); pick.sort((a, b) => (a.date < b.date ? -1 : 1));
    for (const a of pick) cells.push({ item: a.id, options: { style: 'pen' }, caption: short(a.quote || a.note || '', 30) });
    MARKS.forEach((m, i) => cells.push({ item: 'mark:' + m[0], options: { style: i % 2 ? 'pen' : 'engraved' }, caption: m[1] }));
    kinds.forEach(k => cells.push({ item: first(k).id, options: { style: 'pixel' }, px: 32, caption: k + ' at 32 px' }));
    return { cols: 8, rows: 7, capH: 22, gap: 2, cells };
  },
  icon: A => ({ item: 'mark:index' }),
};
