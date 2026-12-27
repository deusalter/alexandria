// The three hand-driven stations of The Pharos:
//   1. Reading: the beam makes an open two-page book of Moby-Dick (word-for-word from starter-library);
//      drawing over a sentence (or choosing by arrows + Enter) marks it and lifts it into the sky.
//   2. The sky: all ten starter books stand as their own dim stones (zero invented connecting lines);
//      only Moby-Dick burns. Touching it opens the marked sentence once, right where the stone sits.
//   3. Writing: light falls on an empty sheet beside the waiting mark, ready to quote; what you write
//      is kept silently as a real note.
import { A, api, refresh } from '../archive.js';
import { h } from '../dom.js';
import { announce } from '../pieces.js';
import { currentTheme } from '../themes.js';

const FALLBACK_BLOCKS = [
  { type: 'p', text: 'Call me Ishmael. Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation. Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people\u2019s hats off\u2014then, I account it high time to get to sea as soon as I can. This is my substitute for pistol and ball. With a philosophical flourish Cato throws himself upon his sword; I quietly take to the ship. There is nothing surprising in this. If they but knew it, almost all men in their degree, some time or other, cherish very nearly the same feelings towards the ocean with me.' },
];

const FALLBACK_BOOKS = [
  { name: 'phaedrus', title: 'Phaedrus', short: 'Phaedrus', spineColor: '#C4A23E' },
  { name: 'divine-comedy', title: 'The Divine Comedy', short: 'The Divine Comedy', spineColor: '#36442A' },
  { name: 'religio-medici', title: 'Religio Medici', short: 'Religio Medici', spineColor: '#5B1F19' },
  { name: 'frankenstein', title: 'Frankenstein', short: 'Frankenstein', spineColor: '#8B4A24' },
  { name: 'emerson-essays', title: 'Essays', short: 'Essays', spineColor: '#8F262E' },
  { name: 'moby-dick', title: 'Moby-Dick', short: 'Moby-Dick', spineColor: '#1E2A3B' },
  { name: 'walden', title: 'Walden', short: 'Walden', spineColor: '#9C8D64' },
  { name: 'leaves-of-grass', title: 'Leaves of Grass', short: 'Leaves of Grass', spineColor: '#254236' },
  { name: 'origin-of-species', title: 'Origin of Species', short: 'Origin of Species', spineColor: '#3A342B' },
  { name: 'heart-of-darkness', title: 'Heart of Darkness', short: 'Heart of Darkness', spineColor: '#2F5534' },
];

// Perimeter sky slots right of the Pharos tower (% of stage), leaving a clear dark sky sanctuary
// below Moby-Dick (index 5) so opening the marked sentence never touches any other book at 1280x800 or 1920x1080.
const SKY_SLOTS = [
  { x: 43, y: 15 }, { x: 63, y: 12 }, { x: 82, y: 16 },
  { x: 37, y: 36 }, { x: 38, y: 58 },
  { x: 60, y: 26 }, // Moby-Dick (index 5)
  { x: 85, y: 34 }, { x: 88, y: 52 }, { x: 52, y: 67 }, { x: 75, y: 67 },
];

const DEFAULT_QUOTE = 'Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';

/** Split prose into readable sentences while keeping verbatim punctuation and spacing. */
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
  const books = Array.isArray(booksRes?.books) && booksRes.books.length >= 10
    ? booksRes.books
    : FALLBACK_BOOKS;
  const mobyPages = pagesRes?.['moby-dick'];
  const firstCh = Array.isArray(mobyPages) && mobyPages[0]?.blocks?.length ? mobyPages[0] : null;
  const blocks = firstCh
    ? firstCh.blocks.filter((b) => (!b.type || b.type === 'para' || b.type === 'p') && b.text && b.text.trim())
    : FALLBACK_BLOCKS;
  return {
    books,
    label: firstCh?.label || 'CHAPTER 1',
    title: firstCh?.title || 'Loomings.',
    blocks: blocks.length ? blocks : FALLBACK_BLOCKS,
  };
}

/** Persist the real highlight ONLY if Moby-Dick is already in the person's archive (never silently imports books). */
async function keepMarkInArchive(quote) {
  try { sessionStorage.setItem('pharos.mark', JSON.stringify({ quote, book: 'Moby-Dick', chapter: 'Loomings' })); } catch {}
  const moby = A.works.find((w) => /moby/i.test(w.title || w.id));
  if (!moby) return;
  const ch = (moby.toc || []).find((c) => /loomings/i.test(c.title || '')) || (moby.toc || [])[0];
  if (!ch) return;
  try {
    await api('POST', '/api/annotations', {
      workId: moby.id,
      textId: ch.textId,
      quote,
      kind: 'highlight',
      note: '',
    });
  } catch { /* non-blocking: the mark remains in session state */ }
}

/** Silently save what the person wrote in Station 3 as a real note (only when non-empty; never overwrites an existing note). */
async function keepNoteInArchive(content) {
  const clean = String(content || '').trim();
  if (!clean) return null;
  try {
    const res = await api('POST', '/api/notes/file', { content: clean + '\n' });
    try { sessionStorage.setItem('pharos.note', res?.note?.path || ''); } catch {}
    refresh().catch(() => {});
    return res?.note || null;
  } catch {
    return null;
  }
}

export function createPharosStations(root, { reduced = false, onStation, onDone } = {}) {
  const layer = h('div', { class: 'ph-stage', 'aria-live': 'polite' });
  root.append(layer);

  let active = 0; // 0 = hidden (arrival), 1 = reading, 2 = sky, 3 = writing
  let destroyed = false;
  let material = null;
  let loading = null;
  let markedQuote = DEFAULT_QUOTE;
  let timers = [];
  let keyHandler = null;

  const later = (fn, ms) => {
    const id = setTimeout(() => { if (!destroyed) fn(); }, ms);
    timers.push(id);
    return id;
  };
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

  const ensureMaterial = () => (loading ||= loadStarterMaterial().then((m) => (material = m)));

  /** Build the real two-page open Reader spread (Station 1). */
  function renderStation1(mat) {
    layer.replaceChildren();
    const sentences = [];
    // Partition real Moby-Dick Chapter 1 paragraphs evenly across the two-page spread:
    // paragraph 1 (1,100 chars) fills the left page cleanly; paragraphs 2-3 continue on the right page.
    const leftBlocks = mat.blocks.slice(0, 1);
    const rightBlocks = mat.blocks.slice(1, 3);

    const makeParagraph = (blk, isFirst) => {
      const p = h('p', { class: isFirst ? 'ph-p drop' : 'ph-p' });
      const parts = splitSentences(blk.text);
      parts.forEach((sent, idx) => {
        const sIdx = sentences.length;
        const span = h('span', { class: 'ph-sent', 'data-sent': String(sIdx) }, sent);
        sentences.push({ el: span, text: sent, index: sIdx });
        p.append(span);
        if (idx < parts.length - 1) p.append(' ');
      });
      return p;
    };

    const leftPage = h('div', { class: 'ph-page ph-page-left' },
      h('p', { class: 'ph-chap-label' }, mat.label),
      h('h2', { class: 'ph-chap-title' }, mat.title),
      ...leftBlocks.map((b, i) => makeParagraph(b, i === 0)),
    );
    const rightPage = h('div', { class: 'ph-page ph-page-right' },
      ...rightBlocks.map((b) => makeParagraph(b, false)),
    );
    const spread = h('article', {
      class: 'ph-spread',
      role: 'region',
      'aria-label': 'Moby-Dick, Chapter 1, Loomings',
      tabindex: '0',
    }, leftPage, h('div', { class: 'ph-gutter', 'aria-hidden': 'true' }), rightPage);

    const cue = h('p', { class: 'ph-cue' }, 'Draw over a sentence.');
    const wrap = h('div', { class: 'ph-station ph-s1' }, spread, cue);
    layer.append(wrap);

    // Keyboard cursor starts on the second sentence ("Some years ago...") — or sentence 0 if shorter
    let aimIdx = Math.min(1, Math.max(0, sentences.length - 1));
    let marked = false;

    const updateAim = (show = false) => {
      sentences.forEach((s, i) => s.el.classList.toggle('is-aim', show && i === aimIdx));
      if (show && sentences[aimIdx]) {
        sentences[aimIdx].el.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      }
    };

    const markSentence = (picked) => {
      if (marked || !picked.length) return;
      marked = true;
      const quote = picked.map((s) => s.text).join(' ').trim();
      markedQuote = quote;
      picked.forEach((s) => s.el.classList.add('is-marked'));
      try { window.getSelection()?.removeAllRanges(); } catch {}
      announce('Marked: ' + quote);
      keepMarkInArchive(quote);

      // Launch a single warm golden spark rising from the marked sentence toward the sky
      if (!reduced) {
        const rect = picked[0].el.getBoundingClientRect();
        const spark = h('span', {
          class: 'ph-spark',
          'aria-hidden': 'true',
          style: { left: `${Math.round(rect.left + rect.width * 0.45)}px`, top: `${Math.round(rect.top + rect.height * 0.5)}px` },
        });
        layer.append(spark);
        requestAnimationFrame(() => spark.classList.add('is-rising'));
      }

      // After a calm breath, the page sinks back into the dark sea and Station 2 opens by itself
      later(() => {
        if (!reduced) wrap.classList.add('is-sinking');
        later(() => enter(2), reduced ? 80 : 620);
      }, reduced ? 120 : 880);
    };

    // Pointer / touch drag selection across sentences, or simple tap on a sentence
    spread.addEventListener('pointerup', () => {
      if (marked) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        const hit = sentences.filter((s) => {
          try { return range.intersectsNode(s.el); } catch { return false; }
        });
        if (hit.length) { markSentence(hit); return; }
      }
    });
    spread.addEventListener('click', (e) => {
      if (marked) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return; // handled by pointerup
      const span = e.target.closest?.('.ph-sent');
      if (!span) return;
      const idx = Number(span.dataset.sent);
      if (Number.isFinite(idx) && sentences[idx]) markSentence([sentences[idx]]);
    });

    spread.addEventListener('focus', () => { if (!marked) updateAim(true); });
    spread.addEventListener('blur', () => updateAim(false));

    keyHandler = (e) => {
      if (marked || e.target?.closest?.('.ph-skip')) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        aimIdx = Math.min(sentences.length - 1, aimIdx + 1);
        updateAim(true);
        return true;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        aimIdx = Math.max(0, aimIdx - 1);
        updateAim(true);
        return true;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (sentences[aimIdx]) markSentence([sentences[aimIdx]]);
        return true;
      }
      return false;
    };

    requestAnimationFrame(() => { if (!destroyed && active === 1) spread.focus({ preventScroll: true }); });
  }

  /** Build the ten real books in the night sky (Station 2) — NO connecting lines between books. */
  function renderStation2(mat, { autoOpen = false } = {}) {
    layer.replaceChildren();
    const graphKind = currentTheme()?.graph || 'cloisonne';
    const sky = h('div', { class: 'ph-sky', 'data-graph': graphKind, role: 'region', 'aria-label': 'The sky of ten books' });
    let opened = false;
    let litBtn = null;
    let cardEl = null;

    // Order so Moby-Dick occupies index 5 (prime open sky slot) and the other 9 take the remaining slots
    const moby = mat.books.find((b) => b.name === 'moby-dick' || /moby/i.test(b.title)) || mat.books[0];
    const others = mat.books.filter((b) => b !== moby).slice(0, 9);
    const ordered = [...others.slice(0, 5), moby, ...others.slice(5)];

    const openMarked = () => {
      if (opened) { enter(3); return; }
      opened = true;
      if (litBtn) litBtn.setAttribute('aria-expanded', 'true');
      // Place the quote card ONCE, directly beneath the burning Moby-Dick stone in clear open sky
      cardEl = h('div', { class: 'ph-stone-card', role: 'status' },
        h('blockquote', { class: 'ph-stone-quote' }, `\u201c${markedQuote}\u201d`),
        h('p', { class: 'ph-stone-src' }, 'Moby-Dick \u00b7 Loomings'),
      );
      sky.append(cardEl);
      announce('Moby-Dick: ' + markedQuote);
      if (!autoOpen) {
        later(() => { if (active === 2) enter(3); }, reduced ? 1400 : 2100);
      }
    };

    ordered.forEach((book, idx) => {
      const slot = SKY_SLOTS[idx] || { x: 50 + (idx % 4) * 10, y: 20 + Math.floor(idx / 4) * 16 };
      const isLit = book === moby;
      const label = book.short || book.title;
      const stone = h('button', {
        type: 'button',
        class: isLit ? 'ph-stone is-lit' : 'ph-stone',
        style: { left: `${slot.x}%`, top: `${slot.y}%`, '--stone': book.spineColor || '#4A3E32' },
        'aria-label': isLit ? `${label}, marked sentence` : label,
        'aria-expanded': isLit ? 'false' : null,
        tabindex: isLit ? '0' : '-1',
        onclick: () => { if (isLit) openMarked(); },
      },
      h('span', { class: 'ph-gem', 'aria-hidden': 'true' }),
      h('span', { class: 'ph-stone-name' }, label));
      if (isLit) litBtn = stone;
      sky.append(stone);
    });

    const cue = h('p', { class: 'ph-cue' }, 'Touch it.');
    const wrap = h('div', { class: 'ph-station ph-s2' }, sky, cue);
    layer.append(wrap);

    keyHandler = (e) => {
      if (e.target?.closest?.('.ph-skip')) return false;
      if (e.key === 'Enter' || e.key === ' ') {
        openMarked();
        return true;
      }
      if (e.key === 'ArrowRight') {
        enter(3);
        return true;
      }
      if (e.key === 'ArrowLeft') {
        enter(1);
        return true;
      }
      return false;
    };

    if (autoOpen) openMarked();
    requestAnimationFrame(() => { if (!destroyed && active === 2 && litBtn) litBtn.focus({ preventScroll: true }); });
  }

  /** Build the empty writing sheet beside the waiting mark (Station 3). */
  function renderStation3() {
    layer.replaceChildren();
    let saving = false;

    const editor = h('textarea', {
      class: 'ph-editor',
      rows: '9',
      'aria-label': 'Write a line',
      placeholder: '',
    });

    const quoteIntoSheet = () => {
      const citation = `> "${markedQuote}"\n> \u2014 *Moby-Dick*, Loomings\n\n`;
      const start = editor.selectionStart ?? editor.value.length;
      const end = editor.selectionEnd ?? editor.value.length;
      const before = editor.value.slice(0, start);
      const sep = before && !before.endsWith('\n') ? '\n\n' : '';
      editor.value = before + sep + citation + editor.value.slice(end);
      const pos = (before + sep + citation).length;
      editor.focus({ preventScroll: true });
      try { editor.setSelectionRange(pos, pos); } catch {}
      quoteBtn.classList.add('is-used');
      announce('Quoted Moby-Dick into your page.');
    };

    const quoteBtn = h('button', {
      type: 'button',
      class: 'ph-quote-btn',
      onclick: quoteIntoSheet,
    }, 'Quote');

    const carry = h('aside', { class: 'ph-carry', 'aria-label': 'Marked passage' },
      h('blockquote', { class: 'ph-carry-quote' }, `\u201c${markedQuote}\u201d`),
      h('div', { class: 'ph-carry-foot' },
        h('span', { class: 'ph-carry-src' }, 'Moby-Dick \u00b7 Loomings'),
        quoteBtn,
      ),
    );

    const finish = async () => {
      if (saving) return;
      saving = true;
      continueBtn.disabled = true;
      await keepNoteInArchive(editor.value);
      if (!destroyed && onDone) onDone({ quote: markedQuote, wrote: Boolean(editor.value.trim()) });
    };

    const continueBtn = h('button', {
      type: 'button',
      class: 'ph-continue',
      onclick: finish,
    }, 'Continue');

    const sheet = h('div', { class: 'ph-sheet' }, editor, h('div', { class: 'ph-sheet-foot' }, continueBtn));
    const desk = h('div', { class: 'ph-desk' }, sheet, carry);
    const cue = h('p', { class: 'ph-cue' }, 'Now write.');
    const wrap = h('div', { class: 'ph-station ph-s3' }, desk, cue);
    layer.append(wrap);

    editor.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        finish();
      } else if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
        e.preventDefault();
        quoteIntoSheet();
      }
    });

    keyHandler = (e) => {
      if (e.target === editor) return false;
      if (e.key === 'ArrowLeft') { e.preventDefault(); enter(2); return true; }
      return false;
    };

    requestAnimationFrame(() => { if (!destroyed && active === 3) editor.focus({ preventScroll: true }); });
  }

  async function enter(idx, opts = {}) {
    clearTimers();
    active = idx;
    keyHandler = null;
    if (onStation) onStation(idx);
    if (idx === 0) { layer.replaceChildren(); return; }
    const mat = material || await ensureMaterial();
    if (destroyed || active !== idx) return;
    if (idx === 1) renderStation1(mat);
    else if (idx === 2) renderStation2(mat, opts);
    else if (idx === 3) renderStation3();
  }

  return {
    get active() { return active; },
    enter,
    handleKey: (e) => (keyHandler ? keyHandler(e) : false),
    preload: () => ensureMaterial(),
    destroy() {
      destroyed = true;
      clearTimers();
      keyHandler = null;
      layer.remove();
    },
  };
}
