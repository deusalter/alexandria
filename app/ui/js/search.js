/* Search: everything you have, by its name and by the words in it, and everything you can do. The hits are at the
   left, all of them; the chosen one is at the right, in its place. Enter opens it. */
import { dec } from './address.js';
import { SOURCES } from './adding.js';
import { latestSavedAnswer, showLastAnswer, showQuestion } from './ask.js';
import { A, AGENTS, agentName, api, date, hasWords, isChapter, openBook } from './archive.js';
import { getCachedSourcesIndex, invalidateSourcesIndex, loadSourcesIndex, replaceCitationsInText } from './cite-plain.js';
import { chapterNameAt, ensureChapterMeasured, estimatePageAt, headingAt, headingsOf, loadBookPageModel, measuredChapterMaps } from './found-headings.js';
import { emit, on } from './bus.js';
import { commands, keyed, keyLabel } from './commands.js';
import { h, picture, twin } from './dom.js';
import { inlineMarkdownHtml, plainLine } from './plain-markdown.js';
import { inSight as inSightOf, putBack } from './in-sight.js';
import { daysHref } from './edge.js';
import { COMMON, HOW, beginsAt, bestIn, fold, grownIn, holds, holdsWhole, isSmall, loosely, marked, nearly, outgrown, saysIt, seek, telling, telltale, termsOf, unbroken } from './match.js';
import { calledOf, iso, longDate, onlyDate } from './mind/dates.js';
import { asRead, fileName, forget, isNote, lastNotes, nowMade, stem, toFolder, toNote, wasIn } from './mind/folders.js';
import { blocksOf, draw } from './mind/markdown.js';
import { hasTag, openTaskLine, openTaskQuery, tagsAsked } from './mind/tags.js';
import { capitals, languageOf, runs, together } from './script.js';
import { toast } from './pieces.js';
import { PLACES, chapterCount, go, goToTrail, isAutoPicked, lastText, openLabel, openTarget, parse, placeName, studioTarget, trail } from './router.js';
import { scale as uiScale } from './scale.js';
import { state } from './state.js';
import { store } from './store.js';

const host = document.getElementById('finder');
const GROUPS = [['books', 'Books', 5], ['folders', 'Folders', 3], ['do', 'Go and do', 5], ['chapters', 'Chapters', 4], ['yours', 'Yours', 4], ['notes', 'Notes', 4], ['marked', 'Marked', 4], ['questions', 'Questions', 4], ['sources', 'Sources', 4], ['agents', 'Agents', 3], ['earlier', 'Earlier days', 3], ['words', 'In books', Infinity]]; // and how many of each at first
// A name with Arabic or Hebrew in it keeps to itself (\u2068 … \u2069), or it would draw the number after it to its other side.
const FROM_RIGHT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;
const joined = parts => parts.map(x => String(x == null || x === false ? '' : x).trim()).filter(Boolean).map(x => (FROM_RIGHT.test(x) ? `\u2068${x}\u2069` : x)).join(', ');
const foldAll = s => fold(unbroken(s)); // to look through, not to cut: its places are not those of the text
const workPageInfo = new WeakMap();
const onPageModelReady = () => {
  things = null;
  asked.clear();
  if (searching() && !soon) look(false);
};
const warmBookPageModel = () => loadBookPageModel(onPageModelReady);
let thingsPageKey = '';
function pageCountsStamp() {
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  if (!Array.isArray(rows) || !rows.length) return '';
  return rows.map(r => `${r.id}:${r.key}:${r.pages?.length || 0}:${r.exact?.filter(Boolean).length || 0}:${r.breaks ? Object.keys(r.breaks).length : 0}`).join('|');
}
function currentGlobalPageKey() {
  const make = warmBookPageModel();
  const base = make?.globalKey
    ? make.globalKey()
    : JSON.stringify([innerWidth, innerHeight, uiScale, store.get('type', {}).size ?? 20, store.get('type', {}).leading ?? 1.56, store.get('type', {}).chars ?? 66, document.documentElement.dataset.theme]);
  return `${base}|${pageCountsStamp()}`;
}
function invalidateIfPagesChanged() {
  const key = currentGlobalPageKey();
  if (thingsPageKey && thingsPageKey !== key) {
    things = null;
    asked.clear();
    return true;
  }
  return false;
}
function pageInfoFor(w) {
  if (!w || typeof w !== 'object') return null;
  const make = warmBookPageModel();
  if (!make) return null;
  const c = globalThis.ALEXANDRIA_PAGE_COUNTS?.find(r => r.id === w.id);
  const breaksCount = c?.breaks ? Object.keys(c.breaks).length : 0;
  const key = `${make.keyOf ? make.keyOf(w) : currentGlobalPageKey()}|b${breaksCount}`;
  let info = workPageInfo.get(w);
  if (!info || info.key !== key) {
    const pm = make(w);
    const titleCounts = info?.titleCounts || new Map();
    if (!info) {
      const list = w.toc?.length ? w.toc : A.texts.filter(t => t.workId === w.id);
      for (const ch of list) {
        const k = fold(ch.title || ch.label || '');
        if (k) titleCounts.set(k, (titleCounts.get(k) || 0) + 1);
      }
    }
    info = { pm, titleCounts, key };
    workPageInfo.set(w, info);
  }
  return info;
}
const pageModelFor = w => pageInfoFor(w)?.pm || null;
const pageAtPlace = (w, place) => {
  const m = pageModelFor(w);
  if (!m) return '';
  const maps = place?.textId ? measuredChapterMaps(m, place.textId, A.get(place.textId)?.blocks) : null;
  return estimatePageAt(w, place, m, onPageModelReady, maps);
};
function warmVisiblePages(slice) {
  const jobs = [];
  const seen = new Set();
  for (const x of slice) {
    if (!x || !x.work || !x.chapter?.id || (x.group !== 'marked' && x.group !== 'agents' && x.group !== 'words')) continue;
    if (!headingsOf(x.work).length) continue;
    const chId = x.chapter.id;
    if (seen.has(chId)) continue;
    seen.add(chId);
    const m = pageModelFor(x.work);
    if (!m?.hasPages || m.cachedBreaks?.[chId] || measuredChapterMaps(m, chId, A.get(chId)?.blocks)) continue;
    jobs.push(ensureChapterMeasured(m, chId));
  }
  if (jobs.length) {
    Promise.all(jobs).then(results => {
      if (results.some(Boolean) && searching()) {
        things = null; asked.clear();
        if (!soon) look(false);
      }
    });
  }
}
function repeatedChapterPage(w, textId, title, batchCount = 0) {
  if (!w || !textId) return '';
  const info = pageInfoFor(w);
  if (!info?.pm?.hasPages) return '';
  const k = fold(title || '');
  if (!((k && (info.titleCounts.get(k) || 0) > 1) || batchCount > 1)) return '';
  const pg = info.pm.chapterStart(textId);
  return pg ? `p.\u00a0${info.pm.formatPage(pg)}` : '';
}
const nameAs = s => foldAll(String(s).normalize('NFC')).trim(); // one name, however its accents are written
const paras = x => (Array.isArray(x) ? x : String(x || '').split(/\n\n+/)).filter(Boolean).map(String);
/** A paragraph of yours as it reads, without the marks that only mean something in the source. A line that is only a picture has no words. */
export function asSpoken(s) {
  const str = String(s || '');
  if (/^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(str)) return '';
  return str
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      if (/^[ \t]*!\[[^\]]*\]\([^)]*\)[ \t]*$/.test(line)) return '';
      const ord = /^[ \t]*(\d{1,2}\.[ \t]+)(?=\S)/.exec(line);
      const body = ord ? line.slice(ord[0].length) : line;
      const clean = plainLine(replaceCitationsInText(body), { ellipsis: false });
      return clean ? (ord ? ord[1].replace(/[ \t]+$/, ' ') + clean : clean) : '';
    })
    .filter(Boolean)
    .join('\n');
}
/** Pair each raw paragraph with its spoken plain text, dropping paragraphs that clean to nothing so `text[i]` and `rawText[i]` stay aligned. */
export function spokenPairs(rawList) {
  const text = [], rawText = [];
  for (const raw of rawList) {
    const spoken = asSpoken(raw);
    if (!spoken) continue;
    text.push(spoken);
    rawText.push(raw);
  }
  return { text, rawText };
}
const msParas = x => (Array.isArray(x) ? x.join('\n\n') : String(x || ''))
  .replace(/\r\n?/g, '\n')
  .replace(/([ \t]*)(?:<!--[\s\S]*?-->[ \t]*)+/g, (m, a) => (a || /-->[ \t]/.test(m) ? ' ' : ''))
  .replace(/[ \t]+\n|\n[ \t]+/g, '\n')
  .split(/\n\n+/).map(asSpoken).filter(Boolean);

/** What a chapter of yours is called: without a title by its place, as the Studio counts them. Its own number stays when others are moved or removed. */
const chapterCalled = (m, c) => c.title || (m.kind === 'essay' ? 'Untitled' : 'Chapter ' + (m.chapters.findIndex(x => x.id === c.id) + 1));

// ---------- what there is ----------
/* A thing: { group, name, also?, under, hash, work?, agent?, you?, text: [paragraphs] }. Its name is searched, and its text;
   also: the title in the file of a day that is shown by its date alone. */
let things = null, draft = '', mentioned = new Map();
// The ten that come with Alexandria are found too while they are not among your books, each where it can be added. Asked for once, when you first search.
let ten = null;
function theTen() {
  if (ten) return ten; ten = [];
  api('GET', '/api/starters').then(({ books }) => { ten = books; things = null; if (searching() && !soon) look(false); }, () => { ten = null; });
  return ten;
}
function gather() {
  thingsPageKey = currentGlobalPageKey();
  const out = [], add = x => out.push({ under: '', text: [], ...x });
  for (const m of A.manuscripts) {
    add({ group: 'books', name: m.title, under: 'Yours', hash: openTarget(m.id), you: true, text: msParas(m.premise), quiet: true, piece: m });
    for (const [i, c] of m.chapters.entries()) add({ group: 'yours', nth: i + 1, name: chapterCalled(m, c), numbered: !c.title && m.kind !== 'essay', under: m.title, hash: '#studio/' + c.id, you: true, text: msParas(c.text) });
  }
  for (const w of A.works) add({ group: 'books', name: w.title, short: w.short, under: joined([w.author, w.yearLabel || w.year]), hash: openTarget(w.id), work: w, text: paras(w.note), quiet: true, shelf: '#library/' + w.id });
  for (const b of theTen()) if (!A.works.some(w => w.id === b.workId || (w.title === b.title && w.author === b.author))) add({ group: 'books', name: b.title, short: b.short, under: joined([b.author, 'Ten classics']), called: b.author, hash: '#library/classics?book=' + b.name, last: true }); // their page is found by its own name, not each of them by it
  // What you marked in any book, the newest first: your note in the margin if there is one, then the words.
  for (const a of [...A.annotations].reverse()) {
    const w = A.get(a.workId), t = a.textId ? A.get(a.textId) : null, book = w && (w.short || w.title), note = paras(a.note).map(asSpoken).filter(Boolean);
    const place = a.textId ? { textId: a.textId, block: a.target, start: a.start } : null;
    const hasFound = Boolean(w && headingsOf(w).length);
    const foundPg = hasFound && place ? pageAtPlace(w, place) : '';
    const chapName = chapterNameAt(w, place, t);
    const chapter = foundPg ? joined([chapName, `p.\u00a0${foundPg}`]) : chapName;
    const pg = foundPg ? '' : repeatedChapterPage(w, a.textId, chapter);
    add({ group: 'marked', name: '', under: joined([book, chapter !== (w && w.title) && chapter, pg]), hash: a.textId ? `#reader/${a.textId}?at=${a.id}` : '#library/' + a.workId, work: w, kept: a, block: a.target, chapter: a.textId ? { id: a.textId, title: (chapName || book) } : null, text: [...note, ...paras(a.quote)], yours: note.length });
  }
  for (const m of A.memories) add({ group: 'notes', name: calledOf(m), also: !calledOf(m) && (m.date?.length > 10 || m.title !== longDate(m.date || iso())) && m.title, under: date(m.date), day: m.date && foldAll(longDate(m.date) + ' \n ' + m.date.slice(0, 10)), date: m.date, hash: '#human-memory/' + m.id, you: true, text: paras(m.text).map(asRead) });
  for (const s of A.summons) {
    const ref = s.anchor?.ref || s.anchor?.block || '';
    const textId = s.anchor?.textId || (/^t-/.test(ref) ? ref.split(':')[0] : null);
    const t = textId ? A.get(textId) : null;
    const w = t ? A.get(t.workId) : (s.anchor?.workId ? A.get(s.anchor.workId) : null);
    const book = w && (w.short || w.title);
    const atBlock = s.anchor?.block || (/^t-.+:/.test(ref) ? ref : null);
    const place = textId ? { textId, block: atBlock, start: s.anchor?.start } : null;
    const hasFound = Boolean(w && headingsOf(w).length);
    const foundPg = hasFound && place ? pageAtPlace(w, place) : '';
    const chapName = chapterNameAt(w, place, t);
    const chapter = foundPg ? joined([chapName, `p.\u00a0${foundPg}`]) : chapName;
    const pg = foundPg ? '' : repeatedChapterPage(w, textId, chapter);
    const followTexts = Array.isArray(s.followups) ? s.followups.map(f => (typeof f === 'string' ? f : f?.text)).filter(Boolean) : [];
    const answerPairs = spokenPairs([...paras(s.response), ...followTexts.flatMap(paras)]);
    add({
      group: 'agents',
      is: s.id,
      name: plainLine(s.prompt, { maxWords: 28, maxChars: 180 }),
      under: joined([book, chapter && chapter !== (w && w.title) && chapter, pg, (s.two || [s.agent]).map(agentName).join(', '), date(s.date)]),
      hash: s.two ? '#two/' + s.id : textId ? `#reader/${textId}${atBlock ? '?at=' + atBlock : ''}` : null,
      run: s.two ? null : () => showQuestion(s.id),
      asked: true,
      agent: s.two ? null : s.agent,
      text: answerPairs.text,
      rawText: answerPairs.rawText,
    });
  }
  for (const x of out) { x.folded = foldAll([x.name, x.short, x.group === 'yours' || x.group === 'notes' || x.group === 'marked' ? '' : x.called ?? x.under, x.also].filter(Boolean).join(' ')); x.inside = x.text.map(foldAll); }
  draft = out.filter(x => x.group === 'yours').flatMap(x => x.inside).join('\n');
  mentioned.clear();
  return out.filter(x => x.hash || x.run);
}
/* Your questions with the claims under them, and your sources: asked for each time Search is opened. What was here stands until then. */
let studied = [], studying = null; // studying: while they are asked for, what is typed waits for them too
const study = () => { const now = studying = bringStudied(() => now === studying).catch(e => console.error(e)).then(() => { if (studying === now) studying = null; else return studying; }); };
async function bringStudied(isLast) {
  const { lines, sources, projects = [] } = await api('GET', '/api/scholar/for-search'); if (!isLast()) return;
  const by = new Map(lines.map(n => [n.project.id + ' ' + n.id, n])), under = new Map(), said = agent => (agent ? agentName(agent) : null);
  for (const n of lines) { const up = n.project.id + ' ' + n.parentId; if (by.has(up)) under.set(up, [...(under.get(up) || []), { words: plainLine(n.title, { ellipsis: false }), agent: n.agent, quoted: n.quoted }]); }
  const out = lines.map(n => {
    const key = n.project.id + ' ', draft = n.project.manuscriptId && A.get(n.project.manuscriptId), over = by.get(key + n.parentId)?.title || draft?.title || n.project.title, own = n.text.flatMap(paras).map(asSpoken).filter(Boolean);
    return { group: 'questions', name: plainLine(n.title, { ellipsis: false }), under: joined([said(n.agent), over]), hash: `#questions/${encodeURIComponent(draft ? draft.id : n.project.id)}?at=${encodeURIComponent(n.id)}`, quoted: n.quoted, asked: !n.agent && !n.quoted, you: !n.agent, agent: n.agent, text: [...own, ...n.quotes.flatMap(paras)], own: own.length, below: under.get(key + n.id), folded: foldAll(plainLine(n.title, { ellipsis: false })) };
  });
  for (const p of projects) {
    const draft = p.manuscriptId && A.get(p.manuscriptId);
    out.push({ group: 'questions', project: true, name: p.title, under: joined(['Project', counted(p.count, 'note')]), hash: '#questions/' + encodeURIComponent(draft ? draft.id : p.id), text: [], folded: foldAll(p.title), quiet: true });
  }
  for (const s of sources) out.push({ group: 'sources', of: s.workId, name: s.title, under: joined([s.author, s.year]), hash: '#sources/' + encodeURIComponent(s.id), text: s.text.flatMap(paras), folded: foldAll([s.title, s.short, s.author, s.year].join(' ')) });
  for (const x of out) x.inside = x.text.map(fold);
  const changed = studied.length || out.length;
  studied = out;
  // A pending first letter will draw these results. An empty reply can also
  // remove old results, but two empty lists have nothing to redraw.
  if (changed && !soon && searching() && field.value.trim()) look(false);
}
const studies = () => studied.filter(x => !x.of || !A.get(x.of)); // a source that is a book in the Library is found as the book
/** What you can do: the places, and the commands. */
const doable = () => [...PLACES.map(p => ({ name: p.name, key: p.key, run: () => go('#' + p.id) })), ...commands().filter(c => !c.id.startsWith('go.') && c.id !== 'search').map(c => ({ name: c.name, also: c.also, key: c.keys && c.keys.at(-1), run: () => c.run() }))]
  .map(x => ({ ...x, group: 'do', under: '', text: [], folded: fold([x.name, x.also].filter(Boolean).join(' ')) }));
const studioMs = () => {
  const argId = state.route?.surface === 'studio' ? String(state.route.arg || '').split('/')[0] : '';
  return (argId && A.manuscripts.find(m => m.id === argId)) || studioTarget()?.ms || null;
};
const openStudioTool = (ms, which) => {
  if (state.route?.surface === 'studio' && document.querySelector('#main .writing-page:not(.blank-sheet)')) {
    emit('studio:panel', { which, open: true });
    return;
  }
  const saved = String(store.get('last.studio', '') || '');
  const chN = (saved.startsWith(ms.id + '/') && Number(saved.split('/')[1])) || ms.chapters?.[0]?.n || 1;
  const fromHome = state.route?.surface === 'studio' && !document.querySelector('#main .writing-page:not(.blank-sheet)') ? '&from=home' : '';
  go(`#studio/${ms.id}/${String(chN).padStart(2, '0')}?panel=${which}${fromHome}`);
};
/** What stands inside a place, and has a name you would look for: name, where, how to get there, and what else it is called. The name of the place helps to find it, and does not find it alone. */
const inside = () => {
  const ms = studioMs();
  return [
    ['Your reading', 'Library', '#your-reading', 'pace streak time history pages words days in a row'],
    ['Look', 'Settings', '#settings/look', 'themes dark mode'], ['Bar beside chosen words', 'Settings', '#settings/look', 'format bar selection italic bold underline mark writing'], ['Agents', 'Settings', '#settings/agents', AGENTS.map(agentName).join(' ')], ['Archive', 'Settings', '#settings/archive', 'removed trash'], ['Backup', 'Settings', '#settings/backup', 'restore'], ['About', 'Settings', '#settings/about', 'version updates'],
    ['Bring in a folder', 'Notes', '#human-memory/movein', 'obsidian vault markdown notes move in'], ['Templates', 'Notes', '#human-memory/templates'], ['Trash', 'Notes', '#human-memory/trash', 'removed'],
    ...(ms ? [
      ['People', ms.title || 'Studio', () => openStudioTool(ms, 'people'), 'characters places cast glossary'],
      ['History', ms.title || 'Studio', () => openStudioTool(ms, 'history'), 'days versions snapshots drafts writing pace streak word count'],
    ] : []),
    ...SOURCES.filter(Boolean).map(x => [x.label, 'Add from', x.act]),
    ...(state.route?.surface === 'studio' ? [] : A.manuscripts.map(m => ['Export', m.title, '#export/' + m.id])),
  ].map(([name, under, to, also = '']) => ({ group: 'do', name, under, run: () => (typeof to === 'string' ? go(to) : to()), text: [], folded: fold(name + ' ' + also), within: fold(under) }));
};

/** Whether words mean a part of a place by its name and the name of the place together. "The" is no name of either unless the whole name is made of small words. */
const inPlace = (x, loose) => {
  if (!x.within) return false;
  const hasBig = x.within.split(/\s+/).some(w => w && !isSmall(w));
  const some = hasBig ? loose.filter(t => !isSmall(t.s)) : loose;
  const own = some.filter(t => seek(x.folded, t) >= 0);
  return own.length > 0 && own.length < some.length && holds(x.folded + ' \n ' + x.within, loose);
};

/** Whether words are the date of a day of yours, or its month and year: 2 June 2024, June 2, June 2nd, 2nd of June, 2024-06-02. A year or a month by itself is a word like any other. */
const onDay = (x, terms, typed) => {
  if (!x.day || !/\d/.test(typed)) return false;
  if (onlyDate(typed, x.date)) return true;
  const dayTerms = terms
    .filter(t => t.s !== 'of' && t.s !== 'the')
    .map(t => {
      const ord = /^0?([1-9]|[12]\d|3[01])(?:st|nd|rd|th)$/.exec(t.s);
      return ord ? { ...t, s: ord[1], whole: true } : { ...t, whole: /^\d+$/.test(t.s) };
    });
  return (dayTerms.length > 1 || (dayTerms.length === 1 && /\d\D+\d/.test(dayTerms[0].s))) && holds(x.day, dayTerms);
};

/* Chapters, notes, and the words in books, are too many for the page to hold: the server finds them, the best passage of
   each chapter. They come a moment after the rest, and the last forty are kept while the archive stays as it is. */
const FIRST_PART = 60, PART = 200, asked = new Map(); let wanted = null, asking = 0, late = null, inflight = null, inflightMore = null, sofar = null; // wanted: the words Enter was pressed for before they came. sofar: what is here while the rest is on its way
const hitOf = x => {
  const w = A.get(x.workId) || {}, book = w.short || w.title, said = x.snippet.map(s => s[0]).join(''), it = { group: 'words', line: said.replace(/…$/, ''), hash: x.open, work: w };
  if (!x.textId) return { ...it, name: book, under: w.author || '', text: [said].filter(Boolean) }; // the book itself: what it is about says it, or who wrote it
  const hitPlace = { textId: x.textId, block: x.block || x.blockId || null, start: x.start, frac: x.frac };
  const foundPg = (x.foundHeading || headingsOf(w).length)
    ? ((state.route?.surface === 'reader' && state.place?.pageLabelFor?.(hitPlace)) || pageAtPlace(w, hitPlace) || x.pageLabel || '')
    : '';
  const pg = foundPg ? `p.\u00a0${foundPg}` : repeatedChapterPage(w, x.textId, x.subtitle);
  return { ...it, under: joined([book, x.subtitle !== w.title && x.subtitle, pg]), chapter: { id: x.textId, title: x.subtitle || w.title }, block: x.block, near: x.near, less: x.less, inARow: x.inARow }; // near: it answers what you typed as a question. less: one of your words is not in it
};
/** As the server wants it: finished words and phrases in quotes, the word that may still grow without, O'Bri and whale-sh too. */
const asQuery = words => termsOf(words).flatMap(({ s, whole }) => { const last = whole ? '' : s.split(' ').at(-1), said = s.slice(0, s.length - last.length).trim(); return [said && `"${said}"`, /^(?:[\p{L}\p{N}\p{M}]+(?:['-][\p{L}\p{N}\p{M}]+)*)?$/u.test(last) ? last : `"${last}"`]; }).filter(Boolean).join(' ');
const passages = (words, from, limit = PART, signal, typed = '', near = asTyped.has(words) ? '' : words) => api('GET', `/api/search?kind=passage&limit=${limit}&offset=${from}&q=${encodeURIComponent(asQuery(words))}${typed ? '&typed=' + encodeURIComponent(typed) : ''}${near ? '&near=' + encodeURIComponent(near) : ''}`, null, signal ? { signal } : {});
async function planHits(words, signal) {
  const q = asQuery(words); if (!q) return [];
  const res = await api('GET', `/api/search?kind=plan&limit=20&q=${encodeURIComponent(q)}`, null, signal ? { signal } : {});
  return (res.hits || []).map(x => {
    const said = asSpoken((x.snippet || []).map(s => s[0]).join('').replace(/…$/, ''));
    return { group: 'yours', name: x.title || 'Chapter plan', under: 'Plan', hash: x.open, you: true, line: said, text: said ? [said] : [], rank: 1.5 };
  });
}
const asTyped = new Set(); // words you have asked for as they are, though hardly anything has them
/** Whether something the page holds is called your words, or says them: then no others are looked for. */
function onPage(words) {
  const terms = termsOf(words), loose = terms.map(t => ({ ...t, whole: false }));
  return [...(things ||= gather()), ...studies(), ...doable(), ...inside()].some(x => holds(x.folded, loose) || inPlace(x, loose) || onDay(x, terms, words) || (!x.quiet && x.inside?.some(p => holds(p, terms))));
}
async function chapters(words, signal) {
  const terms = termsOf(words).map(t => ({ ...t, whole: false })), telling = terms.filter(t => !COMMON.has(t.s)), tells = telling.length ? telling : terms, { texts } = await api('GET', '/api/texts?limit=100&q=' + encodeURIComponent(terms.map(t => t.s).join(' ')), null, signal ? { signal } : {});
  // The catalogue can still say zero or one during initial indexing even
  // though this reply already has several chapters from the same book.
  const counts = new Map();
  const titleCounts = new Map();
  for (const t of texts) {
    counts.set(t.workId, (counts.get(t.workId) || 0) + 1);
    const tk = `${t.workId}\0${fold(t.title || '')}`;
    titleCounts.set(tk, (titleCounts.get(tk) || 0) + 1);
  }
  const all = texts.map(t => { const w = A.get(t.workId) || {}, book = w.short || w.title, label = String(t.short || '').split(' · ').at(-1); return { t, w, book, name: label && label !== t.title && label !== book ? label + '. ' + t.title : t.title }; })
    .filter(({ t, w, name }) => (chapterCount(w) > 1 || counts.get(t.workId) > 1 || headingsOf(w).length > 1) && fold(t.title) !== fold(w.title) && tells.some(x => seek(foldAll(name), x) >= 0)) // not every chapter of a book that is called so, nor its title page
    .map(({ t, w, book, name }) => {
      const foundPg = t.blockId
        ? ((state.route?.surface === 'reader' && state.place?.pageLabelFor?.({ textId: t.id, block: t.blockId, frac: t.frac })) || pageAtPlace(w, { textId: t.id, blockId: t.blockId, frac: t.frac }) || t.pageLabel || '')
        : '';
      const pg = foundPg ? `p.\u00a0${foundPg}` : repeatedChapterPage(w, t.id, t.title, titleCounts.get(`${t.workId}\0${fold(t.title || '')}`) || 0);
      return {
        group: 'chapters',
        name,
        under: joined([book, pg]),
        hash: t.blockId ? `#reader/${t.id}?at=${encodeURIComponent(t.blockId)}` : '#reader/' + t.id,
        work: w,
        chapter: { id: t.id, title: t.title },
        text: [],
        rank: nameRank(foldAll(name), tells),
      };
    });
  all.sort((a, b) => !!a.work.guide - !!b.work.guide || (a.rank < 1 ? 0 : 1) - (b.rank < 1 ? 0 : 1)); all.count = all.length.toLocaleString() + (all.length === 100 ? '+' : ''); return all; // it names a hundred at most
}
/** How well a name answers, the best first: where your words are whole in it before a longer one that begins so, and at its head before further in. "a" or
    "the" at the end of what you typed is no word yet. */
const nameRank = (name, loose) => { const whole = holdsWhole(name, loose); return (whole && !isSmall(loose.at(-1).s) ? 0 : 1) + (seek(name, loose[0]) ? .5 : 0) + (whole ? 0 : .25); };
// Read titles once, in advance. An old response cannot put a renamed note back.
let titles = null, loadingTitles = null;
export function warmTitles() {
  if (titles || loadingTitles) return;
  const request = loadingTitles = api('GET', '/api/notes/names');
  request.then(({ notes, folders }) => ({
    notes: notes.map(({ path, title }) => {
      const name = title || stem(path);
      return { path, name, folded: nameAs(name) };
    }),
    folders: folders.filter(Boolean).map(path => ({ path, folded: nameAs(path.split('/').pop()) })),
  })).catch(() => ({ notes: [], folders: [] })).then(names => {
    if (request !== loadingTitles) return;
    loadingTitles = null; titles = names;
    if (searching() && !soon && asked.get(typed) === null) look(false);
  });
}

function prefixNotes(words) {
  const prefix = nameAs(words);
  if (!prefix || !titles) return [];
  return titles.notes.filter(n => n.folded.startsWith(prefix)).map(({ name, path }) => ({
    group: 'notes', name, under: path.slice(0, Math.max(0, path.lastIndexOf('/'))),
    hash: toNote(path), note: isNote(path) ? path : null, besidePath: isNote(path) || /\.(?:canvas|base)$/i.test(path) ? path : null, you: true, text: [], rank: 1,
  }));
}

function folderRow(f) {
  const path = f.path.split('/'), name = path.pop();
  return { group: 'folders', name, under: joined([path.join('/') || 'Notes', f.notes != null && counted(f.notes, 'note')]), hash: toFolder(f.path), text: [], rank: 0 };
}

/** Your notes, those called so before those that say so, and files that are no notes after them. */
const counted = (n, kind) => n.toLocaleString() + ' ' + kind + (n === 1 ? '' : 's');
async function notes(words, signal, offset = 0, files = false) {
  const { notes: some, total, tagged, openTasks, folders = [], fileCount } = await api('GET', '/api/notes/list?limit=100&finder=' + (files ? 'files' : 'notes') + '&offset=' + offset + '&q=' + encodeURIComponent(fold(words).includes('"') ? asQuery(words) : words.trim()) + (asTyped.has(words) ? '' : '&near=1'), null, signal ? { signal } : {});
  const taskAsked = openTaskQuery(words), terms = termsOf(taskAsked ? taskAsked.rest : words), loose = terms.map(t => ({ ...t, whole: false }));
  const all = some.map(n => {
    const how = n.match && (n.match.how ?? saysIt([foldAll(n.match.text)], terms).how), title = foldAll(n.title || stem(n.path));
    const name = n.title || stem(n.path), mine = isNote(n.path), page = mine || /\.(?:canvas|base)$/i.test(n.path), called = !openTasks && (!n.match || (!n.near && holds(title, loose))), said = replaceCitationsInText(asRead(n.match ? n.match.text : n.opening || ''));
    return { group: 'notes', offset, name, under: n.folder, hash: toNote(n.path), note: mine ? n.path : null, besidePath: page ? n.path : null, you: true, text: mine ? paras(said) : [], line: called || !mine ? '' : said, near: n.near, less: n.near, rank: !page ? 3 : n.near ? 4 : called ? (holds(title, loose) ? nameRank(title, loose) : 1.9) : 2 + how / 8, longer: !called && !!n.match.longer }; // as your days are ranked beside them
  });
  all.folders = folders.map(folderRow);
  all.fileCount = fileCount;
  all.offset = offset + all.length;
  all.total = total; all.more = total > offset + all.length && !!all.length; all.tagged = !!tagged; all.openTasks = !!openTasks; return all;
}
// Stay on the first new row. A late page belongs only to the query that asked for it.
async function extendNotes(got, files) {
  const words = typed, previous = files ? got.files : got.notes;
  if (got.loadingNotes) return;
  if (files && previous && only !== 'notes') {
    narrow('notes'); chosen = Math.max(0, rows.indexOf(previous[0])); mark(); return;
  }
  got.loadingNotes = true;
  try {
    const page = await notes(got.instead || words, undefined, previous?.offset || 0, files);
    if (!searching() || typed !== words || asked.get(words) !== got && sofar !== got) return;
    if (previous) {
      const seen = new Set(previous.map(x => x.hash));
      previous.push(...page.filter(x => !seen.has(x.hash)));
      previous.offset = page.offset;
      previous.more = page.more;
      previous.total = page.total;
    } else got.files = page;
    only = 'notes'; asks = true; chosen = 0; look(false);
    chosen = Math.max(0, rows.findIndex(x => page.includes(x)));
    mark(); field.focus({ preventScroll: true });
  } catch (e) { if (searching() && typed === words) toast(e.message); }
  finally { got.loadingNotes = false; }
}
// Only a picture resolved inside this archive can be loaded. Wait until it reaches the preview.
let plates;
function previewPictures() {
  plates ||= new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) if (isIntersecting && see.contains(target)) {
      plates.unobserve(target);
      const { path, alt, width } = target.dataset;
      target.replaceWith(picture('/api/notes/raw?path=' + encodeURIComponent(path), {
        class: 'fi-plate', alt, width, decoding: 'async', onerror: e => e.currentTarget.remove(),
      }));
    }
  });
  for (const el of see.querySelectorAll('span.fi-plate')) plates.observe(el);
}
/** A note as it is on its page, from the first part that says it. Its links are words here. */
async function readNote(x, was) {
  const by = typed, [{ note }, { parseEmbedTarget, pictureIn }] = await Promise.all([
    api('GET', '/api/notes/file?path=' + encodeURIComponent(x.note)), import('./mind/embed.js'),
  ]);
  const src = note.content || '', all = blocksOf(src).filter(b => b.kind !== 'front');
  if (by !== typed) return; // you ask for something else by now
  x.src = src; if (was?.drawn && was.src === src) { x.drawn = was.drawn; x.dress = was.dress; return; } // as it stood
  if (all[0]?.kind === 'head' && nameAs(asRead(src.slice(all[0].start, all[0].end))) === nameAs(x.name)) all.shift(); // its name stands above it
  foundBy(x, () => {
  const folded = all.map(b => foldAll(asRead(src.slice(b.start, b.end)))), at = beginsAt(folded, terms), sure = grownIn(folded.slice(at, at + 2).join('\n'), terms);
  const embed = (raw, title) => {
    const parsed = parseEmbedTarget(raw, title), file = pictureIn(parsed);
    const match = note.embeds?.find(e => e.raw === '![[' + raw + ']]' || e.target === parsed.targetPart || e.target === file);
    if (!file && match?.targetKind !== 'image') return parsed.alt || parsed.targetPart.split('/').pop();
    if (!match?.resolvedPath || match.targetKind !== 'image') return '';
    return h('span', { class: 'fi-plate', 'data-path': match.resolvedPath, 'data-alt': parsed.alt, 'data-width': parsed.width || null });
  };
  const words = { link: (to, shown) => h('span', null, shown), address: (to, shown) => h('span', null, shown), embed, tag: name => '#' + name, tick() {} }, el = h('div', { class: 'sheet mk-you' }, all.slice(at, at + 30).map(b => draw(b, src, words)));
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), said = []; while (walk.nextNode()) said.push(walk.currentNode);
  for (const n of said) {
    const at = n.parentElement;
    if (at.closest('[data-math], [data-lang=mermaid]')) continue;
    const display = at.closest('code, pre') ? n.data : replaceCitationsInText(n.data);
    const parts = preview(display, sure);
    if (parts.some(p => p.nodeType)) for (let c = at.closest('.md-call-body'); c; c = c.parentElement.closest('.md-call-body')) c.parentElement.classList.remove('is-folded'); // what was found is not folded away
    n.replaceWith(...parts);
  }
  for (const n of el.querySelectorAll('button')) n.replaceWith(h('span', { class: n.className, 'data-task': n.dataset.task }, ...n.childNodes));
  x.drawn = h('div', { class: 'mind fi-note' }, el);
  });
}
/** What you took out of a page since: it stands on the last day that had it. */
async function earlier(words, signal) {
  const { found } = await api('GET', '/api/history/cut?q=' + encodeURIComponent(words), null, signal ? { signal } : {});
  return found.map(f => {
    const file = f.path.split('/').pop(), on = f.domain === 'memory' && /^\d{4}-\d\d-\d\d/.exec(file)?.[0], said = f.passages.map(p => (f.domain === 'manuscript' ? asSpoken(p) : replaceCitationsInText(asRead(p))));
    return { group: 'earlier', name: f.name || (on ? longDate(on) : stem(file)), under: joined([f.of, date(f.day)]), hash: daysHref(f.path, f.versionId) + '&q=' + encodeURIComponent(words), you: true, line: said[0], text: said };
  });
}
function cancelAsking() {
  clearTimeout(asking); asking = 0;
  wanted = null;
  if (inflight) { inflight.abort(); inflight = null; } late?.abort(); late = null;
  if (inflightMore) { inflightMore.abort(); inflightMore = null; }
  for (const [k, v] of asked) if (!v) asked.delete(k);
}
let stood = null; // { words, got }: what is shown while the same words are asked for again
function askFor(words) {
  if (asked.has(words)) return asked.get(words) || (stood?.words === words && stood.got) || (sofar?.typed === words ? sofar : { chapters: [], notes: [], words: [], total: 0 });
  const enter = wanted === words ? words : null; // only you take an Enter back, not the same words asked for again
  cancelAsking(); wanted = enter;
  asked.set(words, null);
  if (asked.size > 40) asked.delete(asked.keys().next().value); // the oldest
  const delay = words.trim().length < 2 ? 16 : 8;
  asking = setTimeout(async () => {
    const ctrl = new AbortController();
    inflight = ctrl;
    const taskOnly = Boolean(openTaskQuery(words));
    const wantPlans = !taskOnly && A.manuscripts.length > 0;
    let got = sofar = { typed: words, chapters: [], notes: [], plans: [], words: [], total: 0 }, left = taskOnly ? 1 : (wantPlans ? 4 : 3); const many = stood?.words === words ? Math.max(FIRST_PART, Math.min(PART, stood.got.words.length)) : FIRST_PART; // as many as are shown
    const here = (part, quiet = false) => { if (ctrl.signal.aborted) return; Object.assign(got, part); if (--left && !quiet && searching() && field.value === words) look(false); };
    // Indexing can change the snapshot while a passage worker is reading it.
    // Retry that read once. A busy index must not erase a known chapter name.
    const read = () => passages(words, 0, many, ctrl.signal, asTyped.has(words) || onPage(words) ? '' : words);
    const inBooks = async () => {
      try { return await read(); } catch (e) {
        if (e.status !== 503 || ctrl.signal.aborted) throw e;
        try { return await read(); } catch (again) {
          if (again.status !== 503) throw again;
          return { hits: [], total: 0, why: again.message };
        }
      }
    };
    try {
      if (taskOnly) {
        await notes(words, ctrl.signal).catch(() => []).then(yours => here({ notes: yours }));
      } else {
        await Promise.all([ // the books are asked first, and do not wait for the notes or chapter plans
          chapters(words, ctrl.signal).then(chapters => here({ chapters })),
          inBooks().then(found => here({ why: found.why, instead: found.instead, guess: found.guess, told: found.told, words: found.hits.map(hitOf), total: found.total })),
          wantPlans ? planHits(words, ctrl.signal).catch(() => []).then(plans => here({ plans }, !plans.length)) : null,
          notes(words, ctrl.signal).catch(() => []).then(yours => here({ notes: yours })), studying,
          // The earlier days may take a second when there are thousands of pages: the rest does not wait for them that long.
          Promise.race([earlier(words, ctrl.signal).catch(() => { if (ctrl.signal.aborted && asked.get(words) === got) asked.delete(words); return []; }).then(cut => { if (ctrl.signal.aborted || !cut.length) return; got.earlier = cut; if (searching() && field.value === words) look(false); }), new Promise(r => setTimeout(r, 300))])]); late = ctrl;
      }
      if (got.instead && (onPage(words) || got.earlier || got.notes.folders?.length || got.notes.fileCount || got.notes.some(x => !x.near && (x.line || holds(foldAll(x.name), termsOf(words)))))) { // one of your questions has come meanwhile and has your words, or an earlier day, or a note: they were right
        const [found, names] = await Promise.all([passages(words, 0, many, ctrl.signal), chapters(words, ctrl.signal)]);
        Object.assign(got, { instead: null, chapters: names, words: found.hits.map(hitOf), total: found.total });
      } else if (got.instead) { // the books were asked for other words: so are the chapters and the notes
        const [names, yours] = await Promise.all([chapters(got.instead, ctrl.signal), notes(got.instead, ctrl.signal).catch(() => [])]);
        Object.assign(got, { chapters: names, notes: yours });
      }
    } catch (e) {
      if (ctrl.signal.aborted) return;
      got = { chapters: [], notes: [], words: [], total: 0, why: e.message };
    } finally {
      if (inflight === ctrl) inflight = null;
    }
    if (ctrl.signal.aborted || !asked.has(words)) return;
    stood = null; asked.set(words, got); if (searching() && field.value === words) { look(false); if (wanted === words && rows[chosen]?.group !== 'New note' && !rows[chosen]?.less) open(rows[chosen]); } wanted = null;
  }, delay);
  return askFor(words);
}
/** The next passages, when you are near the end of those that came. */
async function further() {
  const got = asked.get(typed), words = typed;
  if (!got || got.words.length >= got.total || got.on) return;
  got.on = true;
  const ctrl = new AbortController();
  inflightMore = ctrl;
  try {
    const { hits } = await passages(got.instead || words, got.words.length, PART, ctrl.signal);
    if (!ctrl.signal.aborted) {
      got.words.push(...hits.map(hitOf));
      if (!hits.length) got.total = got.words.length;
    }
  } catch {
    if (!ctrl.signal.aborted) got.total = got.words.length;
  } finally {
    if (inflightMore === ctrl) inflightMore = null;
    got.on = false;
  }
  if (!ctrl.signal.aborted && searching() && typed === words) { look(false); more(shown + 60, false); }
}

/** Every hit, group by group: { books: […], do: […], … }. */
function find(typed) {
  const hits = Object.fromEntries(GROUPS.map(([id]) => [id, []]));
  const openTask = openTaskQuery(typed);
  if (!termsOf(typed).length && !openTask) { cancelAsking(); return { terms: [], hits, count: () => 0 }; }
  if (!things) things = gather();
  if (openTask) {
    const got = askFor(typed), taskTerms = openTask.rest ? termsOf(openTask.rest) : [];
    const { tags, rest } = tagsAsked(openTask.rest), tagTerms = rest ? termsOf(rest) : [];
    for (const x of things) {
      if (x.group !== 'notes') continue;
      if (tags.length && !tags.every(t => x.text.some(p => hasTag(p, t)))) continue;
      const lineIdx = x.text.findIndex(p => openTaskLine(p));
      if (lineIdx < 0) continue;
      const checkTerms = tags.length ? tagTerms : taskTerms;
      if (checkTerms.length && !holds(x.folded + ' \n ' + x.inside.join(' \n '), checkTerms)) continue;
      hits.notes.push({ ...x, line: openTaskLine(x.text[lineIdx]) || x.text[lineIdx], from: lineIdx, rank: 2 });
    }
    const notes = got.notes || [];
    const written = [...hits.notes, ...notes].sort((a, b) => (a.offset || 0) - (b.offset || 0) || (a.rank ?? 2) - (b.rank ?? 2));
    written.count = (hits.notes.length + (notes.total ?? notes.length)).toLocaleString();
    hits.notes = written;
    return { terms: taskTerms, nearTerms: taskTerms, hits, openTask: true, exact: false, why: got.why, instead: null, count: id => hits[id].count || hits[id].length.toLocaleString(), wordsTotal: 0 };
  }
  const nth = Number(/^\s*ch(?:apter|\.)?\s*(\d{1,4})\s*$/i.exec(typed)?.[1]); // a chapter of yours by its number, as Contents counts them
  const got = askFor(typed), here = !!asked.get(typed) || stood?.words === typed, { instead } = got, terms = termsOf(instead || typed), loose = terms.map(t => ({ ...t, whole: false })); let dated = false; // dated: your words are the date of a day, and other days do not answer it. instead: what was looked for, where your words found hardly anything
  // A tag is looked for as a tag: the days that have it, not those that only say the word.
  const { tags, rest } = tagsAsked(typed), wordsToo = termsOf(rest), hasThem = x => x.group === 'notes' && tags.every(t => x.text.some(p => hasTag(p, t))) && (!rest || holds(x.inside.join(' \n '), wordsToo));
  const isTag = tags.length > 0 && (got.notes.tagged || things.some(hasThem));
  for (const x of [...things, ...studies(), ...doable(), ...inside()]) {
    if (isTag && x.group === 'notes') { const from = hasThem(x) ? x.text.findIndex(p => hasTag(p, tags[0])) : -1; if (from >= 0) hits.notes.push({ ...x, line: x.text[from], from, rank: 2 }); continue; }
    if (nth && x.nth === nth) { hits[x.group].push({ ...x, under: joined([!x.numbered && 'Chapter ' + nth, x.under]), rank: -1 }); continue; }
    if (holds(x.folded, loose)) { hits[x.group].push({ ...x, rank: nameRank(x.folded, loose) }); continue; }
    if (inPlace(x, loose)) { hits[x.group].push({ ...x, rank: 1 }); continue; }
    if (onDay(x, terms, instead || typed)) { dated = true; hits[x.group].push({ ...x, rank: 1, ...(!x.name && x.text.length && { line: x.text[0], from: 0 }) }); continue; }
    let { at: i, how = HOW.apart } = x.quiet || !x.inside ? { at: -1 } : saysIt(x.inside, terms), all = x.inside?.[i];
    if (i < 0 && x.yours && holds(all = x.whole ??= x.inside.join(' \n '), terms)) i = x.inside.findIndex(p => terms.some(t => !COMMON.has(t.s) && seek(p, t) >= 0)); // some of it in your note, some in the words beside it
    if (i >= 0) hits[x.group].push({ ...x, line: x.text[i], from: i, rank: 2 + how / 8, longer: how >= HOW.rowGrows && outgrown(all, terms), ...(i < x.yours && { you: true, under: joined(['Your note', x.under]) }), ...(i >= x.own && { you: false, agent: null, by: x.agent }) }); // yours: how many of its paragraphs are your note. own: how many are no book's
  }
  // Then what answers it as a question, though not each of the words is in it.
  const words = asTyped.has(typed) ? null : loosely(instead || typed);
  if (words && got.told && here) { // once all has come, or while it stands and is asked for again: until then an Enter waits, and a guess would take it
    const left = [...things, ...studies()].filter(x => !x.quiet && x.inside && !(dated && x.day) && !hits[x.group].some(y => y.hash === x.hash && y.is === x.is && y.name === x.name)), tale = telltale(words, got.told.counts, got.told.all);
    // A word absent from the books can still be in a mark or in your writing.
    // With no useful frequencies, require a majority together in one paragraph.
    const local = !tale && words.length >= 3 && got.told.counts.includes(0)
      ? { words, weight: words.map(() => 1), total: words.length, close: true } : null;
    if (tale || local) for (const x of left) {
      const clues = tale || (x.group === 'marked' || x.group === 'notes' || x.group === 'yours' ? local : null);
      if (!clues) continue;
      const best = nearly(clues, foldAll(x.name + ' ' + x.under), x.inside, foldAll(x.name));
      if (best) hits[x.group].push({ ...x, near: true, less: true, line: best.at < 0 ? '' : x.text[best.at], from: Math.max(0, best.at), rank: 3 + 1 / (1 + best.score), ...(best.at < x.yours && { you: true }), ...(best.at >= x.own && { you: false, agent: null, by: x.agent }) });
    }
  }
  for (const id in hits) hits[id].sort((a, b) => !!(a.last || a.work?.guide) - !!(b.last || b.work?.guide) || a.rank - b.rank); // what came with Alexandria after your own
  const { chapters, words: all, total: every, why, earlier: cut = [], plans = [] } = got, notes = isTag && !got.notes.tagged ? [] : got.notes; // only your days have the tag
  if (plans.length) hits.yours = [...hits.yours, ...plans].sort((a, b) => (a.rank ?? 2) - (b.rank ?? 2));
  hits.earlier = cut;
  // A book found by its title stands under Books, once: not again among the words in it.
  const inBooks = all.filter(x => x.chapter || !hits.books.some(b => b.work === x.work)); let total = every - (all.length - inBooks.length);
  hits.chapters = chapters; hits.words = here ? inBooks : inBooks.filter(x => !x.near); hits.folders = notes.folders || [];
  if (!here && !notes.folders && !isTag && titles) {
    const name = nameAs(typed);
    hits.folders = titles.folders.filter(f => f.folded === name).map(folderRow);
  }
  // A prefix can match more names than the first page returned by the body search.
  const extra = !isTag && (notes.total == null || (notes.more && only === 'all')) && !instead && !why ? prefixNotes(typed) : [];
  const seen = new Set(notes.map(x => x.hash));
  const written = [...hits.notes, ...notes.filter(x => !x.near || here), ...extra.filter(x => !seen.has(x.hash))].sort((a, b) => (a.offset || 0) - (b.offset || 0) || (a.rank ?? 2) - (b.rank ?? 2));
  const action = (name, files) => ({ group: 'notes', name, text: [], expand: () => extendNotes(got, files), rank: 3 });
  written.count = (hits.notes.length + (notes.total ?? extra.length) + (notes.fileCount || 0)).toLocaleString();
  if (only === 'notes' && notes.more) written.push(action('Show more', false));
  if (notes.fileCount) {
    if (only === 'notes' && got.files) {
      written.push(...got.files);
      if (got.files.more) written.push(action('Show more', true));
    } else written.push(action(counted(notes.fileCount, 'file'), true));
  }
  hits.notes = written;
  const said = ([id, all]) => id !== 'words' && all.some(x => !x.near); // it is called so, or has all your words
  if (got.guess && Object.entries(hits).some(said)) { hits.words = inBooks.filter(x => !x.near); total -= inBooks.length - hits.words.length; } // one of your words stands in no book, and something of yours has them all
  const tells = [...telling(terms), terms.at(-1)], exact = Object.values(hits).some(all => all.some(x => x.line && !x.longer && (x.group === 'words' || x.group === 'earlier' ? holdsWhole(foldAll(x.line), tells) : !x.less))); // your words stand somewhere to the letter
  return { terms, nearTerms: words ? words.flatMap(w => w.forms) : terms, hits, exact, why, instead, count: id => (id === 'words' ? total.toLocaleString() : hits[id].count || hits[id].length.toLocaleString()), wordsTotal: total };
}
let reading = Boolean(A?.meta?.indexing?.active), readingTimer = 0, readingCtrl = null, lastReadingDone = -1;
function stopReadingPoll() {
  clearTimeout(readingTimer); readingTimer = 0;
  if (readingCtrl) { readingCtrl.abort(); readingCtrl = null; }
}
async function refreshNotesWhileReading() {
  readingTimer = 0;
  if (!reading || !searching()) return;
  const words = typed;
  if (!words.trim()) {
    if (notesFirst) {
      api('GET', '/api/notes/list?sort=updated&limit=30').then(({ notes: got = [] }) => {
        const next = got.filter(n => isNote(n.path));
        if (searching() && notesFirst && !typed.trim() && (next.length !== newest.length || next[0]?.path !== newest[0]?.path)) {
          newest = next; look(false);
        }
      }).catch(() => {});
    }
    scheduleReadingPoll(800);
    return;
  }
  if (inflight) { scheduleReadingPoll(450); return; }
  const got = asked.get(words);
  if (!got) { scheduleReadingPoll(450); return; }
  const ctrl = new AbortController();
  readingCtrl = ctrl;
  try {
    const yours = await notes(words, ctrl.signal);
    if (ctrl.signal.aborted || !searching() || typed !== words) return;
    const prev = got.notes || [];
    const changed = yours.length !== prev.length || yours.total !== prev.total || yours.fileCount !== prev.fileCount
      || (yours.folders?.length || 0) !== (prev.folders?.length || 0)
      || yours.some((x, i) => prev[i]?.hash !== x.hash);
    if (changed) {
      got.notes = yours;
      if (got.instead && (yours.folders?.length || yours.fileCount || yours.some(x => !x.near))) got.instead = null;
      loadingTitles = titles = null;
      warmTitles();
      look(false);
    }
  } catch {} finally {
    if (readingCtrl === ctrl) readingCtrl = null;
    if (reading && searching()) scheduleReadingPoll(800);
  }
}
function scheduleReadingPoll(ms) {
  if (!reading || !searching() || readingTimer || readingCtrl) return;
  readingTimer = setTimeout(refreshNotesWhileReading, ms);
}
on('search:reading', ({ active, counted, done = 0 }) => {
  const was = reading;
  reading = active;
  if (!active) {
    lastReadingDone = -1;
    stopReadingPoll();
    if (!searching()) return;
    if (was && !counted) refreshResults();
    else if (was) look(false);
    return;
  }
  if (!searching()) return;
  if (!was) {
    lastReadingDone = done;
    look(false);
    scheduleReadingPoll(450);
  } else if (done !== lastReadingDone) {
    lastReadingDone = done;
    scheduleReadingPoll(450);
  }
});
const newName = () => fileName([...typed.replace(/\.md\s*$/i, '')].slice(0, 60).join('')), called = () => find(typed).hits.notes.find(x => x.note && nameAs(x.name) === nameAs(newName()));
/** The note of the name you typed: the one there is, or a new one. */
function toNamed() {
  const note = called();
  if (!note && (reading || (/["“”]/.test(typed) && rows[0]?.group !== 'New note'))) return false;
  const name = newName();
  if (name) open(note || { makeNew: name });
  return !!name;
}
/** A note of the name you typed, made and opened. One that is there already is opened. */
async function makeNote(name, showBeside = null, project = null) {
  let path = name + '.md';
  try { path = (await api('POST', '/api/notes/file', { title: name, content: '', ...(project && { project }) })).note.path; nowMade(path); }
  catch (e) { if (e.status !== 409) return toast('The note was not made. ' + e.message); }
  forget(); emit('notes:changed');
  if (showBeside) showBeside(path); else go(toNote(path));
}
/** Before anything is typed: where you have been, what you were in, and what you can do. */
let recent = []; // your notes among it, as they were last asked for
const noteAt = hash => {
  const m = /^#human-memory\/n\/([^?]+)/.exec(hash);
  return m && dec(m[1]);
};
const noteIt = () => {
  if (isAutoPicked()) return;
  const r = state.route;
  if (!r?.arg || (r.surface !== 'reader' && r.surface !== 'studio')) return;
  const at = r.hash.split('?')[0];
  wasIn(at);
  // Which book and chapter it is is kept beside the address: naming it later must not bring its words into the page.
  // An address may name a book, not a chapter of it: the Reader moves on to the chapter, and that is what is asked for.
  if (r.surface === 'reader' && isChapter(r.arg)) A.loadText(r.arg, { prefetch: false }).then(t => {
    const w = A.get(t.workId);
    const saved = w && store.get('place.' + w.id, null);
    const title = chapterNameAt(w, saved?.textId === t.id ? saved : { textId: t.id }, t);
    store.set('lately.book', { at, work: t.workId || t.id, title });
  }, () => {});
};
on('route', noteIt); on('address', noteIt); on('picked:touched', noteIt); // a Reader and a draft run on into the next chapter
/** What stands at an address, by its own name: a book, a chapter of yours, a note. Null for any other place. */
function thingAt(hash) {
  const path = noteAt(hash);
  if (path) { const n = recent.find(x => x.path === path); return { is: path, name: n?.title || stem(path), under: n ? n.folder : path.split('/').slice(0, -1).join('/'), hash: toNote(path), note: path, you: true, text: [] }; }
  const { surface, arg } = parse(hash);
  if (surface === 'reader') {
    const id = arg || lastText('reader'), t = A.get(id), kept = store.get('lately.book', null), was = !t && kept?.at === '#reader/' + id ? kept : null;
    const w = t ? A.get(t.workId) || t : was && A.get(was.work);
    if (!w) return null;
    const book = w.short || w.title, part = id !== w.id;
    const saved = store.get('place.' + w.id, null);
    const place = (saved?.textId === id || (!part && saved?.textId)) ? saved : (part ? { textId: id } : null);
    const chapter = part ? chapterNameAt(w, place, t || (was ? was.title : null)) : '';
    return { is: w.id, name: book, under: chapter && chapter !== w.title && chapter !== book ? chapter : '', hash: '#reader/' + id, work: w, chapter: part ? { id, title: chapter || book } : null, text: [] };
  }
  if (surface === 'studio') {
    const last = String(store.get('last.studio', '')), c = A.get(/\//.test(arg || '') ? arg : !arg || last.startsWith(arg + '/') ? last : arg + '/01'), m = c && A.get(c.manuscriptId || c.id.split('/')[0]);
    return m ? { is: m.id, name: chapterCalled(m, c), under: m.title, hash: '#studio/' + c.id, you: true, text: msParas(c.text) } : null;
  }
  return null;
}
function lately(full) {
  if (notesFirst && !full) {
    const seen = new Set(), out = [];
    for (const n of [...recent, ...newest]) {
      if (!n?.path || seen.has(n.path) || !isNote(n.path)) continue;
      seen.add(n.path);
      out.push({ is: n.path, group: 'Notes', name: n.title || stem(n.path), under: n.folder || '', hash: toNote(n.path), note: n.path, you: true, text: [] });
      if (out.length >= 12) break;
    }
    return out;
  }
  const last = latestSavedAnswer(), here = state.route && thingAt(state.route.hash), seen = new Set([here ? here.is : state.route && placeName(state.route)]);
  let out = [];
  const add = x => { if (!seen.has(x.is || x.name)) { seen.add(x.is || x.name); out.push({ ...x, group: 'Lately' }); } };
  const lastPairs = last ? spokenPairs(paras(last.text || last.saved.response)) : null;
  const lastRow = last && {
    group: 'Lately',
    name: plainLine(last.gloss || last.prompt, { maxWords: 24, maxChars: 140 }),
    under: joined(['Last answer', last.two ? last.two.map(agentName).join(', ') : agentName(last.agent)]),
    agent: last.agent || null,
    text: lastPairs.text,
    rawText: lastPairs.rawText,
    run: showLastAnswer,
  };
  if (lastRow) out.push(lastRow);
  for (let i = trail.at - 1; i >= 0; i--) {
    const e = trail.entries[i]; if (!e) continue;
    const x = thingAt(e.hash);
    if (x || full) add({ ...(x || { name: placeName(parse(e.hash)) }), back: trail.at - i, trailIndex: i });
  }
  // What you were in before this window was opened, in the order you left it.
  for (const what of store.get('lately', [])) {
    const x = what[0] === '#' ? thingAt(what) : recent.some(n => n.path === what) && thingAt(toNote(what));
    if (x) add(x);
  }
  // Three on opening, eight on the full page, always keeping the last book, the last chapter of yours, and the last answer.
  const kept = [lastRow, ...['#reader/', '#studio/'].map(at => out.find(x => x.hash?.startsWith(at)))].filter(Boolean);
  let room = Math.max(0, (full ? 8 : 3) - kept.length);
  out = out.filter(x => kept.includes(x) || room-- > 0);
  return full ? [...doable(), ...out] : out;
}

// ---------- the screen ----------
let directory = null, browse, notesFirst = false, newest = []; // on the commands page, keep the search to return to; notesFirst: Ctrl+O opens notes first
let groups = [], field, make, chips, list, listbox, see, from = null;        // its parts, and what had the focus before
let typed = '', only = 'all', terms = [], nearTerms = [], rows = [], shown = 0, chosen = 0; // what it says; it says it again when it is opened again
let asks = false; // you have typed since it was opened, or said where to look
let soon = 0; // the list is a moment behind the typing
let exact = false, exactOf = ''; // what you typed stands somewhere to the letter: a line that only has a longer word is kept for the list of its own kind
/** Brings the list up to what is typed, now: a key pressed straight after typing is about the new list. */
function upToDate() { if (!soon) return; clearTimeout(soon); soon = 0; if (!host.hidden) look(); }
const preview = (s, by = terms) => [...typed.trim()].length < 3 ? [s] : text(s, Infinity, by);
const painted = some => some.map(([t, is]) => (is ? h('mark', null, t) : t)), text = (s, most, by = terms) => painted(marked(s, by, most));
/** Does `what` with the words that were looked for in x: those you typed, or, where it only nearly says them, those it was found by. */
function foundBy(x, what) {
  if (!x?.near) return what(); const was = [terms, sought]; terms = nearTerms; sought = telling(was[0]).map(t => t.s).join(' ');
  try { return what(); } finally { [terms, sought] = was; }
}
/** A passage on its one line, from a little before what was found, or from at most `ahead` letters before it. */
const inLine = (s, ahead) => { s = unbroken(s); const some = marked(s, terms, 150, ahead); return [some.length && !s.startsWith(some.map(p => p[0]).join('')) ? '…' : '', ...painted(some)]; };
let high = 0, wide = 0; // the list, when all its lines were last cut
/** Ends overflowing snippet lines on a whole word with an ellipsis without interleaving per-row layout reflows. */
function trimTails(elements) {
  if (!elements.length) return;
  const cutAt = (raw, idx) => { const part = raw.slice(0, idx).replace(/[,;:\s]+$/, ''); return part ? part + '…' : '…'; };
  // Pass 0: single read pass across all candidate lines to find the overflowing ones.
  let active = [];
  for (const el of elements) {
    const cw = el.clientWidth;
    if (el.scrollWidth > cw + 1) active.push({ el, cw, firstMark: el.querySelector('mark'), trimmed: false, phase: 'outer', node: null, raw: '', cuts: null, lo: 0, hi: -1, mid: 0, best: -1, needEll: false });
  }
  const finishEll = [];
  // Parallel batched rounds: every round writes all candidates first, then reads scrollWidth once across all.
  while (active.length) {
    const needsRead = [];
    for (const s of active) {
      if (s.phase === 'check-outer') {
        needsRead.push(s);
      } else if (s.phase === 'outer') {
        const node = s.el.lastChild;
        if (!node || node === s.firstMark) { s.phase = 'done'; if (s.trimmed) finishEll.push(s); continue; }
        if (node.nodeType === 3) {
          const raw = node.data.replace(/…$/, '');
          const cuts = [];
          for (const m of raw.matchAll(/\s+(?=\S)/g)) cuts.push(m.index);
          if (cuts.length) {
            s.node = node; s.raw = raw; s.cuts = cuts; s.lo = 0; s.hi = cuts.length - 1; s.best = -1;
            s.mid = (s.lo + s.hi) >> 1;
            node.data = cutAt(raw, cuts[s.mid]);
            s.phase = 'bsearch';
            needsRead.push(s);
          } else if (s.firstMark && node.previousSibling) {
            node.remove(); s.trimmed = true;
            needsRead.push(s);
          } else {
            node.data = raw;
            s.phase = 'done';
          }
        } else if (s.firstMark && (s.firstMark.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          node.remove(); s.trimmed = true;
          needsRead.push(s);
        } else {
          s.phase = 'done';
          if (s.trimmed) finishEll.push(s);
        }
      } else if (s.phase === 'bsearch') {
        s.mid = (s.lo + s.hi) >> 1;
        s.node.data = cutAt(s.raw, s.cuts[s.mid]);
        needsRead.push(s);
      }
    }
    if (!needsRead.length) break;
    // Single batched read pass for this round.
    const fits = needsRead.map(s => s.el.scrollWidth <= s.cw + 1);
    const next = [];
    for (let i = 0; i < needsRead.length; i++) {
      const s = needsRead[i], ok = fits[i];
      if (s.phase === 'outer' || s.phase === 'check-outer') {
        if (ok) { s.phase = 'done'; if (s.trimmed) finishEll.push(s); }
        else { s.phase = 'outer'; next.push(s); }
      } else if (s.phase === 'bsearch') {
        if (ok) { s.best = s.mid; s.lo = s.mid + 1; }
        else s.hi = s.mid - 1;
        if (s.lo <= s.hi) {
          next.push(s);
        } else if (s.best >= 0) {
          s.node.data = cutAt(s.raw, s.cuts[s.best]);
          s.phase = 'done';
        } else if (s.firstMark && s.node.previousSibling) {
          s.node.remove(); s.trimmed = true; s.node = null; s.phase = 'check-outer';
          next.push(s);
        } else {
          s.node.data = s.raw;
          s.phase = 'done';
        }
      }
    }
    active = next;
  }
  // Rare case: trailing elements after firstMark were removed and an ellipsis node must be appended.
  const ellPending = [];
  for (const s of finishEll) {
    if (s.el.lastChild && !String(s.el.lastChild.textContent || '').endsWith('…')) {
      const ell = document.createTextNode('…');
      s.el.append(ell);
      ellPending.push({ el: s.el, cw: s.cw, firstMark: s.firstMark, ell });
    }
  }
  for (const item of ellPending) {
    const { el, cw, firstMark, ell } = item;
    while (el.scrollWidth > cw + 1 && ell.previousSibling && ell.previousSibling !== firstMark) {
      const prev = ell.previousSibling;
      if (prev.nodeType === 3) {
        const raw = prev.data.replace(/…$/, '');
        const cuts = [...raw.matchAll(/\s+(?=\S)/g)].map(m => m.index);
        let best = -1;
        for (let i = cuts.length - 1; i >= 0; i--) {
          prev.data = raw.slice(0, cuts[i]).replace(/[,;:\s]+$/, '');
          if (el.scrollWidth <= cw + 1) { best = i; break; }
        }
        if (best >= 0) break;
      }
      prev.remove();
    }
    if (ell.previousSibling?.nodeType === 3) ell.previousSibling.data = ell.previousSibling.data.replace(/[,;:\s]+$/, '');
  }
}
/** What was found is in view, however short the line is and however wide its letters: where it would stand past the soft end, the line begins closer to it. */
function cutLines(lines) {
  const all = [...lines];
  const soft = 32 * (uiScale || 1);
  for (let again = 0; again < 3 && lines.length; again++) {
    const past = [];
    for (const el of lines) {
      const at = el.querySelector('mark'); if (!at || (el.dir === 'rtl' && el.scrollWidth <= el.clientWidth + 2)) continue; // one that runs from the right stands at the left while all of it has room
      const line = el.getBoundingClientRect(), r = at.getBoundingClientRect(), rtl = el.dir === 'rtl', before = rtl ? line.right - r.right : r.left - line.left, room = line.width - soft;
      if (before <= 0 || before + Math.min(r.width, room / 2) <= room) continue;
      const read = document.createRange(); read.setStart(el, 0); read.setEndBefore(at);
      const after = Math.min(Math.max(el.scrollWidth - before, r.width), room * .57); // what comes from there on has its part of the line, and no more than it needs
      past.push([el, Math.max(2, Math.floor(read.toString().length * (room - after) / before * (again < 2 ? .95 : .5)))]);
    }
    for (const [el, ahead] of past) el.replaceChildren(...foundBy(rowOf(el), () => inLine(lineOf(el), ahead)));
    lines = past.map(p => p[0]);
  }
  trimTails(all);
  const allLines = [...list.querySelectorAll('.fi-line')];
  const overflows = allLines.map(e => e.scrollWidth > e.clientWidth + 2);
  for (let i = 0; i < allLines.length; i++) allLines[i].classList.toggle('long', overflows[i]); // its end fades only when it still overflows
}
/** What a row is, wherever it stands among the others. */
const idOf = x => [x.group, x.hash, x.is, x.name].filter(Boolean).join(' ');
const rowOf = el => rows[el.closest('.fi-hit').dataset.i], lineOf = el => rowOf(el)?.line || '';

/** Complete names first, then beginnings. Among beginnings prefer a place
 * you just visited or a note named in your draft. Keep passages below them. */
function prioritize(found, some) {
  const name = nameAs(found.instead || typed), best = new Map();
  if (!name) return best;
  const recent = store.get('lately', []), book = store.get('lately.book', null);
  function score(x) {
    // Leave page controls, later pages and the attachment list in their original order.
    if (x.expand || x.offset || (x.group === 'notes' && x.rank === 3)) return 3;
    if (x.near || x.line || !x.name) return 2;
    const names = [x.name, x.short, x.chapter?.title].filter(Boolean).map(nameAs);
    if (names.includes(name)) return x.group === 'books' || x.group === 'folders' || x.project ? -5 : -4;
    // Within one kind, the full word still precedes a longer word that starts with it.
    if (only === x.group && x.rank < 1) return -1.5;
    if (!names.some(s => s.startsWith(name))) return x.rank ?? 1;
    if (x.group === 'do') return 0;
    const at = recent.indexOf(x.note || (x.group === 'books' && book && book.work === x.work?.id ? book.at : x.hash));
    if (at >= 0) return -3 + at / (recent.length + 1);
    if (x.note && draft) {
      const title = names[0];
      if (!mentioned.has(title)) mentioned.set(title, draft.includes(title));
      if (mentioned.get(title)) return -2;
    }
    return -1;
  }
  for (const [id] of some) {
    if (id === 'words') continue;
    const all = found.hits[id], ranks = new Map(all.map(x => [x, score(x)]));
    all.sort((a, b) => (notesFirst && id === 'notes' ? !!(b.note || b.besidePath) - !!(a.note || a.besidePath) : 0) || ranks.get(a) - ranks.get(b));
    best.set(id, ranks.get(all[0]));
  }
  some.sort(([a], [b]) => (notesFirst ? (b === 'notes') - (a === 'notes') : 0) || (best.get(a) ?? 2) - (best.get(b) ?? 2));
  return best;
}

// When a page has stood beside the list for a moment, or you moved to it
// yourself, new matches may fill in below it. Keep the rows up to it in order.
let selection = null;
function fixed() {
  return typed && selection && selection.typed === typed && selection.only === only &&
    (selection.moved || (!wanted && see.firstChild && performance.now() - selection.at >= 120));
}
function keepPlace(found, some) {
  const order = new Map(), positions = new Map();
  for (const [i, x] of rows.slice(0, chosen + 1).entries()) {
    if (!order.has(x.group)) order.set(x.group, order.size);
    positions.set(idOf(x), i);
  }
  some.sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
  for (const id of order.keys()) {
    const all = found.hits[id];
    if (!all) continue;
    all.sort((a, b) => (positions.get(idOf(a)) ?? Infinity) - (positions.get(idOf(b)) ?? Infinity));
  }
  return positions;
}

/** Shorten the deepest groups first. Keep their headings even when only the name and count will fit. */
function fitList(fixedThrough) {
  if (matchMedia('(max-width: 47.4375em) and (min-height: 40em)').matches) return; // the list and preview are stacked
  let excess = list.scrollHeight - list.clientHeight;
  if (excess <= 0) return;
  const seen = new Map(), current = rows[chosen];
  const entries = [...list.querySelectorAll('.fi-hit')].map((el, i) => {
    const x = rows[i], n = (seen.get(x.group) || 0) + 1;
    seen.set(x.group, n);
    return { el, x, n, i, height: el.getBoundingClientRect().height };
  });
  for (const item of [...entries].reverse().sort((a, b) => b.n - a.n)) {
    if (excess <= 0) {
      excess = list.scrollHeight - list.clientHeight;
      if (excess <= 0) break;
    }
    if (item.i <= fixedThrough || item.x === current || item.x.expand) continue;
    excess -= item.height; item.el.remove();
  }
  rows = entries.filter(e => e.el.parentNode).map(({ el, x }, i) => {
    el.dataset.i = i; el.id = 'hit-' + i; return x;
  });
  shown = rows.length; chosen = Math.max(0, rows.indexOf(current));
  syncListbox();
  field.setAttribute('aria-activedescendant', 'hit-' + chosen);
}

function syncListbox() {
  if (!listbox || !list) return;
  const ids = [...list.querySelectorAll('.fi-hit[role="option"]')].map(el => el.id).filter(Boolean);
  if (ids.length) listbox.setAttribute('aria-owns', ids.join(' '));
  else listbox.removeAttribute('aria-owns');
  listbox.setAttribute('aria-label', list.getAttribute('aria-label') || 'Found');
  listbox.setAttribute('aria-busy', list.getAttribute('aria-busy') || 'false');
}

// Groups with all the words precede those with only some. Passages follow the other groups.
function syncChips(instead = null) {
  chips.replaceChildren(...[
    reading ? h('p', { class: 'fi-reading', role: 'status' }, 'Still reading your notes') : null,
    instead ? h('p', { class: 'fi-instead' }, h('span', runs(instead), instead),
      h('button', { type: 'button', class: 'word', onclick: () => { asTyped.add(typed); asked.delete(typed); chosen = 0; look(); field.focus(); } }, '“', h('bdi', null, typed), '” as typed')) : null,
  ].filter(Boolean));
}
function look(afresh = true) {
  if (!titles && (termsOf(typed).length || openTaskQuery(typed)) && stood?.words !== typed && !asked.get(typed)) {
    warmTitles();
    const got = askFor(typed);
    // Show ready book passages at once even while note names and note bodies are still reading in.
    if (got.notes.total == null && !got.words?.some(x => x.chapter)) {
      syncChips();
      list.setAttribute('aria-busy', 'true');
      rows = []; shown = 0; list.replaceChildren(); syncListbox(); mark(false);
      return;
    }
  }
  if (afresh) selection = null;
  const locked = fixed(), at = afresh ? null : inSightOf(list, '.fi-hit'), was = !afresh && (chosen || locked) ? rows[chosen] : null;
  const found = find(typed), sure = ([id]) => id !== 'words' && found.hits[id].some(x => !x.near), row = found.hits.words[0]?.inARow, some = GROUPS.filter(([id]) => found.hits[id].length && (!row || id === 'words' || sure([id]))).sort((a, b) => (a[0] === 'words') - (b[0] === 'words') || sure(b) - sure(a)); terms = found.terms; nearTerms = found.nearTerms; sought = found.instead || typed;
  const activeQuery = terms.length > 0 || !!found.openTask;
  const ranks = prioritize(found, some), heldRows = locked ? keepPlace(found, some) : null;
  const lastTitle = notesFirst ? -1 : some.findLastIndex(([id]) => ranks.get(id) < 0);
  if (found.exact || asked.get(typed) !== null || terms.at(-1)?.s !== exactOf) exact = found.exact; exactOf = terms.at(-1)?.s; // while the books are asked again for the same last word it is as it was
  if (only !== 'all' && !found.hits[only].length && asked.get(typed) !== null) only = 'all';
  syncChips(found.instead);
  const marks = new Set(found.hits.marked.map(x => x.block).filter(Boolean)); // all marked blocks stay out of In books in the combined view
  const unmarkedWords = marks.size ? found.hits.words.filter(x => !marks.has(x.block)) : found.hits.words;
  const dedupedWordsCount = marks.size ? Math.max(unmarkedWords.length, found.wordsTotal - (found.hits.words.length - unmarkedWords.length)) : found.wordsTotal;
  groups = some.map(([id, name]) => ({
    id,
    name,
    count: id === 'words' && only === 'all' && dedupedWordsCount > 0 ? dedupedWordsCount.toLocaleString() : found.count(id),
  }));
  const passages = new Map();
  for (const p of found.hits.words) if (p.chapter && !p.less && !passages.has(p.work)) passages.set(p.work, p);
  for (const m of found.hits.marked) if (m.work && m.chapter && !m.less && !passages.has(m.work)) passages.set(m.work, m);
  for (const x of found.hits.books) if (x.work) x.passage = sampleOf(x.work, passages.get(x.work));
  rows = !activeQuery ? lately(!!directory) : only !== 'all' ? found.hits[only] : some.flatMap(([id, , few], group) => {
    const limit = notesFirst && id === 'notes' ? 10 : Math.min(few, some.length === 1 ? 10 : 4);
    const all = id === 'words' ? unmarkedWords : found.hits[id];
    const keep = x => heldRows?.has(idOf(x));
    const before = locked && id !== was?.group && all.some(keep);
    const first = all.filter(x => keep(x) || (!before && (!exact || !x.longer) && (group >= lastTitle || !x.line)))
      .slice(0, Math.max(limit, locked ? all.filter(keep).length : 0));
    if (!before && id === 'notes' && all.at(-1)?.expand && !first.includes(all.at(-1))) first.push(all.at(-1));
    return first;
  });
  if (was) { const i = rows.findIndex(x => x.group === was.group && x.hash === was.hash && x.is === was.is && (x.name === was.name || (x.note && x.hash))); if (i >= 0) chosen = i; } // the one you had moved to, though more came before it
  const batch = asked.get(typed) === null ? 18 : 60;
  const drawn = afresh ? batch : Math.max(batch, shown, 12 + rows.findIndex(x => idOf(x) === at.seen[0]?.[0])); // as many as you had come past, so that the list stays where it is
  const none = activeQuery && !rows.length && asked.get(typed) !== null && (!reading || found.why);
  // A name a file can have: no second .md, and no longer than a disk allows in any script.
  const name = none && terms.length && !found.openTask && !found.why ? newName() : '';
  if (name) rows = [{ group: 'New note', name, under: '', makeNew: name }]; // Enter makes it
  host.classList.toggle('fi-start', !activeQuery && !directory);
  list.parentNode.classList.toggle('alone', !!directory);
  list.classList.toggle('fi-short', activeQuery && only === 'all' && !none);
  list.classList.toggle('fi-many', only === 'all' && groups.length >= 8);
  list.setAttribute('aria-label', directory ? 'Commands and recent pages' : activeQuery ? 'Found' : 'Lately');
  chosen = Math.max(0, Math.min(chosen, rows.length - 1)); shown = 0;
  make.textContent = newName();
  make.hidden = reading || !terms.length || !!found.openTask || !!name || asked.get(typed) === null || /["“”]/.test(typed) || !newName() || found.hits.notes.some(x => x.note && nameAs(x.name) === nameAs(make.textContent)); // among what was found, but no note is called so
  // What more comes in stands around the hit you are on: drawn again, a screen reader would say it again.
  const active = list.contains(document.activeElement) && document.activeElement.dataset.kind;
  const held = list.querySelector('[aria-selected=true]');
  if (held) [...list.children].forEach(x => x !== held && x.remove()); else list.replaceChildren();
  list.setAttribute('aria-busy', String(asked.get(typed) === null));
  if (none) list.append(h('p', { class: 'fi-none' }, found.why || 'Nothing found'));
  more(drawn, false); if (held) keep(held);
  if (list.classList.contains('fi-short')) fitList(locked ? chosen : 0);
  syncListbox();
  wide = list.clientWidth; high = list.clientHeight;
  putBack(list, at, '.fi-hit');
  mark(afresh);
  if (active) (list.querySelector('[data-kind="' + active + '"]') || field).focus({ preventScroll: true });
}
/** held stands before the new rows: it takes the place of the one that is the same, or goes. */
function keep(held) {
  const same = list.querySelector(`.fi-hit:not([aria-selected=true])[data-i="${chosen}"]`);
  if (!same || same.id !== held.id || same.textContent !== held.textContent || same.className !== held.className || same.dataset.agent !== held.dataset.agent) { held.remove(); return; }
  while (held.nextSibling !== same) list.insertBefore(held.nextSibling, held);
  held.replaceChildren(...same.childNodes); // the letters marked in it are those you have typed now
  same.remove();
}
const groupName = x => (GROUPS.find(g => g[0] === x.group) || [0, x.group])[1];
function narrow(id, arrow = false) {
  only = id; asks = true; chosen = 0; wanted = null; look();
  (arrow && list.querySelector('.fi-group[data-kind="' + id + '"]') || field).focus();
}
function heading({ id, name, count }) {
  const button = h('button', { type: 'button', class: 'fi-group', 'data-kind': id, 'data-count': count, 'aria-label': name + ' ' + count, 'aria-pressed': String(id === only), onclick: () => narrow(id === only ? 'all' : id) }, name);
  return id !== only ? button : h('div', { class: 'fi-back' }, button, h('button', { type: 'button', class: 'word', onclick: () => narrow('all') }, 'Everything'));
}

/** As in the reader, retain the poet's indent as well as hanging a line that wraps. */
function passageText(s, block, by = terms) {
  const paint = line => by.length ? preview(line, by) : line;
  if (block?.kind !== 'verse') return paint(s);
  const from = s === block.text ? 0 : Math.max(0, block.text.indexOf(s.replace(/^…\s*|\s*…$/g, '')));
  const start = block.text.slice(0, from).split('\n').length - 1;
  return s.split('\n').map((line, i) => {
    const indent = block.lines?.[start + i]?.indent ?? Math.min(6, /^[ \u00A0\t]*/.exec(line)[0].length / 2);
    return h('span', { class: 'fi-verse', style: { marginInlineStart: indent + 'em' } }, paint(line));
  });
}
/** Where you stopped, with the same band as a search result, before there are words to find. */
function resume(x, read) {
  const saved = store.get('place.' + x.is, null);
  let words, fraction;
  if (x.work) {
    const block = read?.find(b => b.id === saved?.block && b.text?.trim()) || read?.find(b => b.text?.length > 50) || read?.find(b => b.text?.trim());
    if (block?.text) words = passageText(block.text, block);
    fraction = saved?.book ?? x.work.progress;
  } else {
    const c = A.get(x.hash.slice(8)), ms = A.get(x.is), raw = String(c?.rawText ?? x.text.join('\n\n'));
    const at = saved?.kind === 'chapter' && saved.n === c?.n ? saved.at - String(c.n).length - 4 - (c.title || '').length : 0;
    const end = at > 0 ? /\r?\n\r?\n/g.exec(raw.slice(at))?.index + at : -1;
    words = asSpoken(msParas(end > 0 ? raw.slice(0, end) : raw).at(-1) || '');
    if (ms?.chapters.length) fraction = (ms.chapters.indexOf(c) + (at > 0 && raw.length ? at / raw.length : 1)) / ms.chapters.length;
  }
  const line = h('div', { class: 'fi-strand' }), band = h('div', { class: 'fi-resume', 'aria-hidden': 'true' }, line);
  queueMicrotask(() => inHand(m => {
    if (!band.isConnected) return;
    const f = Math.min(1, Math.max(0, fraction || 0));
    const w = line.clientWidth || 400;
    const scale = parseFloat(getComputedStyle(line).getPropertyValue('--ax-scale')) || 1;
    const inset = Math.min(0.14, (44 * scale) / w); // keeps the whole swell and mark inside the strand at 0 and 1
    const pos = inset + f * (1 - 2 * inset);
    m.handLine(line, x.name, { at: [pos, pos, pos], size: 3 });
    const mark = h('i', { class: 'whole-at', style: { left: pos * 100 + '%' } });
    band.append(mark); m.handMark(mark, 44);
  }));
  return [band, h('p', { class: 'fi-text' + (x.you ? ' mk-you' : '') }, words)];
}
/** In a book found by name, give the saved paragraph precedence over the first matching one. */
function sampleOf(w, match) {
  const p = store.get('place.' + w.id, null);
  if (!p?.textId || !p.block) return match;
  return { chapter: { id: p.textId }, block: p.block, hash: '#reader/' + p.textId + '?at=' + p.block, saved: true, match, work: w };
}
function sample(p) {
  const t = A.get(p.chapter.id), block = t?.blocks?.find(b => b.id === p.block);
  if (!block?.text && p.match) return sample(p.match);
  if (!block?.text && p.saved) {
    const fall = t || (p.work && firstChapter(A.get(p.work.id) || p.work));
    const first = fall?.blocks?.find(b => b.text?.length > 50) || fall?.blocks?.find(b => b.text?.trim());
    if (first) return h('p', { class: 'fi-text' }, passageText(first.text, first));
  }
  if (!block?.text && !p.line) return null;
  const w = (t?.workId ? A.get(t.workId) : null) || p.work || null;
  const chName = chapterNameAt(w, { textId: p.chapter.id, block: p.block }, t);
  return h('button', { type: 'button', class: 'fi-sample', onclick: () => open(p) },
    h('span', { class: 'fi-over' }, p.saved ? joined(['Where you stopped', chName]) : p.chapter.title),
    h('span', { class: 'fi-text' }, passageText(block?.text || p.line, block)));
}
/** Draws the next rows, as far as they are wanted. */
function more(upTo = shown + 60, loadMore = true) {
  const first = shown;
  for (; shown < Math.min(rows.length, upTo); shown++) {
    const x = rows[shown], i = shown, before = rows[i - 1];
    if (!before || groupName(before) !== groupName(x)) {
      const group = (terms.length || openTaskQuery(typed)) && groups.find(g => g.id === x.group);
      if (group) list.append(heading(group));
      else list.append(h('p', { class: 'fi-group', role: 'presentation' }, groupName(x)));
    }
    const title = x.line ? h('span', { class: 'fi-line' + (x.you ? ' mk-you' : ''), ...runs(x.line) }, foundBy(x, () => inLine(x.line))) : h('span', { class: 'fi-name', lang: languageOf(x.name) }, x.group === 'New note' ? x.name : text(x.name, Infinity, (x.near ? nearTerms : terms).map(t => ({ ...t, whole: false }))));
    list.append(h('div', { class: 'fi-hit' + (x.group === 'New note' ? ' new' : ''), role: 'option', id: 'hit-' + i, 'data-i': i, 'data-id': idOf(x), 'data-agent': x.agent || null, 'aria-selected': 'false', 'aria-description': groupName(x) },
      x.work ? h('i', { class: 'fi-cloth', style: { background: x.work.spineColor || null } }) : null,
      h('span', { class: 'fi-what' }, title, x.under || x.line && x.name ? h('span', { class: 'fi-under' }, x.line ? joined([x.name, x.under]) : text(x.under)) : null),
      x.key ? h('kbd', null, keyLabel(x.key)) : null));
  }
  if (!first && only === 'all') for (const g of groups) if (!rows.some(x => x.group === g.id)) list.append(heading(g));
  if (!make.hidden && make !== list.lastChild) list.append(make);
  syncListbox();
  cutLines([...list.querySelectorAll('.fi-line')].filter(el => el.closest('.fi-hit').dataset.i >= first));
  warmVisiblePages(rows.slice(first, shown));
  if (loadMore && rows.length && shown > rows.length - 40 && rows.at(-1).group === 'words' && only === 'words') further();
}
const deferringEnter = () =>
  asked.get(typed) === null &&
  stood?.words !== typed &&
  termsOf(typed).length > 0 && // not terms: while the names are still being read they are those of the list before
  !chosen &&
  !aside &&
  !selection?.moved &&
  (!rows.length || rows[0].longer || rows[0].group === 'words' || (notesFirst && rows[0].group !== 'notes'));

function mark(into = true, moved = false) {
  const waiting = !moved && deferringEnter();
  const id = !waiting && rows[chosen] && idOf(rows[chosen]);
  if (!id) selection = null;
  else if (selection?.id !== id || selection.typed !== typed || selection.only !== only) selection = { id, typed, only, at: performance.now(), moved };
  else if (moved) selection.moved = true;
  if (chosen >= shown) more(chosen + 30, true);
  else if (chosen >= Math.max(0, rows.length - 40) && rows.length && rows.at(-1).group === 'words' && only === 'words') further();
  const was = list.querySelector('[aria-selected=true]'), now = waiting ? null : list.querySelector(`[data-i="${chosen}"]`);
  if (was && was !== now) was.setAttribute('aria-selected', 'false');
  if (now) { if (now !== was) { now.setAttribute('aria-selected', 'true'); field.setAttribute('aria-activedescendant', now.id); } if (into) (chosen ? now : list.firstChild).scrollIntoView({ block: 'nearest' }); } else field.removeAttribute('aria-activedescendant');
  // While Enter would still wait for notes or an exact word, leave no row lit and no preview open.
  underline(now); aside = null; show(directory || waiting ? null : rows[chosen]);
}
let underlineRaf = 0;
/** The chosen row has a line under it in the hand of the theme, thick under what was found. */
function underline(row, afresh = false) {
  if (underlineRaf) { cancelAnimationFrame(underlineRaf); underlineRaf = 0; }
  for (const old of list.querySelectorAll('.fi-hand')) if (afresh || old.parentNode !== row) old.remove();
  if (!row || row.lastChild?.matches?.('.fi-hand')) return;
  const el = h('i', { class: 'fi-hand', 'aria-hidden': 'true' }), marks = [...row.querySelectorAll('.fi-line mark, .fi-name mark')];
  row.append(el);
  underlineRaf = requestAnimationFrame(() => {
    underlineRaf = 0;
    if (!el.isConnected) return;
    inHand(m => el.isConnected && m.handLine(el, row.id, { under: marks, size: 1.25 }));
  });
}
/** The chapter a book begins with, past the title page and the thanks. */
function firstChapter(book) {
  const texts = A.isWorkTextsLoaded(book.id) ? (book.anchorTexts || []).map(id => A.get(id)).filter(Boolean) : [];
  return texts.find(t => /^\W*(chapter|book|canto|part|letter)?\s*(1|i|one|the first)\b/i.test([t.label, t.title].join(' '))) || texts.find(t => t.words > 800) || texts[0];
}
/** The same of what you write yourself: its first long paragraph, or its first words. */
function firstWords(piece) {
  for (const c of piece.chapters) { const all = msParas(c.text).map(asSpoken).filter(p => /[\p{L}\p{N}]/u.test(p)); if (all.length) return all.find(p => p.length > 160) || all[0]; }
  return '';
}
/** Fetches what `show` needs of a chapter, or of the chapter a book begins with. Fails when there is none, so that it is not asked for twice. */
async function bring(x) {
  if (x.chapter) {
    try { return await A.loadText(x.chapter.id, { prefetch: false }); }
    catch (e) { if (!x.work) throw e; }
  }
  await openBook(x.work.id); const t = firstChapter(A.get(x.work.id) || x.work);
  if (!t || hasWords(t.id)) throw new Error('nothing more'); await A.loadText(t.id, { prefetch: false });
}
/** A mark: what you wrote beside it, and the words where they stand, painted as on their page. Until the chapter
    is here, or if its paragraph has them no more, the words alone. */
function asKept(a, read) {
  const at = read ? read.findIndex(b => b.id === a.target) : -1, here = at < 0 ? '' : read[at].text;
  const from = !a.quote ? -1 : here.slice(a.start, a.end) === a.quote ? a.start : here.indexOf(a.quote), to = from + (a.quote || '').length;
  const p = (...of) => h('p', { class: 'fi-text' }, ...of), paint = (...of) => h('mark', { class: 'hl k-' + a.kind }, ...of), begin = startFor(here, from, 300);
  const words = from < 0 ? paras(a.quote).map(q => p(paint(preview(q)))) : [p(begin ? '…\u00A0' : null, preview(here.slice(begin, from)), paint(preview(a.quote)), preview(here.slice(to))), ...read.slice(at + 1, at + 8).map(b => p(preview(b.text)))];
  return [...paras(a.note).map(n => { const clean = asSpoken(n); return clean ? h('p', { class: 'fi-text mk-you fi-beside' }, terms.length ? preview(clean) : h('span', { html: inlineMarkdownHtml(n, { ellipsis: false }) })) : null; }).filter(Boolean), ...words];
}
/** Where a paragraph begins to be shown, for the words at `at` to stand near: with a sentence at most `before` letters ahead of them, or at its beginning when they are not far down in it. */
function startFor(s, at, before) {
  if (at <= before * 1.5) return 0;
  const from = at - before, ahead = s.slice(from, at), next = /[.!?…]["”’»)\]]*\s+/.exec(ahead) || /\s+/.exec(ahead);
  return next ? from + next.index + next[0].length : from - (/[\uDC00-\uDFFF]/.test(s[from]) ? 1 : 0);
}
const FULL = /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF01-\uFF60]/g; // letters twice as wide as others: half as many take the same room
/** A paragraph as it is shown: from a sentence at most `before` letters ahead of your words where they stand further down in it, and about `most` letters of it. */
function excerpt(s, before, most = Infinity) {
  s = unbroken(s); const at = bestIn(fold(s), terms)?.[0] ?? s.length;
  if ((s.slice(Math.max(0, at - 20), at + 20).match(FULL) || []).length > 12) { before /= 2; most /= 2; }
  const from = at < s.length ? startFor(s, at, before) : 0; let to = s.length;
  if (to - from > most * 1.3) { const end = s.slice(from, from + most).search(/\s\S*$/); to = from + (end > (at < s.length ? at - from : 0) ? end : most); if (/[\uDC00-\uDFFF]/.test(s[to])) to++; } // where no space follows your words, as in Japanese, it ends anywhere
  return (from ? '…\u00A0' : '') + s.slice(from, to) + (to < s.length ? '\u00A0…' : '');
}
/* The other places in the chapter that say it, in their order, and after them those that only have the beginning of a longer word. Each opens there. */
const foldedOf = new WeakMap(), inFold = b => foldedOf.get(b) ?? (foldedOf.set(b, foldAll(b.text)), foldedOf.get(b));
const FEW = 40; // as many are drawn at once, and more when you come near the last
function places(read, chapter) {
  const here = grownIn(read.map(inFold).join('\n'), terms), said = by => { const all = read.filter(b => holds(inFold(b), by)), tell = telling(by); return all.length ? all : read.filter(b => tell.some(t => seek(inFold(b), t) >= 0)); };
  const sure = new Set(said(here));
  return [...sure, ...said(terms).filter(b => !sure.has(b) && !outgrown(inFold(b), terms))].map(b => ({ b, hash: `#reader/${chapter.id}?at=${b.id}` }));
}
function listOf(some) {
  const el = h('div', { class: 'fi-places' });
  el.more = () => { const n = el.children.length; el.append(...some.slice(n, n + FEW).map((x, i) => h('button', { type: 'button', class: 'fi-place', tabindex: n + i ? '-1' : null, onclick: () => open(x) }, h('span', { ...runs(x.b.text) }, preview(excerpt(x.b.text, 80, 180)))))); };
  el.more(); return el;
}
/* The whole of a book or a piece of yours, as one line above the passage. What was asked for the last ones is kept while the archive stays as it is. */
let whole = null; const inHand = then => (whole ? then(whole) : import('./whole.js').then(m => then(whole = m)).catch(e => console.error(e))); // its script comes when Search is first opened
const whereOf = new Map(); let line = null, lineSoon = 0, sought = ''; // sought: the words that were looked for, yours or those a letter from them. line: { key, it }: the one that is drawn
/** Where in a piece of yours the words stand, as the server says it of a book. */
function inPiece(m) {
  const parts = m.chapters.map(c => ({ c, text: foldAll(c.text) })), whole = parts.reduce((n, p) => n + p.text.length + 1, 0), tell = telling(terms), at = [], loose = [], chapters = []; let before = 0;
  parts.forEach(({ c, text }, i) => {
    chapters.push([before / whole, c.id, chapterCalled(m, c)]); let past = 0;
    msParas(c.text).forEach((p, k) => {
      const folded = foldAll(p), from = Math.max(past, text.indexOf(folded, past)), all = holds(folded, terms), some = all || tell.some(t => seek(folded, t) >= 0); past = from + folded.length;
      if (!some) return; let n = Infinity; for (const t of all ? terms : []) { let times = 0; for (let x = seek(folded, t); x >= 0; x = seek(folded, t, x + t.s.length)) times++; n = Math.min(n, times); }
      (all ? at : loose).push([(before + from + Math.max(0, Math.min(...tell.map(t => seek(folded, t)).filter(y => y >= 0)))) / whole, String(k), i, all ? n : 1]);
    }); before += text.length + 1;
  });
  return { at: at.length ? at : loose, chapters };
}
/** The book or the piece that x is, or stands in, and where in it: what is above the passage. */
function wholeOf(x) {
  if (!terms.length || x.less) return null; // nothing in it says all of them
  const c = x.group === 'yours' && A.get(x.hash.slice(8)), piece = x.piece || (c && A.get(c.manuscriptId || c.id.split('/')[0]));
  if (piece?.chapters) return { of: piece, piece: true, here: c && { chapter: c.id, block: x.from == null ? null : String(x.from) } };
  return x.work && !x.work.offered ? { of: x.work, here: x.chapter ? { chapter: x.chapter.id, block: x.block || null } : null } : null;
}
function lineOver(x) {
  const w = wholeOf(x); if (!w) return null;
  const key = w.of.id + ' ' + sought; if (line?.key === key && line.it.el.isConnected) { line.it.at(w.here); return line.it.el.parentNode; }
  const room = h('div', { class: 'fi-whole' }), known = w.piece ? inPiece(w.of) : whereOf.get(key), by = sought;
  const put = got => {
    if (!got.at.length) { room.hidden = true; return; }
    if (!whole) { inHand(() => { if (room.isConnected && sought === by) put(got); }); return; }
    if (line?.key === key) line.it.at(w.here); else {
      line?.it?.stop?.();
      const chapters = got.chapters.map(([f, id, title]) => ({ f, id, title }));
      line = { key, it: whole.wholeLine({ name: w.of.short || w.of.title, words: sought.trim(), chapters, here: w.here, hits: got.at.map(([f, block, i, n]) => ({ f, block, n, chapter: chapters[i].id })), go: hit => toPlace(w, chapters.find(c => c.id === hit.chapter), hit) }) };
    }
    room.append(line.it.el);
  };
  if (known) put(known); else {
    clearTimeout(lineSoon); // not for every book you only pass on your way
    lineSoon = setTimeout(() => api('GET', `/api/search/places?work=${encodeURIComponent(w.of.id)}&q=${encodeURIComponent(by)}`).then(got => { whereOf.set(key, got); if (whereOf.size > 60) whereOf.delete(whereOf.keys().next().value); if (room.isConnected && sought === by) put(got); }, () => { room.hidden = true; }), 60);
  }
  return room;
}
/** Another place in the same book, chosen on the line: it is shown, and Open and Enter go there. The list goes to its chapter, if it names it. */
function toPlace(w, chapter, hit) {
  const x = w.piece ? { group: 'yours', name: chapter.title, under: w.of.title, hash: '#studio/' + chapter.id, you: true, text: msParas(A.get(chapter.id)?.text), from: Number(hit.block) }
    : { group: 'words', line: '', under: joined([w.of.short || w.of.title, chapter.title]), hash: `#reader/${chapter.id}?at=${hit.block}`, work: w.of, chapter: { id: chapter.id, title: chapter.title || w.of.title }, block: hit.block };
  const i = rows.findIndex(r => !r.more && (w.piece ? r.hash === x.hash : r.group === 'words' && r.chapter?.id === chapter.id)); if (i >= 0 && i !== chosen) { chosen = i; mark(); }
  aside = x; show(x);
}
let aside = null; // the place you went to on the line, while the list still says another
let standing = null; // { x, typed, at }: what is shown, what was typed then, and how far down it was put
/** Brings the first of your words into view in what stands beside the list, when they are further down than it shows. What was found by its name has it at the top. Where you have moved in it yourself, it stays. */
function inSight() {
  const by = telling(terms), says = m => { const s = foldAll(m.textContent); return by.some(t => seek(s, t) >= 0); };
  const word = !['books', 'chapters'].includes(standing.x.group) && ([...see.querySelectorAll('mark:not(.hl)')].find(m => says(m) && ![...m.querySelectorAll('mark')].some(says)) || see.querySelector('mark.hl') || null)?.getClientRects()[0], box = see.getBoundingClientRect();
  if (word) see.scrollTop += Math.max(0, Math.min(word.bottom + word.height - box.bottom, word.top - box.top));
  standing.at = see.scrollTop;
}
let seeVeil = null;
/** Soft bottom veil over `.fi-see`: ends on a whole line (never slicing glyphs across the bottom edge) while keeping the paper opaque. */
function syncSeeFade() {
  if (!see || !see.isConnected) return;
  const can = see.scrollHeight - see.scrollTop - see.clientHeight > 4;
  see.classList.toggle('can-scroll', can);
  if (!can) {
    see.style.removeProperty('--fi-veil-h');
    see.style.removeProperty('--fi-veil-mid');
    see.style.removeProperty('--fi-veil-solid');
    return;
  }
  if (!seeVeil) seeVeil = h('div', { class: 'fi-see-veil', 'aria-hidden': 'true' });
  if (see.lastElementChild !== seeVeil) see.append(seeVeil);
  const box = see.getBoundingClientRect();
  if (box.height <= 40) return;
  const head = see.querySelector(':scope > header');
  const floorTop = head ? Math.max(box.top + 32, head.getBoundingClientRect().bottom + 8) : box.top + 32;
  let cutTop = box.bottom;
  let lineH = parseFloat(getComputedStyle(see.querySelector('.fi-text, .fi-place') || see).lineHeight) || 30;
  const range = document.createRange();
  const walker = document.createTreeWalker(see, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest('header, .fi-see-veil, .fi-whole')) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.height < 4 || r.width < 1) continue;
      if (r.top >= box.bottom - 1) continue;
      if (r.bottom > box.bottom - 2 && r.top >= floorTop) {
        if (r.top < cutTop) {
          cutTop = r.top;
          lineH = Math.max(lineH, r.height);
        }
      }
    }
  }
  const solidPx = Math.max(4, Math.ceil(box.bottom - cutTop) + 2);
  const fadePx = Math.round(Math.min(Math.max(lineH * 1.15, 24), 44));
  const maxH = Math.max(24, Math.floor(box.bottom - floorTop));
  const totalH = Math.min(maxH, solidPx + fadePx);
  const solidPct = Math.max(0, Math.min(100, Math.round(((totalH - solidPx) / totalH) * 100)));
  const midPct = Math.max(0, Math.round(solidPct * 0.62));
  see.style.setProperty('--fi-veil-h', totalH + 'px');
  see.style.setProperty('--fi-veil-mid', midPct + '%');
  see.style.setProperty('--fi-veil-solid', solidPct + '%');
}
/** The chosen one, in its place. When something in the archive changed, what stands there stays until it is read again, and you stay where you were in it. */
const show = (x, failed = false) => foundBy(x, () => showIt(x, failed));
function showIt(x, failed) {
  plates?.disconnect();
  const was = x && see.firstChild && standing?.typed === typed && ['group', 'hash', 'name', 'block', 'is'].every(k => standing.x[k] === x[k] || (k === 'name' && x.note && x.hash)) && (x !== aside || standing.x.from === x.from) ? standing.x : null, at = was ? see.scrollTop : 0, still = !was || at === standing.at;
  if (x?.group === 'do') {
    standing = null;
    see.replaceChildren(h('header', null, h('div', null, h('p', { class: 'fi-over' }, x.under || groupName(x)), h('h2', { class: 'fi-title' }, x.name)),
      h('div', { class: 'fi-go' }, h('button', { type: 'button', class: 'primary', onclick: () => open(x) }, 'Go'))));
    return;
  }
  if (!x || (!x.hash && !(x.text || []).length)) { see.replaceChildren(); return; }
  const book = x.work, begins = book && !x.chapter && x.group === 'books' && !x.passage;
  const rawChapter = x.chapter ? A.get(x.chapter.id) : begins ? firstChapter(book) : null;
  const staleChapter = !!(x.chapter && book && !rawChapter && A.isWorkTextsLoaded(book.id));
  const chapter = rawChapter || (staleChapter ? firstChapter(book) : null);
  const read = chapter && hasWords(chapter.id) ? chapter.blocks : null; // its words, once they are here
  const passageReady = x.passage && (hasWords(x.passage.chapter.id) || (x.passage.work && A.isWorkTextsLoaded(x.passage.work.id) && !A.get(x.passage.chapter.id) && hasWords(firstChapter(A.get(x.passage.work.id) || x.passage.work)?.id)));
  let coming = null;
  if (x.passage && !passageReady) coming = () => bring(x.passage);
  else if (!read && (x.chapter || begins)) coming = () => bring(x);
  else if (x.note && !x.drawn) coming = () => readNote(x, was);
  if (coming && !failed) { const then = no => { if (searching() && (aside || rows[chosen]) === x) show(x, no); }; coming().then(() => then(false), () => was && then(true)).catch(() => {}); if (was) return; }
  const keys = () => [...see.querySelectorAll('button, a[href], .whole-book')], held = was ? keys().indexOf(document.activeElement) : -1, hold = () => { const to = keys()[held]; if (!to) return; if (to.matches('.fi-place')) for (const x of to.parentNode.children) x.tabIndex = x === to ? 0 : -1; to.focus({ preventScroll: true }); }; // the keyboard stays on Open, or where it was
  standing = { x, typed };
  const kept = (s) => together(String(s || '')).map(([t, stay]) => (stay ? h('span', { class: 'fi-keep' }, t) : t));
  const fitTitle = () => {
    const t = see.querySelector('.fi-title');
    if (!t) return;
    const room = t.parentElement?.clientWidth || t.clientWidth;
    for (const cls of ['long', 'longer']) {
      const lh = parseFloat(getComputedStyle(t).lineHeight) || 40;
      t.style.overflowWrap = 'normal';
      const splitWord = room > 0 && t.scrollWidth > room + 1;
      t.style.overflowWrap = '';
      if (!splitWord && t.getBoundingClientRect().height <= lh * 2.35) break;
      t.classList.add(cls);
    }
  };
  const shortOpen = (w) => openLabel(w).split(',')[0];
  const said = !x.asked && !x.quoted && (x.by || x.agent), named = (name) => h('h2', { class: 'fi-title' + (String(name).length > 26 ? ' long' : '') + (x.asked ? ' mk-you' : said ? ' voice' : ''), 'data-agent': said || null, ...capitals(name) }, ...kept(name)); // a question is yours, whoever answered it
  const openBeside = notesFirst && (x.note || x.besidePath) && state.route?.surface === 'studio' && !!state.place?.desk?.showNote;
  const header = () => h('header', null,
    h('div', null, h('p', { class: 'fi-over' }, x.chapter ? joined([book.author, book.short || book.title]) : x.under), named(x.chapter ? x.chapter.title : x.name || (book && (book.short || book.title)) || '')),
    h('div', { class: 'fi-go' }, h('button', { type: 'button', class: 'primary', onclick: () => open(x) }, openBeside ? 'Beside' : (book && x.group === 'books') || x.piece ? shortOpen(x.piece || book) : !terms.length ? (book ? 'Read' : x.you ? 'Write' : 'Open') : 'Open'), x.shelf ? h('button', { type: 'button', class: 'word', onclick: () => open({ hash: x.shelf }) }, 'On the shelf') : null));
  if (!terms.length && x.group === 'Lately' && (x.work || x.you && !x.note)) {
    see.replaceChildren(header(), ...resume(x, read)); fitTitle(); hold(); syncSeeFade(); return;
  }
  const over = lineOver(x), lay = (...parts) => { // the line of the same book stays in the page, and so does the keyboard on it
    const all = parts.flat().filter(Boolean), i = over?.parentNode === see ? all.indexOf(over) : -1; if (i < 0) { see.replaceChildren(...all); return; }
    for (const old of [...see.childNodes]) if (old !== over) old.remove(); over.before(...all.slice(0, i)); over.after(...all.slice(i + 1));
  };
  if (x.kept) { lay(header(), over, asKept(x.kept, read)); fitTitle(); see.scrollTop = at; if (still) inSight(); hold(); syncSeeFade(); return; }
  const foot = read && x.block && chapter.footnotes?.find(f => f.id === x.block); // a note at the foot of the page is shown itself
  let around = foot ? foot.paragraphs.map(text => ({ id: foot.id, text })) : x.chapter ? read && read.slice(x.block ? Math.max(0, read.findIndex(b => b.id === x.block)) : 0).slice(0, 8) : null;
  const others = around && x.block && !x.less ? places(read, x.chapter).filter(p => p.b.id !== x.block) : [];
  if (others.length) { let long = 0; around = around.filter((b, i) => { const fits = !i || long < 400; long += Math.min(b.text.length, 420); return fits; }); } // room for them
  const besides = others.filter(p => !around.includes(p.b));
  const opening = begins && read && (read.find(b => b.text.length > 160) || read[0]);
  const first = x.piece ? firstWords(x.piece) : opening && passageText(opening.text, opening, []);
  const words = around ? around.map((b, i) => (others.length ? excerpt(b.text, 200, 420) : i || !x.block ? b.text : excerpt(b.text, 300))) : x.chapter ? [x.line].filter(Boolean) : x.text.slice(x.from || 0, (x.from || 0) + 8);
  const sure = words.length ? grownIn(foldAll(words[0]), terms) : terms; // around a place that has the word itself, longer words that begin so are not marked
  const rawSlice = !terms.length && !around && !x.chapter && Array.isArray(x.rawText) ? x.rawText.slice(x.from || 0, (x.from || 0) + 8) : null;
  lay(header(), over,
    x.drawn, ...(x.drawn ? [] : words).map((p, i) => {
      const quote = (x.from || 0) + i >= x.own;
      const cls = 'fi-text' + (!quote && x.you || (x.group === 'books' && !x.chapter) ? ' mk-you' : '');
      const ag = (!quote && x.agent) || null;
      if (rawSlice && rawSlice[i]) {
        const rendered = inlineMarkdownHtml(replaceCitationsInText(rawSlice[i]), { ellipsis: false });
        if (rendered) return h('p', { class: cls, 'data-agent': ag, html: rendered });
      }
      return h('p', { class: cls, 'data-agent': ag }, passageText(p, around?.[i], sure));
    }),
    ...(x.below || []).map(b => h('p', { class: 'fi-text' + (b.agent || b.quoted ? '' : ' mk-you'), 'data-agent': (!b.quoted && b.agent) || null }, preview(b.words))),
    x.passage ? sample(x.passage) : first ? h('p', { class: 'fi-text' + (x.you ? ' mk-you' : '') }, first) : null,
    besides.length ? listOf(besides) : null);
  fitTitle();
  see.scrollTop = at; const rest = see.querySelector('.fi-places'); // as many of the other places as you had come past
  for (let n = 0; rest && see.scrollTop < at - 1 && rest.children.length > n;) { n = rest.children.length; rest.more(); see.scrollTop = at; }
  if (still) inSight();
  hold();
  syncSeeFade();
  const { theme, light } = document.documentElement.dataset, dress = theme + light;
  if (x.drawn) previewPictures();
  if (x.drawn && x.dress !== dress) { x.dress = dress; for (const d of x.drawn.querySelectorAll('[data-mermaid-done]:not([data-mermaid-fallback])')) delete d.dataset.mermaidDone; } // drawn for another theme
  if (x.drawn?.querySelector('[data-math]:not([data-math-done]), [data-lang=mermaid]:not([data-mermaid-done])')) import('./mind/enhance.js').then(m => m.enhance(x.drawn)).catch(() => {});
}
/** Into a chapter of yours: to the words that were found, the one they are of those that stand there, and not to its beginning. */
function toWords(x) {
  const p = x.group === 'yours' && x.hash.startsWith('#studio/') && terms.length && x.text?.[x.from], runs = p ? marked(p, terms).filter(r => r[1]).map(r => r[0]) : [];
  if (!runs.length) return x.hash;
  const words = runs.reduce((a, b) => (b.length > a.length ? b : a)), before = x.text.slice(0, x.from).join('\n\n').split(words).length - 1;
  return `${x.hash}?at=${encodeURIComponent(words)}${before ? '&nth=' + before : ''}`;
}
// How far you are in a book is asked when it is shown and when it is opened, not when the list was made: you may have read on since.
function open(x) {
  if (!x) return;
  if (x.expand) return x.expand();
  const inStudioBeside = notesFirst && state.route?.surface === 'studio' && state.place?.desk?.showNote;
  const besidePath = x.note || x.besidePath;
  const projectId = inStudioBeside ? state.route?.arg?.split('/')[0] || null : null;
  const was = from, at = location.hash;
  const lost = () => { const a = document.activeElement; return !a || a === document.body || a.id === 'main'; };
  searchFor(false, true);
  if (inStudioBeside && x.makeNew) { makeNote(x.makeNew, inStudioBeside, projectId); return; }
  if (inStudioBeside && besidePath) { inStudioBeside(besidePath); return; }
  if (x.makeNew) { makeNote(x.makeNew); return; }
  if (x.run && (!x.hash || x.group === 'agents')) { x.run(); if (location.hash === at && lost()) twin(was)?.focus({ preventScroll: true }); } // done where you are, or jumps to an agent answer and opens it
  else if (typeof x.trailIndex === 'number') goToTrail(x.trailIndex);
  else if (x.back) history.go(-x.back);
  else { go(x.group === 'books' && x.work && !x.chapter ? openTarget(x.work.id) : foundBy(x, () => toWords(x))); if (location.hash === at && lost()) twin(was)?.focus({ preventScroll: true }); }
}

function commandsPage() {
  if (directory) {
    ({ typed, only, chosen } = directory); directory = null;
  } else {
    directory = { typed, only, chosen }; typed = ''; only = 'all'; chosen = 0;
  }
  field.value = typed; field.placeholder = directory ? 'Commands' : notesFirst ? 'Open a note' : 'Search';
  browse.firstChild.textContent = directory ? 'Back' : 'Commands';
  look(); field.focus(); field.select();
}

let savedSearch = null;
/** Opens the quick note switcher (Ctrl+O): notes first, and in Studio opens the chosen note beside the page. */
export function openNoteFinder() {
  if (!notesFirst && !savedSearch) savedSearch = directory ? { ...directory } : { typed, only, chosen };
  notesFirst = true;
  typed = ''; only = 'all'; chosen = 0;
  if (!host.hidden) {
    if (directory) { directory = null; browse.firstChild.textContent = 'Commands'; }
    field.value = '';
    field.placeholder = 'Open a note';
    look();
    field.focus();
  } else {
    searchFor(true, false, null, true);
  }
  api('GET', '/api/notes/list?sort=updated&limit=30').then(({ notes: got = [] }) => {
    newest = got.filter(n => isNote(n.path));
    if (searching() && notesFirst && !terms.length) look(false);
  }).catch(() => {});
}

let listResize = null, hoverTimer = 0;
/** Opens or closes it. keepFocus: leave the focus where what was chosen puts it. words: what to look for, brought from elsewhere. */
export function searchFor(show = host.hidden, keepFocus = false, words = null, forNotes = false) {
  const switchingFromNotes = show && !forNotes && notesFirst;
  if (show) notesFirst = !!forNotes;
  if (show && words != null) { typed = words; only = 'all'; chosen = 0; if (!forNotes) savedSearch = null; }
  else if (switchingFromNotes && savedSearch) { ({ typed, only, chosen } = savedSearch); savedSearch = null; }
  if (show === !host.hidden) {
    if (show) {
      if (directory) { directory = null; browse.firstChild.textContent = 'Commands'; }
      field.value = typed;
      field.placeholder = notesFirst ? 'Open a note' : 'Search';
      look();
      field.focus();
      field.select();
    }
    return;
  }
  if (show) from = document.activeElement;
  for (const id of ['head', 'main']) document.getElementById(id).inert = show;
  emit('search:visibility', show);
  if (!show) { stopReadingPoll(); clearTimeout(hoverTimer); hoverTimer = 0; clearTimeout(lineSoon); lineSoon = 0; notesFirst = false; if (directory) { ({ typed, only, chosen } = directory); directory = null; } if (savedSearch) { ({ typed, only, chosen } = savedSearch); savedSearch = null; } host.hidden = true; listResize?.disconnect(); listResize = null; plates?.disconnect(); plates = null; line?.it?.stop?.(); line = null; stood = null; listbox = null; cancelAsking(); host.replaceChildren(); whole?.pruneLines?.(); if (!keepFocus && from && from.isConnected) from.focus({ preventScroll: true }); return; }
  emit('search:open'); inHand(() => {}); warmTitles(); warmBookPageModel();
  if (!getCachedSourcesIndex()?.size) loadSourcesIndex(api).then((idx) => { if (idx?.size && searching()) { things = null; look(false); } });
  host.hidden = false;
  field = h('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'hits-options', placeholder: notesFirst ? 'Open a note' : 'Search', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  field.value = typed;
  make = h('button', { type: 'button', class: 'fi-make', 'aria-label': 'New note', hidden: true, ...keyed('Shift Enter'), onclick: toNamed });
  chips = h('div', { class: 'fi-chips' }); list = h('div', { class: 'fi-list', id: 'hits', 'aria-label': 'Found' }); listbox = h('div', { class: 'sr-only', id: 'hits-options', role: 'listbox', 'aria-label': 'Found' }); see = h('div', { class: 'fi-see', tabindex: -1 });
  browse = h('button', { type: 'button', class: 'word fi-browse', ...keyed('F2'), onclick: commandsPage }, 'Commands', h('kbd', { 'aria-hidden': 'true' }, 'F2'));
  const sheet = h('div', { class: 'fi-sheet' },
    h('div', { class: 'fi-field' }, field, browse, h('button', { type: 'button', class: 'word', onclick: () => searchFor(false) }, 'Close')),
    chips,
    listbox,
    h('div', { class: 'fi-body' }, list, see),
  );
  host.append(sheet);
  const pagesChanged = invalidateIfPagesChanged();
  const got = pagesChanged ? null : asked.get(typed); asked.clear(); stood = got ? { words: typed, got } : null; // since you closed it, something may have been written or taken out
  study(); look(); if (reading) scheduleReadingPoll(450); field.focus(); field.select();
  lastNotes().then(got => {
    const changed = recent.length || got.length;
    recent = got;
    if (changed && !soon && searching() && !terms.length) look(false);
  }).catch(() => {});

  asks = false;
  field.addEventListener('input', () => {
    stopReadingPoll();
    if (directory) { directory = null; field.placeholder = 'Search'; browse.firstChild.textContent = 'Commands'; }
    if (!asks) { asks = true; only = 'all'; } // what it was narrowed to was for what you looked for the last time
    typed = field.value; if (asked.get(typed)?.why) asked.delete(typed); // it failed: it is asked again when you type it again, and not whenever the list is drawn
    selection = null; chosen = 0; wanted = null; clearTimeout(soon); soon = 0;
    if (typed.trim().length === 1) soon = setTimeout(upToDate, 12);
    else look();
    if (reading) scheduleReadingPoll(600);
  });
  see.addEventListener('scroll', () => { if (see.scrollTop + 2 * see.clientHeight > see.scrollHeight) see.querySelector('.fi-places')?.more(); syncSeeFade(); });
  listResize?.disconnect();
  listResize = new ResizeObserver(() => { syncSeeFade(); if (!list.clientWidth || (list.clientWidth === wide && list.clientHeight === high)) return; if (list.classList.contains('fi-short')) { look(false); return; } wide = list.clientWidth; const lines = [...list.querySelectorAll('.fi-line')]; for (const el of lines) el.replaceChildren(...foundBy(rowOf(el), () => inLine(lineOf(el)))); cutLines(lines); underline(list.querySelector('[aria-selected=true]'), true); });
  listResize.observe(list);
  listResize.observe(see);
  document.fonts?.ready?.then(() => { if (searching()) syncSeeFade(); });
  list.addEventListener('scroll', () => { if (list.scrollTop + 2 * list.clientHeight > list.scrollHeight) more(); });
  // The pointer chooses where it rests, not what it crosses on its way to Open.
  list.addEventListener('pointermove', e => { clearTimeout(hoverTimer); const hit = e.target.closest('.fi-hit'); if (hit && Number(hit.dataset.i) !== chosen) hoverTimer = setTimeout(() => { if (hit.isConnected) { chosen = Number(hit.dataset.i); mark(false, true); staying(); } }, 80); });
  list.addEventListener('pointerleave', () => { clearTimeout(hoverTimer); hoverTimer = 0; });
  list.addEventListener('click', e => { const hit = e.target.closest('.fi-hit'); if (hit) { chosen = Number(hit.dataset.i); open(rows[chosen]); } });
}
/** The line you stood on was another book's: the keyboard goes back to what you typed. */
const staying = () => { if (!host.contains(document.activeElement)) field.focus({ preventScroll: true }); };
export const searching = () => !host.hidden;

host.addEventListener('click', e => {
  if (!searching()) return;
  if (e.target === host) { searchFor(false); return; }
  if (document.activeElement === document.body) field.focus();
});
host.addEventListener('keydown', e => {
  if (e.key.length > 1 && e.key !== 'Escape') upToDate();
  const inField = e.target === field, place = e.target.closest('.fi-place'), page = Math.max(1, Math.floor(list.clientHeight / 60)), by = (!e.ctrlKey && !e.metaKey && !e.altKey) ? { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key] : 0;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'o') { openNoteFinder(); }
  else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { searchFor(true); }
  else if ((e.key === 'F2' && !e.altKey && !e.ctrlKey && !e.metaKey) || (directory && e.key === 'Escape')) { if (!e.repeat) commandsPage(); }
  else if (e.key === 'Escape') searchFor(false);
  else if (e.target.matches('.fi-group') && /^Arrow/.test(e.key)) {
    const all = groups.map(g => g.id), by = /Right|Down/.test(e.key) ? 1 : -1;
    narrow(all[(all.indexOf(e.target.dataset.kind) + by + all.length) % all.length], true);
  }
  else if (by && place) {
    const box = place.parentNode, at = [...box.children].indexOf(place) + by; if (at >= box.children.length - 1) box.more();
    const to = box.children[Math.max(0, Math.min(box.children.length - 1, at))]; place.tabIndex = -1; to.tabIndex = 0; to.focus();
  }
  else if (by) { const unlit = deferringEnter(); wanted = null; chosen = unlit && by > 0 ? 0 : Math.max(0, Math.min(rows.length - 1, chosen + by)); mark(true, true); staying(); }
  else if (e.key === 'Enter' && e.shiftKey && inField) { if (!toNamed()) return; }
  else if (e.key === 'Enter' && inField) { if (deferringEnter()) wanted = typed; else open(aside || rows[chosen]); } // nothing opens before all has come unless a row is lit
  else if (e.key === 'Enter' && e.target.closest('.whole-book')) open(aside || rows[chosen]);
  else if (e.key === 'Tab') { // it goes round inside
    const all = [...host.querySelectorAll('input, button:not([hidden]):not([tabindex="-1"]), .whole-book')], i = all.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1);
    all[(i + all.length) % all.length].focus();
  } else return;
  e.preventDefault(); e.stopPropagation();
});
// What is in the archive changed: it is gathered again when it is next asked.
// So did your notes, maybe by the last words you wrote before you came here: an Enter already pressed still counts.
for (const what of ['archive:changed', 'notes:changed']) on(what, refreshResults);
function refreshResults() {
  loadingTitles = titles = selection = null;
  if (searching()) warmTitles();
  const enter = wanted, got = asked.get(typed);
  if (!searching()) stood = null;
  else if (got) stood = { words: typed, got };
  cancelAsking(); things = null; line?.it?.stop?.(); line = null; whereOf.clear(); asked.clear();
  if (searching()) { if (!soon) look(false); wanted = enter; }
} // what was found stands until the new answer is here: you stay where you are in the list, and an Enter still waits
on('theme', () => { if (line?.it.el.isConnected && searching()) line.it.again(); else { line?.it?.stop?.(); line = null; } if (searching()) underline(list.querySelector('.fi-hit[aria-selected=true]'), true); }); // each theme draws them in its own hand
on('elsewhere', ({ changes }) => {
  if (!changes || changes.some(c => c.kind === 'sources' || c.kind === 'research')) {
    invalidateSourcesIndex();
    things = null;
    if (searching()) loadSourcesIndex(api).then(() => { if (searching()) look(false); });
  }
  if (searching() && (!changes || changes.some(c => c.kind === 'research'))) study();
});
on('sources:changed', () => { invalidateSourcesIndex(); things = null; if (searching()) loadSourcesIndex(api).then(() => { if (searching()) look(false); }); });
on('manuscripts:changed', () => { things = null; line?.it?.stop?.(); line = null; if (searching() && !soon) look(false); });
on('route', (detail) => { if (searching() && !detail?.redraw) searchFor(false, true); });
on('place:focus', () => { if (searching()) searchFor(false, true); });
