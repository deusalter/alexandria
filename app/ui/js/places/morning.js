/* The morning page: #morning. What leads has the page and gives it its form; the rest stands under a rule.
   What stands on it is in ../morning.js, how it looks in css/morning.css, and why in docs/design/morning.md. */
import { A, agentName, api, refresh } from '../archive.js';
import { afterYou, onFiles } from '../bus.js';
import { curly, h, md } from '../dom.js';
import { hand } from '../hand.js';
import { keepSettled, svg } from '../mind/join.js';
import { clause, dayOf, firstOf, head, keepMark, madeFor, near, runs, today } from '../morning.js';
import { toast } from '../pieces.js';
import { tellAll } from '../read.js';
import { hrefFor, leftOff, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';

const of = (name, part) => h('span', { class: 'mn-of' }, h('b', null, name), part ? h('span', null, part) : null);
/** The day, as a heading. Its number is drawn once what draws it is here. */
const part = (d, how) => new Intl.DateTimeFormat('en-GB', how).format(d);
const dayOn = now => h('h1', { class: 'mn-day' }, h('span', { class: 'mn-weekday' }, part(now, { weekday: 'long' })), ' ', h('span', { class: 'mn-num' }, h('b', null, part(now, { day: 'numeric' }))), ' ', h('span', { class: 'mn-month' }, part(now, { month: 'long' })));
let line, drawDay; // morning-lines.js, fetched with the first of these pages
const caret = () => h('i', { class: 'mn-caret', 'aria-hidden': 'true' });

/** Your words, *italics* as italics, with the caret in them where there is one. */
const set = (words, at) => runs(words, at).map(r => (r.caret ? caret() : r.em ? h('em', null, r.text) : r.text));
/** Each thing as it is drawn. big: it leads the page, and more of it is shown. most: so many words of it. */
const DRAW = {
  writing: (t, big, most = big ? 70 : 34, w = near(t.words, t.at, most)) => [
    t.before && w.whole && most > (big ? 60 : 20) && t.before.length < 170 ? h('span', { class: 'mn-before', html: md(t.before) }) : null,
    h('span', { class: 'mn-words' + (big ? ' mn-fit' : '') }, set(w.words, w.at)),
    of(t.name, t.part),
  ],
  reading: (t, big, most = big ? 42 : 32, on = t.said(big ? { most } : { least: Math.min(14, most), most })) => [
    h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') },
      on.next.map((p, i) => h('span', { class: 'mn-p' + ((i ? p : on.before + p).includes('\n') ? ' is-verse' : '') }, i || !on.before ? null : h('span', { class: 'mn-before' }, on.before), p)), t.pictures && t.name),
    t.pictures ? (t.work.author ? of(t.work.author, t.part) : of(t.part)) : of(t.name, t.part || t.work.author),
  ],
  found: (t, big, most = big ? 28 : 14) => [
    ...t.ends.flatMap((e, i) => [
      i ? h('span', { class: 'mn-thought voice', 'data-agent': t.agent }, h('span', { class: big ? 'mn-fit' : null }, curly(firstOf(t.thought, 26))), h('span', { class: 'mn-of' }, agentName(t.agent))) : null,
      h('span', { class: 'mn-end' }, h('span', { class: 'mn-words ' + (e.yours ? 'mk-you' : 'mk-book') + (big ? ' mn-fit' : '') }, clause(e.words, most)), of(e.name, e.part)),
    ]),
  ],
  // As it stands in its book, with your mark on it.
  marked: (t, big, most = big ? 42 : 32, on = t.said(big ? { most } : { most, round: 0 })) => [
    h('span', { class: 'mn-words mk-book' + (big ? ' mn-fit' : '') }, big && on.before ? h('span', { class: 'mn-before' }, on.before) : null, h('mark', { class: 'hl k-' + (t.a.kind || 'mark') }, on.words), big && on.after ? h('span', { class: 'mn-before' }, on.after) : null),
    of(t.name, t.part),
  ],
  // An agent's own, and beside it the words it is about, as they stand where you or a book wrote them.
  question: (t, big) => [
    t.beside ? h('span', { class: 'mn-beside' }, h('span', { class: 'mn-words ' + (t.beside.yours ? 'mk-you' : 'mk-book') }, t.beside.yours ? set(t.beside.words) : t.beside.words), of(t.beside.name, t.beside.part)) : null,
    h('span', { class: 'mn-words' + (t.agent ? ' voice' : ' mk-you') + (big ? ' mn-fit' : ''), 'data-agent': t.agent || null, html: md(t.agent ? curly(t.words) : t.words) }),
    of(t.agent ? agentName(t.agent) : t.name, t.part),
  ],
};

DRAW.shelf = DRAW.reading; // another book of yours, on a day with nothing new
DRAW.note = (t, big, most = big ? 58 : 34) => [h('span', { class: 'mn-words' + (big ? ' mn-fit' : '') }, set(head(t.words, most))), of(t.name, t.part)]; // your hand, as what you wrote last, and no caret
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
  Promise.all([lay().then(() => (gone ? null : today(now, laid()))), import('../month.js')]).then(([made, { month }]) => {
    if (gone) return;
    if (!made) return ctx.go('#library', { replace: true });
    let placed = () => {};
    const things = made.things.map((t, i) => {
      const own = t.kind === 'marked', lead = i ? '' : ' mn-lead', it = h('a', { class: `mn-it mn-${formOf(t)}${own ? '' : lead}`, href: t.href, dir: 'auto', 'data-id': 'morning:' + (own ? t.id : t.kind), 'data-agent': t.agent || null }, DRAW[t.kind](t, !i));
      return own ? h('div', { class: 'mn-leaf' + lead, role: 'group', 'aria-label': t.name }, it, beside(t, !i, () => { if (sheet.isConnected) placed(); })) : it;
    });
    const [lead, ...rest] = things, first = made.things[0], under = rest.length ? h('div', { class: 'mn-rest', 'data-count': rest.length }, rest) : '';
    Object.assign(page.dataset, { lead: formOf(first), side: made.side, rest: rest.length });
    const drawing = month(page, sheet, now, made.side);
    sheet.append(lead, under);
    // Whatever is too long gives way before the page has to be scrolled, or what leads comes down on the line under it: a passage that leads or was found
    // ends sooner, a mark and its note too, and of a long sentence of yours the end is shown.
    const is = id => rest.find(el => el.dataset.id === 'morning:' + id), draft = is('writing'), old = is('note'), its = made.things.find(t => t.kind === 'writing'), find = rest.find(el => el.matches('.mn-found')), had = made.things.find(t => t.kind === 'found'), passages = first.kind !== 'writing' && first.kind !== 'question';
    // Beside a mark that leads, your note and your answer end sooner where they are longer than the room, and what you are writing scrolls.
    const margin = lead.querySelector(':scope > .mn-margin'), full = () => lead.scrollHeight - lead.clientHeight > 1;
    const ended = () => { for (const n of [60, 42, 30, 20, 12]) { margin.querySelectorAll('.mn-note').forEach(x => x._most(n)); fit(lead); if (!full()) break; } };
    const marks = made.things.map((t, i) => [t, things[i]]).filter(([t], i) => i && t.kind === 'marked');
    const say = (el, t, big, most) => (el.matches('.mn-it') ? el : el.querySelector('.mn-it')).replaceChildren(...DRAW[t.kind](t, big, most).filter(Boolean));
    const open = rest.flatMap((el, i) => (el.matches('.mn-reading') ? [[el, made.things[i + 1]]] : []));
    // So many words each: your sentence under the line, or a mark or an older note there, and your sentence where it leads; a passage that leads, and one under the line; the two that were found.
    const STEPS = [[34, 70, 42, 32, 14], [26, 70, 34, 26, 14], [18, 54, 28, 18, 14], [12, 40, 22, 14, 12], [12, 30, 16, 12, 10]], mine = its && !draft ? 1 : 0;
    // The words a question is about are not set a second time where they stand on the page already.
    const cited = page.querySelector('.mn-beside'), flat = s => s.replace(/\s+/g, ' ').trim();
    const there = () => { if (cited) cited.hidden = things.some(el => !el.hidden && !el.contains(cited) && flat(el.textContent).includes(flat(cited.firstChild.textContent))); };
    /** Lays the page out so, and says by how much it is too tall. */
    const over = ([under, whole, most, few, ends]) => {
      sheet.classList.remove('is-grown');
      if (its) draft ? say(draft, its, false, under) : say(lead, its, true, whole);
      if (old) say(old, made.things.find(t => t.kind === 'note'), false, under);
      for (const [t, el] of marks) { say(el, t, false, under); el.querySelectorAll('.mn-note').forEach(x => x._most(under)); }
      if (find) say(find, had, false, ends);
      if (passages) say(lead, first, true, first.kind === 'found' ? Math.min(28, most) : most);
      for (const [el, t] of open) say(el, t, false, few);
      there(); margin ? ended() : fit(lead);
      return Math.max(0, lead.scrollHeight - lead.clientHeight - 1) + sheet.scrollHeight - sheet.clientHeight;
    };
    // The first that fits, or else the one that comes nearest to it. Of your own words no more is left out than wins room.
    const nearest = () => {
      let least = Infinity, best;
      for (const step of STEPS) { const now = over(step); if (now < least) { least = now; best = step; } if (!now) break; }
      if (best !== STEPS[0] || least) STEPS.some(step => over(best.with(mine, step[mine])) <= least);
      return least;
    };
    const settle = () => {
      const last = rest.findLast(el => !el.matches('.mn-question[data-agent]')) || rest.at(-1); for (const el of rest) el.hidden = false; // the question is what an agent made the page for
      if (getComputedStyle(sheet).getPropertyValue('--below').trim()) over(STEPS[0]); // it is scrolled anyway: nothing is left out
      else if (nearest() && last && !last.contains(document.activeElement)) { last.hidden = true; nearest(); } // one thing fewer is better than a page that is cut
      sheet.classList.toggle('is-grown', full());
    };
    placed = () => { drawing.flatten(); settle(); page.querySelectorAll('.mn-found').forEach(el => thread(el, el === lead)); drawing.draw(); };
    keepSettled(sheet, placed); seen(made.things.filter((t, i) => !things[i].hidden));
    page.classList.add('is-set'); if (back) { back = false; page.querySelector('.mn-it')?.focus(); }
  }).catch(e => { console.error(e); if (!gone) ctx.go('#library', { replace: true }); });

  const step = by => {
    const all = [...page.querySelectorAll('.mn-it')].filter(x => x.checkVisibility()), at = all.indexOf(document.activeElement);
    all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]?.focus();
  };
  ctx.onKey(['ArrowRight', 'ArrowDown', 'j'], () => step(1));
  ctx.onKey(['ArrowLeft', 'ArrowUp', 'k'], () => step(-1));
  ctx.onKey(['Enter'], onward);
  return { focus: () => page.querySelector('.mn-it'), destroy: () => { gone = true; heard(); } };
}
