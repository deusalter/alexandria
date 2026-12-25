/* The morning page: #morning. What leads has the page and gives it its form; the rest stands under a rule.
   What stands on it is in ../morning.js, how it looks in css/morning.css, and why in docs/design/morning.md. */
import { A, agentName, api, refresh } from '../archive.js';
import { afterYou, onFiles } from '../bus.js';
import { curly, h, md } from '../dom.js';
import { hand } from '../hand.js';
import { keepSettled } from '../mind/join.js';
import { clause, dayOf, head, keepMark, lengthOf, madeFor, near, runs, today } from '../morning.js';
import { toast } from '../pieces.js';
import { tellAll } from '../read.js';
import { hrefFor, leftOff, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { coming, currentTheme, slot } from '../themes.js';
import { plainBook } from './details.js';

const of = (name, part) => h('span', { class: 'mn-of' }, h('b', null, name), part ? h('span', null, part) : null);
/** The day, as a heading. Its number is drawn once what draws it is here. */
const part = (d, how) => new Intl.DateTimeFormat('en-GB', how).format(d);
const dayOn = now => h('h1', { class: 'mn-day' }, h('span', { class: 'mn-weekday' }, part(now, { weekday: 'long' })), ' ', h('span', { class: 'mn-num' }, h('b', null, part(now, { day: 'numeric' }))), ' ', h('span', { class: 'mn-month' }, part(now, { month: 'long' })));
let line, drawDay; // morning-lines.js, fetched with the first of these pages
const caret = () => h('i', { class: 'mn-caret', 'aria-hidden': 'true' });

/** Where a drawing is, without the empty paper round it. */
function inkOf(el) {
  const r = [...el.querySelectorAll('path, ellipse, circle, line, rect')].map(x => x.getBoundingClientRect()).filter(q => q.width || q.height);
  if (!r.length) return el.getBoundingClientRect();
  const left = Math.min(...r.map(q => q.left)), top = Math.min(...r.map(q => q.top));
  return { left, top, width: Math.max(...r.map(q => q.right)) - left, height: Math.max(...r.map(q => q.bottom)) - top };
}
/** A book as the theme binds it, standing alone. */
function plate(work, stands = false) {
  const shelf = h('div', { class: 'shelf' }), stage = h('div', { class: 'page library even' }, shelf), el = h('div', { class: 'mn-plate' + (stands ? ' mn-stands' : ''), 'aria-hidden': 'true', inert: true }, stage);
  const room = () => ({ row: shelf.clientHeight, case: shelf.clientHeight }), noop = () => {};
  const ctx = { all: [work], works: [work], groups: [{ name: '', ids: [work.id] }], selected: null, matches: null, plate: true, select: noop, open: noop, room, onMode: noop, index: () => 0 };
  // A theme draws a book with air around it, for a shelf. It is given more room than there is, and what it drew is brought down to it.
  // data-over says how far something of the book stands above it.
  el._draw = () => {
    if (currentTheme().outlines) slot('shelf', shelf, ctx, plainBook); else plainBook(shelf, ctx);
    new MutationObserver((_, watch) => { if (!el.isConnected) watch.disconnect(); else el._settle(); }).observe(shelf, { childList: true, subtree: true, attributeFilter: ['style'] }); // drawn again, or set lower in more room
    el._settle();
  };
  el._place = () => { if (!el.clientWidth) return; if (el._drawn) el._settle(); else { el._drawn = true; el._draw(); } }; // one that is not shown is not drawn
  el._settle = () => {
    const book = shelf.querySelector('[data-picture]') || shelf.querySelector('[role=option], .det-book'); if (!book) return;
    stage.style.transform = '';
    const r = book.dataset.picture == null ? book.getBoundingClientRect() : inkOf(book), over = Number(book.dataset.over) || 0, b = { left: r.left, top: r.top - over, width: r.width, height: r.height + over }, s = stage.getBoundingClientRect(), W = el.clientWidth, H = el.clientHeight, on = !!getComputedStyle(el).getPropertyValue('--stands').trim(), k = Math.min(1.45, (W * (on ? 1 : .94)) / b.width, (H * (on ? 1 : .9)) / b.height), low = el.parentNode.matches('.mn-sheet');
    // It stands on the foot of the page. What is much lower than the page would leave a hole above it: that stands level with the first words.
    const words = low && b.height * k < H * .45 && el.parentNode.querySelector('.mn-lead .mn-words'), head = words ? words.getBoundingClientRect().top - el.getBoundingClientRect().top : on ? H - b.height * k : low ? H * .97 - b.height * k : H * .05;
    const x = (W - b.width * k) / 2 - (b.left - s.left) * k, y = head - (b.top - s.top) * k;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`; el.classList.add('is-set');
    const at = el.getBoundingClientRect(); el._ink = { left: at.left + (W - b.width * k) / 2, right: at.left + (W + b.width * k) / 2, top: at.top + head, foot: at.top + head + b.height * k }; el._moved?.();
  };
  return el;
}

/** Your words, *italics* as italics, with the caret in them where there is one. */
const set = (words, at) => runs(words, at).map(r => (r.caret ? caret() : r.em ? h('em', null, r.text) : r.text));
/** What you wrote today, in the evening: paragraphs, in two columns when there is much of it. What was there before is soft. */
function leaf(t, most) {
  const pars = t.leaf(most), long = pars.reduce((n, p) => p.runs.reduce((n, r) => n + lengthOf(r.words), n), 0) > 100;
  return [h('span', { class: 'mn-words mn-fit mn-today' + (long ? ' is-long' : '') }, pars.map(p => h('span', { class: 'mn-par' + (p.apart ? ' is-apart' : '') }, p.runs.map(r => (r.old ? h('span', { class: 'mn-before' }, set(r.words, r.at)) : set(r.words, r.at)))))), of(t.name, t.part)];
}
/** Each thing as it is drawn. big: it leads the page, and more of it is shown. most: so many words of it. */
const DRAW = {
  writing: (t, big, book, most = big ? 90 : 34, w = near(t.words, t.at, most)) => (big && t.leaf ? leaf(t, most * 3) : [
    t.before && w.whole && (big ? most > 80 : most > 20 && t.before.length < 170) ? h('span', { class: 'mn-before', html: md(t.before) }) : null,
    h('span', { class: 'mn-words' + (big ? ' mn-fit' : '') }, set(w.words, w.at)),
    of(t.name, t.part),
  ]),
  reading: (t, big, book, most = big ? 58 : 32, on = t.said(big ? { most } : { least: Math.min(14, most), most })) => [
    book ? null : plate(t.work, !big), // one book is drawn on a page: beside the one that leads, the other is its words
    h('span', { class: 'mn-text' },
      h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') },
        on.next.map((p, i) => h('span', { class: 'mn-p' + ((i ? p : on.before + p).includes('\n') ? ' is-verse' : '') }, i || !on.before ? null : h('span', { class: 'mn-before' }, on.before), p)), t.pictures && t.name),
      t.pictures ? (t.work.author ? of(t.work.author, t.part) : of(t.part)) : of(t.name, t.part || t.work.author)),
  ],
  found: (t, big, book, most = big ? 60 : 30, few = big && t.wide ? Math.round(most * .6) : most) => [
    ...t.ends.flatMap((e, i) => [
      i ? h('span', { class: 'mn-thought voice', 'data-agent': t.agent }, h('span', { class: big ? 'mn-fit' : null }, curly(t.thought)), h('span', { class: 'mn-of' }, agentName(t.agent))) : null,
      h('span', { class: 'mn-end' }, h('span', { class: 'mn-words ' + (e.yours ? 'mk-you' : 'mk-book') + (big && !t.wide ? ' mn-fit' : '') }, clause(e.words, few)), of(e.name, e.part)),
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
DRAW.note = (t, big, book, most = big ? 58 : 34) => [h('span', { class: 'mn-words' + (big ? ' mn-fit' : '') }, set(head(t.words, most))), of(t.name, t.part)]; // your hand, as what you wrote last, and no caret
const formOf = t => ({ shelf: 'reading', note: 'writing' })[t.kind] || t.kind;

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

const inkedAt = x => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); }; // where the words are, not the room they were given
/** Where a line takes hold of a book, at the side s of it (1 right, -1 left): by what the theme says (data-hold), a drawing by its outermost point near its head, a plain one a little below its corner. */
function hold(el, s, u) {
  const { top, left, right } = el._ink, rod = el.querySelector('[data-hold]')?.getBoundingClientRect(), box = el.getBoundingClientRect(); let at = null;
  if (rod) return [s > 0 ? Math.min(rod.right, box.right) : Math.max(rod.left, box.left), (rod.top + rod.bottom) / 2];
  for (const x of el.querySelectorAll('[data-picture] :is(path, line, rect, ellipse, circle)')) {
    const m = x.getScreenCTM(), long = m && x.getTotalLength(); if (!long) continue;
    for (let i = 0; i <= 16; i++) { const q = x.getPointAtLength(long * i / 16).matrixTransform(m); if (q.y < top + 46 * u && (!at || s * q.x > s * at.x)) at = q; }
  }
  return at ? [at.x + s * 4 * u, at.y] : [(s > 0 ? right : left) + s * 3 * u, top + 30 * u];
}
/** The line from one passage to the thought to the other, in the ink of the agent who found it. */
function thread(el, big) {
  el.querySelectorAll('.mn-thread').forEach(x => x.remove());
  const box = el.getBoundingClientRect(), u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1, at = (...n) => n.map((v, i) => (v - (i % 2 ? box.top : box.left)).toFixed(1)).join(' ');
  const [one, two] = [...el.querySelectorAll('.mn-end')].map(inkedAt), mid = inkedAt(el.querySelector('.mn-thought')), y = mid.top + mid.height * .36, g = 14 * u, held = (x, q) => Math.max(q.left + 10 * u, Math.min(q.right - 10 * u, x));
  const lay = (d, u, seed, small) => { const t = h('span', { class: 'mn-thread voice', 'data-agent': el.dataset.agent, 'aria-hidden': 'true' }); el.append(t); line(t, d, { kind: 'found', seed, u, small }); };
  if (big) {
    const right = one.left > two.left, near = right ? mid.right : mid.left, far = right ? mid.left : mid.right, s = right ? 1 : -1; // the first passage is at the right: the thread comes down on that side
    const x1 = held(near + s * 96 * u, one), x2 = held(far - s * 96 * u, two), y1 = one.bottom + g, y2 = two.top - g, n = near + s * 20 * u, f = far - s * 20 * u;
    lay(`M${at(x1, y1)}C${at(x1, y1 + (y - y1) * .6, n + (x1 - n) * .6, y, n, y)}`, u, 5, true); lay(`M${at(f, y)}C${at(f + (x2 - f) * .6, y, x2, y2 - (y2 - y) * .6, x2, y2)}`, u, 8, true);
  } else { const x = one.left + 6 * u, y1 = one.bottom + g * .7, y2 = two.top - g * .6; lay(`M${at(x, y1)}C${at(x + g, y1 + (y2 - y1) * .3, x + g, y1 + (y2 - y1) * .7, x, y2)}`, u * .6, 5, true); }
}

/** Your note stands in the margin at the height of the words you marked, as far as there is room. Where the day stands over it, the words come down to it. */
function level(lead) {
  const at = lead.querySelector('mark.hl'), margin = lead.querySelector('.mn-margin'), note = margin && margin.querySelector('.mn-note'), words = lead.querySelector('.mn-marked'); if (!note) return;
  margin.style.paddingTop = words.style.paddingTop = ''; if (margin.getBoundingClientRect().top > words.getBoundingClientRect().bottom - 1) return; // on a narrow page it stands under them
  const free = margin.lastChild.getBoundingClientRect().top - [...margin.children].at(-2).getBoundingClientRect().bottom, off = () => at.getClientRects()[0].top - note.getBoundingClientRect().top, room = () => Math.max(0, lead.clientHeight - words.offsetHeight), by = off();
  // Words that fill the page have no room to come down: they are set a little smaller.
  if (by < 0) { for (let n = parseFloat(lead.style.getPropertyValue('--fit')); n > 27 && -off() - room() > 54; n -= 2) lead.style.setProperty('--fit', n); words.style.paddingTop = Math.min(-off(), room()) + 'px'; }
  margin.style.paddingTop = parseFloat(getComputedStyle(margin).paddingTop) + Math.max(0, Math.min(by, free)) + 'px'; // under the day, where that stands over it
}
const saying = new Set(); // on its way: a page that is drawn again meanwhile does not say it twice
/** The marks that really stood before you rest for a week. */
function seen(things) {
  const key = t => t.work.id + '/' + t.id, fresh = things.map((t, i) => [t, i]).filter(([t]) => t.kind === 'marked' && !t.kept.seen && !saying.has(key(t)));
  if (!fresh.length) return;
  if (document.hidden) { document.addEventListener('visibilitychange', () => { if (state.route.surface === 'morning') seen(things); }, { once: true }); return; }
  fresh.forEach(([t]) => saying.add(key(t)));
  api('POST', '/api/scholar/returns/shown', { surface: 'today', items: fresh.map(([t, i]) => ({ annotationId: t.id, workId: t.work.id, lead: !i, reasonKind: t.kept.why })) }).then(() => fresh.forEach(([t]) => { t.kept.seen = true; keepMark(t, { seen: true }); })).catch(() => {}).finally(() => fresh.forEach(([t]) => saying.delete(key(t))));
}

export function mount(main, route, ctx) {
  tellAll();
  const now = new Date(), sheet = h('div', { class: 'mn-sheet scroller' });
  const page = h('div', { class: 'page morning even' }, sheet);
  const name = dayOn(now);
  main.append(page); sheet.append(name);
  let gone = false;
  // Where you stopped: the last place you were in, whatever it was.
  const onward = () => { const left = leftOff(), late = page.querySelector('.mn-lead:has(.mn-today)')?.getAttribute('href'); if (late && !left?.startsWith(late.split('?')[0])) ctx.go(late); else ctx.go(left && !/^#library\b/.test(left) ? left : page.querySelector('.mn-reading, .mn-writing')?.getAttribute('href') || '#library'); };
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
  const ready = Promise.all([import('./morning-lines.js').then(m => { ({ line, drawDay } = m); }), ...['day', 'tie', 'strand'].map(x => coming(x)?.catch(() => { /* then the plain one */ }))]);
  lay().then(() => (gone ? null : today(now, laid()))).then(async made => { await ready; return made; }).then(made => {
    if (gone) return;
    if (!made) return ctx.go('#library', { replace: true });
    let placed = () => {}, drawn = formOf(made.things[0]) === 'reading'; // one book is drawn on a page: another place in it, or in a second one, is only its words
    const bare = t => { const was = drawn; drawn ||= formOf(t) === 'reading'; return was; };
    const things = made.things.map((t, i) => {
      const own = t.kind === 'marked', lead = i ? '' : ' mn-lead', it = h('a', { class: `mn-it mn-${formOf(t)}${own ? '' : lead}`, href: t.href, dir: 'auto', 'data-id': 'morning:' + (own ? t.id : t.kind), 'data-agent': t.agent || null }, DRAW[t.kind](t, !i, bare(t))); if (it.querySelector('.mn-plate')) it.classList.add('is-drawn');
      return own ? h('div', { class: 'mn-leaf' + lead, role: 'group', 'aria-label': t.name }, it, beside(t, !i, () => { if (sheet.isConnected) placed(); })) : it;
    });
    const [lead, ...rest] = things, book = made.things[0];
    Object.assign(page.dataset, { lead: formOf(book), side: made.side, rest: rest.length });
    if (formOf(book) === 'reading') { const el = plate(book.work); el.inert = false; el.addEventListener('click', () => ctx.go(book.href)); sheet.prepend(el); }
    const ground = h('i', { class: 'mn-ground', 'aria-hidden': 'true' }), under = rest.length || book.kind === 'note' ? h('div', { class: 'mn-rest', 'data-count': rest.length }, ground, rest) : ''; // a note that stands alone has its line too
    // The books something was found in stand at both sides of the page, and the line the theme draws goes from one to the other.
    const two = book.kind === 'found' ? [...new Set(book.ends.map(e => e.work).filter(Boolean))] : [], tie = h('i', { class: 'mn-tie voice', 'data-agent': book.agent || null, 'aria-hidden': 'true' });
    const books = two.map(w => plate(w, true)); if (two.length) page.dataset.books = two.length;
    const foot = formOf(book) === 'writing' && made.side === 'r' && !!rest.length; // on the other side: your sentence breaks off at the foot of the page
    /** Puts what leads and the rest in their order. What has the keyboard keeps it. */
    const stand = narrow => {
      const order = foot && !narrow ? [under, lead] : [lead, under], had = document.activeElement;
      if (foot) page.dataset.side = narrow ? 'l' : 'r';
      if (order[0].isConnected && (!order[1] || order[1].previousElementSibling === order[0])) return;
      sheet.append(...order);
      if (sheet.contains(had)) had.focus({ preventScroll: true });
    };
    stand(false);
    const dress = () => { if (books.length) lead.append(...books, tie); }; dress();
    seen(made.things);
    // Whatever is too long gives way before the page has to be scrolled, or what leads comes down on the rule: what was found takes more of the width,
    // a passage that leads or was found ends sooner, a mark under the rule and its note too, and of a long sentence of yours the end is shown.
    const is = id => rest.find(el => el.dataset.id === 'morning:' + id), draft = is('writing'), old = is('note'), its = made.things.find(t => t.kind === 'writing'), find = rest.find(el => el.matches('.mn-found')), had = made.things.find(t => t.kind === 'found'), passages = book.kind !== 'writing' && book.kind !== 'question';
    // Beside a mark that leads, your note and your answer end sooner where they are longer than the page, and what you are writing scrolls.
    const margin = lead.querySelector(':scope > .mn-margin');
    const ended = () => { if (!margin) return; margin.style.paddingTop = ''; for (const n of [60, 42, 30, 20, 12]) { margin.querySelectorAll('.mn-note').forEach(x => x._most(n)); if (margin.scrollHeight <= margin.clientHeight + 1) break; } };
    const marks = made.things.map((t, i) => [t, things[i]]).filter(([t], i) => i && t.kind === 'marked');
    const say = (el, t, big, most) => (el.matches('.mn-it') ? el : el.querySelector('.mn-it')).replaceChildren(...DRAW[t.kind](t, big, true, most).filter(Boolean));
    const open = rest.flatMap((el, i) => (el.matches('.mn-reading') ? [[el, made.things[i + 1]]] : [])); // books under the rule: only their words are drawn again
    // So many words each: your sentence under the rule, or a mark or an older note there, and your sentence where it leads; a passage that leads, and one under the rule; the two that were found. At last what leads has less room.
    const STEPS = [[34, 90, 58, 32, 30], [34, 90, 42, 32, 30], [34, 90, 42, 32, 30, true], [26, 90, 42, 26, 22, true], [26, 70, 30, 22, 22, true], [18, 54, 30, 18, 16, true], [12, 40, 24, 14, 12, true], [12, 30, 18, 12, 12, true], [12, 30, 18, 12, 12, true, true]], mine = its && !draft ? 1 : 0;
    // The words a question is about are not set a second time where they stand on the page already.
    const cited = page.querySelector('.mn-beside'), flat = s => s.replace(/\s+/g, ' ').trim();
    const there = () => { if (cited) cited.hidden = things.some(el => !el.contains(cited) && flat(el.textContent).includes(flat(cited.firstChild.textContent))); };
    /** Lays the page out so, and says by how much it is too tall. */
    const over = ([under, first, most, few, ends, full, tight]) => {
      sheet.classList.toggle('is-full', !!full); sheet.classList.toggle('is-tight', !!tight); sheet.classList.remove('is-grown');
      if (its) draft ? say(draft, its, false, under) : say(lead, its, true, first);
      if (old) say(old, made.things.find(t => t.kind === 'note'), false, under);
      for (const [t, el] of marks) { say(el, t, false, under); el.querySelectorAll('.mn-note').forEach(x => x._most(under)); }
      if (find) say(find, had, false, ends);
      if (passages) { say(lead, book, true, most); dress(); }
      for (const [el, t] of open) el.querySelector('.mn-text').replaceWith(DRAW[t.kind](t, false, true, few).at(-1));
      there(); ended(); fit(lead);
      return Math.max(0, lead.scrollHeight - lead.clientHeight - 1) + sheet.scrollHeight - sheet.clientHeight;
    };
    // The first that fits, or else the one that comes nearest to it. Of your own words no more is left out than wins room.
    const settle = () => {
      const css = getComputedStyle(sheet), has = name => !!css.getPropertyValue(name).trim(), below = has('--below'); if (book.kind === 'found') { book.arch = has('--arch'); book.wide = has('--wide'); } stand(below || has('--first')); // on a narrow page what leads comes first
      if (below) over(STEPS[0]); // it is scrolled anyway: nothing is left out
      else {
        let least = Infinity, best;
        for (const step of STEPS) { const now = over(step); if (now < least) { least = now; best = step; } if (!now) break; }
        if (best !== STEPS[0] || least) STEPS.some(step => over(best.with(mine, step[mine])) <= least);
      }
      sheet.classList.toggle('is-grown', lead.scrollHeight > lead.clientHeight + 1);
    };
    placed = () => {
      const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
      drawDay(name, now, u); settle(); level(lead);
      // A book on the line is as large as on the shelf, as far as the day above it leaves room.
      const stage = lead.getBoundingClientRect(), day = name.getBoundingClientRect();
      sheet.style.setProperty('--book', Math.max(120 * u, Math.min(340 * u, stage.bottom - day.bottom - 14 * u)) + 'px');
      if (under) sheet.style.setProperty('--column', under.getBoundingClientRect().bottom - day.bottom - 16 * u + 'px');
      page.querySelectorAll('.mn-plate').forEach(el => el._place());
      if (under) { const w = ground.clientWidth; line(ground, `M0 0H${w}`, { kind: 'ground', seed: now.getDate(), u }); }
      page.querySelectorAll('.mn-found').forEach(el => { if (el !== lead || !book.arch) thread(el, el === lead); });
      if (book.arch) arch(u);
    };
    /** From the head of one book over the thought to the head of the other. */
    const arch = u => { // two books, and room for them (--arch)
      const box = lead.getBoundingClientRect(), [a, b] = books.map(x => x._ink); if (!a || !b) return;
      // The day stands over one of them. The line leaves that book at its side, or at its head where the day leaves room, rises close beside the thought, and comes down on the other from above.
      const s = made.side === 'r' ? -1 : 1, [from, to] = (a.left < b.left) === (s > 0) ? [a, b] : [b, a], near = books.find(x => x._ink === from), words = inkedAt(lead.querySelector('.mn-thought')), day = name.getBoundingClientRect(), at = (...n) => n.map((v, i) => (v - (i % 2 ? box.top : box.left)).toFixed(1)).join(' ');
      const free = from.top - day.bottom > 60 * u, side = s > 0 ? from.right : from.left, [x, y] = free ? [(from.left + from.right) / 2, from.top - 8 * u] : hold(near, s, u);
      const rise = s * Math.max(s * (side + s * 22 * u), s * ((s > 0 ? words.left : words.right) - s * 30 * u)), mid = (words.left + words.right) / 2, top = box.top + 24 * u, turn = Math.min(top + 130 * u, top + (y - top) * .6), [up, out] = words.top < box.top + 110 * u ? [.12, .84] : [.36, .62], over = (to.left + to.right) / 2;
      line(tie, `M${at(x, y)}C${free ? at(x, y - (y - turn) * .5, rise, turn + (y - turn) * .5, rise, turn) : at(x + (rise - x) * .75, y, rise, turn + (y - turn) * .6, rise, turn)}C${at(rise, top + (turn - top) * up, mid - (mid - rise) * out, top, mid, top)}S${at(over, top + 8 * u, over, to.top - 6 * u)}`, { kind: 'found', seed: now.getDate() + 3, u });
    };
    // A theme may finish a book later than the page: the line goes to where it stands then.
    let soon = 0; books.forEach(el => { el._moved = () => { soon ||= requestAnimationFrame(() => { soon = 0; if (book.arch && lead.isConnected) arch(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1); }); }; });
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
