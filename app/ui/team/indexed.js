// The index of your novel, set as one at the back of a book: under each name what the draft says of it, as agents noted it
// when they read the whole, with the chapter; or chapter by chapter, what happens, where and when. An arc at the edge holds
// two places together that do not agree, a loose end is what was opened and never closed. Every line leads to its words.
import { h, shape } from '../js/dom.js';
import { sectionOf } from '../studio/text.js';
import { placeOf } from './near.js';

const HAPPENS = ['time', 'place', 'turn', 'promise', 'end'], bare = (s) => s.replace(/^(?:the|an?) (?=\S)/iu, ''), turned = (s) => s.replace(/^(the|an?) (.+)$/iu, (_, a, b) => `${b[0].toUpperCase()}${b.slice(1)}, ${a.toLowerCase()}`), initial = (s) => bare(s).normalize('NFD').match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() || '·';
// o: { page, view, api, id, store, scale(), agents, go(pos, how), say(text), again(), onClose(from) }
export function makeIndex(o) {
  let open = false, from = null, data = null, asked = 0, still = false, way = o.store.get('index.way', 'names') === 'chapters' ? 'chapters' : 'names', lock = 0;
  const cols = h('div', { class: 'ix-cols', role: 'group', 'aria-label': 'Index' }), edge = h('nav', { class: 'ix-edge', 'aria-label': 'Go to' }), quote = h('div', { class: 'ix-quote', 'aria-hidden': 'true', hidden: true }), by = h('span', { class: 'ix-by' }), rest = h('span', { class: 'ix-rest' });
  const word = (id, text) => h('button', { type: 'button', role: 'radio', 'data-way': id, onclick: () => { if (way === id) return; way = id; o.store.set('index.way', id); draw(); cols.scrollLeft = 0; seen(); } }, text), ways = h('div', { class: 'ix-ways', role: 'radiogroup', 'aria-label': 'Order' }, word('names', 'By name'), word('chapters', 'By chapter'));
  const el = h('section', { class: 'ix-page even', 'aria-label': 'Index', hidden: true }, h('header', { class: 'ix-head' }, h('h2', null, 'Index'), ways, by, rest), cols, edge, quote); o.page.append(el);
  const no = (n) => data.chapters.findIndex((c) => c.n === n) + 1, items = () => [...cols.querySelectorAll('.ix-it')], pitch = () => { const s = getComputedStyle(cols), gap = parseFloat(s.columnGap), all = cols.clientWidth + gap; return all / Math.max(1, Math.floor(all / (parseFloat(s.columnWidth) + gap) + .01)); };

  async function load() {
    const mine = ++asked; try { const got = await o.api('GET', `/api/manuscripts/${encodeURIComponent(o.id)}/index`); if (mine !== asked || !open) return; const same = data && JSON.stringify(got) === JSON.stringify(data); data = got; if (!same || !cols.childElementCount) draw(); } catch { if (mine === asked && open) o.say('The index could not be read.'); }
  }
  const loose = () => { const s = shape('svg', { class: 'ix-loose', viewBox: '0 0 22 10', 'aria-hidden': 'true' }); s.append(shape('path', { d: 'M1 6c4 1 5-4 9-3s2 5 5 4 2-5 6-5' })); return s; };
  // One line of it: what is said, and the chapter it is said in.
  const line = (x, who) => { const b = h('button', { type: 'button', class: 'ix-it', tabindex: '-1', 'data-agent': x.by, onclick: () => to(x) }, who ? h('b', null, who, ' ') : '', x.says, who ? '' : [' ', h('span', { class: 'ix-n' }, String(no(x.n)))], x.open ? loose() : ''); if (x.open || x.odd) b.setAttribute('aria-label', `${who ? who + ' ' : ''}${x.says}, ${no(x.n)}, ${x.odd ? 'does not agree' : 'left open'}`); b._x = x; return b; };
  const entry = (title, list, id, chapter) => { const e = h('section', { class: 'ix-entry', 'data-id': id }, h('h3', null, chapter ? h('span', { class: 'ix-no' }, String(chapter)) : '', title), ...list); e.classList.toggle('short', list.length < 9); return e; };
  function draw() {
    if (!open || !data) return; const held = cols.contains(document.activeElement) && document.activeElement._x?.id; for (const b of ways.children) { const on = b.dataset.way === way; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }
    by.replaceChildren(...data.by.map((a) => h('b', { 'data-agent': a }, o.agents.nameOf(a)))); const left = data.unread.map(no); rest.replaceChildren(...(left.length ? [h('button', { type: 'button', onclick: () => { close(true); o.again(); } }, `Not read yet: ${left.length > 6 ? left.slice(0, 5).join(', ') + ` and ${left.length - 5} more` : left.join(', ')}`)] : []));
    const out = [], marks = []; if (way === 'names') { let last = ''; for (const [i, e] of data.entries.entries()) { const l = initial(e.name), s = entry(turned(e.name), e.said.map((x) => line(x)), 'e' + i); if (l !== last) { s.classList.add('first'); s.prepend(h('span', { class: 'ix-letter', 'aria-hidden': 'true' }, l)); marks.push([l, s, l]); } last = l; out.push(s); } }
    else for (const c of data.chapters) { const l = data.entries.flatMap((e) => e.said.filter((x) => x.n === c.n && HAPPENS.includes(x.kind)).map((x) => ({ x, who: e.name }))).sort((a, b) => a.x.at - b.x.at); if (!l.length) continue; const s = entry(c.title || `Chapter ${no(c.n)}`, l.map(({ x, who }) => line(x, who)), 'c' + c.n, no(c.n)); marks.push([String(no(c.n)), s, c.title || '']); out.push(s); }
    cols.classList.toggle('by-chapter', way === 'chapters'); cols.replaceChildren(...out); if (!out.length) cols.append(h('p', { class: 'ix-none' }, 'Nobody has read it yet.')); const step = Math.ceil(marks.length / 26); edge.replaceChildren(...marks.map(([t, s, label], i) => { const b = h('button', { type: 'button', tabindex: '-1', 'aria-label': label || t, title: label !== t ? label : null, onclick: () => { const it = s.querySelector('.ix-it'); show2(it); it.focus({ preventScroll: true }); } }, i % step ? '·' : t); b._s = s; return b; })); arcs(); const back = held && items().find((b) => b._x.id === held); if (back) focus(back); else if (items()[0]) items()[0].tabIndex = 0; seen();
  }
  /** In the margin of an entry its two sides are held together; where they stand in different columns, each is only marked. */
  let sized = ''; const size = () => [cols.clientWidth, cols.clientHeight, o.scale(), document.documentElement.dataset.theme].join(' ');
  function arcs() {
    sized = size();
    for (const e of cols.querySelectorAll('.ix-entry')) { e.querySelector('.ix-arcs')?.remove(); const pairs = Map.groupBy([...e.querySelectorAll('.ix-it')].flatMap((b) => (b._x.odd || []).map((key) => ({ key, b }))), (x) => x.key); if (!pairs.size) continue;
      const box = e.getClientRects()[0], svg = shape('svg', { class: 'ix-arcs', 'aria-hidden': 'true' }), at = (b) => { const r = b.getClientRects()[0]; return { x: r.left - box.left, y: r.top - box.top + Math.min(r.height, parseFloat(getComputedStyle(b).lineHeight)) / 2 }; }, u = o.scale();
      for (const l of pairs.values()) { const [p, q] = [at(l[0].b), at(l.at(-1).b)], hook = (s) => `M${s.x - 3 * u} ${s.y}c${-7 * u} 0 ${-9 * u} ${-3 * u} ${-10 * u} ${-8 * u}`, wide = Math.min(15, 6 + Math.abs(q.y - p.y) * .07) * u; svg.append(shape('path', { 'data-agent': l[0].b._x.by, d: l.length > 1 && Math.abs(p.x - q.x) < 2 ? `M${p.x - 3 * u} ${p.y}C${p.x - 3 * u - wide * 1.3} ${p.y + 2} ${q.x - 3 * u - wide * 1.3} ${q.y - 2} ${q.x - 3 * u} ${q.y}` : l.length > 1 ? hook(p) + hook(q) : hook(p) })); } e.append(svg); }
  }
  /** What of it stands before you is dark at the edge. */
  function seen() { if (!open) return; const box = cols.getBoundingClientRect(); for (const b of edge.children) b.classList.toggle('here', [...b._s.getClientRects()].some((r) => r.left < box.right - 8 && r.right > box.left + 8)); }

  // ---- going about in it ----
  const turnTo = (x, still) => cols.scrollTo({ left: x, behavior: still || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  const page = (d, still) => { const p = pitch(); turnTo((Math.round(cols.scrollLeft / p) + d) * p, still); };
  function show2(b) { const box = cols.getBoundingClientRect(), r = b.getClientRects()[0], p = pitch(); if (r.left < box.left - 2 || r.right > box.right + 2) turnTo(Math.floor((cols.scrollLeft + r.left - box.left + 4) / p) * p, true); }
  function focus(b) { for (const x of cols.querySelectorAll('.ix-it[tabindex="0"]')) x.tabIndex = -1; b.tabIndex = 0; show2(b); b.focus({ preventScroll: true }); }
  function say(b) {      // the words themselves, under the line you are at
    const x = b?._x; if (!x) { quote.hidden = true; return; } const tail = x.before.replace(/\s+/g, ' ').slice(-70).replace(/^\S*\s/, ''), head = x.after.replace(/\s+/g, ' ').slice(0, 70).replace(/\s\S*$/, ''), clean = (s) => s.replace(/[*_]+/g, ''); const why = [...(x.odd || []), x.open].map((k) => data.found[k]).filter(Boolean); quote.replaceChildren(h('p', null, tail.length > 60 ? '…' : '', clean(tail), h('b', null, clean(x.words)), clean(head), head.length > 60 ? ' …' : ''), ...why.map((f) => h('p', { class: 'ix-why', 'data-agent': f.by }, f.why))); quote.hidden = false;
    const r = b.getClientRects()[0], all = b.getBoundingClientRect(), P = el.getBoundingClientRect(), z = P.width / el.clientWidth || 1; // over the next column, so that it hides none of the lines you go along; where there is only one, under the line
    const p = pitch(), box = cols.getBoundingClientRect(), left = r.left + p + r.width / 2 < box.right ? r.left + p : r.left - p > box.left - 8 ? r.left - p : null; Object.assign(quote.style, { left: ((left ?? r.left) - P.left) / z + 'px', width: r.width / z + 'px', top: '0px' }); const high = quote.offsetHeight, most = el.clientHeight - high - 8, y = ((left === null ? all.bottom + 3 : all.top - 4) - P.top) / z; quote.style.top = (left !== null || y < most ? Math.min(y, most) : (all.top - P.top) / z - high - 3) + 'px';
  }
  function to(x) { const { state } = o.view, s = sectionOf(state, 'chapter', x.n); if (!s) return; const i = placeOf(state.doc.sliceString(s.body, s.end), x, x.words); close(true); const pos = i < 0 ? s.name : s.body + i; o.go(pos, i < 0 ? {} : { to: pos + x.words.length }); }
  el.addEventListener('focusin', (e) => say(still ? null : e.target.closest('.ix-it'))); cols.addEventListener('pointerover', (e) => { const b = e.target.closest('.ix-it'); if (b) say(b); }); cols.addEventListener('pointerleave', () => say(document.activeElement?.closest?.('.ix-it')));
  cols.addEventListener('scroll', () => { quote.hidden = true; requestAnimationFrame(seen); }, { passive: true }); cols.addEventListener('wheel', (e) => { if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; e.preventDefault(); if (Date.now() < lock || Math.abs(e.deltaY) < 4) return; lock = Date.now() + 170; page(Math.sign(e.deltaY)); }, { passive: false });
  let typed = '', typing = 0; el.addEventListener('keydown', (e) => {
    const done = () => { e.preventDefault(); e.stopPropagation(); }; if (e.key === 'Escape') { done(); return close(); } if (e.ctrlKey || e.metaKey || e.altKey) return; const inWays = ways.contains(e.target); if (inWays) { if (e.key.startsWith('Arrow') && e.key !== 'ArrowDown') { done(); const b = ways.querySelector('[aria-checked=false]'); b.click(); b.focus(); } else if (e.key === 'ArrowDown' && items()[0]) { done(); focus(items()[0]); } return; }
    const l = items(), b = e.target.closest('.ix-it'), i = l.indexOf(b); if (i < 0) return; const side = (d) => { const r = b.getClientRects()[0], p = pitch(), x = r.left + d * p; return l.filter((y) => Math.abs(y.getClientRects()[0].left - x) < p / 2).sort((a, c) => Math.abs(a.getClientRects()[0].top - r.top) - Math.abs(c.getClientRects()[0].top - r.top))[0]; };
    const next = { ArrowDown: l[i + 1], ArrowUp: l[i - 1], Home: l[0], End: l.at(-1) }[e.key] || (e.key === 'ArrowRight' || e.key === 'PageDown' ? side(1) : e.key === 'ArrowLeft' || e.key === 'PageUp' ? side(-1) : null); if (/^(Arrow|Home|End|Page)/.test(e.key)) { done(); if (next) focus(next); return; }
    if (e.key.length === 1 && e.key !== ' ' || e.key === ' ' && typed) { done(); clearTimeout(typing); typed += e.key.toLowerCase(); typing = setTimeout(() => { typed = ''; }, 900); at(typed); }
  });
  /** To the entry of a name, or the first that begins so. */
  function at(name, whole) { const key = bare(name).toLowerCase(), l = data.entries, i = l.findIndex((e) => bare(e.name).toLowerCase() === key), j = i >= 0 ? i : l.findIndex((e) => bare(e.name).toLowerCase().startsWith(key) || (whole && key.startsWith(bare(e.name).toLowerCase() + ' '))), s = j >= 0 && cols.querySelector(`[data-id=${way === 'names' ? 'e' + j : 'x'}] .ix-it`); if (s) focus(s); return !!s; }
  function resize() { if (!open || size() === sized) return; arcs(); seen(); quote.hidden = true; }
  async function show(by_, at_) { if (by_) from = by_; if (at_?.name) way = 'names'; open = true; el.hidden = false; o.page.classList.add('indexed'); if (data) draw(); await load(); if (!open || !data) return; const first = at_?.n && way === 'chapters' && cols.querySelector(`[data-id=c${at_.n}] .ix-it`); if (first) focus(first); else if (!(at_?.name && at(at_.name, true))) { still = true; (items()[0] || ways.querySelector('[aria-checked=true]')).focus({ preventScroll: true }); still = false; } }
  function close(quiet) { if (!open) return; open = false; asked++; clearTimeout(typing); typed = ''; el.hidden = true; quote.hidden = true; o.page.classList.remove('indexed'); const was = from; from = null; o.onClose(quiet ? null : was, quiet); }
  return { el, show, close, resize, get open() { return open; }, destroy() { asked++; clearTimeout(typing); el.remove(); } };
}
