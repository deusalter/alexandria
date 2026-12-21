// sigil.js — seals from names. Three agents, one author, and an ex-libris for every work.
// draw(target, { name, form, … }, options)     form: 'ring' | 'chop' | 'open' | 'device' | 'exlibris'
import { pen, opts, rng, hash, TAU, lerp, clamp, dCircle, dLine, dPoly, dCurve, dSwell, dArc, taper, polar, spline } from '../lib/core.js';

const S = 200, C = 100;
const VOWEL = 'AEIOUY';

// Bruno's wheel: the alphabet on a ring (vowels on an inner ring); a name is the path through its letters.
function wheel(name, r, turn = 0) {
  const L = [...name.toUpperCase().replace(/[^A-Z]/g, '')].filter((c, i, a) => c !== a[i - 1]);
  return L.map(c => { const i = c.charCodeAt(0) - 65; return polar(C, C, VOWEL.includes(c) ? r * 0.46 : r, -Math.PI / 2 + turn + i * TAU / 26); });
}
const FORM = { claude: 'ring', codex: 'chop', antigravity: 'open', ines: 'device' };
const FRAME = { novel: 'oval', poetry: 'circle', essays: 'tablet', philosophy: 'lozenge', theology: 'lozenge', 'natural history': 'hex', 'history of science': 'hex', cartography: 'shield', 'memory arts': 'octagon', journal: 'tablet', letters: 'oval', scripture: 'arch', drama: 'circle', travel: 'shield', art: 'octagon', criticism: 'tablet', reference: 'hex', archive: 'shield' };

export function sealOf(A, id) {
  const x = A.get(id);
  if (FORM[id]) return { id, form: FORM[id], name: id === 'ines' ? 'Ines Varley' : x.name, legend: id === 'ines' ? 'INES VARLEY · LEITH' : (x.name + ' · ' + x.temperament).toUpperCase(), since: id === 'ines' ? 1980 : 2025 };
  if (x && x.authorSort) return { id, form: 'exlibris', name: x.short, frame: FRAME[x.kind] || 'oval', legend: 'EX LIBRIS I. V.', surname: (x.authorSort || x.author || x.short).split(',')[0], n: Math.max(3, (x.motifs || []).length + 1), foot: x.yearLabel.length < 14 ? x.yearLabel : String(x.year), ticks: x.timesRead, own: id === 'w-tide-machine' };
  return { id, form: 'exlibris', name: String(id), frame: 'oval', legend: 'EX LIBRIS', foot: '', ticks: 0 };
}

function frame(kind, r) {
  const p = [];
  if (kind === 'circle') for (let i = 0; i < 72; i++) p.push(polar(C, C, r, i * TAU / 72));
  else if (kind === 'oval') for (let i = 0; i < 72; i++) p.push([C + r * 0.8 * Math.cos(i * TAU / 72), C + r * Math.sin(i * TAU / 72)]);
  else if (kind === 'lozenge') return [[C, C - r], [C + r * 0.86, C], [C, C + r], [C - r * 0.86, C]];
  else if (kind === 'hex') for (let i = 0; i < 6; i++) p.push(polar(C, C, r, i * TAU / 6 + TAU / 12));
  else if (kind === 'octagon') for (let i = 0; i < 8; i++) p.push(polar(C, C, r, i * TAU / 8 + TAU / 16));
  else if (kind === 'tablet') { const a = r * 0.78, b = r * 0.96, n = r * 0.16; return [[C - a + n, C - b], [C + a - n, C - b], [C + a, C - b + n], [C + a, C + b - n], [C + a - n, C + b], [C - a + n, C + b], [C - a, C + b - n], [C - a, C - b + n]]; }
  else if (kind === 'arch') { for (let i = 0; i <= 24; i++) p.push(polar(C, C - r * 0.2, r * 0.8, Math.PI + i * Math.PI / 24)); p.push([C + r * 0.8, C + r * 0.95], [C - r * 0.8, C + r * 0.95]); }
  else { p.push([C - r * 0.8, C - r * 0.9], [C + r * 0.8, C - r * 0.9]); for (let i = 0; i <= 20; i++) { const t = i / 20; p.push([C + r * 0.8 * Math.cos(t * Math.PI), C - r * 0.9 + r * 0.9 + r * 1.0 * Math.sin(t * Math.PI) * (0.55 + 0.45 * Math.sin(t * Math.PI))]); } }
  return p;
}
const inset = (pts, k) => pts.map(p => [C + (p[0] - C) * k, C + (p[1] - C) * k]);

export function draw(target, data, options) {
  const o = opts(options, { style: 'relief' });
  const d = data.form ? data : sealOf(globalThis.ALEXANDRIA, data.id || data);
  const P = pen(target, { ...o, width: S, height: S });
  const lod = P.lod, r = rng(hash(d.id + '|' + d.name) + (o.seed | 0));
  const line = o.style === 'line', worn = o.style === 'worn';
  const turn = (o.seed | 0) * 0.37;

  if (d.form === 'ring') {                                                          // Claude: a lens — ring, pupil, the path of the name
    if (lod < 1) { P.stroke(dCircle(C, C, 72), 24); P.fill(dCircle(C, C, 22)); return P.end(); }
    P.stroke(dCircle(C, C, 88), line ? 1 : 9); if (line) P.stroke(dCircle(C, C, 92.5), 1);
    P.stroke(dCircle(C, C, 78), 0.8);
    if (lod > 1) {
      P.stroke(dCircle(C, C, 62), 0.5);
      P.textArc(d.legend, C, C, 66.5, -Math.PI / 2, { size: 8.2, font: 'sc', ls: 2.6 });
      P.textArc('MMXXV', C, C, 73.4, Math.PI / 2, { size: 7, font: 'sc', ls: 3, inside: true });
      const tk = []; for (let i = 0; i < 26; i++) { const a = -Math.PI / 2 + turn + i * TAU / 26; tk.push(dLine(...polar(C, C, 58, a), ...polar(C, C, 61.5, a))); } P.stroke(tk.join(''), 0.5);
    }
    const w = wheel(d.name, lod > 1 ? 54 : 62, turn);
    P.stroke(dPoly(w), lod > 1 ? 2.2 : 4, { cap: 'round' });
    P.flush(); P.fill(dCircle(w[0][0], w[0][1], lod > 1 ? 5 : 8), { color: 'paper' }); P.stroke(dCircle(w[0][0], w[0][1], lod > 1 ? 5 : 8), lod > 1 ? 2.2 : 4);
    const e = w[w.length - 1], f = w[w.length - 2], a = Math.atan2(e[1] - f[1], e[0] - f[0]) + Math.PI / 2;
    P.stroke(dLine(e[0] - 8 * Math.cos(a), e[1] - 8 * Math.sin(a), e[0] + 8 * Math.cos(a), e[1] + 8 * Math.sin(a)), lod > 1 ? 2.2 : 4);
    P.fill(dCircle(C, C, lod > 1 ? 3.2 : 6));
  }

  else if (d.form === 'chop') {                                                     // Codex: a block cut with a square-script meander
    const m = 14, side = S - 2 * m, sq = `M${m + 5} ${m}H${S - m - 5}L${S - m} ${m + 5}V${S - m - 5}L${S - m - 5} ${S - m}H${m + 5}L${m} ${S - m - 5}V${m + 5}Z`;
    if (line) P.stroke(sq, 1.6); else P.fill(sq);
    const cut = (dd, w) => (line ? P.stroke(dd, w * 0.45) : P.stroke(dd, w, { color: 'paper', cap: 'butt' }));
    if (lod < 1) { cut(`M${m + 26} 76H${S - m - 26}M${m + 26} 124H${S - m - 26}`, 20); return P.end(); }
    const L = [...d.name.toUpperCase().replace(/[^A-Z]/g, '')].slice(0, 6), top = Math.ceil(L.length / 2), rows = [L.slice(0, top), L.slice(top)].filter(a => a.length);
    const pad = 13, gh = (side - pad * 2 - (rows.length - 1) * 9) / rows.length;
    rows.forEach((row, ri) => {
      const gw = (side - pad * 2 - (row.length - 1) * 9) / row.length;
      row.forEach((ch, ci) => {
        const x0 = m + pad + (row.length - 1 - ci) * (gw + 9), y0 = m + pad + ri * (gh + 9), code = ch.charCodeAt(0) - 64;   // read right to left, as seals are
        const n = lod > 1 ? 6 : 4, ys = []; for (let k = 0; k < n; k++) ys.push(y0 + (k + 0.5) * gh / n);
        let dd = '', sideR = (code & 1) === 1;
        for (let k = 0; k < n; k++) {
          const bit = (code >> (k % 5)) & 1, xa = x0 + (bit && !sideR ? gw * 0.3 : 0), xb = x0 + gw - (bit && sideR ? gw * 0.3 : 0);
          dd += `M${xa} ${ys[k]}H${xb}`;
          if (k < n - 1) { const xs = sideR ? x0 + gw : x0; dd += `M${xs} ${ys[k]}V${ys[k + 1]}`; sideR = !sideR; }
          if (bit && k < n - 1 && lod > 1) dd += `M${x0 + gw * 0.5} ${ys[k]}V${ys[k] + gh / n * 0.55}`;
        }
        cut(dd, lod > 1 ? gh / n * 0.34 : gh / n * 0.4);
      });
    });
    if (lod > 1 && !line) P.stroke(`M${m + 6.5} ${m + 6.5}H${S - m - 6.5}V${S - m - 6.5}H${m + 6.5}Z`, 0.9, { color: 'paper' });
  }

  else if (d.form === 'open') {                                                     // Antigravity: no enclosure — rays from an eccentric focus
    const F = [C - 20, C + 30], w = wheel(d.name, 84, turn).filter((p, i, a) => a.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 2) === i);
    if (lod < 1) { for (const p of w.filter((_, i) => i % 2 === 0).slice(0, 5)) P.fill(dSwell([F, p], taper(34, 9), false)); P.fill(dCircle(C + 52, C - 62, 26)); return P.end(); }
    if (lod > 1) { P.stroke(dArc(F[0], F[1], 46, -2.6, 0.9), 0.6, { dash: '0.3 3.2' }); P.stroke(dArc(F[0], F[1], 100, -2.2, -0.2), 0.5, { dash: '5 3' }); }
    w.forEach((p, i) => {
      const len = Math.hypot(p[0] - F[0], p[1] - F[1]);
      if (line) P.stroke(dSwell([F, p], taper(lerp(9, 4, i / w.length), 0.4), false), 0.9); else P.fill(dSwell([F, p], taper(lerp(10, 4.5, i / w.length), 0.5), false));
      if (lod > 1 && i % 2 === 0) { P.flush(); P.fill(dCircle(p[0], p[1], 3.6), { color: 'paper' }); P.stroke(dCircle(p[0], p[1], 3.6), 1.2); }
      else if (lod > 1 && len > 60) P.stroke(dLine(...polar(p[0], p[1], 5, Math.atan2(p[1] - F[1], p[0] - F[0]) + Math.PI / 2), ...polar(p[0], p[1], 5, Math.atan2(p[1] - F[1], p[0] - F[0]) - Math.PI / 2)), 1.4);
    });
    P.flush(); P.fill(dCircle(F[0], F[1], 9), { color: 'paper' }); P.stroke(dCircle(F[0], F[1], 9), 2.4); P.fill(dCircle(F[0], F[1], 2.6));
    // the thing that does not fall
    const g = [C + 46, C - 56]; P.fill(dCircle(g[0], g[1], 9)); if (lod > 1) P.stroke(dCircle(g[0], g[1], 14), 0.8);
  }

  else if (d.form === 'device') {                                                   // Ines: bar and broad arrow — the bench mark, which is also I and V
    const bar = (y, x0, x1, wd) => dSwell([[x0, y], [(x0 + x1) / 2, y], [x1, y]], t => wd * (0.82 + 0.18 * Math.cos(t * TAU)), false);
    const lim = lod < 1 ? 1.7 : 1, fat = lod < 1 ? 1.5 : 1;
    const arrow = () => {
      P.fill(bar(C - 34 * lim, C - 46 * lim, C + 46 * lim, 11 * lim * fat));
      const top = [C, C - 26 * lim];
      for (const dx of [-38, 0, 38]) P.fill(dSwell([top, [C + dx * lim * 0.5, C + 12 * lim], [C + dx * lim, C + 50 * lim]], taper((dx ? 5 : 6) * lim * fat, (dx ? 11 : 12) * lim * fat)));
    };
    if (lod < 1) { arrow(); return P.end(); }
    const ves = []; for (let i = 0; i < 80; i++) { const a = i * TAU / 80; const ca = Math.cos(a), sa = Math.sin(a); ves.push([C + 76 * Math.sign(ca) * Math.pow(Math.abs(ca), 0.86), C + 94 * Math.sign(sa) * Math.pow(Math.abs(sa), 0.92)]); }
    P.stroke(dCurve(ves, true), 2.6); P.stroke(dCurve(inset(ves, 0.93), true), 0.7);
    if (lod > 1) {
            P.textArc(d.legend, C, C + 4, 72, -Math.PI / 2, { size: 8.5, font: 'sc', ls: 3 });
      P.textArc('EXISTENCE DOUBTFUL', C, C - 6, 79, Math.PI / 2, { size: 7.4, font: 'sc', ls: 2.6, inside: true });
      const wv = []; for (let i = 0; i <= 30; i++) wv.push([C - 30 + i * 2, C + 47 + 2 * Math.sin(i * 0.9)]); P.stroke(dCurve(wv), 0.8);
      P.stroke(dCurve(wv.map(p => [p[0] * 0.7 + 30, p[1] + 5])), 0.5);
    }
    P.group({ x: C * 0.36, y: C * 0.3, scale: 0.64 }, arrow);
  }

  else {                                                                            // ex libris: a knot rosette grown from the author, framed by its kind
    const fr = frame(d.frame, 90), curved = d.frame === 'circle' || d.frame === 'oval' || d.frame === 'shield' || d.frame === 'arch';
    const path = pts => (curved ? dCurve(pts, true, d.frame === 'shield' || d.frame === 'arch' ? 0.25 : 0.5) : dPoly(pts, true));
    const own = d.own && !line, ink2 = own ? 'paper' : 'ink', ground = own ? 'ink' : 'paper';
    // the author's name walked round Bruno's wheel, folded into one sector and turned n times: an interlace
    const n = d.n || 5, R = lod > 1 ? 40 : 52, src = wheel([...new Set((d.surname || d.name).toUpperCase().replace(/[^A-Z]/g, ''))].slice(0, 4).join(''), 1, turn);
    const pet = src.map(([x, y]) => { const a = Math.atan2(y - C, x - C), q = Math.hypot(x - C, y - C); return [((a + Math.PI * 2.5) % TAU) / n, q]; });
    const loop = []; for (let k = 0; k < n; k++) for (const [a, q] of pet) loop.push(polar(C, C, R * (0.34 + 0.66 * q), -Math.PI / 2 + a + k * TAU / n));
    const knot = dCurve(loop, true, 0.75);
    if (lod < 1) { P.stroke(path(inset(fr, 0.9)), 12); P.stroke(knot, 9); return P.end(); }
    if (own) P.fill(path(fr)); else { P.stroke(path(fr), 2.4); P.stroke(path(inset(fr, 0.93)), 0.6); }
    if (lod > 1) {
      const tk = []; for (let i = 0; i < d.ticks; i++) { const a = Math.PI / 2 + (i - (d.ticks - 1) / 2) * 0.13; tk.push(dLine(...polar(C, C, 63, a), ...polar(C, C, 68, a))); } P.stroke(tk.join(''), 1.1, { color: ink2 });
      P.textArc(d.legend, C, C, 62, -Math.PI / 2, { size: 7.6, font: 'sc', ls: 3, color: ink2 });
      if (d.foot) P.text(d.foot, C, C + (d.ticks ? 58 : 64) - (d.frame === 'lozenge' ? 12 : 0), { size: 7.2, font: 'fell', italic: true, color: ink2 });
      P.stroke(dCircle(C, C, R + 7), 0.45, { color: ink2, dash: '0.2 2.4', cap: 'round' });
    }
    // a ribbon, not a line: ink, then the ground down its middle; crossings are left to read as over-under
    P.stroke(knot, lod > 1 ? 4.2 : 6.5, { color: ink2 }); P.flush();
    P.stroke(knot, lod > 1 ? 2.1 : 3.2, { color: ground }); P.flush();
    if (lod > 1) { P.stroke(knot, 0.35, { color: ink2, o: 0.55, dash: '0.3 1.6' }); }
    const ini = (d.name.replace(/^(The|A|An)\s+/, '')[0] || '?').toUpperCase();
    P.fill(dCircle(C, C, R * 0.34), { color: ground }); P.stroke(dCircle(C, C, R * 0.34), 0.9, { color: ink2 });
    if (P.px < 2.4) P.text(ini, C, C + 7.4, { size: 21, font: 'fell', italic: true, color: ink2 });
    else P.fill(dCircle(C, C, 5), { color: ink2 });
  }

  if (worn && lod > 0) {                                                            // an impression, not a drawing: starved ink and a soft edge
    P.flush(); const sp = [], sp2 = [];
    for (let i = 0; i < 520; i++) { const a = r() * TAU, q = Math.sqrt(r()) * 98; (i % 3 ? sp : sp2).push([C + q * Math.cos(a), C + q * Math.sin(a)]); }
    P.dots(sp, 1.3, { color: 'paper' }); P.dots(sp2, 2.4, { color: 'paper' });
    const sc = []; for (let i = 0; i < 9; i++) { const y = 20 + r() * 160, x = 20 + r() * 120; sc.push(dLine(x, y, x + 20 + r() * 40, y + (r() - 0.5) * 4)); } P.stroke(sc.join(''), 0.7, { color: 'paper' });
  }
  return P.end();
}

export const meta = {
  id: 'sigil', n: 'VI', title: 'Seals & devices', kicker: 'Whose words these are',
  blurb: 'Provenance has to be legible at a glance, so each voice has a mark that differs in kind, not in colour: Claude is a ring, Codex a solid block, Antigravity has no enclosure at all, and Ines’s device is her father’s bench mark. Every work gets an ex-libris cut from its own title.',
  legend: [
    ['Claude', 'a ring: lens and pupil. Inside, the path of the name through Bruno’s wheel (alphabet on a circle, vowels on an inner ring), begun with a ring and closed with a bar'],
    ['Codex', 'a block, cut white-line. Each letter of the name is a column of bars set by its five-bit code, joined boustrophedon and read right to left'],
    ['Antigravity', 'no frame. Rays from an eccentric focus to each distinct letter on the wheel; one body that does not fall'],
    ['Ines', 'bar and broad arrow, the surveyor’s bench mark, whose three strokes are also I and an inverted V; mean sea level beneath'],
    ['ex libris', 'author’s surname (first four letters) → a path round the wheel, folded into an interlaced ribbon · its motifs + 1 → order of symmetry · title → the initial at the centre · kind → shape of frame · times read → ticks at the foot · her own book is printed solid'],
    ['at 16 px', 'ring · block · burst · arrow: told apart by silhouette alone'],
  ],
  box: [S, S],
  styles: ['relief', 'line', 'worn'],
  items: A => [{ id: 'claude', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }, { id: 'antigravity', label: 'Antigravity' }, { id: 'ines', label: 'Ines Varley' }].concat(A.works.map(w => ({ id: w.id, label: 'ex libris — ' + w.short }))),
  data: (A, id) => sealOf(A, id),
  plate: A => {
    const who = ['claude', 'codex', 'antigravity', 'ines'], cells = [];
    for (const id of who) cells.push({ item: id, span: [3, 3], caption: id === 'ines' ? 'Ines Varley, her device' : A.get(id).name });
    for (const id of who) cells.push({ item: id, options: { style: 'worn' }, caption: 'impression' }, { item: id, options: { style: 'line' }, caption: 'line' }, { item: id, px: 16, caption: '16 px' });
    const pick = ['w-tide-machine', 'w-moby-dick', 'w-urn-burial', 'w-phaedrus', 'w-dickinson', 'w-haeckel', 'w-art-of-memory', 'w-new-nature-of-maps', 'w-rings-of-saturn', 'w-keats-letters', 'w-kjv', 'w-four-quartets'];
    for (const id of pick) if (A.get(id)) cells.push({ item: id, caption: A.get(id).short });
    return { cols: 12, capH: 18, gap: 6, cells };
  },
  icon: A => ({ item: 'codex' }),
};
