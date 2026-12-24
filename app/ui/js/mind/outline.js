/* The headings of a long note under its name in the column: they lead there, and a section is moved by them with all that
   is under it, by Alt and an arrow or with the mouse. */
import { h } from '../dom.js';
import { blocksOf } from './markdown.js';

const level = (src, b) => /^#+/.exec(src.slice(b.start))[0].length,
  still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The sections of a note: { i: the block that names it, level, from, to }, each with all that is under it. */
export function sectionsOf(src) {
  const heads = blocksOf(src)
    .map((b, i) => ({ ...b, i }))
    .filter(b => b.kind === 'head')
    .map(b => ({ i: b.i, level: level(src, b), from: b.start }));
  return heads.map((x, k) => ({ ...x, to: heads.slice(k + 1).find(y => y.level <= x.level)?.from ?? src.length }));
}
/** Where a section can go so that nothing else changes what it is under: [the place in the source, …], its own left out. */
export function placesFor(src, i) {
  const all = sectionsOf(src),
    me = all.find(x => x.i === i);
  if (!me) return [];
  const others = all.filter(x => x.from < me.from || x.from >= me.to),
    under = others.some(x => x.from < me.from && x.level < me.level),
    fits = at => at !== me.from && at !== me.to && (!under || others.some(x => x.from < at && x.level < me.level));
  return [...others.filter(x => x.level <= me.level).map(x => x.from), src.length].filter(fits);
}
/** The note with a section moved to one of its places. The empty lines between sections stay where they are. */
export function moveSection(src, i, at) {
  const me = sectionsOf(src).find(x => x.i === i),
    down = at > me.from,
    [a, m, z] = down ? [me.from, me.to, at] : [at, me.from, me.to],
    part = (x, y) => /^([\s\S]*?)([\r\n]*)$/.exec(src.slice(x, y)),
    [, one, gap] = part(a, m),
    [, two, end] = part(m, z);
  return src.slice(0, a) + two + gap + one + end + src.slice(z);
}
/** Each heading with its own words, up to the next one. */
const own = src => sectionsOf(src).map((x, k, all) => ({ ...x, words: src.slice(x.from, all[k + 1]?.from).trimEnd() }));
/** Whether every heading still stands over its words after a move: where words that stay code or a comment to the end of the note stand, it may not. */
const said = src =>
  own(src)
    .map(x => x.words)
    .sort()
    .join('\n\0\n');
export const holds = (src, i, at) => said(moveSection(src, i, at)) === said(src);
/** Where a section is once the words of the note are others: beside what changed, or, when it was moved itself, where its own
    words are now. → the block that names it, or null when that cannot be said. */
export function whereNow(src, i, now) {
  const me = own(src).find(x => x.i === i),
    all = own(now),
    short = Math.min(src.length, now.length);
  if (!me) return null;
  let above = 0,
    below = 0;
  while (above < short && src[above] === now[above]) above++;
  while (below < short - above && src.at(-1 - below) === now.at(-1 - below)) below++;
  const at = me.from + me.words.length <= above ? me.from : me.from >= src.length - below ? me.from + now.length - src.length : null,
    same = all.filter(x => x.words === me.words);
  return (all.find(x => x.from === at && x.level === me.level) || (same.length === 1 && same[0]))?.i ?? null;
}

/* list: the column. sheet: the page you write on. named: marks a first heading that only says the name of the note. */
export function outline(list, scroll, sheet, named = () => {}) {
  const body = sheet.el;
  let rows = [],
    reads = '',
    box = null,
    carried = false, // it was carried, not pressed
    anew = null; // what a drag does when the outline is drawn anew under it
  const heads = () => (named(), [...body.querySelectorAll('.md-block:is(h2, h3, h4)')].filter(x => !x.classList.contains('is-name'))),
    see = x => scroll.scrollTo({ top: x.offsetTop - 40, behavior: still() ? 'auto' : 'smooth' });
  const mark = () => {
    const at = rows.findLastIndex(r => r.head.offsetTop - 80 <= scroll.scrollTop);
    rows.forEach((r, i) => r.el.classList.toggle('on', i === at));
  };
  function draw() {
    const all = heads(),
      top = Math.min(...all.map(x => +x.tagName[1])),
      shown = all.filter(x => +x.tagName[1] <= top + (all.length > 12 ? 0 : 1)),
      here = list.querySelector('.nc-note.on'),
      had = rows.map(r => r.el);
    for (const x of list.querySelectorAll('.nc-heads')) if (x !== box) x.remove();
    reads = all.map(x => x.tagName + x.textContent).join('\n');
    rows = [];
    if (shown.length < 3 || !here) {
      box?.remove();
      box = null;
      return void anew?.();
    }
    if (!box) {
      box = h('div', { class: 'nc-heads', role: 'group', 'aria-label': 'In this note' });
      box.addEventListener('click', e => {
        const r = rows.find(x => x.el === e.target.closest('button'));
        if (r && !carried) see(r.head);
      });
      box.addEventListener('keydown', key);
      box.addEventListener('pointerdown', drag);
    }
    rows = shown.map(head => ({ head, n: all.indexOf(head), says: head.textContent }));
    again(had);
    for (const [i, r] of rows.entries()) {
      r.el.classList.toggle('deep', +r.head.tagName[1] > top);
      if (box.children[i] !== r.el) box.insertBefore(r.el, box.children[i] || null);
    }
    if (here.nextSibling !== box) here.after(box);
    mark();
    anew?.();
  }
  /** What you press, or are at, stays under your hand: a row that says what it said is the button it was. They are known from
      the top and from the end, since what you wrote is between the two; of the others by what they say, or by their number. */
  function again(had) {
    const take = (r, i) => ([r.el] = had.splice(i, 1)),
      left = () => rows.filter(r => !r.el);
    for (const r of rows) {
      if (had[0]?.textContent !== r.says) break;
      take(r, 0);
    }
    for (const r of left().reverse()) {
      if (had.at(-1)?.textContent !== r.says) break;
      take(r, had.length - 1);
    }
    for (const r of left()) {
      const i = had.findIndex(x => x.textContent === r.says);
      if (i >= 0) take(r, i);
    }
    if (left().length === had.length)
      for (const r of left()) {
        take(r, 0);
        r.el.textContent = r.says;
      }
    for (const r of left()) r.el = h('button', { type: 'button', 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' }, r.says);
    for (const x of had) x.remove();
  }

  /* Which block of the note a row names. It is asked for each time: what you write above it moves it on. */
  const blockOf = row => +row.head.dataset.i;
  /** The outline as the page is now. */
  function fresh() {
    const all = heads();
    if (all.map(x => x.tagName + x.textContent).join('\n') !== reads) draw();
    else for (const r of rows) r.head = all[r.n];
  }
  /** Ends what you are writing. → the row that was pressed, or stands in its place. */
  function settled(el) {
    const k = rows.findIndex(r => r.el === el),
      name = el.textContent,
      many = rows.length;
    if (k < 0) return null;
    sheet.close();
    fresh();
    return rows.find(r => r.el === el) || near(name, k) || (rows.length === many ? rows[k] : null);
  }
  /** The row with this name that is nearest to where one stood. */
  const near = (name, k) =>
    rows.filter(r => r.el.textContent === name).reduce((a, b) => (a && Math.abs(rows.indexOf(a) - k) <= Math.abs(rows.indexOf(b) - k) ? a : b), null);

  /** The places where the section of a row can land, and the row each is above. */
  const landings = (src, row) => {
    const all = sectionsOf(src),
      known = new Map(); // it takes a moment to say, so only of the places you come to
    return placesFor(src, blockOf(row))
      .map(at => ({ at, row: rows.find(r => blockOf(r) === all.find(x => x.from === at)?.i), holds: () => known.get(at) ?? (known.set(at, holds(src, blockOf(row), at)), known.get(at)) }))
      .filter(p => p.row || p.at === src.length);
  };
  /** Moves the section of a row to a place, and goes along. */
  function move(row, at) {
    const src = sheet.text(),
      i = blockOf(row);
    if (!holds(src, i, at)) return;
    const all = sectionsOf(src),
      me = all.find(x => x.i === i),
      was = new Map(rows.map(r => [r.el.textContent, r.el.getBoundingClientRect().top])),
      next = moveSection(src, i, at),
      above = all.filter(x => x.from < at && (x.from < me.from || x.from >= me.to)).length,
      to = sectionsOf(next)[above];
    sheet.fill(next);
    draw();
    const now = rows.find(r => blockOf(r) === to.i);
    if (!now) return;
    now.el.focus({ preventScroll: true });
    now.el.scrollIntoView({ block: 'nearest' });
    see(now.head);
    if (!still())
      for (const r of rows) {
        const by = (was.get(r.el.textContent) ?? r.el.getBoundingClientRect().top) - r.el.getBoundingClientRect().top;
        if (by) r.el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
      }
  }
  function key(e) {
    let row = rows.find(r => r.el === e.target);
    if (!row || e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key)) {
      e.preventDefault();
      const i = rows.indexOf(row),
        name = row.el.textContent;
      row = settled(row.el);
      const src = sheet.text(),
        block = row && blockOf(row);
      sheet.undo(/y/i.test(e.key) || e.shiftKey);
      draw();
      const now = whereNow(src, block, sheet.text());
      (rows.find(r => blockOf(r) === now) || near(name, i) || rows[Math.min(i, rows.length - 1)])?.el.focus({ preventScroll: true });
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !/^Arrow(Up|Down)$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    row = settled(row.el);
    if (!row) return;
    const src = sheet.text(),
      me = sectionsOf(src).find(x => x.i === blockOf(row)),
      all = landings(src, row),
      to = e.key === 'ArrowUp' ? all.findLast(p => p.at < me.from && p.holds()) : all.find(p => p.at > me.from && p.holds());
    if (to) move(row, to.at);
  }
  function drag(e) {
    const el = e.target.closest('button');
    if (!el || e.button || e.pointerType === 'touch') return;
    let row = settled(el);
    if (!row) return;
    const src = sheet.text(),
      name = row.el.textContent,
      k = rows.indexOf(row),
      all = sectionsOf(src),
      me = all.find(x => x.i === blockOf(row)),
      y = e.clientY;
    let places = null,
      land = null,
      line = null,
      last = null;
    const over = f => {
      if (!(f.buttons & 1)) return stop(); // it was let go where nobody saw it
      last = f;
      if (!places) {
        if (Math.abs(f.clientY - y) < 5) return;
        const end = rows.at(-1).el;
        places = landings(src, row).map(p => ({ ...p, y: p.row ? p.row.el.offsetTop : end.offsetTop + end.offsetHeight }));
        for (const r of rows) r.el.classList.toggle('moving', all.some(x => x.i === blockOf(r) && x.from >= me.from && x.from < me.to));
        line = h('i', { class: 'nc-land' + (row.el.classList.contains('deep') ? ' deep' : ''), hidden: true });
        box.append(line);
      }
      const at = f.clientY - box.getBoundingClientRect().top,
        own = Math.abs(at - (row.el.offsetTop + row.el.offsetHeight / 2)) < row.el.offsetHeight / 2;
      land = own ? null : places.reduce((a, b) => (a && Math.abs(a.y - at) <= Math.abs(b.y - at) ? a : b), null);
      if (land && !land.holds()) land = null; // it would be refused there
      line.hidden = !land;
      if (land) line.style.top = land.y + 'px';
    };
    // A first save or a new name draws the outline anew: what you carry stays in your hand.
    anew = () => {
      const f = places && last;
      row = near(name, k);
      if (!row || sheet.text() !== src) return stop();
      places = null;
      line?.remove();
      if (f) over(f);
    };
    const stop = () => {
      anew = null;
      for (const [n, f] of [['pointermove', over], ['pointerup', up], ['pointercancel', stop]]) removeEventListener(n, f);
      removeEventListener('keydown', esc, true);
      line?.remove();
      for (const r of rows) r.el.classList.remove('moving');
    };
    const up = () => {
      stop();
      if (!places) {
        if (el.isConnected) return;
        see(row.head); // drawn anew under the press: no click comes
        return row.el.focus({ preventScroll: true });
      }
      carried = true;
      setTimeout(() => (carried = false));
      if (land && sheet.text() === src) move(row, land.at);
    };
    const esc = f => {
      if (f.key !== 'Escape') return;
      f.preventDefault();
      f.stopPropagation();
      stop();
    };
    for (const [n, f] of [['pointermove', over], ['pointerup', up], ['pointercancel', stop]]) addEventListener(n, f);
    addEventListener('keydown', esc, true);
  }

  // A heading you write, change or take out is there when you leave the line.
  const watch = new MutationObserver(() => {
    if (!body.querySelector(':scope > .md-edit')) fresh();
  });
  watch.observe(body, { childList: true });
  scroll.addEventListener('scroll', mark, { passive: true });
  draw();
  return {
    draw(into) {
      list = into;
      draw();
    },
    stop: () => watch.disconnect(),
  };
}
