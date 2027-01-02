// Pure helpers for the Studio Dashboard: excerpting, inline prose rendering, caret offset tracking,
// first-letter typing handoff, plan text formatting, and safe chapter-order payloads.
import { h } from '../js/dom.js';
import { pieces } from './setting.js';

const SCENE_BREAK = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|#)\s*$/;
const FOOTNOTE_DEF = /^\[\^[^\]\s]+\]:/;

function cleanBlockLines(block) {
  return String(block || '')
    .split(/\r?\n/)
    .filter((l) => !FOOTNOTE_DEF.test(l) && !SCENE_BREAK.test(l))
    .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^(?:>\s?)+/, ''))
    .join('\n')
    .trim();
}

function maskCodeSpans(text) {
  const spans = [];
  if (!text.includes('`')) return { masked: text, spans };
  let out = '', i = 0;
  while (i < text.length) {
    const open = text.indexOf('`', i);
    if (open < 0) { out += text.slice(i); break; }
    if (open > 0 && text[open - 1] === '\\') {
      out += text.slice(i, open + 1);
      i = open + 1;
      continue;
    }
    let n = 1;
    while (text[open + n] === '`') n++;
    const ticks = '`'.repeat(n);
    let pos = open + n, close = -1;
    while (pos < text.length) {
      const idx = text.indexOf(ticks, pos);
      if (idx < 0) break;
      if (text[idx - 1] !== '`' && text[idx + n] !== '`') {
        const inner = text.slice(open + n, idx);
        if (!inner.includes('\n')) close = idx;
        break;
      }
      pos = idx + 1;
    }
    if (close < 0) {
      out += text.slice(i, open + n);
      i = open + n;
      continue;
    }
    let inner = text.slice(open + n, close);
    if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) inner = inner.slice(1, -1);
    const id = spans.length;
    spans.push(inner);
    out += text.slice(i, open) + `\uE000${id}\uE001`;
    i = close + n;
  }
  return { masked: out, spans };
}

const restoreCodeSpans = (s, spans) => (spans.length ? s.replace(/\uE000(\d+)\uE001/g, (_, idx) => spans[Number(idx)] ?? '') : s);

function collectPlain(text, open) {
  const { masked, spans } = maskCodeSpans(text);
  const walkPlain = (str, isOpen) => {
    let out = '', i = 0;
    for (const p of pieces(str, 0, [], { open: isOpen })) {
      if (p.from < i) continue;
      if (p.from > i) out += str.slice(i, p.from);
      i = p.to;
      if (p.kind === 'esc') out += str.slice(p.from + 1, p.to);
      else if (p.kind === 'note' || p.kind === 'ref') continue;
      else if (p.kind === 'cite') out += p.text;
      else out += walkPlain(str.slice(p.from + p.a, p.to - p.b), false);
    }
    if (i < str.length) out += str.slice(i);
    return out;
  };
  return restoreCodeSpans(walkPlain(masked, open), spans);
}

export function stripMarkdownInline(text) {
  const s = String(text || '').replace(/\r\n?/g, '\n');
  return collectPlain(s, true)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Render chapter prose inline formatting (italic, bold, underline, mark, strike, smallcaps)
 * with all raw signs removed, optionally truncated cleanly on a word boundary.
 */
export function renderFormattedInline(text, { maxChars = Infinity, open = true } = {}) {
  const { masked: src, spans: codeSpans } = maskCodeSpans(String(text || '').replace(/\r\n?/g, '\n'));
  const state = { left: maxChars, cut: false, started: false, pendingSpace: false };
  const TIGHT_PUNCT = /^[.,;:!?\])”’»…]/;

  const appendText = (parent, raw) => {
    if (!raw || state.cut) return;
    const flat = restoreCodeSpans(raw, codeSpans).replace(/\s+/g, ' ');
    const leadSpace = flat.startsWith(' ');
    const trailSpace = flat.endsWith(' ');
    const core = flat.trim();
    if (!core) {
      if (state.started) state.pendingSpace = true;
      return;
    }
    const needSpace = state.started && (state.pendingSpace || leadSpace) && !TIGHT_PUNCT.test(core);
    state.pendingSpace = false;
    const chunk = (needSpace ? ' ' : '') + core;
    if (chunk.length <= state.left) {
      parent.append(document.createTextNode(chunk));
      state.left -= chunk.length;
      state.started = true;
      if (trailSpace) state.pendingSpace = true;
      return;
    }
    const avail = Math.max(0, state.left - (needSpace ? 1 : 0));
    if (avail > 0) {
      const cut = core.slice(0, avail);
      const sp = cut.lastIndexOf(' ');
      const head = (sp > Math.floor(avail * 0.45) ? cut.slice(0, sp) : cut).replace(/[.,;:!?—–-]+$/, '') || cut;
      if (head) {
        parent.append(document.createTextNode((needSpace ? ' ' : '') + head + '…'));
        state.started = true;
      } else if (state.started) {
        parent.append(document.createTextNode('…'));
      }
    } else if (state.started) {
      parent.append(document.createTextNode('…'));
    }
    state.left = 0;
    state.cut = true;
  };

  const walk = (parent, str, isOpen) => {
    let i = 0;
    for (const p of pieces(str, 0, [], { open: isOpen })) {
      if (state.cut) return;
      if (p.from < i) continue;
      if (p.from > i) appendText(parent, str.slice(i, p.from));
      if (state.cut) return;
      i = p.to;
      if (p.kind === 'esc') { appendText(parent, str.slice(p.from + 1, p.to)); continue; }
      if (p.kind === 'note' || p.kind === 'ref') continue;
      if (p.kind === 'cite') { appendText(parent, p.text); continue; }
      const innerStr = str.slice(p.from + p.a, p.to - p.b);
      if (p.kind === 'link') { walk(parent, innerStr, false); continue; }
      const hadSpace = state.pendingSpace, wasStarted = state.started;
      const spaceCost = wasStarted && hadSpace ? 1 : 0;
      if (spaceCost && Number.isFinite(state.left)) state.left = Math.max(0, state.left - spaceCost);
      state.pendingSpace = false;
      const innerFrag = document.createDocumentFragment();
      const prevStarted = state.started;
      state.started = false;
      walk(innerFrag, innerStr, false);
      const emitted = innerFrag.childNodes.length > 0;
      const trailAfter = state.pendingSpace;
      state.started = prevStarted || emitted;
      if (!emitted) {
        if (spaceCost && Number.isFinite(state.left)) state.left += spaceCost;
        state.pendingSpace = hadSpace || trailAfter;
        continue;
      }
      const needsLead = spaceCost && !TIGHT_PUNCT.test(innerFrag.textContent || '');
      if (needsLead) parent.append(document.createTextNode(' '));
      else if (spaceCost && Number.isFinite(state.left)) state.left += spaceCost;
      let el;
      if (p.kind === 'both') el = h('strong', null, h('em', null, innerFrag));
      else if (p.kind === 'sc') el = h('span', { class: 'sc' }, innerFrag);
      else {
        const tag = { em: 'em', strong: 'strong', u: 'u', mark: 'mark', strike: 's' }[p.kind];
        el = tag ? h(tag, null, innerFrag) : innerFrag;
      }
      parent.append(el);
      state.pendingSpace = trailAfter;
    }
    if (!state.cut && i < str.length) appendText(parent, str.slice(i));
  };

  const frag = document.createDocumentFragment();
  walk(frag, src, open);
  return frag;
}

export function truncateOnWordBoundary(s, maxChars) {
  const clean = String(s || '').trim();
  if (!clean || clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const sp = cut.lastIndexOf(' ');
  const head = (sp > Math.floor(maxChars * 0.45) ? cut.slice(0, sp) : cut).replace(/[.,;:!?—–-]+$/, '');
  return head ? `${head}…` : `${cut}…`;
}

export function cleanExcerpt(text, maxChars = 160) {
  const flat = String(text || '')
    .replace(/^---[\s\S]*?---\s*/, '')
    .split(/\r?\n/)
    .filter((l) => !FOOTNOTE_DEF.test(l) && !SCENE_BREAK.test(l))
    .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^(?:>\s?)+/, '').trim())
    .filter(Boolean)
    .join(' ');
  return truncateOnWordBoundary(stripMarkdownInline(flat), maxChars);
}

export function openingProseRaw(text, { maxParas = 2 } = {}) {
  const body = String(text || '').replace(/^---[\s\S]*?---\s*/, '').trim();
  if (!body) return '';
  const paras = body.split(/\n\s*\n+/).map(cleanBlockLines).filter((p) => stripMarkdownInline(p));
  return paras.slice(0, maxParas).join(' ');
}

export function openingParagraphs(text, { maxChars = 160, maxParas = 2 } = {}) {
  const body = String(text || '').replace(/^---[\s\S]*?---\s*/, '').trim();
  if (!body) return [];
  const rawParas = body.split(/\n\s*\n+/).map((p) => stripMarkdownInline(cleanBlockLines(p))).filter(Boolean);
  const out = [];
  let used = 0;
  for (const p of rawParas) {
    if (out.length >= maxParas) break;
    const rem = maxChars - used;
    if (rem <= 24) break;
    if (p.length <= rem) { out.push(p); used += p.length + 1; }
    else { out.push(truncateOnWordBoundary(p, rem)); break; }
  }
  return out;
}

/**
 * Closing paragraphs of a chapter with exact raw character offsets so a click
 * anywhere on the open sheet places the caret at that spot in the manuscript.
 */
export function tailParagraphs(text, { maxChars = 2600, maxParas = 7 } = {}) {
  const raw = String(text || '');
  const fmMatch = /^---[\s\S]*?---\s*/.exec(raw);
  const startOffset = fmMatch ? fmMatch[0].length : 0;
  const blocks = [];
  const re = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
  re.lastIndex = startOffset;
  let m;
  while ((m = re.exec(raw))) {
    const rawFrom = m.index;
    const rawTo = m.index + m[0].length;
    const blockRaw = cleanBlockLines(m[0]);
    const cleaned = blockRaw ? stripMarkdownInline(blockRaw) : '';
    if (cleaned) blocks.push({ text: cleaned, raw: blockRaw, rawFrom, rawTo });
  }
  if (!blocks.length) return { paragraphs: [], trimmedTop: false };
  const picked = [];
  let total = 0;
  for (let i = blocks.length - 1; i >= 0 && picked.length < maxParas; i--) {
    const blk = blocks[i];
    if (picked.length > 0 && total + blk.text.length > maxChars) break;
    picked.unshift(blk);
    total += blk.text.length + 1;
  }
  return { paragraphs: picked, trimmedTop: picked.length < blocks.length };
}

export function planToCardText(plan) {
  if (!plan) return '';
  const parts = [];
  const status = String(plan.status || '').trim();
  if (status && status !== 'empty') parts.push(`Stage: ${status}`);
  const summary = String(plan.plan || plan.summary || '').trim();
  if (summary) parts.push(summary);
  for (const s of plan.scenes || []) { if (String(s || '').trim()) parts.push(String(s).trim()); }
  for (const t of plan.lines || plan.threads || []) { if (String(t || '').trim()) parts.push(String(t).trim()); }
  for (const q of plan.questions || []) { if (String(q || '').trim()) parts.push(String(q).trim()); }
  return parts.join('\n\n');
}

export function hasPlanCardContent(plan) {
  if (!plan) return false;
  return Boolean(
    String(plan.plan || plan.summary || '').trim() ||
    (plan.scenes || []).some((s) => String(s || '').trim()) ||
    (plan.lines || plan.threads || []).some((t) => String(t || '').trim()) ||
    (plan.questions || []).some((q) => String(q || '').trim())
  );
}

/**
 * Convert edited plain slip text back into a plan patch without losing stage or questions:
 * - "Stage: <value>" line preserves or updates `status`.
 * - Lines ending with "?", prefixed with "Question:", or matching an existing question in `currentPlan.questions`
 *   stay in `questions` (so Open keeps showing non-"?" questions too).
 * - Superseded `scenes`/`lines` arrays are cleared once folded into edited prose so reload never duplicates them.
 */
export function cardTextToPlanPatch(currentPlan, editedText) {
  const prevQ = new Set((currentPlan?.questions || []).map((q) => String(q || '').trim()).filter(Boolean));
  const blocks = String(editedText || '').replace(/\r\n?/g, '\n').split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
  const prose = [], questions = [];
  let status;
  for (const blk of blocks) {
    const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    const nonQ = [];
    for (const l of lines) {
      const sm = /^stage\s*:\s*(.+)$/i.exec(l);
      if (sm && status === undefined) { status = sm[1].trim().toLowerCase(); continue; }
      const qm = /^question\s*:\s*(.+)$/i.exec(l);
      if (qm) { questions.push(qm[1].trim()); continue; }
      if ((l.endsWith('?') && l.length > 1) || prevQ.has(l)) questions.push(l);
      else nonQ.push(l);
    }
    if (nonQ.length) prose.push(nonQ.join('\n'));
  }
  const patch = { plan: prose.join('\n\n'), questions };
  if (status !== undefined) patch.status = status;
  if ((currentPlan?.scenes || []).length) patch.scenes = [];
  if ((currentPlan?.lines || []).length) patch.lines = [];
  return patch;
}

/** Build the chapter/part order array expected by PUT /api/manuscripts/:id/draft. */
export function buildOrderPayload(parts, chapters) {
  const partList = Array.isArray(parts) ? parts : [];
  const chs = Array.isArray(chapters) ? chapters : [];
  const out = [];
  let activePart = null;
  const partByN = new Map(partList.map((p) => [Number(p.n), p]));
  const emitted = new Set();
  for (const ch of chs) {
    const pn = ch.part != null && partByN.has(Number(ch.part)) ? Number(ch.part) : null;
    if (pn !== null && pn !== activePart) {
      const p = partByN.get(pn);
      out.push({ part: pn, title: p.title || '' });
      emitted.add(pn);
      activePart = pn;
    }
    out.push({ n: Number(ch.n), title: ch.title || '' });
  }
  for (const p of partList) {
    if (!emitted.has(Number(p.n))) out.push({ part: Number(p.n), title: p.title || '' });
  }
  return out;
}

/** Reconcile a recorded previous order with the live draft so Step back never deletes chapters added later or overwrites newer titles. */
export function reconcileOrderForUndo(prevOrder, liveParts, liveChapters) {
  const liveByN = new Map((liveChapters || []).map((c) => [Number(c.n), c]));
  const restored = [];
  const seen = new Set();
  let curPart = null;
  for (const item of prevOrder || []) {
    if (item && item.part !== undefined && item.n === undefined) curPart = Number(item.part);
    else if (item && item.n !== undefined) {
      const n = Number(item.n), live = liveByN.get(n);
      if (!live || seen.has(n)) continue;
      seen.add(n);
      restored.push({ ...live, title: live.title, part: curPart });
    }
  }
  for (const live of liveChapters || []) {
    const n = Number(live.n);
    if (!seen.has(n)) { seen.add(n); restored.push({ ...live }); }
  }
  return buildOrderPayload(liveParts, restored);
}

let pendingTyping = null;
let typingTimer = 0;
let capturingTyping = false;

function onPendingKey(e) {
  if (!pendingTyping) { stopTypingCapture(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const t = e.target;
  if (t?.closest?.('#head, #hand, #finder, .dlg, input, textarea, select, [contenteditable]')) return;
  if (e.key === 'Backspace') {
    e.preventDefault();
    e.stopImmediatePropagation();
    pendingTyping.text = pendingTyping.text.slice(0, -1);
    return;
  }
  if (e.key.length === 1) {
    e.preventDefault();
    e.stopImmediatePropagation();
    pendingTyping.text += e.key;
  }
}

function stopTypingCapture() {
  clearTimeout(typingTimer);
  typingTimer = 0;
  if (capturingTyping && typeof document !== 'undefined') {
    document.removeEventListener('keydown', onPendingKey, true);
    capturingTyping = false;
  }
}

export function queueTableTyping(msId, n, ch) {
  if (pendingTyping && pendingTyping.msId === msId && pendingTyping.n === Number(n)) {
    pendingTyping.text += ch;
  } else {
    pendingTyping = { msId, n: Number(n), text: ch };
  }
  if (!capturingTyping && typeof document !== 'undefined') {
    document.addEventListener('keydown', onPendingKey, true);
    capturingTyping = true;
  }
  clearTimeout(typingTimer);
  typingTimer = setTimeout(clearTableTyping, 6000);
}

export function clearTableTyping() {
  pendingTyping = null;
  stopTypingCapture();
}

export const hasTableTyping = () => Boolean(pendingTyping);

export function consumeTableTyping(view, msId, currentN) {
  if (!pendingTyping || !view) return false;
  const held = pendingTyping;
  clearTableTyping();
  if (held.msId !== msId || (currentN != null && Number(currentN) !== held.n)) return false;
  if (!held.text) { view.focus(); return true; }
  const pos = view.state.selection.main.head;
  view.dispatch({ changes: { from: pos, to: pos, insert: held.text }, selection: { anchor: pos + held.text.length }, userEvent: 'input.type' });
  view.focus();
  return true;
}
