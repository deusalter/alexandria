// A book read in again, from its own file or from a newer one, keeps its numbers: a chapter and a paragraph that say what they
// said are called what they were called, and so every mark, draft, discovery and place that names one still finds it. What is
// new gets a number that nothing had.
import fs from 'node:fs/promises';
import path from 'node:path';
import { readJsonIfExists } from '../fs-atomic.mjs';
import { chaptersIn, wordsOf } from './place-marks.mjs';

const AHEAD = 40; // a mended paragraph is looked for this far on
/** Straight and curly quotation marks, and long and short dashes, are the same words. */
const plain = (s) => String(s || '').normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]|--+/g, '-').replace(/\s+/g, ' ').trim();
/** What a paragraph is known by: its words, or all there is of a picture or a line across the page. */
const sayOf = (b) => plain(wordsOf(b)) || JSON.stringify({ ...b, id: 0, n: 0, block: 0 });
const bagOf = (b) => new Set(plain(wordsOf(b)).toLowerCase().match(/[\p{L}\p{N}]+/gu));
/** Whether two paragraphs are one that was mended: most of the words of each stand in the other. */
function alike(x, y) {
  const most = Math.max(x.size, y.size);
  if (!most || Math.min(x.size, y.size) < most * 0.6) return false;
  let n = 0; for (const w of x) if (y.has(w)) n++;
  return n >= most * 0.6;
}

/** Where each says a thing only once, the longest row of them that stands in the same order in both. */
function anchors(was, now) {
  const once = (list) => { const at = new Map(); list.forEach((k, i) => at.set(k, at.has(k) ? -1 : i)); return at; };
  const old = once(was), rows = [];
  for (const [k, i] of once(now)) if (i >= 0 && old.get(k) >= 0) rows.push([i, old.get(k)]);
  const ends = [], before = new Array(rows.length).fill(-1); // the row that each could go on from
  rows.forEach(([, o], r) => { let lo = 0, hi = ends.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[ends[m]][1] < o) lo = m + 1; else hi = m; } if (lo) before[r] = ends[lo - 1]; ends[lo] = r; });
  const kept = []; for (let r = ends.at(-1) ?? -1; r >= 0; r = before[r]) kept.unshift(rows[r]);
  return { kept, rows };
}

/** Which of these paragraphs was which: a map from the place of one now to its place then. */
export function pairs(was, now) {
  const bags = new Map(), bag = (p) => { if (!bags.has(p)) bags.set(p, bagOf(p)); return bags.get(p); };
  const a = was.map(sayOf), b = now.map(sayOf), to = new Map(), used = new Set(), put = (i, o) => { to.set(i, o); used.add(o); };
  const { kept, rows } = anchors(a, b); for (const [i, o] of kept) put(i, o);
  for (const [i, o] of rows) if (!to.has(i) && !used.has(o)) put(i, o); // moved to another place in the chapter
  let from = 0, old = 0;
  for (const [i, o] of [...kept, [b.length, a.length]]) {
    for (let k = from, at = old; k < i; k++) { if (to.has(k)) continue; const x = a.indexOf(b[k], at); if (x >= 0 && x < o && !used.has(x)) { put(k, x); at = x + 1; } }
    for (let k = from, at = old; k < i; k++) { if (to.has(k)) { at = Math.max(at, to.get(k) < o ? to.get(k) + 1 : at); continue; } for (let x = at; x < o && x < at + AHEAD; x++) if (!used.has(x) && alike(bag(was[x]), bag(now[k]))) { put(k, x); at = x + 1; break; } }
    from = i + 1; old = o + 1;
  }
  return to;
}

/** Which of these chapters was which: the one that says the most of the same, and one that says nothing of it by its title. */
function chapterPairs(was, now) {
  const where = new Map(), scores = [], to = new Map(), used = new Set();
  was.forEach((t, o) => { for (const k of new Set(t.blocks.map(sayOf))) where.set(k, [...(where.get(k) || []), o]); });
  now.forEach((t, i) => {
    const sum = new Map(); for (const k of new Set(t.blocks.map(sayOf))) { const at = where.get(k) || []; for (const o of at) sum.set(o, (sum.get(o) || 0) + Math.min(k.length, 400) / at.length); }
    for (const [o, n] of sum) scores.push([n, i, o]);
  });
  scores.sort((x, y) => y[0] - x[0] || Math.abs(x[1] - x[2]) - Math.abs(y[1] - y[2]));
  const put = (i, o) => { to.set(i, o); used.add(o); }; for (const [, i, o] of scores) if (!to.has(i) && !used.has(o)) put(i, o);
  now.forEach((t, i) => { if (to.has(i) || !t.title) return; const o = was.findIndex((x, k) => !used.has(k) && x.title === t.title); if (o >= 0) put(i, o); });
  return to;
}

/** Gives out names like the ones there are, each with a number that none of them has. */
function namer(ids) {
  const most = new Map(), taken = new Set(ids), split = (id) => /^(.*?)(\d*)$/s.exec(id);
  const see = (id) => { const [, head, n] = split(id); most.set(head, Math.max(most.get(head) || 0, Number(n) || 0)); }; for (const id of ids) see(id);
  return (id) => { if (!taken.has(id)) { taken.add(id); see(id); return id; } const [, head] = split(id), n = (most.get(head) || 0) + 1; most.set(head, n); taken.add(head + n); return head + n; };
}

const WORDS = new Set(['text', 'title', 'label', 'short', 'alt', 'caption', 'tocPath']);
/** The same thing with other names in it. Nothing that is read is touched. */
function renamed(x, names) {
  if (typeof x === 'string') return names.get(x) ?? (x[0] === '#' && names.has(x.slice(1)) ? '#' + names.get(x.slice(1)) : x);
  if (Array.isArray(x)) return x.map((y) => renamed(y, names));
  return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, WORDS.has(k) ? v : renamed(v, names)])) : x;
}

/**
 * was, now: chapters as they stand in the archive. A map from every name that `now` came with to the one it goes by.
 * before: names that were something once, and what that is called since. Nothing new is called so, but what comes back is.
 */
export function namesKept(was, now, before = {}) {
  const gone = Object.keys(before), says = new Map(was.flatMap((t) => [...t.blocks, ...(t.footnotes || [])].map((b) => [sayOf(b), b.id])));
  const names = new Map(), of = chapterPairs(was, now), free = namer([...was.map((t) => t.id), ...gone.filter((id) => !id.includes(':'))]);
  now.forEach((t, i) => {
    const old = of.has(i) ? was[of.get(i)] : null, id = old ? old.id : free(t.id); names.set(t.id, id);
    const under = (x) => (x.startsWith(t.id) ? id + x.slice(t.id.length) : x);
    for (const part of ['blocks', 'footnotes']) {
      const here = t[part] || [], there = old?.[part] || [], same = pairs(there, here), fresh = namer([...there.map((b) => b.id), ...gone.filter((x) => x.startsWith(id + ':'))]);
      here.forEach((b, k) => { if (b.id && same.has(k)) names.set(b.id, there[same.get(k)].id); });
      const back = new Map(gone.filter((x) => x.startsWith(id + ':')).map((x) => [before[x], x])), again = (b) => { const at = says.get(sayOf(b)), x = back.get(at); back.delete(at); return x; };
      here.forEach((b, k) => { if (b.id && !same.has(k)) names.set(b.id, again(b) || fresh(under(b.id))); });
    }
  });
  return names;
}

/**
 * Where a paragraph is that is called something else now: in another chapter, because the book is cut otherwise. Words that stand
 * more than once, as “Yes.”, are known by the paragraph beside them that is known: as far from it as they were, or nearer.
 * A chapter that is no more is where the first of its paragraphs went. before: what an earlier time found.
 */
function whereItWent(was, now, before = {}) {
  const parts = (t) => [...t.blocks, ...(t.footnotes || [])].filter((b) => b.id), there = new Set(now.flatMap((t) => [t.id, ...parts(t).map((b) => b.id)])), says = new Map(), went = {};
  for (const t of now) for (const b of parts(t)) { const k = sayOf(b); says.set(k, says.has(k) ? null : b.id); }
  const at = new Map(now.flatMap((t) => { const all = parts(t); return all.map((b, i) => [b.id, { all, i }]); })), taken = new Set(was.flatMap(parts).map((b) => b.id).filter((id) => there.has(id)));
  for (const t of was) {
    const mine = parts(t), here = (b) => went[b.id] || (there.has(b.id) ? b.id : null);
    for (const b of mine) { const to = !there.has(b.id) && says.get(sayOf(b)); if (to) { went[b.id] = to; taken.add(to); } }
    mine.forEach((b, i) => {
      if (here(b)) return;
      for (const way of [-1, 1]) {
        let far = 1; while (far <= AHEAD && mine[i + way * far] && !here(mine[i + way * far])) far++;
        const beside = far <= AHEAD && mine[i + way * far] && at.get(here(mine[i + way * far])); if (!beside) continue;
        for (let n = far; n > 0; n--) { const x = beside.all[beside.i - way * n]; if (x && !taken.has(x.id) && sayOf(x) === sayOf(b)) { went[b.id] = x.id; taken.add(x.id); return; } }
      }
    });
    if (!there.has(t.id)) { const first = parts(t).find((b) => went[b.id] || there.has(b.id)); if (first) went[t.id] = (went[first.id] || first.id).split(':')[0]; }
  }
  for (const [id, to] of Object.entries(before)) { const at = there.has(to) ? to : went[to]; if (at && !there.has(id)) went[id] = at; }
  return went;
}

const bookIn = async (dir) => ({ was: await chaptersIn(path.join(dir, 'text')), before: (await readJsonIfExists(path.join(dir, 'meta.json'), null).catch(() => null))?.moved || {} });
/** The chapters this book had: on the shelf, or in the trash, from where the same file takes its name again. */
async function bookBefore(archiveDir, id) {
  const here = await bookIn(path.join(archiveDir, 'books', id)); if (here.was.length) return here;
  const trash = path.join(archiveDir, 'trash', 'books'); let last = null;
  for (const name of await fs.readdir(trash).catch(() => [])) {
    const about = await readJsonIfExists(path.join(trash, name, 'trash-meta.json'), null).catch(() => null);
    if (about?.originalId === id && !(String(about.trashedAt || '') < String(last?.at || ''))) last = { name, at: about.trashedAt };
  }
  return last ? bookIn(path.join(trash, last.name)) : here;
}

/** For the book that is about to be written: { meta, texts } with the names it had, and the chapters that it had, `was`; or null for one that is new. */
export async function keepNumbers(archiveDir, meta, texts) {
  const { was, before } = await bookBefore(archiveDir, meta.id); if (!was.length) return null;
  const names = namesKept(was, texts.map((t) => t.data), before);
  if ([...names].some(([a, b]) => a !== b)) { meta = renamed(meta, names); texts = texts.map((t) => ({ ...t, data: renamed(t.data, names) })); }
  const moved = whereItWent(was, texts.map((t) => t.data), before);
  return { meta: Object.keys(moved).length ? { ...meta, moved } : meta, texts, was };
}
