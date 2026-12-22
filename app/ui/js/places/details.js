/* What a book is called, whose it is and how it is bound, for you to put right. Every field keeps itself. */
import { api, coverOf, nameless, refresh } from '../archive.js';
import { emit } from '../bus.js';
import { h, picture as pictureOf } from '../dom.js';
import { choice, markChoice, roam, toast } from '../pieces.js';
import { behind, back, go, openTarget } from '../router.js';
import { state } from '../state.js';
import { currentTheme, slot } from '../themes.js';
import { yearOf } from '../years.js';
import { inHand } from './library.js';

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
const light = c => { const n = parseInt(c.slice(1), 16); return (.3 * (n >> 16 & 255) + .59 * (n >> 8 & 255) + .11 * (n & 255)) > 140; };

/** For a theme that cannot draw one book alone. */
function plainBook(el, ctx) {
  el._update = () => { const w = ctx.all[0], c = w.spineColor || '#7a6a58', picture = w.cover && w.binding !== 'cloth';
    el.replaceChildren(h('div', { class: 'det-book' + (light(c) ? ' light' : ''), style: { background: c } }, picture ? pictureOf(coverOf(w)) : [h('b', null, w.short || w.title), h('span', null, w.author)])); };
  el._update();
}

/** Takes a book off the shelf. It is in the archive's trash until you put it back. */
async function remove(w, button) {
  button.disabled = true; button.textContent = 'Removing…';
  try {
    const gone = await api('DELETE', '/api/works/' + encodeURIComponent(w.id));
    await refresh(); go('#library', { replace: true });
    toast(`Removed “${w.short || w.title}”.`, 12000, { label: 'Undo', run: () => putBack(gone.id) });
  } catch (e) { button.disabled = false; button.textContent = 'Remove'; toast(e.message, 6000); }
}
export async function putBack(id) {
  try { const { work } = await api('POST', `/api/trash/${encodeURIComponent(id)}/restore`); await refresh(); if (state.route.surface === 'library') go('#library/' + work.id, { replace: true }); return work; } catch (e) { toast(e.message, 6000); return null; }
}

export function mountDetails(page, app, w) {
  const close = () => { const from = behind(); if (from && /^#library(\/|$)/.test(from.hash) && !from.hash.endsWith('/details')) back(); else go('#library/' + w.id, { replace: true }); };
  const shelf = h('div', { class: 'shelf', 'aria-hidden': 'true' }), strip = h('section', { class: 'lib-hand' }), fields = h('div', { class: 'det-fields' });
  page.classList.add('details');
  page.append(h('div', { class: 'lib-lead' }, h('h1', null, 'Details'), h('div', { class: 'lib-do' }, h('button', { type: 'button', class: 'word', title: 'Close (Esc)', onclick: close }, 'Close'))), h('div', { class: 'det-body' }, shelf, fields), strip);

  // ----- keeping -----
  let writing = Promise.resolve(); // one at a time, in the order you made them
  const write = (patch, opts) => {
    const before = Object.fromEntries(Object.keys(patch).map(k => [k, w[k]]));
    Object.assign(w, patch); // every place shows it at once
    const done = writing.then(() => api('PATCH', '/api/works/' + encodeURIComponent(w.id), patch, opts)).then(({ work }) => {
      for (const k of KEPT) if (k in work) w[k] = work[k];
      nameless(w);
      emit('archive:changed', { changes: [{ kind: 'work', action: 'change', id: w.id }] }); draw();
    }, e => { for (const k in before) if (w[k] === patch[k]) w[k] = before[k]; throw e; });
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
    async function keep({ undone = false, ...opts } = {}) {
      clearTimeout(wait);
      const value = id === 'note' ? box.value : box.value.replace(/\s*\n\s*/g, ' ').trim(); if (value === kept) return;
      const patch = patchOf(value); if (!patch) return; // emptied: it is put back when you leave it
      const before = kept; kept = value;
      try { await write(patch, opts); if (undone) say('Undone'); else say('Saved', 'Undo', () => { box.value = was; keep({ undone: true }); box.focus(); }); }
      catch (e) { if (kept === value) kept = before; if (said.isConnected) say('Not saved.', 'Try again', () => keep()); else toast(e.message, 6000); }
    }
    box.addEventListener('focus', () => { was = kept; });
    box.addEventListener('input', () => { said.replaceChildren(); clearTimeout(wait); wait = setTimeout(keep, 900); });
    box.addEventListener('change', () => { if (!box.value.trim() && !patchOf('')) box.value = kept; keep(); });
    if (id !== 'note') box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); keep(); } });
    rows.push({ keep, follow: () => { if (document.activeElement !== box && box.value === kept) box.value = kept = text(); } });
    return h('div', { class: 'det-row' + (id === 'note' ? ' tall' : '') }, h('label', { for: 'det-' + id }, label), box, said);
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
      Object.assign(w, { cover: work.cover, spineColor: work.spineColor, coverSeen: Date.now() }); await write({ binding: 'picture' });
    } catch (e) { toast(e.message, 6000); }
    another.disabled = false; draw();
  }
  const dyes = CLOTHS.some(([c]) => c.toLowerCase() === (w.spineColor || '').toLowerCase()) || !w.spineColor ? CLOTHS : [[w.spineColor, 'As it came'], ...CLOTHS];
  const dye = c => set({ spineColor: c }, () => markChoice(cloth, c));
  const cloth = h('div', { class: 'det-cloth', role: 'radiogroup', 'aria-label': 'Cloth' }, dyes.map(([c, name]) => h('button', { type: 'button', role: 'radio', 'data-id': c, 'aria-label': name, title: name, style: { '--dye': c }, onclick: () => dye(c) })));
  roam(cloth, dye);
  const own = dyes.find(([c]) => c.toLowerCase() === (w.spineColor || '').toLowerCase()); markChoice(cloth, own ? own[0] : null); if (!own) cloth.firstChild.tabIndex = 0;
  const made = FIELDS.map(field), clothRow = row('Cloth', cloth), dyed = () => { clothRow.firstChild.textContent = w.cover && w.binding !== 'cloth' ? 'Spine' : 'Cloth'; }; // behind a picture only the spine is seen
  fields.append(h('div', null, made.slice(0, 7)), h('div', null, row('Reading', status), made.slice(7), row('Cover', h('div', { class: 'det-cover' }, binding, another, pictures)), clothRow));

  // ----- the book itself, bound as you say -----
  const U = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
  const ctx = { alone: true, all: [w], works: [w], groups: [{ name: '', ids: [w.id] }], selected: w.id, matches: null, select() {}, open: () => app.go(openTarget(w.id)), room: () => ({ row: shelf.clientHeight, case: shelf.clientHeight }) };
  const fit = () => page.style.setProperty('--book-w', Math.min(420 * U(), shelf.clientHeight - 160 * U()) * .66 + 'px');
  if (currentTheme().outlines) slot('shelf', shelf, ctx, plainBook); else plainBook(shelf, ctx);
  const removing = h('button', { type: 'button', class: 'word', onclick: () => remove(w, removing) }, 'Remove');
  function draw() {
    if (!page.isConnected) return;
    rows.forEach(r => r.follow()); dyed(); markChoice(status, reading(w)); binding.hidden = !w.cover; another.textContent = w.cover ? 'Another picture' : 'Choose a picture'; markChoice(binding, bound());
    if (shelf._update) shelf._update(ctx);
    const held = strip.contains(document.activeElement) && document.activeElement;
    strip.replaceChildren(...inHand({ ...w, note: '' }, ctx.open, removing).filter(Boolean)); // your note stands in its field
    if (held) (held === removing ? removing : strip.querySelector('.primary')).focus();
  }
  fit(); draw();
  const size = new ResizeObserver(fit); size.observe(shelf);

  const keepAll = opts => rows.forEach(r => r.keep(opts));
  const leaving = () => keepAll({ keepalive: true });
  addEventListener('pagehide', leaving);
  return {
    destroy: () => { size.disconnect(); removeEventListener('pagehide', leaving); keepAll(); },
    focus: () => fields.querySelector('input'),
    key: e => { if (e.key !== 'Escape' || e.target.matches('input, textarea')) return false; close(); return true; },
  };
}
