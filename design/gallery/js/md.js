import { marked } from '/design/shared/vendor/marked.esm.js';
import { slug, esc, fetchText } from './util.js';

marked.setOptions({ gfm: true, breaks: false });

const dirOf = src => src.replace(/[^/]*$/, '');

function resolve(base, href) {
  if (!href || /^(https?:|mailto:|data:|#|\/)/i.test(href)) return href;
  try { return new URL(href, 'http://x' + base).pathname + (href.match(/[?#].*$/)?.[0] || ''); } catch { return href; }
}

// Markdown → HTML string, with relative links and images resolved against `src`.
export function renderMarkdown(text, src = '/design/', { idPrefix = '', shiftHeadings = 0 } = {}) {
  const base = dirOf(src);
  const html = marked.parse(String(text || '').replace(/^﻿/, ''));
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const root = tpl.content;
  const used = new Set();
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(hh => {
    let id = idPrefix + slug(hh.textContent);
    let n = 2; const b = id;
    while (used.has(id)) id = b + '-' + n++;
    used.add(id); hh.id = id;
    if (shiftHeadings) {
      const lvl = Math.min(6, +hh.tagName[1] + shiftHeadings);
      const nh = document.createElement('h' + lvl);
      nh.id = hh.id; nh.innerHTML = hh.innerHTML; hh.replaceWith(nh);
    }
  });
  root.querySelectorAll('img').forEach(im => {
    const s = resolve(base, im.getAttribute('src'));
    im.setAttribute('src', s);
    im.setAttribute('loading', 'lazy');
    im.setAttribute('decoding', 'async');
    im.dataset.lb = 'md';
    im.dataset.cap = im.getAttribute('alt') || '';
  });
  root.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href');
    if (/^https?:/i.test(href)) { a.target = '_blank'; a.rel = 'noopener'; return; }
    if (href.startsWith('#')) { a.setAttribute('href', 'javascript:void 0'); a.dataset.anchor = idPrefix + slug(decodeURIComponent(href.slice(1))); return; }
    const r = resolve(base, href);
    if (/\.(md|markdown)(#.*)?$/i.test(r) && r.startsWith('/design/')) a.setAttribute('href', '#/doc' + r.replace(/#.*$/, ''));
    else if (/\.(png|jpe?g|webp|gif|avif)$/i.test(r)) { a.setAttribute('href', r); a.dataset.lbLink = r; }
    else { a.setAttribute('href', r); a.target = '_blank'; a.rel = 'noopener'; }
  });
  root.querySelectorAll('table').forEach(t => {
    const w = document.createElement('div'); w.className = 'md-table'; t.replaceWith(w); w.appendChild(t);
  });
  const div = document.createElement('div');
  div.appendChild(root);
  return div.innerHTML;
}

export function tocFrom(el, levels = 'h2,h3') {
  const items = [...el.querySelectorAll(levels)].filter(h => h.id);
  if (items.length < 3) return '';
  return `<nav class="toc"><p class="lbl">Contents</p><ol>` + items.map(h =>
    `<li class="t-${h.tagName.toLowerCase()}"><a href="javascript:void 0" data-anchor="${esc(h.id)}">${esc(h.textContent.replace(/¶$/, ''))}</a></li>`).join('') + `</ol></nav>`;
}

export async function mdInto(el, src, opts = {}) {
  el.innerHTML = `<p class="loading">Reading ${esc(src.replace(/^\/design\//, ''))}…</p>`;
  try {
    const text = await fetchText(src);
    el.innerHTML = renderMarkdown(text, src, opts);
    return text;
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not read <code>${esc(src)}</code> (${esc(e.message)}).</p>`;
    return null;
  }
}

// Split markdown into `## ` sections (outside code fences). Returns [{heading, level, body, start}].
export function splitSections(text, level = 2) {
  const lines = String(text || '').split(/\r?\n/);
  const out = []; let cur = { heading: '', body: [] }; let fence = false;
  const re = new RegExp('^#{' + level + '}\\s+(.+?)\\s*#*\\s*$');
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && re.exec(line);
    if (m) { out.push(cur); cur = { heading: m[1].trim(), body: [] }; continue; }
    cur.body.push(line);
  }
  out.push(cur);
  return out.map(s => ({ heading: s.heading, body: s.body.join('\n') }));
}
