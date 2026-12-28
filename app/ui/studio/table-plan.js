// Plain-text Plan card serialization and manuscript sheet excerpts for Studio Table.
// Keeps existing structured plans (plan, scenes, lines, questions) readable on one plain card
// and stores edits back without losing any stored fields.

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

/** Split prose into clean paragraphs (preserving the person's own words). */
function proseParagraphs(prose) {
  return String(prose || '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((block) => stripMarkdownInline(block))
    .filter(Boolean);
}

/** Opening paragraphs for chapter sheets on the table. Stops after the first shortened paragraph. */
export function openingParagraphs(prose, { maxChars = 320, maxParas = 3 } = {}) {
  const paras = proseParagraphs(prose);
  const out = [];
  let used = 0;
  for (const p of paras) {
    const remaining = maxChars - used;
    if (remaining <= 0) break;
    const clipped = truncateOnWordBoundary(p, remaining, { allowEmpty: out.length > 0 });
    if (!clipped) break;
    out.push(clipped);
    used += clipped.length;
    if (clipped.length < p.length || out.length >= maxParas) break;
  }
  return out;
}

/**
 * Tail paragraphs for the open chapter sheet (where you stopped writing).
 * Shows the real closing paragraphs ending at the exact last line you wrote,
 * and signals `fromMiddle` when earlier paragraphs sit above the visible passage.
 */
export function tailParagraphs(prose, { maxChars = 820, maxParas = 4 } = {}) {
  const paras = proseParagraphs(prose);
  if (!paras.length) return { paragraphs: [], fromMiddle: false };

  const totalLen = paras.reduce((s, p) => s + p.length, 0);
  if (totalLen <= maxChars && paras.length <= maxParas) {
    return { paragraphs: paras, fromMiddle: false };
  }

  const picked = [];
  let used = 0;
  for (let i = paras.length - 1; i >= 0; i--) {
    const p = paras[i];
    if (picked.length && (used + p.length > maxChars || picked.length >= maxParas)) break;
    picked.unshift(p);
    used += p.length;
  }

  // If the single last paragraph alone is very long, keep its last whole sentences cleanly
  if (picked.length === 1 && picked[0].length > maxChars) {
    const sentences = picked[0].match(/[^.!?]+(?:[.!?]+["'”’]?|$)/g)?.map((s) => s.trim()).filter(Boolean) || [picked[0]];
    const kept = [];
    let len = 0;
    for (let i = sentences.length - 1; i >= 0; i--) {
      if (kept.length && len + sentences[i].length + 1 > maxChars) break;
      kept.unshift(sentences[i]);
      len += sentences[i].length + 1;
    }
    const joined = kept.join(' ');
    if (joined.length <= maxChars) {
      return { paragraphs: [joined], fromMiddle: joined.length < picked[0].length || paras.length > 1 };
    }
    const startIdx = joined.length - maxChars;
    const sp = joined.indexOf(' ', startIdx);
    const trimmed = sp > 0 && sp < joined.length - 1 ? joined.slice(sp + 1).trim() : joined.slice(startIdx).trim();
    return { paragraphs: [trimmed], fromMiddle: true };
  }

  return { paragraphs: picked, fromMiddle: picked.length < paras.length };
}

/**
 * Render a stored chapter plan (plan, scenes, lines, questions) as one plain, readable page of text
 * for the pinned Plan card. Plain notes stay plain; existing lists appear cleanly beneath.
 */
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

/**
 * Parse edited plain text from the Plan card back into `{ plan, scenes, lines, questions }`.
 * Preserves structured sections when present; free-form text saves cleanly into `plan`.
 */
export function cardTextToPlanPatch(rawText) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const planLines = [];
  const scenes = [];
  const keptLines = [];
  const questions = [];
  let section = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const head = SECTION_HEAD_RE.exec(trimmed);
    if (head) {
      const key = head[1].toLowerCase();
      section = key === 'questions' ? 'open' : key;
      continue;
    }
    if (!section) {
      planLines.push(rawLine);
      continue;
    }
    if (!trimmed) continue;
    const item = trimmed.replace(/^[-*•]\s+/, '').trim();
    if (!item) continue;
    if (section === 'scenes') scenes.push(item);
    else if (section === 'lines') keptLines.push(item);
    else if (section === 'open') questions.push(item);
  }

  return {
    plan: planLines.join('\n').trim(),
    scenes,
    lines: keptLines,
    questions,
  };
}

/** Return true if a chapter has any stored plan text or legacy list items. */
export function hasPlanCardContent(plan) {
  return Boolean(
    plan?.plan?.trim() ||
    plan?.scenes?.length ||
    plan?.lines?.length ||
    plan?.questions?.length
  );
}
