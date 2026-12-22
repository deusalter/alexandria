/* Pieces every place shares: a short message, an empty place, a place's title, a link to anything in the
   archive, a list that rests on whole rows, and an agent's confidence. */
import { A, provLabel } from './archive.js';
import { h } from './dom.js';
import { PLACES, hrefFor } from './router.js';

export const count = (n, one, many = one + 's') => n.toLocaleString() + ' ' + (n === 1 ? one : many);

let toastTimer = null;
/** A short message at the foot of the window. action: { label, run }, one thing to do about it. */
export function toast(msg, ms = 2600, action = null) {
  const t = document.getElementById('toast'), hide = () => { t.hidden = true; };
  t.replaceChildren(msg, ...(action ? [h('button', { type: 'button', onclick: () => { hide(); action.run(); } }, action.label)] : [])); t.hidden = false;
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

/** A word that opens a short list under it, to put another in its place. options: [[id, label], …] */
export function pick(name, options, chosen, choose) {
  const label = (options.find(o => o[0] === chosen) || options[0])[1];
  if (options.length < 2) return h('span', { class: 'menu-word' }, label);
  const button = h('button', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': name + ': ' + label, html: '' }, label);
  button.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 8 8" aria-hidden="true"><path d="M1 2.5 4 5.5 7 2.5"/></svg>');
  const root = h('span', { class: 'menu-word' }, button);
  let list = null, at = 0;
  const mark = () => { [...list.children].forEach((o, i) => o.classList.toggle('at', i === at)); list.setAttribute('aria-activedescendant', list.children[at].id); list.children[at].scrollIntoView({ block: 'nearest' }); };
  const close = focus => { if (!list) return; list.remove(); list = null; button.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', away, true); if (focus) button.focus(); };
  const away = e => { if (!root.contains(e.target)) close(false); };
  const open = () => {
    at = Math.max(0, options.findIndex(o => o[0] === chosen));
    list = h('div', { class: 'menu-list even', role: 'listbox', tabindex: -1, 'aria-label': name,
      onkeydown: e => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        const typed = /^\S$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey ? options.findIndex((o, i) => i > at && o[1].toLowerCase().startsWith(e.key.toLowerCase())) : -1;
        if (by) at = (at + by + options.length) % options.length;
        else if (e.key === 'Home' || e.key === 'PageUp') at = 0; else if (e.key === 'End' || e.key === 'PageDown') at = options.length - 1;
        else if (e.key === 'Enter' || e.key === ' ') { const id = options[at][0]; close(true); choose(id); }
        else if (e.key === 'Escape') close(true); else if (e.key === 'Tab') { close(true); return; }
        else if (typed >= 0) at = typed; else if (!/^(\S|Arrow.*)$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault(); e.stopPropagation(); if (list) mark();
      } }, options.map(([id, text], i) => h('div', { role: 'option', id: 'pick-' + id.replace(/\W+/g, '-'), 'aria-selected': String(id === chosen), onclick: () => { close(true); choose(id); }, onpointermove: () => { if (at !== i) { at = i; mark(); } } }, text)));
    root.append(list); button.setAttribute('aria-expanded', 'true'); mark(); list.focus({ preventScroll: true });
    addEventListener('pointerdown', away, true);
  };
  button.addEventListener('click', () => (list ? close(true) : open()));
  button.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && !list) { e.preventDefault(); e.stopPropagation(); open(); } });
  return root;
}

/** One of a few: a row of words, the chosen one marked. Arrows move among them. */
export function choice(name, options, chosen, choose) {
  const row = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': name }, options.map(([id, label]) =>
    h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(id === chosen), tabindex: id === chosen ? 0 : -1, onclick: () => choose(id) }, label)));
  roam(row, choose);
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
export function markChoice(row, id) { row.querySelectorAll('[role=radio]').forEach(b => { const is = b.dataset.id === id; b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; }); }
