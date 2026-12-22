/* Side by side: the passages an agent laid out for you (passages.gather), each on its own leaf, with the words that
   matter at one height so that you can read across. Opening one goes to its book; Back brings you here again. */
import { agentName } from '../archive.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { keepSettled, leaf, readFor, settleLeaf } from '../mind/join.js';
import { chapterFor, passageOf } from '../mind/things.js';
import { state } from '../state.js';

export function mount(main, route, ctx) {
  const laid = hand.layout.laid.gathered;
  if (!laid) {
    // Nothing is laid out: it was stepped back, or this is an old address.
    if (!hand.holding) queueMicrotask(() => ctx.go('#library', { replace: true }));
    return {};
  }
  const { passages, title, by } = laid;
  const row = h('div', { class: 'ga-row', 'data-count': passages.length });
  // The whole table is in the agent's own mark: it is the agent who laid this out. The leaves are the books'.
  const table = h(
    'section',
    { class: 'ga-table mk-agent', 'data-agent': by },
    h('header', { class: 'ga-head' }, h('h1', { class: 'ga-title' }, title), h('p', { class: 'mk-name' }, agentName(by))),
    row,
  );
  const page = h('div', { class: 'page mind gathered' }, table);
  main.append(page);
  state.about = { refs: passages.map(p => p.ref), title }; // Ask is about all of them

  let leaves = [];
  const settle = () =>
    leaves.forEach(l => {
      // On a small leaf many words are set smaller, lines and all, so that every one is there to read.
      const box = l.words.parentElement;
      box.style.fontSize = '';
      for (
        let size = parseFloat(getComputedStyle(box).fontSize), least = size * 0.6;
        l.words.offsetHeight > l.view.clientHeight && size > least;
      )
        box.style.fontSize = `${(size *= 0.94)}px`;
      settleLeaf(l, passages.length > 3 ? 0.36 : 0.4);
    });
  const draw = () => {
    leaves = passages.map(passageOf).map(p => {
      const el = leaf(p, 'r');
      if (p.note) el.append(h('p', { class: 'ga-note mk-you', html: md(p.note) }));
      el.dataset.id = p.ref;
      return el;
    });
    row.replaceChildren(...leaves);
    settle();
  };
  // Stand at once, if only with the words the agent quoted; the pages around them come when their chapters are here.
  draw();
  readFor(passages.map(p => ({ ref: chapterFor(p.ref) || p.ref }))).then(came => came && row.isConnected && draw());
  keepSettled(row, settle);

  const step = by => {
    const heads = leaves.map(l => l.querySelector('a.lf-head')).filter(Boolean),
      at = heads.indexOf(document.activeElement);
    (heads[(at + by + heads.length) % heads.length] || heads[0]).focus();
  };
  ctx.onKey(['ArrowRight', 'j'], () => step(1));
  ctx.onKey(['ArrowLeft', 'k'], () => step(-1));
  return { focus: () => row.querySelector('a.lf-head') };
}
