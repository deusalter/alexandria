/* Small helpers for drawing: elements, escaped text, light Markdown, and shortening prose at a sentence. */
import { inlineMarkdownHtml } from './plain-markdown.js';
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (tag === 'textarea' || tag === 'input') el.dir = 'auto'; // what you write runs the way of its first letter
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') { for (const p in v) if (v[p] != null) { if (p.startsWith('--')) el.style.setProperty(p, String(v[p])); else el.style[p] = v[p]; } }
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
/** The same for a drawing: an element of an SVG. */
export const shape = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
/** A slow wander, the same every time for the same seed. */
export const wander = (seed) => { const r = (n) => { const q = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return q - Math.floor(q); }; return (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return (r(i) * (1 - u) + r(i + 1) * u) * 2 - 1; }; };
const sheets = new Map(), ORDER = ['errands', 'two'];
/** The looks of what is fetched only when it is opened: css/<name>.css, put before another sheet, and those of ORDER in that
    order whichever comes first. Resolves when they hold. */
export function looks(name, before = 'search') {
  if (!sheets.has(name)) sheets.set(name, new Promise((done, fail) => {
    const link = h('link', { rel: 'stylesheet', href: `css/${name}.css`, onload: done });
    link.onerror = () => { link.remove(); sheets.delete(name); fail(new Error(`css/${name}.css did not come`)); };
    const after = ORDER.includes(name) ? ORDER.slice(ORDER.indexOf(name) + 1) : [];
    document.querySelector([...after, before].map(x => `link[href="css/${x}.css"], link[data-lazy="css/${x}.css"]`).join()).before(link);
  }));
  return sheets.get(name);
}
/** The open page, and whatever of it the left bar has taken in (#rail-here). */
export const PAGE = '#main, #rail-here';
export const pageRoots = () => ['main', 'rail-here'].map(id => document.getElementById(id)).filter(Boolean);
export const inPage = el => Boolean(el?.closest?.(PAGE));
export const pageAll = sel => pageRoots().flatMap(r => [...r.querySelectorAll(sel)]);
export const pageOne = sel => { for (const r of pageRoots()) { const el = r.querySelector(sel); if (el) return el; } return null; };
/** What had the focus, or once its place has been drawn again what stands there now: the same kind of thing, saying the same. */
export function twin(el) {
  if (!el || el.isConnected) return el || null;
  const says = x => x.tagName + (x.getAttribute('aria-label') || x.id || x.textContent).trim();
  const all = pageAll(el.tagName), to = el.getAttribute('href');
  return all.find(x => says(x) === says(el))
    || (to && all.find(x => x.getAttribute('href') === to && x.className === el.className))
    || (el.closest?.('.lib-flap') && ['.lib-flap-open', '.lib-about', '.lib-flap-close'].map(s => el.matches(s) && pageOne('.lib-flap ' + s)).find(Boolean))
    || null; // a count in a link may be another one now
}
/** A picture out of the archive. Its address wants the secret of this run, which an <img> cannot send, so it is fetched. */
export function picture(src, attrs) {
  const img = h('img', { alt: '', ...attrs }), load = window.__alexandriaLoadImage;
  if (load) load(img, src); else img.src = src;
  return img;
}
/** A picture whose file is there and is none, or did not come: words stand in its place, and not the browser's torn leaf. It comes
    back by itself when it is mended. */
export function orWords(img, name = '') {
  const said = h('span', { class: 'pic-lost', 'data-x': '' }, `This picture could not be shown${name ? ': ' + name : '.'}`);
  let lost = false;
  // A moment later: whoever asked for it may put something else in its place (a card on a canvas waits for its picture).
  img.addEventListener('error', () => { lost = img.hidden = true; setTimeout(() => { if (lost && img.parentNode) img.after(said); }); });
  img.addEventListener('load', () => { lost = img.hidden = false; said.remove(); });
  return img;
}
/** Some of your words or a book's, short enough to hear, in quotation marks. */
export function quoted(words, most = 90) {
  const text = String(words || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
  return '“' + (text.length > most ? text.slice(0, most).replace(/\s+\S*$/, '') + ' …' : text) + '”';
}
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** An agent's straight quotes as a book sets them. For drawing only: what is stored stays as it was written. */
export const curly = s => String(s ?? '').replace(/(^|[\s([{“‘—–-])"(?=\S)/g, '$1“').replace(/"/g, '”').replace(/(^|[\s([{“—–-])'(?=\S)/g, '$1‘').replace(/'/g, '’');
// Light markdown, as in the corpus and in an agent's answer: bold and italic as such, no raw Markdown signs.
export const md = s => inlineMarkdownHtml(s, { ellipsis: false });

// Split long prose cleanly at a sentence or clause boundary (never mid-word, never with "…").
export function lead(s, n) {
  s = String(s || '').trim();
  const w = s.split(/\s+/);
  if (w.length <= n) return { lead: s, rest: '' };
  const re = /[.!?]["”’')\]]*(?=\s+|$)/g;
  let best = -1, first = -1, m;
  while ((m = re.exec(s))) {
    const end = m.index + m[0].length, wc = s.slice(0, end).trim().split(/\s+/).length;
    if (first < 0) first = end;
    if (wc <= n + 8) best = end;
    else break;
  }
  if (best < 0 || s.slice(0, best).trim().split(/\s+/).length < 8) {
    const cre = /[;:—–](?=\s+|$)/g; let cb = -1;
    while ((m = cre.exec(s))) { const end = m.index + m[0].length, wc = s.slice(0, end).trim().split(/\s+/).length; if (wc >= 8 && wc <= n + 8) cb = end; }
    if (cb > 0) best = cb;
    else if (first > 0 && s.slice(0, first).trim().split(/\s+/).length <= n + 24) best = first;
  }
  if (best <= 0 || best >= s.length) return { lead: s, rest: '' };
  const l = s.slice(0, best).trim(), r = s.slice(best).trim();
  return r ? { lead: l, rest: r } : { lead: s, rest: '' };
}
