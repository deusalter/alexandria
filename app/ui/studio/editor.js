// The Studio's editor: one CodeMirror over the whole manuscript. It knows nothing of the archive or of the page around it.
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from '../vendor/codemirror/state.js';
import { EditorView, ViewPlugin } from '../vendor/codemirror/view.js';
import { history, historyField, redo, undo } from '../vendor/codemirror/commands.js';
import { copied, fresh, indexAt, manuscript, named, orderSelectionAfter, propsEnd, section, sectionOf, sections, structural } from './text.js';
import { markdownOf } from '../js/from-html.js';
import { beginIn } from './blank.js';
import { beginning, below, ending, renamed, standing } from './caret.js';
import { citesOf, follow, leaving } from './carry.js';
import { setting } from './setting.js';
import { htmlOf, OURS } from './to-html.js';
import { curl, keys } from './keys.js';
import { stray } from './stray.js';

const STEPS = 2000;                                  // how far back undo goes: every pause ends a step, so a day of writing has many hundreds
const LIMIT = 3.5e6;                                 // what is kept of the undo history, in characters

// A press on the page. A hand is never quite still: until it has travelled this far it is a click, and the caret goes
// there and chooses nothing.
const FAR = 4;
const clicks = EditorView.domEventHandlers({ mousedown(e, view) {
  if (e.button) return false; const win = view.dom.ownerDocument.defaultView;
  const moved = (m) => { if (m.buttons & 1 && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < FAR) m.stopImmediatePropagation(); else over(); };
  const over = () => { win.removeEventListener('mousemove', moved, true); win.removeEventListener('mouseup', over, true); };
  win.addEventListener('mousemove', moved, true); win.addEventListener('mouseup', over, true); return false;
} });
// Beside the lines the browser would choose by itself, and know nothing of this: such a press is one on the line next to it.
const beside = ViewPlugin.define((view) => {
  const box = view.scrollDOM, down = (e) => {
    if (e.target !== box || e.button || e.defaultPrevented) return; const x = e.clientX - box.getBoundingClientRect().left - box.clientLeft; if (x < 0 || x >= box.clientWidth) return;   // the scrollbar
    e.preventDefault(); view.contentDOM.dispatchEvent(new MouseEvent('mousedown', e));
  };
  box.addEventListener('mousedown', down); return { destroy: () => box.removeEventListener('mousedown', down) };
});
// A line the caret leaves out of sight is measured by guess again. The editor only makes up for that, and holds the page
// where it was, when it has something else to measure: else all you see would slide away under the button.
const still = { key: 'still', read() {} };
const stays = EditorView.updateListener.of((u) => { if (u.selectionSet) u.view.requestMeasure(still); });

// The air around the name of a chapter is empty page, and no part of the name: under it you are in the words that begin
// there, above it in the last of the chapter before. What you write next must never become part of a name.
function inAir(view, y) {
  const st = view.state, block = view.lineBlockAtHeight(y - view.documentTop), i = indexAt(st, block.from), s = section(st, i); if (!s || st.doc.lineAt(block.from).from !== s.pos) return null;
  const at = view.domAtPos(s.name).node, line = (at.nodeType === 1 ? at : at.parentElement)?.closest('.cm-line'); if (!line) return null; const r = line.getBoundingClientRect(), css = getComputedStyle(line);
  if (y > r.bottom - parseFloat(css.paddingBottom)) return s.kind === 'chapter' ? beginIn(st, s) ?? beginning(st, s) : null;
  const before = y < r.top + parseFloat(css.paddingTop) && section(st, i - 1); return before && before.kind === 'chapter' ? ending(st, before) : null;
}
const airs = EditorView.mouseSelectionStyle.of((view, e) => {
  if (e.button) return null; const there = inAir(view, e.clientY); if (there == null) return null; let start = e.shiftKey ? view.state.selection.main.anchor : there;
  return {
    get: (now) => EditorSelection.single(start, inAir(view, now.clientY) ?? view.posAtCoords({ x: now.clientX, y: now.clientY }, false)),
    update(u) { if (u.docChanged) start = u.changes.mapPos(start); },
  };
});

export const presses = [clicks, beside, stays, airs];

// Words that come in where a chapter has its name. Which of them become the name is decided in text.js. A name is printed
// wherever the book goes, so what somebody said beside it in the other program never goes into it, nor the sign of a heading:
// the text comes in without them, and then they are put where they belong, in the same step.
function atName(view, s, text) {
  const st = view.state, cut = text.indexOf('\n\n'), first = cut < 0 ? text : text.slice(0, cut), notes = []; let gone = 0;
  const bare = first.replace(/<!--[\s\S]*?-->/g, (note, at) => { notes.push({ note, at: at - gone }); gone += note.length; return ''; }), line = bare.replace(/^#{1,3} /, '').split('\n')[0].trim();
  const tr = st.update(st.replaceSelection(st.toText(bare + (cut < 0 ? '' : text.slice(cut)))), { userEvent: 'input.paste' }), now = tr.state, more = [], called = (x) => !!x && x.title.includes(line);
  const own = sectionOf(now, s.kind, s.n), there = section(now, indexAt(now, now.selection.main.head)), it = !called(own) && called(there) ? there : own;   // begun at the end of a chapter, the choice may run into the next name
  if (it) {
    const sign = /^#{1,3} /.exec(bare)?.[0], from = sign ? it.title.indexOf(sign + line) : -1; if (from >= 0) more.push({ from: it.name + from, to: it.name + from + sign.length });
    const at = !notes.length || called(it) ? -1 : now.doc.toString().indexOf(bare, s.pos); if (at >= 0) for (const x of notes) more.push({ from: at + x.at, insert: x.note });
    else if (notes.length) {
      const home = it.kind === 'chapter' ? it : section(now, it.i + 1), to = home?.kind === 'chapter' && home.body > home.head ? Math.min(home.end, propsEnd(now, home) ? propsEnd(now, home) + 1 : home.body) : -1;
      if (to >= 0) more.push({ from: to, insert: now.toText(notes.map((x) => x.note).join('') + (/^(\s*$|#|>|\s*(-|\d+\.) |\||\*\s?\*\s?\*|\[\^[^\]\s]+\]:)/.test(now.doc.lineAt(to).text) ? '\n\n' : '')) });
    }
  }
  // Where several paragraphs became one name, their remarks go to the words after it too.
  const before = new Set(sections(st).map((x) => x.title)); for (const x of sections(now)) if (!before.has(x.title)) for (const m of x.title.matchAll(/<!--[\s\S]*?-->/g)) { more.push({ from: x.name + m.index, to: x.name + m.index + m[0].length }); const home = sections(now).find((y) => y.i >= x.i && y.kind === 'chapter' && y.body > y.head); if (home) more.push({ from: home.body, insert: now.toText(m[0] + '\n\n') }); }
  const last = now.changes(more); view.dispatch({ changes: tr.changes.compose(last), selection: { anchor: last.mapPos(now.selection.main.head, -1) }, annotations: structural.of(true), userEvent: 'input.paste', scrollIntoView: true });
}
// What you paste out of another program keeps its italics, headings, quotations and footnotes. Ctrl Shift V brings the words alone.
const pasted = Prec.high(EditorView.domEventHandlers({ paste(e, view) {
  const data = e.clipboardData, st = view.state, html = data?.getData('text/html') || '', text = !st.readOnly && !html.includes(OURS) && markdownOf(html, data?.getData('text/plain')); if (!text) return false; const { from, to } = st.selection.main, s = section(st, indexAt(st, from));
  if (s && (from <= s.head || to > s.end)) return e.preventDefault(), atName(view, s, text), true;
  // A heading, a quotation, a list, a table or a break has lines of its own, also where it comes into the middle of a paragraph.
  const OWN = /<li\b|mso-list:/i.test(html) ? /^(#{1,3} |> |\s*(-|\d+\.) |\| |\*\s?\*\s?\*$)/ : /^(#{1,3} |> |\| |\*\s?\*\s?\*$)/, all = text.replace(/(\n+\[\^\d+\]: .*(\n+    .*)*)+$/, '').split('\n'), line = st.doc.lineAt(to);
  const before = OWN.test(all[0]) && st.sliceDoc(st.doc.lineAt(from).from, from).trim() ? '\n\n' : '', behind = OWN.test(all.at(-1)) && st.sliceDoc(to, line.to).trim() ? '\n\n' : '';
  e.preventDefault(); view.dispatch(st.replaceSelection(st.toText(before + text + behind)), { userEvent: 'input.paste', scrollIntoView: true }); return true;
} }));

// What you copy, cut or drag out is Markdown, as before, and beside it the same set in type for programs that take that.
// cites(state): the citations as they print, each with its place.
function dressed(view, left, cites) {
  const dress = (e) => {
    const data = e.clipboardData || e.dataTransfer, it = left(); if (!it || !data?.getData('text/plain')) return; const r = it.state.selection.main, gone = new Map(), s = section(it.state, indexAt(it.state, r.from));
    let text = leaving(it.text, it.state, (x) => copied(named(x)), (i, ids) => gone.set(i, ids)); if (s && r.from <= s.name && r.to > s.head && s.title.trim()) text = '# ' + text.replace('\n', '\n\n');   // the caret stands behind the mark of the first name
    const html = htmlOf(text, citesOf(cites?.(it.state) || [], it.state, gone)); if (html) data.setData('text/html', html);
  };
  for (const name of ['copy', 'cut', 'dragstart']) view.dom.addEventListener(name, dress);
}

// o: { parent, doc (from join), undo (from packUndo) or null, newN (the number of a new chapter), label, unnamed, refs, cite, cites, curl, lang, onChange(update), extensions }
export function makeEditor(o) {
  const quotes = new Compartment(); let left = null;
  const make = (was) => EditorState.create({ doc: o.doc, selection: was?.selection && EditorSelection.fromJSON(was.selection), extensions: [
    stray, standing, renamed, follow, below, manuscript, o.newN ? fresh.of(o.newN) : [], history({ newGroupDelay: 700, minDepth: STEPS }), was ? historyField.init((st) => historyField.spec.fromJSON(was.history, st)) : [], keys, presses, pasted, quotes.of(curl.of(o.curl ?? true)), setting(o),
    EditorView.lineWrapping, EditorView.perLineTextDirection.of(true), EditorView.contentAttributes.of({ class: 'ed', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'The manuscript', ...(o.lang ? { lang: o.lang } : {}) }),
    EditorView.clipboardOutputFilter.of((text, state) => { left = { text, state }; return leaving(text, state); }), EditorView.updateListener.of((u) => o.onChange?.(u)), o.extensions || [],
  ] });
  let state; try { state = make(o.undo); if (o.undo) for (const step of [undo, redo]) step({ state, dispatch(tr) { tr.newDoc.lines; } }); } catch { state = make(null); }   // a history that does not fit is dropped, never the words
  state = state.update({ selection: state.selection, annotations: Transaction.addToHistory.of(false) }).state;   // the caret begins where it may stand
  const view = new EditorView({
    state,
    parent: o.parent,
    dispatchTransactions(trs, v) {
      const last = trs.at(-1), safe = last && orderSelectionAfter(last);
      v.update(safe ? [...trs, last.state.update({ selection: safe, scrollIntoView: last.scrollIntoView, annotations: Transaction.addToHistory.of(false) })] : trs);
    },
  }); dressed(view, () => { const it = left; left = null; return it; }, o.cites);
  return { view, get state() { return view.state; }, dispatch: (...t) => view.dispatch(...t), setCurl: (yes) => view.dispatch({ effects: quotes.reconfigure(curl.of(yes)) }), focus: () => view.focus(), destroy: () => view.destroy() };
}

// The undo history as it is kept between sittings: the oldest steps go first when it grows too long.
export function packUndo(state) {
  const { history: h, selection } = state.toJSON({ history: historyField }); let { done, undone } = h, size = JSON.stringify(h).length;
  while (size > LIMIT && done.length > 1) { const cut = Math.ceil(done.length / 4); done = done.slice(cut); size = JSON.stringify({ done, undone }).length; }
  return size > LIMIT ? null : { selection, history: { done, undone } };
}
