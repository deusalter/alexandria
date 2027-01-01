// While you write: when you pause, one passage of your own books and notes may come to stand beside the paragraph you are
// in, on a thread. Mostly nothing does. It takes only room that is free, never moves the page, does not change while you
// type, and goes with the paragraph or with Esc. Your agent is asked only after your yes, and that is asked for once, at the
// foot of the page, when a chapter has grown and you have rested for a while.
import { StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView } from '../vendor/codemirror/view.js';
import { chapterId } from '../js/address.js';
import { keyed } from '../js/commands.js';
import { h } from '../js/dom.js';
import { textOf } from '../reader/set.js';
import { pictureIn } from '../studio/picture.js';
import { indexAt, section } from '../studio/text.js';
import { blank } from './withheld.js';

// Whether there is such a thing at all. You turn it off under Type.
export const READY = true;

const REST = 2500, BREATH = 700, GAP = 10, SIDE = { agrees: 'for', contradicts: 'against' }, KEEP = 200;
const WIKI_TEXT = /!?\[\[(?:[^\[\]\n|]*\|)?([^\[\]\n|]+)\]\]/g;
const plainWiki = (text) => String(text || '').replace(WIKI_TEXT, (_, label) => label.slice(label.split('#')[0].lastIndexOf('/') + 1).replace(/#\^[\w-]+$/, ''));
// Words of any script, also where no space parts them. Little words of Latin script do not count.
const CUT = new Intl.Segmenter(undefined, { granularity: 'word' }), wordsOf = (t) => new Set([...CUT.segment(t.toLowerCase())].filter((s) => s.isWordLike && !/^[a-z0-9]{1,2}$/.test(s.segment)).map((s) => s.segment));
// The sentence of yours that an open slip is about, underlined as lightly as can be, as long as it says what it said.
const SAID = Decoration.mark({ class: 'near-said' }), setSaid = StateEffect.define();
const said = StateField.define({ create: () => Decoration.none, provide: (f) => EditorView.decorations.from(f),
  update(d, tr) { if (tr.docChanged) { let hit = false; d.between(0, 1e9, (from, to) => { if (tr.changes.touchesRange(from, to)) hit = true; }); d = hit ? Decoration.none : d.map(tr.changes); } for (const e of tr.effects) if (e.is(setSaid)) d = e.value ? Decoration.set([SAID.range(e.value.from, e.value.to)]) : Decoration.none; return d; } });

/** Whether two texts are one paragraph, before and after more was written in it: most words of the shorter are in the longer. */
export function samePlace(a, b) { const x = wordsOf(a), y = wordsOf(b), [few, many] = x.size < y.size ? [x, y] : [y, x]; if (!few.size) return false; let n = 0; for (const w of few) if (many.has(w)) n++; return n / few.size >= .6; }
// The paragraph that holds these lines: as far as words stand line upon line, within its chapter.
function reach(state, s, from, to) {
  const doc = state.doc; let a = doc.lineAt(from), b = doc.lineAt(to); if (a.text.trim()) while (a.from > s.body && doc.line(a.number - 1).text.trim()) a = doc.line(a.number - 1); if (b.text.trim()) while (b.to < s.end && doc.line(b.number + 1).text.trim()) b = doc.line(b.number + 1); return [a, b];
}
/** The paragraph the caret is in, when it is one of your own: { from, to, text, n } */
export function paragraph(state) {
  const r = state.selection.main, s = section(state, indexAt(state, r.head)); if (!r.empty || !s || s.kind !== 'chapter' || r.head < s.body || !state.doc.lineAt(r.head).text.trim()) return null;
  const [a, b] = reach(state, s, r.head, r.head), text = state.sliceDoc(a.from, b.to); return /^(?:#|>|\[\^[^\]]+\]:|\s*[*_-](?:\s*[*_-]){2,}\s*$)/.test(text) || pictureIn(a.text) ? null : { from: a.from, to: b.to, text, n: s.n };
}
// What of it may be sent. A note to yourself with an empty line in it is torn here, and half of it looks like your words.
function told(state, p) {
  const s = section(state, indexAt(state, p.from)), a = p.from - s.pos, b = a + p.text.length;
  return blank(state.sliceDoc(s.pos, s.end), (from, to) => from >= a && to <= b).slice(a, b).slice(0, 6000);
}
/** The first free place of this height from `top` on that begins above `last`. taken: [[top, bottom]]. Or null. */
export function freeAt(top, last, height, taken) {
  let y = top; for (const [a, b] of [...taken].sort((p, q) => p[0] - q[0])) if (y + height + GAP > a && y < b + GAP) y = b + GAP; return y <= last ? y : null;
}
// You are asked for your yes once, and never on a page you have only begun; after that it stands in Settings alone. It counts
// once you have had the time to read it, with the window in front, or have put it away.
const LONG = 30000, GROWN = 1000, STOOD = 4000, WRITES = 8000, AGAIN = 800;   // LONG: how long you rest before it comes. GROWN: how many words its chapter has
const END = /[.!?…。！？]["”’»)\]*_]*$/, last = (s) => s.trimEnd().match(/\S+$/)?.[0], first = (s) => s.trimStart().match(/^\S+/)?.[0];
/** Where a sentence of yours stands, word for word and with nothing written on to it, or -1. was: the paragraph it was read in, at: where it stood there. */
export function standsAt(words, was, at, now) {
  for (let i = now.indexOf(words); i >= 0; i = now.indexOf(words, i + 1)) { const a = now.slice(0, i), b = now.slice(i + words.length); if ((!a.trim() || END.test(a.trimEnd()) || last(a) === last(was.slice(0, at))) && (!b.trim() || END.test(words) || first(b) === first(was.slice(at + words.length)))) return i; } return -1;
}
/** The words around a quotation, as whole sentences where they are near: [before, after]. */
export function around(text, start, end) {
  const before = text.slice(0, start), after = text.slice(end), a = Math.max(0, before.length - 180), s = a ? before.slice(a).replace(/^.*?[.!?]["”’)]*\s+|^\S*\s+/s, '') : before, t = after.length > 180 ? after.slice(0, 180).replace(/(?<=[.!?]["”’)]*)\s+[^.!?]*$|\s+\S*$/s, '') : after; return [s, t];
}

/** As much of a quotation as fits(text) allows: whole sentences or as far as a comma where that keeps most of it, and never a part of a word. */
export function cutTo(text, fits) {
  if (fits(text)) return text; let ends = [...text.matchAll(/\s+/g)].map((m) => m.index); if (ends.length < text.length / 30) ends = [...CUT.segment(text)].filter((s) => s.isWordLike && s.index).map((s) => s.index);   // scripts that put no space between words
  const said = (n) => { return text.slice(0, n).replace(/[\s,;:–—-]+$/, '') + ' …'; }; let lo = 0, hi = ends.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fits(said(ends[mid]))) lo = mid; else hi = mid - 1; }
  const most = ends[lo] ?? 0, at = (re) => ends.slice(0, lo + 1).findLast((n) => n >= most * .6 && re.test(text.slice(0, n))); return said(at(/[.!?。！？]["”’)]*$/) ?? at(/[,;:、，；]$/) ?? most);
}
/** How a book may be named where there is little room, the best first. The last may take a second line; none is ever cut. */
export function names(author, title) {
  const plain = (s) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, ''), first = /^[\p{L}\p{N}]+/u.exec(plain(title || ''))?.[0], its = author && first?.length > 2 && plain(author.replace(/(?<!\p{L})\p{Ll}+/gu, '')).match(/[\p{L}\p{N}]+/gu)?.includes(first), short = (title || '').split(/[:;(]|, (?=and |or )/)[0].trim();
  return [...new Set([its ? '' : [author, title].filter(Boolean).join(', '), title, short].filter(Boolean))];
}

// room: { yes: { asks(agent), whileWriting(), setWhileWriting(change) }, id, A, api, go, store, agentName, view(), sides(), narrow(), readAt(workId, { text, block, start, end }), quote(q), say(text), busy() }
export function makeNear(room) {
  const key = 'near.' + room.id; let timer = 0, sign = 0, dead = false, typed = 0, here = null, stand = null, flight = null, asked = [], quiet = false, wish = false, question = null, resting = 0, it = null, el = null, thread = null, whole = false, dy = 0, none = false, away = [];   // wish: you are to be asked for your yes. question: { whom, up(), must, stands }, once it stands at the foot
  // here: the paragraph you are in. stand: { p, went }, the one that has a slip beside it. flight: { p, went, ac }, the one that is asked about.
  // Each is this paragraph, or the one you have just finished (went: you have gone on into the next).
  const on = () => READY && !none && room.store.get('type.studio', {}).near !== false, fresh = (p) => p && { ...p };
  const kept = () => room.store.get(key, []), put = (list, x) => [...list, { ref: x.ref, beside: stand.p.text.slice(0, 600) }].slice(-KEEP);
  const not = (text) => [...new Set([...kept(), ...away].filter((x) => samePlace(x.beside, text)).map((x) => x.ref))];

  function under(on) { for (const x of room.sides()?.P?.items.right || []) x.el.classList.toggle('under-near', !!on?.(x.el.getBoundingClientRect())); }   // a footnote the open slip would cut in two steps aside
  let shut = []; const closed = () => { whole = false; for (const go of shut.splice(0)) go(); };   // shut: what waits until the slip you have opened is closed
  function take() { under(); if (el) line(null); el?.remove(); thread?.remove(); el = thread = it = null; closed(); }
  function drop() { stand = null; take(); }
  function halt() { flight?.ac.abort(); flight = null; }
  function leave() { clearTimeout(timer); here = null; quiet = false; halt(); drop(); }
  // Its end is that of its words: Enter takes a space after them away, and what stood behind the space would be on the new line.
  const map = (p, u) => { if (p) { const end = p.from + u.startState.sliceDoc(p.from, p.to).trimEnd().length; p.from = u.changes.mapPos(p.from, 1); p.to = Math.max(p.from, u.changes.mapPos(end, -1)); } };
  // Parted by an empty line, it is the part that has most of its words.
  function parted(p, state) {
    const text = state.sliceDoc(p.from, p.to), parts = [...text.matchAll(/(?:[^\n]*\S[^\n]*(?:\n|$))+/g)]; if (parts.length < 2) return; const its = wordsOf(p.text), much = (m) => [...wordsOf(m[0])].filter((w) => its.has(w)).length;
    const m = parts.reduce((best, x) => (much(x) > much(best) ? x : best)); p.from += m.index; p.to = p.from + m[0].trimEnd().length;
  }
  // Your sentence keeps its place while you write around it, and is let go once it says something else. The agent has
  // read it as it was: its name and its side go too, when you pause, and are back when the sentence is.
  function reads(x, state) {
    const { from, to } = stand.p, now = state.sliceDoc(from, to), { s, was } = x.read, words = s && was.slice(s.start, s.end), at = words ? standsAt(words, was, s.start, now) : -1;
    x.said = at < 0 ? null : { from: from + at, to: from + at + words.length }; return words ? at >= 0 : now.trimEnd().slice(0, 6000) === was;
  }
  function moved(u) { if (!it?.read || !stand) return; const signs = reads(it, u.state); if (signs === it.signs) return; it.signs = signs; if (it.judged && it.agent) signed(it); }
  function signed(mine) { clearTimeout(sign); sign = setTimeout(() => { if (dead || it !== mine || !el) return; if (performance.now() - typed < BREATH) return signed(mine); draw(); settle(); }, 60); }
  // Whether you are in the paragraph it is about, or have gone on writing into the one directly after it.
  function by(x, state, wrote) {
    const at = state.selection.main.head, { p } = x; if (at >= p.from && at <= p.to) { x.went = false; return true; } if (at < p.from || !(x.went || wrote)) return false;
    const doc = state.doc; let a = doc.lineAt(at); if (a.text.trim()) while (a.from > p.to + 1 && doc.line(a.number - 1).text.trim()) a = doc.line(a.number - 1); x.went = !doc.sliceString(Math.min(p.to, a.from), a.from).trim(); return x.went;
  }
  // ---- your yes, asked for at the foot ----
  const before = () => { const x = room.store.get('near.asked', null); return !!x && typeof x === 'object' && Object.keys(x).length > 0; }, counts = (whom) => { if (!before()) room.store.set('near.asked', { [whom]: 1 }); };
  function stood(mine, ms = 0) { setTimeout(() => { if (dead || question !== mine || !mine.up()) return; if (!(document.hasFocus() && document.visibilityState === 'visible')) return until(() => stood(mine, ms)); ms += 250; if (ms >= STOOD) counts(mine.whom); else stood(mine, ms); }, 250); }
  // You are elsewhere: nothing looks again until you come back.
  function until(fn) { const once = new AbortController(); for (const what of ['focus', 'visibilitychange']) addEventListener(what, () => { once.abort(); fn(); }, { capture: true, passive: true, signal: once.signal }); }
  // It waits until the chapter has grown and you have rested. Where something else is said or open, it looks again when you go on.
  function rests() {
    clearTimeout(resting); resting = 0; if (!wish || dead) return; const left = LONG - (performance.now() - typed); if (left > 0) { resting = setTimeout(rests, left); return; }
    const view = room.view(), s = view && section(view.state, indexAt(view.state, view.state.selection.main.head)); if (!on() || !view?.hasFocus || !document.hasFocus() || room.busy() || room.saying() || s?.kind !== 'chapter' || room.words(s) < GROWN) return;
    wish = false; askYes();
  }
  async function askYes(must = false) {
    let now; try { now = await room.yes.whileWriting(); } catch { return; } if (dead || now.allowed !== null) return; const whom = now.agent;
    const up = room.say(room.yes.asks(whom), [{ word: 'Yes', fn: () => answer(mine, true) }, { word: 'No', fn: () => answer(mine, false) }], true), mine = question = { whom, up, must, stands: performance.now() }; if (must) counts(whom); else stood(mine);
  }
  function later() { counts(question.whom); room.hush(); question = null; }
  // A rest at the end of the paragraph you are writing, not in the middle of a thought.
  function wait(state) { clearTimeout(timer); if (here?.mine && !quiet && !/[\p{L}\p{N}]/u.test(state.sliceDoc(state.selection.main.head, here.to))) timer = setTimeout(() => ask(here), REST); }
  const local = room.nearbyNote(room, room.root, () => {
    const view = room.view(), p = view && paragraph(view.state);
    if (!p || !on() || !view.hasFocus) return null;
    return { ref: chapterId(room.id, p.n), text: p.text, at: p.from };
  }, source => {
    const view = room.view(), P = room.sides()?.P;
    if (!P || room.root.closest('.desk-host.only:not(.aside)') || room.narrow() || it || room.busy() || !on()) return;
    const line = view.coordsAtPos(source.at, 1);
    if (!line) return;
    const side = P.right.getBoundingClientRect(), page = view.scrollDOM.getBoundingClientRect();
    return { host: P.body, watch: P.right, left: side.left, width: side.width, top: line.top, start: page.top, end: page.bottom - 64, taken: P.items.right.map(x => x.el) };
  });
  function update(u) {
    if (u.docChanged || u.selectionSet || (u.focusChanged && u.view.hasFocus && !local.visible)) local.wait();
    else if (u.geometryChanged) local.move();
    if (!on()) { if (here || stand || flight) leave(); return; }
    if (wish && !resting && (u.docChanged || u.selectionSet)) resting = setTimeout(rests, LONG);
    if (u.docChanged && asking() && !question.must && performance.now() - question.stands > WRITES && !question.up().parentNode.contains(document.activeElement)) { room.hush(); question = null; }   // you write on: it stands in Settings
    if (u.docChanged) { map(here, u); for (const x of [stand, flight]) if (x) { map(x.p, u); const s = section(u.state, indexAt(u.state, x.p.from)); if (s) { const [a, b] = reach(u.state, s, x.p.from, Math.max(x.p.from, x.p.to)); x.p.from = a.from; x.p.to = b.to; } parted(x.p, u.state); } moved(u); typed = performance.now(); }
    const r = u.state.selection.main, inside = !u.docChanged && !r.empty && here && r.from >= here.from && r.to <= here.to;   // words chosen in the same paragraph: you are still there
    if ((u.docChanged || u.selectionSet) && !inside) {
      const p = paragraph(u.state), same = p && here && p.from <= here.to && p.to >= here.from && p.n === here.n, wrote = u.docChanged && u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete')), was = here;
      if (stand && !by(stand, u.state, wrote)) drop(); if (flight && !by(flight, u.state, wrote)) halt();
      if (!same) { clearTimeout(timer); const done = wrote && was?.mine && !quiet && r.head > was.to; quiet = false; here = p; if (done) ask({ ...was, text: u.state.sliceDoc(was.from, was.to) }, true); }
      else if (u.docChanged && p.text !== here.text) { clearTimeout(timer); here = { ...p, mine: here.mine }; }
      if (p && wrote && !quiet) { here.mine = true; wait(u.state); }
    }
    if (el && (u.docChanged || u.geometryChanged)) settle();
  }
  // One at a time. An agent takes a while: meanwhile you go on, and the answer comes beside the paragraph it is about. What
  // stands beside the one before it stays until then.
  async function ask(p, done) {
    p = p && { ...p, text: p.text.trimEnd() };
    const view = room.view(), beside = (x) => x && x.p.n === p.n && x.p.from <= p.to && x.p.to >= p.from; if (dead || !p || flight || whole || beside(stand) || !view?.hasFocus || room.narrow() || asked.includes(p.text)) return;
    const sent = told(view.state, p); if (wordsOf(sent).size < 8) return;
    const mine = flight = { p: { ...p }, went: !!done, ac: new AbortController() }, current = () => !dead && flight === mine, over = (next = true) => { if (!current()) return; flight = null; if (next) wait(room.view().state); }; asked = [...asked, p.text].slice(-40);
    let answer; try { answer = await room.api('POST', '/api/connections/while-writing', { paragraph: sent, manuscriptId: room.id, chapterId: chapterId(room.id, p.n), dismissedRefs: not(p.text) }, { signal: mine.ac.signal }); } catch (e) { if (e.status === 404) none = true; if (mine.ac.signal.aborted) asked = asked.filter((x) => x !== p.text); return over(); }
    if (answer.agentSkippedReason === 'busy') { asked = asked.filter((x) => x !== p.text); if (!answer.items?.length) return over(false); }   // the next pause asks again
    const found = answer.items?.[0]; if (!found) { if (answer.asks && !before()) { wish = true; if (!resting) rests(); } return over(); }
    let rest = ['', '']; if (found.textId && found.blockId && found.kind === 'book') try { const t = await room.A.loadText(found.textId, { prefetch: false }), b = t.blocks.find((x) => x.id === found.blockId), text = b && textOf(b); if (text?.slice(found.start, found.end) === found.quote) rest = around(text, found.start, found.end); } catch { /* the words alone are enough */ }
    while (current() && (whole || performance.now() - typed < BREATH)) await new Promise((d) => (whole ? shut.push(d) : setTimeout(d, 60)));   // never while you type, nor over one you have opened
    if (!current()) return; flight = null; const q = mine.p, now = room.view().state.sliceDoc(q.from, q.to); if (local.reading || room.busy() || quiet || !samePlace(now, p.text)) return;
    local.clear(); drop(); stand = { p: q, went: mine.went };
    it = { ...found, rest, read: { s: found.sentence, was: sent } }; it.signs = reads(it, room.view().state); room.sides()?.place(); draw(); settle(true);   // the footnotes first: where one stood a moment ago is no reason to give up
    wait(room.view().state);
  }

  // ---- how it stands ----
  const from = () => [it.author, it.title].filter(Boolean).join(', '), word = (name, fn) => h('button', { type: 'button', class: 'word', onclick: (e) => { e.stopPropagation(); fn(); } }, name);
  const mine = () => it.provenance === 'human' || !it.title, named = () => (mine() ? [from()] : names(it.author, it.title));
  // After the update that is going on, never inside it.

  function line(yes) { const x = yes && it?.said; queueMicrotask(() => { const view = room.view(); if (dead || !view || (x && (!whole || it?.said !== x)) || (!x && !view.state.field(said, false)?.size)) return; view.dispatch({ effects: setSaid.of(x && x.to <= view.state.doc.length ? x : null) }); }); }
  // How it bears on the paragraph is said only by an agent that has read both, and signs it.
  function draw() {
    const held = el?.contains(document.activeElement), agent = it.signs && it.judged && it.agent, side = agent && SIDE[it.relation] || 'for', by = h('div', { class: 'near-by' }, h('span', { class: !whole && it.wraps ? 'wraps' : '' }, whole ? from() : it.name || from()), agent ? h('b', null, room.agentName(agent)) : null), cls = `near even ${side}${agent ? ' signed' : ''}${whole ? ' whole' : ''}`, P = room.sides()?.P; if (!P) return take();
    if (!el) { el = h('div'); thread = h('div', { class: 'near-thread', 'aria-hidden': 'true' }); P.body.append(thread, el); el.addEventListener('mousedown', (e) => { if (!whole) e.preventDefault(); }); el.addEventListener('click', () => { if (!whole) open(); }); el.addEventListener('keydown', keys); el.addEventListener('focusout', (e) => { if (whole && !el.contains(e.relatedTarget) && document.hasFocus()) fold(); }); }
    const shownQuote = plainWiki(it.quote);
    el.className = cls; if (agent) el.dataset.agent = agent; for (const [k, v] of Object.entries(whole ? { role: 'group', tabindex: '-1', 'aria-label': from(), title: '', 'aria-keyshortcuts': '' } : { role: 'button', tabindex: '-1', 'aria-label': `${from()}: ${shownQuote}`, ...keyed('Alt W') })) if (v) el.setAttribute(k, v); else el.removeAttribute(k);
    el.replaceChildren(...(whole ? [h('p', { class: 'near-words' }, it.rest[0] ? h('span', null, plainWiki(it.rest[0])) : null, shownQuote, it.rest[1] ? h('span', null, plainWiki(it.rest[1])) : null), by, h('div', { class: 'near-acts' }, word('Open', read), it.kind === 'book' && it.workId && it.textId ? word('Quote', quote) : null, word('Not this', never))] : [h('p', { class: 'near-words' }, it.short || shownQuote), by])); if (held) el.querySelector('button')?.focus({ preventScroll: true });
  }
  // The folded slip in this width: so many lines of its words, and a name that is whole.
  function fit(lines, width) {
    if (!el || whole) return; el.style.width = width + 'px'; const p = el.querySelector('.near-words'), s = el.querySelector('.near-by span'), high = parseFloat(getComputedStyle(p).lineHeight) * (lines + .5);
    it.short = cutTo(plainWiki(it.quote), (t) => { p.textContent = t; return p.offsetHeight < high; }); p.textContent = it.short; s.className = ''; it.name = named().find((t) => { s.textContent = t; return s.scrollWidth <= s.clientWidth; }); it.wraps = !it.name; s.textContent = it.name ||= named().at(-1); s.className = it.wraps ? 'wraps' : ''; it.lines = lines; it.width = width;
  }
  // The yes is for the agent you were asked about. If you have chosen another since, you are asked about that one, at once,
  // and a second click of the same hand is not a yes to it.
  const asking = () => question?.up() ? question : null;
  async function answer(q, yes) {
    question = null; if (yes && q.must && !(performance.now() - q.stands > AGAIN)) return askYes(true);
    try { await room.yes.setWhileWriting(yes ? { allowed: yes, agent: q.whom } : { allowed: yes }); } catch (e) { if (dead) return; if (e.status === 409) return askYes(true); room.say(e.message); return; }
    counts(q.whom); if (dead) return; room.view().focus(); if (!yes) return; asked = []; const p = paragraph(room.view().state); if (p) { here = { ...p, mine: true }; quiet = false; ask(here); }
  }
  // Beside its paragraph, where nothing else stands. A footnote that needs the place has it.
  function settle(first) {
    if (!el) return; const mine = it; if (first) { const w = Math.min(room.sides().P.right.getBoundingClientRect().width, 300); el.style.width = w + 'px'; if (w >= 150) { fit(2, w); it.low = el.offsetHeight; fit(3, w); } } room.view().requestMeasure({ key: keys, read: (view) => {
      if (!el || it !== mine || !stand) return null; const P = room.sides().P, body = P.body.getBoundingClientRect(), m = P.right.getBoundingClientRect(), a = view.coordsAtPos(stand.p.from, 1), b = view.coordsAtPos(Math.min(stand.p.to, view.state.doc.length), -1); if (!a || !b) return first ? { gone: true } : null; if (room.narrow() || m.width < 150) return { gone: true };
      let lines = it.lines; const top = a.top - body.top, end = b.bottom - body.top, page = view.scrollDOM.getBoundingClientRect(), H = el.offsetHeight, taken = P.items.right.filter((x) => x.el.isConnected && !x.el.hidden).map((x) => { const r = x.el.getBoundingClientRect(); return [r.top - body.top, r.bottom - body.top]; }), bottom = page.bottom - body.top - 64;
      if (first) { const from = Math.max(top, page.top - body.top + GAP); const place = (H) => { let y = freeAt(from, Math.max(top, end - 24, end > from ? from : 0), H, taken); if (y != null && y + H > bottom) { y = bottom - H; if (y + H < from || taken.some(([p, q]) => y < q + GAP && y + H + GAP > p)) y = null; } return y; }; let y = place(H); if (y == null && it.low < H) { y = place(it.low); lines = 2; } if (y == null) return { gone: true }; dy = y - top; }   /* near the foot of the page it stands a little higher */ else if (!whole && taken.some(([p, q]) => top + dy < q && top + dy + H > p)) return { gone: true };
      const y = top + dy; return { lines, x: m.left - body.left, w: m.width, top, end, y: whole ? Math.min(y, Math.max(page.top - body.top + GAP, bottom - H)) : y };
    }, write: (g) => { if (!g || !el || it !== mine) return; if (g.gone) { const held = el.contains(document.activeElement); drop(); if (held) room.view().focus(); return; } el.style.left = g.x + 'px'; const w = Math.min(g.w, 300); if (!whole && (w !== it.width || g.lines !== it.lines)) fit(g.lines, w); else el.style.width = w + 'px'; el.style.top = Math.round(g.y) + 'px'; Object.assign(thread.style, { left: g.x + 'px', top: Math.round(Math.min(g.top, g.y)) + 'px', height: Math.round(g.end - Math.min(g.top, g.y)) + 'px' }); el.classList.add('there'); thread.classList.add('there'); const o = whole && el.getBoundingClientRect(); under(o ? (r) => r.top < o.bottom && r.bottom > o.top : null); } });
  }

  // ---- what you do with it ----
  function open() { if (asking()) { question.up().focus({ preventScroll: true }); return true; } if (!it || !el) return false; whole = true; draw(); settle(); line(true); el.querySelector('button').focus({ preventScroll: true }); return true; }
  function fold() { if (!whole || !it) return; line(null); closed(); draw(); settle(); }
  function keys(e) {
    const all = [...el.querySelectorAll('button')], i = all.indexOf(document.activeElement), d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); room.view().focus(); fold(); } else if (d) { e.preventDefault(); e.stopPropagation(); all[(i + d + all.length) % all.length]?.focus(); }
    else if (e.key === 'Tab') { const to = i + (e.shiftKey ? -1 : 1); if (!all[to]) { e.preventDefault(); room.view().focus(); } }
  }
  const back = () => { room.view().focus(); drop(); };
  // You put it away. Beside the paragraph you are in, nothing else comes; if it stood beside the last one, what is looked for here still may.
  function still() { quiet = !stand?.went; }
  function read() { const x = it; if (x.kind === 'book' && x.workId) { room.view().focus(); fold(); room.readAt(x.workId, { text: x.textId, block: x.blockId, start: x.start, end: x.end }); } else room.go(x.open); }
  function quote() { const x = it, work = room.A.get(x.workId) || { id: x.workId }; still(); back(); room.quote({ text: x.quote, work, textId: x.textId, block: x.blockId }); }
  function never() { room.store.set(key, put(kept(), it)); still(); back(); }
  // Esc: this one goes, and nothing else comes beside this paragraph until you have been somewhere else.
  function hush(target) { if (asking() && (room.view().contentDOM.contains(target) || question.up().parentNode.contains(target))) { later(); room.view().focus(); return true; } if (!it || whole || !room.view().contentDOM.contains(target)) return false; away = put(away, it); still(); drop(); return true; }
  return { extensions: [said, EditorView.updateListener.of(update)], hush, open: () => (whole ? (room.view().focus(), fold(), true) : open()), holds: (target) => !!el?.contains(target), get up() { return !!it; }, get whole() { return whole; }, retune() { if (!on()) { local.clear(); leave(); } }, again() { local.move(); if (el) requestAnimationFrame(() => requestAnimationFrame(() => { if (el) settle(); })); }, destroy() { local.destroy(); dead = true; clearTimeout(resting); leave(); } };
}
