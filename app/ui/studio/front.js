// Studio's new front page (#studio, #studio/<id>/home, #studio/<id>/table):
//   1. Head: book title with quiet switcher and one Write button.
//   2. Top stage: your real sheet where you stopped + newest letter at the right
//      (or an open book of two facing pages when no letter stands yet; one empty sheet with caret if no words yet).
//   3. Bottom strip: the whole book drawn from its own sentences on a single canvas,
//      interactive by pointer and keyboard with a quiet reserved sentence-preview line beneath.
import { altKey } from '../js/commands.js';
import { h } from '../js/dom.js';
import { sentences } from '../desk/sentences.js';
import { HELD, closed, struck } from '../desk/withheld.js';
import { markOf, nn, stoppedChapterOf, UNTITLED } from './basics.js';
import { getCachedSourcesIndex, loadSourcesIndex } from '../js/cite-plain.js';
import { gaitOf, sentencePreviewAt } from './gait.js';
import { pieces } from './inline.js';
import { placeIn } from './laid.js';
import { makeStudioSwitcher } from './switcher.js';
import { renderFormattedInline } from './table-plan.js';

const LETTER_MODULE = './letter-card.js';
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const SCENE_BREAK_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|#)\s*$/;
const FOOTNOTE_DEF_RE = /^\[\^[^\]\s]+\]:/;

const frontCache = new Map();
function keepFrontCache(msId, patch) {
  const next = { ...(frontCache.get(msId) || {}), ...patch };
  frontCache.delete(msId);
  frontCache.set(msId, next);
  if (frontCache.size > 4) frontCache.delete(frontCache.keys().next().value);
}

function cleanBlockRaw(block) {
  return String(block || '')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !FOOTNOTE_DEF_RE.test(l) && !SCENE_BREAK_RE.test(l))
    .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^(?:>\s?)+/, ''))
    .join('\n')
    .trim();
}

/** Extract all prose paragraphs of a chapter with exact raw character offsets in `\n`-normalized text,
 *  stripping notes to self (<!-- ... -->, %% ... %%, including multi-paragraph ones) and footnote definitions. */
export function proseBlocksOf(rawText) {
  const raw = String(rawText || '').replace(/\r\n?/g, '\n');
  const fm = FRONTMATTER_RE.exec(raw);
  const start = fm ? fm[0].length : 0;
  const masked = struck(raw, HELD);
  const blocks = [];
  const re = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(masked))) {
    const visible = closed(m[0]);
    const cleaned = cleanBlockRaw(visible);
    if (!cleaned) continue;
    blocks.push({ raw: cleaned, rawFrom: m.index, rawTo: m.index + m[0].length });
  }
  return { raw, masked, blocks };
}

/** Convert stored `place.<msId>` into a raw body offset inside chapter `ch`, or null if not saved for `ch`. */
function caretOffsetInChapter(ch, prose, store, msId) {
  const kept = store?.get?.('place.' + msId, null);
  if (!kept || (kept.kind && kept.kind !== 'chapter') || Number(kept.n) !== Number(ch?.n)) return null;
  const headLen = markOf('chapter', ch.n).length + String(ch.title || '').length + 1;
  const off = Number(kept.at) - headLen;
  if (!Number.isFinite(off)) return null;
  return Math.max(0, Math.min(prose.length, Math.round(off)));
}

/** Render a slice of `blk.raw` starting at `startOff` into `p`, preserving an inline caret if present. */
function fillParagraphFrom(p, blk, startOff, caretInBlock, sources, { ellipsis = false } = {}) {
  const raw = blk.raw;
  const from = Math.max(0, Math.min(raw.length, startOff));
  const slice = raw.slice(from);
  p.replaceChildren();
  p.classList.toggle('is-mid-para', from > 0);
  p.dataset.rawFrom = String(blk.rawFrom + from);
  p.dataset.offsetInBlock = String(from);
  if (ellipsis && from > 0) {
    p.append(h('span', { class: 'sf-ellipsis', 'aria-hidden': 'true' }, '… '));
  }
  const open = from === 0;
  if (caretInBlock == null || caretInBlock < from) {
    if (slice) p.append(renderFormattedInline(slice, { open, sources }));
    return;
  }
  const rel = Math.max(0, Math.min(slice.length, caretInBlock - from));
  const before = slice.slice(0, rel);
  const after = slice.slice(rel);
  if (before) p.append(renderFormattedInline(before, { open, sources }));
  p.append(h('span', { class: 'sf-caret', 'aria-hidden': 'true' }));
  if (after) p.append(renderFormattedInline(after, { open: false, sources }));
}

/** Render a paragraph with an inline caret inserted at `caretInBlock` (relative to `blk.rawFrom`). */
function renderParagraphWithCaret(blk, blkIdx, caretInBlock, sources) {
  const p = h('p', {
    class: caretInBlock != null ? 'sf-p has-caret' : 'sf-p',
    'data-block-idx': String(blkIdx),
    'data-block-from': String(blk.rawFrom),
    'data-raw-from': String(blk.rawFrom),
    'data-raw-to': String(blk.rawTo),
    'data-offset-in-block': '0',
  });
  p._blk = blk;
  p._blkIdx = blkIdx;
  p._caretInBlock = caretInBlock;
  fillParagraphFrom(p, blk, 0, caretInBlock, sources);
  return p;
}

/** Collect atomic inline ranges in `raw` that a page split must never cut inside (*…*, **…**, [@…], [[…]], quotes). */
function atomicSpansOf(raw) {
  const spans = [];
  for (const p of pieces(raw, 0, [], { open: true })) {
    if (p.to > p.from) spans.push([p.from, p.to]);
  }
  // Keep quoted spans (“…” and "…") unsplit across a mid-sentence word cut if short, and never cut right before a closing quote.
  return spans;
}

function insideAnySpan(pos, spans) {
  for (const [from, to] of spans) {
    if (from < pos && pos < to) return true;
  }
  return false;
}

/** Safe raw sentence starts in `raw` strictly within (0, limit), never inside inline markup or before a closing quote. */
function safeRawSentenceStarts(raw, limit, spans) {
  const out = [];
  for (const [from, to] of sentences(raw)) {
    let pos = from;
    while (pos < to && /\s/.test(raw[pos])) pos++;
    if (pos <= 0 || pos >= limit) continue;
    // Never leave a closing quote or closing paren orphaned at the start of the next page.
    if (/^[”’"')\].,;:!?]/.test(raw[pos])) continue;
    if (insideAnySpan(pos, spans)) continue;
    if (out.at(-1) !== pos) out.push(pos);
  }
  return out;
}

/** Safe raw word starts in `raw` strictly within (0, limit), never inside a word, inline markup, or quote delimiter. */
function safeRawWordStarts(raw, limit, spans) {
  const out = [];
  for (let i = 1; i < limit; i++) {
    if (!/\s/.test(raw[i - 1]) || /\s/.test(raw[i])) continue;
    if (/^[”’"')\].,;:!?]/.test(raw[i])) continue;
    if (insideAnySpan(i, spans)) continue;
    out.push(i);
  }
  return out;
}

/**
 * Snap `proseEl`'s visible height to the bottom of the last complete line box that fits
 * inside its allocated height, so `overflow: hidden` never cuts through the middle of a line.
 */
function snapProseBottomToWholeLine(proseEl) {
  if (!proseEl) return;
  proseEl.style.maxHeight = '';
  const box = proseEl.getBoundingClientRect();
  if (box.height <= 0 || proseEl.scrollHeight <= proseEl.clientHeight + 1) return;

  const limit = box.bottom + 0.5;
  const rects = [];
  const walker = document.createTreeWalker(proseEl, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let node;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !/\S/.test(node.nodeValue)) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width > 0 && r.height > 0) rects.push({ top: r.top, bottom: r.bottom });
    }
  }
  const caret = proseEl.querySelector('.sf-caret');
  if (caret) {
    const cr = caret.getBoundingClientRect();
    if (cr.height > 0) rects.push({ top: cr.top, bottom: cr.bottom });
  }

  let overflowMinTop = Infinity;
  for (const r of rects) {
    if (r.bottom > limit && r.top < overflowMinTop) overflowMinTop = r.top;
  }
  if (!Number.isFinite(overflowMinTop)) return;

  let lastWholeBottom = box.top;
  for (const r of rects) {
    if (r.bottom <= limit && r.top < overflowMinTop - 2 && r.bottom > lastWholeBottom) {
      lastWholeBottom = r.bottom;
    }
  }
  if (lastWholeBottom <= box.top + 4) return;

  // Give descenders a couple pixels of breathing room without ever touching the next line's ascenders.
  const cutBottom = Math.min(lastWholeBottom + 2, overflowMinTop - 0.5);
  const clamped = Math.max(1, Math.min(Math.floor(box.height), Math.floor(cutBottom - box.top)));
  proseEl.style.maxHeight = `${clamped}px`;
}

/**
 * Trim paragraphs from the TOP of `proseEl` until `targetEl` (or the bottom of `proseEl`) fits
 * inside `proseEl.clientHeight`. Always splits at exact raw Markdown boundaries (whole paragraphs,
 * then whole sentences via `sentences()`, falling back to safe word boundaries with leading `… `
 * only when a single sentence exceeds the sheet) and NEVER cuts inside inline markup (`*…*`, `[@…]`),
 * quotation marks, or words.
 * Returns `{ blockIdx, offsetInBlock }` identifying the exact raw start of the surviving text.
 */
function fitProseToBottom(proseEl, { targetEl = null, onDropHeader = null, sources = null } = {}) {
  if (proseEl) proseEl.style.maxHeight = '';
  const readStart = () => {
    const first = proseEl?.firstElementChild;
    return {
      blockIdx: Number(first?.dataset?.blockIdx || 0),
      offsetInBlock: Number(first?.dataset?.offsetInBlock || 0),
    };
  };
  if (!proseEl || proseEl.clientHeight <= 0) return readStart();

  const currentTarget = () => (targetEl ? proseEl.querySelector('.sf-caret') : null);
  const overflows = () => {
    const t = currentTarget();
    if (t && t.isConnected) {
      const br = proseEl.getBoundingClientRect();
      const tr = t.getBoundingClientRect();
      return tr.bottom > br.bottom + 1;
    }
    return proseEl.scrollHeight > proseEl.clientHeight + 1;
  };

  if (!overflows()) {
    snapProseBottomToWholeLine(proseEl);
    return readStart();
  }
  if (onDropHeader) {
    onDropHeader();
    if (!overflows()) {
      snapProseBottomToWholeLine(proseEl);
      return readStart();
    }
  }

  let safety = 0;
  while (proseEl.children.length > 0 && overflows() && ++safety < 64) {
    // Drop whole leading paragraphs that don't contain the target while still overflowing.
    while (proseEl.children.length > 1 && overflows()) {
      const first = proseEl.firstElementChild;
      const t = currentTarget();
      if (t && first.contains(t)) break;
      const second = first.nextElementSibling;
      const removedH = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
      if (proseEl.scrollHeight - removedH > proseEl.clientHeight + 4 || (t && t.getBoundingClientRect().bottom - removedH > proseEl.getBoundingClientRect().bottom + 2)) {
        first.remove();
      } else {
        break;
      }
    }
    if (!overflows()) break;

    const first = proseEl.firstElementChild;
    const blk = first?._blk;
    if (!first || !blk) break;
    const hasCaret = Boolean(currentTarget() && first.contains(currentTarget()));
    const limit = hasCaret && first._caretInBlock != null ? Math.min(blk.raw.length, first._caretInBlock) : blk.raw.length;
    const spans = atomicSpansOf(blk.raw);
    const sentStarts = safeRawSentenceStarts(blk.raw, limit, spans);

    let best = -1;
    if (sentStarts.length > 0) {
      let lo = 0, hi = sentStarts.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        fillParagraphFrom(first, blk, sentStarts[mid], first._caretInBlock, sources);
        if (!overflows()) { best = mid; hi = mid - 1; } else lo = mid + 1;
      }
    }

    if (best >= 0) {
      fillParagraphFrom(first, blk, sentStarts[best], first._caretInBlock, sources);
      break;
    }

    // Restore `first` before deciding whether to drop the whole paragraph or cut a giant sentence.
    fillParagraphFrom(first, blk, 0, first._caretInBlock, sources);

    if (proseEl.children.length > 1 && !hasCaret) {
      first.remove();
      continue;
    }

    // Single overflowing sentence or unpunctuated verse: cut at a safe raw word boundary with leading "… ".
    const wordStarts = safeRawWordStarts(blk.raw, limit, spans);
    if (wordStarts.length > 0) {
      let lo = 0, hi = wordStarts.length - 1, wBest = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        fillParagraphFrom(first, blk, wordStarts[mid], first._caretInBlock, sources, { ellipsis: true });
        if (!overflows()) { wBest = mid; hi = mid - 1; } else lo = mid + 1;
      }
      if (wBest < 0) wBest = wordStarts.length - 1;
      fillParagraphFrom(first, blk, wordStarts[wBest], first._caretInBlock, sources, { ellipsis: true });
      break;
    }

    break;
  }

  snapProseBottomToWholeLine(proseEl);
  return readStart();
}

/** Map a pointer click inside `.sf-prose` to the exact UTF-16 offset in that chapter's raw text. */
function clickedOffsetInSheet(e, proseEl, rawProse, fallbackOffset) {
  if (!proseEl || !rawProse) return fallbackOffset;
  let node = null, offset = 0;
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(e.clientX, e.clientY);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (r) { node = r.startContainer; offset = r.startOffset; }
  }
  const p = node && (node.nodeType === 1 ? node : node.parentElement)?.closest?.('.sf-p');
  if (!p || !proseEl.contains(p)) return fallbackOffset;
  const blockFrom = Math.max(0, Number(p.dataset.blockFrom || p.dataset.rawFrom || 0));
  const rawFrom = Math.max(0, Number(p.dataset.rawFrom || 0));
  const rawTo = Math.min(rawProse.length, Number(p.dataset.rawTo || rawProse.length));
  if (node.nodeType !== 3) return rawFrom;
  const text = node.nodeValue || '', clamped = Math.max(0, Math.min(text.length, offset));
  const winStart = Math.max(0, clamped - 14), winEnd = Math.min(text.length, clamped + 14);
  const needle = text.slice(winStart, winEnd).trim();
  if (needle) {
    const idx = rawProse.slice(blockFrom, rawTo).indexOf(needle);
    if (idx >= 0) {
      const innerIdx = text.slice(winStart, winEnd).indexOf(needle);
      return Math.min(rawTo, blockFrom + idx + Math.max(0, clamped - (winStart + innerIdx)));
    }
  }
  return Math.min(rawTo, rawFrom + clamped);
}

/** Room at the left of the strip for what stands beside the first chapter. */
const BESIDE = 12;

/** Resolve a CSS custom property or colour string on an element. */
function resolveColor(css, raw) {
  if (!raw) return css.getPropertyValue('--accent').trim() || '#8C9AFF';
  const m = /^var\((--[^,)]+)(?:,\s*(.+))?\)$/.exec(String(raw).trim()); // what stands after the comma may be a var() again
  if (!m) return raw;
  return css.getPropertyValue(m[1]).trim() || (m[2] ? resolveColor(css, m[2]) : '') || css.getPropertyValue('--accent').trim();
}

/** Wrap a chapter title into at most 2 lines that fit `maxW` on canvas 2D context, never splitting a word. */
function wrapTitleLines(ctx2d, title, maxW, maxLines = 2) {
  const words = String(title || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length || maxW <= 8) return [];
  const lines = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!lines.length) {
      lines.push(w);
      continue;
    }
    const cand = `${lines.at(-1)} ${w}`;
    if (ctx2d.measureText(cand).width <= maxW) {
      lines[lines.length - 1] = cand;
    } else if (lines.length < maxLines) {
      lines.push(w);
    } else {
      // More words remain beyond maxLines: ellipsize cleanly at a word boundary when possible.
      let cur = lines.at(-1);
      while (cur && ctx2d.measureText(cur + '…').width > maxW) {
        const sp = cur.lastIndexOf(' ');
        if (sp > 0) cur = cur.slice(0, sp);
        else break;
      }
      if (cur && ctx2d.measureText(cur + '…').width <= maxW) {
        lines[lines.length - 1] = `${cur}…`;
      }
      break;
    }
  }
  return lines.filter(Boolean);
}

/**
 * Mount the Studio's new front page.
 * Exports the same contract as mountTable (`table: true, front: true`) so places/studio.js
 * continues warming/unparking CodeMirror, handling `elsewhere` events, and redrawing on theme switch.
 */
export function mountFront(host, route, ctx) {
  const arg = String(route.arg || '');
  const rawArgId = arg.endsWith('/table') ? arg.slice(0, -6) : arg.endsWith('/home') ? arg.slice(0, -5) : arg.split('/')[0];
  const argId = rawArgId && rawArgId !== 'home' && rawArgId !== 'table' ? rawArgId : '';
  const lastRaw = String(ctx.store.get('last.studio', '') || ''), [lastId] = lastRaw.split('/');
  const knownIds = (ctx.A.manuscripts || []).map((m) => m.id);
  const msId = argId || (lastId && knownIds.includes(lastId) && lastId) || knownIds[0] || '';

  let dead = false;
  let draft = null;
  let gaitData = null; // Map<chapterN, [[at, words], ...]>
  let projectsList = [];
  let sourceIndex = getCachedSourcesIndex(), sourcesLoaded = Boolean(sourceIndex), sourcesLoading = false;
  let stoppedN = 1;
  let marks = []; // [{ n, at, colour }] — empty for now, ready for letter/remarks integration
  let letterHandle = null;
  let letterChecked = false;
  let letterAvailable = false;
  let reloadEpoch = 0;
  let needFollow = false;

  // Interactive gait state
  let layoutBoxes = []; // per-chapter geometry for hit-testing & keyboard navigation
  let hoverHit = null; // { chIdx, sentIdx } | null
  let focusChIdx = -1;
  let focusSentIdx = -1;

  const reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });

  const knownProjects = () => (projectsList.length
    ? projectsList
    : (ctx.A.manuscripts || []).map((m) => ({
        id: m.id, chosenWorkId: m.id, notesOnly: false, key: `work:${m.id}`, title: m.title || UNTITLED, folder: null,
        works: [{ id: m.id, title: m.title || UNTITLED }], leadWork: { id: m.id, stoppedN: 1 },
      })));

  const chapters = () => draft?.manuscript?.chapters || [];
  const chapterByN = (n) => chapters().find((c) => Number(c.n) === Number(n)) || null;
  const isEssay = () => /^(essays?|paper)$/i.test(String(draft?.manuscript?.kind || ''));
  const proseOf = (n) => String(draft?.texts?.[nn(n)]?.text || '').replace(/\r\n?/g, '\n');
  const chapterTitleOf = (ch, idx) => (ch?.title?.trim() || (isEssay() ? `Section ${idx + 1}` : `Chapter ${idx + 1}`));

  const root = h('div', { class: 'page studio studio-front even', tabindex: '-1', 'data-ms': msId });
  const headEl = h('header', { class: 'sf-head' });
  const stageEl = h('section', { class: 'sf-stage', 'aria-label': 'Where you stopped' });
  const letterEl = h('aside', { class: 'sf-letter', hidden: true, 'aria-label': 'Newest letter' });
  const gaitSection = h('section', { class: 'sf-gait-wrap', 'aria-label': 'Chapters' });
  const gaitCanvas = h('canvas', { class: 'sf-gait-canvas', 'aria-hidden': 'true' });
  const gaitA11y = h('div', { class: 'sr-only sf-gait-options' });
  const gaitStage = h('div', {
    class: 'sf-gait-stage',
    role: 'listbox',
    tabindex: '0',
    'aria-label': 'Chapters',
  }, gaitCanvas, gaitA11y);
  const gaitEcho = h('div', { class: 'sf-gait-echo', 'aria-live': 'polite' });
  gaitSection.append(gaitStage, gaitEcho);

  const switcher = makeStudioSwitcher({
    api: ctx.api,
    msId,
    getProjects: knownProjects,
    surface: 'home',
    onGo: (href) => ctx.go(href),
    onStatus: (msg) => ctx.announce?.(msg),
    getTrigger: () => headEl.querySelector('.sf-switch'),
  });

  root.append(headEl, switcher.thoughtHost, stageEl, gaitSection);
  host.append(root);

  function resolveStoppedChapter() {
    const chs = chapters();
    if (!chs.length) return 1;
    const qCh = Number(route.query?.get?.('ch'));
    if (qCh && chs.some((c) => Number(c.n) === qCh)) return qCh;
    const ch = stoppedChapterOf({ id: msId, chapters: chs }, ctx.store, { proseOf });
    return Number((ch || chs[0]).n);
  }

  function openChapterAt(n, rawOffset = null, suffix = '') {
    const ch = chapterByN(n);
    if (ch && rawOffset != null) ctx.store.set('place.' + msId, placeIn(ch, rawOffset));
    ctx.store.set('last.studio', `${msId}/${nn(n)}`);
    ctx.go(`#studio/${msId}/${nn(n)}${suffix}`);
  }

  function openStoppedForWriting() {
    const chs = chapters();
    if (!chs.length) { ctx.go(`#studio/${msId}`); return; }
    const ch = chapterByN(stoppedN) || chs[0];
    const prose = proseOf(ch.n);
    const saved = caretOffsetInChapter(ch, prose, ctx.store, msId);
    openChapterAt(ch.n, saved != null ? saved : prose.length);
  }

  let headNodes = null;
  function renderHead() {
    if (!draft?.manuscript) return;
    const title = draft.manuscript.title || UNTITLED;
    if (!headNodes) {
      const titleEl = h('h1', { class: 'sf-title' }, title);
      const switchBtn = h('button', {
        type: 'button',
        class: 'sf-switch',
        'aria-label': 'Switch project',
        'aria-haspopup': 'menu',
        'aria-expanded': String(!switcher.menuEl.hidden),
        onclick: (e) => {
          e.stopPropagation();
          if (switcher.menuEl.hidden) switcher.openSwitcher({ focusFirst: false });
          else switcher.closeSwitcher();
          switchBtn.setAttribute('aria-expanded', String(!switcher.menuEl.hidden));
        },
      },
        (() => {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('width', '14');
          svg.setAttribute('height', '9');
          svg.setAttribute('viewBox', '0 0 9 6');
          svg.setAttribute('aria-hidden', 'true');
          const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          p.setAttribute('d', 'M1 1.1L4.5 5L8 1.1Z');
          p.setAttribute('fill', 'currentColor');
          svg.append(p);
          return svg;
        })()
      );
      const titleWrap = h('div', { class: 'sf-title-wrap tb-switcher-wrap' },
        titleEl,
        switchBtn,
        switcher.menuEl
      );
      const writeBtn = h('button', {
        type: 'button',
        class: 'sf-write primary',
        onclick: () => openStoppedForWriting(),
      }, 'Write');
      const haveReadLink = h('a', {
        class: 'sf-have-read',
        href: `#studio/${encodeURIComponent(msId)}/letters`,
        onclick: (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          ctx.go(`#studio/${encodeURIComponent(msId)}/letters`);
        },
      }, 'Have it read');
      const actions = h('div', { class: 'sf-head-actions' }, writeBtn);
      headNodes = { titleEl, switchBtn, writeBtn, haveReadLink, actions };
      headEl.replaceChildren(titleWrap, actions);
    } else if (headNodes.titleEl.textContent !== title) {
      headNodes.titleEl.textContent = title;
    }
    headNodes.switchBtn.setAttribute('aria-expanded', String(!switcher.menuEl.hidden));
    const wantHaveRead = Boolean(letterAvailable && !letterHandle?.has);
    if (wantHaveRead) {
      if (headNodes.haveReadLink.parentNode !== headNodes.actions) {
        headNodes.actions.insertBefore(headNodes.haveReadLink, headNodes.writeBtn);
      }
    } else if (headNodes.haveReadLink.parentNode) {
      headNodes.haveReadLink.remove();
    }
  }

  function buildPageEl({ ch, chIdx, rawText, maskedText = null, blocks, caretOff, showHeading, roleClass, label }) {
    const headingEl = showHeading
      ? h('div', { class: 'sf-sheet-head' },
          h('div', { class: 'sf-ch-no' }, String(chIdx + 1)),
          h('h2', { class: 'sf-ch-title' }, chapterTitleOf(ch, chIdx)))
      : null;

    const proseEl = h('div', { class: 'sf-prose' });
    let caretParaIdx = -1;
    if (caretOff != null && blocks.length) {
      caretParaIdx = blocks.findIndex((b) => caretOff >= b.rawFrom && caretOff <= b.rawTo);
      if (caretParaIdx < 0) {
        caretParaIdx = blocks.findLastIndex((b) => b.rawFrom <= caretOff);
        if (caretParaIdx < 0) caretParaIdx = 0;
      }
    }

    blocks.forEach((blk, idx) => {
      let cOff = null;
      if (idx === caretParaIdx && caretOff != null) {
        if (maskedText) {
          const clampedRaw = Math.max(blk.rawFrom, Math.min(blk.rawTo, caretOff));
          const beforeRaw = closed(maskedText.slice(blk.rawFrom, clampedRaw))
            .split(/\r?\n/)
            .filter((l) => l.trim() && !FOOTNOTE_DEF_RE.test(l) && !SCENE_BREAK_RE.test(l))
            .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^(?:>\s?)+/, ''))
            .join('\n')
            .replace(/^\s+/, '');
          cOff = Math.max(0, Math.min(blk.raw.length, beforeRaw.length));
        } else {
          cOff = Math.max(0, Math.min(blk.raw.length, caretOff - blk.rawFrom));
        }
      }
      proseEl.append(renderParagraphWithCaret(blk, idx, cOff, sourceIndex));
    });

    const pageEl = h('div', {
      class: `sf-sheet ${roleClass}`.trim(),
      role: 'button',
      tabindex: '0',
      'aria-label': label,
      onclick: (e) => {
        const fallback = caretOff != null ? caretOff : rawText.length;
        const off = e.detail > 0 ? clickedOffsetInSheet(e, proseEl, rawText, fallback) : fallback;
        openChapterAt(ch.n, off);
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openChapterAt(ch.n, caretOff != null ? caretOff : rawText.length);
        }
      },
    }, headingEl, proseEl);

    return { pageEl, headingEl, proseEl };
  }

  function renderStage() {
    if (!draft?.manuscript) return;
    const chs = chapters();
    const anyWords = chs.some((c) => proseOf(c.n).trim().length > 0);
    const hasLetter = Boolean(letterHandle?.has);

    stageEl.classList.toggle('has-letter', hasLetter);
    stageEl.classList.toggle('is-spread', !hasLetter && anyWords);
    stageEl.classList.toggle('is-empty', !anyWords);
    letterEl.hidden = !hasLetter;

    // Empty manuscript (no chapters yet or no words yet): one calm empty sheet with the caret ready.
    if (!anyWords) {
      const ch = chs[0] || null;
      const emptySheet = h('div', {
        class: 'sf-sheet is-empty',
        role: 'button',
        tabindex: '0',
        'aria-label': 'Begin writing',
        onclick: () => openStoppedForWriting(),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStoppedForWriting(); } },
      },
        ch && ch.title?.trim()
          ? h('div', { class: 'sf-sheet-head' }, h('div', { class: 'sf-ch-no' }, '1'), h('h2', { class: 'sf-ch-title' }, ch.title.trim()))
          : null,
        h('div', { class: 'sf-prose is-blank' }, h('p', { class: 'sf-p has-caret' }, h('span', { class: 'sf-caret', 'aria-hidden': 'true' })))
      );
      stageEl.replaceChildren(emptySheet, ...(hasLetter ? [letterEl] : []));
      return;
    }

    const openCh = chapterByN(stoppedN) || chs[0];
    const openIdx = chs.findIndex((c) => Number(c.n) === Number(openCh.n));
    const openRaw = proseOf(openCh.n);
    const { raw, masked, blocks } = proseBlocksOf(openRaw);
    const savedOff = caretOffsetInChapter(openCh, raw, ctx.store, msId);
    const caretOff = savedOff != null ? savedOff : raw.length;

    if (hasLetter) {
      const sheet = buildPageEl({
        ch: openCh,
        chIdx: openIdx,
        rawText: raw,
        maskedText: masked,
        blocks,
        caretOff,
        showHeading: true,
        roleClass: 'sf-sheet-solo',
        label: `Write in ${chapterTitleOf(openCh, openIdx)}`,
      });
      stageEl.replaceChildren(sheet.pageEl, letterEl);
      fitProseToBottom(sheet.proseEl, { targetEl: true, sources: sourceIndex });
      return;
    }

    // No letter yet: open book of two facing pages (page before on the left, page where you stopped on the right).
    const right = buildPageEl({
      ch: openCh,
      chIdx: openIdx,
      rawText: raw,
      maskedText: masked,
      blocks,
      caretOff,
      showHeading: true,
      roleClass: 'sf-page sf-page-now',
      label: `Write in ${chapterTitleOf(openCh, openIdx)}`,
    });

    const leftPlaceholder = h('div', { class: 'sf-sheet sf-page sf-page-prev' });
    const spreadEl = h('div', { class: 'sf-spread' }, leftPlaceholder, right.pageEl);
    stageEl.replaceChildren(spreadEl);

    const rightOverflowsWithHeading = () => {
      const t = right.proseEl.querySelector('.sf-caret');
      if (t && t.isConnected) {
        return t.getBoundingClientRect().bottom > right.proseEl.getBoundingClientRect().bottom + 1;
      }
      return right.proseEl.scrollHeight > right.proseEl.clientHeight + 1;
    };

    if (rightOverflowsWithHeading()) {
      // Chapter spans onto at least two facing pages: keep heading on the left page and split cleanly at an exact raw boundary.
      if (right.headingEl) right.headingEl.hidden = true;
      let split = fitProseToBottom(right.proseEl, { targetEl: true, sources: sourceIndex });
      if (split.blockIdx === 0 && split.offsetInBlock === 0) {
        // Fits on one page without the heading, overflows with it: split cleanly with heading height so opening stands on left.
        if (right.headingEl) right.headingEl.hidden = false;
        split = fitProseToBottom(right.proseEl, { targetEl: true, sources: sourceIndex });
      }
      if (right.headingEl) right.headingEl.remove();
      snapProseBottomToWholeLine(right.proseEl);

      if (split.blockIdx > 0 || split.offsetInBlock > 0) {
        const leftBlocks = blocks.slice(0, split.blockIdx);
        if (split.offsetInBlock > 0) {
          const splitBlk = blocks[split.blockIdx];
          const prefixRaw = splitBlk.raw.slice(0, split.offsetInBlock).trimEnd();
          if (prefixRaw) {
            leftBlocks.push({
              raw: prefixRaw,
              rawFrom: splitBlk.rawFrom,
              rawTo: splitBlk.rawFrom + prefixRaw.length,
            });
          }
        }
        if (leftBlocks.length) {
          const left = buildPageEl({
            ch: openCh,
            chIdx: openIdx,
            rawText: raw,
            blocks: leftBlocks,
            caretOff: null,
            showHeading: true,
            roleClass: 'sf-page sf-page-prev',
            label: `Earlier in ${chapterTitleOf(openCh, openIdx)}`,
          });
          leftPlaceholder.replaceWith(left.pageEl);
          let leftDroppedHeading = false;
          fitProseToBottom(left.proseEl, {
            sources: sourceIndex,
            onDropHeader: () => {
              if (left.headingEl && left.headingEl.isConnected) {
                left.headingEl.hidden = true;
                leftDroppedHeading = true;
              }
            },
          });
          if (leftDroppedHeading) {
            left.pageEl.prepend(
              h('div', { class: 'sf-running', 'aria-hidden': 'true' },
                h('span', { class: 'sf-running-no' }, String(openIdx + 1)),
                h('span', { class: 'sf-running-title' }, chapterTitleOf(openCh, openIdx)))
            );
            fitProseToBottom(left.proseEl, { sources: sourceIndex });
          }
          return;
        }
      }
      // Fallback: single giant sentence that could not split cleanly -> show quiet running head on right and prev chapter on left.
      right.pageEl.prepend(
        h('div', { class: 'sf-running', 'aria-hidden': 'true' },
          h('span', { class: 'sf-running-no' }, String(openIdx + 1)),
          h('span', { class: 'sf-running-title' }, chapterTitleOf(openCh, openIdx)))
      );
      fitProseToBottom(right.proseEl, { targetEl: true, sources: sourceIndex });
    } else {
      snapProseBottomToWholeLine(right.proseEl);
    }

    let prevCh = null, prevIdx = -1;
    for (let i = openIdx - 1; i >= 0; i--) {
      if (proseOf(chs[i].n).trim()) { prevCh = chs[i]; prevIdx = i; break; }
    }

    if (prevCh) {
      const prevRaw = proseOf(prevCh.n);
      const prevParsed = proseBlocksOf(prevRaw);
      const left = buildPageEl({
        ch: prevCh,
        chIdx: prevIdx,
        rawText: prevParsed.raw,
        blocks: prevParsed.blocks,
        caretOff: null,
        showHeading: true,
        roleClass: 'sf-page sf-page-prev',
        label: `Open ${chapterTitleOf(prevCh, prevIdx)}`,
      });
      leftPlaceholder.replaceWith(left.pageEl);
      fitProseToBottom(left.proseEl, {
        sources: sourceIndex,
        onDropHeader: () => {
          if (left.headingEl && left.headingEl.isConnected) left.headingEl.hidden = true;
        },
      });
    } else {
      // Short opening chapter with no earlier chapter: calm half-title verso facing Chapter 1.
      leftPlaceholder.classList.add('is-verso');
      leftPlaceholder.replaceChildren(
        h('div', { class: 'sf-verso-mark', 'aria-hidden': 'true' }, draft.manuscript.title || UNTITLED)
      );
    }
  }

  // ---- Bottom Gait Strip (single canvas, pointer + keyboard) ----

  function sentencesForChapter(ch) {
    const n = Number(ch.n);
    if (gaitData?.has(n)) return gaitData.get(n);
    const computed = gaitOf(proseOf(n)).map(({ at, words }) => [at, words]);
    if (!gaitData) gaitData = new Map();
    gaitData.set(n, computed);
    return computed;
  }

  function syncA11yOptions() {
    const chs = chapters();
    gaitStage.setAttribute('aria-label', `Chapters of ${draft?.manuscript?.title || UNTITLED}`);
    gaitA11y.replaceChildren(...chs.map((ch, idx) => {
      const sents = sentencesForChapter(ch);
      const name = chapterTitleOf(ch, idx);
      const countText = sents.length === 0 ? 'planned' : sents.length === 1 ? '1 sentence' : `${sents.length} sentences`;
      const isHere = Number(ch.n) === Number(stoppedN);
      return h('div', {
        role: 'option',
        id: `sf-ch-${ch.n}`,
        'aria-selected': String(focusChIdx === idx || (focusChIdx < 0 && isHere)),
        'aria-label': `Chapter ${idx + 1}, ${name}, ${countText}`,
      });
    }));
    const activeIdx = focusChIdx >= 0 ? focusChIdx : chs.findIndex((c) => Number(c.n) === Number(stoppedN));
    if (activeIdx >= 0 && chs[activeIdx]) {
      gaitStage.setAttribute('aria-activedescendant', `sf-ch-${chs[activeIdx].n}`);
    }
  }

  function updateEcho(hit) {
    if (!hit || hit.chIdx < 0) {
      gaitEcho.textContent = '';
      return;
    }
    const chs = chapters();
    const ch = chs[hit.chIdx];
    if (!ch) { gaitEcho.textContent = ''; return; }
    const sents = sentencesForChapter(ch);
    const box = layoutBoxes[hit.chIdx];
    const dense = Boolean(box?.dense);
    const name = ch.title?.trim() || chapterTitleOf(ch, hit.chIdx);
    const prefix = dense ? `${hit.chIdx + 1} · ${name}` : '';

    if (!sents.length) {
      gaitEcho.textContent = prefix ? `${prefix} — Plan` : `${hit.chIdx + 1} · ${name} — Plan`;
      return;
    }
    const sIdx = Math.max(0, Math.min(sents.length - 1, hit.sentIdx >= 0 ? hit.sentIdx : 0));
    const at = sents[sIdx][0];
    const preview = sentencePreviewAt(proseOf(ch.n), at, dense ? 88 : 118, sourceIndex);
    gaitEcho.textContent = prefix && preview ? `${prefix} — ${preview}` : (preview || prefix || name);
  }

  function drawGait() {
    if (dead || !draft?.manuscript) return;
    const chs = chapters();
    const anyWords = chs.some((c) => proseOf(c.n).trim().length > 0);
    gaitSection.hidden = chs.length === 0 || (!anyWords && chs.length === 1);
    if (gaitSection.hidden) { layoutBoxes = []; return; }

    const W = Math.floor(gaitStage.clientWidth);
    const H_avail = Math.floor(gaitStage.clientHeight);
    if (W <= 0 || H_avail <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    gaitCanvas.width = Math.round((W + BESIDE) * dpr);
    gaitCanvas.height = Math.round(H_avail * dpr);
    gaitCanvas.style.width = `${W + BESIDE}px`;
    gaitCanvas.style.marginLeft = `${-BESIDE}px`;
    gaitCanvas.style.height = `${H_avail}px`;

    const g = gaitCanvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, BESIDE * dpr, 0);
    g.clearRect(-BESIDE, 0, W + BESIDE, H_avail);

    const css = getComputedStyle(root);
    const theme = document.documentElement.dataset.theme || 'mordant';
    const ink = css.getPropertyValue('--ground-ink').trim() || css.getPropertyValue('--ink').trim() || '#D4D1C6';
    const soft = css.getPropertyValue('--ground-soft').trim() || css.getPropertyValue('--ink-soft').trim() || '#9698A4';
    const rule = css.getPropertyValue('--rule').trim() || '#2E303A';
    const accent = css.getPropertyValue('--accent').trim() || '#8C9AFF';
    const fText = css.getPropertyValue('--f-text').trim() || 'serif';
    const fLabel = css.getPropertyValue('--f-label').trim() || 'monospace';

    const n = chs.length;
    const allSents = chs.map((ch) => sentencesForChapter(ch));
    const allWordCounts = [];
    for (const s of allSents) for (const [, w] of s) allWordCounts.push(w);
    allWordCounts.sort((a, b) => a - b);
    const p95 = allWordCounts.length ? allWordCounts[Math.min(allWordCounts.length - 1, Math.floor(allWordCounts.length * 0.95))] : 28;
    const refWords = Math.max(20, Math.min(64, p95));

    // Decide 1 row vs 2 rows: stay on one row as long as each column is >= 24px wide.
    const singleGap = n <= 4 ? 34 : n <= 20 ? 20 : 10;
    const singleW = (W - singleGap * (n - 1)) / n;
    const rows = singleW >= 24 ? 1 : 2;
    const perRow = rows === 1 ? n : Math.ceil(n / 2);
    const gap = rows === 2 ? Math.max(8, Math.min(14, Math.floor(W / (perRow * 5)))) : singleGap;
    const cw = rows === 1 && n <= 4
      ? Math.min(190, (W - gap * (n - 1)) / n)
      : Math.min(190, (W - gap * (perRow - 1)) / perRow);
    const dense = rows === 2 || cw < 68;
    const labelH = dense ? 24 : (cw < 100 ? 60 : 56);
    const rowGap = rows === 2 ? 12 : 0;
    const rowTotalH = (H_avail - rowGap * (rows - 1)) / rows;
    const strokeAreaH = Math.max(40, rowTotalH - labelH);
    const baseLh = rows === 2 ? 2.5 : (H_avail < 210 ? 2.8 : 3.5);
    const strokeH = (theme === 'legenda' || theme === 'tacet' || theme === 'glossa')
      ? (rows === 2 ? 1.15 : 1.35)
      : (theme === 'engine' ? (rows === 2 ? 1.6 : 1.95) : (rows === 2 ? 1.4 : 1.7));

    const activeHit = hoverHit || (document.activeElement === gaitStage && focusChIdx >= 0 ? { chIdx: focusChIdx, sentIdx: focusSentIdx } : null);
    layoutBoxes = [];

    for (let i = 0; i < n; i++) {
      const ch = chs[i];
      const sents = allSents[i];
      const row = rows === 1 ? 0 : (i < perRow ? 0 : 1);
      const colInRow = rows === 1 ? i : (row === 0 ? i : i - perRow);
      const x = colInRow * (cw + gap);
      const rowTop = row * (rowTotalH + rowGap) + 2;
      const baselineY = row * (rowTotalH + rowGap) + strokeAreaH;
      const isNow = Number(ch.n) === Number(stoppedN);
      const isFocusedCh = activeHit?.chIdx === i;

      const perBase = Math.max(6, Math.floor((baselineY - rowTop) / baseLh));
      const maxCols = Math.max(1, Math.floor((cw + 4) / 14));
      let cols = sents.length ? Math.min(maxCols, Math.max(1, Math.ceil(sents.length / perBase))) : 1;
      const per = sents.length ? Math.max(perBase, Math.ceil(sents.length / cols)) : perBase;
      const lh = sents.length > perBase * maxCols ? Math.max(1.4, (baselineY - rowTop) / per) : baseLh;
      const colGap = cols > 1 ? 5 : 0;
      const subW = Math.max(6, (cw - (cols - 1) * colGap) / cols);
      const usedRows = Math.min(per, Math.max(sents.length, 4));
      const topY = cols > 1 ? rowTop : baselineY - usedRows * lh;

      const strokeRects = [];

      if (!sents.length) {
        // Planned or empty chapter: quiet dotted outline sitting on the baseline.
        const boxH = Math.min(46, Math.max(24, strokeAreaH - 6));
        const by = baselineY - boxH;
        g.save();
        g.strokeStyle = isFocusedCh ? accent : rule;
        g.lineWidth = isFocusedCh ? 1.5 : 1;
        g.setLineDash([2, 4]);
        g.strokeRect(x + 0.5, by + 0.5, cw - 1, boxH - 1);
        g.restore();
      } else {
        for (let j = 0; j < sents.length; j++) {
          const [at, words] = sents[j];
          const frac = Math.min(1, Math.max(0.06, Math.sqrt(words / refWords)));
          const subCol = Math.floor(j / per);
          const rowInCol = j % per;
          const cx = x + subCol * (subW + colGap);
          const y = (cols > 1 ? rowTop : topY) + rowInCol * lh;
          const sw = Math.max(2, frac * subW);
          const isHitSent = isFocusedCh && activeHit.sentIdx === j;

          g.save();
          if (isHitSent) {
            g.fillStyle = accent;
            g.globalAlpha = 1;
          } else if (isNow) {
            g.fillStyle = accent;
            g.globalAlpha = isFocusedCh ? 0.92 : 0.96;
          } else {
            g.fillStyle = ink;
            g.globalAlpha = isFocusedCh ? 0.84 : 0.62;
          }

          if (theme === 'mordant' || theme === 'lucubration') {
            // Drypoint etched (Mordant) / lamplit warm pen (Lucubration): tapered rounded ends.
            const hDraw = isHitSent ? strokeH + 0.7 : strokeH;
            g.beginPath();
            g.roundRect(cx, y - (isHitSent ? 0.35 : 0), sw, hDraw, hDraw * 0.45);
            g.fill();
          } else if (theme === 'selvedge') {
            // Woven linen thread: fine weft thread with a crisp selvedge knot at the start edge.
            const hDraw = isHitSent ? strokeH + 0.6 : Math.max(1.2, strokeH - 0.2);
            g.fillRect(cx + 2, y, Math.max(1, sw - 2), hDraw);
            g.globalAlpha = Math.min(1, g.globalAlpha + 0.22);
            g.fillRect(cx, y - 0.25, 1.5, hDraw + 0.5);
          } else if (theme === 'tacet') {
            // Musical silence & sound: whisper-faint measure line across the full width, crisp sound bar on top.
            const hDraw = isHitSent ? strokeH + 0.7 : strokeH;
            const prevAlpha = g.globalAlpha;
            g.fillStyle = ink;
            g.globalAlpha = 0.09;
            g.fillRect(cx, y + hDraw * 0.35, subW, 0.75);
            g.fillStyle = isHitSent || isNow ? accent : ink;
            g.globalAlpha = prevAlpha;
            g.fillRect(cx, y - (isHitSent ? 0.35 : 0), sw, hDraw);
          } else if (theme === 'engine') {
            // Cut paper strips: crisp slightly thicker slip with a hairline underside cut shadow.
            const hDraw = isHitSent ? strokeH + 0.7 : strokeH;
            const prevAlpha = g.globalAlpha;
            g.fillRect(cx, y - (isHitSent ? 0.35 : 0), sw, hDraw);
            g.fillStyle = rule;
            g.globalAlpha = prevAlpha * 0.45;
            g.fillRect(cx + 0.5, y + hDraw, Math.max(1, sw - 0.5), 0.7);
          } else if (theme === 'glossa') {
            // Scholarly quill line: fine hairline tapering gently at the right end.
            const hDraw = isHitSent ? strokeH + 0.7 : strokeH;
            g.fillRect(cx, y - (isHitSent ? 0.35 : 0), Math.max(1.5, sw - 1.5), hDraw);
            if (sw > 4) {
              g.globalAlpha *= 0.65;
              g.fillRect(cx + sw - 1.5, y + 0.2, 1.5, Math.max(0.8, hDraw - 0.4));
            }
          } else if (theme === 'legenda' || theme === 'fairsheet') {
            // Codex pen (Legenda) / press proof hairline (Fair Sheet): crisp fine stroke with nib tick on focus.
            const hDraw = isHitSent ? strokeH + 0.8 : strokeH;
            g.fillRect(cx, y - (isHitSent ? 0.4 : 0), sw, hDraw);
            if (isHitSent) {
              g.fillRect(cx - 4, y - 1, 2, hDraw + 2);
            }
          } else {
            // Proof, Habitus, Zwischenraum: crisp pixel-sharp bar, exact match to draw-a.png.
            const hDraw = isHitSent ? strokeH + 0.8 : strokeH;
            g.fillRect(cx, y - (isHitSent ? 0.4 : 0), sw, hDraw);
            if (isHitSent) {
              g.fillRect(cx - 5, y - 1, 2.5, hDraw + 2);
            }
          }
          g.restore();

          strokeRects.push({ j, at, x: cx, y, w: subW, h: lh });
        }

        // Coloured remark marks at the left of a stroke (marks: [{ n, at, colour }]).
        for (const mk of marks) {
          if (Number(mk.n) !== Number(ch.n)) continue;
          let sj = sents.findLastIndex(([at]) => at <= mk.at);
          if (sj < 0) sj = 0;
          const sr = strokeRects[sj];
          if (!sr) continue;
          g.save();
          g.fillStyle = resolveColor(css, mk.colour);
          g.globalAlpha = 1;
          g.fillRect(x - 9, sr.y - 2.5, 5, 7);
          g.restore();
        }
      }

      // Current chapter accent tick beneath the baseline.
      if (isNow) {
        g.save();
        g.fillStyle = accent;
        g.fillRect(x, baselineY + 2, 2, 8);
        g.restore();
      }

      // Keyboard focus outline around the active chapter column when listbox has focus.
      if (document.activeElement === gaitStage && focusChIdx === i) {
        g.save();
        g.strokeStyle = accent;
        g.lineWidth = 1.5;
        g.strokeRect(x - 4.5, rowTop - 1.5, cw + 9, rowTotalH - 2);
        g.restore();
      }

      // Chapter number and (when not dense) up to two wrapped lines of chapter title.
      const numStr = String(i + 1);
      const showNum = !dense || cw >= 18 || isNow || isFocusedCh || i === 0 || i === n - 1 || (i + 1) % 5 === 0;
      const numPx = dense ? 10.5 : (cw < 95 ? 11 : 12);
      const titlePx = cw < 95 ? 12.5 : cw < 120 ? 13.5 : 15;
      const labelBaseY = baselineY + (dense ? 18 : 23);

      g.save();
      g.beginPath();
      g.rect(x - 1, baselineY, cw + Math.min(gap * 0.55, 10), labelH + 2);
      g.clip();

      let numW = 0;
      if (showNum) {
        g.font = `400 ${numPx}px ${fLabel}`;
        g.fillStyle = isNow || isFocusedCh ? accent : soft;
        g.textBaseline = 'alphabetic';
        g.fillText(numStr, x, labelBaseY);
        numW = Math.ceil(g.measureText(numStr).width);
      }

      if (!dense) {
        const title = ch.title?.trim() || '';
        if (title) {
          let drawTitlePx = titlePx;
          g.font = `400 ${drawTitlePx}px ${fText}`;
          g.fillStyle = ink;
          g.globalAlpha = isNow || isFocusedCh ? 1 : 0.88;
          g.textBaseline = 'alphabetic';
          const numPad = Math.max(cw < 95 ? 14 : 18, numW + (cw < 95 ? 5 : 8));
          const maxTitleW = i === n - 1 ? cw - numPad - 1 : cw - numPad + Math.min(gap * 0.25, 4);
          let lines = wrapTitleLines(g, title, maxTitleW, 2);
          // If a title still truncates at 2 lines (e.g. wider serif faces at 1280×800), step down slightly and allow 3 lines before ellipsizing.
          if (lines.at(-1)?.endsWith('…') && !title.endsWith('…')) {
            drawTitlePx = Math.max(10.5, titlePx - 1.5);
            g.font = `400 ${drawTitlePx}px ${fText}`;
            lines = wrapTitleLines(g, title, maxTitleW, 3);
          }
          const lineStep = lines.length >= 3 ? drawTitlePx + 2.5 : drawTitlePx + 3.5;
          lines.forEach((ln, li) => g.fillText(ln, x + numPad, labelBaseY + li * lineStep));
        }
      }
      g.restore();

      layoutBoxes.push({
        chIdx: i,
        n: Number(ch.n),
        x,
        y: rowTop,
        w: cw,
        h: rowTotalH,
        baselineY,
        dense,
        empty: sents.length === 0,
        strokes: strokeRects,
      });
    }
  }

  function hitTestGait(clientX, clientY) {
    const r = gaitCanvas.getBoundingClientRect();
    const px = clientX - r.left - BESIDE;
    const py = clientY - r.top;
    const box = layoutBoxes.find((b) => px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y && py <= b.y + b.h);
    if (!box) return null;
    if (box.empty || py > box.baselineY + 4) return { chIdx: box.chIdx, sentIdx: -1 };
    let best = null, bestDist = Infinity;
    for (const s of box.strokes) {
      const dx = px < s.x ? s.x - px : px > s.x + s.w ? px - (s.x + s.w) : 0;
      const dy = Math.abs(py - (s.y + s.h * 0.5));
      const d = dx * 2 + dy;
      if (d < bestDist) { bestDist = d; best = s; }
    }
    return { chIdx: box.chIdx, sentIdx: best ? best.j : -1 };
  }

  function activateHit(hit) {
    if (!hit || hit.chIdx < 0) return;
    const ch = chapters()[hit.chIdx];
    if (!ch) return;
    const sents = sentencesForChapter(ch);
    if (!sents.length) {
      openChapterAt(ch.n, 0, '?panel=plan');
      return;
    }
    if (hit.sentIdx >= 0 && sents[hit.sentIdx]) {
      openChapterAt(ch.n, sents[hit.sentIdx][0]);
      return;
    }
    openChapterAt(ch.n, 0);
  }

  gaitStage.addEventListener('pointermove', (e) => {
    const hit = hitTestGait(e.clientX, e.clientY);
    const same = hit?.chIdx === hoverHit?.chIdx && hit?.sentIdx === hoverHit?.sentIdx;
    if (same) return;
    hoverHit = hit;
    gaitStage.style.cursor = hit ? 'pointer' : 'default';
    drawGait();
    updateEcho(hit);
  });

  gaitStage.addEventListener('pointerleave', () => {
    if (!hoverHit) return;
    hoverHit = null;
    gaitStage.style.cursor = 'default';
    drawGait();
    updateEcho(document.activeElement === gaitStage && focusChIdx >= 0 ? { chIdx: focusChIdx, sentIdx: focusSentIdx } : null);
  });

  gaitStage.addEventListener('click', (e) => {
    const hit = hitTestGait(e.clientX, e.clientY);
    if (hit) activateHit(hit);
  });

  gaitStage.addEventListener('focus', () => {
    const chs = chapters();
    if (!chs.length) return;
    if (focusChIdx < 0 || focusChIdx >= chs.length) {
      focusChIdx = Math.max(0, chs.findIndex((c) => Number(c.n) === Number(stoppedN)));
      const sents = sentencesForChapter(chs[focusChIdx]);
      focusSentIdx = sents.length ? 0 : -1;
    }
    syncA11yOptions();
    drawGait();
    updateEcho({ chIdx: focusChIdx, sentIdx: focusSentIdx });
  });

  gaitStage.addEventListener('blur', () => {
    drawGait();
    if (!hoverHit) updateEcho(null);
  });

  gaitStage.addEventListener('keydown', (e) => {
    const chs = chapters();
    if (!chs.length) return;
    if (focusChIdx < 0) focusChIdx = Math.max(0, chs.findIndex((c) => Number(c.n) === Number(stoppedN)));

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      focusChIdx = (focusChIdx + dir + chs.length) % chs.length;
      const sents = sentencesForChapter(chs[focusChIdx]);
      focusSentIdx = sents.length ? 0 : -1;
      syncA11yOptions();
      drawGait();
      updateEcho({ chIdx: focusChIdx, sentIdx: focusSentIdx });
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const sents = sentencesForChapter(chs[focusChIdx]);
      if (!sents.length) return;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      if (focusSentIdx < 0) focusSentIdx = dir > 0 ? 0 : sents.length - 1;
      else focusSentIdx = Math.max(0, Math.min(sents.length - 1, focusSentIdx + dir));
      drawGait();
      updateEcho({ chIdx: focusChIdx, sentIdx: focusSentIdx });
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      activateHit({ chIdx: focusChIdx, sentIdx: focusSentIdx });
    }
  });

  // ---- Optional Letter Card slot ----

  async function mountOptionalLetter() {
    if (dead || !draft?.manuscript) return;
    if (letterHandle?.unmount) { try { letterHandle.unmount(); } catch {} letterHandle = null; }
    letterEl.replaceChildren();
    letterChecked = true;
    try {
      const mod = await import(LETTER_MODULE);
      if (dead || !mod?.mountLetterCard) return;
      letterAvailable = true;
      const chs = chapters();
      const openCh = chapterByN(stoppedN) || chs[0] || null;
      const res = await mod.mountLetterCard(letterEl, {
        id: msId,
        chapters: chs,
        chapter: openCh,
        onHas: () => { if (!dead && letterHandle) { renderHead(); renderStage(); } },
        onMarks: (list) => {
          if (dead) return;
          marks = Array.isArray(list) ? list : [];
          drawGait();
        },
      });
      if (dead) { res?.unmount?.(); return; }
      letterHandle = res && typeof res === 'object' ? res : null;
      if (Array.isArray(letterHandle?.marks)) {
        marks = letterHandle.marks;
        drawGait();
      }
      renderHead();
      if (letterHandle?.has) renderStage();
    } catch {
      // letter-card.js not joined yet: open book of two facing pages stands instead.
    }
  }

  function maybeLoadSources() {
    if (dead || reads.signal.aborted || !draft) return;
    const cached = getCachedSourcesIndex();
    if (cached && cached.size > 0) { sourceIndex = cached; sourcesLoaded = true; return; }
    if (sourcesLoading) return;
    const hasCite = Object.values(draft.texts || {}).some((t) => t?.text && t.text.includes('@'));
    if (!hasCite) return;
    sourcesLoading = true;
    loadSourcesIndex(ctx.api).then((idx) => {
      sourcesLoading = false;
      if (dead || reads.signal.aborted) return;
      sourceIndex = idx;
      sourcesLoaded = Boolean(idx?.size);
      if (idx?.size && draft) { renderStage(); if (hoverHit) updateEcho(hoverHit); }
    }).catch(() => { sourcesLoading = false; });
  }

  function applyGaitResponse(res) {
    if (!res || !Array.isArray(res.chapters)) return;
    const map = new Map();
    for (const c of res.chapters) {
      map.set(Number(c.n), Array.isArray(c.sentences) ? c.sentences : []);
    }
    gaitData = map;
    keepFrontCache(msId, { gaitData: map });
  }

  function renderAll() {
    if (dead || !draft?.manuscript) return;
    renderHead();
    renderStage();
    syncA11yOptions();
    drawGait();
    document.fonts?.ready?.then?.(() => {
      if (!dead && draft) { renderStage(); drawGait(); }
    });
  }

  async function loadAll() {
    let pendingSettled = true;
    let pendingPromise = null;
    if (ctx.pending) {
      pendingSettled = false;
      pendingPromise = Promise.resolve(ctx.pending()).catch(() => {}).finally(() => { pendingSettled = true; });
      await Promise.race([pendingPromise, new Promise((resolve) => setTimeout(resolve, 60))]);
    }
    if (dead || reads.signal.aborted) return;
    const encId = encodeURIComponent(msId);
    const cached = frontCache.get(msId) || null;
    const warmDraft = ctx.initialDraft || cached?.draft || null;

    if (warmDraft?.manuscript) {
      draft = warmDraft;
      if (cached?.gaitData) gaitData = cached.gaitData;
      if (cached?.projectsList) { projectsList = cached.projectsList; switcher.syncProjects(); }
      stoppedN = resolveStoppedChapter();
      renderAll();
      maybeLoadSources();
      mountOptionalLetter();

      // Reconcile fresh draft, gait, and projects quietly in the background.
      (async () => {
        await ctx.pending?.();
        if (dead || reads.signal.aborted) return;
        const [draftRes, gaitRes, projRes] = await Promise.all([
          read(`/api/manuscripts/${encId}/draft`).catch(() => null),
          read(`/api/manuscripts/${encId}/gait`).catch(() => null),
          read('/api/studio/projects').catch(() => null),
        ]);
        if (dead || reads.signal.aborted) return;
        if (draftRes) { draft = draftRes; keepFrontCache(msId, { draft: draftRes }); }
        if (gaitRes) applyGaitResponse(gaitRes);
        if (projRes?.projects) { projectsList = projRes.projects; keepFrontCache(msId, { projectsList }); switcher.syncProjects(); }
        if (!chapterByN(stoppedN)) stoppedN = resolveStoppedChapter();
        renderAll();
        maybeLoadSources();
      })();
      return;
    }

    const [draftRes, gaitRes, projRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`),
      read(`/api/manuscripts/${encId}/gait`).catch(() => null),
      read('/api/studio/projects').catch(() => null),
    ]);
    if (dead || reads.signal.aborted) return;
    draft = draftRes;
    keepFrontCache(msId, { draft: draftRes });
    if (gaitRes) applyGaitResponse(gaitRes);
    if (projRes?.projects) { projectsList = projRes.projects; keepFrontCache(msId, { projectsList }); switcher.syncProjects(); }
    stoppedN = resolveStoppedChapter();
    renderAll();
    maybeLoadSources();
    mountOptionalLetter();

    if (!pendingSettled && pendingPromise) {
      pendingPromise.then(() => { if (!dead && !reads.signal.aborted) reloadDraft(); });
    } else if (needFollow) {
      needFollow = false;
      reloadDraft();
    }
  }

  async function reloadDraft() {
    if (dead || reads.signal.aborted) return;
    const epoch = ++reloadEpoch;
    await ctx.pending?.();
    if (dead || reads.signal.aborted || epoch !== reloadEpoch) return;
    const encId = encodeURIComponent(msId);
    const [draftRes, gaitRes, projRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`).catch(() => null),
      read(`/api/manuscripts/${encId}/gait`).catch(() => null),
      read('/api/studio/projects').catch(() => null),
    ]);
    if (dead || reads.signal.aborted || epoch !== reloadEpoch || !draftRes) return;
    draft = draftRes;
    keepFrontCache(msId, { draft: draftRes });
    if (gaitRes) applyGaitResponse(gaitRes);
    if (projRes?.projects) { projectsList = projRes.projects; keepFrontCache(msId, { projectsList }); switcher.syncProjects(); }
    if (!chapterByN(stoppedN)) stoppedN = resolveStoppedChapter();
    renderAll();
    maybeLoadSources();
    if (!letterChecked) mountOptionalLetter();
  }

  // ---- Events & Keyboard ----

  const onDocClick = (e) => {
    switcher.handleDocClick(e);
    const btn = headEl.querySelector('.sf-switch');
    if (btn) btn.setAttribute('aria-expanded', String(!switcher.menuEl.hidden));
  };
  document.addEventListener('click', onDocClick);

  const onKey = (e) => {
    if (dead || !draft || ctx.over?.(e)) return;
    if (switcher.handleKey(e)) return;
    const target = e.target;
    const alt = altKey(e);
    if ((alt === 'o' || alt === 'j' || alt === 'v' || alt === 's') && !target?.closest?.('#hand, #finder, .dlg, .menu, [role="menu"], input, textarea, select, [contenteditable]')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (alt === 'j' || alt === 'v') { ctx.go(`#studio/${msId}/history?from=home`); return; }
      const which = { o: 'people', s: 'sources' }[alt];
      const chCode = nn(stoppedN || chapters()[0]?.n || 1);
      ctx.go(`#studio/${msId}/${chCode}?panel=${which}&from=home`);
      return;
    }
    if (target?.closest?.('#head, #hand, #finder, .dlg, input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing) {
      if (target?.closest?.('button, a, summary, [role="button"], [role="listbox"], [role="menuitem"], [role="option"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      // Holding Enter on the front page must open the chapter without leaking repeated Enter keys as blank lines into the editor.
      const swallow = (ev) => {
        if (ev.key === 'Enter' && ev.repeat) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        }
      };
      const release = (ev) => {
        if (!ev || ev.key === 'Enter') {
          clearTimeout(guardTimer);
          window.removeEventListener('keydown', swallow, true);
          window.removeEventListener('keyup', release, true);
          window.removeEventListener('blur', release);
        }
      };
      const guardTimer = setTimeout(() => release(null), 900);
      window.addEventListener('keydown', swallow, true);
      window.addEventListener('keyup', release, true);
      window.addEventListener('blur', release);
      openStoppedForWriting();
    }
  };
  document.addEventListener('keydown', onKey, true);

  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (!dead && draft) { renderStage(); drawGait(); } }, 60);
  };
  window.addEventListener('resize', onResize);

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!dead && draft) drawGait(); }) : null;
  ro?.observe(gaitStage);

  const ready = loadAll().catch((err) => {
    if (reads.signal.aborted) return;
    root.replaceChildren(h('p', { class: 'desk-gone' }, err?.status === 404 ? 'This work is not in the archive.' : 'The Studio could not be opened.'));
  });

  return {
    table: true,
    front: true,
    id: msId,
    ready,
    setMarks(nextMarks) { marks = Array.isArray(nextMarks) ? nextMarks : []; drawGait(); },
    snapshotDraft: () => (draft && !draft.provisional ? draft : null),
    snapshotDesk: () => null,
    again() { if (draft) renderAll(); },
    follow() {
      if (dead || reads.signal.aborted) return;
      if (!draft) { needFollow = true; return; }
      reloadDraft();
    },
    followProjects() {
      if (dead || !draft || reads.signal.aborted) return;
      read('/api/studio/projects').catch(() => null).then((r) => {
        if (dead || !r?.projects) return;
        projectsList = r.projects;
        keepFrontCache(msId, { projectsList });
        switcher.syncProjects();
      });
    },
    followNotes() {},
    focus() { root.focus({ preventScroll: true }); },
    save() { return null; },
    leave() { reads.abort(); },
    destroy() {
      reads.abort();
      dead = true;
      ro?.disconnect();
      clearTimeout(resizeTimer);
      try { letterHandle?.unmount?.(); } catch {}
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      root.remove();
      return null;
    },
  };
}
