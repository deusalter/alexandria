import fs from 'node:fs/promises';
import path from 'node:path';
import {
  httpError,
  stripSoftHyphens,
  collapseProseWhitespace,
  computeSourceHash,
  decodeTextBuffer,
  parseExplicitChapterInfo,
  cleanHeadingTitle,
  splitBlocksIntoChapters,
  finalizeDocumentWork,
  SCENE_BREAK_TEXT_RE,
  safeResolve,
} from './common.mjs';

// ---------- Project Gutenberg Header / Footer Extraction ----------

const PG_START_RE = /^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK\b[^\n]*\*{3}[ \t]*$/im;
const PG_END_RE = /^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK\b[^\n]*\*{3}[ \t]*$/im;

function extractProjectGutenbergParts(text) {
  const startMatch = PG_START_RE.exec(text);
  const endMatch = PG_END_RE.exec(text);
  if (!startMatch && !endMatch) {
    return { isPg: false, headerMeta: {}, body: text, backmatterChunks: [] };
  }

  let headerText = '';
  let bodyStart = 0;
  if (startMatch) {
    headerText = text.slice(0, startMatch.index + startMatch[0].length).trim();
    bodyStart = startMatch.index + startMatch[0].length;
  }

  let footerText = '';
  let bodyEnd = text.length;
  if (endMatch && endMatch.index >= bodyStart) {
    bodyEnd = endMatch.index;
    footerText = text.slice(endMatch.index).trim();
  }

  const body = text.slice(bodyStart, bodyEnd).trim();
  const headerMeta = {};
  if (headerText) {
    const titleM = headerText.match(/^Title:\s*(.+)$/im);
    const authorM = headerText.match(/^Author:\s*(.+)$/im);
    const translatorM = headerText.match(/^Translator:\s*(.+)$/im);
    const langM = headerText.match(/^Language:\s*(.+)$/im);
    if (titleM) headerMeta.title = collapseProseWhitespace(titleM[1]);
    if (authorM) headerMeta.author = collapseProseWhitespace(authorM[1]);
    if (translatorM) headerMeta.translator = collapseProseWhitespace(translatorM[1]);
    if (langM) headerMeta.language = collapseProseWhitespace(langM[1]);
  }

  const backmatterChunks = [];
  for (const part of [headerText, footerText]) {
    if (!part) continue;
    const paras = part.split(/\n[ \t]*\n/).map((p) => collapseProseWhitespace(p)).filter(Boolean);
    backmatterChunks.push(...paras);
  }

  return {
    isPg: true,
    headerMeta,
    body: body || text,
    backmatterChunks,
  };
}

// ---------- Standalone Chapter Heading & Paragraph Classifiers ----------

const CHAPTER_HEADING_RE =
  /^(?:chapter|chap\.?|part|book|letter|canto|section|stave|act)\s+(?:\d+|[IVXLCDM]+|[A-Za-z]+(?:-[A-Za-z]+)?)\b([\s.:—–-]*)(.*)$/i;

function isExplicitChapterHeadingLine(line) {
  const trimmed = collapseProseWhitespace(line);
  if (!trimmed || trimmed.length > 110) return null;
  const m = CHAPTER_HEADING_RE.exec(trimmed);
  if (!m) return null;
  const sep = m[1] || '';
  const info = parseExplicitChapterInfo(trimmed);
  if (!info) return null;
  if (info.rest) {
    // Reject ordinary prose sentences like "Book one flight before Friday." or "Part two tickets between us."
    if (info.rest.split(/\s+/).length > 14) return null;
    if (/^(?:of|was|were|is|are|had|have|will|would|could|should)\b/i.test(info.rest)) return null;
    const hasPunctSep = /[:.—–-]/.test(sep);
    const isAllCaps = trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed);
    // Without an explicit separator (: . — – -) or ALL CAPS, reject sentences ending in punctuation or starting lowercase
    if (!hasPunctSep && !isAllCaps) {
      if (/^[a-z]/.test(info.rest) || /[.!?]$/.test(info.rest)) return null;
    }
  }
  return info;
}

function isUnderlinedHeadingChunk(rawLines) {
  if (rawLines.length !== 2) return null;
  const titleLine = collapseProseWhitespace(rawLines[0]);
  const underLine = rawLines[1].trim();
  if (!titleLine || titleLine.length > 120) return null;
  if (/^={3,}$/.test(underLine)) return { levelHint: 1, text: titleLine };
  if (/^-{3,}$/.test(underLine) && underLine.length >= Math.min(3, titleLine.length)) {
    return { levelHint: 2, text: titleLine };
  }
  return null;
}

function unwrapProseLines(lines) {
  return collapseProseWhitespace(lines.map((l) => l.trim()).join(' '));
}

function looksLikeVerseChunk(rawLines) {
  const trimmed = rawLines.map((l) => l.trim()).filter(Boolean);
  if (trimmed.length < 2) return false;

  const lengths = trimmed.map((l) => l.length);
  const maxLen = Math.max(...lengths);
  const avgLen = lengths.reduce((s, n) => s + n, 0) / lengths.length;
  if (maxLen > 78 || avgLen > 62) return false;

  // Check how many line breaks look like column-wrapping (where the next word would exceed column ~64)
  let wrappedCount = 0;
  let shortBreakCount = 0;
  for (let i = 0; i < trimmed.length - 1; i++) {
    const firstNextWord = (trimmed[i + 1].match(/^\S+/) || [''])[0];
    const joinedLen = trimmed[i].length + 1 + firstNextWord.length;
    if (joinedLen >= 62) wrappedCount++;
    else if (joinedLen <= 56) shortBreakCount++;
  }

  const pairs = trimmed.length - 1;
  if (wrappedCount / pairs >= 0.35) return false;

  if (trimmed.length >= 3) {
    return shortBreakCount / pairs >= 0.7;
  }

  // For a 2-line chunk: require short lines AND clear poetic cue (capitalized second line or terminal punctuation on line 1)
  const startsUpper = /^[A-Z\u00C0-\u024F]/.test(trimmed[1]);
  const poeticEnd = /[,;:—–.!?]$/.test(trimmed[0]);
  return shortBreakCount === 1 && avgLen <= 50 && (startsUpper || poeticEnd);
}

function parsePlainTextItems(bodyText) {
  // Split into non-empty chunks separated by blank lines
  const lines = bodyText.split('\n');
  const chunks = [];
  let cur = [];
  for (const line of lines) {
    if (!line.trim()) {
      if (cur.length) {
        chunks.push(cur);
        cur = [];
      }
    } else {
      cur.push(line);
    }
  }
  if (cur.length) chunks.push(cur);

  // Pre-scan to see if document uses Part/Book hierarchy above Chapter/Letter
  let hasMajorDivisions = false;
  let hasSubDivisions = false;
  for (const ch of chunks) {
    const firstInfo = isExplicitChapterHeadingLine(ch[0]);
    if (firstInfo) {
      if (firstInfo.unit === 'Part' || firstInfo.unit === 'Book') hasMajorDivisions = true;
      else hasSubDivisions = true;
    }
  }
  const useTwoLevelHierarchy = hasMajorDivisions && hasSubDivisions;

  const items = [];
  for (let ci = 0; ci < chunks.length; ci++) {
    const rawLines = chunks[ci];
    const trimmedLines = rawLines.map((l) => l.trim());

    // 1. Underlined === or --- heading
    const underlined = isUnderlinedHeadingChunk(rawLines);
    if (underlined) {
      const explicit = parseExplicitChapterInfo(underlined.text);
      let level = underlined.levelHint;
      if (useTwoLevelHierarchy && explicit && (explicit.unit === 'Part' || explicit.unit === 'Book')) {
        level = 1;
      } else if (useTwoLevelHierarchy) {
        level = 2;
      }
      items.push({ kind: 'h', level, text: underlined.text });
      continue;
    }

    // 2. Scene break (* * *, ---, ***, ___, etc.)
    if (trimmedLines.length === 1 && SCENE_BREAK_TEXT_RE.test(trimmedLines[0])) {
      items.push({ kind: 'break', text: trimmedLines[0] });
      continue;
    }

    // 3. Explicit chapter / part / book / letter heading (1 line, or 2 lines: label + subtitle)
    if (trimmedLines.length <= 2) {
      const explicit = isExplicitChapterHeadingLine(trimmedLines[0]);
      if (explicit) {
        const isMajor = explicit.unit === 'Part' || explicit.unit === 'Book';
        const level = useTwoLevelHierarchy ? (isMajor ? 1 : 2) : 1;
        if (trimmedLines.length === 1) {
          items.push({ kind: 'h', level, text: collapseProseWhitespace(trimmedLines[0]) });
          continue;
        }
        // Two-line chunk: `CHAPTER I\nThe Loomings`
        const line2 = collapseProseWhitespace(trimmedLines[1]);
        if (!explicit.rest && line2.length <= 90 && !/^[a-z]/.test(line2)) {
          items.push({ kind: 'h', level, text: `${collapseProseWhitespace(trimmedLines[0])}: ${line2}` });
          continue;
        }
        // Otherwise heading line followed immediately by a paragraph on line 2
        items.push({ kind: 'h', level, text: collapseProseWhitespace(trimmedLines[0]) });
        if (line2) items.push({ kind: 'p', text: line2 });
        continue;
      }
    }

    // 4. Markdown-style `>` quoted lines in plain text
    if (rawLines.every((l) => /^ {0,3}>\s?/.test(l))) {
      const stripped = rawLines.map((l) => l.replace(/^ {0,3}>\s?/, ''));
      const text = unwrapProseLines(stripped);
      if (text) items.push({ kind: 'quote', text });
      continue;
    }

    // 5. Indented block (all lines indented by >= 4 spaces or tab)
    const allIndented = rawLines.every((l) => /^(?: {4,}|\t)/.test(l));
    if (allIndented && rawLines.length >= 2) {
      if (looksLikeVerseChunk(rawLines)) {
        const minIndent = Math.min(...rawLines.map((l) => (l.match(/^( *)/)[0].length)));
        const lineObjs = rawLines.map((l) => {
          const lead = l.replace(/^\t/, '    ').match(/^( *)/)[0].length;
          return {
            text: collapseProseWhitespace(l),
            indent: Math.min(8, Math.max(0, Math.floor((lead - minIndent) / 2))),
          };
        }).filter((l) => l.text);
        if (lineObjs.length) {
          items.push({
            kind: 'verse',
            text: lineObjs.map((l) => l.text).join('\n'),
            lines: lineObjs,
          });
        }
      } else {
        const text = unwrapProseLines(rawLines);
        if (text) items.push({ kind: 'quote', text });
      }
      continue;
    }

    // 6. Unindented verse stanza vs hard-wrapped prose paragraph
    if (rawLines.length >= 2 && looksLikeVerseChunk(rawLines)) {
      const lineObjs = rawLines.map((l) => {
        const lead = l.replace(/^\t/, '    ').match(/^( *)/)[0].length;
        return {
          text: collapseProseWhitespace(l),
          indent: Math.min(8, Math.floor(lead / 2)),
        };
      }).filter((l) => l.text);
      if (lineObjs.length) {
        items.push({
          kind: 'verse',
          text: lineObjs.map((l) => l.text).join('\n'),
          lines: lineObjs,
        });
      }
      continue;
    }

    // 7. Normal prose paragraph (unwrap hard-wrapped lines cleanly!)
    const text = unwrapProseLines(rawLines);
    if (text) {
      items.push({ kind: 'p', text });
    }
  }

  return items;
}

// ---------- Main Plain Text Importer ----------

function looksLikeBinaryPayload(buf) {
  if (!buf || buf.length < 4) return false;
  // Common binary headers (ZIP/EPUB/DOCX, PDF, PNG, JPEG, GIF)
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) return true;
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return true;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // Allow UTF-16 BOM or alternating-NUL UTF-16 without BOM
  const hasUtf16Bom =
    (buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff);
  if (hasUtf16Bom) return false;
  const sampleLen = Math.min(buf.length, 512);
  let evenNuls = 0;
  let oddNuls = 0;
  let badCtrl = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0) {
      if (i % 2 === 0) evenNuls++;
      else oddNuls++;
    } else if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) {
      badCtrl++;
    }
  }
  const looksUtf16 =
    (oddNuls >= 4 && oddNuls > sampleLen * 0.2 && evenNuls < oddNuls * 0.1) ||
    (evenNuls >= 4 && evenNuls > sampleLen * 0.2 && oddNuls < evenNuls * 0.1);
  if (looksUtf16) return false;
  return evenNuls + oddNuls > 0 || badCtrl > sampleLen * 0.1;
}

export async function importTextBuffer(archiveDir, buffer, filename = 'document.txt', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'The file is empty.');
  }
  if (looksLikeBinaryPayload(buf)) {
    throw httpError(400, 'This file is binary and not plain text.');
  }

  const rawText = stripSoftHyphens(decodeTextBuffer(buf)).replace(/\r\n?/g, '\n');
  if (!rawText.trim()) {
    throw httpError(400, 'The text file contains no readable text.');
  }

  const pg = extractProjectGutenbergParts(rawText);
  const items = parsePlainTextItems(pg.body);

  if (items.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this text file.');
  }

  const fileStem = collapseProseWhitespace(path.basename(filename || 'document.txt', path.extname(filename || '.txt')));
  const { detectedDocTitle, sections } = splitBlocksIntoChapters(items, {
    fallbackTitle: pg.headerMeta.title || fileStem || 'Untitled',
    explicitTitle: pg.headerMeta.title || '',
  });

  if (sections.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this text file.');
  }

  if (pg.isPg && pg.backmatterChunks.length > 0) {
    sections.push({
      title: 'Edition & Licence',
      label: '',
      matter: 'back',
      depth: 0,
      tocAncestors: [],
      tocParentGroup: null,
      bodyItems: pg.backmatterChunks.map((t) => ({ kind: 'p', text: t })),
    });
  }

  const finalTitle =
    pg.headerMeta.title ||
    (detectedDocTitle && !parseExplicitChapterInfo(detectedDocTitle) ? cleanHeadingTitle(detectedDocTitle) : '') ||
    fileStem ||
    'Untitled';
  const sourceHash = computeSourceHash(buf);

  return finalizeDocumentWork(archiveDir, {
    title: finalTitle,
    author: pg.headerMeta.author || 'Unknown',
    translator: pg.headerMeta.translator || null,
    rawLang: pg.headerMeta.language || '',
    edition: 'Plain Text',
    sourceFormat: 'txt',
    sourceExt: '.txt',
    filename,
    sourceBuffer: buf,
    sourceHash,
    rights: pg.isPg ? 'public domain' : 'personal copy',
    sections,
    options,
  });
}

export async function importTextFile(archiveDir, filePath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw httpError(400, 'Text file path is required.');
  }
  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw httpError(404, 'Text file was not found.');
    if (err && err.code === 'EISDIR') throw httpError(400, 'Path points to a folder, not a text file.');
    throw err;
  }
  return importTextBuffer(archiveDir, buf, path.basename(resolved), options);
}
