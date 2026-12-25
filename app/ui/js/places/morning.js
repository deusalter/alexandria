/* The morning page: #morning. What leads has the page and gives it its form; the rest stands under a rule.
   What stands on it is in ../morning.js, how it looks in css/morning.css, and why in docs/design/morning.md. */
import { A, agentName, api, refresh } from '../archive.js';
import { afterYou, onFiles } from '../bus.js';
import { curly, h, md } from '../dom.js';
import { hand } from '../hand.js';
import { keepSettled, svg } from '../mind/join.js';
import { month, stands } from '../month.js';
import { clause, dayOf, firstOf, head, keepMark, madeFor, near, runs, today } from '../morning.js';
import { toast } from '../pieces.js';
import { tellAll } from '../read.js';
import { hrefFor, leftOff, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme, slot } from '../themes.js';
import { plainBook } from './details.js';

const of = (name, part) => h('span', { class: 'mn-of' }, h('b', null, name), part ? h('span', null, part) : null);
const caret = () => h('i', { class: 'mn-caret', 'aria-hidden': 'true' });

/** Where a drawing is, without the empty paper round it. */
function inkOf(el) {
  const r = [...el.querySelectorAll('path, ellipse, circle, line, rect')].map(x => x.getBoundingClientRect()).filter(q => q.width || q.height);
  if (!r.length) return el.getBoundingClientRect();
  const left = Math.min(...r.map(q => q.left)), top = Math.min(...r.map(q => q.top));
  return { left, top, width: Math.max(...r.map(q => q.right)) - left, height: Math.max(...r.map(q => q.bottom)) - top };
}
/** A book as the theme binds it, standing alone. */
function plate(work) {
  const shelf = h('div', { class: 'shelf' }), stage = h('div', { class: 'page library even' }, shelf), el = h('div', { class: 'mn-plate', 'aria-hidden': 'true', inert: true }, stage);
  const room = () => ({ row: shelf.clientHeight, case: shelf.clientHeight }), noop = () => {};
  const ctx = { all: [work], works: [work], groups: [{ name: '', ids: [work.id] }], selected: null, matches: null, plate: true, select: noop, open: noop, room, onMode: noop, index: () => 0 };
  // A theme draws a book with air around it, for a shelf. It is given more room than there is, and what it drew is brought down to it.
  // data-over says how far something of the book stands above it.
  el._draw = () => {
    if (currentTheme().outlines) slot('shelf', shelf, ctx, plainBook); else plainBook(shelf, ctx);
    new MutationObserver((_, watch) => { if (!el.isConnected) watch.disconnect(); else el._settle(); }).observe(shelf, { childList: true, subtree: true });
    el._settle();
  };
  el._settle = () => {
    const book = shelf.querySelector('[data-picture]') || shelf.querySelector('[role=option], .det-book'); if (!book) return;
    stage.style.transform = '';
    const r = book.dataset.picture == null ? book.getBoundingClientRect() : inkOf(book), over = Number(book.dataset.over) || 0, b = { left: r.left, top: r.top - over, width: r.width, height: r.height + over }, s = stage.getBoundingClientRect(), W = el.clientWidth, H = el.clientHeight, k = Math.min(1.45, (W * .94) / b.width, (H * .9) / b.height), low = el.parentNode.matches('.mn-sheet');
    // It stands on the foot of the page. What is much lower than the page would leave a hole above it: that stands level with the first words.
    const words = low && b.height * k < H * .45 && el.parentNode.querySelector('.mn-lead .mn-words'), head = words ? words.getBoundingClientRect().top - el.getBoundingClientRect().top : low ? H * .97 - b.height * k : H * .05;
    const x = (W - b.width * k) / 2 - (b.left - s.left) * k, y = head - (b.top - s.top) * k;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`; el.classList.add('is-set');
  };
  return el;
}

/** Each thing as it is drawn. big: it leads the page, and more of it is shown. most: so many words of it. */
const DRAW = {
  writing: (t, big, book, most = big ? 90 : 34, w = near(t.words, t.at, most)) => [
    t.before && w.whole && (big ? most > 80 : most > 20 && t.before.length < 170) ? h('span', { class: 'mn-before', html: md(t.before) }) : null,
    h('span', { class: 'mn-words' + (big ? ' mn-fit' : '') }, runs(w.words, w.at).map(r => (r.caret ? caret() : r.em ? h('em', null, r.text) : r.text))),
    of(t.name, t.part),
  ],
  reading: (t, big, book, most = big ? 58 : 32, on = t.said(big ? { most } : { least: Math.min(14, most), most })) => [
    book ? null : plate(t.work), // one book is drawn on a page: beside the one that leads, the other is its words
    h('span', { class: 'mn-text' },
      h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') },
        on.next.map((p, i) => h('span', { class: 'mn-p' + ((i ? p : on.before + p).includes('\n') ? ' is-verse' : '') }, i || !on.before ? null : h('span', { class: 'mn-before' }, on.before), p)), t.pictures && t.name),
      t.pictures ? (t.work.author ? of(t.work.author, t.part) : of(t.part)) : of(t.name, t.part || t.work.author)),
  ],
  found: (t, big, book, most = big ? 60 : 30) => [
    ...t.ends.flatMap((e, i) => [
      i ? h('span', { class: 'mn-thought voice', 'data-agent': t.agent }, h('span', { class: big ? 'mn-fit' : null }, curly(big ? t.thought : firstOf(t.thought, 26))), h('span', { class: 'mn-of' }, agentName(t.agent))) : null,
      h('span', { class: 'mn-end' }, h('span', { class: 'mn-words ' + (e.yours ? 'mk-you' : 'mk-book') + (big ? ' mn-fit' : '') }, clause(e.words, most)), of(e.name, e.part)),
    ]),
  ],
  // As it stands in its book, with your mark on it.
  marked: (t, big, book, most = big ? 60 : 32, on = t.said(big ? { most } : { most, round: 0 })) => [
    h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') }, big && on.before ? h('span', { class: 'mn-before' }, on.before) : null, h('mark', { class: 'hl k-' + (t.a.kind || 'mark') }, on.words), big && on.after ? h('span', { class: 'mn-before' }, on.after) : null),
    of(t.name, t.part),
  ],
  // An agent's own, and beside it the words it is about, as they stand where you or a book wrote them.
  question: (t, big) => [
    t.beside ? h('span', { class: 'mn-beside' }, h('span', { class: 'mn-words ' + (t.beside.yours ? 'mk-you' : 'mk-book') }, t.beside.yours ? runs(t.beside.words).map(r => (r.em ? h('em', null, r.text) : r.text)) : t.beside.words), of(t.beside.name, t.beside.part)) : null,
    h('span', { class: 'mn-words' + (t.agent ? ' voice' : ' mk-you') + (big ? ' mn-fit' : ''), 'data-agent': t.agent || null, html: md(t.agent ? curly(t.words) : t.words) }),
    of(t.agent ? agentName(t.agent) : t.name, t.part),
  ],
};

DRAW.shelf = DRAW.reading; // another book of yours, on a day with nothing new
const formOf = t => (t.kind === 'shelf' ? 'reading' : t.kind);

// ---------- a mark that came back ----------
const does = (t, action, text) => api('POST', `/api/scholar/returns/${encodeURIComponent(t.id)}/action`, { action, workId: t.work.id, ...(text ? { text } : {}) });
const again = () => { back = true; redraw(); }; // drawn again after something you did: the keyboard stays on the page
let back = false;
/** What stands beside a mark: your note, what you answered, and what you can do with it. grown: it needs more or less room than before. */
function beside(t, big, grown) {
  const m = t.kept, el = h('div', { class: 'mn-margin' }), acts = h('div', { class: 'mn-acts' }), key = t.work.id + '/' + t.id, own = m.answer && A.get(m.answer);
  const hand = (words, href) => { const x = h(href ? 'a' : 'p', { class: 'mn-note mk-you', href, dir: 'auto' }); x._most = n => { x.innerHTML = md(head(words, n)); }; x._most(big ? 60 : 30); return x; };
  // Words you have not sent yet are kept, also when you leave: { words, open }.
  const begun = () => store.get('morning.answers', {})[key], keep = x => { const all = { ...store.get('morning.answers', {}) }; if (x && x.words) all[key] = x; else delete all[key]; store.set('morning.answers', all); };
  const act = (label, run) => h('button', { type: 'button', class: 'word', onclick: async e => { const b = e.currentTarget; b.disabled = true; try { await run(); } catch (x) { toast(x.message); } b.disabled = false; } }, label);
  const settled = () => el.parentNode.querySelector('.mn-it').focus();
  const letGo = async () => {
    await does(t, 'let-go'); keepMark(t, { gone: true }); again();
    toast('Let go.', 8000, { label: 'Undo', run: () => does(t, 'restore').then(() => { keepMark(t, { gone: false }); if (state.route.surface === 'morning') again(); }).catch(x => toast(x.message)) });
  };
  const offer = () => acts.replaceChildren(act('Answer', () => write()), act('Keep', async () => { await does(t, 'keep'); keepMark(t, { done: 'keep' }); acts.replaceChildren(h('span', { role: 'status' }, 'Kept')); settled(); }), act('Let it go', letGo));
  function write(quiet) {
    const line = h('textarea', { class: 'mn-line mk-you', rows: 1, 'aria-label': 'Your answer', spellcheck: 'true' }); let tall = 0;
    // As tall as its words, measured without a scroll bar, which would take some of the width.
    const grow = () => { Object.assign(line.style, { height: 'auto', minHeight: 0, overflow: 'hidden' }); const now = line.scrollHeight + 2; Object.assign(line.style, { height: now + 'px', minHeight: '', overflow: '' }); if (now !== tall) { tall = now; line.style.setProperty('--tall', now + 'px'); grown(); } };
    const send = act('Answer', async () => {
      const words = line.value.trim(); if (!words) return line.focus();
      line.disabled = true; let got; try { got = await does(t, 'answer', words); } finally { line.disabled = false; }
      const id = got.answer.entry.id; keep(null); keepMark(t, { done: 'answer', answer: id }); line.remove(); acts.replaceChildren(); acts.before(hand(words, '#human-memory/' + id)); grown(); settled(); await refresh();
    });
    const close = () => { keep({ words: line.value }); line.remove(); offer(); grown(); acts.firstChild.focus(); };
    line.value = begun()?.words || ''; line.addEventListener('input', () => { keep({ words: line.value, open: true }); grow(); });
    line.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.click(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    acts.replaceChildren(send, act('Cancel', close)); acts.before(line); if (!quiet) { grow(); line.focus(); } else requestAnimationFrame(grow);
  }
  el.append(...[t.note && hand(t.note), own && hand([].concat(own.text || []).join('\n\n'), hrefFor(m.answer)), acts].filter(Boolean));
  if (m.done === 'keep') acts.append(h('span', null, 'Kept')); else if (!m.done && begun()?.open) write(true); else if (!m.done) offer();
  return el;
}

const TALL = /[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]/u; // letters that stand higher or hang lower than these need more room between lines
/** Sets the words that lead as large as their room allows, all of them at one size. */
function fit(lead) {
  const all = [...lead.querySelectorAll('.mn-fit')]; all.forEach(el => { el.classList.remove('is-broken'); el.classList.toggle('is-tall', TALL.test(el.textContent)); });
  const css = getComputedStyle(lead), u = parseFloat(css.getPropertyValue('--ax-scale')) || 1, least = u * css.getPropertyValue('--fit-least'), most = u * css.getPropertyValue('--fit-most');
  const holds = n => { lead.style.setProperty('--fit', n); return lead.scrollHeight <= lead.clientHeight + 1 && all.every(el => el.scrollWidth <= el.clientWidth + 1); };
  if (!all.length || holds(most)) return;
  let a = least, b = most;
  // One word that is wider than the page at the smallest size is broken after all.
  if (!holds(least)) all.forEach(el => el.classList.add('is-broken'));
  while (b - a > .5) { const mid = (a + b) / 2; if (holds(mid)) a = mid; else b = mid; }
  lead.style.setProperty('--fit', a);
}

/** The dotted thread from one passage to the thought to the other, in the ink of the agent who found it. */
function thread(el, big) {
  el.querySelector('.mn-thread')?.remove();
  const box = el.getBoundingClientRect(), u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1, at = (...n) => n.map((v, i) => (v - (i % 2 ? box.top : box.left)).toFixed(1)).join(' ');
  const inked = x => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); }; // where the words are, not the room they were given
  const [one, two] = [...el.querySelectorAll('.mn-end')].map(inked), mid = inked(el.querySelector('.mn-thought')), y = mid.top + mid.height * .36, g = 12 * u;
  let d;
  if (big) {
    const right = one.left > two.left, near = right ? mid.right : mid.left, far = right ? mid.left : mid.right, s = right ? 1 : -1; // the first passage is at the right: the thread comes down on that side
    const x1 = near + s * 96 * u, x2 = far - s * 96 * u, y1 = one.bottom + g, y2 = two.top - g, n = near + s * g, f = far - s * g;
    d = `M${at(x1, y1)}C${at(x1, y1 + (y - y1) * .6, n + (x1 - n) * .6, y, n, y)}M${at(f, y)}C${at(f + (x2 - f) * .6, y, x2, y2 - (y2 - y) * .6, x2, y2)}`;
  } else { const x = one.left + 6 * u, y1 = one.bottom + g * .7, y2 = two.top - g * .6; d = `M${at(x, y1)}C${at(x + g, y1 + (y2 - y1) * .3, x + g, y1 + (y2 - y1) * .7, x, y2)}`; }
  el.append(h('span', { class: 'mn-thread voice', 'data-agent': el.dataset.agent, 'aria-hidden': 'true' }, svg('svg', {})));
  el.lastChild.firstChild.append(svg('path', { d }));
}

/** Your note stands in the margin at the height of the words you marked, as far as there is room. */
function level(lead) {
  const at = lead.querySelector('mark.hl'), margin = lead.querySelector('.mn-margin'), note = margin && margin.querySelector('.mn-note'); if (!note) return;
  margin.style.paddingTop = ''; if (margin.getBoundingClientRect().top > lead.querySelector('.mn-marked').getBoundingClientRect().bottom - 1) return; // on a narrow page it stands under them
  const free = margin.lastChild.getBoundingClientRect().top - [...margin.children].at(-2).getBoundingClientRect().bottom, by = at.getClientRects()[0].top - note.getBoundingClientRect().top;
  margin.style.paddingTop = Math.max(0, Math.min(by, free)) + 'px';
}
/** The marks that really stood before you rest for a week. */
function seen(things) {
  const fresh = things.map((t, i) => [t, i]).filter(([t]) => t.kind === 'marked' && !t.kept.seen);
  if (!fresh.length) return;
  if (document.hidden) { document.addEventListener('visibilitychange', () => { if (state.route.surface === 'morning') seen(things); }, { once: true }); return; }
  api('POST', '/api/scholar/returns/shown', { surface: 'today', items: fresh.map(([t, i]) => ({ annotationId: t.id, workId: t.work.id, lead: !i, reasonKind: t.kept.why })) }).then(() => fresh.forEach(([t]) => { t.kept.seen = true; keepMark(t, { seen: true }); })).catch(() => {});
}

export function mount(main, route, ctx) {
  tellAll();
  const now = new Date(), sheet = h('div', { class: 'mn-sheet scroller' });
  const page = h('div', { class: 'page morning even' }, sheet);
  const name = h('h1', { class: 'mn-day' }, new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(now).replace(',', ''));
  main.append(page); sheet.append(name);
  let gone = false;
  // Where you stopped: the last place you were in, whatever it was.
  const onward = () => { const left = leftOff(); ctx.go(left && !/^#library\b/.test(left) ? left : page.querySelector('.mn-reading, .mn-writing')?.getAttribute('href') || '#library'); };
  // The page an agent made for today while you were away is laid once, signed, and one Step back leaves the app's own.
  const lay = async () => {
    const day = dayOf(now);
    if (hand.log.some(e => e.d.verb === 'morning.compose' && e.d.params.day === day)) return;
    const made = await madeFor(day);
    if (made && !gone) hand.direct(made.do); // drawn again, with what it laid
  };
  const laid = () => { const by = hand.layout.laid.morning; return by?.day === dayOf(now) ? by : null; }; // yesterday’s is over, also in a window that was not closed
  // One that comes while this page is open, from another window or your other computer, is laid too, but not while you answer here.
  const come = () => { if (gone) return; if (page.querySelector('.mn-line:focus')) afterYou(700, come); else lay().catch(e => console.error(e)); };
  const heard = onFiles('morning', come, dayOf(now));
  lay().then(() => (gone ? null : today(now, laid()))).then(made => {
    if (gone) return;
    if (!made) return ctx.go('#library', { replace: true });
    const grows = stands();
    let placed = () => {}, drawn = grows || formOf(made.things[0]) === 'reading'; // one book is drawn on a page: another place in it, or in a second one, is only its words
    const bare = t => { const was = drawn; drawn ||= formOf(t) === 'reading'; return was; };
    const things = made.things.map((t, i) => {
      const own = t.kind === 'marked', lead = i ? '' : ' mn-lead', it = h('a', { class: `mn-it mn-${formOf(t)}${own ? '' : lead}`, href: t.href, dir: 'auto', 'data-id': 'morning:' + (own ? t.id : t.kind), 'data-agent': t.agent || null }, DRAW[t.kind](t, !i, bare(t)));
      return own ? h('div', { class: 'mn-leaf' + lead, role: 'group', 'aria-label': t.name }, it, beside(t, !i, () => { if (sheet.isConnected) placed(); })) : it;
    });
    const [lead, ...rest] = things, book = made.things[0];
    Object.assign(page.dataset, { lead: formOf(book), side: made.side, rest: rest.length });
    const paint = grows ? month(page, sheet, now, made.side) : () => {};
    if (formOf(book) === 'reading' && !grows) { const el = plate(book.work); el.inert = false; el.addEventListener('click', () => ctx.go(book.href)); sheet.prepend(el); }
    const under = rest.length ? h('div', { class: 'mn-rest', 'data-count': rest.length }, rest) : '';
    const foot = book.kind === 'writing' && made.side === 'r' && !!under && !grows; // on the other side: your sentence breaks off at the foot of the page
    /** Puts what leads and the rest in their order. What has the keyboard keeps it. */
    const stand = narrow => {
      const order = foot && !narrow ? [under, lead] : [lead, under], had = document.activeElement;
      if (foot) page.dataset.side = narrow ? 'l' : 'r';
      if (order[0].isConnected && (!order[1] || order[1].previousElementSibling === order[0])) return;
      sheet.append(...order);
      if (sheet.contains(had)) had.focus({ preventScroll: true });
    };
    stand(false);
    page.querySelectorAll('.mn-plate').forEach(el => el._draw());
    seen(made.things);
    // Whatever is too long gives way before the page has to be scrolled, or what leads comes down on the rule: what was found takes more of the width,
    // a passage that leads or was found ends sooner, a mark under the rule and its note too, and of a long sentence of yours the end is shown.
    const draft = rest.find(el => el.matches('.mn-writing')), its = made.things.find(t => t.kind === 'writing'), find = rest.find(el => el.matches('.mn-found')), had = made.things.find(t => t.kind === 'found'), passages = book.kind !== 'writing' && book.kind !== 'question';
    // Beside a mark that leads, your note and your answer end sooner where they are longer than the page, and what you are writing scrolls.
    const margin = lead.querySelector(':scope > .mn-margin');
    const ended = () => { if (!margin) return; margin.style.paddingTop = ''; for (const n of [60, 42, 30, 20, 12]) { margin.querySelectorAll('.mn-note').forEach(x => x._most(n)); if (margin.scrollHeight <= margin.clientHeight + 1) break; } };
    const marks = made.things.map((t, i) => [t, things[i]]).filter(([t], i) => i && t.kind === 'marked');
    const say = (el, t, big, most) => (el.matches('.mn-it') ? el : el.querySelector('.mn-it')).replaceChildren(...DRAW[t.kind](t, big, true, most).filter(Boolean));
    const open = rest.flatMap((el, i) => (el.matches('.mn-reading') ? [[el, made.things[i + 1]]] : [])); // books under the rule: only their words are drawn again
    // So many words each: your sentence under the rule, or a mark there, and your sentence where it leads; a passage that leads, and one under the rule; the two that were found.
    const STEPS = [[34, 90, 58, 32, 30], [34, 90, 42, 32, 30], [34, 90, 42, 32, 30, true], [26, 90, 42, 26, 22, true], [26, 70, 30, 22, 22, true], [18, 54, 30, 18, 16, true], [12, 40, 24, 14, 12, true], [12, 30, 18, 12, 12, true]], mine = its && !draft ? 1 : 0;
    // The words a question is about are not set a second time where they stand on the page already.
    const cited = page.querySelector('.mn-beside'), flat = s => s.replace(/\s+/g, ' ').trim();
    const there = () => { if (cited) cited.hidden = things.some(el => !el.contains(cited) && flat(el.textContent).includes(flat(cited.firstChild.textContent))); };
    /** Lays the page out so, and says by how much it is too tall. */
    const over = ([under, whole, most, few, long, full]) => {
      const first = grows ? Math.min(whole, 70) : whole, ends = grows ? Math.min(long, 14) : long; // beside the month your sentence stands alone, and little under it
      sheet.classList.toggle('is-full', !!full); sheet.classList.remove('is-grown');
      if (its) draft ? say(draft, its, false, under) : say(lead, its, true, first);
      for (const [t, el] of marks) { say(el, t, false, under); el.querySelectorAll('.mn-note').forEach(x => x._most(under)); }
      if (find) say(find, had, false, ends);
      if (passages) say(lead, book, true, most);
      for (const [el, t] of open) el.querySelector('.mn-text').replaceWith(DRAW[t.kind](t, false, true, few).at(-1));
      there(); ended(); fit(lead);
      return Math.max(0, lead.scrollHeight - lead.clientHeight - 1) + sheet.scrollHeight - sheet.clientHeight;
    };
    // The first that fits, or else the one that comes nearest to it. Of your own words no more is left out than wins room.
    const settle = () => {
      const css = getComputedStyle(sheet), has = name => !!css.getPropertyValue(name).trim(), below = has('--below'); stand(below || has('--first')); // on a narrow page what leads comes first
      if (below) over(STEPS[0]); // it is scrolled anyway: nothing is left out
      else {
        let least = Infinity, best;
        for (const step of STEPS) { const now = over(step); if (now < least) { least = now; best = step; } if (!now) break; }
        if (best !== STEPS[0] || least) STEPS.some(step => over(best.with(mine, step[mine])) <= least);
      }
      sheet.classList.toggle('is-grown', lead.scrollHeight > lead.clientHeight + 1);
    };
    placed = () => { settle(); page.querySelectorAll('.mn-found').forEach(el => thread(el, el === lead)); level(lead); page.querySelectorAll('.mn-plate').forEach(el => el._settle()); paint(); };
    keepSettled(sheet, placed);
    page.classList.add('is-set'); if (back) { back = false; page.querySelector('.mn-it')?.focus(); }
  }).catch(e => { console.error(e); if (!gone) ctx.go('#library', { replace: true }); });

  const step = by => {
    const all = [...page.querySelectorAll('.mn-it')], at = all.indexOf(document.activeElement);
    all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]?.focus();
  };
  ctx.onKey(['ArrowRight', 'ArrowDown', 'j'], () => step(1));
  ctx.onKey(['ArrowLeft', 'ArrowUp', 'k'], () => step(-1));
  ctx.onKey(['Enter'], onward);
  return { focus: () => page.querySelector('.mn-it'), destroy: () => { gone = true; heard(); } };
}
