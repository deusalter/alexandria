import path from 'node:path';
import { parseDocument } from 'htmlparser2';
import {
  httpError,
  collapseProseWhitespace,
  unwrapEast,
  detectDirection,
  normalizeRanges,
  normalizeReadings,
  stripSoftHyphens,
  countTextWords,
} from './common.mjs';
import { IMPORT_LIMITS, assertSafeDomDepth } from '../import-guard.mjs';
import { partsInOrder } from './columns.mjs';

export const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'head',
  'template',
  'audio',
  'video',
  'canvas',
  'form',
  'input',
  'button',
  'select',
  'textarea',
]);

export const BLOCK_DESCENDANT_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'aside',
  'header',
  'footer',
  'nav',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'figure',
  'hr',
]);

export const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const DROPCAP_CLASS_RE = /^(dropcap|drop-cap|drop_cap|initial|first-letter|firstletter|lettrine|bigcap|cap|dropinitial|drop-letter|letra|illus-cap)$/;

const NO_ALT_RE = /^(?:(?:alternat(?:iv)?e? )?(?:text|description) (?:is )?(?:not|un)[ -]?available|no (?:alt(?:ernative)?|description)\b.*|math(?:ml)?|equation|formula|image)\.?$/i;   // what a program writes when nobody said what a formula is

// ---------- Safe DOM Helpers ----------

export function isElement(node) {
  return node && (node.type === 'tag' || node.type === 'script' || node.type === 'style');
}

export function tagName(node) {
  if (!isElement(node)) return '';
  const raw = String(node.name || '').toLowerCase();
  const colon = raw.indexOf(':');
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

export function getAttr(node, name) {
  if (!node || !node.attribs) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(node.attribs)) {
    if (k.toLowerCase() === target) return String(v || '');
  }
  return '';
}

export function getClasses(node) {
  const cls = getAttr(node, 'class');
  return cls ? cls.toLowerCase().split(/\s+/).filter(Boolean) : [];
}

export function getEpubType(node) {
  return getAttr(node, 'epub:type').toLowerCase().split(/\s+/).filter(Boolean);
}

export function getLang(node) {
  return (getAttr(node, 'xml:lang') || getAttr(node, 'lang') || '').trim();
}

export function findFirstTag(node, targetTag) {
  if (!node) return null;
  if (isElement(node) && tagName(node) === targetTag) return node;
  if (node.children) {
    for (const ch of node.children) {
      const found = findFirstTag(ch, targetTag);
      if (found) return found;
    }
  }
  return null;
}

export function countElements(node, pred) {
  let c = 0;
  if (!node) return 0;
  if (isElement(node)) {
    if (FORBIDDEN_TAGS.has(tagName(node))) return 0;
    if (pred(node)) c++;
  }
  if (node.children) {
    for (const ch of node.children) c += countElements(ch, pred);
  }
  return c;
}

export function hasBlockDescendant(node, skipSet) {
  if (!node || !node.children) return false;
  for (const ch of node.children) {
    if (!isElement(ch)) continue;
    if (FORBIDDEN_TAGS.has(tagName(ch)) || (skipSet && skipSet.has(ch))) continue;
    const t = tagName(ch);
    if (BLOCK_DESCENDANT_TAGS.has(t)) return true;
    if (hasBlockDescendant(ch, skipSet)) return true;
  }
  return false;
}

export function collectAnchorIds(node, out = new Set()) {
  if (!node) return out;
  if (isElement(node)) {
    if (FORBIDDEN_TAGS.has(tagName(node))) return out;
    const id = getAttr(node, 'id').trim();
    if (id) out.add(id);
    if (tagName(node) === 'a') {
      const name = getAttr(node, 'name').trim();
      if (name) out.add(name);
    }
  }
  if (node.children) {
    for (const ch of node.children) collectAnchorIds(ch, out);
  }
  return out;
}

export function extractPlainTextSimple(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (!isElement(node)) return '';
  const tag = tagName(node);
  if (FORBIDDEN_TAGS.has(tag) || tag === 'svg' || tag === 'rt' || tag === 'rp' || tag === 'annotation' || tag === 'annotation-xml') {
    return '';
  }
  if (tag === 'math') {
    const alt = getAttr(node, 'alttext').trim();
    if (alt) return alt;
  }
  return (node.children || []).map(extractPlainTextSimple).join('');
}

// ---------- Safe CSS Typography Hint Parser ----------

export function createEmptyCssHints() {
  return {
    smallCapsClasses: new Set(),
    italicClasses: new Set(),
    boldClasses: new Set(),
    dropcapClasses: new Set(),
    rtlClasses: new Set(),
    indentClasses: new Map(),
  };
}

export function parseCssHints(cssText, target = createEmptyCssHints()) {
  if (!cssText || typeof cssText !== 'string') return target;
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
  let m;
  while ((m = ruleRe.exec(clean)) !== null) {
    const selectorList = m[1];
    const body = m[2].toLowerCase();

    const isSmallCaps = /font-variant(?:-caps)?\s*:\s*(?:all-)?small-caps/.test(body);
    const isItalic = /font-style\s*:\s*(?:italic|oblique)/.test(body);
    const isBold = /font-weight\s*:\s*(?:bold|bolder|[6-9]00)\b/.test(body);
    const isRtl = /direction\s*:\s*rtl\b/.test(body);
    const hasFloatLeft = /float\s*:\s*left\b/.test(body);
    const fontSizeMatch = body.match(/font-size\s*:\s*([\d.]+)(em|rem|%|px)/);
    const isLargeFont = Boolean(
      fontSizeMatch && (
        ((fontSizeMatch[2] === 'em' || fontSizeMatch[2] === 'rem') && parseFloat(fontSizeMatch[1]) >= 1.8) ||
        (fontSizeMatch[2] === '%' && parseFloat(fontSizeMatch[1]) >= 180) ||
        (fontSizeMatch[2] === 'px' && parseFloat(fontSizeMatch[1]) >= 28)
      )
    );
    const isDropcap = hasFloatLeft && isLargeFont;

    let indentLevel = null;
    const padMatch = body.match(/(?:padding-left|margin-left)\s*:\s*([\d.]+)(em|rem|px|%)/);
    if (padMatch) {
      const val = parseFloat(padMatch[1]);
      const unit = padMatch[2];
      let emVal = 0;
      if (unit === 'em' || unit === 'rem') emVal = val;
      else if (unit === 'px') emVal = val / 16;
      else if (unit === '%') emVal = val / 5;
      if (emVal >= 1.5) {
        indentLevel = Math.min(8, Math.max(1, Math.round(emVal / 2)));
      }
    }

    if (!isSmallCaps && !isItalic && !isBold && !isDropcap && !isRtl && indentLevel === null) {
      continue;
    }

    const selectors = selectorList.split(',');
    for (const sel of selectors) {
      const trimmed = sel.trim();
      if (trimmed.includes('::first-letter') || trimmed.includes(':first-letter')) continue;
      const clsMatches = trimmed.match(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g);
      if (!clsMatches || clsMatches.length !== 1) continue;
      const cls = clsMatches[0].slice(1).toLowerCase();
      if (isSmallCaps) target.smallCapsClasses.add(cls);
      if (isItalic) target.italicClasses.add(cls);
      if (isBold) target.boldClasses.add(cls);
      if (isDropcap) target.dropcapClasses.add(cls);
      if (isRtl) target.rtlClasses.add(cls);
      if (indentLevel !== null && !target.indentClasses.has(cls)) {
        target.indentClasses.set(cls, indentLevel);
      }
    }
  }
  return target;
}

export function collectInlineStyles(doc, baseHints = createEmptyCssHints()) {
  const hints = {
    smallCapsClasses: new Set(baseHints.smallCapsClasses),
    italicClasses: new Set(baseHints.italicClasses),
    boldClasses: new Set(baseHints.boldClasses),
    dropcapClasses: new Set(baseHints.dropcapClasses),
    rtlClasses: new Set(baseHints.rtlClasses),
    indentClasses: new Map(baseHints.indentClasses),
  };
  function walk(n) {
    if (!n) return;
    if (isElement(n) && tagName(n) === 'style') {
      const css = (n.children || []).map((c) => (c.type === 'text' ? c.data : '')).join('');
      parseCssHints(css, hints);
      return;
    }
    if (n.children) {
      for (const ch of n.children) walk(ch);
    }
  }
  walk(doc);
  return hints;
}

// ---------- Semantic Node Classifiers ----------

export function isPgBoilerplateNode(node) {
  if (!isElement(node)) return false;
  const id = getAttr(node, 'id').toLowerCase();
  const classes = getClasses(node);
  if (
    id === 'pg-header' ||
    id === 'pg-footer' ||
    id === 'pg-machine-header' ||
    id === 'pg-start-separator' ||
    id === 'pg-end-separator' ||
    id === 'pg-boilerplate'
  ) {
    return true;
  }
  if (
    classes.includes('pg-boilerplate') ||
    classes.includes('pgheader') ||
    classes.includes('pgfooter') ||
    classes.includes('x-ebookmaker-cover') ||
    classes.includes('x-ebookmaker-drop')
  ) {
    return true;
  }
  return false;
}

export function isPgLicenseText(text) {
  const t = String(text || '').toLowerCase();
  return (
    t.includes('project gutenberg license') ||
    t.includes('project gutenberg™ license') ||
    t.includes('start of the project gutenberg ebook') ||
    t.includes('end of the project gutenberg ebook') ||
    t.includes('project gutenberg literary archive foundation') ||
    t.includes('donations to the project gutenberg') ||
    t.includes('this ebook is for the use of anyone anywhere')
  );
}

export function isFootnoteContainerNode(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  const id = getAttr(node, 'id').toLowerCase();
  const classes = getClasses(node);
  const epubTypes = getEpubType(node);
  const role = getAttr(node, 'role').toLowerCase();

  if (epubTypes.includes('footnote') || epubTypes.includes('endnote') || epubTypes.includes('rearnote')) {
    return true;
  }
  if (role === 'doc-footnote' || role === 'doc-endnote') {
    return true;
  }
  if (classes.includes('footnote') || classes.includes('endnote') || classes.includes('fn')) {
    return true;
  }
  if (
    (tag === 'div' || tag === 'aside' || tag === 'p' || tag === 'li') &&
    (/^(fn|footnote|endnote|note)[-_]?\d+/i.test(id) || /^footnote_/i.test(id))
  ) {
    if (tag === 'aside' || tag === 'p' || tag === 'li' || /^fn|^footnote|^endnote/i.test(id)) {
      return true;
    }
  }
  return false;
}

// Takes a printed mark out of its line, with the space before it. Where the next word begins right after the mark
// ("as [66]Tully", "as[66]Tully") one space stays, or two words would become one. Scripts written without spaces keep none.
const WORD_WITH_SPACES_RE = /(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}])[\p{L}\p{N}]/u;
/** Takes printed marks out of a text: what is said of its words, and where the other marks stand, moves with them. */
export function withoutMarks(it, marks, all = marks) {
  const moved = (ranges, from, n) => { for (const r of ranges || []) { if (r[1] <= from) continue; if (r[0] >= from + n) { r[0] -= n; r[1] -= n; } else { const gone = Math.min(r[1], from + n) - Math.max(r[0], from); r[0] = Math.min(r[0], from); r[1] = Math.max(r[0], r[1] - gone); } } };
  for (const rem of [...marks].sort((a, b) => b.markerStart - a.markerStart)) {
    const { text, delStart, delLen } = cutMarker(it.text, rem); it.text = text;
    for (const k of ['em', 'strong', 'sc', 'ruby', '_code', ...decorations]) moved(it[k], delStart, delLen);
    for (const other of all) {
      if (other === rem) other.markerEnd = delStart;
      else if (other.markerStart >= delStart + delLen) { other.markerStart -= delLen; other.markerEnd -= delLen; }
      else if (other.markerStart > delStart) { other.markerStart = delStart; other.markerEnd = Math.max(delStart, other.markerEnd - delLen); }
    }
  }
}
export function cutMarker(text, { markerStart, markerEnd }) {
  // What began with its mark begins with its first word.
  if (!markerStart || text[markerStart - 1] === '\n') while (/[^\S\n]/.test(text[markerEnd] || '')) markerEnd++;
  const spaced = /\s/.test(text[markerStart] || '');
  const joins = spaced
    ? /[^\s.,;:!?)\]”’»…]/u.test(text[markerEnd] || '')
    : WORD_WITH_SPACES_RE.test(text[markerStart - 1] || '') && WORD_WITH_SPACES_RE.test(text[markerEnd] || '');
  const delStart = markerStart + (joins ? 1 : 0);
  const delLen = Math.max(0, markerEnd - delStart);
  const before = joins && !spaced ? text.slice(0, markerStart) + ' ' : text.slice(0, delStart);
  return { text: before + text.slice(markerEnd), delStart, delLen };
}

// ---------- Notes that no name gives away ----------

// Older books write their notes as plain paragraphs. What tells them from the text is that they are called: somewhere
// before them a short mark, "66" or "[66]", is a link to them, and they begin with that same mark. All such links of the
// files given to it, in reading order: `file#fragment` -> [{ mark, id, file, at, inText }]. `id` is where the call itself
// can be found again, `file` and `at` where it stands, `inText` that words stand before it in its line, `raised` that it is
// written as a note is called, above the line, in brackets or by its name: "from A to B" can lead to a list of letters.
const CALL_RE = /<a\b([^>]*)>((?:(?!<\/?a\b)[\s\S]){0,160}?)<\/a\s*>/gi;
const MARK_RE = /^[[(]?\s*(\d{1,5}[a-z]?|[*†‡§]{1,5}|[a-z])\s*[\])]?$/i;
const LINE_START_RE = /^[\s\S]*<\/?(?:p|div|li|ul|ol|dl|dt|dd|h[1-6]|br|hr|table|tr|td|th|blockquote|pre|section|aside|body)\b[^>]*>/i;
export function collectNoteCalls(html, sourcePath = '', out = new Map()) {
  const attr = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs); return m ? (m[1] ?? m[2]).trim() : ''; };
  const src = String(html || '').replace(/<!--[\s\S]*?-->/g, (said) => ' '.repeat(said.length));   // what stands in a remark calls nothing
  out.files ??= new Map();
  if (!out.files.has(sourcePath.toLowerCase())) out.files.set(sourcePath.toLowerCase(), out.files.size);
  const file = out.files.get(sourcePath.toLowerCase());
  for (const m of src.matchAll(CALL_RE)) {
    const said = m[2].includes('&') ? extractPlainTextSimple({ type: 'tag', name: 'a', children: parseDocument(m[2], { decodeEntities: true }).children }) : m[2].replace(/<[^>]*>/g, '');
    const mark = MARK_RE.exec(said.trim())?.[1];
    const to = mark && resolveHrefTarget(sourcePath, attr(m[1], 'href'));
    if (!to) continue;
    const key = `${to.targetPath.toLowerCase()}#${to.frag}`;
    if (!out.has(key)) out.set(key, []);
    const line = src.slice(Math.max(0, m.index - 400), m.index).replace(/^[^<>]*>/, '').replace(LINE_START_RE, '').replace(/<[^>]*>/g, '');
    out.get(key).push({ mark, id: attr(m[1], 'id') || attr(m[1], 'name'), file, at: m.index, inText: /\p{L}/u.test(line), raised: /<sup\b/i.test(m[2]) || /<sup\b[^>]*>\s*$/i.test(src.slice(Math.max(0, m.index - 80), m.index)) || /^[[(*†‡§]/.test(said.trim()) || NOTE_NAME_RE.test([attr(m[1], 'class'), attr(m[1], 'epub:type'), attr(m[1], 'role')].join(' ')) });
  }
  return out;
}

const NOTE_NAME_RE = /(?:fn|foot|note|rear)/i;
const FIRST_MARK_RE = /^[[(]?\s*(?:(?:foot)?note\s+)?(\d{1,5}[a-z]?|[*†‡§]{1,5}|[a-z])(?![\p{L}\p{N}]|[.,:/–-]\d)\s*[\])]?\s*[.:)]?\s*(\(\s*(?:return)?\s*\)|\breturn\b)?\s*/iu;
// The mark a note begins with, all of it that is not the note: "66 (return) ", "[66] ", "66. ".
function markAtStart(node, text, mark) {
  const m = FIRST_MARK_RE.exec(text);
  if (!m || m[1].toLowerCase() !== mark.toLowerCase()) return null;
  // "a" can be a mark, and the first word of the note: it is a mark when a sign follows it or it stands by itself in the page.
  if (/^[a-z]$/i.test(m[1]) && (m[1] !== mark || !(m[2] || /[\]).:]\s*$/.test(m[0]) || firstPiece(node).replace(/[[\]()\s]/g, '') === mark))) return null;
  return { length: m[0].length, returns: Boolean(m[2]) };
}
const firstPiece = (node) => { if (node.type === 'text') return node.data.trim(); for (const ch of node.children || []) { const t = firstPiece(ch); if (t) return t; } return ''; };

const textBlocks = (node) => (node.children || []).filter((ch) => BLOCK_DESCENDANT_TAGS.has(tagName(ch)) && extractPlainTextSimple(ch).trim());

// The ids that stand before the first word of an element, and that of a link which is itself that first word; those
// inside one of the blocks `apart` are not its own.
function leadingIds(node, apart, out = []) {
  const id = getAttr(node, 'id').trim();
  if (id) out.push(id);
  if (tagName(node) === 'a' && getAttr(node, 'name').trim()) out.push(getAttr(node, 'name').trim());
  for (const ch of node.children || []) {
    if (apart.includes(ch)) return null;
    if (ch.type === 'text') { if (ch.data?.trim()) return null; continue; }
    if (isElement(ch) && !FORBIDDEN_TAGS.has(tagName(ch)) && !leadingIds(ch, apart, out)) return null;
  }
  return out;
}

// The ids after the last word: Gutenberg sometimes ends one paragraph with the anchor of the next.
function trailingIds(node) {
  const out = [];
  const back = (n) => {
    for (const ch of [...(n.children || [])].reverse()) {
      if (ch.type === 'text') { if (ch.data?.trim()) return false; continue; }
      if (!isElement(ch)) continue;
      if (extractPlainTextSimple(ch).trim()) return back(ch) && false;
      out.push(...collectAnchorIds(ch));
    }
    return true;
  };
  back(node);
  return out;
}

// Many of these notes stand in brackets: "66 (return) [ … ]". How many are still open at the end of a text (fewer than
// none: more are closed than opened), and where the one that opens at `from` is closed.
const openBrackets = (text) => (text.match(/\[/g) || []).length - (text.match(/\]/g) || []).length;
function bracketEnd(text, from = 0) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']' && --depth <= 0) return i;
  }
  return -1;
}
const NOTE_FRONT_RE = /^\s*\S{1,8}\s*\(\s*return\s*\)\s*(?=\[)/i;

// The mark a paragraph is called by, when it is a note.
function calledNoteMark(node, before, calls, sourcePath) {
  if (!calls?.size || !/^(?:p|div|li|aside|dd)$/.test(tagName(node))) return '';
  const file = sourcePath.toLowerCase(), nth = calls.files.get(file);
  // A note comes after the words that call it. The link at its beginning leads back to them: it calls nothing, also
  // when they are the first words of their paragraph.
  const here = (id) => (calls.get(`${file}#${id}`) || []).filter((c) => (c.file === nth ? c.at < node.startIndex : c.file < nth));
  // What holds several paragraphs is a note by a name of its own, or when its mark stands before them all or one bracket
  // holds them all: else each of them is looked at by itself.
  let inner = node, blocks = textBlocks(node);
  while (blocks.length === 1) { inner = blocks[0]; blocks = textBlocks(inner); }
  const several = blocks.length > 1, own = [];
  leadingIds(node, several ? blocks : [], own);
  const ids = [...new Set([...(several ? [] : before), ...own])].filter((id) => here(id).length);
  if (!ids.length) return '';
  const text = collapseProseWhitespace(extractPlainTextSimple(node));
  let mark = '';
  for (const id of ids) {
    for (const call of here(id)) {
      const said = markAtStart(node, text, call.mark);
      if (!said || !text.slice(said.length).trim()) continue;
      // A numbered paragraph can be pointed to by its number too: a note is called one, or leads back to its call.
      if (NOTE_NAME_RE.test(id) || (call.id && call.inText && leadsBack(node, call.id))) mark = call.mark;
    }
  }
  if (!mark || countElements(node, (el) => HEADING_TAGS.has(tagName(el)))) return '';
  // What holds several notes is not one, nor what goes on after the bracket of its note.
  const next = trailingIds(node), front = several && NOTE_FRONT_RE.exec(text);
  if ([...collectAnchorIds(node)].some((id) => !ids.includes(id) && !next.includes(id) && here(id).length)) return '';
  if (!several) return mark;
  const end = front ? bracketEnd(text, front[0].length) : -1;
  return end === text.length - 1 || (end < 0 && (ids.includes(getAttr(node, 'id').trim()) || wordBefore(node, blocks[0]))) ? mark : '';
}
// Whether a word stands in an element before this one in it (null: it is not in it, and there is none).
function wordBefore(node, stop) {
  for (const ch of node.children || []) {
    const found = ch === stop ? false : ch.type === 'text' ? ch.data.trim() !== '' || null : wordBefore(ch, stop);
    if (found !== null) return found;
  }
  return null;
}
const leadsBack = (node, id) => countElements(node, (el) => tagName(el) === 'a' && getAttr(el, 'href').endsWith('#' + id)) > 0;

/** A title as it is compared: "Notes to Book One" and "NOTES TO BOOK ONE" are the same. */
export const sameTitle = (text) => collapseProseWhitespace(String(text || '')).toLowerCase();

export function isFootnotesWrapperNode(node) {
  if (!isElement(node)) return false;
  const classes = getClasses(node);
  const epubTypes = getEpubType(node);
  const role = getAttr(node, 'role').toLowerCase();
  const id = getAttr(node, 'id').toLowerCase();
  return (
    classes.includes('footnotes') ||
    classes.includes('endnotes') ||
    epubTypes.includes('footnotes') ||
    epubTypes.includes('endnotes') ||
    epubTypes.includes('rearnotes') ||
    role === 'doc-endnotes' ||
    id === 'footnotes' ||
    id === 'endnotes'
  );
}

export function isVerseElement(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  if (tag === 'pre') return true;
  const classes = getClasses(node);
  const epubTypes = getEpubType(node);
  if (epubTypes.some((t) => /poem|verse|song/.test(t))) return true;
  const joined = classes.join(' ');
  if (/\b(poetry|poem|verse|stanza|lg|linegroup|canto-stanza|poetic)\b/.test(joined)) {
    return true;
  }
  if (classes.includes('pgmonospaced') && countElements(node, (el) => tagName(el) === 'br') >= 2) {
    return true;
  }
  return false;
}

export function isStanzaContainer(node) {
  if (!isElement(node)) return false;
  const classes = getClasses(node);
  return classes.some((c) => /^(stanza|lg|linegroup|verse-stanza)$/.test(c));
}

// One line of a poem in a paragraph of its own, as the books of some makers have it: <p class="line">.
const VERSE_LINE_RE = /^(?:(?:poem|poetry|verse|stanza)[-_]?(?:line|l)|line|verse|poem|poetry)(?:[-_]?(?:\d+|first|last|start|end|indent(?:ed)?))?$/;
const VERSE_BEGINS_RE = /^(?:.*[-_])?(?:first|start|begin|top|new[-_]?stanza|stanza[-_]?(?:start|first|begin|break))$/;
const BESIDE_POEM_RE = /^(?:title|dedication|epigraph|note|headnote|subtitle|author|attribution|source|cite|date|signature)$/;

function isLineLong(node) {
  if (tagName(node) !== 'p' || getClasses(node).some((c) => BESIDE_POEM_RE.test(c))) return false;
  if (countElements(node, (el) => el !== node && (/^(?:br|img|svg)$/.test(tagName(el)) || BLOCK_DESCENDANT_TAGS.has(tagName(el)) || getClasses(el).some((c) => /^(?:line|l|i\d+)$/.test(c))))) return false;
  const text = collapseProseWhitespace(extractPlainTextSimple(node));
  return /\p{L}/u.test(text) && text.length <= 90 && !/^\d/.test(text);   // "3 And God said": a verse of the Bible is a paragraph
}
const isVerseLine = (node) => getClasses(node).some((c) => VERSE_LINE_RE.test(c)) && isLineLong(node);
/** In a box that says it is a poem no paragraph needs to say so again, when each of them is one line long. */
const isPoemOfLines = (box) => {
  const all = (box.children || []).filter((ch) => tagName(ch) === 'p' && extractPlainTextSimple(ch).trim() && !getClasses(ch).some((c) => BESIDE_POEM_RE.test(c)));
  return all.length > 2 && all.every(isLineLong);
};

/**
 * The paragraphs from children[at] on that are lines of one poem, as a box of lines for each stanza, or null when they are
 * fewer than three. An empty paragraph between two, or a class that says a stanza begins, parts the stanzas.
 */
function poemOfLines(children, at, belongs, isLine = isVerseLine) {
  const stanzas = [];
  let count = 0;
  let end = at;
  let gap = true;
  for (let i = at; i < children.length; i++) {
    const ch = children[i];
    if (!isElement(ch)) { if (ch.type === 'text' && ch.data.trim()) break; continue; }
    if (tagName(ch) === 'p' && belongs(ch) && !countElements(ch, (el) => el !== ch) && !extractPlainTextSimple(ch).trim()) { gap = true; continue; }
    if (!belongs(ch) || !isLine(ch)) break;
    if (gap || getClasses(ch).some((c) => VERSE_BEGINS_RE.test(c))) stanzas.push([]);
    stanzas.at(-1).push(ch);
    count++;
    gap = false;
    end = i;
  }
  if (count < 3) return null;
  // A break stands between the lines now, so their own class must not end them a second time. How far one is set in stays.
  const attribsOf = (ch) => ({ ...ch.attribs, class: getClasses(ch).flatMap((c) => (!VERSE_LINE_RE.test(c) ? [c] : /indent/.test(c) ? ['indent'] : [])).join(' ') });
  const box = (lines) => ({ type: 'tag', name: 'div', attribs: {}, children: lines.flatMap((ch, i) => [
    ...(i ? [{ type: 'tag', name: 'br', attribs: {}, children: [] }] : []),
    { type: 'tag', name: 'span', attribs: attribsOf(ch), children: ch.children, parent: ch.parent },
  ]) });
  return { stanzas: stanzas.map(box), end };
}

export function isLetterElement(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  if (tag !== 'div' && tag !== 'section' && tag !== 'blockquote' && tag !== 'article') return false;
  const epubTypes = getEpubType(node);
  if (epubTypes.some((t) => /letter|epistle/.test(t))) return true;
  const classes = getClasses(node);
  if (classes.some((c) => /^(letter|epistle|correspondence)$/.test(c))) return true;
  return false;
}

export function isTocNavNode(node) {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  const epubTypes = getEpubType(node);
  const role = getAttr(node, 'role').toLowerCase();
  const classes = getClasses(node);
  const id = getAttr(node, 'id').toLowerCase();
  if (tag === 'nav') return true;
  if (epubTypes.includes('toc') || epubTypes.includes('landmarks') || epubTypes.includes('page-list')) {
    return true;
  }
  if (role === 'doc-toc') return true;
  if (classes.includes('toc') || id === 'toc' || id === 'table-of-contents') {
    if (tag === 'p' || tag === 'li') return true;
    const links = countElements(node, (el) => tagName(el) === 'a');
    if (links >= 3) return true;
  }
  return false;
}

function isDropcapNode(node, cssHints) {
  if (!isElement(node)) return false;
  const classes = getClasses(node);
  for (const c of classes) {
    if (DROPCAP_CLASS_RE.test(c)) return true;
    if (cssHints && cssHints.dropcapClasses.has(c)) return true;
  }
  const style = getAttr(node, 'style').toLowerCase();
  if (/float\s*:\s*left/.test(style) && /font-size\s*:\s*(?:[2-9]\d*(?:\.\d+)?(?:em|rem)|[2-9]\d{2}%|[2-9]\d+px)/.test(style)) {
    return true;
  }
  return false;
}

function isInsideDropcap(node, cssHints) {
  let cur = node;
  let depth = 0;
  while (cur && depth < 4) {
    if (isDropcapNode(cur, cssHints)) return true;
    cur = cur.parent;
    depth++;
  }
  return false;
}

function getInlineFlags(node, cssHints) {
  const tag = tagName(node);
  const classes = getClasses(node);
  const style = getAttr(node, 'style').toLowerCase();

  let em = tag === 'em' || tag === 'i' || tag === 'cite' || tag === 'dfn' || tag === 'var';
  let strong = tag === 'strong' || tag === 'b';
  let sc = false;

  if (!em) {
    if (/font-style\s*:\s*(?:italic|oblique)/.test(style)) em = true;
    else if (classes.some((c) => /^(italic|italics|emph|em)$/.test(c) || (cssHints && cssHints.italicClasses.has(c)))) {
      em = true;
    }
  }
  if (!strong) {
    if (/font-weight\s*:\s*(?:bold|bolder|[6-9]00)\b/.test(style)) strong = true;
    else if (classes.some((c) => /^(bold|strong)$/.test(c) || (cssHints && cssHints.boldClasses.has(c)))) {
      strong = true;
    }
  }
  if (
    /font-variant(?:-caps)?\s*:\s*(?:all-)?small-caps/.test(style) ||
    classes.some((c) => /^(smcap|smallcaps|small-caps|small_caps|sc|allsmallcaps|versalitas)$/.test(c) || (cssHints && cssHints.smallCapsClasses.has(c)))
  ) {
    sc = true;
  }

  return { em, strong, sc, u: tag === 'u', mark: tag === 'mark', strike: tag === 'del' || tag === 's' || tag === 'strike', sup: tag === 'sup', sub: tag === 'sub', code: tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt' };
}

function getNodeIndent(node, cssHints) {
  const classes = getClasses(node);
  for (const c of classes) {
    const m = c.match(/^i(\d+)$/);
    if (m) return Math.min(8, Math.floor(parseInt(m[1], 10) / 2));
    const indMatch = c.match(/^indent[-_]?(\d+)$/);
    if (indMatch) return Math.min(8, parseInt(indMatch[1], 10));
    if (c === 'indent' || c === 'indented') return 1;
    if (cssHints && cssHints.indentClasses.has(c)) return cssHints.indentClasses.get(c);
  }
  const style = getAttr(node, 'style').toLowerCase();
  const pm = style.match(/(?:padding-left|margin-left)\s*:\s*([\d.]+)(em|rem|px)/);
  if (pm) {
    const val = parseFloat(pm[1]);
    const emVal = pm[2] === 'px' ? val / 16 : val;
    if (emVal >= 1.5) return Math.min(8, Math.max(1, Math.round(emVal / 2)));
  }
  return 0;
}

function getNodeDirection(node, cssHints, inherited = '') {
  if (!isElement(node)) return inherited;
  const d = getAttr(node, 'dir').trim().toLowerCase();
  if (d === 'rtl' || d === 'ltr') return d;
  const style = getAttr(node, 'style').toLowerCase();
  if (/direction\s*:\s*rtl\b/.test(style)) return 'rtl';
  if (/direction\s*:\s*ltr\b/.test(style)) return 'ltr';
  if (cssHints) {
    const classes = getClasses(node);
    if (classes.some((c) => cssHints.rtlClasses.has(c))) return 'rtl';
  }
  return inherited;
}

function isEnlargeOrIconImage(src, alt) {
  const s = String(src || '').toLowerCase();
  const a = String(alt || '').toLowerCase().trim();
  if (/(?:enlarge|zoom|magnif|fullsize|full-size)\.(?:jpe?g|png|gif|svg)$/i.test(s)) return true;
  if (/^(?:full size|enlarge|zoom|click to enlarge)$/i.test(a)) return true;
  return false;
}

function getImageSrcFromNode(node, cssHints = null) {
  if (!isElement(node)) return null;
  const tag = tagName(node);
  if (tag === 'img') {
    const src = getAttr(node, 'src').trim();
    if (!src) return null;
    const alt = collapseProseWhitespace(getAttr(node, 'alt'));
    if (isEnlargeOrIconImage(src, alt)) return null;
    return {
      src,
      alt,
      title: collapseProseWhitespace(getAttr(node, 'title')),
      isDropcap: isInsideDropcap(node, cssHints),
    };
  }
  if (tag === 'svg') {
    const imgEl = findFirstTag(node, 'image');
    if (imgEl) {
      const src = (getAttr(imgEl, 'xlink:href') || getAttr(imgEl, 'href')).trim();
      if (src) {
        const alt = collapseProseWhitespace(getAttr(node, 'aria-label') || getAttr(imgEl, 'alt'));
        if (isEnlargeOrIconImage(src, alt)) return null;
        return {
          src,
          alt,
          title: '',
          isDropcap: false,
        };
      }
    }
  }
  return null;
}

// A first letter set in a block of its own, over the paragraph it begins (`<div class="initial"><img alt="O"></div>`
// or `<div class="initial">O</div>` and then `<p>ld Roger…</p>`), goes to the head of that paragraph: it is the first letter of its first word.
// times: how often a word stands in the book. twoWords: whether this letter is a word of its own before that one.
function joinLoneInitial(block, next, cssHints, times, twoWords) {
  const words = (el) => { const first = el.children?.find((c) => c.type !== 'comment' && !(c.type === 'text' && !c.data.trim())); return tagName(el) === 'p' || (tagName(el) === 'div' && !!first && (!isElement(first) || /^(?:span|i|em|b|strong|small|big|a)$/.test(tagName(first)))); };
  if (!['div', 'p'].includes(tagName(block)) || !next || !words(next)) return false;
  const inside = (block.children || []).filter((c) => c.type !== 'comment' && !(c.type === 'text' && !c.data.trim()));
  if (inside.length !== 1) return false;
  let named = isDropcapNode(block, cssHints);
  let letter = null;
  let looseText = false;
  if (inside[0].type === 'text') {
    if (!named) return false;
    const raw = collapseProseWhitespace(inside[0].data);
    if (!/^[“"‘'«]?\p{Lu}$/u.test(raw)) return false;
    looseText = true;
    letter = { type: 'tag', name: 'span', attribs: { class: 'dropcap' }, children: [{ type: 'text', data: raw }] };
  } else if (isElement(inside[0])) {
    letter = inside[0];
    if (isDropcapNode(letter, cssHints)) named = true;
    // Unwrap up to two single-child wrappers (e.g. `<div class="initial"><span><img alt="O"/></span></div>`)
    for (let depth = 0; depth < 2 && tagName(letter) !== 'img'; depth++) {
      const kids = (letter.children || []).filter((c) => c.type !== 'comment' && !(c.type === 'text' && !c.data.trim()));
      if (kids.length === 1 && isElement(kids[0]) && /^(?:span|a|b|strong|em|i|div)$/.test(tagName(letter))) {
        letter = kids[0];
        if (isDropcapNode(letter, cssHints)) named = true;
      } else {
        break;
      }
    }
  } else {
    return false;
  }
  const image = tagName(letter) === 'img';
  if (!named && !image) return false;
  const said = collapseProseWhitespace(image ? getAttr(letter, 'alt') : extractPlainTextSimple(letter));
  const rest = extractPlainTextSimple(next).replace(/^[\s“"‘'«]+/, '');
  if (!/^[“"‘'«]?\p{Lu}$/u.test(said) || !/^\p{L}/u.test(rest)) return false;
  // Any picture that is called by one letter (or loose text in a block like `<div class="initial">B</div>`) is the first
  // of a word only when the paragraph goes on in the middle of one (lowercase or ALL-CAPS), not a Title-Case label/section.
  if ((!named || looseText) && !/^(?:\p{Ll}|\p{Lu}{2})/u.test(rest) && !(!looseText && /^(?![AIOÀY])\p{Lu}(?!\p{L})/u.test(rest) && (times(rest[0]) < 2 || times(said.at(-1) + rest[0]) > 0))) return false;
  // A paragraph that already begins with the letter has its whole word, and the block over it is only its ornament.
  // Where the printed letter stands in an element of its own, hidden under the drawn one, that one takes its place.
  const again = rest[0].toLowerCase() === said.at(-1).toLowerCase();
  if (again && !(named && image && firstPiece(next) === said && !next.children.some((c) => c.type === 'text' && c.data.trim() === said))) return false;
  // The space a source file leaves at the head of a paragraph is no space between its first letter and the rest.
  for (let first = next; first?.children?.length; first = first.children[0]) {
    const c = first.children[0];
    if (c.type === 'text') { c.data = c.data.replace(/^\s+/, ''); if (c.data) break; first.children.shift(); first = { children: [first] }; }
  }
  // Away from its block it must still be known for the first letter, or a picture saying “É” would be only a picture.
  if (!isDropcapNode(letter, cssHints)) letter.attribs.class = ((letter.attribs.class || '') + ' dropcap').trim();
  if (again) (function cut(n) { for (const c of n.children || []) if (c.type === 'text' ? c.data.trim() : cut(c)) { if (c.type === 'text') c.data = c.data.trimStart().slice(1); return true; } return false; })(next);
  // "A" and "LARGE" are two words, "A" and "LICE" are one.
  if (again ? /^\s/.test(extractPlainTextSimple(next)) : twoWords(said.at(-1), /^[\p{L}’']+/u.exec(rest)?.[0] || '')) { letter.apart = true; next.children.unshift({ type: 'text', data: ' ', parent: next }); }
  next.children.unshift(letter); letter.parent = next;
  return true;
}

function resolveHrefTarget(basePath, href) {
  const raw = String(href || '').trim();
  if (!raw || /^(?:https?:|mailto:|tel:|javascript:)/i.test(raw)) return null;
  const hashIdx = raw.indexOf('#');
  if (hashIdx < 0) return null;
  const rawFile = raw.slice(0, hashIdx);
  let frag = raw.slice(hashIdx + 1).trim();
  try { frag = decodeURIComponent(frag); } catch {}
  if (!frag) return null;
  if (!rawFile) {
    return { targetPath: basePath || '', frag };
  }
  let decodedFile = rawFile;
  try { decodedFile = decodeURIComponent(rawFile); } catch {}
  const baseDir = basePath ? path.posix.dirname(basePath) : '';
  const dir = baseDir === '.' ? '' : baseDir;
  const combined = dir ? `${dir}/${decodedFile}` : decodedFile;
  const targetPath = path.posix.normalize(combined).replace(/^\/+/, '');
  return { targetPath, frag };
}

/**
 * One `<ruby>` element: which words each reading stands over. `under()` gives the reading over the words being read now,
 * `over(rt)` says what it is. Readings come after each part (漢<rt>かん</rt>字<rt>じ</rt>), or after all parts, in their order
 * (<rb>漢</rb><rb>字</rb><rt>かん</rt><rt>じ</rt>). A second set, in an `<rtc>` of its own, is set after the first.
 */
function readingsOf() {
  const parts = [];
  let open = null;
  const waiting = () => parts.find((p) => p.reading === null) || null;
  return {
    next() { open = null; },
    under() {
      if (!open) parts.push((open = { reading: null }));
      return open;
    },
    over(n) {
      open = null;
      if (!parts.length) return;
      const own = tagName(n) === 'rtc' ? (n.children || []).filter((c) => isElement(c) && tagName(c) === 'rt') : [];
      if (own.length && waiting()) return void own.forEach((rt) => this.over(rt));
      const words = (own.length ? own : [n]).map(readingText);
      if (own.length === parts.length) return void parts.forEach((p, i) => { p.reading = [p.reading, words[i]].filter(Boolean).join(' '); });
      const part = waiting() || parts.at(-1);
      part.reading = [part.reading, words.join('')].filter(Boolean).join(' ');
    },
  };
}
const readingText = (n) => n.type === 'text' ? n.data || '' : (n.children || []).filter((c) => !isElement(c) || tagName(c) !== 'rp').map(readingText).join('');

// ---------- Exact-Offset Rich Inline Extractor ----------
// Note: Footnote marker text is KEPT in `text` with exact `[markerStart, markerEnd)` offsets,
// so `epub.mjs` strips it ONLY when the reference actually resolves to a real footnote!

const decorations = ['u', 'mark', 'strike', 'sup', 'sub'];
function decorated(source, map = (ranges) => ranges) {
  const found = {};
  for (const key of decorations) if (source[key]?.length) found[key] = map(source[key]);
  if (source._code?.length) found._code = map(source._code);
  return found;
}
function appendDecorations(target, source, offset) {
  for (const key of decorations) {
    for (const [a, b] of source[key] || []) (target[key] ||= []).push([a + offset, b + offset]);
  }
  for (const [a, b] of source._code || []) (target._code ||= []).push([a + offset, b + offset]);
}

const EAST_CORE_CP_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF01-\uFF60]$/u;
const EAST_PUNCT_CP_RE = /^[“”‘’—―…]$/;

// twoWords: whether a letter is a word of its own before the word after it, where that is known.
function normalizeSegmentList(segments, { preserveBreaks = false, isPreformatted = false, twoWords = null } = {}) {
  if (!preserveBreaks) {
    let out = '';
    const emRanges = [];
    const strongRanges = [];
    const scRanges = [];
    const codeRanges = [];
    const extra = {};
    const readings = []; // [start, end, the reading's own object]: one reading may cover several runs and the spaces between
    const refMarks = [];
    const openRefs = [];
    let curEm = -1;
    let curStrong = -1;
    let curSc = -1;
    let curCode = -1;
    let dropcapLen = 0;
    let dropcapImage = null;
    let dropcapDrawn = false;   // the letter is a picture, whether or not its file was found
    let seenNonSpace = false;
    let pendingSpace = false;
    let pendingSpaceFlags = null;
    let spaceOutsideDropcap = false;
    let spaceBreaksLine = false;   // a source file's own line break after the letter, as often inside a word as not
    let pendingLineBreak = false;  // any \r or \n seen in the pending whitespace run (for CJK wraps across inline tags)
    let pendingFromBr = false;     // an explicit <br> break in the pending whitespace run (never collapsed in CJK)
    let pendingSoftHyphen = false; // U+00AD after a letter: suppresses following whitespace before the rest of the word
    const lineHyphenAt = [];       // indices of `-` immediately before a source line break `\n` in prose

    const pushChar = (ch, flags) => {
      const pos = out.length;
      out += ch;
      if (flags.em) { if (curEm < 0) curEm = pos; } else if (curEm >= 0) { emRanges.push([curEm, pos]); curEm = -1; }
      if (flags.strong) { if (curStrong < 0) curStrong = pos; } else if (curStrong >= 0) { strongRanges.push([curStrong, pos]); curStrong = -1; }
      if (flags.sc) { if (curSc < 0) curSc = pos; } else if (curSc >= 0) { scRanges.push([curSc, pos]); curSc = -1; }
      if (flags.code) { if (curCode < 0) curCode = pos; } else if (curCode >= 0) { codeRanges.push([curCode, pos]); curCode = -1; }
      if (decorations.some((k) => flags[k])) {
        for (const key of decorations) if (flags[key]) {
          const list = extra[key] ||= [], last = list.at(-1);
          if (last && last[1] === pos) last[1]++;
          else list.push([pos, pos + 1]);
        }
      }
      if (flags.ruby) {
        const last = readings.at(-1);
        if (last && last[2] === flags.ruby) last[1] = pos + 1;
        else readings.push([pos, pos + 1, flags.ruby]);
      }
      if (flags.dropcap && pos === dropcapLen) {
        dropcapLen++;
        if (flags.drawn) dropcapDrawn = true;
        if (flags.dropcapImage && !dropcapImage) dropcapImage = flags.dropcapImage;
      }
    };

    for (const seg of segments) {
      if (seg.fnRefStart) {
        openRefs.push({ ...seg.fnRefStart, markerStart: out.length });
        continue;
      }
      if (seg.fnRefEnd) {
        const ref = openRefs.pop();
        if (ref) {
          ref.markerEnd = out.length;
          ref.at = ref.markerStart;
          refMarks.push(ref);
        }
        continue;
      }
      const str = unwrapEast(String(seg.text || '')).replace(/\u00A0/g, ' ');
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch === '\uFEFF') continue;
        if (ch === '\u00AD') {
          if (out.length > 0 && /\p{L}$/u.test(out)) pendingSoftHyphen = true;
          continue;
        }
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          if (seenNonSpace) {
            pendingSpace = true;
            if (seg.fromBr) pendingFromBr = true;
            if (ch === '\n' || ch === '\r') pendingLineBreak = true;
            if (!seg.dropcap) {
              spaceOutsideDropcap = true;
              if (ch === '\n' || ch === '\r') spaceBreaksLine = true;
            }
            pendingSpaceFlags = pendingSpaceFlags
              ? {
                em: pendingSpaceFlags.em && seg.em,
                strong: pendingSpaceFlags.strong && seg.strong,
                sc: pendingSpaceFlags.sc && seg.sc,
                code: pendingSpaceFlags.code && seg.code,
                u: pendingSpaceFlags.u && seg.u, mark: pendingSpaceFlags.mark && seg.mark, strike: pendingSpaceFlags.strike && seg.strike, sup: pendingSpaceFlags.sup && seg.sup, sub: pendingSpaceFlags.sub && seg.sub,
                dropcap: false,
              }
              : { em: seg.em, strong: seg.strong, sc: seg.sc, code: seg.code, u: seg.u, mark: seg.mark, strike: seg.strike, sup: seg.sup, sub: seg.sub, dropcap: false };
          }
        } else {
          const suppressSoftHyphenSpace = pendingSoftHyphen && pendingSpace && /^\p{L}/u.test(ch);
          pendingSoftHyphen = false;
          if (pendingSpace) {
            // Do not insert a spurious space right after a dropcap letter before the rest of the word
            // (e.g. `<span class="letra"> <img alt="M"/></span>R. BENNET`)
            // A letter that is a word of its own keeps the space the source has after it: "A wonderful", "I was".
            // Where the source breaks its line there, or the letter is a picture, the book's other words say whether it is one.
            const wordAfter = twoWords ? /^[\p{L}’']+/u.exec(str.slice(i))?.[0] || '' : '';
            const apart = dropcapDrawn
              ? (wordAfter !== '' && twoWords(out.at(-1), wordAfter))
              : (!spaceBreaksLine || (wordAfter !== '' && twoWords(out.at(-1), wordAfter)));
            const itsOwnWord = spaceOutsideDropcap && apart && /^\p{L}$/u.test(ch) && /^[“"‘'«]?[AIOÀY]$/u.test(out);
            const suppressAfterDropcap = !itsOwnWord && dropcapLen > 0 && out.length === dropcapLen && /^[\p{L}'’]/u.test(ch);
            // A source line break right next to an inline tag (<ruby>, <em>, <span>, <a>) between CJK characters adds no space,
            // unless the author placed an explicit <br> break there.
            let suppressEastWrap = false;
            if (pendingLineBreak && !pendingFromBr && out.length > 0) {
              const prevCp = out.length >= 2 && (out.charCodeAt(out.length - 1) & 0xfc00) === 0xdc00 ? out.slice(-2) : out.slice(-1);
              const nextCp = String.fromCodePoint(str.codePointAt(i));
              suppressEastWrap =
                (EAST_CORE_CP_RE.test(prevCp) && (EAST_CORE_CP_RE.test(nextCp) || EAST_PUNCT_CP_RE.test(nextCp))) ||
                (EAST_PUNCT_CP_RE.test(prevCp) && EAST_CORE_CP_RE.test(nextCp));
            }
            if (!suppressSoftHyphenSpace && !suppressAfterDropcap && !suppressEastWrap) {
              if ((pendingLineBreak || pendingFromBr) && /\p{L}[-\u2010\u2011]$/u.test(out) && !/--$/.test(out) && /^\p{L}/u.test(ch)) {
                lineHyphenAt.push(out.length - 1);
              }
              pushChar(' ', {
                em: pendingSpaceFlags.em && seg.em,
                strong: pendingSpaceFlags.strong && seg.strong,
                sc: pendingSpaceFlags.sc && seg.sc,
                code: pendingSpaceFlags.code && seg.code,
                u: pendingSpaceFlags.u && seg.u, mark: pendingSpaceFlags.mark && seg.mark, strike: pendingSpaceFlags.strike && seg.strike, sup: pendingSpaceFlags.sup && seg.sup, sub: pendingSpaceFlags.sub && seg.sub,
                dropcap: false,
              });
            }
            pendingSpace = false;
            pendingSpaceFlags = null;
            spaceOutsideDropcap = false;
            spaceBreaksLine = false;
            pendingLineBreak = false;
            pendingFromBr = false;
          }
          seenNonSpace = true;
          pushChar(ch, seg);
        }
      }
    }

    const end = out.length;
    if (curEm >= 0) emRanges.push([curEm, end]);
    if (curStrong >= 0) strongRanges.push([curStrong, end]);
    if (curSc >= 0) scRanges.push([curSc, end]);
    if (curCode >= 0) codeRanges.push([curCode, end]);

    const result = {
      text: out,
      em: normalizeRanges(emRanges, end),
      strong: normalizeRanges(strongRanges, end),
      sc: normalizeRanges(scRanges, end),
      ...(codeRanges.length ? { _code: normalizeRanges(codeRanges, end) } : {}),
      ...extra,
      ruby: normalizeReadings(readings.map(([s, e, r]) => [s, e, r.reading]), end),
      refMarks,
      dropcap: null,
      ...(pendingSoftHyphen ? { endsSoftHyphen: true } : {}),
      ...(lineHyphenAt.length ? { lineHyphenAt } : {}),
    };
    if (dropcapLen > 0 && dropcapLen <= 4 && end > 0) {
      result.dropcap = {
        chars: dropcapLen,
        text: out.slice(0, dropcapLen),
        ...(dropcapImage ? { image: dropcapImage } : {}),
      };
    }
    return result;
  }

  // Verse / preserveBreaks mode
  const rawLines = [{ indent: 0, segs: [] }];
  for (const seg of segments) {
    if (seg.fnRefStart || seg.fnRefEnd) {
      rawLines[rawLines.length - 1].segs.push(seg);
      continue;
    }
    if (seg.lineBreak) {
      rawLines.push({ indent: seg.indent || 0, segs: [] });
      continue;
    }
    const text = stripSoftHyphens(seg.text || '').replace(/\r\n?/g, '\n');
    const parts = text.split('\n');
    for (let pi = 0; pi < parts.length; pi++) {
      if (pi > 0) rawLines.push({ indent: seg.indent || 0, segs: [] });
      if (parts[pi]) {
        const curLine = rawLines[rawLines.length - 1];
        if (seg.indent && !curLine.indent && curLine.segs.length === 0) {
          curLine.indent = seg.indent;
        }
        curLine.segs.push({ ...seg, text: parts[pi] });
      }
    }
  }

  // A line that is pushed in with spaces that hold, or as it was typed, stands further in than the others by about as much.
  // Where nothing was typed, the ordinary spaces before a line only lay out the file, and several between two that hold are one. What the book's style pushes in comes on top.
  const before = (line) => { const by = /^\s*/.exec(line)[0]; return isPreformatted ? by : by.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '').replace(/[ \t\n\f\r]+/g, ' '); };
  const pushed = rawLines.map((rl) => { const by = before(rl.segs.map((s) => s.text || '').join('')); return by.length < 2 && !/[\u00A0\u2002\u2003]/.test(by) ? 0 : by.length + 3 * by.split('\u2003').length + by.split('\u2002').length - 4; });
  const said = rawLines.map((rl) => rl.segs.some((s) => /\S/.test(s.text || ''))), least = Math.min(...pushed.filter((_, i) => said[i]));
  rawLines.forEach((rl, i) => {
    if (!said[i] || !pushed[i]) return; if (pushed[i] > least) rl.indent = Math.min(8, (rl.indent || 0) + Math.max(1, Math.round((pushed[i] - least) / 3)));
    rl.segs = rl.segs.map((s, k) => (rl.segs.slice(0, k).some((x) => /\S/.test(x.text || '')) ? s : { ...s, ...(s.text ? { text: s.text.trimStart() } : {}) }));
  });

  const normLines = rawLines.map((rl) => {
    const r = normalizeSegmentList(rl.segs, { preserveBreaks: false });
    return { text: r.text, em: r.em, strong: r.strong, sc: r.sc, ...decorated(r), ruby: r.ruby, refMarks: r.refMarks, indent: rl.indent || 0 };
  });

  while (normLines.length && !normLines[0].text) normLines.shift();
  while (normLines.length && !normLines[normLines.length - 1].text) normLines.pop();
  const compacted = [];
  let blankRun = 0;
  for (const l of normLines) {
    if (!l.text) {
      blankRun++;
      if (blankRun <= 1) compacted.push(l);
    } else {
      blankRun = 0;
      compacted.push(l);
    }
  }

  let offset = 0;
  const textParts = [];
  const allEm = [];
  const allStrong = [];
  const allSc = [];
  const allDecorations = {};
  const allRuby = [];
  const allRefMarks = [];
  for (let i = 0; i < compacted.length; i++) {
    const l = compacted[i];
    if (i > 0) offset += 1; // '\n'
    textParts.push(l.text);
    for (const [s, e] of l.em) allEm.push([offset + s, offset + e]);
    for (const [s, e] of l.strong) allStrong.push([offset + s, offset + e]);
    appendDecorations(allDecorations, l, offset);
    for (const [s, e] of l.sc) allSc.push([offset + s, offset + e]);
    for (const [s, e, r] of l.ruby) allRuby.push([offset + s, offset + e, r]);
    for (const rm of l.refMarks || []) {
      allRefMarks.push({
        ...rm,
        at: offset + rm.at,
        markerStart: offset + rm.markerStart,
        markerEnd: offset + rm.markerEnd,
      });
    }
    offset += l.text.length;
  }

  const fullText = textParts.join('\n');
  return {
    text: fullText,
    lines: compacted.map((l) => ({ text: l.text, indent: l.indent })),
    em: normalizeRanges(allEm, fullText.length),
    strong: normalizeRanges(allStrong, fullText.length),
    sc: normalizeRanges(allSc, fullText.length),
    ...allDecorations,
    ruby: normalizeReadings(allRuby, fullText.length),
    refMarks: allRefMarks,
    dropcap: null,
  };
}

export function extractRichInlineFromNodes(nodeList, opts = {}) {
  const {
    preserveBreaks = false,
    isPreformatted = false,
    skipNodeSet = null,
    fnHrefs = null,
    stripBacklinks = false,
    cssHints = null,
    sourcePath = '',
    resolveImage = null,
    pageAnchors = null,
    skipCaptionNodes = false,
    calls = null,
  } = opts;

  const segments = [];
  let hasAnyContent = false;

  const currentLineHasText = () => {
    for (let i = segments.length - 1; i >= 0; i--) {
      if (segments[i].lineBreak) return false;
      if (segments[i].fnRefStart || segments[i].fnRefEnd) continue;
      if (String(segments[i].text || '').trim().length > 0) return true;
    }
    return false;
  };

  function walk(n, state) {
    if (!n) return;
    if (n.type === 'text') {
      const raw = n.data || '';
      const text = preserveBreaks && !isPreformatted ? raw.replace(/[\r\n]+/g, ' ') : raw;
      if (text.trim()) hasAnyContent = true;
      segments.push({
        text,
        ruby: text.trim() ? state.ruby?.under() : null,
        em: state.em,
        strong: state.strong,
        sc: state.sc,
        code: state.code,
        u: state.u, mark: state.mark, strike: state.strike, sup: state.sup, sub: state.sub,
        dropcap: state.dropcap,
        dropcapImage: state.dropcapImage,
        indent: state.indent,
      });
      return;
    }
    if (!isElement(n)) return;
    const tag = tagName(n);
    if (FORBIDDEN_TAGS.has(tag) || tag === 'rp' || tag === 'annotation' || tag === 'annotation-xml') return;
    if (tag === 'rt' || tag === 'rtc') {
      state.ruby?.over(n);
      return;
    }
    if (skipNodeSet && skipNodeSet.has(n)) return;
    if (isPgBoilerplateNode(n)) return;

    const classes = getClasses(n);
    const epubTypes = getEpubType(n);
    const role = getAttr(n, 'role').toLowerCase();

    // When extracting a heading, skip embedded image captions (e.g. pg1342 `<h2><img/><span class="caption">...</span>CHAPTER II</h2>`)
    if (skipCaptionNodes && (classes.includes('caption') || classes.includes('figcap') || tag === 'figcaption')) {
      return;
    }

    // MathML: preserve readable text via alttext or math content
    if (tag === 'math') {
      const alt = collapseProseWhitespace(getAttr(n, 'alttext'));
      if (alt && !(NO_ALT_RE.test(alt) && extractPlainTextSimple(n).trim())) {
        hasAnyContent = true;
        segments.push({ text: alt, em: state.em, strong: state.strong, sc: state.sc, u: state.u, mark: state.mark, strike: state.strike, sup: state.sup, sub: state.sub, dropcap: false, indent: state.indent });
        return;
      }
      if (n.children) {
        for (const ch of n.children) walk(ch, state);
      }
      return;
    }

    // Skip page numbers in Gutenberg / EPUBs, capturing anchor if requested
    if (
      classes.includes('pagenum') ||
      classes.includes('pagebreak') ||
      classes.includes('tei-pb') ||
      classes.includes('x-ebookmaker-pageno') ||
      epubTypes.includes('pagebreak') ||
      role === 'doc-pagebreak'
    ) {
      if (pageAnchors) {
        const label = collapseProseWhitespace(getAttr(n, 'title') || getAttr(n, 'aria-label') || extractPlainTextSimple(n));
        if (label) pageAnchors.push(label);
      }
      return;
    }

    if (tag === 'br') {
      if (preserveBreaks) {
        segments.push({ lineBreak: true, indent: state.indent });
      } else {
        segments.push({ text: ' ', em: state.em, strong: state.strong, sc: state.sc, u: state.u, mark: state.mark, strike: state.strike, sup: state.sup, sub: state.sub, dropcap: false, indent: 0, fromBr: true });
      }
      return;
    }

    // Dropcap image (illustrated initial letter) at start of paragraph (including `<span class="letra"><img alt="M"/></span>`)
    if (tag === 'img') {
      const alt = collapseProseWhitespace(getAttr(n, 'alt'));
      const isDc = !hasAnyContent && alt && (state.dropcap || isInsideDropcap(n, cssHints) || (/^[A-Za-z]$/.test(alt) && !isEnlargeOrIconImage(getAttr(n, 'src'), alt)));
      if (isDc) {
        let imgRef = null;
        if (resolveImage) {
          const resolved = resolveImage(getAttr(n, 'src'), sourcePath);
          if (resolved) imgRef = resolved.src;
        }
        hasAnyContent = true;
        segments.push({
          text: alt,
          em: state.em,
          strong: state.strong,
          sc: state.sc,
        u: state.u, mark: state.mark, strike: state.strike, sup: state.sup, sub: state.sub,
          dropcap: true,
          drawn: !n.apart,
          dropcapImage: imgRef,
          indent: state.indent,
        });
      }
      return;
    }
    if (tag === 'svg') return;

    if (tag === 'a') {
      const href = getAttr(n, 'href');
      const inner = collapseProseWhitespace(extractPlainTextSimple(n));
      const isNoteRef =
        epubTypes.includes('noteref') ||
        role === 'doc-noteref' ||
        classes.includes('fnanchor') ||
        classes.includes('noteref') ||
        classes.includes('footnote-ref');

      if (stripBacklinks) {
        if (
          classes.includes('fnanchor') ||
          classes.includes('footnote-back') ||
          classes.includes('pginternal') ||
          epubTypes.includes('backlink') ||
          role === 'doc-backlink' ||
          /^(?:↑|↩|↵|\[?return\]?|\[?back\]?)$/i.test(inner)
        ) {
          if (/^(?:↑|↩|↵|\[?return\]?|\[?back\]?)$/i.test(inner)) return;
        }
      }

      // Skip "Full Size" image zoom links
      if (/^(?:full size|enlarge|zoom)$/i.test(inner)) return;

      // In a table or in another note the sign of a note stays among the words, apart from them: "2,840 [162]", not "2,840162".
      if (calls && (!stripBacklinks || segments.some((x) => /[\p{L}\p{N}]/u.test(x.text || '')))) {   // what stands before the first word of a note leads back
        const to = resolveHrefTarget(sourcePath, href), mark = inner.replace(/^[[(]\s*(.*?)\s*[\])]$/, '$1');
        const raised = state.inSup || countElements(n, (el) => tagName(el) === 'sup') > 0;
        if (to && MARK_RE.test(inner) && (isNoteRef || raised || NOTE_NAME_RE.test(to.frag)) && !/(?:anchor|ref)[-_:]?\w*$/i.test(to.frag)) {
          calls.push({ frag: to.frag, targetPath: to.targetPath, isNoteRef: true, mark, inWords: true });
          segments.push({ text: /^[\p{L}\p{N}]/u.test(inner) ? ` [${mark}]` : inner, em: false, strong: false, sc: false, dropcap: false, indent: state.indent });
          hasAnyContent = true;
          return;
        }
      }

      if (href && fnHrefs) {
        const resolved = resolveHrefTarget(sourcePath, href);
        if (resolved) {
          const cleanMark = inner.replace(/^\[(.*)\]$/, '$1').replace(/^\((.*)\)$/, '$1').trim();
          const hasSupChild = countElements(n, (el) => tagName(el) === 'sup') > 0;
          const isShortMarker = /^(?:\[?\d+\]?|\(\d+\)|\*+|†|‡|§|\[[a-z]\])$/i.test(inner);
          const fragLooksLikeNote = /(?:fn|foot|note|endnote|rear)/i.test(resolved.frag);
          const canStripMarker =
            !stripBacklinks &&
            inner.length > 0 &&
            inner.length <= 10 &&
            (isNoteRef || ((state.inSup || hasSupChild) && isShortMarker) || (isShortMarker && fragLooksLikeNote));

          segments.push({
            fnRefStart: {
              frag: resolved.frag,
              targetPath: resolved.targetPath,
              isNoteRef: isNoteRef || canStripMarker,
              mark: cleanMark || '',
              canStripMarker,
              href,
            },
          });
          if (n.children) {
            for (const ch of n.children) walk(ch, state);
          }
          segments.push({ fnRefEnd: true });
          return;
        }
      }
    }

    const ownFlags = getInlineFlags(n, cssHints);
    const isDcSpan = !hasAnyContent && (tag === 'span' || tag === 'b' || tag === 'strong') && isDropcapNode(n, cssHints);
    const lineIndent = preserveBreaks ? Math.max(state.indent, getNodeIndent(n, cssHints)) : 0;

    const isLineBlock =
      preserveBreaks &&
      (tag === 'div' || tag === 'p' || tag === 'li' || classes.includes('line') || classes.includes('l') || classes.some((c) => /^i\d+$/.test(c)));

    if (isLineBlock && segments.length > 0) {
      if (currentLineHasText()) {
        segments.push({ lineBreak: true, indent: lineIndent });
      } else {
        while (segments.length > 0 && !segments[segments.length - 1].lineBreak && !segments[segments.length - 1].fnRefStart && !segments[segments.length - 1].fnRefEnd && !String(segments[segments.length - 1].text || '').trim()) {
          segments.pop();
        }
        if (segments.length > 0 && segments[segments.length - 1].lineBreak) {
          segments[segments.length - 1].indent = Math.max(segments[segments.length - 1].indent || 0, lineIndent);
        }
      }
    }

    const nextState = {
      em: state.em || ownFlags.em,
      strong: state.strong || ownFlags.strong,
      sc: state.sc || ownFlags.sc,
      code: state.code || ownFlags.code,
      u: state.u || ownFlags.u, mark: state.mark || ownFlags.mark, strike: state.strike || ownFlags.strike, sup: state.sup || ownFlags.sup, sub: state.sub || ownFlags.sub,
      dropcap: state.dropcap || isDcSpan,
      dropcapImage: state.dropcapImage,
      indent: lineIndent,
      inSup: state.inSup || tag === 'sup',
      ruby: state.ruby || (tag === 'ruby' ? readingsOf() : null),
    };
    if (tag === 'rb') state.ruby?.next();

    if (n.children) {
      for (const ch of n.children) walk(ch, nextState);
    }

    if (isLineBlock && currentLineHasText()) {
      segments.push({ lineBreak: true, indent: 0 });
    }
  }

  for (const n of nodeList) {
    walk(n, { em: false, strong: false, sc: false, code: false, dropcap: false, dropcapImage: null, indent: 0, inSup: false });
  }
  const result = normalizeSegmentList(segments, { preserveBreaks, isPreformatted, twoWords: opts.twoWords });
  if (fnHrefs && result.refMarks && result.refMarks.length > 0) {
    fnHrefs.push(...result.refMarks);
  }
  return result;
}

export function extractRichInline(node, opts = {}) {
  return extractRichInlineFromNodes([node], opts);
}

export function extractInlineText(node, opts = {}) {
  return extractRichInline(node, opts).text;
}

export function looksLikeVerseParagraph(pNode, cssHints = null) {
  const brCount = countElements(pNode, (el) => tagName(el) === 'br');
  if (brCount < 2) return false;
  const res = extractRichInline(pNode, { preserveBreaks: true, cssHints });
  const lines = res.text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const avgLen = lines.reduce((sum, l) => sum + l.length, 0) / lines.length;
  let maxLen = 0;
  for (const l of lines) {
    if (l.length > maxLen) maxLen = l.length;
  }
  return avgLen < 95 && maxLen < 160;
}

// ---------- Footnote Extractor (multi-paragraph, lists, tables, pre, bare text) ----------

export function extractFootnoteEntry(fnNode, { sourcePath = '', cssHints = null, extraIds = [], called = '', marks = [] } = {}) {
  const idSet = collectAnchorIds(fnNode);
  if (called) for (const id of trailingIds(fnNode)) idSet.delete(id);   // the name of what comes after it
  for (const eid of extraIds) if (eid) idSet.add(eid);
  const ids = [...idSet];
  const primaryId = getAttr(fnNode, 'id').trim() || ids[0] || '';
  const rawParas = []; // { text, em, strong, sc }
  const calls = [];   // the notes this one calls itself

  const pushInlineRun = (nodes, preserveBreaks = false) => {
    if (!nodes.length) return;
    const r = extractRichInlineFromNodes(nodes, {
      stripBacklinks: true,
      preserveBreaks,
      isPreformatted: preserveBreaks,
      cssHints,
      sourcePath,
      calls,
    });
    if (r.text) rawParas.push(r);
  };

  function walkFnBlocks(n) {
    if (!n || !n.children) return;
    let inlineBuf = [];
    const flushBuf = () => {
      if (inlineBuf.length) {
        pushInlineRun(inlineBuf, false);
        inlineBuf = [];
      }
    };

    for (const ch of n.children) {
      if (ch.type === 'text') {
        inlineBuf.push(ch);
        continue;
      }
      if (!isElement(ch)) continue;
      const t = tagName(ch);
      if (FORBIDDEN_TAGS.has(t)) continue;

      if (!BLOCK_DESCENDANT_TAGS.has(t)) {
        inlineBuf.push(ch);
        continue;
      }

      flushBuf();

      if (t === 'pre') {
        pushInlineRun([ch], true);
      } else if (t === 'table') {
        const tbl = extractTableBlock(ch, { stripBacklinks: true, cssHints, sourcePath });
        if (tbl.block && tbl.block.text) {
          calls.push(...tbl.block.fnHrefs);
          rawParas.push({ text: tbl.block.text, em: [], strong: [], sc: [], ruby: [] });
        } else if (tbl.unwrap) {
          walkFnBlocks(ch);
        }
      } else if (t === 'p' || t === 'dt' || t === 'dd') {
        if (hasBlockDescendant(ch)) walkFnBlocks(ch);
        else pushInlineRun([ch], false);
      } else if (t === 'ul' || t === 'ol' || t === 'dl' || t === 'div' || t === 'section' || t === 'blockquote' || t === 'aside' || t === 'li') {
        if (hasBlockDescendant(ch)) {
          walkFnBlocks(ch);
        } else {
          pushInlineRun([ch], false);
        }
      } else if (HEADING_TAGS.has(t)) {
        pushInlineRun([ch], false);
      }
    }
    flushBuf();
  }

  if (tagName(fnNode) === 'p' && !hasBlockDescendant(fnNode)) {
    pushInlineRun([fnNode], false);
  } else {
    walkFnBlocks(fnNode);
  }

  if (!rawParas.length) return null;

  const shiftRanges = (ranges, delta, newLen) => {
    if (!ranges || !ranges.length) return [];
    const shifted = [];
    for (const [s, e, ...reading] of ranges) {
      const ns = Math.max(0, s - delta);
      const ne = Math.min(newLen, e - delta);
      if (ne > ns) shifted.push([ns, ne, ...reading]);
    }
    return shifted;
  };

  const cutFront = (p, n, text = p.text.slice(n)) => {
    return { text, em: shiftRanges(p.em, n, text.length), strong: shiftRanges(p.strong, n, text.length), sc: shiftRanges(p.sc, n, text.length), ...decorated(p, ranges => shiftRanges(ranges, n, text.length)), ruby: shiftRanges(p.ruby, n, text.length) };
  };
  let mark = '*';
  const first = rawParas[0];
  const calledBy = called ? markAtStart(fnNode, first.text, called) : null;
  let m = first.text.match(/^(\*+|†|‡|§|\[\d+\]|\[\*+\]|\(\d+\)|Footnote\s+\d+:?|\d+[.)])\s+([\s\S]+)$/i);
  // "§ 7 confines it" and "25. Hen. VIII." begin with their own words where the note is called by another sign.
  if (m && marks.length && /^(?:§|\d+[.)])$/.test(m[1]) && !marks.includes(m[1].replace(/[.)]$/, ''))) m = null;
  const byItself = !m && marks.find((x) => x === firstPiece(fnNode).replace(/^[[(]\s*|\s*[\])]$/g, ''));   // "1", in a link or a label of its own, and then the words
  const said = byItself && markAtStart(fnNode, first.text, byItself);
  if (said && first.text.length > said.length) m = [first.text, byItself, first.text.slice(said.length)];
  if (fnNode.noteMark) {   // it stood as a term before it
    mark = fnNode.noteMark;
  } else if (calledBy) {
    mark = called;
    rawParas[0] = cutFront(first, calledBy.length);
    if (!rawParas[0].text && rawParas.length > 1) rawParas.shift();
  } else if (m) {
    mark = m[1].replace(/^Footnote\s+/i, '').replace(/[:.)]+$/, '').replace(/^\[(.*)\]$/, '$1').trim() || '*';
    const newText = m[2].trim();
    const delta = first.text.length - newText.length;
    rawParas[0] = {
      text: newText,
      em: shiftRanges(first.em, delta, newText.length),
      strong: shiftRanges(first.strong, delta, newText.length),
      sc: shiftRanges(first.sc, delta, newText.length),
      ...decorated(first, ranges => shiftRanges(ranges, delta, newText.length)),
      ruby: shiftRanges(first.ruby, delta, newText.length),
    };
  } else if (rawParas.length > 1 && /^(\*+|†|‡|\[\d+\]|\d+[.)]?|Footnote\s+\d+:?)$/i.test(first.text)) {
    mark = first.text.replace(/^Footnote\s+/i, '').replace(/[:.)]+$/, '').replace(/^\[(.*)\]$/, '$1').trim() || '*';
    rawParas.shift();
  } else if (primaryId) {
    const idNum = primaryId.match(/(\d+)$/);
    if (idNum) mark = idNum[1];
  }

  // Gutenberg sets some of its notes in brackets of its own, "[ … ]" or "[Footnote 66: … ]": they are not the book's.
  const wrapped = (calledBy?.returns ? /^\[\s*(?:Footnote\s+\S+?:\s*)?/i : /^\[(?:\s+(?=\S)|\s*$|\s*Footnote\s+\S+?:\s*)/i).exec(rawParas[0]?.text || '');
  if (wrapped) {
    const all = rawParas.map((p) => p.text).join('\n').trimEnd(), closes = bracketEnd(all), last = rawParas.length - 1;
    const shut = closes === all.length - 1 || (all.endsWith(']') && openBrackets(all) < 0);   // a stray "]" inside it does not end it
    if (closes < 0 || shut) {
      if (shut) rawParas[last] = cutFront(rawParas[last], 0, rawParas[last].text.trimEnd().slice(0, -1).trimEnd());
      rawParas[0] = cutFront(rawParas[0], wrapped[0].length);
      if (!rawParas[0].text && last) rawParas.shift();
    }
  }

  if (rawParas.length) {
    const last = rawParas[rawParas.length - 1];
    const trimmed = last.text.replace(/\s*(?:↑|↩|↵|\[return\]|\[back\])$/i, '').trim();
    if (trimmed.length !== last.text.length) {
      last.text = trimmed;
      last.em = normalizeRanges(last.em, trimmed.length);
      last.strong = normalizeRanges(last.strong, trimmed.length);
      last.sc = normalizeRanges(last.sc, trimmed.length);
      for (const k of decorations) if (last[k]) last[k] = normalizeRanges(last[k], trimmed.length);
      last.ruby = normalizeReadings(last.ruby, trimmed.length);
    }
  }

  // The way back to the text, "(return)" before the words of a note, is the file's and not the book's.
  const back = /^\(\s*return\s*\)\s*/i.exec(rawParas[0]?.text || '');
  if (back) rawParas[0] = cutFront(rawParas[0], back[0].length);
  const cleaned = rawParas.filter((p) => p.text.length > 0);
  if (!cleaned.length) return null;

  const hasEm = cleaned.some((p) => p.em.length > 0);
  const hasStrong = cleaned.some((p) => p.strong.length > 0);
  const hasSc = cleaned.some((p) => p.sc.length > 0);
  const hasRuby = cleaned.some((p) => p.ruby.length > 0);

  return {
    htmlId: primaryId,
    allIds: ids,
    sourcePath,
    mark,
    paragraphs: cleaned.map((p) => p.text),
    ...(calls.length ? { calls } : {}),
    ...(hasEm ? { em: cleaned.map((p) => p.em) } : {}),
    ...(hasStrong ? { strong: cleaned.map((p) => p.strong) } : {}),
    ...(hasSc ? { sc: cleaned.map((p) => p.sc) } : {}),
    // A footnote's mark is its label. Keep any highlighted text separately.
    ...Object.fromEntries(decorations.filter(k => cleaned.some(p => p[k]?.length)).map(k => [k === 'mark' ? 'highlight' : k, cleaned.map(p => p[k] || [])])),
    ...(cleaned.some((p) => p._code?.length) ? { _code: cleaned.map((p) => p._code || []) } : {}),
    ...(hasRuby ? { ruby: cleaned.map((p) => p.ruby) } : {}),
  };
}

// ---------- Table Extractor ----------

const cellsOf = (row) => (row.children || []).filter((c) => /^t[dh]$/.test(tagName(c)));
const isSpeaker = (cell) => getEpubType(cell).some((t) => /(?:^|:)persona$/.test(t));
/** The rows of a table that is a play, where most of what is said has a speaker beside it; null when it is another. */
function rowsOfPlay(table) {
  const rows = [];
  (function read(n) { for (const ch of n.children || []) if (tagName(ch) === 'tr') rows.push(ch); else if (/^t(?:head|body|foot)$/.test(tagName(ch))) read(ch); })(table);
  const two = rows.filter((row) => cellsOf(row).filter((c) => extractPlainTextSimple(c).trim()).length > 1);
  return two.length && two.filter((row) => cellsOf(row).some(isSpeaker)).length * 2 > two.length ? rows : null;
}

function extractTableBlock(tableNode, opts) {
  const leads = (el) => tagName(el) === 'a' && /^(?!https?:|mailto:)./i.test(getAttr(el, 'href')) && !/\b(?:noteref|fnanchor)\b/.test(`${getAttr(el, 'epub:type')} ${getAttr(el, 'role')} ${getAttr(el, 'class')}`)
    && !(MARK_RE.test(collapseProseWhitespace(extractPlainTextSimple(el))) && (tagName(el.parent) === 'sup' || countElements(el, (x) => tagName(x) === 'sup') > 0 || NOTE_NAME_RE.test(getAttr(el, 'href').split('#')[1] || '')));   // the mark of a note leads to no chapter
  const linkCount = countElements(tableNode, leads);
  const rowNodes = [], calls = [];
  opts = { ...opts, calls };
  let caption = '';

  function collectRows(n) {
    if (!n || !n.children) return;
    for (const ch of n.children) {
      if (!isElement(ch)) continue;
      const t = tagName(ch);
      if (t === 'caption' && !caption) {
        caption = extractInlineText(ch, opts);
      } else if (t === 'tr') {
        rowNodes.push({ node: ch, inThead: tagName(n) === 'thead' });
      } else if (t === 'thead' || t === 'tbody' || t === 'tfoot') {
        collectRows(ch);
      }
    }
  }
  collectRows(tableNode);

  if (rowNodes.length === 0) return { skip: true };

  // Skip TOC / List-of-Illustrations link grids: line for line something leads into the book. Words to read that have links in them are none.
  const lines = rowNodes.filter(({ node }) => countElements(node, leads) > 0).length, words = rowNodes.reduce((n, { node }) => n + countTextWords(extractPlainTextSimple(node)), 0);
  if (linkCount >= 5 && linkCount >= rowNodes.length && (isInternalLinkOnlyNode(tableNode, Infinity, 0.5) || (lines >= 5 && words <= rowNodes.length * 30))) {
    return { skip: true, links: linkCount };
  }

  const headers = [];
  const rows = [];
  let maxCols = 0;

  for (const { node: tr, inThead } of rowNodes) {
    const cells = (tr.children || []).filter((c) => isElement(c) && (tagName(c) === 'td' || tagName(c) === 'th'));
    if (!cells.length) continue;
    const allTh = inThead || cells.every((c) => tagName(c) === 'th');
    const rowVals = [];
    for (const cell of cells) {
      const txt = extractInlineText(cell, opts);
      const colspan = Math.min(20, Math.max(1, parseInt(getAttr(cell, 'colspan'), 10) || 1));
      rowVals.push(txt);
      for (let k = 1; k < colspan; k++) rowVals.push('');
    }
    if (rowVals.every((v) => !v)) continue;
    if (rowVals.length > maxCols) maxCols = rowVals.length;
    if (allTh && rows.length === 0) {
      headers.push(rowVals);
    } else {
      rows.push(rowVals);
    }
  }

  if (maxCols <= 1 && headers.length === 0) {
    return { unwrap: true };
  }
  if (headers.length === 0 && rows.length === 0) {
    return { skip: true };
  }

  const textLines = [];
  if (caption) textLines.push(caption);
  for (const h of headers) textLines.push(h.filter(Boolean).join(' | '));
  for (const r of rows) textLines.push(r.filter(Boolean).join(' | '));
  const text = textLines.filter(Boolean).join('\n');
  if (!text) return { skip: true };

  return {
    block: {
      kind: 'table',
      caption: caption || '',
      headers,
      rows,
      text,
      fnHrefs: calls,
    },
  };
}

// ---------- Letter Extractor ----------

function extractLetterBlock(node, opts) {
  const { skipNodeSet, cssHints, sourcePath } = opts;
  let dateline = '';
  let salutation = '';
  let signature = '';
  let postscript = '';
  const bodyParas = [];

  function classifyPart(el) {
    const classes = getClasses(el);
    const epubTypes = getEpubType(el);
    const tag = tagName(el);
    const joined = [...classes, ...epubTypes].join(' ');
    if (/\b(dateline|date|place-date)\b/.test(joined)) return 'dateline';
    if (/\b(salutation|greeting|addressee)\b/.test(joined)) return 'salutation';
    if (/\b(signature|valediction|closing|signed|signoff)\b/.test(joined)) return 'signature';
    if (/\b(postscript|ps)\b/.test(joined)) return 'postscript';
    if (tag === 'header') return 'header';
    if (tag === 'footer') return 'footer';
    return 'body';
  }

  function walkLetter(n) {
    if (!n || !n.children) return;
    for (const ch of n.children) {
      if (!isElement(ch)) continue;
      const t = tagName(ch);
      if (FORBIDDEN_TAGS.has(t) || (skipNodeSet && skipNodeSet.has(ch)) || isPgBoilerplateNode(ch)) continue;
      const role = classifyPart(ch);
      if (role === 'header' || role === 'footer') {
        if (hasBlockDescendant(ch, skipNodeSet)) {
          walkLetter(ch);
        } else {
          const r = extractRichInline(ch, { skipNodeSet, fnHrefs: [], cssHints, sourcePath });
          if (r.text) {
            if (role === 'header' && !salutation) salutation = r.text;
            else if (role === 'footer' && !signature) signature = r.text;
            else bodyParas.push(r);
          }
        }
        continue;
      }
      if (role === 'dateline' || role === 'salutation' || role === 'signature' || role === 'postscript') {
        const r = extractRichInline(ch, { skipNodeSet, fnHrefs: [], cssHints, sourcePath });
        if (r.text) {
          if (role === 'dateline') dateline = dateline ? `${dateline}\n${r.text}` : r.text;
          else if (role === 'salutation') salutation = salutation ? `${salutation}\n${r.text}` : r.text;
          else if (role === 'signature') signature = signature ? `${signature}\n${r.text}` : r.text;
          else if (role === 'postscript') postscript = postscript ? `${postscript}\n${r.text}` : r.text;
        }
        continue;
      }
      if (t === 'p' || ((t === 'div' || t === 'blockquote') && !hasBlockDescendant(ch, skipNodeSet))) {
        const fnHrefs = [];
        const r = extractRichInline(ch, { skipNodeSet, fnHrefs, cssHints, sourcePath });
        if (r.text) bodyParas.push(r);
      } else if (hasBlockDescendant(ch, skipNodeSet)) {
        walkLetter(ch);
      }
    }
  }

  walkLetter(node);
  if (!dateline && !salutation && !signature && !bodyParas.length && !postscript) {
    const fallback = extractRichInline(node, { skipNodeSet, fnHrefs: [], cssHints, sourcePath });
    if (!fallback.text) return null;
    bodyParas.push(fallback);
  }

  const parts = [];
  const allEm = [];
  const allStrong = [];
  const allSc = [];
  const allDecorations = {};
  const allRuby = [];
  const shiftedRefs = [];
  let offset = 0;

  const pushPart = (text, ranges = null) => {
    if (!text) return;
    if (parts.length > 0) offset += 2;
    parts.push(text);
    if (ranges) {
      for (const [s, e] of ranges.em || []) allEm.push([offset + s, offset + e]);
      for (const [s, e] of ranges.strong || []) allStrong.push([offset + s, offset + e]);
      appendDecorations(allDecorations, ranges, offset);
      for (const [s, e] of ranges.sc || []) allSc.push([offset + s, offset + e]);
      for (const [s, e, r] of ranges.ruby || []) allRuby.push([offset + s, offset + e, r]);
      for (const rm of ranges.refMarks || []) {
        shiftedRefs.push({
          ...rm,
          at: offset + rm.at,
          markerStart: offset + rm.markerStart,
          markerEnd: offset + rm.markerEnd,
        });
      }
    }
    offset += text.length;
  };

  if (dateline) pushPart(dateline);
  if (salutation) pushPart(salutation);
  for (const bp of bodyParas) pushPart(bp.text, bp);
  if (signature) pushPart(signature);
  if (postscript) pushPart(postscript);

  const fullText = parts.join('\n\n');
  return {
    kind: 'letter',
    text: fullText,
    ...(dateline ? { dateline } : {}),
    ...(salutation ? { salutation } : {}),
    ...(bodyParas.length ? { paragraphs: bodyParas.map((p) => p.text) } : {}),
    ...(signature ? { signature } : {}),
    ...(postscript ? { postscript } : {}),
    em: normalizeRanges(allEm, fullText.length),
    strong: normalizeRanges(allStrong, fullText.length),
    sc: normalizeRanges(allSc, fullText.length),
    ...allDecorations,
    ruby: normalizeReadings(allRuby, fullText.length),
    fnHrefs: shiftedRefs,
  };
}

// ---------- Check if an element is purely an internal TOC link ----------

function isInternalLinkOnlyNode(node, longest = 140, share = 0.7) {
  if (!isElement(node)) return false;
  const full = collapseProseWhitespace(extractPlainTextSimple(node));
  if (!full || full.length > longest) return false;
  const links = [];
  function gatherA(n) {
    if (!n || !isElement(n)) return;
    if (tagName(n) === 'a') { links.push(n); return; }
    if (n.children) for (const ch of n.children) gatherA(ch);
  }
  gatherA(node);
  if (links.length === 0) return false;
  const hasInternalHref = links.some((a) => {
    const h = getAttr(a, 'href').trim();
    return h && !/^(?:https?:|mailto:)/i.test(h);
  });
  if (!hasInternalHref) return false;
  const linkText = collapseProseWhitespace(links.map(extractPlainTextSimple).join(' '));
  return linkText.length >= full.length * share;
}

/** Whether this begins with a link into the book, and goes on: an entry of the contents that says what is in the chapter. */
function beginsWithLink(node) {
  const first = (n) => { for (const ch of n.children || []) { if (isElement(ch) ? tagName(ch) === 'a' && extractPlainTextSimple(ch).trim() : (ch.data || '').trim()) return ch; const inside = isElement(ch) && first(ch); if (inside) return inside; } return null; };
  const a = first(node); return !!a && isElement(a) && !!getAttr(a, 'href') && !/^(?:https?:|mailto:)/i.test(getAttr(a, 'href').trim());
}

/** The anchor that the first link in here leads to. */
function anchorLedTo(node) {
  if (tagName(node) === 'a') return getAttr(node, 'href').split('#')[1] || '';
  for (const ch of node.children || []) { const to = isElement(ch) && anchorLedTo(ch); if (to) return to; }
  return '';
}

// ---------- Files that name nothing ----------

function adopt(parent, kids) {
  kids.forEach((k, i) => { k.parent = parent; k.prev = kids[i - 1] || null; k.next = kids[i + 1] || null; });
  parent.children = kids;
}
function made(like, name, kids, attribs = {}) {
  const el = { ...like, name, attribs, children: [] };
  adopt(el, kids);
  return el;
}
const isBlank = (n) => (n.type === 'text' ? !/[^\s\u00a0]/.test(n.data || '') : n.type === 'comment');
const pushedIn = (n) => n.type === 'text' && /^\s*\u00a0[\s\u00a0]+[^\s\u00a0]/.test(n.data || '');   // it begins with hard spaces, as with a tab

const heard = (n) => (n.like ? n.nodes.some(heard) : n.type === 'text' ? !isBlank(n) : isElement(n) && (tagName(n) === 'img' || (n.children || []).some(heard)));
const breaksIn = (n) => (n.like ? n.nodes.some(breaksIn) : isElement(n) && (tagName(n) === 'br' || (n.children || []).some(breaksIn)));
/** What stands in a heap of text, parted where a line is left empty: [nodes]. An element that is parted itself is in it as { like, nodes, attribs }. */
function heaps(kids, indents) {
  const out = []; let run = [], breaks = [];
  const flush = () => { if (run.length) out.push(run); run = []; breaks = []; };
  for (const k of kids) {
    const tag = isElement(k) ? tagName(k) : '';
    if (tag === 'br' || (breaks.length && isBlank(k))) { breaks.push(k); continue; }
    const lines = breaks.filter((b) => isElement(b)).length;
    if (lines > 1 || (lines && indents && pushedIn(k))) flush(); else run.push(...breaks);
    breaks = [];
    const inner = tag && !hasBlockDescendant(k) && /^(?:span|font|b|i|em|strong|big|small|a)$/.test(tag) ? heaps(k.children || [], indents) : [];
    if (inner.length < 2) { run.push(k); continue; }
    inner.forEach((nodes, i) => { const { id, ...rest } = k.attribs || {}; if (i) flush(); run.push({ like: k, nodes, attribs: i ? rest : k.attribs }); });
  }
  flush();
  // An anchor by itself, or the white between two elements, is no paragraph: it stays with the words after it.
  const said = []; let quiet = [];
  for (const nodes of out) if (nodes.some(heard)) { said.push([...quiet, ...nodes]); quiet = []; } else quiet.push(...nodes);
  if (quiet.length && said.length) said.at(-1).push(...quiet);
  return said;
}
/** Where a file parts its paragraphs with empty lines, or pushes them in with hard spaces, in one heap of text, each is a
 *  paragraph. The lines of a poem stay together, a note (`notes`: those that were found) stays one, and a table as it is.
 *  Gives back what it has parted. */
function partHeaps(node, cssHints, notes, out = []) {
  if (notes.has(node) || isVerseElement(node) || isFootnoteContainerNode(node) || isFootnotesWrapperNode(node) || tagName(node) === 'table') return out;
  if (/^(?:p|div|section|article|center|blockquote|body)$/.test(tagName(node)) && countElements(node, (el) => tagName(el) === 'br')) {
    const own = (node.children || []).some((k) => isElement(k) && BLOCK_DESCENDANT_TAGS.has(tagName(k))), verse = !own && looksLikeVerseParagraph(node, cssHints);
    const parts = [];   // blocks as they are, and what stands between two of them
    for (const k of node.children || []) if (isElement(k) && BLOCK_DESCENDANT_TAGS.has(tagName(k))) parts.push({ raw: [k] }); else { if (!parts.at(-1)?.open) parts.push({ raw: [], open: true }); parts.at(-1).raw.push(k); }
    for (const p of parts) p.runs = p.open ? heaps(p.raw, !verse) : [];
    // Lines that stand loose between two blocks are a paragraph of lines, as they would be in one of their own.
    const lines = (run) => { const at = run.findIndex(breaksIn); return at >= 0 && run.slice(0, at + 1).some(heard) && run.slice(at).some(heard); };
    for (const p of parts) p.apart = p.runs.length > 1 || (own && tagName(node) !== 'p' && p.runs.length === 1 && lines(p.runs[0]));
    const parted = parts.some((p) => p.apart), stanzas = verse && parts.some((p) => p.runs.some((run) => run.some(breaksIn)));
    if (parted && !stanzas) {
      const { id, ...like } = node.attribs || {}, real = (n) => (n.like ? made(n.like, n.like.name, n.nodes.map(real), n.attribs) : n);
      adopt(node, parts.flatMap((p) => (p.apart ? p.runs.map((run) => made(node, 'p', run.map(real), tagName(node) === 'p' ? like : {})) : p.raw)));
      if (tagName(node) === 'p') node.name = 'div';
      out.push(node);
    }
  }
  for (const k of node.children || []) if (isElement(k) && !FORBIDDEN_TAGS.has(tagName(k))) partHeaps(k, cssHints, notes, out);
  return out;
}

const NOTE_TERM_RE = /^[[(]?\s*(\d{1,5}[a-z]?|[*†‡§]{1,5}|[a-z])\s*[\])]?[.:]?$/i;
/** Notes that stand in a list of terms, their mark as the term and their words as what it means, are a list of notes. Where
 *  nothing around the list says that they are, the links to it have to: each is written as a note is called, or can be gone
 *  back to from there. A list that says what A, B and x stand for is none, whatever leads to it. */
function notesAmongTerms(node, callsOf, within = false) {
  for (const el of node.children || []) {
    if (!isElement(el) || FORBIDDEN_TAGS.has(tagName(el))) continue;
    const here = within || isFootnotesWrapperNode(el);
    if (tagName(el) !== 'dl') { notesAmongTerms(el, callsOf, here); continue; }
    const kids = (el.children || []).filter(isElement), terms = kids.filter((k) => tagName(k) === 'dt');
    if (!terms.length || kids[0] !== terms[0] || kids.some((k, i) => !/^d[td]$/.test(tagName(k)) || (tagName(k) === 'dt' && (!NOTE_TERM_RE.test(extractPlainTextSimple(k).trim()) || !kids[i + 1] || tagName(kids[i + 1]) !== 'dd')))) continue;
    const calls = here ? [] : terms.flatMap((k) => [...collectAnchorIds(k)].flatMap((id) => callsOf(id).map((c) => c.raised || NOTE_NAME_RE.test(id) || (c.id && leadsBack(el, c.id)))));
    if (!here && !(calls.length && calls.every(Boolean))) continue;
    const notes = [];
    for (const k of kids) {
      if (tagName(k) === 'dt') { notes.push(made(k, 'li', [], { ...k.attribs })); notes.at(-1).term = k; continue; }
      const li = notes.at(-1), first = !li.children.length;   // the names its mark had stay with the note
      const names = first ? [...collectAnchorIds(li.term)].filter((id) => id !== getAttr(li, 'id').trim()).map((id) => made(li.term, 'a', [], { id })) : [];
      adopt(li, [...li.children, ...names, made(k, 'div', k.children || [], k.attribs)]);
    }
    for (const li of notes) { li.noteMark = NOTE_TERM_RE.exec(extractPlainTextSimple(li.term).trim())[1]; li.attribs.class = `${getAttr(li, 'class')} footnote`.trim(); delete li.term; }
    adopt(el, notes);
    el.name = 'ol'; if (!here) el.attribs = { ...el.attribs, class: `${getAttr(el, 'class')} footnotes`.trim() };
  }
}

// ---------- Main HTML/XHTML Document Extractor ----------

export function extractHtmlDocument(html, {
  sourcePath = '',
  cssHints = null,
  resolveImage = null,
  defaultDir = '',
  defaultLang = '',
  budget = null,
  lists = false, // whether to say where a list was left out that only leads into the book: { kind: 'list', had: its anchors }
  noteCalls = new Map(),   // collectNoteCalls of the whole book, from who puts the notes beside their words afterwards
  timesInBook = null,      // how often a word stands in the whole book, where this is one file of several
  isWord = () => true,     // whether there is such a word; who does not know says yes, and a first letter stays with what follows it
} = {}) {
  const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true, withStartIndices: true });
  assertSafeDomDepth(doc, IMPORT_LIMITS.maxDomDepth, sourcePath || 'HTML document');
  const mergedCss = collectInlineStyles(doc, cssHints || createEmptyCssHints());

  function chargeBudget(blocksDelta, charsDelta) {
    if (!budget) return;
    budget.blocks += blocksDelta;
    budget.chars += charsDelta;
    if (budget.blocks > budget.maxBlocks) {
      throw httpError(
        413,
        `EPUB exceeds maximum extracted block count (${budget.maxBlocks}).`
      );
    }
    if (budget.chars > budget.maxChars) {
      throw httpError(
        413,
        `EPUB exceeds maximum extracted text size (${budget.maxChars} characters).`
      );
    }
  }
  const htmlEl = findFirstTag(doc, 'html');
  const body = findFirstTag(doc, 'body') || doc;

  const docLang = getLang(body) || getLang(htmlEl) || defaultLang || '';
  const docDir = getNodeDirection(body, mergedCss, getNodeDirection(htmlEl, mergedCss, defaultDir || ''));
  const headEl = findFirstTag(doc, 'head');
  const titleEl = headEl ? findFirstTag(headEl, 'title') : findFirstTag(doc, 'title');
  const docTitle = titleEl ? collapseProseWhitespace(extractPlainTextSimple(titleEl)) : '';
  const bodyEpubTypes = getEpubType(body);
  const bodyClasses = getClasses(body);

  let counted = null;
  const times = (word) => {
    if (timesInBook) return timesInBook(word);
    if (!counted) {
      counted = new Map(); const said = [];
      (function hear(n) { for (const c of n.children || []) if (c.type === 'text') said.push(c.data); else if (isElement(c) && !FORBIDDEN_TAGS.has(tagName(c))) { const apart = /^(?:div|p|h\d|li|td|br)$/.test(tagName(c)) ? ' ' : ''; said.push(apart); hear(c); said.push(apart); } })(body);
      for (const [w] of said.join('').toLowerCase().matchAll(/[\p{L}’']+/gu)) counted.set(w, (counted.get(w) || 0) + 1);
    }
    return counted.get(word.toLowerCase()) || 0;
  };
  // "A" before "LARGE" is a word of its own: the book has "large" elsewhere, and there is no "alarge", in it or in the
  // language. Where both could be, "ALONG" and "A LONG", nothing is changed.
  const twoWords = (letter, word) => /^[AIOÀY]$/u.test(letter) && times(word) > 1 && !times(letter + word) && !isWord((letter + word).toLowerCase());

  notesAmongTerms({ children: [body] }, (id) => noteCalls.get(`${sourcePath.toLowerCase()}#${id}`) || []);

  // Step 1: Collect all footnote nodes (carrying preceding empty anchor IDs like `<p><a id="linknote-1"/></p>`!)
  const footnoteNodeSet = new Set();
  const footnoteByNode = new Map();
  const footnoteEntries = [];
  const footnoteById = new Map();
  let domCounter = 0;

  function registerFootnote(node, extraIds = [], called = '') {
    const marks = [...collectAnchorIds(node), ...extraIds].flatMap((id) => (noteCalls.get(`${sourcePath.toLowerCase()}#${id}`) || []).map((c) => c.mark));
    const entry = extractFootnoteEntry(node, { sourcePath, cssHints: mergedCss, extraIds, called, marks });
    if (entry) {
      const fnChars = entry.paragraphs.reduce((sum, p) => sum + p.length, 0);
      chargeBudget(entry.paragraphs.length, fnChars);
      entry.domOrder = ++domCounter;
      if (node.noteMark) entry.called = true;   // its mark is known, so it can be taken out of the text whatever it is, "a" or "1a"
      footnoteEntries.push(entry);
      footnoteByNode.set(node, entry);
      for (const aid of entry.allIds) {
        footnoteById.set(aid, entry);
      }
    }
    return entry;
  }

  const isCalled = (id) => noteCalls.has(`${sourcePath.toLowerCase()}#${id}`);
  // A note that opens a bracket and does not close it goes on in the paragraphs after it, up to the one that does.
  const taken = new Set(), namesAfter = new Map();   // a note -> the names at its end, which are those of what follows
  function restOfNote(node) {
    const plain = (n) => collapseProseWhitespace(extractPlainTextSimple(n)), text = plain(node);
    const front = /^\S{1,8}\s*(?:\(\s*return\s*\))?\s*(?=\[(?:\s|$|Footnote))/i.exec(text);
    let open = front ? openBrackets(text.slice(front[0].length)) : 0;
    if (open <= 0) return [];
    const rest = [];
    for (let n = node.next; n && rest.length < 12; n = n.next) {
      if (n.type === 'text' ? n.data.trim() : isElement(n) && !/^(?:p|div|blockquote|pre|ul|ol|br)$/.test(tagName(n))) return [];
      if (!isElement(n)) continue;
      const next = trailingIds(n);
      if (countElements(n, (el) => HEADING_TAGS.has(tagName(el))) || isPgBoilerplateNode(n) || [...collectAnchorIds(n)].some((id) => !next.includes(id) && isCalled(id))) return [];
      rest.push(n);
      open += openBrackets(plain(n));
      if (open <= 0) return plain(n).endsWith(']') ? rest : [];
    }
    return [];
  }

  // And where a break was forgotten, the text goes on in the paragraph of the note, after its bracket: it is text again.
  function textAfterNote(node) {
    const kids = node.children || [], parts = kids.map(extractPlainTextSimple), whole = parts.join('');
    const front = tagName(node) === 'p' && NOTE_FRONT_RE.exec(whole), end = front ? bracketEnd(whole, front[0].length) : -1;
    if (end < 0) return null;
    const after = whole.slice(end + 1);
    if (collapseProseWhitespace(after).length < 60 || !/^\s*["“‘']?\p{Lu}/u.test(after)) return null;
    if (/\]\s*$/.test(after) && openBrackets(after) < 0) return null;   // the bracket that was closed too early is closed again: all of it is the note
    let i = 0, from = 0;
    while (from + parts[i].length <= end) from += parts[i++].length;
    if (kids[i].type !== 'text') return null;
    const text = { ...node, attribs: {}, children: [{ ...kids[i], data: kids[i].data.slice(end + 1 - from) }, ...kids.slice(i + 1)] };
    node.children = [...kids.slice(0, i), { ...kids[i], data: kids[i].data.slice(0, end + 1 - from) }];
    return text;
  }

  function collectFootnotesInChildren(parent, idsBefore = []) {
    if (!parent || !parent.children) return;
    let pendingAnchorIds = [...idsBefore], trailing = [];

    for (const ch of parent.children) {
      if (ch.type === 'text') {
        if (ch.data && ch.data.trim()) pendingAnchorIds = [];
        continue;
      }
      if (!isElement(ch)) continue;
      if (footnoteNodeSet.has(ch) && !taken.has(ch)) { pendingAnchorIds = []; trailing = namesAfter.get(ch) || []; continue; }   // found the first time
      const tag = tagName(ch);
      if (FORBIDDEN_TAGS.has(tag) || isPgBoilerplateNode(ch)) {
        pendingAnchorIds = [];
        continue;
      }

      if (isFootnoteContainerNode(ch)) {
        footnoteNodeSet.add(ch);
        registerFootnote(ch, pendingAnchorIds);
        pendingAnchorIds = [];
        continue;
      }

      if (isFootnotesWrapperNode(ch)) {
        footnoteNodeSet.add(ch);
        // What only holds several notes together is no note: each of those in it is one.
        const within = new Set(), holds = (el) => !isFootnoteContainerNode(el) && /^(?:div|section|aside)$/.test(tagName(el)) && countElements(el, isFootnoteContainerNode) > 1;
        const apart = (el) => { footnoteNodeSet.add(el); return (el.children || []).filter(isElement).flatMap((kid) => { if (el !== ch && !isFootnoteContainerNode(kid)) within.add(kid); return holds(kid) ? apart(kid) : [kid]; }); };
        const kids = [];
        for (const kid of apart(ch)) {   // the second paragraph of a note may say that it goes on
          const on = getClasses(kid).includes('cont') || (within.has(kid) && tagName(kid) === 'p' && !collectAnchorIds(kid).size);
          if (on && kids.length && /^(?:p|div|aside)$/.test(tagName(kids.at(-1)))) { footnoteNodeSet.add(kid); footnoteNodeSet.add(kids.at(-1)); kids.push({ ...ch, name: 'div', attribs: { class: 'footnote' }, children: [kids.pop(), kid] }); } else kids.push(kid);
        }
        let wrapperPending = [...pendingAnchorIds];
        pendingAnchorIds = [];
        for (const kid of kids) {
          const kt = tagName(kid);
          if (HEADING_TAGS.has(kt) || kt === 'hr') continue;
          if (kt === 'ol' || kt === 'ul') {
            footnoteNodeSet.add(kid);
            for (const li of (kid.children || []).filter((c) => isElement(c) && tagName(c) === 'li')) {
              footnoteNodeSet.add(li);
              registerFootnote(li, wrapperPending);
              wrapperPending = [];
            }
          } else {
            const kText = collapseProseWhitespace(extractPlainTextSimple(kid));
            const kIds = [...collectAnchorIds(kid)];
            if (!kText && kIds.length > 0) {
              wrapperPending.push(...kIds);
              footnoteNodeSet.add(kid);
            } else {
              footnoteNodeSet.add(kid);
              registerFootnote(kid, wrapperPending);
              wrapperPending = [];
            }
          }
        }
        continue;
      }

      if (taken.has(ch)) { namesAfter.set(ch, trailing = trailingIds(ch)); continue; }
      const before = [...trailing, ...pendingAnchorIds], called = calledNoteMark(ch, before, noteCalls, sourcePath);
      trailing = noteCalls.size ? trailingIds(ch) : [];
      if (called) {
        const text = textAfterNote(ch), more = text ? [] : restOfNote(ch);
        if (text) { parent.children.splice(parent.children.indexOf(ch) + 1, 0, text); trailing = []; }
        namesAfter.set(ch, trailing);
        for (const x of [ch, ...more]) footnoteNodeSet.add(x);
        for (const x of more) taken.add(x);
        const entry = registerFootnote(more.length ? { ...ch, name: 'div', attribs: { id: getAttr(ch, 'id') }, children: [ch, ...more] } : ch, before, called);
        if (entry) {
          entry.called = true;
          footnoteByNode.set(ch, entry);
        }
        pendingAnchorIds = [];
        continue;
      }

      // Check if this sibling is an empty anchor wrapper like `<p><a id="linknote-1"/></p>` or `<a id="linknote-1"/>`
      const ownText = collapseProseWhitespace(extractPlainTextSimple(ch));
      const ownIds = [...collectAnchorIds(ch)];
      if (!ownText && ownIds.length > 0 && countElements(ch, (el) => tagName(el) === 'img') === 0) {
        pendingAnchorIds.push(...ownIds);
        continue;
      }

      pendingAnchorIds = [];
      collectFootnotesInChildren(ch, before.filter(isCalled));
    }
  }

  // Handle `<body epub:type="endnotes">` directly if body itself is the footnotes wrapper
  if (isFootnotesWrapperNode(body)) {
    let bodyPending = [];
    for (const kid of (body.children || []).filter(isElement)) {
      const kt = tagName(kid);
      if (HEADING_TAGS.has(kt) || kt === 'hr' || FORBIDDEN_TAGS.has(kt) || isPgBoilerplateNode(kid)) continue;
      if (kt === 'ol' || kt === 'ul') {
        footnoteNodeSet.add(kid);
        for (const li of (kid.children || []).filter((c) => isElement(c) && tagName(c) === 'li')) {
          footnoteNodeSet.add(li);
          registerFootnote(li, bodyPending);
          bodyPending = [];
        }
      } else if (isFootnoteContainerNode(kid)) {
        footnoteNodeSet.add(kid);
        registerFootnote(kid, bodyPending);
        bodyPending = [];
      } else {
        const kText = collapseProseWhitespace(extractPlainTextSimple(kid));
        const kIds = [...collectAnchorIds(kid)];
        if (!kText && kIds.length > 0) {
          bodyPending.push(...kIds);
        } else {
          collectFootnotesInChildren(kid);
          bodyPending = [];
        }
      }
    }
  } else {
    collectFootnotesInChildren(body);
  }
  // Only now, so that a note of several paragraphs is one. In a heap of text there can be notes too, each now by itself.
  for (const heap of partHeaps(body, mergedCss, footnoteNodeSet)) collectFootnotesInChildren(heap);

  // Step 2: Walk DOM in document order
  const items = [];
  const boilerplateTexts = [];
  let pendingIds = new Set();

  function flushPendingIds(extraIds) {
    const out = new Set(pendingIds);
    pendingIds = new Set();
    if (extraIds) {
      for (const id of extraIds) out.add(id);
    }
    return [...out];
  }

  // The names at the end of a note go to the words after it, when no other note has them.
  const passNames = (node) => { for (const id of namesAfter.get(node) || []) if (!footnoteById.has(id)) pendingIds.add(id); };

  const FIG_CONTAINER_CLASS_RE =
    /^(?:fig|figure|illus|illustration|image|img|picture|photo|figcenter|figleft|figright|wp-caption|thumb|thumbinner|captioned-image-container|image-wrapper|image-container|figure-wrap|figure-wrapper|fig-wrap|plate|imgcenter)$/;
  const EXPLICIT_CAPTION_CLASS_RE =
    /^(?:caption|figcap|figcaption|wp-caption-text|image-caption|img-caption|photo-caption|figure-caption|fig-caption|media-caption|thumbcaption|gallery-caption|caption-text|subcaption|illus-caption|p-caption)$/;
  const INNER_FIG_CAPTION_CLASS_RE = /^(?:title|legend)$/;
  const CAPTION_LABEL_RE =
    /^(?:fig(?:ure|\.)?\s*(?:\d+|[IVXLCDM]+\b|[:.—–-])|plate\s*(?:\d+|[IVXLCDM]+\b|[:.—–-])|illus(?:tration|\.)?\s*(?:\d+|[IVXLCDM]+\b|[:.—–-])|frontispiece\b|photo(?:graph)?\s*(?:by|credit|:)|courtesy\s+of\b|credit\s*:|source\s*:)/i;

  const countCaptionWords = (s) => {
    const trimmed = String(s || '').trim();
    if (!trimmed) return 0;
    const latin = trimmed.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
    const cjk = trimmed.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g) || [];
    return latin.length + cjk.length;
  };

  function isExplicitCaptionNode(node, insideFigure = false) {
    if (!isElement(node)) return false;
    if (tagName(node) === 'figcaption') return true;
    const cls = getClasses(node);
    return cls.some((c) => EXPLICIT_CAPTION_CLASS_RE.test(c) || (insideFigure && INNER_FIG_CAPTION_CLASS_RE.test(c)));
  }

  function isFigureContainerNode(node) {
    if (!isElement(node)) return false;
    const tag = tagName(node);
    if (tag === 'figure') return true;
    if (tag !== 'div' && tag !== 'section') return false;
    return getClasses(node).some((c) => FIG_CONTAINER_CLASS_RE.test(c));
  }

  function containsNonDropcapImage(node) {
    if (!node || !isElement(node)) return false;
    const t = tagName(node);
    if (FORBIDDEN_TAGS.has(t) || isPgBoilerplateNode(node) || footnoteNodeSet.has(node)) return false;
    if (t === 'img' || t === 'svg') {
      const info = getImageSrcFromNode(node, mergedCss);
      return Boolean(info && !info.isDropcap);
    }
    for (const ch of node.children || []) {
      if (isElement(ch) && containsNonDropcapImage(ch)) return true;
    }
    return false;
  }

  function mergeRichParts(parts) {
    const nonEmpty = parts.filter((p) => p && p.text);
    if (nonEmpty.length === 0) {
      return { text: '', em: [], strong: [], sc: [], ruby: [], fnHrefs: [] };
    }
    if (nonEmpty.length === 1) return nonEmpty[0];
    let text = '';
    const em = [];
    const strong = [];
    const sc = [];
    const ruby = [];
    const fnHrefs = [];
    for (let i = 0; i < nonEmpty.length; i++) {
      const p = nonEmpty[i];
      if (i > 0) text += ' ';
      const off = text.length;
      text += p.text;
      for (const [s, e] of p.em || []) em.push([off + s, off + e]);
      for (const [s, e] of p.strong || []) strong.push([off + s, off + e]);
      for (const [s, e] of p.sc || []) sc.push([off + s, off + e]);
      for (const [s, e, r] of p.ruby || []) ruby.push([off + s, off + e, r]);
      for (const rm of p.fnHrefs || []) {
        fnHrefs.push({
          ...rm,
          at: off + rm.at,
          markerStart: off + rm.markerStart,
          markerEnd: off + rm.markerEnd,
        });
      }
    }
    return {
      text,
      em: normalizeRanges(em, text.length),
      strong: normalizeRanges(strong, text.length),
      sc: normalizeRanges(sc, text.length),
      ruby: normalizeReadings(ruby, text.length),
      fnHrefs,
    };
  }

  // Extracts rich text across block boundaries (e.g. `<figcaption><p>A.</p><p>B.</p></figcaption>`)
  // joining separate paragraphs with a single space instead of gluing them together.
  function extractBlockSeparatedRich(nodes) {
    const parts = [];
    const extractFrom = (list) => {
      let inlineBuf = [];
      const flushBuf = () => {
        if (!inlineBuf.length) return;
        const fnHrefs = [];
        const r = extractRichInlineFromNodes(inlineBuf, {
          preserveBreaks: false,
          skipNodeSet: footnoteNodeSet,
          fnHrefs,
          cssHints: mergedCss,
          sourcePath,
          resolveImage,
        });
        inlineBuf = [];
        if (r.text) parts.push({ ...r, fnHrefs });
      };
      for (const ch of list || []) {
        if (ch.type === 'text') {
          inlineBuf.push(ch);
          continue;
        }
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct) || isPgBoilerplateNode(ch) || footnoteNodeSet.has(ch)) continue;
        const isTableCellOrRow =
          ct === 'tbody' || ct === 'thead' || ct === 'tfoot' || ct === 'tr' || ct === 'td' || ct === 'th' || ct === 'caption';
        if (!BLOCK_DESCENDANT_TAGS.has(ct) && !isTableCellOrRow && !hasBlockDescendant(ch, footnoteNodeSet)) {
          inlineBuf.push(ch);
          continue;
        }
        flushBuf();
        if (hasBlockDescendant(ch, footnoteNodeSet) || ct === 'tbody' || ct === 'thead' || ct === 'tfoot' || ct === 'tr') {
          extractFrom(ch.children);
        } else {
          const fnHrefs = [];
          const r = extractRichInline(ch, {
            preserveBreaks: false,
            skipNodeSet: footnoteNodeSet,
            fnHrefs,
            cssHints: mergedCss,
            sourcePath,
            resolveImage,
          });
          if (r.text) parts.push({ ...r, fnHrefs });
        }
      }
      flushBuf();
    };
    extractFrom(nodes);
    return { ...mergeRichParts(parts), blockCount: parts.length };
  }

  function pushTextItem(item, node, curDir, curLang) {
    chargeBudget(1, item.text ? item.text.length : 0);
    const nodeDir = node ? getNodeDirection(node, mergedCss, curDir) : curDir;
    const nodeLang = (node && isElement(node) ? getLang(node) : '') || curLang;
    const effectiveDir = nodeDir || detectDirection(item.text, '', nodeLang || docLang);
    if (effectiveDir === 'rtl' || (curDir && effectiveDir !== curDir)) {
      item.dir = effectiveDir;
    }
    if (nodeLang && nodeLang !== docLang) {
      item.lang = nodeLang;
    }
    items.push(item);
  }

  function emitImageInfo(info, caption, ids, node, curDir, curLang, { inQuote = false } = {}) {
    if (!info) return;
    const capObj =
      caption && typeof caption === 'object'
        ? caption
        : { text: String(caption || ''), em: [], strong: [], sc: [], ruby: [], fnHrefs: [] };
    const asset = resolveImage ? resolveImage(info.src, sourcePath) : null;
    if (!asset) {
      // A picture that cannot be had (including a saved web page dropped without its files) still leaves its caption.
      if (capObj.text) {
        pushTextItem({
          kind: inQuote ? 'quote' : 'p',
          text: capObj.text,
          em: capObj.em || [],
          strong: capObj.strong || [],
          sc: capObj.sc || [],
          ruby: capObj.ruby || [],
          ids,
          fnHrefs: capObj.fnHrefs || [],
        }, node, curDir, curLang);
      }
      return;
    }
    const cap = capObj.text || info.title || '';
    pushTextItem({
      kind: 'image',
      src: asset.src,
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {}),
      alt: info.alt || '',
      caption: cap,
      text: cap || info.alt || '',
      ids,
    }, node, curDir, curLang);
  }

  function hasOnlySimpleTextBlocks(node) {
    if (!isElement(node)) return false;
    const t = tagName(node);
    if (t !== 'p' && t !== 'div' && t !== 'span' && t !== 'figcaption' && t !== 'td' && t !== 'th') return false;
    if (isVerseElement(node) || isLetterElement(node) || isTocNavNode(node)) return false;
    for (const ch of node.children || []) {
      if (!isElement(ch)) continue;
      const ct = tagName(ch);
      if (FORBIDDEN_TAGS.has(ct) || isPgBoilerplateNode(ch) || footnoteNodeSet.has(ch)) continue;
      if (BLOCK_DESCENDANT_TAGS.has(ct)) {
        if (!hasOnlySimpleTextBlocks(ch)) return false;
      }
    }
    return true;
  }

  function hasInlineImageInProse(node) {
    let textSinceBreak = false;
    let imgAfterText = false;
    let foundMidLine = false;
    const scan = (n) => {
      if (!n || foundMidLine) return;
      if (n.type === 'text') {
        if (n.data && n.data.trim()) {
          if (imgAfterText) {
            foundMidLine = true;
            return;
          }
          textSinceBreak = true;
        }
        return;
      }
      if (!isElement(n)) return;
      const t = tagName(n);
      if (FORBIDDEN_TAGS.has(t) || isPgBoilerplateNode(n) || footnoteNodeSet.has(n)) return;
      if (t === 'br' || BLOCK_DESCENDANT_TAGS.has(t) || t === 'tr' || t === 'td' || t === 'th' || t === 'caption') {
        textSinceBreak = false;
        imgAfterText = false;
        if (t !== 'br') {
          for (const ch of n.children || []) scan(ch);
          textSinceBreak = false;
          imgAfterText = false;
        }
        return;
      }
      if (t === 'img' || t === 'svg') {
        const info = getImageSrcFromNode(n, mergedCss);
        if (info && !info.isDropcap && textSinceBreak) {
          imgAfterText = true;
        }
        return;
      }
      for (const ch of n.children || []) scan(ch);
    };
    scan(node);
    return foundMidLine;
  }

  function tryEmitFigureOrImage(node, curDir, curLang, { inQuote = false, emitFallbackNode = null, extraIds = null, forceContainer = false } = {}) {
    const tag = tagName(node);
    const isFigContainer = forceContainer || isFigureContainerNode(node);

    if (!isFigContainer && tag !== 'img' && tag !== 'svg') return false;

    if (tag === 'img' || tag === 'svg') {
      const info = getImageSrcFromNode(node, mergedCss);
      if (!info || info.isDropcap) return true;
      const own = collectAnchorIds(node);
      if (extraIds) for (const id of extraIds) own.add(id);
      const ids = flushPendingIds(own);
      emitImageInfo(info, '', ids, node, curDir, curLang, { inQuote });
      return true;
    }

    if (!containsNonDropcapImage(node)) return false;

    const entries = [];
    function collectFigEntries(parent) {
      let looseInline = [];
      const flushLoose = () => {
        if (!looseInline.length) return;
        const textCheck = collapseProseWhitespace(looseInline.map(extractPlainTextSimple).join(''));
        if (textCheck) {
          entries.push({ kind: 'inline', nodes: looseInline, node: parent });
        }
        looseInline = [];
      };

      for (const ch of parent.children || []) {
        if (ch.type === 'text') {
          looseInline.push(ch);
          continue;
        }
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct) || isPgBoilerplateNode(ch)) continue;
        if (footnoteNodeSet.has(ch)) {
          flushLoose();
          const entry =
            footnoteByNode.get(ch) ||
            (getAttr(ch, 'id').trim() && footnoteById.get(getAttr(ch, 'id').trim())) ||
            footnoteEntries.find((e) => e.allIds.some((x) => collectAnchorIds(ch).has(x)));
          if (entry) entries.push({ kind: 'fn-inline', fnEntry: entry, node: ch });
          continue;
        }
        if (ct === 'img' || ct === 'svg') {
          const info = getImageSrcFromNode(ch, mergedCss);
          if (info && !info.isDropcap) {
            flushLoose();
            entries.push({ kind: 'img', info, node: ch });
          }
          continue;
        }
        if (isExplicitCaptionNode(ch, true) && !containsNonDropcapImage(ch)) {
          flushLoose();
          entries.push({ kind: 'caption', node: ch });
          continue;
        }
        if (ct === 'table' || ct === 'tbody' || ct === 'thead' || ct === 'tfoot' || ct === 'tr') {
          flushLoose();
          if (containsNonDropcapImage(ch)) {
            entries.push({ kind: 'barrier' });
            collectFigEntries(ch);
          } else if (ct === 'table') {
            entries.push({ kind: 'block', node: ch });
          } else {
            collectFigEntries(ch);
          }
          continue;
        }
        if (ct === 'td' || ct === 'th' || ct === 'caption') {
          flushLoose();
          if (containsNonDropcapImage(ch)) {
            entries.push({ kind: 'barrier' });
            collectFigEntries(ch);
          } else {
            entries.push({ kind: 'block', node: ch });
          }
          continue;
        }
        if (containsNonDropcapImage(ch) && (hasBlockDescendant(ch, footnoteNodeSet) || !hasInlineImageInProse(ch))) {
          flushLoose();
          entries.push({ kind: 'barrier' });
          collectFigEntries(ch);
          continue;
        }
        if (!BLOCK_DESCENDANT_TAGS.has(ct)) {
          looseInline.push(ch);
          continue;
        }
        flushLoose();
        entries.push({ kind: 'block', node: ch });
      }
      flushLoose();
    }
    collectFigEntries(node);

    if (!entries.some((e) => e.kind === 'img')) return false;

    const own = collectAnchorIds(node);
    if (extraIds) for (const id of extraIds) own.add(id);
    let containerIds = flushPendingIds(own);
    const takeContainerIds = (fallbackNode) => {
      if (containerIds) {
        const res = containerIds;
        containerIds = null;
        return res;
      }
      return fallbackNode ? [...collectAnchorIds(fallbackNode)] : [];
    };

    const inspectUnmarkedCandidate = (entry) => {
      if (!entry) return null;
      if (entry.kind === 'inline') {
        const rich = extractBlockSeparatedRich(entry.nodes);
        if (!rich.text || isPgLicenseText(rich.text) || rich.fnHrefs.length > 0) return null;
        const sentences = (rich.text.match(/[.!?]["”’')]*\s+["“‘'(]*\p{Lu}/gu) || []).length + 1;
        return { rich, text: rich.text, chars: rich.text.length, words: countCaptionWords(rich.text), sentences, blockCount: 1 };
      }
      if (entry.kind === 'block') {
        if (!hasOnlySimpleTextBlocks(entry.node)) return null;
        const rich = extractBlockSeparatedRich([entry.node]);
        if (!rich.text || isPgLicenseText(rich.text) || rich.fnHrefs.length > 0 || rich.blockCount > 2) return null;
        const sentences = (rich.text.match(/[.!?]["”’')]*\s+["“‘'(]*\p{Lu}/gu) || []).length + 1;
        return { rich, text: rich.text, chars: rich.text.length, words: countCaptionWords(rich.text), sentences, blockCount: rich.blockCount };
      }
      return null;
    };

    const entryHasVisibleText = (entry) => {
      if (entry.kind === 'inline') return Boolean(extractBlockSeparatedRich(entry.nodes).text);
      if (entry.kind === 'block') return Boolean(collapseProseWhitespace(extractPlainTextSimple(entry.node)));
      return false;
    };

    // Unmarked text right under a picture becomes its caption only when it plainly is one;
    // when uncertain (long prose, 3+ blocks, headings/lists/tables, or footnote-bearing text),
    // it stays an ordinary paragraph in reading order so nothing a book says is lost.
    const pickUnmarkedCaption = (startIdx) => {
      const trailingIndices = [];
      for (let j = startIdx; j < entries.length; j++) {
        const ej = entries[j];
        if (ej.kind === 'img' || ej.kind === 'caption' || ej.kind === 'barrier') break;
        if (ej.kind === 'fn-inline') continue;
        if (!entryHasVisibleText(ej)) continue;
        trailingIndices.push(j);
      }
      if (trailingIndices.length === 0) return { endIdx: startIdx - 1, rich: null };

      const c0 = inspectUnmarkedCandidate(entries[trailingIndices[0]]);
      if (!c0) return { endIdx: startIdx - 1, rich: null };

      const isExplicitLabel = CAPTION_LABEL_RE.test(c0.text);
      if (isExplicitLabel && c0.chars <= 350 && c0.words <= 55) {
        if (trailingIndices.length === 2) {
          const c1 = inspectUnmarkedCandidate(entries[trailingIndices[1]]);
          if (
            c1 &&
            c0.blockCount + c1.blockCount <= 2 &&
            c1.chars <= 80 &&
            c1.words <= 12 &&
            c0.chars + 1 + c1.chars <= 350 &&
            c0.words + c1.words <= 55
          ) {
            return { endIdx: trailingIndices[1], rich: mergeRichParts([c0.rich, c1.rich]) };
          }
        }
        return { endIdx: trailingIndices[0], rich: c0.rich };
      }

      if (trailingIndices.length === 1) {
        if (c0.chars <= 200 && c0.words <= 32 && c0.sentences <= 2) {
          return { endIdx: trailingIndices[0], rich: c0.rich };
        }
        return { endIdx: startIdx - 1, rich: null };
      }

      if (trailingIndices.length === 2) {
        const c1 = inspectUnmarkedCandidate(entries[trailingIndices[1]]);
        if (
          c1 &&
          c0.blockCount + c1.blockCount <= 2 &&
          c0.chars <= 140 &&
          c0.words <= 22 &&
          c0.sentences <= 2 &&
          c1.chars <= 80 &&
          c1.words <= 12 &&
          c1.sentences <= 1 &&
          c0.chars + 1 + c1.chars <= 200 &&
          c0.words + c1.words <= 32
        ) {
          return { endIdx: trailingIndices[1], rich: mergeRichParts([c0.rich, c1.rich]) };
        }
      }

      return { endIdx: startIdx - 1, rich: null };
    };

    const emitFallbackEntry = (entry) => {
      if (entry.kind === 'fn-inline') {
        items.push({ kind: 'fn-inline', fnEntry: entry.fnEntry });
        return;
      }
      if (entry.kind === 'inline') {
        if (inQuote) {
          const rich = extractBlockSeparatedRich(entry.nodes);
          if (rich.text && !isPgLicenseText(rich.text)) {
            pushTextItem({
              kind: 'quote',
              text: rich.text,
              em: rich.em,
              strong: rich.strong,
              sc: rich.sc,
              ...decorated(rich),
              ruby: rich.ruby,
              ids: takeContainerIds(null),
              fnHrefs: rich.fnHrefs,
            }, entry.node, curDir, curLang);
          } else if (rich.text && isPgLicenseText(rich.text)) {
            boilerplateTexts.push(rich.text);
          }
        } else {
          if (containerIds) {
            for (const id of containerIds) pendingIds.add(id);
            containerIds = null;
          }
          emitLooseInlineNodes(entry.nodes, entry.node, curDir, curLang);
        }
        return;
      }
      if (entry.kind === 'block') {
        if (containerIds) {
          for (const id of containerIds) pendingIds.add(id);
          containerIds = null;
        }
        if (emitFallbackNode) emitFallbackNode(entry.node);
        else walk(entry.node, curDir, curLang);
      }
    };

    const hasExplicitCaption = entries.some((e) => e.kind === 'caption');
    let leadingExplicitCaps = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.kind === 'barrier') continue;
      if (entry.kind === 'caption') {
        // Explicit `<figcaption>` / `.caption` immediately preceding an image attaches to that image.
        const hasUpcomingImg = entries.slice(i + 1).some((e) => e.kind === 'img');
        const capRich = extractBlockSeparatedRich([entry.node]);
        if (hasUpcomingImg) {
          if (capRich.text) leadingExplicitCaps.push(capRich);
        } else if (capRich.text) {
          pushTextItem({
            kind: inQuote ? 'quote' : 'p',
            text: capRich.text,
            em: capRich.em,
            strong: capRich.strong,
            sc: capRich.sc,
            ...decorated(capRich),
            ruby: capRich.ruby,
            ids: takeContainerIds(entry.node),
            fnHrefs: capRich.fnHrefs,
          }, entry.node, curDir, curLang);
        }
        continue;
      }

      if (entry.kind === 'img') {
        const capParts = [...leadingExplicitCaps];
        leadingExplicitCaps = [];
        let j = i + 1;
        while (j < entries.length && entries[j].kind === 'caption') {
          const capRich = extractBlockSeparatedRich([entries[j].node]);
          if (capRich.text) capParts.push(capRich);
          j++;
        }
        if (capParts.length > 0) {
          emitImageInfo(entry.info, mergeRichParts(capParts), takeContainerIds(entry.node), entry.node, curDir, curLang, { inQuote });
          i = j - 1;
        } else if (!hasExplicitCaption) {
          const picked = pickUnmarkedCaption(i + 1);
          emitImageInfo(entry.info, picked.rich || '', takeContainerIds(entry.node), entry.node, curDir, curLang, { inQuote });
          if (picked.endIdx >= i + 1) i = picked.endIdx;
        } else {
          emitImageInfo(entry.info, '', takeContainerIds(entry.node), entry.node, curDir, curLang, { inQuote });
        }
        continue;
      }

      if (leadingExplicitCaps.length > 0) {
        const mergedLead = mergeRichParts(leadingExplicitCaps);
        leadingExplicitCaps = [];
        if (mergedLead.text) {
          pushTextItem({
            kind: inQuote ? 'quote' : 'p',
            text: mergedLead.text,
            em: mergedLead.em,
            strong: mergedLead.strong,
            sc: mergedLead.sc,
            ...decorated(mergedLead),
            ruby: mergedLead.ruby,
            ids: takeContainerIds(null),
            fnHrefs: mergedLead.fnHrefs,
          }, node, curDir, curLang);
        }
      }
      emitFallbackEntry(entry);
    }

    if (leadingExplicitCaps.length > 0) {
      const mergedLead = mergeRichParts(leadingExplicitCaps);
      if (mergedLead.text) {
        pushTextItem({
          kind: inQuote ? 'quote' : 'p',
          text: mergedLead.text,
          em: mergedLead.em,
          strong: mergedLead.strong,
          sc: mergedLead.sc,
          ...decorated(mergedLead),
          ruby: mergedLead.ruby,
          ids: takeContainerIds(null),
          fnHrefs: mergedLead.fnHrefs,
        }, node, curDir, curLang);
      }
    }

    return true;
  }

  function emitSingleVerseNode(node, isPre, curDir, curLang) {
    const fnHrefs = [];
    const rich = extractRichInline(isPre ? partsInOrder(node) : node, {
      preserveBreaks: true,
      isPreformatted: isPre,
      skipNodeSet: footnoteNodeSet,
      fnHrefs,
      cssHints: mergedCss,
      sourcePath,
      resolveImage,
    });
    const ids = flushPendingIds(collectAnchorIds(node));
    if (!rich.text) return;
    if (isPgLicenseText(rich.text)) {
      boilerplateTexts.push(rich.text);
      return;
    }

    const lineObjs = rich.lines || rich.text.split('\n').map((t) => ({ text: t, indent: 0 }));
    const groups = [];
    let curGroup = [];
    for (const l of lineObjs) {
      if (!l.text) {
        if (curGroup.length) { groups.push(curGroup); curGroup = []; }
      } else {
        curGroup.push(l);
      }
    }
    if (curGroup.length) groups.push(curGroup);

    let cursor = 0;
    for (let gi = 0; gi < groups.length; gi++) {
      const grp = groups[gi];
      const grpText = grp.map((l) => l.text).join('\n');
      const startPos = rich.text.indexOf(grpText, cursor);
      const sOff = startPos >= 0 ? startPos : cursor;
      const eOff = sOff + grpText.length;
      cursor = eOff;

      const sliceRange = (arr) =>
        (arr || [])
          .filter(([s, e]) => e > sOff && s < eOff)
          .map(([s, e, ...reading]) => [Math.max(0, s - sOff), Math.min(grpText.length, e - sOff), ...reading]);
      const sliceRefs = (arr) =>
        (arr || [])
          .filter((rm) => rm.markerStart >= sOff && rm.markerEnd <= eOff)
          .map((rm) => ({
            ...rm,
            at: Math.max(0, Math.min(grpText.length, rm.at - sOff)),
            markerStart: Math.max(0, Math.min(grpText.length, rm.markerStart - sOff)),
            markerEnd: Math.max(0, Math.min(grpText.length, rm.markerEnd - sOff)),
          }));

      pushTextItem({
        kind: 'verse',
        text: grpText,
        lines: grp,
        em: sliceRange(rich.em),
        strong: sliceRange(rich.strong),
        sc: sliceRange(rich.sc),
        ...decorated(rich, sliceRange),
        ruby: sliceRange(rich.ruby),
        ids: gi === 0 ? ids : [],
        fnHrefs: sliceRefs(fnHrefs),
      }, node, curDir, curLang);
    }
  }

  const isOfTheText = (n) => !footnoteNodeSet.has(n) && !isPgBoilerplateNode(n) && !isTocNavNode(n);

  // Poem / verse container: preserves child headings, dedications, and separate stanza blocks!
  function emitVerseContainer(node, curDir, curLang) {
    const isPre = tagName(node) === 'pre';
    if (isPre || isStanzaContainer(node)) {
      emitSingleVerseNode(node, isPre, curDir, curLang);
      return;
    }

    // Check if the poem container has structured block children (headings, stanzas, <p> stanzas, dedications)
    const directElements = (node.children || []).filter(isElement);
    const hasStructuredKids = directElements.some((ch) => {
      const ct = tagName(ch);
      return HEADING_TAGS.has(ct) || isStanzaContainer(ch) || ct === 'p' || ct === 'header' || ct === 'footer' || ct === 'blockquote' || ct === 'section';
    });

    if (!hasStructuredKids) {
      emitSingleVerseNode(node, false, curDir, curLang);
      return;
    }

    // Walk poem children cleanly in document order
    let looseInline = [];
    const flushLoose = () => {
      if (!looseInline.length) return;
      const fnHrefs = [];
      const rich = extractRichInlineFromNodes(looseInline, {
        preserveBreaks: true,
        skipNodeSet: footnoteNodeSet,
        fnHrefs,
        cssHints: mergedCss,
        sourcePath,
        resolveImage,
      });
      looseInline = [];
      if (rich.text && !isPgLicenseText(rich.text)) {
        pushTextItem({
          kind: 'verse',
          text: rich.text,
          lines: rich.lines,
          em: rich.em,
          strong: rich.strong,
          sc: rich.sc,
          ...decorated(rich),
          ruby: rich.ruby,
          ids: flushPendingIds(),
          fnHrefs,
        }, node, curDir, curLang);
      }
    };

    const isLine = isPoemOfLines(node) ? isLineLong : isVerseLine;
    let poemEnd = -1;
    for (const [at, ch] of (node.children || []).entries()) {
      if (at <= poemEnd) continue;
      const poem = isElement(ch) && isLine(ch) && poemOfLines(node.children, at, isOfTheText, isLine);
      if (poem) {
        flushLoose();
        for (const stanza of poem.stanzas) emitSingleVerseNode(stanza, false, curDir, curLang);
        poemEnd = poem.end;
        continue;
      }
      if (ch.type === 'text') {
        if (ch.data && (ch.data.trim() || looseInline.length)) looseInline.push(ch);   // the space between two words that are set apart is kept
        continue;
      }
      if (!isElement(ch)) continue;
      const ct = tagName(ch);
      if (FORBIDDEN_TAGS.has(ct) || isPgBoilerplateNode(ch) || footnoteNodeSet.has(ch)) continue;

      if (!BLOCK_DESCENDANT_TAGS.has(ct)) {
        looseInline.push(ch);
        continue;
      }

      flushLoose();

      if (HEADING_TAGS.has(ct)) {
        emitHeading(ch, curDir, curLang);
      } else if (ct === 'header' || ct === 'footer') {
        walkContainerChildren(ch, curDir, curLang);
      } else if (isStanzaContainer(ch)) {
        emitSingleVerseNode(ch, false, curDir, curLang);
      } else if (ct === 'p') {
        const cls = getClasses(ch);
        const epTypes = getEpubType(ch);
        const isProseIntro =
          cls.some((c) => /^(dedication|epigraph|note|headnote|subtitle|author|attribution|date)$/.test(c)) ||
          epTypes.some((t) => /dedication|epigraph/.test(t));
        const brCount = countElements(ch, (el) => tagName(el) === 'br');
        const spanLineCount = countElements(ch, (el) => getClasses(el).some((c) => /^(line|l|i\d+)$/.test(c)));
        if (isProseIntro && brCount === 0 && spanLineCount === 0) {
          emitParagraphOrLeaf(ch, curDir, curLang);
        } else {
          // Inside a poem (`epub:type="z3998:poem"` or `.poem`), each `<p>` is a stanza!
          emitSingleVerseNode(ch, false, curDir, curLang);
        }
      } else if (ct === 'div' || ct === 'section') {
        emitVerseContainer(ch, curDir, curLang);
      } else {
        walk(ch, curDir, curLang);
      }
    }
    flushLoose();
  }

  // A part can have a name alone, without "Part" in the words of its heading.
  const namedParts = new WeakSet();
  function partHeading(node) {
    for (let el = node; isElement(el); el = el.parent) {
      const types = getEpubType(el);
      if (types.includes('part') || getAttr(el, 'role') === 'doc-part') {
        if (namedParts.has(el)) return false;
        namedParts.add(el);
        return true;
      }
      if (types.includes('chapter') || getAttr(el, 'role') === 'doc-chapter') break;
    }
    return false;
  }
  function chapterHeading(node) {
    for (let el = node; isElement(el); el = el.parent) {
      const types = getEpubType(el);
      if (types.includes('chapter') || getAttr(el, 'role') === 'doc-chapter') return true;
      if (types.includes('part') || getAttr(el, 'role') === 'doc-part') break;
    }
    return false;
  }

  function emitHeading(node, curDir, curLang) {
    const tag = tagName(node);
    const level = parseInt(tag.slice(1), 10) || 2;
    const ids = flushPendingIds(collectAnchorIds(node));

    // Check for embedded vignette image + caption inside heading (e.g. pg1342 `<h2><img/><span class="caption">...</span>CHAPTER II</h2>`)
    const headingImgs = [];
    let headingCap = '';
    let leftOut = false; // the place of a picture, in an e-book that is given out without its pictures
    function scanHeadingMedia(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (/^img_/.test(getAttr(ch, 'id')) && ct === 'span') leftOut = true;
        if (ct === 'img' || ct === 'svg') {
          const info = getImageSrcFromNode(ch, mergedCss);
          if (info && !info.isDropcap) headingImgs.push(info);
        } else if (getClasses(ch).some((c) => /^(caption|figcap|figcaption)$/.test(c))) {
          const cap = extractInlineText(ch, { skipNodeSet: footnoteNodeSet, cssHints: mergedCss, sourcePath });
          if (cap) headingCap = headingCap ? `${headingCap} ${cap}` : cap;
        } else {
          scanHeadingMedia(ch);
        }
      }
    }
    scanHeadingMedia(node);

    const fnHrefs = [];
    const rich = extractRichInline(node, {
      skipNodeSet: footnoteNodeSet,
      fnHrefs,
      cssHints: mergedCss,
      sourcePath,
      resolveImage,
      skipCaptionNodes: headingImgs.length > 0 || leftOut,
    });

    if (rich.text) {
      pushTextItem({
        kind: 'h',
        ...(partHeading(node) && { partHeading: true }),
        ...(chapterHeading(node) && { chapterHeading: true }),
        tag,
        level,
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        ...decorated(rich),
        ruby: rich.ruby,
        ids,
        fnHrefs,
        ...(isInternalLinkOnlyNode(node) ? { isLinkOnly: true, sinceContents: true, to: anchorLedTo(node) } : {}),
        ...(headingCap && (headingImgs.length || leftOut) ? { captioned: true } : {}),
      }, node, curDir, curLang);
    }
    if (leftOut && !headingImgs.length && headingCap) pushTextItem({ kind: 'p', text: headingCap, em: [], strong: [], sc: [], ids: rich.text ? [] : ids, fnHrefs: [] }, node, curDir, curLang);

    // Emit any vignette illustration that was nested inside the heading as a proper image block right after the heading
    for (let i = 0; i < headingImgs.length; i++) {
      emitImageInfo(headingImgs[i], i === headingImgs.length - 1 ? headingCap : '', rich.text ? [] : ids, node, curDir, curLang);
    }
  }

  function emitBlockquote(node, curDir, curLang) {
    const ownIds = collectAnchorIds(node);
    const childBlocks = [];
    let attribution = '';

    function gather(n) {
      if (!n || !n.children) return;
      let loose = [];
      const flushLoose = () => {
        if (loose.length) {
          childBlocks.push({ type: 'quote', nodes: loose, node: n });
          loose = [];
        }
      };
      let poemEnd = -1;
      for (const [at, ch] of n.children.entries()) {
        if (at <= poemEnd) continue;
        if (ch.type === 'text') {
          if (ch.data && (ch.data.trim() || loose.length)) loose.push(ch);
          continue;
        }
        const poem = isElement(ch) && isVerseLine(ch) && poemOfLines(n.children, at, isOfTheText);
        if (poem) {
          flushLoose();
          childBlocks.push(...poem.stanzas.map((stanza) => ({ type: 'verse', node: stanza })));
          poemEnd = poem.end;
          continue;
        }
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct) || footnoteNodeSet.has(ch) || isPgBoilerplateNode(ch) || isTocNavNode(ch)) continue;
        if (!BLOCK_DESCENDANT_TAGS.has(ct)) {
          if (ct === 'tbody' || ct === 'thead' || ct === 'tfoot' || ct === 'tr') {
            flushLoose();
            gather(ch);
            continue;
          }
          if (ct === 'td' || ct === 'th' || ct === 'caption') {
            flushLoose();
            if (hasBlockDescendant(ch, footnoteNodeSet)) {
              gather(ch);
            } else if (containsNonDropcapImage(ch) && !collapseProseWhitespace(extractPlainTextSimple(ch))) {
              childBlocks.push({ type: 'figure', node: ch });
            } else {
              childBlocks.push({ type: 'quote', node: ch });
            }
            continue;
          }
          if (containsNonDropcapImage(ch) && !collapseProseWhitespace(extractPlainTextSimple(ch)) && loose.length === 0) {
            const hasSiblingText = (n.children || []).some(
              (s) => s !== ch && (s.type === 'text' ? Boolean(s.data && s.data.trim()) : isElement(s) && !BLOCK_DESCENDANT_TAGS.has(tagName(s)) && Boolean(collapseProseWhitespace(extractPlainTextSimple(s))))
            );
            if (!hasSiblingText) {
              childBlocks.push({ type: 'figure', node: ch });
              continue;
            }
          }
          loose.push(ch);
          continue;
        }
        flushLoose();
        const cls = getClasses(ch);
        if (
          ct === 'footer' ||
          cls.some((c) => /^(attribution|author|source|cite|epigraph-source)$/.test(c))
        ) {
          const att = extractInlineText(ch, { skipNodeSet: footnoteNodeSet, cssHints: mergedCss, sourcePath });
          if (att) attribution = attribution ? `${attribution} — ${att}` : att;
          continue;
        }
        if (ct === 'hr') {
          childBlocks.push({ type: 'break', node: ch });
        } else if (isFigureContainerNode(ch) && containsNonDropcapImage(ch)) {
          childBlocks.push({ type: 'figure', node: ch });
        } else if (ct === 'table') {
          const tbl = extractTableBlock(ch, {
            skipNodeSet: footnoteNodeSet,
            cssHints: mergedCss,
            sourcePath,
          });
          if (tbl.block) {
            childBlocks.push({ type: 'table', block: tbl.block, node: ch });
          } else if (tbl.unwrap) {
            gather(ch);
          } else if (tbl.skip && !isInternalLinkOnlyNode(ch, Infinity, 0.5)) {
            gather(ch);
          }
        } else if (HEADING_TAGS.has(ct)) {
          childBlocks.push({ type: 'quote', node: ch, isHeading: true });
        } else if (isVerseElement(ch)) {
          childBlocks.push({ type: 'verse', node: ch });
        } else if (ct === 'p') {
          if (hasBlockDescendant(ch, footnoteNodeSet)) {
            gather(ch);
          } else if (containsNonDropcapImage(ch) && !collapseProseWhitespace(extractPlainTextSimple(ch))) {
            childBlocks.push({ type: 'figure', node: ch });
          } else {
            childBlocks.push({ type: looksLikeVerseParagraph(ch, mergedCss) ? 'verse' : 'quote', node: ch });
          }
        } else if (ct === 'ul' || ct === 'ol' || ct === 'dl') {
          gather(ch);
        } else if (hasBlockDescendant(ch, footnoteNodeSet)) {
          gather(ch);
        } else if (containsNonDropcapImage(ch) && !collapseProseWhitespace(extractPlainTextSimple(ch))) {
          childBlocks.push({ type: 'figure', node: ch });
        } else {
          childBlocks.push({ type: 'quote', node: ch });
        }
      }
      flushLoose();
    }
    gather(node);

    const hadTocChildren = countElements(node, (el) => isTocNavNode(el)) > 0;
    if (hadTocChildren && childBlocks.length === 0) return;

    if (childBlocks.length > 0) {
      let pendingOwnIds = ownIds;
      const takeFirstIds = (cb) => {
        if (pendingOwnIds) {
          const res = flushPendingIds(pendingOwnIds);
          pendingOwnIds = null;
          return res;
        }
        return flushPendingIds(cb.nodes ? [] : collectAnchorIds(cb.node));
      };

      let lastEmitted = null;
      const emitQuotedSubnode = (subNode) => {
        const subBlocks = [];
        const saved = childBlocks.slice();
        childBlocks.length = 0;
        gather({ children: [subNode] });
        subBlocks.push(...childBlocks);
        childBlocks.length = 0;
        childBlocks.push(...saved);
        for (const sb of subBlocks) emitOneChild(sb);
      };

      const emitQuotedChildren = (parentNode) => {
        const subBlocks = [];
        const saved = childBlocks.slice();
        childBlocks.length = 0;
        gather(parentNode);
        subBlocks.push(...childBlocks);
        childBlocks.length = 0;
        childBlocks.push(...saved);
        for (const sb of subBlocks) emitOneChild(sb);
      };

      const emitOneChild = (cb) => {
        if (cb.type === 'break') {
          const ids = takeFirstIds(cb);
          chargeBudget(1, 0);
          const brItem = { kind: 'break', text: '', ids };
          items.push(brItem);
          lastEmitted = brItem;
          return;
        }
        if (cb.type === 'figure') {
          const first = pendingOwnIds;
          pendingOwnIds = null;
          const beforeLen = items.length;
          const handled = tryEmitFigureOrImage(cb.node, curDir, curLang, {
            inQuote: true,
            emitFallbackNode: emitQuotedSubnode,
            extraIds: first,
            forceContainer: true,
          });
          if (!handled) {
            if (first) pendingOwnIds = first;
            if (hasBlockDescendant(cb.node, footnoteNodeSet)) {
              emitQuotedChildren(cb.node);
            } else {
              emitOneChild({ type: 'quote', node: cb.node });
            }
          } else if (items.length > beforeLen) {
            lastEmitted = items[items.length - 1];
          }
          return;
        }
        if (cb.type === 'table') {
          const ids = takeFirstIds(cb);
          const tblItem = { ...cb.block, ids };
          pushTextItem(tblItem, cb.node, curDir, curLang);
          lastEmitted = tblItem;
          return;
        }
        const fnHrefs = [];
        const preserveBreaks = cb.type === 'verse';
        const rich = cb.nodes
          ? extractRichInlineFromNodes(cb.nodes, { preserveBreaks, skipNodeSet: footnoteNodeSet, fnHrefs, cssHints: mergedCss, sourcePath, resolveImage })
          : extractRichInline(cb.node, { preserveBreaks, isPreformatted: tagName(cb.node) === 'pre', skipNodeSet: footnoteNodeSet, fnHrefs, cssHints: mergedCss, sourcePath, resolveImage });
        const ids = takeFirstIds(cb);
        if (!rich.text) return;
        if (isPgLicenseText(rich.text)) {
          boilerplateTexts.push(rich.text);
          return;
        }
        const strongRanges = cb.isHeading ? [[0, rich.text.length]] : rich.strong;
        const item = {
          kind: cb.type,
          text: rich.text,
          ...(cb.type === 'verse' && rich.lines ? { lines: rich.lines } : {}),
          em: rich.em,
          strong: strongRanges,
          sc: rich.sc,
          ...decorated(rich),
          ruby: rich.ruby,
          ...(rich.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
          ...(rich.lineHyphenAt ? { lineHyphenAt: rich.lineHyphenAt } : {}),
          ids,
          fnHrefs,
        };
        pushTextItem(item, cb.node, curDir, curLang);
        lastEmitted = item;
      };

      for (const cb of childBlocks) {
        emitOneChild(cb);
      }

      if (attribution) {
        if (lastEmitted && lastEmitted.kind === 'quote') {
          lastEmitted.attribution = attribution;
        } else if (lastEmitted) {
          pushTextItem({
            kind: 'quote',
            text: attribution,
            em: [],
            strong: [],
            sc: [],
            ruby: [],
            ids: [],
            fnHrefs: [],
          }, node, curDir, curLang);
        }
      }
      return;
    }

    const fnHrefs = [];
    const rich = extractRichInline(node, {
      preserveBreaks: false,
      skipNodeSet: footnoteNodeSet,
      fnHrefs,
      cssHints: mergedCss,
      sourcePath,
      resolveImage,
    });
    const ids = flushPendingIds(ownIds);
    if (!rich.text) return;
    if (isPgLicenseText(rich.text)) {
      boilerplateTexts.push(rich.text);
      return;
    }
    pushTextItem({
      kind: 'quote',
      text: rich.text,
      em: rich.em,
      strong: rich.strong,
      sc: rich.sc,
      ...decorated(rich),
      ruby: rich.ruby,
      ...(rich.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
      ...(rich.lineHyphenAt ? { lineHyphenAt: rich.lineHyphenAt } : {}),
      ...(attribution ? { attribution } : {}),
      ids,
      fnHrefs,
    }, node, curDir, curLang);
  }

  function emitParagraphOrLeaf(node, curDir, curLang) {
    // Check for non-dropcap embedded images inside a paragraph
    const imgs = [];
    let sawLeadingText = false;
    function findImgs(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (ch.type === 'text') {
          if (ch.data && ch.data.trim()) sawLeadingText = true;
          continue;
        }
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct)) continue;
        // Skip dropcap containers completely when looking for standalone illustrations!
        if (isDropcapNode(ch, mergedCss)) {
          sawLeadingText = true;
          continue;
        }
        if (ct === 'img' || ct === 'svg') {
          const info = getImageSrcFromNode(ch, mergedCss);
          if (info && !info.isDropcap) {
            // Also skip 1-letter alt dropcap image at the very start of a paragraph
            if (!sawLeadingText && /^[A-Za-z]$/.test(info.alt)) {
              sawLeadingText = true;
              continue;
            }
            imgs.push(info);
          }
        } else {
          findImgs(ch);
        }
      }
    }
    findImgs(node);

    const fnHrefs = [];
    const pageAnchors = [];
    const isVerse = getClasses(node).includes('line-block') || looksLikeVerseParagraph(node, mergedCss);
    const rich = extractRichInline(node, {
      preserveBreaks: isVerse,
      skipNodeSet: footnoteNodeSet,
      fnHrefs,
      cssHints: mergedCss,
      sourcePath,
      resolveImage,
      pageAnchors,
      twoWords,
    });
    const ids = flushPendingIds(collectAnchorIds(node));

    if (imgs.length > 0 && resolveImage) {
      const onlyImg = !rich.text || rich.text.length < 3;
      if (onlyImg) {
        for (let i = 0; i < imgs.length; i++) {
          emitImageInfo(imgs[i], '', i === 0 ? ids : [], node, curDir, curLang);
        }
        return;
      }
      for (let i = 0; i < imgs.length; i++) {
        emitImageInfo(imgs[i], '', [], node, curDir, curLang);
      }
    }

    if (!rich.text) return;
    if (isPgLicenseText(rich.text)) {
      boilerplateTexts.push(rich.text);
      return;
    }

    const nodeClasses = getClasses(node);
    const isBreakClass = nodeClasses.some((c) => /^(asterism|scene-break|scenebreak|tb|thought-break|separator|ornament|dinkus)$/.test(c));
    const isBreakText = /^(?:\*(?:\s*\*){2,}|⁂|•(?:\s*•){2,}|—(?:\s*—){2,}|~(?:\s*~){2,}|§|\.(?:\s*\.){2,}|-{3,}|_{3,})$/.test(rich.text);
    if (isBreakText || (isBreakClass && rich.text.length <= 16)) {
      pushTextItem({ kind: 'break', text: rich.text, ids }, node, curDir, curLang);
      return;
    }

    const leads = isInternalLinkOnlyNode(node) ? { isLinkOnly: true, to: anchorLedTo(node) } : lists && beginsWithLink(node) ? { beginsWithLink: true } : {};

    if (isVerse) {
      const lineObjs = rich.lines || rich.text.split('\n').map((t) => ({ text: t, indent: 0 }));
      pushTextItem({
        kind: 'verse',
        text: rich.text,
        lines: lineObjs,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        ...decorated(rich),
        ruby: rich.ruby,
        ids,
        fnHrefs,
        ...leads,
        ...(pageAnchors.length ? { pageLabel: pageAnchors[0] } : {}),
      }, node, curDir, curLang);
    } else {
      pushTextItem({
        kind: 'p',
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        ...decorated(rich),
        ruby: rich.ruby,
        ...(rich.dropcap ? { dropcap: rich.dropcap } : {}),
        ...(rich.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
        ...(rich.lineHyphenAt ? { lineHyphenAt: rich.lineHyphenAt } : {}),
        ids,
        fnHrefs,
        ...leads,
        ...(pageAnchors.length ? { pageLabel: pageAnchors[0] } : {}),
      }, node, curDir, curLang);
    }
  }

  // Emit loose inline nodes (text, <em>, <a>, <br>, etc.) found directly inside <body>, <div>, <li>, etc.
  // Splits on double <br><br> into separate paragraphs so nothing outside a <p> is ever dropped!
  function emitLooseInlineNodes(nodes, parentNode, curDir, curLang) {
    if (!nodes.length) return;
    const chunks = [[]];
    let consecutiveBr = 0;
    for (const n of nodes) {
      if (isElement(n) && tagName(n) === 'br') {
        consecutiveBr++;
        if (consecutiveBr >= 2) {
          chunks.push([]);
          consecutiveBr = 0;
        } else {
          chunks[chunks.length - 1].push(n);
        }
      } else {
        if (n.type !== 'text' || (n.data && n.data.trim())) {
          consecutiveBr = 0;
        }
        chunks[chunks.length - 1].push(n);
      }
    }

    for (const chunk of chunks) {
      if (!chunk.length) continue;
      // Extract any standalone images inside loose inline nodes
      for (const ch of chunk) {
        if (isElement(ch) && (tagName(ch) === 'img' || tagName(ch) === 'svg')) {
          const info = getImageSrcFromNode(ch, mergedCss);
          if (info && !info.isDropcap) {
            emitImageInfo(info, '', flushPendingIds(collectAnchorIds(ch)), ch, curDir, curLang);
          }
        }
      }
      const fnHrefs = [];
      const rich = extractRichInlineFromNodes(chunk, {
        preserveBreaks: false,
        skipNodeSet: footnoteNodeSet,
        fnHrefs,
        cssHints: mergedCss,
        sourcePath,
        resolveImage,
        twoWords,
      });
      if (!rich.text) continue;
      if (isPgLicenseText(rich.text)) {
        boilerplateTexts.push(rich.text);
        continue;
      }
      const chunkIds = new Set();
      for (const ch of chunk) collectAnchorIds(ch, chunkIds);
      pushTextItem({
        kind: 'p',
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        ...decorated(rich),
        ruby: rich.ruby,
        ...(rich.dropcap ? { dropcap: rich.dropcap } : {}),
        ...(rich.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
        ...(rich.lineHyphenAt ? { lineHyphenAt: rich.lineHyphenAt } : {}),
        ids: flushPendingIds(chunkIds),
        fnHrefs,
      }, parentNode, curDir, curLang);
    }
  }

  // A play that is set as a table, who speaks beside what is said: each speech is a paragraph, or lines of verse, of its own,
  // and begins with the name.
  function emitPlay(rows, curDir, curLang) {
    const alone = (name, row, dir, lang) => pushTextItem({ kind: 'p', text: name.text, em: [], strong: [], sc: [[0, name.text.length]], ruby: [], ids: flushPendingIds(), fnHrefs: name.fnHrefs }, row, dir, lang);
    for (const row of rows) {
      const id = getAttr(row, 'id').trim(); if (id) pendingIds.add(id);
      let name = null;
      for (const cell of cellsOf(row)) {
        if (isSpeaker(cell)) {
          const fnHrefs = [], rich = extractRichInline(cell, { skipNodeSet: footnoteNodeSet, fnHrefs, cssHints: mergedCss, sourcePath, resolveImage });
          for (const known of collectAnchorIds(cell)) pendingIds.add(known);
          if (rich.text && name) alone(name, row, curDir, curLang);   // two who speak at once
          if (rich.text) name = { text: rich.text, fnHrefs };
          continue;
        }
        const from = items.length, dir = getNodeDirection(cell, mergedCss, curDir), lang = getLang(cell) || curLang;
        if (isVerseElement(cell)) emitVerseContainer(cell, dir, lang);
        else if (hasBlockDescendant(cell, footnoteNodeSet)) walkContainerChildren(cell, dir, lang);
        else emitParagraphOrLeaf(cell, dir, lang);
        const said = items[from];
        if (!name || !said) continue;
        if (said.kind === 'p' || said.kind === 'verse') {
          const front = `${name.text}\u2003`, on = front.length;
          said.text = front + said.text;
          if (said.lines) said.lines = said.lines.map((l, i) => (i ? l : { ...l, text: front + l.text }));
          for (const k of ['em', 'strong', 'sc', 'ruby', ...decorations]) if (said[k]) said[k] = said[k].map(([s, e, ...more]) => [s + on, e + on, ...more]);
          said.sc = [[0, name.text.length], ...(said.sc || [])];
          said.fnHrefs = [...name.fnHrefs, ...(said.fnHrefs || []).map((ref) => ({ ...ref, at: ref.at + on, markerStart: ref.markerStart + on, markerEnd: ref.markerEnd + on }))];
          delete said.dropcap;
        } else {   // a letter that is read out, a quotation: the name stands over it
          const all = items.splice(from); alone(name, row, curDir, curLang); items.push(...all);
        }
        name = null;
      }
      if (name) alone(name, row, curDir, curLang);
    }
  }

  function walkContainerChildren(container, curDir, curLang) {
    if (!container || !container.children) return;
    let inlineBuf = [];
    const flushInline = () => {
      if (inlineBuf.length) {
        emitLooseInlineNodes(inlineBuf, container, curDir, curLang);
        inlineBuf = [];
      }
    };

    let poemEnd = -1;
    for (const [at, ch] of container.children.entries()) {
      if (at <= poemEnd) continue;   // read with the poem it stands in
      if (ch.type === 'text') {
        inlineBuf.push(ch);
        continue;
      }
      if (!isElement(ch)) continue;
      const t = tagName(ch);
      if (FORBIDDEN_TAGS.has(t)) continue;
      const poem = isVerseLine(ch) && poemOfLines(container.children, at, isOfTheText);
      if (poem) {
        flushInline();
        for (const stanza of poem.stanzas) emitSingleVerseNode(stanza, false, curDir, curLang);
        poemEnd = poem.end;
        continue;
      }
      // What follows it at once: words standing between would be the ones it begins,
      // but empty anchors and page-number markers do not stand in the way.
      const isSkipBetween = (c) => {
        if (c.type === 'comment' || (c.type === 'text' && !c.data.trim())) return true;
        if (!isElement(c)) return false;
        const cls = getClasses(c);
        const ep = getEpubType(c);
        const r = getAttr(c, 'role').trim().toLowerCase();
        if (cls.includes('pagenum') || cls.includes('pagebreak') || cls.includes('x-ebookmaker-pageno') || ep.includes('pagebreak') || r === 'doc-pagebreak') {
          return !hasBlockDescendant(c, footnoteNodeSet) && collapseProseWhitespace(extractPlainTextSimple(c)).length <= 16;
        }
        return !containsNonDropcapImage(c) && !countElements(c, (el) => tagName(el) === 'img' || tagName(el) === 'svg' || tagName(el) === 'hr') && !collapseProseWhitespace(extractPlainTextSimple(c)) && collectAnchorIds(c).size > 0;
      };
      let next = at + 1; while (next < container.children.length && isSkipBetween(container.children[next])) next++;
      const after = container.children[next];
      const ofTheBook = (n) => isElement(n) && !isPgBoilerplateNode(n) && !footnoteNodeSet.has(n) && !isTocNavNode(n);
      if (after && ofTheBook(ch) && ofTheBook(after) && joinLoneInitial(ch, after, mergedCss, times, twoWords)) {
        flushInline();
        for (const id of collectAnchorIds(ch)) pendingIds.add(id);
        continue;
      }
      if (isPgBoilerplateNode(ch)) {
        flushInline();
        const txt = extractInlineText(ch, { cssHints: mergedCss, sourcePath });
        if (txt && txt.length >= 20) boilerplateTexts.push(txt);
        continue;
      }
      if (isTocNavNode(ch)) {
        flushInline();
        leftOut(ch);
        continue;
      }
      if (footnoteNodeSet.has(ch)) {
        flushInline();
        const entry =
          footnoteByNode.get(ch) ||
          (getAttr(ch, 'id').trim() && footnoteById.get(getAttr(ch, 'id').trim())) ||
          footnoteEntries.find((e) => e.allIds.some((x) => collectAnchorIds(ch).has(x)));
        if (entry) items.push({ kind: 'fn-inline', fnEntry: entry });
        passNames(ch);
        continue;
      }

      if (!BLOCK_DESCENDANT_TAGS.has(t) && t !== 'img' && t !== 'svg') {
        // Pure anchor `<a id="..."/>` with no text registers as pending ID without breaking inline buffer
        const chId = getAttr(ch, 'id').trim();
        if (chId) pendingIds.add(chId);
        if (t === 'a') {
          const chName = getAttr(ch, 'name').trim();
          if (chName) pendingIds.add(chName);
        }
        inlineBuf.push(ch);
        continue;
      }

      if (t === 'img' || t === 'svg') {
        const info = getImageSrcFromNode(ch, mergedCss);
        if (info && info.isDropcap) {
          inlineBuf.push(ch);
          continue;
        }
        flushInline();
        if (info) emitImageInfo(info, '', flushPendingIds(collectAnchorIds(ch)), ch, curDir, curLang);
        continue;
      }

      flushInline();
      walk(ch, curDir, curLang);
    }
    flushInline();
  }

  function leftOut(node) {
    if (!lists) return;
    const had = [...collectAnchorIds(node)], last = items.at(-1);
    if (last?.kind === 'list') last.had.push(...had); else items.push({ kind: 'list', had });
  }

  function walk(node, curDir, curLang) {
    if (!node || !isElement(node)) return;
    const tag = tagName(node);
    if (FORBIDDEN_TAGS.has(tag)) return;

    if (isPgBoilerplateNode(node)) {
      const txt = extractInlineText(node, { cssHints: mergedCss, sourcePath });
      if (txt && txt.length >= 20) boilerplateTexts.push(txt);
      return;
    }

    if (isTocNavNode(node)) { leftOut(node); return; }

    if (footnoteNodeSet.has(node)) {
      const entry =
        footnoteByNode.get(node) ||
        (getAttr(node, 'id').trim() && footnoteById.get(getAttr(node, 'id').trim())) ||
        footnoteEntries.find((e) => e.allIds.some((x) => collectAnchorIds(node).has(x)));
      if (entry) {
        items.push({ kind: 'fn-inline', fnEntry: entry });
      }
      passNames(node);
      return;
    }

    const nextDir = getNodeDirection(node, mergedCss, curDir);
    const nextLang = getLang(node) || curLang;

    const nodeId = getAttr(node, 'id').trim();
    if (nodeId) pendingIds.add(nodeId);
    if (tag === 'a') {
      const name = getAttr(node, 'name').trim();
      if (name) pendingIds.add(name);
    }

    const classes = getClasses(node);
    const epubTypes = getEpubType(node);

    if (
      (tag === 'div' || tag === 'section') &&
      (classes.includes('chapter') || epubTypes.includes('chapter'))
    ) {
      items.push({ kind: 'chapter-marker', ids: flushPendingIds(nodeId ? [nodeId] : []), epubTypes });
      walkContainerChildren(node, nextDir, nextLang);
      return;
    }

    if (isLetterElement(node)) {
      const letter = extractLetterBlock(node, {
        skipNodeSet: footnoteNodeSet,
        cssHints: mergedCss,
        sourcePath,
      });
      if (letter) {
        const ids = flushPendingIds(collectAnchorIds(node));
        pushTextItem({ ...letter, ids }, node, nextDir, nextLang);
      }
      return;
    }

    if (tag === 'hr') {
      chargeBudget(1, 0);
      const ids = flushPendingIds(collectAnchorIds(node));
      items.push({ kind: 'break', text: '', ids });
      return;
    }

    if (HEADING_TAGS.has(tag)) {
      emitHeading(node, nextDir, nextLang);
      return;
    }

    if (tryEmitFigureOrImage(node, nextDir, nextLang)) {
      return;
    }

    const play = tag === 'table' && rowsOfPlay(node);
    if (play) {
      const caption = (node.children || []).find((c) => tagName(c) === 'caption');
      if (caption) emitParagraphOrLeaf(caption, nextDir, nextLang);
      emitPlay(play, nextDir, nextLang);
      return;
    }

    if (tag === 'table') {
      const tbl = extractTableBlock(node, {
        skipNodeSet: footnoteNodeSet,
        cssHints: mergedCss,
        sourcePath,
      });
      if (tbl.skip) { if (tbl.links) leftOut(node); return; }
      if (tbl.block) {
        const ids = flushPendingIds(collectAnchorIds(node));
        const isLinkOnly = isInternalLinkOnlyNode(node, Infinity, 0.5);   // the contents of many books are a table
        pushTextItem({ ...tbl.block, ids, ...(isLinkOnly ? { isLinkOnly: true, sinceContents: true, links: countElements(node, (el) => tagName(el) === 'a') } : {}) }, node, nextDir, nextLang);
        return;
      }
      // tbl.unwrap -> walk children
    }

    if (isVerseElement(node)) {
      emitVerseContainer(node, nextDir, nextLang);
      return;
    }

    if (
      tag === 'blockquote' ||
      epubTypes.includes('epigraph') ||
      classes.includes('epigraph')
    ) {
      emitBlockquote(node, nextDir, nextLang);
      return;
    }

    if (tag === 'p') {
      if (hasBlockDescendant(node, footnoteNodeSet)) {
        walkContainerChildren(node, nextDir, nextLang);
      } else {
        emitParagraphOrLeaf(node, nextDir, nextLang);
      }
      return;
    }

    if (tag === 'li' || tag === 'dd' || tag === 'dt') {
      if (!hasBlockDescendant(node, footnoteNodeSet)) {
        emitParagraphOrLeaf(node, nextDir, nextLang);
        return;
      }
      walkContainerChildren(node, nextDir, nextLang);
      return;
    }

    if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'figcaption' || tag === 'aside') {
      if (!hasBlockDescendant(node, footnoteNodeSet)) {
        emitParagraphOrLeaf(node, nextDir, nextLang);
        return;
      }
      walkContainerChildren(node, nextDir, nextLang);
      return;
    }

    walkContainerChildren(node, nextDir, nextLang);
  }

  walkContainerChildren(body, docDir, docLang);

  // "NOTES TO BOOK I" over nothing but notes that stand beside their words now: no chapter begins there.
  const noteHeads = { ids: new Set(), texts: new Set() };   // texts as sameTitle has them
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind !== 'h') continue;
    let j = i + 1, some = false;
    for (; items[j]?.kind === 'break' || (items[j]?.kind === 'fn-inline' && items[j].fnEntry.called); j++) some ||= items[j].kind === 'fn-inline';
    if (!some || (items[j] && items[j].kind !== 'h' && items[j].kind !== 'chapter-marker')) continue;
    for (const id of items[i].ids || []) noteHeads.ids.add(id);
    noteHeads.texts.add(sameTitle(items[i].text));
    items.splice(i, 1);
  }

  return {
    docTitle,
    docDir: docDir || '',
    docLang,
    bodyEpubTypes,
    bodyClasses,
    items,
    boilerplateTexts,
    footnoteEntries,
    footnoteById,
    noteHeads,
  };
}
