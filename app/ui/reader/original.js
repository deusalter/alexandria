// The page as it was printed, for a book that came as a PDF: a second leaf beside its words. A scan has no words, and
// there the printed pages are the book. Knows neither the server nor pdf.js: `file` brings the document.
import { h } from './set.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), LETTER = { width: 612, height: 792 };

// o: { host, file: { scan, count, bring() -> pdf.js loading task, save() }, page, open, scale(), label(n), onPage(n), onOpen(yes), onClose(from) }
export function makeOriginal(o) {
  const { host, file } = o;
  let scan = !!file.scan;
  let count = Math.max(1, file.count || 1), n = clamp(o.page || 1, 1, count), zoom = 1, open = false, from = null, dead = false;
  let task = null, doc = null, drawing = null, turnNo = 0, size = null, followed = 0;
  const cropCache = new Map();   // pageNum -> Promise<HTMLCanvasElement> (LRU up to 3 pages)

  const sheet = h('div', { class: 'orig-sheet' }), stage = h('div', { class: 'orig-stage', tabindex: '0', role: 'group', 'aria-label': 'Printed page' }, sheet);
  const press = (cls, name, words, fn) => h('button', { type: 'button', class: cls, 'aria-label': name, title: name, onclick: fn }, words);
  const back = press('orig-back', 'Page before', '‹', () => go(n - 1)), on = press('orig-on', 'Page after', '›', () => go(n + 1)), where = h('span', { class: 'orig-n', role: 'status' });
  const less = press('orig-less', 'Smaller', '−', () => size_(-1)), more = press('orig-more', 'Larger', '+', () => size_(1)), whole = press('orig-fit', 'Fit', 'Fit', () => size_(0));
  const closeBtn = h('button', { type: 'button', class: 'orig-close', hidden: scan, onclick: () => close() }, 'Close');
  const el = h('aside', { class: 'original even', 'aria-label': 'The original', hidden: true }, stage,
    h('div', { class: 'orig-foot' }, h('div', { class: 'acts' }, back, where, on), h('div', { class: 'acts' }, whole, less, more),
      h('div', { class: 'acts far' }, h('button', { type: 'button', class: 'orig-file', onclick: () => file.save() }, 'Open PDF'), closeBtn)));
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
  let rolled = 0, rolledAt = -1e4, turnedDir = 0, lastWheelAt = -1e4, lastDelta = 0, trackpad = false, padLocked = false, pinchAcc = 0;
  el.addEventListener('wheel', (e) => {
    if (!open) return;
    if (e.ctrlKey) {
      e.preventDefault();
      const unit = [1, 16, 120][e.deltaMode] || 1;
      pinchAcc += e.deltaY * unit;
      if (Math.abs(pinchAcc) >= 24) { const step = pinchAcc < 0 ? 1 : -1; pinchAcc = 0; size_(step); }
      return;
    }
    if (!stage.contains(e.target)) return;
    const unit = [1, 32, stage.clientHeight || 600][e.deltaMode] || 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const horiz = Math.abs(dx) > Math.abs(dy);
    if (horiz) {
      if (stage.scrollWidth > stage.clientWidth + 2) return;
      e.preventDefault();
    } else if (!dy) return;
    const delta = horiz ? dx : dy;
    const d = delta > 0 ? 1 : -1, t = performance.now();
    if (!horiz && !far(d)) { rolled = 0; padLocked = false; return; }
    const gap = t - lastWheelAt, abs = Math.abs(delta), prevDir = lastDelta > 0 ? 1 : lastDelta < 0 ? -1 : 0, reversed = prevDir !== 0 && d !== prevDir;
    if (gap >= 360 || (gap >= 160 && (!padLocked || (Math.abs(lastDelta) <= 24 && abs >= Math.abs(lastDelta) * 1.4)))) { rolled = 0; trackpad = false; padLocked = false; lastDelta = 0; }
    const stepped = e.deltaMode !== 0 || (!horiz && e.deltaX === 0 && abs >= 80 && Number.isInteger(e.deltaY) && (abs % 50 === 0 || abs % 60 === 0) && (!lastDelta || gap >= 30));
    if (reversed) { rolled = 0; padLocked = false; }
    if (stepped && !trackpad) {
      lastWheelAt = t; lastDelta = delta; rolled = 0; rolledAt = t; turnedDir = d; padLocked = true;
      go(n + d, horiz ? 0 : d);
      return;
    }
    trackpad = true;
    const freshPush = padLocked && !reversed && gap > 90 && abs > Math.abs(lastDelta) * 1.6 && abs >= 24;
    if (freshPush) { padLocked = false; rolled = 0; }
    lastWheelAt = t; lastDelta = delta;
    if (padLocked) return;
    rolled += delta;
    const thresh = horiz ? 50 : 120;
    if (Math.abs(rolled) >= thresh && (d !== turnedDir || t - rolledAt > 220)) {
      rolled = 0; rolledAt = t; turnedDir = d; padLocked = true;
      go(n + d, horiz ? 0 : d);
    }
  }, { passive: false });

  function setScan(next) {
    const want = !!next;
    if (want === scan) return;
    scan = want;
    closeBtn.hidden = scan;
    shape();
    if (open) draw(null);
  }

  function renderPageCanvas(pageNum) {
    const p = clamp(pageNum || 1, 1, count);
    if (cropCache.has(p)) {
      const hit = cropCache.get(p);
      cropCache.delete(p);
      cropCache.set(p, hit);
      return hit;
    }
    const job = (async () => {
      const d = await bring();
      if (dead || !d) return null;
      const page = await d.getPage(clamp(p, 1, d.numPages || count));
      if (dead) return null;
      const base = page.getViewport({ scale: 1 });
      const targetW = Math.min(1400, Math.max(800, base.width * 2));
      const view = page.getViewport({ scale: targetW / Math.max(1, base.width) });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.floor(view.width));
      c.height = Math.max(1, Math.floor(view.height));
      await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: view }).promise;
      page.cleanup();
      return c;
    })().catch((e) => { cropCache.delete(p); throw e; });
    cropCache.set(p, job);
    while (cropCache.size > 3) {
      const oldest = cropCache.keys().next().value;
      cropCache.delete(oldest);
    }
    return job;
  }

  /** A picture on a printed page, as sharp as it is wide on the screen. box: left, top, right and bottom, in points. */
  async function part(pageNum, [x0, y0, x1, y1], width) {
    const d = await bring(); if (dead || !d) return null;
    const page = await d.getPage(clamp(pageNum, 1, d.numPages || count)); if (dead) return null;
    const scale = clamp(width * Math.min(globalThis.devicePixelRatio || 1, 2) / (x1 - x0), 1, 6), c = h('canvas', { width: Math.ceil((x1 - x0) * scale), height: Math.ceil((y1 - y0) * scale) });
    await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: page.getViewport({ scale, offsetX: -x0 * scale, offsetY: -y0 * scale }) }).promise; page.cleanup();
    // Its white is let through, so that by day it stands on whatever the leaf is; behind it there is white by night (page.css)
    const all = c.getContext('2d').getImageData(0, 0, c.width, c.height), px = all.data, own = h('canvas', { class: 'orig-page', width: c.width, height: c.height });
    for (let i = 0; i < px.length; i += 4) { const a = 255 - Math.min(px[i], px[i + 1], px[i + 2]); for (let k = 0; a && k < 3; k++) px[i + k] = 255 - (255 - px[i + k]) * 255 / a; px[i + 3] = a; }
    own.getContext('2d').putImageData(all, 0, 0); return own;
  }

  /** Draws a printed page into a leaf among the words while it is near, and lets it go when it is far. */
  const near = new IntersectionObserver((all) => { for (const { target, isIntersecting } of all) {
    if (!target.isConnected) { near.unobserve(target); continue; }
    if (!isIntersecting) { target.replaceChildren(); continue; }
    const box = target.dataset.part?.split(' ').map(Number);
    (box ? part(+target.dataset.leaf, box, target.clientWidth) : renderPageCanvas(+target.dataset.leaf)).then((c) => {
      if (dead || !c || !target.isConnected || target.firstChild) return;
      if (box) { target.replaceChildren(c); return; }
      const own = h('canvas', { class: 'orig-page', width: c.width, height: c.height }); own.getContext('2d', { alpha: false }).drawImage(c, 0, 0); target.replaceChildren(own);
    }).catch((e) => { if (dead) return; console.warn('The printed page could not be drawn:', e?.message); target.textContent = 'This page could not be shown.'; });
  } }, { root: host.querySelector('.page-run'), rootMargin: '60%' });

  async function crop(pageNum, box, fallbackFrac = 0.2) {
    if (dead) return null;
    const src = await renderPageCanvas(pageNum);
    if (dead || !src) return null;
    const hasBox = Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
    const nx = hasBox ? clamp(box[0], 0, 0.98) : 0.04;
    const ny = hasBox ? clamp(box[1], 0, 0.98) : clamp(fallbackFrac, 0.04, 0.86);
    const nw = hasBox ? clamp(box[2], 0.01, 1 - nx) : 0.92;
    const nh = hasBox ? clamp(box[3], 0.01, 1 - ny) : 0.08;
    const padX = hasBox ? Math.max(0.09, nw * 0.7) : 0;
    const padY = hasBox ? Math.max(0.008, nh * 0.42) : 0.015;
    const cx = clamp(nx - padX, 0, 0.95);
    const cy = clamp(ny - padY, 0, 0.95);
    const cw = clamp(nx + nw + padX - cx, Math.min(0.26, 1 - cx), 1 - cx);
    const ch = clamp(ny + nh + padY - cy, Math.min(0.04, 1 - cy), 1 - cy);
    const sx = Math.floor(cx * src.width), sy = Math.floor(cy * src.height);
    const sw = Math.max(8, Math.floor(cw * src.width)), sh = Math.max(8, Math.floor(ch * src.height));
    const maxW = 260, maxH = 68;
    const fitScale = Math.min(maxW / sw, maxH / sh, 1.15);
    const cssW = Math.max(72, Math.round(sw * fitScale)), cssH = Math.max(22, Math.round(sh * fitScale));
    const dots = Math.min(globalThis.devicePixelRatio || 1, 2);
    const out = h('canvas', { class: 'ocr-crop-img', width: Math.max(1, Math.round(cssW * dots)), height: Math.max(1, Math.round(cssH * dots)) });
    out.style.width = cssW + 'px';
    out.style.height = cssH + 'px';
    const ctx2d = out.getContext('2d', { alpha: false });
    ctx2d.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
    if (hasBox && nw < 0.55) {
      const rx = ((nx - cx) / cw) * out.width;
      const rw = (nw / cw) * out.width;
      const ry = Math.min(out.height - 2 * dots, ((ny + nh - cy) / ch) * out.height + 2 * dots);
      const accent = getComputedStyle(host).getPropertyValue('--accent').trim() || 'rgba(160, 48, 32, 0.72)';
      ctx2d.globalAlpha = 0.75;
      ctx2d.fillStyle = accent;
      ctx2d.fillRect(rx, ry, rw, Math.max(1.5, 1.5 * dots));
      ctx2d.globalAlpha = 1;
    }
    return { canvas: out, width: cssW, height: cssH };
  }

  let later = 0; const resize = () => { shape(); clearTimeout(later); later = setTimeout(() => draw(null), 120); };
  if (scan || o.open) { open = true; el.hidden = false; } shape(); tell();
  return { el, go, show, close, follow, key, resize, draw, setScan, crop, leaves(col) { for (const b of col.querySelectorAll('.leaf-plate button')) near.observe(b); }, get open() { return open; }, get page() { return n; }, get count() { return count; }, toggle(by, to) { if (open) close(); else show(to, by); },
    destroy() { dead = true; near.disconnect(); clearTimeout(later); drawing?.cancel(); cropCache.clear(); const t = task; task = null; t && Promise.resolve(t).then((x) => x.destroy()).catch(() => {}); el.remove(); } };
}
