/* The morning page: #morning. What leads has the page and gives it its form; the rest stands under a rule.
   What stands on it is in ../morning.js, how it looks in css/morning.css, and why in docs/design/morning.md. */
import { A, agentName, api, refresh } from '../archive.js';
import { curly, h, md } from '../dom.js';
import { hand } from '../hand.js';
import { keepSettled, svg } from '../mind/join.js';
import { clause, dayOf, head, keepMark, madeFor, near, runs, today } from '../morning.js';
import { toast } from '../pieces.js';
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
  el._draw = () => {
    if (currentTheme().outlines) slot('shelf', shelf, ctx, plainBook); else plainBook(shelf, ctx);
    new MutationObserver((_, watch) => { if (!el.isConnected) watch.disconnect(); else el._settle(); }).observe(shelf, { childList: true, subtree: true });
    el._settle();
  };
  el._settle = () => {
    const book = shelf.querySelector('[data-picture]') || shelf.querySelector('[role=option], .det-book'); if (!book) return;
    stage.style.transform = '';
    const b = book.dataset.picture == null ? book.getBoundingClientRect() : inkOf(book), s = stage.getBoundingClientRect(), W = el.clientWidth, H = el.clientHeight, k = Math.min(1.45, (W * .94) / b.width, (H * .9) / b.height), low = el.parentNode.matches('.mn-sheet');
    const x = (W - b.width * k) / 2 - (b.left - s.left) * k, y = (low ? H * .97 - b.height * k : H * .05) - (b.top - s.top) * k;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`; el.classList.add('is-set');
  };
  return el;
}

/** Each thing as it is drawn. big: it leads the page, and more of it is shown. */
const DRAW = {
  writing: (t, big, book, most = big ? 90 : 34, w = near(t.words, t.at, most)) => [
    t.before && w.whole && (big || t.before.length < 170) ? h('span', { class: 'mn-before', html: md(t.before) }) : null,
    h('span', { class: 'mn-words' + (big ? ' mn-fit' : '') }, runs(w.words, w.at).map(r => (r.caret ? caret() : r.em ? h('em', null, r.text) : r.text))),
    of(t.name, t.part),
  ],
  reading: (t, big, book, on = t.said(big ? {} : { least: 14, most: 32 })) => [
    book ? null : plate(t.work), // one book is drawn on a page: beside the one that leads, the other is its words
    h('span', { class: 'mn-text' },
      h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') },
        on.next.map((p, i) => h('span', { class: 'mn-p' }, i || !on.before ? null : h('span', { class: 'mn-before' }, on.before + ' '), p))),
      of(t.name, t.part || t.work.author)),
  ],
  found: (t, big) => [
    ...t.ends.flatMap((e, i) => [
      i ? h('span', { class: 'mn-thought voice', 'data-agent': t.agent }, h('span', { class: big ? 'mn-fit' : null }, curly(t.thought)), h('span', { class: 'mn-of' }, agentName(t.agent))) : null,
      h('span', { class: 'mn-end' }, h('span', { class: 'mn-words ' + (e.yours ? 'mk-you' : 'mk-book') + (big ? ' mn-fit' : '') }, clause(e.words, big ? 60 : 30)), of(e.name, e.part)),
    ]),
  ],
  // As it stands in its book, with your mark on it.
  marked: (t, big, book, most = 32, on = t.said(big ? {} : { most, round: 0 })) => [
    h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') }, big && on.before ? h('span', { class: 'mn-before' }, on.before) : null, h('mark', { class: 'hl k-' + (t.a.kind || 'mark') }, on.words), big && on.after ? h('span', { class: 'mn-before' }, on.after) : null),
    of(t.name, t.part),
  ],
  question: (t, big) => [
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
/** What stands beside a mark: your note, what you answered, and what you can do with it. */
function beside(t, big) {
  const m = t.kept, el = h('div', { class: 'mn-margin' }), acts = h('div', { class: 'mn-acts' }), own = m.answer && A.get(m.answer);
  const hand = (words, href) => { const x = h(href ? 'a' : 'p', { class: 'mn-note mk-you', href, dir: 'auto' }); x._most = n => { x.innerHTML = md(head(words, n)); }; x._most(big ? 60 : 30); return x; };
  // Words you have not sent yet are kept, also when you leave: { words, open }.
  const begun = () => store.get('morning.answers', {})[t.id], keep = x => { const all = { ...store.get('morning.answers', {}) }; if (x && x.words) all[t.id] = x; else delete all[t.id]; store.set('morning.answers', all); };
  const act = (label, run) => h('button', { type: 'button', class: 'word', onclick: async e => { const b = e.currentTarget; b.disabled = true; try { await run(); } catch (x) { toast(x.message); } b.disabled = false; } }, label);
  const settled = () => el.parentNode.querySelector('.mn-it').focus();
  const letGo = async () => {
    await does(t, 'let-go'); keepMark(t, { gone: true }); again();
    toast('Let go.', 8000, { label: 'Undo', run: () => does(t, 'restore').then(() => { keepMark(t, { gone: false }); if (state.route.surface === 'morning') again(); }).catch(x => toast(x.message)) });
  };
  const offer = () => acts.replaceChildren(act('Answer', () => write()), act('Keep', async () => { await does(t, 'keep'); keepMark(t, { done: 'keep' }); acts.replaceChildren(h('span', { role: 'status' }, 'Kept')); settled(); }), act('Let it go', letGo));
  function write(quiet) {
    const line = h('textarea', { class: 'mn-line mk-you', rows: 1, 'aria-label': 'Your answer', spellcheck: 'true' }), grow = () => { line.style.height = 'auto'; line.style.height = line.scrollHeight + 'px'; };
    const send = act('Answer', async () => {
      const words = line.value.trim(); if (!words) return line.focus();
      line.disabled = true; let got; try { got = await does(t, 'answer', words); } finally { line.disabled = false; }
      const id = got.answer.entry.id; keep(null); keepMark(t, { done: 'answer', answer: id }); line.remove(); acts.replaceChildren(); acts.before(hand(words, '#human-memory/' + id)); settled(); await refresh();
    });
    const close = () => { keep({ words: line.value }); line.remove(); offer(); acts.firstChild.focus(); };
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
  margin.style.paddingTop = '';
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
  lay().then(() => (gone ? null : today(now, hand.layout.laid.morning))).then(made => {
    if (gone) return;
    if (!made) return ctx.go('#library', { replace: true });
    const things = made.things.map((t, i) => {
      const own = t.kind === 'marked', lead = i ? '' : ' mn-lead', it = h('a', { class: `mn-it mn-${formOf(t)}${own ? '' : lead}`, href: t.href, dir: 'auto', 'data-id': 'morning:' + (own ? t.id : t.kind), 'data-agent': t.agent || null }, DRAW[t.kind](t, !i, formOf(made.things[0]) === 'reading'));
      return own ? h('div', { class: 'mn-leaf' + lead, role: 'group', 'aria-label': t.name }, it, beside(t, !i)) : it;
    });
    const [lead, ...rest] = things, book = made.things[0];
    Object.assign(page.dataset, { lead: formOf(book), side: made.side, rest: rest.length });
    if (formOf(book) === 'reading') { const el = plate(book.work); el.inert = false; el.addEventListener('click', () => ctx.go(book.href)); sheet.prepend(el); }
    const under = rest.length ? h('div', { class: 'mn-rest', 'data-count': rest.length }, rest) : '';
    sheet.append(...(book.kind === 'writing' && made.side === 'r' ? [under, lead] : [lead, under])); // on the other side: your sentence breaks off at the foot of the page
    page.querySelectorAll('.mn-plate').forEach(el => el._draw());
    seen(made.things);
    // A long sentence of yours under the rule, a long mark and its note give way before the page has to be scrolled.
    const long = made.things.map((t, i) => [t, things[i]]).filter(([t], i) => i && (t.kind === 'writing' || t.kind === 'marked'));
    const settle = () => {
      for (const most of long.length ? [34, 26, 18, 12] : [0]) {
        for (const [t, el] of long) { const it = el.matches('.mn-it') ? el : el.querySelector('.mn-it'); it.replaceChildren(...DRAW[t.kind](t, false, null, most).filter(Boolean)); el.querySelectorAll('.mn-note').forEach(x => x._most(most)); }
        fit(lead); if (sheet.scrollHeight <= sheet.clientHeight + 1) break;
      }
    };
    keepSettled(sheet, () => { settle(); page.querySelectorAll('.mn-found').forEach(el => thread(el, el === lead)); level(lead); page.querySelectorAll('.mn-plate').forEach(el => el._settle()); });
    page.classList.add('is-set'); if (back) { back = false; page.querySelector('.mn-it')?.focus(); }
  }).catch(e => { console.error(e); if (!gone) ctx.go('#library', { replace: true }); });

  const step = by => {
    const all = [...page.querySelectorAll('.mn-it')], at = all.indexOf(document.activeElement);
    all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]?.focus();
  };
  ctx.onKey(['ArrowRight', 'ArrowDown', 'j'], () => step(1));
  ctx.onKey(['ArrowLeft', 'ArrowUp', 'k'], () => step(-1));
  ctx.onKey(['Enter'], onward);
  return { focus: () => page.querySelector('.mn-it'), destroy: () => { gone = true; } };
}
