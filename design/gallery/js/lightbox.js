// The viewer: every image in the gallery opens here. Arrows step through the images of the current view,
// wheel/drag/+/-/0/1 zoom and pan (used for the very large exhibition contact sheets), M marks, N notes, Esc closes.
import { $, esc, markControls, noteLine } from './util.js';
import { store } from './store.js';

let items = [], idx = 0, el, stage, pic, scale = 1, fit = 1, tx = 0, ty = 0, natW = 0, natH = 0, dens = 1, base = 1, sheet = false;
let onClose = null, setHashParam = null;

export function initLightbox(opts) {
  setHashParam = opts.setHashParam;
  el = document.createElement('div');
  el.className = 'lb'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Image viewer');
  el.innerHTML = `
    <header class="lb-top"><p class="lb-label"></p><p class="lb-count"></p>
      <button class="lb-x" data-lb-act="close" title="Close (Esc)">Close <kbd>Esc</kbd></button></header>
    <div class="lb-stage"><img class="lb-img" alt="" draggable="false"><p class="lb-loading">Loading</p></div>
    <button class="lb-prev" data-lb-act="prev" title="Previous (←)" aria-label="Previous"><span>‹</span></button>
    <button class="lb-next" data-lb-act="next" title="Next (→)" aria-label="Next"><span>›</span></button>
    <footer class="lb-foot">
      <div class="lb-cap"></div>
      <div class="lb-meta"></div>
    </footer>`;
  document.body.appendChild(el);
  stage = $('.lb-stage', el); pic = $('.lb-img', el);
  pic.addEventListener('load', () => { el.classList.remove('is-loading'); natW = pic.naturalWidth; natH = pic.naturalHeight; reset(); meta(); });
  pic.addEventListener('error', () => { el.classList.remove('is-loading'); $('.lb-cap', el).insertAdjacentHTML('beforeend', '<p class="empty">This file could not be loaded.</p>'); });
  el.addEventListener('click', e => {
    const a = e.target.closest('[data-lb-act]'); if (!a) return;
    const act = a.dataset.lbAct;
    if (act === 'close') close(); else if (act === 'prev') step(-1); else if (act === 'next') step(1);
    else if (act === 'fit') reset(); else if (act === 'one') zoomTo(1, innerWidth / 2, innerHeight / 2);
  });
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    // A long sheet reads like a page: the wheel scrolls it, Ctrl/⌘ + wheel (or pinch) zooms. A picture zooms on the wheel.
    if (sheet && !e.ctrlKey && !e.metaKey) {
      const k = e.deltaMode ? 40 : 1;
      if (e.shiftKey) tx -= e.deltaY * k; else { tx -= e.deltaX * k; ty -= e.deltaY * k; }
      clamp(); apply(); return;
    }
    const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0015));
    zoomTo(scale * f, e.clientX, e.clientY);
  }, { passive: false });
  let drag = null;
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false }; stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    tx = drag.tx + dx; ty = drag.ty + dy; clamp(); apply();
  });
  stage.addEventListener('pointerup', e => {
    const d = drag; drag = null;
    if (d && !d.moved) {
      if (e.target === pic) { scale > base * 1.01 ? reset() : zoomTo(base >= 1 ? 2 : Math.min(base * 2, 1), e.clientX, e.clientY); }
      else close();
    }
  });
  addEventListener('resize', () => { if (!el.hidden) reset(); });
}

export const isOpen = () => el && !el.hidden;

function apply() {
  pic.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`;
  stage.classList.toggle('zoomed', scale > base * 1.01);
  const z = $('.lb-zoom', el); if (z) z.textContent = Math.round(scale * dens * 100) + '%';
}
// Keep the image on the stage: centred when it is smaller, never dragged or scrolled out of sight when larger.
function clamp() {
  const a = area(), w = natW * scale, h = natH * scale, m = 60;
  tx = w <= a.w ? (a.w - w) / 2 : Math.min(m, Math.max(a.w - w - m, tx));
  ty = h <= a.h ? (a.h - h) / 2 : Math.min(m, Math.max(a.h - h - m, ty));
}
function area() {
  const r = stage.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}
function reset() {
  if (!natW) return;
  const a = area();
  // Fit, but never enlarge past the image's own pixels (CSS-pixel size of HiDPI captures is half).
  const fitW = Math.min((a.w - 32) / natW, 1);
  fit = Math.min(fitW, (a.h - 16) / natH);
  if (fit <= 0) fit = 0.02;
  // A picture opens whole. A long sheet (more than two screens tall at full width) opens fitted to the width, from the top.
  sheet = natH * fitW > a.h * 2;
  base = sheet ? fitW : fit;
  scale = base;
  tx = (a.w - natW * scale) / 2;
  ty = sheet ? 8 : (a.h - natH * scale) / 2;
  el.classList.toggle('is-sheet', sheet);
  pic.style.width = natW + 'px'; pic.style.height = natH + 'px';
  apply();
}
function zoomTo(s, cx, cy) {
  const a = area();
  s = Math.max(fit, Math.min(s, 4));
  const px = cx - a.x, py = cy - a.y;
  tx = px - (px - tx) * (s / scale);
  ty = py - (py - ty) * (s / scale);
  scale = s; clamp(); apply();
}

function meta() {
  const it = items[idx]; if (!it) return;
  const w = natW || it.w, h = natH || it.h;
  $('.lb-meta', el).innerHTML =
    `<span class="path"><a href="${esc(it.src)}" target="_blank" rel="noopener">${esc(it.src.replace(/^\/design\//, 'design/'))}</a></span>` +
    (w ? `<span class="px">${w} × ${h} px${it.density === 2 ? ' · @2x' : ''}</span>` : '') +
    `<span class="lb-zoom" title="Zoom">${Math.round(scale * dens * 100)}%</span>` + (sheet ? `<span class="lb-hint">wheel scrolls · Ctrl + wheel zooms</span>` : '') +
    `<button data-lb-act="fit" title="Fit (0)">fit</button><button data-lb-act="one" title="Actual pixels (1)">1:1</button>` +
    `<a class="lb-orig" href="${esc(it.src)}" target="_blank" rel="noopener">open original ↗</a>` +
    markControls(it.pick || it.src, { label: it.label || '', caption: it.cap || '', thumb: it.src, href: location.hash.replace(/[?&]lb=[^&]*/, '') });
}

function show(i) {
  idx = (i + items.length) % items.length;
  const it = items[idx];
  el.classList.add('is-loading');
  natW = 0; natH = 0;
  dens = it.density || (/(@2x|[-_]2x|[-_]x2)\b/i.test(it.src) ? 2 : 1);
  pic.removeAttribute('style');
  pic.src = it.src;
  $('.lb-label', el).innerHTML = it.label ? esc(it.label) : '';
  $('.lb-count', el).textContent = items.length > 1 ? `${idx + 1} / ${items.length}` : '';
  $('.lb-cap', el).innerHTML = (it.cap ? `<p>${esc(it.cap)}</p>` : '') + noteLine(it.pick || it.src);
  el.classList.toggle('single', items.length < 2);
  meta();
  setHashParam?.('lb', it.src);
  // Warm the neighbours.
  [1, -1].forEach(d => { const n = items[(idx + d + items.length) % items.length]; if (n) { const p = new Image(); p.decoding = 'async'; p.src = n.src; } });
}

export function open(list, start = 0, closeCb) {
  items = list.filter(x => x && x.src); if (!items.length) return;
  onClose = closeCb || null;
  el.hidden = false; document.documentElement.classList.add('lb-open');
  show(Math.max(0, Math.min(start, items.length - 1)));
  $('.lb-x', el).focus({ preventScroll: true });
}
export function close() {
  if (!el || el.hidden) return;
  el.hidden = true; pic.removeAttribute('src'); document.documentElement.classList.remove('lb-open');
  setHashParam?.('lb', null);
  onClose?.();
}
export function step(d) { if (items.length > 1) show(idx + d); }
export function current() { return items[idx]; }

export function key(e) {
  if (el.hidden) return false;
  const k = e.key;
  if (e.target.closest?.('textarea,input')) return k === 'Escape' ? (e.target.blur(), true) : false;
  if (k === 'Escape') close();
  else if (k === 'ArrowRight' || k === 'ArrowDown' || k === ' ' ) step(1);
  else if (k === 'ArrowLeft' || k === 'ArrowUp') step(-1);
  else if (k === '+' || k === '=') zoomTo(scale * 1.4, innerWidth / 2, innerHeight / 2);
  else if (k === '-' || k === '_') zoomTo(scale / 1.4, innerWidth / 2, innerHeight / 2);
  else if (k === '0') reset();
  else if (k === '1') zoomTo(1, innerWidth / 2, innerHeight / 2);
  else if (k === 'm' || k === 'M') { const it = items[idx]; store.toggle(it.pick || it.src, { label: it.label || '', caption: it.cap || '', thumb: it.src, href: location.hash.replace(/[?&]lb=[^&]*/, '') }); meta(); }
  else if (k === 'n' || k === 'N') { const b = $('.lb-meta [data-act="note"]', el); b?.click(); }
  else return false;
  e.preventDefault();
  return true;
}
export function refreshMeta() { if (isOpen()) { meta(); const it = items[idx]; const n = $('.lb-cap .pick-note', el); if (n) { const t = store.note(it.pick || it.src); n.textContent = t; n.hidden = !t; } } }
