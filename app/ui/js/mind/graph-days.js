/* The graph through time: #graph/days. At its side stands an edge of days (js/edge.js), a line for each day on which
   something came, as long as all there was by then. Coming here it plays from the first of them to the last; it stops
   on the day you press, and says what came on it. The drawings are told the days and the moment by
   window.graph.came() and window.graph.moment() (ui/graphs/came.js), and do the rest themselves. */
import { api } from '../archive.js';
import { h } from '../dom.js';
import { edge } from '../edge.js';
import { announce } from '../pieces.js';
import { timelineOf } from '../places/graph.js';
import { replace } from '../router.js';

export const DAYS = '#graph/days';
const MOST = 6; // names under a day
const ORDER = ['work', 'scene', 'memory', 'discovery', 'note', 'character'];
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const eased = t => t * t * (3 - 2 * t);

/** How long each day plays, in seconds. counts: how much came on each. A full day takes longer than a quiet one,
    and all of them together between 7 seconds and 45. */
export function pace(counts) {
  const all = Math.min(45, 7 + 0.32 * counts.length),
    weight = counts.map(n => 1 + Math.log2(1 + n / 3)),
    sum = weight.reduce((a, b) => a + b, 0);
  return weight.map(w => (all * w) / sum);
}

/** What came on a day, the greatest first: its chapters go without saying where the whole book came. */
export function cameOn(nodes) {
  const books = new Set(nodes.filter(n => n.type === 'work').map(n => n.cluster));
  const said = nodes.filter(n => ORDER.includes(n.type) || !books.has(n.cluster));
  const rank = n => ORDER.indexOf(n.type) + 1 || ORDER.length + 1; // what has no place in it comes last
  return said.sort((a, b) => rank(a) - rank(b) || b.weight - a.weight);
}

/** graph(): window.graph of the drawing, once it can be spoken to. show(id): chooses a thing in it; letGo(): lets go of it,
    true if there was one. chosen(): the id of what is chosen; drop(): puts its card away. from: the day to stand on, or
    null: it plays. left: now() of the days that stood here in another theme: it goes on from there. */
export function graphDays({ graph, show, letGo, chosen, drop, from, left }) {
  const date = h('h1', { class: 'gd-date' }),
    side = h('div', { class: 'gd-edge', onclick: () => playing && stop() }), // also on the day that is just playing
    button = h('button', { type: 'button', class: 'mbt gd-play', onclick: () => (playing ? stop() : play()) }, 'Play'),
    el = h('aside', { class: 'gdays', 'aria-label': 'Days' }, date, side, button);
  let days = [], // [{ day, nodes, words }], the oldest first
    given = null, // what the drawings are told
    came = new Map(), // the day of each thing, counted from 0; -1 has none
    strip = null,
    at = 0, // between two days: at 3 the first three are there
    shown = -1, // the day the strip has open
    named = -1, // the day whose names stand under it
    playing = false,
    frame = 0,
    gone = false;

  const tell = () => graph()?.moment(at);
  const none = words => {
    date.classList.add('none');
    date.replaceChildren(words);
    button.hidden = true;
  };
  /** The day of this moment, on the strip and above it. */
  function name(k) {
    if (k === shown || !days[k]) return;
    shown = k;
    const [y, m, d] = days[k].day.split('-').map(Number);
    date.replaceChildren(h('span', null, String(d)), ' ', h('span', { class: 'gd-month' }, `${MONTHS[m - 1]} ${y}`));
    strip.choose(days[k].day);
  }
  const more = n => h('div', { class: 'gd-more' }, `and ${n} more`);
  function names(k, most = MOST) {
    const all = cameOn(days[k].nodes);
    named = k;
    strip.beneath(
      h(
        'div',
        { class: 'gd-names', onkeydown: e => e.key === 'Escape' && letGo() && (e.preventDefault(), e.stopPropagation()) },
        all.slice(0, most).map(n => {
          const at = n.type === 'work' ? -1 : n.label.lastIndexOf(' · ');
          const by = ['claude', 'codex', 'antigravity'].includes(n.provenance) ? n.provenance : null;
          return h(
            'button',
            {
              type: 'button',
              dir: 'auto',
              'data-kind': n.type,
              'data-agent': by,
              'data-by': n.provenance,
              onclick: () => show(n.ref || n.id),
            },
            n.label.slice(at < 0 ? 0 : at + 3),
          );
        }),
        all.length > most ? more(all.length - most) : null,
      ),
    );
    const box = side.querySelector('.eg-beneath');
    if (most > 1 && box.scrollHeight > box.clientHeight + 1) names(k, Math.min(most, all.length) - 1); // as many as there is room for, none cut through
  }
  const sized = new ResizeObserver(() => requestAnimationFrame(() => !gone && named >= 0 && days[named] && !side.contains(document.activeElement?.closest('.gd-names')) && names(named)));
  sized.observe(side);
  function animate(step) {
    cancelAnimationFrame(frame);
    let last = performance.now();
    const next = now => {
      if (gone) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (step(dt) !== false) frame = requestAnimationFrame(next);
    };
    frame = requestAnimationFrame(next);
  }
  /** Stands on day k: through all the days between, or at once where things should not move. */
  function stand(k, { quick = false, quiet = false } = {}) {
    halt();
    const begin = at,
      end = k + 1,
      long = quick || calm.matches ? 0 : Math.min(1.5, 0.4 + 0.06 * Math.abs(end - begin));
    let t = 0;
    const dayOf = came.get(chosen());
    if (dayOf === null || dayOf > k) drop(); // it has not come by then
    name(k);
    names(k);
    replace(`${DAYS}?d=${days[k].day}`); // so that a reload, and Back, find this day
    if (!quiet)
      announce(
        `${date.textContent}: ${cameOn(days[k].nodes)
          .slice(0, MOST)
          .map(n => n.label)
          .join(', ')}`,
      );
    const step = dt => {
      t += dt;
      const part = long ? eased(Math.min(1, t / long)) : 1;
      at = begin + (end - begin) * part;
      tell();
      return part < 1;
    };
    if (step(0)) animate(step);
  }
  function halt() {
    playing = false;
    cancelAnimationFrame(frame);
    button.textContent = 'Play';
  }
  const stop = () => days.length && stand(Math.min(days.length - 1, Math.max(0, Math.ceil(at) - 1)));
  function play() {
    if (!days.length || playing) return;
    halt();
    playing = true;
    button.textContent = 'Stop';
    if (at >= days.length) at = 0;
    const dayOf = came.get(chosen());
    if (dayOf === null || dayOf >= at) drop();
    named = -1;
    strip.beneath(null);
    name(Math.max(0, Math.ceil(at) - 1));
    const long = pace(days.map(d => d.nodes.length)),
      every = Math.ceil(days.length / 60);
    let wait = at ? 0 : 0.5,
      held = 0;
    tell();
    animate(dt => {
      if (!graph()) return true; // it is still being drawn
      if ((wait -= dt) > 0) return true;
      if (calm.matches) {
        // day by day, each standing for a while
        if ((held -= dt) > 0) return true;
        held = 0.7;
        at = Math.min(days.length, Math.floor(at) + every);
      } else {
        for (let left = dt; left > 0 && at < days.length;) {
          const k = Math.floor(at),
            rest = (k + 1 - at) * long[k];
          if (rest > left) at += left / long[k];
          else at = k + 1;
          left -= rest;
        }
      }
      tell();
      name(Math.min(days.length - 1, Math.max(0, Math.ceil(at) - 1)));
      if (at < days.length) return true;
      stand(days.length - 1, { quick: true });
      return false;
    });
  }

  async function read() {
    const g = await api('GET', timelineOf());
    if (gone) return;
    const place = new Map(g.timeline.days.map((day, k) => [day, k]));
    const kNode = x => (x.day ? place.get(x.day) ?? -1 : x.type === 'note' ? null : -1); // notes without a known day do not stand from the start
    const kEdge = x => place.get(x.day) ?? -1;
    given = { days: place.size, nodes: g.nodes.map(n => [n.id, kNode(n)]), edges: g.edges.map(kEdge) };
    came = new Map(given.nodes);
    let there = g.nodes.filter(n => !n.day && n.type !== 'note').length;
    days = g.timeline.days.map(day => ({ day, nodes: [] }));
    for (const n of g.nodes) if (n.day) days[kNode(n)].nodes.push(n);
    for (const d of days) d.words = there += d.nodes.length;
    shown = -1;
    strip?.destroy();
    side.replaceChildren();
    button.hidden = !days.length;
    if (!days.length) return void none('No days yet');
    strip = edge(days.map(d => ({ key: d.day, at: d.day, words: d.words })).reverse(), {
      choose: day => stand(place.get(day)),
      label: 'Days',
    });
    side.append(strip.el);
    begin();
  }
  /** The days are read and the drawing is there, whichever came last. */
  function begin() {
    if (!strip || !graph()) return;
    graph().came(given);
    if (shown >= 0) return void tell(); // another drawing, or the same one drawn again
    const asked = days.findIndex(d => d.day === from);
    const on = left?.playing;
    at = Math.min(on ? left.at : days.length, days.length);
    left = null;
    if (from && asked < 0) replace(DAYS); // no such day
    if (on) play();
    else if (asked >= 0 || calm.matches) stand(asked >= 0 ? asked : days.length - 1, { quick: true, quiet: true });
    else play();
  }
  read().catch(e => {
    console.error(e);
    if (!gone) none('It could not be read');
  });

  return {
    el,
    /** The drawing can be spoken to now. */
    ready: begin,
    /** The archive has changed: you stay on the day you are on. */
    again() {
      if (shown >= 0) [from, left] = [days[shown].day, { at, playing }];
      return read().catch(console.error);
    },
    play: () => (playing ? stop() : play()),
    now: () => ({ at, playing }),
    /** Something was chosen in the drawing. What came later than the day that is shown is shown on its own. */
    chose: id => { const d = came.get(id); return shown >= 0 && typeof d === 'number' && d > shown && stand(d); },
    /** An arrow, Page Up or Down, Home or End: along the days. */
    step(key) {
      const list = side.querySelector('.eg-list');
      if (!list) return false;
      list.focus({ preventScroll: true });
      list.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: false, cancelable: true }));
      return true;
    },
    destroy() {
      gone = true;
      sized.disconnect();
      cancelAnimationFrame(frame);
      strip?.destroy();
      try {
        graph()?.moment(null);
      } catch (e) {
        console.error(e);
      }
    },
  };
}
