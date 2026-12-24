// What was written on each day: words added and words taken out, by hand, for each manuscript.
//
// A plain file keeps it, manuscripts/<ms-id>/days/<year>.jsonl, one line for a day on one computer:
//   {"id":"2026-12-22-3f9c01ab","day":"2026-12-22","written":612,"out":140,"came":{"pasted":900},"elsewhere":35,"from":"…Z","at":"…Z"}
// written, out   what you typed and took away
// came           words that came in whole: pasted (more than a page), quoted, suggested (taken from an agent), restored
// elsewhere      words found in a chapter that was changed outside the app: nobody can say whose they are
// before         on the first line of a manuscript: the words that stood there when the record began
// from, at       the first and the last save of that day, by which a version finds its day in whatever time zone it is read
//
// A sitting is measured against the text as it stood when you sat down, so a word typed and mended is one word, and a
// scene carried to another chapter is none. What came in whole is laid under that text, as if it had stood there; what
// went and comes back in the same sitting is no news, be it yours or not. No words are kept here: those a day began with are read from the versions the
// archive keeps of every sitting. So are the days from before this file; they cannot tell typing from pasting (`untold`).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import { atomicWriteFile, ensureDir, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getMachineHistoryTag } from '../history/engine.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { PHRASE, makePool, sum, tally } from '../../ui/studio/tally.js';
import { assertManuscriptId, listDirSafe, manuscriptDir, manuscriptVersionsDir, manuscriptVersionsTextDir } from './paths.mjs';

export const PAGE_WORDS = 250;
export const CAME = ['pasted', 'quoted', 'suggested', 'restored'];
const SMALL_IS_YOURS = new Set(['pasted', 'restored']);      // a line moved by hand, a deletion undone
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const two = (n) => String(n).padStart(2, '0');

/** The day it is where you are. */
export function dayOf(ms) { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }
export function isDay(s) {
  if (typeof s !== 'string' || !DAY.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const whole = (n) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

// ---- the file ----
const daysDir = (archiveDir, msId) => safeResolve(manuscriptDir(archiveDir, msId), 'days');
const parse = (raw) => { try { const o = JSON.parse(raw); return o && typeof o === 'object' && isDay(o.day) && typeof o.id === 'string' && Number.isFinite(Date.parse(o.from)) && Number.isFinite(Date.parse(o.at)) ? o : null; } catch { return null; } };
async function readLines(file) {
  let raw; try { raw = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return raw.split(/\r?\n/).filter((l) => l.trim()).map((l) => ({ raw: l, line: parse(l) }));
}
// What cannot be read is passed over: the versions tell about those days.
async function readAll(archiveDir, msId) {
  const dir = daysDir(archiveDir, msId), known = new Map(); let entries = []; try { entries = await listDirSafe(dir); } catch { /* as if there were none */ }
  for (const e of entries) {
    if (!e.isFile() || !/^\d{4}\.jsonl$/.test(e.name)) continue;
    let lines = []; try { lines = await readLines(safeResolve(dir, e.name)); } catch { continue; }
    // A sync that met two copies of the file keeps both lines of a day: the later one knows more.
    for (const { line } of lines) { if (!line) continue; const key = line.id + ' ' + line.from; if (!(known.get(key)?.at > line.at)) known.set(key, line); }
  }
  return [...known.values()];
}
// Only this computer's line is written anew. What cannot be read is not written over: it waits for the next save.
async function keep(archiveDir, msId, line) {
  const dir = daysDir(archiveDir, msId), file = safeResolve(dir, line.day.slice(0, 4) + '.jsonl'), lines = await readLines(file), mine = (l) => l.line?.id === line.id && l.line.from === line.from;
  const at = lines.findIndex(mine), rest = lines.filter((l) => !mine(l)).map((l) => l.raw); rest.splice(at < 0 ? rest.length : at, 0, JSON.stringify(line));
  await ensureDir(dir); await atomicWriteFile(file, rest.join('\n') + '\n', 'utf8');
}
// The archive's own mark for this computer can travel with a folder that is synced whole, so the computer is mixed in.
const computer = async (archiveDir) => crypto.createHash('sha256').update((await getMachineHistoryTag(archiveDir)) + '\n' + os.hostname()).digest('hex').slice(0, 8);

// ---- while you write ----
const MUCH = 20_000, sittings = new Map(), OPEN = 24;     // manuscript folder -> { line, base: Map(n -> text when you sat down), now: Map(n -> text), done, went, counted }: went, the words that went in this sitting; counted, those of them that `done.out` has already; laid, what came in whole { how: runs }, and left, what of it went again
const keyOf = (archiveDir, msId) => { const dir = manuscriptDir(archiveDir, msId); return process.platform === 'win32' ? dir.toLowerCase() : dir; };
/** For tests: as after the app was closed. */
export function forgetSitting(archiveDir, msId) { sittings.delete(keyOf(archiveDir, msId)); }

const plus = (a, b) => { for (const [k, n] of Object.entries(b || {})) if (whole(n)) a[k] = (a[k] || 0) + whole(n); return a; };
const measured = (s) => tally([...s.base.values()], [...s.now.values()]);
function settle(s, t = measured(s)) { s.done.written += t.added; s.done.out += t.out; s.counted.add(t.gone); s.base = new Map(s.now); s.laid = {}; }
// Laid under the text of this sitting, so that they are not counted. A few words within a line would not be known again there: they are taken off the count.
const lay = (s, runs, how = 'again') => { const few = runs.filter((r) => !r.line && r.length < PHRASE), more = runs.filter((r) => !few.includes(r)); s.done.written -= sum(few); if (more.length) under(s, how, [...(s.laid[how] || []), ...more]); };
const under = (s, how, runs) => { s.laid[how] = runs; s.base.set(how, runs.map((r) => r.line ?? r.join(' ')).join('\n')); };
// What came in whole and goes again in the same sitting has not come. -> what else went
function leave(s, gone) {
  for (const how of CAME) if (s.laid[how]?.length) {
    const here = makePool(); here.add(s.laid[how]); const { back, rest } = here.take(gone); if (!back.length) continue; gone = rest;
    s.done.came[how] = Math.max(0, (s.done.came[how] || 0) - sum(back)); if (!s.done.came[how]) delete s.done.came[how];
    (s.left[how] ||= makePool()).add(back); const off = makePool(); off.add(back); under(s, how, off.take(s.laid[how]).rest);
  }
  return gone;
}
// So many of the words of these runs, which are changed: the run that is just as long if there is one, else the longest.
function pick(runs, n) {
  const out = []; while (n > 0 && runs.length) {
    let at = 0; runs.forEach((r, i) => { const a = r.length, b = runs[at].length; if (b >= n ? a >= n && a < b : a > b) at = i; }); const [r] = runs.splice(at, 1);
    if (r.length <= n) out.push(r); else { out.push(r.slice(0, n)); runs.push(r.slice(n)); } n -= r.length;
  } return out;
}

/** What a caller says about words that came in whole: [{ how, words, kept? }], kept when they are from a version. Nonsense is passed over: it may never stop a save. */
export function readCame(raw) {
  return (Array.isArray(raw) ? raw.slice(0, 1000) : []).filter((c) => c && CAME.includes(c.how) && Number.isInteger(c.words) && c.words > (SMALL_IS_YOURS.has(c.how) && c.kept !== true ? PAGE_WORDS : 0)).map(({ how, words, kept }) => ({ how, words, ...(kept === true && { kept: true }) }));
}

const queues = new Map();
/**
 * One save, noted after it: the save does not wait, and never hears of it when the note cannot be kept.
 * changes: [{ n, before, after }] with the whole text of each chapter that changed; came: from readCame;
 * restored: the whole change is an earlier text put back; fresh: a new sitting; elsewhere: words found that nobody
 * typed here; stood(): the words of the manuscript before this save, asked for once in its life.
 */
export function noteWriting(archiveDir, msId, what) {
  const key = keyOf(archiveDir, msId), last = queues.get(key) || Promise.resolve();
  const next = last.then(() => new Promise((r) => { setImmediate(r); })).then(() => note(archiveDir, msId, key, { now: Date.now(), ...what })).catch(() => {}).finally(() => { if (queues.get(key) === next) queues.delete(key); });
  queues.set(key, next);
}
/** Until everything saved so far is noted. */
export async function noted(archiveDir = null, msId = null) { await (msId ? queues.get(keyOf(archiveDir, msId)) : Promise.all([...queues.values()])); }

async function note(archiveDir, msId, key, { changes = [], came = [], restored = false, fresh = false, elsewhere = 0, stood = null, now }) {
  changes = changes.filter((c) => c.before !== c.after); if (!changes.length && !whole(elsewhere)) return;
  const day = dayOf(now); let s = sittings.get(key); if (s?.line.day !== day) s = null;       // over midnight: the new day begins with the text as it stands
  if (!s) {
    const all = await readAll(archiveDir, msId), id = day + '-' + await computer(archiveDir), line = all.filter((l) => l.id === id).sort((a, b) => (a.at < b.at ? 1 : -1))[0] || { id, day, ...(all.length ? {} : { before: whole(await stood?.()) }), from: new Date(now).toISOString() };
    s = { line, base: new Map(), now: new Map(), done: { written: whole(line.written), out: whole(line.out), came: plus({}, line.came), elsewhere: whole(line.elsewhere) }, went: makePool(), counted: makePool(), laid: {}, left: {} };
  }
  sittings.delete(key); sittings.set(key, s); if (sittings.size > OPEN) sittings.delete(sittings.keys().next().value);
  // The text is not as this sitting left it: what happened between was not typed here.
  if (fresh || changes.some((c) => s.now.has(c.n) && s.now.get(c.n) !== c.before)) settle(s);
  for (const c of changes) { if (s.now.get(c.n) !== c.before) s.base.set(c.n, c.before); s.now.set(c.n, c.before); }
  for (const c of changes) s.now.set(c.n, c.after);
  const step = tally(changes.map((c) => c.before), changes.map((c) => c.after)), apart = (runs, others) => { const p = makePool(); p.add(others); return p.take(runs).rest; }, come = apart(step.come, step.gone), gone = apart(step.gone, step.come);
  if (restored) came = [{ how: 'restored', words: sum(come), kept: true }];
  const known = s.went.take(come), { back } = known; let { rest } = known; s.went.add(leave(s, gone));
  if (came.length) {
    const again = s.counted.take(back).back; s.done.out = Math.max(0, s.done.out - sum(again)); lay(s, again);
    for (const how of CAME) if (s.left[how]) { const it = s.left[how].take(rest); rest = it.rest; if (it.back.length) { plus(s.done.came, { [how]: sum(it.back) }); lay(s, it.back, how); } }
    for (const c of came) { const n = Math.min(c.words, sum(rest)); if (n > (SMALL_IS_YOURS.has(c.how) && !c.kept ? PAGE_WORDS : 0)) { plus(s.done.came, { [c.how]: n }); lay(s, pick(rest, n), c.how); } }
  }
  s.done.elsewhere += whole(elsewhere);
  const t = measured(s), { id, before, from } = s.line;
  s.line = { id, day, written: Math.max(0, s.done.written + t.added), out: s.done.out + t.out, ...(Object.keys(s.done.came).length ? { came: { ...s.done.came } } : {}), ...(s.done.elsewhere ? { elsewhere: s.done.elsewhere } : {}), ...(before !== undefined ? { before } : {}), from, at: new Date(Math.max(now, Date.parse(s.line.at) || 0)).toISOString() };
  if (t.size > MUCH) settle(s, t);      // or every later save of this sitting would look at all of it again
  await keep(archiveDir, msId, s.line);
}

// ---- what the versions tell ----
// Every sitting begins with a version, so what lies between two of them was done in the sitting that began with the first.
// They never change, so it is worked out once.
const between = new Map(), KEPT = 5000;
// began: when the record begins, and empty: whether the manuscript was empty then. -> { before, sittings: [{ at, until, added, out, began, n }] }
async function fromVersions(archiveDir, msId, { began, empty, current, from }) {
  const dir = manuscriptVersionsDir(archiveDir, msId), textDir = manuscriptVersionsTextDir(archiveDir, msId), list = [];
  for (const e of await listDirSafe(dir)) {
    if (!e.isFile() || !e.name.endsWith('.json') || e.name.startsWith('.')) continue;
    try { const v = JSON.parse(await fs.readFile(safeResolve(dir, e.name), 'utf8')); if (Array.isArray(v?.entries) && Number.isFinite(Date.parse(v.at))) list.push(v); } catch { /* half written, or not ours */ }
  }
  list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  if (began && empty && !(list[0]?.at <= began)) list.unshift({ id: 'nothing', at: began, entries: [] });     // the first sitting of all has no version
  if (!list.length) return { before: null, sittings: [] };
  const read = async (e) => { try { return await fs.readFile(safeResolve(textDir, String(e.textFile)), 'utf8'); } catch { return null; } };
  const byN = (v) => new Map(v.entries.map((e) => [Number(e.n), e])), root = keyOf(archiveDir, msId), seen = new Set(), sittings = [];
  let before = 0; for (const e of list[0].entries) before += wordsIn((await read(e)) ?? '');
  for (let i = 0; i < list.length; i++) {
    const a = byN(list[i]), last = i === list.length - 1, b = last ? null : byN(list[i + 1]), key = last ? null : [root, list[i].id, list[i + 1].id].join('\n');
    for (const [n, e] of a) seen.add(n + ' ' + e.textFile);
    if (from && !last && dayOf(Date.parse(list[i + 1].at)) < from) continue;       // over before the days that are asked for
    let told = key && between.get(key);
    if (!told) {
      const parts = []; let whole = true;
      for (const n of last ? new Set([...current.keys(), ...a.keys()]) : new Set([...b.keys(), ...a.keys()])) {
        const x = a.get(n), y = b?.get(n); if (!last && (x?.textFile === y?.textFile || (y && seen.has(n + ' ' + y.textFile)))) continue;    // the same, or an earlier text put back
        const was = x ? await read(x) : '', is = last ? current.get(n) ?? '' : y ? await read(y) : ''; if (was === null || is === null) { whole = false; continue; } if (was !== is) parts.push([n, was, is]);
      }
      const t = tally(parts.map((p) => p[1]), parts.map((p) => p[2])); told = { added: t.added, out: t.out, began: t.began, n: t.began ? parts.find((p) => p[2].includes(t.began))?.[0] ?? null : null };
      if (key && whole) { if (between.size >= KEPT) between.clear(); between.set(key, told); }
    }
    if (told.added || told.out) sittings.push({ at: list[i].at, until: list[i + 1]?.at ?? null, ...told });
  }
  return { before, sittings };
}

// ---- reading it ----
/** Until the day you chose there are so many days, today among them, and so many words for each. */
function aim(meta, words, today, line) {
  const goal = whole(meta.targetWords) || null, by = isDay(meta.targetDate) ? meta.targetDate : null, day = whole(meta.dayTarget) || null; if (!goal && !day) return null;
  const left = goal && Math.max(0, goal - words), days = by && by >= today ? Math.round((Date.parse(by) - Date.parse(today)) / 864e5) + 1 : null;
  const morning = goal && Math.max(0, goal - (words - line));       // what was left when the day began, so that the share stands still while you write
  return { words: goal, by, day, left, days, aDay: day || (goal && days ? Math.ceil(morning / days) : null) };
}

/** Every day with something to tell, oldest first. draft: what GET draft answers. */
export async function writingDays(archiveDir, msId, draft, { from = null, to = null, now = Date.now() } = {}) {
  assertManuscriptId(msId); for (const d of [from, to]) if (d !== null && !isDay(d)) throw httpError(400, 'from and to must be days like 2026-12-22.');
  const { manuscript, texts } = draft, current = new Map(manuscript.chapters.map((c) => [Number(c.n), texts[two(c.n)]?.text ?? '']));
  await noted(archiveDir, msId); const lines = (await readAll(archiveDir, msId)).sort((a, b) => (a.from < b.from ? -1 : 1)), first = lines.find((l) => l.before !== undefined);
  const old = await fromVersions(archiveDir, msId, { began: first?.from ?? null, empty: first?.before === 0, current, from }).catch(() => ({ before: null, sittings: [] }));
  const all = new Map(), at = (day) => { if (!all.has(day)) all.set(day, { day, written: 0, out: 0 }); return all.get(day); };
  for (const l of lines) {
    const d = at(l.day); d.written += whole(l.written); d.out += whole(l.out); if (whole(l.elsewhere)) d.elsewhere = (d.elsewhere || 0) + whole(l.elsewhere);
    const c = l.came && typeof l.came === 'object' ? plus({}, Object.fromEntries(CAME.map((k) => [k, l.came[k]]))) : {}; if (Object.keys(c).length) d.came = plus(d.came || {}, c);
  }
  // A sitting some of which was noted is counted there, though it may have begun with a chapter moved or named, which is
  // no writing and has no line. The versions add only the words it began with.
  for (const s of old.sittings) {
    const line = lines.find((l) => s.at <= l.at && (!s.until || l.from < s.until)), d = at(line ? line.day : dayOf(Date.parse(s.at)));
    if (!line) { d.untold ||= { added: 0, out: 0 }; d.untold.added += s.added; d.untold.out += s.out; }
    if (s.began && !d.began && (d.written || d.untold)) d.began = { n: s.n, words: d.came || d.elsewhere ? null : s.began };     // where words came in whole, nobody can say these are yours
  }
  const today = dayOf(now), words = [...current.values()].reduce((n, t) => n + wordsIn(t), 0), mine = all.get(today), net = mine ? mine.written - mine.out + Object.values(mine.came || {}).reduce((a, b) => a + b, 0) + (mine.elsewhere || 0) + (mine.untold ? mine.untold.added - mine.untold.out : 0) : 0;
  const days = [...all.values()].filter((d) => (d.written || d.out || d.came || d.elsewhere || d.untold) && (!from || d.day >= from) && (!to || d.day <= to)).sort((a, b) => (a.day < b.day ? -1 : 1));
  return { today, words, before: old.before ?? whole(first?.before), days, target: aim(manuscript, words, today, net) };
}
