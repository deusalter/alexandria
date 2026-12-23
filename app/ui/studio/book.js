// Your days as an open book, seen from its head: every two hundred words a leaf, in the order they came. Where words
// were taken out a leaf is cut and its stub stands. This works out where each leaf goes; ui/studio/days.js draws it.
//
// Angles are in degrees: 180 lies flat to the left, where the first day is, 90 stands upright, 0 lies flat to the right.
export const LEAF = 200;
const NONE = .07, FLAT = 174, HALF = .5;      // a day without a word is a gap this wide; a stub takes half the room of a leaf
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);

/** What a day holds: words by hand, words that came in whole, words taken out. */
export const held = (d) => ({ hand: d.written + (d.untold?.added || 0), came: sum(d.came) + (d.elsewhere || 0), out: d.out + (d.untold?.out || 0) });
const number = (day) => Date.parse(day + 'T00:00:00Z') / 864e5;
/** A thin book stands half closed, and opens as it grows. */
export const opening = (leaves) => Math.min(FLAT, 40 + 3.4 * leaves);

/**
 * data: what GET days answers. -> { from, to, days: [{ day, at, from, to }], leaves: [{ a, kind, i }], marks: [{ text, a }] }
 * from, to: the two covers. Kinds: hand, first (the first leaf of a day), came, cut, and before: what stood there
 * when the days began, with i -1. A handful of words mended is no leaf cut.
 */
export function bind(data) {
  const { days, before = 0, target } = data, weigh = (h) => h.hand + h.came + h.out * HALF, all = days.map(held);
  const written = before + all.reduce((n, h) => n + weigh(h), 0), whole = Math.max(1, written + (target?.left || 0)), from = 90 + opening(Math.max(1, written) / LEAF) / 2, to = 90 - opening(whole / LEAF) / 2, open = from - to;
  const first = days.length ? number(days[0].day) : 0, empties = days.length ? number(days.at(-1).day) - first + 1 - days.length : 0, gap = empties ? Math.min(NONE, open * .15 / empties) : 0;
  const per = (open - gap * empties) / whole, out = { from, to, days: [], leaves: [], marks: [] }; let a = from, last = first - 1;
  const lay = (words, i, kind, share = 1) => { if (!words) return; const n = kind === 'cut' ? Math.round(words / LEAF + (all[i].hand || all[i].came ? .2 : 1)) : Math.max(1, Math.round(words / LEAF)), wide = words * share * per; for (let k = 0; k < n; k++) out.leaves.push({ a: a - wide * (k + .5) / n, kind: kind === 'hand' && !k ? 'first' : kind, i }); a -= wide; };
  const several = days.length && number(days.at(-1).day) - first > 400; let named = null;
  lay(before, -1, 'before');
  days.forEach((d, i) => {
    a -= (number(d.day) - last - 1) * gap; last = number(d.day); const name = several ? d.day.slice(0, 4) : d.day.slice(0, 7);
    if (name !== named) { named = name; const say = (month) => new Date(d.day + 'T00:00:00Z').toLocaleDateString('en-GB', { month, timeZone: 'UTC' }); out.marks.push({ name, text: several ? name : say('long'), short: several ? name : say('short'), a, size: 0 }); }
    const start = a, h = all[i]; lay(h.hand, i, 'hand'); lay(h.came, i, 'came'); lay(h.out, i, 'cut', HALF); out.days.push({ day: d.day, from: start, to: a, at: (start + a) / 2 }); out.marks.at(-1).size += weigh(h);
  });
  for (const m of out.marks) if (out.marks.some((x) => x !== m && x.text === m.text)) m.twice = true; for (const m of out.marks) { if (m.twice) for (const x of ['text', 'short']) m[x] += ' ' + m.name.slice(0, 4); delete m.twice; delete m.name; }
  return out;
}

// ---- where that is on the page ----
/** R: the length of a leaf, x and y: the foot of the spine. A leaf leaves the spine upright and falls to its side; bend 1 is a straight one. */
export function leafAt({ x, y, R, k = 1, bend = .34 }, a, r = 1) {
  const up = (90 + (a - 90) * bend) * Math.PI / 180, end = a * Math.PI / 180, from = [x + (90 - a) * .1 * k, y], q = [x + R * r * .62 * Math.cos(up), y - R * r * .62 * Math.sin(up)], to = [x + R * r * Math.cos(end), y - R * r * Math.sin(end)];
  const at = (t) => { const s = 1 - t; return [s * s * from[0] + 2 * s * t * q[0] + t * t * to[0], s * s * from[1] + 2 * s * t * q[1] + t * t * to[1]]; };
  return { from, q, to, at };
}

/** The names around the edge: each as near to its place as the others let it, and the smaller of two that would touch left out. */
export function around(marks, { x, y, R }, { wide, high, gap = 26, W = Infinity }) {
  const rad = Math.PI / 180, box = (m) => { const c = Math.cos(m.at * rad), s = Math.sin(m.at * rad), w = wide(m.text), px = x + (R + gap) * c, py = y - (R + gap) * s, left = px - w * (1 - c) / 2; return { l: left, r: left + w, t: py - high / 2 - high * .4 * s, b: py + high / 2 - high * .4 * s }; };
  const touch = (p, q, air) => p.l < q.r + air && q.l < p.r + air && p.t < q.b + air / 4 && q.t < p.b + air / 4;
  let out = marks.map((m) => ({ ...m, at: m.a }));
  for (let n = 0; n < 200; n++) { let moved = false; for (let i = 1; i < out.length; i++) if (touch(box(out[i - 1]), box(out[i]), high * .7)) { out[i - 1].at += .15; out[i].at -= .15; moved = true; } if (!moved) break; }
  for (const m of out) m.far = Math.abs(m.at - m.a) > 7;
  for (const m of [...out].sort((p, q) => p.size - q.size)) if (m.far || out.some((o) => o !== m && touch(box(o), box(m), high * .3))) out = out.filter((o) => o !== m);
  return out.map((m) => { const b = box(m); return { ...m, x: Math.max(4, Math.min(W - 4 - (b.r - b.l), b.l)), y: (b.t + b.b) / 2 }; });
}

/** The day whose leaves pass nearest to a point, or -1 beside the book. */
export function dayAt(book, place, px, py) {
  const r = Math.hypot(px - place.x, py - place.y) / place.R; if (!book.days.length || r < .12 || r > 1.1 || py > place.y + 4) return -1;
  let best = -1, near = Infinity; const t = Math.min(1, r);
  book.days.forEach((d, i) => { const l = leafAt(place, d.at); let a = 0, b = 1; for (let n = 0; n < 12; n++) { const m = (a + b) / 2, p = l.at(m); if (Math.hypot(p[0] - place.x, p[1] - place.y) < t * place.R) a = m; else b = m; } const p = l.at(a), off = Math.hypot(p[0] - px, p[1] - py) - (r > 1 ? (r - 1) * place.R : 0); if (off < near) { near = off; best = i; } });
  return best;
}
