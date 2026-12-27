/* A conversation opened out over the page: beside what it is about, or, when two agents answered the same question,
   their answers facing each other with what divides them between. */
import { questionWords } from '../project-rules.js';
import { agentName } from '../archive.js';
import { keyed } from '../commands.js';
import { h } from '../dom.js';
import { exchanges, paragraphs } from './dialogue.js';
import { keepSettled, leaf, readFor, settleLeaf, thread, threads } from './join.js';

const settled = o =>
  exchanges(o.turns)
    .at(-1)
    .answers.filter(t => t.status === 'done');
/** Two answers to the last question are there to be compared, and no other is coming or has failed. */
export const twoOf = o => o.turns.length > 0 && settled(o).length > 1 && settled(o).length === exchanges(o.turns).at(-1).answers.length;

const back = o =>
  h('button', { type: 'button', class: 'dl-close', 'aria-label': 'Back to the page', ...keyed('Esc', 'Back'), onclick: () => o.back() }, '×');

export function beside(o) {
  const node = { ref: o.about.blockId, quote: o.about.quote };
  const said = o.view.el,
    talk = h('div', { class: 'dl-talk' }, said),
    canvas = threads(),
    spread = h('div', { class: 'dl-spread' }, talk, canvas),
    el = h('section', { class: 'page mind dl-out' }, back(o), spread);
  const box = x => x.getBoundingClientRect();
  let page = null;
  const under = () => box(page).bottom <= box(talk).top; // in a narrow window the conversation is under the page
  /* The last answer begins level with the words it is about, as far as there is room. It grows downwards, so what is
     already written stays where it is. */
  function place() {
    const answer = said.querySelector('.dl-a:last-of-type');
    if (!page || !answer) return canvas.replaceChildren();
    talk.style.setProperty('--down', '0px');
    if (!under()) {
      const room = box(talk).bottom - parseFloat(getComputedStyle(talk).paddingBottom) - box(said).bottom;
      talk.style.setProperty('--down', Math.max(0, Math.min(box(page.words).top - box(answer).top, room)) + 'px');
    }
    tie();
  }
  /* And it is tied to them, while both can be seen. */
  function tie() {
    canvas.replaceChildren();
    const answer = said.querySelector('.dl-a:last-of-type');
    if (!page || !answer) return;
    const a = box(answer),
      top = Math.max(a.top, box(talk).top) + 12,
      foot = Math.min(a.bottom, box(talk).bottom) - 12;
    if (foot < top) return;
    const all = box(spread),
      seen = box(page.view),
      lines = [...page.words.getClientRects()]
        .filter((l, i) => !i || l.bottom < seen.bottom)
        .map(l => ({ left: l.left, right: l.right, y: l.top + l.height / 2 }));
    if (!lines.length) return;
    spread.dataset.agent = answer.dataset.agent;
    canvas.setAttribute('width', all.width);
    canvas.setAttribute('height', all.height);
    if (under()) {
      const l = lines.reduce((x, l) => (l.right > x.right ? l : x));
      return thread(canvas, l.right + 9, l.y, a.right + 4, (top + foot) / 2, 'r', (box(page).right + all.right) / 2 + 5);
    }
    const y = Math.min(top + 24, (top + foot) / 2),
      l = lines.reduce((x, l) => (Math.abs(l.y - y) < Math.abs(x.y - y) ? l : x));
    thread(canvas, l.left - 9, l.y, a.right + 4, Math.max(top, Math.min(l.y, foot)), 'r');
  }
  /* A long conversation stands at what was asked last. */
  function toLast() {
    const last = [...said.querySelectorAll('.dl-q')].at(-1);
    talk.style.setProperty('--down', '0px');
    if (last) talk.scrollTop += box(last).top - box(talk).top - parseFloat(getComputedStyle(talk).paddingTop);
  }
  talk.addEventListener('scroll', tie);
  readFor([node]).then(() => {
    page = leaf(node, 'r');
    spread.append(page);
    let wide = 0;
    keepSettled(page, () => {
      settleLeaf(page);
      if (wide !== said.clientWidth) toLast(); // now, and when its lines are broken anew
      wide = said.clientWidth;
      place();
    });
    const grows = new ResizeObserver(() => (talk.isConnected && talk.contains(said) ? place() : grows.disconnect()));
    grows.observe(said);
  });
  return Object.assign(el, { two: false, draw: place });
}

export function apart(o) {
  const side = () => h('div', { class: 'dl-side' }),
    left = side(),
    right = side(),
    asked = h('p', { class: 'dl-asked mk-you' }),
    crux = h('p', { class: 'dl-crux' });
  const el = h(
    'section',
    { class: 'page mind dl-out' },
    back(o),
    h('div', { class: 'dl-apart' }, left, h('div', { class: 'dl-between' }, asked, crux, o.view.el), right),
  );
  let drawn = '';
  return Object.assign(el, {
    two: true,
    draw() {
      const answers = settled(o).slice(-2);
      if (answers.length < 2) return;
      const q = exchanges(o.turns).at(-1).asked;
      asked.replaceChildren(...questionWords(q.text, q.skills));
      crux.hidden = !o.crux;
      crux.textContent = o.crux ? o.crux.text : '';
      const now = JSON.stringify(answers.map(t => [t.by, t.text]));
      if (now === drawn) return; // you may be far down in one of them
      drawn = now;
      [left, right].forEach((leafOf, i) =>
        leafOf.replaceChildren(
          h(
            'div',
            { class: 'mk-agent summon answer', 'data-agent': answers[i].by },
            h('div', { class: 'who label' }, h('b', { class: 'mk-name' }, agentName(answers[i].by))),
            h('div', { class: 'ans-body' }, paragraphs(answers[i].text)),
          ),
        ),
      );
    },
  });
}
