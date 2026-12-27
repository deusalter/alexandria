// The manuscript a second time, in the pane beside the page: to read one place while you write at another. It follows
// every change of the page. Nothing is written in it; the two places change about instead (see swap in beside.js).
import { EditorState } from '../vendor/codemirror/state.js';
import { EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { copied, indexAt, places, section, sectionOf, sections } from './text.js';
import { presses } from './editor.js';
import { pieces, setting, spoken } from './setting.js';
import { footnotes } from './sides.js';

// o: { place, of(): the state of the page, set: what the page is set with (see setting.js), lang, geo(): its sizes, onPlace(section, titled): its title is in sight, onRest() }
export function makeSecond(o) {
  const page = h('div', { class: 'writing-page second' }); o.place.replaceChildren(page);
  let owed = null, frame = 0, spot = null, over = null, rest = 0, going = 0;   // going: a place gone to that the pane has not scrolled to yet
  const view = new EditorView({ parent: page, state: EditorState.create({ doc: o.of().doc, extensions: [
    places, presses, setting({ ...o.set, still: true }), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, EditorView.perLineTextDirection.of(true),
    EditorView.contentAttributes.of({ class: 'ed', tabindex: '0', 'aria-label': 'Beside the page', ...(o.lang ? { lang: o.lang } : {}) }), EditorView.clipboardOutputFilter.of(copied),
    EditorView.updateListener.of((u) => { if (u.docChanged && spot != null) spot = u.changes.mapPos(spot); if (u.selectionSet && u.transactions.some((t) => t.isUserEvent('select'))) spot = u.state.selection.main.head; }),
  ] }) });
  const st = () => view.state, box = view.scrollDOM;

  // The page is written first; the pane is right again in the same moment for the eye.
  function follow(u) { owed = owed ? owed.compose(u.changes) : u.changes; frame ||= requestAnimationFrame(drawn); }
  function drawn() { caught(); tell(); }
  function caught() { cancelAnimationFrame(frame); frame = 0; const c = owed; owed = null; if (c) view.dispatch({ changes: c }); }

  // It has no margins: what a footnote or a note to yourself says is shown over its mark.
  view.dom.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark'); if (!el) return; const pos = view.posAtDOM(el), line = st().doc.lineAt(pos), s = section(st(), indexAt(st(), pos));
    const says = el.matches('.ed-ref') ? footnotes(st(), s).defs.get(el.dataset.id)?.text || '' : pieces(line.text, line.from).find((p) => p.kind === 'note' && p.from <= pos && p.to > pos)?.text || '', now = says.startsWith('ax-') ? '' : spoken(says) || says; if (el.title !== now) el.title = now;
  });

  // As wide as the page is set, or as there is room for.
  function dress() { const g = o.geo(), W = o.place.clientWidth; if (!g || !W) return; for (const [k, v] of Object.entries({ write: g.write, line: g.line, measure: Math.max(120, Math.min(g.measure, W - 2 * Math.round(28 * g.scale) - 12)) })) page.style.setProperty('--' + k, v + 'px'); view.requestMeasure(); }

  // ---- where it is open ----
  const top = () => { const r = box.getBoundingClientRect(); return view.lineBlockAtHeight(Math.max(0, r.top + r.height * .2 - view.documentTop)).from; };
  const titled = (s) => { const c = view.coordsAtPos(s.head, -1), r = box.getBoundingClientRect(); return !!c && c.bottom > r.top + 8 && c.top < r.bottom; };
  function tell() { const s = section(st(), indexAt(st(), top())); if (!s) return; const seen = titled(s), is = [s.pos, seen, s.title].join(); if (is !== over) { over = is; o.onPlace(s, seen); } }
  box.addEventListener('scroll', () => { if (!view.dom.isConnected) return; /* the last scroll of a pane that has been closed */ clearTimeout(rest); rest = setTimeout(o.onRest, 400); requestAnimationFrame(() => { if (view.dom.isConnected) tell(); }); }, { passive: true });
  function go(pos) {
    caught(); pos = Math.min(pos, st().doc.length); const s = section(st(), indexAt(st(), pos)), opening = s && pos <= s.body; spot = pos; going++;
    view.dispatch({ effects: EditorView.scrollIntoView(opening ? s.pos : pos, { y: 'start', yMargin: opening ? Math.round(o.geo().line * 1.5) : box.clientHeight * .3 }) }); requestAnimationFrame(() => { going--; if (view.dom.isConnected) { tell(); o.onRest(); } });   // a place gone to is kept at once, not when the scrolling has rested
  }
  const step = (d) => { const l = sections(st()).filter((s) => s.kind === 'chapter'), i = l.findLastIndex((s) => s.pos <= (going ? spot : top())), s = l[Math.max(0, i + d)]; if (s) go(s.body); return true; };
  // The place you pressed, or came to, while it is in sight; else what stands at the head of the pane.
  function at() { caught(); if (going) return spot; if (spot != null) { const b = view.lineBlockAt(spot), y = view.documentTop + b.top - box.getBoundingClientRect().top; if (y + b.height > 0 && y < box.clientHeight) return spot; } return top(); }

  dress();
  return { view, go, at, step, follow, dress, chapter: (n) => { caught(); const s = sectionOf(st(), 'chapter', n); if (s) go(s.body); return !!s; }, focus: () => view.contentDOM.focus({ preventScroll: true }), destroy() { clearTimeout(rest); cancelAnimationFrame(frame); view.destroy(); page.remove(); } };
}
