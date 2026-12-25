/* Proposed notes: what agents would write beside a passage of your books, each beside that passage, to take or to leave.
     #proposed           those that wait
     #proposed/<id>      opened at one, also at one you took or left */
import { A, agentName, api } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { loadProposed, nameOf, proposed, takenAgain } from '../errands.js';
import { onKey } from '../keys.js';
import { keepSettled, leaf, readFor, settleLeaf, thread, threads } from '../mind/join.js';
import { announce, toast } from '../pieces.js';
import { replace } from '../router.js';
import { besideABook, chapterOfNote, placeOf } from '../../desk/proposed-place.js';

const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const said = x => x.text || (x.lines || []).map(l => (typeof l === 'string' ? l : l.text)).join('\n');
const key = p => p.id + '/' + p.note; // two computers may have given two notes one number
const bookOf = p => A.get(p.workId) || A.get(A.get(chapterOfNote(p))?.workId);

export function mount(main, r) {
  const page = h('div', { class: 'page mind errands proposed even' });
  main.append(page);
  const seen = new Set(), // shown while you are here: once decided they stay where they were
    gone = new Set(); // their passage is not there any more
  let all = [],
    items = [],
    chosen = null,
    withLeft = false,
    book = null,
    drawnLeaf = '';
  const canvas = threads(),
    left = h('div', { class: 'eo-said', onscroll: () => tie() }),
    right = h('div', { class: 'eo-book' }),
    foot = h('footer', { class: 'fd-foot' }),
    spread = h('section', { class: 'eo' }, left, right, canvas);

  const waits = p => p.status === 'pending';
  const shown = p => seen.has(key(p)) || p.id === r.arg;
  const isLeft = p => p.status === 'dismissed' && !shown(p);
  function take() {
    if (!page.isConnected) return;
    if (proposed.failed && !proposed.list) return page.replaceChildren(h('div', { class: 'mind-empty', 'data-empty': 'true' }, h('p', null, 'The proposed notes could not be read.'), b('Try again', loadProposed, 'main big')));
    all = proposed.list || [];
    for (const p of items) if (waits(p)) seen.add(key(p)); // decided in another window, it stays too, and says so
    items = all.filter(p => waits(p) || shown(p) || (withLeft && isLeft(p)));
    chosen = items.find(p => (chosen ? key(p) === key(chosen) : p.id === r.arg)) || items[0] || null;
    if (!items.length && !all.some(isLeft)) return page.replaceChildren(h('div', { class: 'mind-empty', 'data-empty': 'true' }, h('h1', null, 'Proposed notes'), h('a', { class: 'mbt main big', href: '#discovery' }, 'Discoveries')));
    const first = !spread.isConnected;
    if (first) {
      page.replaceChildren(spread, foot);
      keepSettled(spread, settle);
    }
    draw();
    if (first && r.arg) left.querySelector('.ec.on')?.scrollIntoView({ block: 'center' });
  }

  function choose(p, { scroll = true } = {}) {
    if (!p) return;
    chosen = p;
    replace('#proposed/' + p.id);
    draw();
    const el = left.querySelector('.ec.on');
    el?.querySelector('.ec-say')?.focus({ preventScroll: true });
    if (scroll) el?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const step = k => items.length && choose(items[Math.max(0, Math.min(items.length - 1, items.indexOf(chosen) + k))]);
  const takeable = p => besideABook(p) && !gone.has(key(p));

  let deciding = false;
  async function decide(status) {
    const p = chosen;
    if (!p || deciding || p.status === status || (status === 'accepted' && !takeable(p))) return;
    deciding = true;
    try {
      put(p, (await api('PATCH', '/api/proposals/' + encodeURIComponent(p.id), { status, was: { status: p.status, note: p.note } })).proposal);
      announce({ accepted: 'Taken', dismissed: 'Left' }[status]);
    } catch (e) {
      if (e.data?.gone) gone.add(key(p));
      if (e.data?.proposal) put(p, e.data.proposal); // decided in another window: as it is now
      else if (e.status === 404) loadProposed();
      else toast(e.message || 'That could not be done. Try again.');
    } finally {
      deciding = false;
    }
  }
  function put(p, now) {
    seen.add(key(p));
    proposed.list = proposed.list.map(x => (key(x) === key(p) ? now : x));
    take();
    takenAgain();
  }
  onKey(['['], () => step(-1));
  onKey([']'], () => step(1));
  onKey(['k', 'K'], () => decide('accepted'));
  onKey(['x', 'X'], () => decide('dismissed'));

  const one = p => {
    const isOn = p === chosen,
      work = bookOf(p);
    return h(
      'article',
      { class: 'ec' + (isOn ? ' on' : ''), 'data-id': p.id, 'data-state': { accepted: 'taken', dismissed: 'left' }[p.status] || 'open' },
      h('p', { class: 'pn-by' }, h('span', { class: 'mk-name', 'data-agent': p.agent }, agentName(p.agent)), work ? h('span', null, nameOf(work)) : null),
      h('button', { type: 'button', class: 'ec-say ' + (isOn ? 'mk-agent' : 'voice'), 'data-agent': p.agent, 'aria-pressed': String(isOn), onclick: () => choose(p, { scroll: false }) }, h('span', null, p.note)),
      isOn && gone.has(key(p)) ? h('p', { class: 'ec-none' }, 'The passage is gone') : null,
      isOn
        ? h(
            'div',
            { class: 'ec-acts' },
            waits(p)
              ? [takeable(p) ? b('Take', () => decide('accepted'), 'main') : null, b('Leave', () => decide('dismissed'))]
              : [h('span', { class: 'th-verdict' }, p.status === 'accepted' ? 'Taken' : 'Left'), b('Undo', () => decide('pending'))],
          )
        : null,
    );
  };
  function draw() {
    const top = left.scrollTop,
      held = left.contains(document.activeElement) && document.activeElement.textContent,
      acted = !!document.activeElement?.closest('.ec-acts'),
      rest = withLeft ? 0 : all.filter(isLeft).length;
    if (chosen) spread.dataset.agent = chosen.agent;
    spread.dataset.status = { accepted: 'kept', dismissed: 'dismissed' }[chosen?.status] || 'new';
    left.replaceChildren(
      ...[
        h('h1', { class: 'pn-h' }, 'Proposed notes'),
        ...items.map(one),
        rest ? h('div', { class: 'eo-rest' }, h('div', { class: 'eo-on' }, b(`Left, ${rest}`, () => ((withLeft = true), take(), choose(items.find(isLeft)))))) : null,
      ].filter(Boolean),
    );
    left.scrollTop = top;
    // A button that has done its work is gone: the keyboard goes on from what stands in its place.
    if (held) ([...left.querySelectorAll('button')].find(x => x.textContent === held) || left.querySelector(acted ? '.ec.on .ec-acts button' : '.ec.on .ec-say'))?.focus({ preventScroll: true });
    const now = chosen ? key(chosen) : 'none';
    if (now !== drawnLeaf || !book) {
      drawnLeaf = now;
      showLeaf(chosen);
    }
    foot.replaceChildren(
      h('a', { class: 'mbt', href: '#discovery' }, 'Discoveries'),
      items.length > 1
        ? h('div', { class: 'fd-step' }, b('←', () => step(-1), '', { 'aria-label': 'Previous note' }), h('span', null, `${items.indexOf(chosen) + 1} of ${items.length}`), b('→', () => step(1), '', { 'aria-label': 'Next note' }))
        : h('span'),
      h('span'),
    );
    settle();
  }

  /** What to lift out of the book: the words it quotes, or else the paragraph it stands beside. Words that are gone from
      their place stand alone. */
  function nodeOf(p) {
    const chapter = A.get(chapterOfNote(p)),
      at = placeOf(p, chapter),
      alone = { ref: '', quote: p.quote || '', title: nameOf(bookOf(p) || { id: '' }) };
    if (!besideABook(p)) return { ref: p.target, quote: p.quote || '' };
    if (!at) return alone;
    const beside = chapter.blocks.find(x => x.id === at.place) || (at.place === chapter.id && !at.quote && chapter.blocks.find(x => said(x).trim()));
    return beside ? { ref: beside.id, quote: at.quote || said(beside) } : { ref: at.place, quote: at.quote || (chapter.footnotes || []).find(f => f.id === at.place)?.paragraphs?.join('\n\n') || '' };
  }
  function showLeaf(p) {
    const put = () => {
      const node = p && nodeOf(p);
      const next = node?.quote ? leaf(node, 'r') : h('article', { class: 'leaf r blank' });
      right.replaceChildren(next);
      book = next;
      settle();
    };
    put();
    if (!p) return;
    const here = () => page.isConnected && chosen && key(chosen) === key(p);
    readFor([{ ref: p.target }]).then(came => {
      if (!here()) return;
      const chapter = A.get(chapterOfNote(p));
      // Only what was read can be missed: a chapter that could not be fetched says nothing.
      if (besideABook(p) && (!chapter || chapter.blocks?.length) && !placeOf(p, chapter) && !gone.has(key(p))) (gone.add(key(p)), draw());
      if (came) put();
    }, () => {});
  }
  function settle() {
    if (!spread.isConnected || !book) return;
    if (book.view) settleLeaf(book);
    tie();
  }
  /** The thread runs from the note to its words, for as long as the note is in sight. */
  function tie() {
    canvas.replaceChildren();
    const say = left.querySelector('.ec.on .ec-say'),
      box = spread.getBoundingClientRect();
    if (!book?.words || !say) return;
    canvas.setAttribute('width', box.width);
    canvas.setAttribute('height', box.height);
    const s = say.getBoundingClientRect(),
      l = left.getBoundingClientRect(),
      lines = [...book.words.getClientRects()].filter(x => x.bottom < book.view.getBoundingClientRect().bottom + 2);
    if (!lines.length || s.bottom < l.top + 12 || s.top > l.bottom - 12 || book.getBoundingClientRect().left < s.right) return;
    const at = lines[0],
      y = at.top + at.height / 2;
    thread(canvas, at.left - 9, y, s.right, Math.max(Math.max(s.top, l.top) + 12, Math.min(y, Math.min(s.bottom, l.bottom) - 12)), 'r');
  }

  const leave = [on('proposed', take)];
  // An agent in a window of its own writes without a word to this one.
  const back = () => document.visibilityState === 'visible' && loadProposed();
  addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  if (proposed.list) take();
  loadProposed();
  return {
    destroy() {
      leave.forEach(f => f());
      removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    },
  };
}
