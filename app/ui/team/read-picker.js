// The chapters and the notes to begin with. Folder choices select the readable notes directly
// inside them, exactly once. The request still carries the individual paths.
import { h } from '../js/dom.js';
import { fold } from '../js/match.js';

const count = n => n.toLocaleString() + (n === 1 ? ' note' : ' notes');
const parent = path => path.slice(0, path.lastIndexOf('/'));
const pageSize = 32;

export function makeChoices(change, grown) {
  const find = h('input', { class: 'thr-find', type: 'text', placeholder: 'Find', 'aria-label': 'Find a chapter, folder or note', autocomplete: 'off' });
  const chosen = h('div', { class: 'thr-chosen', role: 'group', 'aria-label': 'Chosen' });
  const list = h('div', { class: 'thr-options' });
  let plan, offset = 0, extra;
  function draw() {
    const { chapters, notes, novel, reads } = plan;
    const word = fold(find.value.trim()), has = s => fold(s).includes(word);
    const selected = new Set(reads.notes), folders = new Map();
    for (const x of notes) {
      const path = parent(x.path);
      if (!folders.has(path)) folders.set(path, []);
      folders.get(path).push(x);
    }
    const label = path => (novel.folders.length === 1 && path.startsWith(novel.folders[0] + '/') ? path.slice(novel.folders[0].length + 1) : path).replaceAll('/', ' › ');
    const rows = [], picks = [], numbers = [];
    const remove = (name, fn) => picks.push(h('button', { type: 'button', 'aria-label': 'Remove ' + name, onclick: () => { fn(); find.focus({ preventScroll: true }); } }, name));
    const tick = (key, name, state, closed, set, ...children) => h('button', { type: 'button', 'data-k': key, role: 'checkbox', 'aria-checked': String(state), 'aria-label': name, title: name, disabled: closed, onclick: set }, children);
    chapters.forEach((c, i) => {
      const n = i + 1, name = n + ' ' + c.title, on = reads.chapters.includes(c.n), set = () => change('chapters', [c.n], on);
      if (on) remove('Chapter ' + n, set);
      if (has(name)) numbers.push(tick('chapter ' + c.n, name, on, !c.open, set, n));
    });
    if (numbers.length) rows.push(h('div', { class: 'thr-nums', role: 'group', 'aria-label': 'Chapters' }, numbers));
    for (const path of [...folders.keys()].sort((a, b) => a.localeCompare(b))) {
      const all = folders.get(path), open = all.filter(x => x.open), kept = open.filter(x => selected.has(x.path));
      const full = open.length > 0 && kept.length === open.length, name = label(path);
      if (kept.length > 3 || (full && kept.length > 1)) {
        remove(name + ' · ' + count(kept.length), () => change('notes', kept.map(x => x.path), true));
      } else for (const x of kept) remove(x.title, () => change('notes', [x.path], true));
      if (!has(name)) continue;
      const number = kept.length && !full ? kept.length + ' of ' + count(open.length) : count(open.length);
      rows.push(tick('folder ' + path, name + ', ' + number, full || (kept.length ? 'mixed' : false), !open.length,
        () => change('notes', open.map(x => x.path), full), h('span', null, name), h('i'), h('span', null, number)));
    }
    if (word) {
      const matches = notes.filter(x => has(x.title) || has(x.path.split('/').at(-1)));
      const turn = (name, by) => h('button', { type: 'button', onclick: () => {
        offset += by; draw(); list.scrollTop = 0; list.querySelector('[data-note]')?.focus();
      } }, name);
      if (offset > 0) rows.push(turn('Previous', -pageSize));
      for (const x of matches.slice(offset, offset + pageSize)) {
        const on = selected.has(x.path), title = x.title + ' · ' + label(parent(x.path));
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
    if (e.isComposing || !['Enter', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const first = list.querySelector('button:not(:disabled)');
    if (e.key === 'Enter') first?.click(); else first?.focus();
  });
  return (next, more) => {
    if (plan !== next) { find.value = ''; offset = 0; }
    plan = next; extra = more;
    draw();
    return [chosen, find, list];
  };
}
