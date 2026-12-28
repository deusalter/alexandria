// Reader's selection bar, for a single passage of a chapter. Keep the editor in charge
// of the selection, including its usual plain text and rich text clipboard formats.
import { h } from '../reader/set.js';
import { keyed, keyLabel } from '../js/commands.js';
import { indexAt, section } from './text.js';

export function selectionBar({ root, view, ask, note, say }) {
  const events = new AbortController();
  const listen = (el, event, fn) => el.addEventListener(event, fn, { capture: true, signal: events.signal });
  let timer, frame, dragging = false, extending = false;
  const button = (label, shortcut, fn) => h('button', {
    type: 'button', ...(shortcut && keyed(shortcut, label)),
    onpointerdown: e => e.preventDefault(),
    onclick() {
      const valid = passage();
      hide();
      view.focus();
      if (valid) fn();
    },
  }, label);
  const bar = h('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'The selected words', hidden: true },
    button('Ask', null, ask), button('Note', 'Ctrl Alt M', note),
    button('Copy', 'Ctrl C', () => {
      if (!document.execCommand('copy')) say('Press ' + keyLabel('Ctrl C') + ' to copy.');
    }));
  root.append(bar);

  function passage() {
    const state = view.state, { from, to } = state.selection.main;
    if (from === to || state.selection.ranges.length !== 1 || view.composing) return false;
    const s = section(state, indexAt(state, from));
    return s?.kind === 'chapter' && from >= s.body && to <= s.end && !!state.sliceDoc(from, to).trim();
  }
  function hide() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    bar.hidden = true;
  }
  function place() {
    if (root.classList.contains('only')) return hide(); // only the page: nothing but the lines
    if ((!view.hasFocus && !bar.contains(document.activeElement)) || !passage()) return hide();
    const { from, to } = view.state.selection.main;
    const first = view.coordsAtPos(from, 1), last = view.coordsAtPos(to, -1);
    if (!first || !last) return hide();
    const box = view.scrollDOM.getBoundingClientRect(), host = root.getBoundingClientRect();
    const line = document.createRange(), a = view.domAtPos(from), b = view.domAtPos(to);
    line.setStart(a.node, a.offset); line.setEnd(b.node, b.offset);
    const rects = [...line.getClientRects()].filter(r => r.width && r.height);
    if (!rects.length) return hide();
    const top = Math.min(first.top, ...rects.map(r => r.top)), bottom = Math.max(last.bottom, ...rects.map(r => r.bottom));
    if (top >= box.bottom || bottom <= box.top) return hide();
    bar.hidden = false;
    const half = bar.offsetWidth / 2, height = bar.offsetHeight;
    const headings = [...view.contentDOM.querySelectorAll('.ed-opening, .ed-part, .ed-h')].map(el => el.getBoundingClientRect());
    const fits = y => y >= box.top + 4 && y + height < box.bottom - 4 && !headings.some(r => r.top < y + height && r.bottom > y);
    const above = top - height - 8, below = bottom + 8;
    const y = fits(above) ? above : fits(below) ? below : null;
    if (y == null) return hide();
    const edge = y === above ? rects[0] : rects.at(-1);
    const row = rects.filter(r => r.top < edge.bottom && r.bottom > edge.top);
    const center = (Math.min(...row.map(r => r.left)) + Math.max(...row.map(r => r.right))) / 2;
    bar.style.left = Math.max(half + 8, Math.min(host.width - half - 8, center - host.left)) + 'px';
    bar.style.top = y - host.top + 'px';
  }
  function later() {
    hide();
    if (!dragging && !extending && !view.state.selection.main.empty) timer = setTimeout(place, 240);
  }
  function move() {
    if (bar.hidden) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  }
  listen(window, 'pointerdown', e => {
    if (bar.contains(e.target)) return;
    hide();
    dragging = view.scrollDOM.contains(e.target) && !e.target.closest('.desk-sides') && e.button === 0;
  });
  listen(window, 'pointerup', () => {
    if (dragging) { dragging = false; later(); }
  });
  listen(window, 'pointercancel', () => { dragging = false; hide(); });
  listen(window, 'blur', e => { if (e.target === window) { extending = dragging = false; hide(); } });
  listen(document, 'focusin', e => { if (!bar.contains(e.target) && !view.contentDOM.contains(e.target)) hide(); });
  listen(view.contentDOM, 'beforeinput', hide);
  listen(view.scrollDOM, 'scroll', move);
  listen(window, 'resize', move);
  listen(window, 'keyup', e => {
    if (extending && !e.shiftKey) { extending = false; later(); }
  });

  function key(e) {
    if (view.hasFocus && e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) {
      extending = true;
      hide();
    }
    if (bar.hidden || e.ctrlKey || e.altKey || e.metaKey) return false;
    const buttons = [...bar.children], at = buttons.indexOf(e.target);
    if (at < 0 && !view.hasFocus) return false;
    if (at < 0 && e.key === 'Escape') { hide(); return false; }
    if (e.key === 'Escape' || (at >= 0 && e.key === 'Tab' && (e.shiftKey ? at === 0 : at === buttons.length - 1))) {
      hide(); view.focus(); return true;
    }
    if (at < 0 && e.key === 'Tab' && !e.shiftKey) { buttons[0].focus({ preventScroll: true }); return true; }
    if (at >= 0 && ['ArrowRight', 'ArrowLeft'].includes(e.key)) {
      buttons[(at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus({ preventScroll: true });
      return true;
    }
    return false;
  }
  return {
    key, later,
    update(u) {
      if (u.docChanged) hide();
      else if (u.selectionSet) later();
      else if (u.geometryChanged || u.viewportChanged) move();
    },
    destroy() { hide(); events.abort(); bar.remove(); },
  };
}
