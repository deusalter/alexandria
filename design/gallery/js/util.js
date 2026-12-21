import { store } from './store.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);
export const attr = esc;

export const slug = s => String(s || '').toLowerCase().replace(/<[^>]+>/g, '').replace(/[`*_~]/g, '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'section';

export const fmtBytes = n => (!n ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
export const fmtDate = ms => { if (!ms) return ''; const d = new Date(ms); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toTimeString().slice(0, 5); };
export const roman = n => { const m = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let s = ''; for (const [v, r] of m) while (n >= v) { s += r; n -= v; } return s; };

const textCache = new Map();
export async function fetchText(src, fresh = false) {
  if (!fresh && textCache.has(src)) return textCache.get(src);
  const p = fetch(src, { cache: 'no-store' }).then(r => (r.ok ? r.text() : Promise.reject(new Error(r.status + ' ' + src))));
  textCache.set(src, p);
  p.catch(() => textCache.delete(src));
  return p;
}
export const clearTextCache = () => textCache.clear();

export const SURF_LABEL = {
  library: 'Library', reader: 'Reader', studio: 'Writing Studio', summon: 'Summoning', 'human-memory': 'Human Memory',
  'agent-memory': 'Agent Memory', discovery: 'Discovery', graph: 'Knowledge Graph', sheet: 'Front sheet', key: 'Key',
};
export const surfLabel = s => SURF_LABEL[s] || (s ? s.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Unassigned');

// Mark + note controls for any item. `info` is stored with the pick so "My picks" survives manifest changes.
export function markControls(id, info = {}) {
  const on = store.marked(id), note = store.note(id);
  const data = esc(JSON.stringify(info));
  return `<span class="mk" data-pick="${esc(id)}" data-info="${data}">` +
    `<button class="mk-dot${on ? ' on' : ''}" data-act="mark" title="Mark as a pick (M in the viewer)" aria-pressed="${on}"><i></i><span>${on ? 'marked' : 'mark'}</span></button>` +
    `<button class="mk-note${note ? ' has' : ''}" data-act="note" title="Write a private note">${note ? 'note ·' : 'note'}</button>` +
    `</span>`;
}
export function noteLine(id) {
  const n = store.note(id);
  return `<p class="pick-note" data-note-for="${esc(id)}"${n ? '' : ' hidden'}>${esc(n)}</p>`;
}

// <img> sized from the manifest so layout is stable before load; never upscaled past its pixels.
export function img(im, { cls = '', alt = '', eager = false, cap = true, sizes = '' } = {}) {
  if (!im) return '';
  const w = im.w || 1600, h = im.h || 1000;
  const cssW = Math.round(w / (im.density || 1));
  const style = cap ? ` style="max-width:${cssW}px"` : '';
  return `<img class="${cls}" src="${esc(im.src)}" width="${w}" height="${h}" alt="${esc(alt || im.caption || im.file || '')}"` +
    `${eager ? '' : ' loading="lazy"'} decoding="async"${style}${sizes}>`;
}

export function pathLine(src, w, h) {
  return `<span class="path"><a href="${esc(src)}" target="_blank" rel="noopener">${esc(src.replace(/^\/design\//, ''))}</a>${w ? ` <span class="px">${w}×${h}</span>` : ''}</span>`;
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
