// Your own words in an archive as an agent is given them: without your notes to yourself. What a book says stays as it is.
// Every tool and every prompt takes them so where it reads them; linked notes are read in linked-notes.mjs. withoutNotes() stands
// where a prompt or an answer leaves, for whatever was forgotten before it.
import { ensureNoteIndexReady } from '../notes/index-db.mjs';
import { STOP_WORDS } from '../connections/text-utils.mjs';
import { withOwnWords } from '../../ui/js/mind/drawing-read.js';
import { blank, given, placesOf } from '../../ui/desk/withheld.js';

const words = (x, ...keys) => {
  if (!x) return x;
  const out = { ...x };
  for (const k of keys) {
    if (typeof out[k] === 'string') out[k] = given(out[k]);
    // Several paragraphs: a note to yourself may run over them.
    else if (Array.isArray(out[k]) && out[k].every((p) => typeof p === 'string')) out[k] = given(out[k].join('\n\n')).split('\n\n').filter((p) => p.trim());
  }
  return out;
};

/** The archive as loadArchive() has it, with your margin notes, days and drafts as they are given, and what you wrote of a book. */
export function asGiven(archive) {
  const each = (list, as) => (Array.isArray(list) ? list.map(as) : list);
  return {
    ...archive,
    works: each(archive.works, asGiven.work),
    annotations: each(archive.annotations, (a) => words(a, 'note')),
    memories: each(archive.memories, asGiven.day),
    manuscripts: each(archive.manuscripts, (m) => ({ ...words(m, 'title', 'premise', 'synopsis'), chapters: each(m.chapters, (c) => words(c, 'title', 'summary', 'rawText', 'text')) })),
  };
}
asGiven.work = (w) => words(w, 'note');
asGiven.day = (m) => { const day = words(m, 'title', 'text'); return Array.isArray(day?.turns) ? { ...day, turns: day.turns.map((t) => words(t, 'text')) } : day; };

/** What you pointed at: in your own writing without your notes to yourself, in a book as it is printed there. */
export function pointedAt(anchor) {
  const refs = Array.isArray(anchor?.refs) ? anchor.refs : [anchor?.ref || anchor?.textId || ''];
  return !anchor?.quote || refs.every((r) => /^[tw]-/.test(r)) ? anchor : { ...anchor, quote: given(anchor.quote) };
}
/** A note's file as an agent is given it, with every sign of it in its place. Of a canvas: what stands on its cards. */
export const openFile = (name, raw) => (/\.(?:csv|tsv)$/i.test(name) ? raw : /\.canvas$/i.test(name) ? onCards(raw).map(given).join('\n\n') : withOwnWords(raw, blank));
function onCards(raw) {
  try { const { nodes, edges } = JSON.parse(raw.replace(/^\uFEFF/, '')); return [...(nodes || []), ...(edges || [])].flatMap((x) => [x?.text, x?.label]).filter((s) => typeof s === 'string'); } catch { return [raw]; }
}

// A link is read by its words: on the page its address is not seen.
const byItsWords = (s) => s.replace(/\[\[(?:[^[\]|]*\|)?([^[\]|]*)\]\]/g, '$1').replace(/\[\^[^[\]]*\]/g, '').replace(/!?\[([^[\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])/g, '$1');
const flat = (s) => byItsWords(String(s || '').replace(/<!--|-->|%{2,}/g, '')).replace(/[*_~`#>\\[\]]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').replace(/ ?…$/, '').trim();
const paragraphs = (x) => [].concat(x || []).filter((p) => typeof p === 'string').join('\n\n');
/** Your own words under a reference, as they stand in the file and as they are given, or null when nothing can be looked up there. */
async function under(archiveDir, ref, load) {
  const key = String(ref || '');
  if (load?._under?.has(key)) return load._under.get(key);
  const work = (async () => {
    if (key.startsWith('note:')) {
      const { resolveLinkedNoteRefSync } = await import('../connections/linked-notes.mjs'), note = resolveLinkedNoteRefSync(archiveDir, null, key) || resolveLinkedNoteRefSync(archiveDir, null, key.replace(/#.*$/, ''));
      return note && { raw: /\.canvas$/i.test(note.notePath) ? onCards(note.text).join('\n\n') : note.text, open: openFile(note.notePath, note.text) };
    }
    const id = key.replace(/:\d+$/, ''), { annotations = [], memories = [], manuscripts = [], works = [] } = await load(), both = (own, printed = '') => ({ raw: [...own, printed].join('\n\n'), open: [...own.map(given), printed].join('\n\n') });
    const kept = works.flatMap((w) => w.passages || []).find((x) => x.id === id); if (kept) return both([], kept.text);
    const a = annotations.find((x) => x.id === id); if (a) return both([a.note || ''], a.quote);
    const day = memories.find((x) => x.id === id); if (day) return both([day.title || '', paragraphs(day.text), ...(day.turns || []).map((t) => t?.text || '')]);
    const ms = manuscripts.find((x) => x.id === id.split('/')[0]), chapter = (c) => [c.title || '', c.summary || '', paragraphs(c.text)]; if (!ms) return null;
    const msAll = [ms.title || '', paragraphs(ms.premise), paragraphs(ms.synopsis), ...(ms.chapters || []).flatMap(chapter)];
    if (!id.includes('/')) return both(msAll);
    const c = ms.chapters?.find((x) => x.id === id); return c ? { ...both(chapter(c)), scopeKey: ms.id, scope: msAll.map(given).join('\n\n') } : null;
  })();
  if (load) (load._under ||= new Map()).set(key, work);
  return work;
}
const once = (archiveDir) => { let all; return () => (all ||= import('../archive.mjs').then(({ loadArchive }) => loadArchive(archiveDir, { includeBlocks: false, includeTexts: false }))); };
/**
 * Whether words that were kept from earlier still stand where they were taken from: 'open' (also of a book, which stays as it is
 * printed), 'held' (in a note to yourself by now), 'changed' (not in it), or 'gone' (nothing can be looked up under that reference).
 */
async function howItStands(archiveDir, ref, quote, load) {
  const words = flat(quote); if (!words || /^[tws]-/.test(ref || '')) return 'open'; // what you said in a conversation was said to an agent
  const it = await under(archiveDir, String(ref || ''), load); if (!it) return 'gone';
  return flat(it.open).includes(words) ? 'open' : flat(it.raw).includes(words) ? 'held' : 'changed';
}
/** What you pointed at, asked again before each time it goes: without words that you have put in a note to yourself since, or whose place is gone. */
export async function pointedAtNow(archiveDir, anchor, load = once(archiveDir)) {
  const now = pointedAt(anchor); if (!now?.quote) return now;
  const refs = Array.isArray(now.refs) ? now.refs : [now.ref || now.textId || ''], how = await Promise.all(refs.map((r) => howItStands(archiveDir, r, now.quote, load)));
  if (how.includes('open')) return now;
  const shut = how.some((h, i) => h === 'held' || (h === 'gone' && /^(?:ms-|h-|a-|note:)/.test(refs[i]))) || (how.includes('gone') && (await notesToYourself(archiveDir, load)).some((n) => flat(n).includes(flat(now.quote))));
  return shut ? { ...now, quote: '' } : now;
}
const wordsOf = (s) => flat(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
/**
 * What an agent wrote down, with the quotations that still stand in what it is given. The same words often stand once more
 * beside a quotation, or in the claim itself: there they go too, with each word that is only in a note to yourself by now.
 */
export async function stillQuoted(archiveDir, entries, load = once(archiveDir)) {
  const SAID = ['claim', 'question', 'note', 'text', 'summary', 'title'];
  const one = async (e) => {
    const lists = ['evidence', 'findings'].filter((k) => Array.isArray(e?.[k])), lost = [], apart = new Set();
    for (const x of lists.flatMap((k) => e[k])) {
      const how = x?.quote ? await howItStands(archiveDir, x.ref, x.quote, load) : 'open'; if (how === 'open') continue;
      lost.push(x); if (how !== 'held') continue;
      const it = await under(archiveDir, String(x.ref), load), open = new Set(wordsOf(it.open)); for (const w of wordsOf(it.raw)) if (!open.has(w) && !STOP_WORDS.has(w)) apart.add(w);
    }
    if (!lost.length) return e;
    const tells = (s) => typeof s === 'string' && (lost.some((x) => flat(s).includes(flat(x.quote))) || wordsOf(s).some((w) => apart.has(w)));
    const without = (x) => typeof x === 'string' ? (tells(x) ? '' : x) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k, v]) => !(k === 'quote' && lost.includes(x)) && !(SAID.includes(k) && tells(v)))) : x;
    const left = without(e); if (e.claim && !left.claim) return null;
    for (const k of lists) left[k] = e[k].map(without).filter((x) => x !== ''); return left;
  };
  return (await Promise.all(entries.map(one))).filter(Boolean);
}
// Chinese, Japanese, Thai and their neighbours write without spaces: there a word is not seen, so four signs in a row stand for one.
const RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}][\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{M}ー]+/gu;
const runsOf = (s) => (flat(s).match(RUN) || []).flatMap((run) => { const c = [...run]; return c.length < 5 ? [run] : c.slice(3).map((_, i) => c.slice(i, i + 4).join('')); });
// A colon continues the sentence rather than ending it, and a thousands comma inside a number is part of the same number.
const normNums = (s) => flat(s).replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
const wordsWithNums = (s) => normNums(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const sentencesOf = (s) => String(s || '').split(/[.!?;\n。！？；]+/).filter((x) => x.trim());
const SMALL_WORDS = new Set(`a an the and or but nor yet so for of in on at to from by with without into onto upon over under above below between among through across against about after before during since until till while whereas although though because if unless than as that which who whom whose what where when why how this these those it its itself he him his himself she her hers herself they them their theirs themselves we us our ours ourselves you your yours yourself yourselves i me my mine myself be am is are was were been being have has had having do does did doing done will would shall should can cannot could may might must ought not no none nothing neither either all any some each every both few many much more most less least enough other another such same own very too quite rather just only even still also again here there now then soon already ever never always often sometimes once twice`.split(/\s+/));
const BARE_COPULA = new Set('i he she it they we you am is are was were be been being has have had'.split(' '));
// Everyday words of writing, revision and atmosphere that often stand alone in a note to yourself ("%%pacing%%", "%%weather%%").
const WRITING_WORDS = new Set(`check checks checked checking slow slower slowest fast faster fastest quick quicker quickly maybe perhaps probably possibly pacing pace rhythm beat beats pause pauses tighten tighter trim cut cuts cutting delete remove drop shorten lengthen condense expand develop deepen sharpen soften smooth polish revise revision rewrite rework edit edited editing draft drafts scene scenes chapter chapters paragraph paragraphs sentence sentences line lines dialogue monologue voice tone mood tension stakes hook opening ending beginning middle climax resolution transition transitions bridge echo echoes echoed repeat repeats repeated repeating repetitive redundant timeline chronology sequence order continuity consistency logic motivation character characters backstory exposition subtext foreshadow foreshadowing setup payoff motif theme themes arc pov tense perspective viewpoint aloud read reading reread say saying tell telling show showing ask asked asking answer answers question questions clarify clear clearer unclear vague awkward clunky wordy flat weak weaker strong stronger rough stale cliche cliché rushed drag drags dragging detail details sensory describe description imagery image metaphor simile setting atmosphere weather rain wind snow sun cold warm heat light dark shadow smell smells sound sounds sight taste touch texture color colour verify confirm research fact facts date dates age ages name names spelling grammar punctuation comma dash verb verbs adverb adverbs adjective adjectives noun nouns note notes todo revisit rethink reconsider rephrase reword recast reorganize reorder restructure move moved merge split keep add added adding insert include omit avoid watch beware careful remember forget try fix fixed fixing change changes changed update mention explain better worse good bad great little small big large long short old new young high low deep wide close near far full empty quiet loud calm plain simple strange odd weird`.split(/\s+/));
const RARE_LIMIT = 5;
function scopeWordCounts(it, load) {
  if (!it.scope) return null;
  if (it.scopeKey && load._scopeCounts?.has(it.scopeKey)) return load._scopeCounts.get(it.scopeKey);
  const counts = new Map();
  for (const w of wordsWithNums(it.scope)) counts.set(w, (counts.get(w) || 0) + 1);
  if (it.scopeKey) { (load._scopeCounts ||= new Map()).set(it.scopeKey, counts); }
  return counts;
}
/** The archive, read once for everything that is looked up together. */
export const readOnce = (archiveDir) => once(archiveDir);
async function withheldIndex(archiveDir, ref, load) {
  const key = String(ref || '');
  if (load?._withheld?.has(key)) return load._withheld.get(key);
  const work = (async () => {
    const it = await under(archiveDir, key, load); if (!it || !marked(it.raw)) return null;
    const inOpen = wordsWithNums(it.open), open = new Set(inOpen), rows = (list) => list.slice(2).map((_, i) => list.slice(i, i + 3).join(' ')), openRows = new Set(rows(inOpen)), held = placesOf(it.raw).map(([from, to]) => it.raw.slice(from, to));
    const inRow = new Set(held.flatMap((x) => rows(wordsWithNums(x))).filter((x) => !openRows.has(x))), own = (w) => !open.has(w) && !SMALL_WORDS.has(w) && !w.match(RUN), openText = flat(it.open);
    const scopeCounts = scopeWordCounts(it, load);
    const names = new Set();
    for (const sent of held.flatMap(sentencesOf)) {
      const toks = normNums(sent).match(/[\p{L}\p{N}]+/gu) || [];
      toks.forEach((tok, i) => {
        const low = tok.toLowerCase();
        if (low.length <= 1 || !own(low)) return;
        if (/\p{N}/u.test(tok)) { names.add(low); return; }
        if (!/\p{Lu}/u.test(tok)) return;
        if (i === 0 && (WRITING_WORDS.has(low) || STOP_WORDS.has(low))) return;
        names.add(low);
      });
    }
    const runs = [...new Set(held.flatMap(runsOf))].filter((x) => !openText.includes(x));
    const phrases = [];
    for (const sent of held.flatMap(sentencesOf)) {
      const all = wordsWithNums(sent);
      const p = [...new Set(all)].filter((w) => w.length > 2 && own(w));
      if (p.length >= 2) {
        phrases.push(p);
      } else if (p.length === 1) {
        const w = p[0];
        const loneOrCopula = all.length === 1 || (all.length <= 3 && all.every((t) => t === w || BARE_COPULA.has(t)));
        const rare = (scopeCounts?.get(w) || 0) < RARE_LIMIT;
        if (loneOrCopula && w.length >= 4 && !WRITING_WORDS.has(w) && rare) phrases.push(p);
      }
    }
    return { inRow, names, runs, phrases };
  })();
  if (load) (load._withheld ||= new Map()).set(key, work);
  return work;
}
/**
 * Whether something said earlier about a note or a draft tells what stands only in a note to yourself there by now: three words of it
 * in a row, a name or a number that is nowhere else in it, or most of what one of its sentences says in other words. A single plain word
 * counts only when the note is just that word (or a bare copula around it), it is rare in this book or manuscript, and it is not an
 * everyday word about writing.
 */
export async function tellsWithheld(archiveDir, ref, said, load = once(archiveDir)) {
  const idx = await withheldIndex(archiveDir, ref, load); if (!idx) return false;
  const { inRow, names, runs, phrases } = idx;
  const rows = (list) => list.slice(2).map((_, i) => list.slice(i, i + 3).join(' '));
  return [].concat(said).some((s) => {
    const list = wordsWithNums(s), text = flat(s); if (list.some((w) => names.has(w)) || rows(list).some((x) => inRow.has(x)) || runs.some((x) => text.includes(x))) return true;
    return sentencesOf(s).some((one) => { const has = new Set(wordsWithNums(one)); return phrases.some((p) => p.filter((w) => has.has(w)).length >= Math.min(3, Math.ceil(p.length * 2 / 3))); });
  });
}
/** What a page says of itself, its titles and the words chosen on it, as an agent is told it. */
export const saidByPage = (x) => (typeof x === 'string' ? given(x) : Array.isArray(x) ? x.map(saidByPage) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, saidByPage(v)])) : x);

const marked = (text) => text.includes('<!--') || text.includes('%%');
/** Every note to yourself in the archive, as it is written there, the longest first. */
async function notesToYourself(archiveDir, load = null) {
  if (load?._notesToYourself) return load._notesToYourself;
  const work = (async () => {
    const out = new Set(), of = (text) => { if (typeof text === 'string' && marked(text)) for (const [from, to] of placesOf(text)) if (/[\p{L}\p{N}]/u.test(text.slice(from, to))) out.add(text.slice(from, to)); };
    const every = (x) => { if (typeof x === 'string') of(x); else if (Array.isArray(x)) { x.forEach(every); if (x.every((p) => typeof p === 'string')) of(x.join('\n\n')); } else if (x && typeof x === 'object') Object.values(x).forEach(every); };
    const archive = load ? await load() : await (once(archiveDir))();
    for (const w of archive.works || []) of(w.note);
    for (const a of archive.annotations || []) of(a.note);
    every(archive.memories); every(archive.manuscripts);
    const { db } = await ensureNoteIndexReady(archiveDir);
    for (const { text } of db.prepare("SELECT n.title || char(10) || char(10) || coalesce(n.said, n.body) AS text FROM notes_fts n JOIN files f ON f.path = n.path WHERE f.kind <> 'table' AND (instr(n.body, '<!--') OR instr(n.body, '%%') OR instr(n.title, '%%') OR instr(n.title, '<!--'))").all()) text.split(/\n\n/, 1).concat(text.slice(text.indexOf('\n\n') + 2)).forEach(of);
    return [...out].sort((a, b) => b.length - a.length);
  })();
  if (load) load._notesToYourself = work;
  return work;
}

/**
 * A prompt or an answer as it may leave: a note to yourself that still stands in it, word for word as in the archive, goes. What a
 * book prints between such marks stays. typed: what you typed to the agent in this very question, which goes as you typed it.
 */
export async function withoutNotes(archiveDir, text, { typed = '' } = {}) {
  if (typeof text !== 'string' || !marked(typed ? text.replace(typed, '') : text)) return text;
  const all = await notesToYourself(archiveDir), at = typed ? text.lastIndexOf(typed) : -1;
  const clear = (s) => { let out = s; for (const n of all) for (const as of new Set([n, n.replace(/\s+/g, ' '), JSON.stringify(n).slice(1, -1)])) out = out.split(as).join(''); return out; };
  return at < 0 ? clear(text) : clear(text.slice(0, at)) + typed + clear(text.slice(at + typed.length));
}
