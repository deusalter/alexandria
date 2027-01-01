import fs from 'node:fs/promises';
import path from 'node:path';
import { IMPORT_LIMITS } from '../import-guard.mjs';
import {
  httpError,
  stripSoftHyphens,
  collapseProseWhitespace,
  joinWrappedLines,
  computeSourceHash,
  decodeTextBuffer,
  parseExplicitChapterInfo,
  cleanHeadingTitle,
  splitBlocksIntoChapters,
  finalizeDocumentWork,
  SCENE_BREAK_TEXT_RE,
  safeResolve,
} from './common.mjs';
import { hasColumnSpaces } from './mend-words.mjs';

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
  const trimmed = lines.map((l) => l.trim()).filter(Boolean);
  if (!trimmed.length) return { text: '', endsSoftHyphen: false, lineHyphenAt: [] };
  const endsSoftHyphen = /\p{L}\u00AD$/u.test(trimmed[trimmed.length - 1]);
  const lineHyphenAt = [];
  let text = '';
  for (let i = 0; i < trimmed.length; i++) {
    const part = collapseProseWhitespace(trimmed[i]);
    if (!part) continue;
    if (!text) {
      text = part;
      continue;
    }
    const prevEndedSoft = /\p{L}\u00AD$/u.test(trimmed[i - 1]);
    if (prevEndedSoft && /^\p{L}/u.test(part)) {
      text += part;
      continue;
    }
    const joined = joinWrappedLines([text, part]);
    if (/\p{L}[-\u2010\u2011]$/u.test(text) && !/--$/.test(text) && /^\p{L}/u.test(part) && joined.charAt(text.length) === ' ') {
      lineHyphenAt.push(text.length - 1);
    }
    text = joined;
  }
  return { text, endsSoftHyphen, lineHyphenAt };
}

const DANGLING_PROSE_END_RE =
  /\b(?:the|a|an|my|his|h[e]r|its|our|their|your|whose|toward|towards|against|between|among|during|despite|regarding|including|although|because|unless|whether)\s*$/i;

function classifyNarrowWrappedProse(trimmed, { docNarrowCol = 0 } = {}) {
  const lengths = trimmed.map((l) => l.length);
  const maxLen = Math.max(...lengths);
  const pairs = trimmed.length - 1;
  if (pairs < 1 || maxLen < 24 || maxLen > 62) return { isNarrowProse: false, confident: false, maxLen };

  // Lowercase poems/songs (opening lowercase, or starting a new sentence lowercase after `.!?`)
  // must NEVER be unwrapped into prose; keeping doubtful stanzas as verse is always safer.
  const firstLead = trimmed[0].replace(/^["'“‘(\[—–-]+/, '');
  if (!/^\p{Lu}/u.test(firstLead)) return { isNarrowProse: false, confident: false, maxLen };

  let narrowWrapCount = 0;
  let lowerContCount = 0;
  let upperContCount = 0;
  let nonFinalPunctEndCount = 0;
  let danglingEndCount = 0;
  for (let i = 0; i < pairs; i++) {
    const cur = trimmed[i];
    const next = trimmed[i + 1];
    const firstNextWord = (next.match(/^\S+/) || [''])[0];
    if (cur.length + 1 + firstNextWord.length > maxLen) {
      narrowWrapCount++;
    }
    if (/[,;:—–.!?]["”’)\]]*$/.test(cur)) {
      nonFinalPunctEndCount++;
    }
    if (DANGLING_PROSE_END_RE.test(cur)) {
      danglingEndCount++;
    }
    const prevEndedSentence = /[.!?]["”’)\]]*$/.test(cur);
    const nextLead = next.replace(/^["'“‘(\[—–-]+/, '');
    if (prevEndedSentence && /^\p{Ll}/u.test(nextLead)) {
      // Lowercase start after a period/question/exclamation is a strong lowercase-poetry cue
      return { isNarrowProse: false, confident: false, maxLen };
    }
    if (/^\p{Ll}/u.test(nextLead)) {
      lowerContCount++;
    } else if (!prevEndedSentence && /^\p{Lu}/u.test(nextLead)) {
      upperContCount++;
    }
  }

  const nonFinalAvg = lengths.slice(0, -1).reduce((s, n) => s + n, 0) / pairs;
  const tightRightMargin = narrowWrapCount / pairs >= 0.8 && nonFinalAvg >= maxLen * 0.76;
  if (!tightRightMargin) return { isNarrowProse: false, confident: false, maxLen };

  const endsLikeProse = /[.!?:;,"”’)\]]$/.test(trimmed[trimmed.length - 1]);
  const hasMidLineSentence = trimmed.some((l) => /[.!?]["”’)]*\s+\p{Lu}/u.test(l));
  const proseCasing = lowerContCount > upperContCount && lowerContCount / pairs >= 0.5;

  // Confident standalone narrow-wrapped prose requires positive prose cues beyond uniform width:
  // mid-line sentence breaks, dangling determiners/prepositions at line ends, or a 5+ line
  // tightly wrapped sentence-ended paragraph with lowercase continuations and sparse line-end punctuation.
  const confident =
    endsLikeProse &&
    (
      (proseCasing && (hasMidLineSentence || danglingEndCount >= 1)) ||
      (trimmed.length >= 5 && proseCasing && nonFinalPunctEndCount / pairs < 0.5) ||
      (pairs >= 2 && narrowWrapCount === pairs && lowerContCount >= 1 && hasMidLineSentence && nonFinalPunctEndCount / pairs < 0.5)
    );

  if (confident) return { isNarrowProse: true, confident: true, maxLen };

  // Inside a document already confirmed to be hard-wrapped at narrow column `docNarrowCol`,
  // shorter prose paragraphs wrapping at the same column (with uppercase start & prose ending) also unwrap.
  if (
    docNarrowCol > 0 &&
    endsLikeProse &&
    Math.abs(maxLen - docNarrowCol) <= 6 &&
    narrowWrapCount / pairs >= 0.8 &&
    (proseCasing || (lowerContCount >= 1 && nonFinalPunctEndCount / pairs < 0.5))
  ) {
    return { isNarrowProse: true, confident: false, maxLen };
  }

  return { isNarrowProse: false, confident: false, maxLen };
}

function looksLikeVerseChunk(rawLines, { docNarrowCol = 0 } = {}) {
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
  // Hard-wrapped prose with hyphenated line breaks ("dis-\ntorted") is not verse, unless
  // surrounding lines carry clear verse cues (e.g. a stanza with capitalized line starts and only one hyphenated break).
  let hyphenBreaks = 0;
  let verseCapStarts = 0;
  let lowerCont = 0;
  for (let i = 0; i < pairs; i++) {
    const cur = trimmed[i];
    const next = trimmed[i + 1];
    if (/\p{L}[-\u00AC\u00AD\u2010\u2011]$/u.test(cur) && !/--$/.test(cur) && /^\p{Ll}/u.test(next)) {
      hyphenBreaks++;
    }
    const nextLead = next.replace(/^["'“‘(\[—–-]+/, '');
    if (/^\p{Ll}/u.test(nextLead)) lowerCont++;
    else if (/^\p{Lu}/u.test(nextLead) && !/[.!?]["”’)\]]*$/.test(cur)) verseCapStarts++;
  }
  if (hyphenBreaks >= 2 || (hyphenBreaks === 1 && verseCapStarts === 0 && lowerCont >= Math.ceil(pairs / 2))) {
    return false;
  }
  if (wrappedCount / pairs >= 0.35) return false;

  if (classifyNarrowWrappedProse(trimmed, { docNarrowCol }).isNarrowProse) {
    return false;
  }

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

  // Pre-scan to see if document uses Part/Book hierarchy above Chapter/Letter,
  // and detect a consistent narrow hard-wrap column if the document contains confident narrow prose.
  let hasMajorDivisions = false;
  let hasSubDivisions = false;
  const confidentNarrowCols = [];
  for (const ch of chunks) {
    const firstInfo = isExplicitChapterHeadingLine(ch[0]);
    if (firstInfo) {
      if (firstInfo.unit === 'Part' || firstInfo.unit === 'Book') hasMajorDivisions = true;
      else hasSubDivisions = true;
    }
    if (ch.length >= 3) {
      const probe = classifyNarrowWrappedProse(ch.map((l) => l.trim()).filter(Boolean));
      if (probe.confident) confidentNarrowCols.push(probe.maxLen);
    }
  }
  const useTwoLevelHierarchy = hasMajorDivisions && hasSubDivisions;
  let docNarrowCol = 0;
  if (confidentNarrowCols.length >= 1) {
    confidentNarrowCols.sort((a, b) => a - b);
    docNarrowCol = confidentNarrowCols[Math.floor(confidentNarrowCols.length / 2)];
  }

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
      const unwrapped = unwrapProseLines(stripped);
      if (unwrapped.text) {
        items.push({
          kind: 'quote',
          text: unwrapped.text,
          ...(unwrapped.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
          ...(unwrapped.lineHyphenAt.length ? { lineHyphenAt: unwrapped.lineHyphenAt } : {}),
        });
      }
      continue;
    }

    // 5. Columnar lines (runs of spaces/tabs separating columns, including tables with a short title or dashed rule) keep their internal column spacing.
    const colLineCount = trimmedLines.filter((l) => hasColumnSpaces(l)).length;
    const isColumnarChunk = trimmedLines.length > 0 && (
      colLineCount === trimmedLines.length
      || (colLineCount >= 2 && trimmedLines.every((l) => hasColumnSpaces(l) || (l.length <= 64 && (/^[-=_~*+|]+$/.test(l) || !/[.!?]$/.test(l)))))
    );
    if (isColumnarChunk) {
      items.push({
        kind: 'p',
        text: trimmedLines.join('\n'),
      });
      continue;
    }

    // 6. Indented block (all lines indented by >= 4 spaces or tab)
    const allIndented = rawLines.every((l) => /^(?: {4,}|\t)/.test(l));
    if (allIndented && rawLines.length >= 2) {
      if (looksLikeVerseChunk(rawLines, { docNarrowCol })) {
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
        const unwrapped = unwrapProseLines(rawLines);
        if (unwrapped.text) {
          items.push({
            kind: 'quote',
            text: unwrapped.text,
            ...(unwrapped.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
            ...(unwrapped.lineHyphenAt.length ? { lineHyphenAt: unwrapped.lineHyphenAt } : {}),
          });
        }
      }
      continue;
    }

    // 6. Unindented verse stanza vs hard-wrapped prose paragraph
    if (rawLines.length >= 2 && looksLikeVerseChunk(rawLines, { docNarrowCol })) {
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
    const unwrapped = unwrapProseLines(rawLines);
    if (unwrapped.text) {
      items.push({
        kind: 'p',
        text: unwrapped.text,
        ...(unwrapped.endsSoftHyphen ? { endsSoftHyphen: true } : {}),
        ...(unwrapped.lineHyphenAt.length ? { lineHyphenAt: unwrapped.lineHyphenAt } : {}),
      });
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

const MINOR_TITLE_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into',
  'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'via', 'with',
]);

function humanizeFileStem(stem) {
  const s = collapseProseWhitespace(stem || '');
  if (!s) return '';
  // Only humanize slug-like stems that contain letters and use hyphens/underscores without spaces
  if (/\s/.test(s) || !/[-_]/.test(s) || !/\p{L}/u.test(s)) return s;
  if (/^\d{4}[-_]\d{2}(?:[-_]\d{2})?$/.test(s)) return s;
  const words = s.split(/[-_]+/).filter(Boolean);
  if (words.length < 2) return s;
  return words.map((w, idx) => {
    if (/^[A-Z0-9]{2,}$/.test(w)) return w; // preserve acronyms / Roman numerals
    const low = w.toLowerCase();
    if (idx > 0 && idx < words.length - 1 && MINOR_TITLE_WORDS.has(low)) return low;
    return low.charAt(0).toUpperCase() + low.slice(1);
  }).join(' ');
}

const NAME_PARTICLES = new Set([
  'de', 'del', 'della', 'di', 'da', 'du', 'la', 'le', 'van', 'von', 'der', 'den',
  'ter', 'ten', 'bin', 'ibn', 'al', 'el', 'ben', 'af', 'av', 'zu', 'dos', 'das', 'do',
]);

const NON_NAME_WORDS = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december',
  'morning', 'afternoon', 'evening', 'night', 'noon', 'midnight', 'today', 'tomorrow', 'yesterday',
  'the', 'a', 'an', 'which', 'your', 'my', 'her', 'his', 'our', 'their', 'this', 'that', 'these', 'those',
  'then', 'now', 'all', 'whom', 'what', 'how', 'one', 'two', 'some', 'each', 'every',
  'no', 'not', 'any', 'both', 'many', 'most', 'such', 'other', 'another', 'me', 'us', 'you', 'them', 'new',
]);

function parseBylineAuthor(line) {
  const trimmed = collapseProseWhitespace(line);
  const m = /^by\s+(.{2,80})$/i.exec(trimmed);
  if (!m) return null;
  const cand = m[1].trim();
  if (!cand || /[!?;:()]/.test(cand)) return null;
  // Reject prose clauses ending in a period unless it looks like an initial or suffix (e.g. "J. K. Rowling" or "Jr.")
  if (/\.$/.test(cand) && !/(?:\b[A-Z]\.|\b(?:Jr|Sr|Ph\.D|M\.D)\.)$/i.test(cand)) return null;
  const words = cand.split(/\s+/);
  // Require at least two name tokens so single words ("By Friday", "by Train", "by Me") are never mistaken for authors
  if (words.length < 2 || words.length > 6) return null;
  let capCount = 0;
  for (let idx = 0; idx < words.length; idx++) {
    const w = words[idx];
    const bare = w.replace(/[.,]+$/, '').toLowerCase();
    if (!bare || NON_NAME_WORDS.has(bare)) return null;
    if (/^(?:[A-Z]\.)+$/.test(w)) {
      capCount += 1;
      continue;
    }
    if (/^\p{Lu}[\p{L}'’.-]*$/u.test(w)) {
      capCount += 1;
      continue;
    }
    if (idx > 0 && idx < words.length - 1 && NAME_PARTICLES.has(bare)) {
      continue;
    }
    return null;
  }
  if (capCount < 2) return null;
  return cand;
}

function isLikelyPlainTitleLine(line) {
  const trimmed = collapseProseWhitespace(line);
  if (!trimmed || trimmed.length > 100) return false;
  if (isExplicitChapterHeadingLine(trimmed)) return false;
  if (SCENE_BREAK_TEXT_RE.test(trimmed)) return false;
  if (/[.!?]$/.test(trimmed)) return false;
  if (/^(?:title|author|by):/i.test(trimmed)) return false;
  if (trimmed.split(/\s+/).length > 14) return false;
  return /[\p{L}\p{N}]/u.test(trimmed);
}

/**
 * Extract leading Title / "by Author" metadata (or explicit Title:/Author: header lines)
 * from a non-Project-Gutenberg plain text document. Never drops prose lines from the body
 * for plain Title + "by Author" openings so the person's words are always preserved.
 */
function extractLeadingTextHeader(bodyText) {
  const lines = bodyText.split('\n');
  const blocks = [];
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim()) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      blocks.push({ start, end: i, lines: lines.slice(start, i) });
      start = -1;
    }
  }
  if (start >= 0) blocks.push({ start, end: lines.length, lines: lines.slice(start) });
  if (blocks.length < 2) return { meta: {}, body: bodyText };

  // Pattern 1: Leading key: value metadata block ("Title: ...", "Author: ...") — keep body text intact
  const firstLines = blocks[0].lines.map((l) => collapseProseWhitespace(l));
  // A second title or author, here or at the head of what follows, makes this a list of books, and none is this file's.
  // (Two authors under one title are two authors of one book.)
  const named = (key) => firstLines.filter((l) => l.toLowerCase().startsWith(key + ':')).length;
  const listed = named('title') > 1 || (named('author') > 1 && !named('title')) || /^\s*(?:title|author):/i.test(blocks[1].lines[0]);
  if (!listed && firstLines.every((l) => /^(?:title|author|translator|language):\s*.+$/i.test(l))) {
    const meta = {};
    for (const l of firstLines) {
      const m = /^(title|author|translator|language):\s*(.+)$/i.exec(l);
      if (m && !meta[m[1].toLowerCase()]) meta[m[1].toLowerCase()] = m[2].trim();
    }
    if (meta.title || meta.author) {
      return { meta, body: bodyText };
    }
  }

  // Pattern 2: Two-line block ("The Brass Astrolabe\nby Thomas Halstead") followed by body (keep body text intact)
  if (blocks[0].lines.length === 2 && isLikelyPlainTitleLine(blocks[0].lines[0])) {
    const author = parseBylineAuthor(blocks[0].lines[1]);
    if (author) {
      return {
        meta: { title: collapseProseWhitespace(blocks[0].lines[0]), author },
        body: bodyText,
      };
    }
  }

  // Pattern 3: One-line title block, blank line, one-line "by Author" block, followed by body (keep body text intact)
  if (
    blocks.length >= 3 &&
    blocks[0].lines.length === 1 &&
    blocks[1].lines.length === 1 &&
    isLikelyPlainTitleLine(blocks[0].lines[0])
  ) {
    const author = parseBylineAuthor(blocks[1].lines[0]);
    if (author) {
      return {
        meta: { title: collapseProseWhitespace(blocks[0].lines[0]), author },
        body: bodyText,
      };
    }
  }

  return { meta: {}, body: bodyText };
}

export async function importTextBuffer(archiveDir, buffer, filename = 'document.txt', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'The file is empty.');
  }
  if (buf.length > IMPORT_LIMITS.maxArchiveBytes) {
    throw httpError(413, 'The text file exceeds the maximum allowed size.');
  }
  if (looksLikeBinaryPayload(buf)) {
    throw httpError(400, 'This file is binary and not plain text.');
  }

  const rawText = decodeTextBuffer(buf).replace(/\r\n?/g, '\n');
  if (!stripSoftHyphens(rawText).trim()) {
    throw httpError(400, 'The text file contains no readable text.');
  }

  const pg = extractProjectGutenbergParts(rawText);
  const leading = pg.isPg ? { meta: {}, body: pg.body } : extractLeadingTextHeader(pg.body);
  const headerMeta = { ...leading.meta, ...pg.headerMeta };
  const items = parsePlainTextItems(leading.body);

  if (items.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this text file.');
  }

  const rawFileStem = collapseProseWhitespace(path.basename(filename || 'document.txt', path.extname(filename || '.txt')));
  const fileStem = humanizeFileStem(rawFileStem);
  const { detectedDocTitle, sections } = splitBlocksIntoChapters(items, {
    fallbackTitle: headerMeta.title || fileStem || 'Untitled',
    explicitTitle: headerMeta.title || '',
    author: headerMeta.author || '',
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
    headerMeta.title ||
    (detectedDocTitle && !parseExplicitChapterInfo(detectedDocTitle) ? cleanHeadingTitle(detectedDocTitle) : '') ||
    fileStem ||
    'Untitled';
  const sourceHash = computeSourceHash(buf);

  return finalizeDocumentWork(archiveDir, {
    title: finalTitle,
    author: headerMeta.author || 'Unknown',
    translator: headerMeta.translator || null,
    // "Language:" may head any note. A sentence is no language; a word ("français"), or a few that begin with a capital
    // ("Greek, Ancient (to 1453)"), may be one.
    rawLang: /^(?:\S+|(?=(?:\S+ ){1,3}\S+$)[\p{Lu}\p{Lo}][^!?:]*[^.!?:])$/u.test(headerMeta.language || '') ? headerMeta.language : '',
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
