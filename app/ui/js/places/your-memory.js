/* Notes: your own words. Your days on a page (mind/daybook.js), your folders beside it (mind/folders.js).
     #human-memory                 your days, open at today
     #human-memory/h-…             your days, at that entry
     #human-memory/notes           what you wrote beside your books
     #human-memory/notes/w-…       what you wrote in that book
     #human-memory/f/<folder>      a folder
     #human-memory/n/<path>        a note (mind/note.js)
     #human-memory/new/<folder>    a new one in that folder
     #human-memory/templates       your templates, and templates/<kind>/<name>.md one of them (mind/template-page.js)
     #human-memory/trash           what you threw away
     #human-memory/movein          moving in from Obsidian (mind/movein.js) */
import { h } from '../dom.js';
import { hand } from '../hand.js';
import { daybook, toToday } from '../mind/daybook.js';
import { column, contents, newNote, nowOpen, parent, setOpen, trash } from '../mind/folders.js';
import { backOut, moveIn } from '../mind/movein.js';
import { note } from '../mind/note.js';
import { templates } from '../mind/template-page.js';

export function mount(main, r, ctx) {
  const [kind, ...rest] = (r.arg || '').split('/'),
    path = rest.map(decodeURIComponent).join('/');
  const col = h('nav', { class: 'nt-col', 'aria-label': 'Folders' }),
    leaf = h('article', { class: 'nt-leaf' }),
    side = h('aside', { class: 'nt-side' }),
    page = h('div', { class: 'page mind nts even' }, col, leaf, side);
  main.append(page);
  if (kind === 'movein') {
    moveIn({ page });
    ctx.onKey(['Escape'], backOut);
    return {};
  }
  const folder = kind === 'f' || kind === 'new' ? path : kind === 'n' ? parent(path) : '';
  const P = setOpen({ page, col, leaf, side, folder, path: kind === 'n' ? path : null, stop: [] });
  column(P);
  if (kind === 'n' || kind === 'new') note(P, r.query.get('at'));
  else if (kind === 'trash') trash(P);
  else if (kind === 'templates') templates(P, path, r.query.has('name'));
  else if (kind === 'f') contents(P);
  else {
    const asked = hand.layout.lists['human-memory'] || {}, // how an agent put them, when one did
      beside = kind === 'notes';
    P.days = true;
    page.classList.add('days');
    daybook(P, {
      entry: beside ? null : kind,
      book: (beside && path) || null,
      only: beside ? 'notes' : (kind ? null : asked.list || null),
      order: asked.order,
    });
  }
  ctx.onKey(['n', 'N'], () => {
    if (P.days) {
      if (hand.layout.lists['human-memory']) hand.userSuperseded('list.arrange', 'human-memory');
      toToday(nowOpen() || P);
    } else newNote(P);
  });
  ctx.onKey(['f', 'F'], () => P.find.focus());
  const turn = by => {
    const all = [...col.querySelectorAll('.nc-list > .nc-note')],
      to = all[all.findIndex(a => a.classList.contains('on')) + by];
    if (to && P.path) ctx.go(to.getAttribute('href'), { replace: true });
  };
  ctx.onKey([']'], () => turn(1));
  ctx.onKey(['['], () => turn(-1));
  return {
    destroy() {
      for (const f of P.stop) f();
      if (nowOpen() === P) setOpen(null);
    },
  };
}
