// The three hand-driven stations of The Pharos:
//   1. Reading: the beam makes an open two-page book of Moby-Dick (word-for-word from starter-library);
//      drawing over a sentence (or choosing by arrows + Enter) marks it and lifts it into the sky.
//   2. The sky: all ten starter books stand as their own dim stones (zero invented connecting lines);
//      only Moby-Dick burns. Touching it opens the marked sentence once, right where the stone sits.
//   3. Writing: light falls on an empty sheet beside the waiting mark, ready to quote; what you write
//      is kept verbatim as a real note on Continue (never lost on error or back navigation, never saved on Skip).
import { api, refresh } from '../archive.js';
import { isMac } from '../commands.js';
import { h } from '../dom.js';
import { announce, toast } from '../pieces.js';
import { store } from '../store.js';
import { currentTheme } from '../themes.js';
import { applyPharosMark } from './mark.js';

const FALLBACK_BLOCKS = [
  { type: 'para', text: 'Call me Ishmael. Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation. Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people\u2019s hats off\u2014then, I account it high time to get to sea as soon as I can. This is my substitute for pistol and ball. With a philosophical flourish Cato throws himself upon his sword; I quietly take to the ship. There is nothing surprising in this. If they but knew it, almost all men in their degree, some time or other, cherish very nearly the same feelings towards the ocean with me.' },
];

const BOOK_AUTHORS = {
  phaedrus: 'Plato',
  'divine-comedy': 'Dante Alighieri',
  'religio-medici': 'Thomas Browne',
  frankenstein: 'Mary Shelley',
  'emerson-essays': 'Ralph Waldo Emerson',
  'moby-dick': 'Herman Melville',
  walden: 'Henry David Thoreau',
  'leaves-of-grass': 'Walt Whitman',
  'origin-of-species': 'Charles Darwin',
  'heart-of-darkness': 'Joseph Conrad',
};

const FALLBACK_BOOKS = [
  { name: 'phaedrus', title: 'Phaedrus', short: 'Phaedrus', spineColor: '#C4A23E', workId: null },
  { name: 'divine-comedy', title: 'The Divine Comedy', short: 'The Divine Comedy', spineColor: '#36442A', workId: null },
  { name: 'religio-medici', title: 'Religio Medici', short: 'Religio Medici', spineColor: '#5B1F19', workId: null },
  { name: 'frankenstein', title: 'Frankenstein', short: 'Frankenstein', spineColor: '#8B4A24', workId: null },
  { name: 'emerson-essays', title: 'Essays', short: 'Essays', spineColor: '#8F262E', workId: null },
  { name: 'moby-dick', title: 'Moby-Dick', short: 'Moby-Dick', spineColor: '#1E2A3B', workId: null },
  { name: 'walden', title: 'Walden', short: 'Walden', spineColor: '#9C8D64', workId: null },
  { name: 'leaves-of-grass', title: 'Leaves of Grass', short: 'Leaves of Grass', spineColor: '#254236', workId: null },
  { name: 'origin-of-species', title: 'Origin of Species', short: 'Origin of Species', spineColor: '#3A342B', workId: null },
  { name: 'heart-of-darkness', title: 'Heart of Darkness', short: 'Heart of Darkness', spineColor: '#2F5534', workId: null },
];

// Desktop perimeter slots right of the tower (% of stage); phone slots keep all 9 dim stones in upper/lower bands
// completely clear of the opened card band (44%..74% height).
const SKY_SLOTS = [
  { x: 43, y: 15 }, { x: 64, y: 9.5 }, { x: 83, y: 15 },
  { x: 37, y: 37 }, { x: 36, y: 54 },
  { x: 60, y: 27 }, // Moby-Dick (index 5)
  { x: 85, y: 35 }, { x: 88, y: 53 }, { x: 52.5, y: 67.2 }, { x: 76, y: 66.8 },
];
const PHONE_SKY_SLOTS = [
  { x: 24, y: 10 }, { x: 72, y: 10 }, { x: 22, y: 21 },
  { x: 78, y: 21 }, { x: 19, y: 33 },
  { x: 50, y: 28 }, // Moby-Dick (index 5)
  { x: 81, y: 33 }, { x: 24, y: 78 }, { x: 52, y: 84 }, { x: 78, y: 78 },
];

const DEFAULT_QUOTE = 'Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';

function splitSentences(text) {
  const parts = String(text || '').match(/[^.!?]+(?:[.!?]+['"\u2019\u201d]?|$)/g);
  return parts ? parts.map((s) => s.trim()).filter(Boolean) : [String(text || '').trim()].filter(Boolean);
}

/** Load Moby-Dick's real first chapter and the ten starter books (read-only; never alters the archive). */
async function loadStarterMaterial() {
  const [booksRes, pagesRes] = await Promise.all([
    api('GET', '/api/starters').catch(() => null),
    api('GET', '/api/starters/first-pages').catch(() => null),
  ]);
  const books = Array.isArray(booksRes?.books) && booksRes.books.length >= 10 ? booksRes.books : FALLBACK_BOOKS;
  const mobyBook = books.find((b) => b.name === 'moby-dick') || null;
  const mobyPages = pagesRes?.['moby-dick'];
  const firstCh = Array.isArray(mobyPages) && mobyPages[0]?.blocks?.length ? mobyPages[0] : null;
  const blocks = firstCh
    ? firstCh.blocks.filter((b) => (!b.type || b.type === 'para' || b.type === 'p') && b.text && b.text.trim())
    : FALLBACK_BLOCKS;
  return {
    books,
    mobyWorkId: mobyBook?.workId || null,
    mobyChapterSuffix: firstCh?.text ? String(firstCh.text) : null,
    label: firstCh?.label || 'Chapter 1',
    title: firstCh?.title || 'Loomings',
    blocks: blocks.length ? blocks : FALLBACK_BLOCKS,
  };
}

const DRAFT_KEY = 'pharos.draft';
const QUOTE_KEY = 'pharos.quoted';
const NOTE_PATH_KEY = 'pharos.notePath';
const NOTE_REV_KEY = 'pharos.noteRev';
const NOTE_KEY_KEY = 'pharos.noteKey';
const NOTE_SAVED_KEY = 'pharos.noteSaved';
const UNLOADED_KEY = 'pharos.unloaded';
const LEGACY_STORE_KEYS = [DRAFT_KEY, QUOTE_KEY, NOTE_PATH_KEY, NOTE_REV_KEY, NOTE_KEY_KEY, NOTE_SAVED_KEY];

const readK = (key) => {
  try { return String(sessionStorage.getItem(key) || ''); } catch { return ''; }
};
const writeK = (key, v) => {
  const val = String(v || '');
  try { if (val) sessionStorage.setItem(key, val); else sessionStorage.removeItem(key); } catch {}
};
const readDraft = () => readK(DRAFT_KEY);
const writeDraft = (v) => writeK(DRAFT_KEY, v);
const readQuoted = () => readK(QUOTE_KEY);
const writeQuoted = (v) => writeK(QUOTE_KEY, v);
const readNotePath = () => readK(NOTE_PATH_KEY);
const writeNotePath = (v) => writeK(NOTE_PATH_KEY, v);
const readNoteRev = () => readK(NOTE_REV_KEY);
const writeNoteRev = (v) => writeK(NOTE_REV_KEY, v);
const readNoteKey = () => readK(NOTE_KEY_KEY);
const writeNoteKey = (v) => writeK(NOTE_KEY_KEY, v);
const readNoteSaved = () => readK(NOTE_SAVED_KEY);
const writeNoteSaved = (v) => writeK(NOTE_SAVED_KEY, v);
const ensureNoteKey = () => {
  let k = readNoteKey();
  if (!k) {
    k = `pharos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    writeNoteKey(k);
  }
  return k;
};
async function contentRevHex(text) {
  if (!globalThis.crypto?.subtle) return '';
  const buf = new TextEncoder().encode(String(text ?? ''));
  const hash = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
export function clearPharosNoteSession() {
  for (const k of [...LEGACY_STORE_KEYS, UNLOADED_KEY, 'pharos.note']) {
    try { sessionStorage.removeItem(k); } catch {}
    if (k !== 'pharos.note' && k !== UNLOADED_KEY && store.get(k, null) !== null) store.set(k, null);
  }
  lastKeepalive = '';
}

function composeSheetNote(ownText, quoted, quoteText) {
  const own = String(ownText || '');
  if (quoted && quoteText) {
    return `> "${quoteText}"\n> \u2014 *Moby-Dick*, Loomings${own.trim() ? `\n\n${own}` : ''}`;
  }
  return own;
}

/** Derive a clean note title from the person's own first words (never "Untitled", never the quotation). */
export function noteTitleFromOwnWords(ownText, fallback = 'Notes on Moby-Dick') {
  const firstLine = String(ownText || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const stripped = firstLine.replace(/^(?:[#>*+-]|\d+[.)])\s+/, '').trim();
  const stop = stripped.match(/^(.{6,56}?)(?:[.!?;:\u2014\u2013]|$)/);
  let title = (stop ? stop[1] : stripped)
    .replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return fallback;
  if (title.length > 56) {
    const cut = title.slice(0, 56);
    const sp = cut.lastIndexOf(' ');
    title = (sp >= 16 ? cut.slice(0, sp) : cut).trim();
  }
  title = title.replace(/[,.;:\u2014\u2013-]+$/, '').trim();
  return title || fallback;
}

async function keepMarkInArchive(quote, mat, isCurrent = () => true) {
  await applyPharosMark({
    quote,
    workId: mat?.mobyWorkId || null,
    chapter: mat?.title || 'Loomings',
    suffix: mat?.mobyChapterSuffix || null,
  }, { workId: mat?.mobyWorkId || null, isCurrent, defer: true });
}

let activeSave = null; // { content, promise }
let lastKeepalive = '';

async function keepNoteInArchive(rawContent, ownText = '', { keepalive = false } = {}) {
  const raw = String(rawContent || '');
  if (!raw.trim()) return null;
  const existingPath = readNotePath();
  const existingRev = readNoteRev();
  const existingKey = readNoteKey();
  const lastSaved = readNoteSaved();
  if (lastSaved === raw && (existingPath || existingKey)) return existingPath ? { path: existingPath } : null;
  if (activeSave && activeSave.content === raw) return activeSave.promise;

  if (keepalive) {
    const sig = `${existingPath || existingKey || ''}\0${raw}`;
    if (lastKeepalive === sig) return existingPath ? { path: existingPath } : null;
    lastKeepalive = sig;
    if (existingPath && existingRev) {
      writeNoteRev('');
      writeNoteSaved(raw);
      api('PUT', '/api/notes/file', { path: existingPath, content: raw, expectedRev: existingRev, beside: true }, { keepalive: true }).catch(() => {});
      return { path: existingPath };
    }
    const baseTitle = noteTitleFromOwnWords(ownText);
    const postKey = !lastSaved ? ensureNoteKey() : `pharos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    writeNoteKey(postKey);
    writeNotePath('');
    writeNoteRev('');
    writeNoteSaved(raw);
    api('POST', '/api/notes/file', { title: baseTitle, content: raw, clientKey: postKey, unique: true }, { keepalive: true }).catch(() => {});
    return null;
  }

  const run = (async () => {
    const record = (note, content) => {
      if (!note?.path) return;
      writeNotePath(note.path);
      writeNoteRev(note.rev || '');
      writeNoteSaved(content);
      try { sessionStorage.setItem('pharos.note', note.path); } catch {}
    };
    const resetTarget = () => {
      writeNotePath('');
      writeNoteRev('');
      writeNoteKey('');
    };

    // 1. Update the welcome's own note ONLY if its on-disk revision still matches what the welcome last saved.
    if (existingPath && (existingRev || lastSaved)) {
      const revToCheck = existingRev || await contentRevHex(lastSaved);
      if (revToCheck) {
        try {
          const putRes = await api('PUT', '/api/notes/file', { path: existingPath, content: raw, expectedRev: revToCheck });
          if (putRes?.note) record(putRes.note, raw);
          refresh().catch(() => {});
          return putRes?.note || { path: existingPath };
        } catch (e) {
          if (e?.status !== 404 && e?.status !== 409) throw e;
          // Changed, renamed, or trashed elsewhere: leave it alone and keep the new words as a note of their own.
          resetTarget();
        }
      } else {
        resetTarget();
      }
    } else if (!existingPath && existingKey && lastSaved) {
      // 2. Same-tab reload after a keepalive POST: update via clientKey ONLY if the revision still matches what we flushed.
      const revToCheck = existingRev || await contentRevHex(lastSaved);
      if (revToCheck) {
        const baseTitle = noteTitleFromOwnWords(ownText);
        try {
          const res = await api('POST', '/api/notes/file', {
            title: baseTitle,
            content: raw,
            clientKey: existingKey,
            expectedRev: revToCheck,
            unique: true,
          });
          if (res?.note) record(res.note, raw);
          refresh().catch(() => {});
          return res?.note || null;
        } catch (e) {
          if (e?.status !== 404 && e?.status !== 409) throw e;
          resetTarget();
        }
      } else {
        resetTarget();
      }
    }

    // 3. Create a brand-new note of its own with a unique title.
    const freshKey = ensureNoteKey();
    const baseTitle = noteTitleFromOwnWords(ownText);
    let res = null;
    try {
      res = await api('POST', '/api/notes/file', { title: baseTitle, content: raw, clientKey: freshKey, unique: true });
    } catch (e) {
      if (e?.status !== 409) throw e;
      resetTarget();
      const retryKey = ensureNoteKey();
      res = await api('POST', '/api/notes/file', { title: baseTitle, content: raw, clientKey: retryKey, unique: true });
    }
    if (res?.note) record(res.note, raw);
    refresh().catch(() => {});
    return res?.note || null;
  })();

  const entry = { content: raw, promise: run };
  activeSave = entry;
  try {
    return await run;
  } finally {
    if (activeSave === entry) activeSave = null;
  }
}

export function createPharosStations(root, { reduced = false, isKeyboard = null, onStation, onDone } = {}) {
  // If a previous pagehide unloaded the tab and this load is NOT a direct reload onto #pharos, discard any stale draft.
  if (readK(UNLOADED_KEY)) {
    const navType = performance.getEntriesByType?.('navigation')?.[0]?.type;
    if (navType !== 'reload') clearPharosNoteSession();
    else writeK(UNLOADED_KEY, '');
  }
  const layer = h('div', { class: 'ph-stage', 'aria-live': 'polite' });
  root.append(layer);

  let active = 0; // 0 = arrival, 1 = reading, 2 = sky, 3 = writing
  let destroyed = false;
  let saving = false;
  let saveGen = 0;
  let material = null;
  let loading = null;
  let markedQuote = readQuoted() || DEFAULT_QUOTE;
  let didMark = false;
  let quotedOnSheet = Boolean(readQuoted());
  let draftText = readDraft();
  let timers = [];
  let keyHandler = null;
  let cleanupStation = null;
  let commitStation3 = null;
  let activeEditor = null;

  // After a same-tab reload following a keepalive flush, resolve its exact expectedRev in the background.
  if (!readNoteRev() && readNoteSaved() && (readNotePath() || readNoteKey())) {
    const savedAtMount = readNoteSaved();
    contentRevHex(savedAtMount).then((rev) => {
      if (!destroyed && rev && !readNoteRev() && readNoteSaved() === savedAtMount) writeNoteRev(rev);
    }).catch(() => {});
  }

  const currentOwnText = () => (activeEditor ? activeEditor.value : draftText);
  const currentComposed = () => composeSheetNote(currentOwnText(), quotedOnSheet, markedQuote);
  const hasUnsaved = () => {
    const body = currentComposed();
    if (!body.trim()) return false;
    const saved = readNoteSaved();
    return !(saved === body && (readNotePath() || readNoteKey()));
  };
  const flushNote = async ({ keepalive = false } = {}) => {
    const own = currentOwnText();
    const body = composeSheetNote(own, quotedOnSheet, markedQuote);
    if (!body.trim()) return null;
    if (readNoteSaved() === body && (readNotePath() || readNoteKey())) {
      return readNotePath() ? { path: readNotePath() } : null;
    }
    if (saving && activeSave && activeSave.content === body) return keepalive ? null : activeSave.promise;
    writeDraft(own);
    if (quotedOnSheet) writeQuoted(markedQuote);
    return keepNoteInArchive(body, own, { keepalive });
  };
  const onPageHide = () => {
    if (destroyed) return;
    writeK(UNLOADED_KEY, '1');
    if (saving || !hasUnsaved()) return;
    flushNote({ keepalive: true });
  };
  window.addEventListener('pagehide', onPageHide);

  const later = (fn, ms) => { const id = setTimeout(() => { if (!destroyed) fn(); }, ms); timers.push(id); return id; };
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const ensureMaterial = () => (loading ||= loadStarterMaterial().then((m) => (material = m)));

  /** Station 1: open two-page Reader book of Moby-Dick Chapter 1; text flows continuously from left page into right page with balanced bottoms and no scrollbar. */
  function renderStation1(mat) {
    layer.replaceChildren();
    const sentences = [];
    const blockSents = mat.blocks.slice(0, 6).map((b) => splitSentences(b.text));
    const leftPage = h('div', { class: 'ph-page ph-page-left' });
    const rightPage = h('div', { class: 'ph-page ph-page-right' });
    const spread = h('article', {
      class: 'ph-spread', role: 'region', 'aria-label': 'Moby-Dick, Chapter 1, Loomings', tabindex: '0',
    }, leftPage, h('div', { class: 'ph-gutter', 'aria-hidden': 'true' }), rightPage);

    const cue = h('p', { class: 'ph-cue' }, 'Draw over a sentence.');
    const wrap = h('div', { class: 'ph-station ph-s1' }, spread, cue);
    layer.append(wrap);

    const flowPages = () => {
      sentences.length = 0;
      leftPage.replaceChildren(h('p', { class: 'ph-chap-label' }, mat.label), h('h2', { class: 'ph-chap-title' }, mat.title));
      rightPage.replaceChildren();
      const single = window.innerWidth <= 760;
      const limit = leftPage.clientHeight || Math.round(spread.clientHeight - 56);
      const fits = (el) => el.scrollHeight <= limit + 1;
      const makeSpan = (sent) => {
        const sIdx = sentences.length;
        const span = h('span', { class: 'ph-sent', 'data-sent': String(sIdx) }, sent);
        sentences.push({ el: span, text: sent, index: sIdx });
        return span;
      };
      let target = leftPage;
      const appendToPage = (pageEl, sent, startPara, isFirstDrop, isCont) => {
        let p = startPara ? null : pageEl.lastElementChild;
        if (!p || p.tagName !== 'P' || p.classList.contains('ph-chap-label')) {
          p = h('p', { class: isFirstDrop ? 'ph-p drop' : isCont ? 'ph-p cont' : 'ph-p' });
          pageEl.append(p);
        }
        const hadText = p.childNodes.length > 0;
        const space = hadText ? document.createTextNode(' ') : null;
        const span = makeSpan(sent);
        if (space) p.append(space);
        p.append(span);
        if (fits(pageEl)) return true;
        span.remove();
        if (space) space.remove();
        sentences.pop();
        if (!p.childNodes.length) p.remove();
        return false;
      };
      for (let bi = 0; bi < blockSents.length; bi++) {
        const parts = blockSents[bi];
        for (let si = 0; si < parts.length; si++) {
          const sent = parts[si], isNew = si === 0, isDrop = bi === 0 && si === 0;
          if (appendToPage(target, sent, isNew, isDrop, false)) continue;
          if (single || target === rightPage) return;
          target = rightPage;
          if (!appendToPage(rightPage, sent, true, false, si > 0)) return;
        }
      }
    };
    flowPages();
    const onReflow = () => { if (!destroyed && active === 1 && !marked) { flowPages(); updateAim(keyboardAim && document.activeElement === spread); } };
    document.fonts?.ready?.then(onReflow);
    window.addEventListener('resize', onReflow);

    const visibleSentences = () => sentences.filter((s) => s.el.offsetParent !== null);
    let aimIdx = Math.min(1, Math.max(0, sentences.length - 1));
    let marked = false;
    let keyboardAim = Boolean(isKeyboard?.());
    let dragging = false;

    const updateAim = (show = false) => {
      const vis = visibleSentences();
      if (vis.length && !vis.some((s) => s.index === aimIdx)) aimIdx = vis[0].index;
      sentences.forEach((s) => s.el.classList.toggle('is-aim', show && s.index === aimIdx));
      const cur = sentences[aimIdx];
      if (show && cur && cur.el.offsetParent !== null) {
        cur.el.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      }
    };

    const markSentence = (picked) => {
      if (marked || !picked.length) return;
      marked = true;
      didMark = true;
      cue.hidden = true;
      const quote = picked.map((s) => s.text).join(' ').trim();
      markedQuote = quote;
      quotedOnSheet = false;
      writeQuoted('');
      picked.forEach((s) => s.el.classList.add('is-marked'));
      try { window.getSelection()?.removeAllRanges(); } catch {}
      announce('Marked: ' + quote);

      if (!reduced) {
        const rect = picked[0].el.getBoundingClientRect();
        const spark = h('span', {
          class: 'ph-spark', 'aria-hidden': 'true',
          style: { left: `${Math.round(rect.left + rect.width * 0.45)}px`, top: `${Math.round(rect.top + rect.height * 0.5)}px` },
        });
        layer.append(spark);
        requestAnimationFrame(() => spark.classList.add('is-rising'));
      }
      later(() => {
        if (!reduced) wrap.classList.add('is-sinking');
        later(() => enter(2), reduced ? 60 : 380);
      }, reduced ? 80 : 520);
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      if (marked) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        const hit = visibleSentences().filter((s) => { try { return range.intersectsNode(s.el); } catch { return false; } });
        if (hit.length) { markSentence(hit); return; }
      }
    };
    window.addEventListener('pointerup', onPointerUp);
    cleanupStation = () => { window.removeEventListener('resize', onReflow); window.removeEventListener('pointerup', onPointerUp); };
    spread.addEventListener('click', (e) => {
      if (marked) { enter(2); return; }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const span = e.target.closest?.('.ph-sent');
      if (!span || span.offsetParent === null) return;
      const idx = Number(span.dataset.sent);
      if (Number.isFinite(idx) && sentences[idx]) markSentence([sentences[idx]]);
    });
    spread.addEventListener('pointerdown', () => { dragging = true; keyboardAim = false; updateAim(false); });
    spread.addEventListener('focus', () => { if (!marked && (keyboardAim || spread.matches(':focus-visible'))) updateAim(true); });
    spread.addEventListener('blur', () => updateAim(false));

    keyHandler = (e) => {
      if (e.target?.closest?.('.ph-nav, .ph-back')) return false;
      if (e.altKey || e.ctrlKey || e.metaKey) return false;
      if (marked) {
        if (['Enter', ' ', 'ArrowRight'].includes(e.key)) { enter(2); return true; }
        return false;
      }
      const vis = visibleSentences();
      if (!vis.length) return false;
      const pos = Math.max(0, vis.findIndex((s) => s.index === aimIdx));
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { keyboardAim = true; aimIdx = vis[Math.min(vis.length - 1, pos + 1)].index; updateAim(true); return true; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { keyboardAim = true; aimIdx = vis[Math.max(0, pos - 1)].index; updateAim(true); return true; }
      if (e.key === 'Enter' || e.key === ' ') { if (sentences[aimIdx]?.el.offsetParent !== null) markSentence([sentences[aimIdx]]); return true; }
      return false;
    };
    requestAnimationFrame(() => { if (!destroyed && active === 1) spread.focus({ preventScroll: true }); });
  }

  /** Station 2: ten real starter books in the night sky (zero connecting lines); only Moby-Dick burns. */
  function renderStation2(mat, { autoOpen = false } = {}) {
    layer.replaceChildren();
    const graphKind = currentTheme()?.graph || 'cloisonne';
    const sky = h('div', { class: 'ph-sky', 'data-graph': graphKind, role: 'region', 'aria-label': 'The sky of ten books' });
    const cue = h('p', { class: 'ph-cue' }, 'Touch it.');
    let opened = false, litBtn = null, nextBtn = null, cardQuoteEl = null, cardRo = null;
    const syncScrollFade = (el) => {
      if (!el) return;
      el.classList.toggle('is-more', el.scrollHeight > el.clientHeight + 2 && el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    };

    const moby = mat.books.find((b) => b.name === 'moby-dick') || mat.books[0];
    const others = mat.books.filter((b) => b !== moby).slice(0, 9);
    const ordered = [...others.slice(0, 5), moby, ...others.slice(5)];
    const stoneEls = [];

    const openMarked = (fromKey = false) => {
      if (opened) { enter(3); return; }
      opened = true;
      cue.hidden = true;
      if (litBtn) litBtn.setAttribute('aria-expanded', 'true');
      nextBtn = h('button', { type: 'button', class: 'ph-card-next', onclick: () => enter(3) }, 'Continue');
      cardQuoteEl = h('blockquote', { class: 'ph-stone-quote' }, `\u201c${markedQuote}\u201d`);
      cardQuoteEl.addEventListener('scroll', () => syncScrollFade(cardQuoteEl), { passive: true });
      const card = h('div', { class: 'ph-stone-card', role: 'status' },
        cardQuoteEl,
        h('div', { class: 'ph-stone-foot' }, h('span', { class: 'ph-stone-src' }, 'Moby-Dick \u00b7 Loomings'), nextBtn),
      );
      sky.append(card);
      if (typeof ResizeObserver === 'function') {
        cardRo = new ResizeObserver(() => syncScrollFade(cardQuoteEl));
        cardRo.observe(cardQuoteEl);
      }
      requestAnimationFrame(() => syncScrollFade(cardQuoteEl));
      announce('Moby-Dick: ' + markedQuote);
      if (!autoOpen && fromKey) requestAnimationFrame(() => { if (!destroyed && active === 2) nextBtn.focus({ preventScroll: true }); });
    };

    const placeStones = () => {
      const slots = window.innerWidth <= 760 ? PHONE_SKY_SLOTS : SKY_SLOTS;
      stoneEls.forEach((stone, idx) => {
        const slot = slots[idx] || { x: 50 + (idx % 4) * 10, y: 20 + Math.floor(idx / 4) * 16 };
        stone.style.left = `${slot.x}%`;
        stone.style.top = `${slot.y}%`;
      });
      syncScrollFade(cardQuoteEl);
    };

const SVG_NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.append(k);
  return el;
};
const starPts = (n, outerR, innerR, rotDeg = -90) => {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = ((rotDeg + (i * 180) / n) * Math.PI) / 180;
    pts.push(`${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join(' ');
};
const regPts = (n, r, rotDeg = -90) => {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = ((rotDeg + (i * 360) / n) * Math.PI) / 180;
    pts.push(`${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join(' ');
};

/** Distinct Uranographia engraved star figure for each classic (uses only polygon/circle: zero line/path). */
function engravedStar(name, isLit) {
  const svg = sv('svg', { class: 'ph-star-svg', viewBox: '-36 -36 72 72', 'aria-hidden': 'true' });
  if (isLit) {
    // Moby-Dick: grand engraved 8-point copperplate navigational star with fine astrolabe degree rings
    svg.append(
      sv('circle', { class: 'ph-st-orbit', cx: 0, cy: 0, r: 30, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.85, 'stroke-dasharray': '1.4 4.2' }),
      sv('circle', { class: 'ph-st-ring', cx: 0, cy: 0, r: 21, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.75, opacity: 0.62 }),
      sv('polygon', { class: 'ph-st-sub', points: starPts(4, 21, 3.6, -45), fill: 'currentColor', opacity: 0.72 }),
      sv('polygon', { class: 'ph-st-main', points: starPts(4, 33, 4.4, -90), fill: 'currentColor' }),
      sv('circle', { cx: 0, cy: 0, r: 4.8, fill: '#120d08', stroke: 'currentColor', 'stroke-width': 1.1 }),
      sv('circle', { cx: 0, cy: 0, r: 2.0, fill: '#fffdf2' }),
    );
    return svg;
  }
  switch (name) {
    case 'phaedrus': // Six-point classical seal (two interlocked engraved triangles + inner ring)
      svg.append(
        sv('polygon', { points: regPts(3, 18, -90), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.15 }),
        sv('polygon', { points: regPts(3, 18, 90), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.15 }),
        sv('circle', { cx: 0, cy: 0, r: 2.8, fill: 'currentColor' }),
      );
      break;
    case 'divine-comedy': // Concentric spheres with sharp axial cross-star
      svg.append(
        sv('circle', { cx: 0, cy: 0, r: 19, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.9, opacity: 0.78 }),
        sv('circle', { cx: 0, cy: 0, r: 12, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.95, opacity: 0.92 }),
        sv('polygon', { points: starPts(4, 17.5, 2.4, -90), fill: 'currentColor' }),
      );
      break;
    case 'religio-medici': // Engraved 8-point compass rosette
      svg.append(
        sv('polygon', { points: starPts(4, 13.5, 2.6, -45), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.0 }),
        sv('polygon', { points: starPts(4, 20, 2.8, -90), fill: 'currentColor' }),
        sv('circle', { cx: 0, cy: 0, r: 3.4, fill: '#0b0907', stroke: 'currentColor', 'stroke-width': 1.05 }),
      );
      break;
    case 'frankenstein': // Tall spark-nova with lozenge core
      svg.append(
        sv('polygon', { points: '0,-22 2.6,-2.6 15,0 2.6,2.6 0,22 -2.6,2.6 -15,0 -2.6,-2.6', fill: 'currentColor' }),
        sv('polygon', { points: regPts(4, 8.6, -90), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.05 }),
      );
      break;
    case 'emerson-essays': // Zenith eye: dotted outer ring, crisp inner circle, axial diamond
      svg.append(
        sv('circle', { cx: 0, cy: 0, r: 18.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.05, 'stroke-dasharray': '1.6 3.4' }),
        sv('circle', { cx: 0, cy: 0, r: 10, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.1 }),
        sv('polygon', { points: starPts(4, 7.2, 2.2, -90), fill: 'currentColor' }),
      );
      break;
    case 'walden': // Still water horizon lozenge & ripple ring
      svg.append(
        sv('circle', { cx: 0, cy: 0, r: 15.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.95, opacity: 0.85 }),
        sv('polygon', { points: '0,-13 3.4,-2.1 21,0 3.4,2.1 0,13 -3.4,2.1 -21,0 -3.4,-2.1', fill: 'currentColor' }),
      );
      break;
    case 'leaves-of-grass': // Eight-blade botanical star
      svg.append(
        sv('polygon', { points: starPts(8, 18.5, 5.2, -90), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.05 }),
        sv('circle', { cx: 0, cy: 0, r: 3.4, fill: 'currentColor' }),
      );
      break;
    case 'origin-of-species': // Engraved five-point branching star in fine dotted ring
      svg.append(
        sv('circle', { cx: 0, cy: 0, r: 19, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.9, 'stroke-dasharray': '1.4 3.6', opacity: 0.82 }),
        sv('polygon', { points: starPts(5, 16.5, 4.8, -90), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.1 }),
        sv('circle', { cx: 0, cy: 0, r: 2.5, fill: 'currentColor' }),
      );
      break;
    case 'heart-of-darkness': // Eclipsed double ring with dark-hearted star
      svg.append(
        sv('circle', { cx: 0, cy: 0, r: 16.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.15 }),
        sv('polygon', { points: starPts(4, 20, 3.6, -90), fill: 'currentColor', opacity: 0.92 }),
        sv('circle', { cx: 0, cy: 0, r: 5.2, fill: '#0b0907', stroke: 'currentColor', 'stroke-width': 1.1 }),
      );
      break;
    default:
      svg.append(sv('polygon', { points: starPts(4, 15, 2.5, -90), fill: 'currentColor' }));
  }
  return svg;
}

    const beckonLit = () => {
      if (!litBtn || opened) return;
      litBtn.classList.remove('is-beckon');
      void litBtn.offsetWidth;
      litBtn.classList.add('is-beckon');
    };

    ordered.forEach((book, idx) => {
      const isLit = book === moby;
      const label = book.short || book.title;
      const author = book.author || BOOK_AUTHORS[book.name] || '';
      const stone = h('button', {
        type: 'button', class: isLit ? 'ph-stone is-lit' : 'ph-stone',
        style: { '--twinkle': `${(idx * 0.73).toFixed(2)}s` },
        'aria-label': isLit ? `${label}, marked sentence` : (author ? `${label}, ${author}` : label),
        'aria-expanded': isLit ? 'false' : null,
        tabindex: isLit ? '0' : '-1',
        onclick: (e) => { if (isLit) openMarked(e.detail === 0); else beckonLit(); },
      },
      h('span', { class: 'ph-gem', 'aria-hidden': 'true' }, engravedStar(book.name, isLit)),
      h('span', { class: 'ph-stone-name' }, label),
      !isLit && author ? h('span', { class: 'ph-stone-author', 'aria-hidden': 'true' }, author) : null);
      if (isLit) litBtn = stone;
      stoneEls.push(stone);
      sky.append(stone);
    });
    placeStones();
    window.addEventListener('resize', placeStones);
    cleanupStation = () => { window.removeEventListener('resize', placeStones); cardRo?.disconnect(); cardRo = null; };

    const wrap = h('div', { class: 'ph-station ph-s2' }, sky, cue);
    layer.append(wrap);

    keyHandler = (e) => {
      if (e.target?.closest?.('.ph-nav, .ph-back')) return false;
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target === nextBtn) return false; // native button click advances once
        openMarked(true);
        return true;
      }
      if (e.key === 'ArrowRight') { enter(3); return true; }
      if (e.key === 'ArrowLeft') { enter(1); return true; }
      return false;
    };

    if (autoOpen) openMarked();
    requestAnimationFrame(() => { if (!destroyed && active === 2 && !autoOpen && litBtn) litBtn.focus({ preventScroll: true }); });
  }

  /** Station 3: empty writing sheet beside the lit paper quote card; rich rendered quote without Markdown signs. */
  function renderStation3(mat) {
    layer.replaceChildren();

    const unquoteFromSheet = () => {
      if (saving) return;
      quotedOnSheet = false;
      writeQuoted('');
      sheetQuote.hidden = true;
      desk.classList.remove('is-quoted');
      carry.hidden = false;
      quoteBtn.classList.remove('is-used');
      quoteBtn.textContent = 'Quote';
      syncCue();
      editor.focus({ preventScroll: true });
      announce('Returned quotation to card.');
    };
    const unquoteBtn = h('button', { type: 'button', class: 'ph-unquote-btn', onclick: unquoteFromSheet }, 'Undo');
    const sqText = h('blockquote', { class: 'ph-sq-text' }, `\u201c${markedQuote}\u201d`);
    const syncSqFade = () => {
      sqText.classList.toggle('is-more', sqText.scrollHeight > sqText.clientHeight + 2 && sqText.scrollTop + sqText.clientHeight < sqText.scrollHeight - 2);
    };
    sqText.addEventListener('scroll', syncSqFade, { passive: true });
    const sheetQuote = h('figure', { class: 'ph-sheet-quote', hidden: !quotedOnSheet },
      sqText,
      h('div', { class: 'ph-sq-foot' },
        h('figcaption', { class: 'ph-sq-src' }, h('em', null, 'Moby-Dick'), ', Loomings'),
        unquoteBtn,
      ),
    );
    const editor = h('textarea', { class: 'ph-editor', rows: '9', 'aria-label': 'Write a line', placeholder: 'Write a line\u2026', 'data-kept': '1' });
    editor.value = draftText;
    editor.addEventListener('input', () => { draftText = editor.value; writeDraft(draftText); errEl.hidden = true; errEl.textContent = ''; syncCue(); });

    const quoteIntoSheet = () => {
      if (saving) return;
      quotedOnSheet = true;
      writeQuoted(markedQuote);
      sheetQuote.hidden = false;
      desk.classList.add('is-quoted');
      carry.hidden = true;
      quoteBtn.classList.add('is-used');
      syncCue();
      requestAnimationFrame(syncSqFade);
      editor.focus({ preventScroll: true });
      announce('Quoted Moby-Dick onto your page.');
    };

    const quoteBtn = h('button', { type: 'button', class: 'ph-quote-btn', onclick: quoteIntoSheet }, 'Quote');
    const carry = h('aside', { class: 'ph-carry', hidden: quotedOnSheet, 'aria-label': 'Marked passage' },
      h('blockquote', { class: 'ph-carry-quote' }, `\u201c${markedQuote}\u201d`),
      h('div', { class: 'ph-carry-foot' }, h('span', { class: 'ph-carry-src' }, 'Moby-Dick \u00b7 Loomings'), quoteBtn),
    );

    const errEl = h('p', { class: 'ph-save-err', role: 'alert', hidden: true });
    activeEditor = editor;
    const finish = async () => {
      if (saving) return;
      saving = true;
      const gen = ++saveGen;
      const isCurrent = () => !destroyed && gen === saveGen;
      const snapshot = editor.value;
      draftText = snapshot;
      writeDraft(snapshot);
      if (quotedOnSheet) writeQuoted(markedQuote);
      const toSave = composeSheetNote(snapshot, quotedOnSheet, markedQuote);
      editor.readOnly = true;
      continueBtn.disabled = true;
      quoteBtn.disabled = true;
      errEl.hidden = true;
      errEl.textContent = '';
      try {
        if (hasUnsaved()) await keepNoteInArchive(toSave, snapshot);
        if (!isCurrent()) return;
        if (didMark) await keepMarkInArchive(markedQuote, mat, isCurrent);
        if (!isCurrent()) return;
        saving = false;
        if (onDone) onDone({ quote: markedQuote, wrote: Boolean(toSave.trim()) });
      } catch (e) {
        if (!isCurrent()) { toast('Could not save your note. Reopen The Pharos to try again.'); return; }
        saving = false;
        editor.readOnly = false;
        continueBtn.disabled = false;
        quoteBtn.disabled = false;
        errEl.textContent = e?.message || 'Could not save your note. Try again.';
        errEl.hidden = false;
        editor.focus({ preventScroll: true });
      }
    };
    commitStation3 = finish;

    const continueBtn = h('button', { type: 'button', class: 'ph-continue', onclick: finish }, 'Continue');
    const sheet = h('div', { class: 'ph-sheet' }, sheetQuote, editor, h('div', { class: 'ph-sheet-foot' }, errEl, continueBtn));
    const desk = h('div', { class: quotedOnSheet ? 'ph-desk is-quoted' : 'ph-desk' }, sheet, carry);
    const cue = h('p', { class: 'ph-cue' }, 'Now write.');
    const syncCue = () => {
      const acted = quotedOnSheet || draftText.trim().length > 0;
      cue.hidden = acted;
      continueBtn.classList.toggle('is-ready', acted);
    };
    syncCue();
    const wrap = h('div', { class: 'ph-station ph-s3' }, desk, cue);
    layer.append(wrap);
    const sqRo = typeof ResizeObserver === 'function' ? new ResizeObserver(syncSqFade) : null;
    sqRo?.observe(sqText);
    window.addEventListener('resize', syncSqFade);
    cleanupStation = () => { window.removeEventListener('resize', syncSqFade); sqRo?.disconnect(); activeEditor = null; commitStation3 = null; };
    if (quotedOnSheet) requestAnimationFrame(syncSqFade);

    editor.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); finish(); }
      else if (!isMac && e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'q' || e.key === 'Q')) { e.preventDefault(); quoteIntoSheet(); }
      else if (e.key === 'Tab' && !e.shiftKey && !carry.hidden) { e.preventDefault(); quoteBtn.focus({ preventScroll: true }); }
    });
    quoteBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); continueBtn.focus({ preventScroll: true }); }
      else if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); editor.focus({ preventScroll: true }); }
    });
    continueBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && e.shiftKey && !carry.hidden) { e.preventDefault(); quoteBtn.focus({ preventScroll: true }); }
    });
    keyHandler = (e) => {
      if (saving) return true;
      if (e.target === editor || e.target?.closest?.('.ph-nav, .ph-back')) return false;
      if (e.key === 'ArrowLeft') { enter(2); return true; }
      return false;
    };
    requestAnimationFrame(() => { if (!destroyed && active === 3) editor.focus({ preventScroll: true }); });
  }

  async function enter(idx, opts = {}) {
    if (saving) return;
    clearTimers();
    if (cleanupStation) { cleanupStation(); cleanupStation = null; }
    active = idx;
    keyHandler = null;
    if (onStation) onStation(idx);
    if (idx === 0) { layer.replaceChildren(); return; }
    const mat = material || await ensureMaterial();
    if (destroyed || active !== idx || saving) return;
    if (idx === 1) renderStation1(mat);
    else if (idx === 2) renderStation2(mat, opts);
    else if (idx === 3) renderStation3(mat);
  }

  return {
    get active() { return active; },
    get saving() { return saving; },
    enter,
    commit: () => (commitStation3 ? commitStation3() : (onDone && onDone({ quote: markedQuote, wrote: false }))),
    flush: flushNote,
    hasUnsaved,
    handleKey: (e) => (keyHandler ? keyHandler(e) : false),
    preload: () => ensureMaterial(),
    destroy() {
      destroyed = true;
      saving = false;
      saveGen++;
      window.removeEventListener('pagehide', onPageHide);
      clearTimers();
      if (cleanupStation) { cleanupStation(); cleanupStation = null; }
      keyHandler = null;
      layer.remove();
    },
  };
}
