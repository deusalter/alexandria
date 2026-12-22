/* A conversation opened out over the page: beside what it is about, or, when two agents answered the same question,
   their answers facing each other with what divides them between. */
import { agentName } from '../archive.js';
import { h } from '../dom.js';
import { exchanges, paragraphs } from './dialogue.js';
import { leaf, readFor, settleLeaf } from './join.js';

const settled = o =>
  exchanges(o.turns)
    .at(-1)
    .answers.filter(t => t.status === 'done');
/** Two answers to the last question are there to be compared, and no other is coming or has failed. */
export const twoOf = o => o.turns.length > 0 && settled(o).length > 1 && settled(o).length === exchanges(o.turns).at(-1).answers.length;

const back = o =>
  h('button', { type: 'button', class: 'dl-close', 'aria-label': 'Back to the page', title: 'Back (Esc)', onclick: () => o.back() }, '×');

export function beside(o) {
  const node = { ref: o.about.blockId, quote: o.about.quote };
  const spread = h('div', { class: 'dl-spread' }, h('div', { class: 'dl-talk' }, o.view.el));
  const el = h('section', { class: 'page mind dl-out' }, back(o), spread);
  let page = null;
  const settle = () => page && page.isConnected && settleLeaf(page, 0.32);
  readFor([node]).then(() => {
    page = leaf(node, 'r');
    spread.append(page);
    settle();
    document.fonts.ready.then(settle);
  });
  addEventListener('resize', settle);
  const { remove } = el;
  return Object.assign(el, {
    two: false,
    draw() {},
    remove() {
      removeEventListener('resize', settle);
      remove.call(el);
    },
  });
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
  return Object.assign(el, {
    two: true,
    draw() {
      const answers = settled(o).slice(-2);
      if (answers.length < 2) return;
      asked.textContent = exchanges(o.turns).at(-1).asked.text;
      crux.hidden = !o.crux;
      crux.textContent = o.crux ? o.crux.text : '';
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
