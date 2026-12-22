import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve, readJsonIfExists, slugify, todayIso } from '../fs-atomic.mjs';
import {
  escapeXml,
  formatBibliographyInlines,
  inlinesToPlainText,
  isFenceLine,
  isFootnoteLazyContinuation,
  loadArchiveSources,
  loadManuscriptForExport,
  parseAuthorField,
  parseMarkdown,
  stripHtmlComments,
} from './markdown-ast.mjs';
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
    else if (node.type === 'code') out += `\`${node.text}\``;
    else if (node.type === 'strike') out += `~~${inlinesToMarkdown(node.children)}~~`;
    else if (node.type === 'link') out += `[${inlinesToMarkdown(node.children)}](${node.href})`;
    else if (node.type === 'lineBreak') out += '  \n';
    else if (node.type === 'footnoteRef') out += `[^${node.label}]`;
    else if (node.type === 'citation') out += node.raw || '';
  }
  return out;
}

function collectCitedSources(chapters, sourcesMap) {
  const seen = new Map();
  const walkInlines = (inlines) => {
    for (const node of inlines || []) {
      if (node.type === 'citation') {
        for (const item of node.items || []) {
          const key = item.key.toLowerCase();
          const src = sourcesMap.get(key);
          if (src && !seen.has(src.id || key)) {
            seen.set(src.id || key, src);
          }
        }
      } else if (node.children) {
        walkInlines(node.children);
      }
    }
  };
  const walkBlocks = (blocks) => {
    for (const b of blocks || []) {
      if (b.inlines) walkInlines(b.inlines);
      if (b.blocks) walkBlocks(b.blocks);
      if (b.lines) b.lines.forEach(walkInlines);
      if (b.items) b.items.forEach(walkBlocks);
    }
  };

  for (const ch of chapters) {
    const parsed = parseMarkdown(ch.rawText, { smartTypography: false });
    walkBlocks(parsed.blocks);
    for (const fnBlocks of parsed.footnotes.values()) walkBlocks(fnBlocks);
  }
  return [...seen.values()];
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

/**
 * Export a manuscript as Markdown (either a single combined `.md` file or a ZIP of chapter `.md` files).
 * The person's chapter prose is preserved verbatim.
 */
export async function exportManuscriptMarkdown(archiveDir, msId, options = {}) {
  const ms = await loadManuscriptForExport(archiveDir, msId, options);
  const layout = options.layout === 'chapters' ? 'chapters' : 'single';
  const includeFrontMatter = options.frontMatter !== false;
  const includeChapterHeadings = options.chapterHeadings !== false;
  const includeFootnotes = options.includeFootnotes !== false;
  const includeBibliography = options.includeBibliography !== false;
  const citationStyle = options.citationStyle || 'chicago-note-bibliography';
  const slug = slugify(ms.title, ms.id);

  const sourcesMap = includeBibliography
    ? await loadArchiveSources(archiveDir, options.sources)
    : new Map();
  const citedSources = includeBibliography ? collectCitedSources(ms.chapters, sourcesMap) : [];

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
      let body = stripHtmlComments(ch.rawText || '', { keepScholar: true }).replace(/\r\n?/g, '\n');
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

    if (citedSources.length > 0) {
      const bibLines = ['# Bibliography', ''];
      for (const src of citedSources) {
        bibLines.push(`- ${inlinesToMarkdown(formatBibliographyInlines(src, citationStyle))}`);
      }
      const bibDoc = bibLines.join('\n') + '\n';
      files['bibliography.md'] = bibDoc;
      zipEntries.push({ name: `${slug}/bibliography.md`, data: bibDoc });
    }

    const buffer = buildZip(zipEntries);
    return {
      filename: `${slug}-markdown.zip`,
      contentType: 'application/zip',
      layout: 'chapters',
      buffer,
      files,
      wordCount: ms.words,
      chapterCount: ms.chapters.length,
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
      const hasPartNumber = /^(?:part|book)\s+(?:[ivxlcdm]+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s*[:.\-\u2014\u2013]|$)/i.test(rawPartTitle.trim());
      const partLabel = hasPartNumber
        ? rawPartTitle
        : `Part ${ch.part}: ${rawPartTitle}`;
      sections.push(`## ${partLabel}`);
    }
    const stripped = stripHtmlComments(ch.rawText || '', { keepScholar: true });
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
      sections.push(cleanBody ? `${headingLevel} ${headingLabel}\n\n${cleanBody}` : `${headingLevel} ${headingLabel}`);
    } else if (cleanBody) {
      sections.push(cleanBody);
    }
  }

  if (citedSources.length > 0) {
    const bibLines = ['## Bibliography', ''];
    for (const src of citedSources) {
      bibLines.push(`- ${inlinesToMarkdown(formatBibliographyInlines(src, citationStyle))}`);
    }
    sections.push(bibLines.join('\n'));
  }

  const content = sections.join('\n\n') + '\n';
  return {
    filename: `${slug}.md`,
    contentType: 'text/markdown; charset=utf-8',
    layout: 'single',
    content,
    buffer: Buffer.from(content, 'utf8'),
    wordCount: ms.words,
    chapterCount: ms.chapters.length,
  };
}

/**
 * Resolve work/text/block metadata from an archive for passage citation formatting.
 */
async function resolvePassageSource(archiveDir, params) {
  const source = {
    workId: params.workId || null,
    textId: params.textId || null,
    blockId: params.blockId || null,
    title: params.title || '',
    author: params.author || '',
    translator: params.translator || '',
    year: params.year ?? null,
    yearLabel: params.yearLabel || '',
    chapter: params.chapter || '',
    locator: params.locator || '',
    quote: typeof params.quote === 'string' ? params.quote : '',
  };

  if (!archiveDir) return source;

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
    const bookDir = safeResolve(archiveDir, 'books', workId);
    const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
    if (meta) {
      if (!source.title) source.title = meta.title || '';
      if (!source.author) source.author = meta.author || '';
      if (!source.translator) source.translator = meta.translator || '';
      if (source.year == null && meta.year != null) source.year = meta.year;
      if (!source.yearLabel && meta.yearLabel) source.yearLabel = meta.yearLabel;
    }

    if (source.textId || source.blockId) {
      const targetTextId = source.textId || (source.blockId && source.blockId.includes(':') ? source.blockId.split(':')[0] : null);
      if (targetTextId) {
        const textDir = safeResolve(bookDir, 'text');
        const files = await fs.readdir(textDir).catch(() => []);
        for (const f of files) {
          if (!f.endsWith('.json')) continue;
          const ch = await readJsonIfExists(safeResolve(textDir, f), null);
          if (ch && ch.id === targetTextId) {
            source.textId = ch.id;
            if (!source.chapter) source.chapter = ch.title || ch.label || '';
            if (source.blockId && Array.isArray(ch.blocks)) {
              const block = ch.blocks.find((b) => b && (b.id === source.blockId || String(b.n) === String(source.blockId)));
              if (block) {
                if (!source.quote && typeof block.text === 'string') {
                  source.quote = block.text;
                }
                if (!source.locator && block.n != null) {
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

/**
 * Copy a passage with its citation in Chicago, MLA, APA, or Plain style,
 * returning plain text, Markdown, HTML, and Pandoc/CSL citation key.
 */
export async function formatPassageCitation(archiveDir, params = {}) {
  if (!params || typeof params !== 'object') {
    const err = new Error('Citation request must be an object.');
    err.statusCode = 400;
    throw err;
  }

  const style = ['chicago', 'mla', 'apa', 'plain'].includes(params.style) ? params.style : 'chicago';
  const source = await resolvePassageSource(archiveDir, params);

  const quote = String(source.quote || '').trim();
  if (!quote) {
    const err = new Error('A passage quote (or valid blockId) is required.');
    err.statusCode = 400;
    throw err;
  }

  const author = String(source.author || '').trim();
  const title = String(source.title || '').trim();
  const year = source.yearLabel || (source.year != null ? (source.year < 0 ? `${-source.year} BC` : String(source.year)) : '');
  const chapter = String(source.chapter || '').trim();
  const locator = String(source.locator || '').trim();
  const translator = String(source.translator || '').trim();

  const parsedAuthors = parseAuthorField(author);
  const surname = parsedAuthors[0]?.family || parsedAuthors[0]?.literal || author;

  let citationPlain = '';
  let citationMd = '';
  let citationHtml = '';

  if (style === 'mla') {
    const locParts = [surname, locator || chapter].filter(Boolean).join(' ');
    citationPlain = locParts ? `(${locParts})` : (title ? `(${title})` : '');
    citationMd = citationPlain;
    citationHtml = escapeXml(citationPlain);
  } else if (style === 'apa') {
    const parts = [];
    if (surname) parts.push(surname);
    if (year) parts.push(year);
    if (locator) parts.push(locator);
    else if (chapter) parts.push(chapter);
    citationPlain = parts.length ? `(${parts.join(', ')})` : '';
    citationMd = citationPlain;
    citationHtml = escapeXml(citationPlain);
  } else if (style === 'plain') {
    const parts = [author, title, chapter, locator].filter(Boolean);
    citationPlain = parts.join(', ');
    citationMd = citationPlain;
    citationHtml = escapeXml(citationPlain);
  } else {
    // Chicago humanities citation
    const plainParts = [];
    const mdParts = [];
    const htmlParts = [];
    if (author) {
      plainParts.push(author);
      mdParts.push(author);
      htmlParts.push(escapeXml(author));
    }
    if (title) {
      const yearPart = year ? ` (${year})` : '';
      plainParts.push(`${title}${yearPart}`);
      mdParts.push(`*${title}*${yearPart}`);
      htmlParts.push(`<em>${escapeXml(title)}</em>${escapeXml(yearPart)}`);
    }
    if (translator) {
      plainParts.push(`trans. ${translator}`);
      mdParts.push(`trans. ${translator}`);
      htmlParts.push(`trans. ${escapeXml(translator)}`);
    }
    if (chapter) {
      plainParts.push(`\u201C${chapter}\u201D`);
      mdParts.push(`\u201C${chapter}\u201D`);
      htmlParts.push(`\u201C${escapeXml(chapter)}\u201D`);
    }
    if (locator) {
      plainParts.push(locator);
      mdParts.push(locator);
      htmlParts.push(escapeXml(locator));
    }
    citationPlain = plainParts.join(', ');
    citationMd = mdParts.join(', ');
    citationHtml = htmlParts.join(', ');
  }

  const citeKey = source.workId ? source.workId.replace(/^w-/, '') : slugify(title || author, 'source');
  const locSpec = [chapter && !locator ? chapter : '', locator].filter(Boolean).join(', ');
  const citeTag = locSpec ? `[@${citeKey}, ${locSpec}]` : `[@${citeKey}]`;

  const alreadyOpensQuote = /^[\u201C\u2018"]/.test(quote);
  const wrappedQuote = alreadyOpensQuote ? quote : `\u201C${quote}\u201D`;

  const isParenthetical = style === 'mla' || style === 'apa';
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
    ? `${quotedMdLines}\n>\n> \u2014 ${citationMd}`
    : quotedMdLines;

  const quoteParas = quote
    .split(/\r?\n\s*\r?\n/)
    .map((p) => `<p>${p.trim().split(/\r?\n/).map((line) => escapeXml(line)).join('<br/>')}</p>`)
    .join('');
  const attrs = [
    source.workId ? ` data-work="${escapeXml(source.workId)}"` : '',
    source.textId ? ` data-text="${escapeXml(source.textId)}"` : '',
    source.blockId ? ` data-block="${escapeXml(source.blockId)}"` : '',
  ].join('');
  const html = citationHtml
    ? `<figure class="citation-quote"${attrs}><blockquote>${quoteParas}</blockquote><figcaption>${citationHtml}</figcaption></figure>`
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
