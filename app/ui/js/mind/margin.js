/* What stands beside a note: the notes it leads to, the books it quotes, the sentences that lead to it, and those that only name it. */
import { A, api } from '../archive.js';
import { emit, on } from '../bus.js';
import { h } from '../dom.js';
import { formulas } from '../formula.js';
import { draftsOf } from './drafts.js';
import { asRead, ask, b, called, isNote, opening, stem, toNote } from './folders.js';
import { failed, sayUndo } from './undo.js';

/** Beside a note, level with the line that names it, stands each note it leads to. The sentences that lead here stand
    together where there is room for them. A thread runs from the edge of the page, never over your words.
    written: as in sheet.js, for the line you are writing in. */
export function margin(P, n, scroll, body, written = () => null) {
  const box = h('div', { class: 'mg' }),
    lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  let out = [],
    into = [],
    frame = 0,
    held = false, // the mouse is down here: nothing moves, and nothing is drawn anew
    waits = false,
    own = 0, // how far it has been turned beyond the end of the page
    redrawn = false; // the keyboard is being put back after all of it was drawn again
  const later = () => (frame ||= requestAnimationFrame(place));
  /** One for each note it leads to, at the first line that does. */
  function say(now) {
    last = now;
    if ((waits = held)) return;
    if (body && P.path && calledBy() !== asked) {
      named = []; // a new name is written in other places
      mentions();
      comesIn();
    }
    const seen = new Map();
    out = [];
    for (const l of body ? now.outgoingLinks || [] : []) {
      const path = l.resolvedPath;
      if (!path || path === P.path || !isNote(path) || /embed/.test(l.kind)) continue;
      if (seen.has(path)) {
        seen.get(path).push(l.raw);
        continue;
      }
      const ways = [l.raw];
      seen.set(path, ways);
      const href = toNote(path),
        said = opening(l.opening || '').trim(),
        el = h(
          'a',
          { class: 'mg-to', href },
          h('span', { class: 'mg-title' }, l.title || called(path)),
          said ? h('span', { class: 'mg-say' }, said) : null,
        ),
        lit = on => () => linksTo(href).forEach(a => a.classList.toggle('lit', on));
      for (const [kind, on] of [['pointerenter', true], ['focus', true], ['pointerleave', false], ['blur', false]]) el.addEventListener(kind, lit(on));
      out.push({ href, el, ways });
    }
    pages.forEach((p, i) => out.push({ el: bookPage(p), ways: [p.line], begins: p.begins, apart: p.apart, nth: pages.slice(0, i).filter(x => x.begins === p.begins && x.apart === p.apart).length, book: p.textId }));
    const all = now.backlinks || [];
    into = (all.length > FEW + 1 && !more ? all.slice(0, FEW) : all).map(l => ({
      el: h(
        'a',
        { class: 'mg-from', href: toNote(l.path) },
        h('span', { class: 'mg-by' }, l.title || stem(l.path)),
        h(
          'span',
          { class: 'mg-say' },
          l.start == null ? asRead(l.text) : quoted(l.text, l.start, l.end),
        ),
      ),
    }));
    if (into.length) into.unshift({ el: h('h3', null, 'Linked from') });
    if (into.length - 1 < all.length && all.length)
      into.push({
        el: b(`${all.length - FEW} more`, () => {
          more = true;
          say(now);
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
          box.querySelectorAll('.mg-at')[FEW]?.focus();
        }, 'mg-more'),
      });
    into.unshift(...drafts);
    // Drawn again, the keyboard stays on what it was on, or else where it was, and nothing moves under you.
    const had = document.activeElement,
      at = [...box.querySelectorAll('a, button')].indexOf(had),
      was = at < 0 ? null : [whatIs(had), had.textContent];
    box.replaceChildren(lines, ...into.map(x => x.el), ...out.map(x => x.el)); // Tab goes to what leads here first
    // At once, not in the next frame: until then all of it stands at the head of the margin, for whoever asks where it is.
    if (box.isConnected) place();
    else later();
    if (!was) return;
    const items = [...box.querySelectorAll('a, button')],
      same = items.filter(x => whatIs(x) === was[0]);
    const kept = same.find(x => x.textContent === was[1]) || same[0];
    redrawn = !!kept; // the same thing where you left it: nothing moves for it. Another in its place is brought into sight
    (kept || items[Math.min(at, items.length - 1)])?.focus({ preventScroll: true });
    redrawn = false;
  }
  const whatIs = x => [x.classList[0], x.getAttribute('href') || x.getAttribute('aria-label') || x.textContent].join();
  let pages = [], // where in your books its quotations stand
    drafts = [], // the chapters of your drafts in which the one it is about comes
    askedBooks = 0,
    more = false,
    allNamed = false,
    named = [], // where its name is written in other notes without a link
    asked = null,
    last = n;
  const calledBy = () => [P.path, ...(last.aliases || [])].join('\n');
  /** The page of the book each quotation is from. A note without one asks for nothing that takes time. */
  async function quotations() {
    const path = P.path,
      mine = ++askedBooks, // an older answer may come after a newer one
      got = path && (await ask('/api/notes/passages', { path }).catch(() => null));
    if (!got || path !== P.path || mine !== askedBooks || JSON.stringify(got.passages) === JSON.stringify(pages)) return;
    pages = got.passages;
    say(last);
  }
  async function comesIn() {
    const path = P.path,
      got = path ? await draftsOf(path) : [];
    if (path !== P.path || (!got.length && !drafts.length)) return;
    drafts = got;
    say(last);
  }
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
  /** What it leads to, what leads here, and what only names it, as they are now. */
  async function changed() {
    emit('notes:changed');
    await again();
  }
  async function again() {
    const path = P.path,
      was = last;
    if (!path) return;
    const { note } = await ask('/api/notes/file', { path });
    if (path !== P.path || !box.isConnected) return;
    if (was !== last) return again(); // you saved meanwhile: the answer may not know a link you have just written
    P.relink?.(note);
    say({ ...last, outgoingLinks: note.outgoingLinks, backlinks: note.backlinks });
    await mentions();
  }
  const hrefOf = a => a.getAttribute('href').split('?')[0],
    linksTo = href => (body ? [...body.querySelectorAll('a.wl')].filter(a => hrefOf(a) === href) : []);
  function place() {
    frame = 0;
    if (!box.isConnected || held) return;
    if (body) sameName(body, P);
    if (!box.offsetWidth) return; // it is not shown
    const top = P.side.getBoundingClientRect().top,
      gone = scroll.scrollTop,
      u = box.offsetWidth / 244,
      gap = 24 * u,
      taken = [],
      threads = [],
      now = written(out.map(x => x.ways)),
      field = now?.box.getBoundingClientRect().top,
      drawn = Map.groupBy(body && out.length ? body.querySelectorAll('a.wl') : [], hrefOf);
    let end = 30 * u,
      before = {};
    for (const [i, x] of out.entries()) {
      // A link you are changing stays where it was until it is saved, and known again.
      x.at = now && (now.lines[i] || (x.at?.box === now.box ? x.at : null));
      if (x.at) x.at.box = now.box;
      const a = x.book ? (x.at ? null : (x.words = standing(body, x))) : drawn.get(x.href)?.find(a => a.getClientRects().length),
        here = x.at && !(a && a.compareDocumentPosition(now.box) & 4), // 4: the field comes after it
        r = here ? { top: field + x.at.y, height: x.at.high } : a?.getClientRects()[0];
      x.el.hidden = !r;
      x.line = r && r.top + r.height / 2 - top + gone;
    }
    // The first link to a note can be folded away, and the next one stand further down: they go by where they stand.
    for (const x of out.filter(x => x.line != null).sort((a, b) => a.line - b.line)) {
      const { line } = x,
        want = line - 14 * u;
      x.el.classList.remove('short');
      // Two pages of one book after each other: it is named once, as long as both are in sight.
      x.el.classList.toggle('on-it-goes', !!x.book && before.book === x.book && want - end < 260 * u && !!x.el.querySelector('.mg-say'));
      before = x;
      if (end - want > 90 * u) x.el.classList.add('short'); // a line with many links: their names are enough
      const y = Math.max(want, end);
      x.el.style.top = y + 'px';
      end = y + x.el.offsetHeight;
      taken.push([y, end]);
      end += x.el.classList.contains('short') ? 6 * u : gap;
      threads.push([line, y + 14 * u, x.book]);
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
      ...threads.map(([from, to, book]) => {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        if (book) p.classList.add('of-book');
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
  P.redrawAside = () => box.isConnected && again();
  say(n);
  if (body) {
    quotations();
    // A book that comes while the note is open, and all of them when they are read for the first time.
    let wait = 0;
    const off = on('elsewhere', ({ changes }) => {
      if (!changes || changes.some(c => /^(?:index|work|text)$/.test(c.kind))) wait ||= setTimeout(() => ((wait = 0), quotations()), 400);
    });
    P.stop.push(() => (off(), clearTimeout(wait)));
    sameName(body, P);
    // Writing under it, folding, a typeface that comes late: whatever moves the lines moves what stands beside them.
    const grows = new ResizeObserver(() => (cancelAnimationFrame(frame), place())), // in the same frame, so that nothing is seen to lag behind
      drawn = new MutationObserver(later);
    for (const el of [P.side, ...scroll.children, ...body.parentElement.children]) grows.observe(el); // the title above them can grow, and the words not
    drawn.observe(body, { childList: true });
    body.addEventListener('input', later);
    P.stop.push(() => (grows.disconnect(), drawn.disconnect(), cancelAnimationFrame(frame)));
  }
  // When you press something here, the words you were writing in are drawn. What you pressed holds still until you let go.
  box.addEventListener('pointerdown', e => {
    if (e.button) return;
    held = true;
    const free = () => {
      held = false;
      for (const over of LET_GO) removeEventListener(over, free);
      setTimeout(() => box.isConnected && (waits ? say(last) : later())); // after the press has been taken
    };
    for (const over of LET_GO) addEventListener(over, free);
  });
  scroll.addEventListener('scroll', follow, { passive: true });
  P.side.addEventListener('wheel', e => move(e.deltaY), { passive: true });
  P.leaf.addEventListener('wheel', e => (e.deltaY > 0 ? left() < 1 : scroll.scrollTop < 1) && turn(e.deltaY), { passive: true });
  // What has the focus is in sight.
  box.addEventListener('focusin', e => {
    if (redrawn) return;
    const at = e.target.getBoundingClientRect(),
      room = P.side.getBoundingClientRect();
    if (at.bottom > room.bottom - 24) move(at.bottom - room.bottom + 24);
    else if (at.top < room.top + 24) move(at.top - room.top - 24);
  });
  return {
    say(now) {
      say(now);
      if (body) quotations();
    },
  };
}
/** A page of a book beside the words you took from it: which it is, and how the book goes on there. */
function bookPage(p) {
  const on = p.after ? (/^\p{Ll}/u.test(p.after) ? '… ' : '') + p.after : p.before && p.before + '\u00a0…';
  return h(
    'a',
    {
      class: 'mg-to mg-page',
      href: `#reader/${p.textId}?` + new URLSearchParams({ at: p.block, start: p.start, end: p.stop, ...(p.to && { to: p.to }) }),
      'aria-label': [p.title, p.chapter !== p.title && p.chapter, on].filter(Boolean).join('. '),
      style: `--cloth:${A.get(p.workId)?.spineColor || 'currentColor'}`,
    },
    h('span', { class: 'mg-title' }, p.title),
    p.chapter && p.chapter !== p.title ? h('span', { class: 'mg-in' }, p.chapter) : null,
    on ? h('span', { class: 'mg-say' }, on) : null,
  );
}
/** Where on the page a quotation begins, by its letters: what stands between them is written otherwise in a book. */
const rows = new WeakMap();
function lettersOf(el) {
  const was = rows.get(el);
  if (was?.text === el.textContent) return was;
  const row = { text: el.textContent, s: '', at: [] },
    // The number of a footnote is none of the words it stands behind.
    walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, x => (x.parentElement.closest('.md-fn-ref') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  for (let x = walk.nextNode(); x; x = walk.nextNode()) {
    let i = 0;
    for (const c of x.data) {
      for (const l of c.normalize('NFKD').toLowerCase().replace(/ς/g, 'σ')) if (/[\p{L}\p{N}]/u.test(l) && l !== '\u0640') (row.s += l), row.at.push(...Array(l.length).fill([x, i]));
      i += c.length;
    }
  }
  rows.set(el, row);
  return row;
}
function standing(body, x) {
  if (x.words?.startContainer.isConnected && !x.words.collapsed) return x.words;
  const all = [];
  for (const el of body.children) {
    const { s, at } = lettersOf(el);
    for (let n = s.indexOf(x.begins); n >= 0; n = s.indexOf(x.begins, n + 1)) if (at[n][0].isConnected) all.push(at[n]);
  }
  // The same words can stand there again, quoted or not: it is the one that is written as this one is.
  const like = all.filter(([node, i]) => (x.apart ? node.parentElement.closest('blockquote') : /[“„«"]\W{0,3}$/.test(node.data.slice(0, i)))),
    found = like[x.nth] || like[0] || all[0];
  if (!found) return null;
  const r = document.createRange();
  r.setStart(...found);
  r.setEnd(found[0], found[1] + 1);
  return r;
}
/** A note that opens with its own name as a heading says it once. */
export function sameName(body, P) {
  const first = body.querySelector('.md-block:not(.md-front)'),
    same = !!first && first.tagName === 'H2' && !!P.path && first.textContent.trim() === stem(P.path);
  for (const x of body.querySelectorAll('.is-name')) if (x !== first || !same) x.classList.remove('is-name');
  if (same) first.classList.add('is-name');
}
const LET_GO = ['pointerup', 'pointercancel', 'blur'];
const FEW = 4; // sentences that lead here before the rest wait behind a line

/** A sentence as the page it is from shows it, with the words in it that lead here, or could. */
const quoted = (text, start, stop) => {
  const parts = [text.slice(0, start), text.slice(start, stop), text.slice(stop)],
    said = asRead(parts[0] + '\ue0f1' + parts[1] + '\ue0f2' + parts[2]).split(/[\ue0f1\ue0f2]/),
    [before, words, after] = said.length === 3 ? said : parts.map(s => formulas(s)); // in a footnote, which is left out there, it stands as it is typed
  return [before, h('u', null, (said.length === 3 && words.trim()) || formulas(plainLink(parts[1]))), after];
};
const plainLink = s => {
  const m = /^!?\[\[([^\]]+)\]\]$/.exec(s);
  if (m) {
    const [to, ...words] = m[1].split('|'),
      said = words.filter(w => !/^\d+(x\d+)?$/.test(w.trim())).pop(), // the width of a picture is no word
      [file, view] = to.split('/').pop().split(/#(.*)/s);
    return said ?? (/\.(canvas|base)$/i.test(file) ? called(file) + (view ? ', ' + view : '') : to.split('/').pop());
  }
  const t = /^!?\[([^\]]*)\]\(/.exec(s);
  return t ? t[1] : s;
};
