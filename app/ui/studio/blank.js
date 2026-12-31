// The chapter you stand in, while nothing is written in it, has your chapter templates lying under the caret.
// They are drawn, never text: nothing that counts, keeps, exports or copies the words sees them.
import { isolateHistory } from '../vendor/codemirror/commands.js';
import { EditorState, Prec, StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, keymap, WidgetType } from '../vendor/codemirror/view.js';
import { offer, OPEN, SPOT, withName } from '../js/mind/templates.js';
import { chapterId } from '../js/address.js';
import { api } from '../js/archive.js';
import { toast } from '../js/pieces.js';
import { h } from '../reader/set.js';
import { beginning, lets } from './caret.js';
import { bodyOf, indexAt, section, sectionOf, structural } from './text.js';

// The chapter at a place in the draft, while nothing is written in it.
function emptyAt(state, pos) {
  const s = section(state, indexAt(state, pos)); if (s?.kind !== 'chapter') return null;
  for (const piece of state.doc.iterRange(s.body, s.end)) if (piece.trim()) return null;   // the first word ends the look
  return s;
}
const emptyHere = (state) => emptyAt(state, state.selection.main.head);

// The templates that began chapters, their name left open. -> the chapter's number: { text, at }
const begins = StateEffect.define();
const begun = StateField.define({ create: () => new Map(), update: (was, tr) => { const more = tr.effects.filter((e) => e.is(begins)).map((e) => [e.value.n, e.value]); return more.length ? new Map([...was, ...more]) : was; } });
const said = (t, title) => withName(t, title.trim());

// A template goes into an empty chapter as one change, so one undo takes it back. here: the caret goes to the place it left for you
export function writeIn(view, s, text, at, { here = true, scrollIntoView = false } = {}) {
  const plain = (x) => x.replace(/\r\n?/g, '\n'), t = { n: s.n, text: plain(text), at: plain(text.slice(0, at)).length }, now = said(t, s.title);
  // A step of its own to take back: what you type straight after is not taken with it.
  view.dispatch({ changes: { from: s.body, to: s.end, insert: now.text }, ...(here && { selection: { anchor: s.body + now.at } }), effects: begins.of(t), scrollIntoView, userEvent: 'input.template', annotations: isolateHistory.of('full') });
}
// Where to begin in a chapter that says what its template wrote and nothing else; null in any other.
export function beginIn(state, s) {
  const t = s?.kind === 'chapter' && state.field(begun, false)?.get(s.n), now = t && said(t, s.title);
  return now && s.end - s.body === now.text.length && state.sliceDoc(s.body, s.end) === now.text ? s.body + now.at : null;
}
// Such a chapter's name stands where its template asks for it, as you write it, and one undo takes back both. A version
// brought back has a name and words of its own.
const named = EditorState.transactionFilter.of((tr) => {
  const st = tr.startState; if (!tr.docChanged || tr.annotation(structural) || !st.field(begun).size) return tr; const more = [];
  for (const t of st.field(begun).values()) {
    const s = sectionOf(st, 'chapter', t.n); if (beginIn(st, s) == null || tr.changes.touchesRange(s.body, s.end)) continue;
    const body = tr.changes.mapPos(s.body, -1), line = tr.newDoc.lineAt(body - 1).text, mark = st.sliceDoc(s.pos, s.name), was = s.title.trim(), now = line.slice(mark.length).trim(); if (was === now || !line.startsWith(mark)) continue;
    let gone = 0; for (const m of t.text.matchAll(SPOT)) { const from = body + m.index + gone; more.push({ from, to: from + was.length, insert: now }); gone += was.length - m[0].length; }
  }
  return more.length ? [tr, { changes: more, sequential: true }] : tr;
});
// From the name on into the chapter: to the place its template left for you.
const into = (view) => { const at = view.state.selection.main.head, s = section(view.state, indexAt(view.state, at)), to = s && at <= s.head ? beginIn(view.state, s) : null; if (to == null) return false; view.dispatch({ selection: { anchor: to }, scrollIntoView: true, userEvent: 'select' }); return true; };

const templateClosed = new Map(); // `${msId}:${n}` -> ref added by a template

/** Closes a chapter for a closed template if not already closed, remembering it so undoing back to empty removes the rule. */
export async function closeChapterForTemplate(apiFn, msId, s) {
  const ref = chapterId(msId, s.n);
  const cur = await apiFn('GET', '/api/privacy/exclusions').catch(() => null);
  const already = Boolean(cur?.items?.some((x) => x.ref === ref));
  if (!already) {
    await apiFn('POST', '/api/privacy/exclusions', { ref, kind: 'chapter', label: s.title || '', excluded: true });
    templateClosed.set(`${msId}:${s.n}`, ref);
  }
  return ref;
}

// meta(): the manuscript. Up and Down pass the names by; Tab goes to them and Esc comes back.
export function blank(meta) {
  let names = null;
  const lying = (view) => names ||= offer('chapter', {
    empty: () => !!emptyHere(view.state),
    vars: () => ({ chapter: OPEN.chapter, manuscript: meta().title }),
    give: async (text, at, own, which, template, startClosed = false) => {
      let s = emptyHere(view.state);
      if (!s) return;
      if (startClosed) {
        const msId = meta()?.id;
        if (!msId) return;
        try {
          await closeChapterForTemplate(api, msId, s);
        } catch {
          toast('That chapter could not be kept private.');
          return;
        }
        s = emptyHere(view.state);
        if (!s || !view.dom.isConnected) return;
      }
      writeIn(view, s, text, at, { scrollIntoView: true });
      view.focus();
    },
    back: () => view.focus(),
    drawn: () => view.requestMeasure(),
  });
  // An empty chapter you have left keeps their room, unseen, while it stays empty. Taken away as you press on a line
  // below, the page would move under the button you are holding, and words you never meant would be selected.
  const room = () => { const copy = names.cloneNode(true); copy.hidden = !names.childElementCount; return copy; };
  class Names extends WidgetType {
    constructor(n, here) { super(); this.n = n; this.here = here; }
    eq(other) { return other.n === this.n && other.here === this.here; }
    toDOM(view) {
      const box = h('div', { class: 'ed-under' });
      // Around the templates it is empty page: a press there is one in the chapter, not in its name.
      box.addEventListener('mousedown', (e) => { const s = e.button || e.target.closest('button, a') ? null : emptyHere(view.state); if (!s) return; e.preventDefault(); e.stopPropagation(); view.dispatch({ selection: { anchor: beginning(view.state, s) ?? s.body }, userEvent: 'select.pointer' }); view.focus(); }, true);
      this.updateDOM(box, view); return box;
    }
    updateDOM(box, view) {
      const el = lying(view); if (this.here) el.sync();
      box.classList.toggle('kept', !this.here); box.replaceChildren(this.here ? el : room()); return true;
    }
    ignoreEvent() { return true; }
  }
  // seen: where the empty chapters that have had them begin. The widget lies before the next chapter's line, not after
  // the empty one: after it, the first letter typed goes astray.
  const rooms = (state, seen) => {
    const here = emptyHere(state), found = new Map();
    for (const at of here ? [...seen, here.body] : seen) { const s = emptyAt(state, at); if (s?.body === at) found.set(at, s); }
    const marks = [...found.values()].sort((a, b) => a.body - b.body).map((s) => {
      // At a chapter boundary the next plan is also a block widget (side -1).
      // Keep the template choices on this side of that plan.
      const last = s.end === state.doc.length;
      return Decoration.widget({ widget: new Names(s.n, s.body === here?.body), block: true, side: last ? 1 : -2 }).range(last ? s.end : s.end + 1);
    });
    return { seen: [...found.keys()], deco: Decoration.set(marks) };
  };
  const field = StateField.define({
    create: (state) => rooms(state, []),
    update: (was, tr) => tr.docChanged || tr.selection ? rooms(tr.state, was.seen.map((at) => tr.changes.mapPos(at, -1))) : was,
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  const undoRule = EditorView.updateListener.of((u) => {
    if (!u.docChanged || !templateClosed.size) return;
    const msId = meta()?.id;
    if (!msId) return;
    const prefix = msId + ':';
    for (const [key, ref] of [...templateClosed]) {
      if (!key.startsWith(prefix)) continue;
      const n = Number(key.slice(prefix.length));
      const s = sectionOf(u.state, 'chapter', n);
      if (s && !bodyOf(u.state, s).trim()) {
        templateClosed.delete(key);
        api('DELETE', '/api/privacy/exclusions?ref=' + encodeURIComponent(ref)).catch(() => {});
      }
    }
  });
  const spot = lets.of((state, pos) => beginIn(state, section(state, indexAt(state, pos))) === pos);
  return [begun, spot, undoRule, Prec.highest(named), Prec.highest(keymap.of([{ key: 'Enter', run: into, shift: into }])), field, keymap.of([{ key: 'Tab', run: (view) => !!(emptyHere(view.state) && names?.isConnected && names.first()) }])];
}
