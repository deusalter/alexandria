import { wordComments } from './word-comments.mjs';
import { fileNameFor } from '../fs-atomic.mjs';
import {
  escapeXml,
  inlinesToPlainText,
  normalizeHref,
  loadManuscriptForExport,
  parseInlines,
  parseMarkdown,
  smartenText,
  surnameOf,
} from './markdown-ast.mjs';
import { cslRunsToInlines, prepareManuscriptCitations, runsInto } from './scholar-citations.mjs';
import { hasPartNumber } from './draft-import.mjs';
import { eastFace, inScripts, localeOf } from './docx-script.mjs';
import { bookWay, lineWay, setChapterWays } from './script.mjs';
import { buildZip } from './zip.mjs';
import { sizeIn } from '../manuscripts/pictures.mjs';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const PAPER_SIZES = {
  letter: { width: 12240, height: 15840 }, // 8.5 x 11 in
  a4: { width: 11906, height: 16838 },     // 210 x 297 mm
};

function resolvePreset(ms, options) {
  if (['manuscript', 'essay', 'paper'].includes(options.preset)) return options.preset;
  const kind = String(ms.kind || 'novel').toLowerCase();
  return kind === 'essay' || kind === 'essays' ? 'essay' : 'manuscript';
}

function resolveFont(preset, options) {
  if (options.font && options.font !== 'auto') return String(options.font);
  return preset === 'essay' ? 'Georgia' : 'Times New Roman';
}

function resolveSceneBreak(preset, options) {
  if (options.sceneBreak && options.sceneBreak !== 'auto') {
    if (options.sceneBreak === '***') return '* * *';
    return options.sceneBreak;
  }
  return preset === 'manuscript' ? '#' : '* * *';
}

function approximateWords(n) {
  if (n < 100) return `${n} ${n === 1 ? 'word' : 'words'}`;
  const rounded = Math.round(n / 100) * 100;
  return `about ${rounded.toLocaleString('en-US')} words`;
}

function renderRunProperties({ rStyle, bold, italic, strike, font, sz, color, caps, smallCaps, highlight, underline, vertAlign } = {}) {
  const parts = [];
  if (rStyle) parts.push(`<w:rStyle w:val="${escapeXml(rStyle)}"/>`);
  if (font) {
    const f = escapeXml(font);
    parts.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`);
  }
  if (bold) parts.push('<w:b/><w:bCs/>');
  if (italic) parts.push('<w:i/><w:iCs/>');
  if (caps) parts.push('<w:caps/>');
  if (smallCaps) parts.push('<w:smallCaps/>');
  if (strike) parts.push('<w:strike/>');
  if (color) parts.push(`<w:color w:val="${escapeXml(color)}"/>`);
  if (sz) parts.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
  if (highlight) parts.push('<w:highlight w:val="yellow"/>');
  if (underline) parts.push(`<w:u w:val="${escapeXml(underline)}"/>`);
  if (vertAlign) parts.push(`<w:vertAlign w:val="${escapeXml(vertAlign)}"/>`);
  return parts.length ? `<w:rPr>${parts.join('')}</w:rPr>` : '';
}

function renderTextRun(text, rPrOpts = {}) {
  const str = String(text ?? '');
  const rPr = renderRunProperties(rPrOpts);
  if (!str.includes('\t')) {
    return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(str)}</w:t></w:r>`;
  }
  return str
    .split('\t')
    .map((part, idx) => {
      const tab = idx > 0 ? `<w:r>${rPr}<w:tab/></w:r>` : '';
      const run = part ? `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>` : '';
      return tab + run;
    })
    .join('');
}

function renderParagraph(runsXml, pPrOpts = {}) {
  const { xml, bidi } = inScripts(runsXml, pPrOpts.way);
  const pParts = [];
  if (pPrOpts.pStyle) pParts.push(`<w:pStyle w:val="${escapeXml(pPrOpts.pStyle)}"/>`);
  if (pPrOpts.keepNext) pParts.push('<w:keepNext/>');
  if (pPrOpts.keepLines) pParts.push('<w:keepLines/>');
  if (pPrOpts.pageBreakBefore) pParts.push('<w:pageBreakBefore/>');
  if (pPrOpts.widowControl !== false) pParts.push('<w:widowControl/>');
  if (pPrOpts.numId != null) {
    pParts.push(`<w:numPr><w:ilvl w:val="${pPrOpts.ilvl || 0}"/><w:numId w:val="${pPrOpts.numId}"/></w:numPr>`);
  }
  if (pPrOpts.bottomBorder) {
    pParts.push(`<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${escapeXml(pPrOpts.bottomBorder)}"/></w:pBdr>`);
  }
  if (pPrOpts.tabs && pPrOpts.tabs.length) {
    const t = pPrOpts.tabs.map((tab) => `<w:tab w:val="${tab.val}" w:pos="${tab.pos}"/>`).join('');
    pParts.push(`<w:tabs>${t}</w:tabs>`);
  }
  if (bidi) pParts.push('<w:bidi/>');
  if (pPrOpts.spacing) {
    const attrs = [];
    if (pPrOpts.spacing.before != null) attrs.push(`w:before="${pPrOpts.spacing.before}"`);
    if (pPrOpts.spacing.after != null) attrs.push(`w:after="${pPrOpts.spacing.after}"`);
    if (pPrOpts.spacing.line != null) attrs.push(`w:line="${pPrOpts.spacing.line}" w:lineRule="${pPrOpts.spacing.lineRule || 'auto'}"`);
    if (attrs.length) pParts.push(`<w:spacing ${attrs.join(' ')}/>`);
  }
  if (pPrOpts.ind) {
    const attrs = [];
    if (pPrOpts.ind.left != null) attrs.push(`w:left="${pPrOpts.ind.left}"`);
    if (pPrOpts.ind.right != null) attrs.push(`w:right="${pPrOpts.ind.right}"`);
    if (pPrOpts.ind.firstLine != null) attrs.push(`w:firstLine="${pPrOpts.ind.firstLine}"`);
    if (pPrOpts.ind.hanging != null) attrs.push(`w:hanging="${pPrOpts.ind.hanging}"`);
    if (attrs.length) pParts.push(`<w:ind ${attrs.join(' ')}/>`);
  }
  if (pPrOpts.jc) pParts.push(`<w:jc w:val="${escapeXml(pPrOpts.jc)}"/>`);
  const pPr = pParts.length ? `<w:pPr>${pParts.join('')}</w:pPr>` : '';
  return `<w:p>${pPr}${xml}</w:p>`;
}

function renderPageBreak() {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

function createDocxContext({ preset, font, citationStyle, smartTypography, space, notesThrough = false }) {
  const pictures = new Map(); // name -> { data, ext, mime, rId, file }
  let drawn = 0;
  const footnotes = []; // { id, blocks }
  const hyperlinks = []; // { rId, href } in document.xml
  const hyperlinkByUrl = new Map();
  const footnoteHyperlinks = []; // { rId, href } in footnotes.xml
  const footnoteHyperlinkByUrl = new Map();
  const orderedLists = []; // { numId, start }
  let nextDocRelId = 10; // rId1..rId9 reserved for standard document parts
  let nextFnRelId = 1;
  let nextOrderedNumId = 2; // numId 1 is bullet list
  let chapterCitations = null;

  const addOrderedList = (start = 1, level = 0) => {
    const numId = nextOrderedNumId++;
    orderedLists.push({ numId, level, start: Math.max(1, Number(start) || 1) });
    return numId;
  };

  const addFootnote = (blocks) => {
    const id = footnotes.length + 1;
    footnotes.push({ id, blocks, chapterCitations });
    return id;
  };

  // A footnote you refer to more than once is one note with one number: Word's own cross-reference to it stands at the
  // later places. The first place is marked at the end, when it is known which are referred to again.
  let ofChapter = new Map(), before = 0;
  const again = new Set();
  const refer = (label, blocks) => {
    const known = ofChapter.get(label), mark = '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>';
    if (!known) {
      ofChapter.set(label, addFootnote(blocks));
      return `${mark}<w:footnoteReference w:id="${ofChapter.get(label)}"/></w:r>`;
    }
    again.add(known);
    return `${mark}<w:fldChar w:fldCharType="begin"/></w:r>${mark}<w:instrText xml:space="preserve"> NOTEREF _RefNote${known} \\f \\h </w:instrText></w:r>` +
      `${mark}<w:fldChar w:fldCharType="separate"/></w:r>${mark}<w:t>${known - before}</w:t></w:r>${mark}<w:fldChar w:fldCharType="end"/></w:r>`;
  };
  const markReferred = (xml) => again.size === 0 ? xml : xml.replace(
    /<w:r><w:rPr>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:footnoteReference w:id="(\d+)"\/><\/w:r>/g,
    (run, id) => again.has(Number(id)) ? `<w:bookmarkStart w:id="${id}" w:name="_RefNote${id}"/>${run}<w:bookmarkEnd w:id="${id}"/>` : run
  );

  const addHyperlink = (href, inFootnote = false) => {
    if (inFootnote) {
      if (footnoteHyperlinkByUrl.has(href)) return footnoteHyperlinkByUrl.get(href);
      const rId = `rId${nextFnRelId++}`;
      footnoteHyperlinkByUrl.set(href, rId);
      footnoteHyperlinks.push({ rId, href });
      return rId;
    }
    if (hyperlinkByUrl.has(href)) return hyperlinkByUrl.get(href);
    const rId = `rId${nextDocRelId++}`;
    hyperlinkByUrl.set(href, rId);
    hyperlinks.push({ rId, href });
    return rId;
  };

  return {
    preset,
    font,
    citationStyle,
    smartTypography,
    footnotes,
    hyperlinks,
    footnoteHyperlinks,
    orderedLists,
    setChapterCitations(map) { chapterCitations = map; ofChapter = new Map(); if (!notesThrough) before = footnotes.length; },
    getChapterCitation(index) { return chapterCitations ? chapterCitations.get(index) : null; },
    addFootnote,
    refer,
    markReferred,
    addHyperlink,
    addOrderedList,
    pictures,
    space,
    addPicture(picture) {
      if (!pictures.has(picture.name)) pictures.set(picture.name, { ...picture, rId: `rId${nextDocRelId++}`, file: `picture${pictures.size + 1}${picture.ext}` });
      return { ...pictures.get(picture.name), id: ++drawn };
    },
  };
}

/** Two note marks side by side would be read as one number: a comma stands between them. Its own style, so that a draft brought back leaves it out. */
const apart = (xml) => (/(?:<w:footnoteReference w:id="\d+"\/>|<w:fldChar w:fldCharType="end"\/>)<\/w:r>(?:<\/w:hyperlink>)?$/.test(xml) ? '<w:r><w:rPr><w:rStyle w:val="NoteComma"/></w:rPr><w:t>,</w:t></w:r>' : '');

function renderInlines(inlines, ctx, chapterFootnotes, styleState = {}, allowFootnotes = true) {
  let xml = '';
  for (const node of inlines || []) {
    if (node.type === 'text') {
      xml += ctx.comments.runs(node.text, styleState, renderTextRun);
    } else if (node.type === 'em') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, italic: !styleState.italic }, allowFootnotes);
    } else if (node.type === 'strong') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, bold: true }, allowFootnotes);
    } else if (node.type === 'strongEm') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, bold: true, italic: true }, allowFootnotes);
    } else if (node.type === 'smallCaps') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, smallCaps: true }, allowFootnotes);
    } else if (node.type === 'superscript') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, vertAlign: 'superscript' }, allowFootnotes);
    } else if (node.type === 'underline' || node.type === 'highlight') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, [node.type]: node.type === 'underline' ? 'single' : true }, allowFootnotes);
    } else if (node.type === 'strike') {
      xml += renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, strike: true }, allowFootnotes);
    } else if (node.type === 'code') {
      xml += renderTextRun(node.text, { ...styleState, rStyle: 'InlineCode' });
    } else if (node.type === 'image') {
      ctx.chapterImageAltCount = (ctx.chapterImageAltCount || 0) + 1;
      if (node.alt) xml += renderTextRun(node.alt, styleState);
    } else if (node.type === 'lineBreak') {
      xml += '<w:r><w:br/></w:r>';
    } else if (node.type === 'link') {
      const safeUrl = normalizeHref(node.href);
      if (safeUrl && !safeUrl.startsWith('#')) {
        const rId = ctx.addHyperlink(safeUrl, !allowFootnotes);
        const inner = renderInlines(node.children, ctx, chapterFootnotes, { ...styleState, rStyle: 'Hyperlink' }, allowFootnotes);
        xml += `<w:hyperlink r:id="${rId}" w:history="1">${inner}</w:hyperlink>`;
      } else {
        xml += renderInlines(node.children, ctx, chapterFootnotes, styleState, allowFootnotes);
      }
    } else if (node.type === 'footnoteRef') {
      if (allowFootnotes) {
        ctx.chapterUsedFootnotes?.add(node.label);
        for (const inner of chapterFootnotes?.get(node.label)?.folds || []) ctx.chapterUsedFootnotes?.add(inner);
        const fnBlocks = chapterFootnotes?.get(node.label) || [{ type: 'paragraph', inlines: [{ type: 'text', text: `[Note ${node.label}]` }] }];
        xml += apart(xml) + ctx.refer(node.label, fnBlocks);
      } else {
        xml += renderTextRun(`[${node.label}]`, styleState);
      }
    } else if (node.type === 'scholarCitation') {
      const cite = ctx.getChapterCitation(node.index);
      if (!cite) continue;
      if (cite.isNoteStyle && !cite.inFootnote && allowFootnotes) {
        const noteInlines = cslRunsToInlines(cite.noteRuns || cite.runs || []);
        const fnId = ctx.addFootnote([{ type: 'paragraph', inlines: noteInlines }]);
        xml = xml.replace(/ +(<\/w:t><\/w:r>)$/, '$1');
        xml += apart(xml) + `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${fnId}"/></w:r>`;
      } else {
        const inlineRuns = cslRunsToInlines(cite.runs || [], { trimTrailingPeriod: cite.trimTrailingPeriod });
        if (cite.takesSpace && runsInto(node.before || '')) xml += renderTextRun(' ', styleState);
        xml += renderInlines(inlineRuns, ctx, chapterFootnotes, styleState, false);
      }
    } else if (node.type === 'citation') {
      // Unresolved bracketed @ text (left unspliced by Scholar): render as ordinary inline Markdown.
      const fallbackNodes = parseInlines(node.raw, {
        smartTypography: ctx.smartTypography,
        disableCitations: true,
      });
      xml += renderInlines(fallbackNodes, ctx, chapterFootnotes, styleState, allowFootnotes);
    }
  }
  return xml;
}

/** A picture in the line of its own paragraph, as large as it can stand. */
function renderPicture({ picture, alt }, ctx) {
  const { rId, file, id } = ctx.addPicture(picture), { w, h } = sizeIn(picture, ctx.space.wide, ctx.space.high), cx = Math.round(w * 914400), cy = Math.round(h * 914400);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${escapeXml(alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${file}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** How wide words stand in a table cell, in twips: by the kind of each letter, so that no word is cut to fit its column. */
const cellWide = (text, em) => [...text].reduce((w, c) => w + (/[MW@%\u2E80-\u{3FFFF}]/u.test(c) ? 1 : /[A-Zmw0-9]/.test(c) ? 0.68 : /[ilIjtfr.,:;'!| ()]/.test(c) ? 0.34 : 0.52), 0) * em + 300;

/** A table: a rule above and below it and one under its head, each column as wide as its words ask, the whole no wider than the page. */
function renderTable(block, ctx, chapterFootnotes, inNote = false) {
  const all = [...(block.head ? [block.head] : []), ...block.rows], room = Math.round(ctx.space.wide * 1440);
  const texts = block.aligns.map((_, c) => all.map((r) => inlinesToPlainText(r[c].inlines)));
  const em = ctx.preset === 'manuscript' ? 240 : 200, widest = (list) => Math.max(...list.map((x) => cellWide(x, em)));
  const wants = texts.map(widest), needs = texts.map((t) => widest(t.flatMap((x) => x.split(/\s+/))));
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  // Where Georgia is not installed another face stands in, and it is wider: every word has up to a fifth more, as far as the page has it.
  const eased = (list) => { const sides = 300 * list.length, more = Math.min(1.2, Math.max(1, (room - sides) / (sum(list) - sides))); return list.map((w) => 300 + (w - 300) * more); };
  let widths = eased(wants);
  if (sum(wants) > room) {
    const least = eased(needs), spare = room - sum(least), more = wants.map((w, i) => Math.max(0, w - least[i])), all = sum(more) || 1;
    widths = spare > 0 ? least.map((n, i) => n + (more[i] / all) * spare) : needs.map((n) => (n / sum(needs)) * room);
  }
  widths = widths.map(Math.round);
  // The rules are the cells' own: not every reader of Word files keeps a border of the table to its edge.
  const rule = (side, size) => `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="auto"/>`;
  const row = (cells, r) => { const head = Boolean(block.head) && r === 0, last = r === all.length - 1; return `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${cells.map((c, i) => {
    const jc = block.aligns[i] === 'left' ? undefined : block.aligns[i] === 'right' ? 'right' : 'center';
    return `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${r === 0 || last ? `<w:tcBorders>${r === 0 ? rule('top', 6) : ''}${last ? rule('bottom', 6) : head ? rule('bottom', 4) : ''}</w:tcBorders>` : ''}${head ? '<w:vAlign w:val="bottom"/>' : ''}</w:tcPr>${renderParagraph(renderInlines(c.inlines, ctx, chapterFootnotes, {}, !inNote), { pStyle: 'TableText', way: c, jc, keepNext: head })}</w:tc>`;
  }).join('')}</w:tr>`; };
  const air = (keepNext) => renderParagraph('', { pStyle: 'TableText', keepNext, spacing: { before: 0, after: 0, line: 160, lineRule: 'exact' } });
  // Word joins two tables that touch, and wants a paragraph after the last one.
  return [air(true), `<w:tbl><w:tblPr>${block.dir === 'rtl' ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${sum(widths)}" w:type="dxa"/><w:jc w:val="center"/><w:tblCellMar><w:left w:w="110" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${all.map(row).join('')}</w:tbl>`, air(false)];
}

function renderBlocks(blocks, ctx, chapterFootnotes, { sceneBreakGlyph, isQuote = false, firstAfterHeading = false, level = 0 } = {}) {
  const out = [];
  let afterBreakOrHeading = firstAfterHeading;

  for (const [at, block] of (blocks || []).entries()) {
    if (block.type === 'heading') {
      const level = Math.max(1, Math.min(4, block.level));
      const styleName = `Heading${level}`;
      const runs = renderInlines(block.inlines, ctx, chapterFootnotes, {}, true);
      out.push(renderParagraph(runs, { pStyle: styleName, keepNext: true, keepLines: true, way: block }));
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'figure') {
      out.push(renderParagraph(renderPicture(block, ctx), { pStyle: 'Picture', keepNext: block.inlines.length > 0 }));
      if (block.inlines.length) out.push(renderParagraph(renderInlines(block.inlines, ctx, chapterFootnotes, {}, true), { pStyle: 'Caption', way: block }));
      continue;
    }

    if (block.type === 'sceneBreak') {
      if (sceneBreakGlyph === 'blank') {
        out.push(renderParagraph('', { pStyle: 'SceneBreak' }));
      } else {
        out.push(renderParagraph(renderTextRun(sceneBreakGlyph), { pStyle: 'SceneBreak' }));
      }
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'blockquote') {
      const nested = renderBlocks(block.blocks, ctx, chapterFootnotes, {
        sceneBreakGlyph,
        isQuote: Math.min(4, Number(isQuote) + 1), // how many quotations it stands in
        firstAfterHeading: false,
      });
      out.push(...nested);
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'verse') {
      const lines = block.lines || [];
      const runs = lines.map((lineInlines, idx) => {
        const lineXml = renderInlines(lineInlines, ctx, chapterFootnotes, {}, true);
        return idx < lines.length - 1 ? `${lineXml}<w:r><w:br/></w:r>` : lineXml;
      }).join('');
      out.push(renderParagraph(runs, { pStyle: isQuote ? 'QuoteVerse' : 'Verse', way: block }));
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'table') {
      out.push(...renderTable(block, ctx, chapterFootnotes));
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'codeBlock') {
      const codeLines = String(block.text || '').split('\n');
      const runs = codeLines.map((line, idx) => {
        const r = renderTextRun(line);
        return idx < codeLines.length - 1 ? `${r}<w:r><w:br/></w:r>` : r;
      }).join('');
      out.push(renderParagraph(runs, { pStyle: 'CodeBlock', way: block }));
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'list') {
      const numId = block.ordered ? ctx.addOrderedList(block.start, level) : 1, left = 720 + 360 * (level + (isQuote ? 1 : 0));
      // A number of two or three figures begins further out, so that its words stand under those of the others.
      const last = block.ordered ? String(block.start + (block.items || []).length - 1).length : 1, hanging = 360 + 120 * Math.min(4, last - 1);
      const all = block.items || [], airy = ctx.preset === 'essay' && level === 0, above = airy && blocks[at - 1]?.type !== 'list', below = airy && blocks[at + 1]?.type !== 'list';
      for (const [ii, itemBlocks] of all.entries()) {
        for (let bi = 0; bi < itemBlocks.length; bi++) {
          const itemBlock = itemBlocks[bi];
          if (itemBlock.type === 'paragraph') {
            const runs = renderInlines(itemBlock.inlines, ctx, chapterFootnotes, {}, true);
            out.push(renderParagraph(runs, {
              pStyle: isQuote ? 'QuoteList' : 'ListParagraph',
              way: itemBlock,
              ...(bi === 0 ? { numId, ilvl: level, ...(level || isQuote || last > 1 ? { ind: { left, hanging } } : {}) } : { ind: { left } }),
              ...((b, a) => (b || a ? { spacing: { ...(b ? { before: 160 } : {}), ...(a ? { after: 160 } : {}) } } : {}))(above && ii === 0 && bi === 0, below && ii === all.length - 1 && bi === itemBlocks.length - 1),
            }));
          } else {
            out.push(...renderBlocks([itemBlock], ctx, chapterFootnotes, { sceneBreakGlyph, isQuote, level: Math.min(8, level + 1) }));
          }
        }
      }
      afterBreakOrHeading = true;
      continue;
    }

    if (block.type === 'paragraph') {
      const runs = renderInlines(block.inlines, ctx, chapterFootnotes, {}, true);
      let pStyle = 'Normal';
      if (isQuote) {
        pStyle = isQuote > 1 ? `Quote${isQuote}` : 'Quote';
      } else if (ctx.preset === 'essay' && afterBreakOrHeading) {
        pStyle = 'FirstParagraph';
      }
      out.push(renderParagraph(runs, { pStyle, way: block }));
      afterBreakOrHeading = false;
    }
  }

  return out;
}

function buildStylesXml({ preset, font, book, citationStyle = '' }) {
  // A paper to hand in is set like a manuscript, double and in one size, but with its title and headings as they are written.
  // Chicago sets long quotations and the works single, with a line between; MLA and APA set everything double.
  const isPaper = preset === 'paper', isMs = preset === 'manuscript' || isPaper, single = isPaper && /^(chicago|turabian)/i.test(citationStyle), plainHeads = /^(mla|modern-language)/i.test(citationStyle);
  const bodySz = isMs ? 24 : 23; // 12pt for manuscript, 11.5pt for essay
  const bodyLine = isMs ? 480 : 348; // double-spaced vs 1.45 leading
  const bodyAfter = isMs ? 0 : 0;
  const bodyIndent = isMs ? 720 : 360; // 0.5in for manuscript, 0.25in book indent for essay
  const h1Sz = isMs ? 24 : 34;
  const h2Sz = isMs ? 24 : 28;
  const h3Sz = isMs ? 24 : 24;
  const quoteSz = isMs ? 24 : 21;
  const quoteLine = single ? 240 : isMs ? 480 : 324, quoteAir = isPaper && !single ? 0 : isMs ? 240 : 180;
  const fnSz = 20; // 10pt
  const monoFont = font === 'Courier Prime' ? 'Courier Prime' : 'Courier New';

  const fEsc = escapeXml(font);
  const mEsc = escapeXml(monoFont);
  const east = eastFace(book.lang), place = escapeXml(localeOf(book.lang));
  const lang = east ? `<w:lang w:val="en-US" w:eastAsia="${place}"/>` : book.dir === 'rtl' ? `<w:lang w:val="en-US" w:bidi="${place}"/>` : `<w:lang w:val="${place}"/>`;

  return `${XML_HEADER}<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="${fEsc}" w:hAnsi="${fEsc}"${east ? ` w:eastAsia="${east}"` : ''} w:cs="${fEsc}"/>
        <w:sz w:val="${bodySz}"/>
        <w:szCs w:val="${bodySz}"/>
        ${lang}
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:widowControl/>
        <w:spacing w:before="0" w:after="${bodyAfter}" w:line="${bodyLine}" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>

  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:widowControl/>
      <w:spacing w:before="0" w:after="${bodyAfter}" w:line="${bodyLine}" w:lineRule="auto"/>
      <w:ind w:firstLine="${bodyIndent}"/>
      <w:jc w:val="left"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="FirstParagraph">
    <w:name w:val="First Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:ind w:firstLine="0"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Subtitle"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${isMs ? 0 : 120}" w:after="${isPaper ? 0 : isMs ? 240 : 120}" w:line="${isMs ? 480 : 300}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="${isMs ? 'center' : 'left'}"/>
    </w:pPr>
    <w:rPr>
      ${isMs && !isPaper ? '<w:caps/>' : ''}
      <w:sz w:val="${isMs ? 24 : 44}"/>
      <w:szCs w:val="${isMs ? 24 : 44}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="FirstParagraph"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="0" w:after="${isPaper ? 0 : isMs ? 240 : 180}" w:line="${isMs ? 480 : 300}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="${isMs ? 'center' : 'left'}"/>
    </w:pPr>
    <w:rPr>
      <w:i/>
      <w:iCs/>
      <w:color w:val="${isMs ? '000000' : '444444'}"/>
      <w:sz w:val="${isMs ? 24 : 26}"/>
      <w:szCs w:val="${isMs ? 24 : 26}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${isPaper ? 0 : isMs ? 2400 : 480}" w:after="${isPaper ? 0 : isMs ? 480 : 200}" w:line="${isMs ? 480 : 300}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="${isMs ? 'center' : 'left'}"/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
    <w:rPr>
      ${isPaper ? (plainHeads ? '' : '<w:b/><w:bCs/>') : isMs ? '<w:caps/>' : ''}
      <w:sz w:val="${h1Sz}"/>
      <w:szCs w:val="${h1Sz}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${isPaper ? 0 : isMs ? 480 : 360}" w:after="${isPaper ? 0 : isMs ? 240 : 140}" w:line="${isMs ? 480 : 300}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="${isMs && !isPaper ? 'center' : 'left'}"/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
    <w:rPr>
      ${isPaper ? (plainHeads ? '' : '<w:b/><w:bCs/>') : isMs ? '' : '<w:i/><w:iCs/>'}
      <w:sz w:val="${h2Sz}"/>
      <w:szCs w:val="${h2Sz}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:spacing w:before="${isPaper ? 0 : isMs ? 360 : 280}" w:after="${isPaper ? 0 : isMs ? 120 : 100}" w:line="${isMs ? 480 : 300}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="left"/>
      <w:outlineLvl w:val="2"/>
    </w:pPr>
    <w:rPr>
      ${isMs ? '<w:i/><w:iCs/>' : '<w:smallCaps/>'}
      <w:sz w:val="${h3Sz}"/>
      <w:szCs w:val="${h3Sz}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Heading3"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:pPr>
      <w:outlineLvl w:val="3"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:qFormat/>
    <w:pPr>
      <w:widowControl/>
      <w:spacing w:before="${quoteAir}" w:after="${quoteAir}" w:line="${quoteLine}" w:lineRule="auto"/>
      <w:ind w:left="720" w:right="${isPaper ? 0 : isMs ? 720 : 480}" w:firstLine="0"/>
    </w:pPr>
    <w:rPr>
      <w:sz w:val="${quoteSz}"/>
      <w:szCs w:val="${quoteSz}"/>
    </w:rPr>
  </w:style>

${[2, 3, 4].map((n) => `  <w:style w:type="paragraph" w:styleId="Quote${n}">
    <w:name w:val="Quote ${n}"/>
    <w:basedOn w:val="Quote"/>
    <w:pPr>
      <w:ind w:left="${360 + 360 * n}" w:right="${(isMs ? 720 : 480) + 360 * (n - 1)}" w:firstLine="0"/>
    </w:pPr>
  </w:style>
`).join('\n')}
  <w:style w:type="paragraph" w:styleId="Verse">
    <w:name w:val="Verse"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:pPr>
      <w:keepLines/>
      <w:spacing w:before="180" w:after="180" w:line="${isMs ? 480 : 324}" w:lineRule="auto"/>
      <w:ind w:left="720" w:firstLine="0"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="QuoteVerse">
    <w:name w:val="Quote Verse"/>
    <w:basedOn w:val="Verse"/>
    <w:pPr>
      <w:ind w:left="1080" w:firstLine="0"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="SceneBreak">
    <w:name w:val="Scene Break"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:pPr>
      <w:keepLines/>
      <w:spacing w:before="240" w:after="240" w:line="${bodyLine}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="center"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Picture">
    <w:name w:val="Picture"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Caption"/>
    <w:pPr>
      <w:spacing w:before="240" w:after="120" w:line="240" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="center"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Caption">
    <w:name w:val="caption"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepLines/>
      <w:spacing w:before="0" w:after="280" w:line="276" w:lineRule="auto"/>
      <w:ind w:left="480" w:right="480" w:firstLine="0"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:rPr>
      <w:sz w:val="${isMs ? 24 : 20}"/>
      <w:szCs w:val="${isMs ? 24 : 20}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="TableText">
    <w:name w:val="Table Text"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="40" w:after="40" w:line="${isMs ? 276 : 260}" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="left"/>
    </w:pPr>
    <w:rPr>
      <w:sz w:val="${isMs ? 24 : 20}"/>
      <w:szCs w:val="${isMs ? 24 : 20}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="CodeBlock">
    <w:name w:val="Code Block"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="${isMs ? 'Normal' : 'FirstParagraph'}"/>
    <w:pPr>
      <w:spacing w:before="160" w:after="160" w:line="276" w:lineRule="auto"/>
      <w:ind w:left="540" w:firstLine="0"/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="${mEsc}" w:hAnsi="${mEsc}" w:cs="${mEsc}"/>
      <w:sz w:val="20"/>
      <w:szCs w:val="20"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="ListParagraph">
    <w:name w:val="List Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="${isMs ? 0 : 80}" w:line="${bodyLine}" w:lineRule="auto"/>
      <w:ind w:left="720" w:hanging="360"/>
    </w:pPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="QuoteList">
    <w:name w:val="Quote List"/>
    <w:basedOn w:val="ListParagraph"/>
    <w:pPr>
      <w:ind w:left="1080" w:right="${isMs ? 720 : 480}" w:hanging="360"/>
    </w:pPr>
    <w:rPr>
      <w:sz w:val="${quoteSz}"/>
      <w:szCs w:val="${quoteSz}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Bibliography">
    <w:name w:val="Bibliography"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="${single ? 240 : isPaper ? 0 : 120}" w:line="${single ? 240 : isMs ? 480 : 300}" w:lineRule="auto"/>
      <w:ind w:left="720" w:hanging="720"/>
    </w:pPr>
    <w:rPr>
      <w:sz w:val="${isMs ? 24 : 21}"/>
      <w:szCs w:val="${isMs ? 24 : 21}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Header">
    <w:name w:val="header"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="right"/>
    </w:pPr>
    <w:rPr>
      ${isMs ? '' : '<w:color w:val="555555"/>'}
      <w:sz w:val="${isMs ? 24 : 19}"/>
      <w:szCs w:val="${isMs ? 24 : 19}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Footer">
    <w:name w:val="footer"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:rPr>
      <w:color w:val="555555"/>
      <w:sz w:val="19"/>
      <w:szCs w:val="19"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="FootnoteText">
    <w:name w:val="footnote text"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:spacing w:before="0" w:after="60" w:line="264" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
    </w:pPr>
    <w:rPr>
      <w:sz w:val="${fnSz}"/>
      <w:szCs w:val="${fnSz}"/>
    </w:rPr>
  </w:style>

  <w:style w:type="character" w:styleId="SetApart">
    <w:name w:val="Set Apart"/>
    <w:rPr>
      <w:b/>
      <w:bCs/>
    </w:rPr>
  </w:style>

  <w:style w:type="character" w:styleId="NoteComma">
    <w:name w:val="Note Comma"/>
    <w:rPr>
      <w:vertAlign w:val="superscript"/>
    </w:rPr>
  </w:style>

  <w:style w:type="character" w:styleId="FootnoteReference">
    <w:name w:val="footnote reference"/>
    <w:rPr>
      <w:vertAlign w:val="superscript"/>
    </w:rPr>
  </w:style>

  <w:style w:type="character" w:styleId="Hyperlink">
    <w:name w:val="Hyperlink"/>
    <w:rPr>
      <w:color w:val="1B4B72"/>
      <w:u w:val="single"/>
    </w:rPr>
  </w:style>

  <w:style w:type="character" w:styleId="InlineCode">
    <w:name w:val="Inline Code"/>
    <w:rPr>
      <w:rFonts w:ascii="${mEsc}" w:hAnsi="${mEsc}" w:cs="${mEsc}"/>
      <w:sz w:val="${bodySz - 2}"/>
      <w:szCs w:val="${bodySz - 2}"/>
    </w:rPr>
  </w:style>
</w:styles>
`;
}

function buildNumberingXml(orderedLists = []) {
  const levels = (format, text) => Array.from({ length: 9 }, (_, l) => `    <w:lvl w:ilvl="${l}">
      <w:start w:val="1"/>
      <w:numFmt w:val="${format}"/>
      <w:lvlText w:val="${text(l)}"/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="${720 + 360 * l}" w:hanging="360"/></w:pPr>
    </w:lvl>`).join('\n');
  const nums = (orderedLists.length ? orderedLists : [{ numId: 2, start: 1, level: 0 }]).map(
    ({ numId, start, level }) =>
      `  <w:num w:numId="${numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`
  );

  return `${XML_HEADER}<w:numbering xmlns:w="${W_NS}">
  <w:abstractNum w:abstractNumId="0">
    <w:multiLevelType w:val="hybridMultilevel"/>
${levels('bullet', () => '\u2022')}
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:multiLevelType w:val="hybridMultilevel"/>
${levels('decimal', (l) => `%${l + 1}.`)}
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
${nums.join('\n')}
</w:numbering>
`;
}

function buildPageFieldRuns() {
  return (
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
    '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
    '<w:r><w:t>1</w:t></w:r>' +
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
  );
}

/** Greek capitals carry no accents. */
const capitals = (s) => s.toLocaleUpperCase(/\p{Script=Greek}/u.test(s) ? 'el' : 'en');

function buildHeaderXml({ preset, ms, citationStyle = '' }) {
  if (preset === 'paper') { // the page, and before it your surname where MLA is asked for
    const surname = /^(mla|modern-language)/i.test(citationStyle) ? surnameOf(ms.author) : '';
    return `${XML_HEADER}<w:hdr xmlns:w="${W_NS}">${renderParagraph((surname ? renderTextRun(surname + ' ') : '') + buildPageFieldRuns(), { pStyle: 'Header', jc: 'right' })}</w:hdr>\n`;
  }
  if (preset === 'manuscript') {
    const surname = surnameOf(ms.author);
    const shortUpper = capitals(ms.shortTitle);
    const prefix = surname ? `${capitals(surname)} / ${shortUpper} / ` : `${shortUpper} / `;
    const runs = renderTextRun(prefix) + buildPageFieldRuns();
    return `${XML_HEADER}<w:hdr xmlns:w="${W_NS}">${renderParagraph(runs, { pStyle: 'Header', jc: 'right', way: lineWay(ms.shortTitle) })}</w:hdr>\n`;
  }

  // Essay running head: short title (and author if present)
  const label = ms.author ? `${ms.author} \u2014 ${ms.shortTitle}` : ms.shortTitle;
  return `${XML_HEADER}<w:hdr xmlns:w="${W_NS}">${renderParagraph(renderTextRun(label, { italic: true }), { pStyle: 'Header', jc: 'right', way: lineWay(ms.shortTitle) })}</w:hdr>\n`;
}

function buildFooterXml({ preset }) {
  if (preset !== 'essay') {
    return `${XML_HEADER}<w:ftr xmlns:w="${W_NS}">${renderParagraph('', { pStyle: 'Footer' })}</w:ftr>\n`;
  }
  return `${XML_HEADER}<w:ftr xmlns:w="${W_NS}">${renderParagraph(buildPageFieldRuns(), { pStyle: 'Footer', jc: 'center' })}</w:ftr>\n`;
}

function renderFootnoteBlocks(blocks, ctx, state) {
  const paras = [];
  const takePrefix = () => {
    if (state.refEmitted) return '';
    state.refEmitted = true;
    return '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>';
  };

  for (const blk of blocks || []) {
    if (blk.type === 'paragraph' || blk.type === 'heading') {
      const runs = takePrefix() + renderInlines(blk.inlines, ctx, null, {}, false);
      paras.push(renderParagraph(runs, {
        pStyle: 'FootnoteText',
        way: blk,
        ...(state.inQuote ? { ind: { left: 360, firstLine: 0 } } : {}),
      }));
    } else if (blk.type === 'blockquote') {
      const prev = state.inQuote;
      state.inQuote = true;
      paras.push(...renderFootnoteBlocks(blk.blocks, ctx, state));
      state.inQuote = prev;
    } else if (blk.type === 'list') {
      let itemIdx = blk.start || 1;
      for (const itemBlocks of blk.items || []) {
        const bullet = blk.ordered ? `${itemIdx++}. ` : '\u2022 ';
        for (let bi = 0; bi < itemBlocks.length; bi++) {
          const itemBlk = itemBlocks[bi];
          if (itemBlk.type === 'paragraph') {
            const prefix = takePrefix() + (bi === 0 ? renderTextRun(bullet) : '');
            const runs = prefix + renderInlines(itemBlk.inlines, ctx, null, {}, false);
            paras.push(renderParagraph(runs, {
              pStyle: 'FootnoteText',
              way: itemBlk,
              ind: { left: 360 + 180 * (state.level || 0), hanging: bi === 0 ? 180 : 0 },
            }));
          } else {
            state.level = (state.level || 0) + 1;
            paras.push(...renderFootnoteBlocks([itemBlk], ctx, state));
            state.level -= 1;
          }
        }
      }
    } else if (blk.type === 'table') {
      if (!state.refEmitted) paras.push(renderParagraph(takePrefix(), { pStyle: 'FootnoteText' }));
      paras.push(...renderTable(blk, ctx, null, true));
    } else if (blk.type === 'verse') {
      const lines = blk.lines || [];
      const bodyRuns = lines.map((lineInlines, idx) => {
        const lineXml = renderInlines(lineInlines, ctx, null, {}, false);
        return idx < lines.length - 1 ? `${lineXml}<w:r><w:br/></w:r>` : lineXml;
      }).join('');
      paras.push(renderParagraph(takePrefix() + bodyRuns, {
        pStyle: 'FootnoteText',
        way: blk,
        ind: { left: 360, firstLine: 0 },
      }));
    } else if (blk.type === 'codeBlock') {
      const codeLines = String(blk.text || '').split('\n');
      const bodyRuns = codeLines.map((line, idx) => {
        const r = renderTextRun(line, { rStyle: 'InlineCode' });
        return idx < codeLines.length - 1 ? `${r}<w:r><w:br/></w:r>` : r;
      }).join('');
      paras.push(renderParagraph(takePrefix() + bodyRuns, {
        pStyle: 'FootnoteText',
        way: blk,
        ind: { left: 360, firstLine: 0 },
      }));
    }
  }
  return paras;
}

function buildFootnotesXml(ctx) {
  const items = [
    '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>',
    '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>',
  ];

  for (const fn of ctx.footnotes) {
    ctx.setChapterCitations(fn.chapterCitations || null);
    const fnBlocks = fn.blocks && fn.blocks.length ? fn.blocks : [{ type: 'paragraph', inlines: [{ type: 'text', text: '' }] }];
    const state = { refEmitted: false, inQuote: false };
    const paras = renderFootnoteBlocks(fnBlocks, ctx, state);
    if (!paras.length) {
      paras.push(renderParagraph(
        '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>',
        { pStyle: 'FootnoteText' }
      ));
    }
    items.push(`<w:footnote w:id="${fn.id}">${paras.join('')}</w:footnote>`);
  }
  ctx.setChapterCitations(null);

  return `${XML_HEADER}<w:footnotes xmlns:w="${W_NS}" xmlns:r="${R_NS}">\n${items.join('\n')}\n</w:footnotes>\n`;
}

function buildSettingsXml(restart) {
  return `${XML_HEADER}<w:settings xmlns:w="${W_NS}">
  <w:defaultTabStop w:val="720"/>
  <w:footnotePr>
    <w:numRestart w:val="${restart}"/>
    <w:footnote w:id="-1"/>
    <w:footnote w:id="0"/>
  </w:footnotePr>
  <w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
  </w:compat>
</w:settings>
`;
}

function buildFontTableXml(font) {
  const fonts = new Set([font, 'Times New Roman', 'Georgia', 'Courier New', 'Courier Prime']);
  const entries = [...fonts].map((name) => {
    const isMono = /courier/i.test(name);
    return `  <w:font w:name="${escapeXml(name)}"><w:family w:val="${isMono ? 'modern' : 'roman'}"/><w:pitch w:val="${isMono ? 'fixed' : 'variable'}"/></w:font>`;
  });
  return `${XML_HEADER}<w:fonts xmlns:w="${W_NS}">\n${entries.join('\n')}\n</w:fonts>\n`;
}

function buildCorePropsXml(ms) {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(ms.title)}</dc:title>
  <dc:creator>${escapeXml(ms.author || '')}</dc:creator>
  <dc:language>${escapeXml(localeOf(bookWay(ms).lang))}</dc:language>
  <dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>
`;
}

function buildAppPropsXml(ms) {
  return `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Alexandria</Application>
  <Words>${ms.words}</Words>
</Properties>
`;
}

function buildContentTypesXml(ctx) {
  const kinds = new Map([...ctx.pictures.values()].map((p) => [p.ext.slice(1), p.mime]));
  return `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>${[...kinds].map(([ext, mime]) => `\n  <Default Extension="${ext}" ContentType="${mime}"/>`).join('')}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
  <Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>
  ${ctx.comments.threaded ? '<Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.ms-word.commentsExtended+xml"/>' : ''}
  ${ctx.comments.any ? '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>' : ''}
  <Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>
`;
}

function buildRootRelsXml() {
  return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>
`;
}

function buildFootnotesRelsXml(ctx) {
  const rels = ctx.footnoteHyperlinks.map(
    (link) => `<Relationship Id="${link.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.href)}" TargetMode="External"/>`
  );
  return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n  ${rels.join('\n  ')}\n</Relationships>\n`;
}

function buildDocumentRelsXml(ctx) {
  const rels = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>`,
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>`,
    `<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>`,
    `<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>`,
    `<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`,
    `<Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`,
  ];
  if (ctx.comments.threaded) rels.push('<Relationship Id="rIdReplies" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>');
  if (ctx.comments.any) rels.push('<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>');
  for (const p of ctx.pictures.values()) {
    rels.push(`<Relationship Id="${p.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${p.file}"/>`);
  }
  for (const link of ctx.hyperlinks) {
    rels.push(`<Relationship Id="${link.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.href)}" TargetMode="External"/>`);
  }
  return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n  ${rels.join('\n  ')}\n</Relationships>\n`;
}

function buildManuscriptTitlePage(ms, options, paper, way) {
  const body = [];
  const rightTabPos = paper.width - 2880; // 1in left + 1in right margin
  const contactLines = String(options.authorAddress || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const wordLabel = approximateWords(ms.words);

  // First line: author (or first contact line) at left, approximate word count at right.
  const firstLeft = ms.author || contactLines.shift() || '';
  const topRuns = `${renderTextRun(firstLeft)}<w:r><w:tab/></w:r>${renderTextRun(wordLabel)}`;
  body.push(renderParagraph(topRuns, {
    pStyle: 'FirstParagraph',
    spacing: { before: 0, after: 0, line: 240 },
    tabs: [{ val: 'right', pos: rightTabPos }],
    way,
  }));

  for (const line of contactLines) {
    body.push(renderParagraph(renderTextRun(line), {
      pStyle: 'FirstParagraph',
      spacing: { before: 0, after: 0, line: 240 },
    }));
  }

  // Push title down roughly halfway down the page.
  // Set in capitals, not typed in them: a title you retype here comes back as you wrote it.
  body.push(renderParagraph(renderTextRun(ms.title, { caps: true }), {
    pStyle: 'Title',
    spacing: { before: 4320, after: 120, line: 480 },
    jc: 'center',
  }));
  if (ms.subtitle) {
    body.push(renderParagraph(renderTextRun(ms.subtitle), {
      pStyle: 'Subtitle',
      jc: 'center',
    }));
  }
  if (ms.author) {
    body.push(renderParagraph(renderTextRun('by'), {
      pStyle: 'FirstParagraph',
      spacing: { before: 120, after: 120, line: 480 },
      jc: 'center',
    }));
    body.push(renderParagraph(renderTextRun(ms.author), {
      pStyle: 'FirstParagraph',
      spacing: { before: 0, after: 240, line: 480 },
      jc: 'center',
    }));
  }

  // End title-page section (unnumbered, no header) so the manuscript body starts on a fresh page at page 1.
  body.push(
    `<w:p><w:pPr><w:sectPr><w:pgSz w:w="${paper.width}" w:h="${paper.height}"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>${way.dir === 'rtl' ? '<w:bidi/>' : ''}</w:sectPr></w:pPr></w:p>`
  );
  return body;
}

function buildEssayTitleBlock(ms, options, smartTypography) {
  const body = [];
  const titleText = smartTypography ? smartenText(ms.title) : ms.title;
  const subText = ms.subtitle ? (smartTypography ? smartenText(ms.subtitle) : ms.subtitle) : '';
  const includeTitlePage = options.includeTitlePage === true;

  const onPaper = options.preset === 'paper' && !includeTitlePage; // your name first, then the title, as it is handed in
  if (onPaper && ms.author) body.push(renderParagraph(renderTextRun(ms.author), { pStyle: 'FirstParagraph' }));
  body.push(renderParagraph(renderTextRun(titleText), {
    pStyle: 'Title',
    ...(includeTitlePage ? { spacing: { before: 3200, after: 160, line: 300 }, jc: 'center' } : {}),
  }));

  if (subText) {
    body.push(renderParagraph(renderTextRun(subText), {
      pStyle: 'Subtitle',
      ...(includeTitlePage ? { jc: 'center' } : {}),
    }));
  }

  const metaBits = [ms.author, options.date || ''].filter(Boolean).join(' \u00B7 ');
  if (onPaper) { /* nothing below the title */ } else if (metaBits) {
    body.push(renderParagraph(renderTextRun(metaBits, { color: '555555', sz: 21 }), {
      pStyle: 'FirstParagraph',
      spacing: { before: 60, after: 320, line: 280 },
      ...(includeTitlePage ? { jc: 'center' } : { bottomBorder: 'CCCCCC' }),
    }));
  } else if (!includeTitlePage) {
    body.push(renderParagraph('', {
      pStyle: 'FirstParagraph',
      spacing: { before: 0, after: 240, line: 200 },
      bottomBorder: 'CCCCCC',
    }));
  }

  if (ms.epigraph) {
    const epiText = typeof ms.epigraph === 'string' ? ms.epigraph : ms.epigraph.text;
    const epiSrc = typeof ms.epigraph === 'object' ? ms.epigraph.source || ms.epigraph.attribution : '';
    if (epiText) {
      const displayEpi = smartTypography ? smartenText(epiText) : epiText;
      body.push(renderParagraph(renderTextRun(displayEpi, { italic: true }), { pStyle: 'Quote' }));
      if (epiSrc) {
        body.push(renderParagraph(renderTextRun(`\u2014 ${smartTypography ? smartenText(epiSrc) : epiSrc}`, { sz: 20, color: '555555' }), {
          pStyle: 'FirstParagraph',
          ind: { left: 720, firstLine: 0 },
          spacing: { before: 0, after: 240, line: 260 },
        }));
      }
    }
  }

  if (includeTitlePage) body.push(renderPageBreak());
  return body;
}

export function stripDuplicateChapterHeading(blocks, chapterTitle, smartTypography = false) {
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
 * Export a manuscript to a Word (.docx) buffer.
 * Supports:
 * - Standard manuscript format (`preset: 'manuscript'`) for novels
 * - Clean essay format (`preset: 'essay'`) with styles, real footnotes, and block quotations
 * - A paper to hand in (`preset: 'paper'`): double spaced, your name, the title, the page at the top right
 */
export async function exportManuscriptDocx(archiveDir, msId, options = {}, previewChapters) {
  const ms = await loadManuscriptForExport(archiveDir, msId, options);
  const book = bookWay(options.language ? { ...ms, language: options.language } : ms);
  const preset = resolvePreset(ms, options);
  const font = resolveFont(preset, options);
  const sceneBreakGlyph = resolveSceneBreak(preset, options);
  // A Word file is written on in: it holds the characters that were typed.
  const smartTypography = options.smartTypography === true;
  const paper = PAPER_SIZES[options.paperSize] || PAPER_SIZES.letter;
  const includeBibliography = options.includeBibliography !== false;
  const includeTitlePage =
    options.includeTitlePage === 'yes' || options.includeTitlePage === true
      ? true
      : options.includeTitlePage === 'no' || options.includeTitlePage === false
        ? false
        : preset === 'manuscript' && !ms.only;
  const includeEndMark = options.includeEndMark !== undefined
    ? Boolean(options.includeEndMark)
    : preset === 'manuscript';

  const sideMargin = preset === 'essay' ? 1800 : 1440; // 1.25in essay, 1in the others

  // The parts of an essay follow each other on the page: they are one section, and its notes are numbered through.
  const runsOn = preset !== 'manuscript' && !options.pageBreakChapters, restart = runsOn ? 'continuous' : 'eachSect';
  const citePlan = await prepareManuscriptCitations(archiveDir, ms, { ...options, notesThrough: runsOn });
  const citationStyle = citePlan.styleId;
  const ctx = createDocxContext({
    notesThrough: runsOn,
    preset,
    font,
    citationStyle,
    smartTypography,
    space: { wide: (paper.width - 2 * sideMargin) / 1440, high: (paper.height - 2880) / 1440 * 0.68 },
  });
  const warnings = [...(citePlan.warnings || [])];
  ctx.comments = wordComments(warnings);

  const restartBodyPageNum = preset === 'manuscript' && includeTitlePage;
  const buildBodySectPr = ({ isFirstSection = false, continuous = false, from = '' } = {}) => `<w:sectPr>
    <w:headerReference w:type="default" r:id="rId6"/>
    <w:footerReference w:type="default" r:id="rId7"/>
    <w:footnotePr>${from}<w:numRestart w:val="${restart}"/></w:footnotePr>
    ${continuous ? '<w:type w:val="continuous"/>' : (isFirstSection && restartBodyPageNum ? '<w:type w:val="nextPage"/>' : '')}
    <w:pgSz w:w="${paper.width}" w:h="${paper.height}"/>
    <w:pgMar w:top="1440" w:right="${sideMargin}" w:bottom="1440" w:left="${sideMargin}" w:header="720" w:footer="720" w:gutter="0"/>
    ${isFirstSection ? (restartBodyPageNum ? '<w:pgNumType w:start="1"/>' : preset === 'paper' && !includeTitlePage ? '' : '<w:titlePg/>') : ''}
    ${book.dir === 'rtl' ? '<w:bidi/>' : ''}
  </w:sectPr>`;

  // The paragraph that ends a section has no height, so that a chapter that fills its last page is not followed by an empty one.
  const endSection = (how) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${how ? buildBodySectPr(how) : ''}</w:pPr></w:p>`;

  const bodyParas = [];

  if (preset === 'manuscript') {
    if (includeTitlePage) {
      bodyParas.push(...buildManuscriptTitlePage(ms, options, paper, book));
    }
  } else {
    bodyParas.push(...buildEssayTitleBlock(ms, { ...options, preset, includeTitlePage }, smartTypography));
  }

  const partTitles = new Map();
  for (const p of ms.parts || []) {
    if (p && p.n != null) partTitles.set(Number(p.n), p.title || `Part ${p.n}`);
  }
  let currentPart = null;

  ms.chapters.forEach((ch, idx) => {
    if (idx > 0 && !runsOn) {
      // End the preceding chapter's section so Word restarts footnote numbering at 1 in each chapter.
      bodyParas.push(endSection({ isFirstSection: idx === 1, continuous: idx > 1 }));
    }
    const chPlan = citePlan.chapterPlans.get(ch);
    ctx.setChapterCitations(chPlan ? chPlan.citationMap : null);
    const { blocks: rawBlocks, footnotes: chapterFootnotes } = parseMarkdown(
      chPlan ? chPlan.splicedMarkdown : ch.rawText,
      { smartTypography, pictures: ms.pictures, wordComment: ctx.comments.take }
    );
    const { blocks, headingInlines } = stripDuplicateChapterHeading(rawBlocks, ch.title, smartTypography);
    setChapterWays({ blocks, footnotes: chapterFootnotes }, book);
    const titleWay = lineWay(ch.title, book); // "Chapter 3" before it does not decide
    const chTitle = smartTypography ? smartenText(ch.title) : ch.title;
    const chLabel = chTitle || `Chapter ${ch.order || idx + 1}`;
    ctx.chapterUsedFootnotes = new Set();
    ctx.chapterImageAltCount = 0;

    const opensPart = ch.part != null && partTitles.has(Number(ch.part)) && ch.part !== currentPart;
    if (opensPart) {
      currentPart = ch.part;
      const rawPartTitle = partTitles.get(Number(ch.part));
      const partLabel = hasPartNumber(rawPartTitle)
        ? rawPartTitle
        : `Part ${ch.part}: ${rawPartTitle}`;
      bodyParas.push(renderParagraph(renderTextRun(smartTypography ? smartenText(partLabel) : partLabel), {
        pStyle: 'Heading1',
        way: lineWay(rawPartTitle, book),
        pageBreakBefore: idx > 0 || preset === 'manuscript',
      }));
    }

    // The preview can follow this chapter without writing a local filename into Word.
    previewChapters?.set(bodyParas.length, ch.file);
    const showChapterHeading = preset === 'manuscript' || ms.chapters.length > 1 || (ch.title && ch.title.toLowerCase() !== ms.title.toLowerCase());
    if (showChapterHeading) {
      if (preset === 'manuscript') {
        const headingRuns = headingInlines
          ? (/^chapter\b/i.test(chTitle)
            ? renderInlines(headingInlines, ctx, chapterFootnotes, {}, true)
            : renderTextRun(`Chapter ${ch.order} \u2014 `) + renderInlines(headingInlines, ctx, chapterFootnotes, {}, true))
          : renderTextRun(!chTitle ? `Chapter ${ch.order}` : /^chapter\b/i.test(chTitle) ? chTitle : `Chapter ${ch.order} \u2014 ${chTitle}`);
        bodyParas.push(renderParagraph(headingRuns, {
          pStyle: 'Heading1',
          way: titleWay,
          pageBreakBefore: idx > 0 || opensPart, // the first part has a page of its own, like the others
        }));
      } else if (chTitle) {
        const headingRuns = headingInlines
          ? renderInlines(headingInlines, ctx, chapterFootnotes, {}, true)
          : renderTextRun(chTitle);
        bodyParas.push(renderParagraph(headingRuns, {
          pStyle: 'Heading1',
          way: titleWay,
          pageBreakBefore: idx > 0 && Boolean(options.pageBreakChapters),
        }));
      }
    } else if (headingInlines) {
      // Carry any footnote/citation attached to a stripped duplicate heading into the first heading even when title matches book title
      const headingFns = headingInlines.filter((n) => n.type === 'footnoteRef' || n.type === 'citation' || n.type === 'scholarCitation');
      if (headingFns.length) {
        bodyParas.push(renderParagraph(renderInlines(headingInlines, ctx, chapterFootnotes, {}, true), { pStyle: 'Heading1' }));
      }
    }

    bodyParas.push(...renderBlocks(blocks, ctx, chapterFootnotes, {
      sceneBreakGlyph,
      firstAfterHeading: true,
    }));

    if (chapterFootnotes && chapterFootnotes.size > 0) {
      for (const label of chapterFootnotes.keys()) {
        if (!ctx.chapterUsedFootnotes.has(label)) {
          warnings.push(
            `Chapter ${ch.order || idx + 1} (${chLabel}): footnote [^${label}] is defined but never referenced, so it was omitted.`
          );
        }
      }
    }
    if (ctx.chapterImageAltCount > 0) {
      warnings.push(
        `Chapter ${ch.order || idx + 1} (${chLabel}): ${ctx.chapterImageAltCount} image${ctx.chapterImageAltCount === 1 ? ' was' : 's were'} exported as alt text rather than embedded.`
      );
    }
  });

  ctx.setChapterCitations(null);

  if (ms.chapters.length === 0) {
    bodyParas.push(renderParagraph('', { pStyle: 'FirstParagraph' }));
  }

  // LibreOffice numbers the notes of all chapters at a section that begins its notes at another number than the one before
  // it, and else calls every note after the first chapter 0. Two sections without notes, after the last one, make it count.
  const counted = !runsOn && ms.chapters.length > 1 && ctx.footnotes.length > 0;
  if (counted) bodyParas.push(endSection({ continuous: true }), endSection({ continuous: true, from: '<w:numStart w:val="2"/>' }));

  if (includeEndMark) {
    bodyParas.push(renderParagraph(renderTextRun('THE END'), {
      pStyle: 'SceneBreak',
      spacing: { before: 480, after: 0, line: 480 },
    }));
  }

  if (includeBibliography && citePlan.works.length > 0) {
    const bibHeading = citePlan.bibliographyHeading;
    bodyParas.push(renderParagraph(renderTextRun(bibHeading), {
      pStyle: 'Heading1',
      pageBreakBefore: true,
    }));
    for (const work of citePlan.works) {
      const bibInlines = cslRunsToInlines(work.runs || [{ text: work.text || '' }]);
      const runs = renderInlines(bibInlines, ctx, null, {}, false);
      bodyParas.push(renderParagraph(runs, { pStyle: 'Bibliography' }));
    }
  }

  if (counted && !includeEndMark && !(includeBibliography && citePlan.works.length)) bodyParas.push(endSection());

  const sectPr = buildBodySectPr({
    isFirstSection: runsOn || ms.chapters.length <= 1,
    continuous: !runsOn && ms.chapters.length > 1,
    from: counted ? '<w:numStart w:val="1"/>' : '',
  });

  ctx.comments.finish(bodyParas);
  const documentXml = `${XML_HEADER}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"${ctx.pictures.size ? ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"' : ''}>\n<w:body>\n${ctx.markReferred(bodyParas.join('\n'))}\n${sectPr}\n</w:body>\n</w:document>\n`;

  const footnotesXml = buildFootnotesXml(ctx);
  const entries = [
    { name: '[Content_Types].xml', data: buildContentTypesXml(ctx) },
    { name: '_rels/.rels', data: buildRootRelsXml() },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/_rels/document.xml.rels', data: buildDocumentRelsXml(ctx) },
    { name: 'word/styles.xml', data: buildStylesXml({ preset, font, book, citationStyle }) },
    { name: 'word/numbering.xml', data: buildNumberingXml(ctx.orderedLists) },
    { name: 'word/settings.xml', data: buildSettingsXml(restart) },
    { name: 'word/fontTable.xml', data: buildFontTableXml(font) },
    { name: 'word/footnotes.xml', data: footnotesXml },
    ...(ctx.comments.threaded ? [{ name: 'word/commentsExtended.xml', data: XML_HEADER + '<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">' + ctx.comments.extended() + '</w15:commentsEx>' }] : []),
    ...(ctx.comments.any ? [{ name: 'word/comments.xml', data: XML_HEADER + '<w:comments xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w="' + W_NS + '">' + ctx.comments.xml() + '</w:comments>' }] : []),
    ...(ctx.footnoteHyperlinks.length ? [{ name: 'word/_rels/footnotes.xml.rels', data: buildFootnotesRelsXml(ctx) }] : []),
    ...[...ctx.pictures.values()].map((p) => ({ name: `word/media/${p.file}`, data: p.data })),
    { name: 'word/header1.xml', data: buildHeaderXml({ preset, ms, citationStyle }) },
    { name: 'word/footer1.xml', data: buildFooterXml({ preset }) },
    { name: 'docProps/core.xml', data: buildCorePropsXml(ms) },
    { name: 'docProps/app.xml', data: buildAppPropsXml(ms) },
  ];

  const buffer = buildZip(entries);
  const slug = fileNameFor(ms.fileTitle, ms.id);

  return {
    filename: `${slug}.docx`,
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    preset,
    font,
    buffer,
    wordCount: ms.words,
    chapterCount: ms.chapters.length,
    footnoteCount: ctx.footnotes.length,
    warnings,
  };
}
