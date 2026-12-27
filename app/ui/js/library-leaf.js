/* The leaf below the shelf and the same book taken down. All of this comes from the catalogue. */
import { A, agentName, coverOf } from './archive.js';
import { h, picture } from './dom.js';
import { fold } from './match.js';
import { count } from './pieces.js';
import { hrefFor } from './router.js';


const name = w => w.short || w.title || w.id;
const normal = s => fold(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Find in the order the shelf actually stands in. No catalogue request or re-sort. */
export function findBook(app, ctx, shelf) {
  const field = h('input', { placeholder: 'Find a book', 'aria-label': 'Find a book', 'aria-keyshortcuts': 'F', autocomplete: 'off', spellcheck: 'false' });
  const result = h('span', { role: 'status' });
  let index, matches = [], at = 0;
  const step = by => {
    at = (at + by + matches.length) % matches.length;
    result.textContent = matches.length ? (at + 1) + ' / ' + matches.length : 'No match';
    if (matches.length) ctx.select(matches[at].id);
  };
  field.addEventListener('input', () => {
    const q = normal(field.value);
    matches = []; at = 0; result.textContent = '';
    if (!q) return;
    index ||= ctx.groups.flatMap(g => g.ids).map(id => {
      const w = A.get(id), title = normal(w.title);
      return { id, title, all: title + ' ' + normal([w.short, w.author, w.translator].join(' ')) };
    });
    const words = q.split(' ');
    matches = index.filter(x => words.every(word => x.all.includes(word)));
    const exact = matches.findIndex(x => x.title === q);
    if (exact > 0) matches.unshift(...matches.splice(exact, 1));
    step(0);
  });
  field.addEventListener('keydown', e => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') { field.value = ''; result.textContent = ''; matches = []; shelf.focus(); }
    else if (e.key === 'Enter') { if (matches.length) ctx.open(matches[at].id); }
    else if (matches.length && /^Arrow(Down|Up)$/.test(e.key)) step(e.key === 'ArrowDown' ? 1 : -1);
    else return;
    e.preventDefault();
  });
  app.onKey(['f', 'F'], () => { field.focus(); field.select(); });
  return h('div', { class: 'lib-find' }, field, result);
}

function related() {
  const texts = new Map(), links = new Map();
  for (const w of A.works) for (const t of w.toc || []) texts.set(t.textId, w);
  for (const d of A.discoveries || []) {
    if (!['new', 'kept'].includes(d.status)) continue;
    const works = new Set();
    for (const node of d.nodes || []) {
      const id = node.ref?.split(':')[0], t = A.get(id);
      const w = texts.get(id) || A.get(t?.workId || t?.manuscriptId || id);
      if (w?.title && (w.toc || w.chapters)) works.add(w);
    }
    for (const w of works) for (const other of works) if (other !== w) {
      if (!links.has(w.id)) links.set(w.id, new Map());
      links.get(w.id).set(other.id, { other, d });
    }
  }
  return links;
}

export function journal() {
  const marks = new Map();
  for (const a of A.annotations) if (!a.waits && (a.note || a.quote)) {
    if (!marks.has(a.workId)) marks.set(a.workId, []);
    marks.get(a.workId).push(a);
  }
  let links;
  const note = a => h('a', { class: 'lib-mark', href: hrefFor(a.id) },
    a.quote && h('q', null, a.quote), a.note && h('span', { class: 'mk-you' }, a.note));
  return (w, full = false) => {
    const all = marks.get(w.id) || [], n = w.annotationCount ?? all.length;
    const progress = Math.max(0, Math.min(1, w.progress || 0));
    const facts = [progress && Math.round(100 * progress) + '% read', n && count(n, 'mark')].filter(Boolean);
    const line = h('div', { class: 'lib-thread', 'aria-hidden': 'true' });
    const thread = h('div', { class: 'lib-trace' }, line, facts.length ? h('span', null, facts.join(' · ')) : null);
    const ink = async () => {
      if (!line.isConnected || !line.clientWidth) return;
      const { handLine, handMark } = await import('./whole.js');
      if (!line.isConnected || !line.clientWidth) return;
      const places = new Map(), toc = w.toc || [];
      let length = 0;
      for (const t of toc) { places.set(t.textId, length + (t.chars || 1) / 2); length += t.chars || 1; }
      const at = all.filter(a => places.has(a.textId)).map(a => places.get(a.textId) / length).sort((a, b) => a - b);
      handLine(line, w.id, { at: at.length ? at : null, size: 2.2 });
      if (progress) {
        const here = h('i', { style: { left: progress * 100 + '%' } });
        line.after(here); handMark(here, 32);
      }
    };
    const draw = () => window.requestIdleCallback ? requestIdleCallback(ink, { timeout: 600 }) : requestAnimationFrame(ink);
    const best = all.findLast(a => a.note) || all.at(-1);
    const margin = best && h('div', { class: 'lib-margin' }, full ? all.map(note) : note(best));
    links ||= related();
    const withThese = [...(links.get(w.id)?.values() || [])];
    const ties = withThese.length ? h('div', { class: 'lib-ties' }, (full ? withThese : withThese.slice(0, 2)).map(({ other, d }) =>
      h('a', { href: '#discovery/' + d.id, title: d.title }, h('small', null, 'With · ' + agentName(d.agent)), h('span', null, name(other))))) : null;
    return { thread, draw, margin, ties };
  };
}

export function takeDown(page, shelf, ctx, leaf, details) {
  const ids = ctx.groups.flatMap(g => g.ids);
  const panel = h('dialog', { class: 'lib-down even', 'aria-labelledby': 'down-title' });
  const back = h('button', { class: 'word lib-put', type: 'button', onclick: () => panel.close() }, 'Put back');
  const neighbours = h('div', { class: 'lib-near' }), cover = h('div', { class: 'lib-cover' }), side = h('div', { class: 'lib-side' });
  const enter = h('button', { type: 'button', class: 'primary', onclick: () => ctx.open(ctx.selected) });
  panel.append(neighbours, cover, side, back); page.append(panel);
  const show = id => {
    if (id !== ctx.selected) ctx.select(id);
    const w = A.get(id), i = ids.indexOf(id), begin = Math.max(0, Math.min(i - 4, ids.length - 9));
    const { thread, draw, margin, ties } = leaf(w, true);
    const { by, of, said, word, more } = details(w);
    const book = document.getElementById('book-' + id), box = book?.getBoundingClientRect();
    panel.classList.toggle('above', box && box.top + box.height / 2 > innerHeight / 2);
    neighbours.replaceChildren(...ids.slice(begin, begin + 9).map(x => h('button', { type: 'button', 'aria-current': x === id ? 'true' : null, onclick: () => show(x) }, name(A.get(x)))));
    const title = h('h2', { id: 'down-title' }, more || w.title);
    cover.style.setProperty('--cloth', w.spineColor || 'var(--ground-ink)');
    const plain = () => cover.replaceChildren(h('div', null, h('em', null, w.title), h('small', null, w.author)));
    if (w.cover && !w.coverLost && w.binding !== 'cloth') cover.replaceChildren(picture(coverOf(w), { alt: '', onerror: plain })); else plain();
    enter.textContent = word;
    side.replaceChildren(...[h('small', null, [by, of].filter(Boolean).join(' · ')), title, thread, margin, said, ties, enter].filter(Boolean));
    side.scrollTop = 0;
    page.classList.add('lib-gap');
    if (!panel.open) panel.showModal();
    draw(); enter.focus({ preventScroll: true });
  };
  panel.addEventListener('close', () => { page.classList.remove('lib-gap'); shelf.focus({ preventScroll: true }); });
  panel.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopPropagation();
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (by) { e.preventDefault(); show(ids[(ids.indexOf(ctx.selected) + by + ids.length) % ids.length]); }
    if (e.key.toLowerCase() === 'e') side.querySelector('h2 a')?.click();
  });
  shelf.addEventListener('click', e => {
    if (e.target.closest('[aria-selected=true][role=option]') && e.detail < 2) {
      e.stopPropagation(); show(ctx.selected);
    }
  }, true);
  return show;
}
