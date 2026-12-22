/* Your memory: your own words, day by day (mind/daybook.js).
     #human-memory                 open at today
     #human-memory/h-…             at that entry
     #human-memory/notes           what you wrote beside your books
     #human-memory/notes/w-…       what you wrote in that book */
import { h } from '../dom.js';
import { hand } from '../hand.js';
import { daybook, toToday } from '../mind/daybook.js';

export function mount(main, r, ctx) {
  const leaf = h('article', { class: 'nt-leaf' }),
    side = h('aside', { class: 'nt-side' });
  main.append(h('div', { class: 'page mind nts days even' }, leaf, side));
  const P = { leaf, side, stop: [] };
  const [kind, book] = (r.arg || '').split('/'),
    asked = hand.layout.lists['human-memory'] || {}; // how an agent put them, when one did
  const only = kind === 'notes' ? 'notes' : asked.list || null;
  daybook(P, { entry: kind === 'notes' ? null : kind, book: book || null, only, order: asked.order });
  ctx.onKey(['n', 'N'], () => toToday(P));
  return {
    destroy() {
      for (const f of P.stop) f();
    },
  };
}
