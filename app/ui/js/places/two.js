/* Two agents on one question.
     #two/<id>      one always stands on the left, the other on the right, and the book lies open between them.
   A point is a claim on its author's side and the other's word on it facing it. Where they disagree comes first. */
import { A, agentName, api } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { onKey } from '../keys.js';
import { keepSettled, leaf, readFor, settleLeaf, thread, threads, wholeOf } from '../mind/join.js';
import { closed, spine } from '../mind/pile.js';
import { toast } from '../pieces.js';
import { replace } from '../router.js';

const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const name = agent => h('span', { class: 'mk-name', 'data-agent': agent }, agentName(agent));
const sorry = e => toast((e && e.message) || 'That could not be done. Try again.');
const STANCE = { disagree: 'Disagrees', 'cannot-say': 'Cannot say', agree: 'Agrees' };
const FIRST = ['disagree', 'cannot-say', undefined, 'agree'];

let leave = [];
export function mount(main, r) {
  const page = h('div', { class: 'page mind duo even' });
  main.append(page);
  leave = [];
  one(page, r.arg, r.query.get('claim'));
  return { destroy: () => leave.forEach(f => f()) };
}

/** What was said in the last round, point by point: where they part first, then what one of them could not say. */
function pointsOf(c) {
  const at = c.turns.findLastIndex(t => t.by === 'you'),
    answers = c.turns.slice(at + 1);
  const all = answers.flatMap(t => (t.claims || []).map(claim => ({ id: t.id + '/' + claim.id, turn: t.id, by: t.by, claim, said: claim.said || null })));
  return { asked: c.turns[at], answers, points: FIRST.flatMap(s => all.filter(p => p.said?.stance === s)) };
}

/** The passages of a point, each with whose it is. Words both rest on are one passage. */
function passagesOf(p) {
  const out = p.claim.evidence.map(node => ({ node, of: [p.by] }));
  for (const node of p.said?.evidence || []) {
    const same = out.find(x => x.node.ref === node.ref && x.node.start < node.end && node.start < x.node.end);
    if (same) same.of.push(p.said.by);
    else out.push({ node, of: [p.said.by] });
  }
  // The words both read come first: there the two look at the same page.
  return out.sort((x, y) => y.of.length - x.of.length);
}

function one(page, id, chosenId) {
  let c = null,
    round = null,
    chosen = null,
    passage = 0,
    book = null;
  const canvas = threads(),
    rows = h('div', { class: 'du-rows', onscroll: () => tie() }),
    middle = h('div', { class: 'du-book' }),
    head = h('header', { class: 'du-head' }),
    foot = h('footer', { class: 'fd-foot' }),
    nth = h('span'),
    turner = h('div', { class: 'fd-step eo-turn' }, b('←', () => turn(-1), '', { 'aria-label': 'Previous passage' }), nth, b('→', () => turn(1), '', { 'aria-label': 'Next passage' })),
    spread = h('section', { class: 'duo-spread' }, head, rows, middle, canvas);

  const fetchIt = () => api('GET', '/api/two/' + encodeURIComponent(id)).then(r => page.isConnected && take(r.conversation), sorry);
  function take(next) {
    c = next;
    round = pointsOf(c);
    const had = chosen && round.points.find(p => p.id === chosen.id);
    chosen = had || round.points.find(p => p.id === chosenId) || round.points[0] || null;
    if (!had) passage = 0;
    if (!spread.isConnected) {
      page.replaceChildren(spread, foot);
      draw();
      keepSettled(spread, settle);
      if (chosenId) rows.querySelector('.du-point.on')?.scrollIntoView({ block: 'center' });
    } else draw();
  }
  function choose(p, { scroll = true } = {}) {
    if (!p) return;
    chosen = p;
    passage = 0;
    replace(`#two/${id}?claim=${p.id}`);
    draw();
    const el = rows.querySelector('.du-point.on');
    el?.querySelector('.du-say')?.focus({ preventScroll: true });
    if (scroll) el?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const step = k => round?.points.length && choose(round.points[Math.max(0, Math.min(round.points.length - 1, round.points.indexOf(chosen) + k))]);
  const turn = k => {
    const n = chosen ? passagesOf(chosen).length : 0;
    if (n < 2) return;
    passage = (passage + k + n) % n;
    draw();
  };
  onKey(['['], () => step(-1));
  onKey([']'], () => step(1));
  onKey(['ArrowLeft'], () => turn(-1));
  onKey(['ArrowRight'], () => turn(1));

  const decide = (p, said, state) => api('PUT', `/api/two/${id}/claims/${p.turn}/${p.claim.id}`, { state, ...(said ? { said: true } : {}) }).then(r => take(r.conversation), sorry);
  const acts = (p, x, said) =>
    !x.evidence.length
      ? h('p', { class: 'ec-none' }, 'No passage')
      : h(
          'div',
          { class: 'ec-acts' },
          x.state === 'taken' || x.state === 'left'
            ? [h('span', { class: 'th-verdict', role: 'status' }, x.state === 'taken' ? 'Taken' : 'Left'), b('Undo', () => decide(p, said, 'open'))]
            : [b('Take', () => decide(p, said, 'taken'), 'main'), b('Leave', () => decide(p, said, 'left'))],
        );
  const word = (p, by, text, bare) =>
    h('button', { type: 'button', class: 'du-say ' + (p === chosen ? 'mk-agent' + (bare ? ' mk-inferred' : '') : 'voice'), 'data-agent': by, 'aria-pressed': String(p === chosen), onclick: () => choose(p, { scroll: false }) }, h('span', null, text));
  const point = p => {
    const isOn = p === chosen,
      other = c.two.find(x => x !== p.by);
    const claim = h('div', { class: 'du-side', 'data-of': p.by }, word(p, p.by, p.claim.text, !p.claim.evidence.length), isOn ? acts(p, p.claim, false) : null);
    const said = h(
      'div',
      { class: 'du-side said', 'data-of': other },
      p.said ? [h('p', { class: 'du-stance' }, STANCE[p.said.stance]), word(p, other, p.said.why, !p.said.evidence.length), isOn ? acts(p, p.said, true) : null] : null,
    );
    return h('article', { class: 'du-point' + (isOn ? ' on' : ''), 'data-id': p.id, 'data-stance': p.said?.stance || 'none' }, p.by === c.two[0] ? [claim, h('span'), said] : [said, h('span'), claim]);
  };

  let drawn = '';
  function draw() {
    const top = rows.scrollTop;
    head.replaceChildren(
      h('h1', { class: 'du-q mk-you' + (round.asked.text.length > 90 ? ' long' : '') }, round.asked.text),
      ...c.two.map(a => h('p', { class: 'du-who' }, name(a))),
    );
    rows.replaceChildren(...round.points.map(point));
    rows.scrollTop = top;
    const all = chosen ? passagesOf(chosen) : [],
      at = all[passage],
      key = at ? [at.node.ref, at.node.start, passage, all.length].join('/') : 'none';
    if (key !== drawn || !book) {
      drawn = key;
      showLeaf(at, all.length);
    }
    foot.replaceChildren(
      b('Whole answers', () => {}),
      h('div', { class: 'fd-step' }, b('←', () => step(-1), '', { 'aria-label': 'Previous point' }), h('span', null, `${round.points.indexOf(chosen) + 1} of ${round.points.length}`), b('→', () => step(1), '', { 'aria-label': 'Next point' })),
      b('Reply to both', () => {}, 'eo-away'),
    );
    settle();
  }
  function showLeaf(at, n) {
    const lay = () => {
      if (at) {
        const next = leaf(at.node, 'l');
        next.classList.add('mid');
        return next;
      }
      // Neither rests on a passage here: the books both had before them lie closed.
      const its = [...new Set((round.asked.passages || []).map(p => wholeOf(p.ref)).filter(w => w?.anchorTexts))];
      return closed({ side: 'l', label: 'What both had before them', things: its.map(spine), href: x => '#reader/' + x });
    };
    book = lay();
    nth.textContent = `${passage + 1} of ${n}`;
    middle.classList.toggle('many', n > 1);
    middle.replaceChildren(book, ...(n > 1 ? [turner] : []));
    if (at) readFor([at.node]).then(came => {
      if (!came || !page.isConnected || !book.isConnected) return;
      const read = lay();
      book.replaceWith(read);
      book = read;
      settle();
    }, () => {});
  }
  function settle() {
    if (!spread.isConnected || !book) return;
    if (book.view) settleLeaf(book);
    tie();
  }
  /** From each agent that rests on these words a thread runs to them, from its own side. */
  function tie() {
    canvas.replaceChildren();
    const at = chosen && passagesOf(chosen)[passage];
    if (!at || !book?.words) return;
    const box = spread.getBoundingClientRect(),
      seen = rows.getBoundingClientRect(),
      foot = book.view.getBoundingClientRect().bottom,
      lines = [...book.words.getClientRects()].filter(x => x.bottom < foot + 2);
    if (!lines.length) return;
    canvas.setAttribute('width', box.width);
    canvas.setAttribute('height', box.height);
    for (const agent of at.of) {
      const s = rows.querySelector(`.du-point.on [data-of="${agent}"] .du-say`)?.getBoundingClientRect();
      if (!s || s.bottom < seen.top + 12 || s.top > seen.bottom - 12) continue;
      const left = agent === c.two[0],
        l = left ? lines[0] : lines.reduce((x, y) => (y.right > x.right ? y : x)),
        y = l.top + l.height / 2,
        to = Math.max(Math.max(s.top, seen.top) + 12, Math.min(y, Math.min(s.bottom, seen.bottom) - 12));
      if (left) thread(canvas, l.left - 9, y, s.right, to, 'l');
      else thread(canvas, l.right + 9, y, s.left, to, 'r');
      canvas.lastChild.dataset.agent = agent;
    }
  }
  leave.push(on('two:changed', x => (!x || x === id) && fetchIt()));
  fetchIt();
}
