// Words you wrote and took out since. The earlier days still have them, and Search looks here for what stands nowhere now:
// a passage you cut from a chapter, a note you threw away, what you had written beside a book.
import fs from 'node:fs/promises';
import path from 'node:path';

import { fold, holds, termsOf } from '../../ui/js/match.js';
import { parseFrontMatter } from '../front-matter.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { HISTORY_DIR_NAME, collectTrackedArchiveFiles, eachAtOnce, readAllSnapshotManifests, readHistoryObject } from './engine.mjs';
import { withNames } from './page-names.mjs';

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
  const days = await readAllSnapshotManifests(base), versions = [], seen = new Set(), born = new Map(); // born: page → the first day that has it
  for (const day of days) {
    await breathe();
    for (const f of day.files) {
      const kind = !f.referenceOnly && f.obj && f.sha256 && kindOf(f.path), key = f.path + ' ' + f.sha256;
      if (kind) born.set(f.path, day.at); // the oldest day comes last
      if (!kind || seen.has(key)) continue;
      seen.add(key);
      versions.push({ path: f.path, kind, sha: f.sha256, obj: f.obj, size: f.size, mtimeMs: f.mtimeMs, id: day.id, day: day.day, at: day.at });
    }
  }
  if (was) clearTimeout(was.timer);
  const state = { print, versions, born, last: new Map(), pages: new Map(), letters: 0, reading: Promise.resolve(), read: new Map(), now: null, timer: null };
  for (const v of versions) if (!state.last.has(v.path)) state.last.set(v.path, v);
  archives.set(base, state);
  return state;
}

/** What is on the disk now, and which of the versions kept are there still, under whatever name. */
function nowOf(base, state, lookAgain) {
  if (state.now && Date.now() - state.now.at < lookAgain) return state.now.got;
  const got = (async () => {
    const files = new Map(), here = new Set(), kin = new Map(), fresh = [];
    await eachAtOnce((await collectTrackedArchiveFiles(base)).filter((f) => kindOf(f.path)), async (f) => {
      const st = await fs.stat(f.abs).catch(() => null), last = state.last.get(f.path);
      if (!st) return;
      const same = last && last.size === st.size && last.mtimeMs === Math.round(st.mtimeMs);
      files.set(f.path, { abs: f.abs, print: st.size + ' ' + st.mtimeMs });
      const k = kinOf(f.path);
      if (k) kin.has(k) ? kin.get(k).push(f.path) : kin.set(k, [f.path]);
      if (!same) fresh.push(f.path);
      if (same) here.add(last.sha);
    });
    /** The passages of a page as it is now, folded. */
    const words = (rel) => {
      const { abs, print } = files.get(rel), was = state.read.get(rel);
      if (was?.print === print) return was.got;
      const its = fs.readFile(abs, 'utf8').then((t) => new Set(passagesOf(kindOf(rel), t).map(fold)), () => new Set());
      state.read.set(rel, { print, got: its });
      return its;
    };
    const younger = new Map(); // a day → the pages that came after it
    const after = (day) => { if (!younger.has(day)) younger.set(day, [...files.keys()].filter((p) => state.born.get(p) > day)); return younger.get(day); };
    /** Whether this passage went to another page: one that is its kin, that changed since the last day kept, or, when its page is gone, that came after it. */
    const moved = async (rel, folded) => {
      let n = 0;
      for (const p of [...(kin.get(kinOf(rel)) || []), ...fresh, ...(files.has(rel) ? [] : after(state.last.get(rel).at))]) {
        if (++n % 200 === 0) await breathe();
        if (p !== rel && (await words(p)).has(folded)) return true;
      }
      return false;
    };
    return { files, here, words, moved };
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
 * `[{ path, domain, name, of, versionId, day, at, passages }]`. `passages` begins with the one that has the words.
 */
export async function findCutWords(archiveDir, typed, { lookAgain = LOOK_AGAIN } = {}) {
  const base = path.resolve(archiveDir), terms = termsOf(typed);
  if (terms.reduce((n, t) => n + t.s.length, 0) < 3) return [];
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
    const all = passagesOf(v.kind, buf.toString('utf8')).map((text) => ({ text, folded: fold(text) }));
    state.letters += all.reduce((n, p) => n + 2 * p.text.length, 0);
    state.pages.set(v.obj, all);
  });
  await (state.reading = state.reading.then(reads, reads)); // one after the other: who asks meanwhile waits for all of it

  const found = [], pages = new Set();
  let since = Date.now();
  for (const v of gone) { // the newest first
    if (Date.now() - since > 15) { await breathe(); since = Date.now(); }
    if (pages.has(v.path)) continue;
    const all = state.pages.get(v.obj) || [], i = all.findIndex((p) => holds(p.folded, terms));
    if (i < 0) continue;
    pages.add(v.path); // one line for each page
    if (now.files.has(v.path) && [...(await now.words(v.path))].some((p) => holds(p, terms))) continue; // it says so still
    if (await now.moved(v.path, all[i].folded)) continue;
    found.push({ path: v.path, domain: v.kind, status: now.files.has(v.path) ? 'changed' : 'removed-since', versionId: 'snap:' + v.id, day: v.day, at: v.at, id: v.id, passages: all.slice(i, i + AROUND).map((p) => p.text) });
    if (found.length === FINDS) break;
  }
  const named = new Map();
  for (const id of new Set(found.map((f) => f.id))) for (const f of await withNames(base, id, found.filter((x) => x.id === id))) named.set(f.path, f);
  return found.map(({ path: rel }) => { const { id, status, name = null, of = null, ...f } = named.get(rel); return { ...f, name, of, gone: status === 'removed-since' }; });
}
