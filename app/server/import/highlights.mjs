import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseDocument } from 'htmlparser2';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  slugify,
  stillHolds,
  todayIso,
  untilKept,
} from '../fs-atomic.mjs';
import {
  httpError,
  stripSoftHyphens,
  decodeTextBuffer,
} from './common.mjs';
import { assertSafeDomDepth } from '../import-guard.mjs';
import { enqueueWrite, archiveQueueKey } from '../writes.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { parseReaderFile, readAppleFile, readerFormat, READER_FORMATS, sourceOf } from './readers.mjs';
import { noteIds } from '../note-ids.mjs';

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const WAITING_REL = path.join('highlights', 'waiting.jsonl');
const APPLE_NAMES_REL = path.join('highlights', 'apple-books.json');
const TRASH_HIGHLIGHTS_REL = path.join('trash', 'highlights');
const MAX_HIGHLIGHT_FILE_BYTES = 128 * 1024 * 1024; // 128 MB cap (covers large KoboReader.sqlite)

export const HIGHLIGHT_FORMATS = new Set([
  'kindle-clippings',
  'kindle-html',
  'kobo-sqlite',
  'readwise-csv',
  ...READER_FORMATS,
]);

export function isHighlightFormat(fmt) {
  return Boolean(fmt && HIGHLIGHT_FORMATS.has(fmt));
}

// ---------- Normalization & Date Parsing ----------

function stripBom(str) {
  return String(str || '').replace(/^\uFEFF+/, '');
}

function normSpace(str) {
  return stripSoftHyphens(String(str || ''))
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function foldPunct(str) {
  return stripSoftHyphens(String(str || ''))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[’‘ʼ`´]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/[—–‐‑−]/g, '-')
    .replace(/…/g, '...')
    .toLowerCase();
}

function normMatchKey(str) {
  return foldPunct(str)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeBookTitleForMatch(title) {
  let s = foldPunct(title || '');
  // Strip parenthetical edition tags like "(Penguin Classics)" or "(Kindle Edition)"
  s = s.replace(/\s*\([^)]*(?:edition|classics|annotated|illustr|unabridged|translated|vol\.?|book\s+\d+)[^)]*\)/gi, ' ');
  s = s.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:the|a|an|le|la|les|der|die|das|el|los|las|il|lo)\s+/i, '');
  return s;
}

function stripSubtitle(title) {
  const s = String(title || '').trim();
  const idx = s.search(/\s*(?::|;|\s[—–-]\s)\s*/);
  return idx > 2 ? s.slice(0, idx).trim() : s;
}

function normalizeAuthorTokens(author) {
  let s = String(author || '').trim();
  // Flip "Last, First" -> "First Last" when there is a single comma
  if (/^[^,]+,\s*[^,]+$/.test(s)) {
    const [last, first] = s.split(',').map((p) => p.trim());
    s = `${first} ${last}`;
  }
  return normMatchKey(s).split(' ').filter((w) => w.length >= 2);
}

function makeBookGroupKey(title, author) {
  const t = normMatchKey(title || '') || 'untitled';
  const a = normalizeAuthorTokens(author || '').sort().join(' ');
  const digest = crypto.createHash('sha256').update(`${t}\0${a}`).digest('hex').slice(0, 12);
  return `hb-${digest}`;
}

function makeImportKey({ bookTitle, bookRef, quote, note }) {
  const t = bookRef || normalizeBookTitleForMatch(stripSubtitle(bookTitle || '')); // the name of its book may only come later
  const q = normMatchKey(quote || '');
  const n = normSpace(note || '');
  return (
    'hi-' +
    crypto
      .createHash('sha256')
      .update(`${t}\0${q}\0${n}`)
      .digest('hex')
      .slice(0, 24)
  );
}

function isValidYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatYmd(y, m, d) {
  if (!isValidYmd(y, m, d)) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Month names across Kindle & Readwise locales (all diacritics folded via foldPunct)
const MONTH_MAP = new Map([
  // English
  ['january', 1], ['jan', 1], ['february', 2], ['feb', 2], ['march', 3], ['mar', 3],
  ['april', 4], ['apr', 4], ['may', 5], ['june', 6], ['jun', 6], ['july', 7], ['jul', 7],
  ['august', 8], ['aug', 8], ['september', 9], ['sep', 9], ['sept', 9],
  ['october', 10], ['oct', 10], ['november', 11], ['nov', 11], ['december', 12], ['dec', 12],
  // German
  ['januar', 1], ['janner', 1], ['februar', 2], ['marz', 3], ['maerz', 3], ['mrz', 3],
  ['mai', 5], ['juni', 6], ['juli', 7], ['oktober', 10], ['okt', 10], ['dezember', 12], ['dez', 12],
  // French
  ['janvier', 1], ['janv', 1], ['fevrier', 2], ['fevr', 2], ['fev', 2], ['mars', 3],
  ['avril', 4], ['avr', 4], ['juin', 6], ['juillet', 7], ['juil', 7], ['aout', 8],
  ['septembre', 9], ['octobre', 10], ['novembre', 11], ['decembre', 12],
  // Spanish
  ['enero', 1], ['ene', 1], ['febrero', 2], ['marzo', 3], ['abril', 4], ['abr', 4],
  ['mayo', 5], ['junio', 6], ['julio', 7], ['agosto', 8], ['ago', 8],
  ['septiembre', 9], ['setiembre', 9], ['octubre', 10], ['noviembre', 11], ['diciembre', 12], ['dic', 12],
  // Italian
  ['gennaio', 1], ['gen', 1], ['febbraio', 2], ['aprile', 4], ['maggio', 5], ['mag', 5],
  ['giugno', 6], ['giu', 6], ['luglio', 7], ['lug', 7], ['settembre', 9], ['sett', 9], ['set', 9],
  ['ottobre', 10], ['ott', 10], ['novembre', 11], ['dicembre', 12],
  // Portuguese
  ['janeiro', 1], ['fevereiro', 2], ['marco', 3], ['maio', 5], ['junho', 6],
  ['julho', 7], ['setembro', 9], ['outubro', 10], ['out', 10], ['novembro', 11], ['dezembro', 12],
  // Dutch
  ['januari', 1], ['februari', 2], ['maart', 3], ['mrt', 3], ['mei', 5], ['augustus', 8],
  // Russian (nominative & genitive)
  ['январь', 1], ['января', 1], ['янв', 1], ['февраль', 2], ['февраля', 2], ['фев', 2],
  ['март', 3], ['марта', 3], ['мар', 3], ['апрель', 4], ['апреля', 4], ['апр', 4],
  ['май', 5], ['мая', 5], ['июнь', 6], ['июня', 6], ['июн', 6],
  ['июль', 7], ['июля', 7], ['июл', 7], ['август', 8], ['августа', 8], ['авг', 8],
  ['сентябрь', 9], ['сентября', 9], ['сен', 9], ['сент', 9],
  ['октябрь', 10], ['октября', 10], ['окт', 10],
  ['ноябрь', 11], ['ноября', 11], ['ноя', 11],
  ['декабрь', 12], ['декабря', 12], ['дек', 12],
  // Polish (nominative & genitive)
  ['styczen', 1], ['stycznia', 1], ['sty', 1], ['luty', 2], ['lutego', 2], ['lut', 2],
  ['marzec', 3], ['marca', 3], ['kwiecien', 4], ['kwietnia', 4], ['kwi', 4],
  ['maj', 5], ['maja', 5], ['czerwiec', 6], ['czerwca', 6], ['cze', 6],
  ['lipiec', 7], ['lipca', 7], ['lip', 7], ['sierpien', 8], ['sierpnia', 8], ['sie', 8],
  ['wrzesien', 9], ['wrzesnia', 9], ['wrz', 9], ['pazdziernik', 10], ['pazdziernika', 10], ['paz', 10],
  ['listopad', 11], ['listopada', 11], ['lis', 11], ['grudzien', 12], ['grudnia', 12], ['gru', 12],
  // Turkish
  ['ocak', 1], ['oca', 1], ['subat', 2], ['sub', 2], ['mart', 3], ['nisan', 4], ['nis', 4],
  ['mayis', 5], ['haziran', 6], ['haz', 6], ['temmuz', 7], ['tem', 7],
  ['agustos', 8], ['agu', 8], ['eylul', 9], ['eyl', 9], ['ekim', 10], ['eki', 10],
  ['kasim', 11], ['kas', 11], ['aralik', 12], ['ara', 12],
]);

export function parseReaderDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  // 1. ISO date: 2024-03-15 or 2024/03/15 (with optional T... timestamp)
  let m = /(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/.exec(s);
  if (m) {
    const res = formatYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    if (res) return res;
  }

  // 2. CJK / Korean: 2024年3月15日 or 2024년 3월 15일
  m = /(\d{4})\s*[년年]\s*(\d{1,2})\s*[월月]\s*(\d{1,2})\s*[일日]/.exec(s);
  if (m) {
    const res = formatYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    if (res) return res;
  }

  // Fold accents & lowercase for named-month matching
  const folded = foldPunct(s).replace(/ё/g, 'е').replace(/ı/g, 'i');

  // 3. Day Month Year: "15. März 2024", "15 mars 2024", "15 de marzo de 2024", "15 марта 2024 г."
  m = /\b(\d{1,2})\.?\s+(?:de\s+)?([\p{L}]{3,15})\.?\s+(?:de\s+)?(\d{4})\b/u.exec(folded);
  if (m) {
    const month = MONTH_MAP.get(m[2]);
    if (month) {
      const res = formatYmd(Number(m[3]), month, Number(m[1]));
      if (res) return res;
    }
  }

  // 4. Month Day, Year: "March 15, 2024", "Mar. 15 2024"
  m = /\b([\p{L}]{3,15})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/u.exec(folded);
  if (m) {
    const month = MONTH_MAP.get(m[1]);
    if (month) {
      const res = formatYmd(Number(m[3]), month, Number(m[2]));
      if (res) return res;
    }
  }

  // 5. Numeric DD.MM.YYYY or DD/MM/YYYY (common in European Kindle/CSV)
  m = /\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    if (a > 12) {
      const res = formatYmd(y, b, a);
      if (res) return res;
    } else if (b > 12) {
      const res = formatYmd(y, a, b);
      if (res) return res;
    } else {
      // Dot separator defaults to DD.MM.YYYY; slash defaults to MM/DD/YYYY (US CSV)
      const isDot = m[0].includes('.');
      const res = isDot ? formatYmd(y, b, a) : formatYmd(y, a, b);
      if (res) return res;
    }
  }

  return null;
}

// ---------- Format Detection ----------

function looksLikeKindleClippingsText(text) {
  if (!text || !text.includes('==========')) return false;
  const lines = text.split(/\r?\n/).map((line) => stripBom(line).trim());
  // Every clipping is the book's name, then "- … | …" with the year and the time it was made, an empty line, the words,
  // and a line of "=". A file of clippings begins with one, and after that line comes the next one or nothing. In every
  // language the Kindle writes the year and the time in figures; a page of your own with dashes and bars seldom has both.
  const next = (from) => { while (from < lines.length && !lines[from]) from++; return from; };
  const clippingAt = (i) => !!lines[i] && !/^={8,}$/.test(lines[i]) && /^[-–—](?=.*\|)(?=.*(?:19|20)\d\d)(?=.*\d[:.h]\d\d)/.test(lines[i + 1] || '') && lines[i + 2] === '';
  const first = next(0);
  if (!clippingAt(first)) return false;
  const end = lines.findIndex((line, i) => i > first + 2 && /^={8,}$/.test(line));
  return end > 0 && (next(end + 1) === lines.length || clippingAt(next(end + 1)));
}

function looksLikeKindleHtmlText(text) {
  if (!text || !/<[a-z]/i.test(text)) return false;
  const hasBookTitle = /class\s*=\s*["'][^"']*\bbookTitle\b/i.test(text);
  const hasNotebook = /class\s*=\s*["'][^"']*\b(?:noteHeading|noteText|notebookFor)\b/i.test(text);
  return hasBookTitle && hasNotebook;
}

function looksLikeReadwiseCsvText(text) {
  const firstLine = stripBom(String(text || '')).split(/\r?\n/, 1)[0] || '';
  if (!firstLine.includes(',')) return false;
  const cols = parseCsvRow(firstLine).map((c) => c.trim().toLowerCase());
  const hasHighlight = cols.includes('highlight');
  const hasTitle = cols.includes('book title') || cols.includes('title');
  return hasHighlight && hasTitle;
}

export function detectHighlightFormat(filename = '', buffer = null) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const buf = Buffer.isBuffer(buffer) ? buffer : null;
  const other = buf && readerFormat(filename, buf);
  if (other) return other;

  if (buf && buf.length >= 16 && buf.subarray(0, 16).equals(SQLITE_MAGIC)) {
    return 'kobo-sqlite';
  }
  if (ext === '.sqlite' || ext === '.sqlite3') {
    return 'kobo-sqlite';
  }

  if (buf && buf.length > 0) {
    // Only sample the start for fast format sniffing (up to 64 KB)
    const sampleBuf = buf.length > 65536 ? buf.subarray(0, 65536) : buf;
    const sample = decodeTextBuffer(sampleBuf);
    if (ext === '.csv' || (!ext && sample.includes(','))) {
      if (looksLikeReadwiseCsvText(sample)) return 'readwise-csv';
    }
    if (ext === '.html' || ext === '.htm' || ext === '.xhtml' || /^\s*(?:<!doctype\s+html|<html\b)/i.test(sample)) {
      if (looksLikeKindleHtmlText(sample)) return 'kindle-html';
    }
    if (ext === '.txt' || ext === '') {
      if (looksLikeKindleClippingsText(sample)) return 'kindle-clippings';
    }
  } else if (ext === '.csv') {
    return 'readwise-csv';
  }

  return null;
}

// ---------- 1. Kindle My Clippings.txt Parser ----------

const KINDLE_CLIP_LIMIT_RE =
  /^(?:<)?(?:you have reached the clipping limit|sie haben das clipping-limit|vous avez atteint la limite|has alcanzado el l[íi]mite|hai raggiunto il limite|voc[êe] atingiu o limite|クリップの上限|已达到剪贴上限)/i;

function splitKindleTitleAuthor(headerLine) {
  const clean = stripBom(headerLine || '').trim();
  if (!clean) return { title: '', author: '' };
  // Find trailing balanced (...) for author
  if (clean.endsWith(')')) {
    let depth = 0;
    let start = -1;
    for (let i = clean.length - 1; i >= 0; i--) {
      if (clean[i] === ')') depth++;
      else if (clean[i] === '(') {
        depth--;
        if (depth === 0) {
          start = i;
          break;
        }
      }
    }
    if (start > 0) {
      const title = clean.slice(0, start).trim();
      const author = clean.slice(start + 1, -1).trim();
      if (title && author) {
        return { title, author };
      }
    }
  }
  return { title: clean, author: '' };
}

function classifyKindleMeta(metaLine) {
  const clean = stripBom(metaLine || '').replace(/^[-–—]\s*/, '').trim();
  const parts = clean.split('|').map((p) => p.trim()).filter(Boolean);
  const nonDateParts = parts.filter((p) => !parseReaderDate(p));
  const head = (nonDateParts.length ? nonDateParts.join(' | ') : parts[0]) || clean;
  const foldedHead = foldPunct(head);

  let entryKind = 'highlight';
  if (
    /\b(?:bookmark|lesezeichen|signet|marcador|segnalibro|bladwijzer|закладка|zakladka)\b/i.test(foldedHead) ||
    /ブックマーク|书签|書籤|북마크/.test(head)
  ) {
    entryKind = 'bookmark';
  } else if (
    /\b(?:your note|ihre notiz|votre note|tu nota|su nota|la tua nota|sua nota|uw notitie|twoja notatka|notunuz|note)\b/i.test(foldedHead) ||
    /ваша заметка|заметка/i.test(head) ||
    /メモ|笔记|筆記|메모/.test(head)
  ) {
    entryKind = 'note';
  } else if (
    /\b(?:highlight|markierung|surlignement|subrayado|evidenziazione|destaque|markering|zaznaczenie|vurgunuz)\b/i.test(foldedHead) ||
    /выделенный отрывок/i.test(head) ||
    /ハイライト|标注|標註|하이라이트/.test(head)
  ) {
    entryKind = 'highlight';
  }

  // Extract location range ONLY for pairing adjacent Kindle notes with their highlight (and display metadata)
  let location = '';
  let locStart = null;
  let locEnd = null;
  let pageNum = null;
  let date = null;

  for (const part of parts) {
    const parsedDate = parseReaderDate(part);
    if (parsedDate && !date) {
      date = parsedDate;
      continue;
    }
    const locMatch =
      /(?:location|loc\.?|position|pos\.?|emplacement|posici[óo]n|posizione|posi[çc][ãa]o|localiza[çc][ãa]o|locatie|po[łl]o[żz]enie|в\s*месте|месте|место|位置|위치)\s*(?:no\.?\s*)?#?\s*(\d+)(?:\s*[-–—]\s*(\d+))?/i.exec(part) ||
      /(\d+)(?:\s*[-–—]\s*(\d+))?\s*konum\w*/i.exec(part) ||
      /#(\d+)(?:\s*[-–—]\s*(\d+))?/.exec(part);
    if (locMatch) {
      locStart = Number(locMatch[1]);
      let rawEnd = locMatch[2] ? Number(locMatch[2]) : locStart;
      // Handle older Kindle shorthand like "180-85" meaning "180-185"
      if (locMatch[2] && rawEnd < locStart && locMatch[2].length < locMatch[1].length) {
        const prefix = locMatch[1].slice(0, locMatch[1].length - locMatch[2].length);
        rawEnd = Number(prefix + locMatch[2]);
      }
      locEnd = rawEnd;
      location = locMatch[0].trim();
    }
    const pageMatch =
      /(?:page|seite|p[áa]gina|pagina|страница|strona|sayfa|ページ|页|頁|페이지)\s*(\d+(?:[-–]\d+)?)/i.exec(part) ||
      /(\d+)\s*(?:ページ|页|頁)/.exec(part);
    if (pageMatch) {
      pageNum = pageMatch[1];
      if (!location) location = pageMatch[0].trim();
    }
  }

  return { entryKind, location, locStart, locEnd, pageNum, date };
}

function locationsContain(hl, note) {
  if (hl.locStart != null && note.locStart != null) {
    const hlEnd = hl.locEnd ?? hl.locStart;
    const nEnd = note.locEnd ?? note.locStart;
    return note.locStart >= hl.locStart && nEnd <= hlEnd;
  }
  return false;
}

function locationDistance(hl, note) {
  if (hl.locStart != null && note.locStart != null) {
    const hlEnd = hl.locEnd ?? hl.locStart;
    const nEnd = note.locEnd ?? note.locStart;
    if (note.locStart >= hl.locStart && nEnd <= hlEnd) return 0;
    if (nEnd < hl.locStart) return hl.locStart - nEnd;
    if (note.locStart > hlEnd) return note.locStart - hlEnd;
    return 0;
  }
  return Infinity;
}

function locationsOverlapOrNear(a, b) {
  if (a.locStart != null && b.locStart != null) {
    return locationDistance(a, b) <= 5;
  }
  if (a.pageNum && b.pageNum && a.pageNum === b.pageNum) {
    return true;
  }
  return false;
}

export function parseKindleClippings(rawText) {
  const text = stripBom(rawText || '').replace(/\r\n?/g, '\n');
  const rawEntries = text.split(/^={8,}\s*$/m);
  const parsed = [];

  for (const chunk of rawEntries) {
    const lines = chunk
      .split('\n')
      .map((l) => stripBom(l));
    // Trim leading/trailing empty lines
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length < 2) continue;

    const titleLine = lines[0].trim();
    const metaLine = lines[1].trim();
    if (!/^[-–—]\s*/.test(metaLine) || !metaLine.includes('|')) continue;

    const { title, author } = splitKindleTitleAuthor(titleLine);
    const meta = classifyKindleMeta(metaLine);
    // Body lines start after the blank line following metadata (or line 2 if no blank line)
    let bodyStart = 2;
    while (bodyStart < lines.length && !lines[bodyStart].trim()) bodyStart++;
    const body = lines.slice(bodyStart).join('\n').trim();

    if (meta.entryKind === 'bookmark' && !body) continue;
    if (KINDLE_CLIP_LIMIT_RE.test(body)) continue;
    if (!body) continue;

    parsed.push({
      bookTitle: title,
      bookAuthor: author,
      entryKind: meta.entryKind,
      text: body,
      date: meta.date,
      location: meta.location,
      locStart: meta.locStart,
      locEnd: meta.locEnd,
      pageNum: meta.pageNum,
    });
  }

  // Pair notes with their adjacent highlight and collapse Kindle highlight re-adjustments
  const out = [];
  for (let i = 0; i < parsed.length; i++) {
    const cur = parsed[i];
    const curBookKey = makeBookGroupKey(cur.bookTitle, cur.bookAuthor);

    if (cur.entryKind === 'note') {
      // Collect candidate highlights from the same book: up to 3 recent previous highlights and the immediate next highlight.
      // An exact containing location match (in either direction) always wins over a near match. The file only grows at
      // its end: a note written days later stands far below its highlight, which is any earlier one at its very place.
      const next = i + 1 < parsed.length ? parsed[i + 1] : null;
      const nextSame =
        next &&
        next.entryKind === 'highlight' &&
        makeBookGroupKey(next.bookTitle, next.bookAuthor) === curBookKey
          ? next
          : null;

      let bestTarget = null; // { kind: 'prev' | 'next', item, rank, dist }
      const consider = (kind, item) => {
        if (!item) return;
        const exact = locationsContain(item, cur);
        const near = !exact && locationsOverlapOrNear(item, cur);
        if (!exact && !near) return;
        const dist = locationDistance(item, cur);
        const rank = exact ? 0 : dist <= 5 ? 1 : 2; // exact > near location > page-only
        if (
          !bestTarget ||
          rank < bestTarget.rank ||
          (rank === bestTarget.rank && dist < bestTarget.dist)
        ) {
          bestTarget = { kind, item, rank, dist };
        }
      };

      const samePage = [];
      for (let j = out.length - 1; j >= 0; j--) {
        const prev = out[j];
        if (prev._bookKey !== curBookKey || !prev.quote) continue;
        if (j >= out.length - 3 || locationsContain(prev, cur)) consider('prev', prev);
        else if (locationDistance(prev, cur) === Infinity && locationsOverlapOrNear(prev, cur)) samePage.push(prev);
      }
      if (!bestTarget && samePage.length === 1) consider('prev', samePage[0]); // a page says which only when it has one
      if (nextSame) {
        consider('next', nextSame);
      }

      if (bestTarget) {
        if (bestTarget.kind === 'prev') {
          bestTarget.item.note = bestTarget.item.note
            ? `${bestTarget.item.note}\n\n${cur.text}`
            : cur.text;
          bestTarget.item.kind = 'note';
        } else {
          bestTarget.item._pendingNote = bestTarget.item._pendingNote
            ? `${bestTarget.item._pendingNote}\n\n${cur.text}`
            : cur.text;
        }
      } else {
        out.push({
          source: 'kindle',
          kind: 'note',
          bookTitle: cur.bookTitle,
          bookAuthor: cur.bookAuthor,
          quote: '',
          note: cur.text,
          date: cur.date,
          location: cur.location,
          locStart: cur.locStart,
          locEnd: cur.locEnd,
          pageNum: cur.pageNum,
          _bookKey: curBookKey,
        });
      }
      continue;
    }

    // Check if this highlight is an adjusted re-highlight of the previous entry at the same location
    const prev = out[out.length - 1];
    if (prev && prev._bookKey === curBookKey && prev.quote && locationsOverlapOrNear(prev, cur)) {
      const prevNorm = normMatchKey(prev.quote);
      const curNorm = normMatchKey(cur.text);
      if (prevNorm && curNorm && curNorm.includes(prevNorm) && curNorm.length > prevNorm.length) {
        prev.quote = cur.text;
        prev.locStart = cur.locStart ?? prev.locStart;
        prev.locEnd = cur.locEnd ?? prev.locEnd;
        if (cur.location) prev.location = cur.location;
        if (cur.date) prev.date = cur.date;
        if (cur._pendingNote) {
          prev.note = prev.note ? `${prev.note}\n\n${cur._pendingNote}` : cur._pendingNote;
          prev.kind = 'note';
        }
        continue;
      }
      if (prevNorm && curNorm && prevNorm === curNorm) {
        if (cur._pendingNote) {
          prev.note = prev.note ? `${prev.note}\n\n${cur._pendingNote}` : cur._pendingNote;
          prev.kind = 'note';
        }
        continue;
      }
    }

    out.push({
      source: 'kindle',
      kind: cur._pendingNote ? 'note' : 'highlight',
      bookTitle: cur.bookTitle,
      bookAuthor: cur.bookAuthor,
      quote: cur.text,
      note: cur._pendingNote || '',
      date: cur.date,
      location: cur.location,
      locStart: cur.locStart,
      locEnd: cur.locEnd,
      pageNum: cur.pageNum,
      _bookKey: curBookKey,
    });
  }

  return out.map(({ _bookKey, locStart, locEnd, pageNum, ...item }) => item);
}

// ---------- 2. Kindle HTML Notebook Export Parser ----------

function getClassList(node) {
  if (!node || !node.attribs || typeof node.attribs.class !== 'string') return [];
  return node.attribs.class.trim().split(/\s+/).filter(Boolean);
}

function nodeText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (!Array.isArray(node.children)) return '';
  let out = '';
  for (const child of node.children) {
    if (child.type === 'tag' && child.name === 'br') out += '\n';
    else out += nodeText(child);
  }
  return out;
}

export function parseKindleHtml(rawHtml) {
  // Some Kindle programs close these two the wrong way round: <h3 class="noteHeading">…</div><div class="noteText">…</h3>.
  const doc = parseDocument(stripBom(rawHtml || '')
    .replace(/(<h3\b[^>]*\bnoteHeading\b[^>]*>(?:(?!<\/?(?:h3|div)\b)[\s\S])*)<\/div>/gi, '$1</h3>')
    .replace(/(<div\b[^>]*\bnoteText\b[^>]*>(?:(?!<\/?(?:h3|div)\b)[\s\S])*)<\/h3>/gi, '$1</div>'));
  assertSafeDomDepth(doc);

  let bookTitle = '';
  let bookAuthor = '';
  const rawItems = [];
  let pendingHeading = null;

  function walk(node) {
    if (!node) return;
    if (node.type === 'tag') {
      const classes = getClassList(node);
      if (classes.includes('bookTitle') && !bookTitle) {
        bookTitle = normSpace(nodeText(node));
        return;
      }
      if (classes.includes('authors') && !bookAuthor) {
        bookAuthor = normSpace(nodeText(node));
        return;
      }
      if (classes.includes('noteHeading')) {
        pendingHeading = normSpace(nodeText(node));
        return;
      }
      if (classes.includes('noteText')) {
        const text = stripSoftHyphens(nodeText(node)).replace(/\r\n?/g, '\n').trim();
        const heading = pendingHeading || '';
        pendingHeading = null;
        if (text) {
          const folded = foldPunct(heading);
          let entryKind = 'highlight';
          if (
            /^\s*(?:bookmark|lesezeichen|signet|marcador|segnalibro|ブックマーク|书签)/i.test(folded)
          ) {
            entryKind = 'bookmark';
          } else if (
            /^\s*(?:note|notiz|nota|notitie|notatka|заметка|メモ|笔记|메모)\b/i.test(folded) ||
            /^(?:メモ|笔记|筆記|메모)/.test(heading)
          ) {
            entryKind = 'note';
          }
          const locMatch =
            /(?:location|loc\.?|position|pos\.?|emplacement|posici[óo]n|posizione|位置|위치)\s*#?\s*(\d+)(?:\s*[-–—]\s*(\d+))?/i.exec(heading);
          const pageMatch =
            /(?:page|seite|p[áa]gina|pagina|ページ|页)\s*(\d+(?:[-–]\d+)?)/i.exec(heading);
          const locStart = locMatch ? Number(locMatch[1]) : null;
          const locEnd = locMatch && locMatch[2] ? Number(locMatch[2]) : locStart;
          const location = locMatch ? locMatch[0].trim() : pageMatch ? pageMatch[0].trim() : '';
          const date = parseReaderDate(heading);

          if (entryKind !== 'bookmark') {
            rawItems.push({
              entryKind,
              text,
              location,
              locStart,
              locEnd,
              pageNum: pageMatch ? pageMatch[1] : null,
              date,
            });
          }
        }
        return;
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child);
    }
  }

  walk(doc);

  const out = [];
  for (const cur of rawItems) {
    if (cur.entryKind === 'note') {
      const prev = out[out.length - 1];
      if (prev && prev.quote && (locationsOverlapOrNear(prev, cur) || (!cur.location && !prev.note))) {
        prev.note = prev.note ? `${prev.note}\n\n${cur.text}` : cur.text;
        prev.kind = 'note';
        continue;
      }
      out.push({
        source: 'kindle',
        kind: 'note',
        bookTitle,
        bookAuthor,
        quote: '',
        note: cur.text,
        date: cur.date,
        location: cur.location,
        locStart: cur.locStart,
        locEnd: cur.locEnd,
        pageNum: cur.pageNum,
      });
      continue;
    }

    out.push({
      source: 'kindle',
      kind: 'highlight',
      bookTitle,
      bookAuthor,
      quote: cur.text,
      note: '',
      date: cur.date,
      location: cur.location,
      locStart: cur.locStart,
      locEnd: cur.locEnd,
      pageNum: cur.pageNum,
    });
  }

  return out.map(({ locStart, locEnd, pageNum, ...item }) => item);
}

// ---------- 3. Kobo KoboReader.sqlite Parser (Always Reads a Copy!) ----------

async function readKoboFromCopiedPath(copyDbPath) {
  let db = null;
  try {
    db = new DatabaseSync(copyDbPath, { readOnly: true });
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => String(r.name || ''))
    );

    if (!tables.has('Bookmark')) {
      throw httpError(400, 'This SQLite file does not contain Kobo highlights.');
    }

    const bookmarkCols = new Set(
      db
        .prepare('PRAGMA table_info(Bookmark)')
        .all()
        .map((r) => String(r.name || ''))
    );
    if (!bookmarkCols.has('Text') && !bookmarkCols.has('Annotation')) {
      throw httpError(400, 'This SQLite file does not contain Kobo highlights.');
    }

    const col = (name) => (bookmarkCols.has(name) ? name : 'NULL');
    const hiddenFilter = bookmarkCols.has('Hidden')
      ? "WHERE (Hidden IS NULL OR LOWER(CAST(Hidden AS TEXT)) NOT IN ('true', '1'))"
      : '';

    const rows = db
      .prepare(
        `SELECT
          ${col('BookmarkID')} AS BookmarkID,
          ${col('VolumeID')} AS VolumeID,
          ${col('ContentID')} AS ContentID,
          ${col('Text')} AS Text,
          ${col('Annotation')} AS Annotation,
          ${col('DateCreated')} AS DateCreated,
          ${col('DateModified')} AS DateModified,
          ${col('Type')} AS Type,
          ${col('ChapterProgress')} AS ChapterProgress
        FROM Bookmark
        ${hiddenFilter}`
      )
      .all();

    // Build book metadata map from Kobo's `content` table if present
    const booksByVol = new Map();
    if (tables.has('content')) {
      const contentCols = new Set(
        db
          .prepare('PRAGMA table_info(content)')
          .all()
          .map((r) => String(r.name || ''))
      );
      const cCol = (name) => (contentCols.has(name) ? name : 'NULL');
      const contentRows = db
        .prepare(
          `SELECT
            ${cCol('ContentID')} AS ContentID,
            ${cCol('BookID')} AS BookID,
            ${cCol('ContentType')} AS ContentType,
            ${cCol('Title')} AS Title,
            ${cCol('BookTitle')} AS BookTitle,
            ${cCol('Attribution')} AS Attribution
          FROM content`
        )
        .all();

      for (const cr of contentRows) {
        const cid = cr.ContentID ? String(cr.ContentID) : '';
        const bid = cr.BookID ? String(cr.BookID) : '';
        const isBookRow = String(cr.ContentType || '') === '6';
        const title = String(isBookRow ? (cr.Title || cr.BookTitle || '') : (cr.BookTitle || cr.Title || '')).trim();
        const author = String(cr.Attribution || '').trim();
        if (!title) continue;

        const record = { title, author, isBookRow };
        for (const key of [cid, bid]) {
          if (!key) continue;
          const prev = booksByVol.get(key);
          if (!prev || (isBookRow && !prev.isBookRow) || (!prev.author && author)) {
            booksByVol.set(key, record);
          }
        }
      }
    }

    const out = [];
    for (const r of rows) {
      const quote = stripSoftHyphens(String(r.Text || '')).replace(/\r\n?/g, '\n').trim();
      const note = String(r.Annotation || '').replace(/\r\n?/g, '\n').trim();
      if (!quote && !note) continue;

      const volId = r.VolumeID ? String(r.VolumeID) : '';
      const contentId = r.ContentID ? String(r.ContentID) : '';
      const contentBase = contentId.split('#')[0];
      const bookInfo =
        booksByVol.get(volId) ||
        booksByVol.get(contentId) ||
        booksByVol.get(contentBase) ||
        null;

      const fallbackTitle = volId
        ? path.basename(volId.replace(/^file:\/\//i, ''), path.extname(volId))
        : '';
      const bookTitle = bookInfo ? bookInfo.title : fallbackTitle;
      const bookAuthor = bookInfo ? bookInfo.author : '';
      const date = parseReaderDate(r.DateCreated) || parseReaderDate(r.DateModified) || null;

      out.push({
        source: 'kobo',
        kind: note ? 'note' : 'highlight',
        bookTitle,
        bookAuthor,
        quote,
        note,
        date,
        location: '',
      });
    }

    return out;
  } catch (err) {
    if (err && typeof err.statusCode === 'number') throw err;
    throw httpError(400, 'Could not read this Kobo database. Check that it is not damaged.');
  } finally {
    if (db) {
      try {
        db.close();
      } catch {}
    }
  }
}

export const parseKoboSqliteBuffer = (buffer, sourcePath = null) => fromCopy(buffer, sourcePath, readKoboFromCopiedPath);

async function fromCopy(buffer, sourcePath, read) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-kobo-'));
  const copyPath = path.join(tmpDir, 'KoboReader.sqlite');
  try {
    let copiedFromPath = false;
    if (sourcePath) {
      // Copy original file (and any non-symlink WAL/SHM sidecars) to temp dir — NEVER open the device's file directly!
      try {
        await fs.copyFile(sourcePath, copyPath);
        copiedFromPath = true;
        for (const suffix of ['-wal', '-shm']) {
          const sidecar = `${sourcePath}${suffix}`;
          try {
            const lst = await fs.lstat(sidecar);
            if (lst.isFile() && !lst.isSymbolicLink()) {
              await fs.copyFile(sidecar, `${copyPath}${suffix}`);
            }
          } catch (err) {
            if (!err || err.code !== 'ENOENT') throw err;
          }
        }
      } catch (err) {
        if (!buffer || !buffer.length) throw err;
      }
    }
    if (!copiedFromPath) {
      await fs.writeFile(copyPath, buffer);
    }
    return await read(copyPath);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- 4. Readwise CSV Parser (RFC 4180) ----------

function parseCsvRow(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function parseCsvTable(text) {
  const src = stripBom(text || '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim().length > 0)) rows.push(row);
  }
  return rows;
}

export function parseReadwiseCsv(rawText) {
  const rows = parseCsvTable(rawText);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (names) => {
    for (const n of names) {
      const pos = headers.indexOf(n);
      if (pos !== -1) return pos;
    }
    return -1;
  };

  const iHighlight = idx(['highlight', 'text', 'quote']);
  const iTitle = idx(['book title', 'title']);
  const iAuthor = idx(['book author', 'author']);
  const iNote = idx(['note', 'notes']);
  const iLocation = idx(['location']);
  const iDate = idx(['highlighted at', 'date', 'created at']);
  const tagCols = ['highlight tags', 'tags', 'document tags']
    .map((n) => headers.indexOf(n))
    .filter((pos) => pos !== -1);

  if (iHighlight === -1 || iTitle === -1) {
    throw httpError(400, 'This CSV does not match Readwise highlight columns.');
  }

  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const quote = stripSoftHyphens(String(cols[iHighlight] || '')).replace(/\r\n?/g, '\n').trim();
    const note = iNote >= 0 ? String(cols[iNote] || '').replace(/\r\n?/g, '\n').trim() : '';
    if (!quote && !note) continue;

    const bookTitle = String(cols[iTitle] || '').trim();
    const bookAuthor = iAuthor >= 0 ? String(cols[iAuthor] || '').trim() : '';
    const location = iLocation >= 0 ? String(cols[iLocation] || '').trim() : '';
    const date = iDate >= 0 ? parseReaderDate(cols[iDate]) : null;
    const motifSet = new Set();
    for (const tc of tagCols) {
      const rawTags = String(cols[tc] || '').trim();
      if (!rawTags) continue;
      for (const t of rawTags.split(',')) {
        const cleanTag = t.trim();
        if (cleanTag) motifSet.add(cleanTag);
      }
    }
    const motifs = [...motifSet];

    out.push({
      source: 'readwise',
      kind: note ? 'note' : 'highlight',
      bookTitle,
      bookAuthor,
      quote,
      note,
      date,
      location,
      ...(motifs.length ? { motifs } : {}),
    });
  }

  return out;
}

// ---------- Word-Based Passage Placement (Never by Location Number!) ----------

function blockPlainText(block) {
  if (!block) return '';
  if (Array.isArray(block.lines)) {
    return block.lines.map((l) => (typeof l === 'string' ? l : l.text || '')).join('\n');
  }
  return String(block.text || '');
}

/**
 * Build a folded-character string with a 1:1 map back to UTF-16 indices in `raw`.
 * Folds case, diacritics, smart quotes, dashes, soft hyphens, and collapses whitespace.
 * Groups base code points with following combining marks (such as NFD Japanese dakuten)
 * before NFC recombination so decomposed and precomposed text fold identically.
 */
function buildFoldedIndex(raw) {
  const str = String(raw || '');
  let norm = '';
  const mapStart = [];
  const mapEnd = [];
  let prevWasSpace = true;

  for (let i = 0; i < str.length;) {
    const start = i;
    const cp = str.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
    // Absorb any following combining marks into the same character cluster
    while (i < str.length) {
      const nextCp = str.codePointAt(i);
      const nextCh = String.fromCodePoint(nextCp);
      if (/\p{M}/u.test(nextCh)) {
        i += nextCp > 0xffff ? 2 : 1;
      } else {
        break;
      }
    }
    const cluster = str.slice(start, i);
    if (cluster === '\u00AD') continue; // skip soft hyphens
    if (/^\s+$/u.test(cluster)) {
      if (!prevWasSpace && norm.length > 0) {
        norm += ' ';
        mapStart.push(start);
        mapEnd.push(i);
        prevWasSpace = true;
      }
      continue;
    }

    let folded = cluster
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .normalize('NFC')
      .replace(/[’‘ʼ`´]/g, "'")
      .replace(/[“”„«»]/g, '"')
      .replace(/[—–‐‑−]/g, '-')
      .replace(/…/g, '...')
      .toLowerCase();
    if (!folded) continue;
    for (let k = 0; k < folded.length; k++) {
      norm += folded[k];
      mapStart.push(start);
      mapEnd.push(i);
    }
    prevWasSpace = false;
  }

  while (norm.endsWith(' ')) {
    norm = norm.slice(0, -1);
    mapStart.pop();
    mapEnd.pop();
  }

  return { norm, mapStart, mapEnd };
}

/**
 * Tokenize `raw` into normalized alphanumeric words with exact UTF-16 [start, end) spans.
 */
function tokenizeWithSpans(raw) {
  const str = String(raw || '');
  const tokens = [];
  const re = /[\p{L}\p{N}\u00AD]+/gu;
  let m;
  while ((m = re.exec(str))) {
    const word = foldPunct(m[0]).replace(/[^\p{L}\p{N}]+/gu, '');
    if (!word) continue;
    tokens.push({ word, start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

function yieldLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

const UNSPACED_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const HANGUL_CHAR_RE = /\p{Script=Hangul}/u;
const UNSPACED_OR_HANGUL_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function findQuoteInBlock(blockText, quote, { allowFuzzy = true, qFold = null, qToks = null } = {}) {
  if (!blockText || !quote) return null;

  // Pass 1: exact normalized string match (smart quotes, dashes, diacritics, whitespace folded)
  // Respect word boundaries on space-delimited scripts so short highlights like "war" do not land inside "toward",
  // while allowing Chinese/Japanese substrings and Korean phrases ending before an attached particle.
  const isWordChar = (ch) => Boolean(ch && /[\p{L}\p{N}]/u.test(ch));
  const bFold = buildFoldedIndex(blockText);
  const qf = qFold || buildFoldedIndex(quote);
  if (qf.norm.length >= 2) {
    const firstCh = qf.norm[0];
    const lastCh = qf.norm[qf.norm.length - 1];
    const startsWord = isWordChar(firstCh);
    const endsWord = isWordChar(lastCh);
    const firstUnspaced = UNSPACED_SCRIPT_RE.test(firstCh);
    const lastUnspaced = UNSPACED_SCRIPT_RE.test(lastCh);
    const lastHangul = HANGUL_CHAR_RE.test(lastCh);
    let from = 0;
    while (from <= bFold.norm.length - qf.norm.length) {
      const idx = bFold.norm.indexOf(qf.norm, from);
      if (idx === -1) break;
      const start = bFold.mapStart[idx];
      const end = bFold.mapEnd[idx + qf.norm.length - 1];
      const prevCh = start > 0 ? blockText[start - 1] : '';
      const nextCh = end < blockText.length ? blockText[end] : '';
      const leftOk =
        !startsWord ||
        !prevCh ||
        !isWordChar(prevCh) ||
        firstUnspaced ||
        UNSPACED_SCRIPT_RE.test(prevCh);
      const rightOk =
        !endsWord ||
        !nextCh ||
        !isWordChar(nextCh) ||
        lastUnspaced ||
        UNSPACED_SCRIPT_RE.test(nextCh) ||
        (lastHangul && HANGUL_CHAR_RE.test(nextCh) && qf.norm.length >= 2);
      if (leftOk && rightOk) {
        return { start, end, score: 1.0, matchedQuote: blockText.slice(start, end), fuzzy: false };
      }
      from = idx + 1;
    }
  }

  // Pass 2: punctuation-insensitive exact word sequence match
  const qt = qToks || tokenizeWithSpans(quote);
  if (qt.length === 0) return null;
  const bToks = tokenizeWithSpans(blockText);
  if (bToks.length >= qt.length) {
    const firstWord = qt[0].word;
    for (let i = 0; i <= bToks.length - qt.length; i++) {
      if (bToks[i].word !== firstWord) continue;
      let match = true;
      for (let k = 1; k < qt.length; k++) {
        if (bToks[i + k].word !== qt[k].word) {
          match = false;
          break;
        }
      }
      if (match) {
        const start = bToks[i].start;
        const end = bToks[i + qt.length - 1].end;
        return { start, end, score: 0.98, matchedQuote: blockText.slice(start, end), fuzzy: false };
      }
    }
  }

  // Pass 4 (ONLY in title-matched books, for long quotes >= 8 words): tolerant fuzzy word-window match
  if (allowFuzzy && qt.length >= 8 && bToks.length >= Math.floor(qt.length * 0.8)) {
    const qSet = new Set(qt.map((t) => t.word));
    const headAnchor = qt[0].word;
    const headAlt = qt[1].word;
    const tailAnchor = qt[qt.length - 1].word;
    const tailAlt = qt[qt.length - 2].word;
    const minLen = Math.max(6, Math.floor(qt.length * 0.82));
    const maxLen = Math.ceil(qt.length * 1.18);

    let best = null;
    for (let i = 0; i < bToks.length; i++) {
      if (bToks[i].word !== headAnchor && bToks[i].word !== headAlt) continue;
      const startOff = bToks[i].word === headAnchor ? i : Math.max(0, i - 1);
      for (let len = minLen; len <= maxLen && startOff + len <= bToks.length; len++) {
        const endIdx = startOff + len - 1;
        const lastW = bToks[endIdx].word;
        if (lastW !== tailAnchor && lastW !== tailAlt) continue;
        let hits = 0;
        const seen = new Set();
        for (let k = startOff; k <= endIdx; k++) {
          const w = bToks[k].word;
          if (qSet.has(w) && !seen.has(w)) {
            hits++;
            seen.add(w);
          }
        }
        const ratio = hits / qSet.size;
        if (ratio >= 0.85 && (!best || ratio > best.score)) {
          const start = bToks[startOff].start;
          const end = bToks[endIdx].end;
          best = { start, end, score: ratio, matchedQuote: blockText.slice(start, end), fuzzy: true };
        }
      }
    }
    if (best) return best;
  }

  return null;
}

function fastWordSet(foldedStr) {
  const words = new Set();
  const re = /[\p{L}\p{N}]+/gu;
  let m;
  while ((m = re.exec(foldedStr))) {
    words.add(m[0]);
  }
  return words;
}

function chapterWordCoverage(wordSet, qUniqueWords) {
  if (qUniqueWords.length === 0) return 0;
  let hits = 0;
  for (let i = 0; i < qUniqueWords.length; i++) {
    if (wordSet.has(qUniqueWords[i])) hits++;
  }
  return hits / qUniqueWords.length;
}

function findQuoteInChapters(workIndex, quote, { allowFuzzy = true } = {}) {
  if (!quote || !quote.trim() || !workIndex || !workIndex.chapters.length) return null;

  const qFold = buildFoldedIndex(String(quote).normalize('NFC'));
  const qToks = tokenizeWithSpans(quote);
  if (qToks.length === 0 && qFold.norm.length < 2) return null;

  const qUniqueWords = [...new Set(qToks.map((t) => t.word))];
  const isUnspacedOrHangul = UNSPACED_OR_HANGUL_RE.test(qFold.norm);
  const latinWordCount = qUniqueWords.filter((w) => !UNSPACED_OR_HANGUL_RE.test(w)).length;
  const isMixedWithLatin = isUnspacedOrHangul && latinWordCount >= 3;
  const canFuzzy = allowFuzzy && qToks.length >= 8 && (!isUnspacedOrHangul || isMixedWithLatin);

  // Work-level fast reject:
  // - For space-delimited scripts: O(k) word-set lookup skips absent books in microseconds.
  // - For CJK/Hangul/unspaced scripts: check folded chapter text directly so substrings & particles match cleanly.
  if (!isUnspacedOrHangul && qUniqueWords.length > 0) {
    if (canFuzzy) {
      if (chapterWordCoverage(workIndex.workWordSet, qUniqueWords) < 0.82) return null;
    } else {
      for (let i = 0; i < qUniqueWords.length; i++) {
        if (!workIndex.workWordSet.has(qUniqueWords[i])) return null;
      }
    }
  }

  // Pick rarest/longest anchor word from the quote for fast per-block prefiltering
  const anchorWord = qUniqueWords.reduce((best, w) => (w.length > best.length ? w : best), '');
  const quoteLines = String(quote).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const firstLineFold = quoteLines.length > 1 ? buildFoldedIndex(quoteLines[0].normalize('NFC')).norm : '';

  let bestFuzzy = null;
  const fuzzyChapters = [];

  for (const ch of workIndex.chapters) {
    if (isUnspacedOrHangul) {
      const exactInCh = qFold.norm.length >= 2 && ch.foldedAll.includes(qFold.norm);
      if (!exactInCh) {
        // Because ch.foldedAll joins blocks with ' ' (matching qFold.norm), any exact single-block or
        // multi-block CJK/Korean quote is already a substring of ch.foldedAll. Only allow word-coverage
        // fallback for mixed Latin+CJK quotes where punctuation may differ.
        const hasLatinMatch = isMixedWithLatin && chapterWordCoverage(ch.wordSet, qUniqueWords) >= 0.8;
        if (!hasLatinMatch) continue;
      }
    } else if (qUniqueWords.length > 0) {
      let allPresent = true;
      for (let i = 0; i < qUniqueWords.length; i++) {
        if (!ch.wordSet.has(qUniqueWords[i])) {
          allPresent = false;
          break;
        }
      }
      if (!allPresent) {
        if (canFuzzy && chapterWordCoverage(ch.wordSet, qUniqueWords) >= 0.85) {
          fuzzyChapters.push(ch);
        }
        continue;
      }
    }

    // Exact candidate chapter: check individual blocks (skipping blocks lacking the anchor!)
    for (let bi = 0; bi < ch.blocks.length; bi++) {
      const b = ch.blocks[bi];
      if (!b.rawText) continue;
      if (isUnspacedOrHangul) {
        const hasExact = qFold.norm.length >= 2 && b.folded.includes(qFold.norm);
        const hasAnchor = Boolean(anchorWord && b.folded.includes(anchorWord));
        if (!hasExact && (!isMixedWithLatin || !hasAnchor)) continue;
      } else if (anchorWord && !b.folded.includes(anchorWord)) {
        continue;
      }
      const hit = findQuoteInBlock(b.rawText, quote, { allowFuzzy: false, qFold, qToks });
      if (hit) {
        return {
          textId: ch.id,
          target: b.id,
          start: hit.start,
          end: hit.end,
          quote: hit.matchedQuote,
          score: hit.score,
          fuzzy: Boolean(hit.fuzzy),
        };
      }
    }

    // Pass 3: multi-paragraph highlight spanning consecutive blocks inside this candidate chapter
    if (qToks.length >= 5 || (isUnspacedOrHangul && qFold.norm.length >= 4)) {
      const firstProbe = isUnspacedOrHangul ? '' : qToks[0]?.word;
      for (let bi = 0; bi < ch.blocks.length - 1; bi++) {
        const b0 = ch.blocks[bi];
        if (!b0.rawText) continue;
        if (isUnspacedOrHangul) {
          // Fast zero-allocation filter on already-folded blocks before joining/re-folding raw text:
          // for multi-line quotes, block 0 must end with the whole first line; otherwise check folded concat.
          if (firstLineFold && !b0.folded.endsWith(firstLineFold)) continue;
        } else if (firstProbe && !b0.folded.includes(firstProbe)) {
          continue;
        }
        const pieces = [b0.rawText];
        let foldedConcat = b0.folded;
        for (let k = 1; k < 4 && bi + k < ch.blocks.length; k++) {
          const nextB = ch.blocks[bi + k];
          if (!nextB.rawText) break;
          pieces.push(nextB.rawText);
          foldedConcat += ' ' + nextB.folded;
          if (isUnspacedOrHangul && !isMixedWithLatin && !foldedConcat.includes(qFold.norm)) continue;
          const joined = pieces.join('\n');
          const hit = findQuoteInBlock(joined, quote, { allowFuzzy: false, qFold, qToks });
          if (hit && hit.score >= 0.95 && hit.start < b0.rawText.length) {
            const endInFirst = Math.min(b0.rawText.length, hit.end);
            return {
              textId: ch.id,
              target: b0.id,
              start: hit.start,
              end: endInFirst,
              quote: b0.rawText.slice(hit.start, endInFirst),
              fullQuote: normSpace(quote),
              score: hit.score,
              fuzzy: false,
            };
          }
        }
      }
    }

    if (canFuzzy) fuzzyChapters.push(ch);
  }

  // Fuzzy pass ONLY on title-matched books when exact & multi-block passes did not match
  if (canFuzzy && fuzzyChapters.length > 0) {
    const headAnchor = qToks[0].word;
    const headAlt = qToks[1].word;
    const tailAnchor = qToks[qToks.length - 1].word;
    const tailAlt = qToks[qToks.length - 2].word;
    for (const ch of fuzzyChapters) {
      for (let bi = 0; bi < ch.blocks.length; bi++) {
        const b = ch.blocks[bi];
        if (!b.rawText) continue;
        if (!b.folded.includes(headAnchor) && !b.folded.includes(headAlt)) continue;
        if (!b.folded.includes(tailAnchor) && !b.folded.includes(tailAlt)) continue;
        const hit = findQuoteInBlock(b.rawText, quote, { allowFuzzy: true, qFold, qToks });
        if (hit && (!bestFuzzy || hit.score > bestFuzzy.score)) {
          bestFuzzy = {
            textId: ch.id,
            target: b.id,
            start: hit.start,
            end: hit.end,
            quote: hit.matchedQuote,
            score: hit.score,
            fuzzy: Boolean(hit.fuzzy),
          };
        }
      }
    }
  }

  return bestFuzzy;
}

const WORD_VOL = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12',
  first: '1', second: '2', third: '3', fourth: '4', fifth: '5', sixth: '6',
};

function romanToNumber(raw) {
  const s = String(raw || '').toLowerCase();
  if (!/^[ivxlc]+$/.test(s)) return null;
  const vals = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = vals[s[i]], next = vals[s[i + 1]] || 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total <= 100 ? String(total) : null;
}

function extractVolumeMarkers(title) {
  // Ignore parenthetical edition/series tags (e.g. "(Saga Book 1)") so differing series labels don't block matching
  const s = foldPunct(title || '').replace(/\([^)]*\)/g, ' ');
  const out = [];
  const re = /(?:^|[\s:;—–,-])(?:#\s*(\d+)|(?:vol(?:ume)?|book|part|tome|series|no)(?:\.\s*|\s+)(?:the\s+)?(\d+|(?:x{0,3}(?:ix|iv|v?i{0,3}))|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|first|second|third|fourth|fifth|sixth))(?=$|[\s:;—–,.)\]])/gi;
  let m;
  while ((m = re.exec(s))) {
    const raw = (m[1] || m[2] || '').toLowerCase();
    if (!raw) continue;
    if (/^\d+$/.test(raw)) out.push(String(Number(raw)));
    else if (WORD_VOL[raw]) out.push(WORD_VOL[raw]);
    else {
      const r = romanToNumber(raw);
      if (r) out.push(r);
    }
  }
  return out;
}

function scoreBookTitleMatch(highlightTitle, highlightAuthor, workMeta) {
  const hFull = normalizeBookTitleForMatch(highlightTitle);
  const wFull = normalizeBookTitleForMatch(workMeta.title || workMeta.short || '');
  if (!hFull || !wFull) return 0;

  const hSub = normalizeBookTitleForMatch(stripSubtitle(highlightTitle));
  const wSub = normalizeBookTitleForMatch(stripSubtitle(workMeta.title || workMeta.short || ''));

  // Never treat distinct numbered volumes ("Chronicle: Volume 2" vs "Chronicle: Volume 3", "Volume V" vs "Volume VI",
  // "Volume Two" vs "Volume Three", "#2" vs "#3") as the same book, while allowing edition subtitles & parenthetical years.
  const hVols = extractVolumeMarkers(highlightTitle);
  const wVols = extractVolumeMarkers(workMeta.title || workMeta.short || '');
  if (hVols.length > 0 && wVols.length > 0 && hVols.join(',') !== wVols.join(',')) {
    return -1;
  }
  const stripParenYears = (t) => String(t || '').replace(/\(\s*\d{4}\s*\)/g, ' ');
  const hNums = (normalizeBookTitleForMatch(stripSubtitle(stripParenYears(highlightTitle))) || hFull).match(/\d+/g) || [];
  const wNums = (normalizeBookTitleForMatch(stripSubtitle(stripParenYears(workMeta.title || workMeta.short || ''))) || wFull).match(/\d+/g) || [];
  if (hNums.length > 0 && wNums.length > 0 && hNums.join(',') !== wNums.join(',')) {
    return -1;
  }

  let score = 0;
  if (hFull === wFull) score = 1.0;
  else if (hSub && wSub && hSub === wSub) score = 0.92;
  else if (hFull.length >= 5 && wFull.length >= 5 && (hFull.includes(wFull) || wFull.includes(hFull))) {
    score = 0.82;
  } else {
    const hWords = new Set(hSub.split(' ').filter((w) => w.length >= 2 || /\d/.test(w)));
    const wWords = new Set(wSub.split(' ').filter((w) => w.length >= 2 || /\d/.test(w)));
    if (hWords.size > 0 && wWords.size > 0) {
      let common = 0;
      for (const w of hWords) if (wWords.has(w)) common++;
      const jaccard = common / (hWords.size + wWords.size - common);
      if (jaccard >= 0.65) score = jaccard * 0.85;
    }
  }

  if (score === 0) return 0;

  // Author bonus/penalty when both sides provide an author
  const hAuth = normalizeAuthorTokens(highlightAuthor);
  const wAuth = normalizeAuthorTokens(workMeta.author);
  if (hAuth.length > 0 && wAuth.length > 0) {
    const wSet = new Set(wAuth);
    const anyOverlap = hAuth.some((t) => wSet.has(t));
    if (anyOverlap) score += 0.15;
    else score -= 0.25;
  }

  return score;
}

async function loadArchiveWorks(archiveDir, filterWorkId = null) {
  const booksDir = safeResolve(archiveDir, 'books');
  let entries = [];
  try {
    entries = await fs.readdir(booksDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }

  const works = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (filterWorkId && e.name !== filterWorkId) continue;
    const meta = await readJsonIfExists(safeResolve(booksDir, e.name, 'meta.json'), null);
    if (!meta || typeof meta !== 'object') continue;
    const id = meta.id || e.name;
    if (filterWorkId && id !== filterWorkId && e.name !== filterWorkId) continue;
    works.push({ id, dirName: e.name, meta });
  }
  return works;
}

async function loadWorkChapters(archiveDir, work, chapterCache) {
  if (chapterCache.has(work.id)) return chapterCache.get(work.id);
  const textDir = safeResolve(archiveDir, 'books', work.dirName, 'text');
  let entries = [];
  try {
    entries = await fs.readdir(textDir, { withFileTypes: true });
  } catch {
    const empty = { chapters: [], workWordSet: new Set() };
    chapterCache.set(work.id, empty);
    return empty;
  }
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith('.json'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const chapters = [];
  const workWordSet = new Set();
  for (let i = 0; i < files.length; i++) {
    if (i > 0 && i % 8 === 0) await yieldLoop();
    const ch = await readJsonIfExists(safeResolve(textDir, files[i]), null);
    if (!ch || typeof ch !== 'object' || !Array.isArray(ch.blocks)) continue;
    const indexedBlocks = [];
    const chapterFoldedParts = [];
    for (let bi = 0; bi < ch.blocks.length; bi++) {
      const b = ch.blocks[bi];
      const rawText = blockPlainText(b);
      if (!rawText) continue;
      const folded = foldPunct(rawText).replace(/\s+/g, ' ').trim();
      indexedBlocks.push({ id: b.id || `${ch.id}:${bi}`, rawText, folded });
      chapterFoldedParts.push(folded);
    }
    const foldedAll = chapterFoldedParts.join(' ');
    const wordSet = fastWordSet(foldedAll);
    for (const w of wordSet) workWordSet.add(w);
    chapters.push({ id: ch.id, blocks: indexedBlocks, wordSet, foldedAll });
  }

  const workIndex = { chapters, workWordSet };
  chapterCache.set(work.id, workIndex);
  return workIndex;
}

async function placeHighlightInWorks(archiveDir, item, works, chapterCache, { strictWorkId = null } = {}) {
  const itemCalibreKey = typeof item.calibreKey === 'string' && item.calibreKey.trim() ? item.calibreKey.trim() : '';
  const calibreMatchedWork = itemCalibreKey
    ? works.find((w) => typeof w.meta?.calibreKey === 'string' && w.meta.calibreKey.trim() === itemCalibreKey) || null
    : null;

  if (!item.quote || !item.quote.trim()) {
    // Note without quote text cannot be anchored by words -> keep waiting (or book-associated)
    const bestBook = strictWorkId
      ? works.find((w) => w.id === strictWorkId)
      : calibreMatchedWork ||
        works
          .map((w) => ({ w, score: scoreBookTitleMatch(item.bookTitle, item.bookAuthor, w.meta) }))
          .filter((x) => x.score >= 0.7)
          .sort((a, b) => b.score - a.score)[0]?.w;
    return {
      placed: false,
      reason: bestBook ? 'passage-not-found' : 'book-not-in-library',
      matchedWorkId: bestBook ? bestBook.id : null,
    };
  }

  if (strictWorkId) {
    const targetWork = works.find((w) => w.id === strictWorkId);
    if (!targetWork) {
      return { placed: false, reason: 'book-not-in-library', matchedWorkId: null };
    }
    const workIndex = await loadWorkChapters(archiveDir, targetWork, chapterCache);
    const match = findQuoteInChapters(workIndex, item.quote, { allowFuzzy: true });
    if (match) {
      return { placed: true, workId: targetWork.id, match };
    }
    return { placed: false, reason: 'passage-not-found', matchedWorkId: targetWork.id };
  }

  // If the highlight carries a Calibre book key that matches a book in the archive (even if renamed), try it first.
  const tried = new Set();
  if (calibreMatchedWork) {
    tried.add(calibreMatchedWork.id);
    const workIndex = await loadWorkChapters(archiveDir, calibreMatchedWork, chapterCache);
    const match = findQuoteInChapters(workIndex, item.quote, { allowFuzzy: true });
    if (match) {
      return { placed: true, workId: calibreMatchedWork.id, match };
    }
  }

  // Rank candidate books by normalized title + author, keeping explicit volume conflicts out of fallback.
  const scored = works.map((w) => ({ w, score: scoreBookTitleMatch(item.bookTitle, item.bookAuthor, w.meta) }));
  const ranked = scored
    .filter((x) => x.score >= 0.55)
    .sort((a, b) => b.score - a.score);

  for (const x of scored) if (x.score < 0) tried.add(x.w.id);
  for (const { w } of ranked) {
    if (tried.has(w.id)) continue;
    tried.add(w.id);
    const workIndex = await loadWorkChapters(archiveDir, w, chapterCache);
    const match = findQuoteInChapters(workIndex, item.quote, { allowFuzzy: true });
    if (match) {
      return { placed: true, workId: w.id, match };
    }
  }

  // Safe word-only fallback across remaining books ONLY for long quotes (>= 6 words, >= 32 chars, exact word sequence, NO fuzzy!)
  const qToks = tokenizeWithSpans(item.quote);
  if (qToks.length >= 6 && normSpace(item.quote).length >= 32) {
    for (const w of works) {
      if (tried.has(w.id)) continue;
      const workIndex = await loadWorkChapters(archiveDir, w, chapterCache);
      const match = findQuoteInChapters(workIndex, item.quote, { allowFuzzy: false });
      if (match && match.score >= 0.98) {
        return { placed: true, workId: w.id, match };
      }
    }
  }

  const bestMatchedWork = calibreMatchedWork?.id || (ranked.length > 0 && ranked[0].score >= 0.7 ? ranked[0].w.id : null);
  return {
    placed: false,
    reason: bestMatchedWork ? 'passage-not-found' : 'book-not-in-library',
    matchedWorkId: bestMatchedWork,
  };
}

// ---------- Persistence Helpers (Atomic Plain JSONL) ----------

/** Writes a file of highlights anew: `change` makes the new lines of the rows that are there, once more when another program wrote it meanwhile. */
async function changeRows(file, change) {
  await ensureDir(path.dirname(file));
  await untilKept(async () => {
    const raw = await fs.readFile(file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
    const rows = rowsOf(raw || ''), lines = change(rows);
    if (lines.length === rows.length && lines.every((line, i) => line === rows[i].raw)) return;
    await atomicWriteFile(file, lines.map((line) => line + '\n').join(''), 'utf8', { beforeRename: () => stillHolds(file, raw) });
  });
}
const raws = (rows) => rows.map((row) => row.raw);

/** Adds these marks to the files of their books, after every line that is there. */
async function addMarks(archiveDir, byWork) {
  for (const [workId, marks] of byWork) await changeRows(safeResolve(archiveDir, 'notes', `${workId}.jsonl`), (rows) => [...raws(rows), ...marks.map((mark) => JSON.stringify(mark))]);
}

async function readJsonlFile(filePath) {
  try {
    return rowsOf(await fs.readFile(filePath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

function rowsOf(raw) {
  const items = [];
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    try {
      items.push({ raw: line, obj: JSON.parse(line) });
    } catch {
      items.push({ raw: line, obj: null });
    }
  }
  return items;
}

const addKeys = (set, obj) => { for (const key of [obj?.importKey, ...(Array.isArray(obj?.importKeys) ? obj.importKeys : [])]) if (typeof key === 'string' && key) set.add(key); };

/** The highlight that is here as it came, when this one is the same with more to its note: you wrote on after that. */
function cameWithLess(came, item) {
  const parts = item.note ? item.note.split('\n\n') : [];
  for (let n = parts.length - 1; n >= 0; n--) {
    const note = parts.slice(0, n).join('\n\n');
    const was = makeImportKey({ ...item, note });
    const its = came.get(was);
    if (its && normSpace(its.has) === normSpace(note)) return { ...its, was };
  }
  return null;
}

async function scanExistingImportState(archiveDir) {
  const seenKeys = new Set();
  const seenExact = new Set();
  const seenAnnIds = new Set();
  const came = new Map(); // highlights by their key, with the note they have: a later file may bring what you wrote since
  const removed = new Set(); // what you took out here: the next file has it still

  const notesDir = safeResolve(archiveDir, 'notes');
  let noteFiles = [];
  try {
    noteFiles = (await fs.readdir(notesDir, { withFileTypes: true }))
      .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
      .map((e) => e.name);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  for (const fn of noteFiles) {
    const rows = await readJsonlFile(safeResolve(notesDir, fn));
    for (const { obj } of rows) {
      if (!obj || typeof obj !== 'object') continue;
      if (typeof obj.id === 'string') {
        seenAnnIds.add(obj.id);
      }
      if (typeof obj.importKey === 'string' && obj.importKey) {
        seenKeys.add(obj.importKey);
        came.set(obj.importKey, { id: obj.id, file: fn, has: obj.note || '' });
      }
      for (const key of Array.isArray(obj.importKeys) ? obj.importKeys : []) seenKeys.add(key);
      if (obj.workId && obj.target && typeof obj.quote === 'string') {
        const sig = `${obj.workId}\0${obj.target}\0${obj.start ?? 0}\0${obj.end ?? 0}\0${normMatchKey(obj.fullQuote || obj.quote)}\0${normSpace(obj.note || '')}`;
        seenExact.add(sig);
      }
    }
  }

  const waitingPath = safeResolve(archiveDir, WAITING_REL);
  const waitingRows = await readJsonlFile(waitingPath);
  let maxWaitNum = 0;
  const seenWaitIds = new Set();
  for (const { obj } of waitingRows) {
    if (!obj || typeof obj !== 'object') continue;
    if (typeof obj.id === 'string') {
      seenWaitIds.add(obj.id);
      const m = /^wh-(\d+)$/i.exec(obj.id);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxWaitNum) maxWaitNum = n;
      }
    }
    if (typeof obj.importKey === 'string' && obj.importKey) {
      seenKeys.add(obj.importKey);
      came.set(obj.importKey, { id: obj.id, has: obj.note || '' });
    }
    for (const key of Array.isArray(obj.importKeys) ? obj.importKeys : []) seenKeys.add(key);
  }

  // Also scan trash/highlights/ so trashed waiting-highlight IDs are never reused or overwritten.
  const trashDir = safeResolve(archiveDir, TRASH_HIGHLIGHTS_REL);
  let trashFiles = [];
  try {
    trashFiles = (await fs.readdir(trashDir, { withFileTypes: true }))
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .map((e) => e.name);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  for (const fn of trashFiles) {
    const stem = path.basename(fn, '.json');
    const fnMatch = /^wh-(\d+)/i.exec(stem);
    if (fnMatch) {
      seenWaitIds.add(`wh-${fnMatch[1]}`);
      const n = Number(fnMatch[1]);
      if (Number.isFinite(n) && n > maxWaitNum) maxWaitNum = n;
    }
    const obj = await readJsonIfExists(safeResolve(trashDir, fn), null).catch(() => null);
    if (obj && typeof obj.id === 'string') {
      seenWaitIds.add(obj.id);
      const m = /^wh-(\d+)$/i.exec(obj.id);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxWaitNum) maxWaitNum = n;
      }
    }
    addKeys(removed, obj);
  }
  // A mark you removed lies in the trash as a line of its own, or as its book's file when it was the last one there.
  const loose = (await fs.readdir(safeResolve(archiveDir, '.trash')).catch(() => [])).filter((n) => /-notes__.+\.jsonl$/.test(n));
  for (const fn of loose) {
    const rows = await readJsonlFile(safeResolve(archiveDir, '.trash', fn)).catch(() => []);
    if (rows.length === 1) addKeys(removed, rows[0].obj);
  }
  for (const key of seenKeys) removed.delete(key);

  const allocAnnotationId = noteIds(seenAnnIds);

  const allocWaitingId = () => {
    let next = maxWaitNum + 1;
    let cand = `wh-${String(next).padStart(3, '0')}`;
    while (seenWaitIds.has(cand)) {
      next++;
      cand = `wh-${String(next).padStart(3, '0')}`;
    }
    maxWaitNum = next;
    seenWaitIds.add(cand);
    return cand;
  };

  return { seenKeys, seenExact, came, removed, waitingRows, waitingPath, allocAnnotationId, allocWaitingId };
}

// ---------- Public Import, List, Reconcile, and Trash APIs ----------

export async function parseHighlightsBuffer(buffer, filename = '', { sourcePath = null, filenameHint = null } = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'This file is empty. Choose a file with highlights.');
  }
  if (buf.length > MAX_HIGHLIGHT_FILE_BYTES) {
    throw httpError(413, 'This highlight file is too large to import.');
  }

  const fmt = detectHighlightFormat(filename, buf);
  if (!fmt) {
    throw httpError(400, 'There are no highlights in this file that can be read.');
  }
  if (fmt === 'apple-books' || fmt === 'apple-library') {
    const read = await fromCopy(buf, sourcePath, (file) => readAppleFile(file, fmt));
    return { format: fmt, source: sourceOf(fmt), ...(fmt === 'apple-library' ? { items: [], titles: read } : { items: read }) };
  }
  if (sourceOf(fmt)) {
    return { format: fmt, source: sourceOf(fmt), items: parseReaderFile(fmt, buf, sourcePath || filenameHint || filename) };
  }

  if (fmt === 'kobo-sqlite') {
    const items = await parseKoboSqliteBuffer(buf, sourcePath);
    return { format: fmt, source: 'kobo', items };
  }

  const text = decodeTextBuffer(buf);
  if (fmt === 'kindle-clippings') {
    return { format: fmt, source: 'kindle', items: parseKindleClippings(text) };
  }
  if (fmt === 'kindle-html') {
    return { format: fmt, source: 'kindle', items: parseKindleHtml(text) };
  }
  if (fmt === 'readwise-csv') {
    return { format: fmt, source: 'readwise', items: parseReadwiseCsv(text) };
  }

  throw httpError(400, 'There are no highlights in this file that can be read.');
}

/** The names of the books in Apple Books, by what a mark calls them, as far as they were ever brought in. */
const appleNames = async (archiveDir) => {
  const names = await readJsonIfExists(safeResolve(archiveDir, APPLE_NAMES_REL), {}).catch(() => null);
  return names && typeof names === 'object' && !Array.isArray(names) ? names : {};
};

/**
 * Apple Books keeps the names of its books in a file of their own. Marks that wait get them, and are looked for again;
 * for marks that come later the names are kept.
 */
async function nameWaitingBooks(archiveDir, titles) {
  const named = await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    if (titles.size) await atomicWriteJson(safeResolve(archiveDir, APPLE_NAMES_REL), { ...(await appleNames(archiveDir)), ...Object.fromEntries(titles) });
    let count = 0;
    await changeRows(safeResolve(archiveDir, WAITING_REL), (rows) => {
      count = 0;
      return rows.map(({ raw, obj }) => {
        const book = obj && !obj.bookTitle && titles.get(obj.bookRef);
        if (!book) return raw;
        count++;
        return JSON.stringify({ ...obj, bookTitle: book.title, bookAuthor: book.author, key: makeBookGroupKey(book.title, book.author) });
      });
    });
    return count;
  });
  const { placed, works } = named ? await reconcileWaitingHighlights(archiveDir) : { placed: 0, works: [] };
  return { named, placed, works };
}

/** Of each of these files of highlights, how many are neither here nor among those you removed. */
export async function countNewHighlights(archiveDir, files) {
  const { seenKeys, removed } = await scanExistingImportState(archiveDir);
  const isNew = (key) => !seenKeys.has(key) && !removed.has(key);
  return Promise.all(files.map(async ({ buffer, filename }) => new Set((await parseHighlightsBuffer(buffer, filename)).items.map(makeImportKey).filter(isNew)).size));
}

export async function importHighlightsBuffer(archiveDir, buffer, filename = '', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (options.signal && options.signal.aborted) {
    const err = new Error('Import was cancelled.');
    err.name = 'AbortError';
    throw err;
  }

  const { format, source, items: parsedItems, titles } = await parseHighlightsBuffer(buffer, filename, {
    sourcePath: options.sourcePath || null,
    filenameHint: options.filenameHint || null,
  });

  if (options.signal && options.signal.aborted) {
    const err = new Error('Import was cancelled.');
    err.name = 'AbortError';
    throw err;
  }

  if (titles) {
    options.onCommit?.();
    const { named, placed, works: found } = await nameWaitingBooks(archiveDir, titles);
    return { ok: true, kind: 'highlights', format, source, total: 0, placed, waiting: 0, duplicates: 0, names: titles.size, named, fromWaiting: placed, works: found };
  }
  if (parsedItems.some((item) => item.bookRef && !item.bookTitle)) {
    const names = await appleNames(archiveDir);
    for (const item of parsedItems) if (!item.bookTitle && names[item.bookRef]) Object.assign(item, { bookTitle: names[item.bookRef].title, bookAuthor: names[item.bookRef].author });
  }

  // Phase 1 (read-only, OUTSIDE the write lock, yielding between highlights so the app stays responsive):
  const works = await loadArchiveWorks(archiveDir);
  const chapterCache = new Map();
  const initialState = await scanExistingImportState(archiveDir);
  const planned = []; // { item, importKey, res } | { duplicate: true }
  const batchSeenKeys = new Set(initialState.seenKeys);

  for (let i = 0; i < parsedItems.length; i++) {
    if (options.signal && options.signal.aborted) {
      const err = new Error('Import was cancelled.');
      err.name = 'AbortError';
      throw err;
    }
    if (i > 0) await yieldLoop();

    const item = parsedItems[i];
    const importKey = makeImportKey(item);
    if (batchSeenKeys.has(importKey)) {
      planned.push({ duplicate: true });
      continue;
    }
    if (initialState.removed.has(importKey)) {
      batchSeenKeys.add(importKey);
      planned.push({ removed: true });
      continue;
    }
    if (cameWithLess(initialState.came, item)) {
      batchSeenKeys.add(importKey);
      planned.push({ duplicate: false, item, importKey, noted: true });
      continue;
    }
    batchSeenKeys.add(importKey);
    const res = await placeHighlightInWorks(archiveDir, item, works, chapterCache);
    planned.push({ duplicate: false, item, importKey, res });
  }

  if (options.signal && options.signal.aborted) {
    const err = new Error('Import was cancelled.');
    err.name = 'AbortError';
    throw err;
  }

  // Phase 2 (brief serialized atomic commit under the notes lock):
  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const state = await scanExistingImportState(archiveDir);
    const newByWork = new Map(); // workId -> [annotationObj]
    const newWaiting = [];
    let placed = 0;
    let waiting = 0;
    let duplicates = 0;
    let removed = 0;
    const late = new Map(); // the key of a highlight that is here -> the note it gets
    let noted = 0;
    const touchedWorks = new Set();

    // Process exact matches before fuzzy matches so an exact highlight claims its passage
    // and a distinct fuzzy collision stays waiting instead of being dropped as a duplicate.
    const orderedEntries = [...planned].sort((a, b) => {
      const aFuzzy = !a.duplicate && a.res?.placed && a.res.match?.fuzzy ? 1 : 0;
      const bFuzzy = !b.duplicate && b.res?.placed && b.res.match?.fuzzy ? 1 : 0;
      return aFuzzy - bFuzzy;
    });

    for (const entry of orderedEntries) {
      if (entry.duplicate) {
        duplicates++;
        continue;
      }
      if (entry.removed) {
        removed++;
        continue;
      }
      const { item, importKey } = entry;
      const its = entry.noted && cameWithLess(state.came, item);
      if (its) {
        state.came.delete(its.was);
        state.seenKeys.add(importKey);
        late.set(its.was, { ...its, note: item.note, importKey });
        continue;
      }
      // The highlight it belonged to was changed or removed in this very moment.
      const res = entry.res || (await placeHighlightInWorks(archiveDir, item, works, chapterCache));
      if (state.seenKeys.has(importKey)) {
        duplicates++;
        continue;
      }

      const pushWaiting = (reason, matchedWorkId) => {
        state.seenKeys.add(importKey);
        newWaiting.push({
          id: state.allocWaitingId(),
          key: makeBookGroupKey(item.bookTitle || item.bookRef, item.bookAuthor),
          ...(item.bookRef ? { bookRef: item.bookRef } : {}),
          ...(item.calibreKey ? { calibreKey: item.calibreKey } : {}),
          bookTitle: item.bookTitle || '',
          bookAuthor: item.bookAuthor || '',
          source: item.source || source,
          sourceFile: filename ? path.basename(filename) : '',
          kind: item.note ? 'note' : 'highlight',
          quote: item.quote || '',
          note: item.note || '',
          date: item.date || null,
          location: item.location || '',
          motifs: Array.isArray(item.motifs) ? item.motifs.map(String) : [],
          reason,
          matchedWorkId: matchedWorkId || null,
          importKey,
          addedAt: new Date().toISOString(),
        });
        waiting++;
      };

      if (res.placed) {
        const sig = `${res.workId}\0${res.match.target}\0${res.match.start}\0${res.match.end}\0${normMatchKey(res.match.fullQuote || res.match.quote)}\0${normSpace(item.note || '')}`;
        if (state.seenExact.has(sig)) {
          if (res.match.fuzzy) {
            // A distinct highlight collided with an already-placed passage only via fuzzy matching:
            // never silently drop it — keep it waiting.
            pushWaiting('passage-not-found', res.workId);
            continue;
          }
          duplicates++;
          state.seenKeys.add(importKey);
          continue;
        }
        state.seenExact.add(sig);
        state.seenKeys.add(importKey);

        const ann = {
          id: state.allocAnnotationId([importKey, res.workId, res.match.target, res.match.start, res.match.end]),
          date: item.date || todayIso(),
          kind: item.note ? 'note' : 'highlight',
          workId: res.workId,
          textId: res.match.textId,
          target: res.match.target,
          targetType: 'block',
          quote: res.match.quote,
          start: res.match.start,
          end: res.match.end,
          note: item.note || '',
          motifs: Array.isArray(item.motifs) ? item.motifs.map(String) : [],
          links: [],
          source: item.source || source,
          importKey,
          ...(res.match.fullQuote ? { fullQuote: res.match.fullQuote } : {}),
        };
        if (!newByWork.has(res.workId)) newByWork.set(res.workId, []);
        newByWork.get(res.workId).push(ann);
        touchedWorks.add(res.workId);
        placed++;
      } else {
        pushWaiting(res.reason, res.matchedWorkId);
      }
    }

    if (typeof options.onCommit === 'function') {
      options.onCommit();
    }

    // What you wrote since, each on the highlight that is here already, unless another program changed that one meanwhile
    const withNotes = async (file, more = () => []) => {
      let count = 0;
      await changeRows(file, (rows) => {
        count = 0;
        return [...rows.map(({ raw, obj }) => {
          const it = obj && late.get(obj.importKey);
          if (!it || obj.id !== it.id || (obj.note || '') !== it.has) return raw;
          count++;
          return JSON.stringify({ ...obj, kind: 'note', note: it.note, importKey: it.importKey, importKeys: [...(Array.isArray(obj.importKeys) ? obj.importKeys : []), it.was] });
        }), ...more(rows)];
      });
      noted += count;
    };
    for (const fn of new Set([...late.values()].map((n) => n.file).filter(Boolean))) {
      await withNotes(safeResolve(archiveDir, 'notes', fn));
    }

    // Write newly placed highlights atomically per workId
    if (newByWork.size > 0) {
      await addMarks(archiveDir, newByWork);
    }

    // Write newly waiting highlights atomically
    if (newWaiting.length > 0 || [...late.values()].some((n) => !n.file)) {
      await withNotes(state.waitingPath, (rows) => {
        const taken = new Set(rows.map(({ obj }) => obj?.id));
        for (const w of newWaiting) while (taken.has(w.id)) w.id = state.allocWaitingId();
        return newWaiting.map((w) => JSON.stringify(w));
      });
    }

    return {
      ok: true,
      kind: 'highlights',
      format,
      source,
      total: parsedItems.length,
      placed,
      waiting,
      duplicates,
      ...(noted ? { noted } : {}),
      ...(removed ? { removed } : {}),
      works: [...touchedWorks],
    };
  });
}

export async function importHighlightsFile(archiveDir, filePath, options = {}) {
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
    throw httpError(400, 'File path is required.');
  }
  const resolved = options.allowOutsideArchive
    ? path.resolve(filePath)
    : safeResolve(archiveDir, filePath);
  let st;
  try {
    st = await fs.stat(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'File could not be found. Check that it was not moved.');
    }
    throw err;
  }
  if (!st.isFile()) {
    throw httpError(400, 'Import path must point to a file.');
  }
  if (st.size > MAX_HIGHLIGHT_FILE_BYTES) {
    throw httpError(413, 'This highlight file is too large to import.');
  }
  const buf = await fs.readFile(resolved);
  return importHighlightsBuffer(archiveDir, buf, path.basename(resolved), {
    ...options,
    sourcePath: resolved,
  });
}

/**
 * List waiting highlights grouped by book (matching frame's shape) plus flat items list.
 */
export async function listWaitingHighlights(archiveDir) {
  const waitingPath = safeResolve(archiveDir, WAITING_REL);
  const rows = await readJsonlFile(waitingPath);
  const items = rows.map((r) => r.obj).filter((o) => o && typeof o === 'object');

  const groupMap = new Map();
  for (const item of items) {
    const key = item.key || makeBookGroupKey(item.bookTitle, item.bookAuthor);
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        title: item.bookTitle || '',
        author: item.bookAuthor || '',
        source: item.source || 'kindle',
        matchedWorkId: item.matchedWorkId || null,
        items: [],
      });
    }
    const g = groupMap.get(key);
    if (!g.matchedWorkId && item.matchedWorkId) g.matchedWorkId = item.matchedWorkId;
    g.items.push({
      id: item.id,
      quote: item.quote || '',
      note: item.note || '',
      date: item.date || null,
      location: item.location || '',
      reason: item.reason || 'book-not-in-library',
      source: item.source || g.source,
    });
  }

  const books = [...groupMap.values()].sort((a, b) =>
    (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' })
  );

  return {
    total: items.length,
    books,
    items,
  };
}

/**
 * Try placing waiting highlights into books currently in the archive.
 * - `{}`: tries all waiting highlights against all books.
 * - `{ workId }`: tries waiting highlights against one newly imported/updated book.
 * - `{ key, workId }`: explicitly matches waiting book group `key` to `workId`.
 */
export async function reconcileWaitingHighlights(archiveDir, { key = null, workId = null } = {}) {
  if (workId !== null && (typeof workId !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(workId) || workId.includes('..'))) {
    throw httpError(400, 'Invalid work id.');
  }
  const waitingPath = safeResolve(archiveDir, WAITING_REL);

  // Fast bail-out if there are no waiting highlights at all
  try {
    const st = await fs.stat(waitingPath);
    if (!st.isFile() || st.size === 0) {
      return { placed: 0, remaining: 0, works: [] };
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { placed: 0, remaining: 0, works: [] };
    }
    throw err;
  }

  // Phase 1 (read-only matching OUTSIDE the notes lock, yielding per highlight):
  const initialWaitingRows = await readJsonlFile(waitingPath);
  if (initialWaitingRows.length === 0) {
    return { placed: 0, remaining: 0, works: [] };
  }

  const works = await loadArchiveWorks(archiveDir, workId || null);
  if (works.length === 0) {
    if (key && workId) {
      throw httpError(404, 'Book not found in your archive.');
    }
    return { placed: 0, remaining: initialWaitingRows.filter((r) => r.obj).length, works: [] };
  }

  const chapterCache = new Map();
  const strictWorkId = key && workId ? workId : null;
  const placementsById = new Map(); // waitingId -> { workId, match }
  let matchedAnyInStrictGroup = false;

  for (let i = 0; i < initialWaitingRows.length; i++) {
    const item = initialWaitingRows[i].obj;
    if (!item || typeof item !== 'object' || !item.id) continue;
    const itemKey = item.key || makeBookGroupKey(item.bookTitle, item.bookAuthor);
    if (key && itemKey !== key) continue;
    if (i > 0) await yieldLoop();
    const res = await placeHighlightInWorks(archiveDir, item, works, chapterCache, { strictWorkId });
    if (res.placed) {
      placementsById.set(item.id, { workId: res.workId, match: res.match });
      if (strictWorkId) matchedAnyInStrictGroup = true;
    }
  }

  // If nothing at all placed (including a wrong manual book choice), leave waiting rows untouched!
  if (placementsById.size === 0) {
    return {
      placed: 0,
      remaining: initialWaitingRows.filter((r) => r.obj).length,
      works: [],
    };
  }

  // Phase 2 (brief serialized atomic commit under the notes lock):
  const result = await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const state = await scanExistingImportState(archiveDir);
    if (state.waitingRows.length === 0) {
      return { placed: 0, remaining: 0, works: [] };
    }

    const newByWork = new Map();
    const next = new Map(); // a line that waits -> what it becomes; nothing when it has its place now
    const touchedWorks = new Set();
    let placed = 0;
    let remaining = state.waitingRows.length;

    // Two-pass placement decision so exact matches always claim their span first,
    // and any fuzzy hit that collides with an already-placed highlight stays safely in waiting.jsonl.
    const acceptedRowIndices = new Set();
    const rowSigs = new Map();
    for (let idx = 0; idx < state.waitingRows.length; idx++) {
      const item = state.waitingRows[idx].obj;
      if (!item || typeof item !== 'object' || !item.id) continue;
      const hit = placementsById.get(item.id);
      if (!hit) continue;
      const sig = `${hit.workId}\0${hit.match.target}\0${hit.match.start}\0${hit.match.end}\0${normMatchKey(hit.match.fullQuote || hit.match.quote)}\0${normSpace(item.note || '')}`;
      rowSigs.set(idx, { hit, sig });
    }

    const commitPlacement = (idx) => {
      const item = state.waitingRows[idx].obj;
      const { hit, sig } = rowSigs.get(idx);
      const isDuplicate = state.seenExact.has(sig);
      if (isDuplicate && hit.match.fuzzy) {
        // Distinct highlight collided via fuzzy match: keep it waiting, never delete it.
        return false;
      }
      acceptedRowIndices.add(idx);
      if (!isDuplicate) {
        state.seenExact.add(sig);
        const importKey = item.importKey || makeImportKey(item);
        const ann = {
          id: state.allocAnnotationId([importKey, hit.workId, hit.match.target, hit.match.start, hit.match.end]),
          date: item.date || todayIso(),
          kind: item.note ? 'note' : 'highlight',
          workId: hit.workId,
          textId: hit.match.textId,
          target: hit.match.target,
          targetType: 'block',
          quote: hit.match.quote,
          start: hit.match.start,
          end: hit.match.end,
          note: item.note || '',
          motifs: Array.isArray(item.motifs) ? item.motifs.map(String) : [],
          links: [],
          source: item.source || 'kindle',
          importKey,
          ...(Array.isArray(item.importKeys) ? { importKeys: item.importKeys } : {}),
          ...(hit.match.fullQuote ? { fullQuote: hit.match.fullQuote } : {}),
        };
        if (!newByWork.has(hit.workId)) newByWork.set(hit.workId, []);
        newByWork.get(hit.workId).push(ann);
        touchedWorks.add(hit.workId);
      }
      placed++;
      next.set(state.waitingRows[idx].raw, null);
      return true;
    };

    // Pass 1: exact hits first
    for (const [idx, info] of rowSigs.entries()) {
      if (!info.hit.match.fuzzy) commitPlacement(idx);
    }
    // Pass 2: fuzzy hits only if span is unclaimed
    for (const [idx, info] of rowSigs.entries()) {
      if (info.hit.match.fuzzy) commitPlacement(idx);
    }

    for (let idx = 0; idx < state.waitingRows.length; idx++) {
      if (acceptedRowIndices.has(idx)) continue;
      const row = state.waitingRows[idx];
      const item = row.obj;
      if (!item || typeof item !== 'object') continue;
      const itemKey = item.key || makeBookGroupKey(item.bookTitle, item.bookAuthor);
      // Only record matchedWorkId on remaining rows if at least one highlight in this group actually matched strictWorkId
      if (
        strictWorkId &&
        matchedAnyInStrictGroup &&
        placed > 0 &&
        itemKey === key &&
        (item.matchedWorkId !== strictWorkId || item.reason !== 'passage-not-found')
      ) {
        next.set(row.raw, JSON.stringify({ ...item, matchedWorkId: strictWorkId, reason: 'passage-not-found' }));
      }
    }

    if (newByWork.size > 0) {
      await addMarks(archiveDir, newByWork);
    }

    if (next.size > 0) {
      await changeRows(state.waitingPath, (rows) => {
        const lines = raws(rows).map((raw) => (next.has(raw) ? next.get(raw) : raw)).filter((line) => line !== null);
        remaining = lines.length;
        return lines;
      });
    }

    return {
      placed,
      remaining,
      works: [...touchedWorks],
    };
  });

  if (result.placed > 0) {
    await notifyArchiveChanged(archiveDir, ['notes']).catch(() => {});
  }
  return result;
}

/**
 * Trash a waiting highlight (moves it to trash/highlights/, never permanently deletes).
 */
export async function trashWaitingHighlight(archiveDir, id) {
  if (typeof id !== 'string' || !/^wh-[a-z0-9-]+$/i.test(id)) {
    throw httpError(400, 'Invalid waiting highlight id.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const waitingPath = safeResolve(archiveDir, WAITING_REL);
    const rows = await readJsonlFile(waitingPath);
    const idx = rows.findIndex((r) => r.obj && r.obj.id === id);
    if (idx === -1) {
      throw httpError(404, 'Waiting highlight not found.');
    }
    const removed = rows[idx].obj;

    const trashDir = safeResolve(archiveDir, TRASH_HIGHLIGHTS_REL);
    await ensureDir(trashDir);
    let trashPath = safeResolve(trashDir, `${slugify(id, 'wh')}.json`);
    try {
      await fs.access(trashPath);
      trashPath = safeResolve(trashDir, `${slugify(id, 'wh')}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.json`);
    } catch {
      // filename is unused
    }
    await atomicWriteFile(trashPath, JSON.stringify({ ...removed, trashedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
    await changeRows(waitingPath, (now) => raws(now.filter((r) => r.raw !== rows[idx].raw)));

    return { ok: true, id };
  });
}

export async function restoreWaitingHighlight(archiveDir, id) {
  if (typeof id !== 'string' || !/^wh-[a-z0-9-]+$/i.test(id)) {
    throw httpError(400, 'Invalid waiting highlight id.');
  }

  return enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const trashDir = safeResolve(archiveDir, TRASH_HIGHLIGHTS_REL);
    let trashPath = safeResolve(trashDir, `${slugify(id, 'wh')}.json`);
    let trashed = await readJsonIfExists(trashPath, null);
    if (!trashed || typeof trashed !== 'object') {
      // Fallback: look for a suffixed trash file whose stored id matches
      try {
        const files = (await fs.readdir(trashDir)).filter((f) => f.endsWith('.json')).sort().reverse();
        for (const f of files) {
          const cand = await readJsonIfExists(safeResolve(trashDir, f), null).catch(() => null);
          if (cand && typeof cand === 'object' && cand.id === id) {
            trashPath = safeResolve(trashDir, f);
            trashed = cand;
            break;
          }
        }
      } catch {}
    }
    if (!trashed || typeof trashed !== 'object') {
      throw httpError(404, 'Trashed highlight not found.');
    }
    const { trashedAt, ...rawItem } = trashed;
    const state = await scanExistingImportState(archiveDir);
    const same = rawItem.importKey && state.waitingRows.find((r) => r.obj && r.obj.importKey === rawItem.importKey)?.obj;
    if (same) {
      await fs.unlink(trashPath).catch(() => {}); // it came again with a later file
      return { ok: true, item: same };
    }
    const exists = state.waitingRows.some((r) => r.obj && r.obj.id === rawItem.id);
    const item = exists ? { ...rawItem, id: state.allocWaitingId() } : rawItem;
    await changeRows(state.waitingPath, (rows) => [...raws(rows), JSON.stringify(item)]);
    await fs.unlink(trashPath).catch(() => {});
    return { ok: true, item };
  });
}
