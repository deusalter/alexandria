// A source as a line of a bibliography that can be written in. Every part stands where it will be printed; a part that is
// missing is a gap with its name in it. Knows CSL-JSON, not the server.
import { h } from '../js/dom.js';

const NAMES = new Set(['author', 'editor', 'translator']), DATES = new Set(['issued', 'accessed']);
export const PART = { author: 'author', editor: 'editor', translator: 'translator', title: 'title', 'container-title': 'journal', edition: 'edition', volume: 'volume', issue: 'number', page: 'pages', 'publisher-place': 'place', publisher: 'publisher', issued: 'year', DOI: 'DOI', URL: 'address', accessed: 'visited', genre: 'kind of thesis' };
// How each kind is set: words between the parts, and the parts. need: what a printed entry cannot do without. more: what it may have.
const BOOK = { set: ['author', '. ', 'title', '. ', ['Translated by ', 'translator', '. '], ['Edited by ', 'editor', '. '], [null, 'edition', ' ed. '], 'publisher-place', ': ', 'publisher', ', ', 'issued', '.'], need: ['author', 'title', 'publisher-place', 'publisher', 'issued'], more: ['translator', 'editor', 'edition'] };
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
  return field === 'page' ? String(v).replace(/(\d)\s*-\s*(?=\d)/g, '$1–') : String(v);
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

// change(field, value, urgent) -> false when it could not be kept: a part was written, or emptied (null). The line is never built anew
// under your hands. -> { el, open(field), write(field, text) for words that are not kept yet, now(source) when it is kept, left() -> what could not be, commit(urgent) }
export function makeEntry(source, { change, done }) {
  const kind = kindOf(source), form = KINDS[kind], el = h('div', { class: 'src-entry', role: 'group', 'aria-label': 'The source' }), asked = new Set(), dirty = new Set(), failed = new Set(), going = new Map(); let kept = source;
  const part = (f) => {
    const was = () => wordsOf(source, f), name = partName(kind, f);
    const x = h('span', { class: 'part part-' + f + (was() ? '' : ' gap'), contenteditable: 'plaintext-only', role: 'textbox', spellcheck: 'false', 'aria-label': name, 'data-name': name, 'data-field': f });
    x.textContent = was(); const keep = (urgent = false) => {
      if (!dirty.has(f) && !failed.has(f)) return;
      dirty.delete(f);
      const t = x.textContent.replace(/\s+/g, ' ').trim(); x.classList.toggle('gap', !t); if (t === was() && !failed.has(f)) { if (x.textContent !== t) x.textContent = t; return; }
      const v = readPart(source, f, t); failed.delete(f); going.set(f, v); source = { ...source, [f]: v }; stops(); Promise.resolve(change(f, v, urgent)).then((ok) => { if (going.get(f) !== v) return; going.delete(f); if (ok === false) failed.add(f); });
    };
    x._keep = keep;
    x.addEventListener('input', () => { dirty.add(f); if (!x.textContent.trim()) x.textContent = ''; x.classList.toggle('gap', !x.textContent); });
    x.addEventListener('blur', () => keep(false));
    x.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); keep(false); done?.(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dirty.delete(f); if (failed.delete(f)) source = { ...source, [f]: kept[f] }; stops(); x.textContent = was(); x.classList.toggle('gap', !was()); done?.(); } });
    return x;
  };
  // What you wrote in a part counts when you leave it, and also when the window closes or the panel goes while you are in it.
  const commit = (urgent = false) => {
    for (const f of [...dirty]) el.querySelector(`[data-field="${f}"]`)?._keep?.(urgent);
  };
  // “Frances A.” already ends in the full stop that would follow it.
  const stops = (line = el) => line.querySelectorAll('.stop').forEach((x) => { x.textContent = /[.?!]$/.test(wordsOf(source, x.dataset.after)) ? '' : '.'; });
  function draw() {
    const line = h('p', { class: 'src-line' }); let last = '';
    const say = (t) => { if (!line.childNodes.length) t = t.replace(/^[.,:\s]+/, ''); const stop = last && t[0] === '.'; if (stop) line.append(h('span', { class: 'stop', 'data-after': last }, '.')); line.append(stop ? t.slice(1) : t); last = ''; };
    // An editor stands in for an author; the author can still be added.
    const without = (f) => f === 'author' && !has(source, f) && has(source, 'editor') && !asked.has(f);
    for (const x of form.set) {
      if (Array.isArray(x)) { const [a, f, b] = x; if (has(source, f) || asked.has(f)) { line.append(h('span', null, a || '', part(f), b || '')); last = ''; } }
      else if (form.need.includes(x) || form.more.includes(x)) { if (form.need.includes(x) && !without(x) || has(source, x) || asked.has(x)) { line.append(part(x)); last = x; } } else say(x);
    }
    stops(line); const more = [...form.need.filter(without), ...form.more].filter((f) => !has(source, f) && !asked.has(f)); el.replaceChildren(line, more.length ? h('div', { class: 'src-more' }, more.map((f) => h('button', { type: 'button', onclick: () => { commit(); asked.add(f); draw(); open(f); } }, partName(kind, f)))) : '');
  }
  function open(f) { const x = (f && el.querySelector(`[data-field="${f}"]`)) || el.querySelector('.gap') || el.querySelector('.part'); x?.focus({ preventScroll: true }); if (x?.textContent) getSelection().selectAllChildren(x); }
  const write = (f, text, gentle = false) => {
    if (gentle && (dirty.has(f) || going.has(f))) return;   // you have written something newer there
    source = { ...source, [f]: readPart(source, f, text) }; if (!el.querySelector(`[data-field="${f}"]`)) { asked.add(f); draw(); } const x = el.querySelector(`[data-field="${f}"]`); if (x) { x.textContent = text; x.classList.toggle('gap', !text); failed.add(f); if (x === document.activeElement) { getSelection().selectAllChildren(x); getSelection().collapseToEnd(); } }
  };
  // What the archive made of it is shown, but not in the part you are writing in, nor over words not kept yet.
  const now = (s) => { kept = s; source = { ...s, ...Object.fromEntries(going) }; for (const x of el.querySelectorAll('.part')) { const f = x.dataset.field; if (x === document.activeElement || failed.has(f)) continue; const t = wordsOf(source, f); if (x.textContent !== t) x.textContent = t; x.classList.toggle('gap', !t); } stops(); };
  const left = () => [...failed].map((f) => [f, el.querySelector(`[data-field="${f}"]`)?.textContent || '']).filter(([, t]) => t);
  draw(); return { el, open, write, now, left, commit };
}
