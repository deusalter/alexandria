import { getWorkById } from '../archive.mjs';
import { chapterNameAt } from '../book-headings.mjs';
import { displayBook, displayChapter } from '../book-title.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, readJsonIfExists, fileNameFor, slugify, todayIso } from '../fs-atomic.mjs';
import {
  escapeXml,
  inlinesToPlainText,
  isFenceLine,
  isFootnoteLazyContinuation,
  loadManuscriptForExport,
  parseAuthorField,
  stripHtmlComments,
} from './markdown-ast.mjs';
import {
  cslRunsToInlines,
  loadScholarSourcesMap,
  normalizeCitationStyleId,
  prepareManuscriptCitations,
  issuedFrom,
} from './scholar-citations.mjs';
import { createCslProcessor } from '../scholar/csl-engine.mjs';
import { getStyleXml } from '../scholar/styles.mjs';
import { isPartHeading } from './draft-import.mjs';
import { buildZip } from './zip.mjs';

function yamlScalar(value) {
  const s = String(value ?? '');
  if (
    s === '' ||
    /^\s|\s$/.test(s) ||
    /[:#\r\n"'{}[\],&*!?|>%@`\\]/.test(s) ||
    /^[-?]\s/.test(s) ||
    /^(true|false|yes|no|on|off|null|~|[+-]?\d+(\.\d+)?)$/i.test(s)
  ) {
    return JSON.stringify(s);
  }
  return s;
}

function inlinesToMarkdown(inlines) {
  let out = '';
  for (const node of inlines || []) {
    if (node.type === 'text') out += node.text;
    else if (node.type === 'em') out += `*${inlinesToMarkdown(node.children)}*`;
    else if (node.type === 'strong') out += `**${inlinesToMarkdown(node.children)}**`;
    else if (node.type === 'strongEm') out += `***${inlinesToMarkdown(node.children)}***`;
    else if (node.type === 'smallCaps') out += inlinesToMarkdown(node.children);
    else if (node.type === 'superscript') out += `^${inlinesToMarkdown(node.children)}^`;
    else if (node.type === 'code') out += `\`${node.text}\``;
    else if (node.type === 'strike') out += `~~${inlinesToMarkdown(node.children)}~~`;
    else if (node.type === 'link') out += `[${inlinesToMarkdown(node.children)}](${node.href})`;
    else if (node.type === 'lineBreak') out += '  \n';
    else if (node.type === 'footnoteRef') out += `[^${node.label}]`;
    else if (node.type === 'citation') out += node.raw || '';
  }
  return out;
}

function buildFrontMatter(ms) {
  const lines = ['---'];
  lines.push(`title: ${yamlScalar(ms.title)}`);
  if (ms.subtitle) lines.push(`subtitle: ${yamlScalar(ms.subtitle)}`);
  if (ms.author) lines.push(`author: ${yamlScalar(ms.author)}`);
  lines.push(`kind: ${yamlScalar(ms.kind)}`);
  lines.push(`date: ${todayIso()}`);
  lines.push(`words: ${ms.words}`);
  lines.push('---');
  return lines.join('\n');
}

function stripLeadingDuplicateTitle(rawText, chapterTitle) {
  const trimmed = String(rawText || '').replace(/\r\n?/g, '\n');
  const firstLine = trimmed.split('\n')[0] || '';
  const m = /^#\s+(.+?)\s*#*\s*$/.exec(firstLine);
  if (m && m[1].trim().toLowerCase() === String(chapterTitle || '').trim().toLowerCase()) {
    return trimmed.slice(firstLine.length).replace(/^\n+/, '');
  }
  return trimmed;
}

/**
 * Apply a string transform to non-code, non-escaped portions of a single Markdown line.
 */
function transformOutsideCodeSpans(line, transform) {
  let out = '';
  let plain = '';
  let i = 0;

  const flushPlain = () => {
    if (!plain) return;
    out += transform(plain);
    plain = '';
  };

  while (i < line.length) {
    if (line[i] === '\\' && i + 1 < line.length) {
      flushPlain();
      out += line[i] + line[i + 1];
      i += 2;
      continue;
    }
    if (line[i] === '`') {
      let tickCount = 1;
      while (line[i + tickCount] === '`') tickCount++;
      const delim = '`'.repeat(tickCount);
      const close = line.indexOf(delim, i + tickCount);
      if (close !== -1) {
        flushPlain();
        out += line.slice(i, close + tickCount);
        i = close + tickCount;
        continue;
      }
    }
    plain += line[i];
    i++;
  }
  flushPlain();
  return out;
}

function collectDefinedFootnoteLabels(lines) {
  const defined = new Set();
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of lines) {
    const fence = isFenceLine(line, { allowQuoted: true });
    if (fence) {
      if (!inFence) { inFence = true; fenceChar = fence[1][0]; fenceLen = fence[1].length; }
      else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2]) { inFence = false; fenceChar = ''; fenceLen = 0; }
      continue;
    }
    if (!inFence) {
      const def = /^\[\^([^\s\]]+)\]:/.exec(line);
      if (def) defined.add(def[1]);
    }
  }
  return defined;
}

function stripFootnotesFromMarkdown(raw) {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
  const definedLabels = collectDefinedFootnoteLabels(lines);
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let blankRunOutsideFence = 0;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = isFenceLine(line, { allowQuoted: true });
    if (fence) {
      if (!inFence) { inFence = true; fenceChar = fence[1][0]; fenceLen = fence[1].length; }
      else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2]) { inFence = false; fenceChar = ''; fenceLen = 0; }
      blankRunOutsideFence = 0;
      out.push(line);
      i++;
      continue;
    }
    if (!inFence && /^\[\^([^\s\]]+)\]:\s*/.test(line)) {
      i++;
      let sawBlank = false;
      while (i < lines.length) {
        const next = lines[i];
        if (/^(?: {2,4}|\t)/.test(next)) {
          sawBlank = false;
          i++;
        } else if (next.trim() === '') {
          let peek = i + 1;
          while (peek < lines.length && lines[peek].trim() === '') peek++;
          if (peek < lines.length && /^(?: {2,4}|\t)/.test(lines[peek])) {
            sawBlank = true;
            i++;
          } else {
            break;
          }
        } else if (!sawBlank && isFootnoteLazyContinuation(next)) {
          i++;
        } else {
          break;
        }
      }
      continue;
    }
    if (inFence) {
      out.push(line);
    } else {
      const cleaned = transformOutsideCodeSpans(line, (chunk) =>
        chunk.replace(/\[\^([^\s\]]+)\]/g, (full, lbl) => (definedLabels.has(lbl) ? '' : full))
      );
      if (cleaned.trim() === '') {
        blankRunOutsideFence++;
        if (blankRunOutsideFence <= 1) out.push(cleaned);
      } else {
        blankRunOutsideFence = 0;
        out.push(cleaned);
      }
    }
    i++;
  }
  return out.join('\n').trimEnd();
}

/**
 * Scope chapter footnote labels so two chapters defining `[^1]` do not collide in a single combined file.
 * Only touches labels that are actually defined as footnotes, skipping fenced (including quoted) and inline code.
 */
function scopeChapterFootnotes(raw, chapterNum, usedLabels) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const definedLabels = collectDefinedFootnoteLabels(lines);

  const renameMap = new Map();
  for (const label of definedLabels) {
    if (usedLabels.has(label)) {
      let candidate = `ch${chapterNum}-${label}`;
      let suffix = 2;
      while (usedLabels.has(candidate) || definedLabels.has(candidate)) {
        candidate = `ch${chapterNum}-${label}-${suffix++}`;
      }
      renameMap.set(label, candidate);
      usedLabels.add(candidate);
    } else {
      usedLabels.add(label);
    }
  }
  if (renameMap.size === 0) return text;

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  return lines
    .map((line) => {
      const fence = isFenceLine(line, { allowQuoted: true });
      if (fence) {
        if (!inFence) { inFence = true; fenceChar = fence[1][0]; fenceLen = fence[1].length; }
        else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2]) { inFence = false; fenceChar = ''; fenceLen = 0; }
        return line;
      }
      if (inFence) return line;
      return transformOutsideCodeSpans(line, (chunk) =>
        chunk.replace(/\[\^([^\s\]]+)\]/g, (full, lbl) => {
          const next = renameMap.get(lbl);
          return next ? `[^${next}]` : full;
        })
      );
    })
    .join('\n');
}

/** Headings inside a chapter, moved below the chapter's own, each as far as the others. */
function headingsBelow(body, level) {
  const lines = body.split('\n'), at = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; continue; }
    if (mark) { fence = mark; continue; }
    const m = /^(#{1,6})(?=\s+\S)/.exec(lines[i]);
    if (m) at.push([i, m[1].length]);
  }
  const down = at.length ? level + 1 - Math.min(...at.map(([, n]) => n)) : 0;
  if (down > 0) for (const [i, n] of at) lines[i] = '#'.repeat(Math.min(6, n + down)) + lines[i].slice(n);
  return lines.join('\n');
}

/**
 * Export a manuscript as Markdown (either a single combined `.md` file or a ZIP of chapter `.md` files).
 * The person's chapter prose is preserved verbatim, but for the level of its headings in a single file.
 */
export async function exportManuscriptMarkdown(archiveDir, msId, options = {}, preview) {
  const ms = await loadManuscriptForExport(archiveDir, msId, options);
  const layout = options.layout === 'chapters' ? 'chapters' : 'single';
  const includeFrontMatter = options.frontMatter !== false;
  const includeChapterHeadings = options.chapterHeadings !== false;
  const includeFootnotes = options.includeFootnotes !== false;
  const includeBibliography = options.includeBibliography !== false;
  const keepScholar = options.preserveQuoteMarkers === true;
  const slug = fileNameFor(ms.fileTitle, ms.id);

  const citePlan = includeBibliography
    ? await prepareManuscriptCitations(archiveDir, ms, options)
    : null;
  const works = citePlan ? citePlan.works : [];
  const bibHeading = citePlan ? citePlan.bibliographyHeading : 'Bibliography';

  const partTitles = new Map();
  for (const p of ms.parts || []) {
    if (p && p.n != null) partTitles.set(Number(p.n), p.title || `Part ${p.n}`);
  }

  if (layout === 'chapters') {
    const files = {};
    const zipEntries = [];

    const readmeLines = [];
    if (includeFrontMatter) {
      readmeLines.push(buildFrontMatter(ms), '');
    }
    readmeLines.push(`# ${ms.title}`);
    if (ms.subtitle) readmeLines.push('', `*${ms.subtitle}*`);
    if (ms.author) readmeLines.push('', `By ${ms.author}`);
    readmeLines.push('', '## Contents', '');
    for (const ch of ms.chapters) {
      readmeLines.push(`${ch.order}. [${ch.title || `Chapter ${ch.order}`}](${ch.file})`);
    }
    const readmeContent = readmeLines.join('\n') + '\n';
    files['README.md'] = readmeContent;
    zipEntries.push({ name: `${slug}/README.md`, data: readmeContent });

    for (const ch of ms.chapters) {
      let body = stripHtmlComments(ch.rawText || '', { keepScholar }).replace(/\r\n?/g, '\n');
      if (!includeFootnotes) body = stripFootnotesFromMarkdown(body);
      const chHeading = ch.title || `Chapter ${ch.order}`;
      let chDoc = '';
      if (includeFrontMatter) {
        chDoc += [
          '---',
          `title: ${yamlScalar(chHeading)}`,
          `chapter: ${ch.order}`,
          ...(ch.part != null ? [`part: ${ch.part}`] : []),
          `words: ${ch.words}`,
          '---',
          '',
        ].join('\n');
      }
      if (includeChapterHeadings && ch.title && !/^#\s+/.test(body.trimStart())) {
        chDoc += `# ${ch.title}\n\n`;
      }
      chDoc += body.endsWith('\n') || !body ? body : `${body}\n`;
      files[ch.file] = chDoc;
      zipEntries.push({ name: `${slug}/${ch.file}`, data: chDoc });
    }

    if (works.length > 0) {
      const bibLines = [`# ${bibHeading}`, ''];
      for (const work of works) {
        bibLines.push(`- ${inlinesToMarkdown(cslRunsToInlines(work.runs || [{ text: work.text || '' }]))}`);
      }
      const bibDoc = bibLines.join('\n') + '\n';
      files['bibliography.md'] = bibDoc;
      zipEntries.push({ name: `${slug}/bibliography.md`, data: bibDoc });
    }

    for (const [src, picture] of ms.pictures) zipEntries.push({ name: `${slug}/${src}`, data: picture.data });

    const buffer = buildZip(zipEntries);
    return {
      filename: `${slug}-markdown.zip`,
      contentType: 'application/zip',
      layout: 'chapters',
      buffer,
      files,
      wordCount: ms.words,
      chapterCount: ms.chapters.length,
      warnings: citePlan ? [...(citePlan.warnings || [])] : [],
    };
  }

  // Single combined Markdown document
  const sections = [];
  if (includeFrontMatter) {
    sections.push(buildFrontMatter(ms));
  }

  const titleLines = [`# ${ms.title}`];
  if (ms.subtitle) titleLines.push('', `*${ms.subtitle}*`);
  if (ms.author) titleLines.push('', `By ${ms.author}`);
  if (ms.epigraph) {
    const epiText = typeof ms.epigraph === 'string' ? ms.epigraph : ms.epigraph.text;
    const epiSource = typeof ms.epigraph === 'object' ? ms.epigraph.source || ms.epigraph.attribution : '';
    if (epiText) {
      titleLines.push('', `> ${epiText}`);
      if (epiSource) titleLines.push(`> — ${epiSource}`);
    }
  }
  sections.push(titleLines.join('\n'));

  let lastPart = null;
  const usedFootnoteLabels = new Set();
  for (const ch of ms.chapters) {
    if (ch.part != null && partTitles.has(Number(ch.part)) && ch.part !== lastPart) {
      lastPart = ch.part;
      const rawPartTitle = partTitles.get(Number(ch.part));
      const partLabel = isPartHeading(rawPartTitle, { asHeading: true })
        ? rawPartTitle
        : `Part ${ch.part}: ${rawPartTitle}`;
      sections.push(`## ${partLabel}`);
    }
    const stripped = stripHtmlComments(ch.rawText || '', { keepScholar });
    let cleanBody = includeChapterHeadings && ch.title
      ? stripLeadingDuplicateTitle(stripped, ch.title).trimEnd()
      : stripped.trimEnd();
    if (!includeFootnotes) {
      cleanBody = stripFootnotesFromMarkdown(cleanBody);
    } else if (ms.chapters.length > 1) {
      cleanBody = scopeChapterFootnotes(cleanBody, ch.order, usedFootnoteLabels);
    }
    if (includeChapterHeadings && (ch.title || ms.chapters.length > 1)) {
      const headingLevel = partTitles.size > 0 ? '###' : '##';
      const headingLabel = ch.title || `Chapter ${ch.order}`;
      preview?.chapters.set(sections.length, { file: ch.file, title: headingLabel });
      cleanBody = headingsBelow(cleanBody, headingLevel.length);
      sections.push(cleanBody ? `${headingLevel} ${headingLabel}\n\n${cleanBody}` : `${headingLevel} ${headingLabel}`);
    } else if (cleanBody) {
      sections.push(cleanBody);
    }
  }

  if (works.length > 0) {
    const bibLines = [`## ${bibHeading}`, ''];
    for (const work of works) {
      bibLines.push(`- ${inlinesToMarkdown(cslRunsToInlines(work.runs || [{ text: work.text || '' }]))}`);
    }
    sections.push(bibLines.join('\n'));
  }

  if (preview) preview.sections = sections;
  const content = sections.join('\n\n') + '\n';
  // With pictures it is a folder: the text, and beside it the files it names.
  const zipped = ms.pictures.size > 0;
  return {
    filename: zipped ? `${slug}-markdown.zip` : `${slug}.md`,
    contentType: zipped ? 'application/zip' : 'text/markdown; charset=utf-8',
    layout: 'single',
    content,
    buffer: zipped
      ? buildZip([{ name: `${slug}/${slug}.md`, data: content }, ...[...ms.pictures].map(([src, p]) => ({ name: `${slug}/${src}`, data: p.data }))])
      : Buffer.from(content, 'utf8'),
    wordCount: ms.words,
    chapterCount: ms.chapters.length,
    warnings: citePlan ? [...(citePlan.warnings || [])] : [],
  };
}

function cslRunsToHtml(runs) {
  let out = '';
  for (const run of runs || []) {
    const raw = String(run?.text ?? '');
    if (!raw) continue;
    let frag = escapeXml(raw);
    if (run.italic && run.bold) frag = `<strong><em>${frag}</em></strong>`;
    else if (run.italic) frag = `<em>${frag}</em>`;
    else if (run.bold) frag = `<strong>${frag}</strong>`;
    if (run.smallCaps) frag = `<span style="font-variant-caps:small-caps">${frag}</span>`;
    if (run.superscript) frag = `<sup>${frag}</sup>`;
    out += frag;
  }
  return out;
}

function formatCslNamesPlain(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map((n) => (n.literal ? n.literal : [n.given, n.family].filter(Boolean).join(' ')))
    .filter(Boolean)
    .join(', ');
}

function buildSynthesizedCslRecord(source, citeKey) {
  const rec = {
    id: citeKey,
    type: 'book',
  };
  if (source.title) rec.title = source.title;
  if (String(source.author || '').trim()) {
    const authors = parseAuthorField(source.author);
    if (authors.length) rec.author = authors;
  }
  if (String(source.translator || '').trim()) {
    const translators = parseAuthorField(source.translator);
    if (translators.length) rec.translator = translators;
  }
  const issued = issuedFrom(source.year, source.yearLabel);
  if (issued) rec.issued = issued;
  if (source.publisher) rec.publisher = source.publisher;
  return rec;
}

/**
 * Resolve work/text/block/source metadata from an archive for passage citation formatting.
 */
async function resolvePassageSource(archiveDir, params) {
  const source = {
    sourceId: params.sourceId || null,
    workId: params.workId || null,
    textId: params.textId || null,
    blockId: params.blockId || null,
    title: params.title || '',
    author: params.author || '',
    translator: params.translator || '',
    publisher: params.publisher || '',
    year: params.year ?? null,
    yearLabel: params.yearLabel || '',
    chapter: params.chapter || '',
    chapterLabel: params.chapterLabel || '',
    locator: params.locator || '',
    quote: typeof params.quote === 'string' ? params.quote : '',
    cslRecord: null,
  };

  if (!archiveDir) return source;

  const sourcesMap = await loadScholarSourcesMap(archiveDir);

  if (source.sourceId && sourcesMap.has(source.sourceId)) {
    const rec = sourcesMap.get(source.sourceId);
    source.cslRecord = rec;
    if (!source.workId && rec['x-alexandria']?.workId) {
      source.workId = rec['x-alexandria'].workId;
    }
    if (!source.title && rec.title) source.title = String(rec.title);
    if (!source.author && rec.author) source.author = formatCslNamesPlain(rec.author);
    if (!source.translator && rec.translator) source.translator = formatCslNamesPlain(rec.translator);
    if (source.year == null && rec.issued?.['date-parts']?.[0]?.[0] != null) {
      source.year = rec.issued['date-parts'][0][0];
    }
  }

  // Derive textId from blockId (e.g. `t-moby-dick-42:1` -> `t-moby-dick-42`) before looking up workId.
  if (!source.textId && source.blockId && source.blockId.includes(':')) {
    source.textId = source.blockId.split(':')[0];
  }

  // Resolve workId from books/<workId>/meta.json
  let workId = source.workId;
  if (!workId && source.textId) {
    const booksDir = safeResolve(archiveDir, 'books');
    try {
      const entries = await fs.readdir(booksDir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const textDir = safeResolve(booksDir, e.name, 'text');
        const files = await fs.readdir(textDir).catch(() => []);
        for (const f of files) {
          if (!f.endsWith('.json')) continue;
          const ch = await readJsonIfExists(safeResolve(textDir, f), null);
          if (ch && ch.id === source.textId) {
            workId = e.name;
            break;
          }
        }
        if (workId) break;
      }
    } catch {
      // ignore if no books directory
    }
  }

  if (workId && /^[a-z0-9][a-z0-9._-]*$/i.test(workId) && !workId.includes('..')) {
    source.workId = workId;
    if (!source.cslRecord) {
      for (const rec of sourcesMap.values()) {
        if (rec['x-alexandria']?.workId === workId) {
          source.cslRecord = rec;
          source.sourceId = rec.id;
          break;
        }
      }
    }

    const bookDir = safeResolve(archiveDir, 'books', workId);
    const raw = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
    const meta = displayBook(raw);
    if (meta) {
      if (!source.title) source.title = meta.title || '';
      if (!source.author) source.author = meta.author || '';
      if (!source.translator) source.translator = meta.translator || '';
      if (!source.publisher) source.publisher = meta.publisher || '';
      if (source.year == null && meta.year != null) source.year = meta.year;
      if (!source.yearLabel && meta.yearLabel) source.yearLabel = meta.yearLabel;
    }

    if (source.textId || source.blockId) {
      const targetTextId = source.textId || (source.blockId && source.blockId.includes(':') ? source.blockId.split(':')[0] : null);
      if (targetTextId) {
        const indexedWork = await getWorkById(archiveDir, workId).catch(() => null);
        const textDir = safeResolve(bookDir, 'text');
        const files = await fs.readdir(textDir).catch(() => []);
        for (const f of files) {
          if (!f.endsWith('.json')) continue;
          const saved = await readJsonIfExists(safeResolve(textDir, f), null);
          if (saved && saved.id === targetTextId) {
            const ch = displayChapter(saved, raw);
            source.textId = ch.id;
            const blockIdx = source.blockId && Array.isArray(ch.blocks)
              ? ch.blocks.findIndex((b) => b && (b.id === source.blockId || String(b.n) === String(source.blockId)))
              : -1;
            const block = blockIdx >= 0 ? ch.blocks[blockIdx] : null;
            const resolvedChap = indexedWork?.foundHeadings?.length
              ? chapterNameAt(indexedWork, { textId: ch.id, block: block?.id || source.blockId, blockIndex: blockIdx >= 0 ? blockIdx : undefined }, ch)
              : '';
            if (resolvedChap) {
              if (!source.chapter) source.chapter = resolvedChap;
              source.chapterLabel = '';
            } else {
              if (!source.chapterLabel && ch.label) source.chapterLabel = String(ch.label).trim();
              if (!source.chapter) source.chapter = ch.title || ch.label || '';
            }
            if (block) {
              if (!source.quote) {
                if (typeof block.text === 'string') {
                  source.quote = block.text;
                } else if (Array.isArray(block.lines)) {
                  source.quote = block.lines
                    .map((l) => (typeof l === 'string' ? l : String(l?.text || '')))
                    .join('\n');
                }
              }
              if (!source.locator) {
                const startOffset = typeof params.start === 'number' && Number.isFinite(params.start) ? params.start : 0;
                const pb = Array.isArray(block.pageBreaks)
                  ? block.pageBreaks.findLast((x) => x && x.offset <= startOffset)
                  : null;
                const printedPage = pb?.pageLabel || (pb?.page ? String(pb.page) : '') || block.pageLabel || (block.page ? String(block.page) : '');
                if (printedPage) {
                  source.locator = `p. ${printedPage}`;
                } else if (block.n != null) {
                  source.locator = `\u00B6${block.n}`;
                }
              }
            }
            break;
          }
        }
      }
    }
  }

  return source;
}

function parsePassageLocator(rawLocator) {
  const s = String(rawLocator || '').trim();
  if (!s) return null;
  const patterns = [
    [/^(?:¶|paras?\.?|paragraphs?)\s*(.+)$/i, 'paragraph'],
    [/^(?:pp?\.?|pages?)\s*(.+)$/i, 'page'],
    [/^(?:ch(?:ap)?s?\.?|chapters?)\s*(.+)$/i, 'chapter'],
    [/^(?:§|secs?\.?|sections?)\s*(.+)$/i, 'section'],
    [/^(?:vols?\.?|volumes?)\s*(.+)$/i, 'volume'],
    [/^(?:ll?\.?|lines?)\s*(.+)$/i, 'line'],
    [/^(?:nn?\.?|notes?)\s*(.+)$/i, 'note'],
  ];
  for (const [re, label] of patterns) {
    const m = re.exec(s);
    if (m && m[1].trim()) return { label, value: m[1].trim() };
  }
  return { label: 'page', value: s };
}

// A chapter's number, or two of them: "Chapter 2-3" and "Chapter II–IV" name both.
// The second of two roman numbers must be one, below a hundred: "Chapter I-Civil" is a chapter and its name.
const TO = '(?=[ivxlc])(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})(?![a-z])';
const NUMBER = `(?:\\d+(?:[-\\u2013]\\d+)?|[ivxlcdm]+(?:[-\\u2013]${TO})?)`;
const NUMBERED = new RegExp(`^chapter\\s+(${NUMBER})\\b`, 'i');
const BARE = new RegExp(`^chapter\\s+(${NUMBER})\\s*$`, 'i');
const TITLED = new RegExp(`^chapter\\s+(${NUMBER})\\s*[:.\\-\\u2013\\u2014]\\s*(.+)$`, 'i');

// "Preface to the Second Edition" is one name, not "Preface" and then "to the Second Edition".
const carriesLabel = (title, label) => !/(\d|\b[ivxlc]+)\.?$/i.test(label)
  && title.toLowerCase().startsWith(`${label.toLowerCase()} `) && /^[\p{L}\p{N}]/u.test(title.slice(label.length).trim());

function stripRepeatedLabel(title, label) {
  const ch = String(title || '').trim();
  const lbl = String(label || '').trim();
  if (!ch) return '';
  if (!lbl) return ch;
  if (ch.toLowerCase() === lbl.toLowerCase()) return '';
  const escaped = lbl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixed = new RegExp(`^${escaped}(?:\\s*[:.\\-\\u2013\\u2014]\\s*|\\s+)(.+)$`, 'i').exec(ch);
  return prefixed ? prefixed[1].trim() : ch;
}

function formatChapterLocatorParts(chapter, chapterLabel) {
  const ch = String(chapter || '').trim();
  const lbl = String(chapterLabel || '').trim();

  // Only emit a chapter number when the book's own label or title states one (never from file index `ch.n`).
  const lblNum = NUMBERED.exec(lbl);
  if (lblNum) {
    const rest = stripRepeatedLabel(ch, lbl);
    const extraTitle = rest && !BARE.test(rest)
      ? `, \u201C${rest}\u201D`
      : '';
    return { chNum: lblNum[1], extraTitle, sectionLabel: '', sectionTitle: '' };
  }

  if (lbl && carriesLabel(ch, lbl)) return { chNum: '', extraTitle: '', sectionLabel: '', sectionTitle: ch };

  if (lbl) {
    const rest = stripRepeatedLabel(ch, lbl);
    return { chNum: '', extraTitle: '', sectionLabel: lbl, sectionTitle: rest };
  }

  if (ch) {
    const bareNum = BARE.exec(ch);
    if (bareNum) return { chNum: bareNum[1], extraTitle: '', sectionLabel: '', sectionTitle: '' };
    const numbered = TITLED.exec(ch);
    if (numbered) return { chNum: numbered[1], extraTitle: `, \u201C${numbered[2].trim()}\u201D`, sectionLabel: '', sectionTitle: '' };
    return { chNum: '', extraTitle: '', sectionLabel: '', sectionTitle: ch };
  }

  return null;
}

function formatSectionSuffix(chParts) {
  if (chParts.sectionLabel && chParts.sectionTitle) {
    return `, ${chParts.sectionLabel}, \u201C${chParts.sectionTitle}\u201D`;
  }
  if (chParts.sectionLabel) {
    return `, ${chParts.sectionLabel}`;
  }
  if (chParts.sectionTitle) {
    return `, \u201C${chParts.sectionTitle}\u201D`;
  }
  return '';
}

function buildPassageCiteItem(cslId, { chapter, chapterLabel, locator }) {
  const parsed = parsePassageLocator(locator);
  const chParts = formatChapterLocatorParts(chapter, chapterLabel);

  if (parsed && parsed.label === 'paragraph' && chParts) {
    if (chParts.chNum) {
      return {
        key: cslId,
        label: 'chapter',
        locator: chParts.chNum,
        suffix: `${chParts.extraTitle}, para. ${parsed.value}`,
      };
    }
    return {
      key: cslId,
      suffix: `${formatSectionSuffix(chParts)}, para. ${parsed.value}`,
    };
  }
  if (parsed) {
    return {
      key: cslId,
      label: parsed.label,
      locator: parsed.value,
    };
  }
  if (chParts) {
    if (chParts.chNum) {
      return {
        key: cslId,
        label: 'chapter',
        locator: chParts.chNum,
        ...(chParts.extraTitle ? { suffix: chParts.extraTitle } : {}),
      };
    }
    return {
      key: cslId,
      suffix: formatSectionSuffix(chParts),
    };
  }
  return { key: cslId };
}

/**
 * Copy a passage with its citation using `server/scholar`'s CSL citation engine (built-in
 * styles or user-added `.csl` styles, plus `plain`), returning plain text, Markdown, rich
 * HTML, and Pandoc/CSL citation key.
 */
export async function formatPassageCitation(archiveDir, params = {}) {
  if (!params || typeof params !== 'object') {
    const err = new Error('Citation request must be an object.');
    err.statusCode = 400;
    throw err;
  }

  const rawStyle = typeof params.style === 'string' ? params.style.trim() : '';
  const source = await resolvePassageSource(archiveDir, params);

  const quote = String(source.quote || '').trim();
  if (!quote) {
    const err = new Error('A passage quote (or valid blockId) is required.');
    err.statusCode = 400;
    throw err;
  }

  const author = String(source.author || '').trim();
  const title = String(source.title || '').trim();
  const chapter = String(source.chapter || '').trim();
  const chapterLabel = String(source.chapterLabel || '').trim();
  const locator = String(source.locator || '').trim();

  const parsedLoc = parsePassageLocator(locator);
  const cleanTagPart = (v) => String(v || '').replace(/[\[\];\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const citeKey = source.cslRecord?.id || (source.workId ? source.workId.replace(/^w-/, '') : slugify(title || author, 'source'));
  const whole = Boolean(chapterLabel) && carriesLabel(chapter, chapterLabel);
  const displayChapterParts = (whole ? [chapter] : [chapterLabel, stripRepeatedLabel(chapter, chapterLabel)]).filter(Boolean);
  const tagChapterParts = (!locator || parsedLoc?.label === 'paragraph') ? displayChapterParts : [];
  const locSpec = [...tagChapterParts.map(cleanTagPart), cleanTagPart(locator)].filter(Boolean).join(', ');
  const citeTag = locSpec ? `[@${citeKey}, ${locSpec}]` : `[@${citeKey}]`;

  let style = rawStyle === 'plain' ? 'plain' : '';
  let citationPlain = '';
  let citationMd = '';
  let citationHtml = '';
  let isParenthetical = false;

  if (style === 'plain') {
    const chLabel = displayChapterParts.join(', ');
    const parts = [author, title, chLabel, locator].filter(Boolean);
    citationPlain = parts.join(', ');
    citationMd = citationPlain;
    citationHtml = escapeXml(citationPlain);
  } else {
    let defaultStyle = '';
    if (archiveDir && params.manuscriptId && /^[a-z0-9][a-z0-9._-]*$/i.test(String(params.manuscriptId))) {
      const msMeta = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', String(params.manuscriptId), 'manuscript.json'), null);
      if (msMeta?.style) defaultStyle = String(msMeta.style);
    }
    let styleId = normalizeCitationStyleId(rawStyle, defaultStyle);
    let styleXml;
    try {
      ({ xml: styleXml } = await getStyleXml(archiveDir, styleId));
    } catch {
      styleId = 'chicago-note-bibliography';
      ({ xml: styleXml } = await getStyleXml(archiveDir, styleId));
    }
    style = styleId;

    const cslRecord = source.cslRecord || buildSynthesizedCslRecord(source, citeKey);
    const citeItem = buildPassageCiteItem(cslRecord.id, { chapter, chapterLabel, locator });
    const proc = createCslProcessor({
      styleXml,
      styleId,
      sources: new Map([[cslRecord.id, cslRecord]]),
      citedIds: [cslRecord.id],
    });
    const formatted = proc.formatCitationCluster([citeItem]);
    if (formatted && formatted.text) {
      const runs = formatted.runs || [];
      citationPlain = formatted.text;
      citationMd = inlinesToMarkdown(cslRunsToInlines(runs));
      citationHtml = cslRunsToHtml(runs);
      isParenthetical = !proc.style.isNoteStyle && /^\s*\(/.test(citationPlain);
    } else {
      const chLabel = displayChapterParts.join(', ');
      const parts = [author, title, chLabel, locator].filter(Boolean);
      citationPlain = parts.join(', ');
      citationMd = citationPlain;
      citationHtml = escapeXml(citationPlain);
    }
  }

  const alreadyOpensQuote = /^[\u201C\u2018"]/.test(quote);
  const wrappedQuote = alreadyOpensQuote ? quote : `\u201C${quote}\u201D`;

  const text = isParenthetical
    ? `${wrappedQuote} ${citationPlain}`.trim()
    : (citationPlain ? `${wrappedQuote} \u2014 ${citationPlain}` : wrappedQuote);

  const mdParas = quote.split(/\r?\n\s*\r?\n/).map((para) => {
    const pLines = para.split(/\r?\n/);
    return pLines
      .map((line, idx) => (idx < pLines.length - 1 ? `> ${line}  ` : `> ${line}`))
      .join('\n');
  });
  const quotedMdLines = mdParas.join('\n>\n');
  const markdown = citationMd
    ? (isParenthetical ? `${quotedMdLines}\n>\n> ${citationMd}` : `${quotedMdLines}\n>\n> \u2014 ${citationMd}`)
    : quotedMdLines;

  const quoteParas = quote
    .split(/\r?\n\s*\r?\n/)
    .map((p) => `<p>${p.trim().split(/\r?\n/).map((line) => escapeXml(line)).join('<br/>')}</p>`)
    .join('');
  const attrs = [
    source.workId ? ` data-work="${escapeXml(source.workId)}"` : '',
    source.textId ? ` data-text="${escapeXml(source.textId)}"` : '',
    source.blockId ? ` data-block="${escapeXml(source.blockId)}"` : '',
    source.sourceId ? ` data-source="${escapeXml(source.sourceId)}"` : '',
  ].join('');
  const html = citationHtml
    ? `<figure class="citation-quote"${attrs}><blockquote>${quoteParas}</blockquote><figcaption>${isParenthetical ? citationHtml : `\u2014 ${citationHtml}`}</figcaption></figure>`
    : `<blockquote${attrs}>${quoteParas}</blockquote>`;

  return {
    style,
    quote,
    citation: citationPlain,
    citeTag,
    text,
    markdown,
    html,
    source: {
      sourceId: source.sourceId,
      workId: source.workId,
      textId: source.textId,
      blockId: source.blockId,
      title,
      author,
      year: source.year,
      chapter,
      locator,
    },
  };
}
