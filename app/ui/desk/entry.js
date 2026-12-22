// A source as a line of a bibliography that can be written in. Every part stands where it will be printed; a part that is
// missing is a gap with its name in it. Knows CSL-JSON, not the server.
import { h } from '../js/dom.js';

const NAMES = new Set(['author', 'editor', 'translator']), DATES = new Set(['issued', 'accessed']);
export const PART = { author: 'author', editor: 'editor', translator: 'translator', title: 'title', 'container-title': 'journal', edition: 'edition', volume: 'volume', issue: 'number', page: 'pages', 'publisher-place': 'place', publisher: 'publisher', issued: 'year', DOI: 'DOI', URL: 'address', accessed: 'visited', genre: 'kind of thesis' };
// How each kind is set: words between the parts, and the parts. need: what a printed entry cannot do without. more: what it may have.
const BOOK = { set: ['author', '. ', 'title', '. ', ['translated by ', 'translator', '. '], ['edited by ', 'editor', '. '], [null, 'edition', ' ed. '], 'publisher-place', ': ', 'publisher', ', ', 'issued', '.'], need: ['author', 'title', 'publisher-place', 'publisher', 'issued'], more: ['translator', 'editor', 'edition'] };
export const KINDS = {
  book: { name: 'Book', ...BOOK },
  'article-journal': { name: 'Article', set: ['author', '. “', 'title', '.” ', 'container-title', ' ', 'volume', [', no. ', 'issue', null], ' (', 'issued', '): ', 'page', '.', [' https://doi.org/', 'DOI', null]], need: ['author', 'title', 'container-title', 'volume', 'issued', 'page'], more: ['issue', 'DOI'] },
  chapter: { name: 'Chapter', set: ['author', '. “', 'title', '.” In ', 'container-title', [', edited by ', 'editor', null], ', ', 'page', '. ', 'publisher-place', ': ', 'publisher', ', ', 'issued', '.'], need: ['author', 'title', 'container-title', 'page', 'publisher-place', 'publisher', 'issued'], more: ['editor'], called: { 'container-title': 'book' } },
  webpage: { name: 'Web page', set: ['author', '. “', 'title', '.” ', 'container-title', '. ', 'issued', '. ', ['Visited ', 'accessed', '. '], 'URL', '.'], need: ['title', 'container-title', 'URL', 'issued'], more: ['author', 'accessed'], called: { 'container-title': 'site' } },
  thesis: { name: 'Thesis', set: ['author', '. “', 'title', '.” ', 'genre', ', ', 'publisher', ', ', 'issued', '.'], need: ['author', 'title', 'publisher', 'issued', 'genre'], more: [], called: { publisher: 'university' } },
};
const ALIKE = { 'article-magazine': 'article-journal', 'article-newspaper': 'article-journal', article: 'article-journal', 'paper-conference': 'chapter', entry: 'chapter', 'entry-encyclopedia': 'chapter', 'entry-dictionary': 'chapter', post: 'webpage', 'post-weblog': 'webpage' };
export const kindOf = (s) => KINDS[s.type] ? s.type : ALIKE[s.type] || 'book';

// ---- a part as words, and back ----
const person = (n) => n.literal || [[n['non-dropping-particle'], n.family].filter(Boolean).join(' '), [n.given, n['dropping-particle']].filter(Boolean).join(' '), n.suffix].filter(Boolean).join(', ');
export function wordsOf(s, field) {
  const v = s[field]; if (v == null) return '';
  if (NAMES.has(field)) return v.map(person).join('; ');
  if (DATES.has(field)) { const p = v['date-parts']?.[0]; if (!p?.length) return v.literal || v.raw || ''; return p[0] < 0 ? `${-p[0]} BC` : field === 'accessed' ? p.join('-') : String(p[0]); }
  return String(v);
}
const readPerson = (t, was) => { const same = was?.find((n) => person(n) === t); if (same) return same; const [family, given, suffix] = t.split(',').map((x) => x.trim()); if (given) return { family, given, ...(suffix ? { suffix } : {}) }; const w = t.split(/\s+/); return w.length < 2 ? { literal: t } : { family: w.at(-1), given: w.slice(0, -1).join(' ') }; };
export function readPart(s, field, text) {
  const t = text.replace(/\s+/g, ' ').trim(); if (!t) return null;
  if (NAMES.has(field)) return t.split(/\s*;\s*|\s+and\s+(?=[^;]*$)/).filter(Boolean).map((x) => readPerson(x, s[field]));
  if (DATES.has(field)) { const bc = /^(\d+)\s*b\.?\s*c/i.exec(t), n = bc ? -bc[1] : /^-?\d{1,4}$/.test(t) ? Number(t) : null; if (n != null) return { 'date-parts': [[n, ...(s[field]?.['date-parts']?.[0] || []).slice(1)]] }; const full = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(t); return full ? { 'date-parts': [full.slice(1).filter(Boolean).map(Number)] } : { literal: t }; }
  if (field === 'DOI') return t.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '');
  return t;
}
export const partName = (kind, field) => KINDS[kind].called?.[field] || PART[field] || field;
const has = (s, f) => !!wordsOf(s, f).trim();
// An editor stands in for an author, as in print.
export const missingIn = (s) => { const k = kindOf(s); return KINDS[k].need.filter((f) => !has(s, f) && !(f === 'author' && has(s, 'editor'))).map((f) => partName(k, f)); };

// change(field, value): a part was written, or emptied (null). -> { el, open(field), write(field, text) }
export function makeEntry(source, { change, done }) {
  const kind = kindOf(source), form = KINDS[kind], el = h('div', { class: 'src-entry', role: 'group', 'aria-label': 'The source' }), asked = new Set();
  const part = (f) => {
    const was = wordsOf(source, f), name = partName(kind, f); let shut = false;
    const x = h('span', { class: 'part part-' + f + (was ? '' : ' gap'), contenteditable: 'plaintext-only', role: 'textbox', spellcheck: 'false', 'aria-label': name, 'data-name': name, 'data-field': f });
    x.textContent = was; const keep = () => { if (shut) return; const t = x.textContent.replace(/\s+/g, ' ').trim(); x.classList.toggle('gap', !t); if (t === was) { x.textContent = was; return; } shut = true; Promise.resolve(change(f, readPart(source, f, t))).then((ok) => { if (ok === false) shut = false; }); };
    x.addEventListener('input', () => { if (!x.textContent.trim()) x.textContent = ''; x.classList.toggle('gap', !x.textContent); });
    x.addEventListener('blur', keep);
    x.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); keep(); done?.(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); x.textContent = was; x.classList.toggle('gap', !was); done?.(); } });
    return x;
  };
  function draw() {
    const line = h('p', { class: 'src-line' }); let last = '';
    // “Frances A.” already ends in the full stop that would follow it.
    const say = (t) => { line.append(/[.?!]$/.test(last) && t[0] === '.' ? t.slice(1) : t); last = ''; };
    for (const x of form.set) {
      if (Array.isArray(x)) { const [a, f, b] = x; if (has(source, f) || asked.has(f)) { line.append(h('span', null, a || '', part(f), b || '')); last = ''; } }
      else if (form.need.includes(x) || form.more.includes(x)) { if (form.need.includes(x) || has(source, x) || asked.has(x)) { line.append(part(x)); last = wordsOf(source, x); } } else say(x);
    }
    const more = form.more.filter((f) => !has(source, f) && !asked.has(f)); el.replaceChildren(line, more.length ? h('div', { class: 'src-more' }, more.map((f) => h('button', { type: 'button', onclick: () => { asked.add(f); draw(); open(f); } }, partName(kind, f)))) : '');
  }
  function open(f) { const x = (f && el.querySelector(`[data-field="${f}"]`)) || el.querySelector('.gap') || el.querySelector('.part'); x?.focus({ preventScroll: true }); if (x?.textContent) getSelection().selectAllChildren(x); }
  const write = (f, text) => { if (!el.querySelector(`[data-field="${f}"]`)) { asked.add(f); draw(); } const x = el.querySelector(`[data-field="${f}"]`); if (x) { x.textContent = text; x.classList.toggle('gap', !text); } };
  draw(); return { el, open, write };
}
