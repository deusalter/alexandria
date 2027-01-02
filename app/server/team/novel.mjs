// What belongs to a novel besides its chapters: the folders of notes you keep for it. Said once for each novel, in
// manuscripts/<id>/belongs.json: { "folders": ["The Salt Assize"], "showFirst": false }. Until you say it, a folder with
// the novel's own name is taken for it. showFirst: what an agent does to this novel waits until you have seen it.
import fs from 'node:fs/promises';
import { atomicWriteJson, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { assertManuscriptId, formatChapterId, formatChapterKey, manuscriptDir, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { agentAccess } from '../notes/privacy.mjs';
import { filterOutboundItems } from '../memory/privacy.mjs';
import { assertNoSymlinkEscape, listNotes, projectNotes, validateRelPath } from '../notes/store.mjs';
import { castFor } from '../people/index.mjs';
import { keyOf } from '../people/cast.mjs';
import { cutBy, plain, takesOut } from './hand.mjs';
import { closed, struck } from '../../ui/desk/withheld.js';
import { compareNoteOrder, folderTier, isLivingCore, isOldPaper } from '../../ui/studio/living.js';
export { compareNoteOrder, folderTier, isLivingCore, isOldPaper };

const filePath = (archiveDir, id) => safeResolve(manuscriptDir(archiveDir, id), 'belongs.json');
const under = (path, folder) => path.toLowerCase().startsWith(folder.toLowerCase() + '/');
export const inFolders = (path, folders) => folders.some((f) => under(path, f));

async function metaOf(archiveDir, id) {
  assertManuscriptId(id); try { return JSON.parse(await fs.readFile(manuscriptMetaPath(archiveDir, id), 'utf8')); } catch (e) { if (e.code === 'ENOENT') throw httpError(404, `Manuscript "${id}" not found.`); throw e; }
}
export const everyNote = async (archiveDir) => (await listNotes(archiveDir, { limit: 5000 })).notes.filter((n) => n.kind === 'markdown');
export const foldersOf = (notes) => { const all = new Set(); for (const n of notes) { const p = (n.folder || '').split('/').filter(Boolean); p.forEach((_, i) => all.add(p.slice(0, i + 1).join('/'))); } return [...all]; };
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
const RESERVED_FOLDER = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
export function safeBookFolder(raw) {
  let s = String(raw || '').replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
  return !s || RESERVED_FOLDER.test(s) ? '' : s;
}
export function titleMatchesFolder(folderName, title) {
  const fk = keyOf(folderName || '');
  if (!fk) return false;
  if (fk === keyOf(title || '')) return true;
  const clean = safeBookFolder(title);
  return Boolean(clean && fk === keyOf(clean));
}

/** { id, title, folders, showFirst, guessed }: guessed when you have not said it yet. */
export async function novelOf(archiveDir, id, notes = null) {
  const { title } = await metaOf(archiveDir, id); let said = null;
  try { const o = JSON.parse(await fs.readFile(filePath(archiveDir, id), 'utf8')); if (o && Array.isArray(o.folders)) said = o; } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
  if (said) return { id, title, folders: said.folders.filter((f) => typeof f === 'string' && f), showFirst: said.showFirst === true, guessed: false };
  const like = foldersOf(notes || await projectNotes(archiveDir, { foldersOnly: true })).filter((f) => titleMatchesFolder(nameOf(f), title)).sort((a, b) => a.length - b.length);
  return { id, title, folders: like.slice(0, 1), showFirst: false, guessed: true };
}

export async function sayNovel(archiveDir, id, body) {
  const was = await novelOf(archiveDir, id), folders = body?.folders === undefined ? was.folders : body.folders, showFirst = body?.showFirst === undefined ? was.showFirst : body.showFirst;
  if (!Array.isArray(folders) || folders.length > 40 || typeof showFirst !== 'boolean') throw httpError(400, 'Say folders (a list) and showFirst (true or false).');
  const clean = [...new Set(folders.map((f) => validateRelPath(f)))], there = new Set(foldersOf(await everyNote(archiveDir)).map((f) => f.toLowerCase()));
  const missing = clean.filter((f) => !there.has(f.toLowerCase()));
  if (missing.length) {
    const notesRoot = safeResolve(archiveDir, 'memory', 'notes');
    for (const f of missing) {
      let okDir = false;
      try { okDir = (await fs.lstat(await assertNoSymlinkEscape(notesRoot, f))).isDirectory(); } catch { okDir = false; }
      if (!okDir) throw httpError(404, `There is no folder "${f}" with notes in it.`);
    }
  }
  await withManuscriptLock(archiveDir, id, async () => {
    const file = filePath(archiveDir, id); let prior; try { prior = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e instanceof SyntaxError) await moveToTrash(archiveDir, file); else if (e.code !== 'ENOENT') throw e; }   // somebody's hand was in it
    await atomicWriteJson(file, { ...prior, folders: clean, showFirst });
  });
  return novelOf(archiveDir, id);
}

/** Where a path is once `from` is called `to`: that itself, or something under it. */
export const renamed = (path, from, to) => (path.toLowerCase() === from.toLowerCase() ? to : under(path, from) ? to + path.slice(from.length) : path);
/** A folder that belongs to the novel has another name: it still belongs to it, also when you had never said so. */
export async function folderRenamed(archiveDir, id, from, to) {
  await withManuscriptLock(archiveDir, id, async () => {
    const file = filePath(archiveDir, id); let said = null; try { said = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return; }
    if (!said) { const { title } = await metaOf(archiveDir, id); if (/\.md$/i.test(from) || !titleMatchesFolder(nameOf(from), title) || (await novelOf(archiveDir, id)).folders.length) return; return atomicWriteJson(file, { folders: [to], showFirst: false }); }
    if (!Array.isArray(said.folders)) return; const folders = said.folders.map((f) => (typeof f === 'string' ? renamed(f, from, to) : f)); const filing = Object.fromEntries(Object.entries(said.filing || {}).filter(([, f]) => typeof f === 'string').map(([k, f]) => [k, renamed(f, from, to)]));
    if (folders.some((f, i) => f !== said.folders[i]) || Object.keys(filing).some(k => filing[k] !== said.filing[k])) await atomicWriteJson(file, { ...said, folders, ...(said.filing && { filing }) });
  });
}

/** The novel a note belongs to: { novel } or, when that cannot be told, { among: [{ id, title }] } to choose from once. */
export async function novelOfNote(archiveDir, path) {
  const rel = validateRelPath(path), notes = await everyNote(archiveDir), all = [];
  for (const e of await fs.readdir(safeResolve(archiveDir, 'manuscripts'), { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) try { all.push(await novelOf(archiveDir, e.name, notes)); } catch { /* no manuscript */ }
  const deep = (n) => Math.max(0, ...n.folders.filter((f) => under(rel, f)).map((f) => f.length)), its = all.filter(deep).sort((a, b) => deep(b) - deep(a));
  return its.length && !(its[1] && deep(its[1]) === deep(its[0])) ? { novel: its[0] } : { among: (its.length ? its : all).map(({ id, title }) => ({ id, title })) };
}

// ---- who is meant ----
const wordsOf = (s) => keyOf(s).split(/\s+/).filter(Boolean), alike = (a, b) => { const x = wordsOf(a), y = wordsOf(b); return x.length && y.length && (x.every((w) => y.includes(w)) || y.every((w) => x.includes(w))); };
const at = (s, text) => { const l = []; for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) if (!/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || ''))) l.push(i); return l; }, daily = (word, texts) => [...texts.values()].some((t) => whole(word.toLowerCase(), t));
const LITTLE = /^(?:of|the|and|de|del|della|der|den|di|da|du|la|le|van|von|zu|al|el|bin|ibn|y)$/, isName = (s) => s.split(/\s+/).every((w) => /^\p{Lu}/u.test(w) || LITTLE.test(w));
/** Somebody or a place in the draft by this name, and by the parts of it that are nobody else's and no word of every day: Ada Quarrie is there as Ada too. texts: Map(n -> text). */
export function lineOf(cast, called, texts = null) {
  if (!called) return null; const is = cast.lines.find((l) => [l.name, ...l.also].some((s) => keyOf(s) === keyOf(called))), line = is || cast.lines.find((l) => alike(l.name, called)) || null; if (is || !texts) return line;
  const others = new Set(cast.lines.filter((l) => l !== line).flatMap((l) => [l.name, ...l.also].flatMap(partsOf))), parts = partsOf(called).filter((w) => !others.has(w) && !daily(w, texts)), places = {}; if (!parts.length) return line;
  for (const [n, text] of texts) { const l = [...(line?.at[n] || []), ...parts.flatMap((w) => at(w, text))].sort((a, b) => a - b).filter((x, i, all) => !i || x - all[i - 1] > called.length); if (l.length) places[n] = l; }
  return Object.keys(places).length ? { kind: 'people', ...line, name: called, also: [...new Set([line?.name, ...(line?.also || []), ...parts])].filter(Boolean), at: places } : line;
}
/** Whom one name in the text means, by the name of their page: that one, or the only one it is a part of. Without pages, the only one in the draft. */
function nameFor(said, { cast, notes: all, texts }) {
  const notes = all.filter((n) => n.open);      // the name of a page that no agent may read goes to none
  const word = said.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/[’']s$/, ''), own = word && notes.find((n) => [n.title, ...n.also].some((s) => keyOf(s) === keyOf(word))); if (own) return own.title; if (partsOf(word)[0] !== word) return null;
  for (const names of [notes.map((n) => [n.title, ...n.also].filter(isName)), cast.lines.filter((l) => l.kind !== 'threads').map((l) => [l.name, ...l.also])]) { const its = names.filter((l) => l.flatMap(partsOf).includes(word)); if (its.length) return its.length === 1 && !daily(word, texts) ? its[0][0] : null; }
  return null;
}

/**
 * What an agent may work on in this novel, and where what you pointed at is found in it.
 * about: { n } a chapter, { n, part: { words, before, after, at } } words in it, { path } a note, { name } somebody or a place.
 */
export async function reachOf(archiveDir, novel, about) {
  const [draft, notes, cast] = await Promise.all([getDraft(archiveDir, novel.id), everyNote(archiveDir), castFor(archiveDir, novel.id, { now: true }).catch(() => ({ lines: [] }))]);
  const { allowed, exclusions } = await filterOutboundItems(archiveDir, draft.manuscript.chapters.map((c) => ({ ref: formatChapterId(novel.id, c.n), manuscriptId: novel.id, kind: 'chapter', text: '' })));
  const open = new Set(allowed.map((x) => x.ref)), chapters = draft.manuscript.chapters.map((c) => ({ n: c.n, ref: formatChapterId(novel.id, c.n), title: c.title || '', summary: c.summary || '', words: c.words, open: open.has(formatChapterId(novel.id, c.n)) }));
  const access = agentAccess(exclusions);
  const its = notes.filter((n) => inFolders(n.path, novel.folders)).map((n) => ({ path: n.path, title: n.title || nameOf(n.path).replace(/\.md$/i, ''), also: n.aliases || [], words: n.words, open: n.allowAgents && access(n.path).allowed }));
  const page = about.path && its.find((n) => n.path.toLowerCase() === about.path.toLowerCase()), called = about.name || page?.title || '';
  const texts = new Map(draft.manuscript.chapters.map((c) => [c.n, plain(draft.texts[formatChapterKey(c.n)]?.text || '')])), line = lineOf(cast, called, texts);
  const ranked = [...its].sort((a, b) => folderTier(a.path, novel.folders) - folderTier(b.path, novel.folders));
  const own = page || (called && (ranked.find((n) => [n.title, ...n.also].some((s) => keyOf(s) === keyOf(called))) || ranked.find((n) => alike(n.title, called)))) || null;
  const thread = threadOf(cast, line, about);
  const where = line ? Object.keys(line.at).map(Number).sort((a, b) => a - b).filter((n) => chapters.some((c) => c.n === n && c.open)) : [];
  return { draft, cast, texts, thread, folders: novel.folders || [], allFolders: foldersOf(notes), much: (n) => line?.at[n]?.length || 0, chapters, notes: its, name: line?.name || about.name || null, names: [about.name, line?.name, ...(line?.also || []), ...(called && own ? [own.title, ...own.also] : [])].filter(Boolean), page: own?.open ? own.path : null, where: about.n && !where.includes(about.n) ? [about.n, ...where] : where };
}

/** The notes that name them, living folders before old paper and the one that does it most first; their own page is not among them. What you wrote to yourself in one is not looked at. */
export async function namingThem(archiveDir, reach, most = 12) {
  const others = new Set((reach.cast.lines || []).map((l) => [l.name, ...l.also]).filter((l) => !l.some((n) => reach.names.includes(n))).flatMap((l) => l.flatMap(partsOf))), forms = [...new Set(reach.names.flatMap((n) => [n, ...partsOf(n).filter((w) => !others.has(w))]))]; if (!forms.length) return [];
  const roots = reach.folders || [];
  const got = await Promise.all(reach.notes.filter((n) => n.open && n.path !== reach.page).map(async (n) => { const text = closed(struck(plain(await fs.readFile(safeResolve(archiveDir, 'memory', 'notes', ...n.path.split('/')), 'utf8').catch(() => '')))); return [n.path, Math.max(...forms.map((s) => times(s, text))), folderTier(n.path, roots)]; }));
  return got.filter(([, n]) => n).sort((a, b) => a[2] - b[2] || b[1] - a[1]).slice(0, most).map(([path]) => path);
}

// ---- what goes further than you asked ----
const CUTS = /(?<!\p{L})(?:cut|cuts|cutting|trim|shorten|shorter|remove|delete|strike|condense|tighten|leave out|take out|fewer words|less text|half as long|half (?:the|its) length|get rid of|drop|(?:take|leave)(?:\s+[^\s.,:;!?]+){1,6}\s+out|kürz\p{L}*|streich\p{L}*|entfern\p{L}*|lösch\p{L}*|straff\p{L}*|weglass\p{L}*|coupe[rsz]?|raccourci\p{L}*|supprim\p{L}*|enlev\p{L}*|acort\p{L}*|recort\p{L}*|quita\p{L}*|elimin\p{L}*)(?!\p{L})/giu;
const EVENTS = /^(?:cut|strike|trim|remove|delete|drop|take|leave|get)/i, BEFORE = /^(?:please|and|then|also|now|just|or|but|so|to|you|we|be|make|some|few|more|further|maybe|perhaps)$/i, NOT = /^(?:not|never|no|nothing|without|cannot|\p{L}+n['’]t|nicht|nichts|kein\p{L}*|nie|niemals|ohne|ne|sans|jamais|sin|nunca)$/iu, NONE = /^(?:nothing|none|no|nichts|nicht|kein\p{L}*|nada|rien)$/iu;
/** Whether you ask for less. The word alone does not say so: "do not cut anything", "the cut on the hand". In doubt it is no, and what goes is only proposed. */
export function asksForLess(ask) {
  for (const m of ask.matchAll(CUTS)) {
    const before = ask.slice(0, m.index).split(/[.,:;!?\n–—]/).at(-1).match(/[\p{L}'’]+/gu) || [], next = ask.slice(m.index + m[0].length).match(/^[^.,:;!?\n–—]*/)[0].match(/[\p{L}'’]+/gu) || [];
    if (!before.slice(-4).some((w) => NOT.test(w)) && !next.slice(0, 2).some((w) => NONE.test(w)) && (!EVENTS.test(m[0]) || !before.length || BEFORE.test(before.at(-1)))) return true;
  }
  return false;
}
const times = (s, text) => { let n = 0; for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + s.length)) if (!/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || ''))) n++; return n; }, whole = (s, text) => { for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) if (!/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || ''))) return true; return false; };
const partsOf = (n) => n.split(/\s+/).filter((w) => w.length > 2 && w !== 'The' && /^\p{Lu}/u.test(w)), spoken = (names, text, shared = null) => names.some((n) => [n, ...partsOf(n).filter((w) => !shared?.has(w))].some((s) => whole(s, text)));
/**
 * Marks the changes (with their n or path) that go further than what you asked, so that they stand by themselves: 'more' is one the
 * agent only proposes, or one after which the story is otherwise for somebody whom you neither pointed at nor named. 'out' takes more
 * than a sentence out of your text, whatever the agent says of it, in one change or in several in that text; not in the words you pointed at yourself.
 * When you did not ask for anything to be cut, that is only a proposal, and says so with `cuts`. When you pointed at a
 * chapter, words in it or a page, one that stands elsewhere has the name of that: 'chapter', 'words', 'page'.
 */
export function markBeyond({ ask, about }, reach, changes, besideWords) {
  const all = (reach.cast.lines || []).map((l) => [l.name, ...l.also]), asked = [...reach.names, ...all.flatMap((l) => (spoken(l, ask) ? l : []))], far = [];
  const shared = new Set(all.filter((l) => !l.some((n) => asked.includes(n))).flatMap((l) => l.flatMap(partsOf))), whom = (s) => /^([^:.!?]{1,80}):\s/.exec(s)?.[1] || s;       // a surname two have is neither's alone
  const from = reach.name ? null : about.part ? 'words' : about.n ? 'chapter' : about.path ? 'page' : null, there = (c) => (about.n ? c.n === about.n && (!about.part || besideWords(c)) : c.path === about.path);
  for (const l of Map.groupBy(changes.filter((c) => !c.proposed && !(from === 'words' && there(c))), (c) => c.ref).values()) { const cuts = l.map((c) => [c, cutBy(c.asked.words, c.asked.instead)]).filter(([, x]) => x.words); if (takesOut(cuts.map(([, x]) => x))) for (const [c] of cuts) Object.assign(c, asksForLess(ask) ? { beyond: 'out' } : { beyond: 'more', proposed: true, cuts: true }); }
  for (const c of changes) if (c.beyond) continue; else if (c.proposed) c.beyond = 'more'; else if (reach.name && c.story && !spoken(asked, whom(c.story), shared)) c.beyond = 'more'; else if (from && !there(c)) far.push(c);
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
export function couldBe(reach, novel, about, near = '') {
  const { cast, chapters } = reach;
  const said = about.part?.words.trim() || '', named = (l, text) => [l.name, ...l.also].some((s) => { const i = text.indexOf(s); return i >= 0 && !/[\p{L}\p{N}]/u.test((text[i - 1] || '') + (text[i + s.length] || '')); }), is = (l, text) => [l.name, ...l.also].some((s) => keyOf(s) === keyOf(text)), meant = said && nameFor(said, reach), exact = about.selectionOnly ? [] : meant ? [{ name: meant }] : cast.lines.filter((l) => is(l, said)), page = about.path?.split('/').at(-1).replace(/\.md$/i, '');
  const much = (l) => Object.values(l.at).reduce((n, x) => n + x.length, 0), people = (text) => cast.lines.filter((l) => l.kind !== 'threads' && !(page && is(l, page)) && text && named(l, text)).sort((a, b) => much(b) - much(a)).map((l) => nameFor(l.name, reach) || l.name), names = [...new Set([...exact.map((l) => l.name), ...people(said), ...people(near)])].slice(0, 4).map((name) => ({ kind: 'name', title: name, about: { ...about, name } }));
  const { name: _, ...bare } = about, words = about.part && !exact.length ? [{ kind: 'words', title: short(said, 60), about: bare }] : [], c = chapters.find((x) => x.n === about.n), chapter = c ? [{ kind: 'chapter', title: c.title || `Chapter ${chapters.indexOf(c) + 1}`, about: { n: c.n } }] : page ? [{ kind: 'note', title: page, about: { path: about.path } }] : [];
  return [...(exact.length ? names : [...words, ...(words.length ? names : [])]), ...chapter, ...(exact.length || words.length ? [] : names), { kind: 'novel', title: novel.title, about: {} }];
}
const short = (s, n) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };

// ---- chapter references & note-title matching (shared by Studio Ask, Notes Ask, and Work Asked) ----
const CARD_ONES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const CARD_TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const CARD_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD_ONES = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9 };
const ORD_TEENS = { tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19 };
const ORD_TENS = { twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, sixtieth: 60, seventieth: 70, eightieth: 80, ninetieth: 90 };

function parseNumWord(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  const dm = /^(\d{1,3})(?:st|nd|rd|th)?$/.exec(s);
  if (dm) {
    const n = Number(dm[1]);
    return Number.isInteger(n) && n >= 1 ? n : null;
  }
  const parts = s.split(/[-\s]+/).filter(Boolean);
  if (parts.length === 1) {
    const w = parts[0];
    return CARD_ONES[w] ?? CARD_TEENS[w] ?? CARD_TENS[w] ?? ORD_ONES[w] ?? ORD_TEENS[w] ?? ORD_TENS[w] ?? null;
  }
  if (parts.length === 2) {
    const ten = CARD_TENS[parts[0]];
    const one = CARD_ONES[parts[1]] ?? ORD_ONES[parts[1]];
    if (ten && one) return ten + one;
  }
  return null;
}

const ONES_PAT = '(?:one|two|three|four|five|six|seven|eight|nine|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)';
const TENS_PAT = '(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)';
const TEENS_PAT = '(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth)';
const ORD_TENS_PAT = '(?:twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth)';
const NUM_EXPR = `(?:\\d{1,3}(?:st|nd|rd|th)?|${TENS_PAT}(?:[-\\s]+${ONES_PAT})?|${ORD_TENS_PAT}|${TEENS_PAT}|${ONES_PAT})`;
const ORD_EXPR = `(?:\\d{1,3}(?:st|nd|rd|th)|${TENS_PAT}[-\\s]+(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|${ORD_TENS_PAT}|(?:tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth)|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth))`;

const REL_FIRST_COUNT_RE = new RegExp(`\\b(?:first|opening)\\s+(${NUM_EXPR})\\s+chapters?\\b`, 'gi');
const REL_FIRST_ONE_RE = /\b(?:first|opening)\s+chapter\b/gi;
const REL_LAST_COUNT_RE = new RegExp(`\\b(?:last|final)\\s+(${NUM_EXPR})\\s+chapters?\\b`, 'gi');
const REL_LAST_ONE_RE = /\b(?:last|final)\s+chapter\b/gi;
const REL_PENULTIMATE_RE = /\b(?:penultimate|second[-\s]+to[-\s]+last)\s+chapter\b/gi;
const ORD_BEFORE_CHAP_RE = new RegExp(`\\b(${ORD_EXPR})\\s+chapter\\b`, 'gi');
const CHAP_LIST_RE = new RegExp(
  `\\b(chapters?|ch\\.?)\\s+(${NUM_EXPR}(?:\\s*(?:to|through|thru|[-–—]|,\\s*(?:and\\b|&)|,|&|\\band\\b)\\s*(?:(?:chapters?|ch\\.?)\\s+)?${NUM_EXPR})*)`,
  'gi',
);
const LIST_ITEM_RE = new RegExp(`(?:^|\\s*(to|through|thru|[-–—]|,\\s*(?:and\\b|&)|,|&|\\band\\b)\\s*)(?:(chapters?|ch\\.?)\\s+)?(${NUM_EXPR})`, 'gi');
const COUNTED_NOUN_PAT = '(?:things?|items?|points?|reasons?|questions?|ideas?|notes?|scenes?|lines?|words?|pages?|paragraphs?|sentences?|people|persons?|characters?|places?|ways?|parts?|acts?|beats?|threads?|drafts?|versions?|copies?|issues?|mistakes?|errors?|gaps?|examples?|details?|steps?|changes?|edits?|times?|days?|weeks?|months?|years?|hours?|minutes?|seconds?|hundred|thousand|million|percent)';
const COUNTED_AFTER_NUM_RE = new RegExp(`^\\s+(?:(?:other|extra|additional|different|separate|new|old|short|long|brief|quick|small|big|major|minor|main|key|half|full|whole)\\b|more(?!\\s+(?:[a-z]+ly|than|like|often|soon|well|in|on|with|for|to|into|about|before|after)\\b)\\b|(?:further|earlier|later)\\s+${COUNTED_NOUN_PAT}\\b|${COUNTED_NOUN_PAT}\\b)`, 'i');

export function hasChapterReferenceHint(text) {
  return typeof text === 'string' && /\b(?:chapters?|ch\.?)\b/i.test(text);
}

/** Parse chapter numbers referenced in a question ("chapters 1, 2 and 3", "chapters 3 to 6", "chapter three", "the first two chapters", "the last chapter"). */
export function parseMentionedChapters(text, totalChapters = 0) {
  if (!hasChapterReferenceHint(text)) return [];
  const cap = Number.isInteger(totalChapters) && totalChapters > 0 ? totalChapters : 0;
  const out = [];
  const push = (n) => {
    if (!Number.isInteger(n) || n < 1) return;
    if (cap > 0 && n > cap) return;
    if (!out.includes(n)) out.push(n);
  };

  for (const m of text.matchAll(REL_FIRST_COUNT_RE)) {
    const k = parseNumWord(m[1]);
    if (k && k <= 40) {
      const end = cap > 0 ? Math.min(cap, k) : k;
      for (let n = 1; n <= end; n++) push(n);
    }
  }
  if (REL_FIRST_ONE_RE.test(text)) {
    REL_FIRST_ONE_RE.lastIndex = 0;
    push(1);
  }
  if (cap > 0) {
    for (const m of text.matchAll(REL_LAST_COUNT_RE)) {
      const k = parseNumWord(m[1]);
      if (k && k <= 40) {
        for (let n = Math.max(1, cap - k + 1); n <= cap; n++) push(n);
      }
    }
    if (REL_LAST_ONE_RE.test(text)) {
      REL_LAST_ONE_RE.lastIndex = 0;
      push(cap);
    }
    if (cap >= 2 && REL_PENULTIMATE_RE.test(text)) {
      REL_PENULTIMATE_RE.lastIndex = 0;
      push(cap - 1);
    }
  }
  for (const m of text.matchAll(ORD_BEFORE_CHAP_RE)) {
    const n = parseNumWord(m[1]);
    if (n) push(n);
  }
  for (const m of text.matchAll(CHAP_LIST_RE)) {
    const listStart = m.index + m[0].length - m[2].length;
    let prev = null;
    LIST_ITEM_RE.lastIndex = 0;
    for (const item of m[2].matchAll(LIST_ITEM_RE)) {
      const sep = (item[1] || '').toLowerCase();
      const explicitChap = Boolean(item[2]);
      const n = parseNumWord(item[3]);
      if (!n) continue;
      if (prev != null && !explicitChap) {
        const afterPos = listStart + item.index + item[0].length;
        if (COUNTED_AFTER_NUM_RE.test(text.slice(afterPos))) break;
      }
      if (prev != null && (sep === 'to' || sep === 'through' || sep === 'thru' || sep === '-' || sep === '–' || sep === '—')) {
        if (n >= prev && n - prev <= 40) {
          for (let k = prev + 1; k <= n; k++) push(k);
        } else {
          push(n);
        }
      } else {
        push(n);
      }
      prev = n;
    }
  }
  return out;
}

const EVERYDAY_TITLE_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'onto', 'over', 'under', 'about', 'after', 'before', 'between', 'through', 'without', 'within', 'against', 'around', 'among', 'during', 'since', 'until', 'while', 'where', 'when', 'what', 'which', 'that', 'this', 'these', 'those', 'their', 'there', 'here', 'then', 'than', 'some', 'such', 'many', 'more', 'most', 'much', 'other', 'each', 'every', 'both', 'few', 'own', 'same', 'only', 'just', 'still', 'also', 'very', 'well', 'even', 'back', 'down', 'away', 'again', 'never', 'always',
  'may', 'will', 'can', 'could', 'would', 'should', 'shall', 'might', 'must', 'have', 'has', 'had', 'does', 'did', 'done', 'being', 'been', 'make', 'made', 'take', 'took', 'give', 'gave', 'keep', 'kept', 'come', 'came', 'goes', 'went', 'gone', 'know', 'knew', 'think', 'said', 'says', 'told', 'tell', 'look', 'find', 'found', 'call', 'need', 'want', 'work', 'help', 'turn', 'move', 'live', 'hold', 'held', 'stand', 'start', 'begin', 'open', 'close', 'read', 'write', 'check', 'watch', 'guard', 'change', 'follow', 'return', 'answer', 'forget', 'remember', 'leave', 'left', 'right',
  'story', 'stories', 'idea', 'ideas', 'note', 'notes', 'plot', 'plots', 'plan', 'plans', 'draft', 'drafts', 'book', 'books', 'novel', 'novels', 'chapter', 'chapters', 'scene', 'scenes', 'character', 'characters', 'world', 'style', 'sheet', 'guide', 'voice', 'voices', 'theme', 'themes', 'arc', 'arcs', 'beat', 'beats', 'outline', 'summary', 'timeline', 'research', 'archive', 'todo', 'tasks', 'list', 'index', 'links', 'readme', 'cover', 'title', 'quote', 'quotes', 'page', 'pages', 'part', 'parts', 'act', 'acts', 'end', 'ending', 'opening', 'beginning', 'middle', 'point', 'points', 'fact', 'facts', 'rule', 'rules', 'law', 'laws', 'question', 'questions', 'writing', 'writer', 'author', 'reader', 'text', 'word', 'words', 'line', 'lines', 'name', 'names', 'place', 'places', 'setting', 'dialogue', 'conflict', 'prologue', 'epilogue', 'preface', 'appendix', 'glossary', 'journal', 'diary', 'memory', 'memories', 'history', 'legend', 'myth', 'magic', 'music', 'money', 'trade', 'guild', 'court', 'crown', 'king', 'queen', 'lord', 'lady', 'duke', 'count', 'major', 'minor', 'prime', 'chief',
  'time', 'day', 'days', 'night', 'week', 'month', 'year', 'years', 'life', 'way', 'man', 'men', 'woman', 'women', 'hand', 'hands', 'head', 'eye', 'eyes', 'face', 'heart', 'mind', 'home', 'house', 'room', 'door', 'road', 'street', 'town', 'city', 'sea', 'water', 'river', 'wind', 'rain', 'snow', 'fire', 'stone', 'glass', 'wood', 'iron', 'gold', 'silver', 'key', 'keys', 'ship', 'boat', 'port', 'tide', 'shore', 'coast', 'harbour', 'harbor', 'winter', 'summer', 'spring', 'autumn', 'march', 'april', 'june', 'july', 'august', 'north', 'south', 'east', 'west',
  'first', 'second', 'third', 'final', 'early', 'later', 'next', 'new', 'old', 'good', 'great', 'long', 'little', 'short', 'small', 'large', 'young', 'whole', 'clear', 'plain', 'quiet', 'sharp', 'strong', 'heavy', 'bright', 'dark', 'light', 'cold', 'warm', 'red', 'blue', 'green', 'black', 'white', 'grey', 'gray', 'high', 'low', 'real', 'true', 'full', 'free', 'hard', 'fast', 'late', 'rough', 'extra', 'spare', 'general', 'misc', 'sample', 'example', 'test',
  'art', 'joy', 'hope', 'faith', 'grace', 'grant', 'chase', 'mark', 'bill', 'rose', 'dean', 'drew', 'reed', 'wade', 'ward', 'cole', 'lane', 'dale', 'glen', 'cliff', 'brook', 'fay', 'eve', 'dawn', 'ray', 'sky', 'star', 'sage', 'moss', 'ivy', 'lily', 'iris', 'jade', 'ruby', 'opal', 'pearl', 'amber', 'hazel', 'olive', 'robin', 'miles', 'kit', 'ash', 'bay', 'clay', 'fox', 'frost', 'hill', 'oak', 'pine', 'rock', 'rush', 'sand', 'shaw', 'swift', 'thorn', 'vale', 'wolf', 'york', 'love', 'hate', 'fear', 'loss', 'truth', 'secret', 'secrets', 'dream', 'dreams', 'letter', 'letters', 'family', 'father', 'mother', 'sister', 'brother', 'friend', 'friends', 'people', 'war', 'peace', 'power', 'order', 'sense', 'state', 'matter', 'reason',
  'captain', 'doctor', 'professor', 'inspector', 'detective', 'sergeant', 'colonel', 'general', 'lieutenant', 'admiral', 'commander', 'governor', 'mayor', 'judge', 'justice', 'minister', 'uncle', 'aunt', 'cousin', 'master', 'mistress', 'mister', 'miss', 'madam', 'madame', 'monsieur', 'signor', 'herr', 'frau', 'baron', 'baroness', 'countess', 'duchess', 'earl', 'prince', 'princess', 'emperor', 'empress', 'saint', 'reverend', 'pastor', 'rabbi', 'elder', 'officer', 'agent', 'warden', 'keeper', 'clerk', 'steward', 'pilot', 'skipper', 'mate', 'sheriff', 'constable', 'marshal', 'deputy', 'senator', 'president', 'chancellor', 'director', 'manager', 'editor', 'sir', 'dame',
]);

function escapeTitleRe(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isEverydayNoteTitle(label, { isPerson = false } = {}) {
  const words = String(label || '').trim().toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  if (words.length === 0) return true;
  if (words.length === 1) {
    if (EVERYDAY_TITLE_WORDS.has(words[0])) return true;
    return !isPerson && words[0].length <= 4;
  }
  return words.every((w) => EVERYDAY_TITLE_WORDS.has(w) || (!isPerson && w.length <= 3));
}

function isMidSentence(hay, index) {
  if (index <= 0) return false;
  const before = hay.slice(0, index);
  const linePrefix = before.slice(before.lastIndexOf('\n') + 1);
  const trimmed = linePrefix.trimEnd();
  if (!trimmed) return false;
  if (/[.!?…]$/.test(trimmed)) return false;
  if (/(?:^|[.!?…]\s*)["'“‘(\[]+$/.test(trimmed)) return false;
  if (/^(?:[-*•>]+|\d+[.)]|#+)$/.test(trimmed)) return false;
  return true;
}

/**
 * Whether `hay` refers to a note titled `label`.
 * Short or everyday titles ("May", "Will", "Story ideas") match only when written as a name:
 * inside [[...]], inside quotes ("May", "Story ideas"), or capitalized inside a sentence.
 * A person note whose name is not an everyday word ("Anna", "Otto", "Tove") matches at any position
 * and in small letters too ("Anna seems too calm here.", "does anna sound right").
 */
export function textMentionsNoteTitle(hay, label, { isPerson = false } = {}) {
  const clean = String(label || '').trim();
  if (clean.length < 3 || !hay) return false;
  const esc = escapeTitleRe(clean);
  if (new RegExp(`\\[\\[(?:[^\\]|\\n]*\\/)?${esc}(?:\\|[^\\]\\n]*)?\\]\\]`, 'iu').test(hay)) return true;
  if (new RegExp(`["'“‘]${esc}["'”’]`, 'iu').test(hay)) return true;
  if (!isEverydayNoteTitle(clean, { isPerson })) {
    return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'iu').test(hay);
  }
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu');
  const titleIsAllCaps = clean === clean.toUpperCase() && /\p{Lu}/u.test(clean);
  for (const m of hay.matchAll(re)) {
    const matched = m[0];
    if (!/^\p{Lu}/u.test(matched)) continue;
    if (!titleIsAllCaps && matched === matched.toUpperCase() && matched.length > 1) continue;
    if (isMidSentence(hay, m.index)) return true;
  }
  return false;
}
