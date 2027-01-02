/* Pieces every place shares: a short message, an empty place, a place's title, a link to anything in the
   archive, a list that rests on whole rows, and an agent's confidence. */
import { A, provLabel } from './archive.js';
import { h } from './dom.js';
import { openMenu } from './menu.js';
import { calm } from './overlay.js';
import { PLACES, hrefFor, parse } from './router.js';

export const count = (n, one, many = one + 's') => n.toLocaleString() + ' ' + (n === 1 ? one : many);

let toastTimer = null, toastSurface = null, toastKey = null, sayTimer = null, breath = null;
/** Speaks once, politely, to screen readers through the always-mounted status region. */
export function announce(msg) {
  const el = document.getElementById('say'), text = String(msg || '').replace(/\s+/g, ' ').trim();
  if (!el || !text) return;
  if (breath) { if (!breath.some(said => said === text || said.endsWith(': ' + text))) breath.push(text); return; }
  clearTimeout(sayTimer);
  if (el.textContent === text) {
    el.textContent = '';
    sayTimer = setTimeout(() => { el.textContent = text; }, 20);
  } else {
    el.textContent = text;
  }
}
/** Whether what is said now is being gathered, to be heard together (inOneBreath). */
export const breathing = () => Boolean(breath);
/** Says first, and everything that is said until work is done, together and once it is: an answer, the page it opened,
    and what was arranged there. One after the other, only the last would be heard. Work that takes long is not waited for. */
export async function inOneBreath(first, work) {
  const mine = breath ||= [];
  announce(first);
  const end = () => {
    clearTimeout(late);
    if (breath !== mine) return;
    breath = null;
    announce(mine.map(said => (/\p{P}$/u.test(said) ? said : said + '.')).join(' '));
  }, late = setTimeout(end, 2000);
  try { return await work(); } finally { end(); }
}

/** As wide as its words: a box whose words break keeps the width at which they broke. */
function snug(t) {
  t.style.width = '';
  const words = document.createRange(), { paddingLeft, paddingRight } = getComputedStyle(t);
  words.selectNodeContents(t);
  const wide = words.getBoundingClientRect().width + parseFloat(paddingLeft) + parseFloat(paddingRight) + 1;
  if (wide < t.clientWidth - 2) t.style.width = Math.ceil(wide + t.offsetWidth - t.clientWidth) + 'px';
}
/** Hides the message at the foot of the window (optionally only when it matches key). */
export function clearToast(key = null) {
  if (key && toastKey !== key) return;
  clearTimeout(toastTimer);
  toastTimer = 0;
  toastSurface = null;
  toastKey = null;
  const t = document.getElementById('toast');
  if (t) {
    if (t.contains(document.activeElement)) document.activeElement.blur();
    t.hidden = true;
  }
}

/** Updates the key on the currently visible foot message when its server id arrives later. */
export function rekeyToast(fromKey, toKey) {
  if (fromKey && toastKey === fromKey) toastKey = toKey || null;
}

/** Clears a foot message once you leave the place it spoke of. */
export function clearToastOnSurface(nextSurface) {
  if (toastSurface && nextSurface && toastSurface !== nextSurface) clearToast();
}

/** A short message at the foot of the window. action: { label, run }, one thing to do about it. */
export function toast(msg, ms = 2600, action = null, opts = null) {
  const t = document.getElementById('toast'), hide = () => clearToast();
  calm(t, { from: 'foot', pace: 'quick' });
  toastSurface = opts?.keepAcrossPlaces ? null : (parse(location.hash).surface || document.documentElement.dataset.surface || null);
  toastKey = opts?.key || null;
  const acts = [].concat(action || []);
  t.replaceChildren(msg, ...acts.map(a => h('button', { type: 'button', onclick: () => { hide(); a.run(); } }, a.label))); t.hidden = false; snug(t);
  announce(acts.length ? `${msg} ${acts.map(a => a.label).join('. ')}.` : msg);
  const wait = () => { clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.matches(':hover, :focus-within') ? wait() : hide()), ms); };
  wait();
}

/** One line, and the one thing to do about it: { label, href } or { label, onclick }. */
export function emptyState(line, action) {
  return h('div', { class: 'live-empty' },
    h('p', { class: 'live-empty-line' }, line),
    action && action.href ? h('a', { class: 'live-action', href: action.href }, action.label) : null,
    action && action.onclick ? h('button', { type: 'button', class: 'live-action', onclick: action.onclick }, action.label) : null);
}

/** The place's title, in the same position everywhere. extra: controls that belong beside it. */
export function where(placeId, extra) {
  const { name } = PLACES.find(x => x.id === placeId);
  return h('div', { class: 'where' }, h('h1', { class: 'place-title', 'data-text': name }, name), extra || null);
}

/** A link to anything in the archive, saying whose it is. */
export function linkTo(id) {
  const href = hrefFor(id); const prov = A.provenanceOf(id);
  return h(href ? 'a' : 'span', { class: 'xref prov-' + prov, href },
    h('span', { class: 'xp label' }, provLabel(prov)), ' ', A.label(id) || id, href ? ' →' : '');
}

// A list the app scrolls (on open, or to bring the selection into view) rests on a whole row, with the
// selection's group heading (a year, "Believes", "Kept") in view above it. Your own scrolling is yours.
export function restList(list) {
  const heads = '.yr, .dl-h, .am-g';
  const groundOf = el => { for (; el && el.nodeType === 1; el = el.parentElement) { const c = getComputedStyle(el).backgroundColor; if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c; } return null; };
  const g = groundOf(list); if (g) list.style.setProperty('--list-ground', g);
  const place = () => {
    const on = list.querySelector('.on'); if (!on || !list.isConnected) return;
    const pad = parseFloat(getComputedStyle(list).paddingTop) || 0;
    const kids = [...list.children];
    const sticky = kids.filter(k => getComputedStyle(k).position === 'sticky');
    const rows = kids.filter(k => !sticky.includes(k) && k.offsetHeight > 0);
    // A theme's own sticky piece (Fair Sheet's marigram) keeps its place; headings stick under it.
    const own = sticky.filter(k => !k.matches(heads));
    const under = own.length ? Math.max(...own.map(k => (parseFloat(getComputedStyle(k).top) || 0) + k.offsetHeight)) : -pad;
    list.style.setProperty('--stick-top', under + 'px');
    let head = null; for (let k = on.previousElementSibling; k; k = k.previousElementSibling) if (k.matches(heads)) { head = k; break; }
    const R = el => el.getBoundingClientRect();
    const line = () => {
      const edge = R(list).top + list.clientTop + pad;
      const stuck = list.scrollTop ? sticky.filter(k => Math.abs(R(k).top - (edge + (parseFloat(getComputedStyle(k).top) || 0))) < 1.5) : [];
      return stuck.length ? Math.max(...stuck.map(k => R(k).bottom)) : edge;
    };
    const ok = () => {
      const l = line(), lb = R(list).bottom;
      if (rows.some(k => R(k).top < l - 1 && R(k).bottom > l + 3)) return false; // a row whose last 3 px show under a heading reads as its rule
      if (R(on).top < l - 1 || R(on).bottom > lb + 1) return false;
      if (head) { const h = R(head); if (h.top < R(list).top - 1 || h.bottom > R(on).top + 1) return false;
        const at = document.elementFromPoint(h.left + Math.min(40, h.width / 2), (h.top + h.bottom) / 2); if (at && !head.contains(at) && at !== head) return false; }
      return true;
    };
    // Ideal: the heading and its row together; if the group is too long, the row just under the stuck heading.
    list.scrollTop = 0; if (ok()) return;
    const top = el => R(el).top - R(list).top - list.clientTop + list.scrollTop;
    const room = list.clientHeight - 8, hh = head ? head.offsetHeight : 0, cover = Math.max(0, pad + under);
    const ideal = Math.max(0, (head && top(on) + on.offsetHeight - top(head) <= room - cover ? top(head) : top(on) - hh) - cover);
    list.scrollTop = ideal; if (ok()) return;
    // Otherwise the nearest position where a whole row starts the list.
    const search = () => { const c = []; for (const k of rows) {
      list.scrollTop = Math.max(0, top(k) - cover - hh); list.scrollTop += R(k).top - line();
      if (ok()) c.push(list.scrollTop);
    } return c; };
    let cands = search();
    // At the end of a list no row may line up; give the list one more row of room below and look again.
    if (!cands.length) { const pb = parseFloat(getComputedStyle(list).paddingBottom) || 0;
      list.style.paddingBottom = pb + Math.max(...rows.map(k => k.offsetHeight)) + 'px'; cands = search(); }
    list.scrollTop = cands.length ? cands.reduce((p, q) => Math.abs(q - ideal) < Math.abs(p - ideal) ? q : p) : ideal;
  };
  requestAnimationFrame(place);
  if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(place);
}
/** How sure an agent is, as a bar and a number. */
export function confMeter(c) {
  return h('div', { class: 'conf', style: { '--c': c } }, h('span', { class: 'bar' }, h('i')), h('span', { class: 'cn label' }, 'confidence ' + c.toFixed(2)));
}

let picked = null, pickedOf = null, pickedFor = null; // the choice you have just made something of, by its name, and how long it may take to be drawn
/** Whether the keyboard is in no part of the page, only at its beginning. */
export const nowhere = () => { const at = document.activeElement; return !at || at === document.body || at.id === 'main' || !at.isConnected || !!at.closest('[hidden], [inert]'); };
/** A word that opens a menu under it, to put another in its place. options: [[id, label], …] */
export function pick(name, options, chosen, choose) {
  const again = picked === name; // it is drawn again because you chose from it: the keyboard stays with it
  const set = ([, text, face]) => (face ? h('span', { class: 'own-face', style: { fontFamily: `"${face}", ${face === 'Garamond' ? '"EB Garamond", ' : ''}var(--f-text)` } }, text) : text), label = set(options.find(o => o[0] === chosen) || options[0]); // a typeface is named in itself
  if (options.length < 2) return h('span', { class: 'menu-word' }, label);
  const button = h('button', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, h('span', { class: 'sr-only' }, name + ': '), label);
  button.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 8 8" aria-hidden="true"><path d="M1 2.5 4 5.5 7 2.5"/></svg>');
  const root = h('span', { class: 'menu-word' }, button);
  const open = () => openMenu(button, options.map(([id, ...rest]) => ({ label: set([id, ...rest]), on: id === chosen, act: () => { picked = name; pickedOf = id; clearTimeout(pickedFor); pickedFor = setTimeout(() => { picked = null; }, 5000); choose(id); } })), { within: root, label: name });
  if (again) requestAnimationFrame(() => { if (!button.isConnected || picked !== name) return; if (nowhere()) button.focus({ preventScroll: true }); if (chosen === pickedOf) picked = null; }); // once it shows what you chose, that is done
  button.addEventListener('click', open);
  return root;
}

/** One of a few: a row of words, the chosen one marked. Arrows move among them, and choose; with passed they only call that,
    for a choice that must be pressed. */
export function choice(name, options, chosen, choose, passed = choose) {
  const row = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': name }, options.map(([id, label]) =>
    h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(id === chosen), tabindex: id === chosen ? 0 : -1, onclick: () => choose(id) }, label)));
  roam(row, passed);
  return row;
}
/** Arrows move among the radios of a row. */
export function roam(row, choose) {
  row.addEventListener('keydown', e => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!by) return;
    e.preventDefault();
    const all = [...row.querySelectorAll('[role=radio]')], next = all[(all.indexOf(document.activeElement) + by + all.length) % all.length];
    next.focus({ preventScroll: true }); choose(next.dataset.id);
  });
}
/** The yes to a question that has just come up, perhaps in the place of another: the second half of a double click is no yes. */
export function unread(yes) { yes.style.pointerEvents = 'none'; setTimeout(() => { yes.style.pointerEvents = ''; }, 600); return yes; }
export function markChoice(row, id) { row.querySelectorAll('[role=radio]').forEach(b => { const is = b.dataset.id === id; b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; }); }

/** A page with nothing on it yet, standing in a large drawing of the theme's own, which comes when it is there (nothing.js).
    name: its heading, in words or as an element. ways: what can be done, the first of them the one that counts. */
export function nothing(name, ...ways) {
  const title = name.nodeType ? name : h('h1', null, name), acts = h('div', { class: 'no-ways' }, ways.flat().filter(Boolean));
  const el = h('div', { class: 'nothing', 'data-empty': 'true' }, h('div', { class: 'no-words' }, title, acts));
  import('./nothing.js').then(m => m.picture(el, title, acts)).catch(e => console.error('nothing', e));
  return el;
}
/** On a page with only a few lines, the drawing alone, in the room below them: from their left edge, or the window's, when wide. */
export const below = (lines, name, wide = false) => { import('./nothing.js').then(m => lines.isConnected && m.under(lines, name, wide)).catch(e => console.error('nothing', e)); };

const NAMED = /\b(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
/** Why there was no answer, as it is true now: "It is back at 8pm." was said of the day it stopped, at. */
export const whyNow = (error, at) => {
  const then = new Date(at || Date.now()), today = then.toDateString() === new Date().toDateString();
  return today ? error : error.replace(/ It is back ([^.]*)\./, (all, when) => (NAMED.test(when) && Date.now() - then < 6 * 864e5 ? all : '')).replace(/^((?:(?!It is back).)*) Try again then\b/, '$1 Try again').replace(/ has reached /, ' had reached ');
};

/* A shelf for somebody who does not see it: one list, one Tab stop, and the book in hand is the one that is said.
   A theme draws the books, each with role=option and the id book-<id>, and may draw a row only when it comes near. */

/** now(): { id, ids, more } the book in hand, all of them in order, and what else to say of it. Returns { point(), told(title, by), stop() }. */
export function shelfSaid(shelf, name, now) {
  Object.assign(shelf, { tabIndex: 0, role: 'listbox', ariaLabel: name });
  const point = () => {
    shelf.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])').forEach(el => { el.tabIndex = -1; });
    shelf.querySelectorAll('canvas:not([aria-hidden])').forEach(el => el.setAttribute('aria-hidden', 'true'));
    const { id, ids, more } = now(), book = document.getElementById('book-' + id);
    if (!book || !shelf.contains(book)) return;
    for (const [key, value] of [['aria-posinset', ids.indexOf(id) + 1], ['aria-setsize', ids.length], ['aria-description', more || '']]) if (book.getAttribute(key) !== String(value)) book.setAttribute(key, value);
    if (shelf.getAttribute('aria-activedescendant') !== book.id) shelf.setAttribute('aria-activedescendant', book.id);
  };
  const watch = new MutationObserver(point);
  watch.observe(shelf, { childList: true, subtree: true });
  point();
  return {
    point,
    /** Another book was chosen from somewhere that does not say so by itself, such as the bar. The way in to a book has its title in its name. */
    told: (title, by) => { const at = document.activeElement; if (!shelf.contains(at) && !at?.ariaLabel?.endsWith(title)) announce([title, by].filter(Boolean).join(', ')); },
    stop: () => watch.disconnect(),
  };
}
