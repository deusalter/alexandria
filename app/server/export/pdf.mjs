/* global document, window */ // of the page that is printed
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fileNameFor } from '../fs-atomic.mjs';
import {
  escapeXml,
  inlinesToPlainText,
  isShortEssay,
  loadManuscriptForExport,
  normalizeHref,
  parseInlines,
  parseMarkdown,
  verseEms,
  smartenText,
} from './markdown-ast.mjs';
import { isPartHeading } from './draft-import.mjs';
import { cslRunsToInlines, prepareManuscriptCitations, runsInto } from './scholar-citations.mjs';
import { printedLetters } from './pdf-letters.mjs';
import { hyphenateIn } from './hyphenate.mjs';
import { around, facesFor } from '../../ui/js/faces.js';
import { bookWay, hasCapitals, lineWay, setChapterWays, tableHtml, upright, wayAttrs } from './script.mjs';
import { sizeIn } from '../manuscripts/pictures.mjs';
import { registerShutdownHook } from '../runtime-hooks.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..', '..');
const FONTS_DIR = path.join(APP_DIR, 'ui', 'fonts');
const ELECTRON_WORKER = path.join(__dir, 'pdf-worker.cjs');

/**
 * Standard print book trim sizes (in inches) with classical bookbindery mirrored margins.
 * Inner (binding/gutter) margin is wider than outer margin; foot margin is taller than head margin
 * so the type area sits optically centered on the spread.
 */
export const TRIM_SIZES = {
  '5x8': {
    label: '5 \u00D7 8 in (pocket trade)',
    widthIn: 5.0,
    heightIn: 8.0,
    margin: { top: 0.72, bottom: 0.84, inner: 0.78, outer: 0.58 },
    defaultFontPt: 10.2,
  },
  '5.5x8.5': {
    label: '5.5 \u00D7 8.5 in (digest)',
    widthIn: 5.5,
    heightIn: 8.5,
    margin: { top: 0.76, bottom: 0.88, inner: 0.82, outer: 0.64 },
    defaultFontPt: 10.6,
  },
  '6x9': {
    label: '6 \u00D7 9 in (US trade)',
    widthIn: 6.0,
    heightIn: 9.0,
    margin: { top: 0.82, bottom: 0.94, inner: 0.90, outer: 0.70 },
    defaultFontPt: 11.0,
  },
  'trade-uk': {
    label: '129 \u00D7 198 mm (B-format UK)',
    widthIn: 129 / 25.4,
    heightIn: 198 / 25.4,
    margin: { top: 0.72, bottom: 0.84, inner: 0.78, outer: 0.58 },
    defaultFontPt: 10.2,
  },
  royal: {
    label: '156 \u00D7 234 mm (Royal)',
    widthIn: 156 / 25.4,
    heightIn: 234 / 25.4,
    margin: { top: 0.84, bottom: 0.96, inner: 0.92, outer: 0.72 },
    defaultFontPt: 11.0,
  },
  a5: {
    label: 'A5 (148 \u00D7 210 mm)',
    widthIn: 148 / 25.4,
    heightIn: 210 / 25.4,
    margin: { top: 0.78, bottom: 0.90, inner: 0.85, outer: 0.66 },
    defaultFontPt: 10.5,
  },
  letter: {
    label: 'US Letter (8.5 \u00D7 11 in)',
    widthIn: 8.5,
    heightIn: 11.0,
    margin: { top: 1.0, bottom: 1.1, inner: 1.35, outer: 1.15 },
    defaultFontPt: 11.5,
  },
  a4: {
    label: 'A4 (210 \u00D7 297 mm)',
    widthIn: 210 / 25.4,
    heightIn: 297 / 25.4,
    margin: { top: 1.0, bottom: 1.15, inner: 1.3, outer: 1.1 },
    defaultFontPt: 11.5,
  },
};

const FONT_CATALOG = {
  'EB Garamond': [
    { file: 'eb-garamond/EBGaramond-VF.woff2', format: 'woff2', style: 'normal', weight: '400 800' },
    { file: 'eb-garamond/EBGaramond-Italic-VF.woff2', format: 'woff2', style: 'italic', weight: '400 800' },
  ],
  'Libertinus Serif': [
    { file: 'libertinus-serif/LibertinusSerif-Regular.woff2', format: 'woff2', style: 'normal', weight: '400' },
    { file: 'libertinus-serif/LibertinusSerif-Semibold.woff2', format: 'woff2', style: 'normal', weight: '600' },
    { file: 'libertinus-serif/LibertinusSerif-Bold.woff2', format: 'woff2', style: 'normal', weight: '700' },
    { file: 'libertinus-serif/LibertinusSerif-Italic.woff2', format: 'woff2', style: 'italic', weight: '400' },
    { file: 'libertinus-serif/LibertinusSerif-BoldItalic.woff2', format: 'woff2', style: 'italic', weight: '700' },
  ],
  'Libre Caslon Text': [
    { file: 'libre-caslon-text/LibreCaslonText-VF.woff2', format: 'woff2', style: 'normal', weight: '400 700' },
    { file: 'libre-caslon-text/LibreCaslonText-Italic-VF.woff2', format: 'woff2', style: 'italic', weight: '400 700' },
  ],
  'Source Serif 4': [
    { file: 'source-serif-4/SourceSerif4-VF.woff2', format: 'woff2', style: 'normal', weight: '200 900' },
    { file: 'source-serif-4/SourceSerif4-Italic-VF.woff2', format: 'woff2', style: 'italic', weight: '200 900' },
  ],
  Literata: [
    { file: 'literata/Literata-VF.woff2', format: 'woff2', style: 'normal', weight: '200 900' },
    { file: 'literata/Literata-Italic-VF.woff2', format: 'woff2', style: 'italic', weight: '200 900' },
  ],
  Newsreader: [
    { file: 'newsreader/Newsreader-VF.woff2', format: 'woff2', style: 'normal', weight: '200 800' },
    { file: 'newsreader/Newsreader-Italic-VF.woff2', format: 'woff2', style: 'italic', weight: '200 800' },
  ],
  'Crimson Pro': [
    { file: 'crimson-pro/CrimsonPro-VF.woff2', format: 'woff2', style: 'normal', weight: '200 900' },
    { file: 'crimson-pro/CrimsonPro-Italic-VF.woff2', format: 'woff2', style: 'italic', weight: '200 900' },
  ],
};

// These have no accented Greek: the whole word comes from another face, not some of its letters (as in ui/fonts/fonts.css).
const WITHOUT_GREEK = new Set(['Crimson Pro', 'Source Serif 4', 'Libre Caslon Text']);

function buildFontFaceCss(fontName) {
  const faces = FONT_CATALOG[fontName] || FONT_CATALOG['EB Garamond'];
  const actualName = FONT_CATALOG[fontName] ? fontName : 'EB Garamond';
  const rules = [];
  for (const face of faces) {
    const absPath = path.join(FONTS_DIR, face.file);
    if (!fsSync.existsSync(absPath)) continue;
    const url = pathToFileURL(absPath).href;
    rules.push(
      `@font-face { font-family: ${JSON.stringify(actualName)}; font-style: ${face.style}; font-weight: ${face.weight}; font-display: block; src: url(${JSON.stringify(url)}) format(${JSON.stringify(face.format)});${WITHOUT_GREEK.has(actualName) ? ' unicode-range: U+0-36F, U+400-1EFF, U+2000-10FFFF;' : ''} }`
    );
  }
  // Mono face for code snippets
  const monoPath = path.join(FONTS_DIR, 'commit-mono/commit-mono-latin-400-normal.woff2');
  if (fsSync.existsSync(monoPath)) {
    rules.push(
      `@font-face { font-family: "Commit Mono"; font-style: normal; font-weight: 400; font-display: block; src: url(${JSON.stringify(pathToFileURL(monoPath).href)}) format("woff2"); }`
    );
  }
  return { fontFamily: actualName, css: rules.join('\n') };
}

function toRoman(num) {
  const map = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'],
    [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'],
    [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let n = Math.max(1, Math.floor(num));
  let out = '';
  for (const [val, sym] of map) {
    while (n >= val) { out += sym; n -= val; }
  }
  return out;
}

function createChapterContext({ citationStyle, smartTypography, hyphenate, space, chapterCitations = null, book = {}, notesBefore = 0 }) {
  const footnotes = []; // { id, num, html }
  const usedFootnoteLabels = new Set();
  const numberOf = new Map(); // a footnote you refer to more than once is one note with one number
  let imageAltCount = 0;
  const addFootnote = (blocks, renderBlocksFn) => {
    const num = notesBefore + footnotes.length + 1;
    const id = `fn-${num}`;
    const html = renderBlocksFn(blocks, false);
    footnotes.push({ id, num, html });
    return { id, num };
  };
  const getChapterCitation = (index) => (chapterCitations ? chapterCitations.get(index) : null);
  return {
    citationStyle,
    smartTypography,
    hyphenate,
    space,
    book,
    footnotes,
    usedFootnoteLabels,
    numberOf,
    markImageAlt: () => { imageAltCount += 1; },
    getImageAltCount: () => imageAltCount,
    addFootnote,
    getChapterCitation,
  };
}

// A long web address goes on in the next line where it has a joint: after `=` and `&`, before every other sign, never right behind `https://`. So no line seems to end in a full stop or a hyphen.
// A line would end behind a slash, a question mark or a hyphen by itself: each is held to the letter after it, also where several signs follow each other.
const ADDRESS = /((?:https?:\/\/|www\.)[^\s<>]{20,})/i, JOINT = /(?<=[=&])(?=.)|(?<![:/])(?=\/[^/])|(?<!\/|^(?:https?:\/\/)?www)(?=[.,?#%~_-][\p{L}\p{N}])/iu, HELD = /^(?:https?:\/\/|(?=[/?-]))[^\p{L}\p{N}]*./iu;
const piece = (x) => { const [held = ''] = HELD.exec(x) || []; return (held && `<span class="held">${escapeXml(held)}</span>`) + escapeXml(x.slice(held.length)); };
const printed = (text) => text.split(ADDRESS).map((x, i) => (i % 2 ? x.split(JOINT).map(piece).join('<wbr>') : escapeXml(x))).join('');

// The last word of a paragraph is left whole, as in the Reader: half a word is no line to end on.
function endWhole(html) {
  let i = html.length, tag = false; for (; i > 0; i--) { const c = html[i - 1]; if (c === '>') tag = true; else if (c === '<') tag = false; else if (!tag && /\s/.test(c)) break; }
  return html.slice(0, i) + html.slice(i).replaceAll('\u00AD', '');
}

/** No line begins with a dash: it is joined to what stands before it, also across the edge of italics. */
const dashed = (text, before) => {
  const joined = text.replace(/(?<=[^\s\u2060])\u2014/g, '\u2060\u2014').replace(/ (?=[\u2013\u2014](?: |$))/g, '\u00A0'); // nor with a dash that has spaces
  return joined.startsWith('\u2014') && /(?:[^\s>]|<\/[a-z]+>)$/.test(before) ? `\u2060${joined}` : joined;
};
/** Two note marks side by side would be read as one number: a comma stands between them. */
const apart = (html) => (/<sup class="fn-ref"[^>]*>\d+<\/sup>(?:<\/(?:em|strong|del|u|mark|a|span)>)*$/.test(html) ? '&#8288;<sup class="fn-comma">,</sup>' : '');

function renderInlines(inlines, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen = true) {
  let out = '';
  for (const node of inlines || []) {
    if (node.type === 'text') {
      out += printed(dashed(ctx.hyphenate && allowHyphen ? ctx.hyphenate(node.text) : node.text, out));
    } else if (node.type === 'em') {
      out += `<em>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen)}</em>`;
    } else if (node.type === 'strong') {
      out += `<strong>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen)}</strong>`;
    } else if (node.type === 'strongEm') {
      out += `<strong><em>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen)}</em></strong>`;
    } else if (node.type === 'smallCaps') {
      // Never insert soft hyphens inside OpenType small caps (EB Garamond renders \u00AD visibly under smcp)
      out += `<span class="sc">${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, false)}</span>`;
    } else if (node.type === 'superscript') {
      out += `<sup>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, false)}</sup>`;
    } else if (node.type === 'underline') {
      out += `<u>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen)}</u>`;
    } else if (node.type === 'highlight') {
      out += `<mark>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen)}</mark>`;
    } else if (node.type === 'strike') {
      out += `<del>${renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen)}</del>`;
    } else if (node.type === 'code') {
      out += `<code>${escapeXml(node.text)}</code>`;
    } else if (node.type === 'image') {
      ctx.markImageAlt?.();
      if (node.alt) out += escapeXml(node.alt);
    } else if (node.type === 'lineBreak') {
      out += '<br/>';
    } else if (node.type === 'link') {
      const safeUrl = normalizeHref(node.href);
      const inner = renderInlines(node.children, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen);
      if (safeUrl && !safeUrl.startsWith('#')) {
        out += `<a class="print-link" href="${escapeXml(safeUrl)}">${inner}</a>`;
      } else {
        out += inner;
      }
    } else if (node.type === 'footnoteRef') {
      if (allowFootnotes) {
        ctx.usedFootnoteLabels?.add(node.label);
        for (const inner of chapterFootnotes?.get(node.label)?.folds || []) ctx.usedFootnoteLabels?.add(inner);
        const fnBlocks = chapterFootnotes?.get(node.label) || [{ type: 'paragraph', inlines: [{ type: 'text', text: `[Note ${node.label}]` }] }];
        const again = ctx.numberOf.get(node.label), { id, num } = again ? { num: again } : ctx.addFootnote(fnBlocks, renderBlocksFn);
        ctx.numberOf.set(node.label, num);
        out = out.replace(/ +$/, '');
        out += `${apart(out)}&#8288;<sup class="fn-ref"${again ? '' : ` data-fn-id="${id}"`}>${num}</sup>`; // the note stands at the foot of the first page that has its number
      } else {
        out += escapeXml(`[${node.label}]`);
      }
    } else if (node.type === 'scholarCitation') {
      const cite = ctx.getChapterCitation(node.index);
      if (!cite) continue;
      if (cite.isNoteStyle && !cite.inFootnote && allowFootnotes) {
        const noteInlines = cslRunsToInlines(cite.noteRuns || cite.runs || []);
        const { id, num } = ctx.addFootnote([{ type: 'paragraph', inlines: noteInlines }], renderBlocksFn);
        out = out.replace(/ +$/, '');
        out += `${apart(out)}&#8288;<sup class="fn-ref" data-fn-id="${id}">${num}</sup>`;
      } else {
        const inlineRuns = cslRunsToInlines(cite.runs || [], { trimTrailingPeriod: cite.trimTrailingPeriod });
        if (cite.takesSpace && runsInto(node.before || '')) out += ' ';
        out += renderInlines(inlineRuns, ctx, chapterFootnotes, false, renderBlocksFn, allowHyphen);
      }
    } else if (node.type === 'citation') {
      const fallback = parseInlines(node.raw, { smartTypography: ctx.smartTypography, disableCitations: true });
      out += renderInlines(fallback, ctx, chapterFootnotes, allowFootnotes, renderBlocksFn, allowHyphen);
    }
  }
  return out.replace(/([^\s>\u2060])((?:<\/?(?:em|strong|del|u|mark|span|a)\b[^<>]*>)+)\u2014/g, '$1\u2060$2\u2014') // italics that open on a dash
    .replace(/ ((?:<(?:em|strong|del|u|mark|span)\b[^<>]*>)+)(?=[\u2013\u2014] )/g, '\u00A0$1');
}

/**
 * Wrap the opening 3-4 words of a chapter's first prose paragraph in a real small-caps lead-in span
 * (classic fine-press bookmaking detail). Strips any soft hyphens from the small-caps span so
 * OpenType smcp never draws a stray hyphen inside un-broken words.
 */
function applySmallCapsLeadIn(html) {
  const match = /^([^<]+)/.exec(html);
  if (!match) return html;
  const lead = match[1].replace(/(?:https?:\/\/|www\.)[^]*/i, ''); // an address is not set in capitals
  const words = lead.match(/\S+\s*/g);
  if (!words || words.length < 2) return html;
  const take = words[0].trim().length <= 3 && words.length >= 4 ? 4 : Math.min(3, words.length);
  const head = words.slice(0, take).join('');
  const trimmedHead = head.trimEnd().replace(/\u00AD/g, '');
  const trailingSpace = head.slice(head.trimEnd().length);
  const rest = html.slice(head.length);
  return `<span class="lead-in">${trimmedHead}</span>${trailingSpace}${rest}`;
}

function renderChapterBlocks(blocks, ctx, chapterFootnotes, { smallCapsLeadIn = true } = {}) {
  const way = (w) => wayAttrs(w, ctx.book);
  const renderBlocksFn = (list, allowFootnotes = true, isTopLevel = false) => {
    const out = [];
    let afterBreak = isTopLevel;
    let leadInApplied = !smallCapsLeadIn || !isTopLevel;

    for (const block of list || []) {
      if (block.type === 'heading') {
        const level = Math.max(2, Math.min(4, block.level === 1 ? 2 : block.level));
        // Never hyphenate headings
        const inner = renderInlines(block.inlines, ctx, chapterFootnotes, allowFootnotes, (b, af) => renderBlocksFn(b, af, false), false);
        out.push(`<h${level} class="flow-block flow-heading"${way(block)}>${inner}</h${level}>`);
        afterBreak = true;
      } else if (block.type === 'figure') {
        const caption = renderInlines(block.inlines, ctx, chapterFootnotes, allowFootnotes, (b, af) => renderBlocksFn(b, af, false));
        const { w, h } = sizeIn(block.picture, ctx.space.wide, ctx.space.high * (block.alt.length > 400 ? 0.5 : 1));
        out.push(`<figure class="flow-block flow-figure"><img src="data:${block.picture.mime};base64,${block.picture.data.toString('base64')}" alt="${escapeXml(block.alt)}" style="width:${w.toFixed(3)}in;height:${h.toFixed(3)}in">${caption ? `<figcaption${way(block)}>${caption}</figcaption>` : ''}</figure>`);
      } else if (block.type === 'sceneBreak') {
        out.push('<p class="flow-block scene-break" aria-label="Scene break">*&#x2002;*&#x2002;*</p>');
        afterBreak = true;
      } else if (block.type === 'blockquote') {
        const inner = renderBlocksFn(block.blocks, allowFootnotes, false);
        out.push(`<blockquote class="flow-block"${way(block)}>${inner}</blockquote>`);
        afterBreak = true;
      } else if (block.type === 'verse') {
        // Never hyphenate verse lines
        const ems = verseEms(block.indents), lines = (block.lines || [])
          .map((ln, i) => `<p class="verse-line"${way(block.ways?.[i])}${ems[i] ? ` style="margin-inline-start:${ems[i]}em"` : ''}>${renderInlines(ln, ctx, chapterFootnotes, allowFootnotes, (b, af) => renderBlocksFn(b, af, false), false) || '&#160;'}</p>`)
          .join('');
        out.push(`<div class="flow-block verse"${way({ dir: block.dir })}>${lines}</div>`);
        afterBreak = true;
      } else if (block.type === 'table') {
        out.push(tableHtml(block, { way, cls: 'flow-block', cell: (inlines, head) => renderInlines(inlines, ctx, chapterFootnotes, allowFootnotes, (b, af) => renderBlocksFn(b, af, false), !head) }));
        afterBreak = true;
      } else if (block.type === 'codeBlock') {
        out.push(`<pre class="flow-block"${way({ dir: 'ltr' })}><code>${escapeXml(block.text || '')}</code></pre>`);
        afterBreak = true;
      } else if (block.type === 'list') {
        const tag = block.ordered ? 'ol' : 'ul';
        const startAttr = block.ordered && block.start > 1 ? ` start="${block.start}"` : '';
        const items = (block.items || [])
          .map((itemBlocks) => `<li>${renderBlocksFn(itemBlocks, allowFootnotes, false)}</li>`)
          .join('');
        out.push(`<${tag} class="flow-block"${startAttr}${way(block)}>${items}</${tag}>`);
        afterBreak = true;
      } else if (block.type === 'paragraph') {
        let inner = endWhole(renderInlines(block.inlines, ctx, chapterFootnotes, allowFootnotes, (b, af) => renderBlocksFn(b, af, false)));
        if (!leadInApplied) {
          if (hasCapitals(block.lang)) inner = applySmallCapsLeadIn(inner);
          leadInApplied = true;
        }
        const cls = afterBreak ? 'flow-block body-para first-para' : 'flow-block body-para';
        out.push(`<p class="${cls}"${way(block)}>${inner}</p>`);
        afterBreak = false;
      }
    }
    return out.join('\n');
  };

  return renderBlocksFn(blocks, true, true);
}

function stripDuplicateChapterHeading(blocks, chapterTitle, smartTypography = true) {
  if (!blocks.length || !chapterTitle) return { blocks, headingInlines: null };
  const first = blocks[0];
  if (first.type === 'heading' && first.level === 1) {
    const text = inlinesToPlainText(first.inlines).trim().toLowerCase();
    const rawTarget = String(chapterTitle).trim().toLowerCase();
    const smartTarget = smartTypography ? smartenText(chapterTitle).trim().toLowerCase() : rawTarget;
    if (text === rawTarget || text === smartTarget) {
      return { blocks: blocks.slice(1), headingInlines: first.inlines };
    }
  }
  return { blocks, headingInlines: null };
}

/**
 * In-page Chromium book paginator script.
 * Lays out front matter, parts, chapters, and bibliography onto exact trim-sized recto/verso sheets
 * with mirrored margins, suppressed running heads on chapter openers/front/blank pages,
 * recto chapter openings, widows/orphans control, full justification across split paragraphs,
 * and per-page bottom footnotes above a short hairline rule.
 */
export function buildPaginatorScript({ rectoChapters, bookRunningHead, includeHalfTitle, dir = 'ltr' }) {
  const safeBookHead = JSON.stringify(bookRunningHead).replace(/</g, '\\u003c');
  return `
window.__ALEX_PAGINATE__ = function paginateBook() {
  const source = document.getElementById('book-source');
  const output = document.getElementById('book-pages');
  const rectoChapters = ${JSON.stringify(Boolean(rectoChapters))};
  const bookHead = ${safeBookHead};

  const toRoman = (num) => {
    const tbl = [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']];
    let n = Math.max(1, num), s = '';
    for (const [v, sym] of tbl) { while (n >= v) { s += sym; n -= v; } }
    return s;
  };

  let physicalPage = 0; // 1-based physical sheet index (odd = recto/right, even = verso/left)
  let bodyFolio = 0;    // Arabic folio counter starting at 1 on first body chapter
  let frontFolio = 0;   // Roman folio counter for front matter
  const chapterStarts = [];

  const tocFolios = {}; // the folio each line of the contents page names
  // A running head too long for the page stops at a comma or a colon, or else after a whole word.
  function fitHead(slot) {
    const full = slot.textContent, fits = () => slot.scrollWidth <= slot.clientWidth + 0.5;
    if (fits()) return;
    const first = full.split(/[:;,\\u2014]|\\s\\u2013\\s/)[0].replace(/[\\s\\u2060]+$/, '');
    if (first.length >= 8 && first !== full) { slot.textContent = first; if (fits()) return; }
    const words = full.split(/\\s+/);
    while (words.length > 1) {
      words.pop();
      slot.textContent = words.join(' ').replace(/[\\s\\u2060,;:.\\u2013\\u2014-]+$/, '') + '\\u2026';
      if (fits()) return;
    }
    slot.textContent = full; // one long word: the edge cuts it
  }

  function makeSheet({ kind, runningHead, showHead, folioText, folioPlace, blank }) {
    physicalPage++;
    const side = physicalPage % 2 === 1 ? 'recto' : 'verso';
    const sheet = document.createElement('section');
    sheet.className = 'book-sheet ' + side + ' kind-' + kind + (blank ? ' is-blank' : '');
    sheet.dataset.page = String(physicalPage);
    sheet.dataset.side = side;

    if (!blank) {
      const headBar = document.createElement('div');
      headBar.className = 'running-head-bar';
      if (showHead) {
        const leftSlot = document.createElement('span');
        leftSlot.className = 'rh-slot rh-left';
        const centerSlot = document.createElement('span');
        centerSlot.className = 'rh-slot rh-center';
        const rightSlot = document.createElement('span');
        rightSlot.className = 'rh-slot rh-right';

        if (side === '${dir === 'rtl' ? 'recto' : 'verso'}') { // the number goes to the outer edge
          if (folioPlace === 'top' && folioText) leftSlot.textContent = folioText;
        } else {
          if (folioPlace === 'top' && folioText) rightSlot.textContent = folioText;
        }
        centerSlot.textContent = side === 'verso' ? bookHead : runningHead || bookHead;
        headBar.append(leftSlot, centerSlot, rightSlot);
      }
      sheet.appendChild(headBar);

      const contentArea = document.createElement('div');
      contentArea.className = 'page-body';
      sheet.appendChild(contentArea);

      const fnArea = document.createElement('div');
      fnArea.className = 'page-footnotes';
      fnArea.style.display = 'none';
      sheet.appendChild(fnArea);

      const footBar = document.createElement('div');
      footBar.className = 'folio-foot-bar';
      if (folioPlace === 'bottom' && folioText) {
        const f = document.createElement('span');
        f.className = 'folio-num';
        f.textContent = folioText;
        footBar.appendChild(f);
      }
      sheet.appendChild(footBar);
    }

    output.appendChild(sheet);
    const head = sheet.querySelector('.rh-center');
    if (head) fitHead(head);
    return sheet;
  }

  function ensureRecto() {
    // Next page will be physicalPage + 1. If physicalPage is odd, next page is even (verso), so insert a blank verso.
    if (physicalPage % 2 === 1) {
      if (bodyFolio > 0) bodyFolio++;
      else if (frontFolio > 0) frontFolio++;
      makeSheet({ kind: 'blank', showHead: false, folioText: '', folioPlace: 'none', blank: true });
    }
  }

  function getLineRects(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const raw = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
    const lines = [];
    for (const r of raw) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(r.top - last.top) < Math.max(r.height, last.height) * 0.6) {
        last.bottom = Math.max(last.bottom, r.bottom);
        last.top = Math.min(last.top, r.top);
        last.right = Math.max(last.right, r.right);
        last.left = Math.min(last.left, r.left);
        last.width = last.right - last.left;
      } else {
        lines.push({ top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right, width: r.width });
      }
    }
    return lines;
  }

  function collectTextNodes(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && n.nodeValue.length > 0) nodes.push(n);
    }
    return nodes;
  }

  function offsetToNodePos(textNodes, totalOffset) {
    let acc = 0;
    for (const node of textNodes) {
      const len = node.nodeValue.length;
      if (totalOffset <= acc + len) {
        return { node, offset: totalOffset - acc };
      }
      acc += len;
    }
    const last = textNodes[textNodes.length - 1];
    return { node: last, offset: last ? last.nodeValue.length : 0 };
  }

  function measureRangeEndBottom(el, textNodes, charOffset) {
    if (charOffset <= 0) return el.getBoundingClientRect().top;
    const pos = offsetToNodePos(textNodes, charOffset);
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(pos.node, pos.offset);
    const rects = range.getClientRects();
    let maxB = el.getBoundingClientRect().top;
    for (const r of rects) {
      if (r.width > 0.2 && r.bottom > maxB) maxB = r.bottom;
    }
    return maxB;
  }

  function countLinesUpTo(el, textNodes, charOffset) {
    if (charOffset <= 0) return 0;
    const pos = offsetToNodePos(textNodes, charOffset);
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(pos.node, pos.offset);
    const raw = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
    const lines = [];
    for (const r of raw) {
      if (!lines.some((ln) => Math.abs(ln.top - r.top) < Math.max(ln.height, r.height) * 0.6)) {
        lines.push({ top: r.top, height: r.height });
      }
    }
    return lines.length;
  }

  /**
   * Split a paragraph <p> currently mounted inside container so the first part fits <= maxBottom,
   * respecting orphans and widows. Returns { action: 'moveAll' } or { action: 'split', restEl, snapshotHtml }.
   */
  // A line reaches lower than its letters, by half the leading, and that has to be on the page too.
  const below = (pEl, lines) => Math.max(0, pEl.getBoundingClientRect().bottom - lines[lines.length - 1].bottom);

  function splitParagraphToFit(pEl, maxBottom, minOrphans = 2, minWidows = 2, contClass = 'flow-block body-para cont-para') {
    const lines = getLineRects(pEl);
    const totalLines = lines.length;
    if (totalLines < minOrphans + minWidows) return { action: 'moveAll' };
    maxBottom -= below(pEl, lines);

    let fittingLines = 0;
    for (const ln of lines) {
      if (ln.bottom <= maxBottom + 0.5) fittingLines++;
      else break;
    }
    if (fittingLines < minOrphans) return { action: 'moveAll' };
    if (totalLines - fittingLines < minWidows) {
      fittingLines = totalLines - minWidows;
      if (fittingLines < minOrphans) return { action: 'moveAll' };
    }

    const targetBottom = lines[fittingLines - 1].bottom + 0.5;
    const textNodes = collectTextNodes(pEl);
    const totalChars = textNodes.reduce((s, n) => s + n.nodeValue.length, 0);
    if (totalChars < 4) return { action: 'moveAll' };

    // Binary search largest char offset whose bottom <= targetBottom and line count <= fittingLines
    let lo = 1, hi = totalChars - 1, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const b = measureRangeEndBottom(pEl, textNodes, mid);
      const lc = countLinesUpTo(pEl, textNodes, mid);
      if (b <= targetBottom && lc <= fittingLines) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best <= 0 || best >= totalChars) return { action: 'moveAll' };

    // Snap split point cleanly to a word boundary or soft hyphen (\u00AD), and in a web address to one of its joints
    const fullText = textNodes.map((n) => n.nodeValue).join('');
    const joints = new Set();
    let before = 0, passed = 0;
    for (const w of pEl.querySelectorAll('wbr')) {
      while (passed < textNodes.length && textNodes[passed].compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING) before += textNodes[passed++].nodeValue.length;
      joints.add(before);
    }
    const parts = (i) => /[\\s\\u00AD-]/.test(fullText[i]) && !joints.has(i); // a hyphen at a joint belongs to what follows it
    const canEnd = (i) => joints.has(i) || parts(i - 1);
    let splitAt = best;
    if (splitAt < fullText.length && !parts(splitAt)) {
      while (splitAt > 1 && !canEnd(splitAt)) splitAt--;
      if (!canEnd(splitAt)) return { action: 'moveAll' };
    }

    const snapshotHtml = pEl.innerHTML;
    const wasSplitPara = pEl.classList.contains('split-para');
    const endedOnSoftHyphen = fullText[splitAt - 1] === '\\u00AD';
    const pos = offsetToNodePos(textNodes, splitAt);
    const tailRange = document.createRange();
    tailRange.setStart(pos.node, pos.offset);
    tailRange.setEnd(pEl, pEl.childNodes.length);
    const tailFrag = tailRange.extractContents();

    // Trim trailing whitespace on first half; convert trailing soft hyphen into real visible hyphen
    const leftTexts = collectTextNodes(pEl);
    if (leftTexts.length) {
      const lastNode = leftTexts[leftTexts.length - 1];
      if (endedOnSoftHyphen) {
        lastNode.nodeValue = lastNode.nodeValue.replace(/\\u00AD+$/, '-');
      } else {
        lastNode.nodeValue = lastNode.nodeValue.replace(/\\s+$/, '');
      }
    }

    const restEl = document.createElement('p');
    restEl.className = contClass;
    if (pEl.dataset.look) { restEl.dataset.look = pEl.dataset.look; restEl.classList.add(pEl.dataset.look); } // a Word paragraph keeps its style
    restEl.appendChild(tailFrag);
    // Trim leading whitespace on continuation half
    const rightTexts = collectTextNodes(restEl);
    if (rightTexts.length) {
      rightTexts[0].nodeValue = rightTexts[0].nodeValue.replace(/^\\s+/, '');
    }

    // Never leave the last line a word short: if the leading word of restEl fits on fittingLines without wrapping, pull it back.
    let apart = /\\s/.test(fullText[splitAt - 1] + (fullText[splitAt] || '')); // what was one word stays one
    if (!endedOnSoftHyphen && restEl.firstChild && restEl.firstChild.nodeType === Node.TEXT_NODE) {
      let pullGuard = 0;
      while (pullGuard++ < 12 && restEl.firstChild && restEl.firstChild.nodeType === Node.TEXT_NODE) {
        const m = /^([^\\s]+)(\\s*)/.exec(restEl.firstChild.nodeValue || '');
        if (!m) break;
        const next = restEl.firstChild.nextSibling;
        if (!m[2] && m[0].length === restEl.firstChild.nodeValue.length && next && next.nodeName !== 'WBR') break; // the word goes on in what follows
        const word = m[1];
        const savedLeft = pEl.innerHTML;
        const savedRight = restEl.firstChild.nodeValue;
        const lt = collectTextNodes(pEl);
        if (!lt.length) break;
        lt[lt.length - 1].nodeValue += (apart ? ' ' : '') + word;
        pEl.classList.remove('split-para');
        const newLines = getLineRects(pEl);
        const newLast = newLines[newLines.length - 1];
        if (newLines.length <= fittingLines && newLast && newLast.bottom <= maxBottom + 0.5) {
          apart = m[2] !== '';
          restEl.firstChild.nodeValue = savedRight.slice(m[0].length);
          if (!restEl.firstChild.nodeValue) restEl.removeChild(restEl.firstChild);
        } else {
          pEl.innerHTML = savedLeft;
          break;
        }
      }
    }

    // Only justify the last line if it naturally fills >= 88% of the measure and avoids stretched inter-word gaps
    pEl.classList.remove('split-para');
    const afterLines = getLineRects(pEl);
    const lastLine = afterLines[afterLines.length - 1];
    const measureW = pEl.clientWidth || 1;
    if (lastLine && lastLine.width >= measureW * 0.88) {
      const fontSizePx = parseFloat(getComputedStyle(pEl).fontSize) || 14;
      const lastLineText = (() => {
        const tn = collectTextNodes(pEl);
        const totalLen = tn.reduce((s, n) => s + n.nodeValue.length, 0);
        if (!totalLen) return '';
        let lo2 = 0, hi2 = totalLen, startOfLast = 0;
        const targetCount = afterLines.length;
        while (lo2 <= hi2) {
          const mid2 = (lo2 + hi2) >> 1;
          if (countLinesUpTo(pEl, tn, mid2) < targetCount) {
            startOfLast = mid2;
            lo2 = mid2 + 1;
          } else {
            hi2 = mid2 - 1;
          }
        }
        return tn.map((n) => n.nodeValue).join('').slice(startOfLast).trim();
      })();
      const spaceCount = (lastLineText.match(/\\s+/g) || []).length;
      const extraPerGap = spaceCount > 0 ? (measureW - lastLine.width) / spaceCount : Infinity;
      if (spaceCount >= 3 && extraPerGap <= fontSizePx * 0.55) {
        pEl.classList.add('split-para');
        if (getLineRects(pEl).length > afterLines.length) {
          pEl.classList.remove('split-para');
        }
      }
    }

    if (!restEl.textContent.trim()) {
      pEl.innerHTML = snapshotHtml;
      if (!wasSplitPara) pEl.classList.remove('split-para');
      return { action: 'none' };
    }
    return { action: 'split', restEl, snapshotHtml, wasSplitPara };
  }

  /**
   * Split any multi-line or multi-child flow block across pages so no text is ever clipped.
   */
  function splitBlockToFit(node, maxBottom, forceSplit, { allowGiantListItem = false } = {}) {
    // 1. Body prose paragraph
    if (node.tagName === 'P' && node.classList.contains('body-para')) {
      const minO = forceSplit ? 1 : 2;
      const minW = forceSplit ? 1 : 2;
      return splitParagraphToFit(node, maxBottom, minO, minW);
    }

    // 2. Verse / poem (<div class="verse"><p class="verse-line">...</p></div>)
    if (node.classList.contains('verse')) {
      const lines = Array.from(node.children);
      if (!lines.length) return { action: 'moveAll' };
      let fitCount = 0;
      for (const ln of lines) {
        if (ln.getBoundingClientRect().bottom <= maxBottom + 0.5) fitCount++;
        else break;
      }
      if (!forceSplit) {
        if (fitCount < 2) return { action: 'moveAll' };
        if (lines.length - fitCount === 1 && fitCount > 2) fitCount--;
      } else if (fitCount < 1) {
        if (lines.length > 1) {
          fitCount = 1;
        } else {
          const singleSplit = splitParagraphToFit(lines[0], maxBottom, 1, 1, 'verse-line');
          if (singleSplit.action === 'split') {
            const restVerse = document.createElement('div');
            restVerse.className = 'flow-block verse verse-cont';
            restVerse.appendChild(singleSplit.restEl);
            return { action: 'split', restEl: restVerse };
          }
          return { action: 'moveAll' };
        }
      }
      if (fitCount >= lines.length) return { action: 'none' };
      const restVerse = document.createElement('div');
      restVerse.className = 'flow-block verse verse-cont';
      for (let i = fitCount; i < lines.length; i++) restVerse.appendChild(lines[i]);
      return { action: 'split', restEl: restVerse };
    }

    // Table: whole when it is short, else between rows, under the same head
    if (node.tagName === 'TABLE') {
      const bottom = (el) => el.getBoundingClientRect().bottom, high = (el) => el.getBoundingClientRect().height;
      const box = node.closest('.page-body'), room = maxBottom - (box || node).getBoundingClientRect().top;
      if (!forceSplit && high(node) < room / 2) return { action: 'moveAll' };
      // The columns stay as wide as they are, whatever goes on to the next page.
      if (!node.querySelector('colgroup')) {
        const cols = document.createElement('colgroup');
        for (const cell of node.rows[0].cells) { const c = document.createElement('col'); c.style.width = cell.getBoundingClientRect().width + 'px'; cols.appendChild(c); }
        node.style.width = node.getBoundingClientRect().width + 'px';
        node.style.tableLayout = 'fixed';
        node.insertBefore(cols, node.firstChild);
      }
      // A head that would take much of every page stands once, and can be parted like any row.
      if (node.tHead && high(node.tHead) > room / 4) {
        node.tBodies[0].prepend(...node.tHead.rows);
        node.tHead.remove();
        for (const c of node.querySelectorAll('th')) c.style.verticalAlign = 'top';
      }
      const rows = Array.from(node.tBodies[0].rows);
      if (!rows.length) return { action: 'moveAll' };
      const rest = (list) => {
        const t = node.cloneNode(false);
        t.classList.add('table-cont');
        t.appendChild(node.querySelector('colgroup').cloneNode(true));
        if (node.tHead) { const h = node.tHead.cloneNode(true); h.dataset.again = ''; t.appendChild(h); }
        const tb = document.createElement('tbody');
        for (const r of list) tb.appendChild(r);
        t.appendChild(tb);
        return { action: 'split', restEl: t };
      };
      let fit = 0;
      while (fit < rows.length && bottom(rows[fit]) <= maxBottom + 0.5) fit++;
      if (fit >= rows.length) return { action: 'none' };
      if (!forceSplit && fit < 2) return { action: 'moveAll' };
      if (rows.length - fit === 1 && fit > 2) fit--;
      if (fit > 0) return rest(rows.slice(fit));
      // One row longer than a page goes on in a row of its own.
      const more = rows[0].cloneNode(false);
      let cut = false;
      for (const cell of Array.from(rows[0].cells)) {
        const next = cell.cloneNode(false), p = cell.firstElementChild, limit = maxBottom - 6;
        more.appendChild(next);
        if (!p || bottom(p) <= limit) continue;
        const s = splitParagraphToFit(p, limit, 1, 1, 'cont-para');
        if (s.action === 'split') { next.appendChild(s.restEl); cut = true; }
      }
      if (cut) return rest([more, ...rows.slice(1)]);
      return rows.length > 1 ? rest(rows.slice(1)) : { action: 'moveAll' };
    }

    // 3. Blockquote (<blockquote class="flow-block"><p>...</p>...</blockquote>)
    if (node.tagName === 'BLOCKQUOTE') {
      const kids = Array.from(node.children);
      if (!kids.length) return { action: 'moveAll' };
      const bqStyle = getComputedStyle(node);
      const bqBottomInset = (parseFloat(bqStyle.paddingBottom) || 0) + (parseFloat(bqStyle.borderBottomWidth) || 0);
      const innerMaxBottom = maxBottom - bqBottomInset;
      let firstOver = kids.length;
      for (let i = 0; i < kids.length; i++) {
        if (kids[i].getBoundingClientRect().bottom > innerMaxBottom + 0.5) {
          firstOver = i;
          break;
        }
      }
      if (firstOver >= kids.length) return { action: 'none' };
      const overEl = kids[firstOver];
      const trailing = kids.slice(firstOver + 1);
      // Try splitting the overflowing child recursively (<p>, .verse, <ul>/<ol>, <pre>, nested <blockquote>).
      // Only force-split when firstOver === 0 (nothing precedes this child inside the quotation on this page).
      const childForce = forceSplit && firstOver === 0;
      const childBottomInset = overEl.tagName === 'P' ? (parseFloat(getComputedStyle(overEl).marginBottom) || 0) : 0;
      const subLimit = innerMaxBottom - childBottomInset;
      const subSplit = overEl.tagName === 'P'
        ? splitParagraphToFit(overEl, subLimit, childForce ? 1 : 2, childForce ? 1 : 2, 'cont-para')
        : splitBlockToFit(overEl, subLimit, childForce);
      if (subSplit.action === 'split') {
        const restBq = document.createElement('blockquote');
        restBq.className = 'flow-block quote-cont';
        restBq.appendChild(subSplit.restEl);
        for (const t of trailing) restBq.appendChild(t);
        return { action: 'split', restEl: restBq };
      }
      if (firstOver > 0) {
        // Avoid leaving a single line of a quoted paragraph orphaned at the foot of a page.
        if (!forceSplit) {
          let keptLines = 0;
          for (let i = 0; i < firstOver; i++) {
            keptLines += kids[i].tagName === 'P' ? Math.max(1, getLineRects(kids[i]).length) : 2;
          }
          if (keptLines < 2) return { action: 'moveAll' };
        }
        const restBq = document.createElement('blockquote');
        restBq.className = 'flow-block quote-cont';
        for (let i = firstOver; i < kids.length; i++) restBq.appendChild(kids[i]);
        return { action: 'split', restEl: restBq };
      }
      if (forceSplit && kids.length > 1) {
        const restBq = document.createElement('blockquote');
        restBq.className = 'flow-block quote-cont';
        for (let i = 1; i < kids.length; i++) restBq.appendChild(kids[i]);
        return { action: 'split', restEl: restBq };
      }
      return { action: 'moveAll' };
    }

    // 4. Lists (<ul class="flow-block"> / <ol class="flow-block">)
    if (node.tagName === 'UL' || node.tagName === 'OL') {
      const items = Array.from(node.children);
      if (!items.length) return { action: 'moveAll' };
      const baseStart = node.tagName === 'OL' ? (parseInt(node.getAttribute('start') || '1', 10) || 1) : 1;
      let fitCount = 0;
      for (const li of items) {
        if (li.getBoundingClientRect().bottom <= maxBottom + 0.5) fitCount++;
        else break;
      }
      if (fitCount === 0 && !forceSplit && !allowGiantListItem) return { action: 'moveAll' };
      if (fitCount === 0 && (forceSplit || allowGiantListItem)) {
        // Single giant <li> taller than a page: walk its children (paragraphs, nested lists, quotes, verse, code)
        const li = items[0];
        const liKids = Array.from(li.children);
        let firstOver = liKids.length;
        for (let i = 0; i < liKids.length; i++) {
          if (liKids[i].getBoundingClientRect().bottom > maxBottom + 0.5) {
            firstOver = i;
            break;
          }
        }
        if (firstOver < liKids.length) {
          const overEl = liKids[firstOver];
          const trailing = liKids.slice(firstOver + 1);
          const childForce = forceSplit && firstOver === 0;
          const subSplit = overEl.tagName === 'P'
            ? splitParagraphToFit(overEl, maxBottom, childForce ? 1 : 2, childForce ? 1 : 2, 'cont-para')
            : splitBlockToFit(overEl, maxBottom, childForce);
          if (subSplit.action === 'split') {
            const restList = document.createElement(node.tagName.toLowerCase());
            restList.className = 'flow-block list-cont';
            if (node.tagName === 'OL') restList.setAttribute('start', String(baseStart));
            const contLi = document.createElement('li');
            contLi.className = 'cont-li';
            contLi.appendChild(subSplit.restEl);
            for (const t of trailing) contLi.appendChild(t);
            restList.appendChild(contLi);
            for (let i = 1; i < items.length; i++) restList.appendChild(items[i]);
            return { action: 'split', restEl: restList };
          }
          if (firstOver > 0) {
            const restList = document.createElement(node.tagName.toLowerCase());
            restList.className = 'flow-block list-cont';
            if (node.tagName === 'OL') restList.setAttribute('start', String(baseStart));
            const contLi = document.createElement('li');
            contLi.className = 'cont-li';
            for (let i = firstOver; i < liKids.length; i++) contLi.appendChild(liKids[i]);
            restList.appendChild(contLi);
            for (let i = 1; i < items.length; i++) restList.appendChild(items[i]);
            return { action: 'split', restEl: restList };
          }
        }
        if (forceSplit && items.length > 1) fitCount = 1;
        else return { action: 'moveAll' };
      }
      if (fitCount >= items.length) return { action: 'none' };
      const restList = document.createElement(node.tagName.toLowerCase());
      restList.className = 'flow-block list-cont';
      if (node.tagName === 'OL') restList.setAttribute('start', String(baseStart + fitCount));
      for (let i = fitCount; i < items.length; i++) restList.appendChild(items[i]);
      return { action: 'split', restEl: restList };
    }

    // 5. Code block (<pre class="flow-block"><code>...</code></pre>)
    if (node.tagName === 'PRE') {
      const codeEl = node.querySelector('code');
      if (!codeEl) return { action: 'moveAll' };
      let rawLines = (codeEl.textContent || '').split('\\n');
      const origText = codeEl.textContent;
      // One line that wraps to more than a whole empty sheet is cut too, between words where it can be.
      if (forceSplit) {
        const fits = (text) => { codeEl.textContent = text; return node.getBoundingClientRect().bottom <= maxBottom + 0.5; };
        const line = rawLines[0];
        if (!fits(line)) {
          let lo = 1, hi = line.length - 1, cut = 0;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (fits(line.slice(0, mid))) { cut = mid; lo = mid + 1; }
            else hi = mid - 1;
          }
          const space = line.lastIndexOf(' ', cut - 1);
          if (space > 0 && space > cut - 120) cut = space + 1;
          if (cut > 0) {
            codeEl.textContent = line.slice(0, cut);
            const restPre = document.createElement('pre');
            restPre.className = 'flow-block code-cont';
            const restCode = document.createElement('code');
            restCode.textContent = [line.slice(cut), ...rawLines.slice(1)].join('\\n');
            restPre.appendChild(restCode);
            return { action: 'split', restEl: restPre };
          }
        }
        codeEl.textContent = origText;
      }
      if (rawLines.length <= 1) return { action: 'moveAll' };
      let lo = forceSplit ? 1 : 2;
      let hi = rawLines.length - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        codeEl.textContent = rawLines.slice(0, mid).join('\\n');
        if (node.getBoundingClientRect().bottom <= maxBottom + 0.5) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (best < (forceSplit ? 1 : 2)) {
        codeEl.textContent = origText;
        if (!forceSplit) return { action: 'moveAll' };
        best = 1;
      }
      codeEl.textContent = rawLines.slice(0, best).join('\\n');
      const restPre = document.createElement('pre');
      restPre.className = 'flow-block code-cont';
      const restCode = document.createElement('code');
      restCode.textContent = rawLines.slice(best).join('\\n');
      restPre.appendChild(restCode);
      return { action: 'split', restEl: restPre };
    }

    return { action: 'moveAll' };
  }

  function syncPageFootnotes(sheet, fnMap, state) {
    const body = sheet.querySelector('.page-body');
    const fnBox = sheet.querySelector('.page-footnotes');
    if (!body || !fnBox) return { overflow: [] };
    const baseItems = state && state.baseItems ? state.baseItems : [];
    const baseHasCont = Boolean(state && state.hasContRule);
    const baseOverflow = state && state.baseOverflow ? state.baseOverflow : [];
    const placedIds = state && state.placedIds ? state.placedIds : new Set();

    const refs = Array.from(body.querySelectorAll('[data-fn-id]')).map((el) => el.dataset.fnId);
    const newIds = [...new Set(refs)].filter((id) => fnMap.has(id) && !placedIds.has(id));

    // If continuation notes already overflow onto the next page, keep only baseItems on this sheet
    // and defer new footnote references to follow the continuation queue.
    const itemsToMount = baseOverflow.length > 0
      ? baseItems
      : [
          ...baseItems,
          ...newIds.map((id) => ({ id, isContinuation: false, html: fnMap.get(id) })),
        ];

    fnBox.innerHTML = '';
    if (!itemsToMount.length) {
      fnBox.style.display = 'none';
      return { overflow: baseOverflow, deferredIds: baseOverflow.length > 0 ? newIds : [] };
    }

    fnBox.style.display = 'block';
    const rule = document.createElement('div');
    rule.className = baseHasCont ? 'fn-rule fn-rule-cont' : 'fn-rule';
    fnBox.appendChild(rule);
    for (const entry of itemsToMount) {
      const item = document.createElement('div');
      item.className = 'fn-item';
      item.dataset.fnId = entry.id;
      if (entry.blocks) {
        for (const blk of entry.blocks) item.appendChild(blk.cloneNode(true));
      } else {
        item.innerHTML = entry.html || '';
      }
      fnBox.appendChild(item);
    }
    return {
      overflow: baseOverflow,
      deferredIds: baseOverflow.length > 0 ? newIds : [],
      mountedNewIds: baseOverflow.length > 0 ? [] : newIds,
    };
  }

  function parseFnEntryBlocks(entry) {
    if (entry.blocks) return entry.blocks.map((b) => b.cloneNode(true));
    const tmp = document.createElement('div');
    tmp.innerHTML = entry.html || '';
    return Array.from(tmp.children);
  }

  /**
   * Mount footnote entries into sheet's .page-footnotes bounded strictly to maxFnHeight px.
   * Any blocks or split paragraph tails that exceed maxFnHeight are returned in overflow so they
   * continue cleanly at the foot of the next page beneath a full-width continuation rule.
   */
  function mountFootnotesBounded(sheet, entries, hasContRule, maxFnHeight, allowForceUnsplittable = false) {
    const fnBox = sheet.querySelector('.page-footnotes');
    if (!fnBox) return { placedItems: [], overflow: entries.slice() };
    fnBox.innerHTML = '';
    if (!entries.length || maxFnHeight < 22) {
      fnBox.style.display = 'none';
      return { placedItems: [], overflow: entries.slice() };
    }

    fnBox.style.display = 'block';
    // Anchor top temporarily while measuring/splitting downward so getBoundingClientRect().bottom is monotonic.
    fnBox.style.top = '0px';
    fnBox.style.bottom = 'auto';

    const rule = document.createElement('div');
    rule.className = hasContRule ? 'fn-rule fn-rule-cont' : 'fn-rule';
    fnBox.appendChild(rule);

    const maxBottom = fnBox.getBoundingClientRect().top + maxFnHeight;
    const placedItems = [];
    const overflow = [];

    for (let ei = 0; ei < entries.length; ei++) {
      const entry = entries[ei];
      const blocks = parseFnEntryBlocks(entry);
      const itemEl = document.createElement('div');
      itemEl.className = 'fn-item';
      itemEl.dataset.fnId = entry.id;
      fnBox.appendChild(itemEl);

      const keptBlocks = [];
      let overflowBlocks = null;

      for (let bi = 0; bi < blocks.length; bi++) {
        let blk = blocks[bi];
        // Normalize plain footnote <p> to participate in splitParagraphToFit if needed
        itemEl.appendChild(blk);
        if (blk.getBoundingClientRect().bottom <= maxBottom + 0.5) {
          keptBlocks.push(blk.cloneNode(true));
          continue;
        }

        // Block exceeds maxBottom: snapshot before mutating so a rejected split can never lose split.restEl.
        const beforeBlk = blk.cloneNode(true);
        const isFirstBlockInBox = placedItems.length === 0 && keptBlocks.length === 0;
        const attemptSplit = (targetEl, limitBottom, relaxOrphan = false) => {
          if (targetEl.tagName === 'P') {
            const pLines = getLineRects(targetEl).length;
            const minO = isFirstBlockInBox || relaxOrphan ? 1 : 2;
            const minW = pLines >= 3 ? 2 : 1;
            return splitParagraphToFit(targetEl, limitBottom, minO, minW, 'fn-cont-para');
          }
          return splitBlockToFit(targetEl, limitBottom, isFirstBlockInBox);
        };

        let split = attemptSplit(blk, maxBottom, false);
        if (split.action === 'moveAll' && blk.tagName === 'P') {
          // On a body page with available footnote room, prefer splitting a 2+ line footnote over leaving empty footnote space.
          const lineStep = Math.max(12, parseFloat(getComputedStyle(blk).lineHeight) || 15);
          if (maxBottom - blk.getBoundingClientRect().top >= lineStep * 1.15) {
            const retryEl = beforeBlk.cloneNode(true);
            itemEl.replaceChild(retryEl, blk);
            blk = retryEl;
            split = attemptSplit(blk, maxBottom, true);
          }
        }
        let retryLimit = maxBottom;
        for (let attempt = 0; attempt < 3 && split.action === 'split' && blk.getBoundingClientRect().bottom > maxBottom + 1.5; attempt++) {
          // Box height (descenders/line-box) exceeded inline line rects: drop by at least one full line height
          // from the unsplit snapshot so the next cut genuinely removes a line rather than repeating the same break.
          const overshoot = blk.getBoundingClientRect().bottom - maxBottom;
          const lineStep = Math.max(12, parseFloat(getComputedStyle(blk).lineHeight) || 15);
          retryLimit -= Math.max(overshoot + 2, lineStep);
          if (retryLimit <= fnBox.getBoundingClientRect().top + 12) {
            split = { action: 'moveAll' };
            break;
          }
          const retryEl = beforeBlk.cloneNode(true);
          itemEl.replaceChild(retryEl, blk);
          blk = retryEl;
          split = attemptSplit(blk, retryLimit);
        }

        if (split.action === 'split' && blk.getBoundingClientRect().bottom <= maxBottom + 1.5) {
          keptBlocks.push(blk.cloneNode(true));
          overflowBlocks = [split.restEl, ...blocks.slice(bi + 1)];
        } else if (isFirstBlockInBox && allowForceUnsplittable) {
          // On a fresh footnote-only page, keep the full unsplit block so we always make forward progress and never lose text.
          const restored = beforeBlk.cloneNode(true);
          itemEl.replaceChild(restored, blk);
          keptBlocks.push(restored.cloneNode(true));
          overflowBlocks = blocks.slice(bi + 1);
        } else {
          itemEl.removeChild(blk);
          overflowBlocks = [beforeBlk, ...blocks.slice(bi + 1)];
        }
        break;
      }

      if (keptBlocks.length > 0) {
        placedItems.push({ id: entry.id, isContinuation: Boolean(entry.isContinuation), blocks: keptBlocks });
      } else {
        fnBox.removeChild(itemEl);
      }

      if (overflowBlocks && overflowBlocks.length > 0) {
        overflow.push({
          id: entry.id,
          // Only mark as continuation when part of this footnote actually printed on the current page.
          isContinuation: keptBlocks.length > 0 || Boolean(entry.isContinuation),
          blocks: overflowBlocks,
        });
        for (let restIdx = ei + 1; restIdx < entries.length; restIdx++) {
          overflow.push(entries[restIdx]);
        }
        break;
      }
    }

    fnBox.style.top = '';
    fnBox.style.bottom = '';

    if (placedItems.length === 0) {
      fnBox.innerHTML = '';
      fnBox.style.display = 'none';
    }
    return { placedItems, overflow };
  }

  function typeAreaBoundsFor(sheet) {
    const sheetRect = sheet.getBoundingClientRect();
    const cs = getComputedStyle(sheet);
    const padTop = parseFloat(cs.paddingTop) || 72;
    const padBottom = parseFloat(cs.paddingBottom) || 72;
    return {
      top: sheetRect.top + padTop,
      bottom: sheetRect.bottom - padBottom,
      height: Math.max(100, sheetRect.height - padTop - padBottom),
    };
  }

  function allowedBottomFor(sheet) {
    const bounds = typeAreaBoundsFor(sheet);
    const fnBox = sheet.querySelector('.page-footnotes');
    if (fnBox && fnBox.style.display !== 'none') {
      const fnTop = fnBox.getBoundingClientRect().top - 12;
      return Math.min(bounds.bottom, fnTop);
    }
    return bounds.bottom;
  }

  function isOverflowing(sheet) {
    const bounds = typeAreaBoundsFor(sheet);
    const fnBox = sheet.querySelector('.page-footnotes');
    if (fnBox && fnBox.style.display !== 'none') {
      if (fnBox.getBoundingClientRect().top < bounds.top + 4) return true;
    }
    const body = sheet.querySelector('.page-body');
    if (!body) return false;
    const lastChild = body.lastElementChild;
    if (!lastChild) return false;
    return lastChild.getBoundingClientRect().bottom > allowedBottomFor(sheet) + 0.5;
  }

  /**
   * A table is never wider than its page. Addresses in it may break; then its letters are smaller; then its longest words
   * break, and figures only when nothing else is left.
   */
  function fitTables(sec) {
    const notes = Array.from(sec.querySelectorAll('.fn-def-template')).map((t) => t.content);
    for (const root of [sec, ...notes]) {
      for (const table of root.querySelectorAll('table')) {
        const sheet = document.createElement('section');
        sheet.className = 'book-sheet recto';
        let at = sheet.appendChild(document.createElement('div'));
        at.className = root === sec ? 'page-body' : 'page-footnotes';
        if (root !== sec) { at = at.appendChild(document.createElement('div')); at.className = 'fn-item'; }
        // Inside what it stands in: a quotation is narrower than the page.
        const around = [];
        for (let p = table.parentElement; p && p !== sec && !p.classList.contains('flow-content'); p = p.parentElement) around.unshift(p.cloneNode(false));
        for (const el of around) at = at.appendChild(el);
        const t = table.cloneNode(true), ruler = document.createElement('div');
        at.append(ruler, t);
        output.appendChild(sheet);
        const room = ruler.getBoundingClientRect().width, wide = () => t.getBoundingClientRect().width > room + 0.5;
        if (wide()) {
          const body = parseFloat(getComputedStyle(t).fontSize), pt = 96 / 72;
          const smaller = (least) => {
            for (let s = parseFloat(getComputedStyle(t).fontSize); wide() && s > least; ) {
              s = Math.max(least, s * 0.95);
              t.style.fontSize = s.toFixed(2) + 'px';
              t.style.setProperty('--beside', (6 * pt * Math.pow(s / body, 2)).toFixed(2) + 'px');
            }
          };
          const breakable = (which) => {
            const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT), texts = [];
            while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('.may-break')) texts.push(walker.currentNode);
            for (const tn of texts) {
              const parts = tn.nodeValue.split(/(\\s+)/);
              if (!parts.some(which)) continue;
              tn.replaceWith(...parts.filter(Boolean).map((x) => {
                if (!which(x)) return document.createTextNode(x);
                const span = document.createElement('span');
                span.className = 'may-break';
                span.textContent = x;
                return span;
              }));
            }
          };
          breakable((x) => x.length > 20 && /[/@_=.]/.test(x));
          smaller(6.5 * pt);
          for (const n of [20, 14, 10, 7]) if (wide()) breakable((x) => x.length > n && !/\\d/.test(x));
          smaller(5 * pt);
          if (wide()) t.classList.add('may-break');
          smaller(1);
          table.replaceWith(t);
        }
        sheet.remove();
      }
    }
  }

  // Process every top-level section in #book-source
  const sections = Array.from(source.children);
  for (const sec of sections) {
    const kind = sec.dataset.kind || 'chapter';

    if (kind === 'half-title' || kind === 'title-page' || kind === 'colophon') {
      if (kind === 'half-title' || kind === 'title-page') ensureRecto();
      frontFolio++;
      const sheet = makeSheet({ kind, showHead: false, folioText: '', folioPlace: 'none', blank: false });
      const body = sheet.querySelector('.page-body');
      body.appendChild(sec.cloneNode(true));
      continue;
    }

    if (kind === 'contents') {
      ensureRecto();
      let sheet = null, body = null;
      const open = () => { frontFolio++; sheet = makeSheet({ kind, showHead: false, folioText: '', folioPlace: 'none', blank: false }); body = sheet.querySelector('.page-body'); };
      open();
      body.appendChild(sec.querySelector('.chapter-opener').cloneNode(true));
      for (const row of sec.querySelectorAll('.toc-line')) {
        const el = row.cloneNode(true);
        body.appendChild(el);
        if (el.getBoundingClientRect().bottom <= allowedBottomFor(sheet) + 0.5 || body.children.length < 2) continue;
        el.remove();
        const held = body.lastElementChild?.classList.contains('toc-part') ? body.lastElementChild : null; // a part's name is not left alone at the foot
        held?.remove();
        open();
        if (held) body.appendChild(held);
        body.appendChild(el);
      }
      continue;
    }

    if (kind === 'part') {
      if (rectoChapters) ensureRecto();
      bodyFolio++;
      const sheet = makeSheet({ kind: 'part', showHead: false, folioText: '', folioPlace: 'none', blank: false });
      sheet.querySelector('.page-body').appendChild(sec.cloneNode(true));
      continue;
    }

    // Flow section: chapter or bibliography
    if (rectoChapters) ensureRecto();
    const runningHead = sec.dataset.runningHead || bookHead;
    fitTables(sec);
    const fnMap = new Map();
    for (const fnNode of sec.querySelectorAll('.fn-def-template')) {
      fnMap.set(fnNode.dataset.fnId, fnNode.innerHTML);
    }

    const headerEl = sec.querySelector('.chapter-opener');
    const flowTemplateNodes = Array.from(sec.querySelectorAll(':scope > .flow-content > .flow-block'));

    const runChapterLayout = (balanceSpreads) => {
      const flowNodes = flowTemplateNodes.map((el) => el.cloneNode(true));
      let isFirstChapterPage = true;
      let versoSpreadShortfall = 0;
      let appliedVersoBalance = false;
      const placedFnIds = new Set();
      let pendingFns = [];
      let sheetFnState = {
        baseItems: [],
        baseOverflow: [],
        hasContRule: false,
        placedIds: placedFnIds,
        finalOverflow: null,
      };

      const pageTargetBottomFor = (curSheet) => {
        const base = allowedBottomFor(curSheet);
        if (!balanceSpreads || versoSpreadShortfall <= 0 || curSheet.dataset.side !== 'recto') return base;
        const fnBoxEl = curSheet.querySelector('.page-footnotes');
        if (fnBoxEl && fnBoxEl.style.display !== 'none') return base;
        if (curSheet.querySelector('.chapter-opener')) return base;
        return base - versoSpreadShortfall;
      };

      const isSheetOverflowingTarget = (curSheet) => {
        if (isOverflowing(curSheet)) return true;
        if (!balanceSpreads || versoSpreadShortfall <= 0 || curSheet.dataset.side !== 'recto') return false;
        const b = curSheet.querySelector('.page-body');
        if (!b || !b.lastElementChild) return false;
        return b.lastElementChild.getBoundingClientRect().bottom > pageTargetBottomFor(curSheet) + 0.5;
      };

      const recordVersoBalance = (closedSheet) => {
        versoSpreadShortfall = 0;
        if (!balanceSpreads || !closedSheet || closedSheet.dataset.side !== 'verso') return;
        if (closedSheet.querySelector('.chapter-opener')) return;
        const fnBoxEl = closedSheet.querySelector('.page-footnotes');
        if (fnBoxEl && fnBoxEl.style.display !== 'none') return;
        const b = closedSheet.querySelector('.page-body');
        const last = b?.lastElementChild;
        if (!last || last.tagName !== 'P') return;
        const bounds = typeAreaBoundsFor(closedSheet);
        const lineStep = Math.max(12, parseFloat(getComputedStyle(last).lineHeight) || 18);
        const fullLines = Math.floor((bounds.height + 0.5) / lineStep);
        const fullGap = Math.max(0, bounds.height - fullLines * lineStep);
        const gap = bounds.bottom - last.getBoundingClientRect().bottom;
        const extraShort = gap - fullGap;
        if (extraShort >= lineStep * 0.6 && extraShort <= lineStep * 1.45) {
          versoSpreadShortfall = gap;
        }
      };

      const openChapterPage = (hasMoreBody = true) => {
        bodyFolio++;
        const folioStr = String(bodyFolio);
        const nextSheet = makeSheet({
          kind,
          runningHead,
          showHead: !isFirstChapterPage,
          folioText: folioStr,
          folioPlace: isFirstChapterPage ? 'bottom' : 'top',
          blank: false,
        });
        if (isFirstChapterPage) {
          if (sec.dataset.toc) tocFolios[sec.dataset.toc] = bodyFolio;
          chapterStarts.push({ title: runningHead, physicalPage, folio: bodyFolio, side: nextSheet.dataset.side, files: [sec.dataset.file].filter(Boolean) });
        }
        isFirstChapterPage = false;

        if (pendingFns.length > 0) {
          const bounds = typeAreaBoundsFor(nextSheet);
          const budget = hasMoreBody ? Math.floor(bounds.height * 0.72) : Math.floor(bounds.height * 0.96);
          const firstIsCont = Boolean(pendingFns[0]?.isContinuation);
          const res = mountFootnotesBounded(nextSheet, pendingFns, firstIsCont, budget, !hasMoreBody);
          sheetFnState = {
            baseItems: res.placedItems,
            baseOverflow: res.overflow,
            hasContRule: firstIsCont,
            placedIds: placedFnIds,
            finalOverflow: null,
          };
          pendingFns = [];
        } else {
          sheetFnState = {
            baseItems: [],
            baseOverflow: [],
            hasContRule: false,
            placedIds: placedFnIds,
            finalOverflow: null,
          };
        }
        return nextSheet;
      };

      const finalizeSheetFootnotes = (curSheet) => {
        recordVersoBalance(curSheet);
        if (sheetFnState.finalOverflow !== null) {
          pendingFns = sheetFnState.finalOverflow;
          return;
        }
        const syncRes = syncPageFootnotes(curSheet, fnMap, sheetFnState);
        for (const id of syncRes.mountedNewIds || []) placedFnIds.add(id);
        const nextQueue = [...(syncRes.overflow || [])];
        for (const id of syncRes.deferredIds || []) {
          placedFnIds.add(id);
          nextQueue.push({ id, isContinuation: false, html: fnMap.get(id) });
        }
        pendingFns = nextQueue;
      };

      // A block with notes, the last on its page, cut where its text and the notes of that text fill the page. Measured with
      // the notes of the whole block it would be cut too soon: those of its second half go on with it. Where a note
      // of the next line is all that has no room, it begins here and goes on over the page. Null: no such cut.
      const cutWithItsNotes = (node, sole) => {
        const isNew = (el) => fnMap.has(el.dataset.fnId) && !placedFnIds.has(el.dataset.fnId);
        const newMarks = (el) => [...new Map(Array.from(el.querySelectorAll('[data-fn-id]')).filter(isNew).reverse().map((m) => [m.dataset.fnId, m])).values()].reverse();
        const marks = newMarks(node);
        if (sheetFnState.baseOverflow.length > 0 || node.classList.contains('flow-heading') || !marks.length) return null;
        const mount = () => syncPageFootnotes(sheet, fnMap, sheetFnState);
        const bottomOf = (el) => el.getBoundingClientRect().bottom;
        mount();
        const box = sheet.querySelector('.page-footnotes'), under = bottomOf(box);
        const high = new Map(Array.from(box.querySelectorAll('.fn-item'), (el) => [el.dataset.fnId, bottomOf(el) - box.getBoundingClientRect().top]));
        // The marks of a row stand beside each other, so a table is measured, and cut, by whole rows.
        const rowEnds = node.tagName === 'TABLE' ? Array.from(node.tBodies[0].rows, (row) => ({ end: bottomOf(row), last: newMarks(row).at(-1)?.dataset.fnId })) : null;
        const at = marks.map((m) => bottomOf(m));
        at.forEach((y, i) => { at[i] = Math.max(y, at[i - 1] ?? y); }); // of two in a line, the later can stand a little higher
        const step = Math.max(12, parseFloat(getComputedStyle(node).lineHeight) || 18), end = bottomOf(node);
        const whole = node.cloneNode(true);
        node.remove();
        mount();
        const floor = pageTargetBottomFor(sheet);
        // How far the text can go with so many of its notes on the page, and not as far as the next mark.
        let best = null, next = 0;
        for (let n = 0; n <= marks.length; n++) {
          const limit = Math.min(n ? Math.min(floor, under - high.get(marks[n - 1].dataset.fnId) - 12) : floor, at[n] ?? Infinity);
          if (n && limit < at[n - 1]) break;
          best = limit; next = n;
        }
        let limits = [best, best - step, best - step * 2];
        if (rowEnds) {
          limits = []; // half a line more: a row can grow a little when the columns are held as wide as they are
          let last = marks.find((m) => m.closest('thead')) && newMarks(whole.tHead).at(-1).dataset.fnId;
          for (const row of rowEnds.slice(0, -1)) {
            last = row.last || last;
            if (row.end > (last ? Math.min(floor, under - high.get(last) - 12) : floor)) break;
            limits.unshift(row.end + step / 2);
          }
        }
        let now = null;
        const put = (limit) => {
          now?.el.remove();
          const el = whole.cloneNode(true);
          body.appendChild(el);
          now = { el, cut: limit === null ? { action: 'whole' } : splitBlockToFit(el, limit, sole) };
          mount();
          const cutRow = rowEnds && now.cut.restEl && el.tBodies[0].rows.length + now.cut.restEl.tBodies[0].rows.length > rowEnds.length;
          return now.cut.action === 'split' && !cutRow;
        };
        const cutBefore = () => {
          for (const limit of limits.slice(0, 3)) if (put(limit) && !isOverflowing(sheet)) return true;
          return false;
        };
        const fits = cutBefore();
        if (!rowEnds && next < marks.length && at[next] + step < floor && (!fits || allowedBottomFor(sheet) - bottomOf(now.el) > step * 2)) {
          const holds = () => now.el.querySelector('[data-fn-id="' + marks[next].dataset.fnId + '"]');
          if ((put(at[next] + step) && holds()) || (end <= floor && (put(null), true))) {
            const ids = newMarks(body).map((m) => m.dataset.fnId);
            const items = [...sheetFnState.baseItems, ...ids.map((i) => ({ id: i, isContinuation: false, html: fnMap.get(i) }))];
            const { overflow } = mountFootnotesBounded(sheet, items, sheetFnState.hasContRule, typeAreaBoundsFor(sheet).bottom - bottomOf(now.el) - 14);
            if (overflow.length === 1 && overflow[0].isContinuation && !isOverflowing(sheet)) return { rest: now.cut.restEl, ids, overflow };
          }
          if (fits) cutBefore();
        }
        if (fits) return { rest: now.cut.restEl };
        now?.el.remove();
        body.appendChild(whole);
        mount();
        return null;
      };

      let sheet = openChapterPage(true);
      let body = sheet.querySelector('.page-body');
      if (headerEl) body.appendChild(headerEl.cloneNode(true));

      const queue = flowNodes.slice();
      let guard = 0;
      while (queue.length && guard < 10000) {
        guard++;
        let node = queue.shift();
        body.appendChild(node);
        syncPageFootnotes(sheet, fnMap, sheetFnState);

        let overSheet = isOverflowing(sheet);
        let overTarget = overSheet || isSheetOverflowingTarget(sheet);
        // Never let facing-page balance push the final lines of a chapter onto an extra trailing page.
        if (overTarget && !overSheet && balanceSpreads && versoSpreadShortfall > 0 && sheet.dataset.side === 'recto') {
          let restFitsOnSheet = false;
          if (queue.length === 0) {
            restFitsOnSheet = true;
          } else if (queue.length <= 6 && !queue.some((q) => q.querySelector && q.querySelector('[data-fn-id]'))) {
            for (const q of queue) body.appendChild(q);
            restFitsOnSheet = !isOverflowing(sheet);
            for (const q of queue) body.removeChild(q);
          }
          if (restFitsOnSheet) {
            versoSpreadShortfall = 0;
            overTarget = false;
          } else {
            appliedVersoBalance = true;
          }
        }

        if (!overTarget) {
          // Heading orphan guard: if a heading sits near the bottom and the next block won't even start cleanly, move heading to next page.
          if (node.classList.contains('flow-heading') && queue.length > 0) {
            const peek = queue[0];
            body.appendChild(peek);
            syncPageFootnotes(sheet, fnMap, sheetFnState);
            let needsMove = isSheetOverflowingTarget(sheet);
            if (needsMove && peek.tagName === 'P' && peek.classList.contains('body-para')) {
              // As the paragraph will be parted: two lines here at least, and two on the next page.
              const lines = getLineRects(peek);
              const maxB = lines.length ? pageTargetBottomFor(sheet) - below(peek, lines) : 0;
              const fitLines = lines.filter((ln) => ln.bottom <= maxB + 0.5).length;
              if (fitLines >= 2 && lines.length >= 4) needsMove = false;
            }
            if (needsMove) queue[0] = peek.cloneNode(true);
            if (needsMove && cutWithItsNotes(peek, false)) needsMove = false;
            body.removeChild(body.lastElementChild);
            syncPageFootnotes(sheet, fnMap, sheetFnState);
            if (needsMove && body.children.length > 1) {
              if (balanceSpreads && versoSpreadShortfall > 0 && sheet.dataset.side === 'recto') {
                appliedVersoBalance = true;
              }
              body.removeChild(node);
              syncPageFootnotes(sheet, fnMap, sheetFnState);
              queue.unshift(node);
              finalizeSheetFootnotes(sheet);
              sheet = openChapterPage(queue.length > 0);
              body = sheet.querySelector('.page-body');
            }
          }
          continue;
        }

        const cut = cutWithItsNotes(node, body.children.length === (node.tagName === 'TABLE' && body.firstElementChild.classList.contains('chapter-opener') ? 2 : 1));
        if (cut) {
          if (cut.rest) queue.unshift(cut.rest);
          if (cut.overflow) {
            for (const id of cut.ids) placedFnIds.add(id);
            sheetFnState.finalOverflow = cut.overflow;
          }
          if (pageTargetBottomFor(sheet) < allowedBottomFor(sheet) - 1) appliedVersoBalance = true;
          if (queue.length > 0) {
            finalizeSheetFootnotes(sheet);
            sheet = openChapterPage(true);
            body = sheet.querySelector('.page-body');
          }
          continue;
        }
        node = body.lastElementChild;

        const bounds = typeAreaBoundsFor(sheet);
        const isSole = body.children.length === 1;
        const isFirstAfterHeader = body.children.length === 2 && Boolean(body.firstElementChild?.classList.contains('chapter-opener'));

        // Lists carrying footnotes across multiple items: find the largest prefix of items that fits together
        // with ONLY those items' own footnotes, unless the next item itself carries an oversized footnote
        // that should be split on this page by mountFootnotesBounded rather than leaving a large blank hole.
        if ((node.tagName === 'UL' || node.tagName === 'OL') && node.children.length > 1 && node.querySelector('[data-fn-id]')) {
          const allItems = Array.from(node.children);
          const baseStart = node.tagName === 'OL' ? (parseInt(node.getAttribute('start') || '1', 10) || 1) : 1;
          const measureFnHeight = () => {
            const box = sheet.querySelector('.page-footnotes');
            return box && box.style.display !== 'none' ? box.getBoundingClientRect().height : 0;
          };
          const testPrefixFits = (count) => {
            node.replaceChildren(...allItems.slice(0, count));
            syncPageFootnotes(sheet, fnMap, sheetFnState);
            return !isOverflowing(sheet);
          };
          let lo = 1, hi = allItems.length - 1, bestFit = 0;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (testPrefixFits(mid)) {
              bestFit = mid;
              lo = mid + 1;
            } else {
              hi = mid - 1;
            }
          }
          let usePrefix = bestFit >= 1;
          if (usePrefix) {
            node.replaceChildren(...allItems.slice(0, bestFit));
            syncPageFootnotes(sheet, fnMap, sheetFnState);
            const usedBottom = node.getBoundingClientRect().bottom;
            const fnBefore = measureFnHeight();
            const freeBeforeNext = allowedBottomFor(sheet) - usedBottom;
            if (freeBeforeNext > bounds.height * 0.22 && bestFit < allItems.length && allItems[bestFit].querySelector('[data-fn-id]')) {
              node.replaceChildren(...allItems.slice(0, bestFit + 1));
              syncPageFootnotes(sheet, fnMap, sheetFnState);
              const bodyBottomWithNext = node.getBoundingClientRect().bottom;
              const fnAfter = measureFnHeight();
              if (bodyBottomWithNext <= bounds.bottom - 52 && (fnAfter - fnBefore) > freeBeforeNext * 0.65) {
                usePrefix = false;
              }
            }
          }
          if (usePrefix) {
            node.replaceChildren(...allItems.slice(0, bestFit));
            syncPageFootnotes(sheet, fnMap, sheetFnState);
            const restList = document.createElement(node.tagName.toLowerCase());
            restList.className = 'flow-block list-cont';
            if (node.tagName === 'OL') restList.setAttribute('start', String(baseStart + bestFit));
            for (let i = bestFit; i < allItems.length; i++) restList.appendChild(allItems[i]);
            queue.unshift(restList);
            finalizeSheetFootnotes(sheet);
            sheet = openChapterPage(true);
            body = sheet.querySelector('.page-body');
            continue;
          }
          node.replaceChildren(...allItems);
          syncPageFootnotes(sheet, fnMap, sheetFnState);
        }

        // Check if an oversized footnote itself is causing the overflow (e.g. a footnote taller than half the page
        // or a sole block whose footnote overflows a fresh page). Several ordinary notes that are as tall together do not
        // count, nor do those of the blocks above: they had room.
        const own = new Set(Array.from(node.querySelectorAll('[data-fn-id]'), (el) => el.dataset.fnId).filter((id) => fnMap.has(id) && !placedFnIds.has(id)));
        const noteBoxes = Array.from(sheet.querySelectorAll('.page-footnotes .fn-item')).filter((el) => own.has(el.dataset.fnId));
        // For a table alone on its page all of them count: not even its first row has room for its notes, and they give way, not the row.
        if (isSole && node.tagName === 'TABLE') noteBoxes.push(sheet.querySelector('.page-footnotes'));
        const fnHeight = Math.max(0, ...noteBoxes.map((el) => el.getBoundingClientRect().height));
        const bodyOnlyBottom = body.lastElementChild ? body.lastElementChild.getBoundingClientRect().bottom : bounds.top;
        const bodyFitsWithoutFn = bodyOnlyBottom <= bounds.bottom - 36;

        if (own.size > 0 && sheetFnState.baseOverflow.length === 0 && (fnHeight > bounds.height * 0.55 || (isSole && bodyFitsWithoutFn))) {
          let didSplitBody = false;
          // If body itself also runs past the bottom margin, split body first leaving room for at least 3 footnote lines.
          if (!bodyFitsWithoutFn) {
            const beforeBody = node.cloneNode(true);
            const splitBody = splitBlockToFit(node, bounds.bottom - 52, isSole);
            if (splitBody.action === 'split') {
              queue.unshift(splitBody.restEl);
              didSplitBody = true;
            } else {
              body.replaceChild(beforeBody, node);
              if (!isSole) {
                body.removeChild(beforeBody);
                syncPageFootnotes(sheet, fnMap, sheetFnState);
                queue.unshift(beforeBody);
                finalizeSheetFootnotes(sheet);
                sheet = openChapterPage(true);
                body = sheet.querySelector('.page-body');
                continue;
              }
            }
          }
          const finalBodyBottom = body.lastElementChild ? body.lastElementChild.getBoundingClientRect().bottom : bounds.top;
          const fnBudget = Math.max(0, bounds.bottom - finalBodyBottom - 14);
          const refsNow = [...new Set(Array.from(body.querySelectorAll('[data-fn-id]')).map((el) => el.dataset.fnId))]
            .filter((id) => fnMap.has(id) && !placedFnIds.has(id));
          const allItems = [
            ...sheetFnState.baseItems,
            ...refsNow.map((id) => ({ id, isContinuation: false, html: fnMap.get(id) })),
          ];
          const bounded = mountFootnotesBounded(sheet, allItems, sheetFnState.hasContRule, fnBudget);
          if (didSplitBody || bounded.overflow.length > 0 || !bodyFitsWithoutFn) {
            for (const id of refsNow) placedFnIds.add(id);
            sheetFnState.finalOverflow = bounded.overflow;
            if (queue.length > 0) {
              finalizeSheetFootnotes(sheet);
              sheet = openChapterPage(true);
              body = sheet.querySelector('.page-body');
            }
          } else {
            // Footnotes fit on this sheet with room left for more body blocks: keep them synced via baseItems
            // without prematurely hiding them from subsequent syncPageFootnotes calls on this sheet.
            syncPageFootnotes(sheet, fnMap, sheetFnState);
          }
          continue;
        }

        // Current node overflows! Try splitting paragraphs, poems, blockquotes, lists, or code blocks cleanly.
        const beforeSnapshot = node.cloneNode(true);
        const allowGiantListItem = isFirstAfterHeader && (node.tagName === 'UL' || node.tagName === 'OL') &&
          Boolean(node.firstElementChild) && node.firstElementChild.getBoundingClientRect().height > bounds.height * 0.85;
        let targetLimit = pageTargetBottomFor(sheet);
        if (targetLimit < allowedBottomFor(sheet) - 1) appliedVersoBalance = true;
        let activeNode = node;
        let split = splitBlockToFit(activeNode, targetLimit, isSole, { allowGiantListItem });
        syncPageFootnotes(sheet, fnMap, sheetFnState);
        // If spread-balancing tightened targetLimit and caused an orphan-refused moveAll that would
        // leave the recto page 2+ lines short (worse than normal), fall back to the full page limit.
        if (split.action === 'moveAll' && targetLimit < allowedBottomFor(sheet) - 1 && !isSole) {
          const prevEl = activeNode.previousElementSibling;
          const prevBottom = prevEl ? prevEl.getBoundingClientRect().bottom : bounds.top;
          const lineStep = Math.max(12, parseFloat(getComputedStyle(activeNode).lineHeight) || 18);
          if (bounds.bottom - prevBottom > versoSpreadShortfall + lineStep * 0.5) {
            versoSpreadShortfall = 0;
            if (!isOverflowing(sheet)) {
              continue;
            }
            targetLimit = allowedBottomFor(sheet);
            const freshNode = beforeSnapshot.cloneNode(true);
            body.replaceChild(freshNode, activeNode);
            activeNode = freshNode;
            split = splitBlockToFit(activeNode, targetLimit, isSole, { allowGiantListItem });
            syncPageFootnotes(sheet, fnMap, sheetFnState);
          }
        }
        // If a split (e.g. a multi-block quotation at 6x9) still sits slightly past the bottom margin,
        // tighten the target limit from the unsplit snapshot so no line overflows the bottom margin.
        for (let retry = 0; retry < 3 && split.action === 'split' && isOverflowing(sheet); retry++) {
          const overBy = activeNode.getBoundingClientRect().bottom - allowedBottomFor(sheet);
          targetLimit -= Math.max(overBy + 2, 14);
          if (targetLimit <= bounds.top + 24) break;
          const freshNode = beforeSnapshot.cloneNode(true);
          body.replaceChild(freshNode, activeNode);
          activeNode = freshNode;
          split = splitBlockToFit(activeNode, targetLimit, isSole, { allowGiantListItem });
          syncPageFootnotes(sheet, fnMap, sheetFnState);
        }
        if (split.action === 'split' && (!isOverflowing(sheet) || isSole)) {
          queue.unshift(split.restEl);
          finalizeSheetFootnotes(sheet);
          sheet = openChapterPage(true);
          body = sheet.querySelector('.page-body');
          continue;
        }
        if (split.action === 'split') {
          // Restore unsplit node cleanly before moving it whole to a fresh page
          body.replaceChild(beforeSnapshot, activeNode);
          syncPageFootnotes(sheet, fnMap, sheetFnState);
          if (!isSole) {
            body.removeChild(beforeSnapshot);
            syncPageFootnotes(sheet, fnMap, sheetFnState);
            queue.unshift(beforeSnapshot);
            finalizeSheetFootnotes(sheet);
            sheet = openChapterPage(true);
            body = sheet.querySelector('.page-body');
            continue;
          }
        }

        // If this isn't the sole element on the page, move it to a fresh page.
        if (!isSole) {
          body.removeChild(activeNode);
          syncPageFootnotes(sheet, fnMap, sheetFnState);
          queue.unshift(beforeSnapshot);
          finalizeSheetFootnotes(sheet);
          sheet = openChapterPage(true);
          body = sheet.querySelector('.page-body');
        }
        // If it IS the sole element on a fresh page and still unsplit, leave it so we never infinite-loop.
      }

      // Finalize the last body sheet's footnotes and flush any multi-page footnote continuations onto trailing chapter sheets.
      finalizeSheetFootnotes(sheet);
      let fnFlushGuard = 0;
      while (pendingFns.length > 0 && fnFlushGuard++ < 200) {
        sheet = openChapterPage(false);
        const trailingFnBox = sheet.querySelector('.page-footnotes');
        if (trailingFnBox) trailingFnBox.classList.add('fn-top-only');
        pendingFns = sheetFnState.baseOverflow || [];
      }
      return { appliedVersoBalance };
    };

    const phys0 = physicalPage;
    const body0 = bodyFolio;
    const starts0 = chapterStarts.length;
    const sheets0 = output.children.length;
    const balancedRes = runChapterLayout(true);

    // If spread balancing was applied and this chapter ended with a sparse trailing page (< 28% full),
    // verify whether balancing itself added an extra page; if so, prefer the tighter unbalanced layout.
    if (balancedRes.appliedVersoBalance && output.children.length > sheets0 + 1) {
      const lastSheet = output.lastElementChild;
      const lastFn = lastSheet?.querySelector('.page-footnotes');
      const lastEl = lastSheet?.querySelector('.page-body')?.lastElementChild;
      if (lastSheet && !lastSheet.querySelector('.chapter-opener') && (!lastFn || lastFn.style.display === 'none') && lastEl) {
        const lastBounds = typeAreaBoundsFor(lastSheet);
        const filled = lastEl.getBoundingClientRect().bottom - lastBounds.top;
        if (filled < lastBounds.height * 0.28) {
          const savedSheets = [];
          while (output.children.length > sheets0) savedSheets.push(output.removeChild(output.children[sheets0]));
          const savedPhys = physicalPage;
          const savedBody = bodyFolio;
          const savedStarts = chapterStarts.slice(starts0);
          physicalPage = phys0;
          bodyFolio = body0;
          chapterStarts.length = starts0;
          runChapterLayout(false);
          if (physicalPage >= savedPhys) {
            while (output.children.length > sheets0) output.removeChild(output.children[sheets0]);
            for (const sh of savedSheets) output.appendChild(sh);
            physicalPage = savedPhys;
            bodyFolio = savedBody;
            chapterStarts.splice(starts0, chapterStarts.length - starts0, ...savedStarts);
          }
        }
      }
    }
  }

  for (const slot of output.querySelectorAll('.toc-folio')) slot.textContent = String(tocFolios[slot.dataset.toc] || '');
  // The parts of an essay begin where their titles stand; several can begin on one page.
  for (const el of output.querySelectorAll('.section-title')) {
    const sh = el.closest('.book-sheet'), page = Number(sh.dataset.page), last = chapterStarts[chapterStarts.length - 1];
    if (last && last.physicalPage < page) chapterStarts.push({ title: el.textContent.replace(/\\u00AD/g, ''), physicalPage: page, folio: last.folio + page - last.physicalPage, side: sh.dataset.side, files: [el.dataset.file].filter(Boolean) });
    else if (last && el.dataset.file && !last.files.includes(el.dataset.file)) last.files.push(el.dataset.file);
  }
  source.remove();
  let overflowSheets = 0;
  let footnoteOverlaps = 0;
  const placedChunks = [];
  const placedFnChunks = [];
  for (const sh of output.querySelectorAll('.book-sheet:not(.is-blank)')) {
    const b = sh.querySelector('.page-body');
    const fnBox = sh.querySelector('.page-footnotes');
    const bounds = typeAreaBoundsFor(sh);
    if (b) {
      const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = walker.nextNode())) {
        if (tn.nodeValue && tn.nodeValue.trim() && !tn.parentElement.closest('[data-again]')) placedChunks.push(tn.nodeValue);
      }
      const last = b.lastElementChild;
      let sheetOverflowed = false;
      for (const t of sh.querySelectorAll('table')) {
        const r = t.getBoundingClientRect(), area = t.closest('.page-body, .page-footnotes').getBoundingClientRect();
        if (r.left < area.left - 1.5 || r.right > area.right + 1.5) sheetOverflowed = true;
      }
      if (last && !sh.classList.contains('kind-title-page') && !sh.classList.contains('kind-half-title') && !sh.classList.contains('kind-colophon') && !sh.classList.contains('kind-part')) {
        if (last.getBoundingClientRect().bottom > allowedBottomFor(sh) + 1.5) sheetOverflowed = true;
      }
      if (fnBox && fnBox.style.display !== 'none') {
        const fnWalker = document.createTreeWalker(fnBox, NodeFilter.SHOW_TEXT);
        let ftn;
        while ((ftn = fnWalker.nextNode())) {
          if (ftn.nodeValue && ftn.nodeValue.trim()) placedFnChunks.push(ftn.nodeValue);
        }
        const fnRect = fnBox.getBoundingClientRect();
        const shBottom = sh.getBoundingClientRect().bottom;
        if (fnRect.bottom > shBottom - 2 || (fnBox.classList.contains('fn-top-only') && fnRect.bottom > bounds.bottom + 2)) {
          sheetOverflowed = true;
        }
        if (fnRect.top < bounds.top - 1 || (last && fnRect.top < last.getBoundingClientRect().bottom + 4)) {
          footnoteOverlaps++;
        }
      }
      if (sheetOverflowed) overflowSheets++;
    }
  }
  const placedText = placedChunks.join(' ').replace(/\\u00AD/g, '').replace(/\\s+/g, ' ').trim();
  const placedWords = placedText ? placedText.split(' ').length : 0;
  const placedFnText = placedFnChunks.join(' ').replace(/\\u00AD/g, '').replace(/\\s+/g, ' ').trim();
  const placedFootnoteWords = placedFnText ? placedFnText.split(' ').length : 0;
  return {
    totalPages: physicalPage,
    bodyPages: bodyFolio,
    chapterStarts,
    overflowSheets,
    footnoteOverlaps,
    placedWords,
    placedFootnoteWords,
  };
};
`;
}

/** A book that opens from the right has its odd pages at the left: the inner margin of each changes sides. */
const mirrored = (css) => css.replace(/\.book-sheet\.(recto|verso)/g, (_, side) => `.book-sheet.${side === 'recto' ? 'verso' : 'recto'}`);

function buildPrintHtml(ms, options, { fontFamily, fontCss, trim, sectionsHtml, bookRunningHead, includeHalfTitle, book }) {
  const rawFontPt = Number(options.fontSizePt);
  const fontSizePt = Number.isFinite(rawFontPt) ? Math.min(16, Math.max(8, rawFontPt)) : trim.defaultFontPt;
  const rawLeading = Number(options.leading);
  const leading = Number.isFinite(rawLeading) ? Math.min(2.0, Math.max(1.1, rawLeading)) : 1.42;
  const oldStyle = options.oldStyleFigures !== false;
  const { widthIn, heightIn, margin } = trim;

  const numFeatures = oldStyle
    ? 'font-variant-numeric: oldstyle-nums proportional-nums; font-feature-settings: "onum" 1, "liga" 1, "kern" 1;'
    : 'font-variant-numeric: lining-nums proportional-nums; font-feature-settings: "lnum" 1, "liga" 1, "kern" 1;';

  const face = `${JSON.stringify(fontFamily)}, "EB Garamond", Georgia, serif`;
  const css = `
${fontCss}
${facesFor(face)}

@page {
  size: ${widthIn}in ${heightIn}in;
  margin: 0;
}

* {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  overflow-wrap: break-word;
  background: #ffffff;
  color: #161412;
  font-family: ${around(face)};
  font-size: ${fontSizePt}pt;
  line-height: ${leading};
  ${numFeatures}
  font-kerning: normal;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
}

#book-source {
  position: absolute;
  visibility: hidden;
  pointer-events: none;
  width: ${(widthIn - margin.inner - margin.outer).toFixed(4)}in;
}

.book-sheet {
  position: relative;
  width: ${widthIn}in;
  height: ${heightIn}in;
  overflow: hidden;
  page-break-after: always;
  break-after: page;
  background: #ffffff;
}

.book-sheet:last-child {
  page-break-after: auto;
  break-after: auto;
}

/* Mirrored inner (gutter) and outer margins */
.book-sheet.recto {
  padding: ${margin.top}in ${margin.outer}in ${margin.bottom}in ${margin.inner}in;
}
.book-sheet.verso {
  padding: ${margin.top}in ${margin.inner}in ${margin.bottom}in ${margin.outer}in;
}

.running-head-bar {
  position: absolute;
  top: ${(margin.top * 0.44).toFixed(4)}in;
  direction: ltr;
  display: grid;
  grid-template-columns: minmax(1.6em, auto) minmax(0, 1fr) minmax(1.6em, auto);
  align-items: baseline;
  column-gap: 8pt;
  font-size: ${(fontSizePt * 0.78).toFixed(2)}pt;
  line-height: 1;
  color: #3a3632;
}
.book-sheet.recto .running-head-bar {
  left: ${margin.inner}in;
  right: ${margin.outer}in;
}
.book-sheet.verso .running-head-bar {
  left: ${margin.outer}in;
  right: ${margin.inner}in;
}

.rh-slot {
  white-space: nowrap;
  unicode-bidi: plaintext;
}
.rh-left {
  text-align: left;
}
.rh-center {
  text-align: center;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-caps: all-small-caps;
  font-feature-settings: "smcp" 1, "c2sc" 1, "kern" 1;
  letter-spacing: 0.11em;
  text-transform: lowercase;
}
.rh-right {
  text-align: right;
}
.rh-left, .rh-right {
  font-size: ${(fontSizePt * 0.85).toFixed(2)}pt;
  ${numFeatures}
}

.folio-foot-bar {
  position: absolute;
  bottom: ${(margin.bottom * 0.44).toFixed(4)}in;
  left: 0;
  right: 0;
  text-align: center;
  font-size: ${(fontSizePt * 0.86).toFixed(2)}pt;
  line-height: 1;
  color: #3a3632;
  ${numFeatures}
}
.book-sheet.recto .folio-foot-bar {
  padding-left: ${margin.inner}in;
  padding-right: ${margin.outer}in;
}
.book-sheet.verso .folio-foot-bar {
  padding-left: ${margin.outer}in;
  padding-right: ${margin.inner}in;
}

.page-body {
  position: relative;
  width: 100%;
}
.book-sheet.kind-title-page .page-body,
.book-sheet.kind-half-title .page-body,
.book-sheet.kind-colophon .page-body,
.book-sheet.kind-part .page-body {
  height: 100%;
}
.book-sheet.kind-title-page .page-body > section,
.book-sheet.kind-half-title .page-body > section,
.book-sheet.kind-colophon .page-body > section,
.book-sheet.kind-part .page-body > section {
  position: relative;
  height: 100%;
}

.page-footnotes {
  position: absolute;
  bottom: ${(margin.bottom * 0.72).toFixed(4)}in;
  font-size: ${(fontSizePt * 0.8).toFixed(2)}pt;
  line-height: 1.32;
  color: #24211e;
}
.book-sheet.recto .page-footnotes {
  left: ${margin.inner}in;
  right: ${margin.outer}in;
}
.book-sheet.verso .page-footnotes {
  left: ${margin.outer}in;
  right: ${margin.inner}in;
}

.page-footnotes.fn-top-only {
  position: relative;
  bottom: auto;
  left: auto;
  right: auto;
}
.book-sheet.recto .page-footnotes.fn-top-only,
.book-sheet.verso .page-footnotes.fn-top-only {
  left: auto;
  right: auto;
}

.fn-rule {
  width: 28%;
  height: 0;
  border-top: 0.5pt solid #7a746d;
  margin-bottom: 5pt;
}
.fn-rule.fn-rule-cont {
  width: 100%;
}

.fn-item {
  margin: 0 0 2.5pt 0;
}
.fn-item p {
  margin: 0;
  text-indent: 0;
  text-align: start;
}
.fn-item p + p {
  margin-top: 2.5pt;
}
.fn-item blockquote.flow-block,
.fn-item blockquote {
  font-size: inherit;
  line-height: inherit;
  margin: 3.5pt 0;
  margin-inline-start: 1.5em;
}
.fn-item ul.flow-block,
.fn-item ol.flow-block,
.fn-item .verse,
.fn-item pre.flow-block {
  font-size: inherit;
  margin: 3.5pt 0;
  margin-inline-start: 1.1em;
}
.fn-item .fn-num {
  display: inline-block;
  min-width: 1.1em;
  margin-inline-end: 0.25em;
  font-variant-numeric: oldstyle-nums;
}

/* Front matter */
.front-half-title {
  margin-top: 28%;
  text-align: center;
}
.front-half-title h1 {
  font-size: ${(fontSizePt * 1.45).toFixed(2)}pt;
  font-weight: 400;
  letter-spacing: 0.04em;
  margin: 0;
}

.front-title-page {
  padding-top: 22%;
  text-align: center;
  height: 100%;
  position: relative;
}
.front-title-page h1 {
  font-size: ${(fontSizePt * 2.15).toFixed(2)}pt;
  font-weight: 400;
  line-height: 1.18;
  margin: 0 0 10pt 0;
}
.front-title-page .tp-subtitle {
  font-style: italic;
  font-size: ${(fontSizePt * 1.15).toFixed(2)}pt;
  color: #3a3632;
  margin: 0 0 22pt 0;
  text-indent: 0;
  text-align: center;
}
.front-title-page .tp-rule {
  width: 24%;
  margin: 18pt auto;
  border: 0;
  border-top: 0.6pt solid #5c564f;
}
.front-title-page .tp-author {
  font-variant-caps: all-small-caps;
  font-feature-settings: "smcp" 1, "c2sc" 1;
  text-transform: lowercase;
  letter-spacing: 0.14em;
  font-size: ${(fontSizePt * 1.1).toFixed(2)}pt;
  margin: 22pt 0 0 0;
  text-indent: 0;
  text-align: center;
}
.front-title-page .tp-publisher {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  font-size: ${(fontSizePt * 0.82).toFixed(2)}pt;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #4a453f;
  text-align: center;
}

.front-colophon {
  padding-top: 64%;
  font-size: ${(fontSizePt * 0.82).toFixed(2)}pt;
  line-height: 1.45;
  color: #4a453f;
}
.front-colophon p {
  margin: 0 0 5pt 0;
  text-indent: 0;
  text-align: start;
}
.front-epigraph {
  margin-top: 30%;
  margin-left: 12%;
  margin-right: 10%;
}
.front-epigraph p {
  font-style: italic;
  text-indent: 0;
  text-align: start;
  margin: 0 0 6pt 0;
}
.front-epigraph .epi-src {
  font-style: normal;
  font-size: ${(fontSizePt * 0.88).toFixed(2)}pt;
  text-align: end;
  color: #4a453f;
}

/* Part divider page */
.part-opener {
  margin-top: 34%;
  text-align: center;
}
.part-opener .part-num {
  font-variant-caps: all-small-caps;
  font-feature-settings: "smcp" 1, "c2sc" 1;
  text-transform: lowercase;
  letter-spacing: 0.18em;
  font-size: ${(fontSizePt * 0.95).toFixed(2)}pt;
  color: #4a453f;
  margin: 0 0 10pt 0;
  text-indent: 0;
  text-align: center;
}
.part-opener h1 {
  font-size: ${(fontSizePt * 1.75).toFixed(2)}pt;
  font-weight: 400;
  margin: 0;
}

/* A heading of two or three lines is shared out between them, so that one word is not left on the last. */
h1, h2, h3 { text-wrap: balance; }

/* Contents */
.contents-opener { padding-top: ${(heightIn * 0.06).toFixed(3)}in; }
.toc-line { display: flex; align-items: baseline; gap: 7pt; margin: 0 0 ${(fontSizePt * 0.42).toFixed(1)}pt 0; line-height: 1.3; text-align: start; }
.toc-num { flex: none; white-space: nowrap; text-align: end; font-variant-caps: all-small-caps; letter-spacing: 0.06em; color: #4a453f; }
.toc-title { flex: 1; min-width: 0; overflow-wrap: break-word; }
.toc-folio { flex: none; width: 2.2em; text-align: end; }
.toc-part { display: block; text-align: center; margin: ${(fontSizePt * 1.2).toFixed(1)}pt 0 ${(fontSizePt * 0.7).toFixed(1)}pt 0; }
.toc-part-num { font-variant-caps: all-small-caps; text-transform: lowercase; letter-spacing: 0.14em; color: #4a453f; margin-inline-end: 0.5em; }

/* Chapter opening sinkage */
.chapter-opener {
  padding-top: ${(heightIn * 0.13).toFixed(3)}in;
  margin-bottom: ${(fontSizePt * 2.2).toFixed(1)}pt;
  text-align: center;
}
.chapter-opener .ch-num {
  font-variant-caps: all-small-caps;
  font-feature-settings: "smcp" 1, "c2sc" 1;
  text-transform: lowercase;
  letter-spacing: 0.18em;
  font-size: ${(fontSizePt * 0.88).toFixed(2)}pt;
  color: #4a453f;
  margin: 0 0 7pt 0;
  text-indent: 0;
  text-align: center;
}
.chapter-opener h1 {
  font-size: ${(fontSizePt * 1.55).toFixed(2)}pt;
  font-weight: 400;
  line-height: 1.2;
  margin: 0;
  letter-spacing: 0.01em;
}
.chapter-opener .ch-rule {
  width: 22pt;
  height: 0;
  border-top: 0.6pt solid #6b655e;
  margin: 13pt auto 0 auto;
}

.essay-opener {
  padding-top: ${(heightIn * 0.075).toFixed(3)}in;
}
.essay-opener h1 {
  font-size: ${(fontSizePt * 1.9).toFixed(2)}pt;
}
.essay-opener .es-subtitle {
  margin: 6pt 0 0 0;
  font-size: ${(fontSizePt * 1.1).toFixed(2)}pt;
  font-style: italic;
}
.essay-opener .es-author {
  margin: 11pt 0 0 0;
  font-variant-caps: small-caps;
  letter-spacing: 0.06em;
}
.essay-opener .front-epigraph {
  margin: ${(fontSizePt * 1.6).toFixed(1)}pt 2.4em 0;
}

/* Prose body */
p.body-para {
  margin: 0;
  text-indent: 1.45em;
  text-align: justify;
  hyphens: manual;
  orphans: 2;
  widows: 2;
}
p.first-para,
p.cont-para {
  text-indent: 0;
}
p.split-para {
  text-align-last: justify;
}
.fn-item p.body-para,
.fn-item p {
  margin: 0;
  text-indent: 0;
  text-align: start;
}
.verse-cont,
.quote-cont,
.list-cont,
.code-cont {
  margin-top: 0;
}
li.cont-li {
  list-style: none;
}

mark { background-color: #f0d69b; color: #111; padding: 0.04em 0.08em; -webkit-box-decoration-break: clone; box-decoration-break: clone; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
span.lead-in,
span.sc {
  font-variant-caps: small-caps;
  font-feature-settings: "smcp" 1, "kern" 1;
  letter-spacing: 0.045em;
}

h2.flow-heading {
  font-size: ${(fontSizePt * 1.18).toFixed(2)}pt;
  font-weight: 400;
  font-variant-caps: small-caps;
  font-feature-settings: "smcp" 1;
  letter-spacing: 0.05em;
  margin: ${(fontSizePt * 1.6).toFixed(1)}pt 0 ${(fontSizePt * 0.65).toFixed(1)}pt 0;
  text-align: start;
  text-indent: 0;
}
h2.section-title {
  font-size: ${(fontSizePt * 1.24).toFixed(2)}pt;
  font-variant-caps: normal;
  font-feature-settings: "kern" 1, "liga" 1;
  letter-spacing: 0.01em;
  text-align: center;
  margin: ${(fontSizePt * 2.4).toFixed(1)}pt 0 ${(fontSizePt * 1).toFixed(1)}pt 0;
}
h3.flow-heading {
  font-size: ${(fontSizePt * 1.04).toFixed(2)}pt;
  font-weight: 400;
  font-style: italic;
  margin: ${(fontSizePt * 1.3).toFixed(1)}pt 0 ${(fontSizePt * 0.45).toFixed(1)}pt 0;
  text-indent: 0;
}
h4.flow-heading {
  font-size: ${fontSizePt}pt;
  font-weight: 600;
  margin: ${(fontSizePt * 1.1).toFixed(1)}pt 0 ${(fontSizePt * 0.35).toFixed(1)}pt 0;
  text-indent: 0;
}

p.scene-break {
  margin: ${(fontSizePt * 1.35).toFixed(1)}pt 0;
  text-indent: 0;
  text-align: center;
  color: #4a453f;
  letter-spacing: 0.2em;
}

figure.flow-figure {
  margin: ${(fontSizePt * 1.3).toFixed(1)}pt 0;
  text-align: center;
  text-indent: 0;
}
figure.flow-figure img {
  display: block;
  margin: 0 auto;
  max-width: 100%;
  object-fit: contain;
}
figure.flow-figure figcaption {
  margin: ${(fontSizePt * 0.7).toFixed(1)}pt 1.4em 0;
  font-size: ${(fontSizePt * 0.86).toFixed(2)}pt;
  line-height: 1.32;
  hyphens: manual;
}

blockquote.flow-block {
  margin: ${(fontSizePt * 0.95).toFixed(1)}pt 1.8em;
  padding: 0;
  font-size: ${(fontSizePt * 0.93).toFixed(2)}pt;
  line-height: ${(leading * 0.96).toFixed(3)};
}
blockquote.flow-block p {
  text-indent: 0;
  margin: 0 0 ${(fontSizePt * 0.45).toFixed(1)}pt 0;
  text-align: justify;
}
blockquote.flow-block p:last-child {
  margin-bottom: 0;
}

div.verse {
  margin: ${(fontSizePt * 0.95).toFixed(1)}pt 0;
  margin-inline-start: 1.8em;
}
p.verse-line {
  margin: 0;
  text-indent: 0;
  text-align: start;
}

table {
  margin: ${(fontSizePt * 1.2).toFixed(1)}pt auto;
  max-width: 100%;
  border-collapse: collapse;
  border-top: 0.7pt solid;
  border-bottom: 0.7pt solid;
  font-size: ${(fontSizePt * 0.9).toFixed(2)}pt;
  line-height: 1.3;
}
th, td {
  padding: 2.4pt var(--beside, 6pt);
  vertical-align: top;
  text-align: start;
  font-weight: 400;
}
th {
  border-bottom: 0.4pt solid;
  vertical-align: bottom;
}
th.right, td.right { text-align: end; }
th.center, td.center { text-align: center; }
th p, td p, .fn-item th p, .fn-item td p {
  margin: 0;
  text-indent: 0;
  text-align: inherit;
  text-align-last: auto;
  overflow-wrap: break-word;
}
table .may-break, table.may-break p { overflow-wrap: anywhere; }
table.table-cont { margin-top: 0; }

ul.flow-block, ol.flow-block {
  margin: ${(fontSizePt * 0.7).toFixed(1)}pt 0;
  margin-inline-start: 1.5em;
  padding: 0;
}
li > ul.flow-block, li > ol.flow-block { margin-block: 0.25em; }
ul.flow-block li, ol.flow-block li {
  margin: 0 0 ${(fontSizePt * 0.25).toFixed(1)}pt 0;
}
ul.flow-block li p, ol.flow-block li p {
  text-indent: 0;
  margin: 0;
}

pre.flow-block {
  margin: ${(fontSizePt * 0.8).toFixed(1)}pt 0;
  padding: 6pt 9pt;
  border-left: 0.6pt solid #8a837a;
  font-family: "Commit Mono", "Courier New", monospace;
  font-size: ${(fontSizePt * 0.82).toFixed(2)}pt;
  line-height: 1.35;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

code {
  font-family: "Commit Mono", "Courier New", monospace;
  font-size: 0.88em;
}

/* No ligature reaches over its end: the letters of an "fi" that is half in it would be lost in what is copied from the page. */
.held { white-space: nowrap; font-feature-settings: "liga" 0, "clig" 0, "kern" 1; }

sup.fn-ref {
  font-size: 0.68em;
  line-height: 0;
  vertical-align: super;
  margin-inline-start: 0.06em;
  white-space: nowrap;
}

sup.fn-comma {
  font-size: 0.68em;
  line-height: 0;
  vertical-align: super;
}

a.print-link {
  color: inherit;
  text-decoration: none;
}

p.bib-entry {
  margin: 0 0 ${(fontSizePt * 0.45).toFixed(1)}pt 0;
  text-indent: -1.5em;
  padding-inline-start: 1.5em;
  text-align: start;
  font-size: ${(fontSizePt * 0.92).toFixed(2)}pt;
}

/* Scripts without italics, capitals or hyphens: words set apart are heavier, or have a dot each */
${upright('*')} { letter-spacing: 0 !important; }
${upright('em*', 'h3.flow-heading*', '.tp-subtitle*', '.front-epigraph p*')} { font-style: normal; }
${upright('em*')} { font-weight: 700; font-synthesis: weight; }
em:lang(ja), em:lang(zh) { font-weight: inherit; text-emphasis: filled dot; text-emphasis-position: over right; }
em:lang(zh) { text-emphasis-position: under right; }
:is(:lang(ja), :lang(zh)) { line-break: strict; text-autospace: normal; }
:lang(ko) { word-break: keep-all; }
p.body-para:not(.first-para, .cont-para):lang(ja) { text-indent: 1em; }
p.body-para:not(.first-para, .cont-para):lang(zh) { text-indent: 2em; }
/* EB Garamond has a German f and a Latin u and v of its own, without small capitals: there they keep the common form */
:is(.rh-center, .tp-author, .es-author, .part-num, .ch-num, h2.flow-heading:not(.section-title), span.lead-in, span.sc):is(:lang(de), :lang(la)) { font-feature-settings: "locl" 0; }
`;

  const script = buildPaginatorScript({
    rectoChapters: options.rectoChapters !== false,
    bookRunningHead,
    includeHalfTitle,
    dir: book.dir,
  });

  return `<!DOCTYPE html>
<html lang="${escapeXml(book.lang)}" dir="${book.dir}">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(ms.title)}</title>
  <style>${book.dir === 'rtl' ? mirrored(css) : css}</style>
</head>
<body>
  <div id="book-source">
${sectionsHtml}
  </div>
  <div id="book-pages"></div>
  <script>${script}</script>
</body>
</html>
`;
}

const DEFAULT_PDF_TIMEOUT_MS = 45_000;
const MAX_PDF_TIMEOUT_MS = 300_000;
const MAX_STDERR_CHARS = 16_384;
const activePdfWorkers = new Set(); // { child, detached }
let signalHooksAttached = false;

function killActivePdfWorkersSync() {
  for (const entry of activePdfWorkers) {
    const pid = entry.child?.pid;
    if (!pid) continue;
    if (entry.detached && process.platform !== 'win32') {
      try { process.kill(-pid, 'SIGKILL'); } catch {}
    }
    try { process.kill(pid, 'SIGKILL'); } catch {}
    try { entry.child.kill('SIGKILL'); } catch {}
  }
  activePdfWorkers.clear();
}

function onPdfWorkerSignal(sig) {
  killActivePdfWorkersSync();
  if (process.listenerCount(sig) === 1) {
    process.removeListener(sig, onPdfWorkerSignal);
    process.kill(process.pid, sig);
  }
}

function registerActivePdfWorker(entry) {
  activePdfWorkers.add(entry);
  if (!signalHooksAttached) {
    signalHooksAttached = true;
    process.on('exit', killActivePdfWorkersSync);
    process.on('SIGINT', onPdfWorkerSignal);
    process.on('SIGTERM', onPdfWorkerSignal);
    if (process.platform !== 'win32') process.on('SIGHUP', onPdfWorkerSignal);
  }
}

function unregisterActivePdfWorker(entry) {
  activePdfWorkers.delete(entry);
  if (activePdfWorkers.size === 0 && signalHooksAttached) {
    signalHooksAttached = false;
    process.removeListener('exit', killActivePdfWorkersSync);
    process.removeListener('SIGINT', onPdfWorkerSignal);
    process.removeListener('SIGTERM', onPdfWorkerSignal);
    if (process.platform !== 'win32') process.removeListener('SIGHUP', onPdfWorkerSignal);
  }
}

/** Terminate any in-flight print PDF worker processes cleanly (called on server shutdown). */
export async function closePdfWorkers() {
  const entries = [...activePdfWorkers];
  activePdfWorkers.clear();
  if (signalHooksAttached) {
    signalHooksAttached = false;
    process.removeListener('exit', killActivePdfWorkersSync);
    process.removeListener('SIGINT', onPdfWorkerSignal);
    process.removeListener('SIGTERM', onPdfWorkerSignal);
    if (process.platform !== 'win32') process.removeListener('SIGHUP', onPdfWorkerSignal);
  }
  await Promise.allSettled(
    entries.map((entry) => terminateChildProcess(entry.child, { detached: entry.detached }))
  );
}
registerShutdownHook('pdf', closePdfWorkers);

function makePdfError(statusCode, code, message, cause) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

function pdfTimeoutError(cause) {
  return makePdfError(
    504,
    'PDF_TIMEOUT',
    'The print browser took too long to finish your PDF. Press Save to try again.',
    cause
  );
}

function pdfCrashError(cause) {
  return makePdfError(
    502,
    'PDF_BROWSER_CRASHED',
    'The print browser stopped before finishing your PDF. Press Save to try again.',
    cause
  );
}

function pdfAbortedError(cause) {
  return makePdfError(499, 'PDF_ABORTED', 'PDF export was cancelled.', cause);
}

export function resolvePdfTimeoutMs(options = {}, wordCount = 0) {
  if (options.timeoutMs !== undefined) {
    const raw = Number(options.timeoutMs);
    if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_PDF_TIMEOUT_MS;
    return Math.max(50, Math.min(MAX_PDF_TIMEOUT_MS, Math.floor(raw)));
  }
  if (process.env.ALEXANDRIA_PDF_TIMEOUT_MS !== undefined) {
    const raw = Number(process.env.ALEXANDRIA_PDF_TIMEOUT_MS);
    if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_PDF_TIMEOUT_MS;
    return Math.max(50, Math.min(MAX_PDF_TIMEOUT_MS, Math.floor(raw)));
  }
  const words = Number.isFinite(Number(wordCount)) && Number(wordCount) > 0 ? Number(wordCount) : 0;
  if (words <= 50_000) return DEFAULT_PDF_TIMEOUT_MS;
  const extraMs = Math.ceil((words - 50_000) / 1000) * 200;
  return Math.min(MAX_PDF_TIMEOUT_MS, DEFAULT_PDF_TIMEOUT_MS + extraMs);
}

function isPidAlive(pid) {
  if (!pid || pid === 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function isProcessTreeAlive(pid, detached) {
  if (detached && process.platform !== 'win32' && pid > 0) {
    if (isPidAlive(-pid)) return true;
  }
  return isPidAlive(pid);
}

async function waitForProcessTreeExit(pid, { detached = false, maxWaitMs = 2500 } = {}) {
  if (!pid || pid <= 0) return;
  const until = Date.now() + maxWaitMs;
  while (Date.now() < until) {
    if (!isProcessTreeAlive(pid, detached)) return;
    await new Promise((r) => setTimeout(r, 40));
  }
}

async function terminateChildProcess(child, { detached = false } = {}) {
  if (!child) return;
  const pid = child.pid;
  if (!pid) {
    try { child.kill('SIGKILL'); } catch {}
    return;
  }
  if (!isProcessTreeAlive(pid, detached)) return;

  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      const cap = setTimeout(() => {
        try { killer.kill(); } catch {}
        resolve();
      }, 4000);
      killer.once('error', () => {
        clearTimeout(cap);
        try { child.kill('SIGKILL'); } catch {}
        resolve();
      });
      killer.once('close', () => {
        clearTimeout(cap);
        resolve();
      });
    });
    await waitForProcessTreeExit(pid, { detached: false, maxWaitMs: 2000 });
    return;
  }

  const sendSig = (sig) => {
    if (detached) {
      try { process.kill(-pid, sig); } catch {}
    }
    try { process.kill(pid, sig); } catch {}
    try { child.kill(sig); } catch {}
  };
  sendSig('SIGTERM');
  await waitForProcessTreeExit(pid, { detached, maxWaitMs: 800 });
  if (isProcessTreeAlive(pid, detached)) {
    sendSig('SIGKILL');
    await waitForProcessTreeExit(pid, { detached, maxWaitMs: 2000 });
  }
}

async function closeOrKillBrowser(browser, browserServer, { force = false } = {}) {
  const proc = typeof browserServer?.process === 'function' ? browserServer.process() : null;
  if (force) {
    const closeAttempt = Promise.allSettled([
      browser ? browser.close().catch(() => {}) : Promise.resolve(),
      browserServer ? browserServer.kill().catch(() => {}) : Promise.resolve(),
    ]);
    await terminateChildProcess(proc, { detached: false });
    await Promise.race([closeAttempt, new Promise((r) => setTimeout(r, 800))]);
    return;
  }
  let closed = false;
  try {
    await Promise.race([
      (async () => {
        if (browser) await browser.close().catch(() => {});
        if (browserServer) await browserServer.close();
        closed = true;
      })(),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  } catch {
    // Fall through to process-tree cleanup
  }
  if (!closed || (proc && isPidAlive(proc.pid))) {
    if (browserServer) await browserServer.kill().catch(() => {});
    await terminateChildProcess(proc, { detached: false });
  }
}

async function resolveElectronBinary(options = {}) {
  if (typeof options.electronBin === 'string' && options.electronBin.trim()) {
    return fsSync.existsSync(options.electronBin) ? options.electronBin : null;
  }
  if (process.env.ALEXANDRIA_ELECTRON_PATH && fsSync.existsSync(process.env.ALEXANDRIA_ELECTRON_PATH)) {
    return process.env.ALEXANDRIA_ELECTRON_PATH;
  }
  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') return null;
  // On headless Linux (e.g. CI without X11/Wayland), Electron cannot open a BrowserWindow.
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return null;
  }
  // If running inside a packaged Electron desktop build, reuse its own Electron executable.
  if (process.versions?.electron && process.execPath && fsSync.existsSync(process.execPath)) {
    return process.execPath;
  }
  // Check for an already-installed Electron binary directly on disk so we never trigger a network download.
  const distDir = path.join(APP_DIR, 'node_modules', 'electron', 'dist');
  const candidates = process.platform === 'win32'
    ? [path.join(distDir, 'electron.exe')]
    : process.platform === 'darwin'
      ? [path.join(distDir, 'Electron.app', 'Contents', 'MacOS', 'Electron')]
      : [path.join(distDir, 'electron')];
  for (const bin of candidates) {
    if (fsSync.existsSync(bin)) return bin;
  }
  return null;
}

async function printWithElectron(electronBin, htmlPath, pdfPath, statsPath, { profileDir, deadline, signal, workerScript } = {}) {
  if (signal?.aborted) throw pdfAbortedError(signal.reason);
  const remainingMs = Math.max(1, (deadline || Date.now() + DEFAULT_PDF_TIMEOUT_MS) - Date.now());
  const detached = process.platform !== 'win32';
  const scriptPath = workerScript || process.env.ALEXANDRIA_PDF_WORKER || ELECTRON_WORKER;

  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const safeCwd = fsSync.existsSync(APP_DIR) && fsSync.statSync(APP_DIR).isDirectory() ? APP_DIR : os.tmpdir();
    const args = [scriptPath, htmlPath, pdfPath, statsPath];
    if (profileDir) args.push(profileDir);

    const child = spawn(electronBin, args, {
      cwd: safeCwd,
      env,
      // Do not open an un-drained stdout pipe; a chatty browser would deadlock once the pipe buffer fills.
      stdio: ['ignore', 'ignore', 'pipe'],
      detached,
      windowsHide: true,
    });
    const workerEntry = { child, detached };
    registerActivePdfWorker(workerEntry);

    let stderr = '';
    let settled = false;
    let cleaning = false;

    const cleanupTimerAndSignal = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const cleanupListeners = () => {
      cleanupTimerAndSignal();
      unregisterActivePdfWorker(workerEntry);
    };

    const failWithKill = (err) => {
      if (settled || cleaning) return;
      cleaning = true;
      cleanupTimerAndSignal();
      terminateChildProcess(child, { detached })
        .catch(() => {})
        .finally(() => {
          unregisterActivePdfWorker(workerEntry);
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
    };

    const onAbort = () => failWithKill(pdfAbortedError(signal?.reason));
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stderr.on('data', (d) => {
      if (stderr.length < MAX_STDERR_CHARS) {
        stderr += d.toString().slice(0, MAX_STDERR_CHARS - stderr.length);
      }
    });

    const timer = setTimeout(() => {
      failWithKill(pdfTimeoutError());
    }, remainingMs);

    child.on('error', (err) => {
      if (settled || cleaning) return;
      cleanupListeners();
      settled = true;
      reject(pdfCrashError(err));
    });

    child.on('close', (code, exitSignal) => {
      if (settled || cleaning) return;
      cleanupListeners();
      settled = true;
      if (code !== 0) {
        const detail = stderr.trim() || (exitSignal ? `signal ${exitSignal}` : `exit code ${code}`);
        reject(pdfCrashError(new Error(`Electron PDF worker failed (${detail})`)));
      } else {
        resolve();
      }
    });
  });
}

export function choosePlaywrightLaunchCandidates({ executablePath } = {}) {
  const args = ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'];
  const explicitExe =
    (typeof executablePath === 'string' && executablePath.trim()) ||
    (process.env.ALEXANDRIA_PLAYWRIGHT_EXECUTABLE && process.env.ALEXANDRIA_PLAYWRIGHT_EXECUTABLE.trim()) ||
    '';
  if (explicitExe) {
    return [{ executablePath: explicitExe, headless: true, args }];
  }

  // Always try Playwright's own bundled Chromium (chromium-headless-shell) first:
  // when installed (e.g. CI), it starts in <1s instead of cold-starting slow system Edge/Chrome;
  // when absent, Playwright fails immediately (~10ms) and falls back to installed Edge/Chrome.
  return [
    { headless: true, args },
    { channel: 'msedge', headless: true, args },
    { channel: 'chrome', headless: true, args },
  ];
}

export function raceWithDeadline(promise, { deadline, signal, crashPromise }) {
  // It may still fail after the time is up, when nobody is waiting for it: that must not bring the server down.
  Promise.resolve(promise).catch(() => {});
  if (signal?.aborted) return Promise.reject(pdfAbortedError(signal.reason));
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(pdfTimeoutError());

  let timer;
  let onAbort;
  const deadlinePromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(pdfTimeoutError()), remaining);
    if (signal) {
      onAbort = () => reject(pdfAbortedError(signal.reason));
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  const racers = [promise, deadlinePromise];
  if (crashPromise) racers.push(crashPromise);

  return Promise.race(racers).finally(() => {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  });
}

async function printWithPlaywright(htmlPath, pdfPath, statsPath, { deadline, signal, executablePath, onBeforePdf } = {}) {
  if (signal?.aborted) throw pdfAbortedError(signal.reason);
  const effectiveDeadline = deadline || Date.now() + DEFAULT_PDF_TIMEOUT_MS;
  const { chromium } = await import('playwright-core');
  const candidates = choosePlaywrightLaunchCandidates({ executablePath });

  let browserServer = null;
  let browser = null;
  let lastErr = null;
  for (const launchOpts of candidates) {
    if (signal?.aborted) throw pdfAbortedError(signal.reason);
    const remaining = effectiveDeadline - Date.now();
    if (remaining <= 0) throw pdfTimeoutError(lastErr);

    let abandoned = false;
    const launchPromise = chromium.launchServer({
      ...launchOpts,
      timeout: Math.max(500, remaining),
    });
    launchPromise.then((lateServer) => {
      if (abandoned && lateServer) {
        closeOrKillBrowser(null, lateServer, { force: true }).catch(() => {});
      }
    }, () => {});

    try {
      browserServer = await raceWithDeadline(launchPromise, { deadline: effectiveDeadline, signal });
      break;
    } catch (err) {
      abandoned = true;
      if (err?.code === 'PDF_ABORTED' || err?.code === 'PDF_TIMEOUT') throw err;
      lastErr = err;
    }
  }
  if (!browserServer) {
    throw makePdfError(503, 'PDF_NO_BROWSER', 'No print browser is available to make your PDF.', lastErr);
  }

  let forceKill = false;
  let expectedClose = false;
  let rejectCrash = null;
  const crashPromise = new Promise((_, reject) => {
    rejectCrash = reject;
  });
  // Avoid unhandled rejections if crash happens after the export already settled.
  crashPromise.catch(() => {});

  const onDisconnected = () => {
    if (!expectedClose) rejectCrash?.(pdfCrashError(new Error('Browser disconnected during PDF export.')));
  };
  const onServerClose = () => {
    if (!expectedClose) rejectCrash?.(pdfCrashError(new Error('Browser process exited during PDF export.')));
  };
  browserServer.on('close', onServerClose);

  try {
    const connectRemaining = Math.max(500, effectiveDeadline - Date.now());
    browser = await raceWithDeadline(
      chromium.connect(browserServer.wsEndpoint(), { timeout: connectRemaining }),
      { deadline: effectiveDeadline, signal, crashPromise }
    );
    browser.on('disconnected', onDisconnected);

    const page = await raceWithDeadline(
      browser.newPage({ viewport: { width: 1200, height: 1600 } }),
      { deadline: effectiveDeadline, signal, crashPromise }
    );
    page.on('crash', () => {
      rejectCrash?.(pdfCrashError(new Error('Browser tab crashed during PDF export.')));
    });

    const gotoRemaining = Math.max(250, effectiveDeadline - Date.now());
    await raceWithDeadline(
      page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: gotoRemaining }),
      { deadline: effectiveDeadline, signal, crashPromise }
    );

    await raceWithDeadline(
      page.emulateMedia({ media: 'print' }),
      { deadline: effectiveDeadline, signal, crashPromise }
    );

    const stats = await raceWithDeadline(
      page.evaluate(async () => {
        await document.fonts.ready;
        return window.__ALEX_PAGINATE__ ? window.__ALEX_PAGINATE__() : null;
      }),
      { deadline: effectiveDeadline, signal, crashPromise }
    );

    if (typeof onBeforePdf === 'function') {
      const pid = typeof browserServer.process === 'function' ? browserServer.process()?.pid || 0 : 0;
      await raceWithDeadline(
        Promise.resolve(onBeforePdf({ browser, browserServer, page, pid })),
        { deadline: effectiveDeadline, signal, crashPromise }
      );
    }

    const pdfBuf = await raceWithDeadline(
      page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: '0in', bottom: '0in', left: '0in', right: '0in' },
      }),
      { deadline: effectiveDeadline, signal, crashPromise }
    );

    await fs.writeFile(pdfPath, pdfBuf);
    if (statsPath && stats) {
      await fs.writeFile(statsPath, JSON.stringify(stats), 'utf8');
    }
  } catch (err) {
    forceKill = true;
    if (err?.code === 'PDF_TIMEOUT' || err?.code === 'PDF_ABORTED' || err?.code === 'PDF_BROWSER_CRASHED') {
      throw err;
    }
    if (signal?.aborted) throw pdfAbortedError(signal.reason);
    if (Date.now() >= effectiveDeadline || err?.name === 'TimeoutError' || /\btimeout\b|\btimed out\b/i.test(String(err?.message || ''))) {
      throw pdfTimeoutError(err);
    }
    throw pdfCrashError(err);
  } finally {
    expectedClose = true;
    browser?.off?.('disconnected', onDisconnected);
    browserServer.off?.('close', onServerClose);
    await closeOrKillBrowser(browser, browserServer, { force: forceKill });
  }
}

/**
 * The whole book as one page of HTML that lays itself out into sheets (window.__ALEX_PAGINATE__). The PDF is printed
 * from it, and the preview shows it, so that what is seen before saving is what is saved.
 */
export async function buildBook(archiveDir, msId, options = {}) {
  const ms = await loadManuscriptForExport(archiveDir, msId, options);
  const trimId = TRIM_SIZES[options.trimSize] ? options.trimSize : '6x9';
  const trim = TRIM_SIZES[trimId];
  const smartTypography = options.smartTypography !== false;
  const smallCapsLeadIn = options.smallCapsLeadIn !== false;
  // An essay is not a book of chapters: it opens with its title and author, its parts follow each other, and its notes are
  // numbered through. One as long as a book is set as a book, and a choice made otherwise holds.
  const runsOn = isShortEssay(ms) && options.rectoChapters !== true;
  const includeHalfTitle = runsOn || ms.only ? options.includeHalfTitle === true : options.includeHalfTitle !== false;
  const includeBibliography = options.includeBibliography !== false;
  const citePlan = await prepareManuscriptCitations(archiveDir, ms, { ...options, notesThrough: runsOn });
  const citationStyle = citePlan.styleId;

  const displayTitle = smartTypography ? smartenText(ms.title) : ms.title;
  const displaySubtitle = ms.subtitle ? (smartTypography ? smartenText(ms.subtitle) : ms.subtitle) : '';
  const displayAuthor = ms.author ? (smartTypography ? smartenText(ms.author) : ms.author) : '';
  const bookRunningHead = smartTypography ? smartenText(ms.shortTitle) : ms.shortTitle;
  const publisher = typeof options.publisher === 'string' ? options.publisher.trim() : '';

  const { fontFamily, css: fontCss } = buildFontFaceCss(options.font || 'EB Garamond');
  const warnings = [...(citePlan.warnings || [])];
  const book = bookWay(options.language ? { ...ms, language: options.language } : ms);
  const hyphenate = options.hyphenate !== false && (await hyphenateIn(book.lang));
  const line = (text) => wayAttrs(lineWay(text, book), book); // what a title or a name is written with

  const sections = [];

  // 1. Front matter (half-title recto, title page recto, colophon/epigraph verso)
  if (includeHalfTitle) {
    sections.push(`<section data-kind="half-title"><div class="front-half-title"><h1${line(displayTitle)}>${escapeXml(displayTitle)}</h1></div></section>`);
    sections.push(
      `<section data-kind="title-page"><div class="front-title-page">` +
      `<h1${line(displayTitle)}>${escapeXml(displayTitle)}</h1>` +
      (displaySubtitle ? `<p class="tp-subtitle"${line(displaySubtitle)}>${escapeXml(displaySubtitle)}</p>` : '') +
      `<hr class="tp-rule"/>` +
      (displayAuthor ? `<p class="tp-author"${line(displayAuthor)}>${escapeXml(displayAuthor)}</p>` : '') +
      (publisher ? `<p class="tp-publisher">${escapeXml(publisher)}</p>` : '') +
      `</div></section>`
    );

    const epiText = ms.epigraph ? (typeof ms.epigraph === 'string' ? ms.epigraph : ms.epigraph.text) : '';
    const epiSrc = ms.epigraph && typeof ms.epigraph === 'object' ? (ms.epigraph.source || ms.epigraph.attribution || '') : '';
    const year = new Date().getFullYear();
    const colophonHtml = epiText
      ? `<div class="front-epigraph"><p${line(epiText)}>${escapeXml(smartTypography ? smartenText(epiText) : epiText)}</p>${epiSrc ? `<p class="epi-src"${line(epiSrc)}>\u2014 ${escapeXml(smartTypography ? smartenText(epiSrc) : epiSrc)}</p>` : ''}</div>`
      : `<div class="front-colophon"><p>${escapeXml(displayTitle)}${displayAuthor ? ` \u00B7 ${escapeXml(displayAuthor)}` : ''}</p><p>Set in ${escapeXml(fontFamily)}</p><p>${year}</p></div>`;
    sections.push(`<section data-kind="colophon">${colophonHtml}</section>`);
  }

  // 2. Parts and chapters (strictly in manuscript.json array order)
  const partTitles = new Map();
  for (const p of ms.parts || []) {
    if (p && p.n != null) partTitles.set(String(p.n), p.title || '');
  }

  let currentPartKey = null;
  const contents = [], frontCount = sections.length; // the lines of the contents page, and where it goes
  let totalFootnotes = 0;
  const essay = { flow: [], notes: [] };

  ms.chapters.forEach((ch, idx) => {
    const chOrder = ch.order || idx + 1;
    const partKey = ch.part != null ? String(ch.part) : null;
    if (!partKey || !partTitles.has(partKey)) {
      currentPartKey = null;
    } else if (partKey !== currentPartKey) {
      currentPartKey = partKey;
      const partNum = /^[1-9]\d*$/.test(partKey) ? toRoman(Number(partKey)) : partKey, given = partTitles.get(partKey) || `Part ${partNum.toUpperCase()}`;
      const partName = smartTypography ? smartenText(given) : given, numbered = isPartHeading(given, { asHeading: true }); // "Part One: Out" says its number itself
      sections.push(
        `<section data-kind="part"><div class="part-opener">${numbered ? '' : `<p class="part-num">Part ${escapeXml(partNum)}</p>`}<h1${line(partName)}>${escapeXml(partName)}</h1></div></section>`
      );
      contents.push({ part: partNum, numbered, title: escapeXml(partName), said: partName });
    }

    const chPlan = citePlan.chapterPlans.get(ch);
    const { blocks: rawBlocks, footnotes: chapterFootnotes } = parseMarkdown(
      chPlan ? chPlan.splicedMarkdown : ch.rawText,
      { smartTypography, pictures: ms.pictures }
    );
    const { blocks, headingInlines } = stripDuplicateChapterHeading(rawBlocks, ch.title, smartTypography);
    setChapterWays({ blocks, footnotes: chapterFootnotes }, book);
    const chDisplayTitle = ch.title ? (smartTypography ? smartenText(ch.title) : ch.title) : '';
    const isNovel = String(ms.kind || 'novel').toLowerCase() === 'novel';
    const untitledLabel = isNovel ? `Chapter ${toRoman(chOrder).toUpperCase()}` : `Chapter ${chOrder}`;
    const runningLabel = chDisplayTitle || untitledLabel;

    const ctx = createChapterContext({
      citationStyle,
      smartTypography,
      hyphenate,
      space: { wide: trim.widthIn - trim.margin.inner - trim.margin.outer, high: (trim.heightIn - trim.margin.top - trim.margin.bottom) * 0.72 },
      chapterCitations: chPlan ? chPlan.citationMap : null,
      book,
      notesBefore: runsOn ? totalFootnotes : 0,
    });
    const h1Html = headingInlines
      ? renderInlines(headingInlines, ctx, chapterFootnotes, true, (b, af) => renderChapterBlocks(b, ctx, chapterFootnotes, { smallCapsLeadIn: false }), false)
      : escapeXml(chDisplayTitle || untitledLabel);
    const flowHtml = renderChapterBlocks(blocks, ctx, chapterFootnotes, { smallCapsLeadIn: smallCapsLeadIn && !(runsOn && idx > 0) });
    totalFootnotes += ctx.footnotes.length;

    if (chapterFootnotes && chapterFootnotes.size > 0) {
      for (const label of chapterFootnotes.keys()) {
        if (!ctx.usedFootnoteLabels.has(label)) {
          warnings.push(
            `Chapter ${chOrder} (${runningLabel}): footnote [^${label}] is defined but never referenced, so it was omitted.`
          );
        }
      }
    }
    const imgCount = ctx.getImageAltCount();
    if (imgCount > 0) {
      warnings.push(
        `Chapter ${chOrder} (${runningLabel}): ${imgCount} image${imgCount === 1 ? ' was' : 's were'} exported as alt text rather than embedded.`
      );
    }

    const numLine = isNovel && chDisplayTitle && !/^chapter\b/i.test(chDisplayTitle)
      ? `<p class="ch-num">Chapter ${toRoman(chOrder)}</p>`
      : '';
    const titleLine = `<h1${line(chDisplayTitle)}>${h1Html}</h1>`;

    const fnTemplates = ctx.footnotes
      .map((fn) => {
        const numbered = fn.html.startsWith('<p')
          ? fn.html.replace(/^(<p[^>]*>)/, `$1<span class="fn-num">${fn.num}.</span>`)
          : `<p><span class="fn-num">${fn.num}.</span></p>${fn.html}`;
        return `<template class="fn-def-template" data-fn-id="${fn.id}">${numbered}</template>`;
      })
      .join('\n');

    if (runsOn) {
      const own = chDisplayTitle && (ms.chapters.length > 1 || headingInlines?.some((n) => n.type !== 'text') || chDisplayTitle.toLowerCase() !== displayTitle.toLowerCase());
      if (own) essay.flow.push(`<h2 class="flow-block flow-heading section-title" data-file="${escapeXml(ch.file)}"${line(chDisplayTitle)}>${h1Html}</h2>`);
      else if (idx > 0) essay.flow.push('<p class="flow-block scene-break" aria-label="Scene break">*&#x2002;*&#x2002;*</p>');
      essay.flow.push(flowHtml);
      essay.notes.push(fnTemplates);
      return;
    }

    contents.push({ num: numLine ? toRoman(chOrder) : '', title: h1Html.replace(/(?:&#8288;)?<sup class="fn-(?:ref|comma)"[^>]*>[^<]*<\/sup>/g, ''), said: chDisplayTitle });
    sections.push(
      `<section data-kind="chapter" data-toc="${contents.length - 1}" data-file="${escapeXml(ch.file)}" data-running-head="${escapeXml(runningLabel)}">` +
      `<header class="chapter-opener">${numLine}${titleLine}<div class="ch-rule"></div></header>` +
      `<div class="flow-content">${flowHtml || '<p class="flow-block body-para first-para">&#160;</p>'}</div>` +
      `${fnTemplates}</section>`
    );
  });

  if (ms.chapters.length === 0) {
    sections.push(
      `<section data-kind="chapter" data-running-head="${escapeXml(bookRunningHead)}">` +
      `<header class="chapter-opener"><h1${line(displayTitle)}>${escapeXml(displayTitle)}</h1><div class="ch-rule"></div></header>` +
      `<div class="flow-content"><p class="flow-block body-para first-para">&#160;</p></div></section>`
    );
  }

  // 3. Bibliography
  if (includeBibliography && citePlan.works.length > 0) {
    const bibHeading = citePlan.bibliographyHeading;
    const bibCtx = createChapterContext({ citationStyle, smartTypography, hyphenate: false, book });
    const bibParas = citePlan.works
      .map((work) => {
        const inlines = cslRunsToInlines(work.runs || [{ text: work.text || '' }]);
        return `<p class="flow-block bib-entry"${line(inlines.map((n) => n.text || (n.children || []).map((c) => c.text || '').join('')).join(''))}>${renderInlines(inlines, bibCtx, null, false, () => '', false)}</p>`;
      })
      .join('\n');
    if (!runsOn) contents.push({ num: '', title: escapeXml(bibHeading), said: bibHeading, extra: true });
    if (runsOn) essay.flow.push(`<h2 class="flow-block flow-heading section-title">${escapeXml(bibHeading)}</h2>`, bibParas);
    else sections.push(
      `<section data-kind="bibliography" data-toc="${contents.length - 1}" data-running-head="${escapeXml(bibHeading)}">` +
      `<header class="chapter-opener"><h1>${escapeXml(bibHeading)}</h1><div class="ch-rule"></div></header>` +
      `<div class="flow-content">${bibParas}</div></section>`
    );
  }

  if (runsOn) {
    const words = ms.epigraph ? (typeof ms.epigraph === 'string' ? ms.epigraph : ms.epigraph.text) : '', from = ms.epigraph?.source || ms.epigraph?.attribution || '', smart = (t) => (smartTypography ? smartenText(t) : t);
    sections.push(
      `<section data-kind="chapter" data-file="${escapeXml(ms.chapters[0].file)}" data-running-head="${escapeXml(bookRunningHead)}">` +
      `<header class="chapter-opener essay-opener"><h1${line(displayTitle)}>${escapeXml(displayTitle)}</h1>` +
      (displaySubtitle ? `<p class="es-subtitle"${line(displaySubtitle)}>${escapeXml(displaySubtitle)}</p>` : '') +
      (displayAuthor ? `<p class="es-author"${line(displayAuthor)}>${escapeXml(displayAuthor)}</p>` : '') +
      `<div class="ch-rule"></div>` +
      (words && !includeHalfTitle ? `<div class="front-epigraph"><p${line(words)}>${escapeXml(smart(words))}</p>${from ? `<p class="epi-src"${line(from)}>\u2014 ${escapeXml(smart(from))}</p>` : ''}</div>` : '') +
      `</header><div class="flow-content">${essay.flow.join('\n') || '<p class="flow-block body-para first-para">&#160;</p>'}</div>${essay.notes.join('\n')}</section>`
    );
  }

  // A book of more than one chapter says where each begins. The page numbers are put in once the pages are laid.
  if (!runsOn && options.includeTocPage !== false && contents.filter((c) => !c.part && !c.extra).length > 1) {
    const longest = Math.max(0, ...contents.map((c) => c.num?.length || 0)); // XXXVIII wants more room than XII
    const numCell = (num) => (longest ? `<span class="toc-num" style="width:${Math.max(2.6, longest * 0.68).toFixed(2)}em">${num}</span>` : '');
    const rows = contents.map((c, i) => (c.part
      ? `<div class="toc-line toc-part" data-again>${c.numbered ? '' : `<span class="toc-part-num">Part ${escapeXml(c.part)}</span> `}<span${line(c.said)}>${c.title}</span></div>`
      : `<div class="toc-line" data-again>${numCell(c.num)}<span class="toc-title"${line(c.said)}>${c.title}</span><span class="toc-folio" data-toc="${i}"></span></div>`));
    sections.splice(frontCount, 0, `<section data-kind="contents"><header class="chapter-opener contents-opener" data-again><h1>Contents</h1><div class="ch-rule"></div></header>${rows.join('')}</section>`);
  }

  const html = buildPrintHtml(ms, options, {
    fontFamily,
    fontCss,
    trim,
    sectionsHtml: sections.join('\n'),
    bookRunningHead: runsOn && displayAuthor ? displayAuthor : bookRunningHead, // at the left the author, at the right the essay
    includeHalfTitle,
    book,
  });
  return { html, ms, book, trimId, trim, fontFamily, totalFootnotes, warnings };
}

/**
 * Export a manuscript to a print-ready book PDF using Electron's Chromium
 * (with automatic Playwright Chromium fallback when Electron binary is absent, e.g. in CI).
 */
export async function exportManuscriptPdf(archiveDir, msId, options = {}) {
  const signal = options.signal || null;
  if (signal?.aborted) throw pdfAbortedError(signal.reason);

  const requestedEngine = String(options.engine || process.env.ALEXANDRIA_PDF_ENGINE || '').trim().toLowerCase();

  const { html, ms, trimId, fontFamily, totalFootnotes, warnings } = await buildBook(archiveDir, msId, options);
  if (signal?.aborted) throw pdfAbortedError(signal.reason);
  const timeoutMs = resolvePdfTimeoutMs(options, ms.words);
  const deadline = Date.now() + timeoutMs;
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-pdf-export-'));
  const htmlPath = path.join(workDir, 'book.html');
  const pdfPath = path.join(workDir, 'book.pdf');
  const statsPath = path.join(workDir, 'stats.json');
  const profileDir = path.join(workDir, 'profile');

  try {
    await fs.writeFile(htmlPath, html, 'utf8');
    let engine = 'electron';
    if (
      requestedEngine !== 'playwright' &&
      !options.electronWorker &&
      !process.env.ALEXANDRIA_PDF_WORKER &&
      typeof globalThis.__alexandriaPrintPdf === 'function'
    ) {
      await globalThis.__alexandriaPrintPdf(htmlPath, pdfPath, statsPath);
    } else {
      const electronBin = requestedEngine === 'playwright' ? null : await resolveElectronBinary(options);
      if (electronBin) {
        try {
          await printWithElectron(electronBin, htmlPath, pdfPath, statsPath, {
            profileDir,
            deadline,
            signal,
            workerScript: options.electronWorker,
          });
        } catch (err) {
          if (
            requestedEngine === 'electron' ||
            err?.code === 'PDF_ABORTED' ||
            err?.code === 'PDF_TIMEOUT' ||
            signal?.aborted ||
            deadline - Date.now() < 3000
          ) {
            throw err;
          }
          engine = 'playwright';
          await printWithPlaywright(htmlPath, pdfPath, statsPath, {
            deadline,
            signal,
            executablePath: options.executablePath,
            onBeforePdf: options.onBeforePdf,
          });
        }
      } else {
        if (requestedEngine === 'electron') {
          throw makePdfError(503, 'PDF_NO_BROWSER', 'No print browser is available to make your PDF.');
        }
        engine = 'playwright';
        await printWithPlaywright(htmlPath, pdfPath, statsPath, {
          deadline,
          signal,
          executablePath: options.executablePath,
          onBeforePdf: options.onBeforePdf,
        });
      }
    }

    if (signal?.aborted) throw pdfAbortedError(signal.reason);

    let buffer;
    try {
      buffer = await fs.readFile(pdfPath);
    } catch (err) {
      throw pdfCrashError(err);
    }
    if (!buffer || buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw pdfCrashError(new Error('Print browser exited without writing a valid PDF file.'));
    }

    let stats = null;
    try {
      stats = JSON.parse(await fs.readFile(statsPath, 'utf8'));
    } catch {
      stats = null;
    }

    const slug = fileNameFor(ms.fileTitle, ms.id);
    return {
      filename: `${slug}.pdf`,
      contentType: 'application/pdf',
      trimSize: trimId,
      font: fontFamily,
      engine,
      buffer: printedLetters(buffer),
      pageCount: stats?.totalPages || (buffer.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length,
      chapterStarts: stats?.chapterStarts || [],
      overflowSheets: stats?.overflowSheets ?? 0,
      footnoteOverlaps: stats?.footnoteOverlaps ?? 0,
      placedWords: stats?.placedWords ?? 0,
      placedFootnoteWords: stats?.placedFootnoteWords ?? 0,
      wordCount: ms.words,
      chapterCount: ms.chapters.length,
      footnoteCount: totalFootnotes,
      warnings,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}
