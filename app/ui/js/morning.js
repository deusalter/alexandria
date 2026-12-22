/* What can stand on the morning page, and the page the app makes of it by itself. The page is places/morning.js;
   why it is as it is: docs/design/morning.md. Every word here is yours, a book's or an agent's, as it stands in the archive. */
import { A, date, firstChapterOf } from './archive.js';
import { bookName, hrefFor } from './router.js';
import { store } from './store.js';
import { workOf } from './mind/things.js';

export const KINDS = ['writing', 'reading', 'found', 'question'];

/** The day a moment belongs to, 'YYYY-MM-DD'. A day begins at four in the morning. */
export function dayOf(now = new Date()) {
  const d = new Date(now);
  d.setHours(d.getHours() - 4);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

/** Whether the app opens on this page: at the first start of a day, once you have read or written something, unless you would rather
    go where you stopped. Asked once, at the start. */
export function opensHere(now = new Date()) {
  const day = dayOf(now), again = store.get('opened', null) === day;
  if (!again) store.set('opened', day);
  if (again || store.get('opens', 'morning') !== 'morning') return false;
  return !!(store.get('last.reader', null) && A.works.length) || !!(store.get('last.studio', null) && A.manuscripts.length);
}

// ---------- sentences ----------
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
const SHORT = /(^|[\s(“"])(Mr|Mrs|Ms|Dr|St|Prof|Capt|Col|Gen|Rev|Mme|Mlle|M|No|vs|cf|p|pp|vol|ch|[A-Z])\.\s*$/;
/** The sentences of a text as [from, to], whole and in order. */
export function sentences(text) {
  const out = [];
  for (const { index, segment } of segmenter.segment(text)) {
    const last = out.at(-1);
    if (last && SHORT.test(text.slice(...last))) last[1] = index + segment.length;
    else out.push([index, index + segment.length]);
  }
  return out;
}
const count = s => (s.match(/\S+/g) || []).length;

// ---------- the sentence you stopped writing at ----------
/** Your words as they are read: notes and sources taken out, *italics* marked. at is a place in raw, or null. */
export function runs(raw, at = null) {
  const out = [];
  let em = false;
  const put = text => text && out.push({ text, em });
  for (let i = 0, from = 0; ; i++) {
    if (i === at) { put(raw.slice(from, i)); out.push({ caret: true }); from = i; }
    if (i >= raw.length) { put(raw.slice(from)); return out; }
    const skip = /^\[[\^@][^\]\n]*\]/.exec(raw.slice(i));
    const star = !skip && /^\*{1,3}/.exec(raw.slice(i, i + 3));
    if (!skip && !star) continue;
    const long = (skip || star)[0].length;
    put(raw.slice(from, i));
    if (star) em = !em;
    if (at > i && at < i + long) at = i + long;
    from = i + long;
    i += long - 1;
  }
}
/** The sentence a place in a text is in, and the one before it: { before, words, at }, at being the place in words. */
export function brokenAt(text, at) {
  text = text.replace(/\r\n?/g, '\n');
  at = Math.min(Math.max(0, at), text.length);
  // The paragraph the caret is in. From an empty one, or from a rule, it is the last one with words before it.
  const says = p => /[\p{L}\p{N}]/u.test(p);
  let to = text.indexOf('\n', at), from = text.lastIndexOf('\n', at - 1) + 1;
  if (to < 0) to = text.length;
  while (!says(text.slice(from, to)) && from > 0) { to = at = from - 1; from = text.lastIndexOf('\n', to - 1) + 1; }
  const mark = /^\s*(#{1,6}\s+|>\s?|[-*+]\s+)?/.exec(text.slice(from, to))[0].length, para = text.slice(from + mark, to).trimEnd();
  if (!says(para)) return null;
  const here = Math.min(Math.max(0, at - from - mark), para.length), all = sentences(para);
  let i = all.findIndex(([, end]) => here < end);
  if (i < 0) i = all.length - 1;
  else if (i > 0 && !para.slice(all[i][0], here).trim()) i--; // between two sentences: the one that was finished
  const [a, b] = all[i], words = para.slice(a, b).trimEnd();
  return { before: i > 0 ? para.slice(...all[i - 1]).trim() : '', words, at: Math.min(here - a, words.length) };
}
/** A very long sentence begins at a clause, so many words at most before the caret; nothing is put in the place of the rest. */
export function near(words, at, most) {
  let from = 0;
  if (count(words.slice(0, at)) > most) for (const m of words.slice(0, at).matchAll(/[;:,—–]\s*(?=\S)/g)) if (!from && count(words.slice(m.index, at)) <= most + 1) from = m.index + m[0].length;
  return { words: words.slice(from, at) + clause(words.slice(at), most), at: at - from, whole: !from };
}
const bodyOf = c => String(c.rawText ?? (c.text || []).join('\n\n')).replace(/\r\n?/g, '\n').trimEnd();
function writing() {
  const [id, nn] = String(store.get('last.studio', '') || '').split('/'), drafts = A.manuscripts.filter(m => (m.chapters || []).some(c => bodyOf(c)));
  const ms = drafts.find(m => m.id === id) || drafts.sort((a, b) => (edited(a) < edited(b) ? 1 : -1))[0];
  if (!ms) return null;
  const kept = store.get('place.' + ms.id, null), isIt = n => c => c.n === n && bodyOf(c);
  const c = (kept && kept.kind !== 'part' && ms.chapters.find(isIt(kept.n))) || ms.chapters.find(isIt(Number(nn))) || ms.chapters.findLast(x => bodyOf(x)) || firstChapterOf(ms);
  const body = bodyOf(c);
  // The Studio counts from the head of the chapter: its mark, its name and the line they stand on (ui/studio/text.js).
  let at = kept && kept.n === c.n ? kept.at - String(c.n).length - 4 - (c.title || '').length : body.length;
  if (at <= 0) at = body.length; // opened, and nothing written: where the words end
  const found = brokenAt(body, at);
  return found && { kind: 'writing', href: `#studio/${c.id}`, name: ms.title, part: c.title && c.title !== ms.title ? c.title : '', ...found };
}
const edited = m => (m.chapters || []).reduce((d, c) => (c.lastEdited > d ? c.lastEdited : d), '');

// ---------- the page you stopped reading at ----------
/** From a place in a chapter: the sentence before it, and what comes next, as paragraphs, some fifty words long. */
export function readOn(blocks, blockId, at, { least = 24, most = 58 } = {}) {
  const say = b => (b && b.kind !== 'h' && b.text) || '';
  let i = Math.max(0, blocks.findIndex(b => b.id === blockId));
  while (i < blocks.length && !say(blocks[i])) i++;
  if (i >= blocks.length) return null;
  const all = sentences(say(blocks[i]));
  let k = blocks[i].id === blockId ? all.findIndex(([, end]) => at < end) : 0;
  if (k < 0) { k = 0; if (say(blocks[i + 1])) return readOn(blocks, blocks[i + 1].id, 0, { least, most }); }
  const before = k > 0 ? say(blocks[i]).slice(...all[k - 1]) : '', next = [];
  for (let n = 0; i < blocks.length && n < least; i++, k = 0) {
    const text = say(blocks[i]);
    if (!text) continue;
    let part = '';
    for (const [a, b] of sentences(text).slice(k)) {
      const s = text.slice(a, b), more = count(s);
      if (n && n + more > most) { n = least; break; }
      part += s;
      if ((n += more) >= least) break;
    }
    if (part.trim()) next.push(clause(part.trimEnd(), most));
  }
  return next.length ? { before: count(before) <= most ? before.trim() : '', next } : null;
}
/** One very long sentence ends at a clause: never in the middle of a word, and nothing is put in its place. */
export function clause(s, most) {
  if (count(s) <= most * 1.3) return s;
  let end = 0;
  for (const m of s.matchAll(/[;:,—–](?=\s|\S)/g)) if (count(s.slice(0, m.index)) <= most) end = m.index + 1;
  return end ? s.slice(0, end) : s;
}
async function reading() {
  const last = store.get('last.reader', null), was = last && workOf(last), begun = was && String(was.id).startsWith('w-') && A.get(was.id);
  const w = begun || [...A.works].sort((a, b) => (String(a.acquired) < String(b.acquired) ? 1 : -1))[0];
  if (!w) return null;
  const kept = store.get('place.' + w.id, null), first = (w.toc || []).find(t => t.chars > 2000) || {};
  const id = (kept && kept.textId) || (begun && String(last).startsWith('t-') ? last : null) || first.textId || (w.anchorTexts || [])[0];
  const text = id && (await A.loadText(id).catch(() => null)), blocks = (text && text.blocks) || [], start = blocks[0];
  const said = how => (start && readOn(blocks, (kept && kept.block) || start.id, (kept && kept.at) || 0, how)) || { before: '', next: [] };
  const title = (text && text.title) || '';
  return { kind: 'reading', href: begun && id ? '#reader/' + id : '#reader/' + w.id, work: w, name: bookName(w.id), part: title && title !== w.title && title !== w.short ? title : '', said };
}

// ---------- what was found, and a question ----------
const foundAs = d => {
  const nodes = (d.nodes || []).filter(n => n.quote).slice(0, 2);
  return nodes.length < 2 ? null : { kind: 'found', id: d.id, href: '#discovery/' + d.id, agent: d.agent, thought: d.thesis || d.title,
    ends: nodes.map(n => { const t = A.get(String(n.ref).split(':')[0]), own = workOf(n.ref), name = own.short || own.title || (t && t.title) || ''; return { words: n.quote, name, part: t && t.title && t.title !== name ? t.title : '', yours: !/^t-/.test(n.ref) }; }) };
};
function found(id, shown) {
  const all = (A.discoveries || []).filter(d => d.id === id || (d.status === 'new' && !shown.has(d.id)));
  const d = all.find(x => x.id === id) || all.sort((a, b) => (`${a.date} ${a.id}` < `${b.date} ${b.id}` ? 1 : -1))[0];
  return d && d.status !== 'dismissed' ? foundAs(d) : null;
}
/** The last question in something you wrote, or ''. */
export function askedIn(text) {
  const all = sentences(String(text || '')).map(s => text.slice(...s).trim()).filter(s => /\?["”’')*_]*$/.test(s) && count(s) > 3 && count(s) < 41);
  return all.at(-1) || '';
}
function question(id, shown) {
  const mine = [...A.memories.filter(m => m.voice !== 'correspondent' && m.kind !== 'letter').map(m => ({ id: m.id, date: m.date, text: [].concat(m.text || []).join('\n') })), ...A.annotations.map(a => ({ id: a.id, date: a.date || a.created, text: a.note || '', name: bookName(a.workId) }))];
  const asked = mine.map(m => ({ ...m, words: askedIn(m.text) })).filter(m => m.words && (m.id === id || !shown.has(m.id)));
  const q = asked.find(m => m.id === id) || asked.sort((a, b) => (String(a.date) < String(b.date) ? 1 : -1))[0];
  return q ? { kind: 'question', id: q.id, href: hrefFor(q.id), words: q.words, name: q.name || date(q.date), part: q.name ? date(q.date) : '' } : null;
}

// ---------- the page ----------
const hash = s => { let n = 7; for (const c of s) n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0; return n >>> 3; };
const other = side => (side === 'l' ? 'r' : 'l');
/** What leads on a day, the side it takes and the order of the rest. have: the kinds there are; past: earlier pages,
    the last one at the end; last: where you were last, 'writing' or 'reading'. Yesterday's lead waits if anything else is there. */
export function compose({ day, have, past = [], last = null }) {
  const turn = hash(day), ago = k => { const i = past.findLastIndex(p => p.lead === k); return i < 0 ? 5 : Math.min(4, past.length - i); };
  const free = have.length > 1 && past.length ? have.filter(k => k !== past.at(-1).lead) : have;
  const lead = [...free].sort((a, b) => ago(b) + (b === last ? 1.5 : 0) - ago(a) - (a === last ? 1.5 : 0) || KINDS.indexOf(a) - KINDS.indexOf(b))[0];
  const was = past.findLast(p => p.lead === lead), rest = KINDS.filter(k => k !== lead), by = turn % rest.length;
  return { day, lead, side: was ? other(was.side) : turn % 2 ? 'r' : 'l', order: [...rest.slice(by), ...rest.slice(0, by)] };
}
/** Everything there is for today's page, and how it stands. What was chosen in the morning holds for the day. */
export async function today(now = new Date()) {
  const day = dayOf(now), kept = store.get('morning', null) || {}, past = (kept.past || []).slice(-60);
  let page = kept.page || null;
  if (page && page.day !== day) { past.push(page); page = null; }
  const shown = new Set(past.flatMap(p => [p.found, p.question]).filter(Boolean));
  const things = [writing(), await reading(), found(page && page.found, shown), question(page && page.question, shown)].filter(Boolean), have = things.map(t => t.kind);
  if (!have.length) return null;
  const at = String(store.get('lastPlace', '')), last = at.startsWith('#studio') ? 'writing' : at.startsWith('#reader') ? 'reading' : null;
  if (!page) page = compose({ day, have, past, last });
  for (const t of things) if (t.id) page[t.kind] = t.id;
  store.set('morning', { page, past: past.slice(-60) });
  const order = [page.lead, ...page.order].map(k => things.find(t => t.kind === k)).filter(Boolean);
  return { ...page, things: order };
}
