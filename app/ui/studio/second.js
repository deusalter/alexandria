// The manuscript a second time, in the pane beside the page: to read one place while you write at another. It follows
// every change of the page. Nothing is written in it; the two places change about instead (see swap in beside.js).
import { EditorState } from '../vendor/codemirror/state.js';
import { EditorView } from '../vendor/codemirror/view.js';
import { h } from '../reader/set.js';
import { longDate } from '../js/mind/dates.js';
import { calm, closeButton } from '../js/overlay.js';
import { announce } from '../js/pieces.js';
import { directionOf, languageOf, speak } from '../js/script.js';
import { copied, indexAt, places, section, sectionOf, sections } from './text.js';
import { presses } from './editor.js';
import { directionAt, pieces, setting, spoken } from './setting.js';
import { footnotes } from './sides.js';
import { signedNote } from './word-note.js';

// o: { place, of(): the state of the page, set: what the page is set with (see setting.js), lang, geo(): its sizes, onPlace(section, titled): its title is in sight, onRest() }
export function makeSecond(o) {
  const page = h('div', { class: 'writing-page second' }); o.place.replaceChildren(page);
  let owed = null, frame = 0, spot = null, over = null, rest = 0, going = 0;   // going: a place gone to that the pane has not scrolled to yet
  let shown = null, activeEl = null, quietFocus = null, pressingMark = false;   // footnote or note currently open in the bottom dock
  const view = new EditorView({ parent: page, state: EditorState.create({ doc: o.of().doc, extensions: [
    places, presses, setting({ ...o.set, still: true }), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, EditorView.perLineTextDirection.of(true),
    EditorView.contentAttributes.of({ class: 'ed', tabindex: '0', 'aria-label': 'Beside the page', ...(o.lang ? { lang: o.lang } : {}) }), EditorView.clipboardOutputFilter.of(copied),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && spot != null) spot = u.changes.mapPos(spot);
      if (u.docChanged && shown) shown.pos = u.changes.mapPos(shown.pos, 1);
      if (u.selectionSet && u.transactions.some((t) => t.isUserEvent('select'))) spot = u.state.selection.main.head;
    }),
  ] }) });
  const st = () => view.state, box = view.scrollDOM;
  const dock = calm(h('div', { class: 'desk-dock second-dock second-tip', role: 'region', hidden: true }), { from: 'bottom' });
  page.append(dock);

  function readAt(kind, pos, id) {
    const state = st(), doc = state.doc;
    if (pos < 0 || pos > doc.length) return null;
    const line = doc.lineAt(pos), s = section(state, indexAt(state, pos));
    if (kind === 'foot') {
      const f = s && footnotes(state, s), def = f?.defs.get(id);
      const raw = def?.text || '';
      const text = raw.startsWith('ax-') ? '' : (spoken(raw) || raw);
      const no = o.set?.refs?.(id, pos, state) || f?.no.get(id) || id;
      return { kind: 'foot', id, pos, key: `f:${s?.n ?? ''}:${id}`, no: String(no), text, label: `Footnote ${no}` };
    }
    const p = pieces(line.text, line.from).find((x) => x.kind === 'note' && x.from <= pos && x.to > pos);
    if (!p || p.text.startsWith('ax-')) return null;
    const signed = signedNote(p.text, line.text.slice(p.to - line.from));
    const raw = signed ? signed.text : p.text;
    const text = spoken(raw) || raw;
    const by = signed ? [signed.author, signed.date && longDate(signed.date)].filter(Boolean).join(', ') : '';
    return { kind: 'note', pos: p.from, key: `n:${p.from}`, text, signed, by, label: signed ? (by ? 'Comment by ' + by : 'Comment') : 'Note to self' };
  }
  const readMark = (el) => {
    const pos = view.posAtDOM(el);
    return readAt(el.matches('.ed-ref') ? 'foot' : 'note', pos, el.dataset.id);
  };
  const findMark = (info) => {
    if (!info) return null;
    if (activeEl?.isConnected) {
      const p = view.posAtDOM(activeEl);
      if (info.kind === 'foot' ? (activeEl.dataset.id === info.id && p === info.pos) : p === info.pos) return activeEl;
    }
    const sel = info.kind === 'foot' ? '.ed-ref' : '.ed-mark';
    const all = [...view.contentDOM.querySelectorAll(sel)];
    return all.find((x) => view.posAtDOM(x) === info.pos && (info.kind !== 'foot' || x.dataset.id === info.id))
      || (info.kind === 'foot' ? all.find((x) => x.dataset.id === info.id) : null)
      || null;
  };
  function clearMark() {
    if (activeEl) {
      activeEl.classList.remove('lit');
      if (activeEl.hasAttribute('aria-expanded')) activeEl.setAttribute('aria-expanded', 'false');
      activeEl = null;
    }
  }
  function syncMark(info, markEl = null) {
    const el = (markEl?.isConnected && markEl) || findMark(info);
    if (activeEl && activeEl !== el) clearMark();
    activeEl = el;
    if (activeEl) {
      activeEl.classList.add('lit');
      if (activeEl.hasAttribute('aria-expanded')) activeEl.setAttribute('aria-expanded', 'true');
      if (activeEl.title !== info.text) activeEl.title = info.text;
    }
  }
  function closeDock(restoreFocus = false) {
    if (!shown && dock.hidden) return;
    const back = restoreFocus ? findMark(shown) : null;
    shown = null;
    clearMark();
    dock.hidden = true;
    dock.replaceChildren();
    if (restoreFocus) {
      const target = back?.isConnected ? back : view.contentDOM;
      quietFocus = target;
      target.focus({ preventScroll: true });
      if (quietFocus === target) quietFocus = null;
    }
  }
  function renderDock(info, markEl, { focus = false, pinned = true, say = false } = {}) {
    clearMark();
    shown = { ...info, pinned };
    syncMark(info, markEl);
    const words = h('div', { class: 'nt', tabindex: '-1' }, info.text);
    const card = info.kind === 'foot'
      ? h('div', { class: 'fnote' }, h('span', { class: 'fnmark', 'aria-hidden': 'true' }, info.no + ' '), words)
      : h('div', { class: 'note mk-you k-note' }, words);
    if (info.by) card.append(h('small', { class: 'word-signed' }, info.by));
    if (info.signed?.parent != null) card.classList.add('word-reply');
    card.dir = directionOf(info.text) || directionAt(st(), Math.min(info.pos, st().doc.length));
    speak(card, languageOf(info.text));
    const shutBtn = closeButton(() => closeDock(true), { label: 'Close', compact: true });
    dock.setAttribute('aria-label', info.label);
    dock.replaceChildren(h('div', { class: 'second-dock-row' }, card, shutBtn));
    dock.hidden = false;
    if (activeEl?.isConnected) {
      const mr = activeEl.getBoundingClientRect(), dr = dock.getBoundingClientRect();
      if (mr.bottom > dr.top - 8) box.scrollTop += mr.bottom - dr.top + 16;
    }
    if (say && info.text) announce(info.text);
    if (focus) words.focus({ preventScroll: true });
  }

  // The page is written first; the pane is right again in the same moment for the eye.
  function follow(u) { owed = owed ? owed.compose(u.changes) : u.changes; frame ||= requestAnimationFrame(drawn); }
  function drawn() {
    caught();
    tell();
    if (shown) {
      const next = readAt(shown.kind, shown.pos, shown.id);
      if (!next) closeDock(false);
      else if (next.text !== shown.text || next.no !== shown.no) renderDock(next, findMark(next), { pinned: shown.pinned });
      else {
        shown.pos = next.pos;
        shown.key = next.key;
        syncMark(shown);
      }
    }
  }
  function caught() { cancelAnimationFrame(frame); frame = 0; const c = owed; owed = null; if (c) view.dispatch({ changes: c }); }

  // It has no margins: what a footnote or a note to yourself says is shown over its mark on hover, previews in the dock on keyboard focus, and pins open in the dock on press or tap.
  const endPress = () => { pressingMark = false; };
  const onDocFocusIn = (e) => { if (shown && !shown.pinned && !page.contains(e.target)) closeDock(false); };
  document.addEventListener('focusin', onDocFocusIn, true);
  view.dom.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark'); if (!el) return;
    const info = readMark(el), now = info?.text || '';
    if (el.title !== now) el.title = now;
  });
  view.dom.addEventListener('focusin', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark');
    if (!el) {
      if (shown && !shown.pinned && !dock.contains(e.target)) closeDock(false);
      return;
    }
    if (pressingMark || el === quietFocus) return;
    const info = readMark(el);
    if (!info) return;
    if (shown && shown.key === info.key && shown.pinned) return;
    renderDock(info, el, { focus: false, pinned: false, say: true });
  });
  view.dom.addEventListener('focusout', (e) => {
    const next = e.relatedTarget;
    if (shown && !shown.pinned && !(next && view.dom.contains(next) && next.closest?.('.ed-ref, .ed-mark')) && !dock.contains(next)) closeDock(false);
  });
  page.addEventListener('focusout', (e) => {
    if (shown && !shown.pinned && (!e.relatedTarget || !page.contains(e.relatedTarget))) closeDock(false);
  });
  view.dom.addEventListener('click', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark');
    if (!el) {
      if (shown && !dock.contains(e.target)) closeDock(false);
      return;
    }
    const info = readMark(el);
    if (!info) return;
    e.preventDefault();
    e.stopPropagation();
    if (shown && shown.key === info.key && shown.pinned) closeDock(true);
    else renderDock(info, el, { focus: true, pinned: true, say: true });
  });
  page.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('.ed-ref, .ed-mark');
    if (el) {
      pressingMark = true;
      window.addEventListener('pointerup', endPress, { once: true, capture: true });
      window.addEventListener('pointercancel', endPress, { once: true, capture: true });
      return;
    }
    if (shown && !dock.contains(e.target)) closeDock(false);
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
  function key(e) {
    if (e.key === 'Escape' && shown) { closeDock(true); return true; }
    return false;
  }

  dress();
  return { view, go, at, step, follow, dress, key, chapter: (n) => { caught(); const s = sectionOf(st(), 'chapter', n); if (s) go(s.body); return !!s; }, focus: () => view.contentDOM.focus({ preventScroll: true }), destroy() { clearTimeout(rest); cancelAnimationFrame(frame); document.removeEventListener('focusin', onDocFocusIn, true); window.removeEventListener('pointerup', endPress, true); window.removeEventListener('pointercancel', endPress, true); closeDock(false); dock.remove(); view.destroy(); page.remove(); } };
}
