// Tables of a PDF. It says only where letters stand and what lines are ruled: a table is known by cells that stand under
// one another with the same room between them in three rows or more. Lines ruled over its whole width, a caption, a column of
// numbers or a head in bold make it sure. Where nothing does, its lines stay lines: no word is lost, doubled or moved.

const CAPTION_RE = /^(?:table|tab\.|tableau|tabelle|tabella|tabla|tabela|tabel|таблица|جدول|טבלה)\s*(?:\p{Nd}|[ivxlc]+\b|[a-z][.\d])/iu;
const NOT_A_TABLE_RE = /^(?:algorithm|listing|procedure|figure|fig\.|box|exhibit)\s*\d/i;
const NUMBER_RE = /^[(\[−–+±~≈<>≤≥$€£¥-]*\p{Nd}[\p{Nd}.,:'’ /٫٬±×–−-]*(?:%|٪|[a-z]{1,3}|°C?)?[)\]*†‡§⁰¹²³⁴-⁹]*$/iu;
const NOTHING_RE = /^(?:[-–—−.·*]|n\/?a|nil|none)$/i;
const LEADERS_RE = /\.{4,}|(?:\. ){3,}|…{2,}/;
const RAISED = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const GOES_ON_RE = /\bcontinued\b|\bcont(?:['’]d|\.)|\bfortsetzung\b|\bfortgesetzt\b|\bsuite\b|\bcontinuación\b|\bcontinua\b/i;

const median = (list) => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
const share = (list, is) => (list.length ? list.filter(is).length / list.length : 0);
const left = (items) => Math.min(...items.map((it) => it.x));
const right = (items) => Math.max(...items.map((it) => it.x1));

/** The room between columns: strips that no line crosses. held: where columns are parted by a ruled line. */
function strips(bands, least, held = []) {
  const runs = bands.flatMap((b) => b.runs), out = [];
  runs.sort((a, b) => a.x0 - b.x0);
  let end = runs[0]?.x1 ?? 0;
  for (const r of runs) {
    if (r.x0 - end >= least) out.push([end, r.x0]);
    end = Math.max(end, r.x1);
  }
  for (const x of held) if (!out.some(([a, b]) => x > a - 3 && x < b + 3) && !runs.some((r) => r.x0 < x - 1.5 && r.x1 > x + 1.5) && runs.some((r) => r.x1 <= x + 1.5) && runs.some((r) => r.x0 >= x - 1.5)) out.push([x, x]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** Whether every column between these strips has something in most lines, so that no strip is only a chance. */
const filled = (bands, found) => [-Infinity, ...found.map(([a, b]) => (a + b) / 2)].every((x, i) => share(bands, (b) => b.runs.some((r) => r.x0 > x - 1 && r.x0 < (found[i]?.[1] ?? Infinity) - 0.5)) > 0.3);

/** The strips of a table, some of whose lines may go over several columns: a head over two of them, the name of a group. */
function columnsIn(bands, least, held) {
  const rows = (b) => bands.length - b.size;
  let best = { strips: strips(bands, least, held), over: new Set() }, worth = best.strips.length * bands.length;
  const over = new Set(), most = Math.min(Math.max(bands.length > 4 ? 2 : 1, Math.floor(bands.length * 0.3)), bands.length - 2);
  while (over.size < Math.min(most, best.over.size + 6)) {
    // Of the widest lines the one that hides the most strips
    const [next] = bands.filter((b) => !over.has(b)).map((b) => ({ b, w: Math.max(...b.runs.map((r) => r.x1 - r.x0)) })).sort((a, b) => b.w - a.w).slice(0, 10).map((c) => ({ ...c, n: strips(bands.filter((x) => x !== c.b && !over.has(x)), least, held).length })).sort((a, b) => b.n - a.n || b.w - a.w);
    over.add(next.b);
    const rest = bands.filter((b) => !over.has(b)), found = strips(rest, least, held);
    if (found.length > best.strips.length && !filled(rest, found)) continue;
    if (found.length * rows(over) > worth) { best = { strips: found, over: new Set(over) }; worth = found.length * rows(over); }
  }
  return best;
}

/** What stands in each column of a line. A run over several of them belongs to the first. null: when it cannot be told. */
function cellsOf(band, cuts) {
  const cells = Array.from({ length: cuts.length + 1 }, () => []);
  for (const run of band.runs) {
    const n = cuts.findIndex((x) => run.x0 < x - 0.5), at = n < 0 ? cuts.length : n;
    const crosses = cuts.some((x) => run.x0 < x - 1.5 && run.x1 > x + 1.5);
    if (cells[at].length && crosses) return null;
    cells[at].push(...run.items);
    if (crosses) band.spans = true;
  }
  return cells;
}

/**
 * Finds the tables of a page. items: what is written on it, from the left and from the top. o: { drawn, width, bandsOf(items),
 * gutters(bands), textOf(items) -> { text, bold }, sameHand(a, b, room) }.
 * Each: { x0, x1, y0, y1, cuts, rows: [{ cells: [[line of a cell: its items]], y }], head: how many of the rows are its head, bands, items }
 */
export function findTables(items, o) {
  const size = median(items.map((it) => it.height)) || 10, { across, down } = o.drawn, taken = new Set(), found = [];
  o.tables = found;
  const bandsAt = (inside) => o.bandsOf(items.filter((it) => !taken.has(it) && inside(it))).map((b) => ruler(b, size)).filter((b) => b.runs.length);
  const keep = (t) => { if (!t) return false; found.push(t); for (const it of t.items) taken.add(it); return true; };

  // Between lines ruled over the same width
  const sets = [];
  for (const l of across.filter((l) => l.to - l.from > 50).sort((a, b) => a.at - b.at)) {
    const own = sets.find((s) => Math.abs(s.from - l.from) < 4 && Math.abs(s.to - l.to) < 4);
    if (own) own.at.push(l.at); else sets.push({ from: l.from, to: l.to, at: [l.at] });
  }
  for (const set of sets.sort((a, b) => b.to - b.from - (a.to - a.from))) {
    // A row that is broken over the end of a page has no line under it there, and none over it on the next one, but its sides go on
    const sides = down.filter((l) => (Math.abs(l.at - set.from) < 4 || Math.abs(l.at - set.to) < 4) && l.from <= set.at.at(-1) + 3 && l.to >= set.at[0] - 3);
    const [head, end] = [Math.min(...sides.map((l) => l.from)), Math.max(...sides.map((l) => l.to))], open = { head: head < set.at[0] - 5, foot: end > set.at.at(-1) + 5 };
    if (open.head) set.at.unshift(head);
    if (open.foot) set.at.push(end);
    if (set.at.length < 2) continue;
    const bands = bandsAt((it) => it.x >= set.from - 4 && it.x1 <= set.to + 4), uprights = down.filter((l) => l.at > set.from + 5 && l.at < set.to - 5);
    // Text that is wider than the lines stands between two tables
    const wider = items.filter((it) => it.str.trim() && !taken.has(it) && it.x < set.to && it.x1 > set.from && (it.x < set.from - 4 || it.x1 > set.to + 4)).map((it) => it.y);
    const within = (i, j) => bands.filter((b) => b.y > set.at[i] && b.y - b.height * 0.3 < set.at[j]);
    const sided = (j) => [...uprights, ...sides].some((l) => l.from < set.at[j - 1] + 3 && l.to > set.at[j] - 3);
    for (let i = 0; i < set.at.length - 1;) {
      if (i && sided(i) && !sided(i + 1)) { i++; continue; }   // what comes after a table that has ruled sides
      let j = i;
      while (j + 1 < set.at.length) {
        const own = within(j, j + 1), says = (b) => b?.items.map((it) => it.str).join('').replace(/\s+/g, '');
        // A few words, and then the same head again: the next table
        if (j > i && !sided(j + 1) && own.length && own.every((b) => b.runs.length === 1) && says(within(j + 1, j + 2)[0]) === says(within(i, i + 1)[0])) break;
        if (wider.some((y) => y > set.at[j] && y < set.at[j + 1]) || (j > i && sided(j) && !sided(j + 1)) || (own.length ? !cellLike(own, set.at[j], set.at[j + 1], set, [...uprights, ...sides]) : set.at[j + 1] - set.at[j] > size)) break;
        j++;
      }
      let t = null;
      for (let tries = 0; j > i && !t && tries < 4; j -= t ? 0 : 1, tries++) {
        const own = within(i, j), rules = set.at.slice(i, j + 1);
        t = ruledTable(own, rules, set, uprights, size, o);
        // A head may have a line only under it
        const over = t && !(i === 0 && open.head) && bands.findLast((b) => b.y < set.at[i] + 1);
        if (over && set.at[i] - over.y < size * 1.3 && over.runs.length > 1 && over.runs.length > t.cuts.length * 0.6 && !over.items.some((it) => taken.has(it))) {
          const more = ruledTable([over, ...own], [over.y - size, ...rules], set, uprights, size, o);
          if (more?.cuts.length >= t.cuts.length) t = more;
        }
        // A cell over several rows goes on over the page too; the row beside it has ended where a line is ruled under it
        const ended = t && across.some((l) => l.from > set.from - 4 && l.to < set.to + 4 && l.at > t.y1 && l.at < set.at[j] + 3);
        if (t) Object.assign(t, { openFoot: open.foot && j === set.at.length - 1 && !ended });
      }
      if (keep(t)) i = j; else i++;
      // What stands between the foot of one and the head of the next belongs to neither
      if (t && i + 2 < set.at.length && !sided(i + 1) && within(i, i + 1).every((b) => b.runs.length === 1)) i++;
    }
  }

  // Without such lines: over the page, or in one of its columns
  const loose = (from, to, whole) => {
    const bands = bandsAt((it) => it.x >= from && it.x1 <= to);
    for (let s = 0; s < bands.length - 1;) {
      const t = bands[s].runs.length > 1 && looseTable(bands, s, size, o, whole);
      if (t && keep(t)) s = t.next; else s++;
    }
  };
  loose(-Infinity, Infinity, true);
  const gutters = o.gutters(bandsAt(() => true).map((b) => b.band));
  if (gutters.length) [0, ...gutters].forEach((g, i, all) => loose(g, all[i + 1] ?? Infinity, false));
  return found.sort((a, b) => a.y0 - b.y0);
}

/** A line of the page with its runs: what stands together in it without a room as wide as that between columns. */
export function ruler(band, size, uprights = []) {
  const runs = [];
  for (const it of band.segments.flatMap((s) => s.items).filter((it) => it.str.trim()).sort((a, b) => a.x - b.x)) {
    const last = runs.at(-1);
    if (last && it.x - last.x1 < Math.max(4.5, size * 0.5) && !uprights.some((l) => l.at > last.x1 - 1 && l.at < it.x + 1 && l.from < band.y && l.to > band.y - size * 0.5)) { last.items.push(it); last.x1 = Math.max(last.x1, it.x1); } else runs.push({ x0: it.x, x1: it.x1, items: [it] });
  }
  return { band, y: band.y, height: band.height, runs, items: runs.flatMap((r) => r.items) };
}

/** Whether what stands between two ruled lines stands as close to them as a cell does. Text between two tables has more room. */
function cellLike(bands, top, foot, set, uprights) {
  if (uprights.some((l) => l.from < top + 3 && l.to > foot - 3)) return true;
  const { height } = bands[0], last = bands.at(-1);
  if (bands.some((b) => CAPTION_RE.test(b.items.map((it) => it.str).join('')))) return false;
  return bands[0].y - height * 0.7 - top < height * 1.7 && foot - last.y < height * 1.9 && !bands.some((b) => b.runs.length === 1 && b.runs[0].x1 - b.runs[0].x0 > (set.to - set.from) * 0.93);
}

function ruledTable(lines, rules, set, uprights, size, o) {
  const bands = lines.map((b) => ruler(b.band, size, uprights));
  if (bands.length < 3 || bands.some((b) => b.items.some((it) => it.turned))) return null;
  const top = rules[0], foot = rules.at(-1), held = uprights.filter((l) => l.to - l.from > (foot - top) * 0.5 && l.from < foot && l.to > top).map((l) => l.at);
  if (NOT_A_TABLE_RE.test(o.textOf(bands[0].items).text)) return null;
  const { strips: free } = columnsIn(bands, Math.max(4.5, size * 0.5), held);
  if (!free.length) return null;
  const cuts = free.map(([a, b]) => (a + b) / 2);
  // Lines over a part of the width: beside them a cell goes over several rows
  const inner = held.length ? o.drawn.across.filter((l) => l.from > set.from - 4 && l.to < set.to + 4 && l.to - l.from < set.to - set.from - 6 && l.to - l.from > size && l.at > top && l.at < foot && !rules.some((y) => Math.abs(y - l.at) < 3)) : [];
  const sides = [set.from, ...held, set.to].sort((a, b) => a - b), grid = held.length > 0 && (rules.length > 3 || inner.length > 0);
  return made(bands, cuts, { o, size, rules: rules.slice(1, -1), ruled: true, grid, x0: set.from, x1: set.to, inner, sides: held.length ? sides : [] });
}

function looseTable(bands, s, size, o, whole) {
  const least = Math.max(4.5, size * 0.55), first = bands.slice(s, s + 6).flatMap((b) => b.runs);
  let best = null;
  if (share(first, (r) => r.items.reduce((n, it) => n + it.str.length, 0) > 24) > 0.7) return null;   // columns of prose
  for (let e = s + 1; e < bands.length; e++) {
    const room = bands[e].y - bands[e - 1].y;
    if (room > size * 3.2 || bands[e].items.some((it) => it.turned)) break;
    const own = bands.slice(s, e + 1), free = strips(own, least);
    if (!free.length) break;
    const full = own.filter((b) => b.runs.length > 1).length;
    if (e - s > 1 && full > 2 && (bands[e].runs.length > 1 || bands[e].runs[0].x0 > free[0][1] - 1)) {
      const at = free.map(([a, b]) => (a + b) / 2), worth = [-Infinity, ...at].filter((x, i) => share(own, (b) => b.runs.some((r) => r.x0 > x && r.x0 < (at[i] ?? Infinity))) > 0.3).length * full;
      if (!best || worth >= best.worth * 0.99) best = { worth, e, free };
    }
  }
  if (!best) return null;
  const cuts = best.free.map(([a, b]) => (a + b) / 2);
  const near = (list) => list.some((b) => CAPTION_RE.test(o.textOf(b.items).text) && !o.tables.some((t) => t.x0 < b.runs.at(-1).x1 && t.x1 > b.runs[0].x0 && b.y > t.y0 - size * 5 && b.y < t.y1 + size * 5));
  const own = bands.slice(s, best.e + 1), captioned = near(bands.slice(Math.max(0, s - 3), s)) || near(bands.slice(best.e + 1, best.e + 3));
  const t = made(own, cuts, { o, size, rules: [], captioned });
  if (!t || !surely(t, captioned)) return null;
  // Two columns of a page that stand beside each other are no table
  if (whole) {
    const others = bands.filter((b) => b.y < own[0].y || b.y > own.at(-1).y).map((b) => b.band);
    const long = (runs) => runs.length > 4 && median(runs.map((r) => r.items.reduce((n, it) => n + it.str.length, 0))) > 20, beside = bands.filter((b) => others.includes(b.band)).flatMap((b) => b.runs);
    if (o.gutters(others).some((g) => g > left(own.flatMap((b) => b.items)) && g < right(own.flatMap((b) => b.items)) && long(beside.filter((r) => r.x1 < g + 3)) && long(beside.filter((r) => r.x0 > g - 3)))) return null;
  }
  return { ...t, next: best.e + 1 };
}

/** Puts the lines of a table into rows. */
function made(bands, cuts, { o, size, rules, ruled = false, grid = false, x0, x1, like = null, inner = [], sides = [] }) {
  const lines = [];
  for (const b of bands) {
    const cells = cellsOf(b, cuts);
    if (!cells) return null;
    lines.push({ y: b.y, height: b.height, spans: b.spans, cells: cells.map((c) => (c.length ? { items: c, x0: left(c), x1: right(c), ...o.textOf(c) } : null)) });
  }
  // A head that stands beside its column, in the middle of a wide one, is no column of its own
  for (let k = 0; !like && k <= cuts.length && cuts.length > 1; k++) {
    const own = lines.filter((l) => l.cells[k]), side = [k - 1, k + 1].find((j) => j >= 0 && j <= cuts.length && own.every((l) => !l.cells[j]));
    if (own.length < 3 && own.every((l) => lines.indexOf(l) < 2) && side !== undefined) return made(bands, cuts.toSpliced(Math.min(k, side), 1), { o, size, rules, ruled, grid, x0, x1, like, inner, sides });
  }
  const n = cuts.length + 1, all = lines.flatMap((l) => l.cells.filter(Boolean));
  if (all.some((c) => LEADERS_RE.test(c.text))) return null;
  const columns = Array.from({ length: n }, (_, k) => {
    const own = lines.map((l) => (l.spans ? null : l.cells[k])).filter(Boolean), body = own.slice(own.length > 2 ? 1 : 0);
    const next = lines.map((l) => (k + 1 < n ? l.cells[k + 1] : null)).filter(Boolean);
    return { x0: Math.min(...own.map((c) => c.x0)), x1: Math.max(...own.map((c) => c.x1)), filled: own.length, number: body.length > 1 && share(body, (c) => NUMBER_RE.test(c.text) || NOTHING_RE.test(c.text)) >= 0.65 && share(body, (c) => NUMBER_RE.test(c.text)) > 0.3, next: Math.min(...next.map((c) => c.x0)) };
  });
  if (like) columns.forEach((c, k) => { const own = like.columns[k]; c.number = own.number; c.x0 = Math.min(c.x0, own.x0); c.x1 = Math.max(c.x1, own.x1); });
  else if (columns.some((c) => !c.filled)) return null;
  // Between two sides that are ruled the room of a cell is known, and need not be guessed from its widest line
  for (const c of columns) {
    const [a, b] = [sides.findLast((x) => x < c.x0 + 1), sides.find((x) => x > c.x1 - 1)];
    if (a !== undefined && b !== undefined && !cuts.some((x) => x > a + 3 && x < b - 3)) c.room = b - a - 2 * Math.min(c.x0 - a, 12);
  }
  const parted = (i) => rules.some((r) => r > lines[i - 1].y - 1 && r < lines[i].y);
  const gaps = lines.slice(1).map((l, i) => (parted(i + 1) ? 0 : l.y - lines[i].y)), least = Math.min(...gaps.filter((g) => g > size * 0.85)), wide = Math.max(...gaps);
  const apart = !grid && gaps.some((g) => g && g < least * 1.1) && wide > least * 1.22 ? gaps.map((g) => g > least * 1.18) : gaps.map(() => false);
  // Where the room between rows is wider than between the lines of a cell, it says where a row ends, unless a row stands there line for line
  const pieces = [];
  lines.forEach((l, i) => { if (!i || parted(i) || apart[i - 1]) pieces.push([l]); else pieces.at(-1).push(l); });
  const sure = grid || apart.filter(Boolean).length > 1;
  const rows = [];
  for (const piece of pieces) {
    const own = overRows(piece, inner, cuts, x0, x1) || rowsOf(piece, columns, { sure, grid, size, o });
    if (!own) return null;
    // The name of a group, in the middle of its rows, stands with the first of them
    if (own.length > 2 && own.length % 2 && rules.length > 1 && !own[0].cells) {
      const named = own.filter((r) => r.lines[0].cells[0]), mid = own[own.length >> 1];
      if (named.length === 1 && named[0] === mid) { own[0].named = mid.lines[0].cells[0]; mid.unnamed = true; }
    }
    rows.push(...own);
  }
  for (const r of rows) {
    r.cells ||= columns.map((_, k) => r.lines.map((l) => l.cells[k]).filter(Boolean));
    if (r.unnamed) r.cells[0] = [];
    if (r.named) r.cells[0] = [r.named];
    r.y = r.lines[0].y;
    r.filled = r.cells.filter((c) => c.length).length;
  }
  const items = bands.flatMap((b) => b.items);
  // Two columns of a row with several lines each that do not go on: rows that do not stand level, and nobody knows which belong together
  const doubtful = (r) => {
    const many = r.cells.map((c, k) => ({ c, k })).filter(({ c }) => c.length > 1), later = many.flatMap(({ c }) => c.slice(1));
    if (r.cells[0].slice(1).some((l) => /^\p{Nd}/u.test(l.text)) || (r.lines.length > 2 && many.filter(({ c }) => c.length === r.lines.length).length > 1 && share(rows, (x) => x.lines.length === 1) > 0.6)) return true;
    return many.filter(({ c, k }) => c.some((l, i) => i && !follows(c[i - 1], l, columns[k], o))).length > 1 || (many.length > 1 && later.length > 3 && share(later, (l) => /^\P{L}*[\p{Ll}\p{Lo}]/u.test(l.text)) < 0.4);
  };
  if (!grid && rows.some(doubtful)) return null;
  if (!like && rows.length < 3 && !(ruled && grid && rows.length > 1)) return null;
  if (!like && share(rows.flatMap((r) => r.cells), (c) => c.length) < 0.4) return null;
  const t = { x0: x0 ?? left(items), x1: x1 ?? right(items), y0: lines[0].y, y1: lines.at(-1).y, height: size, cuts, columns, rows, bands: lines, items, ruled, grid, like };
  if (!like && ruled && n === 2 && counted(rows)) return null;
  t.head = headOf(t, rules, o);
  return t;
}

/** The rows of a piece that has lines ruled over a part of it: what stands beside such a line goes over the rows on both sides of it. */
function overRows(lines, inner, cuts, x0, x1) {
  const [top, foot] = [lines[0].y - lines[0].height, lines.at(-1).y], own = inner.filter((l) => l.at > top && l.at < foot);
  if (!own.length) return null;
  const at = [...new Set(own.map((l) => Math.round(l.at)))].sort((a, b) => a - b).filter((y, i, all) => !i || y - all[i - 1] > 3), edges = [x0, ...cuts, x1];
  const rows = [top, ...at].map((y) => ({ y, lines: [], cells: edges.slice(1).map(() => []) }));
  for (const line of lines) {
    line.cells.forEach((c, k) => {
      if (!c) return;
      const mid = (edges[k] + edges[k + 1]) / 2, ends = at.filter((y) => own.some((l) => Math.abs(l.at - y) < 3 && l.from < mid && l.to > mid));
      const n = at.indexOf(ends.findLast((y) => y < line.y)) + 1;
      rows[n].cells[k].push(c);
      if (!rows[n].lines.includes(line)) rows[n].lines.push(line);
    });
  }
  return rows.filter((r) => r.lines.length);
}

/** Whether the first of two columns only counts: a list with numbers, the lines of a program or of a poem. */
const counted = (rows) => {
  const nums = rows.map((r) => /^\(?(\d+)[.:)]*$/.exec(r.cells[0].map((c) => c.text).join(''))?.[1]).filter(Boolean).map(Number);
  return nums.length >= rows.length * 0.8 && nums.every((n, i) => !i || n === nums[i - 1] + 1);
};

/** Whether a cell goes on in the next line: its next word had no room, or begins small. */
const follows = (a, b, column, o) => /^\p{Ll}/u.test(b.text) || /\p{L}[-\u2010]$/u.test(a.text) || !o.sameHand(a, b, column.room || Math.max(column.x1 - column.x0, a.x1 - a.x0));

/** The lines of a piece of a table, as rows. sure: a piece is one row, unless each of its lines is whole. */
function rowsOf(lines, columns, { sure, grid, size, o }) {
  if (lines.length === 1) return [{ lines }];
  const numbers = columns.map((c, k) => (c.number ? k : -1)).filter((k) => k >= 0), count = (l) => l.cells.filter(Boolean).length;
  const goesOn = (a, b, k) => a && b && follows(a, b, columns[k], o);
  const wraps = (line, row, near) => {
    const above = (k) => row.lines.findLast((l) => l.cells[k])?.cells[k];
    const number = line.cells.some((c, k) => c && columns[k].number && NUMBER_RE.test(c.text));
    if (!number && count(line) < count(row.lines[0]) && line.cells[0] && above(0) && /^\p{Ll}/u.test(line.cells[0].text) && line.cells.every((c, k) => !c || above(k))) return true;
    if (line.spans) return false;
    // Where every cell has something, it goes on only as prose does: no word had room, and there are several in one of them
    if (count(line) === columns.length) return !number && line.cells.every((c, k) => above(k) && !o.sameHand(above(k), c, columns[k].x1 - columns[k].x0)) && line.cells.some((c, k) => above(k).text.split(' ').length > 2 && !/[.!?]$/.test(above(k).text)) && line.cells.some((c) => /^\p{Ll}/u.test(c.text));
    return line.cells.every((c, k) => !c || (!(columns[k].number && NUMBER_RE.test(c.text) && above(k)) && above(k) && (goesOn(above(k), c, k) || (near && count(line) < count(row.lines[0]) && !line.cells[0]))));
  };
  // Within a piece a line that has as much as its first one is a row of its own, unless it goes on
  const own = (line, row) => count(line) === count(row.lines[0]) && (count(line) === columns.length || (!grid && line.cells[0] && count(line) > 1)) && !wraps(line, row, true);
  // Two numbers under one another are never one cell: each line has its row, also where a value is missing in it. What
  // stands in the middle of them all, and beside neither the first nor the last, is a cell over all of these rows
  const isNumber = (l, k) => l.cells[k] && NUMBER_RE.test(l.cells[k].text), counted = numbers.some((k) => lines.filter((l) => isNumber(l, k)).length > 1);
  if (grid && counted) {
    const middle = (lines[0].y + lines.at(-1).y) / 2, over = columns.map((c, k) => {
      const own = lines.filter((l) => l.cells[k]);
      return !c.number && own.length > 0 && !lines[0].cells[k] && !lines.at(-1).cells[k] && Math.abs(own.reduce((n, l) => n + l.y, 0) / own.length - middle) < size * 0.4;
    });
    const rows = [];
    for (const l of lines) {
      const own = l.cells.map((c, k) => (over[k] ? null : c));
      if (!own.some(Boolean)) continue;
      const last = rows.at(-1), goesOn = last && !numbers.some((k) => isNumber(l, k)) && own.every((c, k) => !c || (last.cells[k].length && (/^\p{Ll}/u.test(c.text) || /\p{L}[-\u2010]$/u.test(last.cells[k].at(-1).text))));
      if (goesOn) { last.lines.push(l); own.forEach((c, k) => c && last.cells[k].push(c)); } else rows.push({ lines: [l], cells: own.map((c) => (c ? [c] : [])) });
    }
    over.forEach((yes, k) => { if (yes) rows[0].cells[k] = lines.map((l) => l.cells[k]).filter(Boolean); });
    return rows;
  }
  // The name of a group beside its rows, in their middle: where none of them goes on in the next, each is one
  const named = (l) => count(l) === 1 && l.cells[0], body = lines.filter((l) => !named(l)), other = (l) => l.cells.map((c, k) => (k && c ? 1 : 0)).join('');
  if (grid && body.length > 1 && !lines[0].cells[0] && lines.filter((l) => l.cells[0]).length === 1 && other(body[0]).split('1').length > 2 && body.every((l) => other(l) === other(body[0])) &&
    !body.some((l, i) => i && l.cells.some((c, k) => k && c && (/^\p{Ll}/u.test(c.text) || /\p{L}[-\u2010]$/u.test(body[i - 1].cells[k].text))))) {
    const own = body.map((l) => ({ lines: [l], cells: l.cells.map((c, k) => (k && c ? [c] : [])) }));
    own[0].cells[0] = [lines.find((l) => l.cells[0]).cells[0]];
    return own;
  }
  const rows = [];
  for (const [i, line] of lines.entries()) {
    const row = rows.at(-1), named = i > 1 && row.lines.length > 1 && count(lines[i - 1]) === 1 && lines[i - 1].cells[0] && !line.cells[0] && !row.lines[0].cells[0];
    const close = i && line.y - lines[i - (named ? 2 : 1)].y < size * 0.85;
    if (!row) rows.push({ lines: [line] });
    else if (sure ? !(numbers.length && lines.every((l) => numbers.every((k) => l.cells[k]))) && !own(line, row) : wraps(line, row, true)) row.lines.push(line);
    else if (close) {
      // Between two lines: only the name of a group stands so
      if (count(line) === 1 && line.cells[0] && !row.lines[0].cells[0]) row.lines.push(line);
      else if (count(row.lines[0]) === 1 && row.lines[0].cells[0] && !line.cells[0]) row.lines.push(line);
      else return null;
    } else rows.push({ lines: [line] });
  }
  return rows;
}

/** How many of its rows are the head. */
function headOf(t, rules, o) {
  const { rows, columns, grid } = t, most = Math.max(1, Math.min(4, Math.floor(rows.length / 2))), ground = (r) => o.drawn.grounds.some((g) => g.y0 < r.y && g.y1 > r.y - 2 && g.x1 - g.x0 > (t.x1 - t.x0) * 0.1 && g.x0 < t.x1 && g.x1 > t.x0);
  if (!grid && rules.length) {
    const n = rows.filter((r) => r.y < rules[0]).length;
    if (n && n <= most) return n;
  }
  const bold = (r) => r.cells.flat().length > 0 && r.cells.flat().every((c) => c.bold), heavy = rows.findIndex((r) => !bold(r));
  if (heavy > 0 && heavy <= most && share(rows.slice(heavy), bold) < 0.5) return heavy;
  if (ground(rows[0]) && !rows.slice(1).some(ground)) return 1;
  // Between ruled lines a first row of short names over longer cells
  const long = (r, k) => r.cells[k].reduce((n, c) => n + c.text.length, 0), plain = (c) => c.length === 1 && c[0].text.split(' ').length < 4 && !/[\p{Nd}.!?,;]/u.test(c[0].text);
  if (t.ruled && rows[0].cells.every(plain) && columns.some((_, k) => median(rows.slice(1).map((r) => long(r, k))) > long(rows[0], k) * 2 + 4)) return 1;
  const numbers = columns.map((c, k) => (c.number ? k : -1)).filter((k) => k >= 0), words = (r) => numbers.every((k) => r.cells[k].length ? r.cells[k].every((c) => /\p{L}/u.test(c.text) && !NUMBER_RE.test(c.text)) : true);
  if (!numbers.length || !words(rows[0]) || !numbers.some((k) => rows[0].cells[k].length)) return 0;
  const n = rows.findIndex((r) => !words(r));
  return n > 0 && n <= most ? n : 0;
}

/** Whether a table without ruled lines is one. */
function surely(t, captioned) {
  const { rows, columns, head } = t, n = columns.length, body = rows.slice(head), texts = (k) => body.map((r) => r.cells[k].map((c) => c.text).join(' ')).filter(Boolean);
  const width = t.x1 - t.x0, all = body.flatMap((r) => r.cells.flat());
  if (rows.length < 3 || body.length < 2) return false;
  // Columns of prose: line after line filled
  const own = (k) => t.bands.map((b) => b.cells[k]).filter(Boolean);
  if (columns.filter((c, k) => c.x1 - c.x0 > width * 0.28 && own(k).length > t.bands.length * 0.7 && share(own(k), (b) => b.text.length > 24 && b.x1 - b.x0 > (c.x1 - c.x0) * 0.8) > 0.6).length > 1) return false;
  if (counted(rows.slice(head)) && n === 2) return false;
  if (share(all, (c) => /[=∑∏∫√≤≥∈⊂∀∃→⇒\uF8E0-\uF8FF]|^[()[\]{}|⎛-⎭]$/u.test(c.text)) > 0.15) return false;
  // A list of contents, or of pictures: names, and numbers that only grow
  const last = texts(n - 1).map((s) => (/^\p{Nd}{1,4}$/u.test(s) ? Number(s) : /^[ivxlc]+$/.test(s) ? 0 : NaN)), grows = last.length > 2 && last.every((v, i) => !Number.isNaN(v) && (!i || v >= last[i - 1] || !v));
  const headed = head > 0 && !/^(?:page|pages|p\.|seite|s\.|página|pagina)$/i.test(rows[head - 1].cells[n - 1].map((c) => c.text).join(' '));
  if (grows && n < 4 && !headed) return false;
  if (captioned) return true;
  if (share(all, (c) => /\p{L}.*,\s*\p{Nd}+(?:[–-]\p{Nd}+)?$/u.test(c.text)) > 0.3) return false;   // an index
  const under = rows.slice(head).flatMap((r) => r.lines), stand = (k) => {
    const own = under.map((b) => b.cells[k]).filter(Boolean), by = (of) => { const m = median(own.map(of)); return share(own, (c) => Math.abs(of(c) - m) < 2.5); };
    return Math.max(by((c) => c.x0), by((c) => c.x1), by((c) => (c.x0 + c.x1) / 2)) >= 0.7;
  };
  const whole = share(body, (r) => r.filled === n);
  const numbers = columns.filter((c, k) => k && c.number).length, lettered = share(all, (c) => /\p{L}{2}/u.test(c.text)) > 0.12 || head > 0;
  if (numbers && columns.every((_, k) => stand(k)) && whole >= 0.6) return lettered || (n > 2 && rows.length > 4);
  // Words alone: three columns or more, each from its own left edge, and not as far from one another as the columns of a list
  const edges = columns.map((_, k) => median(under.map((b) => b.cells[k]?.x0).filter((x) => x !== undefined)));
  const level = edges.every((x, k) => share(under.map((b) => b.cells[k]).filter(Boolean), (c) => Math.abs(c.x0 - x) < 2.5) >= 0.85);
  const steps = edges.slice(1).map((x, k) => x - edges[k]), even = Math.max(...steps) - Math.min(...steps) < width * 0.03;
  const bold = head > 0 && rows[0].cells.flat().every((c) => c.bold);
  if (!level || whole < 0.6) return false;
  return n > 2 ? bold || (rows.length > 3 && !even) : bold && rows[0].filled === n;
}

/** The words of a table: its cells as text, where a line that was ended by hand stays one. join(lines) -> text */
export function wordsOf(t, join) {
  const rows = t.rows.map((r) => r.cells.map((lines, k) => join(lines, t.columns[k].room || t.columns[k].x1 - t.columns[k].x0 || 0)));
  const texts = rows.map((r) => r.filter(Boolean).join(' | ').replace(/\n/g, ' ')), breaks = [];
  let at = 0;
  t.rows.forEach((r, i) => { if (r.page) breaks.push({ offset: at, page: r.page }); at += texts[i].length + 1; });
  return { headers: rows.slice(0, t.head), rows: rows.slice(t.head), text: texts.join('\n'), breaks };
}

/** Whether a page is worth a look: three of twelve lines have a room in them at the same place, and little on one side of it. Prose in columns fills them. */
export function mayHoldTable(bands) {
  const rooms = bands.map((b) => {
    const items = b.segments.flatMap((s) => s.items).filter((it) => it.str.trim()).sort((p, q) => p.x - q.x), own = [], all = items.reduce((n, it) => n + it.str.length, 0);
    let end = -Infinity, before = 0;
    for (const it of items) {
      if (it.x - end > 4.5 && before && (Math.min(before, all - before) < 25 || b.segments.some((s) => s.items.reduce((n, x) => n + x.str.length, 0) < 25))) own.push([end, it.x]);
      end = Math.max(end, it.x1);
      before += it.str.length;
    }
    // Where words are driven apart to fill the line, no room among them stands out
    const sizes = own.map(([a, b]) => b - a).sort((a, b) => b - a);
    return own.filter(([a, b]) => b - a > 7.5 || (b - a === sizes[0] && !(sizes[1] > sizes[0] * 0.7)));
  });
  // Lines that begin further in, one after another, among others that do not: the second column of a table with a narrow first one
  const x = bands.map((b) => Math.min(...b.segments.map((s) => s.x0))), level = (a, b) => Math.abs(a - b) < 1.5;
  const deeper = (at, i) => at - Math.min(...x.slice(i, i + 12)) > 15 && x.slice(i, i + 12).filter((v) => level(v, at)).length > 3 && x.slice(i, i + 11).some((v, k) => level(v, at) && level(x[i + k + 1], at)) && x.slice(i, i + 12).filter((v) => level(v, Math.min(...x.slice(i, i + 12)))).length > 2;
  return x.some((at, i) => deeper(at, i)) || rooms.some((own, i) => own.some(([a, b]) => rooms.slice(i + 1, i + 12).filter((o) => o.some(([c, d]) => Math.min(b, d) - Math.max(a, c) > 4.5)).length > 1));
}

/** Two cells that are written as one piece, parted where a line is ruled between them. */
export function partedByLines(items, down) {
  const lines = down.filter((l) => l.to - l.from > 8);
  if (!lines.length) return items;
  const part = (it) => {
    const l = !it.turned && /\S\s+\S/.test(it.str) && lines.find((l) => l.at > it.x + 3 && l.at < it.x1 - 3 && l.from < it.y - it.height * 0.5 && l.to > it.y);
    if (!l) return [it];
    const at = ((l.at - it.x) / (it.x1 - it.x)) * it.str.length, [space] = [...it.str.matchAll(/\s+/g)].map((m) => ({ from: m.index, to: m.index + m[0].length })).sort((a, b) => Math.abs((a.from + a.to) / 2 - at) - Math.abs((b.from + b.to) / 2 - at));
    if (Math.abs((space.from + space.to) / 2 - at) > 2.5 || !it.str.slice(0, space.from).trim() || !it.str.slice(space.to).trim()) return [it];
    return [{ ...it, str: it.str.slice(0, space.from), x1: l.at - 2.5, width: l.at - 2.5 - it.x }, ...part({ ...it, str: it.str.slice(space.to), x: l.at + 2.5, width: it.x1 - l.at - 2.5 })];
  };
  return items.flatMap(part);
}

const wordsIn = (row) => row.cells.map((c) => c.map((l) => l.text).join(' ')).join('|');

/**
 * A table that ends at the foot of a page and begins again at the head of the next is one: its head, printed again, is left
 * out, and so is a line that only says that it goes on. A few rows alone on one of the two pages are known by the others.
 * found: page number -> { o, items, tables }
 */
export function goOnOverPages(found) {
  let table = null;   // the whole of the one that may go on
  for (let p = 1; p < found.length; p++) {
    const here = found[p], next = found[p + 1];
    if (!here) { table = null; continue; }
    const last = here.tables.at(-1), t = last?.gone ? table : last;
    table = null;
    if (!next) continue;
    let foot = last && edge(here, last, false), top = next.tables[0], head = top && edge(next, top, true);
    let from = last, whole = t;
    if (foot && !(head && alike(last, top))) {
      top = more(last, next, true);
      head = top && next.o.apart([top, ...next.tables]) && edge(next, top, true);
      if (head) next.tables.unshift(top);
    } else if (head && !foot) {
      whole = from = more(top, here, false);
      foot = from && here.o.apart([...here.tables, from]) && edge(here, from, false);
      if (foot) here.tables.push(from);
    }
    if (!foot || !head || !alike(from, top)) continue;
    joinTables(whole, top, p + 1, next.o);
    from.left = [...(from.left || []), ...foot];
    top.gone = true;
    top.left = head;
    table = whole;
  }
}

const itemsOf = (bands) => bands.flatMap((b) => b.segments.flatMap((s) => s.items));

/** Whether a line at the head or the foot of a page is what is printed on every page: its number, alone or beside a short name. */
const running = (b, o) => /^[-–—\s]*(?:\p{Nd}{1,4}|[ivxlc]+)[-–—\s]*$|^\p{Nd}{1,4}\s.{2,70}$|^.{2,70}\s\p{Nd}{1,4}$/u.test(o.textOf(itemsOf([b])).text) && (b.y < o.height * 0.2 || b.y > o.height * 0.8);

/** What says that the table goes on, when it is the first or the last of its page, but for what is printed over and under every page. Else null. */
function edge({ o, items, tables }, t, top) {
  const own = new Set(tables.flatMap((x) => x.items)), bands = o.bandsOf(items.filter((it) => !own.has(it))), beyond = bands.filter((b) => (top ? b.y < t.y0 : b.y > t.y1));
  const says = beyond.filter((b) => saysItGoesOn(o.textOf(itemsOf([b])).text)), outer = top ? beyond[0] : beyond.at(-1);
  const rest = beyond.filter((b) => !says.includes(b) && !(b === outer && running(b, o)));
  if (rest.length > 2 || rest.some((b) => (top ? b.y > o.height * 0.12 : b.y < o.height * 0.88)) || (top ? t.y0 > o.height * 0.35 : t.y1 < o.height * 0.55)) return null;
  // A page's number that stands too high to be known as one would come between the rows
  const number = !top && outer && outer.y < o.height * 0.85 && !says.includes(outer) && /^[-–—\s]*\p{Nd}{1,4}[-–—\s]*$/u.test(o.textOf(itemsOf([outer])).text) ? [outer] : [];
  return itemsOf([...says, ...number]);
}

/** Whether the columns of two tables stand alike. */
function alike(a, b) {
  if (b.like === a || a.like === b) return true;
  const shift = b.x0 - a.x0;
  return a.cuts.length === b.cuts.length && a.ruled === b.ruled && b.columns.every((c, k) => {
    const own = a.columns[k];
    return Math.min(Math.abs(c.x0 - shift - own.x0), Math.abs(c.x1 - shift - own.x1), Math.abs(c.x0 + c.x1 - 2 * shift - own.x0 - own.x1) / 2) < 6;
  });
}

/** The few rows of a table that stand alone at the head or the foot of the page after or before it. */
function more(t, { o, items, tables }, top) {
  const own = new Set(tables.flatMap((x) => x.items)), size = t.height, bands = o.bandsOf(items.filter((it) => !own.has(it))).map((b) => ruler(b, size, o.drawn.down)).filter((b) => b.runs.length);
  const rows = [], beyond = (b) => b.y < o.height * 0.12 || b.y > o.height * 0.88 || saysItGoesOn(o.textOf(b.items).text);
  const fits = (b) => b.runs.every((r) => !t.cuts.some((x) => r.x0 < x && r.x1 > x) && t.columns.some((c) => Math.min(Math.abs(r.x0 - c.x0), Math.abs(r.x1 - c.x1), Math.abs(r.x0 + r.x1 - c.x0 - c.x1) / 2) < 4)) && !b.items.some((it) => it.turned);
  const rules = o.drawn.across.filter((l) => Math.abs(l.from - t.x0) < 4 && Math.abs(l.to - t.x1) < 4).map((l) => l.at);
  const sides = o.drawn.down.filter((l) => (Math.abs(l.at - t.x0) < 4 || Math.abs(l.at - t.x1) < 4) && rules.some((y) => y > l.from - 3 && y < l.to + 3)), reach = sides.length ? [Math.min(...sides.map((l) => l.from)), Math.max(...sides.map((l) => l.to))] : [];
  if (reach[0] < rules[0] - 5) rules.unshift(reach[0]);
  if (reach[1] > rules.at(-1) + 5) rules.push(reach[1]);
  if (t.ruled && rules.length < 2) return null;
  const outer = top ? bands[0] : bands.at(-1);
  for (const b of top ? bands : bands.toReversed()) {
    const inside = !t.ruled || (b.y > rules[0] && b.y < rules.at(-1) + 1), near = !rows.length || Math.abs(b.y - rows.at(-1).y) < size * (t.ruled ? 3.2 : 2.4);
    if (inside && near && fits(b) && (rows.length || t.ruled || b.runs.length > 1)) rows.push(b);
    else if (rows.length || !(beyond(b) || (b === outer && running(b.band, o)))) break;
  }
  if (new Set(rows.flatMap((b) => b.runs.map((r) => t.cuts.filter((x) => x < r.x0).length))).size < 2) return null;
  if (!top) rows.reverse();
  while (!t.ruled && rows.length && rows.at(top ? -1 : 0).runs.length < 2 && (!top || rows.at(-1).runs[0].x0 < t.cuts[0])) rows.splice(top ? -1 : 0, 1);
  if (!t.ruled && t.columns.some((c, k) => c.number && !rows.some((b) => b.runs.some((r) => r.x0 > (t.cuts[k - 1] ?? -Infinity) && r.x1 < (t.cuts[k] ?? Infinity))))) return null;
  return made(rows, t.cuts, { o, size, rules: rules.slice(1, -1), ruled: t.ruled, grid: t.grid, x0: t.x0, x1: t.x1, like: t });
}

function joinTables(t, next, page, o) {
  let rows = next.rows, head = Math.max(t.head, 1);
  if (rows.length > head && (t.head || !t.rows[0].cells.flat().some((c) => NUMBER_RE.test(c.text))) && t.rows.slice(0, head).every((r, i) => wordsIn(r) === wordsIn(rows[i]))) { t.head = head; rows = rows.slice(head); }
  const [first, last] = [rows[0], t.rows.at(-1)];
  // A row that was broken over the page goes on in it
  const small = first?.cells.flat().some((c) => /^\p{Ll}/u.test(c.text)), number = (c) => c.length && NUMBER_RE.test(c[0].text);
  // Beside a cell over several rows a row may end with the page and show no line under it: two numbers are never one cell, and what begins anew in all its cells is a row
  const goesOn = t.openFoot && first && last && !first.cells.some((c, k) => number(c) && number(last.cells[k])) && (small || first.cells.filter((c) => c.length).length < 2);
  if (first && last && (goesOn || (!first.cells[0].length && (!t.grid || small) && first.cells.every((c, k) => !c.length || (last.cells[k].length && !NUMBER_RE.test(c[0].text) && (/^\p{Ll}/u.test(c[0].text) || !o.sameHand(last.cells[k].at(-1), c[0], t.columns[k].room || t.columns[k].x1 - t.columns[k].x0))))))) {
    first.cells.forEach((c, k) => last.cells[k].push(...c));
    rows = rows.slice(1);
  }
  t.openFoot = next.openFoot;
  if (rows[0]) rows[0].page = page;
  t.rows.push(...rows);
  if (t.like === next) t.head = Math.max(t.head, headOf(t, [], o));
}

export const raised = (mark) => [...mark].map((c) => RAISED[c] || c).join('');
export const saysItGoesOn = (text) => text.length < 120 && GOES_ON_RE.test(text);
