// A book read in again, from its own file or from a newer one, keeps its numbers: a chapter and a paragraph that say what they
// said are called what they were called, and so every mark, draft, discovery and place that names one still finds it. What is
// new gets a number that nothing had.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, readJsonIfExists } from '../fs-atomic.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';

const AHEAD = 40; // a mended paragraph is looked for this far on
/** Straight and curly quotation marks, and long and short dashes, are the same words. */
const plain = (s) => String(s || '').normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]|--+/g, '-').replace(/\s+/g, ' ').trim();
/** What a paragraph is known by: its words, or all there is of a picture or a line across the page. */
const sayOf = (b) => plain(b.text) || JSON.stringify({ ...b, id: 0, n: 0, block: 0 });
const bagOf = (b) => new Set(plain(b.text).toLowerCase().match(/[\p{L}\p{N}]+/gu));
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

/** was, now: chapters as they stand in the archive. A map from every name that `now` came with to the one it goes by. */
export function namesKept(was, now) {
  const names = new Map(), of = chapterPairs(was, now), free = namer(was.map((t) => t.id));
  now.forEach((t, i) => {
    const old = of.has(i) ? was[of.get(i)] : null, id = old ? old.id : free(t.id); names.set(t.id, id);
    const under = (x) => (x.startsWith(t.id) ? id + x.slice(t.id.length) : x);
    for (const part of ['blocks', 'footnotes']) {
      const here = t[part] || [], there = old?.[part] || [], same = pairs(there, here), fresh = namer(there.map((b) => b.id));
      here.forEach((b, k) => { if (b.id && same.has(k)) names.set(b.id, there[same.get(k)].id); });
      here.forEach((b, k) => { if (b.id && !same.has(k)) names.set(b.id, fresh(under(b.id))); });
    }
  });
  return names;
}

const chaptersIn = async (dir) => {
  const names = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const all = await Promise.all(names.map((f) => readJsonIfExists(path.join(dir, f), null).catch(() => null)));
  return all.filter((t) => typeof t?.id === 'string' && Array.isArray(t.blocks));
};
/** The chapters this book had: on the shelf, or in the trash, from where the same file takes its name again. */
async function chaptersBefore(archiveDir, id) {
  const here = await chaptersIn(path.join(archiveDir, 'books', id, 'text')); if (here.length) return here;
  const trash = path.join(archiveDir, 'trash', 'books'); let last = null;
  for (const name of await fs.readdir(trash).catch(() => [])) {
    const about = await readJsonIfExists(path.join(trash, name, 'trash-meta.json'), null).catch(() => null);
    if (about?.originalId === id && !(String(about.trashedAt || '') < String(last?.at || ''))) last = { name, at: about.trashedAt };
  }
  return last ? chaptersIn(path.join(trash, last.name, 'text')) : [];
}

/** For the book that is about to be written: { meta, texts } with the names it had, or null for one that is new. */
export async function keepNumbers(archiveDir, meta, texts) {
  const was = await chaptersBefore(archiveDir, meta.id); if (!was.length) return null;
  const names = namesKept(was, texts.map((t) => t.data)); if ([...names].every(([a, b]) => a === b)) return { meta, texts };
  return { meta: renamed(meta, names), texts: texts.map((t) => ({ ...t, data: renamed(t.data, names) })) };
}

/**
 * A mark whose words stand no longer where it says goes to where they do, if that is one place only. Any other stays as it is.
 * Nothing else of it changes.
 */
export async function followWords(archiveDir, id, texts) {
  const file = path.join(archiveDir, 'notes', id + '.jsonl'), all = texts.flatMap((t) => [...t.blocks, ...(t.footnotes || [])].filter((b) => b.text).map((b) => [t.id, b])), by = new Map(all.map(([t, b]) => [b.id, b]));
  await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const raw = await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; }); let moved = false;
    const lines = raw.split('\n').map((line) => {
      let a; try { a = JSON.parse(line); } catch { return line; } if (typeof a?.quote !== 'string' || !a.quote.trim() || by.get(a.target || a.block)?.text.includes(a.quote)) return line;
      const found = all.filter(([, b]) => b.text.includes(a.quote)), [text, b] = found[0] || [], start = b ? b.text.indexOf(a.quote) : -1; if (found.length !== 1 || b.text.indexOf(a.quote, start + 1) >= 0) return line;
      moved = true; return JSON.stringify({ ...a, textId: text, ...(a.target ? { target: b.id } : {}), ...(a.block ? { block: b.id } : {}), start, end: start + a.quote.length });
    });
    if (moved) await atomicWriteFile(file, lines.join('\n'), 'utf8');
  });
}
