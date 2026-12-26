/* An Excalidraw drawing on a page of its own: it takes the whole table, you go about in it as in a canvas, and what you wrote
   in its note before it stands below. It is only looked at; the file stays as it is. (drawing.js, drawing-read.js) */
import { h } from '../dom.js';
import { arrow, openMenu } from '../menu.js';
import { go } from '../router.js';
import { drawing } from './drawing.js';
import { drawingWays, renderReadOnlyMarkdown } from './embed.js';
import { makeReadOnlyCtx } from './canvas.js';
import { ask, b, called, startMoving, stem, throwAway, toFolder, toNote, wasIn } from './folders.js';
import { margin } from './margin.js';

const LEAST = 0.05,
  MOST = 8;
const between = (v, a, z) => Math.max(a, Math.min(z, v));

/** False when it cannot be read: then it is a file like any other. */
export function drawingPage(P, n, { saveCopy }) {
  const { picture, find, to } = drawingWays(P.path, n.outgoingLinks),
    read = text => drawing(text, { picture, find, to });
  let it = read(n.content);
  if (!it) return false;
  wasIn(P.path);
  const name = called(P.path),
    said = h('span', { class: 'cv-zoom-read' }, '100%'),
    view = h('div', { class: 'cv xd-view', tabindex: '0', role: 'region', 'aria-label': name }),
    words = h('div', { class: 'sheet xd-words' });
  let [x, y, zoom] = [0, 0, 1], // what stands in the upper left corner, and how many pixels one of its steps takes
    fits = true; // until you move it yourself

  const show = () => {
    if (!it.svg) return;
    it.svg.setAttribute('viewBox', `${x} ${y} ${Math.max(1, view.clientWidth) / zoom} ${Math.max(1, view.clientHeight) / zoom}`);
    const now = Math.round(zoom * 100) + '%';
    if (said.textContent !== now) said.textContent = now; // the same is not said again
  };
  const fit = () => {
    if (!it.box) return;
    const { left, top, wide, high } = it.box,
      [w, v] = [view.clientWidth || 800, view.clientHeight || 540];
    fits = true;
    zoom = between(Math.min((w - 32) / wide, (v - 32) / high, 1.5), LEAST, MOST);
    [x, y] = [left + wide / 2 - w / zoom / 2, top + high / 2 - v / zoom / 2];
    show();
  };
  const closer = (by, cx, cy) => {
    const next = between(zoom * by, LEAST, MOST),
      box = view.getBoundingClientRect(),
      [px, py] = cx == null ? [box.width / 2, box.height / 2] : [cx - box.left, cy - box.top];
    fits = false;
    x += px / zoom - px / next;
    y += py / zoom - py / next;
    zoom = next;
    show();
  };
  const by = (dx, dy) => {
    fits = false;
    x += dx / zoom;
    y += dy / zoom;
    show();
  };

  view.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    let [px, py] = [e.clientX, e.clientY],
      went = 0;
    const move = e => {
      went += Math.abs(e.clientX - px) + Math.abs(e.clientY - py);
      by(px - e.clientX, py - e.clientY);
      [px, py] = [e.clientX, e.clientY];
      if (went > 4) view.classList.add('is-panning');
    };
    const end = () => {
      for (const [kind, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) removeEventListener(kind, f);
      view.classList.remove('is-panning');
      // Where you drew it along by a link, the link is not meant.
      if (went > 4) {
        const no = e => (e.preventDefault(), e.stopPropagation());
        view.addEventListener('click', no, { capture: true, once: true });
        setTimeout(() => view.removeEventListener('click', no, { capture: true }));
      }
    };
    for (const [kind, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) addEventListener(kind, f);
  });
  view.addEventListener('dragstart', e => e.preventDefault()); // a link or a picture in it is not carried off
  view.addEventListener(
    'wheel',
    e => {
      if (!it.box) return;
      e.preventDefault();
      closer(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY);
    },
    { passive: false },
  );
  view.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || !it.box) return;
    const step = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key];
    if (step) by(...step);
    else if (e.key === '+' || e.key === '=') closer(1.15);
    else if (e.key === '-') closer(1 / 1.15);
    else if (e.key === '0') fit();
    else return;
    e.preventDefault();
  });
  // What the keyboard comes to is brought into sight.
  view.addEventListener('focusin', e => {
    if (e.target === view || !e.target.matches(':focus-visible')) return;
    view.scrollTo(0, 0);
    const [a, box] = [e.target.getBoundingClientRect(), view.getBoundingClientRect()];
    if (a.left < box.left || a.right > box.right || a.top < box.top || a.bottom > box.bottom) by((a.left + a.right - box.left - box.right) / 2, (a.top + a.bottom - box.top - box.bottom) / 2);
  });

  const nearer = [b('−', () => closer(1 / 1.2)), said, b('+', () => closer(1.2)), b('Fit', fit)];
  nearer[0].setAttribute('aria-label', 'Zoom out');
  nearer[2].setAttribute('aria-label', 'Zoom in');
  const tools = h('div', { class: 'cv-tools', role: 'toolbar', 'aria-label': 'Drawing controls' }, ...nearer),
    froms = [...new Map((n.backlinks || []).filter(l => l?.path).map(l => [l.path, l])).values()].slice(0, 12),
    more = h(
      'button',
      {
        type: 'button',
        class: 'nc-more',
        'aria-label': 'This drawing',
        onclick: e =>
          openMenu(
            e.currentTarget,
            [
              { label: 'Save a copy', act: saveCopy },
              { label: 'Move', act: () => startMoving(P.path) },
              { label: 'Move to the trash', act: () => throwAway(P.path, toFolder(P.folder)) },
              ...(froms.length ? [null, ...froms.map(l => ({ label: `Linked from: ${l.title || stem(l.path)}`, act: () => go(toNote(l.path)) }))] : []),
            ],
            { label: 'This drawing' },
          ),
      },
      arrow(),
    ),
    leaf = h('div', { class: 'ns is-canvas is-drawing' }, h('header', { class: 'ns-head' }, h('h1', { class: 'ns-title' }, name), h('div', { class: 'cv-end' }, tools, more)), view, words);

  const ctx = makeReadOnlyCtx(P, P.path, picture);
  ctx.follow = target => ctx.link(target, '').click(); // a note that is not there yet, as from a canvas
  const fill = links => {
    view.replaceChildren(it.el);
    tools.hidden = !it.box;
    words.hidden = !it.words;
    words.replaceChildren(...renderReadOnlyMarkdown(it.words || '', { P, basePath: P.path, noteData: { content: it.words, outgoingLinks: links }, baseCtx: ctx, trail: new Set([P.path]) }));
    if (words.querySelector('.md-math, pre[data-lang="mermaid"]')) import('./enhance.js').then(m => m.enhance(words)).catch(() => {});
  };
  fill(n.outgoingLinks);
  P.leaf.append(leaf);
  const sized = new ResizeObserver(() => (fits ? fit() : show()));
  sized.observe(view);
  setTimeout(() => said.setAttribute('aria-live', 'polite'), 500); // from here on it is you who changes it
  P.stop.push(() => sized.disconnect());

  // Drawn on in Obsidian while it is open here: it follows, and you stay where you look.
  let last = n.content;
  P.follow = async () => {
    const now = (await ask('/api/notes/file', { path: P.path }).catch(() => null))?.note,
      text = typeof now?.content === 'string' ? now.content : null;
    if (text == null || text === last || !P.page.isConnected) return;
    const next = read(text);
    if (!next) return; // half written: the next word of it comes
    last = text;
    it = next;
    fill(now.outgoingLinks);
    if (fits) fit();
    else show();
  };
  margin(P, n, leaf, null);
  return true;
}
