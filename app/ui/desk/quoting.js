// A quotation remembers the line it was taken from. In the text it is followed by one short comment that says where
// (<!-- ax-quote … -->); on the page that is a quotation mark hanging at the edge, and pressing it opens the book there.
// Words that are no longer the book's are underlined; with the caret in them, the book's own stand below.
import { isolateHistory } from '../vendor/codemirror/commands.js';
import { Prec, StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '../vendor/codemirror/view.js';
import { keyLabel } from '../js/commands.js';
import { citedCopy } from './copy-quote.js';
import { h, quoted } from '../js/dom.js';
import { bodyOf, indexAt, section, sections } from '../studio/text.js';
import { opened } from '../studio/caret.js';

const MARK = /<!--\s*ax-quote\s[^\r\n]*?-->/g, attr = (s, name) => new RegExp('\\s' + name + '="([^"]*)"').exec(s)?.[1] || '';
export const marksIn = (text, at = 0) => [...text.matchAll(MARK)].map((m) => ({ from: at + m.index, to: at + m.index + m[0].length, raw: m[0], work: attr(m[0], 'work'), text: attr(m[0], 'text'), block: attr(m[0], 'block'), start: Number(attr(m[0], 'start')) || 0, end: Number(attr(m[0], 'end')) || 0 }));
const plain = (s) => s.normalize('NFC').replace(/[‘’‛]/g, "'").replace(/[“”„]/g, '"').replace(/[–—]/g, '-').replace(/[*_]/g, '').replace(/\s+/g, ' ').trim();
// Leaving words out with an ellipsis, and putting your own in square brackets, are fair in a quotation.
export function fair(yours, book) {
  const all = plain(book).toLowerCase(); let at = 0, any = false;
  for (const part of plain(yours).toLowerCase().split(/\s*(?:\[[^\]]*\]|…|\. ?\. ?\.)\s*/)) { const p = part.replace(/^[\s,;:."'«»‹›]+|[\s,;:."'«»‹›]+$/g, ''); if (!p) continue; const i = all.indexOf(p, at); if (i < 0) return false; any = true; at = i + p.length; }
  return any;
}
// The book's words, in runs: [words, whether yours lack them].
export function unlike(yours, book) {
  const key = (w) => plain(w).toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), a = yours.split(/\s+/).map(key), words = book.split(/\s+/).filter(Boolean), b = words.map(key); if (a.length * b.length > 4e5) return [[book, false]];
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)); for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0; b.forEach((w, j) => { while (i < a.length && a[i] !== w && L[i + 1][j] >= L[i][j + 1] && L[i + 1][j] === L[i][j] && L[i][j] > L[i][j + 1]) i++; const same = i < a.length && a[i] === w && L[i][j] === L[i + 1][j + 1] + 1; if (same) i++; const last = out.at(-1); if (last && last[1] === !same) last[0] += ' ' + words[j]; else out.push([words[j], !same]); });
  return out;
}
// The page of the printed book a passage stands on, where the edition says so: 27, or 27–28, as one cites it.
export function pageOf(b, from, to) {
  const at = (i) => { const x = (b?.pageBreaks || []).findLast((y) => y.offset <= i && (y.pageLabel || y.page)) || b, s = String(x?.pageLabel || x?.page || '').replace(/^[[(\s]*(pp?\.\s*)?|[\])\s]+$/gi, ''); return /^(\d+[a-z]?|[ivxlc]+)$/i.test(s) ? s : ''; };
  const a = at(from), z = at(Math.max(from, to - 1)); return a && z && a !== z ? a + '–' + z : a;
}
// Where a book has no pages, the place is its chapter: by the number the book itself prints, or by its heading, as one cites
// it. A number or heading that stands over several chapters, one that is the book's own name, and one of bare numerals say nothing.
const SMALL = /^(a|an|and|as|at|but|by|for|from|in|into|nor|of|on|or|the|to|with)$/, ROMAN = /^C{0,3}(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/, YEAR = /^(?=.{4})M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
// Where a sentence begins within a heading: after a colon or a full stop, but not the one of "Mr." or "U.S."
const BEGINS = /[:.!?]\s*$/, SHORT = /(^|[^\p{L}])((MR|MRS|DR|ST|MESSRS|REV|HON|CAPT|PROF)|\p{L}\.\s?\p{L})\.\s*$/u;
export function chapterOf(t, all = [], names = []) {
  const [, unit = '', n] = /^(chapter|section)\s+([\divxlc]+)$/i.exec(t?.label || '') || [], bare = (x) => String(x || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (n && all.filter((x) => x.label === t.label).length < 2) return (/^c/i.test(unit) ? 'chap. ' : 'sec. ') + n;
  const title = String(t?.title || '').replace(/\s+/g, ' ').trim().replace(/;\s+or\b.*$/i, ''); if (!title || title.length > 80 || /[[\]@;“”"<>]/.test(title) || /^(chapter|section)\s+[\divxlc]+\.?$/i.test(title) || /^[\dIVXLC]+\.?$/.test(title) || names.some((x) => bare(x) === bare(title)) || all.filter((x) => bare(x.title) === bare(t.title)).length > 1) return '';
  const loud = title === title.toUpperCase() && title !== title.toLowerCase(), said = loud ? title.replace(/\p{L}[\p{L}\p{M}'’]*/gu, (w, i) => ROMAN.test(w) || YEAR.test(w) ? w : i && (!BEGINS.test(title.slice(0, i)) || SHORT.test(title.slice(0, i))) && SMALL.test(w.toLowerCase()) ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase().replace(/^['’]\p{L}(?=\p{L}{2})/u, (x) => (/[DLO]/.test(w[0]) ? x.toUpperCase() : x))) : title; return `“${said}”`;
}
// The book's words as they stand in your sentence: with your capital at the beginning, and your comma or full stop at the end.
export function fitted(yours, book) {
  const a = yours.trim(), first = a[0] && a[0] !== book[0] && a[0].toLowerCase() === book[0].toLowerCase() ? a[0] : book[0], end = /[.,]$/.exec(a)?.[0] || ''; return first + book.slice(1).replace(/[.,]$/, (x) => end || x) + (end && !/[.,!?;:]$/.test(book) ? end : '');
}
// Words of your own in quotation marks, behind the quotation and its citation, are not the quotation either.
const quotedPart = (s, own = 0) => { const behind = /[”"]([^”"]*)$/.exec(s)?.[1] || '', cited = [...s.matchAll(/[”"][.,;:!?]?\s*\[[^[\]]*@[^[\]]*\]/g)].at(-1); return cited && cited.index >= own && /[\p{L}\p{N}]/u.test(behind) && !/\[[^[\]]*@/.test(behind) ? s.slice(0, cited.index + 1) : s; };
// The quotation mark that belongs to a closing one: what is quoted may have quotations of its own.
function opening(text, close) { for (let i = close, deep = 0; i >= 0; i--) { if (text[i] === '”') deep++; else if (text[i] === '“' && !--deep) return i; } return text.lastIndexOf('“', close); }
// Your full stop behind the citation is the sentence's: the words need none before it.
const STOPPED = /^[^\n]*\[[^\]]*@[^\]]*\][.,;:!?]\s*(<!--.*)?$/;
// Your word on where they are from, below them or behind them: “— Thoreau”, “(Walden, 3)”.
const CREDIT = [/^(?:[—–]|--)\s*\S/, /^\([^()]*\)[.,;:]?$/], BEHIND = /(?<=\S)\s+\([^()]*\)[.,;:]?$/;
// What you write on behind the citation, before the mark, is yours. Only where the book's words go on behind one do they belong to it.
const CITED = /\s*\[[^[\]]*@[^[\]]*\]/, count = (s) => (s.match(/[\p{L}\p{N}]+/gu) || []).length;
function untilCited(s, above, book) {
  const parts = s.split(new RegExp(CITED, 'g')); if (parts.length < 2) return s; let k = 0, n = count(above) + count(parts[0]);
  while (k + 1 < parts.length && (n === 0 || (count(parts[k + 1]) && n + count(parts[k + 1]) <= count(book) && fair(parts[k + 1], book)))) n += count(parts[++k]);
  if (k + 1 >= parts.length) return s; let at = 0; for (let i = 0; i <= k; i++) at += (i ? CITED.exec(s.slice(at))[0].length : 0) + parts[i].length; return s.slice(0, at);
}
// Where the quoted words before a mark stand: the lines of a block quotation, or what is between the last quotation marks.
export function wordsBefore(state, m) {
  const line = state.doc.lineAt(m.from), before = state.sliceDoc(line.from, m.from);
  if (/^\s*>/.test(before) || !before.trim()) {
    let last = before.trim() ? line.number : line.number - 1, first = last; if (last < 1 || !/^\s*>/.test(state.doc.line(last).text)) return null; while (first > 1 && /^\s*>/.test(state.doc.line(first - 1).text) && !state.doc.line(first - 1).text.includes('ax-quote')) first--;
    const raw = (n) => state.doc.line(n).text.replace(MARK, '').replace(/^\s*>\s?/, ''), foot = last, above = Array.from({ length: foot - first }, (_, k) => raw(first + k)).join('\n'), kept = untilCited(state.doc.line(foot).text.replace(/<!--.*$/, '').replace(/^\s*>\s?/, ''), above, m.book || ''), text = (n) => (n === foot ? kept : raw(n)), bare = (n = last) => text(n).replace(/\s*\[[^\]]*@[^\]]*\][.,;:!?]?\s*$/, '').trim(), blank = () => { while (last > first && !bare()) last--; };
    // A last line of that kind is the book's own when the book ends with one and yours has no more of them.
    const book = (m.book || '').trim().split(/\s*\n\s*/), theirs = book.at(-1), more = (kind) => { let k = 0; for (let n = first; n <= last; n++) if (kind.test(bare(n))) k++; return k > book.filter((l) => kind.test(l)).length; };
    for (blank(); last > first; blank()) { const kind = CREDIT.find((k) => k.test(bare())); if (!kind || (kind.test(theirs) && !more(kind))) break; last--; }
    const end = state.doc.line(last), ends = last === foot ? end.text.length - end.text.replace(/^\s*>\s?/, '').length + kept.length : end.text.length, cite = /\s*(\[[^\]]*@[^\]]*\][.,;:!?]?)?\s*(<!--.*)?$/.exec(end.text.slice(0, ends)), said = end.text.slice(0, cite.index).replace(/^\s*>\s?/, ''), shut = /\)[.,;:!?”"]*$/, own = BEHIND.exec(said), behind = own && (!shut.test(theirs) || shut.test(said.slice(0, own.index))) ? own : null; return { from: state.doc.line(first).from, to: end.from + cite.index - (behind ? behind[0].length : 0), block: true };
  }
  // A citation may name a chapter in quotation marks of its own: those are not the ones around the words.
  const own = before.lastIndexOf('-->') + 1, upTo = quotedPart(before.replace(/\[[^[\]]*@[^[\]]*\]/g, (x) => x.replace(/[“”"]/g, ' ')), own), close = Math.max(upTo.lastIndexOf('”'), upTo.lastIndexOf('"')); if (close < own) return null; const open = upTo[close] === '”' ? opening(upTo, close) : upTo.lastIndexOf('"', close - 1); return open < own ? null : { from: line.from + open + 1, to: line.from + close, block: false };
}

// Tab goes along the words below a line, and then back into the writing.
export function along(e, acts, view) { e.preventDefault(); e.stopPropagation(); const next = acts.children[[...acts.children].indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)]; (next || view).focus(); }

// room: { id, A, api, root, view(), say(text), readAt(work, { text, block, start, end }) }
export function makeQuoting(room) {
  let dead = false, timer = 0, turn = 0; const known = new Map();
  const told = StateEffect.define(), scan = (state) => sections(state).flatMap((s) => { if (s.kind !== 'chapter') return []; const t = bodyOf(state, s); return t.includes('ax-quote') ? marksIn(t, s.body) : []; });
  const marks = StateField.define({
    create: scan,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(told)) return e.value; if (!tr.docChanged) return value;
      let fresh = false; tr.changes.iterChanges((a, b, c, d, text) => { if (!fresh && text.length > 20 && text.toString().includes('ax-quote')) fresh = true; }); if (fresh) { const was = new Map(value.map((m) => [m.raw, m])); return scan(tr.state).map((m) => ({ ...m, state: was.get(m.raw)?.state, book: was.get(m.raw)?.book, now: was.get(m.raw)?.now })); }
      return value.flatMap((m) => { const from = tr.changes.mapPos(m.from, 1), to = tr.changes.mapPos(m.to, -1); return to - from !== m.raw.length ? [] : from === m.from ? [m] : [{ ...m, from, to }]; });
    },
  });
  const title = (m) => room.A.get(m.work)?.title || '';
  class Hung extends WidgetType {
    constructor(m) { super(); this.m = m; } eq(o) { return o.m.raw === this.m.raw && o.m.state === this.m.state && o.m.from === this.m.from; } ignoreEvent() { return false; }
    toDOM() { const name = title(this.m); return h('span', { class: 'ed-from' + (this.m.state === 'changed' ? ' changed' : '') + (this.m.state === 'gone' ? ' gone' : ''), 'data-at': this.m.from, role: 'button', 'aria-label': name ? 'Read it in ' + name : 'The book is not here', title: name && `${name} (${keyLabel('Alt Enter')})` }, '“'); }
  }
  const off = Decoration.mark({ class: 'ed-unlike' });
  const drawn = (state) => { const list = state.field(marks), deco = [], whole = []; for (const m of list) { const d = Decoration.replace({ widget: m.state === 'alone' ? undefined : new Hung(m) }).range(m.from, m.to); deco.push(d); whole.push(d); if (m.state === 'changed') { const w = wordsBefore(state, m); if (w && w.to > w.from) deco.push(off.range(w.from, w.to)); } } return { deco: Decoration.set(deco, true), whole: Decoration.set(whole, true) }; };
  const shown = StateField.define({ create: drawn, update: (v, tr) => tr.docChanged || tr.effects.some((e) => e.is(told)) ? drawn(tr.state) : v, provide: (f) => [Prec.high(EditorView.decorations.from(f, (v) => v.deco)), EditorView.atomicRanges.of((v) => v.state.field(f).whole)] });

  // ---- are they still the book's words? ----
  function ask(wait = 500) { clearTimeout(timer); timer = setTimeout(check, wait); }
  async function check() {
    const view = room.view(); if (dead || !view) return; const state = view.state, list = state.field(marks), now = ++turn; if (!list.length) return;
    const by = new Map(); for (const m of list) { const s = section(state, indexAt(state, m.from)); by.set(s.n, s); }
    for (const [n, s] of by) { const text = bodyOf(state, s); if (known.get(n)?.text === text) continue; try { known.set(n, { text, results: (await room.api('POST', '/api/scholar/quotations/verify', { markdown: text, includeRecords: false })).results }); } catch { return; } if (dead || now !== turn) return; }
    if (view.state.doc !== state.doc) return ask(200); const next = [];   // told in the order they stand in the chapter
    for (const [n, s] of by) { const mine = list.filter((m) => m.from >= s.body && m.to <= s.end), said = known.get(n).results; if (mine.length === said.length) mine.forEach((m, i) => { const r = said[i], own = () => { const w = wordsBefore(state, { ...m, book: r.expected }); return !!w?.block && fair(state.sliceDoc(w.from, w.to).replace(/^\s*>\s?/gm, ''), r.expected || ''); }; next.push({ ...m, book: r.expected, now: r.foundEnd ? { text: r.textId, block: r.blockId, start: r.foundStart, end: r.foundEnd } : null, state: r.status === 'source_missing' ? 'gone' : !r.actual ? 'alone' : r.status === 'changed' && !fair(r.actual, r.expected || '') && !own() ? 'changed' : 'same' }); }); }
    next.sort((a, b) => a.from - b.from); if (next.length === list.length && next.some((m, k) => m.state !== list[k].state || m.book !== list[k].book || m.now?.block !== list[k].now?.block || m.now?.start !== list[k].now?.start)) { view.dispatch({ effects: told.of(next) }); look(); }
  }

  // ---- the book's own words, below yours ----
  const words = h('div', { class: 'quote-book' }), acts = h('div', { class: 'cite-acts' }), box = h('div', { class: 'cite-offer quote-offer even', hidden: true, role: 'group', 'aria-label': 'In the book', onpointerdown: (e) => { if (!e.target.closest('button')) e.preventDefault(); } }, words, acts); room.root.append(box); let on = null, shut = null, drew = '';
  const act = (word, fn) => h('button', { type: 'button', class: 'word', onclick: fn }, word);
  function look() {
    const view = room.view(); if (dead || !view) return; const r = view.state.selection.main, here = view.hasFocus || box.contains(document.activeElement); let m = null, w = null;
    if (here && r.empty) for (const x of view.state.field(marks)) { if (x.state !== 'changed') continue; const y = wordsBefore(view.state, x); if (y && r.head >= y.from && r.head <= y.to) { m = x; w = y; break; } }
    if (!m) { shut = null; on = null; box.hidden = true; return; } if (shut === m.raw) return; on = m; const mine = view.state.sliceDoc(w.from, w.to).replace(/^\s*>\s?/gm, '');
    const now = [m.raw, m.book, mine].join('\n');
    // Drawn anew only when it says something else: the button you are pressing must still be there when you let go.
    if (now !== drew) { drew = now; words.replaceChildren(...unlike(mine, m.book).flatMap(([t, new_], i) => [i ? ' ' : '', new_ ? h('mark', null, t) : t])); acts.replaceChildren(act('Read', () => read(on)), act('Put right', () => right(on))); } if (box.hidden) box.style.visibility = 'hidden'; box.hidden = false; place(view);   // seen once it is in its place
  }
  function place(view) { view.requestMeasure({ key: box, read: () => { const w = on && wordsBefore(view.state, on); return { c: w && view.coordsAtPos(w.to), t: w && view.coordsAtPos(w.from), r: room.root.getBoundingClientRect(), s: view.contentDOM.getBoundingClientRect(), H: box.offsetHeight }; }, write: ({ c, t, r, s, H }) => { if (box.hidden || !c || !t) return; const over = c.bottom + 6 + H > r.bottom - 60; box.style.visibility = c.bottom < r.top || t.top > r.bottom ? 'hidden' : ''; box.style.left = s.left - r.left + 'px'; box.style.top = (over ? t.top - H - 6 : c.bottom + 6) - r.top + 'px'; } }); }
  function right(m) { const view = room.view(), now = view.state.field(marks).find((x) => x.from === m.from && x.raw === m.raw), w = now && wordsBefore(view.state, now); if (!w) return; const yours = view.state.sliceDoc(w.from, w.to).replace(/^\s*>\s?/gm, ''), stop = w.block && !/[.,]$/.test(yours) && STOPPED.test(view.state.sliceDoc(w.to, view.state.doc.lineAt(w.to).to)), book = fitted(yours, m.book).replace(stop ? /[.,]$/ : /$^/, ''), insert = w.block ? book.split('\n').map((l) => (l.trim() ? '> ' + l : '>')).join('\n') : book; view.dispatch({ changes: { from: w.from, to: w.to, insert }, selection: { anchor: w.from + insert.length }, annotations: isolateHistory.of('full'), userEvent: 'input.quote' }); view.focus(); ask(0); }
  function read(m) { if (!title(m)) return room.say('The book is not in your Library.'); box.hidden = true; room.readAt(m.work, { ...m, ...m.now }); }   // where they stand now: the book may have been read in again

  // ---- taking one in ----
  // Within the line when it is short, on its own when it is long or verse. The book becomes a source by being quoted.
  // It goes where you were when you asked for it, also when you have written on meanwhile.
  // Words that were chosen for it to replace are let be once you have changed them yourself: then it only goes in before them.
  const aims = new Set(), carry = (a, changes) => { let yours = false; if (a.from < a.to) changes.iterChangedRanges((from, to) => { if (from < a.to && to > a.from) yours = true; }); const from = changes.mapPos(a.from, a.from < a.to && !yours ? 1 : -1); a.to = yours ? from : changes.mapPos(a.to, -1); a.from = from; };
  async function take(what) { const sel = room.view()?.state.selection.main, aim = sel && { from: sel.from, to: sel.to }; if (aim) aims.add(aim); try { return await put(what, aim); } finally { aims.delete(aim); } }
  async function put({ text, work, textId, block, start, over = false, or = null }, aim) { // over: in place of what is chosen; or: what to do when it cannot be
    let key, mark = '', page = '', chapter = ''; try {
      key = (await room.api('POST', '/api/works/' + encodeURIComponent(work.id) + '/source')).source.id;
      const t = await room.A.loadText?.(textId).catch(() => null), b = t?.blocks?.find((x) => x.id === block), from = start ?? b?.text?.indexOf(text.split('\n')[0]) ?? -1; if (from >= 0) page = pageOf(b, from, from + text.split('\n')[0].length);
      if (t && !page) { await room.A.loadWorkTexts?.(work.id).catch(() => null); chapter = chapterOf(t, (room.A.texts || []).filter((x) => x.workId === work.id), [work.title, work.short]); }
      // Words from more than one paragraph have no single line to go back to: they are cited, and not followed.
      try { mark = (await room.api('POST', '/api/scholar/quotations/copy', { workId: work.id, textId, blockId: block, quote: text, ...(page ? { page } : {}), sourceId: key, manuscriptId: room.id })).marker; } catch (e) { if (e.status !== 400) throw e; }
    } catch (e) { return or ? or(aim) : room.say('It could not be quoted. ' + e.message); }
    const view = room.view(); if (dead || !view) return; const state = view.state, long = /\n/.test(text) || text.split(/\s+/).length > 40, chosen = aim || state.selection.main, stayed = chosen.to === state.selection.main.to,
      // A whole paragraph chosen reaches to the next one: what lies between them stays.
      sel = over ? { from: chosen.from, to: chosen.from + state.sliceDoc(chosen.from, chosen.to).replace(/\n\s*$/, '').length } : chosen, s = section(state, indexAt(state, sel.to)); if (s.kind !== 'chapter') return room.say('A part has no text of its own.');
    let at = sel.to, gap = '', insert, from = over && !long ? Math.max(s.body, sel.from) : null; const instead = over && long && sel.from >= s.body && sel.to > sel.from ? { from: sel.from, to: sel.to } : null; const titled = at < s.body; if (titled) ({ at, gap } = opened(state, s)); const cite = `[@${key}${page || chapter ? ', ' + (page || chapter) : ''}]${mark}`;
    if (long) { gap = ''; if (!titled) at = Math.max(s.body, state.doc.lineAt(at).to); const left = instead?.to === at ? instead.from : at, before = state.sliceDoc(Math.max(s.body, left - 2), left), after = state.sliceDoc(at, Math.min(s.end, at + 200)); insert = (left === s.body || before === '\n\n' ? '' : before.endsWith('\n') ? '\n' : '\n\n') + text.trimEnd().split('\n').map((l) => (l.trim() ? '> ' + l : '>')).join('\n') + ' ' + cite + (/^(\n?$|\n[^\S\n]*(\n|$))/.test(after) ? '' : after[0] === '\n' ? '\n' : '\n\n'); }
    else insert = (/[\p{L}\p{N},;:.!?)\]>”’*_]/u.test(state.sliceDoc(Math.max(s.body, (from ?? at) - 1), from ?? at)) ? ' ' : '') + `“${text}” ${cite}`;
    if (from === null || from > at) from = at; const end = from + insert.trimEnd().length - (instead ? instead.to - instead.from : 0); view.dispatch({ changes: [...(instead ? [instead] : []), { from, to: at, insert: insert + gap }], ...(stayed ? { selection: { anchor: end } } : {}), annotations: isolateHistory.of('full'), userEvent: 'input.quote', scrollIntoView: true }); view.focus(); room.announce?.(`Quoted from ${work.title}: ${quoted(text)}`); room.taken?.(); ask(0);
  }
  const press = EditorView.domEventHandlers({ mousedown(e, view) { const el = e.target.closest?.('.ed-from'); if (!el || e.button) return false; const m = view.state.field(marks).find((x) => x.from === Number(el.dataset.at)); if (!m) return false; e.preventDefault(); read(m); return true; } });
  // What you copied with its citation comes in as a quotation. Without its dress (Ctrl Shift V) it is the words alone.
  const paste = Prec.highest(EditorView.domEventHandlers({ paste(e, view) {
    const data = e.clipboardData, plain = data?.getData('text/plain'), x = plain && data.getData('text/html') && citedCopy(plain), work = x && room.A.works?.find((w) => w.id === x.workId), st = view.state, r = st.selection.main, s = section(st, indexAt(st, r.from));
    // The last paragraph chosen with three clicks reaches to the name of what follows, but none of it is meant.
    const next = s && r.to > s.end && r.from >= s.body && section(st, s.i + 1), upTo = next && r.to <= next.name ? s.end : r.to;
    if (!work || st.readOnly || s?.kind !== 'chapter' || (!r.empty && r.from < s.body) || upTo > s.end) return false;
    e.preventDefault(); if (upTo !== r.to) view.dispatch({ selection: { anchor: r.from, head: upTo } }); take({ ...x, work, over: true, or: (aim) => { if (dead || !room.view()) return; const words = plain.replace(/\r\n?/g, '\n'), now = view.state.selection.main, home = section(view.state, indexAt(view.state, aim.to)), titled = home?.kind === 'chapter' && aim.to < home.body, go = titled ? opened(view.state, home).at : aim.from, insert = view.state.toText(titled ? words.trimEnd() + (view.state.sliceDoc(go, home.end).trim() ? '\n\n' : '') : words); view.dispatch({ changes: { from: go, to: titled ? go : aim.to, insert }, ...(now.from === aim.from && now.to === aim.to ? { selection: { anchor: go + (titled ? words.trimEnd().length : insert.length) } } : {}), userEvent: 'input.paste', scrollIntoView: true }); } }); return true;
  } }));
  // Whose words the caret stands in, or just after.
  const around = (state) => { const r = state.selection.main; return state.field(marks).find((m) => { const w = wordsBefore(state, m); return r.head >= (w ? w.from : m.from) && r.head <= m.to; }); };
  // The mark goes with the words: Backspace after it is meant for what is before it. A citation there is opened.
  const keys = Prec.highest(keymap.of([
    { key: 'Backspace', run: (v) => { const r = v.state.selection.main, m = r.empty && v.state.field(marks).find((x) => x.to === r.head); if (!m) return false; const cited = /\[[^[\]]*@[^[\]]*\]$/.test(v.state.sliceDoc(v.state.doc.lineAt(m.from).from, m.from)); v.dispatch({ selection: { anchor: m.from - (cited ? 1 : 0) } }); return cited; } },
    { key: 'Alt-Enter', run: (v) => { const m = around(v.state); if (!m) return false; read(m); return true; } },
    { key: 'Tab', run: () => { if (box.hidden) return false; acts.firstChild.focus(); return true; } },
    { key: 'Escape', run: () => { if (box.hidden) return false; shut = on.raw; box.hidden = true; return true; } },
  ]));
  box.addEventListener('keydown', (e) => { if (e.key === 'Tab') along(e, acts, room.view()); else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut = on?.raw; box.hidden = true; room.view().focus(); } });
  box.addEventListener('focusout', () => setTimeout(look));   // gone on to somewhere else
  const watch = ViewPlugin.fromClass(class { update(u) { if (u.docChanged) { for (const a of aims) carry(a, u.changes); ask(); } if (u.docChanged || u.selectionSet || u.focusChanged) queueMicrotask(look); else if (u.geometryChanged && !box.hidden) place(u.view); } });
  return {
    extensions: [marks, shown, keys, press, paste, watch], start: () => ask(0), take, get open() { return !box.hidden; },
    // The quotation a citation belongs to, which ends where its mark begins.
    after: (pos) => { const m = room.view()?.state.field(marks).find((x) => x.from === pos); if (m && title(m)) { read(m); return true; } return false; },
    destroy() { dead = true; clearTimeout(timer); box.remove(); },
  };
}
