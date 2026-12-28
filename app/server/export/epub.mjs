import crypto from 'node:crypto';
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
import { bookWay, hasCapitals, lineWay, setChapterWays, tableHtml, upright, wayAttrs } from './script.mjs';
import { isPartHeading } from './draft-import.mjs';
import { cslRunsToInlines, prepareManuscriptCitations, runsInto } from './scholar-citations.mjs';
import { buildZip } from './zip.mjs';

const COVER_THEMES = {
  classic: {
    bg: '#1f2c33',
    border: '#c9b182',
    rule: '#b89f6d',
    title: '#f6f1e6',
    subtitle: '#d6ccb8',
    author: '#e6dbc4',
  },
  paper: {
    bg: '#f5f0e4',
    border: '#8c2d23',
    rule: '#8c2d23',
    title: '#1e1b18',
    subtitle: '#544d44',
    author: '#332e28',
  },
  night: {
    bg: '#16181d',
    border: '#9aa3b2',
    rule: '#7a8496',
    title: '#eceff4',
    subtitle: '#b5becd',
    author: '#d5dce6',
  },
};

function deterministicUuid(seed) {
  const hex = crypto.createHash('sha256').update(String(seed)).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0') + hex.slice(18, 20),
    hex.slice(20, 32),
  ].join('-');
}

function charVisualUnits(ch) {
  const cp = ch.codePointAt(0) || 0;
  // Wide CJK / fullwidth characters take roughly two Latin glyphs
  if (
    (cp >= 0x3000 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff01 && cp <= 0xff60)
  ) {
    return 1.85;
  }
  return 1;
}

function measureVisualUnits(str) {
  let u = 0;
  for (const ch of str) u += charVisualUnits(ch);
  return u;
}

function wrapSvgLines(text, maxUnits, maxLines) {
  const cleaned = String(text || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return { lines: [], truncated: false };

  // Split into tokens that preserve spaces for Latin while allowing character-level wrapping for unspaced CJK/long words.
  const words = cleaned.split(' ');
  const lines = [];
  let cur = '';
  let truncated = false;

  const pushLine = (line) => {
    lines.push(line);
  };

  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    const candidate = cur ? `${cur} ${w}` : w;
    if (measureVisualUnits(candidate) <= maxUnits) {
      cur = candidate;
      continue;
    }

    if (cur) {
      pushLine(cur);
      cur = '';
      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
    }

    if (measureVisualUnits(w) <= maxUnits) {
      cur = w;
    } else {
      // Long unspaced token (e.g. Japanese/Chinese title or compound word): wrap across lines cleanly.
      let chunk = '';
      for (const ch of w) {
        if (measureVisualUnits(chunk + ch) > maxUnits && chunk) {
          pushLine(chunk);
          chunk = '';
          if (lines.length >= maxLines) {
            truncated = true;
            break;
          }
        }
        chunk += ch;
      }
      if (truncated) break;
      cur = chunk;
    }
  }

  if (!truncated && cur) {
    if (lines.length < maxLines) {
      pushLine(cur);
    } else {
      truncated = true;
    }
  }

  if (truncated && lines.length > 0) {
    let last = lines[lines.length - 1].replace(/[,;:\-\s]+$/, '');
    while (last.length > 1 && measureVisualUnits(`${last}\u2026`) > maxUnits) {
      last = Array.from(last).slice(0, -1).join('').replace(/[,;:\-\s]+$/, '');
    }
    lines[lines.length - 1] = `${last}\u2026`;
  }

  return { lines, truncated };
}

/**
 * Generate a crisp, self-contained typographic SVG cover (1200x1800, 2:3 book ratio).
 * Scales font size down gracefully for long titles and appends an ellipsis + warning if still truncated.
 */
const capitals = (text) => hasCapitals(lineWay(text).lang);
function coverWords(ms, smart) {
  const dress = text => smart && text ? smartenText(text) : text || '';
  return { title: dress(ms.title), subtitle: dress(ms.subtitle), author: dress(ms.author) };
}

// Pointing at another cover in the preview need not rebuild the book.
export function coverChoices(ms, smart = true) {
  const words = coverWords(ms, smart);
  return Object.fromEntries(Object.keys(COVER_THEMES).map(id => [id, buildCoverSvg(words, id)]));
}

function buildCoverSvg(ms, styleId, warnings = null) {
  const theme = COVER_THEMES[styleId] || COVER_THEMES.classic;
  const rawTitle = ms.title || 'Untitled';
  let titleFontSize = 78;
  let titleLead = 96;
  let wrappedTitle = wrapSvgLines(rawTitle, 18, 5);
  if (wrappedTitle.truncated) {
    titleFontSize = 62;
    titleLead = 78;
    wrappedTitle = wrapSvgLines(rawTitle, 23, 6);
  }
  if (wrappedTitle.truncated) {
    titleFontSize = 50;
    titleLead = 64;
    wrappedTitle = wrapSvgLines(rawTitle, 29, 7);
  }
  if (wrappedTitle.truncated && warnings) {
    warnings.push('Cover title was shortened with an ellipsis to fit the cover.');
  }

  const titleLines = wrappedTitle.lines;
  const subtitleLines = ms.subtitle ? wrapSvgLines(ms.subtitle, 30, 3).lines : [];
  const authorLines = ms.author ? wrapSvgLines(capitals(ms.author) ? ms.author.toUpperCase() : ms.author, 26, 2).lines : [];

  const titleStartY = 560 - Math.max(0, titleLines.length - 2) * Math.round(titleLead * 0.45);
  const titleSvg = titleLines
    .map((line, i) => `<text x="600" y="${titleStartY + i * titleLead}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${titleFontSize}" fill="${theme.title}">${escapeXml(line)}</text>`)
    .join('\n  ');

  const ruleY = titleStartY + titleLines.length * titleLead + 34;
  const subStartY = ruleY + 78;
  const subtitleSvg = subtitleLines
    .map((line, i) => `<text x="600" y="${subStartY + i * 48}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif"${capitals(ms.subtitle) ? ' font-style="italic"' : ''} font-size="36" fill="${theme.subtitle}">${escapeXml(line)}</text>`)
    .join('\n  ');

  const authorStartY = 1490;
  const authorSvg = authorLines
    .map((line, i) => `<text x="600" y="${authorStartY + i * 48}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="34"${capitals(ms.author) ? ' letter-spacing="5"' : ''} fill="${theme.author}">${escapeXml(line)}</text>`)
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1800" width="1200" height="1800">
  <title>${escapeXml(ms.title || 'Cover')}</title>
  <rect width="1200" height="1800" fill="${theme.bg}"/>
  <rect x="64" y="64" width="1072" height="1672" fill="none" stroke="${theme.border}" stroke-width="2" opacity="0.72"/>
  <rect x="84" y="84" width="1032" height="1632" fill="none" stroke="${theme.border}" stroke-width="1" opacity="0.45"/>
  ${titleSvg}
  <line x1="460" y1="${ruleY}" x2="740" y2="${ruleY}" stroke="${theme.rule}" stroke-width="2"/>
  ${subtitleSvg}
  ${authorSvg}
</svg>
`;
}

/**
 * Typography stylesheet that respects e-reader settings:
 * - No hardcoded font-size in px/pt on body
 * - No hardcoded color or background-color on body (so Night / Sepia modes work natively)
 * - No forced body font-family override
 */
function buildBookCss() {
  return `/* Alexandria EPUB 3 stylesheet — respects the reader's font, size, and colour settings. */

html {
  -webkit-text-size-adjust: 100%;
}

body {
  margin: 0;
  padding: 0;
  font-variant-numeric: oldstyle-nums proportional-nums;
  font-kerning: normal;
  widows: 2;
  orphans: 2;
  overflow-wrap: break-word;
}

section.chapter {
  margin: 0;
}

header.chapter-head {
  margin: 12% 0 2.2em 0;
  text-align: center;
  break-after: avoid;
  page-break-after: avoid;
}

p.chapter-num {
  margin: 0 0 0.55em 0;
  font-variant-numeric: lining-nums; /* a small old-style 11 reads as II */
  text-indent: 0;
  font-size: 0.85em;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  font-variant-caps: small-caps;
}

h1, h2, h3, h4 {
  font-weight: normal;
  line-height: 1.25;
  hyphens: none;
  -webkit-hyphens: none;
  break-after: avoid;
  page-break-after: avoid;
  text-wrap: balance;
}

h1 {
  font-size: 1.55em;
  margin: 0;
  text-align: center;
}

h2 {
  font-size: 1.22em;
  margin: 1.8em 0 0.7em 0;
  text-indent: 0;
}

h3 {
  font-size: 1.06em;
  font-style: italic;
  margin: 1.4em 0 0.5em 0;
  text-indent: 0;
}

h4 {
  font-size: 1em;
  font-variant-caps: small-caps;
  letter-spacing: 0.06em;
  margin: 1.2em 0 0.4em 0;
  text-indent: 0;
}

p {
  margin: 0;
  text-indent: 1.5em;
  hyphens: auto;
  -webkit-hyphens: auto;
}

p.first-para,
header.chapter-head + p,
h1 + p,
h2 + p,
h3 + p,
h4 + p,
blockquote + p,
.scene-break + p,
.verse + p,
table + p {
  text-indent: 0;
}

p.scene-break {
  margin: 1.5em 0;
  text-indent: 0;
  text-align: center;
  letter-spacing: 0.35em;
  break-inside: avoid;
}

figure.picture {
  margin: 1.5em 0;
  text-align: center;
  text-indent: 0;
  break-inside: avoid;
}

figure.picture img {
  max-width: 100%;
  max-height: 85vh;
}

figure.picture figcaption {
  margin: 0.6em 1.5em 0;
  font-size: 0.86em;
  line-height: 1.4;
}

blockquote {
  margin: 1.2em 1.8em;
  font-size: 0.94em;
}

blockquote p {
  text-indent: 0;
  margin: 0.5em 0;
}

blockquote p:first-child {
  margin-top: 0;
}

blockquote p:last-child {
  margin-bottom: 0;
}

div.verse {
  margin: 1.2em 0 1.2em 1.8em;
  break-inside: avoid;
}

div.verse p {
  text-indent: 0;
  margin: 0;
  hyphens: none;
  -webkit-hyphens: none;
}

table {
  margin: 1.4em auto;
  border-collapse: collapse;
  border-top: 1px solid;
  border-bottom: 1px solid;
  font-size: 0.9em;
  line-height: 1.35;
}

th, td {
  padding: 0.3em 0.7em;
  vertical-align: top;
  text-align: start;
  font-weight: normal;
}

th { border-bottom: 1px solid; vertical-align: bottom; }
th.right, td.right { text-align: end; }
th.center, td.center { text-align: center; }
tr { break-inside: avoid; }
th p, td p { margin: 0; text-indent: 0; text-align: inherit; overflow-wrap: break-word; }

ul, ol {
  margin: 0.9em 0 0.9em 1.6em;
  padding: 0;
}

li {
  margin: 0.25em 0;
}

li > ul, li > ol {
  margin-top: 0.25em;
  margin-bottom: 0.25em;
}

li p {
  text-indent: 0;
}

pre {
  margin: 1em 0;
  padding: 0.7em 0.9em;
  border-left: 1px solid currentColor;
  font-family: monospace;
  font-size: 0.88em;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

code {
  font-family: monospace;
  font-size: 0.9em;
}

mark { background-color: #ff0; color: #111; print-color-adjust: exact; }
.small-caps {
  font-variant-caps: small-caps;
  letter-spacing: 0.04em;
}

sup.fn-mark {
  font-size: 0.72em;
  line-height: 0;
  vertical-align: super;
}

a.noteref {
  color: inherit;
  text-decoration: none;
}

section.footnotes {
  margin-top: 2.4em;
  padding-top: 0.8em;
  border-top: 1px solid currentColor;
  font-size: 0.88em;
}

aside.footnote {
  margin: 0.6em 0;
}

aside.footnote p {
  text-indent: 0;
  margin: 0.35em 0;
}

a.fn-back {
  color: inherit;
  text-decoration: none;
  margin-right: 0.35em;
}

/* Cover & title page */
body.cover-page {
  margin: 0;
  padding: 0;
  text-align: center;
}

div.cover-wrap {
  margin: 0;
  padding: 0;
  text-align: center;
}

div.cover-wrap img {
  max-width: 100%;
  max-height: 100vh;
  height: auto;
  width: auto;
}

section.titlepage {
  margin: 18% 8% 0 8%;
  text-align: center;
}

section.titlepage h1 {
  font-size: 1.9em;
  margin: 0 0 0.5em 0;
}

section.titlepage p.subtitle {
  text-indent: 0;
  font-style: italic;
  font-size: 1.1em;
  margin: 0 0 1.4em 0;
}

section.titlepage p.byline {
  text-indent: 0;
  margin: 2.2em 0 0 0;
  letter-spacing: 0.12em;
  font-variant-caps: small-caps;
}

section.titlepage p.publisher {
  text-indent: 0;
  margin: 3.5em 0 0 0;
  font-size: 0.85em;
}

section.titlepage blockquote.epigraph {
  margin: 2.8em auto 0 auto;
  max-width: 26em;
  border-left: none;
  padding: 0;
  font-style: italic;
  text-align: left;
}

section.titlepage p.epigraph-source {
  text-indent: 0;
  margin: 0.4em auto 0 auto;
  max-width: 26em;
  font-size: 0.85em;
  text-align: right;
}

/* Part divider */
section.part-page {
  margin: 26% 8% 0 8%;
  text-align: center;
}

section.part-page p.part-num {
  text-indent: 0;
  font-variant-numeric: lining-nums;
  font-size: 0.9em;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  margin: 0 0 0.7em 0;
}

/* Contents & Bibliography */
nav#toc ol {
  list-style: none;
  margin: 1.2em 0 0 0;
  padding: 0;
}

nav#toc li {
  margin: 0.45em 0;
}

nav#toc a {
  color: inherit;
  text-decoration: none;
}

nav#toc ol ol {
  margin: 0.35em 0 0.6em 1.4em;
}

nav#toc span.toc-part {
  display: inline-block;
  margin-top: 0.6em;
  font-variant-caps: small-caps;
  letter-spacing: 0.08em;
}

header.chapter-head + p.bib-entry,
p.bib-entry {
  text-indent: -1.5em;
  margin: 0.5em 0;
}

/* Words that run from the right */
[dir="rtl"] { text-align: right; }
[dir="ltr"] { text-align: left; }
header.chapter-head [dir], section.titlepage [dir], section.part-page [dir], figcaption[dir] { text-align: center; }
section.titlepage blockquote.epigraph { padding: 0; border: none; }
section.titlepage blockquote.epigraph[dir="rtl"], html[dir="rtl"] section.titlepage blockquote.epigraph:not([dir]) { text-align: right; }
html[dir="rtl"] section.titlepage p.epigraph-source:not([dir]), section.titlepage p.epigraph-source[dir="rtl"] { text-align: left; }
section.titlepage p.epigraph-source[dir="ltr"] { text-align: right; }
div.verse[dir="rtl"], html[dir="rtl"] div.verse:not([dir]) { margin: 1.2em 1.8em 1.2em 0; }
ul[dir="rtl"], ol[dir="rtl"], html[dir="rtl"] ul:not([dir]), html[dir="rtl"] ol:not([dir]) { margin: 0.9em 1.6em 0.9em 0; }
html[dir="rtl"] li > ul:not([dir]), html[dir="rtl"] li > ol:not([dir]), li > ul[dir="rtl"], li > ol[dir="rtl"] { margin-top: 0.25em; margin-bottom: 0.25em; }
html[dir="rtl"] nav#toc ol { margin: 1.2em 0 0 0; }
html[dir="rtl"] nav#toc ol ol { margin: 0.35em 1.4em 0.6em 0; }
[dir="rtl"] a.fn-back { margin-right: 0; margin-left: 0.35em; }
p.bib-entry { padding-left: 1.5em; }
p.bib-entry[dir="rtl"], html[dir="rtl"] p.bib-entry:not([dir]) { padding-left: 0; padding-right: 1.5em; }
pre { text-align: left; }

/* Scripts without italics, capitals or hyphens: words set apart are heavier, or have a dot each */
${upright('*')} { letter-spacing: 0; hyphens: none; -webkit-hyphens: none; }
${upright('h3*', 'p.subtitle*', 'blockquote.epigraph*')} { font-style: normal; }
${upright('em*')} { font-style: normal; font-weight: bold; }
em:lang(ja), em:lang(zh) { font-weight: inherit; -webkit-text-emphasis: filled dot; -epub-text-emphasis-style: filled dot; text-emphasis: filled dot; }
em:lang(zh) { -webkit-text-emphasis-position: under right; text-emphasis-position: under right; }
p:lang(ja) { text-indent: 1em; }
p:lang(zh) { text-indent: 2em; }
`;
}

function wrapXhtml({ title, lang, dir = 'ltr', bodyClass = '', bodyHtml }) {
  const safeTitle = escapeXml(title || 'Untitled');
  const classAttr = bodyClass ? ` class="${escapeXml(bodyClass)}"` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(lang)}" lang="${escapeXml(lang)}"${dir === 'rtl' ? ' dir="rtl"' : ''}>
<head>
  <meta charset="utf-8"/>
  <title>${safeTitle}</title>
  <link rel="stylesheet" type="text/css" href="styles/book.css"/>
</head>
<body${classAttr}>
${bodyHtml}
</body>
</html>
`;
}

function createChapterRenderContext({ citationStyle, smartTypography, chapterCitations = null, pictures = new Map(), book = {}, notesBefore = 0 }) {
  const footnotes = []; // { num, blocks }
  const usedFootnoteLabels = new Set();
  const numberOf = new Map(); // a footnote you refer to more than once is one note with one number
  let imageAltCount = 0;
  const addFootnote = (blocks) => {
    const num = notesBefore + footnotes.length + 1;
    footnotes.push({ num, blocks });
    return num;
  };
  const getChapterCitation = (index) => (chapterCitations ? chapterCitations.get(index) : null);
  return {
    citationStyle,
    smartTypography,
    book,
    footnotes,
    pictures,
    usedFootnoteLabels,
    numberOf,
    markImageAlt: () => { imageAltCount += 1; },
    getImageAltCount: () => imageAltCount,
    addFootnote,
    getChapterCitation,
  };
}

/** Two note marks side by side would be read as one number: a comma stands between them. */
const apart = (html) => (/<\/a><\/sup>(?:<\/(?:em|strong|del|u|mark|a|span)>)*$/.test(html) ? '<sup class="fn-mark">,</sup>' : '');

function renderInlinesHtml(inlines, ctx, chapterFootnotes, allowFootnotes = true, inLink = false, deferredNotes = null) {
  let out = '';
  for (const node of inlines || []) {
    if (node.type === 'text') {
      out += escapeXml(node.text);
    } else if (node.type === 'em') {
      out += `<em>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</em>`;
    } else if (node.type === 'strong') {
      out += `<strong>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</strong>`;
    } else if (node.type === 'strongEm') {
      out += `<strong><em>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</em></strong>`;
    } else if (node.type === 'smallCaps') {
      out += `<span class="small-caps">${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</span>`;
    } else if (node.type === 'superscript') {
      out += `<sup>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</sup>`;
    } else if (node.type === 'underline') {
      out += `<u>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</u>`;
    } else if (node.type === 'highlight') {
      out += `<mark>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</mark>`;
    } else if (node.type === 'strike') {
      out += `<del>${renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes)}</del>`;
    } else if (node.type === 'code') {
      out += `<code>${escapeXml(node.text)}</code>`;
    } else if (node.type === 'image') {
      ctx.markImageAlt?.();
      if (node.alt) out += escapeXml(node.alt);
    } else if (node.type === 'lineBreak') {
      out += '<br/>';
    } else if (node.type === 'link') {
      const safeUrl = normalizeHref(node.href);
      const isMailto = Boolean(safeUrl && safeUrl.toLowerCase().startsWith('mailto:'));
      const mailTarget = isMailto ? safeUrl.slice(7).trim() : '';
      const validMail = !isMailto || Boolean(mailTarget && !mailTarget.startsWith('//') && !mailTarget.startsWith('#') && !/\s/.test(mailTarget));
      const validExternal = Boolean(safeUrl && !safeUrl.startsWith('#') && validMail);
      if (!inLink && validExternal) {
        const trailingNotes = [];
        const inner = renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, true, trailingNotes);
        out += `<a href="${escapeXml(safeUrl)}">${inner}</a>${trailingNotes.join('')}`;
      } else {
        out += renderInlinesHtml(node.children, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes);
      }
    } else if (node.type === 'footnoteRef') {
      if (allowFootnotes) {
        ctx.usedFootnoteLabels?.add(node.label);
        for (const inner of chapterFootnotes?.get(node.label)?.folds || []) ctx.usedFootnoteLabels?.add(inner);
        const fnBlocks = chapterFootnotes?.get(node.label) || [{ type: 'paragraph', inlines: [{ type: 'text', text: `[Note ${node.label}]` }] }];
        const again = ctx.numberOf.get(node.label), num = again || ctx.addFootnote(fnBlocks);
        ctx.numberOf.set(node.label, num);
        const mark = `<sup class="fn-mark"><a class="noteref" epub:type="noteref" role="doc-noteref"${again ? '' : ` id="fnref-${num}"`} href="#fn-${num}">${num}</a></sup>`;
        if (inLink && deferredNotes) deferredNotes.push(apart(deferredNotes.join('')) + mark);
        else out += apart(out) + mark;
      } else {
        out += escapeXml(`[${node.label}]`);
      }
    } else if (node.type === 'scholarCitation') {
      const cite = ctx.getChapterCitation(node.index);
      if (!cite) continue;
      if (cite.isNoteStyle && !cite.inFootnote && allowFootnotes) {
        const noteInlines = cslRunsToInlines(cite.noteRuns || cite.runs || []);
        const num = ctx.addFootnote([{ type: 'paragraph', inlines: noteInlines }]);
        const mark = `<sup class="fn-mark"><a class="noteref" epub:type="noteref" role="doc-noteref" id="fnref-${num}" href="#fn-${num}">${num}</a></sup>`;
        if (inLink && deferredNotes) deferredNotes.push(apart(deferredNotes.join('')) + mark);
        else {
          out = out.replace(/ +$/, '');
          out += apart(out) + mark;
        }
      } else {
        const inlineRuns = cslRunsToInlines(cite.runs || [], { trimTrailingPeriod: cite.trimTrailingPeriod });
        if (cite.takesSpace && runsInto(node.before || '')) out += ' ';
        out += renderInlinesHtml(inlineRuns, ctx, chapterFootnotes, false, inLink, deferredNotes);
      }
    } else if (node.type === 'citation') {
      const fallback = parseInlines(node.raw, {
        smartTypography: ctx.smartTypography,
        disableCitations: true,
      });
      out += renderInlinesHtml(fallback, ctx, chapterFootnotes, allowFootnotes, inLink, deferredNotes);
    }
  }
  return out;
}

const verseIndent = (ems, dir) => (ems ? ` style="margin-${dir === 'rtl' ? 'right' : 'left'}: ${ems}em"` : '');

function renderBlocksHtml(blocks, ctx, chapterFootnotes, { allowFootnotes = true, firstAfterHeading = false } = {}) {
  const parts = [], way = (w) => wayAttrs(w, ctx.book, { xml: true });
  let afterBreak = firstAfterHeading;

  for (const block of blocks || []) {
    if (block.type === 'heading') {
      // Chapter title is <h1>; promote inner # to <h2> and keep ##..###### without skipping levels.
      const level = Math.max(2, Math.min(6, block.level === 1 ? 2 : block.level));
      const html = renderInlinesHtml(block.inlines, ctx, chapterFootnotes, allowFootnotes);
      parts.push(`<h${level}${way(block)}>${html}</h${level}>`);
      afterBreak = true;
    } else if (block.type === 'figure') {
      ctx.pictures.set(block.src, block.picture);
      const caption = renderInlinesHtml(block.inlines, ctx, chapterFootnotes, allowFootnotes);
      parts.push(`<figure class="picture"><img src="${escapeXml(block.src)}" alt="${escapeXml(block.alt)}"/>${caption ? `<figcaption${way(block)}>${caption}</figcaption>` : ''}</figure>`);
    } else if (block.type === 'sceneBreak') {
      parts.push('<p class="scene-break" aria-label="Scene break">* * *</p>');
      afterBreak = true;
    } else if (block.type === 'blockquote') {
      const inner = renderBlocksHtml(block.blocks, ctx, chapterFootnotes, { allowFootnotes, firstAfterHeading: false });
      parts.push(`<blockquote${way(block)}>\n${inner}\n</blockquote>`);
      afterBreak = true;
    } else if (block.type === 'verse') {
      const ems = verseEms(block.indents), lines = (block.lines || []).map((ln, i) => `<p${way(block.ways?.[i])}${verseIndent(ems[i], block.ways?.[i]?.dir || block.dir || ctx.book?.dir)}>${renderInlinesHtml(ln, ctx, chapterFootnotes, allowFootnotes) || '&#160;'}</p>`).join('\n');
      parts.push(`<div class="verse"${way({ dir: block.dir })}>\n${lines}\n</div>`);
      afterBreak = true;
    } else if (block.type === 'table') {
      parts.push(tableHtml(block, { way, cell: (inlines) => renderInlinesHtml(inlines, ctx, chapterFootnotes, allowFootnotes) }));
      afterBreak = true;
    } else if (block.type === 'codeBlock') {
      parts.push(`<pre${way({ dir: 'ltr' })}><code>${escapeXml(block.text || '')}</code></pre>`);
      afterBreak = true;
    } else if (block.type === 'list') {
      const tag = block.ordered ? 'ol' : 'ul';
      const startAttr = block.ordered && block.start > 1 ? ` start="${block.start}"` : '';
      const items = (block.items || [])
        .map((itemBlocks) => `<li>${renderBlocksHtml(itemBlocks, ctx, chapterFootnotes, { allowFootnotes, firstAfterHeading: false })}</li>`)
        .join('\n');
      parts.push(`<${tag}${startAttr}${way(block)}>\n${items}\n</${tag}>`);
      afterBreak = true;
    } else if (block.type === 'paragraph') {
      const html = renderInlinesHtml(block.inlines, ctx, chapterFootnotes, allowFootnotes);
      const classes = [afterBreak && 'first-para', html.includes('<br/>') && 'line-block'].filter(Boolean);
      const cls = classes.length ? ' class="' + classes.join(' ') + '"' : '';
      parts.push(`<p${cls}${way(block)}>${html}</p>`);
      afterBreak = false;
    }
  }
  return parts.join('\n');
}

function renderFootnotesSectionHtml(ctx) {
  if (!ctx.footnotes.length) return '';
  const items = ctx.footnotes.map((fn) => {
    const blocks = fn.blocks && fn.blocks.length ? fn.blocks : [{ type: 'paragraph', inlines: [] }];
    const backLink = `<a class="fn-back" href="#fnref-${fn.num}" aria-label="Back to text">${fn.num}.</a> `;
    const rendered = renderBlocksHtml(blocks, ctx, null, { allowFootnotes: false, firstAfterHeading: false });
    // Prepend back-link into the first <p> if present, else wrap a leading paragraph.
    const withBack = rendered.startsWith('<p')
      ? rendered.replace(/^(<p[^>]*>)/, `$1${backLink}`)
      : `<p>${backLink}</p>\n${rendered}`;
    return `  <aside class="footnote" epub:type="footnote" role="doc-footnote" id="fn-${fn.num}">\n    ${withBack}\n  </aside>`;
  });
  return `<section class="footnotes" aria-label="Notes">\n${items.join('\n')}\n</section>`;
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

function sniffImageType(buf) {
  if (!buf || buf.length < 4) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mediaType: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mediaType: 'image/jpeg' };
  }
  // SVG: XML/SVG markup near the start (allowing BOM, XML declaration, comments, and DOCTYPE)
  let head = buf.subarray(0, Math.min(buf.length, 4096)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  let progressed = true;
  while (progressed) {
    progressed = false;
    const stripped = head
      .replace(/^<\?xml[\s\S]*?\?>\s*/i, '')
      .replace(/^<!--[\s\S]*?-->\s*/, '')
      .replace(/^<!DOCTYPE\s+svg\b[^>]*>\s*/i, '');
    if (stripped.length !== head.length) {
      head = stripped;
      progressed = true;
    }
  }
  if (/^<svg\b/i.test(head)) {
    return { ext: 'svg', mediaType: 'image/svg+xml' };
  }
  return null;
}

function detectCoverExtension(mimeType, bytes) {
  const m = String(mimeType || '').toLowerCase().trim();
  const declared =
    m === 'image/png'
      ? { ext: 'png', mediaType: 'image/png' }
      : m === 'image/jpeg' || m === 'image/jpg'
        ? { ext: 'jpg', mediaType: 'image/jpeg' }
        : m === 'image/svg+xml'
          ? { ext: 'svg', mediaType: 'image/svg+xml' }
          : null;
  const sniffed = sniffImageType(bytes);
  if (!sniffed) {
    const err = new Error('Custom cover image bytes are not a valid PNG, JPEG, or SVG file.');
    err.statusCode = 400;
    throw err;
  }
  if (declared && declared.mediaType !== sniffed.mediaType) {
    const err = new Error(
      `Custom cover image bytes (${sniffed.mediaType}) do not match declared coverMimeType (${declared.mediaType}).`
    );
    err.statusCode = 400;
    throw err;
  }
  return sniffed;
}

/**
 * Export a manuscript to a standards-compliant EPUB 3.3 package (`.epub`).
 */
export async function exportManuscriptEpub(archiveDir, msId, options = {}) {
  const ms = await loadManuscriptForExport(archiveDir, msId, options);
  const own = bookWay(options.language ? { ...ms, language: options.language } : ms);
  const lang = own.lang, dir = own.dir, book = { lang, dir };
  const line = (text) => wayAttrs(lineWay(text, book), book, { xml: true }); // what a title or a name is written with
  const smartTypography = options.smartTypography !== false;
  const includeTitlePage = ms.only ? options.includeTitlePage === true : options.includeTitlePage !== false;
  const includeTocPage = options.includeTocPage !== false;
  const includeBibliography = options.includeBibliography !== false;
  const notesThrough = isShortEssay(ms), citePlan = await prepareManuscriptCitations(archiveDir, ms, { ...options, notesThrough });
  const citationStyle = citePlan.styleId;
  const coverStyle = options.coverStyle || 'classic';
  const publisher = typeof options.publisher === 'string' ? options.publisher.trim() : '';
  const rights = typeof options.rights === 'string' ? options.rights.trim() : '';
  const { title: displayTitle, subtitle: displaySubtitle, author: displayAuthor } = coverWords(ms, smartTypography);

  const warnings = [...(citePlan.warnings || [])];
  const manifest = [];
  const spine = [];
  const oebpsFiles = []; // { relPath, data }
  const tocEntries = []; // { type: 'part'|'chapter', title, href, children? }

  // 1. Stylesheet
  manifest.push({ id: 'book-css', href: 'styles/book.css', mediaType: 'text/css' });
  oebpsFiles.push({ relPath: 'styles/book.css', data: buildBookCss() });

  // 2. Cover image + cover.xhtml
  const hasCustomCoverBytes = Boolean(
    options.coverImage && (Buffer.isBuffer(options.coverImage) || options.coverImage instanceof Uint8Array)
  );
  const customCover = hasCustomCoverBytes
    ? detectCoverExtension(options.coverMimeType, Buffer.from(options.coverImage))
    : null;

  let coverImgHref;
  let coverImgMediaType;
  let coverImgData;
  if (customCover) {
    coverImgHref = `images/cover.${customCover.ext}`;
    coverImgMediaType = customCover.mediaType;
    coverImgData = Buffer.from(options.coverImage);
  } else {
    coverImgHref = 'images/cover.svg';
    coverImgMediaType = 'image/svg+xml';
    coverImgData = buildCoverSvg({ title: displayTitle, subtitle: displaySubtitle, author: displayAuthor }, coverStyle, warnings);
  }

  manifest.push({ id: 'cover-image', href: coverImgHref, mediaType: coverImgMediaType, properties: 'cover-image' });
  oebpsFiles.push({ relPath: coverImgHref, data: coverImgData });

  const coverXhtml = wrapXhtml({
    title: displayTitle,
    lang, dir,
    bodyClass: 'cover-page',
    bodyHtml: `<div class="cover-wrap" epub:type="cover"><img src="${escapeXml(coverImgHref)}" alt="${escapeXml(`Cover: ${displayTitle}`)}"/></div>`,
  });
  manifest.push({ id: 'cover', href: 'cover.xhtml', mediaType: 'application/xhtml+xml' });
  spine.push({ idref: 'cover' });
  oebpsFiles.push({ relPath: 'cover.xhtml', data: coverXhtml });

  // 3. Title page
  if (includeTitlePage) {
    const titleBits = [`<h1${line(displayTitle)}>${escapeXml(displayTitle)}</h1>`];
    if (displaySubtitle) titleBits.push(`<p class="subtitle"${line(displaySubtitle)}>${escapeXml(displaySubtitle)}</p>`);
    if (displayAuthor) titleBits.push(`<p class="byline"${line(displayAuthor)}>${escapeXml(displayAuthor)}</p>`);
    if (ms.epigraph) {
      const epiText = typeof ms.epigraph === 'string' ? ms.epigraph : ms.epigraph.text;
      const epiSrc = typeof ms.epigraph === 'object' ? ms.epigraph.source || ms.epigraph.attribution : '';
      if (epiText) {
        titleBits.push(`<blockquote class="epigraph"${line(epiText)}><p>${escapeXml(smartTypography ? smartenText(epiText) : epiText)}</p></blockquote>`);
        if (epiSrc) {
          titleBits.push(`<p class="epigraph-source"${line(epiSrc)}>\u2014 ${escapeXml(smartTypography ? smartenText(epiSrc) : epiSrc)}</p>`);
        }
      }
    }
    if (publisher) titleBits.push(`<p class="publisher">${escapeXml(publisher)}</p>`);

    const titleXhtml = wrapXhtml({
      title: displayTitle,
      bodyClass: String(ms.kind || 'novel').toLowerCase() === 'novel' ? 'novel-title-page' : '',
      lang, dir,
      bodyHtml: `<section class="titlepage" epub:type="titlepage">\n${titleBits.join('\n')}\n</section>`,
    });
    manifest.push({ id: 'titlepage', href: 'titlepage.xhtml', mediaType: 'application/xhtml+xml' });
    spine.push({ idref: 'titlepage' });
    oebpsFiles.push({ relPath: 'titlepage.xhtml', data: titleXhtml });
  }

  // Keep nav in the spine even when includeTocPage is false (linear="no") so landmarks linking to nav.xhtml pass EPUBCheck RSC-011.
  manifest.push({ id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', properties: 'nav' });
  spine.push(includeTocPage ? { idref: 'nav' } : { idref: 'nav', linear: 'no' });

  // 4. Parts and chapters (strictly in manuscript.json array order)
  const partTitles = new Map();
  for (const p of ms.parts || []) {
    if (p && p.n != null) partTitles.set(String(p.n), p.title || `Part ${p.n}`);
  }

  let currentPartKey = null;
  let currentPartToc = null;
  let partCounter = 0;
  let firstBodyHref = null;
  let totalFootnotes = 0;
  const shown = new Map(); // the pictures that stand in it, by their address

  ms.chapters.forEach((ch, idx) => {
    const chOrder = ch.order || idx + 1;
    const chNumPad = String(chOrder).padStart(3, '0');
    const chFile = `ch${chNumPad}.xhtml`;
    const chId = `ch${chNumPad}`;
    if (!firstBodyHref) firstBodyHref = chFile;

    const partKey = ch.part != null ? String(ch.part) : null;
    if (!partKey || !partTitles.has(partKey)) {
      currentPartKey = null;
      currentPartToc = null;
    } else if (partKey !== currentPartKey) {
      currentPartKey = partKey;
      partCounter++;
      const partName = smartTypography ? smartenText(partTitles.get(partKey)) : partTitles.get(partKey);
      const partId = `part-${String(partCounter).padStart(2, '0')}`;
      const partHref = `${partId}.xhtml`;
      const numbered = isPartHeading(partName, { asHeading: true }), said = numbered ? partName : `Part ${partKey}: ${partName}`; // "Part One: Out" says its number itself
      const partXhtml = wrapXhtml({
        title: said,
        lang, dir,
        bodyHtml: `<section class="part-page" epub:type="part" role="doc-part">\n${numbered ? '' : `  <p class="part-num">Part ${escapeXml(partKey)}</p>\n`}  <h1${line(partName)}>${escapeXml(partName)}</h1>\n</section>`,
      });
      manifest.push({ id: partId, href: partHref, mediaType: 'application/xhtml+xml' });
      spine.push({ idref: partId });
      oebpsFiles.push({ relPath: partHref, data: partXhtml });
      currentPartToc = { type: 'part', of: partName, title: said, href: partHref, children: [] };
      tocEntries.push(currentPartToc);
    }

    const rawTitle = String(ch.title || '').trim();
    const chPlan = citePlan.chapterPlans.get(ch);
    const { blocks: rawBlocks, footnotes: chapterFootnotes } = parseMarkdown(
      chPlan ? chPlan.splicedMarkdown : ch.rawText,
      { smartTypography, pictures: ms.pictures }
    );
    const { blocks, headingInlines } = stripDuplicateChapterHeading(rawBlocks, rawTitle, smartTypography);
    setChapterWays({ blocks, footnotes: chapterFootnotes }, book);
    const chDisplayTitle = rawTitle ? (smartTypography ? smartenText(rawTitle) : rawTitle) : '';
    const tocLabel = chDisplayTitle || `Chapter ${chOrder}`;

    const ctx = createChapterRenderContext({
      citationStyle,
      smartTypography,
      chapterCitations: chPlan ? chPlan.citationMap : null,
      pictures: shown,
      book,
      notesBefore: notesThrough ? totalFootnotes : 0,
    });
    const h1Html = headingInlines
      ? renderInlinesHtml(headingInlines, ctx, chapterFootnotes, true)
      : escapeXml(chDisplayTitle || `Chapter ${chOrder}`);
    const bodyContent = renderBlocksHtml(blocks, ctx, chapterFootnotes, { firstAfterHeading: true });
    const fnHtml = renderFootnotesSectionHtml(ctx);
    totalFootnotes += ctx.footnotes.length;

    if (chapterFootnotes && chapterFootnotes.size > 0) {
      for (const label of chapterFootnotes.keys()) {
        if (!ctx.usedFootnoteLabels.has(label)) {
          warnings.push(
            `Chapter ${chOrder} (${tocLabel}): footnote [^${label}] is defined but never referenced, so it was omitted.`
          );
        }
      }
    }
    const imgCount = ctx.getImageAltCount();
    if (imgCount > 0) {
      warnings.push(
        `Chapter ${chOrder} (${tocLabel}): ${imgCount} image${imgCount === 1 ? ' was' : 's were'} exported as alt text rather than embedded.`
      );
    }

    const isNovel = String(ms.kind || 'novel').toLowerCase() === 'novel';
    const headerParts = [];
    if (isNovel && chDisplayTitle && !/^chapter\b/i.test(chDisplayTitle)) {
      headerParts.push(`<p class="chapter-num">Chapter ${chOrder}</p>`);
    }
    headerParts.push(`<h1${line(chDisplayTitle)}>${h1Html}</h1>`);

    const chapterXhtml = wrapXhtml({
      title: tocLabel,
      bodyClass: isNovel ? 'novel-chapter' : '',
      lang, dir,
      bodyHtml: `<section class="chapter" epub:type="chapter" role="doc-chapter">\n<header class="chapter-head">\n  ${headerParts.join('\n  ')}\n</header>\n${bodyContent || '<p class="first-para">&#160;</p>'}\n${fnHtml}\n</section>`,
    });

    manifest.push({ id: chId, href: chFile, mediaType: 'application/xhtml+xml' });
    spine.push({ idref: chId });
    oebpsFiles.push({ relPath: chFile, data: chapterXhtml });

    const tocItem = { type: 'chapter', title: tocLabel, href: chFile };
    if (currentPartToc) currentPartToc.children.push(tocItem);
    else tocEntries.push(tocItem);
  });

  [...shown].forEach(([src, picture], i) => {
    manifest.push({ id: `picture-${i + 1}`, href: src, mediaType: picture.mime });
    oebpsFiles.push({ relPath: src, data: picture.data });
  });

  // Ensure even an empty manuscript has at least one valid body content document in spine and TOC.
  if (ms.chapters.length === 0) {
    const emptyFile = 'ch001.xhtml';
    firstBodyHref = emptyFile;
    const emptyXhtml = wrapXhtml({
      title: displayTitle,
      lang, dir,
      bodyHtml: `<section class="chapter" epub:type="chapter" role="doc-chapter">\n<header class="chapter-head"><h1>${escapeXml(displayTitle)}</h1></header>\n<p class="first-para">&#160;</p>\n</section>`,
    });
    manifest.push({ id: 'ch001', href: emptyFile, mediaType: 'application/xhtml+xml' });
    spine.push({ idref: 'ch001' });
    oebpsFiles.push({ relPath: emptyFile, data: emptyXhtml });
    tocEntries.push({ type: 'chapter', title: displayTitle, href: emptyFile });
  }

  // 5. Bibliography (when sources were cited)
  if (includeBibliography && citePlan.works.length > 0) {
    const bibHeading = citePlan.bibliographyHeading;
    const bibCtx = createChapterRenderContext({ citationStyle, smartTypography, book });
    const entriesHtml = citePlan.works
      .map((work) => {
        const inlines = cslRunsToInlines(work.runs || [{ text: work.text || '' }]);
        return `<p class="bib-entry"${line(inlines.map((n) => n.text || (n.children || []).map((c) => c.text || '').join('')).join(''))}>${renderInlinesHtml(inlines, bibCtx, null, false)}</p>`;
      })
      .join('\n');
    const bibXhtml = wrapXhtml({
      title: bibHeading,
      lang, dir,
      bodyHtml: `<section class="chapter bibliography" epub:type="bibliography" role="doc-bibliography">\n<header class="chapter-head"><h1>${escapeXml(bibHeading)}</h1></header>\n${entriesHtml}\n</section>`,
    });
    manifest.push({ id: 'bibliography', href: 'bibliography.xhtml', mediaType: 'application/xhtml+xml' });
    spine.push({ idref: 'bibliography' });
    oebpsFiles.push({ relPath: 'bibliography.xhtml', data: bibXhtml });
    tocEntries.push({ type: 'chapter', title: bibHeading, href: 'bibliography.xhtml' });
  }

  // 6. Navigation document (OEBPS/nav.xhtml)
  const tocListHtml = tocEntries
    .map((entry) => {
      if (entry.type === 'part') {
        const sub = entry.children
          .map((child) => `        <li${line(child.title)}><a href="${escapeXml(child.href)}">${escapeXml(child.title)}</a></li>`)
          .join('\n');
        return `      <li${line(entry.of || entry.title)}><a href="${escapeXml(entry.href)}">${escapeXml(entry.title)}</a>\n        <ol>\n${sub}\n        </ol>\n      </li>`;
      }
      return `      <li${line(entry.of || entry.title)}><a href="${escapeXml(entry.href)}">${escapeXml(entry.title)}</a></li>`;
    })
    .join('\n');

  const navBody = `<nav epub:type="toc" id="toc" role="doc-toc">
  <h1>Contents</h1>
  <ol>
${tocListHtml}
  </ol>
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden">
  <h2>Landmarks</h2>
  <ol>
    <li><a epub:type="cover" href="cover.xhtml">Cover</a></li>
    <li><a epub:type="toc" href="nav.xhtml">Table of Contents</a></li>
    <li><a epub:type="bodymatter" href="${escapeXml(firstBodyHref || 'ch001.xhtml')}">Begin Reading</a></li>
  </ol>
</nav>`;

  oebpsFiles.push({
    relPath: 'nav.xhtml',
    data: wrapXhtml({ title: 'Contents', lang, dir, bodyHtml: navBody }),
  });

  // 7. Package document (OEBPS/content.opf)
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const bookUuid = `urn:uuid:${deterministicUuid(`${ms.id}:${ms.title}`)}`;
  const metaLines = [
    `    <dc:identifier id="pub-id">${bookUuid}</dc:identifier>`,
    `    <dc:title>${escapeXml(displayTitle || 'Untitled')}</dc:title>`,
    `    <dc:language>${escapeXml(lang)}</dc:language>`,
    `    <meta property="dcterms:modified">${modified}</meta>`,
  ];
  if (displayAuthor) {
    metaLines.push(`    <dc:creator id="creator">${escapeXml(displayAuthor)}</dc:creator>`);
    metaLines.push(`    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>`);
  }
  if (publisher) {
    metaLines.push(`    <dc:publisher>${escapeXml(publisher)}</dc:publisher>`);
  }
  if (rights) {
    metaLines.push(`    <dc:rights>${escapeXml(rights)}</dc:rights>`);
  }

  const manifestXml = manifest
    .map((item) => {
      const prop = item.properties ? ` properties="${escapeXml(item.properties)}"` : '';
      return `    <item id="${escapeXml(item.id)}" href="${escapeXml(item.href)}" media-type="${escapeXml(item.mediaType)}"${prop}/>`;
    })
    .join('\n');

  const spineXml = spine
    .map((ref) => {
      const lin = ref.linear ? ` linear="${escapeXml(ref.linear)}"` : '';
      return `    <itemref idref="${escapeXml(ref.idref)}"${lin}/>`;
    })
    .join('\n');

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${escapeXml(lang)}"${dir === 'rtl' ? ' dir="rtl"' : ''}>
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metaLines.join('\n')}
  </metadata>
  <manifest>
${manifestXml}
  </manifest>
  <spine${dir === 'rtl' ? ' page-progression-direction="rtl"' : ''}>
${spineXml}
  </spine>
</package>
`;

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

  // Entry 0 MUST be uncompressed `mimetype` with zero extra fields.
  const zipEntries = [
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: containerXml },
    { name: 'OEBPS/content.opf', data: contentOpf },
    ...oebpsFiles.map((f) => ({ name: `OEBPS/${f.relPath}`, data: f.data })),
  ];

  const buffer = buildZip(zipEntries);
  const slug = fileNameFor(ms.fileTitle, ms.id);

  return {
    filename: `${slug}.epub`,
    contentType: 'application/epub+zip',
    buffer,
    wordCount: ms.words,
    chapterCount: ms.chapters.length,
    footnoteCount: totalFootnotes,
    identifier: bookUuid,
    warnings,
  };
}
