/* A canvas shown in a note: the whole of it as a picture, as wide as the page. It opens from its name above it. */
import { h } from '../dom.js';
import { applyCustomColor, edgeGeometry, makeReadOnlyCtx, parseColor, readCanvas, renderMarkdownInto, svgEl } from './canvas.js';
import { extractBlockSlice, extractHeadingSlice } from './embed.js';
import { ask, isNote, stem } from './folders.js';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

/** text: what stands in the file. picture(path) → an <img>. Null when it is no canvas. */
export function canvasStill(P, path, text, picture) {
  const it = readCanvas(text),
    n = (v, or) => (Number.isFinite(Number(v)) ? Number(v) : or);
  if (!it || (it.nodes !== undefined && !Array.isArray(it.nodes))) return null;
  const cards = (it.nodes || []).filter(x => x && typeof x.id === 'string').map(raw => ({ raw, id: raw.id, x: n(raw.x, 0), y: n(raw.y, 0), width: Math.max(1, n(raw.width, 240)), height: Math.max(1, n(raw.height, 120)) }));
  if (!cards.length) return h('p', { class: 'md-embed-lost' }, 'Nothing is on it.');
  const pad = 24,
    named = cards.some(c => c.raw.type === 'group' && c.raw.label) ? 24 : 0,
    left = Math.min(...cards.map(c => c.x)) - pad,
    top = Math.min(...cards.map(c => c.y)) - pad - named,
    wide = Math.max(...cards.map(c => c.x + c.width)) + pad - left,
    high = Math.max(...cards.map(c => c.y + c.height)) + pad - top,
    byId = new Map(cards.map(c => [c.id, c])),
    ctx = makeReadOnlyCtx(P, path, picture),
    stage = h('div', { class: 'cv-stage', style: { width: wide + 'px', height: high + 'px' } }),
    el = h('div', { class: 'cv-still', inert: true, style: { aspectRatio: `${wide} / ${high}` } }, stage);
  const tone = (x, c) => {
    const colour = parseColor(c);
    if (colour.attr) x.setAttribute('data-color', colour.attr);
    applyCustomColor(x, colour);
    return x;
  };
  const card = ({ raw, x, y, width, height }) => {
    const group = raw.type === 'group',
      box = tone(h('div', { class: 'cv-node' + (group ? ' cv-group' : ''), style: { left: x - left + 'px', top: y - top + 'px', width: width + 'px', height: height + 'px' } }), raw.color),
      body = h('div', { class: 'cv-body' }),
      file = String(raw.file || '').replace(/^\/+/, ''),
      at = String(raw.subpath || ''), // only a part of the note
      partOf = text => (at.startsWith('#^') ? extractBlockSlice(text, at.slice(2)) : at.startsWith('#') ? extractHeadingSlice(text, at.slice(1)) : null) ?? text;
    if (group) return raw.label && box.append(h('div', { class: 'cv-group-label' }, String(raw.label))), box;
    if (raw.type === 'text') renderMarkdownInto(body, String(raw.text || ''), ctx);
    else if (raw.type === 'link') body.append(String(raw.url || '').replace(/^https?:\/\/(www\.)?/, ''));
    else if (PICTURE.test(file)) {
      const pic = picture(file);
      pic.addEventListener('error', () => pic.src || body.replaceChildren(stem(file))); // it is not there: its name
      box.classList.add('is-picture');
      body.append(pic);
    }
    else if (file) {
      box.append(h('div', { class: 'cv-node-head' }, stem(file) + (at ? ' › ' + at.replace(/^#\^?/, '') : '')));
      if (isNote(file))
        ask('/api/notes/file', { path: file }).then(
          got => typeof got?.note?.content === 'string' && renderMarkdownInto(body, partOf(got.note.content).slice(0, 4000), makeReadOnlyCtx(P, file, picture)),
          () => {},
        );
    }
    box.append(body);
    return box;
  };
  const lines = svgEl('svg', { class: 'cv-edges', width: wide, height: high }),
    mark = 'cv-still-' + Math.random().toString(36).slice(2, 8),
    arrow = svgEl('marker', { id: mark, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  arrow.append(svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'context-stroke' }));
  lines.append(arrow);
  const names = [];
  for (const e of Array.isArray(it.edges) ? it.edges : []) {
    const [a, z] = [byId.get(e?.fromNode), byId.get(e?.toNode)];
    if (!a || !z) continue;
    const at = c => ({ ...c, x: c.x - left, y: c.y - top }),
      way = (w, t) => edgeGeometry(at(a), at(z), e, cards.filter(c => c.raw.type !== 'group').map(at), w, t),
      line = way(),
      g = tone(svgEl('g', { class: 'cv-edge' }), e.color);
    g.append(svgEl('path', { d: line.d, fill: 'none', 'marker-end': e.toEnd === 'none' ? null : `url(#${mark})`, 'marker-start': e.fromEnd === 'arrow' ? `url(#${mark})` : null }));
    lines.append(g);
    if (e.label) names.push({ el: h('span', { class: 'cv-said', style: { left: line.midX + 'px', top: line.midY + 'px' } }, String(e.label)), way });
  }
  // Groups lie under everything, the names of the lines above it.
  stage.append(...cards.filter(c => c.raw.type === 'group').map(card), lines, ...cards.filter(c => c.raw.type !== 'group').map(card), ...names.map(n => n.el));
  const fit = new ResizeObserver(() => {
    stage.style.transform = `scale(${el.clientWidth / wide})`;
    // Only now is it known how much room the words take, so only now can they stand clear of the cards.
    for (const n of names) {
      const line = n.way(n.el.offsetWidth, n.el.offsetHeight);
      Object.assign(n.el.style, { left: line.midX + 'px', top: line.midY + 'px' });
    }
  });
  for (const x of [el, ...names.map(n => n.el)]) fit.observe(x); // the words are as wide as their typeface makes them, once it has come
  P.stop?.push(() => fit.disconnect());
  return el;
}
