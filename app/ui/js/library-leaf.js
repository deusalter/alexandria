/* The leaf below the shelf and the same book taken down. All of this comes from the catalogue. */
import { A, agentName, coverOf } from './archive.js';
import { h, picture, shape } from './dom.js';
import { fold } from './match.js';
import { firstLine } from './library-passage.js';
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
    if (progress) line.style.setProperty('--read-to', progress * 100 + '%');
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
        line.after(here); handMark(here, line.clientHeight * .86);
      }
    };
    const draw = () => window.requestIdleCallback ? window.requestIdleCallback(ink, { timeout: 600 }) : requestAnimationFrame(ink);
    const best = all.findLast(a => a.note) || all.at(-1);
    const margin = best && h('div', { class: 'lib-margin' }, full ? all.map(note) : note(best));
    links ||= related();
    const withThese = [...(links.get(w.id)?.values() || [])];
    let previous;
    const ties = withThese.length ? h('div', { class: 'lib-ties' }, (full ? withThese : withThese.slice(0, 2)).map(({ other, d }) => {
      const credit = agentName(d.agent), show = previous !== credit;
      previous = credit;
      return h('a', { class: 'lib-tie', href: hrefFor(other.id), title: d.title }, show && h('small', null, 'With \u00b7 ' + credit), h('span', null, name(other)));
    })) : null;
    return { thread, draw, margin, ties };
  };
}

export function takeDown(page, shelf, ctx, leaf, details) {
  const ids = ctx.groups.flatMap(g => g.ids);
  const panel = h('dialog', { class: 'lib-down even', 'aria-labelledby': 'down-title' });
  const back = h('button', { class: 'word lib-put', type: 'button', onclick: () => panel.close() }, 'Put back');
  const neighbours = h('div', { class: 'lib-near' }), cover = h('div', { class: 'lib-cover' }), side = h('div', { class: 'lib-side' });
  const enter = h('button', { type: 'button', class: 'primary', onclick: () => ctx.open(ctx.selected) });
  const all = h('button', { type: 'button', class: 'word lib-all', hidden: true, 'aria-controls': 'down-notes' });
  side.id = 'down-notes';
  const foot = h('div', { class: 'lib-foot' }, all, enter);
  panel.append(neighbours, cover, h('section', { class: 'lib-page' }, side, foot), back); page.append(panel);
  // A quotation and its note stay together. Measure with the controls in their own row.
  const fade = () => side.classList.toggle('lib-fade', side.scrollTop + side.clientHeight < side.scrollHeight - 1);
  side.addEventListener('scroll', fade, { passive: true });
  const preview = () => {
    if (!panel.open) return;
    if (all.ariaExpanded === 'true') return fade();
    const marks = [...side.querySelectorAll('.lib-mark')];
    for (const mark of marks) mark.hidden = false;
    const fits = mark => mark.getBoundingClientRect().bottom <= side.getBoundingClientRect().bottom - side.scrollTop + .5;
    const focused = document.activeElement === all;
    // Try the full page first. If it needs a second button, that button can take another line.
    all.hidden = true;
    if (!marks.length || fits(marks.at(-1))) {
      if (focused) enter.focus({ preventScroll: true });
      return fade();
    }
    all.textContent = marks.length === 1 ? 'Show mark' : 'All ' + count(marks.length, 'mark');
    all.hidden = false;
    const cut = marks.findIndex(mark => !fits(mark));
    if (cut >= 0) for (const mark of marks.slice(cut)) mark.hidden = true;
    if (focused) all.focus({ preventScroll: true });
    fade();
  };
  all.onclick = () => {
    const rest = [...side.querySelectorAll('.lib-mark[hidden]')];
    all.ariaExpanded = String(!!rest.length);
    if (!rest.length) { side.scrollTop = 0; preview(); return; }
    for (const mark of rest) mark.hidden = false;
    all.textContent = 'Show less';
    rest[0].focus(); fade();
  };
  const size = new ResizeObserver(preview);

  // Keep at least half the gap in sight, including when the book is on a middle board.
  const place = () => {
    const box = document.getElementById('book-' + ctx.selected)?.getBoundingClientRect();
    if (!box) return;
    const middle = box.top + box.height / 2;
    panel.classList.toggle('above', middle > innerHeight / 2);
    panel.style.maxHeight = Math.max(middle, innerHeight - middle) + 'px';
  };
  shelf.addEventListener('scrollend', () => { if (panel.open) place(); });
  const show = id => {
    if (id !== ctx.selected) ctx.select(id);
    const w = A.get(id), i = ids.indexOf(id), begin = Math.max(0, Math.min(i - 4, ids.length - 9));
    const { thread, draw, margin, ties } = leaf(w, true);
    const { by, of, said, word, more } = details(w);
    place();
    neighbours.replaceChildren(...ids.slice(begin, begin + 9).map(x => h('button', { type: 'button', 'aria-current': x === id ? 'true' : null, onclick: () => show(x) }, name(A.get(x)))));
    const title = h('h2', { id: 'down-title', 'aria-label': w.title || id }, more || w.title || id);
    dressCover(cover, w);
    enter.textContent = word;
    side.replaceChildren(...[h('small', null, [by, of].filter(Boolean).join(' · ')), title, thread, margin, said, ties].filter(Boolean));
    side.scrollTop = 0;
    page.classList.add('lib-gap');
    all.ariaExpanded = 'false'; all.hidden = true;
    if (!panel.open) { panel.showModal(); size.observe(panel); size.observe(foot); }
    preview();
    draw(); enter.focus({ preventScroll: true });
  };
  panel.addEventListener('click', e => {
    const r = panel.getBoundingClientRect();
    if (e.target === panel && (e.clientY < r.top || e.clientY > r.bottom)) panel.close();
  });
  panel.addEventListener('close', () => { size.disconnect(); page.classList.remove('lib-gap'); shelf.focus({ preventScroll: true }); });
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

/* A binder's tools. The publisher and set decide the pattern. A copy keeps its own wear. */

const number = s => {
  let n = 19;
  for (const c of s) n = (Math.imul(n, 31) + c.codePointAt(0)) >>> 0;
  return n;
};
const editions = new WeakMap();
function edition(w) {
  if (editions.has(w)) return editions.get(w);
  const set = w.series || String(w.title || '').replace(/\s*[,:;-]?\s*\b(?:vol(?:ume)?\.?|part|book)\s+[ivxlcdm\d]+.*$/i, '');
  const old = w.year && w.year < 1850, modern = w.year > 1930;
  const die = number([set, w.publisher, w.place, w.author].join('|')), copy = number(w.id);
  const styles = old ? ['calf', 'vellum', 'calf', 'gilt'] : modern ? ['jacket', 'linen', 'case', 'paper'] : ['linen', 'gilt', 'case', 'calf', 'paper', 'vellum'];
  const type = styles[die % styles.length], faded = copy % 5 === 1;
  const e = { type, faded, old, modern, die };
  editions.set(w, e); return e;
}
export function dressCover(cover, w) {
  cover.style.setProperty('--cloth', w.spineColor || 'var(--ground-ink)');
  delete cover.dataset.board;
  const plain = () => { cover.dataset.board = board(w); cover.replaceChildren(h('div', null, h('em', null, w.title), h('small', null, w.author))); };
  if (w.cover && !w.coverLost && w.binding !== 'cloth') cover.replaceChildren(picture(coverOf(w), { alt: '', onerror: plain })); else plain();
}

const board = w => ['label', 'marble', 'stamp', 'series', 'wrapper'][edition(w).die % 5];
const rules = y => 'M1 ' + y + 'h30m-30 3h30';
const leaf = 'M16 0C7 12 25 12 16 0M16 12Q4 12 5 4Q12 4 16 12Q20 4 27 4Q28 12 16 12M16 8v9';
const dies = [leaf, 'M16 0L25 8L16 16L7 8ZM2 8H30M16 0V16', 'M2 7Q9 -5 16 7T30 7Q23 19 16 7T2 7M16 7V16', 'M4 14Q16 -11 28 14Q16 1 4 14M16 3V17'];
const raised = [9, 38, 161, 197].map(rules).join('');
/** Draw on the working book itself, only when its row comes into sight. */
export function bind(it, w, b, access) {
  if (w.offered) return;
  if (w.id.startsWith('ms-')) {
    if (b.face && access && !it.querySelector('img')) {
      access().then(may => {
        const words = firstLine(w, may);
        if (!words) return;
        it.querySelector('.lg-beast')?.remove();
        it.append(h('span', { class: 'lib-ink', dir: 'auto', 'aria-hidden': 'true' }, words));
      });
    }
    return;
  }
  if (b.face) {
    if (!it.querySelector('img')) it.dataset.board = board(w);
    if (b.pocket) it.classList.add('lib-pocket');
    if (w.progress > 0 && w.progress < 1) it.append(h('i', { class: 'lib-ribbon', 'aria-hidden': 'true', style: { height: (11 + 18 * w.progress) + '%' } }));
    return;
  }
  if (b.flat) { it.classList.add('lib-stack'); return; }
  const { type, old, modern, faded, die } = edition(w);
  if (b.lean) it.classList.add('lib-lean');
  it.dataset.bound = type;
  if (b.label) it.classList.add('lib-label');
  if (old || modern) it.dataset.era = old ? 'old' : 'new';
  const thread = shape('svg', { class: 'lib-tool', viewBox: '0 0 32 220', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const line = (d, width, other) => thread.append(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': width, ...other }));
  if (faded) thread.classList.add('faded');
  line(b.label ? raised : rules(3) + rules(214), 1);
  if (b.label) line(dies[die % dies.length], 1, { transform: 'translate(0 169)' });
  if (b.label && (type === 'calf' || type === 'gilt')) line(dies[die >> 3 & 3], .9, { transform: 'translate(0 17)' });
  it.prepend(thread);
}
