import { pageRange } from '../page-range.js';
import { chapterNameAt, displayHeadingTitle, headingIndexAt, headingsOf } from '../found-headings.js';
/* One book on the table: its true thickness, where you have read, your marks and notes as slips,
   and every cataloguing detail tucked quietly behind "Edit details". */
import { A, agentName, api, coverOf, nameless, newCover, refresh } from '../archive.js';
import { marksGo } from '../adding.js';
import { askOpen, showQuestion } from '../ask.js';
import { bookQuestions, questionHref } from '../book-questions.js';
import { bookSummary, cachedReadingSessions, cleanChapterLabel, fitBalancedTitle, fmtDate, loadReadingSessions, renderDescription, setTitleContent } from '../book-summary.js';
import { emit, on } from '../bus.js';
import { cachedChapterBreaks, measureChapterBreaksAsync } from '../book-pages-browser.js';
import { h, picture as pictureOf } from '../dom.js';
import { passage, shelfAccess, trimPassageText } from '../library-passage.js';
import { inlineMarkdownHtml, plainLine } from '../plain-markdown.js';
import { iso as localIso } from '../mind/dates.js';
import { toNote } from '../mind/folders.js';
import { offer, takesBack } from '../mind/templates.js';
import { choice, count, markChoice, roam, toast } from '../pieces.js';
import { lastLineChoice, stillReading, tell, through, youSay } from '../read.js';
import { behind, back, go, hrefFor, openLabel, openTarget } from '../router.js';
import { capitals } from '../script.js';
import { scale, textZoom } from '../scale.js';
import { isSpineChosen } from '../stand.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { coming, currentTheme, slot } from '../themes.js';
import { yearOf } from '../years.js';
import { countSittings } from '../../reading/days.js';
import { createFlatBookRenderer } from './book-draw.js';
import { buildBlockPositions, createBookPageModel } from './book-pages-count.js';
import { nextTo } from './library.js';

const CLOTHS = Object.entries({
  '#7E1F22': 'Oxblood', '#A3262F': 'Madder', '#B8431F': 'Vermilion', '#A8552D': 'Rust', '#C9952F': 'Ochre', '#D0AE45': 'Straw',
  '#7C7C38': 'Olive', '#55643A': 'Moss', '#2F4F3A': 'Forest', '#1F3B33': 'Bottle green', '#2A6A6F': 'Teal', '#4F827C': 'Verdigris',
  '#5C7C90': 'Slate', '#1F3F5F': 'Navy', '#27408B': 'Ultramarine', '#232A4D': 'Midnight', '#4B2A45': 'Plum', '#7A2340': 'Wine',
  '#9C8BA6': 'Lilac', '#C9B79A': 'Sand', '#E0D6C0': 'Linen', '#EDE6D6': 'Ivory', '#5A3A26': 'Tobacco', '#1A1817': 'Black',
});
const list = s => s.split(',').map(x => x.trim()).filter(Boolean);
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
const KEPT = ['title', 'short', 'author', 'authorSort', 'translator', 'year', 'yearLabel', 'language', 'edition', 'collections', 'tags', 'note', 'status', 'spineColor', 'spineColorEdited', 'chosenSpineColor', 'coverSpineColor', 'coverEdgeColor', 'arrivalSpineColor', 'binding'];
const reading = w => (/reading/i.test(w.status || '') ? 'reading' : /^read$/i.test(w.status || '') ? 'read' : 'unread');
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

const classifyHour = raw => {
  if (!raw || (typeof raw === 'string' && /^\d{4}-\d\d-\d\d$/.test(raw.trim()))) return 'lamp';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 'lamp';
  const hr = d.getHours();
  if (hr >= 5 && hr < 12) return 'morning';
  if (hr >= 12 && hr < 18) return 'noon';
  if (hr >= 18 && hr < 23) return 'lamp';
  return 'night';
};
const wrapQuote = s => {
  const t = String(s || '').trim();
  return /^[“"‘'«]/.test(t) ? t : `“${t}”`;
};

/** For a theme that cannot draw one book alone. */
export function plainBook(el, ctx) {
  el._update = () => {
    const w = ctx.all[0], c = w.spineColor || '#7a6a58', picture = w.cover && w.binding !== 'cloth';
    el.replaceChildren(h('div', { class: 'det-book' + (light(c) ? ' light' : ''), style: { background: c } },
      picture ? pictureOf(coverOf(w)) : [h('b', capitals(w.short || w.title), w.short || w.title), h('span', null, w.author)]));
  };
  el._update();
}

/** Takes a book off the shelf. It is in the archive's trash until you put it back. */
async function remove(w, button, fields, keepAll) {
  button.disabled = true; button.textContent = 'Removing…'; fields.inert = true;
  const stay = () => { button.disabled = fields.inert = false; button.textContent = 'Remove'; };
  if (!await keepAll()) { stay(); return; }
  try {
    const next = nextTo(w.id), gone = await api('DELETE', '/api/works/' + encodeURIComponent(w.id));
    if (next) store.set('libSel', next);
    await refresh(); go('#library', { replace: true });
    toast(`Removed “${w.short || w.title}”.`, 12000, { label: 'Undo', run: () => putBack(gone.id) });
  } catch (e) { stay(); toast(e.message, 6000); }
}

export async function putBack(id) {
  try {
    const { work } = await api('POST', `/api/trash/${encodeURIComponent(id)}/restore`);
    await refresh();
    if (state.route.surface === 'library') go('#library/' + work.id, { replace: true });
    return work;
  } catch (e) { toast(e.message, 6000); return null; }
}

/** Offer book note templates inside a note textarea (shared by the book page and Edit details). */
function makeBookNames(w, box, cls) {
  let given = null;
  const names = offer('book', {
    empty: () => !box.value.trim(),
    vars: () => ({ book: w.title, author: w.author, bookYear: w.yearLabel || w.year }),
    give: async (text, at, own, which, template, startClosed = false) => {
      if (startClosed) {
        toast('Book notes cannot start closed to agents.');
        return;
      }
      box.value = text; given = box.value; box.focus();
      const to = text.slice(0, at).replace(/\r\n/g, '\n').length;
      box.setSelectionRange(to, to); box.dispatchEvent(new Event('input'));
    },
    back: () => box.focus(),
  });
  takesBack(box, () => given);
  const held = h('div', { class: cls }, names);
  box.addEventListener('input', () => { if (!names.hidden) held.style.minHeight = held.offsetHeight + 'px'; names.sync(); });
  box.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && !box.value.trim() && names.first()) e.preventDefault(); });
  return { el: held, sync: () => names.sync() };
}

/** Build the edit sheet (every existing cataloguing field, Cover/Cloth, Remove) mounted lazily behind "Edit details". */
function createEditSheet(w, app, { write, writingDone, addedGo, onUpdated, onClose }) {
  const sheet = h('div', { class: 'det-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Edit details', hidden: true });
  const top = h('div', { class: 'det-sheet-head' },
    h('h2', null, 'Edit details'),
    h('button', { type: 'button', class: 'word', onclick: () => closeSheet() }, 'Done'));
  const shelf = h('div', { class: 'shelf', 'aria-hidden': 'true' });
  const fields = h('div', { class: 'det-fields' });
  const foot = h('div', { class: 'det-sheet-foot' });
  const body = h('div', { class: 'det-body' }, shelf, fields);
  sheet.append(top, body, foot);

  const everyCopy = () => new Set([w, A.get(w.id) || w]);

  const rows = [];
  function field([id, label, of, patchOf]) {
    const text = () => String(of(w) ?? '');
    const box = h('textarea', { id: 'det-' + id, placeholder: 'Add', autocomplete: 'off', spellcheck: String(id === 'note'), rows: 1 });
    const said = h('span', { class: 'det-said', role: 'status' });
    let kept = text(), was = kept, wait = 0;
    box.value = kept;
    const say = (words, name, run) => said.replaceChildren(words, ...(name ? [' ', h('button', { type: 'button', class: 'word', onclick: run }, name)] : []));
    async function keep({ undone = false, ...opts } = {}) {
      clearTimeout(wait);
      const value = id === 'note' ? box.value : box.value.trim(); if (value === kept) return true;
      const patch = patchOf(value); if (!patch) return true;
      const before = kept; kept = value;
      try {
        await write(patch, opts);
        if (undone) say('Undone');
        else say('Saved', 'Undo', () => { box.value = was; box.dispatchEvent(new Event('input')); keep({ undone: true }); box.focus(); });
        return true;
      } catch (e) {
        if (kept === value) kept = before;
        if (said.isConnected) say('Not saved.', 'Try again', () => keep());
        else toast(e.message, 6000);
        return false;
      }
    }
    const flat = () => {
      if (id === 'note' || !box.value.includes('\n')) return;
      const line = s => s.replace(/\s*\n\s*/g, ' '), at = line(box.value.slice(0, box.selectionEnd)).length;
      box.value = line(box.value); box.setSelectionRange(at, at);
    };
    box.addEventListener('focus', () => { was = kept; });
    box.addEventListener('input', () => { flat(); said.replaceChildren(); clearTimeout(wait); if (id !== 'collections') wait = setTimeout(keep, 900); });
    box.addEventListener('change', () => { if (!document.hasFocus() && document.activeElement === box) return; if (!box.value.trim() && !patchOf('')) box.value = kept; keep(); });
    if (id !== 'note') box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); keep(); } });
    const tpl = id === 'note' ? makeBookNames(w, box, 'det-names') : null;
    rows.push({
      keep,
      follow: () => {
        if (document.activeElement !== box && box.value === kept) {
          const cur = text();
          if (cur !== kept) { said.replaceChildren(); was = cur; }
          box.value = kept = cur;
          tpl?.sync();
        }
      },
    });
    return h('div', { class: 'det-row' + (id === 'note' ? ' tall' : '') }, h('label', { for: 'det-' + id }, label), box, said, tpl ? tpl.el : null);
  }

  const row = (label, what) => h('div', { class: 'det-row' }, h('span', null, label), what);
  const set = async (patch, mark) => { mark(); try { await write(patch); } catch (e) { toast(e.message, 6000); drawForm(); } };
  const status = choice('Reading', [['unread', 'Not begun'], ['reading', 'Reading'], ['read', 'Read']], reading(w), id => set({ status: id }, () => markChoice(status, id)));
  const bound = () => (w.binding === 'cloth' ? 'cloth' : 'picture');
  let wished = 0;
  const binding = choice('Cover', [['picture', 'Picture'], ['cloth', 'Cloth']], bound(), id => { wished++; return set({ binding: id }, () => markChoice(binding, id)); });
  const pictures = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: () => { const [file] = pictures.files; pictures.value = ''; if (file) wearPicture(file); } });
  const another = h('button', { type: 'button', class: 'word', onclick: () => pictures.click() });
  async function wearPicture(file) {
    another.disabled = true; const mine = ++wished;
    try {
      const { work } = await api('PUT', `/api/works/${encodeURIComponent(w.id)}/cover`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
      for (const x of everyCopy()) Object.assign(x, {
        cover: work.cover,
        spineColor: work.spineColor,
        coverSpineColor: work.coverSpineColor,
        coverEdgeColor: work.coverEdgeColor,
        arrivalSpineColor: work.arrivalSpineColor,
        chosenSpineColor: work.chosenSpineColor,
        spineColorEdited: work.spineColorEdited,
        coverLost: false,
      });
      newCover(w); if (mine === wished) await write({ binding: 'picture' });
    } catch (e) { toast(e.message, 6000); }
    another.disabled = false; if (document.activeElement === document.body) another.focus({ preventScroll: true });
    drawForm(); onUpdated();
  }
  const dye = c => (c === '__auto__'
    ? set({ spineColorEdited: false }, () => { delete w.spineColorEdited; delete w.chosenSpineColor; markChoice(cloth, '__auto__'); })
    : set({ spineColor: c, spineColorEdited: true }, () => { w.spineColorEdited = true; w.chosenSpineColor = c.toLowerCase(); markChoice(cloth, c); }));
  const cloth = h('div', { class: 'det-cloth', role: 'radiogroup', 'aria-label': 'Cloth' }); roam(cloth, dye);
  let cameKey = null;
  function dyes() {
    const hasPic = Boolean(w.cover && w.binding !== 'cloth');
    const chosen = isSpineChosen(w);
    const known = CLOTHS.find(([c]) => same(c, w.spineColor));
    const hexOrNull = v => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
    const autoColor =
      (hasPic && hexOrNull(w.coverEdgeColor)) ||
      hexOrNull(w.coverSpineColor) ||
      hexOrNull(w.arrivalSpineColor) ||
      (!chosen && hexOrNull(w.spineColor)) ||
      '#7a6a58';
    const showAuto = hasPic || chosen || (!known && Boolean(w.spineColor));
    const nextKey = showAuto ? `1|${autoColor}` : '0';
    if (!cloth.firstChild || nextKey !== cameKey) {
      cameKey = nextKey;
      const opts = [...(showAuto ? [['__auto__', 'As it came', autoColor]] : []), ...CLOTHS.map(([c, name]) => [c, name, c])];
      cloth.replaceChildren(...opts.map(([id, name, swatch]) =>
        h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-label': name, title: name, style: { '--dye': swatch }, onclick: () => dye(id) })));
    }
    const activeId = chosen
      ? (known ? known[0] : null)
      : (showAuto ? '__auto__' : (known ? known[0] : null));
    markChoice(cloth, activeId);
    if (!activeId && cloth.firstChild) cloth.firstChild.tabIndex = 0;
  }

  const made = FIELDS.map(field), clothRow = row('Cloth', cloth);
  const dyed = () => { dyes(); clothRow.firstChild.textContent = w.cover && w.binding !== 'cloth' ? 'Spine' : 'Cloth'; };
  const ocrRow = w.machineReading ? row('Text', h('span', { class: 'det-val' }, 'Read by a machine · ' + ocrLanguageLabel(w.ocr?.language || w.language))) : null;
  const addedRow = row('Added later');
  let sheetAddedSig = null;
  function sayAdded() {
    const cameLater = (A.get(w.id) || w).addedLater?.texts || [];
    const sig = cameLater.map(t => `${t.id}:${t.title}`).join('|');
    if (sig === sheetAddedSig) return;
    sheetAddedSig = sig;
    addedRow.hidden = !cameLater.length;
    addedRow.replaceChildren(addedRow.firstChild, h('div', { class: 'det-cover' },
      cameLater.map(t => h('a', { class: 'word', href: '#reader/' + t.id }, t.title)),
      h('button', { type: 'button', class: 'word', onclick: e => addedGo(e.target, 'DELETE', { fromSheet: true }) }, 'Take out')));
  }
  sayAdded();

  const movedRow = row('Marks');
  let sheetMovedSig = null;
  function sayMoved() {
    const moved = A.annotations.filter(a => a.was && a.was.target !== a.target && a.workId === w.id).length;
    if (moved === sheetMovedSig) return;
    sheetMovedSig = moved;
    movedRow.hidden = !moved;
    movedRow.replaceChildren(movedRow.firstChild, h('div', { class: 'det-cover' },
      h('span', { class: 'det-val' }, `${moved.toLocaleString()} moved to ${moved === 1 ? 'its' : 'their'} words`),
      h('button', { type: 'button', class: 'word', onclick: async ({ target }) => { target.disabled = true; if (!await marksGo([w.id], 'back')) { target.disabled = false; target.focus(); } } }, 'Step back')));
  }
  sayMoved();

  fields.append(
    h('div', null, made.slice(0, 7)),
    h('div', null, row('Reading', status), made.slice(7), ocrRow, addedRow, movedRow, row('Cover', h('div', { class: 'det-cover' }, binding, another, pictures)), clothRow),
  );

  const keepAll = async opts => (await Promise.all(rows.map(r => r.keep(opts)))).every(Boolean);
  const removing = h('button', { type: 'button', class: 'word', onclick: () => remove(w, removing, fields, async () => { await writingDone(); return keepAll(); }) }, 'Remove');
  foot.append(removing);

  let slotted = false, slotSeq = 0;
  const ctx = { alone: true, all: [w], works: [w], groups: [{ name: '', ids: [w.id] }], selected: w.id, matches: null, select() {}, open: () => app.go(openTarget(w.id)), room: () => ({ row: shelf.clientHeight || 360, case: shelf.clientHeight || 360 }) };
  const U = () => scale * textZoom();
  const fit = () => sheet.style.setProperty('--book-w', Math.min(400 * U(), Math.max(220, shelf.clientHeight - 120 * U())) * .66 + 'px');
  const size = new ResizeObserver(fit);

  function drawForm() {
    rows.forEach(r => r.follow());
    dyed();
    sayAdded();
    sayMoved();
    markChoice(status, reading(w));
    binding.hidden = !w.cover;
    another.textContent = w.cover ? 'Another picture' : 'Choose a picture';
    markChoice(binding, bound());
    if (slotted && shelf._update) shelf._update(ctx);
  }

  function mountShelf() {
    const seq = ++slotSeq;
    if (currentTheme().outlines) {
      const wait = coming('shelf');
      if (wait) {
        const theme = state.theme;
        wait.then(() => { if (seq === slotSeq && shelf.isConnected && state.theme === theme) mountShelf(); }, () => {
          if (seq === slotSeq && shelf.isConnected && state.theme === theme) { plainBook(shelf, ctx); drawForm(); }
        });
        return;
      }
      slot('shelf', shelf, ctx, plainBook);
    } else plainBook(shelf, ctx);
    drawForm();
  }

  function openSheet() {
    sheet.hidden = false;
    if (!slotted) {
      slotted = true;
      mountShelf();
      size.observe(shelf);
    }
    fit();
    drawForm();
    fields.querySelector('#det-title')?.focus({ preventScroll: true });
  }

  async function closeSheet() {
    if (sheet.hidden) return;
    await keepAll();
    sheet.hidden = true;
    onClose();
  }

  return {
    el: sheet,
    isOpen: () => !sheet.hidden,
    open: openSheet,
    close: closeSheet,
    keepAll,
    refresh: drawForm,
    focusFallback: () => status.querySelector('[tabindex="0"]'),
    focusAdded: () => addedRow.querySelector('button'),
    destroy: () => { size.disconnect(); keepAll(); },
  };
}

export function mountDetails(page, app, w, route = null) {
  const rs = route?.restored && route.state && typeof route.state === 'object' ? route.state : null;
  if (rs) route.restored = false;
  let dead = false;
  let pageModel = createBookPageModel(w);
  let sessions = [];
  let overallPace = cachedReadingSessions()?.overallPace || null;
  let excerpt = { kind: '', textId: '', title: '', lines: [], loaded: false };
  let activeSlipIndex = typeof rs?.slip === 'number' ? rs.slip : -1;
  let activeTab = typeof rs?.tab === 'string' ? rs.tab : 'marks'; // 'marks' | 'notes' | 'chapters' | 'opening'
  let pendingListScroll = typeof rs?.scroll === 'number' && rs.scroll > 0 ? rs.scroll : null;
  let hoverPage = null; // { frac, page, chapter, label } | null
  let hoverBand = null; // { id, label, band } | null
  let userListScrollAt = 0;
  let pointerInList = false;
  let revision = 1;
  const chapterCache = new Map();
  const blockPositions = new Map();
  const breaksByChapter = new Map();
  const loadingBlocks = new Set();
  let breaksLayoutKey = '';

  const close = () => {
    const from = behind();
    if (from && (/^#reader(\/|$)/.test(from.hash) || (/^#library(\/|$)/.test(from.hash) && !from.hash.endsWith('/details')))) back();
    else go('#library/' + w.id, { replace: true });
  };

  page.classList.add('details', 'book-sheet');
  if (w.dir === 'rtl') page.dataset.dir = 'rtl';

  // ---- Build data model from A.annotations & reading sessions ----
  const model = {
    work: w,
    pageModel,
    slips: [],
    sittings: [],
    progress: 0,
    started: false,
    currentPage: 1,
    coverUrl: '',
    revision: 1,
  };

  function formatBandEvening(band) {
    const day = fmtDate(band.start);
    const mins = Math.max(1, Math.round((band.seconds || 0) / 60));
    const dur = mins >= 60
      ? (mins % 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${Math.floor(mins / 60)} h`)
      : `${mins} min`;
    let span = '';
    if (pageModel.hasPages) {
      let p0, p1;
      const ch = band.inChapter && band.chapter ? pageModel.byId.get(band.chapter) : null;
      if (ch) {
        p0 = ch.startPage + Math.min(ch.pages - 1, Math.floor(Math.max(0, Math.min(0.9999, band.u0)) * ch.pages));
        p1 = ch.startPage + Math.min(ch.pages - 1, Math.floor(Math.max(0, Math.min(0.9999, band.u1)) * ch.pages));
      } else {
        p0 = pageModel.pageForFraction(band.f0);
        p1 = pageModel.pageForFraction(band.f1);
      }
      if (p1 < p0) p1 = p0;
      const t = pageModel.complete ? '' : '~';
      span = p0 === p1
        ? `${t}p.\u00a0${pageModel.formatPage(p0)}`
        : `${t}p.\u00a0${pageModel.formatPage(p0)}–${pageModel.formatPage(p1)}`;
    }
    return [day, dur, span].filter(Boolean).join(' · ');
  }

  function foundChapters() {
    const hds = headingsOf(w);
    if (!hds.length) return [];
    const totalChars = Math.max(1, pageModel.chapters.reduce((n, c) => n + (c.chars || 0), 0));
    let acc = 0;
    return hds.map((hd, idx) => {
      const ch = pageModel.byId.get(hd.textId);
      const f0 = Number.isFinite(hd.bookFrac) ? hd.bookFrac : (ch ? ch.f0 + (ch.f1 - ch.f0) * (hd.frac || 0) : acc / totalChars);
      const nextHd = hds[idx + 1];
      const f1 = nextHd
        ? (Number.isFinite(nextHd.bookFrac) ? nextHd.bookFrac : (pageModel.byId.get(nextHd.textId)?.f0 ?? 1))
        : 1;
      acc += hd.chars || 0;
      const startPage = pageModel.headingPage ? pageModel.headingPage(hd) : (ch
        ? ch.startPage + Math.min(ch.pages - 1, Math.floor(Math.max(0, Math.min(0.9999, hd.frac || 0)) * ch.pages))
        : pageModel.pageForFraction(f0));
      const nextPage = nextHd
        ? (pageModel.headingPage ? pageModel.headingPage(nextHd) : (() => {
            const nch = pageModel.byId.get(nextHd.textId);
            return nch
              ? nch.startPage + Math.min(nch.pages - 1, Math.floor(Math.max(0, Math.min(0.9999, nextHd.frac || 0)) * nch.pages))
              : pageModel.pageForFraction(f1);
          })())
        : pageModel.total + 1;
      return {
        id: hd.textId,
        key: 'fh:' + idx,
        blockId: hd.blockId,
        headingIdx: idx,
        opening: Boolean(hd.opening),
        label: displayHeadingTitle(hd.title),
        f0,
        f1: Math.max(f0, f1),
        startPage,
        pages: Math.max(1, nextPage - startPage),
        found: true,
      };
    });
  }

  function foundChapterAtFraction(frac) {
    const fChaps = foundChapters();
    if (!fChaps.length) return null;
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    let pick = fChaps[0];
    for (const c of fChaps) {
      if (c.f0 <= f + 1e-4) pick = c;
      else break;
    }
    return pick;
  }

  function rebuildData() {
    const fresh = A.get(w.id);
    if (fresh && fresh !== w) {
      Object.assign(w, fresh);
      if (!fresh.scanMended) delete w.scanMended;
    }
    pageModel = createBookPageModel(w);
    model.pageModel = pageModel;
    const nextLayoutKey = `${pageModel.cachedLayout}|${pageModel.key}`;
    if (breaksLayoutKey && breaksLayoutKey !== nextLayoutKey) {
      breaksByChapter.clear();
      loadingBlocks.clear();
    }
    breaksLayoutKey = nextLayoutKey;
    model.coverUrl = (w.cover && !w.coverLost && w.binding !== 'cloth') ? coverOf(w) : '';
    const place = store.get('place.' + w.id);
    const progress = Math.max(0, Math.min(1, w.progress || 0));
    const here = pageModel.pageForPlace(place, progress);
    const started = progress > 0 || Boolean(place?.block || place?.at > 0 || place?.book > 0 || place?.end);
    model.started = started;
    model.progress = progress >= 1 ? 1 : (started ? (here.frac || progress || (place?.book > 0 ? Math.min(1, place.book) : 0)) : 0);
    model.currentPage = progress >= 1 ? pageModel.total : here.page;
    model.currentPageExact = Boolean(progress >= 1 ? pageModel.complete : here.exact);

    const rawAnns = (A.annotations || []).filter(a => a.workId === w.id && !a.waits);
    const rawQuestions = bookQuestions(A, w);
    const allSources = [...rawAnns, ...rawQuestions];
    // Use any already-loaded chapter blocks immediately and track highest block index per chapter for fallback
    const maxBlockByChapter = new Map();
    const needChapterIds = [];
    for (const a of allSources) {
      if (!a.textId) continue;
      if (!blockPositions.has(a.textId)) {
        const loaded = chapterCache.get(a.textId) || A.get(a.textId);
        if (loaded?.blocks?.length) {
          const chInfo = pageModel.byId.get(a.textId);
          const pos = buildBlockPositions(loaded.blocks, { chapterIndex: chInfo?.index || 0 });
          if (pos) blockPositions.set(a.textId, pos);
        }
      }
      if (!pageModel.cachedBreaks?.[a.textId] && !breaksByChapter.has(a.textId)) {
        const cachedB = cachedChapterBreaks(pageModel, a.textId, w);
        if (cachedB) {
          breaksByChapter.set(a.textId, cachedB);
        } else if (!loadingBlocks.has(a.textId)) {
          loadingBlocks.add(a.textId);
          needChapterIds.push(a.textId);
        }
      }
      const n = parseInt(String(a.target || '').split(':')[1] || '', 10);
      if (Number.isFinite(n) && n > (maxBlockByChapter.get(a.textId) || 0)) maxBlockByChapter.set(a.textId, n);
    }
    const markSlips = rawAnns.map((a, idx) => {
      const loc = pageModel.locateAnnotation(a, idx, rawAnns.length, { blockPositions, maxBlockByChapter, breaksByChapter });
      const chName = chapterNameAt(w, { textId: a.textId, block: a.target || a.block }, loc.chapter?.label ? cleanChapterLabel(loc.chapter.label) : '', { hideRange: true });
      return {
        ...a,
        isQuestion: false,
        f: loc.f,
        page: loc.page,
        pageExact: Boolean(loc.exact),
        chapter: loc.chapter,
        chapLabel: chName,
        hasNote: !!(a.note && a.note.trim()),
      };
    });
    const questionSlips = rawQuestions.map((q, idx) => {
      const loc = pageModel.locateAnnotation(q, idx, rawQuestions.length, { blockPositions, maxBlockByChapter, breaksByChapter });
      const chName = chapterNameAt(w, { textId: q.textId, block: q.target || q.block }, loc.chapter?.label ? cleanChapterLabel(loc.chapter.label) : '', { hideRange: true });
      return {
        ...q,
        isQuestion: true,
        hasNote: false,
        f: loc.f,
        page: loc.page,
        pageExact: Boolean(loc.exact),
        chapter: loc.chapter,
        chapLabel: chName,
      };
    });
    const slips = [...markSlips, ...questionSlips].sort((a, b) => a.f - b.f || String(a.date || '').localeCompare(String(b.date || '')));
    model.slips = slips;

    if (needChapterIds.length) fetchAnnotatedBlocks(needChapterIds);

    // Map reading sessions into [f0, f1] bands using each session's recorded chapter and chapter-relative [from, to) words
    const totalChars = pageModel.chapters.reduce((n, c) => n + (c.chars || 0), 0);
    const totalWords = Math.max(1000, totalChars ? Math.round(totalChars / 5.2) : Math.round((pageModel.total || 200) * 285));
    model.sittings = sessions.map(s => {
      const ch = s.chapter ? pageModel.byId.get(s.chapter) : null;
      const rawFrom = Math.max(0, Number(s.from) || 0);
      const rawTo = Math.max(rawFrom, Number(s.to) || rawFrom);
      let f0, f1, u0 = 0, u1 = 0, inChapter = false;
      if (ch) {
        const metaCh = A.get(ch.id);
        const chWords = Math.max(1, Number(metaCh?.words) || (ch.chars ? Math.round(ch.chars / 5.2) : Math.round(ch.pages * 285)));
        // server/reading/clock.mjs records word offsets from the start of s.chapter; fall back only if offsets far exceed the chapter
        if (rawFrom <= chWords * 1.5 && rawTo <= chWords * 2) {
          u0 = Math.max(0, Math.min(1, rawFrom / chWords));
          u1 = Math.max(u0, Math.min(1, rawTo / chWords));
          f0 = ch.f0 + (ch.f1 - ch.f0) * u0;
          f1 = ch.f0 + (ch.f1 - ch.f0) * u1;
          inChapter = true;
        } else {
          f0 = Math.max(0, Math.min(1, rawFrom / totalWords));
          f1 = Math.max(f0, Math.min(1, rawTo / totalWords));
        }
      } else {
        f0 = Math.max(0, Math.min(1, rawFrom / totalWords));
        f1 = Math.max(f0, Math.min(1, rawTo / totalWords));
      }
      return {
        id: s.id,
        chapter: s.chapter || null,
        inChapter,
        u0,
        u1,
        start: s.start,
        seconds: s.seconds || 0,
        f0,
        f1,
        light: classifyHour(s.start),
        kind: s.kind || 'read',
      };
    }).filter(b => b.f1 > b.f0 || b.seconds > 0)
      .sort((a, b) => a.f0 - b.f0 || String(a.start || '').localeCompare(String(b.start || '')));

    if (slips.length) {
      const hasMarks = slips.some(a => !a.isQuestion);
      const hasNotes = slips.some(a => !a.isQuestion && a.hasNote);
      const hasQuestions = slips.some(a => a.isQuestion);
      if (!['marks', 'notes', 'questions', 'chapters'].includes(activeTab)) activeTab = hasMarks ? 'marks' : 'questions';
      if (activeTab === 'marks' && !hasMarks) activeTab = hasQuestions ? 'questions' : 'chapters';
      if (activeTab === 'notes' && !hasNotes) activeTab = hasMarks ? 'marks' : (hasQuestions ? 'questions' : 'chapters');
      if (activeTab === 'questions' && !hasQuestions) activeTab = hasMarks ? 'marks' : 'chapters';
      if (activeSlipIndex < 0 || activeSlipIndex >= slips.length) {
        const lastNote = slips.findLastIndex(a => !a.isQuestion && a.hasNote);
        const lastMatch = activeTab === 'questions'
          ? slips.findLastIndex(a => a.isQuestion)
          : (lastNote >= 0 ? lastNote : slips.findLastIndex(a => !a.isQuestion));
        activeSlipIndex = lastMatch >= 0 ? lastMatch : slips.length - 1;
      }
    } else {
      activeSlipIndex = -1;
      if (pageModel.scanOnly) activeTab = 'chapters';
      else if (activeTab !== 'chapters') activeTab = model.started ? 'chapters' : 'opening';
    }
    model.revision = ++revision;
  }

  /** Fetch exact blocks for annotated chapters and measure breaks with the shared Reader measurer. */
  async function fetchAnnotatedBlocks(ids) {
    const activeId = activeSlipIndex >= 0 ? model.slips[activeSlipIndex]?.id : null;
    let updated = false;
    const toMeasure = [];
    const needFetch = [];
    for (const id of ids) {
      const existing = chapterCache.get(id) || A.get(id);
      if (existing?.blocks?.length) toMeasure.push(existing);
      else needFetch.push(id);
    }
    for (let i = 0; i < needFetch.length; i += 20) {
      if (dead) return;
      const chunk = needFetch.slice(i, i + 20);
      try {
        const res = await api('GET', '/api/texts?ids=' + encodeURIComponent(chunk.join(',')));
        for (const ch of res?.texts || []) {
          if (ch?.id && ch.blocks?.length) {
            chapterCache.set(ch.id, ch);
            toMeasure.push(ch);
          }
        }
      } catch {
        for (const id of chunk) {
          if (dead) return;
          try {
            const ch = await api('GET', '/api/texts/' + encodeURIComponent(id));
            if (ch?.id && ch.blocks?.length) {
              chapterCache.set(ch.id, ch);
              toMeasure.push(ch);
            }
          } catch {}
        }
      }
    }
    // Check if batch response omitted blocks (lean metadata only); fetch individually if so
    const haveIds = new Set(toMeasure.map(ch => ch.id));
    for (const id of needFetch) {
      if (dead || haveIds.has(id)) continue;
      try {
        const ch = await api('GET', '/api/texts/' + encodeURIComponent(id));
        if (ch?.id && ch.blocks?.length) {
          chapterCache.set(ch.id, ch);
          toMeasure.push(ch);
        }
      } catch {}
    }
    for (const ch of toMeasure) {
      if (dead) return;
      const chInfo = pageModel.byId.get(ch.id);
      if (!blockPositions.has(ch.id)) {
        const pos = buildBlockPositions(ch.blocks, { chapterIndex: chInfo?.index || 0 });
        if (pos) { blockPositions.set(ch.id, pos); updated = true; }
      }
      if (!pageModel.cachedBreaks?.[ch.id] && !breaksByChapter.has(ch.id)) {
        const b = await measureChapterBreaksAsync(pageModel, ch.id, ch, w, { isDead: () => dead || !page.isConnected });
        if (dead) return;
        if (Array.isArray(b)) { breaksByChapter.set(ch.id, b); updated = true; }
      }
    }
    if (dead || !updated) return;
    // Preserve keyboard focus if the reader was already tabbing inside the marks list or focused passage
    const prevFocus = document.activeElement;
    const wasOnFocusLink = prevFocus && focusEl.contains(prevFocus);
    const wasListItemIdx = prevFocus?.closest?.('.bs-item')?.dataset?.slipIdx ?? null;
    rebuildData();
    if (activeId) {
      const nextIdx = model.slips.findIndex(s => s.id === activeId);
      if (nextIdx >= 0) activeSlipIndex = nextIdx;
    }
    renderAll();
    if (wasOnFocusLink) focusEl.querySelector('.bs-focus-link')?.focus({ preventScroll: true });
    else if (wasListItemIdx != null) {
      const targetIdx = activeId ? activeSlipIndex : Number(wasListItemIdx);
      listWrap.querySelector(`.bs-item[data-slip-idx="${targetIdx}"]`)?.focus({ preventScroll: true });
    }
  }

  // ---- Shared work writer (used by both the on-page note and Edit details) ----
  let writing = null;
  const everyCopy = () => new Set([w, A.get(w.id) || w]);
  const write = (patch, opts) => {
    const before = Object.fromEntries(Object.keys(patch).map(k => [k, w[k]]));
    for (const x of everyCopy()) Object.assign(x, patch);
    const unsay = patch.status && youSay(A.get(w.id) || w, patch.status);
    const expected = opts?.expected || (opts?.keepalive ? Object.fromEntries(Object.keys(patch).map(k => [k, before[k] === undefined ? null : before[k]])) : null);
    const body = expected ? { ...patch, expected } : patch;
    const reqOpts = opts?.keepalive ? { keepalive: true } : undefined;
    const send = () => api('PATCH', '/api/works/' + encodeURIComponent(w.id), body, reqOpts);
    const req = (opts?.urgent || !writing) ? send() : writing.then(send);
    const done = req.then(({ work }) => {
      for (const x of everyCopy()) {
        for (const k of KEPT) if (k in work) x[k] = work[k];
        if (!work.spineColorEdited) delete x.spineColorEdited;
        if (!work.chosenSpineColor) delete x.chosenSpineColor;
        nameless(x); tell(x);
      }
      emit('archive:changed', { changes: [{ kind: 'work', action: 'change', id: w.id }] });
      if (!dead) { editSheet.refresh(); rebuildData(); renderAll(); }
    }, e => {
      if (unsay) unsay();
      for (const x of everyCopy()) { for (const k in before) if (x[k] === patch[k]) x[k] = before[k]; if (unsay) tell(x); }
      throw e;
    });
    const cur = done.catch(() => {});
    writing = cur;
    cur.finally(() => { if (writing === cur) writing = null; });
    return done;
  };

  // ---- DOM Skeleton ----
  const byEl = h('p', { class: 'bs-by', dir: 'auto' });
  const titleEl = h('h1', { class: 'bs-title', dir: 'auto' });
  const factsEl = h('p', { class: 'bs-facts' });
  const openBtn = h('button', { type: 'button', class: 'primary', onclick: () => app.go(openTarget(w.id)) });
  const head = h('header', { class: 'bs-head' },
    h('div', { class: 'bs-id' }, byEl, titleEl, factsEl),
    h('div', { class: 'bs-actions' }, openBtn)); // ONE button only at top!

  const canvas = h('canvas', { class: 'bs-canvas', 'aria-hidden': 'true' });
  const liveStatus = h('span', { class: 'bs-sr', role: 'status', 'aria-live': 'polite' });
  const bookHit = h('div', {
    class: 'bs-canvas-wrap',
    tabindex: '0',
    role: 'region',
    'aria-label': 'Book pages and marks',
  }, canvas, liveStatus);

  // Your note on the book — writable right on the page in one press, with book templates on focus
  const noteBox = h('textarea', { id: 'bs-note', class: 'bs-note-box', placeholder: 'Your note', 'aria-label': 'Your note', autocomplete: 'off', spellcheck: 'true', rows: 1, dir: 'auto' });
  const noteSaid = h('span', { class: 'bs-note-said', role: 'status' });
  let noteKept = String(w.note ?? ''), noteWas = noteKept, noteWait = 0, noteInFlightBefore = null;
  noteBox.value = noteKept;
  const noteSay = (words, name, run) => noteSaid.replaceChildren(words, ...(name ? [' ', h('button', { type: 'button', class: 'word', onclick: run }, name)] : []));
  async function keepNote({ undone = false, ...opts } = {}) {
    clearTimeout(noteWait);
    const value = noteBox.value;
    if (value === noteKept) return true;
    const before = noteKept; noteKept = value;
    const expectedNote = opts.urgent && noteInFlightBefore !== null
      ? { oneOf: [noteInFlightBefore, before] }
      : before;
    const wasInFlight = noteInFlightBefore;
    if (noteInFlightBefore === null) noteInFlightBefore = before;
    try {
      await write({ note: value }, { ...opts, expected: { note: expectedNote } });
      if (undone) noteSay('Undone');
      else {
        const undoTo = noteWas !== value ? noteWas : before;
        noteSay('Saved', 'Undo', () => { noteBox.value = undoTo; noteBox.dispatchEvent(new Event('input')); keepNote({ undone: true }); noteBox.focus(); });
      }
      return true;
    } catch (e) {
      if (noteKept === value) noteKept = before;
      if (noteSaid.isConnected) noteSay('Not saved.', 'Try again', () => keepNote());
      else toast(e.message, 6000);
      return false;
    } finally {
      if (wasInFlight === null && !writing) noteInFlightBefore = null;
      else if (wasInFlight === null) writing.finally(() => { if (!writing) noteInFlightBefore = null; });
    }
  }
  noteBox.addEventListener('focus', () => { noteWas = noteKept; });
  noteBox.addEventListener('input', () => { noteSaid.replaceChildren(); clearTimeout(noteWait); noteWait = setTimeout(keepNote, 900); });
  noteBox.addEventListener('change', () => { keepNote(); });
  const noteTpl = makeBookNames(w, noteBox, 'bs-names');
  const noteWrap = h('div', { class: 'bs-note-wrap' }, noteBox, noteSaid, noteTpl.el);
  const followNote = () => {
    const cur = String(w.note ?? '');
    if (document.activeElement !== noteBox && noteBox.value === noteKept) {
      if (cur !== noteKept) {
        noteSaid.replaceChildren();
        noteWas = cur;
      }
      noteBox.value = noteKept = cur;
      noteTpl.sync();
    }
  };

  // Reversible / provenance rows visible directly on the book page itself (Added later · Take out, Marks moved · Step back)
  const addedRow = h('div', { class: 'bs-action-row bs-added', hidden: true });
  const movedRow = h('div', { class: 'bs-action-row bs-moved', hidden: true });
  async function addedGo(button, how, { fromSheet = false } = {}) {
    if (button) button.disabled = true;
    let ok = false;
    try {
      await writing; await api(how, `/api/works/${encodeURIComponent(w.id)}/added`); await refresh();
      ok = true;
      if (how === 'DELETE') toast('Taken out.', 12000, { label: 'Undo', run: () => addedGo(null, 'POST', { fromSheet }) });
    } catch (e) {
      if (button) button.disabled = false;
      toast(e.message, 12000, how === 'POST' ? { label: 'Try again', run: () => addedGo(null, how, { fromSheet }) } : undefined);
    }
    if (!dead && page.isConnected) {
      sayPageAdded();
      editSheet.refresh();
      const target = !ok && button?.isConnected
        ? button
        : fromSheet && editSheet.isOpen()
          ? (button ? editSheet.focusFallback() : editSheet.focusAdded())
          : (button ? editBtn : addedRow.querySelector('button'));
      target?.focus({ preventScroll: true });
    }
  }
  let pageAddedSig = null;
  function sayPageAdded() {
    const cameLater = (A.get(w.id) || w).addedLater?.texts || [];
    const sig = cameLater.map(t => `${t.id}:${t.title}`).join('|');
    if (sig === pageAddedSig) return;
    pageAddedSig = sig;
    addedRow.hidden = !cameLater.length;
    if (!cameLater.length) { addedRow.replaceChildren(); return; }
    addedRow.replaceChildren(
      h('span', { class: 'bs-action-label' }, 'Added later'),
      h('div', { class: 'bs-action-items' },
        cameLater.map(t => h('a', { class: 'word', href: '#reader/' + t.id }, t.title)),
        h('button', { type: 'button', class: 'word', onclick: e => addedGo(e.target, 'DELETE') }, 'Take out')));
  }
  let pageMovedSig = null;
  function sayPageMoved() {
    const moved = (A.annotations || []).filter(a => a.was && a.was.target !== a.target && a.workId === w.id).length;
    if (moved === pageMovedSig) return;
    pageMovedSig = moved;
    movedRow.hidden = !moved;
    if (!moved) { movedRow.replaceChildren(); return; }
    movedRow.replaceChildren(
      h('span', { class: 'bs-action-label' }, 'Marks'),
      h('div', { class: 'bs-action-items' },
        h('span', { class: 'bs-action-val' }, `${moved.toLocaleString()} moved to ${moved === 1 ? 'its' : 'their'} words`),
        h('button', { type: 'button', class: 'word', onclick: async ({ target }) => { target.disabled = true; if (!await marksGo([w.id], 'back')) { target.disabled = false; target.focus(); } } }, 'Step back')));
  }

  const mendedRow = h('div', { class: 'bs-action-row bs-mended', hidden: true });
  let pageMendedSig = null;
  function sayPageMended() {
    const m = (A.get(w.id) || w).scanMended;
    const bw = m && Number.isInteger(m.brokenWords) ? m.brokenWords : (m?.count || 0);
    const sig = m && m.count > 0 ? `${m.count}:${bw}` : '';
    if (sig === pageMendedSig) return;
    pageMendedSig = sig;
    mendedRow.hidden = !sig;
    if (!sig) { mendedRow.replaceChildren(); return; }
    const label = bw > 0 ? `Alexandria mended ${count(bw, 'broken word')}` : 'Alexandria tidied the scan';
    mendedRow.replaceChildren(
      h('span', { class: 'bs-action-label' }, 'Text'),
      h('div', { class: 'bs-action-items' },
        h('span', { class: 'bs-action-val' }, label),
        h('button', {
          type: 'button',
          class: 'word',
          onclick: async ({ target }) => {
            const hadFocus = mendedRow.contains(document.activeElement);
            target.disabled = true;
            try {
              await api('POST', `/api/works/${encodeURIComponent(w.id)}/mend/back`);
              chapterCache.clear();
              await refresh();
              w = A.get(w.id) || w;
              toast('Text restored as it was.');
              rebuildData();
              renderAll();
              if (hadFocus && !dead) editBtn.focus({ preventScroll: true });
            } catch (e) {
              toast(e.message, 6000);
              target.disabled = false;
              target.focus();
            }
          },
        }, 'Step back')));
  }

  const descSlot = h('div', { class: 'bs-desc-slot', hidden: true });
  const editBtn = h('button', { type: 'button', class: 'word bs-edit-btn', onclick: () => editSheet.open() }, 'Edit details');
  const linkedRow = h('div', { class: 'bs-action-row bs-linked-row', hidden: true });
  async function loadBookBacklinks() {
    try {
      const res = await api('GET', `/api/works/${encodeURIComponent(w.id)}/backlinks`);
      if (dead || !linkedRow.isConnected) return;
      const seen = new Set();
      const notes = (res?.backlinks || []).filter(b => b?.path && !seen.has(b.path) && seen.add(b.path));
      linkedRow.hidden = !notes.length;
      if (!notes.length) return;
      linkedRow.replaceChildren(
        h('span', { class: 'bs-action-label' }, 'Linked from'),
        h('span', { class: 'bs-action-items' },
          ...notes.slice(0, 8).map(b => h('a', { class: 'word', href: toNote(b.path) }, b.title || b.path)),
          notes.length > 8 ? h('span', { class: 'bs-action-val' }, `+${notes.length - 8} more`) : null),
      );
    } catch {}
  }
  loadBookBacklinks();
  const ocrMetaRow = h('p', { class: 'bs-meta-row bs-ocr', hidden: true });
  const shelfMetaRow = h('p', { class: 'bs-meta-row', hidden: true });
  const footMetaSpan = h('span', { hidden: true });
  const footMetaRow = h('p', { class: 'bs-meta-row bs-meta-foot' }, footMetaSpan, editBtn);
  const metaLine = h('div', { class: 'bs-meta-line' }, ocrMetaRow, shelfMetaRow, footMetaRow);
  const underEl = h('div', { class: 'bs-under' }, descSlot, noteWrap, addedRow, movedRow, mendedRow, linkedRow, metaLine);

  // Persistent Still reading control inside factsEl so late redraws never detach it.
  const stillSep = h('span', { class: 'sep', 'aria-hidden': 'true' }, '·');
  const stillBtn = h('button', {
    type: 'button',
    class: 'word still-reading',
    onclick() {
      stillReading(w);
      rebuildData();
      renderAll();
      openBtn.focus({ preventScroll: true });
    },
  }, 'Still reading');
  let lastFactsKey = null;
  let lastShowStill = false;
  const tableEl = h('section', { class: 'bs-table' }, bookHit, underEl);

  const tabsEl = h('div', { class: 'bs-tabs', role: 'tablist', 'aria-label': 'In this book' });
  const focusEl = h('div', { class: 'bs-focus' });
  const listWrap = h('div', { class: 'bs-list-wrap' });
  const marginEl = h('aside', { class: 'bs-margin' }, tabsEl, focusEl, listWrap);

  const stage = h('div', { class: 'bs-stage' }, tableEl, marginEl);

  const editSheet = createEditSheet(w, app, {
    write,
    writingDone: () => writing,
    addedGo,
    onUpdated: () => { rebuildData(); renderAll(); },
    onClose: () => { editBtn.focus({ preventScroll: true }); },
  });

  page.append(head, stage, editSheet.el);

  const renderer = createFlatBookRenderer(canvas, page, model, () => drawBook());

  // ---- Header & Left Under-Table Rendering ----
  let renderedDesc = null;
  let renderedTitle = null;
  function renderHeader() {
    const by = (w.author || '') + (w.translator ? ` · translated by ${w.translator}` : '');
    byEl.textContent = by;
    byEl.hidden = !by;
    const titleStr = w.title || w.id;
    if (titleStr !== renderedTitle) {
      renderedTitle = titleStr;
      setTitleContent(titleEl, titleStr);
      Object.assign(titleEl.dataset, capitals(titleStr).dataset || {});
      requestAnimationFrame(() => { if (!dead && titleEl.isConnected) fitBalancedTitle(titleEl); });
    }

    const sum = bookSummary(w, { sessions, overallPace, pageModel });
    const progress = model.progress;
    const isFresh = progress === 0 && !w.lastOpened && !sessions.length && reading(w) === 'unread';

    const facts = [
      w.yearLabel || w.year,
      sum.pageWord,
      pageModel.scanOnly ? 'Pictures only' : null,
      !pageModel.scanOnly && progress > 0 && progress < 1 ? `${sum.pct}% read` : null,
      !pageModel.scanOnly && progress >= 1 ? 'Read' : null,
      sum.timePhrase || null,
      isFresh && w.acquired ? (w.acquired === localIso() ? 'Added today' : `Added ${fmtDate(w.acquired)}`) : null,
    ].filter(Boolean);

    const showStill = lastLineChoice(w) === 'read';
    const factsKey = facts.map(String).join('\0');
    factsEl.hidden = !facts.length && !showStill;
    if (factsKey !== lastFactsKey || showStill !== lastShowStill) {
      if (factsKey !== lastFactsKey) {
        while (factsEl.firstChild && factsEl.firstChild !== stillSep && factsEl.firstChild !== stillBtn) {
          factsEl.firstChild.remove();
        }
        const before = stillSep.parentElement === factsEl ? stillSep : (stillBtn.parentElement === factsEl ? stillBtn : null);
        const nodes = facts.flatMap((f, i) => (i ? [h('span', { class: 'sep', 'aria-hidden': 'true' }, '·'), h('span', null, f)] : [h('span', null, f)]));
        for (const n of nodes) factsEl.insertBefore(n, before);
        lastFactsKey = factsKey;
      }
      if (showStill) {
        if (facts.length) {
          if (stillSep.parentElement !== factsEl) factsEl.insertBefore(stillSep, stillBtn.parentElement === factsEl ? stillBtn : null);
        } else {
          stillSep.remove();
        }
        if (stillBtn.parentElement !== factsEl) factsEl.append(stillBtn);
      } else {
        stillSep.remove();
        stillBtn.remove();
      }
      lastShowStill = showStill;
    }
    const label = sum.openWord;
    if (openBtn.textContent !== label) openBtn.textContent = label;
    openBtn.setAttribute('aria-label', `${label} ${w.title || w.id}`);

    const rawDesc = typeof w.description === 'string' ? w.description.trim() : '';
    if (rawDesc !== renderedDesc) {
      renderedDesc = rawDesc;
      const descEl = renderDescription(w, { maxParas: 3, maxChars: 640, className: 'bk-desc bs-desc' });
      descSlot.hidden = !descEl;
      descSlot.replaceChildren(...(descEl ? [descEl] : []));
    }

    // Sync writable note + reversible action rows + quiet metadata + Edit details at foot of left side
    followNote();
    sayPageAdded();
    sayPageMoved();
    sayPageMended();

    const totalSec = sessions.reduce((acc, s) => acc + (s.seconds || 0), 0);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.round((totalSec % 3600) / 60);
    const shelfParts = [];
    if (w.collections?.length) shelfParts.push(w.collections.join(', '));
    if (w.tags?.length) shelfParts.push(w.tags.join(', '));

    const footParts = [];
    if (sessions.length) {
      const dur = hrs ? `${hrs} h ${mins} m read` : `${Math.max(1, mins)} min read`;
      const nSittings = countSittings(sessions) || sessions.length;
      footParts.push(`${count(nSittings, 'sitting')} · ${dur}`);
    }
    if (w.lastOpened) footParts.push(`Last opened ${fmtDate(w.lastOpened)}`);
    else if (w.edition && w.edition !== 'EPUB') footParts.push(w.edition.replace(/\s*·\s*Project Gutenberg EPUB/i, ''));

    const ocrText = w.machineReading ? 'Read by a machine · ' + ocrLanguageLabel(w.ocr?.language || w.language) : '';
    ocrMetaRow.hidden = !ocrText;
    if (ocrMetaRow.textContent !== ocrText) ocrMetaRow.textContent = ocrText;
    const shelfText = shelfParts.join(' · ');
    shelfMetaRow.hidden = !shelfText;
    if (shelfMetaRow.textContent !== shelfText) shelfMetaRow.textContent = shelfText;
    const footText = footParts.join(' · ');
    footMetaSpan.hidden = !footText;
    if (footMetaSpan.textContent !== footText) footMetaSpan.textContent = footText;
  }

  // ---- Open a slip (mark/note -> Reader at mark; question -> Reader at exact line with answer open) ----
  const slipHref = a => (a.isQuestion ? questionHref(a) : (hrefFor(a.id) || `#reader/${a.textId || w.id}`));
  const openSlip = a => {
    if (!a) return;
    if (a.isQuestion) showQuestion(a.id);
    else app.go(slipHref(a));
  };
  const slipMatchesTab = (a, tab) => {
    if (!a) return false;
    if (tab === 'questions') return Boolean(a.isQuestion);
    if (tab === 'notes') return !a.isQuestion && Boolean(a.hasNote);
    if (tab === 'marks') return !a.isQuestion;
    return false;
  };
  const syncActiveSlipForTab = (tab) => {
    if (!['marks', 'notes', 'questions'].includes(tab)) return;
    if (slipMatchesTab(model.slips[activeSlipIndex], tab)) return;
    const pick = model.slips.findIndex(a => slipMatchesTab(a, tab));
    if (pick >= 0) activeSlipIndex = pick;
  };

  // ---- Filtered list of slips for current tab ----
  function visibleSlips() {
    if (activeTab === 'questions') return model.slips.map((a, idx) => ({ a, idx })).filter(x => x.a.isQuestion);
    if (activeTab === 'notes') return model.slips.map((a, idx) => ({ a, idx })).filter(x => !x.a.isQuestion && x.a.hasNote);
    return model.slips.map((a, idx) => ({ a, idx })).filter(x => !x.a.isQuestion);
  }

  // ---- Right-hand Tabs ----
  function renderTabs() {
    const slips = model.slips;
    const markCount = slips.filter(a => !a.isQuestion).length;
    const noteCount = slips.filter(a => !a.isQuestion && a.hasNote).length;
    const qCount = slips.filter(a => a.isQuestion).length;
    const fChaps = foundChapters();
    const chCount = fChaps.length
      ? (fChaps.filter(c => !c.opening).length || fChaps.length)
      : pageModel.chapters.filter(c => c.label).length;
    const items = [];
    if (slips.length) {
      if (markCount) items.push(['marks', count(markCount, 'mark')]);
      if (noteCount) items.push(['notes', count(noteCount, 'note')]);
      if (qCount) items.push(['questions', count(qCount, 'question')]);
      if (chCount) items.push(['chapters', count(chCount, 'chapter')]);
    } else if (pageModel.scanOnly && pageModel.hasPages) {
      items.push(['chapters', chCount > 1 ? count(chCount, 'section') : count(pageModel.total, 'page')]);
    } else if ((model.progress > 0 || model.started) && (chCount || pageModel.hasPages)) {
      items.push(['chapters', chCount ? count(chCount, 'chapter') : 'Chapters']);
    } else if (chCount || excerpt.lines.length) {
      items.push(['opening', 'Opening']);
      if (chCount) items.push(['chapters', count(chCount, chCount <= 3 ? 'part' : 'chapter')]);
    }

    tabsEl.hidden = !items.length;
    const existingTabs = [...tabsEl.querySelectorAll('.bs-tab')];
    const sameTabIds = existingTabs.length === items.length && existingTabs.every((btn, i) => btn.dataset.tab === items[i][0]);
    if (sameTabIds) {
      items.forEach(([id, label], i) => {
        const btn = existingTabs[i];
        btn.classList.toggle('on', activeTab === id);
        btn.setAttribute('aria-selected', String(activeTab === id));
        if (btn.textContent !== label) btn.textContent = label;
      });
      return;
    }
    const focusedTab = tabsEl.contains(document.activeElement) ? document.activeElement?.dataset?.tab || null : null;
    tabsEl.replaceChildren(...items.map(([id, label]) =>
      h('button', {
        type: 'button',
        role: 'tab',
        'data-tab': id,
        class: 'bs-tab' + (activeTab === id ? ' on' : ''),
        'aria-selected': String(activeTab === id),
        onclick: () => { activeTab = id; syncActiveSlipForTab(id); renderRight(); drawBook(); },
      }, label)));
    if (focusedTab) {
      (tabsEl.querySelector(`.bs-tab[data-tab="${CSS.escape(focusedTab)}"]`) || tabsEl.querySelector('.bs-tab.on'))?.focus({ preventScroll: true });
    }
  }

  // ---- Right-hand Focused Passage (the passage ITSELF is the clickable link — no "Open at this note" button!) ----
  let lastFocusSig = '';
  let currentFocusSlip = null;
  function patchFocusLink(key, { cls, href, onclick, children }) {
    const prev = focusEl.firstElementChild;
    if (prev && prev.tagName === 'A' && prev.dataset.focusKey === key) {
      prev.className = cls;
      if (prev.getAttribute('href') !== href) prev.setAttribute('href', href);
      prev.onclick = onclick || null;
      prev.replaceChildren(...children.filter(Boolean));
      return;
    }
    const hadFocus = focusEl.contains(document.activeElement);
    const link = h('a', {
      class: cls,
      'data-focus-key': key,
      href,
      ...(onclick ? { onclick } : {}),
    }, ...children.filter(Boolean));
    focusEl.replaceChildren(link);
    if (hadFocus) link.focus({ preventScroll: true });
  }

  function renderFocus() {
    const slips = model.slips;

    if ((activeTab === 'marks' || activeTab === 'notes' || activeTab === 'questions') && slips.length && activeSlipIndex >= 0) {
      const a = slips[activeSlipIndex];
      const targetHref = slipHref(a);
      const where = [a.chapLabel, `${a.pageExact ? '' : '~'}p.\u00a0${pageModel.formatPage(a.page)}`].filter(Boolean).join(' · ');
      focusEl.hidden = false;
      currentFocusSlip = a;
      if (a.isQuestion) {
        const whoDate = [a.two ? a.agents.map(agentName).join(' · ') : agentName(a.agent), a.date ? fmtDate(a.date) : ''].filter(Boolean).join(' · ');
        const sig = `q|${a.id}|${targetHref}|${where}|${whoDate}|${a.question || ''}|${a.answer || ''}|${a.agent || ''}`;
        if (sig === lastFocusSig && focusEl.firstElementChild) return;
        lastFocusSig = sig;
        patchFocusLink('q:' + a.id, {
          cls: 'bs-focus-link',
          href: targetHref,
          onclick: e => { e.preventDefault(); openSlip(currentFocusSlip); },
          children: [
            h('span', { class: 'bs-focus-where' },
              h('span', null, where),
              whoDate ? h('span', null, whoDate) : null),
            h('p', { class: 'bs-focus-q', dir: 'auto' }, a.question),
            a.answer ? h('p', { class: 'bs-focus-ans', 'data-agent': a.agent, dir: 'auto' }, a.answer) : null,
          ],
        });
        return;
      }
      const dateStr = a.date ? fmtDate(a.date) : '';
      const noteHtml = a.hasNote ? inlineMarkdownHtml(a.note, { ellipsis: false }) : '';
      const sig = `m|${a.id}|${targetHref}|${where}|${dateStr}|${a.quote || ''}|${noteHtml}`;
      if (sig === lastFocusSig && focusEl.firstElementChild) return;
      lastFocusSig = sig;
      patchFocusLink('m:' + a.id, {
        cls: 'bs-focus-link',
        href: targetHref,
        children: [
          h('span', { class: 'bs-focus-where' },
            h('span', null, where),
            dateStr ? h('span', null, dateStr) : null),
          a.quote ? h('blockquote', { class: 'bs-focus-quote', dir: 'auto' }, wrapQuote(a.quote)) : null,
          a.hasNote ? h('p', { class: 'bs-focus-note', dir: 'auto', html: noteHtml }) : null,
        ],
      });
      return;
    }

    if (pageModel.scanOnly) {
      focusEl.hidden = false;
      const href = openTarget(w.id);
      const sig = `scan|${href}|${pageModel.total}`;
      if (sig === lastFocusSig && focusEl.firstElementChild) return;
      lastFocusSig = sig;
      patchFocusLink('scan', {
        cls: 'bs-focus-link',
        href,
        children: [
          h('span', { class: 'bs-focus-where' }, h('span', null, `Pictures only · ${count(pageModel.total, 'page')}`)),
          h('p', { class: 'bs-opening-scene' }, 'Scanned pages without text.'),
        ],
      });
      return;
    }

    if ((model.progress > 0 || model.started) && excerpt.lines.length) {
      focusEl.hidden = false;
      const pausedPlace = store.get('place.' + w.id, null);
      const exLabel = chapterNameAt(w, pausedPlace || { textId: excerpt.textId }, cleanChapterLabel(excerpt.title), { hideRange: true });
      const where = through(w) ? exLabel : ['Where you paused', exLabel, `${model.currentPageExact ? '' : '~'}p.\u00a0${pageModel.formatPage(model.currentPage)}`].filter(Boolean).join(' · ');
      const href = excerpt.href || openTarget(w.id);
      const openedStr = w.lastOpened ? fmtDate(w.lastOpened) : '';
      const sig = `paused|${href}|${where}|${openedStr}|${excerpt.lines[0]}`;
      if (sig === lastFocusSig && focusEl.firstElementChild) return;
      lastFocusSig = sig;
      patchFocusLink('paused', {
        cls: 'bs-focus-link',
        href,
        children: [
          h('span', { class: 'bs-focus-where' },
            h('span', null, where),
            openedStr ? h('span', null, openedStr) : null),
          h('blockquote', { class: 'bs-focus-quote', dir: 'auto' }, excerpt.lines[0]),
        ],
      });
      return;
    }

    if (activeTab === 'opening' && excerpt.lines.length) {
      focusEl.hidden = false;
      const href = openTarget(w.id);
      const sig = `opening|${href}|${excerpt.lines.join('\n')}`;
      if (sig === lastFocusSig && focusEl.firstElementChild) return;
      lastFocusSig = sig;
      const body = excerpt.lines.map(line => {
        const scene = /^SCENE:\s*(.*)$/i.exec(line);
        if (scene) return h('p', { class: 'bs-opening-scene', dir: 'auto' }, scene[1]);
        const sp = /^([A-Z]{2,}):\s*(.*)$/.exec(line);
        if (sp) return h('p', { class: 'bs-opening-p', dir: 'auto' }, h('span', { class: 'bs-speaker' }, sp[1]), sp[2]);
        return h('p', { class: 'bs-opening-p', dir: 'auto' }, line);
      });
      patchFocusLink('opening', { cls: 'bs-focus-link bs-opening-link', href, children: body });
      return;
    }

    lastFocusSig = '';
    focusEl.hidden = true;
    focusEl.replaceChildren();
  }

  // ---- Virtualized / Fast List Renderer (handles 2,000 marks effortlessly + keeps place, focus & presses!) ----
  const ROW_H_EST = 54;
  let virtState = null;

  function patchSlipRow(row, { a, idx }) {
    row._slip = a;
    row._slipIdx = idx;
    const isAct = idx === activeSlipIndex;
    const isVirt = row.classList.contains('bs-virt-row');
    row.className = 'bs-item' + (isAct ? ' active' : '') + (a.isQuestion ? ' is-question' : '') + (isVirt ? ' bs-virt-row' : '');
    const href = slipHref(a);
    if (row.getAttribute('href') !== href) row.setAttribute('href', href);
    row.dataset.slipIdx = String(idx);
    row.dataset.slipId = String(a.id || '');
    const pg = row.querySelector('.bs-pg');
    const pgText = `${a.pageExact ? '' : '~'}p.\u00a0${pageModel.formatPage(a.page)}`;
    if (pg && pg.textContent !== pgText) pg.textContent = pgText;
    const dot = row.querySelector('.bs-dot');
    if (dot) {
      dot.className = 'bs-dot' + (a.isQuestion ? ' is-question' : a.hasNote ? ' is-note' : '');
      if (a.isQuestion && a.agent) dot.dataset.agent = a.agent;
      else delete dot.dataset.agent;
    }
    const snip = row.querySelector('.bs-snip');
    if (snip) {
      const notePreview = a.hasNote ? plainLine(a.note, { maxWords: 24, maxChars: 140 }) : '';
      const wantQ = a.isQuestion ? (a.question || '') : (a.quote || '');
      const wantSub = a.isQuestion ? (a.answer || '') : notePreview;
      const qEl = snip.querySelector('.bs-snip-q');
      const subSel = a.isQuestion ? '.bs-snip-ans' : '.bs-snip-n';
      const subEl = snip.querySelector(subSel);
      if ((qEl?.textContent || '') !== wantQ || (subEl?.textContent || '') !== wantSub || Boolean(qEl) !== Boolean(wantQ) || Boolean(subEl) !== Boolean(wantSub)) {
        snip.replaceChildren(...(a.isQuestion
          ? [h('span', { class: 'bs-snip-q', dir: 'auto' }, a.question), a.answer ? h('span', { class: 'bs-snip-ans', dir: 'auto' }, a.answer) : null]
          : [a.quote ? h('span', { class: 'bs-snip-q', dir: 'auto' }, a.quote) : null, a.hasNote ? h('span', { class: 'bs-snip-n', dir: 'auto' }, notePreview) : null]).filter(Boolean));
      }
    }
  }

  function renderList() {
    const prevTab = virtState?.tab || null;
    const prevScrollTop = virtState?.scroller?.scrollTop ?? 0;
    const prevActive = listWrap.contains(document.activeElement) ? document.activeElement : null;
    const prevFocusSlipId = prevActive?.closest?.('.bs-item')?.dataset?.slipId || null;
    const prevFocusChId = prevActive?.closest?.('.bs-chap')?.dataset?.chId || null;

    if (activeTab === 'marks' || activeTab === 'notes' || activeTab === 'questions') {
      const items = visibleSlips();

      // Patch plain list in place when the item identities have not changed (e.g. late page numbers or sittings).
      if (items.length <= 240 && virtState?.kind === 'plain' && virtState.tab === activeTab) {
        const rows = [...virtState.scroller.querySelectorAll('.bs-item')];
        if (rows.length === items.length && rows.every((r, i) => r.dataset.slipId === String(items[i].a.id || ''))) {
          for (let i = 0; i < items.length; i++) patchSlipRow(rows[i], items[i]);
          virtState.items = items;
          fitWholeRows(virtState.scroller, '.bs-item');
          return;
        }
      }

      // Patch virtualized list in place when staying on the same tab.
      if (items.length > 240 && virtState?.kind === 'virt' && virtState.tab === activeTab) {
        virtState.updateItems(items);
        return;
      }

      listWrap.replaceChildren();
      virtState = null;

      const scroller = h('div', { class: 'bs-list', role: 'list' });
      scroller.addEventListener('pointerenter', () => { pointerInList = true; });
      scroller.addEventListener('pointerleave', () => { pointerInList = false; });
      scroller.addEventListener('wheel', () => { userListScrollAt = Date.now(); }, { passive: true });
      scroller.addEventListener('touchstart', () => { userListScrollAt = Date.now(); }, { passive: true });

      const buildRow = ({ a, idx }) => {
        const isAct = idx === activeSlipIndex;
        const row = h('a', {
          class: 'bs-item' + (isAct ? ' active' : '') + (a.isQuestion ? ' is-question' : ''),
          role: 'listitem',
          href: slipHref(a),
          'data-slip-idx': String(idx),
          'data-slip-id': String(a.id || ''),
          onclick: e => { if (row._slip?.isQuestion) { e.preventDefault(); openSlip(row._slip); } },
          onpointerenter: () => setActiveSlip(row._slipIdx, { fromList: true }),
          onfocus: () => setActiveSlip(row._slipIdx, { fromList: true }),
        },
        h('span', { class: 'bs-dot' + (a.isQuestion ? ' is-question' : a.hasNote ? ' is-note' : ''), 'data-agent': a.isQuestion ? a.agent : null, 'aria-hidden': 'true' }),
        h('span', { class: 'bs-pg' }, `${a.pageExact ? '' : '~'}p.\u00a0${pageModel.formatPage(a.page)}`),
        a.isQuestion
          ? h('span', { class: 'bs-snip' },
            h('span', { class: 'bs-snip-q', dir: 'auto' }, a.question),
            a.answer ? h('span', { class: 'bs-snip-ans', dir: 'auto' }, a.answer) : null)
          : h('span', { class: 'bs-snip' },
            a.quote ? h('span', { class: 'bs-snip-q', dir: 'auto' }, a.quote) : null,
            a.hasNote ? h('span', { class: 'bs-snip-n', dir: 'auto' }, plainLine(a.note, { maxWords: 24, maxChars: 140 })) : null));
        row._slip = a;
        row._slipIdx = idx;
        return row;
      };

      if (items.length <= 240) {
        scroller.append(...items.map(buildRow));
        listWrap.append(scroller);
        scroller.addEventListener('scroll', () => syncListFade(scroller, '.bs-item'), { passive: true });
        virtState = { kind: 'plain', tab: activeTab, scroller, items, selector: '.bs-item' };
        if (prevTab === activeTab && prevScrollTop > 0) scroller.scrollTop = prevScrollTop;
        if (prevFocusSlipId) {
          scroller.querySelector(`.bs-item[data-slip-id="${CSS.escape(prevFocusSlipId)}"]`)?.focus({ preventScroll: true });
        }
        requestAnimationFrame(() => {
          if (dead || !scroller.isConnected) return;
          fitWholeRows(scroller, '.bs-item');
          if (pendingListScroll != null) {
            scroller.scrollTop = pendingListScroll;
            pendingListScroll = null;
          } else if (prevTab !== activeTab) {
            syncActiveRow({ reveal: true });
          }
          fitWholeRows(scroller, '.bs-item');
        });
      } else {
        // Windowed virtual list for 2,000+ marks: fixed-height rows in an absolute stage
        const rowH = Math.round(ROW_H_EST * scale * textZoom());
        const spacer = h('div', { class: 'bs-virt-stage', style: { height: (items.length * rowH) + 'px' } });
        scroller.append(spacer);
        listWrap.append(scroller);

        let curItems = items;
        const mounted = new Map(); // listPos -> DOM element (reused in place so keyboard focus is never torn out!)
        const paintWindow = () => {
          const top = scroller.scrollTop;
          const viewH = scroller.clientHeight || 500;
          const start = Math.max(0, Math.floor(top / rowH) - 8);
          const end = Math.min(curItems.length, Math.ceil((top + viewH) / rowH) + 8);
          const keep = new Set();
          for (let i = start; i < end; i++) keep.add(i);
          // Always keep a focused row mounted even while scrolling
          const focused = document.activeElement?.closest?.('.bs-virt-row');
          for (const [pos, el] of mounted) {
            if (!keep.has(pos) && el !== focused) { el.remove(); mounted.delete(pos); }
          }
          let anchor = null;
          for (let i = end - 1; i >= start; i--) {
            let el = mounted.get(i);
            if (!el) {
              el = buildRow(curItems[i]);
              el.classList.add('bs-virt-row');
              el.style.top = (i * rowH) + 'px';
              el.style.height = rowH + 'px';
              mounted.set(i, el);
              spacer.insertBefore(el, anchor);
            } else {
              patchSlipRow(el, curItems[i]);
              el.style.top = (i * rowH) + 'px';
            }
            anchor = el;
          }
        };
        const updateItems = (nextItems) => {
          curItems = nextItems;
          virtState.items = nextItems;
          spacer.style.height = (curItems.length * rowH) + 'px';
          const byId = new Map();
          for (const el of mounted.values()) {
            if (el.dataset.slipId) byId.set(el.dataset.slipId, el);
          }
          mounted.clear();
          const top = scroller.scrollTop;
          const viewH = scroller.clientHeight || 500;
          const start = Math.max(0, Math.floor(top / rowH) - 8);
          const end = Math.min(curItems.length, Math.ceil((top + viewH) / rowH) + 8);
          const used = new Set();
          for (let i = start; i < end; i++) {
            const id = String(curItems[i].a.id || '');
            const reuse = byId.get(id);
            if (reuse) {
              patchSlipRow(reuse, curItems[i]);
              reuse.style.top = (i * rowH) + 'px';
              mounted.set(i, reuse);
              used.add(reuse);
            }
          }
          const focused = document.activeElement?.closest?.('.bs-virt-row');
          for (const el of byId.values()) {
            if (!used.has(el) && el !== focused) el.remove();
          }
          paintWindow();
          fitWholeRows(scroller, null, rowH);
        };
        scroller.addEventListener('scroll', () => {
          if (pointerInList) userListScrollAt = Date.now();
          paintWindow();
          syncListFade(scroller, null, rowH);
        }, { passive: true });
        if (prevTab === activeTab && prevScrollTop > 0) scroller.scrollTop = prevScrollTop;
        paintWindow();
        virtState = { kind: 'virt', tab: activeTab, scroller, items: curItems, rowH, paintWindow, updateItems };
        if (prevFocusSlipId) {
          scroller.querySelector(`.bs-item[data-slip-id="${CSS.escape(prevFocusSlipId)}"]`)?.focus({ preventScroll: true });
        }
        requestAnimationFrame(() => {
          if (dead || !scroller.isConnected) return;
          fitWholeRows(scroller, null, rowH);
          if (pendingListScroll != null) {
            scroller.scrollTop = pendingListScroll;
            pendingListScroll = null;
          }
          paintWindow();
        });
      }
      return;
    }

    // Chapters / sections list (unnamed texts still count for pages, but have no row in the list)
    const pausedPlace = store.get('place.' + w.id, null);
    const currentId = store.get('last.' + w.id, null) || pausedPlace?.textId;
    const fChaps = foundChapters();
    const chaps = fChaps.length ? fChaps : pageModel.chapters.filter(c => c.label);
    const activeHeadingIdx = fChaps.length ? headingIndexAt(w, pausedPlace || (currentId ? { textId: currentId } : null)) : -1;

    // Patch existing chapter rows in place when the row keys match (e.g. headings or sessions arrived).
    if (chaps.length && virtState?.kind === 'chapters' && virtState.tab === activeTab) {
      const existingRows = [...virtState.scroller.querySelectorAll('.bs-chap')];
      const keysMatch = existingRows.length === chaps.length
        && existingRows.every((r, i) => r.dataset.chId === (chaps[i].found ? chaps[i].key : chaps[i].id));
      if (keysMatch) {
        for (let i = 0; i < chaps.length; i++) {
          const c = chaps[i];
          const row = existingRows[i];
          const clean = c.found ? c.label : cleanChapterLabel(c.label);
          const rowKey = c.found ? c.key : c.id;
          const isHere = c.found
            ? (model.progress > 0 && (activeHeadingIdx >= 0 ? c.headingIdx === activeHeadingIdx : (model.currentPage >= c.startPage && model.currentPage < c.startPage + c.pages)))
            : (c.id === currentId || (model.progress > 0 && model.currentPage >= c.startPage && model.currentPage < c.startPage + c.pages));
          const isRead = model.progress > 0 && c.f0 < model.progress && !isHere;
          const isHover = (c.found ? hoverPage?.chapter?.key === rowKey : hoverPage?.chapter?.id === c.id);
          row.className = `bs-chap ${isHere ? 'here' : isRead ? 'read' : 'unread'}${isHover ? ' hover-ch' : ''}`;
          const href = c.found && c.blockId ? `#reader/${c.id}?at=${encodeURIComponent(c.blockId)}` : `#reader/${c.id}`;
          if (row.getAttribute('href') !== href) row.setAttribute('href', href);
          row._chap = c;
          row._clean = clean;
          const nameEl = row.querySelector('.bs-chap-name');
          if (nameEl && nameEl.textContent !== clean) nameEl.textContent = clean;
          const pgEl = row.querySelector('.bs-pg');
          const chExact = c.found ? pageModel.isHeadingPageExact(c) : pageModel.isChapterStartExact(c.index);
          const pgText = `${chExact ? '' : '~'}p.\u00a0${pageModel.formatPage(c.startPage)}`;
          row._pgText = pgText;
          if (pgEl && pgEl.textContent !== pgText) pgEl.textContent = pgText;
        }
        fitWholeRows(virtState.scroller, '.bs-chap');
        return;
      }
    }

    listWrap.replaceChildren();
    virtState = null;

    const scroller = h('div', { class: 'bs-chaps', role: 'list' });
    if (!chaps.length) {
      if (!pageModel.hasPages) return;
      // Picture-only scan without chapter headings: offer evenly spaced page landmarks
      const step = Math.max(1, Math.round(pageModel.total / 12));
      for (let p = 1; p <= pageModel.total; p += step) {
        const frac = (p - 1) / Math.max(1, pageModel.total);
        scroller.append(h('a', {
          class: 'bs-chap unread',
          role: 'listitem',
          href: openTarget(w.id),
          onclick: e => { e.preventDefault(); openAtFraction(frac); },
        }, h('span', { class: 'bs-chap-mark' }), h('span', null, `Page ${pageModel.formatPage(p)}`), h('span', { class: 'bs-pg' }, `p.\u00a0${pageModel.formatPage(p)}`)));
      }
    } else {
      // Detect chapters sharing the exact same cleaned title so we can quietly show first words to distinguish them
      const dupCounts = new Map();
      for (const c of chaps) {
        const k = cleanChapterLabel(c.label).toLowerCase();
        dupCounts.set(k, (dupCounts.get(k) || 0) + 1);
      }
      const dupIds = new Set();
      for (const c of chaps) {
        const clean = c.found ? c.label : cleanChapterLabel(c.label);
        const isDup = (dupCounts.get(clean.toLowerCase()) || 0) > 1;
        if (isDup) dupIds.add(c.id);
        const rowKey = c.found ? c.key : c.id;
        const isHere = c.found
          ? (model.progress > 0 && (activeHeadingIdx >= 0 ? c.headingIdx === activeHeadingIdx : (model.currentPage >= c.startPage && model.currentPage < c.startPage + c.pages)))
          : (c.id === currentId || (model.progress > 0 && model.currentPage >= c.startPage && model.currentPage < c.startPage + c.pages));
        const isRead = model.progress > 0 && c.f0 < model.progress && !isHere;
        const isHover = (c.found ? hoverPage?.chapter?.key === rowKey : hoverPage?.chapter?.id === c.id);
        const incipit = isDup ? chapterIncipit(c.id, c.blockId) : '';
        const incipitEl = isDup ? h('span', { class: 'bs-chap-hint', dir: 'auto' }, incipit) : null;
        const href = c.found && c.blockId ? `#reader/${c.id}?at=${encodeURIComponent(c.blockId)}` : `#reader/${c.id}`;
        const chExact = c.found ? pageModel.isHeadingPageExact(c) : pageModel.isChapterStartExact(c.index);
        const chPgText = `${chExact ? '' : '~'}p.\u00a0${pageModel.formatPage(c.startPage)}`;
        const row = h('a', {
          class: `bs-chap ${isHere ? 'here' : isRead ? 'read' : 'unread'}${isHover ? ' hover-ch' : ''}`,
          role: 'listitem',
          'data-ch-id': rowKey,
          ...(c.found && c.blockId ? { 'data-text-id': c.id, 'data-block-id': c.blockId } : {}),
          href,
          onclick: e => {
            const cur = row._chap;
            if (!cur?.found || !cur.blockId) return;
            if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            e.preventDefault();
            app.go(`#reader/${cur.id}`, { state: { block: cur.blockId, at: 0 } });
          },
          onpointerenter: () => {
            const cur = row._chap, lbl = row._clean, pg = row._pgText;
            if (!cur) return;
            hoverPage = { frac: cur.f0, page: cur.startPage, chapter: cur, label: !cur.found && pageRange(cur.label) ? pg : `${lbl} · ${pg}` };
            drawBook();
          },
          onpointerleave: () => { hoverPage = null; drawBook(); },
        },
        h('span', { class: 'bs-chap-mark', 'aria-hidden': 'true' }),
        h('span', { class: 'bs-chap-title' },
          h('span', { class: 'bs-chap-name', dir: 'auto' }, clean),
          incipitEl),
        h('span', { class: 'bs-pg' }, chPgText));
        row._chap = c;
        row._clean = clean;
        row._pgText = chPgText;
        scroller.append(row);
      }
      if (dupIds.size) loadDuplicateIncipits([...dupIds], scroller);
    }
    listWrap.append(scroller);
    scroller.addEventListener('scroll', () => syncListFade(scroller, '.bs-chap'), { passive: true });
    virtState = { kind: 'chapters', tab: activeTab, scroller, selector: '.bs-chap' };
    if (prevTab === activeTab && prevScrollTop > 0) scroller.scrollTop = prevScrollTop;
    if (prevFocusChId) {
      scroller.querySelector(`.bs-chap[data-ch-id="${CSS.escape(prevFocusChId)}"]`)?.focus({ preventScroll: true });
    }
    requestAnimationFrame(() => {
      if (dead || !scroller.isConnected) return;
      fitWholeRows(scroller, '.bs-chap');
      if (pendingListScroll != null) {
        scroller.scrollTop = pendingListScroll;
        pendingListScroll = null;
        fitWholeRows(scroller, '.bs-chap');
        return;
      }
      if (prevTab !== activeTab) {
        const here = scroller.querySelector('.bs-chap.here');
        if (here && here.offsetTop > scroller.clientHeight * 0.7) {
          snapWholeRowTop(scroller, '.bs-chap', Math.max(0, here.offsetTop - scroller.clientHeight * 0.35), here.offsetTop);
          fitWholeRows(scroller, '.bs-chap');
        }
      }
    });
  }

  function chapterIncipit(textId, afterBlockId = null) {
    const ch = chapterCache.get(textId);
    if (!ch?.blocks?.length) return '';
    let start = 0;
    if (afterBlockId) {
      const idx = ch.blocks.findIndex(x => x.id === afterBlockId);
      if (idx >= 0) start = idx + 1;
    }
    const b = ch.blocks.slice(start).find(x => x.text && x.text.trim().length > 18 && !/^(PERSONS OF THE DIALOGUE|SCENE|CONTENTS):?/i.test(x.text.trim()));
    if (!b) return '';
    const words = b.text.trim().replace(/^[A-Z]{2,}:\s*/, '').split(/\s+/).slice(0, 7).join(' ');
    return words ? words.replace(/[,;:\s]+$/, '') + '…' : '';
  }

  function loadDuplicateIncipits(ids, scroller) {
    for (const id of ids) {
      if (chapterCache.has(id)) continue;
      api('GET', '/api/texts/' + encodeURIComponent(id)).then(ch => {
        if (dead || !ch) return;
        chapterCache.set(id, ch);
        if (!scroller.isConnected) return;
        let touched = false;
        for (const row of scroller.querySelectorAll(`.bs-chap[data-ch-id="${CSS.escape(id)}"], .bs-chap[data-text-id="${CSS.escape(id)}"]`)) {
          const hint = row.querySelector('.bs-chap-hint');
          if (!hint) continue;
          hint.textContent = chapterIncipit(id, row.dataset.blockId || null);
          touched = true;
        }
        if (touched && virtState?.scroller === scroller) fitWholeRows(scroller, '.bs-chap');
      }).catch(() => {});
    }
  }

  /** Soften top/bottom edges only when a row is mid-scroll across them; keep resting whole rows crisp. */
  function syncListFade(scroller, selector, rowH = 0) {
    if (!scroller?.isConnected || getComputedStyle(scroller).overflowY === 'visible') {
      scroller?.style.setProperty('--bs-top-fade', '0px');
      scroller?.style.setProperty('--bs-bot-fade', '0px');
      return;
    }
    const viewH = scroller.clientHeight;
    if (!viewH) return;
    let topClip = false, botClip = false;
    if (rowH > 0) {
      const st = scroller.scrollTop;
      const topRem = st % rowH;
      topClip = topRem > 1 && topRem < rowH - 1;
      const botPos = st + viewH;
      const botRem = botPos % rowH;
      botClip = botPos < scroller.scrollHeight - 2 && botRem > 1 && botRem < rowH - 1;
    } else if (selector) {
      const sRect = scroller.getBoundingClientRect();
      for (const r of scroller.querySelectorAll(selector)) {
        const top = r.getBoundingClientRect().top - sRect.top;
        const bot = r.getBoundingClientRect().bottom - sRect.top;
        if (bot <= 0) continue;
        if (top >= viewH) break;
        if (top < -1 && bot > 1) topClip = true;
        if (top < viewH - 1 && bot > viewH + 1) botClip = true;
      }
    }
    scroller.style.setProperty('--bs-top-fade', topClip ? '20px' : '0px');
    scroller.style.setProperty('--bs-bot-fade', botClip ? '24px' : '0px');
  }

  /** Size the scrollable list to whole visible rows so the bottom row is never sliced in half. */
  function fitWholeRows(scroller, selector, rowH = 0) {
    if (!scroller?.isConnected) return;
    const avail = Math.floor(listWrap.clientHeight);
    if (avail <= 0 || getComputedStyle(scroller).overflowY === 'visible') {
      scroller.style.maxHeight = '';
      syncListFade(scroller, selector, rowH);
      return;
    }
    if (rowH > 0) {
      const totalH = virtState?.items ? virtState.items.length * rowH : scroller.scrollHeight;
      if (totalH <= avail) {
        scroller.style.maxHeight = '';
      } else {
        const fit = Math.floor(avail / rowH) * rowH;
        scroller.style.maxHeight = fit >= rowH ? fit + 'px' : '';
      }
      syncListFade(scroller, null, rowH);
      return;
    }
    const all = [...scroller.querySelectorAll(selector)];
    if (!all.length) {
      scroller.style.maxHeight = '';
      syncListFade(scroller, selector);
      return;
    }
    const sRect = scroller.getBoundingClientRect();
    const lastRect = all[all.length - 1].getBoundingClientRect();
    if (scroller.scrollTop <= 0 && lastRect.bottom - sRect.top <= avail + 0.5) {
      scroller.style.maxHeight = '';
      syncListFade(scroller, selector);
      return;
    }
    let bestIdx = -1;
    let bestBot = 0;
    for (let i = 0; i < all.length; i++) {
      const rRect = all[i].getBoundingClientRect();
      const top = rRect.top - sRect.top;
      const bot = rRect.bottom - sRect.top;
      if (bot <= 0) continue;
      if (top >= avail) break;
      if (top >= -1 && bot <= avail + 0.5) {
        bestIdx = i;
        bestBot = bot;
      }
    }
    if (bestIdx >= 0) {
      const nextTop = bestIdx + 1 < all.length ? all[bestIdx + 1].getBoundingClientRect().top - sRect.top : bestBot;
      const fit = Math.floor(Math.min(avail, nextTop >= bestBot - 0.5 ? nextTop : bestBot));
      scroller.style.maxHeight = fit > 0 ? fit + 'px' : '';
    } else {
      scroller.style.maxHeight = '';
    }
    syncListFade(scroller, selector);
  }

  function fitVisibleList() {
    if (!virtState?.scroller?.isConnected) return;
    if (virtState.kind === 'virt') {
      fitWholeRows(virtState.scroller, null, virtState.rowH);
      virtState.paintWindow();
    } else {
      fitWholeRows(virtState.scroller, virtState.selector || (virtState.kind === 'chapters' ? '.bs-chap' : '.bs-item'));
    }
  }

  /** Align scrollTop cleanly to the top edge of a whole row (never cutting a row in half). */
  function snapWholeRowTop(scroller, selector, idealTop, maxTop) {
    const all = [...scroller.querySelectorAll(selector)];
    if (!all.length) { scroller.scrollTop = Math.max(0, idealTop); return; }
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const ceiling = Math.min(maxTop, maxScroll);
    let pick = all[0];
    for (const r of all) {
      if (r.offsetTop > ceiling) break;
      pick = r;
      if (r.offsetTop >= idealTop) break;
    }
    scroller.scrollTop = pick.offsetTop;
  }

  /** Point 5: keep the list in place on slip hover — scroll ONLY if out of view and NEVER while user scrolls! */
  function syncActiveRow({ reveal = false } = {}) {
    if (!virtState || (virtState.kind !== 'plain' && virtState.kind !== 'virt')) return;
    const { scroller, items } = virtState;
    const pos = items.findIndex(x => x.idx === activeSlipIndex);
    if (pos < 0) return;

    if (virtState.kind === 'plain') {
      scroller.querySelector('.bs-item.active')?.classList.remove('active');
      const row = scroller.querySelector(`.bs-item[data-slip-idx="${activeSlipIndex}"]`);
      if (row) {
        row.classList.add('active');
        if (reveal && !pointerInList && Date.now() - userListScrollAt > 900) {
          const rTop = row.offsetTop, rBot = rTop + row.offsetHeight;
          const vTop = scroller.scrollTop, vBot = vTop + scroller.clientHeight;
          if (rTop < vTop || rBot > vBot) {
            snapWholeRowTop(scroller, '.bs-item', Math.max(0, rTop - scroller.clientHeight * 0.35), rTop);
          }
        }
      }
    } else {
      const { rowH, paintWindow } = virtState;
      const rTop = pos * rowH, rBot = rTop + rowH;
      const vTop = scroller.scrollTop, vBot = vTop + scroller.clientHeight;
      if (reveal && !pointerInList && Date.now() - userListScrollAt > 900 && (rTop < vTop || rBot > vBot)) {
        const ideal = Math.max(0, rTop - scroller.clientHeight * 0.35);
        scroller.scrollTop = Math.floor(ideal / rowH) * rowH;
      }
      paintWindow();
    }
  }

  function syncChapterHover() {
    if (virtState?.kind !== 'chapters') return;
    virtState.scroller.querySelector('.bs-chap.hover-ch')?.classList.remove('hover-ch');
    if (hoverPage?.chapter) {
      const k = hoverPage.chapter.key || hoverPage.chapter.id;
      virtState.scroller.querySelector(`.bs-chap[data-ch-id="${CSS.escape(k)}"]`)?.classList.add('hover-ch');
    }
  }

  function setActiveSlip(idx, { fromBook = false, fromList = false, announce = false } = {}) {
    if (idx === activeSlipIndex) return;
    activeSlipIndex = idx;
    const slip = model.slips[idx];
    if (fromBook && slip) {
      const wantTab = slip.isQuestion ? 'questions' : (activeTab === 'notes' && slip.hasNote ? 'notes' : 'marks');
      if (activeTab !== wantTab) {
        activeTab = wantTab;
        renderRight();
      } else {
        renderFocus();
        syncActiveRow({ reveal: true });
      }
    } else {
      renderFocus();
      syncActiveRow({ reveal: fromBook });
    }
    drawBook();
    if (announce && slip) {
      liveStatus.textContent = slip.isQuestion
        ? `Question, page ${pageModel.formatPage(slip.page)}${slip.chapLabel ? ', ' + slip.chapLabel : ''}: ${slip.question}.`
        : `${slip.hasNote ? 'Note' : 'Mark'}, page ${pageModel.formatPage(slip.page)}${slip.chapLabel ? ', ' + slip.chapLabel : ''}.`;
    }
  }

  function renderRight() {
    const bare = !model.slips.length && !pageModel.chapters.length && !pageModel.hasPages && !excerpt.lines.length;
    stage.classList.toggle('is-bare', bare);
    marginEl.hidden = bare;
    if (bare) {
      tabsEl.replaceChildren();
      focusEl.replaceChildren();
      listWrap.replaceChildren();
      virtState = null;
      return;
    }
    renderTabs();
    renderFocus();
    renderList();
  }

  function drawBook() {
    if (dead || !canvas.isConnected) return;
    const theme = document.documentElement.dataset.theme || state.theme || 'proof';
    const dark = (document.documentElement.dataset.light || state.light) === 'night';
    const u = scale * textZoom();
    renderer.render({
      activeSlipIndex: (activeTab === 'marks' || activeTab === 'notes' || activeTab === 'questions') ? activeSlipIndex : -1,
      hoverPage,
      hoverBand,
      theme,
      dark,
      u,
    });
  }

  function renderAll() {
    if (dead || !page.isConnected) return;
    renderHeader();
    renderRight();
    drawBook();
  }

  // ---- Press on pages or sitting bands → open Reader right at that exact chapter / block / PDF page ----
  async function openChapterAt(chapter, within) {
    if (!chapter) { app.go(openTarget(w.id)); return; }
    if (within <= 0.04 && !pageModel.scanOnly) {
      app.go(`#reader/${chapter.id}`);
      return;
    }
    try {
      let chData = chapterCache.get(chapter.id);
      if (!chData) {
        chData = await api('GET', '/api/texts/' + encodeURIComponent(chapter.id));
        chapterCache.set(chapter.id, chData);
      }
      const blocks = chData?.blocks || [];
      if (blocks.length) {
        if (pageModel.scanOnly) {
          const pdfBlocks = blocks.filter(b => b.kind === 'pdf-page');
          const listB = pdfBlocks.length ? pdfBlocks : blocks;
          const pick = listB[Math.min(listB.length - 1, Math.floor(within * listB.length))];
          if (pick?.id) { app.go(`#reader/${chapter.id}?at=${encodeURIComponent(pick.id)}`); return; }
        }
        const total = blocks.reduce((n, b) => n + Math.max(1, (b.text || '').length), 0);
        let acc = 0, pick = blocks[0];
        for (const b of blocks) {
          acc += Math.max(1, (b.text || '').length);
          if (acc / total >= within) { pick = b; break; }
        }
        if (pick?.id) { app.go(`#reader/${chapter.id}?at=${encodeURIComponent(pick.id)}`); return; }
      }
    } catch {}
    app.go(`#reader/${chapter.id}`);
  }

  async function openAtFraction(frac) {
    const loc = pageModel.chapterAtFraction(frac);
    if (!loc?.chapter) { app.go(openTarget(w.id)); return; }
    await openChapterAt(loc.chapter, loc.within);
  }

  async function openBand(band) {
    if (!band) return;
    const ch = band.inChapter && band.chapter ? pageModel.byId.get(band.chapter) : null;
    if (ch) { await openChapterAt(ch, band.u0); return; }
    await openAtFraction(band.f0);
  }

  // ---- Pointer & Keyboard Interaction on the Flat Book ----
  bookHit.addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect();
    const hit = renderer.hitTest(e.clientX - r.left, e.clientY - r.top);
    if (!hit) {
      bookHit.style.cursor = 'default';
      delete bookHit.dataset.bandLabel;
      if (hoverPage || hoverBand) { hoverPage = null; hoverBand = null; syncChapterHover(); drawBook(); }
      return;
    }
    bookHit.style.cursor = 'pointer';
    if (hit.kind === 'cover') {
      delete bookHit.dataset.bandLabel;
      if (hoverPage || hoverBand) { hoverPage = null; hoverBand = null; syncChapterHover(); drawBook(); }
      return;
    }
    if (hit.kind === 'slip') {
      delete bookHit.dataset.bandLabel;
      if (hoverPage || hoverBand) { hoverPage = null; hoverBand = null; syncChapterHover(); }
      const slip = model.slips[hit.index];
      const wantTab = slip?.isQuestion ? 'questions' : (activeTab === 'notes' && slip?.hasNote ? 'notes' : 'marks');
      if (activeTab !== wantTab) { activeTab = wantTab; renderRight(); }
      setActiveSlip(hit.index, { fromBook: true });
      return;
    }
    if (hit.kind === 'page') {
      if (hit.band) {
        const label = formatBandEvening(hit.band);
        if (hoverBand?.id !== hit.band.id || hoverBand?.label !== label) {
          hoverBand = { id: hit.band.id, label, band: hit.band };
          hoverPage = null;
          bookHit.dataset.bandLabel = label;
          liveStatus.textContent = label;
          syncChapterHover();
          drawBook();
        }
        return;
      }
      delete bookHit.dataset.bandLabel;
      hoverBand = null;
      if (!pageModel.hasPages) {
        if (hoverPage) { hoverPage = null; syncChapterHover(); drawBook(); }
        return;
      }
      const loc = pageModel.chapterAtFraction(hit.frac);
      const foundCh = foundChapterAtFraction(hit.frac);
      const pg = loc?.page || pageModel.pageForFraction(hit.frac);
      const pgStr = `${pageModel.complete ? '' : '~'}p.\u00a0${pageModel.formatPage(pg)}`;
      const label = foundCh
        ? `${foundCh.label} · ${pgStr}`
        : (loc?.chapter?.label && !pageRange(loc.chapter.label)
          ? `${cleanChapterLabel(loc.chapter.label)} · ${pgStr}`
          : pgStr);
      hoverPage = { frac: hit.frac, page: pg, chapter: foundCh || loc?.chapter || null, label };
      syncChapterHover();
      drawBook();
    }
  });

  bookHit.addEventListener('pointerleave', () => {
    delete bookHit.dataset.bandLabel;
    if (hoverPage || hoverBand) { hoverPage = null; hoverBand = null; keyBandIdx = -1; syncChapterHover(); drawBook(); }
  });

  bookHit.addEventListener('blur', () => {
    if (keyBandIdx >= 0) {
      keyBandIdx = -1;
      delete bookHit.dataset.bandLabel;
      hoverBand = null;
      drawBook();
    }
  });

  bookHit.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect();
    const hit = renderer.hitTest(e.clientX - r.left, e.clientY - r.top);
    if (!hit) return;
    if (hit.kind === 'cover') {
      app.go(openTarget(w.id));
      return;
    }
    if (hit.kind === 'slip' && model.slips[hit.index]) {
      openSlip(model.slips[hit.index]);
      return;
    }
    if (hit.kind === 'page') {
      if (hit.band) openBand(hit.band);
      else openAtFraction(hit.frac);
    }
  });

  // Full keyboard navigation across slips (Up/Down), sitting bands (Left/Right), & chapters on the flat book
  let keyChapIdx = 0;
  let keyBandIdx = -1;
  const selectBandByIndex = idx => {
    const sittings = model.sittings;
    if (!sittings.length) return;
    keyBandIdx = (idx + sittings.length) % sittings.length;
    const band = sittings[keyBandIdx];
    const label = formatBandEvening(band);
    hoverBand = { id: band.id, label, band };
    hoverPage = null;
    bookHit.dataset.bandLabel = label;
    liveStatus.textContent = label;
    syncChapterHover();
    drawBook();
  };
  const clearKeyBand = () => {
    if (keyBandIdx < 0 && !hoverBand) return;
    keyBandIdx = -1;
    hoverBand = null;
    delete bookHit.dataset.bandLabel;
  };
  bookHit.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const slips = model.slips;
    const sittings = model.sittings;
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && sittings.length) {
      e.preventDefault();
      if (keyBandIdx < 0) selectBandByIndex(e.key === 'ArrowRight' ? 0 : sittings.length - 1);
      else selectBandByIndex(keyBandIdx + (e.key === 'ArrowRight' ? 1 : -1));
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && hoverBand?.band) {
      e.preventDefault();
      openBand(hoverBand.band);
      return;
    }
    if (slips.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        clearKeyBand();
        setActiveSlip((activeSlipIndex + 1) % slips.length, { fromBook: true, announce: true });
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        clearKeyBand();
        setActiveSlip((activeSlipIndex - 1 + slips.length) % slips.length, { fromBook: true, announce: true });
      } else if (e.key === 'Home') {
        e.preventDefault();
        clearKeyBand();
        setActiveSlip(0, { fromBook: true, announce: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        clearKeyBand();
        setActiveSlip(slips.length - 1, { fromBook: true, announce: true });
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSlip(slips[activeSlipIndex]);
      }
      return;
    }
    // No marks: arrow keys sweep through chapters / pages of the book
    const fChaps = foundChapters();
    const named = fChaps.length ? fChaps : pageModel.chapters.filter(c => c.label);
    const chaps = named.length ? named : pageModel.chapters;
    if (!chaps.length) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); app.go(openTarget(w.id)); }
      return;
    }
    const moveChap = next => {
      clearKeyBand();
      keyChapIdx = (next + chaps.length) % chaps.length;
      const c = chaps[keyChapIdx];
      const hasName = Boolean(c.label && (c.found || !pageRange(c.label)));
      const clean = c.found ? c.label : cleanChapterLabel(c.label);
      const chExact = c.found ? pageModel.isHeadingPageExact(c) : pageModel.isChapterStartExact(c.index);
      hoverPage = { frac: c.f0, page: c.startPage, chapter: c, label: (hasName ? `${clean} · ` : '') + `${chExact ? '' : '~'}p.\u00a0${pageModel.formatPage(c.startPage)}` };
      syncChapterHover();
      drawBook();
      liveStatus.textContent = hasName ? `${clean}, page ${pageModel.formatPage(c.startPage)}.` : `Page ${pageModel.formatPage(c.startPage)}.`;
    };
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); moveChap(keyChapIdx + 1); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); moveChap(keyChapIdx - 1); }
    else if (e.key === 'Home') { e.preventDefault(); moveChap(0); }
    else if (e.key === 'End') { e.preventDefault(); moveChap(chaps.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const c = chaps[keyChapIdx];
      if (c.found && c.blockId) app.go(`#reader/${c.id}`, { state: { block: c.blockId, at: 0 } });
      else app.go(`#reader/${c.id}`);
    }
  });

  // ---- Load reading sessions, on-demand chapter headings (outside toc), & opening/paused excerpt ----
  rebuildData();
  renderAll();

  if (!w._chapterHeadingsLoaded && pageModel.chapters.some(c => !c.label)) {
    api('GET', '/api/works/' + encodeURIComponent(w.id) + '/texts').then(res => {
      if (dead) return;
      const headings = w._chapterHeadings ? { ...w._chapterHeadings } : {};
      let changed = false;
      for (const t of res?.texts || []) {
        if (!t?.id) continue;
        const heading = [t.title, t.label].map(s => String(s || '').trim()).find(s => s && s !== t.id);
        if (heading && headings[t.id] !== heading) { headings[t.id] = heading; changed = true; }
      }
      w._chapterHeadings = headings;
      w._chapterHeadingsLoaded = true;
      if (!changed) return;
      const prevFocus = document.activeElement;
      const wasOnFocusLink = prevFocus && focusEl.contains(prevFocus);
      rebuildData();
      renderAll();
      if (wasOnFocusLink) focusEl.querySelector('.bs-focus-link')?.focus({ preventScroll: true });
    }).catch(() => {});
  }

  Promise.all([
    api('GET', '/api/reading/sessions?book=' + encodeURIComponent(w.id)).catch(() => null),
    loadReadingSessions().catch(() => null),
  ]).then(([res, all]) => {
    if (dead) return;
    const nextSessions = Array.isArray(res?.rows) ? res.rows : [];
    const nextPace = all?.overallPace || null;
    if (!nextSessions.length && !sessions.length && nextPace?.wpm === overallPace?.wpm) return;
    sessions = nextSessions;
    overallPace = nextPace;
    rebuildData();
    // Sessions and pace only affect header facts, foot sittings summary, and canvas bands.
    renderHeader();
    drawBook();
  });

  if (!model.slips.length && !pageModel.scanOnly && pageModel.chapters.length) {
    if (model.progress > 0 || model.started) {
      // Share the exact same paused-passage resolver as the Library details card so both quote the same sentence.
      shelfAccess().then(may => passage(w, may)).catch(() => null).then(p => {
        if (dead || !p?.text?.trim()) return;
        const tid = p.textId || store.get('place.' + w.id, null)?.textId || store.get('last.' + w.id, null) || '';
        const chMeta = tid ? pageModel.byId.get(tid) : null;
        const exTitle = (p.title && p.title !== tid ? p.title : '') || chMeta?.label || '';
        excerpt = { kind: 'paused', textId: tid, title: exTitle, lines: [p.text.trim()], href: p.href, loaded: true };
        renderFocus();
      });
    } else {
      const pickChapter = pageModel.chapters.find(c => !/-pre-|-end-/.test(c.id) && !/^(introduction|preface|foreword|contents|title)/i.test(c.label) && c.chars > 400)
        || pageModel.chapters.find(c => !/-pre-|-end-/.test(c.id) && c.chars > 400)
        || pageModel.chapters[0];
      if (pickChapter) {
        api('GET', '/api/texts/' + encodeURIComponent(pickChapter.id)).then(ch => {
          if (dead || !ch?.blocks?.length) return;
          chapterCache.set(pickChapter.id, ch);
          const paras = ch.blocks.filter(b => b.text && b.text.trim().length > 20 && !/^PERSONS OF THE DIALOGUE:/i.test(b.text));
          const exTitle = (ch.title && ch.title !== pickChapter.id ? ch.title : '') || pickChapter.label || '';
          const picked = [];
          let totalLen = 0;
          for (const b of paras.slice(0, 4)) {
            const t = b.text.trim();
            if (picked.length && totalLen + t.length > 440) break;
            picked.push(trimPassageText(t, 340));
            totalLen += t.length;
          }
          excerpt = { kind: 'opening', textId: pickChapter.id, title: exTitle, lines: picked, loaded: true };
          renderFocus();
        }).catch(() => {});
      }
    }
  }

  // ---- Resize, theme change, and keyboard shortcuts ----
  const ro = new ResizeObserver(() => { renderer.invalidate(); drawBook(); fitVisibleList(); fitBalancedTitle(titleEl); });
  ro.observe(bookHit);
  ro.observe(listWrap);
  ro.observe(head);
  document.fonts?.ready?.then(() => { if (!dead) { fitVisibleList(); fitBalancedTitle(titleEl); } });
  const offTheme = on('theme', () => { renderer.invalidate(); drawBook(); fitVisibleList(); fitBalancedTitle(titleEl); if (editSheet.isOpen()) editSheet.refresh(); });
  const offChanged = on('archive:changed', () => { rebuildData(); renderAll(); editSheet.refresh(); });

  const leaving = (urgent) => { keepNote({ keepalive: true, urgent }); editSheet.keepAll({ keepalive: true, urgent }); };
  const onPageHide = () => leaving(true);
  const onVis = () => { if (document.visibilityState === 'hidden') leaving(false); };
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);

  app.onKey(['Escape'], () => {
    if (editSheet.isOpen()) editSheet.close();
    else close();
  });
  app.onKey(['e', 'E'], () => {
    if (!editSheet.isOpen()) editSheet.open();
  });

  if (state.route?.query?.get('edit') === '1') editSheet.open();

  return {
    follow: () => {},
    snapshot: () => ({ state: { tab: activeTab, slip: activeSlipIndex, scroll: virtState?.scroller?.scrollTop || 0 } }),
    destroy: () => {
      dead = true;
      ro.disconnect();
      offTheme();
      offChanged();
      removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVis);
      keepNote();
      editSheet.destroy();
    },
    key: e => {
      if (e.key === 'Escape' && editSheet.isOpen()) {
        const handEl = document.getElementById('hand');
        if (handEl && !handEl.hidden) return false;
        if (askOpen()) return false;
        editSheet.close();
        return true;
      }
      return false;
    },
    closeOne: () => {
      if (editSheet.isOpen()) { editSheet.close(); return true; }
      return false;
    },
    focus: () => (editSheet.isOpen() ? editSheet.el.querySelector('#det-title') : openBtn),
  };
}
