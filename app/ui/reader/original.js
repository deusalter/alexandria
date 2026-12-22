// The page as it was printed, for a book that came as a PDF: a second leaf beside its words. A scan has no words, and
// there the printed pages are the book. Knows neither the server nor pdf.js: `file` brings the document.
import { h } from './set.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), LETTER = { width: 612, height: 792 };

// o: { host, file: { scan, count, bring() -> pdf.js loading task, save() }, page, open, scale(), label(n), onPage(n), onOpen(yes), onClose(from) }
export function makeOriginal(o) {
  const { host, file } = o, { scan } = file;
  let count = Math.max(1, file.count || 1), n = clamp(o.page || 1, 1, count), zoom = 1, open = false, from = null, dead = false;
  let task = null, doc = null, drawing = null, turnNo = 0, size = null, followed = 0;

  const sheet = h('div', { class: 'orig-sheet' }), stage = h('div', { class: 'orig-stage', tabindex: '0', role: 'group', 'aria-label': 'Printed page' }, sheet);
  const press = (cls, name, words, fn) => h('button', { type: 'button', class: cls, 'aria-label': name, title: name, onclick: fn }, words);
  const back = press('orig-back', 'Page before', '‹', () => go(n - 1)), on = press('orig-on', 'Page after', '›', () => go(n + 1)), where = h('span', { class: 'orig-n', role: 'status' });
  const less = press('orig-less', 'Smaller', '−', () => size_(-1)), more = press('orig-more', 'Larger', '+', () => size_(1)), whole = press('orig-fit', 'Fit', 'Fit', () => size_(0));
  const el = h('aside', { class: 'original even', 'aria-label': 'The original', hidden: true }, stage,
    h('div', { class: 'orig-foot' }, h('div', { class: 'acts' }, back, where, on), h('div', { class: 'acts' }, whole, less, more),
      h('div', { class: 'acts far' }, h('button', { type: 'button', class: 'orig-file', onclick: () => file.save() }, 'Open PDF'), scan ? null : h('button', { type: 'button', class: 'orig-close', onclick: () => close() }, 'Close'))));
  host.append(el);

  // ---- how much of the window it takes ----
  const pad = () => { const c = getComputedStyle(stage), n = (k) => parseFloat(c[k]) || 0; return { x: n('paddingLeft') + n('paddingRight') + 14, y: n('paddingTop') + n('paddingBottom') }; };   // 14: a scroll bar
  const room = () => { const s = o.scale(), W = host.clientWidth || 1280, H = (host.clientHeight || 800) - 48 * s; return { s, W, H, over: !scan && W < 900 * s }; };
  // The whole page when it can be read at that size, else as wide as there is room for.
  function wide(p = size || LETTER) {
    const { s, W, H, over } = room(), all = (H - pad().y) * p.width / p.height;
    const most = (scan ? W - column() : over ? W : W * .48) - pad().x; return Math.max(120, Math.min(most, Math.max(all, (scan ? 820 : 600) * s)));
  }
  const column = () => { const { s, W } = room(); return Math.round(clamp(W * .27, 210 * s, 360 * s)); };
  function shape() {
    const { W, over } = room(); host.classList.toggle('beside', open && !over); host.classList.toggle('scan', !!scan);
    host.style.setProperty('--orig-w', (over ? W : scan ? W - column() : Math.round(wide() + pad().x)) + 'px');
  }

  // ---- drawing a page: the one before stays until the next is ready ----
  const bring = async () => { if (doc) return doc; task ||= file.bring(); const t = task; try { const d = await (await t).promise; if (t !== task) return null; doc = d; count = d.numPages || count; return d; } catch (e) { if (task === t) task = null; throw e; } };
  async function draw(top = 0) {
    if (!open || dead) return; const mine = ++turnNo, stale = () => dead || mine !== turnNo; drawing?.cancel(); drawing = null; tell();
    try {
      const d = await bring(); if (stale() || !d) return; n = clamp(n, 1, count); tell();
      const page = await d.getPage(n); if (stale()) return;
      const base = page.getViewport({ scale: 1 }); if (!size) { size = { width: base.width, height: base.height }; shape(); }
      const dots = Math.min(globalThis.devicePixelRatio || 1, 2), view = page.getViewport({ scale: wide(base) * zoom / base.width * dots });
      const c = h('canvas', { class: 'orig-page', role: 'img', 'aria-label': `Page ${o.label(n) || n} as it was printed`, width: Math.max(1, Math.floor(view.width)), height: Math.max(1, Math.floor(view.height)) });
      c.style.width = Math.floor(view.width / dots) + 'px';
      drawing = page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: view }); await drawing.promise; if (stale()) return;
      drawing = null; c.dataset.page = n; sheet.replaceChildren(c); if (top != null) stage.scrollTop = top < 0 ? stage.scrollHeight : 0; page.cleanup();
    } catch (e) {
      if (stale() || e?.name === 'RenderingCancelledException') return; console.warn('The printed page could not be drawn:', e?.message);
      sheet.replaceChildren(h('div', { class: 'orig-trouble', role: 'alert' }, 'This page could not be shown.', h('button', { type: 'button', onclick: () => draw() }, 'Try again')));
    }
  }
  function tell() {
    const l = o.label(n); where.textContent = (l && l !== String(n) ? l + ' · ' : '') + `${n} of ${count}`;
    back.disabled = n <= 1; on.disabled = n >= count; less.disabled = zoom <= .6; more.disabled = zoom >= 2.4; whole.hidden = zoom === 1;
  }
  function size_(d) { zoom = d ? clamp(Math.round((zoom + d * .2) * 10) / 10, .6, 2.4) : 1; draw(null); }

  function go(to, top = 0) { to = clamp(to, 1, count); if (to === n && sheet.firstChild) return; n = to; o.onPage(n); draw(top); }
  // The page goes with the reader, but only when the reader comes to another one: until then it stays where you turned it.
  function follow(to) { if (scan || !to || to === followed) return; followed = to; if (to !== n) { n = to; draw(); } }
  function show(to, by) { if (to) { n = clamp(to, 1, count); } if (!open) { from = by || null; open = true; el.hidden = false; shape(); o.onOpen(true); } draw(); }
  function close() { if (!open || scan) return; const had = el.contains(document.activeElement); open = false; el.hidden = true; turnNo++; drawing?.cancel(); drawing = null; sheet.replaceChildren(); shape(); o.onOpen(false); if (had) o.onClose(from); }

  // ---- by key and by wheel ----
  const far = (d) => d > 0 ? stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 2 : stage.scrollTop <= 1;
  function roll(d) { if (far(d)) go(n + d, d); else stage.scrollBy({ top: d * stage.clientHeight * .86, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  function key(e) {                                // true when the key was for the printed page
    if (!open || e.altKey || e.ctrlKey || e.metaKey || !(scan || el.contains(e.target))) return false;
    const k = e.key, d = { ' ': e.shiftKey ? -1 : 1, PageDown: 1, PageUp: -1 }[k], side = { ArrowRight: 1, ArrowLeft: -1 }[k], up = { ArrowDown: 1, ArrowUp: -1 }[k];
    if (d) roll(d); else if (side) go(n + side); else if (up) stage.scrollBy({ top: up * 60 }); else if (k === 'Home') go(1); else if (k === 'End') go(count);
    else if (k === '+' || k === '=') size_(1); else if (k === '-') size_(-1); else if (k === 'Escape' && !scan) close(); else return false;
    return true;
  }
  let rolled = 0, at = 0;
  stage.addEventListener('wheel', (e) => { const d = Math.sign(e.deltaY), t = performance.now(); if (!d || e.ctrlKey || !far(d) || t - at < 420) { rolled = 0; return; } rolled += e.deltaY; if (Math.abs(rolled) >= 160) { rolled = 0; at = t; go(n + d, d); } }, { passive: true });

  let later = 0; const resize = () => { shape(); clearTimeout(later); later = setTimeout(() => draw(null), 120); };
  if (scan || o.open) { open = true; el.hidden = false; } shape(); tell();
  return { el, go, show, close, follow, key, resize, draw, get open() { return open; }, get page() { return n; }, get count() { return count; }, toggle(by, to) { if (open) close(); else show(to, by); },
    destroy() { dead = true; clearTimeout(later); drawing?.cancel(); const t = task; task = null; t && Promise.resolve(t).then((x) => x.destroy()).catch(() => {}); el.remove(); } };
}
