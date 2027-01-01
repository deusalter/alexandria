// The chapters and the notes to begin with. Folder choices select the readable notes directly
// inside them, exactly once. The request still carries the individual paths.
import { h } from '../js/dom.js';
import { fold } from '../js/match.js';

const count = n => n.toLocaleString() + (n === 1 ? ' note' : ' notes');
const parent = path => path.split('/').slice(0, -1).join('/');
const trail = path => path.replaceAll('/', ' › ');
const pageSize = 32;
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a, b) => names.compare(a.path, b.path);

export function makeChoices(change, grown) {
  const find = h('input', { class: 'thr-find', type: 'text', placeholder: 'Find', 'aria-label': 'Find a chapter, folder or note', autocomplete: 'off' });
  const chosen = h('div', { class: 'thr-chosen', role: 'group', 'aria-label': 'Chosen' });
  const list = h('div', { class: 'thr-options' });
  let plan, offset = 0, extra, previous = new Set();
  const expanded = new Set();
  function draw() {
    const { chapters, notes, novel, reads } = plan;
    const word = fold(find.value.trim()), has = s => fold(s).includes(word);
    const selected = new Set(reads.notes), folders = new Map(), roots = [];
    // One work folder is implicit, unless it has pages of its own. Include empty ancestors too.
    const home = novel.folders.length === 1 ? novel.folders[0] : '';
    function group(path) {
      if (folders.has(path)) return folders.get(path);
      const up = parent(path), over = up && up !== home && path !== home ? group(up) : null;
      const row = { path, over, depth: over ? over.depth + 1 : 0, children: [], open: [] };
      (over ? over.children : roots).push(row);
      folders.set(path, row);
      return row;
    }
    for (const x of notes) {
      const row = group(parent(x.path));
      if (!x.open) continue;
      row.open.push(x);
      if (selected.has(x.path) && !previous.has(x.path)) {
        for (let at = row; at; at = at.over) expanded.add(at.path);
      }
    }
    previous = selected;
    const label = path => trail(home && path.startsWith(home + '/') ? path.slice(home.length + 1) : path);
    const rows = [], picks = [], numbers = [];
    const remove = (name, fn) => picks.push(h('button', { type: 'button', 'aria-label': 'Remove ' + name, onclick: () => { fn(); find.focus({ preventScroll: true }); } }, name));
    const tick = (key, name, state, closed, set, ...children) => h('button', { type: 'button', 'data-k': key, role: 'checkbox', 'aria-checked': String(state), 'aria-label': name, title: name, disabled: closed, onclick: set }, children);
    chapters.forEach((c, i) => {
      const n = i + 1, name = n + ' ' + c.title, on = reads.chapters.includes(c.n), set = () => change('chapters', [c.n], on);
      if (on) remove('Chapter ' + n, set);
      if (has(name)) numbers.push(tick('chapter ' + c.n, name, on, !c.open, set, n));
    });
    if (numbers.length) rows.push(h('div', { class: 'thr-nums', role: 'group', 'aria-label': 'Chapters' }, numbers));
    function show(row, on) {
      if (on) expanded.add(row.path); else expanded.delete(row.path);
      draw();
      [...list.querySelectorAll('[data-k]:not(:disabled)')].find(b => b.dataset.k === 'folder ' + row.path)?.focus();
      grown();
    }
    function branch(row, visible) {
      const { path, open, children, depth } = row, kept = open.filter(x => selected.has(x.path));
      const full = open.length > 0 && kept.length === open.length, name = label(path);
      if (kept.length > 3 || (full && kept.length > 1)) {
        remove(name + ' · ' + count(kept.length), () => change('notes', kept.map(x => x.path), true));
      } else for (const x of kept) remove(x.title, () => change('notes', [x.path], true));
      const on = expanded.has(path), canOpen = !word && children.length > 0;
      if (word ? has(path) || has(trail(path)) : visible) {
        const number = (kept.length && !full ? kept.length + ' of ' : '') + open.length.toLocaleString();
        const title = word ? trail(path) : path.split('/').at(-1);
        const button = tick('folder ' + path, (word ? trail(path) : name) + ', ' + number + (open.length === 1 ? ' note' : ' notes'),
          full || (kept.length ? 'mixed' : false), !open.length,
          () => change('notes', open.map(x => x.path), full), h('span', null, title), h('i'), h('span', null, number));
        const arrow = canOpen ? h('button', { type: 'button', class: 'thr-open', 'data-k': (open.length ? 'open ' : 'folder ') + path, 'aria-expanded': String(on),
          'aria-label': (on ? 'Close ' : 'Open ') + name, onclick: () => show(row, !on) }) : null;
        row.button = !open.length && arrow ? arrow : button;
        const line = h('div', { class: 'thr-folder' + (word ? ' found' : ''), style: { '--level': word ? 0 : depth } }, arrow, button);
        line.addEventListener('keydown', e => {
          if (word || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          if (e.key === 'ArrowRight') {
            if (canOpen && !on) show(row, true);
            else if (canOpen) children.find(child => !child.button.disabled)?.button.focus();
          } else if (canOpen && on) show(row, false);
          else row.over?.button.focus();
        });
        rows.push(line);
      }
      for (const child of children.sort(byName)) branch(child, visible && on);
    }
    for (const root of roots.sort(byName)) branch(root, true);
    if (word) {
      const matches = notes.filter(x => has(x.title) || has(x.path.split('/').at(-1)));
      const turn = (name, by) => h('button', { type: 'button', onclick: () => {
        offset += by; draw(); list.scrollTop = 0; list.querySelector('[data-note]')?.focus();
      } }, name);
      if (offset > 0) rows.push(turn('Previous', -pageSize));
      for (const x of matches.slice(offset, offset + pageSize)) {
        const on = selected.has(x.path), title = x.title + ' · ' + trail(parent(x.path));
        const btn = tick('note ' + x.path, title, on, !x.open, () => change('notes', [x.path], on), title);
        btn.dataset.note = x.path;
        rows.push(btn);
      }
      if (matches.length > offset + pageSize) rows.push(turn('Next', pageSize));
    }
    chosen.hidden = !picks.length;
    chosen.replaceChildren(...picks);
    list.replaceChildren(...(rows.length ? rows : [h('span', null, 'Nothing found')]), ...(!word ? extra : []));
  }
  find.addEventListener('input', () => { offset = 0; draw(); list.scrollTop = 0; grown(); });
  find.addEventListener('keydown', e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !['Enter', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const first = [...list.querySelectorAll('.thr-nums [role=checkbox]:not(:disabled), .thr-folder, [data-note]:not(:disabled), button:not(:disabled)')]
      .map(el => (el.classList.contains('thr-folder')
        ? (el.querySelector('[role=checkbox]:not(:disabled)') || el.querySelector('.thr-open:not(:disabled)'))
        : el))
      .find(Boolean);
    if (e.key === 'Enter') first?.click(); else first?.focus();
  });
  return (next, more) => {
    if (plan !== next) { find.value = ''; offset = 0; expanded.clear(); previous.clear(); }
    plan = next; extra = more;
    draw();
    return [chosen, find, list];
  };
}
