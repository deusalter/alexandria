import path from 'node:path';
import { parseDocument } from 'htmlparser2';
import {
  collapseProseWhitespace,
  detectDirection,
  normalizeRanges,
  stripSoftHyphens,
} from './common.mjs';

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
  'math',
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
  'dl',
  'table',
  'figure',
  'hr',
]);

export const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

// ---------- Safe DOM Helpers ----------

export function isElement(node) {
  return node && (node.type === 'tag' || node.type === 'script' || node.type === 'style');
}

export function tagName(node) {
  return isElement(node) ? String(node.name || '').toLowerCase() : '';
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
  if (FORBIDDEN_TAGS.has(tag) || tag === 'svg' || tag === 'rt' || tag === 'rp') return '';
  return (node.children || []).map(extractPlainTextSimple).join('');
}

// ---------- Safe CSS Typography Hint Parser (never executes CSS, never emits raw CSS) ----------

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
  // Strip comments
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

    // Extract simple class tokens from selectors like `.smcap`, `span.sc`, `.i2`
    const selectors = selectorList.split(',');
    for (const sel of selectors) {
      const trimmed = sel.trim();
      if (trimmed.includes('::first-letter') || trimmed.includes(':first-letter')) continue;
      // Match the rightmost simple class on the selector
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
    // Avoid catching body sections named note-1 unless inside footnotes or short aside/li/p
    if (tag === 'aside' || tag === 'p' || tag === 'li' || /^fn|^footnote|^endnote/i.test(id)) {
      return true;
    }
  }
  return false;
}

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
    if (/^(dropcap|drop-cap|drop_cap|initial|first-letter|lettrine|bigcap|cap|dropinitial)$/.test(c)) {
      return true;
    }
    if (cssHints && cssHints.dropcapClasses.has(c)) return true;
  }
  const style = getAttr(node, 'style').toLowerCase();
  if (/float\s*:\s*left/.test(style) && /font-size\s*:\s*(?:[2-9]\d*(?:\.\d+)?(?:em|rem)|[2-9]\d{2}%|[2-9]\d+px)/.test(style)) {
    return true;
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

  return { em, strong, sc };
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

function getImageSrcFromNode(node) {
  if (!isElement(node)) return null;
  const tag = tagName(node);
  if (tag === 'img') {
    const src = getAttr(node, 'src').trim();
    if (!src) return null;
    return {
      src,
      alt: collapseProseWhitespace(getAttr(node, 'alt')),
      title: collapseProseWhitespace(getAttr(node, 'title')),
      isDropcap: isDropcapNode(node, null),
    };
  }
  if (tag === 'svg') {
    const imgEl = findFirstTag(node, 'image');
    if (imgEl) {
      const src = (getAttr(imgEl, 'xlink:href') || getAttr(imgEl, 'href')).trim();
      if (src) {
        return {
          src,
          alt: collapseProseWhitespace(getAttr(node, 'aria-label') || getAttr(imgEl, 'alt')),
          title: '',
          isDropcap: false,
        };
      }
    }
  }
  return null;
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

// ---------- Exact-Offset Rich Inline Extractor ----------

function normalizeSegmentList(segments, { preserveBreaks = false } = {}) {
  if (!preserveBreaks) {
    let out = '';
    const emRanges = [];
    const strongRanges = [];
    const scRanges = [];
    const refMarks = [];
    let curEm = -1;
    let curStrong = -1;
    let curSc = -1;
    let dropcapLen = 0;
    let dropcapImage = null;
    let seenNonSpace = false;
    let pendingSpace = false;
    let pendingSpaceFlags = null;

    const pushChar = (ch, flags) => {
      const pos = out.length;
      out += ch;
      if (flags.em) { if (curEm < 0) curEm = pos; } else if (curEm >= 0) { emRanges.push([curEm, pos]); curEm = -1; }
      if (flags.strong) { if (curStrong < 0) curStrong = pos; } else if (curStrong >= 0) { strongRanges.push([curStrong, pos]); curStrong = -1; }
      if (flags.sc) { if (curSc < 0) curSc = pos; } else if (curSc >= 0) { scRanges.push([curSc, pos]); curSc = -1; }
      if (flags.dropcap && pos === dropcapLen) {
        dropcapLen++;
        if (flags.dropcapImage && !dropcapImage) dropcapImage = flags.dropcapImage;
      }
    };

    for (const seg of segments) {
      if (seg.fnRefMarker) {
        refMarks.push({ ...seg.fnRefMarker, at: out.length });
        continue;
      }
      const str = stripSoftHyphens(seg.text || '').replace(/\u00A0/g, ' ');
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          if (seenNonSpace) {
            pendingSpace = true;
            pendingSpaceFlags = pendingSpaceFlags
              ? {
                em: pendingSpaceFlags.em && seg.em,
                strong: pendingSpaceFlags.strong && seg.strong,
                sc: pendingSpaceFlags.sc && seg.sc,
                dropcap: false,
              }
              : { em: seg.em, strong: seg.strong, sc: seg.sc, dropcap: false };
          }
        } else {
          if (pendingSpace) {
            pushChar(' ', {
              em: pendingSpaceFlags.em && seg.em,
              strong: pendingSpaceFlags.strong && seg.strong,
              sc: pendingSpaceFlags.sc && seg.sc,
              dropcap: false,
            });
            pendingSpace = false;
            pendingSpaceFlags = null;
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

    const result = {
      text: out,
      em: normalizeRanges(emRanges, end),
      strong: normalizeRanges(strongRanges, end),
      sc: normalizeRanges(scRanges, end),
      refMarks,
      dropcap: null,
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

  // Verse / preserveBreaks mode: split into line buckets, normalize each line cleanly
  const rawLines = [{ indent: 0, segs: [] }];
  for (const seg of segments) {
    if (seg.fnRefMarker) {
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

  const normLines = rawLines.map((rl) => {
    const r = normalizeSegmentList(rl.segs, { preserveBreaks: false });
    return { text: r.text, em: r.em, strong: r.strong, sc: r.sc, refMarks: r.refMarks, indent: rl.indent || 0 };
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
  const allRefMarks = [];
  for (let i = 0; i < compacted.length; i++) {
    const l = compacted[i];
    if (i > 0) offset += 1; // '\n'
    textParts.push(l.text);
    for (const [s, e] of l.em) allEm.push([offset + s, offset + e]);
    for (const [s, e] of l.strong) allStrong.push([offset + s, offset + e]);
    for (const [s, e] of l.sc) allSc.push([offset + s, offset + e]);
    for (const rm of l.refMarks || []) allRefMarks.push({ ...rm, at: offset + rm.at });
    offset += l.text.length;
  }

  const fullText = textParts.join('\n');
  return {
    text: fullText,
    lines: compacted.map((l) => ({ text: l.text, indent: l.indent })),
    em: normalizeRanges(allEm, fullText.length),
    strong: normalizeRanges(allStrong, fullText.length),
    sc: normalizeRanges(allSc, fullText.length),
    refMarks: allRefMarks,
    dropcap: null,
  };
}

export function extractRichInline(node, opts = {}) {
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
  } = opts;

  const segments = [];
  let hasAnyContent = false;

  function walk(n, state) {
    if (!n) return;
    if (n.type === 'text') {
      const raw = n.data || '';
      const text = preserveBreaks && !isPreformatted ? raw.replace(/[\r\n]+/g, ' ') : raw;
      if (text.trim()) hasAnyContent = true;
      segments.push({
        text,
        em: state.em,
        strong: state.strong,
        sc: state.sc,
        dropcap: state.dropcap,
        dropcapImage: state.dropcapImage,
        indent: state.indent,
      });
      return;
    }
    if (!isElement(n)) return;
    const tag = tagName(n);
    if (FORBIDDEN_TAGS.has(tag) || tag === 'rt' || tag === 'rp') return;
    if (skipNodeSet && skipNodeSet.has(n)) return;
    if (isPgBoilerplateNode(n)) return;

    const classes = getClasses(n);
    const epubTypes = getEpubType(n);
    const role = getAttr(n, 'role').toLowerCase();

    // Skip page numbers in Gutenberg / EPUBs, capturing anchor if requested
    if (
      classes.includes('pagenum') ||
      classes.includes('pagebreak') ||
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
        segments.push({ text: ' ', em: state.em, strong: state.strong, sc: state.sc, dropcap: false, indent: 0 });
      }
      return;
    }

    // Dropcap image (illustrated initial letter) at start of paragraph
    if (tag === 'img') {
      const isDc = !hasAnyContent && isDropcapNode(n, cssHints);
      const alt = collapseProseWhitespace(getAttr(n, 'alt'));
      if (isDc && alt) {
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
          dropcap: true,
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

      if (href && fnHrefs) {
        const resolved = resolveHrefTarget(sourcePath, href);
        if (resolved) {
          const cleanMark = inner.replace(/^\[(.*)\]$/, '$1').replace(/^\((.*)\)$/, '$1').trim();
          const isShortMarker = /^(?:\[?\d+\]?|\(\d+\)|\*+|†|‡|§|\[[a-z]\])$/i.test(inner);
          const fragLooksLikeNote = /(?:fn|foot|note|endnote|rear)/i.test(resolved.frag);
          const suppressMarkerText =
            !stripBacklinks &&
            inner.length > 0 &&
            inner.length <= 8 &&
            (isNoteRef || (state.inSup && isShortMarker) || (isShortMarker && fragLooksLikeNote));

          segments.push({
            fnRefMarker: {
              frag: resolved.frag,
              targetPath: resolved.targetPath,
              isNoteRef: isNoteRef || suppressMarkerText,
              mark: cleanMark || '',
              href,
            },
          });

          if (suppressMarkerText) {
            return;
          }
        }
      }
    }

    const ownFlags = getInlineFlags(n, cssHints);
    const isDcSpan = !hasAnyContent && (tag === 'span' || tag === 'b' || tag === 'strong') && isDropcapNode(n, cssHints);
    const lineIndent = preserveBreaks ? Math.max(state.indent, getNodeIndent(n, cssHints)) : 0;

    const isLineBlock =
      preserveBreaks &&
      (tag === 'div' || tag === 'p' || tag === 'li' || classes.includes('line') || classes.includes('l') || classes.some((c) => /^i\d+$/.test(c)));

    const currentLineHasText = () => {
      for (let i = segments.length - 1; i >= 0; i--) {
        if (segments[i].lineBreak) return false;
        if (segments[i].fnRefMarker) return true;
        if (String(segments[i].text || '').trim().length > 0) return true;
      }
      return false;
    };

    if (isLineBlock && segments.length > 0) {
      if (currentLineHasText()) {
        segments.push({ lineBreak: true, indent: lineIndent });
      } else {
        // Drop indentation whitespace between sibling line-block elements so we don't invent blank lines.
        while (segments.length > 0 && !segments[segments.length - 1].lineBreak && !segments[segments.length - 1].fnRefMarker && !String(segments[segments.length - 1].text || '').trim()) {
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
      dropcap: state.dropcap || isDcSpan,
      dropcapImage: state.dropcapImage,
      indent: lineIndent,
      inSup: state.inSup || tag === 'sup',
    };

    if (n.children) {
      for (const ch of n.children) walk(ch, nextState);
    }

    if (isLineBlock && currentLineHasText()) {
      segments.push({ lineBreak: true, indent: 0 });
    }
  }

  walk(node, { em: false, strong: false, sc: false, dropcap: false, dropcapImage: null, indent: 0, inSup: false });
  const result = normalizeSegmentList(segments, { preserveBreaks });
  if (fnHrefs && result.refMarks && result.refMarks.length > 0) {
    fnHrefs.push(...result.refMarks);
  }
  return result;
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
  const maxLen = Math.max(...lines.map((l) => l.length));
  return avgLen < 95 && maxLen < 160;
}

// ---------- Footnote Extractor (multi-paragraph + inline ranges) ----------

export function extractFootnoteEntry(fnNode, { sourcePath = '', cssHints = null } = {}) {
  const ids = [...collectAnchorIds(fnNode)];
  const primaryId = getAttr(fnNode, 'id').trim() || ids[0] || '';
  const rawParas = []; // { text, em, strong, sc }

  const childPs = [];
  function findPs(n) {
    if (!n || !n.children) return;
    for (const ch of n.children) {
      if (!isElement(ch)) continue;
      const t = tagName(ch);
      if (FORBIDDEN_TAGS.has(t)) continue;
      if (t === 'p' || t === 'blockquote') {
        if (t === 'blockquote' && hasBlockDescendant(ch)) findPs(ch);
        else childPs.push(ch);
      } else if (t === 'div' || t === 'section' || t === 'aside') {
        if (hasBlockDescendant(ch)) findPs(ch);
        else childPs.push(ch);
      }
    }
  }
  if (tagName(fnNode) === 'p') {
    childPs.push(fnNode);
  } else {
    findPs(fnNode);
  }

  if (childPs.length > 0) {
    for (const p of childPs) {
      const r = extractRichInline(p, { stripBacklinks: true, cssHints, sourcePath });
      if (r.text) rawParas.push(r);
    }
  } else {
    const r = extractRichInline(fnNode, { stripBacklinks: true, cssHints, sourcePath });
    if (r.text) rawParas.push(r);
  }

  if (!rawParas.length) return null;

  // Helper to shift ranges when stripping leading prefix characters
  const shiftRanges = (ranges, delta, newLen) => {
    if (!ranges || !ranges.length) return [];
    const shifted = [];
    for (const [s, e] of ranges) {
      const ns = Math.max(0, s - delta);
      const ne = Math.min(newLen, e - delta);
      if (ne > ns) shifted.push([ns, ne]);
    }
    return shifted;
  };

  let mark = '*';
  const first = rawParas[0];
  let m = first.text.match(/^(\*+|†|‡|§|\[\d+\]|\[\*+\]|\(\d+\)|Footnote\s+\d+:?|\d+[.)])\s+([\s\S]+)$/i);
  if (m) {
    mark = m[1].replace(/^Footnote\s+/i, '').replace(/[:.)]+$/, '').replace(/^\[(.*)\]$/, '$1').trim() || '*';
    const newText = m[2].trim();
    const delta = first.text.length - newText.length;
    rawParas[0] = {
      text: newText,
      em: shiftRanges(first.em, delta, newText.length),
      strong: shiftRanges(first.strong, delta, newText.length),
      sc: shiftRanges(first.sc, delta, newText.length),
    };
  } else if (rawParas.length > 1 && /^(\*+|†|‡|\[\d+\]|\d+[.)]?|Footnote\s+\d+:?)$/i.test(first.text)) {
    mark = first.text.replace(/^Footnote\s+/i, '').replace(/[:.)]+$/, '').replace(/^\[(.*)\]$/, '$1').trim() || '*';
    rawParas.shift();
  } else if (primaryId) {
    const idNum = primaryId.match(/(\d+)$/);
    if (idNum) mark = idNum[1];
  }

  // Strip trailing return links like "↑" or "↩"
  if (rawParas.length) {
    const last = rawParas[rawParas.length - 1];
    const trimmed = last.text.replace(/\s*(?:↑|↩|↵|\[return\]|\[back\])$/i, '').trim();
    if (trimmed.length !== last.text.length) {
      last.text = trimmed;
      last.em = normalizeRanges(last.em, trimmed.length);
      last.strong = normalizeRanges(last.strong, trimmed.length);
      last.sc = normalizeRanges(last.sc, trimmed.length);
    }
  }

  const cleaned = rawParas.filter((p) => p.text.length > 0);
  if (!cleaned.length) return null;

  const hasEm = cleaned.some((p) => p.em.length > 0);
  const hasStrong = cleaned.some((p) => p.strong.length > 0);
  const hasSc = cleaned.some((p) => p.sc.length > 0);

  return {
    htmlId: primaryId,
    allIds: ids,
    sourcePath,
    mark,
    paragraphs: cleaned.map((p) => p.text),
    ...(hasEm ? { em: cleaned.map((p) => p.em) } : {}),
    ...(hasStrong ? { strong: cleaned.map((p) => p.strong) } : {}),
    ...(hasSc ? { sc: cleaned.map((p) => p.sc) } : {}),
  };
}

// ---------- Table Extractor ----------

function extractTableBlock(tableNode, opts) {
  const linkCount = countElements(tableNode, (el) => tagName(el) === 'a');
  const rowNodes = [];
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

  // Skip TOC link grids
  if (linkCount >= 5 && linkCount >= rowNodes.length) {
    return { skip: true };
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

  // If this is a 1-column layout wrapper table (common in old HTML/EPUBs), let caller walk children instead
  if (maxCols <= 1 && headers.length === 0) {
    return { unwrap: true };
  }
  if (headers.length === 0 && rows.length === 0) {
    return { skip: true };
  }

  // Build readable plain-text representation for search/textOf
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
  const bodyParas = []; // { text, em, strong, sc }
  const fnHrefs = [];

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
          const r = extractRichInline(ch, { skipNodeSet, fnHrefs, cssHints, sourcePath });
          if (r.text) {
            if (role === 'header' && !salutation) salutation = r.text;
            else if (role === 'footer' && !signature) signature = r.text;
            else bodyParas.push(r);
          }
        }
        continue;
      }
      if (role === 'dateline' || role === 'salutation' || role === 'signature' || role === 'postscript') {
        const r = extractRichInline(ch, { skipNodeSet, fnHrefs, cssHints, sourcePath });
        if (r.text) {
          if (role === 'dateline') dateline = dateline ? `${dateline}\n${r.text}` : r.text;
          else if (role === 'salutation') salutation = salutation ? `${salutation}\n${r.text}` : r.text;
          else if (role === 'signature') signature = signature ? `${signature}\n${r.text}` : r.text;
          else if (role === 'postscript') postscript = postscript ? `${postscript}\n${r.text}` : r.text;
        }
        continue;
      }
      if (t === 'p' || ((t === 'div' || t === 'blockquote') && !hasBlockDescendant(ch, skipNodeSet))) {
        const r = extractRichInline(ch, { skipNodeSet, fnHrefs, cssHints, sourcePath });
        if (r.text) bodyParas.push(r);
      } else if (hasBlockDescendant(ch, skipNodeSet)) {
        walkLetter(ch);
      }
    }
  }

  walkLetter(node);
  if (!dateline && !salutation && !signature && !bodyParas.length && !postscript) {
    const fallback = extractRichInline(node, { skipNodeSet, fnHrefs, cssHints, sourcePath });
    if (!fallback.text) return null;
    bodyParas.push(fallback);
  }

  // Assemble clean verbatim text + exact combined inline ranges & footnote ref offsets
  const parts = [];
  const allEm = [];
  const allStrong = [];
  const allSc = [];
  const shiftedRefs = [];
  let offset = 0;

  const pushPart = (text, ranges = null) => {
    if (!text) return;
    if (parts.length > 0) offset += 2; // '\n\n'
    parts.push(text);
    if (ranges) {
      for (const [s, e] of ranges.em || []) allEm.push([offset + s, offset + e]);
      for (const [s, e] of ranges.strong || []) allStrong.push([offset + s, offset + e]);
      for (const [s, e] of ranges.sc || []) allSc.push([offset + s, offset + e]);
      for (const rm of ranges.refMarks || []) shiftedRefs.push({ ...rm, at: offset + rm.at });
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
    fnHrefs: shiftedRefs,
  };
}

// ---------- Main HTML/XHTML Document Extractor ----------

export function extractHtmlDocument(html, {
  sourcePath = '',
  cssHints = null,
  resolveImage = null,
  defaultDir = '',
  defaultLang = '',
} = {}) {
  const doc = parseDocument(html, { recognizeSelfClosing: true, decodeEntities: true });
  const mergedCss = collectInlineStyles(doc, cssHints || createEmptyCssHints());
  const htmlEl = findFirstTag(doc, 'html');
  const body = findFirstTag(doc, 'body') || doc;

  const docLang = getLang(body) || getLang(htmlEl) || defaultLang || '';
  const docDir = getNodeDirection(body, mergedCss, getNodeDirection(htmlEl, mergedCss, defaultDir || ''));
  const headEl = findFirstTag(doc, 'head');
  const titleEl = headEl ? findFirstTag(headEl, 'title') : findFirstTag(doc, 'title');
  const docTitle = titleEl ? collapseProseWhitespace(extractPlainTextSimple(titleEl)) : '';
  const bodyEpubTypes = getEpubType(body);
  const bodyClasses = getClasses(body);

  // Step 1: Collect all footnote nodes in this document
  const footnoteNodeSet = new Set();
  const footnoteEntries = [];
  const footnoteById = new Map();
  let domCounter = 0;

  function registerFootnote(node) {
    const entry = extractFootnoteEntry(node, { sourcePath, cssHints: mergedCss });
    if (entry) {
      entry.domOrder = ++domCounter;
      footnoteEntries.push(entry);
      for (const aid of entry.allIds) {
        footnoteById.set(aid, entry);
      }
    }
    return entry;
  }

  function collectFootnotes(n) {
    if (!n) return;
    if (isElement(n)) {
      const tag = tagName(n);
      if (FORBIDDEN_TAGS.has(tag) || isPgBoilerplateNode(n)) return;

      if (isFootnoteContainerNode(n)) {
        footnoteNodeSet.add(n);
        registerFootnote(n);
        return;
      }

      if (isFootnotesWrapperNode(n)) {
        if (tag !== 'body') footnoteNodeSet.add(n);
        const kids = (n.children || []).filter(isElement);
        for (const kid of kids) {
          const kt = tagName(kid);
          if (HEADING_TAGS.has(kt) || kt === 'hr') continue;
          if (kt === 'ol' || kt === 'ul') {
            footnoteNodeSet.add(kid);
            for (const li of (kid.children || []).filter((c) => isElement(c) && tagName(c) === 'li')) {
              footnoteNodeSet.add(li);
              registerFootnote(li);
            }
          } else {
            footnoteNodeSet.add(kid);
            registerFootnote(kid);
          }
        }
        return;
      }
    }
    if (n.children) {
      for (const ch of n.children) collectFootnotes(ch);
    }
  }
  collectFootnotes(body);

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

  function pushTextItem(item, node, curDir, curLang) {
    const nodeDir = getNodeDirection(node, mergedCss, curDir);
    const nodeLang = getLang(node) || curLang;
    const effectiveDir = nodeDir || detectDirection(item.text, '', nodeLang || docLang);
    if (effectiveDir === 'rtl' || (curDir && effectiveDir !== curDir)) {
      item.dir = effectiveDir;
    }
    if (nodeLang && nodeLang !== docLang) {
      item.lang = nodeLang;
    }
    items.push(item);
  }

  function tryEmitFigureOrImage(node, curDir, curLang) {
    const tag = tagName(node);
    const classes = getClasses(node);
    const isFigContainer =
      tag === 'figure' ||
      ((tag === 'div' || tag === 'section') &&
        classes.some((c) => /^(fig|figure|illus|illustration|image|img|picture|photo|figcenter|figleft|figright)$/.test(c)));

    if (!isFigContainer && tag !== 'img' && tag !== 'svg') return false;

    if (tag === 'img' || tag === 'svg') {
      const info = getImageSrcFromNode(node);
      if (!info || info.isDropcap) return true; // dropcaps are handled inline
      if (resolveImage) {
        const asset = resolveImage(info.src, sourcePath);
        if (asset) {
          const ids = flushPendingIds(collectAnchorIds(node));
          pushTextItem({
            kind: 'image',
            src: asset.src,
            ...(asset.width ? { width: asset.width } : {}),
            ...(asset.height ? { height: asset.height } : {}),
            alt: info.alt || '',
            caption: info.title || '',
            text: info.title || info.alt || '',
            ids,
          }, node, curDir, curLang);
        }
      }
      return true;
    }

    // Figure container: find image(s) + caption
    const foundImgs = [];
    const captionParts = [];
    function scanFig(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct) || isPgBoilerplateNode(ch)) continue;
        if (ct === 'img' || ct === 'svg') {
          const info = getImageSrcFromNode(ch);
          if (info && !info.isDropcap) foundImgs.push(info);
        } else if (
          ct === 'figcaption' ||
          getClasses(ch).some((c) => /^(caption|figcap|figcaption|title|legend)$/.test(c))
        ) {
          const cap = extractInlineText(ch, { skipNodeSet: footnoteNodeSet, cssHints: mergedCss, sourcePath });
          if (cap) captionParts.push(cap);
        } else {
          scanFig(ch);
        }
      }
    }
    scanFig(node);

    if (foundImgs.length === 0) return false; // Not actually an image container; let normal walker handle text!

    // Check if there are substantial non-caption paragraphs in a div.fig — if no, consume whole figure
    const caption = captionParts.join(' ').trim();
    const ids = flushPendingIds(collectAnchorIds(node));
    for (let i = 0; i < foundImgs.length; i++) {
      const info = foundImgs[i];
      if (!resolveImage) continue;
      const asset = resolveImage(info.src, sourcePath);
      if (!asset) continue;
      const cap = i === foundImgs.length - 1 ? (caption || info.title || '') : (info.title || '');
      pushTextItem({
        kind: 'image',
        src: asset.src,
        ...(asset.width ? { width: asset.width } : {}),
        ...(asset.height ? { height: asset.height } : {}),
        alt: info.alt || '',
        caption: cap,
        text: cap || info.alt || '',
        ids: i === 0 ? ids : [],
      }, node, curDir, curLang);
    }
    return true;
  }

  function emitVerseContainer(node, curDir, curLang) {
    const isPre = tagName(node) === 'pre';
    const stanzas = [];
    function findStanzas(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        if (FORBIDDEN_TAGS.has(tagName(ch)) || footnoteNodeSet.has(ch) || isPgBoilerplateNode(ch)) continue;
        if (isStanzaContainer(ch)) {
          stanzas.push(ch);
        } else if (tagName(ch) === 'div' || tagName(ch) === 'section') {
          findStanzas(ch);
        }
      }
    }
    if (!isStanzaContainer(node) && !isPre) {
      findStanzas(node);
    }

    if (stanzas.length > 0) {
      for (const st of stanzas) {
        const fnHrefs = [];
        const rich = extractRichInline(st, {
          preserveBreaks: true,
          isPreformatted: false,
          skipNodeSet: footnoteNodeSet,
          fnHrefs,
          cssHints: mergedCss,
          sourcePath,
          resolveImage,
        });
        const ids = flushPendingIds(collectAnchorIds(st));
        if (rich.text) {
          if (isPgLicenseText(rich.text)) {
            boilerplateTexts.push(rich.text);
          } else {
            pushTextItem({
              kind: 'verse',
              text: rich.text,
              lines: rich.lines,
              em: rich.em,
              strong: rich.strong,
              sc: rich.sc,
              ids,
              fnHrefs,
            }, st, curDir, curLang);
          }
        }
      }
      return;
    }

    const fnHrefs = [];
    const rich = extractRichInline(node, {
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

    // Split on blank lines into stanzas, keeping accurate lines & ranges per stanza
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
          .map(([s, e]) => [Math.max(0, s - sOff), Math.min(grpText.length, e - sOff)]);
      const sliceRefs = (arr) =>
        (arr || [])
          .filter((rm) => rm.at >= sOff && rm.at <= eOff)
          .map((rm) => ({ ...rm, at: Math.max(0, Math.min(grpText.length, rm.at - sOff)) }));

      pushTextItem({
        kind: 'verse',
        text: grpText,
        lines: grp,
        em: sliceRange(rich.em),
        strong: sliceRange(rich.strong),
        sc: sliceRange(rich.sc),
        ids: gi === 0 ? ids : [],
        fnHrefs: sliceRefs(fnHrefs),
      }, node, curDir, curLang);
    }
  }

  function emitBlockquote(node, curDir, curLang) {
    const ownIds = collectAnchorIds(node);
    const childBlocks = [];
    let attribution = '';

    function gather(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct) || footnoteNodeSet.has(ch) || isPgBoilerplateNode(ch) || isTocNavNode(ch)) continue;
        const cls = getClasses(ch);
        if (
          ct === 'footer' ||
          cls.some((c) => /^(attribution|author|source|cite|epigraph-source)$/.test(c))
        ) {
          const att = extractInlineText(ch, { skipNodeSet: footnoteNodeSet, cssHints: mergedCss, sourcePath });
          if (att) attribution = attribution ? `${attribution} — ${att}` : att;
          continue;
        }
        if (isVerseElement(ch)) {
          childBlocks.push({ type: 'verse', node: ch });
        } else if (ct === 'p') {
          childBlocks.push({ type: looksLikeVerseParagraph(ch, mergedCss) ? 'verse' : 'quote', node: ch });
        } else if (ct === 'blockquote' || ct === 'div' || ct === 'section') {
          if (hasBlockDescendant(ch, footnoteNodeSet)) gather(ch);
          else childBlocks.push({ type: 'quote', node: ch });
        }
      }
    }
    gather(node);

    const hadTocChildren = countElements(node, (el) => isTocNavNode(el)) > 0;
    if (hadTocChildren && childBlocks.length === 0) return;

    if (childBlocks.length > 0) {
      for (let i = 0; i < childBlocks.length; i++) {
        const cb = childBlocks[i];
        const fnHrefs = [];
        const preserveBreaks = cb.type === 'verse';
        const rich = extractRichInline(cb.node, {
          preserveBreaks,
          isPreformatted: tagName(cb.node) === 'pre',
          skipNodeSet: footnoteNodeSet,
          fnHrefs,
          cssHints: mergedCss,
          sourcePath,
          resolveImage,
        });
        const ids = flushPendingIds(i === 0 ? ownIds : collectAnchorIds(cb.node));
        if (!rich.text) continue;
        if (isPgLicenseText(rich.text)) {
          boilerplateTexts.push(rich.text);
          continue;
        }
        const isLast = i === childBlocks.length - 1;
        pushTextItem({
          kind: cb.type,
          text: rich.text,
          ...(cb.type === 'verse' && rich.lines ? { lines: rich.lines } : {}),
          em: rich.em,
          strong: rich.strong,
          sc: rich.sc,
          ...(isLast && attribution ? { attribution } : {}),
          ids,
          fnHrefs,
        }, cb.node, curDir, curLang);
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
      ...(attribution ? { attribution } : {}),
      ids,
      fnHrefs,
    }, node, curDir, curLang);
  }

  function emitParagraphOrLeaf(node, curDir, curLang) {
    // Check for non-dropcap embedded images inside a paragraph
    const imgs = [];
    function findImgs(n) {
      if (!n || !n.children) return;
      for (const ch of n.children) {
        if (!isElement(ch)) continue;
        const ct = tagName(ch);
        if (FORBIDDEN_TAGS.has(ct)) continue;
        if (ct === 'img' || ct === 'svg') {
          const info = getImageSrcFromNode(ch);
          if (info && !info.isDropcap && !isDropcapNode(ch, mergedCss)) {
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
    const isVerse = looksLikeVerseParagraph(node, mergedCss);
    const rich = extractRichInline(node, {
      preserveBreaks: isVerse,
      skipNodeSet: footnoteNodeSet,
      fnHrefs,
      cssHints: mergedCss,
      sourcePath,
      resolveImage,
      pageAnchors,
    });
    const ids = flushPendingIds(collectAnchorIds(node));

    // If paragraph is just an image (or image + caption), emit image block(s)
    if (imgs.length > 0 && resolveImage) {
      const onlyImg = !rich.text || rich.text.length < 3;
      if (onlyImg) {
        for (let i = 0; i < imgs.length; i++) {
          const asset = resolveImage(imgs[i].src, sourcePath);
          if (asset) {
            pushTextItem({
              kind: 'image',
              src: asset.src,
              ...(asset.width ? { width: asset.width } : {}),
              ...(asset.height ? { height: asset.height } : {}),
              alt: imgs[i].alt || '',
              caption: imgs[i].title || '',
              text: imgs[i].title || imgs[i].alt || '',
              ids: i === 0 ? ids : [],
            }, node, curDir, curLang);
          }
        }
        return;
      }
      // Both image and prose text: emit image(s) first, then prose
      for (let i = 0; i < imgs.length; i++) {
        const asset = resolveImage(imgs[i].src, sourcePath);
        if (asset) {
          pushTextItem({
            kind: 'image',
            src: asset.src,
            ...(asset.width ? { width: asset.width } : {}),
            ...(asset.height ? { height: asset.height } : {}),
            alt: imgs[i].alt || '',
            caption: imgs[i].title || '',
            text: imgs[i].title || imgs[i].alt || '',
            ids: [],
          }, node, curDir, curLang);
        }
      }
    }

    if (!rich.text) return;
    if (isPgLicenseText(rich.text)) {
      boilerplateTexts.push(rich.text);
      return;
    }

    // Scene breaks / asterisms (e.g. "* * *", "***", "⁂", "— — —", or class="asterism|tb|scene-break")
    const nodeClasses = getClasses(node);
    const isBreakClass = nodeClasses.some((c) => /^(asterism|scene-break|scenebreak|tb|thought-break|separator|ornament|dinkus)$/.test(c));
    const isBreakText = /^(?:\*(?:\s*\*){2,}|⁂|•(?:\s*•){2,}|—(?:\s*—){2,}|~(?:\s*~){2,}|§|\.(?:\s*\.){2,}|-{3,}|_{3,})$/.test(rich.text);
    if (isBreakText || (isBreakClass && rich.text.length <= 16)) {
      pushTextItem({
        kind: 'break',
        text: rich.text,
        ids,
      }, node, curDir, curLang);
      return;
    }

    if (isVerse) {
      const lineObjs = rich.lines || rich.text.split('\n').map((t) => ({ text: t, indent: 0 }));
      pushTextItem({
        kind: 'verse',
        text: rich.text,
        lines: lineObjs,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        ids,
        fnHrefs,
        ...(pageAnchors.length ? { pageLabel: pageAnchors[0] } : {}),
      }, node, curDir, curLang);
    } else {
      pushTextItem({
        kind: 'p',
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        ...(rich.dropcap ? { dropcap: rich.dropcap } : {}),
        ids,
        fnHrefs,
        ...(pageAnchors.length ? { pageLabel: pageAnchors[0] } : {}),
      }, node, curDir, curLang);
    }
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

    if (isTocNavNode(node)) return;

    if (footnoteNodeSet.has(node)) {
      const id = getAttr(node, 'id').trim();
      const entry =
        (id && footnoteById.get(id)) ||
        footnoteEntries.find((e) => e.allIds.some((x) => collectAnchorIds(node).has(x)));
      if (entry) {
        items.push({ kind: 'fn-inline', fnEntry: entry });
      }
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

    // Explicit chapter marker divs/sections
    if (
      (tag === 'div' || tag === 'section') &&
      (classes.includes('chapter') || epubTypes.includes('chapter'))
    ) {
      items.push({ kind: 'chapter-marker', ids: flushPendingIds(nodeId ? [nodeId] : []), epubTypes });
      if (node.children) for (const ch of node.children) walk(ch, nextDir, nextLang);
      return;
    }

    // Letters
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

    // Horizontal rules -> scene break
    if (tag === 'hr') {
      const ids = flushPendingIds(collectAnchorIds(node));
      items.push({ kind: 'break', text: '', ids });
      return;
    }

    // Headings
    if (HEADING_TAGS.has(tag)) {
      const fnHrefs = [];
      const rich = extractRichInline(node, {
        skipNodeSet: footnoteNodeSet,
        fnHrefs,
        cssHints: mergedCss,
        sourcePath,
        resolveImage,
      });
      const ids = flushPendingIds(collectAnchorIds(node));
      const level = parseInt(tag.slice(1), 10) || 2;
      if (rich.text) {
        pushTextItem({
          kind: 'h',
          tag,
          level,
          text: rich.text,
          em: rich.em,
          strong: rich.strong,
          sc: rich.sc,
          ids,
          fnHrefs,
        }, node, nextDir, nextLang);
      }
      return;
    }

    // Figures & standalone images
    if (tryEmitFigureOrImage(node, nextDir, nextLang)) {
      return;
    }

    // Tables
    if (tag === 'table') {
      const tbl = extractTableBlock(node, {
        skipNodeSet: footnoteNodeSet,
        cssHints: mergedCss,
        sourcePath,
      });
      if (tbl.skip) return;
      if (tbl.block) {
        const ids = flushPendingIds(collectAnchorIds(node));
        pushTextItem({ ...tbl.block, ids }, node, nextDir, nextLang);
        return;
      }
      // tbl.unwrap -> fall through to walk children
    }

    // Verse
    if (isVerseElement(node)) {
      emitVerseContainer(node, nextDir, nextLang);
      return;
    }

    // Blockquote / Epigraph
    if (
      tag === 'blockquote' ||
      epubTypes.includes('epigraph') ||
      classes.includes('epigraph')
    ) {
      emitBlockquote(node, nextDir, nextLang);
      return;
    }

    // Paragraphs
    if (tag === 'p') {
      emitParagraphOrLeaf(node, nextDir, nextLang);
      return;
    }

    // List items / definition terms
    if (tag === 'li' || tag === 'dd' || tag === 'dt') {
      if (!hasBlockDescendant(node, footnoteNodeSet)) {
        emitParagraphOrLeaf(node, nextDir, nextLang);
        return;
      }
    }

    // Leaf containers
    if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'figcaption' || tag === 'aside') {
      if (!hasBlockDescendant(node, footnoteNodeSet)) {
        emitParagraphOrLeaf(node, nextDir, nextLang);
        return;
      }
    }

    if (node.children) {
      for (const ch of node.children) walk(ch, nextDir, nextLang);
    }
  }

  if (body.children) {
    for (const ch of body.children) walk(ch, docDir, docLang);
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
  };
}
