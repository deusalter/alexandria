// A folder of your notes is a text with its commentary: beside each note, across the rules of the page, stand the names of the
// notes that lead to it, gathered by a printer's brace that is as tall as they are. One name has a swelled rule, and none has nothing.
import { api } from '../../js/archive.js';
import { inSight, putBack } from '../../js/in-sight.js';
import * as kit from '../../js/theme-kit.js';

const FEW = 5, HOME = '#human-memory/n/', AT_ONCE = 40; // names beside one note; the note itself has all of them. Titles asked for in one go
const addressOf = (path) => HOME + path.split('/').map(encodeURIComponent).join('/'), pathOf = (row) => row.getAttribute('href').slice(HOME.length).split('/').map(decodeURIComponent).join('/');
const calledBy = (path) => path.split('/').pop().replace(/\.(md|markdown|txt)$/i, '');

/** Who leads where: path → the paths of the notes that do, the last written first. */
export function leads(rows) {
  const to = new Map();
  for (const r of rows.filter((r) => /\.(md|markdown|txt)$/i.test(r.path)).sort((a, b) => b.mtime - a.mtime)) for (const path of new Set([...r.links, ...r.embeds])) if (path !== r.path) (to.get(path) || to.set(path, []).get(path)).push(r.path);
  return to;
}
/** Of these, the ones that are named; when only one would be left out, it is named too. */
export const named = (all) => all.length > FEW + 1 ? all.slice(0, FEW) : all;

export function commentary(main) {
  const leaf = main.querySelector('.nts > .nt-leaf'); if (!leaf) return;
  const titles = new Map(); let list = null, to = null, held = null; // held: the name that has the keyboard; the others are of the list on the page: it is another one when something was written elsewhere
  const here = () => leaf.isConnected && document.documentElement.dataset.theme === 'glossa';

  const besideOf = (a) => a.closest('.gl-from').previousElementSibling.getAttribute('href');
  // Drawn afresh, the list gives the keyboard to the row of the note that had it, or to nothing. From a name it goes back to the name.
  const passed = (at) => at === document.body || (at.matches('a.fp-row') && leaf.contains(at) && at.getAttribute('href') === held.href), atRest = () => passed(document.activeElement);
  leaf.addEventListener('focusin', ({ target: at }) => { if (at.closest('.gl-from')) held = { list, href: at.getAttribute('href'), beside: besideOf(at) }; else if (held && !(passed(at) && !held.list.contains(at))) held = null; });
  // The list knows the row you left it by, and Back puts that row where it stood. Leaving by a name is leaving by the note beside it.
  leaf.addEventListener('click', (e) => { const row = e.target.closest('.gl-from a')?.closest('.gl-from').previousElementSibling; if (!row) return; row.addEventListener('click', (x) => x.preventDefault(), { once: true }); row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }, true);

  async function gloss(rows, now) {
    try {
      to ??= api('GET', '/api/notes/rows').then((x) => leads(x.rows));
      const all = await to, beside = rows.map((row) => [row, all.get(pathOf(row)) || []]).filter(([, from]) => from.length);
      const unknown = [...new Set(beside.flatMap(([, from]) => named(from)))].filter((path) => !titles.has(path)), parts = [];
      while (unknown.length) parts.push(unknown.splice(0, AT_ONCE));
      for (const { notes } of await Promise.all(parts.map((p) => api('GET', '/api/notes/list?' + p.map((path) => 'path=' + encodeURIComponent(path)).join('&'))))) for (const n of notes) titles.set(n.path, n.title);
      if (!here() || now !== list) return;
      const place = now._pin ? null : inSight(now);
      for (const [row, from] of beside) {
        const some = named(from), more = from.length - some.length, name = row.querySelector('b').textContent;
        row.after(kit.h('ul', { class: 'gl-from', role: 'list', 'data-one': from.length === 1 || null, 'aria-label': 'Linked from, ' + name },
          some.map((path) => kit.h('li', null, kit.h('a', { href: addressOf(path) }, titles.get(path) || calledBy(path)))),
          more ? kit.h('li', null, kit.h('a', { class: 'gl-more', href: row.getAttribute('href') }, more.toLocaleString('en') + ' more')) : null));
      }
      if (now._pin) now._pin();
      else if (place?.seen.length) putBack(now, place);
      if (held && held.list !== now && atRest()) [...now.querySelectorAll('.gl-from a')].find((a) => a.getAttribute('href') === held.href && besideOf(a) === held.beside)?.focus({ preventScroll: true });
    } catch (e) { if (here() && now === list) to = null; } // the list is whole without it
  }
  function look() {
    if (!here()) { watch.disconnect(); return; }
    const now = leaf.querySelector(':scope > .fp:not(.cs)'); if (now !== list) { list = now; to = null; titles.clear(); }
    // Named by a class: a rule that asks for the address of a link with :has() has every page styled anew at every change, also an open book.
    leaf.parentElement.classList.toggle('gl-noted', !!now?.querySelector(`:scope > a.fp-row[href^="${HOME}"]`));
    const rows = [...now?.querySelectorAll(`:scope > a.fp-row[href^="${HOME}"]:not([data-gl])`) || []]; if (!rows.length) return;
    for (const row of rows) row.dataset.gl = '';
    gloss(rows, now);
  }
  // The list comes a moment after its place, is drawn afresh when something in it changed, and grows when you ask for more of it.
  const watch = new MutationObserver(look); watch.observe(leaf, { childList: true, subtree: true }); watch.observe(main, { childList: true });
  look();
}
