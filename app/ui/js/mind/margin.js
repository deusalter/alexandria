/* What stands beside a note: the notes it leads to, the sentences that lead to it, and those that only name it. */
import { api } from '../archive.js';
import { emit } from '../bus.js';
import { h } from '../dom.js';
import { ask, b, isNote, opening, stem, toNote } from './folders.js';
import { failed, sayUndo } from './undo.js';

/** Beside a note, level with the line that names it, stands each note it leads to. The sentences that lead here stand
    together where there is room for them. A thread runs from the edge of the page, never over your words. */
export function margin(P, n, scroll, body) {
  const box = h('div', { class: 'mg' }),
    lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  let out = [],
    into = [],
    frame = 0,
    own = 0; // how far it has been turned beyond the end of the page
  const later = () => (frame ||= requestAnimationFrame(place));
  /** One for each note it leads to, at the first line that does. */
  function say(now) {
    last = now;
    if (body && P.path && calledBy() !== asked) {
      named = []; // a new name is written in other places
      mentions();
    }
    const seen = new Set();
    out = [];
    for (const l of body ? now.outgoingLinks || [] : []) {
      const path = l.resolvedPath;
      if (!path || path === P.path || !isNote(path) || seen.has(path) || /embed/.test(l.kind)) continue;
      seen.add(path);
      const href = toNote(path),
        el = h(
          'a',
          { class: 'mg-to', href },
          h('span', { class: 'mg-title' }, l.title || stem(path)),
          l.opening ? h('span', { class: 'mg-say' }, opening(l.opening)) : null,
        ),
        lit = on => () => linksTo(href).forEach(a => a.classList.toggle('lit', on));
      for (const [kind, on] of [['pointerenter', true], ['focus', true], ['pointerleave', false], ['blur', false]]) el.addEventListener(kind, lit(on));
      out.push({ href, el });
    }
    const all = now.backlinks || [];
    into = (all.length > FEW + 1 && !more ? all.slice(0, FEW) : all).map(l => ({
      el: h(
        'a',
        { class: 'mg-from', href: toNote(l.path) },
        h('span', { class: 'mg-by' }, l.title || stem(l.path)),
        h(
          'span',
          { class: 'mg-say' },
          l.start == null ? plainLinks(l.text) : quoted(l.text, l.start, l.end),
        ),
      ),
    }));
    if (into.length) into.unshift({ el: h('h3', null, 'Linked from') });
    if (into.length - 1 < all.length && all.length)
      into.push({
        el: b(`${all.length - FEW} more`, () => {
          more = true;
          say(now);
          place(); // before it has the focus, so that it is known where it stands
          box.querySelectorAll('.mg-from')[FEW]?.focus();
        }, 'mg-more'),
      });
    const some = named.length > FEW + 1 && !allNamed ? named.slice(0, FEW) : named;
    if (some.length) into.push({ el: h('h3', null, 'Mentioned in') });
    for (const m of some)
      into.push({
        el: h(
          'div',
          { class: 'mg-named' },
          h('a', { class: 'mg-at', href: toNote(m.path) }, h('span', { class: 'mg-by' }, m.title || stem(m.path)), h('span', { class: 'mg-say' }, quoted(m.text, m.start, m.stop))),
          // The second click of a double one is not for the next place.
          b('Link', e => e.detail > 1 || link(m), 'mg-link', { 'aria-label': 'Link “' + m.words + '” in ' + (m.title || stem(m.path)) }),
        ),
      });
    if (some.length < named.length)
      into.push({
        el: b(`${named.length - FEW} more`, () => {
          allNamed = true;
          say(last);
          place();
          box.querySelectorAll('.mg-at')[FEW]?.focus();
        }, 'mg-more'),
      });
    // Drawn again, the keyboard stays where it was.
    const at = [...box.querySelectorAll('a, button')].indexOf(document.activeElement);
    box.replaceChildren(lines, ...into.map(x => x.el), ...out.map(x => x.el)); // Tab goes to what leads here first
    if (at >= 0) box.querySelectorAll('a, button')[at]?.focus({ preventScroll: true });
    later();
  }
  let more = false,
    allNamed = false,
    named = [], // where its name is written in other notes without a link
    asked = null,
    last = n;
  const calledBy = () => [P.path, ...(last.aliases || [])].join('\n');
  async function mentions() {
    const names = (asked = calledBy()),
      got = await ask('/api/notes/mentions', { path: P.path }).catch(() => null);
    if (!got || names !== calledBy()) return;
    named = got.mentions;
    say(last);
  }
  /** Puts the brackets around the name where it stands. Only if that note is still as it was when it was quoted. */
  async function link(m) {
    if (m.pressed) return;
    m.pressed = true;
    try {
      const { note } = await ask('/api/notes/file', { path: m.path });
      if (note.rev !== m.rev || note.content.slice(m.at, m.end) !== m.words) return mentions();
      const content = note.content.slice(0, m.at) + m.link + note.content.slice(m.end),
        { note: now } = await api('PUT', '/api/notes/file', { path: m.path, content, expectedRev: m.rev });
      await changed();
      sayUndo('Linked.', async () => {
        await api('PUT', '/api/notes/file', { path: m.path, content: note.content, expectedRev: now.rev });
        await changed();
      });
    } catch (e) {
      mentions();
      failed(e.status === 409 ? new Error('That note has changed since, so it was left as it is.') : e);
    }
  }
  /** What leads here, and what only names it, as they are now. */
  async function changed() {
    emit('notes:changed');
    const path = P.path,
      { note } = await ask('/api/notes/file', { path });
    if (path !== P.path || !box.isConnected) return;
    say({ ...last, backlinks: note.backlinks });
    await mentions();
  }
  const linksTo = href => (body ? [...body.querySelectorAll('a.wl')].filter(a => a.getAttribute('href').split('?')[0] === href) : []);
  function place() {
    frame = 0;
    if (!box.isConnected) return;
    if (body) sameName(body, P);
    const top = P.side.getBoundingClientRect().top,
      gone = scroll.scrollTop,
      u = box.offsetWidth / 244,
      gap = 24 * u,
      taken = [],
      threads = [];
    let end = 30 * u;
    for (const x of out) {
      const a = linksTo(x.href)[0],
        r = a && a.getClientRects()[0];
      x.el.hidden = !r;
      if (!r) continue;
      const line = r.top + r.height / 2 - top + gone,
        want = line - 14 * u;
      x.el.classList.remove('short');
      if (end - want > 90 * u) x.el.classList.add('short'); // a line with many links: their names are enough
      const y = Math.max(want, end);
      x.el.style.top = y + 'px';
      end = y + x.el.offsetHeight;
      taken.push([y, end]);
      end += x.el.classList.contains('short') ? 6 * u : gap;
      threads.push([line, y + 14 * u]);
    }
    // What leads here stands together, in the first room that holds all of it.
    const after = x => (x.el.tagName === 'H3' ? 6 * u : gap),
      high = into.reduce((n, x) => n + x.el.offsetHeight + after(x), 0);
    let y = 30 * u;
    for (const [a, z] of taken) if (y + high > a && y < z + gap) y = z + 2 * gap;
    for (const x of into) {
      x.el.style.top = y + 'px';
      y += x.el.offsetHeight + after(x);
    }
    box.style.height = Math.max(y, end) + 'px';
    const w = P.side.getBoundingClientRect().left - P.leaf.getBoundingClientRect().right;
    lines.replaceChildren(
      ...threads.map(([from, to]) => {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', `M${-w} ${from} C${-w / 2} ${from} ${-w / 2} ${to} ${-10 * u} ${to}`);
        return p;
      }),
    );
    follow();
  }
  /* The page moves the margin. Where the margin is longer than the page, it goes on by itself from the page's end. */
  const left = () => Math.max(0, scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop);
  function follow() {
    const page = scroll.scrollHeight - scroll.clientHeight,
      over = box.offsetHeight + 24 - P.side.clientHeight - page;
    own = Math.max(0, Math.min(own, page > 0 ? (over * scroll.scrollTop) / page : over)); // back at the top with the page
    box.style.transform = `translateY(${-scroll.scrollTop - own}px)`;
  }
  const turn = by => {
    own += by;
    follow();
  };
  /** Moves the page first, then the margin alone. */
  const move = by => {
    const page = by > 0 ? Math.min(by, left()) : Math.max(by + Math.min(own, -by), -scroll.scrollTop);
    if (page) scroll.scrollTop += page;
    turn(by - page);
  };
  P.side.append(box);
  say(n);
  if (body) {
    sameName(body, P);
    P.unfold = list => headings(P, list, scroll, body);
    P.unfold(P.col);
    // Writing under it, folding, a typeface that comes late: whatever moves the lines moves what stands beside them.
    const grows = new ResizeObserver(later),
      drawn = new MutationObserver(later);
    grows.observe(body);
    grows.observe(P.side);
    drawn.observe(body, { childList: true });
    P.stop.push(() => (grows.disconnect(), drawn.disconnect(), cancelAnimationFrame(frame)));
  }
  scroll.addEventListener('scroll', follow, { passive: true });
  P.side.addEventListener('wheel', e => move(e.deltaY), { passive: true });
  P.leaf.addEventListener('wheel', e => (e.deltaY > 0 ? left() < 1 : scroll.scrollTop < 1) && turn(e.deltaY), { passive: true });
  // What has the focus is in sight.
  box.addEventListener('focusin', e => {
    const at = e.target.getBoundingClientRect(),
      room = P.side.getBoundingClientRect();
    if (at.bottom > room.bottom - 24) move(at.bottom - room.bottom + 24);
    else if (at.top < room.top + 24) move(at.top - room.top - 24);
  });
  return { say };
}
/** A note that opens with its own name as a heading says it once. */
function sameName(body, P) {
  const first = body.querySelector('.md-block:not(.md-front)'),
    same = !!first && first.tagName === 'H2' && !!P.path && first.textContent.trim() === stem(P.path);
  for (const x of body.querySelectorAll('.is-name')) if (x !== first || !same) x.classList.remove('is-name');
  if (same) first.classList.add('is-name');
}
const FEW = 4; // sentences that lead here before the rest wait behind a line

/** The headings of a long note unfold under its name in the column. */
function headings(P, list, scroll, body) {
  const all = [...body.querySelectorAll('.md-block:is(h2, h3, h4):not(.is-name)')],
    top = Math.min(...all.map(x => +x.tagName[1])),
    heads = all.filter(x => +x.tagName[1] <= top + (all.length > 12 ? 0 : 1)),
    here = list.querySelector('.nc-note.on');
  list.querySelector('.nc-heads')?.remove();
  if (heads.length < 3 || !here) return;
  const rows = heads.map(x =>
    h(
      'button',
      {
        type: 'button',
        class: +x.tagName[1] > top ? 'deep' : null,
        onclick: () => {
          const now = [...body.querySelectorAll('.md-block')].find(y => y.id === x.id);
          if (now) scroll.scrollTo({ top: now.offsetTop - 40, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        },
      },
      x.textContent,
    ),
  );
  here.after(h('div', { class: 'nc-heads', role: 'group', 'aria-label': 'In this note' }, rows));
  const mark = () => {
    const at = heads.findLastIndex(x => x.offsetTop - 80 <= scroll.scrollTop);
    rows.forEach((r, i) => r.classList.toggle('on', i === at));
  };
  scroll.addEventListener('scroll', mark, { passive: true });
  mark();
}
/** A sentence with the words in it that lead here, or could. */
const quoted = (text, start, stop) => [plainLinks(text.slice(0, start)), h('u', null, plainLink(text.slice(start, stop))), plainLinks(text.slice(stop))];
const plainLinks = s => s.replace(/!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\([^)]*\)/g, plainLink);
const plainLink = s => {
  const m = /^!?\[\[([^\]]+)\]\]$/.exec(s);
  if (m) return m[1].split('|').pop().split('/').pop();
  const t = /^!?\[([^\]]*)\]\(/.exec(s);
  return t ? t[1] : s;
};
