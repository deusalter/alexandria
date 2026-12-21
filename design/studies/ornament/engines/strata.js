// strata.js — a geological section through the archive.
// Every dated thing is sediment. Each year is a stratum as thick as what entered the archive that year;
// inside it, beds follow one another in the order things actually arrived, each in the lithology of its
// kind. A manuscript that stalled is a fault through everything older; a discovery is a dike of
// igneous rock rising from the oldest thing it connects to the bed where it was made.
// draw(target, section | id, { relief, labels, seed })
import { pen, opts, rng, hash, TAU, lerp, clamp, noise, dLine, dPoly, dCurve, dCircle, polar, spiral, dSwell, taper } from '../lib/core.js';

const W = 600, H = 440, X0 = 70, X1 = 586, BOT = 414, TOP = 78, BASE = 30;
const KIND = { work: 'fossil', memory: 'sand', annotation: 'shale', hypothesis: 'lime', research: 'lime', interpretation: 'lime', summons: 'crystal', discovery: 'lime' };

export function sectionOf(A, id) {
  const all = A.timeline();
  let keep = null, label = 'The whole archive', sub = 'section through everything dated, 1989 → today';
  if (id && id !== 'all') {
    const x = A.get(id);
    if (x && x.chapters) {                                       // a manuscript: everything carrying its motifs
      const ms = new Set(x.motifs || []); keep = new Set();
      for (const m of ms) { const b = A.byMotif(m); for (const k of Object.keys(b)) for (const e of b[k]) keep.add(e.id); }
      for (const c of x.chapters) keep.add(c.id);
      label = x.title; sub = 'section through what shares its motifs';
    } else if (x) {                                              // a motif
      const b = A.byMotif(id); keep = new Set(); for (const k of Object.keys(b)) for (const e of b[k]) keep.add(e.id);
      label = x.name; sub = 'section through what carries the motif';
    }
  }
  const ev = all.filter(e => !keep || keep.has(e.id) || keep.has(e.id.replace(/^ann-/, '')));
  const dateOf = new Map(all.map(e => [e.id, e.date]));
  // a fault is the longest silence in a manuscript's repository: the commit before it is where the ground broke
  const faults = A.manuscripts.map(m => { const c = ((m.repo && m.repo.recentCommits) || []).map(q => q.date).sort(); let best = null; for (let i = 1; i < c.length; i++) { const g = (new Date(c[i]) - new Date(c[i - 1])) / 3.156e10; if (!best || g > best.gap) best = { gap: g, date: c[i - 1], until: c[i] }; } return best && best.gap > 1.5 ? { id: m.id, date: best.date, until: best.until, gap: best.gap, label: m.title } : null; }).filter(Boolean);
  const dikes = A.discoveries.filter(d => !keep || ev.some(e => e.id === d.id)).map(d => {
    const from = (d.nodes || []).map(n => dateOf.get(n)).filter(Boolean).sort()[0] || '2011-01-01';
    return { id: d.id, date: d.date, from, strength: d.strength || 0.5, dismissed: d.status === 'dismissed' };
  });
  return { id: id || 'all', label, sub, events: ev.map(e => ({ id: e.id, date: e.date, kind: KIND[e.type] || 'shale', type: e.type, label: e.label })), faults, dikes };
}

export function draw(target, data, options) {
  const o = opts(options, { relief: 1, labels: true });
  const S = data.events ? data : sectionOf(globalThis.ALEXANDRIA, data);
  const P = pen(target, { ...o, width: W, height: H });
  const lod = P.lod, r = rng(hash(S.id + '|strata') + (o.seed | 0)), nz = noise(hash(S.id) + (o.seed | 0));
  const hair = 0.3, mid = 0.55;

  // years → thickness
  const years = []; for (let y = 2011; y <= 2026; y++) years.push(y);
  const byYear = new Map(years.map(y => [y, []])), basement = [];
  for (const e of S.events) { const y = +e.date.slice(0, 4); if (y < 2011) basement.push(e); else if (byYear.has(y)) byYear.get(y).push(e); }
  const raw = years.map(y => 3 + 9 * Math.sqrt(byYear.get(y).length));
  const k = (BOT - BASE - TOP) / raw.reduce((a, b) => a + b, 0);
  const th = raw.map(t => t * k);
  // boundary i (0 = base of 2011, years.length = surface) as a function of x: an open fold plus a little noise
  const fold = x => o.relief * (14 * Math.sin((x - X0) / (X1 - X0) * Math.PI * 1.15 + 0.4 + (hash(S.id) % 7) * 0.2) + 5 * Math.sin((x - X0) / 60));
  const yAt0 = []; { let y = BOT - BASE; yAt0.push(y); for (const t of th) { y -= t; yAt0.push(y); } }
  const fX = f => X0 + 80 + (hash(f.id) % 1000) / 1000 * (X1 - X0 - 160);
  const faultOf = i => S.faults.filter(f => +f.date.slice(0, 4) >= years[Math.min(i, years.length - 1)] + (i >= years.length ? 1 : 0));
  const by = (i, x) => {
    let y = yAt0[i] + fold(x) * (0.35 + 0.65 * (1 - i / years.length)) + nz(x / 38, i * 0.7) * 1.6 * o.relief;
    for (const f of S.faults) {                                   // beds older than a stall are cut and thrown down to the right
      const fy = +f.date.slice(0, 4); if (i > years.indexOf(Math.min(2026, fy))) continue;
      const fx = fX(f) + (y - TOP) * 0.32; if (x > fx) y += 3 + 2.2 * f.gap;
    }
    return Math.min(y, BOT - 2);
  };
  const xs = []; for (let x = X0; x <= X1 + 0.01; x += 1.5) xs.push(x);
  const memo = new Map(), line = i => { if (!memo.has(i)) memo.set(i, xs.map(x => [x, by(i, x)])); return memo.get(i); };
  // a bedding line stops at a fault and resumes beyond it, rather than stepping down it
  const brk = pts => { let d = '', seg = [pts[0]]; for (let q = 1; q < pts.length; q++) { if (Math.abs(pts[q][1] - pts[q - 1][1]) > 2.2) { d += dPoly(seg); seg = []; } seg.push(pts[q]); } return d + dPoly(seg); };
  const band = (i0, i1) => { const a = line(i0), b = line(i1).reverse(); return dPoly(a.concat(b), true); };

  if (lod < 1) {                                                   // icon: five heavy beds and the fault
    for (let i = 0; i < years.length; i += 3) P.fill(band(i, Math.min(years.length, i + 1)));
    P.stroke(dPoly(line(years.length)), 6); P.stroke(dLine(fX(S.faults[0] || { id: 'x' }), TOP, fX(S.faults[0] || { id: 'x' }) + 100, BOT), 5);
    return P.end();
  }

  // ── lithologies, drawn in bed-local coordinates: laminae and courses follow the bedding through the folds
  // a, b: the bed's lower and upper boundary, sampled at the same xs. at(f, k) is the point at height-fraction f over sample k.
  const pattern = (kind, a, b, n) => {
    const d = [], dots = [], K = a.length, at = (f, k) => [a[k][0], lerp(a[k][1], b[k][1], f)];
    let th = 0; for (let k = 0; k < K; k += 8) th = Math.max(th, a[k][1] - b[k][1]);
    const kOf = x => clamp(Math.round((x - X0) / (a[1][0] - a[0][0])), 0, K - 1);
    const run = (f, k0, k1) => { const pts = []; for (let k = k0; k <= k1; k++) pts.push(at(f, k)); return brk(pts); };
    if (kind === 'shale' || kind === 'fossil') {
      const rows = Math.max(1, Math.round(th / 1.9));
      for (let q = 0; q < rows; q++) { const f = (q + 0.5) / rows; let k = (r() * 4) | 0; while (k < K - 1) { const l = 3 + ((r() * 11) | 0); d.push(run(f, k, Math.min(K - 1, k + l))); k += l + 1 + ((r() * 2) | 0); } }
      P.stroke(d.join(''), hair * 0.8, { o: 0.85 });
    }
    if (kind === 'sand') { const m = Math.round((X1 - X0) * th * 0.2); for (let i = 0; i < m; i++) { const k = (r() * K) | 0, f = r(); if (a[k][1] - b[k][1] > 0.6) dots.push(at(f, k)); } P.dots(dots, 0.65); }
    if (kind === 'lime') {
      const rows = Math.max(1, Math.round(th / 4.2));
      for (let q = 0; q <= rows; q++) { const f = q / rows; if (q > 0 && q < rows) d.push(run(f, 0, K - 1)); if (q < rows) for (let x = X0 + (q % 2) * 6 + r() * 2; x < X1; x += 12) { const k = kOf(x); d.push(dPoly([at(f, k), at((q + 1) / rows, k)])); } }
      P.stroke(d.join(''), hair * 0.85);
    }
    if (kind === 'crystal') { for (let x = X0 + r() * 8; x < X1; x += 9 + r() * 6) { const k = kOf(x), [cx, cy] = at(0.5, k), s = Math.min(1.4 + r() * 1.2, (a[k][1] - b[k][1]) * 0.45); if (s > 0.5) d.push(dPoly([[cx, cy - s], [cx + s * 0.7, cy], [cx, cy + s], [cx - s * 0.7, cy]], true)); } P.stroke(d.join(''), hair); }
    if (kind === 'fossil') {                                       // shells in the shale: one per book
      const shells = [], m = Math.max(1, n);
      for (let i = 0; i < m; i++) {
        const k = kOf(lerp(X0 + 8, X1 - 8, (i + 0.5) / m + r.f(-0.3, 0.3) / m)), [cx, cy] = at(0.5, k), s = clamp((a[k][1] - b[k][1]) * 0.42, 2.2, 5.2);
        shells.push(dCurve(spiral(cx, cy, s, 0.2, r() * TAU, 2.4, 30, 0.8)));
        for (let q = 0; q < 8; q++) { const an = q * TAU / 8; shells.push(dLine(...polar(cx, cy, s * 0.55, an), ...polar(cx, cy, s, an + 0.25))); }
      }
      P.stroke(shells.join(''), hair * 1.1);
    }
  };
  // basement: crystalline rock under 2011 — the books she owned before the notes began
  P.group({ clip: dPoly(line(0).concat([[X1, BOT], [X0, BOT]]), true) }, () => {
    const d = []; for (let y = yAt0[0] - 26; y < BOT; y += 5.5) for (let x = X0 + (Math.round(y) % 2) * 3; x < X1; x += 7 + r() * 3) { const a = r() * Math.PI; d.push(dLine(...polar(x, y, 1.6, a), ...polar(x, y, 1.6, a + Math.PI)), dLine(...polar(x, y, 1.1, a + 1.57), ...polar(x, y, 1.1, a - 1.57))); }
    P.stroke(d.join(''), hair * 0.9, { o: 0.9 });
  });
  // the years: each split into beds in the order things arrived
  years.forEach((y, i) => {
    const evs = byYear.get(y).slice().sort((a, b) => (a.date < b.date ? -1 : 1)), runs = [];
    for (const e of evs) { const last = runs[runs.length - 1]; if (last && last.kind === e.kind) last.n++; else runs.push({ kind: e.kind, n: 1 }); }
    const merged = []; for (const q of runs) { if (merged.length && q.n === 1 && merged[merged.length - 1].kind === q.kind) merged[merged.length - 1].n++; else merged.push({ ...q }); }
    const tot = evs.length || 1;
    // sub-boundaries interpolate between the year's base and top
    let acc = 0;
    const L0 = line(i), L1 = line(i + 1), subLine = f => L0.map((p, q) => [p[0], lerp(p[1], L1[q][1], f)]);
    if (!evs.length) { P.stroke(brk(subLine(0.5)), hair, { dash: '1 2' }); return; }
    merged.forEach((q, j) => {
      const f0 = acc / tot, f1 = (acc + q.n) / tot; acc += q.n;
      const a = subLine(f0), b = subLine(f1);
      pattern(q.kind, a, b, q.kind === 'fossil' ? q.n : 0);
      if (j > 0) P.stroke(brk(a), hair * 0.9, { o: 0.8 });
    });
  });
  // bedding planes between years, heavier
  for (let i = 0; i <= years.length; i++) P.stroke(brk(line(i)), i === years.length ? 1.4 : i % 5 === 0 ? 0.85 : mid);
  // unconformities: a lean year is an erosion surface (wavy, doubled)
  years.forEach((y, i) => { if (byYear.get(y).length > 0 && byYear.get(y).length < 6 && S.events.length > 150) { const w = line(i + 1).map(([x, yy]) => [x, yy + 1.4 * Math.sin(x / 3.2)]); P.stroke(brk(w), hair, { o: 0.9 }); } });

  // ── faults: stalled manuscripts
  P.flush();
  for (const f of S.faults) {
    const fy = Math.min(2026, +f.date.slice(0, 4)), i = years.indexOf(fy); if (i < 0) continue;
    const yTopF = Math.min(...xs.map(x => by(i + 1, x))) + 2, x0f = fX(f) + (yTopF - TOP) * 0.32, x1f = fX(f) + (BOT - TOP) * 0.32;
    P.stroke(dLine(x0f, yTopF, x1f, BOT), 1.6);
    P.stroke(dLine(x0f + 2.2, yTopF + 4, x1f + 2.2, BOT), hair, { dash: '2 2' });
    // half-arrows: the right block went down
    const m1 = [lerp(x0f, x1f, 0.45), lerp(yTopF, BOT, 0.45)];
    P.stroke(dLine(m1[0] - 9, m1[1] - 4, m1[0] - 9, m1[1] + 6) + dLine(m1[0] - 9, m1[1] - 4, m1[0] - 12, m1[1] + 1) + dLine(m1[0] + 9, m1[1] + 6, m1[0] + 9, m1[1] - 4) + dLine(m1[0] + 9, m1[1] + 6, m1[0] + 12, m1[1] + 1), mid);
    if (lod > 1 && o.labels) P.text(f.label + ' · silent ' + f.date.slice(0, 4) + '–' + f.until.slice(0, 4), x0f + 4, yTopF - 4, { size: 7.2, font: 'fell', italic: true, anchor: 'start', halo: 4.5 });
  }
  // ── dikes: discoveries, rising from the oldest thing they connect to
  const sThr = S.dikes.map(d => d.strength).sort((a, b) => b - a)[Math.max(0, Math.floor(S.dikes.length / 3) - 1)] || 0;
  for (const d of S.dikes) {
    const y0 = clamp(+d.from.slice(0, 4), 2011, 2026), y1 = clamp(+d.date.slice(0, 4), 2011, 2026), i0 = years.indexOf(y0), i1 = years.indexOf(y1);
    const x = X0 + 30 + (hash(d.id) % 1000) / 1000 * (X1 - X0 - 60);
    const ya = by(i0, x), yb = lerp(by(i1, x), by(i1 + 1, x), 0.5);
    if (ya - yb < 4) continue;
    const pts = []; for (let k = 0; k <= 10; k++) { const t = k / 10; pts.push([x + (r() - 0.5) * 5 + t * (r() - 0.5) * 4, lerp(ya, yb, t)]); }
    const w = 0.5 + 2 * d.strength * d.strength, strong = d.strength >= sThr;
    const body = dSwell(pts, t => w * (1 - t * 0.6) + 0.4, false);
    P.fill(body, { color: 'paper' });
    if (d.dismissed) P.stroke(body, hair, { dash: '1 1.4' });
    else if (strong) { P.fill(body, { color: 'accent', o: 0.85 }); P.stroke(body, hair * 0.6); } else P.fill(body, { o: 0.75 });
    if (lod > 1 && strong) P.fill(dCircle(pts[10][0], pts[10][1], w * 0.6 + 0.4), { color: 'accent' });
  }

  // ── surface: today, with grass on it
  P.flush();
  const surf = line(years.length);
  if (lod > 1) { const g = []; for (let k = 0; k < surf.length; k += 1) { if (r() < 0.55) continue; const [x, y] = surf[k]; for (let q = 0; q < 3; q++) { const a = -Math.PI / 2 + r.f(-0.5, 0.5); g.push(dCurve([[x + q, y], polar(x + q, y, 2.5, a + 0.1), polar(x + q, y, 4 + r() * 3, a)])); } } P.stroke(g.join(''), hair); }

  // ── the column: years, ticks, and a scale
  P.stroke(dLine(X0 - 8, TOP - 10, X0 - 8, BOT), mid);
  years.forEach((y, i) => {
    const a = by(i, X0), b = by(i + 1, X0); P.stroke(dLine(X0 - 12, a, X0 - 8, a), mid);
    if (lod > 1 && o.labels && a - b > 6.5) P.text(String(y), X0 - 14, (a + b) / 2 + 2.4, { size: 7, font: 'serif', anchor: 'end', feat: "'onum'" });
    if (lod > 1 && o.labels && a - b > 12) P.text(byYear.get(y).length + '', X0 - 14, (a + b) / 2 + 10, { size: 5, font: 'mono', anchor: 'end', o: 0.55 });
  });
  if (lod > 1 && o.labels) {
    P.text('before', X0 - 14, BOT - 14, { size: 7, font: 'serif', italic: true, anchor: 'end' });
    P.text(S.label, X0, 30, { size: 17, font: 'fell', italic: true, anchor: 'start' });
    P.text(S.sub.toUpperCase(), X0, 46, { size: 6.4, font: 'sc', ls: 1.8, anchor: 'start', o: 0.75 });
    P.text(`${S.events.length} deposits · ${S.faults.length} faults · ${S.dikes.length} dikes`, X1, 30, { size: 6.4, font: 'mono', anchor: 'end', o: 0.6 });
    P.stroke(dLine(X0, BOT + 8, X1, BOT + 8), hair);
    P.text('vertical: a year is as thick as the square root of what entered the archive in it', X0, BOT + 18, { size: 6, font: 'serif', italic: true, anchor: 'start', o: 0.7 });
  }
  P.stroke(dLine(X0, TOP - 30, X0, BOT) + dLine(X1, TOP - 30, X1, BOT) + dLine(X0, BOT, X1, BOT), mid);
  return P.end();
}

export const meta = {
  id: 'strata', n: 'XIII', title: 'Strata', kicker: 'A section through the archive',
  blurb: 'Fifteen years of reading laid down as sediment. Every dated thing in the archive is a deposit; a year is a stratum, and inside it the beds follow one another in the order things actually arrived, each in the lithology of its kind. The longest silence in a manuscript’s repository is a fault that cuts everything older than it; a discovery is a dike forced up from the oldest thing it connects to.',
  legend: [
    ['a stratum', 'a year, 2011 at the foot, today at the surface; thickness ∝ √(things entered)'],
    ['beds within', 'runs of the same kind of deposit, in the order they arrived that year'],
    ['shale with shells', 'books acquired — one shell per book'],
    ['shale', 'her annotations'],
    ['sandstone', 'her memories: journals, letters, conversations'],
    ['limestone', 'agent memory: hypotheses, research, interpretations'],
    ['crystals', 'agent summonses'],
    ['crystalline basement', 'everything before 2011'],
    ['fault', 'the longest silence in a manuscript’s git history: beds older than its last commit before the silence are thrown down on the right, by more the longer it lasted'],
    ['dike', 'a discovery, from the year of its oldest linked thing to the year it was made; width ← strength; red for the strongest third, dotted if she dismissed it'],
    ['wavy plane', 'an unconformity: a lean year, almost nothing laid down'],
  ],
  box: [W, H],
  styles: ['section'],
  controls: [{ key: 'relief', label: 'folding', type: 'range', min: 0, max: 2.5, step: 0.05, value: 1 }, { key: 'labels', label: 'lettering', type: 'check', value: true }],
  items: A => [{ id: 'all', label: 'The whole archive' }].concat(A.manuscripts.map(m => ({ id: m.id, label: m.title })), A.motifs.map(m => ({ id: m.id, label: 'motif — ' + m.name }))),
  data: (A, id) => sectionOf(A, id),
  icon: () => ({ item: 'all' }),
  plate: A => ({ cols: 3, capH: 22, gap: 16, cells: [
    { item: 'all', span: [2, 2], caption: 'The whole archive' },
    { item: 'ms-unlit', caption: A.get('ms-unlit').title },
    { item: 'ms-datum', caption: A.get('ms-datum').title },
    { item: 'm-whiteness', caption: 'Whiteness' },
    { item: 'm-salt', options: { relief: 1.8 }, caption: 'Salt, folded' },
    { item: 'm-fathers', caption: 'Fathers' },
  ] }),
};
