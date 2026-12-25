// Words you wrote and took out since. The earlier days still have them, and Search looks here for what stands nowhere now:
// a passage you cut from a chapter, a note you threw away, what you had written beside a book.
import fs from 'node:fs/promises';
import path from 'node:path';

import { fold, holds, termsOf, unbroken } from '../../ui/js/match.js';
import { parseFrontMatter } from '../front-matter.mjs';
import { safeResolve, todayIso } from '../fs-atomic.mjs';
import { HISTORY_DIR_NAME, collectTrackedArchiveFiles, eachAtOnce, readAllSnapshotManifests, readHistoryObject } from './engine.mjs';
import { withNames } from './page-names.mjs';

const EASTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u; // two such letters are a word
const FINDS = 12; // pages at once
const AROUND = 3; // passages of a page: the one that says it, and what followed
const MOST_LETTERS = 24e6; // so much is held of the earlier days, the newest first
const LOOK_AGAIN = 1500; // ms: so long what is on the disk now is taken to be as it was
const LET_GO = 5 * 60e3; // ms after the last question

/** Which kind of page this is, when it holds words of yours. */
const kindOf = (rel) =>
  (/^manuscripts\/[^/]+\/[^/]+\.md$/i.test(rel) && 'manuscript') ||
  (/^memory\/notes\/.+\.(md|markdown|txt)$/i.test(rel) && 'note') ||
  (/^memory\/yours\/[^/]+\.md$/i.test(rel) && 'memory') ||
  (/^notes\/[^/]+\.jsonl$/i.test(rel) && 'annotations') || null;

const said = (text) => text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map((s) => s.trim()).filter(Boolean);
/** What is searched of a passage: a link is the words it shows. */
const foldedOf = (passage) => fold(unbroken(passage).replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1'));
/** The passages of a page, without the lines at its top. Of the marks in a book, what you wrote beside them. */
function passagesOf(kind, raw) {
  const text = raw.replace(/^\uFEFF/, '');
  if (kind !== 'annotations') return said(parseFrontMatter(text).body);
  return text.split(/\r?\n/).flatMap((line) => {
    try { const note = JSON.parse(line)?.note; return typeof note === 'string' ? said(note) : []; } catch { return []; }
  });
}

const breathe = () => new Promise((r) => setImmediate(r)); // others are served meanwhile

const archives = new Map(); // folder → what `stateOf` makes

/** What the folder of days looks like: another print, and it is read again. A page you forgot is then gone here too. */
async function printOf(base) {
  const out = [];
  for (const dir of ['days', 'forgotten']) {
    const at = safeResolve(base, HISTORY_DIR_NAME, dir);
    for (const name of (await fs.readdir(at).catch(() => [])).sort()) {
      const st = await fs.stat(path.join(at, name)).catch(() => null);
      out.push(`${dir}/${name} ${st?.size} ${st?.mtimeMs}`);
    }
  }
  return out.join('\n');
}

async function stateOf(base) {
  const print = await printOf(base), was = archives.get(base);
  if (was?.print === print) return was;
  const days = await readAllSnapshotManifests(base), versions = [], runs = new Map();
  for (const day of days) {
    await breathe();
    for (const f of day.files) {
      const kind = !f.referenceOnly && f.obj && f.sha256 && kindOf(f.path), run = runs.get(f.path), began = { since: day.at, day: day.auto ? day.day : todayIso(new Date(day.at)) };
      if (!kind) continue;
      if (run?.sha === f.sha256) { Object.assign(run, began); continue; } // the oldest day comes last
      const v = { path: f.path, kind, sha: f.sha256, obj: f.obj, size: f.size, mtimeMs: f.mtimeMs, id: day.id, at: day.at, ...began }; // `at`: the last day that had it so
      runs.set(f.path, v);
      versions.push(v);
    }
  }
  if (was) clearTimeout(was.timer);
  const state = { print, versions, oldest: days.at(-1)?.at, last: new Map(), first: new Map(), pages: new Map(), letters: 0, reading: Promise.resolve(), read: new Map(), now: null, timer: null };
  for (const v of versions) { if (!state.last.has(v.path)) state.last.set(v.path, v); if (!(v.since > state.first.get(v.path))) state.first.set(v.path, v.since); }
  archives.set(base, state);
  return state;
}

/** What is on the disk now, and which of the versions kept are there still, under whatever name. */
function nowOf(base, state, lookAgain) {
  if (state.now && Date.now() - state.now.at < lookAgain) return state.now.got;
  const got = (async () => {
    const files = new Map(), here = new Set(), kin = new Map(), fresh = new Set();
    await eachAtOnce((await collectTrackedArchiveFiles(base)).filter((f) => kindOf(f.path)), async (f) => {
      const st = await fs.stat(f.abs).catch(() => null), last = state.last.get(f.path);
      if (!st) return;
      const same = last && last.size === st.size && last.mtimeMs === Math.round(st.mtimeMs);
      files.set(f.path, { abs: f.abs, print: st.size + ' ' + st.mtimeMs });
      const k = kinOf(f.path);
      if (k) kin.has(k) ? kin.get(k).push(f.path) : kin.set(k, [f.path]);
      if (!same) fresh.add(f.path);
      if (same) here.add(last.sha);
    });
    /** The passages of a page as it is now, folded. */
    const words = (rel) => {
      const { abs, print } = files.get(rel), was = state.read.get(rel);
      if (was?.print === print) return was.got;
      const its = fs.readFile(abs, 'utf8').then((t) => new Set(passagesOf(kindOf(rel), t).map(foldedOf)), () => new Set());
      state.read.set(rel, { print, got: its });
      return its;
    };
    const changed = new Map(); // a day → the pages that are not as they were before it. On the very first one they all are new
    const after = (day) => { if (!changed.has(day)) changed.set(day, [...files.keys()].filter((p) => fresh.has(p) || state.last.get(p).since > day || (day !== state.oldest && state.last.get(p).since === day))); return changed.get(day); };
    /** The first other page that `says` this, among those that can have taken in what stood here on that day: its kin, and what changed after it. */
    const other = async (v, says) => {
      let n = 0;
      for (const p of new Set([...(kin.get(kinOf(v.path)) || []), ...after(v.at)])) {
        if (++n % 200 === 0) await breathe();
        if (p !== v.path && says(await words(p), p)) return p;
      }
      return null;
    };
    const drafts = new Map(); // the files that the chapters of a draft had before → those they have
    const chapterOf = async (rel) => {
      const dir = path.posix.dirname(rel);
      if (!drafts.has(dir)) {
        const list = await fs.readFile(safeResolve(base, ...dir.split('/'), 'manuscript.json'), 'utf8').then((t) => JSON.parse(t.replace(/^\uFEFF/, '')).chapters).catch(() => null);
        drafts.set(dir, new Map([list].flat().flatMap((c) => [c?.formerFiles].flat().map((f) => [`${dir}/${f}`, `${dir}/${c?.file}`]))));
      }
      return drafts.get(dir).get(rel);
    };
    /** The page that this one is now: itself, or under another name. One that is new and has half of its passages is taken for it. */
    const nowIs = async (v, all) => {
      if (files.has(v.path)) return v.path;
      const chapter = v.kind === 'manuscript' && (await chapterOf(v.path));
      if (chapter && files.has(chapter)) return chapter;
      const isNew = (p) => !state.first.has(p) || state.first.get(p) > state.last.get(v.path).at;
      return other(v, (its, p) => isNew(p) && kindOf(p) === v.kind && all.filter((x) => its.has(x.folded)).length * 2 >= all.length);
    };
    return { files, here, words, other, nowIs };
  })();
  state.now = { at: Date.now(), got };
  got.catch(() => { state.now = null; });
  return got;
}

/** Under what other pages one looks for what went from this one: those of the same draft, note of the same name, the same day. */
function kinOf(rel) {
  const name = path.posix.basename(rel).toLowerCase(), kind = kindOf(rel);
  if (kind === 'manuscript') return path.posix.dirname(rel).toLowerCase();
  if (kind === 'note') return 'note ' + name;
  return kind === 'memory' ? 'day ' + (/^\d{4}-\d\d-\d\d/.exec(name)?.[0] || name) : null;
}

/**
 * The pages that said this on an earlier day, where the words stand in no passage now, the newest first:
 * `[{ path, domain, name, of, versionId, day, at, passages }]`. `passages` begins with the one that has the words. `day` and `at`
 * are when the page came to be so, as its own earlier days say it; `versionId` is of the last day that had it so.
 */
export async function findCutWords(archiveDir, typed, { lookAgain = LOOK_AGAIN } = {}) {
  const base = path.resolve(archiveDir), terms = termsOf(typed);
  if (terms.reduce((n, t) => n + t.s.length * (EASTERN.test(t.s) ? 2 : 1), 0) < 3) return [];
  const state = await stateOf(base), now = await nowOf(base, state, lookAgain);
  clearTimeout(state.timer);
  state.timer = setTimeout(() => { if (archives.get(base) === state) archives.delete(base); }, LET_GO);
  state.timer.unref?.();

  const gone = state.versions.filter((v) => !now.here.has(v.sha));
  const reads = () => eachAtOnce(gone.filter((v) => !state.pages.has(v.obj)), async (v) => {
    if (state.pages.has(v.obj) || state.letters > MOST_LETTERS) return;
    state.pages.set(v.obj, []);
    const buf = await readHistoryObject(base, v.obj, v.sha).catch(() => null);
    if (!buf) return;
    const all = passagesOf(v.kind, buf.toString('utf8')).map((text) => ({ text, folded: foldedOf(text) }));
    state.letters += all.reduce((n, p) => n + 2 * p.text.length, 0);
    state.pages.set(v.obj, all);
  });
  await (state.reading = state.reading.then(reads, reads)); // one after the other: who asks meanwhile waits for all of it

  const found = [], pages = new Set();
  let since = Date.now();
  for (const v of gone) { // the newest first
    if (Date.now() - since > 15) { await breathe(); since = Date.now(); }
    if (pages.has(v.path)) continue;
    const all = state.pages.get(v.obj) || [], said = all.filter((p) => holds(p.folded, terms));
    if (!said.length) continue;
    pages.add(v.path); // one line for each page, whatever it was called
    const page = await now.nowIs(v, all);
    if (page && page !== v.path) { if (pages.has(page)) continue; pages.add(page); }
    if (page && [...(await now.words(page))].some((p) => holds(p, terms))) continue; // it says so still
    let i = -1;
    for (const p of said) if (!(await now.other(v, (its) => its.has(p.folded)))) { i = all.indexOf(p); break; }
    if (i < 0) continue; // it all went to other pages
    found.push({ path: v.path, domain: v.kind, status: now.files.has(v.path) ? 'changed' : 'removed-since', versionId: 'snap:' + v.id, day: v.day, at: v.since, id: v.id, passages: all.slice(i, i + AROUND).map((p) => p.text) });
    if (found.length === FINDS) break;
  }
  found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const named = new Map();
  for (const id of new Set(found.map((f) => f.id))) for (const f of await withNames(base, id, found.filter((x) => x.id === id))) named.set(f.path, f);
  return found.map(({ path: rel }) => { const { id, status, name = null, of = null, ...f } = named.get(rel); return { ...f, name, of, gone: status === 'removed-since' }; });
}
