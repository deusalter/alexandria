/* Small helpers for drawing: elements, escaped text, light Markdown, and shortening prose at a sentence. */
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
/** What had the focus, or once its place has been drawn again what stands there now: the same kind of thing, saying the same. */
export function twin(el) {
  if (!el || el.isConnected) return el || null;
  const says = x => x.tagName + (x.getAttribute('aria-label') || x.id || x.textContent).trim();
  return [...document.querySelectorAll('#main ' + el.tagName)].find(x => says(x) === says(el)) || null;
}
/** A picture out of the archive. Its address wants the secret of this run, which an <img> cannot send, so it is fetched. */
export function picture(src, attrs) {
  const img = h('img', { alt: '', ...attrs }), load = window.__alexandriaLoadImage;
  if (load) load(img, src); else img.src = src;
  return img;
}
let sayTimer = null;
/** Speaks once, politely, to screen readers through the always-mounted status region. Nothing is drawn. */
export function announce(msg) {
  const el = document.getElementById('say');
  const text = String(msg || '').replace(/\s+/g, ' ').trim();
  if (!el || !text) return;
  clearTimeout(sayTimer);
  if (el.textContent === text) {
    el.textContent = '';
    sayTimer = setTimeout(() => { el.textContent = text; }, 20);
  } else {
    el.textContent = text;
  }
}
/** Some of your words or a book's, short enough to hear, in quotation marks. */
export function quoted(words, most = 90) {
  const text = String(words || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
  return '“' + (text.length > most ? text.slice(0, most).replace(/\s+\S*$/, '') + ' …' : text) + '”';
}
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** An agent's straight quotes as a book sets them. For drawing only: what is stored stays as it was written. */
export const curly = s => String(s ?? '').replace(/(^|[\s([{“‘—–-])"(?=\S)/g, '$1“').replace(/"/g, '”').replace(/(^|[\s([{“—–-])'(?=\S)/g, '$1‘').replace(/'/g, '’');
// Light markdown, as in the corpus and in an agent's answer: *italic* and **bold** only.
export const md = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');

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
