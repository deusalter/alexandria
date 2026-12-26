/* Your books lying in a pile, spines towards you, and your folders on top of them as sheets of paper: for choosing one
   of them, or none. A book is as thick and as long as it is, in its own cloth. The one you choose slides out. */
import { byline, called } from '../byline.js';
import { h } from '../dom.js';

const light = colour => {
  const [r, g, b] = (colour.match(/[\da-f]{2}/gi) || ['80', '80', '80']).map(x => parseInt(x, 16) / 255).map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const apart = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
/** The ink a title is stamped in, on a cloth given as #rrggbb. On a cloth neither light nor dark only plain black or white can be read. */
export function inkOn(cloth) {
  const best = inks => inks.reduce((a, b) => (apart(cloth, b) > apart(cloth, a) ? b : a)),
    ink = best(['#f7efdd', '#1d1812']);
  return apart(cloth, ink) >= 4.5 ? ink : best(['#ffffff', '#000000']);
}
// How far a thing lies from the edge of the pile: always the same for the same thing.
const lies = (id, most) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % (most + 1);

const lie = t => {
  if (!t) return { class: 'any' };
  if (!t.cloth) return { class: 'mk-you', style: { '--from': lies(t.id, 30), '--to': 24 + lies(t.id + '/', 40) } };
  const short = Math.round((236 - Math.min(236, t.long || 210)) * 1.6);
  return {
    class: 'sp',
    style: {
      '--cloth': t.cloth,
      '--on': inkOn(t.cloth),
      '--thick': Math.round(24 + Math.min(60, Math.max(8, t.thick || 20)) * 0.45),
      '--from': lies(t.id, 18),
      '--to': short + lies(t.id + '/', 18),
    },
  };
};
/** A book of yours as a thing in a pile. */
export const spine = w => ({ id: w.id, name: called(w), by: byline(w), cloth: w.spineColor || '#6b5f4e', thick: w.spineMm, long: w.heightMm });
/** Books that lie there closed, with nothing to choose: each opens where href(id) says. */
export function closed({ side, label, things, href }) {
  const rows = things.map(t => ({ by: t.by, el: h('a', { href: href(t.id), ...lie(t) }, h('span', null, t.name)) }));
  return Object.assign(h('nav', { class: `pick ${side}`, 'aria-label': label }, rows.map(r => r.el)), { settle: () => signed(rows) });
}
/** Once they are on the page: who wrote a book is said only where there is room for the whole of it. */
function signed(rows) {
  const said = rows.filter(r => r.by);
  for (const r of said) r.el.dataset.by = r.by;
  if (!said.length) return;
  const long = said.filter(r => r.el.scrollWidth > r.el.clientWidth);
  for (const r of long) delete r.el.dataset.by;
}

/* many(id): several may be chosen, and this says which are; then there is no any, and choose(id) is told of every press.
   side: 'l' or 'r'. things: [{ id, name, by?, cloth?, thick?, long? }], thick and long in millimetres; without a cloth it is
   a folder of yours. any: what choosing none of them is called. on: the id chosen, or null. choose(id) is told of a change. */
export function pile({ side, label, any, things, on, choose, many = null }) {
  const rows = [...(many ? [] : [null]), ...things].map(t => ({
    id: t && t.id,
    by: t && t.cloth && t.by,
    cloth: t && t.cloth,
    el: h('button', { type: 'button', role: many ? 'checkbox' : 'radio', onclick: () => take(t && t.id), 'data-id': t && t.id, ...lie(t) }, h('span', null, t ? t.name : any)),
  }));
  const el = h(
    'div',
    { class: `pick ${side}`, role: many ? 'group' : 'radiogroup', 'aria-label': label, 'data-held': label },
    rows.map(r => r.el),
  );
  const mark = () => {
    for (const r of rows) {
      const is = many ? many(r.id) : r.id === on;
      r.el.classList.toggle('on', is);
      r.el.setAttribute('aria-checked', String(is));
      r.el.tabIndex = r.id === (many ? (on ?? rows[0].id) : on) ? 0 : -1;
    }
    el.classList.toggle('one', on != null);
  };
  const now = () => rows.find(r => r.id === on).el;
  function take(id, press = true) {
    on = id;
    if (many) {
      if (press) choose(id);
      mark();
      now().focus({ preventScroll: true });
      show(now());
      return;
    }
    mark();
    now().focus({ preventScroll: true });
    show(now());
    choose(id);
  }
  // The arrows go through the pile; the first letters of a name go straight to it.
  let typed = '',
    last = 0;
  el.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const s = { ArrowDown: 1, ArrowUp: -1 }[e.key],
      letter = e.key.length === 1 && (e.key !== ' ' || (typed && e.timeStamp - last < 900));
    if (!s && !letter) return;
    e.preventDefault();
    e.stopPropagation();
    if (s) return take(rows[(Math.max(0, rows.findIndex(r => r.id === on)) + s + rows.length) % rows.length].id, false);
    typed = (e.timeStamp - last < 900 ? typed : '') + e.key.toLowerCase();
    last = e.timeStamp;
    const to = things.find(t => t.name.toLowerCase().startsWith(typed)) || things.find(t => t.name.toLowerCase().includes(' ' + typed));
    if (to) take(to.id, false);
  });
  // Of hundreds of books only those in sight, and a pile's height above and below, are laid out (css/mind.css) and signed.
  const layOut = (come, again) => {
    for (const r of come) { r.near = true; r.el.classList.add('near'); }
    const top = el.scrollTop; // a pile is shorter while authors are tried, for their titles stand on one line, and then it moves
    signed(again ? rows.filter(r => r.near) : come);
    if (el.scrollTop !== top) el.scrollTop = top;
  };
  const near = again => {
    const from = el.scrollTop - el.clientHeight, to = from + 3 * el.clientHeight;
    layOut(rows.filter(r => !r.near && r.el.offsetTop + r.el.offsetHeight > from && r.el.offsetTop < to), again);
  };
  /** Brings one into sight: the chosen one, or the first of several. One far down is reached by laying out all above it: a title on two lines among them would push it out again. */
  function show(it = el.querySelector('.on')) {
    const at = rows.findIndex(r => r.el === it);
    if (at < 0) return;
    if (!rows[at].near) layOut(rows.slice(0, at + 1).filter(r => !r.near), false);
    rows[at].el.scrollIntoView({ block: 'nearest' });
    near(false);
  }
  el.addEventListener('scroll', () => near(false), { passive: true });
  mark();
  return Object.assign(el, {
    chosen: () => (many ? rows.filter(r => r.cloth && many(r.id)).map(r => r.el) : on == null ? null : now()),
    settle: () => near(true),
    show: () => show(),
  });
}
