/* Pieces every place shares: a short message, an empty place, a place's title, a link to anything in the
   archive, a list that rests on whole rows, and an agent's confidence. */
import { A, provLabel } from './archive.js';
import { button } from './controls.js';
import { h } from './dom.js';
import { PLACES, hrefFor } from './router.js';

let toastTimer = null;
/** A short message at the foot of the window. act: { label, run }, something still to be done about it
    ("Removed. Undo"); the message then stays longer, and as long as the pointer or the focus is on it. */
export function toast(msg, act = null) {
  const t = document.getElementById('toast');
  const hide = () => { if (act && t.matches(':hover, :focus-within')) wait(); else t.hidden = true; };
  const wait = () => { clearTimeout(toastTimer); toastTimer = setTimeout(hide, act ? 8000 : 2600); };
  t.replaceChildren(msg, ...(act ? [button(act.label, () => { t.hidden = true; act.run(); })] : []));
  t.hidden = false; wait();
}

/** One line, and the one thing to do about it: { label, href } or { label, onclick }. */
export function emptyState(line, action) {
  return h('div', { class: 'live-empty' },
    h('p', { class: 'live-empty-line' }, line),
    action && action.href ? h('a', { class: 'c-button main', href: action.href }, action.label) : null,
    action && action.onclick ? button(action.label, action.onclick, { main: true }) : null);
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
