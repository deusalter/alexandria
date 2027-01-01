/* What stands beside a note: the notes it leads to, the books it quotes, the sentences that lead to it, and those that only name it. */
import { A, api } from '../archive.js';
import { emit, on } from '../bus.js';
import { h } from '../dom.js';
import { formulas } from '../formula.js';
import { draftsOf } from './drafts.js';
import { longDate } from './dates.js';
import { openTarget } from '../router.js';
import { ask, b, called, HOME, isNote, opening, stem, toNote } from './folders.js';
import { failed, sayUndo } from './undo.js';

const marginOpening = raw => {
  const s = String(raw || '');
  const lines = s.split('\n');
  if (lines.length > 1 && lines.some(line => /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[ xX/-]\][ \t]+/.test(line))) {
    const joined = lines
      .map(line => opening(line.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX/-]\][ \t]+)?/, '')).trim())
      .filter(Boolean)
      .join(' · ');
    return joined.length > 140 ? joined.slice(0, 137).trimEnd() + '…' : joined;
  }
  return opening(s).trim();
};

/** Beside a note, level with the line that names it, stands each note it leads to. The sentences that lead here stand
    together where there is room for them. A thread runs from the edge of the page, never over your words.
    written: as in sheet.js, for the line you are writing in. */
export function margin(P, n, scroll, body, written = () => null) {
  const box = h('div', { class: 'mg' }),
    intoBox = h('div', { class: 'mg-into' }),
    lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  let out = [],
    into = [],
    allBack = [],
    allBackFull = [],
    oneWayCount = 0,
    lastIntoClipped = false,
    moreBackBtn = null,
    incomingOnly = false,
    frame = 0,
    held = false, // the mouse is down here: nothing moves, and nothing is drawn anew
    waits = false,
    own = 0, // how far it has been turned beyond the end of the page
    intoBaseY = 30,
    lastTaken = [],
    lastGap = 24,
    lastU = 1,
    redrawn = false; // the keyboard is being put back after all of it was drawn again
  const later = () => (frame ||= requestAnimationFrame(place));
  const independent = () => incomingOnly || !out.length;
  const backRow = l =>
    h(
      'a',
      { class: 'mg-from', href: toNote(l.path) },
      h('span', { class: 'mg-by' }, l.title || stem(l.path)),
      onlyLeads(l) ? null : h('span', { class: 'mg-say' }, l.start == null ? plainLinks(l.text) : quoted(l.text, l.start, l.end)),
    );
  const sliceOf = (list, limit) => (list.length > limit + 1 ? list.slice(0, limit) : list);
  /** Appends the next batch of backlinks in place without rebuilding the margin or moving scroll. */
  function appendMoreBack() {
    if (!moreBackBtn || !moreBackBtn.isConnected || shownBack >= allBack.length) return false;
    const prev = shownBack;
    shownBack = allBack.length - (shownBack + PAGE) <= 5 ? allBack.length : Math.min(allBack.length, shownBack + PAGE);
    const frag = document.createDocumentFragment();
    for (let i = prev; i < shownBack; i++) frag.append(backRow(allBack[i]));
    moreBackBtn.before(frag);
    if (shownBack >= allBack.length) {
      moreBackBtn.remove();
      moreBackBtn = null;
    } else {
      moreBackBtn.textContent = `${allBack.length - shownBack} more`;
    }
    if (!independent()) place();
    else updateFades();
    return true;
  }
  /** One for each note it leads to, at the first line that does. */
  function say(now) {
    last = now;
    if ((waits = held)) return;
    if (body && P.path && calledBy() !== asked) {
      named = []; // a new name is written in other places
      mentions();
      fromDays();
      comesIn();
    }
    allBackFull = distinctFirst((now.backlinks || []).filter(l => !P.path || l.path !== P.path));
    const backByPath = new Map();
    for (const l of allBackFull) if (l.path && !backByPath.has(l.path)) backByPath.set(l.path, l);
    const seen = new Map();
    out = [];
    for (const l of body ? now.outgoingLinks || [] : []) {
      if (/embed/.test(l.kind)) continue;
      const path = l.resolvedPath;
      if (path && path !== P.path && isNote(path)) {
        if (seen.has(path)) {
          seen.get(path).push(l.raw);
          continue;
        }
        const ways = [l.raw];
        seen.set(path, ways);
        const href = toNote(path),
          backMatch = backByPath.get(path) || null,
          said = marginOpening(l.opening || '') || (backMatch && !onlyLeads(backMatch) ? (backMatch.start == null ? plainLinks(backMatch.text) : quoted(backMatch.text, backMatch.start, backMatch.end)) : ''),
          el = h(
            'a',
            { class: 'mg-to' + (backMatch ? ' is-both' : ''), href },
            h(
              'span',
              { class: 'mg-title' },
              l.title || called(path),
              backMatch ? '\u00a0' : null,
              backMatch ? h('span', { class: 'mg-both', 'aria-label': 'Linked both ways', title: 'Linked both ways' }, '↔') : null,
            ),
            said ? h('span', { class: 'mg-say' }, said) : null,
          ),
          lit = on => () => linksTo(href).forEach(a => a.classList.toggle('lit', on));
        for (const [kind, on] of [['pointerenter', true], ['focus', true], ['pointerleave', false], ['blur', false]]) el.addEventListener(kind, lit(on));
        out.push({ path, href, el, ways, both: !!backMatch });
      } else if (!path && l.book?.workId) {
        const bk = l.book;
        const key = 'book:' + bk.workId + ':' + (bk.textId || '');
        if (seen.has(key)) {
          seen.get(key).push(l.raw);
          continue;
        }
        const ways = [l.raw];
        seen.set(key, ways);
        const href = bk.textId ? '#reader/' + bk.textId + (bk.blockId ? '?at=' + encodeURIComponent(bk.blockId) : '') : openTarget(bk.workId);
        const sub = [bk.chapterTitle, bk.author].filter(Boolean).join(' · ');
        const el = h(
          'a',
          { class: 'mg-to mg-book', href, style: `--cloth:${bk.spineColor || A.get(bk.workId)?.spineColor || 'currentColor'}` },
          h('span', { class: 'mg-title' }, bk.short || bk.title),
          sub ? h('span', { class: 'mg-say' }, sub) : null,
        );
        const lit = on => () => linksTo(href.split('?')[0]).forEach(a => a.classList.toggle('lit', on));
        for (const [kind, on] of [['pointerenter', true], ['focus', true], ['pointerleave', false], ['blur', false]]) el.addEventListener(kind, lit(on));
        out.push({ href: href.split('?')[0], el, ways, bookLink: true });
      }
    }
    pages.forEach((p, i) => out.push({ el: bookPage(p), ways: [p.line], begins: p.begins, apart: p.apart, nth: pages.slice(0, i).filter(x => x.begins === p.begins && x.apart === p.apart).length, book: p.textId }));
    const outPaths = new Set(out.map(x => x.path).filter(Boolean));
    const oneWayBack = allBackFull.filter(l => !outPaths.has(l.path));
    oneWayCount = oneWayBack.length + days.length;
    allBack = incomingOnly ? allBackFull : oneWayBack;
    const shownList = sliceOf(allBack, shownBack);
    into = shownList.map(l => ({ el: backRow(l) }));
    moreBackBtn = null;
    if (into.length) into.unshift({ el: h('h3', null, 'Linked from') });
    if (shownList.length < allBack.length && allBack.length) {
      moreBackBtn = b(`${allBack.length - shownList.length} more`, () => {
        const focusAt = shownList.length;
        if (shownBack === FEW) {
          shownBack = allBack.length - (FEW + PAGE) <= 5 ? allBack.length : Math.min(allBack.length, FEW + PAGE);
          say(now);
        } else {
          appendMoreBack();
        }
        box.querySelectorAll('.mg-from')[focusAt]?.focus();
      }, 'mg-more');
      into.push({ el: moreBackBtn });
    }
    // And the days that do: the daybook stands beside your notes, not among them.
    const near = sliceOf(days, shownDays);
    if (near.length) into.push({ el: h('h3', null, 'Days') });
    for (const d of near)
      into.push({ el: h('a', { class: 'mg-from mg-day', href: `${HOME}/${d.id}` }, h('span', { class: 'mg-by' }, longDate(d.date)), h('span', { class: 'mg-say' }, quoted(d.text, d.start, d.end))) });
    if (near.length < days.length)
      into.push({
        el: b(`${days.length - near.length} more`, () => {
          const focusAt = near.length;
          shownDays = days.length - (shownDays + PAGE) <= 5 ? days.length : Math.min(days.length, shownDays + PAGE);
          say(last);
          box.querySelectorAll('.mg-day')[focusAt]?.focus();
        }, 'mg-more'),
      });
    const orderedNamed = distinctFirst(named);
    const some = sliceOf(orderedNamed, shownNamed);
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
    if (some.length < orderedNamed.length)
      into.push({
        el: b(`${orderedNamed.length - some.length} more`, () => {
          const focusAt = some.length;
          shownNamed = orderedNamed.length - (shownNamed + PAGE) <= 5 ? orderedNamed.length : Math.min(orderedNamed.length, shownNamed + PAGE);
          say(last);
          box.querySelectorAll('.mg-at')[focusAt]?.focus();
        }, 'mg-more'),
      });
    into.unshift(...drafts);
    const incomingCount = allBackFull.length + days.length;
    if (!into.length) incomingOnly = false;
    const shownInto = incomingOnly && out.length
      ? [{ el: b('← Links out', () => { incomingOnly = false; own = 0; P.side.scrollTop = 0; say(last); }, 'mg-switch') }, ...into]
      : into;
    // Drawn again, the keyboard stays on what it was on, or else where it was, and nothing moves under you.
    const had = document.activeElement,
      at = [...box.querySelectorAll('a, button')].indexOf(had),
      was = at < 0 ? null : [whatIs(had), had.textContent];
    intoBox.replaceChildren(...shownInto.map(x => x.el));
    box.replaceChildren(lines, ...(shownInto.length ? [intoBox] : []), ...(incomingOnly ? [] : out.map(x => x.el))); // Tab goes to what leads here first
    P.onBacklinks?.({ count: incomingCount, marginCount: oneWayCount, hasOut: out.length > 0, clipped: lastIntoClipped, backlinks: allBackFull, days, incomingOnly });
    // At once, not in the next frame: until then all of it stands at the head of the margin, for whoever asks where it is.
    if (box.isConnected) place();
    else later();
    if (document.fonts.status === 'loading') document.fonts.ready.then(() => box.isConnected && later()); // its lines may be more by then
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
    shownBack = FEW,
    shownNamed = FEW,
    shownDays = FEW,
    days = [], // your days that lead here
    askedDays = 0,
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
  async function fromDays() {
    const path = P.path,
      mine = ++askedDays,
      got = path && isNote(path) ? await ask('/api/notes/days', { path }).catch(() => null) : { days: [] };
    if (!got || path !== P.path || mine !== askedDays || JSON.stringify(got.days) === JSON.stringify(days)) return;
    days = got.days;
    say(last);
  }
  let askedMentions = 0;
  async function mentions() {
    const mine = ++askedMentions, names = (asked = calledBy()),
      got = await ask('/api/notes/mentions', { path: P.path }).catch(() => null);
    if (!got || mine !== askedMentions || names !== calledBy()) return;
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
    await Promise.all([mentions(), comesIn()]);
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
    if (!incomingOnly) {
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
        threads.push([line, y + 14 * u, Boolean(x.book || x.bookLink)]);
      }
    }
    // What leads here stands together in a single normal-flow block, avoiding per-row layout loops.
    lastTaken = taken;
    lastGap = gap;
    lastU = u;
    const ind = independent();
    P.side.classList.toggle('mg-scroll', ind);
    box.classList.toggle('is-flow', ind);
    if (ind) {
      intoBox.style.top = '';
      box.style.height = '';
      lines.replaceChildren();
      if (lastIntoClipped) {
        lastIntoClipped = false;
        P.onBacklinks?.({ count: allBackFull.length + days.length, marginCount: oneWayCount, hasOut: out.length > 0, clipped: false, backlinks: allBackFull, days, incomingOnly });
      }
      follow();
      return;
    }
    const high = intoBox.isConnected ? intoBox.offsetHeight : 0;
    let y = 30 * u;
    for (const [a, z] of taken) if (y + high + gap > a && y < z + gap) y = z + 2 * gap;
    intoBaseY = y;
    if (intoBox.isConnected) intoBox.style.top = y + 'px';
    box.style.height = Math.max(intoBox.isConnected ? y + high : 0, end) + 'px';
    const nextClipped = Boolean(intoBox.isConnected && oneWayCount > 0 && y + high > P.side.clientHeight - 16);
    if (nextClipped !== lastIntoClipped) {
      lastIntoClipped = nextClipped;
      P.onBacklinks?.({ count: allBackFull.length + days.length, marginCount: oneWayCount, hasOut: out.length > 0, clipped: nextClipped, backlinks: allBackFull, days, incomingOnly });
    }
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
  function updateFades() {
    if (independent()) {
      const top = P.side.scrollTop > 4,
        bot = P.side.scrollTop + P.side.clientHeight < P.side.scrollHeight - 4;
      P.side.classList.toggle('mg-fade-top', top);
      P.side.classList.toggle('mg-fade-bot', bot);
    } else {
      const top = scroll.scrollTop + own > 4,
        bot = scroll.scrollTop + own + P.side.clientHeight < box.offsetHeight - 4;
      P.side.classList.toggle('mg-fade-top', top);
      P.side.classList.toggle('mg-fade-bot', bot);
    }
  }
  function maybeLoadMore() {
    if (shownBack <= FEW || shownBack >= allBack.length || !moreBackBtn?.isConnected) return;
    if (independent()) {
      if (P.side.scrollTop + P.side.clientHeight >= P.side.scrollHeight - 280) appendMoreBack();
    } else if (scroll.scrollTop + own + P.side.clientHeight >= box.offsetHeight - 280) {
      appendMoreBack();
    }
  }
  /* The page moves the margin. When no outgoing links anchor to lines, the margin scrolls on its own and stays in sight. */
  const left = () => Math.max(0, scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop);
  function follow() {
    if (independent()) {
      own = 0;
      box.style.transform = 'translateY(0px)';
      updateFades();
      maybeLoadMore();
      return;
    }
    const page = scroll.scrollHeight - scroll.clientHeight,
      over = box.offsetHeight + 24 - P.side.clientHeight - page;
    own = Math.max(0, Math.min(own, page > 0 ? (over * scroll.scrollTop) / page : over)); // back at the top with the page
    box.style.transform = `translateY(${-scroll.scrollTop - own}px)`;
    // Coming back to the middle of a long note: keep incoming links in sight when no outgoing card uses that space.
    if (intoBox.isConnected) {
      const visTop = scroll.scrollTop + own,
        intoH = intoBox.offsetHeight;
      let targetY = intoBaseY;
      if (scroll.scrollTop > 0 && intoBaseY + intoH < visTop + 48) {
        const cand = Math.max(intoBaseY, visTop + 30 * lastU);
        if (!lastTaken.some(([a, z]) => cand + intoH > a - lastGap && cand < z + lastGap)) targetY = cand;
      }
      intoBox.style.top = targetY + 'px';
    }
    updateFades();
    maybeLoadMore();
  }
  const turn = by => {
    if (independent()) {
      P.side.scrollTop += by;
      follow();
      return;
    }
    own += by;
    follow();
  };
  /** Moves the page first, then the margin alone. */
  const move = by => {
    if (independent()) {
      P.side.scrollTop += by;
      follow();
      return;
    }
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
      if (!changes || changes.some(c => c.kind === 'memory')) fromDays();
    });
    P.stop.push(() => (off(), clearTimeout(wait)));
    sameName(body, P);
    // Writing under it, folding, a typeface that comes late: whatever moves the lines moves what stands beside them.
    const grows = new ResizeObserver(() => (cancelAnimationFrame(frame), place())), // in the same frame, so that nothing is seen to lag behind
      drawn = new MutationObserver(later);
    for (const el of [P.side, intoBox, ...scroll.children, ...body.parentElement.children]) grows.observe(el); // the title above them or backlinks block can grow, and the words not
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
  const onSideScroll = () => independent() && follow();
  P.side.addEventListener('scroll', onSideScroll, { passive: true });
  P.side.addEventListener('wheel', e => !independent() && !e.target.closest('.nearby-open') && move(e.deltaY), { passive: true });
  P.leaf.addEventListener('wheel', e => (e.deltaY > 0 ? left() < 1 : scroll.scrollTop < 1) && turn(e.deltaY), { passive: true });
  P.stop.push(() => {
    P.side.removeEventListener('scroll', onSideScroll);
    P.side.classList.remove('mg-scroll', 'mg-fade-top', 'mg-fade-bot');
  });
  // What has the focus is in sight.
  box.addEventListener('focusin', e => {
    if (redrawn) return;
    const at = e.target.getBoundingClientRect(),
      room = P.side.getBoundingClientRect();
    if (at.bottom > room.bottom - 32) move(at.bottom - room.bottom + 32);
    else if (at.top < room.top + 32) move(at.top - room.top - 32);
  });
  return {
    refresh: again,
    say(now) {
      say(now);
      if (body) quotations();
    },
    openBacklinks() {
      if (!into.length) return;
      if (out.length) {
        incomingOnly = !incomingOnly;
        own = 0;
        P.side.scrollTop = 0;
        say(last);
        if (incomingOnly) {
          scroll.scrollTop = 0;
          follow();
          box.querySelector('.mg-from, .mg-day, .mg-at')?.focus({ preventScroll: true });
        }
      } else {
        P.side.scrollTop = 0;
        follow();
        const first = box.querySelector('.mg-from, .mg-day, .mg-at');
        first?.focus();
      }
    },
  };
}
/** Renders inline backlinks for narrow viewports and Studio Beside. */
export function backlinkList(backlinks = [], days = [], onOpenNote = null, onOpenDay = null) {
  const rows = [];
  const ordered = distinctFirst(backlinks);
  if (ordered.length) {
    rows.push(h('h3', null, 'Linked from'));
    for (const l of ordered) {
      rows.push(
        h(
          'a',
          {
            class: 'ns-bl',
            href: toNote(l.path),
            onclick: onOpenNote
              ? e => {
                  if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  onOpenNote(l.path);
                }
              : null,
          },
          h('span', { class: 'mg-by' }, l.title || stem(l.path)),
          onlyLeads(l) ? null : h('span', { class: 'mg-say' }, l.start == null ? plainLinks(l.text) : quoted(l.text, l.start, l.end)),
        ),
      );
    }
  }
  if (days.length) {
    rows.push(h('h3', null, 'Days'));
    for (const d of days) {
      rows.push(
        h(
          'a',
          {
            class: 'ns-bl',
            href: `${HOME}/${d.id}`,
            onclick: onOpenDay
              ? e => {
                  if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  onOpenDay(d);
                }
              : null,
          },
          h('span', { class: 'mg-by' }, longDate(d.date)),
          h('span', { class: 'mg-say' }, quoted(d.text, d.start, d.end)),
        ),
      );
    }
  }
  return rows;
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
    same = !!first && first.tagName === 'H2' && !!P.path && first.textContent.trim().normalize('NFC') === stem(P.path).normalize('NFC');
  for (const x of body.querySelectorAll('.is-name')) if (x !== first || !same) x.classList.remove('is-name');
  if (same) first.classList.add('is-name');
}
const LET_GO = ['pointerup', 'pointercancel', 'blur'];
const FEW = 4; // sentences that lead here before the rest wait behind a line
const PAGE = 40; // how many more backlinks are drawn at a time so hundreds never freeze the page

/** Puts the first link from each distinct note first, keeping original relative order and all extra occurrences. */
function distinctFirst(list) {
  if (!list || list.length <= 1) return list || [];
  const seen = new Set(),
    first = [],
    rest = [];
  for (const item of list) {
    const key = item.path || '';
    if (key && !seen.has(key)) {
      seen.add(key);
      first.push(item);
    } else rest.push(item);
  }
  return first.concat(rest);
}

/** The sign a line begins with is no part of its sentence: of a list, a box to tick, a heading. */
const unmarked = s => s.replace(/^\s*(?:(?:[-*+]|\d+[.)]|>)\s+(?:\[[^\]]\]\s+)?|#{1,6}\s+)+/, '');
/** Nothing stands on the line but the name of this very note, which is written over it already. */
const onlyLeads = l => l.start != null && !/[\p{L}\p{N}]/u.test(unmarked(l.text.slice(0, l.start)) + l.text.slice(l.end)) && !l.text.slice(l.start, l.end).includes('|');
/** A sentence with the words in it that lead here, or could. */
const quoted = (text, start, stop) => [plainLinks(unmarked(text.slice(0, start))), h('u', null, formulas(plainLink(text.slice(start, stop)))), plainLinks(text.slice(stop))];
const plainLinks = s => formulas(s).replace(/!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\([^)]*\)/g, plainLink);
const plainLink = s => {
  const m = /^!?\[\[([^\]]+)\]\]$/.exec(s);
  if (m) {
    const [to, ...words] = m[1].split('|'),
      said = words.filter(w => !/^\d+(x\d+)?$/.test(w.trim())).pop(), // the width of a picture is no word
      [file, view] = to.split('/').pop().split(/#(.*)/s);
    if (said != null) return said;
    if (/\.(canvas|base)$/i.test(file)) return called(file) + (view ? ', ' + view : '');
    if (view) return (file ? file + ' › ' : '') + view.replace(/^\^/, '');
    return file;
  }
  const t = /^!?\[([^\]]*)\]\(/.exec(s);
  return t ? t[1] : s;
};
