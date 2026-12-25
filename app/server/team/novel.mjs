// What belongs to a novel besides its chapters: the folders of notes you keep for it. Said once for each novel, in
// manuscripts/<id>/belongs.json: { "folders": ["The Salt Assize"], "showFirst": false }. Until you say it, a folder with
// the novel's own name is taken for it. showFirst: what an agent does to this novel waits until you have seen it.
import fs from 'node:fs/promises';
import { atomicWriteJson, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { assertManuscriptId, formatChapterId, manuscriptDir, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { filterOutboundItems } from '../memory/privacy.mjs';
import { listNotes, validateRelPath } from '../notes/store.mjs';
import { castFor } from '../people/index.mjs';
import { keyOf } from '../people/cast.mjs';
import { plain, takesOut } from './hand.mjs';
import { closed, struck } from '../../ui/desk/withheld.js';

const filePath = (archiveDir, id) => safeResolve(manuscriptDir(archiveDir, id), 'belongs.json');
const under = (path, folder) => path.toLowerCase().startsWith(folder.toLowerCase() + '/');
export const inFolders = (path, folders) => folders.some((f) => under(path, f));

async function metaOf(archiveDir, id) {
  assertManuscriptId(id); try { return JSON.parse(await fs.readFile(manuscriptMetaPath(archiveDir, id), 'utf8')); } catch (e) { if (e.code === 'ENOENT') throw httpError(404, `Manuscript "${id}" not found.`); throw e; }
}
export const everyNote = async (archiveDir) => (await listNotes(archiveDir, { limit: 5000 })).notes.filter((n) => n.kind === 'markdown');
export const foldersOf = (notes) => { const all = new Set(); for (const n of notes) { const p = (n.folder || '').split('/').filter(Boolean); p.forEach((_, i) => all.add(p.slice(0, i + 1).join('/'))); } return [...all]; };
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);

/** { id, title, folders, showFirst, guessed }: guessed when you have not said it yet. */
export async function novelOf(archiveDir, id, notes = null) {
  const { title } = await metaOf(archiveDir, id); let said = null;
  try { const o = JSON.parse(await fs.readFile(filePath(archiveDir, id), 'utf8')); if (o && Array.isArray(o.folders)) said = o; } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
  if (said) return { id, title, folders: said.folders.filter((f) => typeof f === 'string' && f), showFirst: said.showFirst === true, guessed: false };
  const like = foldersOf(notes || await everyNote(archiveDir)).filter((f) => keyOf(nameOf(f)) === keyOf(title || '')).sort((a, b) => a.length - b.length);
  return { id, title, folders: like.slice(0, 1), showFirst: false, guessed: true };
}

export async function sayNovel(archiveDir, id, body) {
  const was = await novelOf(archiveDir, id), folders = body?.folders === undefined ? was.folders : body.folders, showFirst = body?.showFirst === undefined ? was.showFirst : body.showFirst;
  if (!Array.isArray(folders) || folders.length > 40 || typeof showFirst !== 'boolean') throw httpError(400, 'Say folders (a list) and showFirst (true or false).');
  const clean = [...new Set(folders.map((f) => validateRelPath(f)))], there = new Set(foldersOf(await everyNote(archiveDir)).map((f) => f.toLowerCase()));
  const none = clean.find((f) => !there.has(f.toLowerCase())); if (none) throw httpError(404, `There is no folder "${none}" with notes in it.`);
  await withManuscriptLock(archiveDir, id, async () => {
    const file = filePath(archiveDir, id); try { JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e instanceof SyntaxError) await moveToTrash(archiveDir, file); else if (e.code !== 'ENOENT') throw e; }   // somebody's hand was in it
    await atomicWriteJson(file, { folders: clean, showFirst });
  });
  return novelOf(archiveDir, id);
}

/** Where a path is once `from` is called `to`: that itself, or something under it. */
export const renamed = (path, from, to) => (path.toLowerCase() === from.toLowerCase() ? to : under(path, from) ? to + path.slice(from.length) : path);
/** A folder that belongs to the novel has another name: it still belongs to it, also when you had never said so. */
export async function folderRenamed(archiveDir, id, from, to) {
  await withManuscriptLock(archiveDir, id, async () => {
    const file = filePath(archiveDir, id); let said = null; try { said = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return; }
    if (!said) { const { title } = await metaOf(archiveDir, id); if (/\.md$/i.test(from) || keyOf(nameOf(from)) !== keyOf(title || '') || (await novelOf(archiveDir, id)).folders.length) return; return atomicWriteJson(file, { folders: [to], showFirst: false }); }
    if (!Array.isArray(said.folders)) return; const folders = said.folders.map((f) => (typeof f === 'string' ? renamed(f, from, to) : f)); if (folders.some((f, i) => f !== said.folders[i])) await atomicWriteJson(file, { ...said, folders });
  });
}

/** The novel a note belongs to: { novel } or, when that cannot be told, { among: [{ id, title }] } to choose from once. */
export async function novelOfNote(archiveDir, path) {
  const rel = validateRelPath(path), notes = await everyNote(archiveDir), all = [];
  for (const e of await fs.readdir(safeResolve(archiveDir, 'manuscripts'), { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) try { all.push(await novelOf(archiveDir, e.name, notes)); } catch { /* no manuscript */ }
  const deep = (n) => Math.max(0, ...n.folders.filter((f) => under(rel, f)).map((f) => f.length)), its = all.filter(deep).sort((a, b) => deep(b) - deep(a));
  return its.length && !(its[1] && deep(its[1]) === deep(its[0])) ? { novel: its[0] } : { among: (its.length ? its : all).map(({ id, title }) => ({ id, title })) };
}

/**
 * What an agent may work on in this novel, and where what you pointed at is found in it.
 * about: { n } a chapter, { n, part: { words, before, after, at } } words in it, { path } a note, { name } somebody or a place.
 */
export async function reachOf(archiveDir, novel, about) {
  const [draft, notes, cast] = await Promise.all([getDraft(archiveDir, novel.id), everyNote(archiveDir), castFor(archiveDir, novel.id, { now: true }).catch(() => ({ lines: [] }))]);
  const { allowed } = await filterOutboundItems(archiveDir, draft.manuscript.chapters.map((c) => ({ ref: formatChapterId(novel.id, c.n), manuscriptId: novel.id, kind: 'chapter', text: '' })));
  const open = new Set(allowed.map((x) => x.ref)), chapters = draft.manuscript.chapters.map((c) => ({ n: c.n, ref: formatChapterId(novel.id, c.n), title: c.title || '', summary: c.summary || '', words: c.words, open: open.has(formatChapterId(novel.id, c.n)) }));
  const its = notes.filter((n) => inFolders(n.path, novel.folders)).map((n) => ({ path: n.path, title: n.title || nameOf(n.path).replace(/\.md$/i, ''), also: n.aliases || [], words: n.words, open: n.allowAgents }));
  const page = about.path && its.find((n) => n.path.toLowerCase() === about.path.toLowerCase()), called = about.name || page?.title || '';
  const words = (s) => keyOf(s).split(/\s+/).filter(Boolean), alike = (a, b) => { const x = words(a), y = words(b); return x.length && y.length && (x.every((w) => y.includes(w)) || y.every((w) => x.includes(w))); };
  const line = called && (cast.lines.find((l) => [l.name, ...l.also].some((s) => keyOf(s) === keyOf(called))) || cast.lines.find((l) => alike(l.name, called)));
  const own = page || (called && (its.find((n) => [n.title, ...n.also].some((s) => keyOf(s) === keyOf(called))) || its.find((n) => alike(n.title, called)))) || null;
  const thread = threadOf(cast, line, about);
  const where = line ? Object.keys(line.at).map(Number).sort((a, b) => a - b).filter((n) => chapters.some((c) => c.n === n && c.open)) : [];
  return { draft, cast, thread, much: (n) => line?.at[n]?.length || 0, chapters, notes: its, name: line?.name || about.name || null, names: [about.name, line?.name, ...(line?.also || []), ...(called && own ? [own.title, ...own.also] : [])].filter(Boolean), page: own?.open ? own.path : null, where: about.n && !where.includes(about.n) ? [about.n, ...where] : where };
}

/** The notes that name them, the one that does it most first; their own page is not among them. A note to yourself in one is not looked at. */
export async function namingThem(archiveDir, reach, most = 12) {
  const others = new Set((reach.cast.lines || []).map((l) => [l.name, ...l.also]).filter((l) => !l.some((n) => reach.names.includes(n))).flatMap((l) => l.flatMap(partsOf))), forms = [...new Set(reach.names.flatMap((n) => [n, ...partsOf(n).filter((w) => !others.has(w))]))]; if (!forms.length) return [];
  const got = await Promise.all(reach.notes.filter((n) => n.open && n.path !== reach.page).map(async (n) => { const text = closed(struck(plain(await fs.readFile(safeResolve(archiveDir, 'memory', 'notes', ...n.path.split('/')), 'utf8').catch(() => '')))); return [n.path, Math.max(...forms.map((s) => times(s, text)))]; }));
  return got.filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, most).map(([path]) => path);
}

// ---- what goes further than you asked ----
const CUTS = /\b(?:cut|cuts|cutting|trim|shorten|shorter|remove|delete|strike|condense|tighten|drop|leave out|take out|less|fewer|kürz\p{L}*|streich\p{L}*|entfern\p{L}*|lösch\p{L}*|straff\p{L}*|weniger|weglass\p{L}*|coup\p{L}*|raccourci\p{L}*|supprim\p{L}*|enlev\p{L}*|acort\p{L}*|recort\p{L}*|quit\p{L}*|elimin\p{L}*)(?![\p{L}])/iu;
const times = (s, text) => { let n = 0; for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + s.length)) if (!/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || ''))) n++; return n; }, whole = (s, text) => { for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) if (!/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || ''))) return true; return false; };
const partsOf = (n) => n.split(/\s+/).filter((w) => w.length > 2 && w !== 'The' && /^\p{Lu}/u.test(w)), spoken = (names, text, shared = null) => names.some((n) => [n, ...partsOf(n).filter((w) => !shared?.has(w))].some((s) => whole(s, text)));
/**
 * Marks the changes (with their n or path) that go further than what you asked, so that they stand by themselves: 'more' is one the
 * agent only proposes, or one after which the story is otherwise for somebody whom you neither pointed at nor named. 'out' takes more
 * than a sentence out of your text, whatever the agent says of it; not in the words you pointed at yourself. When you did not ask for
 * anything to be cut, that is only a proposal, and says so with `cuts`. When you pointed at a
 * chapter, words in it or a page, one that stands elsewhere has the name of that: 'chapter', 'words', 'page'.
 */
export function markBeyond({ ask, about }, reach, changes, besideWords) {
  const all = (reach.cast.lines || []).map((l) => [l.name, ...l.also]), asked = [...reach.names, ...all.flatMap((l) => (spoken(l, ask) ? l : []))], far = [];
  const shared = new Set(all.filter((l) => !l.some((n) => asked.includes(n))).flatMap((l) => l.flatMap(partsOf))), whom = (s) => /^([^:.!?]{1,80}):\s/.exec(s)?.[1] || s;       // a surname two have is neither's alone
  const from = reach.name ? null : about.part ? 'words' : about.n ? 'chapter' : about.path ? 'page' : null, there = (c) => (about.n ? c.n === about.n && (!about.part || besideWords(c)) : c.path === about.path);
  for (const c of changes) if (c.proposed) c.beyond = 'more'; else if (takesOut(c.asked.words, c.asked.instead) && !(from === 'words' && there(c))) { if (CUTS.test(ask)) c.beyond = 'out'; else Object.assign(c, { beyond: 'more', proposed: true, cuts: true }); } else if (reach.name && c.story && !spoken(asked, whom(c.story), shared)) c.beyond = 'more'; else if (from && !there(c)) far.push(c);
  if (from && changes.some(there)) for (const c of far) c.beyond = from;       // when all of it stands elsewhere, that is what you asked for
}

// ---- where it runs ----
/** How far into the whole draft a place is, from 0 to 1. */
export function placesIn(cast) {
  const l = cast.chapters || [], all = l.reduce((n, c) => n + Math.max(1, c.size), 0) || 1, start = new Map(); let at = 0; for (const c of l) { const long = Math.max(1, c.size); start.set(Number(c.n), [at / all, long / all, long]); at += long; }
  return (n, offset = 0) => { const s = start.get(Number(n)); return s ? s[0] + s[1] * Math.min(1, offset / s[2]) : null; };
}
/** The line of what you pointed at through the draft: a name from where it enters to where it is last seen; else the whole draft, thick where you pointed. */
export function threadOf(cast, line, about) {
  const f = placesIn(cast), some = (l) => (l.length > 240 ? l.filter((_, i) => i % Math.ceil(l.length / 240) === 0) : l), round = (l) => l.filter((x) => x !== null).map((x) => Math.round(x * 1e4) / 1e4).sort((a, b) => a - b);
  if (line) { const hits = round(some(Object.entries(line.at).flatMap(([n, l]) => l.map((off) => f(n, off))))); if (hits.length) return { hits, from: hits[0], to: hits.at(-1) }; }
  const size = (n) => (cast.chapters || []).find((c) => Number(c.n) === n)?.size || 0, spread = (n) => Array.from({ length: 9 }, (_, i) => f(n, size(n) * (i + .5) / 9));
  return { hits: round(about.part ? Array(5).fill(f(about.n, about.part.at)) : about.n ? spread(about.n) : (cast.chapters || []).map((c) => f(c.n, c.size / 2))), from: 0, to: 1 };
}

/** What you may have meant, the likeliest first: [{ kind: name | words | chapter | note | novel, title, about }]. near: the paragraph you are in. */
export function couldBe({ cast, chapters }, novel, about, near = '') {
  const said = about.part?.words.trim() || '', named = (l, text) => [l.name, ...l.also].some((s) => { const i = text.indexOf(s); return i >= 0 && !/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || '')); }), is = (l, text) => [l.name, ...l.also].some((s) => keyOf(s) === keyOf(text)), exact = cast.lines.filter((l) => is(l, said)), page = about.path?.split('/').at(-1).replace(/\.md$/i, '');
  const much = (l) => Object.values(l.at).reduce((n, x) => n + x.length, 0), people = (text) => cast.lines.filter((l) => l.kind !== 'threads' && !exact.includes(l) && !(page && is(l, page)) && text && named(l, text)).sort((a, b) => much(b) - much(a)), names = [...exact, ...new Set([...people(said), ...people(near)])].slice(0, 4).map((l) => ({ kind: 'name', title: l.name, about: { ...about, name: l.name } }));
  const { name: _, ...bare } = about, words = about.part && !exact.length ? [{ kind: 'words', title: short(said, 60), about: bare }] : [], c = chapters.find((x) => x.n === about.n), chapter = c ? [{ kind: 'chapter', title: c.title || `Chapter ${chapters.indexOf(c) + 1}`, about: { n: c.n } }] : page ? [{ kind: 'note', title: page, about: { path: about.path } }] : [];
  return [...(exact.length ? names : [...words, ...(words.length ? names : [])]), ...chapter, ...(exact.length || words.length ? [] : names), { kind: 'novel', title: novel.title, about: {} }];
}
const short = (s, n) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
