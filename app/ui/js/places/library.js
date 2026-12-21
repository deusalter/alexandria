/* Library: every book, and your manuscripts. The theme draws the shelf. */
import { A, agentName, api, defaultWork, refresh } from '../archive.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { toast, where } from '../pieces.js';
import { openLabel, openTarget, redraw, replace } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme, slot } from '../themes.js';

const byTitle = (a, b) => String(a.title).localeCompare(String(b.title));
const author = w => w.authorSort || w.author || w.title || '';
const ORDERS = {
  acquired: ['when acquired', (a, b) => String(a.acquired || '').localeCompare(String(b.acquired || '')) || byTitle(a, b)],
  author: ['author', (a, b) => author(a).localeCompare(author(b)) || byTitle(a, b)],
  marked: ['most marked', (a, b) => (b.annotationCount || 0) - (a.annotationCount || 0) || byTitle(a, b)],
};
const isManuscript = w => w.id.startsWith('ms-');
const count = (n, one, many = one + 's') => n.toLocaleString() + ' ' + (n === 1 ? one : many);
const joined = parts => parts.map(x => String(x == null ? '' : x).trim()).filter(Boolean).join(' · ');

// ---------- adding a book ----------
let importing = false;
function setImporting(on) {
  importing = on;
  document.querySelectorAll('.live-import-btn').forEach(b => { b.disabled = on; b.textContent = on ? 'Importing…' : 'Import EPUB'; b.setAttribute('aria-busy', String(on)); });
}
const importButton = (cls = '') => h('button', { type: 'button', class: ('live-import-btn ' + cls).trim(), disabled: importing, 'aria-busy': String(importing), onclick: chooseBook }, importing ? 'Importing…' : 'Import EPUB');

const picker = h('input', { type: 'file', accept: '.epub,application/epub+zip', class: 'live-import-input', tabindex: '-1', 'aria-hidden': 'true', onchange: () => { if (picker.files[0]) importBook(picker.files[0]); picker.value = ''; } });
document.body.append(picker);
/** Asks for a file, then adds it to the shelf. */
export const chooseBook = () => { if (!importing) picker.click(); };
async function importBook(file) {
  if (importing) return;
  setImporting(true);
  try {
    const { work } = await api('POST', '/api/import', await file.arrayBuffer(), {
      raw: true, headers: { 'Content-Type': 'application/epub+zip', 'x-filename': file.name.replace(/[^\x20-\x7e]/g, '_') },
    });
    await refresh();
    store.set('libSel', work.id);
    if (state.route.surface === 'library' && state.route.arg) replace('#library/' + work.id);
    if (['library', 'reader'].includes(state.route.surface)) redraw();
    toast('Imported “' + (work.title || file.name) + '”.');
  } catch (e) { toast(e.message); } finally { setImporting(false); }
}
/** Dropping an EPUB anywhere on the place adds it. */
function takeDrops(page) {
  let depth = 0;
  const over = on => page.classList.toggle('is-drop-target', on);
  const files = fn => e => { if (e.dataTransfer && e.dataTransfer.types.includes('Files')) { e.preventDefault(); fn(e); } };
  page.addEventListener('dragenter', files(() => { depth++; over(true); }));
  page.addEventListener('dragover', files(e => { e.dataTransfer.dropEffect = 'copy'; over(true); }));
  page.addEventListener('dragleave', files(() => { depth = Math.max(0, depth - 1); if (!depth) over(false); }));
  page.addEventListener('drop', files(e => {
    depth = 0; over(false);
    const all = [...e.dataTransfer.files], file = all.find(f => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip') || all[0];
    if (file) importBook(file);
  }));
}

// ---------- plain shelves ----------
/** Rows to choose from, for a theme with no shelf of its own. */
function plainShelf(el, ctx) {
  const list = h('div', { class: 'catalogue' });
  el._update = () => list.replaceChildren(...ctx.works.map(w => h('button', {
    type: 'button', class: 'cat-row' + (w.id === ctx.selected ? ' on' : '') + (ctx.matches && !ctx.matches.has(w.id) ? ' dim' : ''),
    onclick: () => ctx.select(w.id), ondblclick: () => ctx.open(w.id),
  }, w.title || w.id, w.author ? h('span', { class: 'label' }, ' ' + w.author) : null)));
  el._update();
  el.append(list);
}
/** Your manuscripts, while there is no book yet. */
function manuscriptShelf(el, ctx) {
  const list = h('div', { class: 'live-ms-list' });
  el._update = () => list.replaceChildren(...A.manuscripts.map(m => h('button', {
    type: 'button', class: 'live-ms-row' + (m.id === ctx.selected ? ' on' : '') + (ctx.matches && !ctx.matches.has(m.id) ? ' dim' : ''),
    onclick: () => ctx.select(m.id), ondblclick: () => ctx.open(m.id),
  }, h('span', { class: 'live-ms-title' }, m.title || m.id), h('span', { class: 'label' }, joined([m.kind || 'manuscript', m.chapters.length ? count(m.chapters.length, 'chapter') : ''])))));
  el._update();
  el.append(h('div', { class: 'live-ms-shelf' }, h('div', { class: 'label live-ms-head' }, 'Manuscripts'), list,
    h('div', { class: 'live-ms-shelf-foot' }, h('span', { class: 'label' }, 'No books on the shelf yet.'), importButton('live-import-quiet'))));
}

// ---------- the chosen book ----------
function detailOf(w, ctx, ownShelf) {
  const ms = isManuscript(w), words = ms ? w.premise || w.synopsis : w.note;
  const length = typeof w.words === 'number' ? (w.targetWords > 0 ? w.words.toLocaleString() + ' of ' + w.targetWords.toLocaleString() + ' words' : count(w.words, 'word')) : '';
  const by = ms ? joined(['Your manuscript', w.kind]) : joined([w.author, w.translator && 'tr. ' + w.translator]);
  const meta = ms ? joined([length, w.chapters && count(w.chapters.length, 'chapter'), w.status]) : joined([w.yearLabel || w.year || '', w.kind, w.edition]);
  const shelfOfYours = A.manuscripts.length
    ? A.manuscripts.map(m => h('button', { type: 'button', class: 'ms-link' + (m === w ? ' on' : ''), onclick: () => ctx.select(m.id), ondblclick: () => ctx.open(m.id) }, h('span', { class: 'mt' }, m.title || m.id)))
    : [h('a', { class: 'ms-link live-ms-new', href: '#studio' }, '+ New manuscript')];
  return [
    h('div', { class: 'ld-book' }, by ? h('div', { class: 'ld-by label' }, by) : null, h('h2', { class: 'ld-title' }, w.title || w.id), meta ? h('div', { class: 'ld-meta label' }, meta) : null),
    h('div', { class: 'ld-note' }, words ? [h('div', { class: 'label' }, ms ? 'What it is' : 'Your note on the book'), h('p', { class: 'mk-you', html: md(words) })] : null,
      !ms && w.status ? h('div', { class: 'ld-stats label' }, w.status) : null),
    h('div', { class: 'ld-open' }, h('button', { type: 'button', class: 'open-btn', onclick: () => ctx.open(w.id) }, openLabel(w)),
      ownShelf ? null : [h('div', { class: 'label' }, 'Manuscripts'), ...shelfOfYours]),
  ];
}

// ---------- find ----------
/** Books and manuscripts whose title, author, subjects or motifs hold the words. */
function findBooks(q) {
  const motifs = A.motifs.filter(m => m.name.toLowerCase().includes(q)).map(m => m.id);
  const holds = w => [w.title, w.author, ...(w.subjects || [])].join(' ').toLowerCase().includes(q) || (w.motifs || []).some(m => motifs.includes(m));
  return [...A.manuscripts.filter(m => String(m.title).toLowerCase().includes(q)), ...A.works.filter(holds)];
}

export function mount(main, r, app) {
  const { libraryOrder, libraryPull } = hand.layout; // how an agent set the shelf, if one did
  const sort = [libraryOrder, store.get('libSort', null)].find(k => ORDERS[k]) || 'acquired';
  const works = A.works.slice().sort(ORDERS[sort][1]);
  const pull = libraryPull && libraryPull.ids && libraryPull.ids.length ? libraryPull : null;
  const pulled = pull && new Set(pull.ids);
  const own = !!currentTheme().manuscriptsOnShelf;

  const named = A.get(r.arg) && r.arg;
  let selected = named || [store.get('libSel', null), defaultWork(), (works[0] || A.manuscripts[0] || {}).id].find(id => id && A.get(id)) || null;
  if (pulled && !named && !pulled.has(selected)) selected = pull.ids.find(id => A.get(id)) || selected;

  // ----- the top -----
  const find = h('input', { class: 'find', type: 'search', placeholder: 'Find', 'aria-label': 'Find in the library' });
  const results = h('div', { class: 'find-results', hidden: true });
  const page = h('div', { class: 'page library' },
    h('div', { class: 'lib-top' }, where('library'),
      h('div', { class: 'lib-tools' }, h('div', { class: 'find-wrap' }, find, results),
        h('div', { class: 'sorts', role: 'group', 'aria-label': 'Sort' }, Object.keys(ORDERS).map(k => h('button', {
          type: 'button', class: 'sort' + (k === sort ? ' on' : ''), 'aria-pressed': String(k === sort),
          onclick: () => { store.set('libSort', k); hand.userSuperseded('library.order'); redraw({ keepScroll: false }); },
        }, ORDERS[k][0]))),
        importButton())),
    pull ? h('div', { class: 'lib-pull', 'data-agent': pull.by || null },
      h('span', { class: 'lp-name' }, pull.label || pull.ids.length + ' pulled forward'), pull.by ? h('span', { class: 'lp-by' }, 'by ' + agentName(pull.by)) : null,
      h('div', { class: 'lp-act' }, h('button', { type: 'button', onclick: () => hand.stepBack() }, 'Step back'),
        h('button', { type: 'button', onclick: () => { hand.userSuperseded('library.pull'); hand.layout.libraryPull = null; redraw({ keepScroll: false }); } }, 'Clear'))) : null);

  // ----- the shelf and the chosen book -----
  const shelf = h('div', { class: 'shelf' }), detail = h('div', { class: 'lib-detail' });
  const ctx = {
    works, sort, selected, matches: pulled,
    select(id) { if (!A.get(id)) return; ctx.selected = id; store.set('libSel', id); draw(); },
    open(id) { const to = openTarget(id); if (to) app.go(to); },
  };
  const drawDetail = () => { const w = A.get(ctx.selected); detail.hidden = !w; detail.replaceChildren(...(w ? detailOf(w, ctx, own) : [])); };
  const drawShelf = () => { if (shelf._update) shelf._update(ctx); };
  const draw = () => { drawDetail(); drawShelf(); };

  page.append(shelf, detail, h('div', { class: 'live-drop-overlay', 'aria-hidden': 'true' }, h('span', { class: 'live-drop-msg' }, 'Drop EPUB to add to the shelf')));
  main.append(h('div', { class: 'scroller' }, page)); // a theme measures its shelf, so it is on screen before it is drawn
  takeDrops(page);
  drawDetail();
  if (works.length) slot('shelf', shelf, ctx, plainShelf);
  else if (A.manuscripts.length) manuscriptShelf(shelf, ctx);
  else {
    page.classList.add('is-empty');
    shelf.append(h('div', { class: 'live-empty live-lib-empty' }, h('p', { class: 'live-lib-empty-line' }, 'No books on the shelf yet.'),
      h('div', { class: 'live-empty-actions' }, importButton(), h('a', { class: 'live-empty-link', href: '#studio' }, 'Start a manuscript'))));
  }

  // One Tab stop for the shelf, however many spines a theme draws, and one for each button that turns it:
  // arrows choose, Enter opens.
  const PAGERS = '.m-more, .luc-more, .gl-pg-btn, .hb-pg, .p-pg, .sv-edge-turn, .sv-bay-btn';
  shelf.tabIndex = 0;
  shelf.setAttribute('role', 'group');
  shelf.setAttribute('aria-label', 'Shelf: arrows choose a book, Enter opens it');
  const tame = () => shelf.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])').forEach(el => {
    if (!el.closest('.live-lib-empty, .live-ms-shelf-foot') && !el.matches(PAGERS)) el.tabIndex = -1;
  });
  tame();
  const watch = new MutationObserver(tame);
  watch.observe(shelf, { childList: true, subtree: true });

  // ----- find -----
  find.addEventListener('input', () => {
    const q = find.value.trim().toLowerCase();
    results.hidden = !q;
    const hits = q ? findBooks(q) : [];
    ctx.matches = q ? new Set(hits.map(w => w.id)) : pulled;
    const none = text => h('div', { class: 'fr none' }, text);
    results.replaceChildren(...hits.slice(0, 9).map(w => h('button', { type: 'button', class: 'fr', onclick: () => { ctx.select(w.id); results.hidden = true; } },
      h('span', { class: 'frt' }, w.title || w.id), h('span', { class: 'label' }, ' ' + (isManuscript(w) ? 'yours' : w.author || '')))),
    ...(!hits.length ? [none('Nothing on the shelf matches “' + find.value + '”.')] : hits.length > 9 ? [none('and ' + (hits.length - 9) + ' more, lit on the shelf')] : []));
    drawShelf();
  });
  find.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const first = results.querySelector('button');
    if (first) first.click();
    find.blur();
  });

  // ----- keys -----
  const step = by => {
    const ids = [...(own || !works.length ? A.manuscripts : []), ...works].map(w => w.id), lit = ids.filter(id => ctx.matches && ctx.matches.has(id));
    const among = lit.length ? lit : ids, i = among.indexOf(ctx.selected);
    if (among.length) ctx.select(among[i < 0 ? (by > 0 ? 0 : among.length - 1) : (i + by + among.length) % among.length]);
  };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  app.onKey(['Enter'], () => { if (ctx.selected) ctx.open(ctx.selected); });
  app.onKey(['/'], () => find.focus());
  return {
    destroy: () => watch.disconnect(),
    focus: () => detail.querySelector('.open-btn') || shelf.querySelector('.live-import-btn'),
  };
}
