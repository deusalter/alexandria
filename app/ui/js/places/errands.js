/* Errands: what agents were sent to read while you went on.
     #errands            all of them: running, waiting, back
     #errands/new        a question, and the books to read for it
     #errands/<id>       one: how far it is, then what it brought, each claim beside its passage;
                         ?claim=<id> opens it at that claim, with &place=<n> at that of its places, and ?note=<id> at the
                         claim a note in a margin was taken from */
import { offerSkills, questionWords } from '../project-rules.js';
import { A, AGENTS, agentName, api, date } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { inSight, putBack } from '../in-sight.js';
import { aboutWords, carried, errands, few, loadErrands, nameOf, proposedLink, sendOff, shelves, stretch, takenAgain, terms, whereItIs } from '../errands.js';
import { onKey } from '../keys.js';
import { arrow, closeMenu, openMenu } from '../menu.js';
import { endOf, keepSettled, midLeaf, readFor, settleLeaf, thread, threads } from '../mind/join.js';
import { noteWords } from '../mind/note-leaf.js';
import { closed, pile, spine } from '../mind/pile.js';
import { sayUndo } from '../mind/undo.js';
import { dayOf } from '../morning.js';
import { newest } from '../newest.js';
import { comingBack, toAgentsSettings, whoIs } from '../no-agent.js';
import { count, nothing, toast } from '../pieces.js';
import { go, hrefFor, replace } from '../router.js';
import { store } from '../store.js';

const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const name = agent => h('span', { class: 'mk-name', 'data-agent': agent }, agentName(agent));
const busy = e => e.state === 'running' || e.state === 'waiting';
const day = at => date(dayOf(at)); // the day it was here, not in Greenwich
const isDraft = id => /^ms-/.test(id || '');
/** Words of a draft as they are read. Of a mark that begins or ends outside of them nothing is seen, nor the number of a footnote. */
const asRead = words => {
  const all = h('span', null, noteWords(words.replace(/\[\^[^\]\s]+\]/g, '')));
  return /[*_]/.test(all.textContent) ? all.textContent.replace(/(?<![\p{L}\p{N}])[*_]{1,3}(?=\S)|(?<=\S)[*_]{1,3}(?![\p{L}\p{N}])/gu, '') : all;
};
const sorry = e => toast((e && e.message) || 'That could not be done. Try again.');

const DONE = { taken: 'Taken.', left: 'Left.', open: 'Undone.' };
let leave = [];
export function mount(main, r) {
  const page = h('div', { class: 'page mind errands even' });
  main.append(page);
  leave = [];
  if (r.arg === 'new') compose(page);
  else if (r.arg) one(page, r.arg, r.query.get('claim'), r.query.get('note'), Number(r.query.get('place')) || 1);
  else all(page);
  return {
    destroy() {
      leave.forEach(f => f());
      closeMenu(false);
    },
  };
}
const failed = (page, again) =>
  page.replaceChildren(h('div', { class: 'mind-empty', 'data-empty': 'true' }, h('p', { role: 'heading', 'aria-level': '1' }, 'Your reading reports could not be opened.'), b('Try again', again, 'main big')));

/** "Walden, chapters 3 and 7; Emerson, Essays, chapter 2": what a claim rests on, for who cannot see its strokes. */
function restsOn(evidence) {
  const by = new Map();
  for (const x of evidence) by.set(x.workId, (by.get(x.workId) || new Set()).add(x.chapter));
  return [...by].map(([id, set]) => {
    const all = [...set].sort((a, b) => a - b);
    return `${nameOf({ id })}, ${all.length > 1 ? `chapters ${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : 'chapter ' + all[0]}`;
  }).join('; ');
}

/* The chapters of the books it reads, a stroke for each, as the edges of their leaves: filled once read, open while not. */
function edges(e) {
  return h(
    'div',
    { class: e.books.length > 6 ? 'lvs long' : 'lvs', 'data-agent': e.agent },
    e.books.map(book => h('div', { class: 'lvs-book', style: { '--n': statesOf(e, book).length } }, h('span', { class: 'lvs-name', 'aria-hidden': 'true' }, nameOf(book)), strokes(e, book))),
  );
}
const statesOf = (e, book) => e.chapters.find(c => c.workId === book.id)?.chapters || [];
function strokes(e, book) {
  const states = statesOf(e, book), now = e.reading?.workId === book.id ? e.reading.chapter : 0;
  return h(
    'span',
    { class: 'lvs-all', role: 'img', 'aria-label': `${nameOf(book)}, ${states.filter(s => s === 'read').length} of ${count(states.length, 'chapter')} read` },
    states.map((s, i) => h('i', { class: s + (i + 1 === now ? ' now' : '') })),
  );
}

/* Where a claim stands, as in a table of contents: the book, and its chapters in which there are words for it. The open one
   shows them, and they open in the middle when they are pressed; the others say how many. While it reads, the strokes of its
   chapters stand under the name of a book. places: in reading order; at: the open one. */
function contents(e, { places = [], at = 0, open }) {
  const chapterOf = p => { const of = nameOf({ id: p.workId, title: p.title }) + ', '; return A.get(p.textId)?.title || (p.title.startsWith(of) ? p.title.slice(of.length) : p.title); };
  const words = p => {
    const k = places.indexOf(p);
    return h('button', { type: 'button', class: 'wh-at', 'aria-pressed': String(k === at), onclick: () => open(k) }, h('span', { class: 'wh-words ' + (isDraft(p.workId) ? 'mk-you' : 'mk-book') }, isDraft(p.workId) ? asRead(p.quote) : p.quote));
  };
  return e.books.map(book => {
    const its = places.filter(p => p.workId === book.id),
      chapters = [...new Set(its.map(p => p.chapter))].map(n => its.filter(p => p.chapter === n));
    if (!its.length && !busy(e)) return null;
    return h(
      'div',
      { class: 'wh-book', role: 'group', 'aria-label': nameOf(book) },
      h('p', { class: 'wh-name', 'aria-hidden': 'true' }, nameOf(book)),
      busy(e) ? h('div', { class: 'lvs', 'data-agent': e.agent, style: { '--n': statesOf(e, book).length } }, strokes(e, book)) : null,
      chapters.map(some =>
        some.includes(places[at])
          ? h('div', { class: 'wh-open', role: 'group', 'aria-label': chapterOf(some[0]) }, h('p', { class: 'wh-in', 'aria-hidden': 'true' }, chapterOf(some[0])), some.map(words))
          : h('button', { type: 'button', class: 'wh-in', onclick: () => open(places.indexOf(some[0])) }, h('span', null, chapterOf(some[0])), ' ', h('span', { class: 'wh-n' }, count(some.length, 'place'))),
      ),
    );
  }).filter(Boolean);
}

// ---------- all of them ----------
const RANK = { running: 0, waiting: 1, stopped: 3, done: 3 };
const rank = e => (e.isNew ? 2 : RANK[e.state]);
function all(page) {
  if (!errands.list && !errands.failed) loadErrands();
  let was = '';
  const draw = () => {
    if (errands.failed && !errands.list) return failed(page, loadErrands);
    if (!errands.list) return;
    const now = JSON.stringify(errands.list);
    if (now === was) return;
    was = now;
    if (!errands.list.length) {
      page.replaceChildren(nothing('Reading reports', h('a', { class: 'primary', href: '#errands/new' }, 'Send an agent off'), proposedLink()));
      return;
    }
    const held = document.activeElement?.closest?.('.ea-row')?.dataset.id,
      was_ = page.querySelector('.ea'), top = was_ && inSight(was_);
    const rows = [...errands.list].sort((a, b) => rank(a) - rank(b));
    page.replaceChildren(
      h(
        'div',
        { class: 'ea scroller' },
        h('header', { class: 'ea-head' }, h('h1', null, 'Reading reports'), proposedLink(), h('a', { class: 'mbt main', href: '#errands/new' }, 'New report')),
        rows.map(e =>
          h(
            'article',
            { class: 'ea-row' + (e.isNew ? ' new' : ''), 'data-id': e.id, 'data-state': e.state },
            h('a', { class: 'ea-q mk-you', href: '#errands/' + e.id }, e.question),
            h('p', { class: 'ea-by' }, name(e.agent), e.state === 'running' ? null : h('span', null, few(e.books.map(nameOf)))),
            h('p', { class: 'ea-is', role: busy(e) ? 'status' : null }, whereItIs(e)),
            busy(e) && !e.elsewhere ? b('Stop', () => api('POST', `/api/errands/${e.id}/stop`).then(loadErrands, sorry), 'ea-do') : h('time', { class: 'ea-do' }, day(e.endedAt || e.asked)),
            e.state === 'running' ? edges(e) : null,
          ),
        ),
      ),
    );
    putBack(page.querySelector('.ea'), top);
    if (held) page.querySelector(`[data-id="${held}"] a`)?.focus({ preventScroll: true });
  };
  leave.push(on('errands', draw));
  draw();
}

// ---------- one ----------
function one(page, id, chosenId, note, place = 1) {
  let e = null,
    items = [],
    chosen = null,
    passage = 0, // which of its places is open, in the order of the book
    more = /^f/.test(chosenId || ''),
    follows = !chosenId && !note, // while it reads, the page shows what came last until you choose
    wholeQuestion = false, // a long one is held to three lines, so that the answer has room
    book = null; // the leaf in the middle
  const ask = newest('errand');
  const canvas = threads(),
    head = h('header', { class: 'du-ask' }),
    by = h('div', { class: 'du-who l eo-by' }),
    left = h('div', { class: 'eo-said', onscroll: () => tie() }),
    right = h('div', { class: 'eo-book du-book' }),
    where = h('nav', { class: 'wh', 'aria-label': 'Where it stands', onscroll: () => tie() }),
    nth = h('span'),
    turner = h('div', { class: 'fd-step eo-turn' }, b('←', () => turn(-1), '', { 'aria-label': 'Previous passage' }), nth, b('→', () => turn(1), '', { 'aria-label': 'Next passage' })),
    spoken = h('p', { class: 'eo-spoken', 'aria-live': 'polite' }),
    foot = h('footer', { class: 'fd-foot' }),
    spread = h('section', { class: 'eo duo-spread' }, head, by, left, right, where, canvas, spoken);

  const fetchIt = () =>
    ask('GET', '/api/errands/' + encodeURIComponent(id)).then(
      r => page.isConnected && take(r),
      err => {
        if (!page.isConnected) return;
        if (err.status === 404) page.replaceChildren(nothing(err.message.replace(/\.$/, ''), err.data?.removed ? h('button', { type: 'button', class: 'primary', onclick: bringBack }, 'Bring it back') : h('a', { class: 'primary', href: '#errands' }, 'Reading reports')));
        else if (!e) failed(page, fetchIt);
      },
    );
  const bringBack = () => api('POST', '/api/errands/restore', { id }).then(() => (loadErrands(), fetchIt()), sorry);
  /** The newest first while it reads; then the claims, and below them, if you ask, what else it noted. */
  function inOrder() {
    if (!e.answer) return busy(e) ? [...e.findings].reverse() : e.findings;
    const claims = e.answer.claims.filter(c => c !== verdict());
    return more ? [...claims, ...others()] : claims;
  }
  /** Its word that the books do not answer this. It stands over the claims and is none of them. */
  const verdict = () => (e.answer?.answered === 'no' && e.answer.claims[0]?.state === 'open' && !e.answer.claims[0].evidence.length ? e.answer.claims[0] : null);
  const others = () => {
    const used = new Set(e.answer.claims.flatMap(c => c.findings));
    return e.findings.filter(x => !used.has(x.id));
  };
  function take(next) {
    const read = e && busy(e) && !busy(next); // it has just come back
    e = next;
    if (!chosenId && note) follows = !(chosenId = e.answer?.claims.find(x => x.proposalId === note)?.id);
    note = null;
    items = inOrder();
    const had = chosen && items.find(x => x.id === chosen.id);
    chosen = had && !(follows && busy(e)) ? had : (chosenId && items.find(x => x.id === chosenId)) || items.find(x => x.evidence.length) || items[0] || null;
    if (chosen !== had) passage = 0;
    if (!spread.isConnected && chosen?.id === chosenId) passage = Math.max(0, Math.min(place, chosen.evidence.length) - 1);
    if (!spread.isConnected) {
      page.replaceChildren(spread, foot);
      keepSettled(spread, settle);
      draw();
      if (chosenId) left.querySelector('.ec.on')?.scrollIntoView({ block: 'center' });
    } else {
      draw();
      if (read) left.querySelector('.ec.on')?.scrollIntoView({ block: 'nearest' });
    }
    if (read) spoken.textContent = e.state === 'done' ? agentName(e.agent) + ' answered.' : whereItIs(e);
    if (e.isNew) api('POST', `/api/errands/${e.id}/seen`).then(loadErrands, () => {});
  }

  function choose(x, { scroll = true } = {}) {
    if (!x) return;
    follows = false;
    chosen = x;
    passage = 0;
    spoken.textContent = '';
    stay();
    draw();
    const el = left.querySelector('.ec.on');
    el?.querySelector('.ec-say')?.focus({ preventScroll: true });
    if (scroll) el?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  /** Whoever goes to the words in the Studio or in a book comes back to where they were. */
  const stay = () => replace(`#errands/${id}?claim=${chosen.id}${passage ? '&place=' + (passage + 1) : ''}`);
  const step = k => items.length && choose(items[Math.max(0, Math.min(items.length - 1, items.indexOf(chosen) + k))]);
  /** Its passages as they follow each other in what was read. */
  const placesOf = x => {
    const nth = p => e.books.findIndex(b => b.id === p.workId);
    return [...(x?.evidence || [])].sort((p, q) => nth(p) - nth(q) || p.chapter - q.chapter || p.ref.localeCompare(q.ref, 'en', { numeric: true }) || p.start - q.start);
  };
  const openAt = k => {
    follows = false;
    passage = k;
    stay();
    draw();
    spoken.textContent = whichPassage();
  };
  const turn = k => {
    const n = chosen?.evidence.length || 0;
    if (n > 1) openAt((passage + k + n) % n);
  };
  const whichPassage = () => `Passage ${passage + 1} of ${chosen.evidence.length}, ${placesOf(chosen)[passage].title}`;
  /** Whether the open place is one where a note can stand: in the margin of a book. */
  const stays = () => !isDraft(placesOf(chosen)[passage]?.workId);
  const decide = state => {
    if (!chosen?.state || chosen.state === state || !stays() || (state === 'taken' && !chosen.supported)) return;
    ask('PUT', `/api/errands/${id}/claims/${chosen.id}`, { state, passage: chosen.evidence.indexOf(placesOf(chosen)[passage]) }).then(r => (take(r), (spoken.textContent = DONE[state]), takenAgain()), sorry);
  };
  onKey(['['], () => step(-1));
  onKey([']'], () => step(1));
  onKey(['ArrowLeft'], () => turn(-1));
  onKey(['ArrowRight'], () => turn(1));
  onKey(['k', 'K'], () => decide('taken'));
  onKey(['x', 'X'], () => decide('left'));

  const claim = x => {
    const isOn = x === chosen,
      n = x.evidence.length;
    return h(
      'article',
      { class: 'ec' + (isOn ? ' on' : '') + (n ? '' : ' bare'), 'data-id': x.id, 'data-state': x.state || 'open' },
      h(
        'button',
        { type: 'button', class: 'ec-say ' + (isOn ? 'mk-agent' + (n ? '' : ' mk-inferred') : 'voice'), 'data-agent': e.agent, 'aria-pressed': String(isOn), 'aria-describedby': n ? 'on-' + x.id : null, onclick: () => choose(x, { scroll: false }) },
        h('span', null, x.text),
      ),
      n ? h('span', { id: 'on-' + x.id, hidden: true }, `Rests on ${restsOn(x.evidence)}. ${isOn ? whichPassage() + '.' : ''}`) : null,
      isOn && x.state && (stays() || x.state !== 'open')
        ? h(
            'div',
            { class: 'ec-acts' },
            x.state === 'open'
              ? [n ? b('Take', () => decide('taken'), 'main') : null, b('Leave', () => decide('left'))]
              : [h('span', { class: 'th-verdict' }, x.state === 'taken' ? 'Taken' : 'Left'), b('Undo', () => decide('open'))],
          )
        : null,
    );
  };
  /** What it did not read, why, and what reading it would cost. */
  function rest() {
    if (busy(e)) return null;
    const open = e.unread.filter(u => ['ceiling', 'stopped', 'failed'].includes(u.why)),
      never = e.unread.filter(u => !open.includes(u)),
      calls = e.calls.leftToMake;
    const rest_ = e.answer && !more ? others().length : 0,
      out = e.answer?.findingsLeftOut;
    if (!open.length && !never.length && !rest_ && !out && e.state === 'done') return null;
    return h(
      'div',
      { class: 'eo-rest' },
      rest_
        ? h('div', { class: 'eo-on' }, b(`What else it noted, ${rest_}`, () => ((more = true), take(e), choose(items.find(x => /^f/.test(x.id))))))
        : null,
      out ? h('p', null, `The answer holds ${e.findings.length - out} of its ${e.findings.length} notes.`) : null,
      e.problem ? h('p', null, e.problem) : null,
      open.length ? h('p', null, 'Not read: ', few(open.map(stretch), 4)) : null,
      never.length ? h('p', null, 'Not sent, or gone: ', few(never.map(stretch), 4)) : null,
      calls
        ? h(
            'div',
            { class: 'eo-on' },
            b(e.state === 'done' ? 'Read the rest' : 'Go on', () => ask('POST', `/api/errands/${id}/go-on`, { ceiling: Math.min(1000, Math.max(e.calls.ceiling, e.calls.made + calls)) }).then(r => ((follows = true), (left.scrollTop = 0), take(r), loadErrands()), sorry), 'main'),
            h('span', null, `${count(calls, 'more call')} to ${agentName(e.agent)}`),
          )
        : null,
    );
  }
  let drawnLeaf = '', headed = '', lookedAt = '';
  function drawHead() {
    if (headed !== (headed = e.question + wholeQuestion)) {
      const read = head.querySelector('.du-q')?.scrollTop || 0, held = head.contains(document.activeElement) && document.activeElement.classList.contains('du-more');
      head.replaceChildren(...[
        h('h1', { class: 'du-q eo-q mk-you' + (e.question.length > 90 ? ' long' : '') + (wholeQuestion ? ' all' : ''), tabindex: wholeQuestion ? 0 : null }, questionWords(e.question, e.skills)),
        b('Whole question', () => { wholeQuestion = !wholeQuestion; drawHead(); settle(); }, 'du-more', { 'aria-pressed': String(wholeQuestion), hidden: true }),
        e.about ? aboutWords(e.about) : null,
      ].filter(Boolean));
      if (wholeQuestion) head.querySelector('.du-q').scrollTop = read;
      fold();
      if (held) head.querySelector('.du-more').focus({ preventScroll: true });
    }
    by.replaceChildren(...[name(e.agent), h('span', { role: 'status' }, e.state === 'done' ? day(e.endedAt) : whereItIs(e)), busy(e) && !e.elsewhere ? b('Stop', () => ask('POST', `/api/errands/${id}/stop`).then(r => (take(r), loadErrands()), sorry)) : null].filter(Boolean));
  }
  /** Whether there is more of the question than is shown. */
  function fold() {
    const q = head.querySelector('.du-q');
    if (q) head.querySelector('.du-more').hidden = !wholeQuestion && q.scrollHeight - q.clientHeight < parseFloat(getComputedStyle(q).fontSize) / 2;
  }
  function draw() {
    const mine = left.querySelector('.ec.on'),
      top = inSight(left),
      stood = !follows && mine?.dataset.id === chosen?.id && (!top.top || top.seen.some(x => x[0] === chosen.id)) ? mine.getBoundingClientRect().top : null,
      held = [by, left].some(x => x.contains(document.activeElement)) && document.activeElement.textContent,
      onPlace = where.contains(document.activeElement),
      deciding = !!document.activeElement?.closest('.ec-acts');
    const places = placesOf(chosen);
    spread.dataset.agent = e.agent;
    spread.dataset.status = { taken: 'kept', left: 'dismissed' }[chosen?.state] || 'new';
    drawHead();
    where.replaceChildren(...contents(e, { places, at: passage, open: openAt }));
    if (onPlace) where.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
    if (places.length && lookedAt !== (lookedAt = chosen.id + '/' + passage)) where.querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest' });
    left.replaceChildren(
      ...[
        verdict() ? h('p', { class: 'eo-nothing voice', 'data-agent': e.agent }, verdict().text) : null,
        e.state === 'done' && !e.answer?.claims.length ? h('p', { class: 'eo-nothing' }, e.unread.length ? 'What it read does not answer this.' : e.books.length > 1 ? 'These books do not answer this.' : isDraft(e.books[0]?.id) ? 'Your draft does not answer this.' : 'This book does not answer this.') : null,
        ...items.map(claim),
        rest(),
      ].filter(Boolean),
    );
    putBack(left, top);
    if (stood != null && busy(e)) left.scrollTop += (left.querySelector('.ec.on')?.getBoundingClientRect().top ?? stood) - stood;
    // A button that has done its work is gone: the keyboard goes on from what stands in its place.
    if (held)
      ([...by.querySelectorAll('button'), ...left.querySelectorAll('button')].find(x => x.textContent === held) || (deciding ? left.querySelector('.ec.on .ec-acts button') : busy(e) ? by.querySelector('button') : null) || left.querySelector('.ec.on .ec-say') || left.querySelector('.eo-rest .main'))?.focus({ preventScroll: true });
    const node = places[passage],
      key = node ? [node.ref, node.start, node.end, passage, chosen.evidence.length].join('/') : 'none';
    if (key !== drawnLeaf || !book) {
      drawnLeaf = key;
      showLeaf(node);
    }
    foot.replaceChildren(
      h('a', { class: 'mbt', href: '#errands' }, 'Reading reports'),
      e.answer && items.length > 1
        ? h('div', { class: 'fd-step' }, b('←', () => step(-1), '', { 'aria-label': 'Previous claim' }), h('span', null, `${items.indexOf(chosen) + 1} of ${items.length}`), b('→', () => step(1), '', { 'aria-label': 'Next claim' }))
        : h('span'),
      busy(e) ? h('span') : b('Remove', remove, 'eo-away'),
    );
    settle();
  }
  function showLeaf(node) {
    const n = chosen?.evidence.length || 0,
      lay = () => midLeaf(node);
    const its = node || busy(e) ? [] : e.books.map(x => A.get(x.id)).filter(Boolean);
    book = node ? lay() : its.length ? closed({ side: 'l', label: 'What it read', things: its.map(x => (isDraft(x.id) ? { id: x.id, name: x.title } : spine(x))), href: x => (isDraft(x) ? hrefFor(x) : '#reader/' + x) }) : h('article', { class: 'leaf l mid blank' });
    // The passages of a claim belong to the book: they are turned at the foot of its page.
    nth.textContent = `${passage + 1} of ${n}`;
    right.classList.toggle('many', n > 1);
    const held = turner.contains(document.activeElement) ? document.activeElement : null;
    right.replaceChildren(book, ...(n > 1 ? [turner] : []));
    held?.focus({ preventScroll: true });
    if (node) readFor([node]).then(came => {
      if (!came || !page.isConnected || drawnLeaf !== [node.ref, node.start, node.end, passage, n].join('/')) return;
      const read = lay();
      book.replaceWith(read);
      book = read;
      settle();
    }, () => {});
  }
  const remove = () =>
    api('DELETE', '/api/errands/' + id).then(() => {
      go('#errands');
      loadErrands();
      sayUndo('Removed.', () => api('POST', '/api/errands/restore', { id }).then(loadErrands));
    }, sorry);
  function settle() {
    if (!spread.isConnected || !book) return;
    fold();
    if (book.view) settleLeaf(book);
    else book.settle?.();
    tie();
  }
  /** One thread runs from the claim to its words, and one to them from their place in the whole, each for as long as it is in sight. */
  function tie() {
    canvas.replaceChildren();
    canvas.setAttribute('height', 0); // its old height would hold the page open
    if (!book?.words || !chosen?.evidence.length) return;
    const lines = [...book.words.getClientRects()].filter(x => x.bottom < book.view.getBoundingClientRect().bottom + 2);
    if (!lines.length) return;
    canvas.setAttribute('width', spread.getBoundingClientRect().width);
    canvas.setAttribute('height', spread.scrollHeight);
    const leaf_ = book.getBoundingClientRect(), wide = lines.reduce((x, y) => (y.right > x.right ? y : x));
    for (const [el, room, side] of [[left.querySelector('.ec.on .ec-say'), left, 'l'], [where.querySelector('[aria-pressed=true] .wh-words'), where, 'r']]) {
      const s = el?.getBoundingClientRect(), l = room.getBoundingClientRect();
      if (!s?.width || s.bottom < l.top + 12 || s.top > l.bottom - 12 || l.top >= leaf_.bottom - 2) continue;
      const line = side === 'l' ? lines[0] : wide, y = line.top + line.height / 2;
      if (side === 'l') thread(canvas, line.left - 9, y, ...endOf(el, y, l.top, l.bottom), side);
      else thread(canvas, line.right + 9, y, s.left - 6, s.top + Math.min(s.height, parseFloat(getComputedStyle(el).lineHeight)) / 2, side, null, Math.max(line.right + 9, leaf_.right - 24)); // there it ends at their first line
    }
  }
  leave.push(on('errands:changed', fetchIt));
  fetchIt();
}

// ---------- a new one ----------
function compose(page) {
  const drafts = A.manuscripts.filter(m => (m.chapters || []).length),
    books = A.works.filter(w => (w.anchorTexts || []).length),
    sets = shelves(),
    all = [...drafts, ...books];
  if (!all.length) {
    page.append(nothing('Reading reports', h('a', { class: 'primary', href: '#library' }, 'Add a book')));
    return;
  }
  carried.works = carried.works.filter(id => all.some(w => w.id === id));
  let plan = null;
  const canvas = threads();
  const things = [
    ...drafts.map(m => ({ id: m.id, name: m.title })),
    ...sets.map(s => ({ id: s.id, name: s.name })),
    ...books.map(spine),
  ];
  const ids = id => (id.startsWith('shelf:') ? sets.find(s => s.id === id).ids.filter(x => books.some(w => w.id === x)) : [id]);
  const isOn = id => ids(id).length > 0 && ids(id).every(x => carried.works.includes(x));
  const stack = pile({
    side: 'l',
    label: 'What to read',
    things,
    many: isOn,
    choose(id) {
      const its = ids(id);
      carried.works = isOn(id) ? carried.works.filter(x => !its.includes(x)) : [...new Set([...carried.works, ...its])];
      line.look();
      canvas.replaceChildren();
      Promise.allSettled([...stack.children].flatMap(x => x.getAnimations()).map(x => x.finished)).then(tie);
    },
  });
  stack.addEventListener('scroll', () => tie());
  const q = h('textarea', { class: 'en-q mk-you', rows: 1, maxlength: 2000, placeholder: 'Your question', 'aria-label': 'Your question' });
  q.value = carried.question;
  const grow = () => {
    q.classList.toggle('long', q.value.length > 110);
    q.style.height = 'auto';
    q.style.height = q.scrollHeight + 1 + 'px'; // and the line under it
  };
  q.addEventListener('scroll', () => q.classList.toggle('cut', q.scrollTop > 4));
  q.addEventListener('input', () => {
    carried.question = q.value;
    grow();
    ready();
    tie();
  });
  const send = b('Send off', off, 'main big'),
    line = terms({ ask: () => ({ agent: carried.agent, works: carried.works, anchor: carried.anchor }), ready: p => ((plan = p), ready(), tie()) });
  const ready = () => {
    send.disabled = !plan || !q.value.trim() || !here?.length;
  };
  const who = h('span');
  let here = null; // who is on this computer, once that is known
  const drawWho = () => {
    who.closest('.en')?.setAttribute('data-agent', carried.agent || '');
    if (!here) return who.replaceChildren();
    if (!here.length) return who.replaceChildren(toAgentsSettings());
    if (here.length === 1) return who.replaceChildren();
    who.replaceChildren(
      b(
        [agentName(carried.agent), ' ', arrow()],
        e => openMenu(e.currentTarget, here.map(a => ({ label: agentName(a), on: a === carried.agent, act: () => ((carried.agent = a), store.set('lastAgent', a), drawWho(), line.look(), who.firstChild.focus()) })), { label: 'Who reads' }),
        '',
        { 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      ),
    );
  };
  /** Only those who are here are offered; first the one you asked last. */
  async function whoCan() {
    const now = (await whoIs()) || AGENTS, was = carried.agent;
    if (here && String(now) === String(here)) return;
    here = now;
    if (!here.includes(was)) carried.agent = [store.get('lastAgent', 'claude'), here[0]].find(a => here.includes(a)) || null;
    drawWho();
    ready();
    if (carried.agent !== was) line.look();
  }
  async function off() {
    if (send.disabled) return;
    send.disabled = true;
    try {
      const errand = await sendOff({ ...plan, question: q.value.trim() });
      Object.assign(carried, { question: '', works: [], anchor: null });
      go('#errands/' + errand.id, { replace: true });
    } catch (e) {
      sorry(e);
      ready();
    }
  }
  const about = h('p', { class: 'en-about' });
  if (carried.anchor) about.append(aboutWords(carried.anchor), b('×', () => ((carried.anchor = null), about.replaceChildren(), line.look(), q.focus(), tie()), '', { 'aria-label': 'Without these words' }));
  const spread = h('section', { class: 'join choosing en', 'data-agent': carried.agent || '' }, h('h1', { class: 'sr-only' }, 'New report'), stack, h('div', { class: 'en-ask' }, q, about, line, h('div', { class: 'en-acts' }, send, who)), canvas);
  offerSkills(q, () => {
    const drafts = carried.works.filter(isDraft);
    return drafts.length === 1 ? drafts[0] : carried.anchor?.ref || carried.anchor?.textId;
  }, tie, q);
  page.append(spread);
  function tie() {
    canvas.replaceChildren();
    const box = spread.getBoundingClientRect(),
      s = stack.getBoundingClientRect(),
      to = q.getBoundingClientRect();
    if (to.top > s.bottom) return; // a narrow window: one lies under the other
    canvas.setAttribute('width', box.width);
    canvas.setAttribute('height', box.height);
    for (const el of stack.chosen()) {
      const r = el.getBoundingClientRect(),
        y = r.top + r.height / 2;
      if (y > s.top && y < s.bottom) thread(canvas, r.right + 9, y, to.left - 10, to.top + Math.min(to.height / 2, 26), 'l');
    }
  }
  const settle = () => {
    grow();
    stack.settle();
    tie();
  };
  keepSettled(spread, settle);
  stack.show();
  ready();
  line.look();
  whoCan();
  const back = comingBack(() => (spread.isConnected ? whoCan() : back()));
  if (!q.value) q.focus({ preventScroll: true });
}
