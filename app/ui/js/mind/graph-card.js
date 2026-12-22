/* What the app writes around a graph: Find, at its foot, and the card of the thing or the link you chose.
   The drawing itself is a page of its own; ui/graphs/hosted.js says what they tell each other. */
import { A, isChapter, provLabel } from '../archive.js';
import { h } from '../dom.js';
import { go, hrefFor, openTarget } from '../router.js';
import { join } from './join.js';

const THING = {
  work: 'book',
  author: 'author',
  passage: 'passage',
  note: 'note',
  memory: 'memory',
  scene: 'chapter',
  character: 'character',
  motif: 'motif',
  hypothesis: 'hypothesis',
  discovery: 'discovery',
};
const TIE = {
  annotates: 'note',
  wrote: 'author',
  contains: 'in',
  echoes: 'echoes',
  cites: 'cites',
  recalls: 'recalls',
  drafts: 'drafts',
  inferred: 'inferred',
  bridges: 'bridges',
};
const AGENTS = ['claude', 'codex', 'antigravity'];

/** Where a thing in the graph opens, if there is anything behind its name. */
export function addressOf(id) {
  const type = id && A.typeOf(id);
  if (isChapter(id) || ['block', 'footnote'].includes(type)) return hrefFor(id); // its words may not be here yet
  if (!type || !A.get(id)) return null;
  return ['work', 'character'].includes(type) ? openTarget(id) : hrefFor(id);
}
const cloth = id => {
  for (let x = A.get(id), hops = 0; x && hops < 4; hops++) {
    if (x.spineColor) return x.spineColor;
    x = A.get(x.workId || x.textId || x.manuscriptId);
  }
  return null;
};
/* A chapter goes by "Its book · Its name": the book is said small, above. */
const split = n => {
  const at = n.title.indexOf(' · ');
  return at > 0 && A.typeOf(n.id) !== 'work' ? [n.title.slice(0, at), n.title.slice(at + 3)] : [null, n.title];
};
const kindOf = n =>
  [isChapter(n.id) ? 'chapter' : THING[n.kind] || n.kind, n.by === 'book' ? null : provLabel(n.by), n.year]
    .filter(Boolean)
    .join(' · ');
const above = n => (split(n)[0] ? [split(n)[0], n.year].filter(Boolean).join(' · ') : kindOf(n));
const said = (why, by) => h('p', { class: AGENTS.includes(by) ? 'voice' : null, 'data-agent': AGENTS.includes(by) ? by : null }, why);

/** stage: where to stand. tell(message): speaks to the drawing. */
export function graphCard(stage, tell) {
  const card = h('aside', { class: 'gc even', hidden: true, 'aria-live': 'polite' });
  stage.append(card);
  let over = null,
    from = null; // the thing you came to a link from: it stands on top
  const show = (...parts) => {
    if (over) over.remove();
    over = null;
    card.replaceChildren(...parts.filter(Boolean));
    card.hidden = false;
    card.scrollTop = 0;
  };
  const open = id => {
    const hash = addressOf(id);
    return hash && h('button', { type: 'button', class: 'mbt main', onclick: () => go(hash) }, 'Open');
  };
  const end = n =>
    h(
      'button',
      { type: 'button', class: 'gc-end', style: { '--cloth': cloth(n.id) || 'transparent' }, onclick: () => tell({ op: 'go', id: n.id }) },
      h('span', { class: 'gc-kind' }, above(n)),
      h('span', { class: 'gc-name' }, split(n)[1]),
    );

  /* What it is tied to: other books first, then what stands inside it, in its own order. The word for
     a tie is said once, as in an index. A thing it holds or lies in is simply gone to; any other tie is shown whole. */
  function tiesOf(n) {
    const inside = t => t.kind === 'contains';
    const at = new Map(n.ties.map(t => [t, addressOf(t.to.id) || '']));
    const ties = [
      ...n.ties.filter(t => !inside(t)).sort((a, b) => Object.keys(TIE).indexOf(a.kind) - Object.keys(TIE).indexOf(b.kind)),
      ...n.ties.filter(inside).sort((a, b) => at.get(a).localeCompare(at.get(b), 'en', { numeric: true })),
    ];
    const book = (split(n)[0] || n.title) + ' · ';
    const short = title => (title.startsWith(book) ? title.slice(book.length) : title);
    const word = t => (!inside(t) ? TIE[t.kind] || t.kind : n.kind === 'work' || n.kind === 'author' ? 'holds' : 'in');
    let last = '';
    const row = t => {
      const w = word(t),
        first = w !== last;
      last = w;
      return h(
        'li',
        { class: first ? 'first' : null },
        h(
          'button',
          { type: 'button', onclick: () => tell(inside(t) ? { op: 'go', id: t.to.id } : { op: 'link', id: t.id }) },
          h('span', { class: 'gc-tie' + (first ? '' : ' same') }, w),
          h('span', { class: 'gc-to' }, short(t.to.title)),
        ),
      );
    };
    return h(
      'ul',
      { class: 'gc-ties' },
      ties.map(row),
      n.tied > ties.length ? h('li', { class: 'gc-kind' }, `and ${n.tied - ties.length} more`) : null,
    );
  }

  return {
    isOpen: () => !card.hidden,
    close() {
      if (over) over.remove();
      over = null;
      const was = !card.hidden;
      card.hidden = true;
      return was;
    },
    node(n) {
      from = n.id;
      show(h('header', { class: 'gc-head' }, h('span', { class: 'gc-kind' }, above(n)), h('h2', null, split(n)[1]), open(n.id)), tiesOf(n));
      card.style.setProperty('--cloth', cloth(n.id) || 'transparent');
    },
    /** A link: both ends, and why. One that is a discovery is shown as Discoveries shows it. */
    link(l) {
      const found = l.discovery && (A.discoveries || []).find(d => d.id === l.discovery);
      card.style.setProperty('--cloth', 'transparent');
      const [top, foot] = l.target.id === from ? [l.target, l.source] : [l.source, l.target];
      show(
        end(top),
        h(
          'div',
          { class: 'gc-why', 'data-tie': l.kind, 'data-agent': AGENTS.includes(l.by) ? l.by : null },
          said(l.why || TIE[l.kind] || l.kind, l.by),
        ),
        end(foot),
      );
      if (!found) return;
      over = join(found, {
        below: [h('div', { class: 'th-acts' }, h('a', { class: 'mbt main', href: '#discovery/' + found.id }, 'Open'))],
      });
      over.classList.add('gc-over');
      card.hidden = true;
      stage.append(over);
      over.settle();
    },
  };
}

/** Find: opens at the foot of the graph. What you type lights up in the drawing and is listed above. */
export function graphFind(foot, tell) {
  let q = '',
    rows = [];
  const list = h('ul', { class: 'gfoot-hits', hidden: true });
  const box = h('input', {
    type: 'search',
    class: 'gfoot-find',
    placeholder: 'Find',
    'aria-label': 'Find in the graph',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const ask = () => tell({ op: 'find', text: q });
  box.addEventListener('input', () => {
    q = box.value.trim();
    ask();
    if (!q) list.hidden = true;
  });
  const choose = n => {
    list.hidden = true;
    q = box.value = '';
    ask();
    tell({ op: 'go', id: n.id });
    box.blur();
  };
  const move = (e, from) => {
    const all = [...list.querySelectorAll('button')],
      step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !all.length) return;
    e.preventDefault();
    // The list stands above the box: up goes into it.
    const next = all[from < 0 ? (step < 0 ? all.length - 1 : 0) : from + step];
    (next || box).focus();
  };
  box.addEventListener('keydown', e => {
    move(e, -1);
    if (e.key === 'Enter' && rows[0]) {
      e.preventDefault();
      choose(rows[0]);
    }
  });
  list.addEventListener('keydown', e => move(e, [...list.querySelectorAll('button')].indexOf(document.activeElement)));
  foot.prepend(h('div', { class: 'gfoot-finding' }, list, box));
  return {
    focus: () => box.focus(),
    found(m) {
      if (m.text !== q || !q) return;
      rows = m.nodes;
      const shown = rows.slice(0, 9);
      list.replaceChildren(
        ...(shown.length
          ? shown.map(n =>
              h(
                'li',
                null,
                h(
                  'button',
                  { type: 'button', onclick: () => choose(n) },
                  h('span', { class: 'gc-to' }, n.title),
                  h('span', { class: 'gc-kind' }, kindOf(n)),
                ),
              ),
            )
          : [h('li', { class: 'gc-kind' }, 'Nothing by that name')]),
      );
      list.hidden = false;
    },
    /** Puts the drawing back as it was. True if there was anything to put back. */
    close() {
      const was = !!q || !list.hidden || document.activeElement === box;
      list.hidden = true;
      box.value = '';
      if (q) {
        q = '';
        ask();
      }
      box.blur();
      return was;
    },
  };
}
