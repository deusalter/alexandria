/* Notes: your own words. Your folders beside them (mind/folders.js), your notes (mind/note.js), and your days (mind/daybook.js).
     #human-memory                 your last note at its place, or your newest notes beside your folders
     #human-memory/daybook         your days, newest first
     #human-memory/h-…             your days, at that entry
     #human-memory/notes           what you wrote beside your books
     #human-memory/notes/w-…       what you wrote in that book
     #human-memory/marks           every place you marked in your books, the newest first
     #human-memory/marks/w-…       those in that book. ?find=… looks for these words among them, or with nothing for none
     #human-memory/words           the words you looked up in your books (mind/words.js)
     #human-memory/f/<folder>      a folder
     #human-memory/n/<path>        a note (mind/note.js)
     #human-memory/new/<folder>    a new one in that folder
     #human-memory/templates       your templates, and templates/<kind>/<name>.md one of them (mind/template-page.js)
     #human-memory/trash           what you threw away
     #human-memory/movein          moving in from Obsidian (mind/movein.js) */
import { dec } from '../address.js';
import { h, looks } from '../dom.js';
import { hand } from '../hand.js';
import { daybook } from '../mind/daybook.js';
import { clearFind, column, contents, hasDaybookEntries, isMoving, knownHasNotes, lastOpenedNote, lookFor, newNote, nowOpen, openDefault, parent, setOpen, trash } from '../mind/folders.js';
import { note } from '../mind/note.js';
import { attachPair } from '../mind/pair.js';
import { placeName } from '../router.js';
import { state } from '../state.js';
import { decorate } from '../themes.js';
import { adoptNotesCol, isLeft, releaseNotesCol } from '../rail.js';

let moving = null; // mind/movein.js, once it is fetched

export function mount(main, r, ctx) {
  const [kind, ...rest] = (r.arg || '').split('/'),
    path = dec(rest.join('/'));
  const col = h('nav', { class: 'nt-col', 'aria-label': 'Folders' }),
    own = kind === 'n' || (kind === 'templates' && rest.length > 0), // a page with a name of its own
    leaf = h('article', { class: 'nt-leaf', ...(own && { tabindex: '-1', 'aria-label': placeName(r) }) }),
    side = h('aside', { class: 'nt-side', 'aria-label': kind === 'n' ? 'Related' : 'Days' }),
    page = h('div', { class: 'page mind nts even' }, col, leaf, side);
  main.append(page);
  // Pages you only go to now and then are fetched when you do, so opening the app stays light.
  const fetched = (module, run) => module.then(m => page.isConnected && run(m));
  if (kind === 'movein') {
    const draw = m => (moving = m).moveIn({ page, app: ctx });
    // Drawn again it is there at once: a key you press right after a choice is not lost.
    if (moving) draw(moving);
    else fetched(import('../mind/movein.js'), draw);
    return {
      closeOne: () => moving?.closeOne?.() || false,
      destroy() {
        if (state.route?.surface !== 'human-memory' || state.route?.arg !== 'movein') moving?.leave?.();
      },
    };
  }
  const folder = kind === 'f' || kind === 'new' ? path : kind === 'n' ? parent(path) : '';
  const calledName = kind === 'new' ? (r.query.get('name') || '') : '';
  const P = setOpen({ page, col, leaf, side, folder, path: kind === 'n' ? path : null, ...(calledName ? { called: calledName } : {}), stop: [] });
  if (r.query.has('find')) { if (!r.restored) lookFor(r.query.get('find')); r.query.delete('find'); } // once: what you type after that stays
  if (r.restored && typeof r.state?.find === 'string' && r.state.find) lookFor(r.state.find, r.state.findScope || null);
  const mountDaybook = () => {
    const asked = hand.layout.lists['human-memory'] || {}, // how an agent put them, when one did
      beside = kind === 'notes' || kind === 'marks',
      entry = !kind || kind === 'daybook' || beside ? null : kind;
    P.days = true;
    page.classList.add('days');
    const dayLink = P.col.querySelector('.nc-day[href$="/daybook"]');
    if (dayLink) {
      dayLink.classList.toggle('on', !beside);
      if (!beside) dayLink.setAttribute('aria-current', 'page');
      else dayLink.removeAttribute('aria-current');
    }
    daybook(P, {
      entry,
      book: (beside && path) || null,
      only: beside ? kind : (!kind || kind === 'daybook' ? asked.list || null : null),
      order: kind === 'marks' ? null : asked.order, // an agent puts your days in order, not your marks
    });
  };
  if (isLeft()) adoptNotesCol(col);
  column(P);
  let pair = null;
  if (kind === 'n' || kind === 'new') {
    pair = attachPair(P, r.query.get('beside'));
    note(P, r.query.get('at'));
  }
  else if (kind === 'trash') trash(P);
  else if (kind === 'templates') fetched(import('../mind/template-page.js'), m => m.templates(P, path, r.query.has('name')));
  else if (kind === 'words') fetched(Promise.all([import('../mind/words.js'), looks('words')]).then(([m]) => m), m => m.words(P, ctx));
  else if (kind === 'f') contents(P);
  else if (!kind && !hand.layout.lists['human-memory']) {
    const frontState = r.state && typeof r.state === 'object' ? { ...r.state, front: true } : { front: true };
    if (!isMoving() && knownHasNotes() === false && !lastOpenedNote() && hasDaybookEntries()) {
      ctx.replace('#human-memory', { state: frontState });
      mountDaybook();
    } else {
      openDefault(P, () => {
        if (!P.page.isConnected) return;
        ctx.replace('#human-memory', { state: frontState });
        mountDaybook();
        decorate(document.getElementById('main'), { surface: 'human-memory', light: state.light });
      }, { front: !!r.state?.front });
    }
  } else {
    mountDaybook();
  }
  ctx.onKey(['n', 'N'], () => newNote(P));
  ctx.onKey(['f', 'F'], () => P.find.focus());
  const turn = by => {
    const href = P.stepNote?.(by);
    if (href) return ctx.go(href, { replace: true });
    const all = [...col.querySelectorAll('.nc-tree .nc-note')],
      to = all[all.findIndex(a => a.classList.contains('on')) + by];
    if (to && P.path) ctx.go(to.getAttribute('href'), { replace: true });
  };
  ctx.onKey([']'], () => turn(1));
  ctx.onKey(['['], () => turn(-1));
  return {
    leaf: own ? leaf : null,
    focus: () => page.querySelector('.cm-content, .md-edit, .sheet') || (own ? leaf : null),
    canWork: () => Boolean(P.work?.hasNovel?.()),
    work: draft => Boolean(P.work?.draft?.(draft)),
    key: e => Boolean(P.key?.(e)),
    closeOne: () => Boolean(P.closeOne?.() || pair?.closeOne?.() || P.closeColumnFind?.()),
    snapshot() {
      const fs = P.findState?.() || null;
      const q = fs ? fs.q : (P.find?.value || '');
      const prev = state.route?.state && typeof state.route.state === 'object' ? state.route.state : null;
      if (!q && !prev?.find && !prev?.findScope) return prev ? { state: prev } : null;
      const next = { ...(prev || {}) };
      if (q) {
        next.find = q;
        if (fs) next.findScope = { all: fs.all, folder: fs.folder, viewFolder: fs.viewFolder, ...(fs.spot ? { spot: fs.spot } : {}) };
        else delete next.findScope;
      } else {
        delete next.find;
        delete next.findScope;
      }
      return { state: Object.keys(next).length ? next : null };
    },
    destroy() {
      for (const f of P.stop) f();
      page.remove();
      releaseNotesCol(col);
      col.remove();
      if (state.route?.surface !== 'human-memory') clearFind();
      if (nowOpen() === P) setOpen(null);
    },
  };
}
