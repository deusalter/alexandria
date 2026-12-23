/* A path through your books that an agent laid out (thread.follow): the pages in order, and why you are on each. It
   lies along the foot of whatever place shows the page, put there after the place has drawn itself, so that no place
   has to know of it. hand.js calls it after every drawing. */
import { agentName } from '../archive.js';
import { askOpen } from '../ask.js';
import { on } from '../bus.js';
import { h, md } from '../dom.js';
import { onKey } from '../keys.js';
import { go, hrefFor } from '../router.js';
import { searching } from '../search.js';
import { state } from '../state.js';
import { bookName, workOf } from './things.js';

const HERE = ['reader', 'studio', 'human-memory']; // the places a page of a path can be in
const whole = hash => String(hash || '').split('?')[0]; // the Reader writes into the address where on the page you are
let path = null, // the one you are on
  at = 0, // the stop you were at last
  step = null; // goes along it, while its line is on the page

// Contents, Type, what agents changed, a menu, the Evidence picker, Search and Ask lie over the page: a key pressed
// then is theirs, not the path's.
const OVER = '.page-panel:not([hidden]), .type-line:not([hidden]), #hand:not([hidden]), .menu-list, .ev-pick';
const covered = () => searching() || askOpen() || !!document.querySelector(OVER);

// ] and [ go along the path, whatever else they do on a page that is on none (in the Reader, the next chapter).
document.addEventListener(
  'keydown',
  e => {
    const way = { ']': 1, '[': -1 }[e.key];
    if (!step || !way || e.ctrlKey || e.metaKey || e.altKey || covered()) return;
    if (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    e.preventDefault();
    e.stopPropagation();
    step(way);
  },
  true,
);

/** Whether a stop is on the page you are on. */
const near = stop => !!stop && whole(hrefFor(stop.ref)) === whole(state.route.hash);
// Reading on, you may come into the chapter of another stop: then you are there.
on('address', () => { if (step && !near(path.stops[at]) && path.stops.some(near)) walk(path); });

const same = (a, b) => !!a && !!b && JSON.stringify([a.title, a.stops]) === JSON.stringify([b.title, b.stops]);
// The page above ends where the path begins, however many lines the reason takes.
const tall = new ResizeObserver(([line]) => document.getElementById('main').style.setProperty('--path-h', line.target.offsetHeight + 'px'));

/** Draws the path you are on, or takes it away. */
export function walk(laid) {
  document.querySelectorAll('#main > .path').forEach(el => el.remove());
  tall.disconnect();
  const on = !!laid && HERE.includes(state.route.surface);
  document.body.classList.toggle('on-path', on);
  if (!on) document.getElementById('main').style.removeProperty('--path-h');
  // While you hold U the path is only out of sight: your place on it is kept.
  if (!document.body.classList.contains('holding')) {
    if (!same(path, laid)) at = 0;
    path = laid;
  }
  step = null;
  if (!on) return;
  const { stops, title, by } = laid,
    main = document.getElementById('main');
  // You may have come here by another way: then you are at the stop of this page; if it is none, at the one you left.
  const found = [at, at + 1, at - 1, ...stops.keys()].find(i => near(stops[i]));
  if (found >= 0) at = found;
  const to = i => {
    if (!stops[i]) return;
    at = i;
    go(hrefFor(stops[i].ref));
  };
  const bead = (s, i) =>
    h('button', {
      type: 'button',
      class: 'pa-bead' + (i === at ? ' on' : i < at ? ' been' : ''),
      style: { '--cloth': workOf(s.ref).spineColor || null },
      title: bookName(s.ref),
      'aria-label': `${i + 1}, ${bookName(s.ref)}`,
      'aria-current': i === at ? 'step' : null,
      onclick: () => to(i),
    });
  const turn = (i, way) =>
    stops[i]
      ? h(
          'button',
          { type: 'button', class: 'pa-turn ' + way, onclick: () => to(i) },
          h('span', { class: 'pa-to' }, bookName(stops[i].ref)),
        )
      : h('span', { class: 'pa-turn' });
  const line = main.appendChild(
    h(
      'nav',
      { class: 'path even', 'aria-label': title },
      h('div', { class: 'pa-line', style: { '--come': stops.length > 1 ? at / (stops.length - 1) : 1 } }, stops.map(bead)),
      turn(at - 1, 'back'),
      h(
        'p',
        { class: 'pa-why mk-agent', 'data-agent': by },
        h('b', { class: 'mk-name' }, agentName(by)),
        ' ',
        h('span', { html: md(stops[at].why || '') }),
      ),
      turn(at + 1, 'on'),
    ),
  );
  main.style.setProperty('--path-h', line.offsetHeight + 'px');
  tall.observe(line);
  step = way => to(at + way);
  // The arrows too, where they do not turn the pages of a book.
  onKey(['ArrowRight'], () => !covered() && step?.(1));
  onKey(['ArrowLeft'], () => !covered() && step?.(-1));
}
