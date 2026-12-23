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

/* list: the column. sheet: the page you write on. */
export function outline(list, scroll, sheet) {
  const body = sheet.el;
  let rows = [],
    reads = '',
    box = null,
    carried = false; // it was carried, not pressed
  const heads = () => [...body.querySelectorAll('.md-block:is(h2, h3, h4)')].filter(x => !x.classList.contains('is-name')),
    see = x => scroll.scrollTo({ top: x.offsetTop - 40, behavior: still() ? 'auto' : 'smooth' });
  const mark = () => {
    const at = rows.findLastIndex(r => r.head.offsetTop - 80 <= scroll.scrollTop);
    rows.forEach((r, i) => r.el.classList.toggle('on', i === at));
  };
  function draw() {
    const all = heads(),
      top = Math.min(...all.map(x => +x.tagName[1])),
      shown = all.filter(x => +x.tagName[1] <= top + (all.length > 12 ? 0 : 1)),
      here = list.querySelector('.nc-note.on');
    box?.remove();
    list.querySelector('.nc-heads')?.remove();
    box = null;
    reads = all.map(x => x.tagName + x.textContent).join('\n');
    rows = [];
    if (shown.length < 3 || !here) return;
    rows = shown.map(head => {
      const el = h('button', { type: 'button', class: +head.tagName[1] > top ? 'deep' : null, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' }, head.textContent);
      return { el, head, i: +head.dataset.i };
    });
    box = h('div', { class: 'nc-heads', role: 'group', 'aria-label': 'In this note' }, rows.map(r => r.el));
    box.addEventListener('click', e => {
      const r = rows.find(x => x.el === e.target.closest('button'));
      if (r && !carried) see(r.head);
    });
    box.addEventListener('keydown', key);
    box.addEventListener('pointerdown', drag);
    here.after(box);
    mark();
  }

  /** The places where the section of a row can land, and the row each is above. */
  const landings = (src, row) => {
    const all = sectionsOf(src);
    return placesFor(src, row.i)
      .map(at => ({ at, row: rows.find(r => r.i === all.find(x => x.from === at)?.i) }))
      .filter(p => p.row || p.at === src.length);
  };
  /** Moves the section of a row to a place, and goes along. */
  function move(row, at) {
    const src = sheet.text(),
      all = sectionsOf(src),
      me = all.find(x => x.i === row.i),
      was = new Map(rows.map(r => [r.el.textContent, r.el.getBoundingClientRect().top])),
      next = moveSection(src, row.i, at),
      above = all.filter(x => x.from < at && (x.from < me.from || x.from >= me.to)).length,
      to = sectionsOf(next)[above];
    sheet.fill(next);
    draw();
    const now = rows.find(r => r.i === to.i);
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
    const row = rows.find(r => r.el === e.target);
    if (!row || e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key)) {
      const i = rows.indexOf(row);
      e.preventDefault();
      sheet.undo(/y/i.test(e.key) || e.shiftKey);
      draw();
      rows[Math.min(i, rows.length - 1)]?.el.focus({ preventScroll: true });
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !/^Arrow(Up|Down)$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const src = sheet.text(),
      me = sectionsOf(src).find(x => x.i === row.i),
      all = landings(src, row).map(p => p.at),
      at = e.key === 'ArrowUp' ? all.findLast(x => x < me.from) : all.find(x => x > me.from);
    if (at != null) move(row, at);
  }
  function drag(e) {
    const row = rows.find(r => r.el === e.target.closest('button'));
    if (!row || e.button || e.pointerType === 'touch') return;
    const src = sheet.text(),
      all = sectionsOf(src),
      me = all.find(x => x.i === row.i),
      y = e.clientY;
    let places = null,
      land = null,
      line = null;
    const over = f => {
      if (!places) {
        if (Math.abs(f.clientY - y) < 5) return;
        const last = rows.at(-1).el;
        places = landings(src, row).map(p => ({ at: p.at, y: p.row ? p.row.el.offsetTop : last.offsetTop + last.offsetHeight }));
        for (const r of rows) r.el.classList.toggle('moving', all.some(x => x.i === r.i && x.from >= me.from && x.from < me.to));
        line = h('i', { class: 'nc-land' + (row.el.classList.contains('deep') ? ' deep' : ''), hidden: true });
        box.append(line);
      }
      const at = f.clientY - box.getBoundingClientRect().top,
        own = Math.abs(at - (row.el.offsetTop + row.el.offsetHeight / 2)) < row.el.offsetHeight / 2;
      land = own ? null : places.reduce((a, b) => (a && Math.abs(a.y - at) <= Math.abs(b.y - at) ? a : b), null);
      line.hidden = !land;
      if (land) line.style.top = land.y + 'px';
    };
    const stop = () => {
      for (const [n, f] of [['pointermove', over], ['pointerup', up], ['pointercancel', stop]]) removeEventListener(n, f);
      removeEventListener('keydown', esc, true);
      line?.remove();
      for (const r of rows) r.el.classList.remove('moving');
    };
    const up = () => {
      stop();
      if (!places) return;
      carried = true;
      setTimeout(() => (carried = false));
      if (land) move(row, land.at);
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
    if (!body.querySelector(':scope > .md-edit') && heads().map(x => x.tagName + x.textContent).join('\n') !== reads) draw();
    else for (const r of rows) if (!r.head.isConnected) (r.head = heads().find(x => x.id === r.head.id && x.tagName === r.head.tagName) || r.head), (r.i = +r.head.dataset.i);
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
