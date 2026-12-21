/* The keyboard: one table for every place and theme, the keys the open place adds, and the help sheet. */
import { answerVerdict, askOpen, closeAsk, openAsk } from './ask.js';
import { dialogOpen, menuOpen } from './controls.js';
import { h } from './dom.js';
import { goTo, goToOpen } from './goto.js';
import { hand } from './hand.js';
import { closeGraphMenus, closeGraphSelection, graphHost, graphLegend } from './places/graph.js';
import { PLACES, back, go } from './router.js';
import { state } from './state.js';
import { currentTheme, menuKeys, nextTheme, themeMenu, toggleLight } from './themes.js';

const KEYS = [
  ['1 – 7', 'Go to a place (Library, Reader, Studio, Your memory, Agents’ memory, Discoveries, Graph)'],
  ['Alt + ←', 'Back to exactly where you were'],
  ['[  ]', 'Previous / next: book, chapter, entry, discovery or agent'],
  ['@', 'Ask an agent — about the passage, or to arrange any place'],
  ['N', 'Write a note on the selection (in your hand, on the right)'],
  ['K  C  X', 'Keep, contest or dismiss what an agent offered'],
  ['/', 'Find (in the Library: a title, author or motif)'],
  ['Enter', 'Open the selected thing'],
  ['Esc', 'Close whatever is open; leave the text you are typing in'],
  ['T', 'Next theme (also in the Theme menu)'],
  ['D', 'Day / night, if the theme has both (also in the Theme menu)'],
  ['Shift + D', 'Graph decoration on / off (on Graph)'],
  ['H', 'What the agents changed in the interface'],
  ['U', 'Hold: the interface as it was before any agent touched it'],
  ['G', 'Go to: find a book, a note, a memory, a discovery or a place; recent places'],
  ['?', 'This sheet'],
];

/** Help: the keys, and how to read what is on screen. */
export function toggleKeys(show) {
  const k = document.getElementById('keys');
  show = show == null ? k.hidden : show;
  if (show) {
    k.innerHTML = '';
    const t = currentTheme(), r = state.route;
    const p = PLACES.find(x => x.id === r.surface);
    const ep = p && t.epithets && t.epithets[p.id];
    const gname = r.surface === 'graph' && graphHost.spec() ? graphHost.spec().name : null;
    k.append(...[h('div', { class: 'keys-head' }, h('h2', null, 'Help'),
        h('button', { type: 'button', class: 'x keys-close', 'aria-label': 'Close help', onclick: () => toggleKeys(false) }, 'Esc ×')),
      p ? h('p', { class: 'kp' }, h('b', null, p.name + (gname ? ': ' + gname : ep ? ' (' + t.name + ': ' + ep + ')' : '') + '. '), p.line) : null,
      r.surface === 'graph' ? graphLegend() : null,
      h('p', { class: 'kp' }, h('b', null, 'Whose words. '), 'The book is set as the book. Your words stand on the right, in your hand. An agent’s words stand on the left, under its name; a number beside them is its confidence.'),
      h('p', { class: 'kp' }, h('b', null, 'The agents’ hand (H). '), 'What the agents changed in how things are shown. Presentation only, never your words; hold U to see it as it was.'),
      t.reading ? h('p', { class: 'kp' }, h('b', null, t.name + '. '), t.reading) : null,
      h('h2', null, 'Keys'),
      h('table', null, KEYS.map(([a, b]) => h('tr', null, h('th', null, a), h('td', null, b)))),
      h('p', { class: 'kp' }, 'The same in every place and theme. While typing, hold Alt with a key. Esc closes this.')].filter(Boolean));
  }
  k.hidden = !show;
}

const typing = e => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };

let placeKeys = []; // what the open place added: { keys, fn }
/** A key for the open place, until another place is drawn. */
export const onKey = (keys, fn) => { placeKeys.push({ keys, fn }); };
export const clearPlaceKeys = () => { placeKeys = []; };

// Typing with nothing to type into must not drive the interface: a printable key within 0.7 s of
// another is typing, and is ignored; T, D and H wait a moment and are dropped if typing follows.
let lastPrintable = -1000, pending = null;
function typingBurst(e) {
  if (e.key.length !== 1) { if (!/^(Shift|Alt|Control|Meta|CapsLock)$/.test(e.key)) lastPrintable = -1000; return false; }
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return false;
  const now = performance.now(), near = now - lastPrintable < 700; lastPrintable = now;
  if (near && pending) { clearTimeout(pending); pending = null; }
  return near;
}
const later = fn => { clearTimeout(pending); pending = setTimeout(() => { pending = null; fn(); }, 380); };
document.addEventListener('keydown', e => {
  if (menuOpen() || dialogOpen()) return; // they have the keyboard to themselves
  if (menuKeys(e)) return;
  // The open place sees every key first, unless something lies over it.
  if (state.place?.key && !goToOpen() && document.getElementById('keys').hidden && state.place.key(e)) { e.preventDefault(); return; }
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); back(); return; }
  const inText = typing(e);
  if (inText && !e.altKey) {
    if (e.key === 'Escape') { e.target.blur(); }
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  if (!e.altKey && typingBurst(e)) return;
  if ((e.key === 'u' || e.key === 'U') && !e.altKey) { if (!e.repeat) hand.untouched(true); e.preventDefault(); return; }
  const k = e.key;
  if (k === 'Escape') {
    if (goToOpen()) return goTo(false);
    if (!document.getElementById('keys').hidden) return toggleKeys(false);
    if (!document.getElementById('theme-menu').hidden) return themeMenu(false);
    if (closeGraphMenus()) return;
    if (closeGraphSelection()) return;
    if (askOpen()) return closeAsk();
    if (!document.getElementById('hand').hidden) return hand.toggle(false);
    return;
  }
  if (/^[1-7]$/.test(k) || (e.altKey && /^Digit[1-7]$/.test(e.code))) { const n = +(k.match(/\d/) ? k : e.code.slice(5)); e.preventDefault(); go('#' + PLACES[n - 1].id); return; }
  if (k === '?') { toggleKeys(); return; }
  if (k === 't' || k === 'T') { later(nextTheme); return; }
  if ((k === 'd' || k === 'D') && e.shiftKey && !e.altKey && graphHost.shown) { e.preventDefault(); graphHost.forwardD(); return; }
  if (k === 'd' || k === 'D') { later(toggleLight); return; }
  if (k === 'h' || k === 'H') { later(() => hand.toggle()); return; }
  if (k === 'g' || k === 'G') { e.preventDefault(); goTo(true); return; }
  if (k === '@') { e.preventDefault(); openAsk(); return; }
  if (/^[kcx]$/i.test(k) && answerVerdict(k.toUpperCase())) { e.preventDefault(); return; }
  for (const hnd of placeKeys) if (hnd.keys.includes(k)) {
    if (k === 'Enter') {
      const ae = document.activeElement;
      if (ae && ae !== document.body && ae !== document.documentElement && ae.id !== 'main' && !ae.classList.contains('shelf') &&
        ae.matches && ae.matches('a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="tab"]')) return;
    }
    e.preventDefault(); hnd.fn(e); return;
  }
});
document.addEventListener('keyup', e => { if (e.key === 'u' || e.key === 'U') hand.untouched(false); });
