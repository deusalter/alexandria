/* The keyboard: it runs commands, then the keys the open place answers to. While you type, only keys held
   with Ctrl or Alt are heard: Alt with a key does what the key does alone. */
import { arrangeOpen, closeArrange } from './arrange.js';
import { askOpen, backOutOfAsk } from './ask.js';
import { commandFor, commandOf, heldKey, isMac, keyName } from './commands.js';
import { searchFor, searching } from './search.js';
import { hand } from './hand.js';
import { closeMenu, menuOpen } from './menu.js';
import { closeTopOverlay, liesOver } from './overlay.js';
import { closeGraphSelection, graphHost } from './places/graph.js';
import { back, behind, go, trail } from './router.js';
import { state } from './state.js';
import { isTrying } from './try-look.js';
import { escapeTarget } from './where.js';

const typing = e => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
const hasWritten = t => {
  if (!t) return false;
  if (t.isContentEditable) return (t.textContent || '').trim().length > 0;
  if (t.tagName === 'TEXTAREA') return (t.value || '').trim().length > 0;
  if (t.tagName === 'INPUT') {
    const type = (t.type || 'text').toLowerCase();
    if (/^(checkbox|radio|button|submit|reset|range|color|file)$/.test(type)) return false;
    return (t.value || '').trim().length > 0;
  }
  return false;
};

let placeKeys = []; // what the open place added: { keys, fn }
/** A key for the open place, until another place is drawn. */
export const onKey = (keys, fn) => { placeKeys.push({ keys, fn }); };
export const clearPlaceKeys = () => { placeKeys = []; };

// Typing with nothing to type into must not drive the interface: a printable key within 0.7 s of
// another is typing, and is ignored; a slow command waits a moment and is dropped if typing follows.
// [ and ] go one on or one back, and nobody types them for words: pressed quickly they are so many steps. Nor is Space twice a word.
let lastPrintable = -1000, lastKey = '', pending = null;
function typingBurst(e) {
  if (e.key.length !== 1) { if (!/^(Shift|Alt|Control|Meta|CapsLock)$/.test(e.key)) lastPrintable = -1000; return false; }
  if (e.repeat || e.key === '[' || e.key === ']') return false;
  const now = performance.now(), near = now - lastPrintable < 700 && !(e.key === ' ' && lastKey === ' '); lastPrintable = now; lastKey = e.key;
  if (near && pending) { clearTimeout(pending); pending = null; }
  return near;
}
const later = fn => { clearTimeout(pending); pending = setTimeout(() => { pending = null; fn(); }, 380); };

// A number brought you to a place that puts the caret into your words. Another number pressed next, before anything else,
// goes on from there as it would from anywhere, and is not written down.
let since = 0; // how many keys ago that was. The app itself may open at such a place
const escapeTo = () => escapeTarget(state.route, { trail, behind, menuOpen: menuOpen() });
addEventListener('keydown', e => {
  since++;
  if (typing(e) || (e.key.length !== 1 && !/^(Shift|Alt|Control|Meta|CapsLock)$/.test(e.key))) lastPrintable = -1000;
  // Studio and other panels hear keys on capture, before a menu inside them.
  if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && escapeTo() === 'menu') {
    e.preventDefault(); e.stopPropagation(); closeMenu();
  }
}, true);
// A pointer press separates typing from the next shortcut, even after a fast search.
addEventListener('pointerdown', () => { since = 9; lastPrintable = -1000; }, true);

/** Leaves a non-main page according to the route table (where.js). */
function leavePage() {
  const dest = escapeTo();
  if (!dest) return false;
  if (dest === 'menu') return closeMenu();
  if (dest === 'back') back();
  else go(dest);
  return true;
}

/** Esc closes the last thing that opened, whatever it is, and says whether there was one. */
function closeOne() {
  const changes = document.getElementById('hand');
  if (closeTopOverlay('menu')) return true;
  if (searching()) searchFor(false);
  else if (changes.contains(document.activeElement)) hand.toggle(false); // opened from a question, it lies over that
  else if (askOpen()) backOutOfAsk();
  else if (closeGraphSelection()) return true;
  else if (!changes.hidden) hand.toggle(false);
  else if (closeTopOverlay()) return true;
  else if (state.place?.closeOne?.()) return true; // what is open in the place itself
  else if (leavePage()) return true; // leave any page that is not one of the main places
  else return false;
  return true;
}

// F1 is heard wherever you are, also in a field that keeps its keys to itself. (Behind a question that waits for you no key is heard: ask-box.js.)
addEventListener('keydown', e => { const c = keyName(e) === 'F1' && commandFor('F1'); if (c) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) c.run(); } }, true);

// A letter typed while something lies over the page (a menu, a sheet, a dialog, a Move under way) was meant
// for that: it runs nothing of the page's, so it never opens Search or takes you elsewhere. Numbers still go to the places.
// Whatever registers with overlay.js counts of itself; the rest is named here (a dialog, a page of its own, Move).
const OVER = '[role="menu"], [role="dialog"], [role="alertdialog"], dialog[open], .page-panel:not(.embedded), .people-page, #hand, .nc-top-move';
const covered = but => [...document.querySelectorAll(OVER), ...liesOver()].some(el => el !== but && !el.classList.contains('embedded') && el.getClientRects().length && !el.closest('[inert]') && getComputedStyle(el).visibility !== 'hidden');

const pressable = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"], [role="tab"]';
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || isTrying()) return;
  // The open place sees every key first, unless something lies over it.
  if (state.place?.key && !searching() && state.place.key(e)) { e.preventDefault(); return; }
  const name = keyName(e), held = typing(e) ? heldKey(e) : /^(Ctrl|Alt) /.test(name); // a Mac's Option in a field is writing
  const number = /^[0-5]$/.test(name), onward = number && since === 1 && typing(e);
  if (typing(e) && !held && !onward) {
    if (name === 'Esc') {
      if (arrangeOpen()) { closeArrange(); e.preventDefault(); }
      else if (hasWritten(e.target)) { e.target.blur(); }
      else if (closeOne()) { e.preventDefault(); }
      else e.target.blur();
    }
    return;
  } // a field with words keeps you on the page; an empty field lets Escape leave on the first press
  const burst = !held && !onward && name !== '/' && typingBurst(e); // Search takes what is typed after its key
  if (name === 'U') { if (!e.repeat) hand.untouched(true); e.preventDefault(); return; } // it does something only while you hold it, so it needs no guard against typing
  if (burst) return;
  if (name === 'Esc' && closeOne()) { e.preventDefault(); return; } // else it is the open place's
  const letter = e.key.length === 1 && !/[\d ]/.test(e.key) && !/^(Ctrl|Alt) /.test(name);
  if (letter && covered(name === 'H' ? document.getElementById('hand') : null)) return; // H still puts away what it opened, when nothing lies over that
  if (name === 'Shift D' && graphHost.shown) { e.preventDefault(); graphHost.forwardD(); return; }
  const c = commandOf(name);
  if (c) { e.preventDefault(); if (number) since = 0; if (c.id.startsWith('go.') && document.activeElement?.closest('#head')) document.activeElement.blur(); /* the keyboard goes there with you */ if (c.slow && !held) later(c.run); else c.run(); return; }
  if (name === 'Alt ←' || name === 'Alt →' || (isMac && (name === 'Ctrl [' || name === 'Ctrl ]'))) { e.preventDefault(); return; }
  if (e.ctrlKey || e.metaKey) return;
  for (const k of placeKeys) if (k.keys.includes(e.key)) {
    const at = document.activeElement;
    if (e.key === 'Enter' && at && at.id !== 'main' && !at.classList.contains('shelf') && at.matches(pressable)) return;
    if (e.key === ' ' && at?.matches('button:not([role="option"]), summary')) return; // Space presses a button, whatever else it does in this place
    e.preventDefault(); k.fn(e); return;
  }
});
document.addEventListener('keyup', e => { if (/^u$/i.test(e.key)) hand.untouched(false); });
