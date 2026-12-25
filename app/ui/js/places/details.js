/* What a book is called, whose it is and how it is bound, for you to put right. Every field keeps itself. */
import { A, api, coverOf, nameless, newCover, refresh } from '../archive.js';
import { marksGo } from '../adding.js';
import { emit } from '../bus.js';
import { keyed } from '../commands.js';
import { h, picture as pictureOf } from '../dom.js';
import { offer, takesBack } from '../mind/templates.js';
import { choice, markChoice, roam, toast } from '../pieces.js';
import { tell, youSay } from '../read.js';
import { behind, back, go, openTarget } from '../router.js';
import { capitals } from '../script.js';
import { state } from '../state.js';
import { currentTheme, slot } from '../themes.js';
import { yearOf } from '../years.js';
import { fitTitle, inHand } from './library.js';

const CLOTHS = Object.entries({ '#7E1F22': 'Oxblood', '#A3262F': 'Madder', '#B8431F': 'Vermilion', '#A8552D': 'Rust', '#C9952F': 'Ochre', '#D0AE45': 'Straw', '#7C7C38': 'Olive', '#55643A': 'Moss', '#2F4F3A': 'Forest', '#1F3B33': 'Bottle green', '#2A6A6F': 'Teal', '#4F827C': 'Verdigris',
  '#5C7C90': 'Slate', '#1F3F5F': 'Navy', '#27408B': 'Ultramarine', '#232A4D': 'Midnight', '#4B2A45': 'Plum', '#7A2340': 'Wine', '#9C8BA6': 'Lilac', '#C9B79A': 'Sand', '#E0D6C0': 'Linen', '#EDE6D6': 'Ivory', '#5A3A26': 'Tobacco', '#1A1817': 'Black' });
const list = s => s.split(',').map(x => x.trim()).filter(Boolean);
/** name, label, what stands in it, and what is written when it changes (null: it may not be empty). */
const FIELDS = [
  ['title', 'Title', w => w.title, v => (v ? { title: v } : null)],
  ['short', 'Short title', w => w.short, v => ({ short: v })],
  ['author', 'Author', w => w.author, v => ({ author: v })],
  ['translator', 'Translator', w => w.translator, v => ({ translator: v || null })],
  ['year', 'Year', w => w.yearLabel || w.year, v => yearOf(v)],
  ['language', 'Language', w => w.language, v => (v ? { language: v } : null)],
  ['edition', 'Edition', w => (w.edition === 'EPUB' ? '' : w.edition), v => ({ edition: v })],
  ['collections', 'Collections', w => (w.collections || []).join(', '), v => ({ collections: list(v) })],
  ['tags', 'Tags', w => (w.tags || []).join(', '), v => ({ tags: list(v) })],
  ['note', 'Your note', w => w.note, v => ({ note: v })],
];
const KEPT = ['title', 'short', 'author', 'authorSort', 'translator', 'year', 'yearLabel', 'language', 'edition', 'collections', 'tags', 'note', 'status', 'spineColor', 'binding'];
const reading = w => (/reading/i.test(w.status || '') ? 'reading' : w.status === 'read' ? 'read' : 'unread');
const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();
const light = c => { const n = parseInt(c.slice(1), 16); return (.3 * (n >> 16 & 255) + .59 * (n >> 8 & 255) + .11 * (n & 255)) > 140; };
function ocrLanguageLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'English';
  if (/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(s)) {
    try {
      const dn = new Intl.DisplayNames(['en'], { type: 'language' });
      const name = dn.of(s.replace(/_/g, '-').split('-')[0]);
      if (name) return name;
    } catch {}
  }
  return s;
}

/** For a theme that cannot draw one book alone. */
export function plainBook(el, ctx) {
  el._update = () => { const w = ctx.all[0], c = w.spineColor || '#7a6a58', picture = w.cover && w.binding !== 'cloth';
    el.replaceChildren(h('div', { class: 'det-book' + (light(c) ? ' light' : ''), style: { background: c } }, picture ? pictureOf(coverOf(w)) : [h('b', capitals(w.short || w.title), w.short || w.title), h('span', null, w.author)])); };
  el._update();
}

/** Takes a book off the shelf. It is in the archive's trash until you put it back. */
async function remove(w, button, fields, keepAll) {
  button.disabled = true; button.textContent = 'Removing…'; fields.inert = true;
  const stay = () => { button.disabled = fields.inert = false; button.textContent = 'Remove'; };
  if (!await keepAll()) { stay(); return; } // something you wrote is not kept yet, and says so
  try {
    const gone = await api('DELETE', '/api/works/' + encodeURIComponent(w.id));
    await refresh(); go('#library', { replace: true });
    toast(`Removed “${w.short || w.title}”.`, 12000, { label: 'Undo', run: () => putBack(gone.id) });
  } catch (e) { stay(); toast(e.message, 6000); }
}
export async function putBack(id) {
  try { const { work } = await api('POST', `/api/trash/${encodeURIComponent(id)}/restore`); await refresh(); if (state.route.surface === 'library') go('#library/' + work.id, { replace: true }); return work; } catch (e) { toast(e.message, 6000); return null; }
}

export function mountDetails(page, app, w) {
  const close = () => { const from = behind(); if (from && /^#library(\/|$)/.test(from.hash) && !from.hash.endsWith('/details')) back(); else go('#library/' + w.id, { replace: true }); };
  const shelf = h('div', { class: 'shelf', 'aria-hidden': 'true' }), strip = h('section', { class: 'lib-hand' }), fields = h('div', { class: 'det-fields' });
  page.classList.add('details');
  page.append(h('div', { class: 'lib-lead' }, h('h1', null, 'Details'), h('div', { class: 'lib-do' }, h('button', { type: 'button', class: 'word', ...keyed('Esc', 'Close'), onclick: close }, 'Close'))), h('div', { class: 'det-body' }, shelf, fields), strip);

  // ----- keeping -----
  let writing = Promise.resolve(); // one at a time, in the order you made them
  const everyCopy = () => new Set([w, A.get(w.id) || w]); // the books may have been read again since, while others were added
  const write = (patch, opts) => {
    const before = Object.fromEntries(Object.keys(patch).map(k => [k, w[k]]));
    for (const x of everyCopy()) Object.assign(x, patch); // every place shows it at once
    const done = writing.then(() => api('PATCH', '/api/works/' + encodeURIComponent(w.id), patch, opts)).then(({ work }) => {
      if (patch.status) youSay(w, patch.status);
      for (const x of everyCopy()) { for (const k of KEPT) if (k in work) x[k] = work[k]; nameless(x); tell(x); }
      emit('archive:changed', { changes: [{ kind: 'work', action: 'change', id: w.id }] }); draw();
    }, e => { for (const x of everyCopy()) for (const k in before) if (x[k] === patch[k]) x[k] = before[k]; throw e; });
    writing = done.catch(() => {}); return done;
  };
  const rows = [];
  function field([id, label, of, patchOf]) {
    const text = () => String(of(w) ?? '');
    const box = h('textarea', { id: 'det-' + id, placeholder: 'Add', autocomplete: 'off', spellcheck: String(id === 'note'), rows: id === 'note' ? 3 : 1 });
    const said = h('span', { class: 'det-said', role: 'status' });
    let kept = text(), was = kept, wait = 0;
    box.value = kept;
    const say = (words, name, run) => said.replaceChildren(words, ...(name ? [' ', h('button', { type: 'button', class: 'word', onclick: run }, name)] : []));
    /** Resolves to false when what you wrote could not be kept. */
    async function keep({ undone = false, ...opts } = {}) {
      clearTimeout(wait);
      const value = id === 'note' ? box.value : box.value.trim(); if (value === kept) return true;
      const patch = patchOf(value); if (!patch) return true; // emptied: it is put back when you leave it
      const before = kept; kept = value;
      try { await write(patch, opts); if (undone) say('Undone'); else say('Saved', 'Undo', () => { box.value = was; box.dispatchEvent(new Event('input')); keep({ undone: true }); box.focus(); }); return true; }
      catch (e) { if (kept === value) kept = before; if (said.isConnected) say('Not saved.', 'Try again', () => keep()); else toast(e.message, 6000); return false; }
    }
    // One line stays one line, whatever is pasted.
    const flat = () => { if (id === 'note' || !box.value.includes('\n')) return; const line = s => s.replace(/\s*\n\s*/g, ' '), at = line(box.value.slice(0, box.selectionEnd)).length; box.value = line(box.value); box.setSelectionRange(at, at); };
    box.addEventListener('focus', () => { was = kept; });
    box.addEventListener('input', () => { flat(); said.replaceChildren(); clearTimeout(wait); wait = setTimeout(keep, 900); });
    box.addEventListener('change', () => { if (!box.value.trim() && !patchOf('')) box.value = kept; keep(); });
    if (id !== 'note') box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); keep(); } });
    rows.push({ keep, follow: () => { if (document.activeElement !== box && box.value === kept) box.value = kept = text(); } });
    return h('div', { class: 'det-row' + (id === 'note' ? ' tall' : '') }, h('label', { for: 'det-' + id }, label), box, said, id === 'note' ? bookNames(box) : null);
  }
  /** An empty note of yours, once you are in it: the templates for a book lie under it. */
  function bookNames(box) {
    let given = null;
    const names = offer('book', {
      empty: () => !box.value.trim(),
      vars: () => ({ book: w.title, author: w.author, bookYear: w.yearLabel || w.year }),
      give: (text, at) => {
        box.value = text;
        given = box.value; // as the field holds it, which has one kind of line end
        box.focus();
        const to = text.slice(0, at).replace(/\r\n/g, '\n').length;
        box.setSelectionRange(to, to);
        box.dispatchEvent(new Event('input'));
      },
      back: () => box.focus(),
    });
    takesBack(box, () => given);
    const held = h('div', { class: 'det-names' }, names);
    box.addEventListener('input', () => {
      if (!names.hidden) held.style.minHeight = held.offsetHeight + 'px'; // what is below stays where it is while you write
      names.sync();
    });
    box.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && !box.value.trim() && names.first()) e.preventDefault(); });
    /* The column stands on its foot, so more in it would push your note up from under the pointer: from here on it keeps
       its top and grows downwards. The names then stay, so nothing moves under a press on something else. */
    box.addEventListener('focus', () => {
      if (held.parentElement.classList.contains('in')) return;
      const top = fields.offsetTop, left = fields.firstElementChild; // the rows beside keep their height too
      Object.assign(left.style, { height: left.offsetHeight + 'px', alignSelf: 'start' });
      Object.assign(fields.style, { top: top + 'px', bottom: 'auto', maxHeight: `calc(100% - ${top}px)` });
      held.parentElement.classList.add('in');
      addEventListener('resize', () => [fields, left].forEach(e => e.removeAttribute('style')), { once: true });
    });
    return held;
  }
  const row = (label, what) => h('div', { class: 'det-row' }, h('span', null, label), what);
  const set = async (patch, mark) => { mark(); try { await write(patch); } catch (e) { toast(e.message, 6000); draw(); } };
  const status = choice('Reading', [['unread', 'Not begun'], ['reading', 'Reading'], ['read', 'Read']], reading(w), id => set({ status: id }, () => markChoice(status, id)));
  const bound = () => (w.binding === 'cloth' ? 'cloth' : 'picture');
  const binding = choice('Cover', [['picture', 'Picture'], ['cloth', 'Cloth']], bound(), id => set({ binding: id }, () => markChoice(binding, id)));
  const pictures = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: () => { const [file] = pictures.files; pictures.value = ''; if (file) wearPicture(file); } });
  const another = h('button', { type: 'button', class: 'word', onclick: () => pictures.click() });
  async function wearPicture(file) {
    another.disabled = true;
    try {
      const { work } = await api('PUT', `/api/works/${encodeURIComponent(w.id)}/cover`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
      for (const x of everyCopy()) Object.assign(x, { cover: work.cover, spineColor: work.spineColor, coverLost: false }); newCover(w); await write({ binding: 'picture' });
    } catch (e) { toast(e.message, 6000); }
    another.disabled = false; if (document.activeElement === document.body) another.focus({ preventScroll: true }); draw();
  }
  const dye = c => set({ spineColor: c }, () => markChoice(cloth, c));
  const cloth = h('div', { class: 'det-cloth', role: 'radiogroup', 'aria-label': 'Cloth' }); roam(cloth, dye);
  let came = null; // a colour that is none of the cloths: the file's own, or your picture's
  function dyes() {
    const known = CLOTHS.find(([c]) => same(c, w.spineColor)), other = !known && w.spineColor;
    if (!cloth.firstChild || (other && !same(other, came))) { came = other || came;
      cloth.replaceChildren(...[...(came ? [[came, 'As it came']] : []), ...CLOTHS].map(([c, name]) => h('button', { type: 'button', role: 'radio', 'data-id': c, 'aria-label': name, title: name, style: { '--dye': c }, onclick: () => dye(c) }))); }
    markChoice(cloth, known ? known[0] : other ? came : null); if (!w.spineColor) cloth.firstChild.tabIndex = 0;
  }
  const made = FIELDS.map(field), clothRow = row('Cloth', cloth), dyed = () => { dyes(); clothRow.firstChild.textContent = w.cover && w.binding !== 'cloth' ? 'Spine' : 'Cloth'; }; // behind a picture only the spine is seen
  const ocrRow = w.machineReading ? row('Text', h('span', { class: 'det-val' }, 'Read by a machine · ' + ocrLanguageLabel(w.ocr?.language || w.language))) : null;
  // Chapters an earlier version of the app left out, which came since. They can go again, and come back once more.
  const addedRow = row('Added later');
  function sayAdded() {
    const came = (A.get(w.id) || w).addedLater?.texts || []; addedRow.hidden = !came.length;
    addedRow.replaceChildren(addedRow.firstChild, h('div', { class: 'det-cover' }, came.map(t => h('a', { class: 'word', href: '#reader/' + t.id }, t.title)), h('button', { type: 'button', class: 'word', onclick: e => addedGo(e.target, 'DELETE') }, 'Take out')));
  }
  async function addedGo(button, how) {
    if (button) button.disabled = true;
    try { await writing; await api(how, `/api/works/${encodeURIComponent(w.id)}/added`); await refresh(); if (how === 'DELETE') toast('Taken out.', 12000, { label: 'Undo', run: () => addedGo(null, 'POST') }); }
    catch (e) { toast(e.message, 12000, how === 'POST' ? { label: 'Try again', run: () => addedGo(null, how) } : undefined); }
    if (page.isConnected) { sayAdded(); (button ? status.querySelector('[tabindex="0"]') : addedRow.querySelector('button'))?.focus({ preventScroll: true }); }
  }
  sayAdded();
  // Marks that went to their words when the book was read in again.
  const moved = A.annotations.filter(a => a.was && a.workId === w.id).length;
  const movedRow = moved ? row('Marks', h('div', { class: 'det-cover' }, h('span', { class: 'det-val' }, `${moved.toLocaleString()} moved to ${moved === 1 ? 'its' : 'their'} words`), h('button', { type: 'button', class: 'word', onclick: async ({ target }) => { target.disabled = true; if (!await marksGo([w.id], 'back')) { target.disabled = false; target.focus(); } } }, 'Step back'))) : null;
  fields.append(h('div', null, made.slice(0, 7)), h('div', null, row('Reading', status), made.slice(7), ocrRow, addedRow, movedRow, row('Cover', h('div', { class: 'det-cover' }, binding, another, pictures)), clothRow));

  // ----- the book itself, bound as you say -----
  const U = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
  const ctx = { alone: true, all: [w], works: [w], groups: [{ name: '', ids: [w.id] }], selected: w.id, matches: null, select() {}, open: () => app.go(openTarget(w.id)), room: () => ({ row: shelf.clientHeight, case: shelf.clientHeight }) };
  const fit = () => page.style.setProperty('--book-w', Math.min(420 * U(), shelf.clientHeight - 160 * U()) * .66 + 'px');
  if (currentTheme().outlines) slot('shelf', shelf, ctx, plainBook); else plainBook(shelf, ctx);
  const removing = h('button', { type: 'button', class: 'word', onclick: () => remove(w, removing, fields, async () => { await writing; return keepAll(); }) }, 'Remove');
  const keepAll = async opts => (await Promise.all(rows.map(r => r.keep(opts)))).every(Boolean);
  function draw() {
    if (!page.isConnected) return;
    rows.forEach(r => r.follow()); dyed(); markChoice(status, reading(w)); binding.hidden = !w.cover; another.textContent = w.cover ? 'Another picture' : 'Choose a picture'; markChoice(binding, bound());
    if (shelf._update) shelf._update(ctx);
    // The buttons stay the same ones: one you are pressing must still be there when you let go.
    const [book, ways] = inHand({ ...w, note: '' }, ctx.open).filter(Boolean), way = strip.querySelector('.primary'); // your note stands in its field
    if (!way) { ways.append(removing); strip.append(book, ways); } else { strip.firstChild.replaceWith(book); way.ariaLabel = ways.querySelector('.primary').ariaLabel; if (way.textContent !== ways.textContent) way.textContent = ways.textContent; }
    fitTitle(strip);
  }
  fit(); draw();
  const size = new ResizeObserver(fit); size.observe(shelf);

  const leaving = () => keepAll({ keepalive: true });
  addEventListener('pagehide', leaving);
  app.onKey(['Escape'], close);
  return {
    destroy: () => { size.disconnect(); removeEventListener('pagehide', leaving); keepAll(); },
    focus: () => fields.querySelector('textarea'),
  };
}
