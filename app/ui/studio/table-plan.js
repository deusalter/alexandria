// Pure helpers for the Studio Dashboard: excerpting, caret offset tracking,
// first-letter typing handoff, plan text formatting, and safe chapter-order payloads.

export function stripMarkdownInline(text) {
  return String(text || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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
    .replace(/^#+\s+.*$/gm, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ');
  return truncateOnWordBoundary(stripMarkdownInline(flat), maxChars);
}

export function openingParagraphs(text, { maxChars = 160, maxParas = 2 } = {}) {
  const body = String(text || '').replace(/^---[\s\S]*?---\s*/, '').trim();
  if (!body) return [];
  const rawParas = body.split(/\n\s*\n+/).map((p) => stripMarkdownInline(p.replace(/^#+\s+.*$/gm, ''))).filter(Boolean);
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
    const cleaned = stripMarkdownInline(m[0].replace(/^#+\s+.*$/gm, ''));
    if (cleaned) blocks.push({ text: cleaned, rawFrom, rawTo });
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

export function queueTableTyping(msId, n, ch) {
  if (pendingTyping && pendingTyping.msId === msId && pendingTyping.n === Number(n)) {
    pendingTyping.text += ch;
  } else {
    pendingTyping = { msId, n: Number(n), text: ch };
  }
}

export function clearTableTyping() {
  pendingTyping = null;
}

export const hasTableTyping = () => Boolean(pendingTyping);

export function consumeTableTyping(view, msId, currentN) {
  if (!pendingTyping || !view) return false;
  if (pendingTyping.msId !== msId || (currentN != null && Number(currentN) !== pendingTyping.n)) {
    pendingTyping = null;
    return false;
  }
  const { text } = pendingTyping;
  pendingTyping = null;
  const pos = view.state.selection.main.head;
  view.dispatch({ changes: { from: pos, to: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: 'input.type' });
  view.focus();
  return true;
}
