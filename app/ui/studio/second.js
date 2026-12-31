// The manuscript a second time, in the pane beside the page: to read one place while you write at another. It follows
// every change of the page. Nothing is written in it; the two places change about instead (see swap in beside.js).
import { EditorState } from '../vendor/codemirror/state.js';
import { EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { announce } from '../js/pieces.js';
import { copied, indexAt, places, section, sectionOf, sections } from './text.js';
import { presses } from './editor.js';
import { pieces, setting, spoken } from './setting.js';
import { footnotes } from './sides.js';

// o: { place, of(): the state of the page, set: what the page is set with (see setting.js), lang, geo(): its sizes, onPlace(section, titled): its title is in sight, onRest() }
export function makeSecond(o) {
  const page = h('div', { class: 'writing-page second' }), tip = h('div', { class: 'second-tip even', role: 'note', hidden: true });
  o.place.replaceChildren(page); page.append(tip);
  let owed = null, frame = 0, spot = null, over = null, rest = 0, going = 0, tipEl = null;   // going: a place gone to that the pane has not scrolled to yet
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

  // It has no margins: what a footnote or a note to yourself says is shown over its mark, on hover, press, or focus.
  function noteText(el) {
    const pos = view.posAtDOM(el), line = st().doc.lineAt(pos), s = section(st(), indexAt(st(), pos));
    const says = el.matches('.ed-ref') ? footnotes(st(), s).defs.get(el.dataset.id)?.text || '' : pieces(line.text, line.from).find((p) => p.kind === 'note' && p.from <= pos && p.to > pos)?.text || '';
    return says.startsWith('ax-') ? '' : spoken(says) || says;
  }
  function hideTip() { tip.hidden = true; tipEl?.classList.remove('lit'); tipEl = null; }
  function showTip(el, sayNow = false) {
    const now = noteText(el);
    if (!now) { hideTip(); return; }
    if (el.title !== now) el.title = now;
    tipEl?.classList.remove('lit');
    tipEl = el;
    el.classList.add('lit');
    tip.textContent = now;
    tip.hidden = false;
    const pr = page.getBoundingClientRect(), er = el.getBoundingClientRect();
    const top = Math.max(8, Math.min(pr.height - tip.offsetHeight - 8, er.bottom - pr.top + 6));
    const left = Math.max(8, Math.min(pr.width - tip.offsetWidth - 8, er.left - pr.left - tip.offsetWidth / 2 + er.width / 2));
    tip.style.top = Math.round(top) + 'px';
    tip.style.left = Math.round(left) + 'px';
    if (sayNow) announce(now);
  }
  view.dom.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark'); if (!el) return;
    const now = noteText(el); if (el.title !== now) el.title = now;
  });
  view.dom.addEventListener('focusin', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark');
    if (el) showTip(el, true); else hideTip();
  });
  view.dom.addEventListener('focusout', (e) => {
    if (tipEl && !e.relatedTarget?.closest?.('.ed-ref, .ed-mark')) hideTip();
  });
  view.dom.addEventListener('click', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark');
    if (!el) { hideTip(); return; }
    e.preventDefault(); e.stopPropagation();
    if (tipEl === el && !tip.hidden) hideTip(); else showTip(el, true);
  });
  view.dom.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !tip.hidden) { e.preventDefault(); e.stopPropagation(); hideTip(); return; }
    const el = e.target.closest?.('.ed-ref, .ed-mark');
    if (!el || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); e.stopPropagation();
    if (tipEl === el && !tip.hidden) hideTip(); else showTip(el, true);
  });
  box.addEventListener('scroll', hideTip, { passive: true });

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
