// Plain-text Plan card serialization, manuscript sheet excerpts, and first-letter typing handoff
// for Studio Table (#studio/<id>/table).
import { EditorView } from '../vendor/codemirror/view.js';
import { sectionOf } from './text.js';

/** Strip light Markdown syntax for sheet excerpts without inventing words. */
export function stripMarkdownInline(text) {
  return String(text || '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/\[\^[^\]]*\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/^>[ \t]?/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Shorten text strictly on a word boundary so a word is never cut in the middle. */
export function truncateOnWordBoundary(s, maxChars, { allowEmpty = false } = {}) {
  if (!s || maxChars <= 0) return '';
  if (s.length <= maxChars) return s;
  if (/\s/.test(s[maxChars])) return s.slice(0, maxChars).trim();
  const sp = s.lastIndexOf(' ', maxChars);
  if (sp > 0) return s.slice(0, sp).trim();
  return allowEmpty ? '' : s.split(/\s/, 1)[0];
}

export function cleanExcerpt(text, maxChars = 220) {
  return truncateOnWordBoundary(stripMarkdownInline(text), maxChars);
}

/** Split prose into paragraphs while tracking each paragraph's raw character offset in the chapter. */
function proseBlocks(prose) {
  const src = String(prose || '').replace(/\r\n?/g, '\n');
  const out = [];
  const re = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
  let m;
  while ((m = re.exec(src))) {
    const raw = m[0];
    const clean = stripMarkdownInline(raw);
    if (!clean) continue;
    out.push({ text: clean, rawFrom: m.index, rawTo: m.index + raw.length });
  }
  return out;
}

/** Opening paragraphs for chapter sheets and side-by-side comparison. Stops on a word boundary. */
export function openingParagraphs(prose, { maxChars = 320, maxParas = 3 } = {}) {
  const blocks = proseBlocks(prose);
  const out = [];
  let used = 0;
  for (const b of blocks) {
    const remaining = maxChars - used;
    if (remaining <= 0) break;
    const clipped = truncateOnWordBoundary(b.text, remaining, { allowEmpty: out.length > 0 });
    if (!clipped) break;
    out.push(clipped);
    used += clipped.length;
    if (clipped.length < b.text.length || out.length >= maxParas) break;
  }
  return out;
}

/**
 * Tail paragraphs for the open chapter sheet (where you stopped writing).
 * Returns `{ paragraphs: [{ text, rawFrom, rawTo }], fromMiddle }` ending at the exact last line written.
 */
export function tailParagraphs(prose, { maxChars = 2200, maxParas = 6 } = {}) {
  const blocks = proseBlocks(prose);
  if (!blocks.length) return { paragraphs: [], fromMiddle: false };

  const picked = [];
  let used = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (picked.length && (used + b.text.length > maxChars || picked.length >= maxParas)) break;
    picked.unshift(b);
    used += b.text.length;
  }

  if (picked.length === 1 && picked[0].text.length > maxChars) {
    const one = picked[0];
    const startIdx = Math.max(0, one.text.length - maxChars);
    const sp = one.text.indexOf(' ', startIdx);
    const cut = sp > 0 && sp < one.text.length - 1 ? sp + 1 : startIdx;
    return {
      paragraphs: [{ text: one.text.slice(cut).trim(), rawFrom: one.rawFrom + cut, rawTo: one.rawTo }],
      fromMiddle: true,
    };
  }

  return { paragraphs: picked, fromMiddle: picked.length < blocks.length };
}

/** Render a stored chapter plan as one plain, readable page of text. */
export function planToCardText(plan) {
  if (!plan) return '';
  const blocks = [];
  const body = String(plan.plan || '').trim();
  if (body) blocks.push(body);
  const addList = (heading, items) => {
    const clean = (Array.isArray(items) ? items : []).map((s) => String(s || '').trim()).filter(Boolean);
    if (!clean.length) return;
    blocks.push(`${heading}\n${clean.map((item) => `- ${item}`).join('\n')}`);
  };
  addList('Scenes', plan.scenes);
  addList('Lines', plan.lines);
  addList('Open', plan.questions);
  return blocks.join('\n\n');
}

const SECTION_HEAD_RE = /^(scenes|lines|open|questions)\s*:?\s*$/i;

/** Parse plain Plan slip text back into `{ plan, scenes, lines, questions }`. */
export function cardTextToPlanPatch(rawText) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n');
  const planLines = [], scenes = [], keptLines = [], questions = [];
  let section = null;
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    const head = SECTION_HEAD_RE.exec(trimmed);
    if (head) { section = head[1].toLowerCase() === 'questions' ? 'open' : head[1].toLowerCase(); continue; }
    if (!section) { planLines.push(rawLine); continue; }
    if (!trimmed) continue;
    const item = trimmed.replace(/^[-*•]\s+/, '').trim();
    if (!item) continue;
    if (section === 'scenes') scenes.push(item);
    else if (section === 'lines') keptLines.push(item);
    else if (section === 'open') questions.push(item);
  }
  return { plan: planLines.join('\n').trim(), scenes, lines: keptLines, questions };
}

export function hasPlanCardContent(plan) {
  return Boolean(plan?.plan?.trim() || plan?.scenes?.length || plan?.lines?.length || plan?.questions?.length);
}

// ---------- First-letter typing handoff from Table -> Writing Page ----------
// Captures the first letter typed on the Table and any rapid follow-up keys until CodeMirror mounts.
let pendingTyping = null;

function stopCapture() {
  if (!pendingTyping) return;
  clearTimeout(pendingTyping.timer);
  window.removeEventListener('keydown', pendingTyping.onKey, true);
  pendingTyping = null;
}

export function queueTableTyping(msId, n, firstKey) {
  stopCapture();
  const entry = { id: msId, n: Number(n), chars: [firstKey], timer: 0, onKey: null };
  entry.onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key === 'Backspace') {
      e.preventDefault();
      e.stopImmediatePropagation();
      entry.chars.pop();
      return;
    }
    if (e.key.length === 1) {
      e.preventDefault();
      e.stopImmediatePropagation();
      entry.chars.push(e.key);
    }
  };
  window.addEventListener('keydown', entry.onKey, true);
  entry.timer = setTimeout(stopCapture, 4000);
  pendingTyping = entry;
}

export function consumeTableTyping(view, msId) {
  if (!pendingTyping || pendingTyping.id !== msId || !view) return false;
  const { n, chars } = pendingTyping;
  stopCapture();
  if (!chars.length) return false;
  const sec = sectionOf(view.state, 'chapter', n);
  const endPos = sec ? sec.end : view.state.doc.length;
  view.dispatch({ selection: { anchor: endPos }, scrollIntoView: true });
  for (const ch of chars) {
    const { from, to } = view.state.selection.main;
    const typed = () => view.state.update({
      changes: { from, to, insert: ch },
      selection: { anchor: from + ch.length },
      userEvent: 'input.type',
      scrollIntoView: true,
    });
    if (!view.state.facet(EditorView.inputHandler).some((fn) => fn(view, from, to, ch, typed))) {
      view.dispatch(typed());
    }
  }
  view.focus();
  return true;
}
