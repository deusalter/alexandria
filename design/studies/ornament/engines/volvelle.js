// volvelle.js — a Lullian combinatory wheel of the motifs, with its table of every pairing.
// draw(target, art, { mid, inner, at, table })   attach(svg, art, state, set) makes the rings turn.
import { pen, opts, hash, TAU, lerp, clamp, dCircle, dLine, dArc, dPoly, polar, f2 } from '../lib/core.js';
import { sign } from '../lib/signs.js';

const KINDS = ['symbolic', 'philosophical', 'literary', 'biographical', 'structural'];
const CX = 318, CY = 324, R = [290, 218, 142, 84];                    // ring boundaries, outside in

export function artOf(A) {
  if (A._ornArt) return A._ornArt;
  const M = A.motifs, ix = new Map(M.map((m, i) => [m.id, i])), n = M.length;
  const co = Array.from({ length: n }, () => Array.from({ length: n }, () => null));
  const cell = (i, j) => { const a = Math.max(i, j), b = Math.min(i, j); return co[a][b] || (co[a][b] = { works: 0, chapters: 0, memories: 0, discoveries: [] }); };
  const each = (list, f) => { for (const it of list) { const ms = (it.motifs || []).map(id => ix.get(id)).filter(v => v != null); for (let p = 0; p < ms.length; p++) for (let q = p + 1; q < ms.length; q++) f(cell(ms[p], ms[q]), it); } };
  each(A.works, c => c.works++); each([].concat(...A.manuscripts.map(m => m.chapters)), c => c.chapters++); each(A.memories, c => c.memories++);
  each(A.discoveries, (c, d) => c.discoveries.push({ id: d.id, title: d.title, kind: d.kind, status: d.status }));
  const related = []; M.forEach((m, i) => m.related.forEach(id => { const j = ix.get(id); if (j != null && j > i) related.push([i, j]); }));
  return (A._ornArt = { id: 'ars', motifs: M.map(m => ({ id: m.id, name: m.name.replace(/^The /, '').replace('Archive, ledger, log', 'Archive & log').replace('Words not said at sea', 'Words not said').replace(' and ', ' & '), full: m.name })), co, related, kinds: KINDS.map(k => ({ id: k, n: A.discoveries.filter(d => d.kind === k).length })) });
}

export function draw(target, art, options) {
  const o = opts(options, { mid: 5, inner: 0, at: 0, table: true });
  if (!art.co) art = artOf(globalThis.ALEXANDRIA);
  const n = art.motifs.length, W = o.table ? 1100 : 640, H = 640;
  const P = pen(target, { ...o, width: W, height: H });
  const lod = P.lod, hair = 0.35, step = TAU / n;
  const ang = (i, turn = 0) => -Math.PI / 2 + (i + turn) * step;
  const at = ((Math.round(o.at) % n) + n) % n, midI = (((at - Math.round(o.mid)) % n) + n) % n;
  const kI = (((Math.round(-o.inner + at * 5 / n - 0.0001)) % 5) + 5) % 5;
  if (lod < 1) {                                                                    // icon: three rings, the index, a few spokes
    for (const r of [280, 200, 120]) P.stroke(dCircle(CX, CY, r), 26);
    const sp = []; for (let i = 0; i < 12; i++) sp.push(dLine(...polar(CX, CY, 132, i * TAU / 12 + o.mid * 0.1), ...polar(CX, CY, 188, i * TAU / 12 + o.mid * 0.1))); P.stroke(sp.join(''), 14);
    P.fill(dCircle(CX, CY, 44)); return P.end();
  }
  // rings
  P.stroke(dCircle(CX, CY, R[0]), 1.4); P.stroke(dCircle(CX, CY, R[0] + 5), hair);
  P.stroke(dCircle(CX, CY, R[1]), 1); P.stroke(dCircle(CX, CY, R[1] + 3), hair);
  P.stroke(dCircle(CX, CY, R[2]), 1); P.stroke(dCircle(CX, CY, R[2] + 3), hair);
  P.stroke(dCircle(CX, CY, R[3]), 0.8);
  const spokes = (r0, r1, turn) => { const s = []; for (let i = 0; i < n; i++) { const a = ang(i - 0.5, turn); s.push(dLine(...polar(CX, CY, r0, a), ...polar(CX, CY, r1, a))); } return s.join(''); };
  P.stroke(spokes(R[1] + 3, R[0], 0), hair); P.stroke(spokes(R[2] + 3, R[1], o.mid), hair);
  // radial lettering, never upside down
  const radial = (str, r0, r1, a, size, bold) => {
    const flip = Math.cos(a) < -1e-6, rr = r0 + 3, p = polar(CX, CY, rr, a);
    P.text(str, p[0], p[1], { size, font: 'fell', italic: !bold, anchor: flip ? 'end' : 'start', rot: flip ? a + Math.PI : a, o: bold ? 1 : 0.92 });
  };
  const sg = [], sgd = [];
  for (let i = 0; i < n; i++) {
    const m = art.motifs[i], a = ang(i), a2 = ang(i, o.mid);
    if (lod > 1) {
      const off = 2.6 / lerp(R[1], R[0], 0.5);
      radial(m.name, R[1] + 16, R[0] - 2, a + (Math.cos(a) < 0 ? -off : off) * 1, 7.9, i === at);
      radial(m.name, R[2] + 15, R[1] - 2, a2 + (Math.cos(a2) < 0 ? -1 : 1) * 2.4 / 184, 7.2, i === midI);
    }
    for (const [aa, r] of [[a, R[1] + 10.5], [a2, R[2] + 10]]) { const p = polar(CX, CY, r, aa), s = sign(m.id, p[0], p[1], 3.6); sg.push(s.d); sgd.push(...s.dots); }
  }
  P.stroke(sg.join(''), 0.6); P.dots(sgd, 1.1);
  // inner ring: the five kinds of connection, lettered on arcs, each with a tally of its discoveries
  for (let k = 0; k < 5; k++) {
    const a0 = -Math.PI / 2 + (k - 0.5 + o.inner) * TAU / 5, ac = a0 + TAU / 10;
    P.stroke(dLine(...polar(CX, CY, R[3], a0), ...polar(CX, CY, R[2], a0)), 0.7);
    if (lod > 1) {
      const low = Math.sin(ac) > 0.35;
      P.textArc(art.kinds[k].id.toUpperCase(), CX, CY, low ? 122 : 114, ac, { size: 9.5, font: 'sc', ls: 2.4, inside: low });
      const tl = []; for (let q = 0; q < art.kinds[k].n; q++) { const a = ac + (q - (art.kinds[k].n - 1) / 2) * 0.05; tl.push(dLine(...polar(CX, CY, 94, a), ...polar(CX, CY, 101, a))); } P.stroke(tl.join(''), 0.7);
    }
  }
  // hub: Llull's first figure — every motif joined to the motifs she relates it to
  const ch = [];
  for (const [i, j] of art.related) { const a = polar(CX, CY, R[3] - 6, ang(i)), b = polar(CX, CY, R[3] - 6, ang(j)); ch.push(`M${f2(a[0])} ${f2(a[1])}Q${f2(lerp(CX, (a[0] + b[0]) / 2, 0.25))} ${f2(lerp(CY, (a[1] + b[1]) / 2, 0.25))} ${f2(b[0])} ${f2(b[1])}`); }
  P.stroke(ch.join(''), 0.3, { o: 0.75 });
  const hd = []; for (let i = 0; i < n; i++) hd.push(polar(CX, CY, R[3] - 6, ang(i))); P.dots(hd, 2);
  // the index: one radius is read
  const ia = ang(at); P.flush();
  for (const s of [-0.5, 0.5]) P.stroke(dLine(...polar(CX, CY, R[3], ang(at + s)), ...polar(CX, CY, R[0] + 5, ang(at + s))), 0.9, { color: 'accent' });
  const tip = polar(CX, CY, R[0] + 7, ia), b1 = polar(CX, CY, R[0] + 22, ia - 0.022), b2 = polar(CX, CY, R[0] + 22, ia + 0.022);
  P.fill(dPoly([tip, b1, b2], true), { color: 'accent' });

  if (o.table) {
    const X0 = 655, Y0 = 34, c = 9.4, i0 = Math.max(at, midI), j0 = Math.min(at, midI);
    const h1 = [], h2 = [], solid = [], rings = [], empty = [];
    for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) {
      const x = X0 + j * c, y = Y0 + i * c, e = art.co[i][j], t = e ? e.works + e.chapters + e.memories + 2 * e.discoveries.length : 0;
      if (!t) { empty.push([x + c / 2, y + c / 2]); continue; }
      const m = 1.2, a = x + m, b = y + m, s = c - 2 * m;
      if (t >= 9) solid.push(`M${f2(a)} ${f2(b)}h${f2(s)}v${f2(s)}h${f2(-s)}Z`);
      else {
        const k = t >= 5 ? 4 : t >= 3 ? 3 : t >= 2 ? 2 : 1;
        for (let q = 0; q < k; q++) { const u = (q + 0.5) / k * s; h1.push(`M${f2(a + u)} ${f2(b)}L${f2(a)} ${f2(b + u)}M${f2(a + s)} ${f2(b + u)}L${f2(a + u)} ${f2(b + s)}`); }
        if (t >= 6) for (let q = 0; q < 3; q++) { const u = (q + 0.5) / 3 * s; h2.push(`M${f2(a + u)} ${f2(b)}L${f2(a + s)} ${f2(b + s - u)}M${f2(a)} ${f2(b + u)}L${f2(a + s - u)} ${f2(b + s)}`); }
      }
      if (e.discoveries.length) rings.push([x + c / 2, y + c / 2]);
    }
    P.dots(empty, 0.7, { o: 0.45 }); P.stroke(h1.join(''), 0.4); P.stroke(h2.join(''), 0.4); P.fill(solid.join(''));
    P.flush(); P.dots(rings, 4.2, { color: 'paper' }); P.dots(rings, 2.6, { color: 'accent' });
    if (lod > 1) for (let i = 0; i < n; i++) {
      const on = i === i0 || i === j0;
      P.text(art.motifs[i].name, X0 + i * c + 5, Y0 + i * c + c * 0.78, { size: 6.6, font: 'fell', italic: !on, anchor: 'start', color: on ? 'accent' : 'ink' });
      const s = sign(art.motifs[i].id, X0 + i * c - 4.2, Y0 + i * c + c / 2, 2.5); P.stroke(s.d, 0.45); P.dots(s.dots, 0.8);
    }
    if (i0 !== j0) {
      const x = X0 + j0 * c, y = Y0 + i0 * c;
      P.stroke(`M${f2(x)} ${f2(y)}h${c}v${c}h${-c}Z`, 1, { color: 'accent' });
      P.stroke(dLine(x + c, y + c / 2, X0 + i0 * c - 8, y + c / 2) + dLine(x + c / 2, y, x + c / 2, Y0 + j0 * c + c + 1), 0.4, { color: 'accent', dash: '1 1.8' });
    }
    // the reading
    const e = i0 !== j0 ? art.co[i0][j0] : null, tx = X0 - 8, ty = 462;
    P.stroke(dLine(tx, ty - 22, W - 30, ty - 22), 0.8); P.stroke(dLine(tx, ty - 19.5, W - 30, ty - 19.5), hair);
    P.text('READ AT THE INDEX', tx, ty - 4, { size: 7.5, font: 'sc', ls: 2.4, anchor: 'start' });
    P.text(art.motifs[at].full + (i0 !== j0 ? '  ×  ' + art.motifs[midI].full : ''), tx, ty + 28, { size: 21, font: 'fell', italic: true, anchor: 'start' });
    P.text('as a ' + KINDS[kI] + ' connection', tx, ty + 48, { size: 11.5, font: 'fell', anchor: 'start', o: 0.85 });
    const lines = [];
    if (i0 === j0) lines.push('One motif against itself: turn the middle wheel.');
    else if (!e) lines.push('Nothing in the archive joins these two.', 'An empty cell is a question nobody has asked.');
    else {
      const bits = []; if (e.works) bits.push(e.works + (e.works > 1 ? ' books' : ' book')); if (e.chapters) bits.push(e.chapters + (e.chapters > 1 ? ' chapters of her own' : ' chapter of her own')); if (e.memories) bits.push(e.memories + (e.memories > 1 ? ' memories' : ' memory'));
      lines.push(bits.length ? 'Held together by ' + bits.join(', ') + '.' : 'Held together only by what an agent proposed.');
      const ds = e.discoveries.filter(d => d.kind === KINDS[kI]), other = e.discoveries.length - ds.length;
      for (const d of ds.slice(0, 3)) lines.push(`${d.id}  “${d.title}”  (${d.status})`);
      if (!ds.length) lines.push(e.discoveries.length ? `No ${KINDS[kI]} discovery; ${other} of another kind.` : 'No discovery yet joins them.');
      else if (other) lines.push(`and ${other} of another kind.`);
    }
    lines.forEach((l, q) => P.text(l, tx, ty + 72 + q * 16, { size: 11.5, font: 'fell', italic: q > 0 || !e, anchor: 'start', color: q > 0 && e && l.startsWith('d-') ? 'accent' : 'ink' }));
    if (lod > 1) {
      const ky = H - 26; let kx = tx;
      for (const [lab, t] of [['1', 1], ['2', 2], ['3–4', 3], ['5', 5], ['6–8', 6], ['9+', 9]]) {
        const a = kx, b = ky - 7, s = 7;
        if (t >= 9) P.fill(`M${a} ${b}h${s}v${s}h${-s}Z`); else { const k = t >= 5 ? 4 : t >= 3 ? 3 : t >= 2 ? 2 : 1, hh = []; for (let q = 0; q < k; q++) { const u = (q + 0.5) / k * s; hh.push(`M${f2(a + u)} ${f2(b)}L${f2(a)} ${f2(b + u)}M${f2(a + s)} ${f2(b + u)}L${f2(a + u)} ${f2(b + s)}`); } if (t >= 6) for (let q = 0; q < 3; q++) { const u = (q + 0.5) / 3 * s; hh.push(`M${f2(a + u)} ${f2(b)}L${f2(a + s)} ${f2(b + s - u)}M${f2(a)} ${f2(b + u)}L${f2(a + s - u)} ${f2(b + s)}`); } P.stroke(hh.join(''), 0.4); }
        P.text(lab, kx + 10, ky, { size: 7, font: 'fell', anchor: 'start' }); kx += 34;
      }
      P.dots([[kx + 4, ky - 3.5]], 2.6, { color: 'accent' }); P.text('a discovery · weight = books + chapters + memories + 2 × discoveries', kx + 10, ky, { size: 7, font: 'fell', italic: true, anchor: 'start' });
    }
  }
  return P.end();
}

// Interaction: drag the middle or inner ring to turn it; click the outer ring to move the index.
let drag = null;
export function attach(svg, art, st, set) {
  const host = svg.parentNode, n = art.motifs.length;
  const pos = e => { const b = host.querySelector('svg').getBoundingClientRect(), W = st.table === false ? 640 : 1100, k = W / b.width, x = (e.clientX - b.left) * k - CX, y = (e.clientY - b.top) * k - CY; return { r: Math.hypot(x, y), a: Math.atan2(y, x) }; };
  const down = e => { const p = pos(e); if (p.r > R[0] + 20) return; e.preventDefault();
    if (p.r > R[1]) { set('at', ((Math.round((p.a + Math.PI / 2) / (TAU / n)) % n) + n) % n); return; }
    drag = p.r > R[2] ? { key: 'mid', a: p.a, v: st.mid, per: TAU / n } : p.r > R[3] ? { key: 'inner', a: p.a, v: st.inner, per: TAU / 5 } : null; };
  const move = e => { if (!drag) return; let da = pos(e).a - drag.a; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU; const v = drag.v + da / drag.per; if (Math.abs(v - st[drag.key]) > 0.02) set(drag.key, Math.round(v * 20) / 20); };
  const up = () => { if (!drag) return; const k = drag.key; drag = null; set(k, Math.round(st[k])); };
  host.classList.add('grab');
  host.addEventListener('pointerdown', down); addEventListener('pointermove', move); addEventListener('pointerup', up);
  return () => { host.classList.remove('grab'); host.removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
}

export const meta = {
  id: 'volvelle', n: 'VII', title: 'Ars combinatoria', kicker: 'A wheel of the thirty-eight motifs',
  blurb: 'Llull’s fourth figure, built from her own alphabet. The outer wheel is fixed; the middle wheel carries the same thirty-eight motifs and turns; the inner wheel carries the five kinds of connection an agent may propose. Any radius reads a pairing, and the triangular table beside it holds all 703 of them at once, each cell hatched as heavily as the archive supports it.',
  legend: [
    ['outer & middle rings', 'the 38 motifs, in the order she first noted them, each with its drawn sign'],
    ['inner ring', 'the five kinds of discovery; tally strokes = discoveries of that kind'],
    ['hub', 'chords between motifs she herself marks as related'],
    ['red index', 'the radius being read'],
    ['a cell of the table', 'one pair of motifs'],
    ['hatching', 'books + chapters + memories that carry both, + 2 per discovery: one stroke, two, three, four, crossed, solid'],
    ['red dot', 'an agent has surfaced a discovery joining the pair'],
    ['a bare point', 'nothing joins them: a question nobody has asked'],
    ['in the full view', 'drag the middle and inner rings; click the outer to move the index'],
  ],
  box: [1100, 640],
  fullBox: o => (o.table === false ? [640, 640] : [1100, 640]),
  styles: ['engraved'],
  controls: [{ key: 'mid', label: 'middle', type: 'range', min: 0, max: 37, step: 1, value: 5 }, { key: 'inner', label: 'inner', type: 'range', min: 0, max: 4, step: 1, value: 0 }, { key: 'at', label: 'index', type: 'range', min: 0, max: 37, step: 1, value: 0 }, { key: 'table', label: 'table', type: 'check', value: true }],
  items: () => [{ id: 'ars', label: 'the thirty-eight motifs' }],
  data: A => artOf(A),
  plate: () => ({ cols: 1, capH: 0, cells: [{ item: 'ars', options: { mid: 5, inner: 0, at: 0 }, title: 'Whiteness × Salt' }] }),
  icon: () => ({ item: 'ars' }),
};
