import { given } from '../../ui/desk/withheld.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  atomicWriteFile,
  atomicWriteJson,
  safeResolve,
  slugify,
  todayIso,
} from '../fs-atomic.mjs';
import { decodeBrokenUtf8 } from '../import/common.mjs';
import { equationText } from '../import/docx.mjs';
import { keepPictures } from '../manuscripts/pictures.mjs';
import { formatChapterId, formatChapterKey } from '../manuscripts/paths.mjs';
import { captioned, FOLDER, pictureIn } from '../../ui/studio/picture.js';
import { picturesFrom, toldOf, wanted } from './draft-pictures.mjs';
import { wordNote } from '../../ui/studio/word-note.js';
import { wordsIn } from '../../ui/studio/count.js';

const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
const ALLOWED_MANUSCRIPT_KINDS = new Set(['novel', 'essay', 'essays']);

const KNOWN_FRONT_MATTER_KEYS = new Set([
  'title',
  'subtitle',
  'author',
  'byline',
  'kind',
  'date',
  'draft',
  'tags',
  'motifs',
  'language',
  'lang',
  'publisher',
  'rights',
  'status',
  'summary',
  'description',
  'premise',
  'series',
  'part',
  'chapter',
  'id',
  'slug',
  'type',
  'layout',
  'categories',
  'keywords',
  'created',
  'updated',
  'published',
  'isbn',
  'edition',
]);

// Keys unambiguous enough to identify single-line YAML front matter on their own.
const SOLO_FRONT_MATTER_KEYS = new Set([
  'title',
  'subtitle',
  'author',
  'byline',
  'kind',
  'tags',
  'layout',
  'slug',
  'isbn',
]);

const ISO_DATE_VALUE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}|$)/;

const ORDERED_XML_PARSER = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  preserveOrder: true,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  allowBooleanAttributes: true,
  htmlEntities: true,
  processEntities: {
    enabled: true,
    maxTotalExpansions: 100000,
    maxExpandedLength: 50 * 1024 * 1024,
  },
});

const CP1252_HIGH = {
  0x80: '\u20AC',
  0x82: '\u201A',
  0x83: '\u0192',
  0x84: '\u201E',
  0x85: '\u2026',
  0x86: '\u2020',
  0x87: '\u2021',
  0x88: '\u02C6',
  0x89: '\u2030',
  0x8a: '\u0160',
  0x8b: '\u2039',
  0x8c: '\u0152',
  0x8e: '\u017D',
  0x91: '\u2018',
  0x92: '\u2019',
  0x93: '\u201C',
  0x94: '\u201D',
  0x95: '\u2022',
  0x96: '\u2013',
  0x97: '\u2014',
  0x98: '\u02DC',
  0x99: '\u2122',
  0x9a: '\u0161',
  0x9b: '\u203A',
  0x9c: '\u0153',
  0x9e: '\u017E',
  0x9f: '\u0178',
};

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'pict',
  'object',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'mmathPr',
  'xmlnstbl',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'pgdsctbl',
  'fldinst',
  'datafield',
  'filetbl',
  'pnseclvl',
  'xe',
  'tc',
  'rxe',
  'bxe',
  'bkmkstart',
  'bkmkend',
]);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function addWarning(warnings, message) {
  if (!Array.isArray(warnings) || !message) return;
  if (!warnings.includes(message)) {
    warnings.push(message);
  }
}

function normalizeNewlines(raw) {
  let s = String(raw ?? '');
  if (s.charCodeAt(0) === 0xfeff) {
    s = s.slice(1);
  }
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function decodeTextBuffer(buf, warnings = null) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return '';

  // UTF-8 BOM
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(3));
    } catch {
      addWarning(warnings, 'Recovered unreadable bytes using Windows-1252 because the file was not valid UTF-8.');
      return decodeBrokenUtf8(buf.subarray(3));
    }
  }

  // UTF-16 LE BOM
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }

  // UTF-16 BE BOM
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }

  // Heuristic for BOM-less UTF-16 LE / BE
  if (buf.length >= 4 && buf.length % 2 === 0) {
    const sampleLen = Math.min(buf.length, 512);
    const pairs = Math.floor(sampleLen / 2);
    let evenZeros = 0;
    let oddZeros = 0;
    for (let i = 0; i < pairs * 2; i += 2) {
      if (buf[i] === 0) evenZeros++;
      if (buf[i + 1] === 0) oddZeros++;
    }
    if (oddZeros / pairs > 0.3 && evenZeros / pairs < 0.05) {
      return new TextDecoder('utf-16le').decode(buf);
    }
    if (evenZeros / pairs > 0.3 && oddZeros / pairs < 0.05) {
      return new TextDecoder('utf-16be').decode(buf);
    }
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    addWarning(warnings, 'Recovered unreadable bytes using Windows-1252 because the file was not valid UTF-8.');
    return decodeBrokenUtf8(buf);
  }
}

function titleFromFilename(filename) {
  const base = path.basename(String(filename || ''));
  const stem = base
    .replace(/\.scriv\.zip$/i, '')
    .replace(/\.(?:docx|markdown|md|txt|scriv|scrivx|zip)$/i, '');
  const cleaned = stem.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Untitled Draft';
  if (cleaned === cleaned.toLowerCase()) {
    return cleaned.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }
  return cleaned;
}

function normalizeKind(rawKind) {
  if (typeof rawKind === 'string') {
    const k = rawKind.trim().toLowerCase();
    if (ALLOWED_MANUSCRIPT_KINDS.has(k)) return k;
  }
  return 'novel';
}

function trimBlankEdgeLines(text) {
  const lines = String(text || '').split('\n');
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start++;
  while (end > start && lines[end - 1].trim() === '') end--;
  return lines.slice(start, end).join('\n');
}

function extractFirstWords(text, maxWords = 18) {
  const cleaned = captioned(String(text || ''))
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  if (words.length <= maxWords) return cleaned;
  return `${words.slice(0, maxWords).join(' ')}\u2026`;
}

function assertSafeXml(xml, label = 'XML') {
  const s = String(xml || '');
  if (/<!ENTITY\b/i.test(s) || /<!DOCTYPE\b[^>]*\[/i.test(s)) {
    throw httpError(400, `${label} contains disallowed entity or DTD declarations.`);
  }
  const valid = XMLValidator.validate(s, { allowBooleanAttributes: true });
  if (valid !== true) {
    throw httpError(400, `${label} is not valid XML.`);
  }
}

function parseOrderedXml(xml, label = 'XML') {
  assertSafeXml(xml, label);
  try {
    return ORDERED_XML_PARSER.parse(xml);
  } catch {
    throw httpError(400, `Failed to parse ${label}.`);
  }
}

function localName(tagName) {
  if (typeof tagName !== 'string') return '';
  const idx = tagName.indexOf(':');
  return idx === -1 ? tagName : tagName.slice(idx + 1);
}

function nodeTag(node) {
  if (!node || typeof node !== 'object') return null;
  for (const key of Object.keys(node)) {
    if (key !== ':@' && key !== '#text') return key;
  }
  return null;
}

function nodeChildren(node) {
  const tag = nodeTag(node);
  if (!tag) return [];
  const val = node[tag];
  return Array.isArray(val) ? val : [];
}

function getAttr(node, name) {
  const attrs = node && node[':@'];
  if (!attrs || typeof attrs !== 'object') return undefined;
  if (attrs[`@_${name}`] !== undefined) return String(attrs[`@_${name}`]);
  if (attrs[`@_w:${name}`] !== undefined) return String(attrs[`@_w:${name}`]);
  if (attrs[`@_r:${name}`] !== undefined) return String(attrs[`@_r:${name}`]);
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(attrs)) {
    const clean = k.startsWith('@_') ? k.slice(2) : k;
    if (localName(clean).toLowerCase() === target) {
      return String(v);
    }
  }
  return undefined;
}

function findChild(nodes, name) {
  const list = Array.isArray(nodes) ? nodes : [];
  for (const node of list) {
    const tag = nodeTag(node);
    if (tag && localName(tag) === name) return node;
  }
  return null;
}

function findChildren(nodes, name) {
  const list = Array.isArray(nodes) ? nodes : [];
  const out = [];
  for (const node of list) {
    const tag = nodeTag(node);
    if (tag && localName(tag) === name) out.push(node);
  }
  return out;
}

function findDescendants(nodes, targetLocalName, out = []) {
  const list = Array.isArray(nodes) ? nodes : [];
  for (const node of list) {
    const tag = nodeTag(node);
    if (!tag) continue;
    if (localName(tag) === targetLocalName) {
      out.push(node);
    } else {
      findDescendants(nodeChildren(node), targetLocalName, out);
    }
  }
  return out;
}

/**
 * Where the mark of a note stands a second time (Word's NOTEREF with \f, set as a note's number is), it is that note's
 * reference once more. Without \f, or with \p, it is words of a sentence, "see note 3 above", and stays as written.
 */
function readNoteCrossReferences(bodyNodes) {
  const refOf = new Map(), open = new Set();
  const find = (nodes) => {
    for (const node of nodes) {
      const name = localName(nodeTag(node) || '');
      if (name === 'bookmarkStart') open.add(getAttr(node, 'name'));
      else if (name === 'footnoteReference' || name === 'endnoteReference') {
        for (const mark of open) refOf.set(mark, node);
        open.clear();
      } else find(nodeChildren(node));
    }
  };
  find(bodyNodes);
  if (!refOf.size) return;
  const target = (instruction) => /\\f\b/i.test(instruction) && !/\\p\b/i.test(instruction) && refOf.get(/^\s*NOTEREF\s+"?([^\s"\\]+)/i.exec(instruction)?.[1]);
  const bare = (run) => !findChild(nodeChildren(run), 't');
  const kind = (run) => getAttr(findChild(nodeChildren(run), 'fldChar'), 'fldCharType');
  const put = (nodes) => {
    for (let i = 0; i < nodes.length; i++) {
      if (localName(nodeTag(nodes[i]) || '') === 'fldSimple') {
        const ref = target(getAttr(nodes[i], 'instr') || '');
        if (ref) nodes[i] = { 'w:r': [ref] };
      } else if (kind(nodes[i]) === 'begin') {
        let end = i + 1;
        while (end < nodes.length && !['begin', 'end'].includes(kind(nodes[end]))) end += 1;
        const ref = kind(nodes[end]) === 'end' && bare(nodes[i]) && bare(nodes[end]) && target(nodes.slice(i, end).flatMap((n) => findChildren(nodeChildren(n), 'instrText')).map((n) => collectPlainText(nodeChildren(n))).join(''));
        if (ref) nodes.splice(i, end - i + 1, { 'w:r': [ref] });
      }
      put(nodeChildren(nodes[i]));
    }
  };
  put(bodyNodes);
}

function hasDescendant(nodes, targetNames) {
  const list = Array.isArray(nodes) ? nodes : [];
  for (const node of list) {
    const tag = nodeTag(node);
    if (!tag) continue;
    if (targetNames.has(localName(tag))) return true;
    if (hasDescendant(nodeChildren(node), targetNames)) return true;
  }
  return false;
}

function collectPlainText(nodes) {
  let out = '';
  const list = Array.isArray(nodes) ? nodes : [];
  for (const node of list) {
    if (!node || typeof node !== 'object') continue;
    if (node['#text'] !== undefined) {
      out += String(node['#text']);
    } else {
      const children = nodeChildren(node);
      if (children.length) out += collectPlainText(children);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Safe ZIP handling (zip-bomb and path-traversal guarded)
// ---------------------------------------------------------------------------

function normalizeZipEntryPath(raw) {
  const s = String(raw || '').replace(/\\/g, '/');
  if (!s || s.includes('\0')) {
    throw httpError(400, 'Zip archive contains an invalid entry path.');
  }
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) {
    throw httpError(400, 'Zip archive contains an absolute entry path.');
  }
  const parts = s.split('/');
  for (const seg of parts) {
    if (seg === '..') {
      throw httpError(400, 'Zip archive contains a path traversal entry.');
    }
  }
  return path.posix.normalize(s).replace(/^\/+/, '');
}

function openSafeZip(buffer, budget = { remaining: MAX_ZIP_UNCOMPRESSED_BYTES }) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw httpError(400, 'File is not a valid zip archive.');
  }

  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw httpError(400, 'Corrupted or unreadable zip archive.');
  }

  let entries;
  try {
    entries = zip.getEntries();
  } catch {
    throw httpError(400, 'Corrupted or unreadable zip archive.');
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    throw httpError(400, 'Zip archive is empty.');
  }
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw httpError(400, `Zip archive exceeds maximum entry count (${MAX_ZIP_ENTRIES}).`);
  }

  let declaredTotal = 0;
  const entryMap = new Map();
  const entryMapLower = new Map();

  for (const entry of entries) {
    const rawName = Buffer.isBuffer(entry.rawEntryName) ? entry.rawEntryName.toString('utf8') : entry.entryName;
    normalizeZipEntryPath(rawName);
    const norm = normalizeZipEntryPath(entry.entryName);
    const size = Number(entry.header?.size ?? 0);
    if (!Number.isFinite(size) || size < 0) {
      throw httpError(400, 'Zip archive contains an entry with an invalid size.');
    }
    declaredTotal += size;
    if (declaredTotal > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw httpError(400, 'Zip archive exceeds maximum uncompressed size (100 MB).');
    }
    entryMap.set(norm, entry);
    entryMapLower.set(norm.toLowerCase(), entry);
  }

  function readEntryBuffer(entry) {
    if (!entry || entry.isDirectory) return Buffer.alloc(0);
    const method = entry.header?.method;
    let data;
    try {
      if (method === 0) {
        const raw = entry.getCompressedData();
        if (raw.length > budget.remaining) {
          throw httpError(400, 'Zip archive exceeds maximum uncompressed size (100 MB).');
        }
        data = Buffer.from(raw);
      } else if (method === 8) {
        const compressed = entry.getCompressedData();
        data = zlib.inflateRawSync(compressed, { maxOutputLength: budget.remaining });
      } else {
        data = entry.getData();
        if (data.length > budget.remaining) {
          throw httpError(400, 'Zip archive exceeds maximum uncompressed size (100 MB).');
        }
      }
    } catch (err) {
      if (err && err.statusCode) throw err;
      if (err && (err.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|length/i.test(String(err.message)))) {
        throw httpError(400, 'Zip archive exceeds maximum uncompressed size (100 MB).');
      }
      throw httpError(400, 'Corrupted compressed entry in zip archive.');
    }
    budget.remaining -= data.length;
    return data;
  }

  function getEntry(targetPath) {
    const norm = normalizeZipEntryPath(targetPath);
    return entryMap.get(norm) || entryMapLower.get(norm.toLowerCase()) || null;
  }

  function readEntryText(targetPath) {
    const entry = getEntry(targetPath);
    if (!entry) return null;
    return readEntryBuffer(entry).toString('utf8');
  }

  const readEntryBytes = (targetPath) => { const entry = getEntry(targetPath); return entry && readEntryBuffer(entry); };

  return {
    entries,
    entryMap,
    budget,
    getEntry,
    readEntryBuffer,
    readEntryBytes,
    readEntryText,
  };
}

// ---------------------------------------------------------------------------
// Shared inline formatting serializer (Word runs & RTF runs)
// ---------------------------------------------------------------------------

function escapeMarkdownInlineLiteral(text) {
  let s = String(text || '');
  s = s.replace(/\*/g, '\\*').replace(/\](?=\()/g, '\\]'); // `[1](x)` is no link here
  s = s.replace(/==(?=[^=\s])|~~|<(?=(?:i|b|u|em|strong|s|del|mark|span class=["']small-?caps["'])>)/gi, (sign) => '\\' + sign);
  // Escape underscores at emphasis boundaries while leaving intra-word underscores untouched.
  s = s.replace(/(?<![\p{L}\p{N}_\\])_(?=\S)/gu, '\\_');
  s = s.replace(/(?<=\S)_(?=$|[\s.,;:!?)\]}"'\u201D\u2019])/g, '\\_');
  return s;
}

function escapeMarkdownBlockStart(text) {
  return String(text || '')
    .split('\n')
    .map((line) => {
      if (/^(\s*)(#{1,6})(\s)/.test(line)) {
        return line.replace(/^(\s*)(#{1,6})(\s)/, '$1\\$2$3');
      }
      if (/^(\s*)>/.test(line)) {
        return line.replace(/^(\s*)>/, '$1\\>');
      }
      if (/^(\s*\d+)\.(\s)/.test(line)) {
        return line.replace(/^(\s*\d+)\.(\s)/, '$1\\.$2');
      }
      if (/^(\s*)([-+])(\s)/.test(line)) {
        return line.replace(/^(\s*)([-+])(\s)/, '$1\\$2$3');
      }
      if (/^(\s*)(`{3,}|~{3,})/.test(line)) {
        return line.replace(/^(\s*)(`{3,}|~{3,})/, '$1\\$2');
      }
      return line;
    })
    .join('\n');
}

/** A line that was ended in the middle of a paragraph stays ended there: Markdown reads a bare line end as a space. */
const endedLines = (text) => text.replace(/[ \t]*\n(?=[^\n])/g, (m, at) => (at === 0 || text[at - 1] === '\n' ? '\n' : '  \n'));

/** Words set as code, between as many backticks as they need. */
function wrapCode(text) {
  if (!text.trim() || text.includes('\n')) return text;
  const ticks = '`'.repeat(Math.max(0, ...(text.match(/`+/g) || []).map((x) => x.length)) + 1), room = /^`|`$/.test(text) ? ' ' : '';
  return ticks + room + text + room + ticks;
}

function wrapStyledText(text, { bold, italic, strike, underline, highlight, smallCaps }, escapeInline = false) {
  if (!text) return '';
  const body = escapeInline ? escapeMarkdownInlineLiteral(text) : text;
  if (!bold && !italic && !strike && !underline && !highlight && !smallCaps) return body;
  if (!body.trim()) return body;

  const leading = body.match(/^\s*/)[0];
  const trailing = body.match(/\s*$/)[0];
  const core = body.slice(leading.length, body.length - trailing.length);
  if (!core) return body;

  let out = core;
  if (bold && italic) {
    out = `***${out}***`;
  } else if (bold) {
    out = `**${out}**`;
  } else if (italic) {
    out = `*${out}*`;
  }
  if (strike) {
    out = `~~${out}~~`;
  }
  if (underline) out = '<u>' + out + '</u>';
  if (highlight) out = '==' + out + '==';
  if (smallCaps) out = '<span class="smallcaps">' + out + '</span>';
  return `${leading}${out}${trailing}`;
}

const runKeys = ['bold', 'italic', 'strike', 'underline', 'highlight', 'smallCaps', 'code'];

function renderInlineTokens(tokens, footnoteHandler = null, { escapeInline = false } = {}) {
  const merged = [];
  for (const tok of tokens) {
    if (!tok) continue;
    if (tok.type === 'text') {
      if (!tok.text) continue;
      const prev = merged[merged.length - 1];
      if (prev?.type === 'text' && runKeys.every((key) => !!prev[key] === !!tok[key])) {
        prev.text += tok.text;
      } else {
        merged.push({ ...tok });
      }
    } else {
      merged.push(tok);
    }
  }

  let out = '';
  for (const tok of merged) {
    if (tok.type === 'text') {
      out += tok.code ? wrapStyledText(wrapCode(tok.text), tok) : wrapStyledText(tok.text, tok, escapeInline);
    } else if (tok.type === 'link') {
      const inner = renderInlineTokens(tok.children || [], footnoteHandler, { escapeInline });
      const label = inner.trim();
      if (tok.url && label) {
        const leading = inner.match(/^\s*/)[0];
        const trailing = inner.match(/\s*$/)[0];
        out += `${leading}[${label}](${tok.url})${trailing}`;
      } else {
        out += inner;
      }
    } else if (tok.type === 'comment') {
      out += tok.text;
    } else if (tok.type === 'footnote') {
      if (typeof footnoteHandler === 'function') {
        out += footnoteHandler(tok.id);
      }
    } else if (tok.type === 'br') {
      out += '\n';
    }
  }
  return out;
}

function tokensPlainText(tokens) {
  let out = '';
  for (const tok of tokens || []) {
    if (!tok) continue;
    if (tok.type === 'text') out += tok.text;
    else if (tok.type === 'link') out += tokensPlainText(tok.children || []);
    else if (tok.type === 'br') out += '\n';
  }
  return out;
}

function collectTokenFootnoteIds(tokens, out = []) {
  for (const tok of tokens || []) {
    if (!tok) continue;
    if (tok.type === 'footnote' && tok.id) {
      out.push(tok.id);
    } else if (tok.type === 'link') {
      collectTokenFootnoteIds(tok.children || [], out);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Heading / chapter / part / scene-break detectors
// ---------------------------------------------------------------------------

const PART_HEADING_RE = /^(?:part|book)\s+(?:[ivxlcdm]+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s*[:.\-\u2014\u2013]\s*(.+))?$/i;

const EXPLICIT_CHAPTER_RE = /^(?:(?:chapter|ch\.?)\s+(?:[ivxlcdm]+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[\s-](?:one|two|three|four|five|six|seven|eight|nine))?)(?:\s*[:.\-\u2014\u2013]\s*(.+))?|prologue|epilogue|preface|introduction|afterword|interlude|coda)$/i;

const STRICT_ROMAN_RE = /^(?:M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3}))$/;

const SCENE_BREAK_RE = /^(?:#|\*{3,}|\*\s+\*\s+\*(?:\s+\*)?|-{3,}|§|❖|⁂)$/;

function isValidRomanNumeral(str) {
  const s = String(str || '').trim();
  if (!s || s.length > 7) return false;
  return STRICT_ROMAN_RE.test(s);
}

function isHeadingLikeSubtitle(subtitle, maxLen = 45, maxWords = 7) {
  const sub = String(subtitle || '').trim();
  if (!sub) return true;
  if (sub.length > maxLen) return false;
  if (/[.!?]$/.test(sub)) return false;
  const words = sub.split(/\s+/);
  if (words.length > maxWords) return false;
  const firstAlpha = sub.replace(/^["'\u201C\u2018(\[]+/, '');
  if (!firstAlpha) return false;
  return /^[A-Z0-9\u00C0-\u00DE]/.test(firstAlpha);
}

function isRomanHeadingLine(line, requireDotOrMulti = false) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length > 90) return false;
  const m = /^([IVXLCDM]{1,7})(\.)?(?:\s*[:\-\u2014\u2013]\s*(.+))?$/.exec(trimmed);
  if (!m) return false;
  const num = m[1];
  const hasDot = Boolean(m[2]);
  const subtitle = m[3];
  if (!isValidRomanNumeral(num)) return false;
  if (requireDotOrMulti && num === 'I' && !hasDot && !subtitle) {
    return false;
  }
  if (subtitle && !isHeadingLikeSubtitle(subtitle, 70, 10)) {
    return false;
  }
  return true;
}

const PART_NUMBER_WORDS = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?|hundred|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth';
const PART_DIVIDER_NUM_RE = new RegExp(`^part\\s+(\\d+(?:st|nd|rd|th)?|${PART_NUMBER_WORDS}|[ivxlcdm]+)(?=$|[\\s:.\\u2026\\-\\u2014\\u2013(\\[,;])`, 'i');

// Export dividers (Word, PDF, EPUB, Markdown): whether a part title already begins with "Part" and a number or number word.
export function hasPartNumber(title) {
  const trimmed = String(title || '').trim();
  if (!trimmed || trimmed.length > 200) return false;
  const m = PART_DIVIDER_NUM_RE.exec(trimmed);
  if (!m) return false;
  const tok = m[1];
  if (/^\d/.test(tok)) return true;
  if (new RegExp(`^(?:${PART_NUMBER_WORDS})$`, 'i').test(tok)) return true;
  // Roman numeral: reject mixed-case words like "Mid", "Dim", "Mix", "Mild", "Civil" and lowercase non-numeral words.
  if (tok !== tok.toUpperCase() && !/^[ivx]+$/.test(tok)) return false;
  return isValidRomanNumeral(tok.toUpperCase());
}

// A line is read as a part by how short and title-like it is. Where the file already says it
// is a heading over chapters (`asHeading`), "Part II:" may be followed by any title.
export function isPartHeading(line, { asHeading = false } = {}) {
  const trimmed = String(line || '').trim();
  if (asHeading) return trimmed.length <= 200 && (PART_HEADING_RE.test(trimmed) || hasPartNumber(trimmed));
  if (!trimmed || trimmed.length > 60) return false;
  if (/[.!?]$/.test(trimmed)) return false;
  const m = PART_HEADING_RE.exec(trimmed);
  if (!m) return false;
  if (m[1] !== undefined && !isHeadingLikeSubtitle(m[1], 45, 7)) {
    return false;
  }
  return true;
}

function isExplicitChapterHeading(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length > 100) return false;
  const m = EXPLICIT_CHAPTER_RE.exec(trimmed);
  if (!m) return false;
  if (m[1] !== undefined && !isHeadingLikeSubtitle(m[1], 80, 12)) {
    return false;
  }
  return true;
}

// Studio numbers parts from their place. A bare number is still a name.
function wordPartName(text) {
  const part = /^part\s/i.test(text) && PART_HEADING_RE.exec(text);
  return part?.[1]?.trim() || text;
}

function isSceneBreakText(text) {
  return SCENE_BREAK_RE.test(String(text || '').trim());
}

function finalizeChapters(rawChapters, fallbackTitle) {
  const chapters = [];
  for (let i = 0; i < rawChapters.length; i++) {
    const ch = rawChapters[i];
    const n = i + 1;
    const text = trimBlankEdgeLines(ch.text || '');
    const title = String(ch.title || '').trim() || (rawChapters.length === 1 && fallbackTitle ? fallbackTitle : `Chapter ${n}`);
    const part = Number.isInteger(ch.part) && ch.part >= 1 ? ch.part : 1;
    const entry = {
      n,
      title,
      part,
      text,
      words: wordsIn(text),
    };
    if (ch.summary) {
      entry.summary = String(ch.summary).trim();
    }
    chapters.push(entry);
  }
  return chapters;
}

// ---------------------------------------------------------------------------
// Word (.docx) parser
// ---------------------------------------------------------------------------

/** The pictures in a drawing, one after the other: which file of the document each is (none: a chart), what is cut off its sides, and how it was turned. */
function drawnPictures(nodes, out = [], above = { mirror: false, turn: 0 }) {
  const rect = findChild(nodes, 'srcRect');
  const cutBy = (parts) => (parts.some((x) => x > 0.002) && parts[0] + parts[2] < 1 && parts[1] + parts[3] < 1 ? parts : null);
  const frame = findChild(nodeChildren(findChild(nodes, 'spPr')), 'xfrm');
  const flips = (side) => /^(?:1|true|on)$/.test(getAttr(frame, side) || '');
  // Upside down is left for right, and then half a turn.
  const quarters = Math.round((Number(getAttr(frame, 'rot')) || 0) / 5400000) + (flips('flipV') ? 2 : 0);
  const lies = frame ? { mirror: flips('flipH') !== flips('flipV'), turn: ((quarters % 4) + 4) % 4 } : above;
  for (const node of nodes) {
    const lname = localName(nodeTag(node) || '');
    const kids = nodeChildren(node);
    if (lname === 'blip') {
      out.push({ type: 'picture', id: getAttr(node, 'embed'), cut: cutBy(['l', 't', 'r', 'b'].map((side) => Math.max(0, Number(getAttr(rect, side)) || 0) / 100000)), ...lies });
    } else if (lname === 'imagedata') {
      const share = (s = '') => Math.max(0, parseFloat(s) || 0) / (/f$/.test(s) ? 65536 : /%$/.test(s) ? 100 : 1);
      out.push({ type: 'picture', id: getAttr(node, 'id') || getAttr(node, 'relid'), cut: cutBy(['cropleft', 'croptop', 'cropright', 'cropbottom'].map((side) => share(getAttr(node, side)))), ...lies });
    } else if (lname === 'chart' || lname === 'relIds') {
      out.push({ type: 'picture', id: null });
    } else if (lname !== 'txbxContent' && lname !== 'Fallback') {
      drawnPictures(kids, out, lies);
    }
  }
  return out;
}

// A direct “none” cancels an inherited setting. With no setting the parent still applies.
function runMarks(children, parent = {}) {
  const flag = (name) => parseXmlFlag(findChild(children, name));
  const marks = { ...parent };
  for (const [key, tag] of Object.entries({ underline: 'u', strike: 'strike', highlight: 'highlight', smallCaps: 'smallCaps' })) {
    const on = flag(tag);
    if (on !== null) marks[key] = on;
  }
  return marks;
}

function parseXmlFlag(el) {
  if (!el) return null;
  const val = getAttr(el, 'val');
  if (val === undefined) return true;
  const lower = val.toLowerCase();
  return lower !== '0' && lower !== 'false' && lower !== 'off' && lower !== 'none';
}

function parseDocxRels(zip, relsPath) {
  const map = new Map();
  const xml = zip.readEntryText(relsPath);
  if (!xml) return map;
  const doc = parseOrderedXml(xml, relsPath);
  const root = findChild(doc, 'Relationships');
  if (!root) return map;
  for (const rel of findChildren(nodeChildren(root), 'Relationship')) {
    const id = getAttr(rel, 'Id');
    const target = getAttr(rel, 'Target');
    if (id && target) {
      map.set(id, {
        target,
        type: getAttr(rel, 'Type') || '',
        targetMode: getAttr(rel, 'TargetMode') || '',
      });
    }
  }
  return map;
}

function parseDocxStyles(zip) {
  const rawStyles = new Map();
  const xml = zip.readEntryText('word/styles.xml');
  if (!xml) return new Map();
  const doc = parseOrderedXml(xml, 'word/styles.xml');
  const root = findChild(doc, 'styles');
  if (!root) return new Map();

  for (const st of findChildren(nodeChildren(root), 'style')) {
    const styleId = getAttr(st, 'styleId');
    if (!styleId) continue;
    const children = nodeChildren(st);
    const nameEl = findChild(children, 'name');
    const basedOnEl = findChild(children, 'basedOn');
    const pPr = findChild(children, 'pPr');
    const rPr = findChild(children, 'rPr');

    let outlineLvl = null;
    let jc = null;
    let hasNumPr = false;
    if (pPr) {
      const pPrKids = nodeChildren(pPr);
      const outEl = findChild(pPrKids, 'outlineLvl');
      if (outEl) {
        const val = Number(getAttr(outEl, 'val'));
        if (Number.isInteger(val) && val >= 0 && val <= 8) outlineLvl = val;
      }
      const jcEl = findChild(pPrKids, 'jc');
      if (jcEl) jc = getAttr(jcEl, 'val') || null;
      if (findChild(pPrKids, 'numPr')) hasNumPr = true;
    }

    let bold = null;
    let italic = null;
    if (rPr) {
      const rPrKids = nodeChildren(rPr);
      const bEl = findChild(rPrKids, 'b');
      const iEl = findChild(rPrKids, 'i');
      if (bEl) bold = parseXmlFlag(bEl);
      if (iEl) italic = parseXmlFlag(iEl);
    }

    rawStyles.set(styleId, {
      id: styleId,
      type: getAttr(st, 'type') || 'paragraph',
      name: nameEl ? (getAttr(nameEl, 'val') || '') : '',
      basedOn: basedOnEl ? (getAttr(basedOnEl, 'val') || null) : null,
      outlineLvl,
      jc,
      hasNumPr,
      marks: rPr ? runMarks(nodeChildren(rPr)) : {},
      bold,
      italic,
    });
  }

  const resolved = new Map();
  function resolveStyle(styleId, seen = new Set()) {
    if (resolved.has(styleId)) return resolved.get(styleId);
    const raw = rawStyles.get(styleId);
    if (!raw || seen.has(styleId)) return null;
    seen.add(styleId);
    const parent = raw.basedOn ? resolveStyle(raw.basedOn, seen) : null;

    const label = `${raw.id} ${raw.name}`.toLowerCase();
    let headingLevel = null;
    const hMatch = /(?:^|\s)heading\s*([1-6])(?:\s|$)/i.exec(raw.name) || /^heading([1-6])$/i.exec(raw.id);
    if (hMatch) {
      headingLevel = Number(hMatch[1]);
    } else if (raw.outlineLvl !== null && raw.outlineLvl < 6) {
      headingLevel = raw.outlineLvl + 1;
    } else if (parent && parent.headingLevel !== null) {
      headingLevel = parent.headingLevel;
    }

    const isTitle = /^title$/i.test(raw.id) || /^title$/i.test(raw.name);
    const isSubtitle = /^subtitle$/i.test(raw.id) || /^subtitle$/i.test(raw.name);
    const isQuote =
      /(?:^|\b)(?:quote|blockquote|block\s*text|intense\s*quote|epigraph)(?:\b|$)/i.test(label) ||
      Boolean(parent && parent.isQuote);
    const quoteLevel = Number(/^quote ([2-9])$/i.exec(raw.name)?.[1] || (isQuote ? 1 : 0));
    const isVerse = /(?:^|\b)(?:verse|poem|poetry)(?:\b|$)/i.test(label) || Boolean(parent && parent.isVerse);
    const isSceneBreak =
      /scene\s*break|scenebreak/i.test(label) || Boolean(parent && parent.isSceneBreak);
    const isList =
      raw.hasNumPr ||
      /list\s*(?:bullet|number|paragraph)|listbullet|listnumber/i.test(label) ||
      Boolean(parent && parent.isList);
    const isOrderedList = /list\s*number|listnumber/i.test(label) || Boolean(parent && parent.isOrderedList);

    const out = {
      id: raw.id,
      type: raw.type,
      name: raw.name,
      headingLevel,
      isTitle,
      isSubtitle,
      isQuote,
      quoteLevel,
      isVerse,
      isSceneBreak,
      isList,
      isOrderedList,
      jc: raw.jc ?? (parent ? parent.jc : null),
      marks: { ...parent?.marks, ...raw.marks },
      bold: raw.bold !== null ? raw.bold : (parent ? parent.bold : null),
      italic: raw.italic !== null ? raw.italic : (parent ? parent.italic : null),
    };
    resolved.set(styleId, out);
    return out;
  }

  for (const id of rawStyles.keys()) {
    resolveStyle(id);
  }
  return resolved;
}

function parseDocxNumbering(zip) {
  const numFormats = new Map();
  const xml = zip.readEntryText('word/numbering.xml');
  if (!xml) return numFormats;
  const doc = parseOrderedXml(xml, 'word/numbering.xml');
  const root = findChild(doc, 'numbering');
  if (!root) return numFormats;

  const abstractMap = new Map();
  const children = nodeChildren(root);

  for (const abs of findChildren(children, 'abstractNum')) {
    const absId = getAttr(abs, 'abstractNumId');
    if (!absId) continue;
    const lvls = new Map();
    for (const lvl of findChildren(nodeChildren(abs), 'lvl')) {
      const ilvl = getAttr(lvl, 'ilvl') ?? '0';
      const numFmtEl = findChild(nodeChildren(lvl), 'numFmt');
      const fmt = (numFmtEl ? getAttr(numFmtEl, 'val') : '') || '';
      const ordered = /^(?:decimal|lowerLetter|upperLetter|lowerRoman|upperRoman|ordinal)/i.test(fmt);
      lvls.set(ilvl, ordered ? 'ordered' : 'unordered');
      if (ordered) lvls.set(`${ilvl}:from`, Number(getAttr(findChild(nodeChildren(lvl), 'start'), 'val') ?? 1));
    }
    abstractMap.set(absId, lvls);
  }

  for (const num of findChildren(children, 'num')) {
    const numId = getAttr(num, 'numId');
    const absRef = findChild(nodeChildren(num), 'abstractNumId');
    const absId = absRef ? getAttr(absRef, 'val') : null;
    if (!numId || !absId) continue;
    const lvls = abstractMap.get(absId);
    if (!lvls) continue;
    for (const [ilvl, kind] of lvls.entries()) {
      numFormats.set(`${numId}:${ilvl}`, kind);
    }
    numFormats.set(`${numId}:of`, absId);
    for (const own of findChildren(nodeChildren(num), 'lvlOverride')) {
      const from = getAttr(findChild(nodeChildren(own), 'startOverride'), 'val');
      if (from == null) continue;
      numFormats.set(`${numId}:${getAttr(own, 'ilvl') ?? '0'}:from`, Number(from));
      numFormats.set(`${numId}:${getAttr(own, 'ilvl') ?? '0'}:anew`, true);
    }
  }
  return numFormats;
}

function parseDocxCoreProps(zip) {
  const props = { title: '', subtitle: '', author: '' };
  const xml = zip.readEntryText('docProps/core.xml');
  if (!xml) return props;
  let doc;
  try {
    doc = parseOrderedXml(xml, 'docProps/core.xml');
  } catch {
    return props;
  }
  const root = findChild(doc, 'coreProperties');
  if (!root) return props;
  const children = nodeChildren(root);
  const titleEl = findChild(children, 'title');
  const creatorEl = findChild(children, 'creator');
  const subjectEl = findChild(children, 'subject');
  if (titleEl) props.title = collectPlainText(nodeChildren(titleEl)).trim();
  if (creatorEl) props.author = collectPlainText(nodeChildren(creatorEl)).trim();
  if (subjectEl) props.subtitle = collectPlainText(nodeChildren(subjectEl)).trim();
  return props;
}

function extractRunTokens(runNode, styles, context, sideEffects) {
  const children = nodeChildren(runNode);
  const rPr = findChild(children, 'rPr');
  let bold = Boolean(context.baseBold);
  let italic = Boolean(context.baseItalic);
  let marks = context.marks;
  let code = false;

  if (rPr) {
    const rPrKids = nodeChildren(rPr);
    const rStyleEl = findChild(rPrKids, 'rStyle');
    // The comma the app's own Word file sets between two note marks is not part of what was written.
    if (getAttr(rStyleEl, 'val') === 'NoteComma' && collectPlainText(children) === ',') return [];
    if (rStyleEl) {
      const charStyle = styles.get(getAttr(rStyleEl, 'val') || '');
      if (charStyle) {
        // Word supplies the rule beneath a link. Only a direct underline belongs to its words.
        const under = marks?.underline;
        marks = { ...marks, ...charStyle.marks };
        if (/^(?:Followed)?Hyperlink$/i.test(charStyle.id) || /^(?:Followed ?)?Hyperlink$/i.test(charStyle.name)) marks.underline = under;
        if (charStyle.bold !== null) bold = charStyle.bold;
        if (charStyle.italic !== null) italic = charStyle.italic;
      }
    }
    const bEl = findChild(rPrKids, 'b');
    const iEl = findChild(rPrKids, 'i');
    marks = runMarks(rPrKids, marks);
    if (bEl) bold = parseXmlFlag(bEl);
    if (iEl) italic = parseXmlFlag(iEl);
    // Scripts without a slant: a dot at each letter in the East, and the app's own heavier words in the others.
    const dots = getAttr(findChild(rPrKids, 'em'), 'val');
    if (dots && dots !== 'none') italic = true;
    if (getAttr(rStyleEl, 'val') === 'SetApart') { italic = true; bold = false; }
    code = getAttr(rStyleEl, 'val') === 'InlineCode';
  }

  const tokens = [];
  for (const child of children) {
    const tag = nodeTag(child);
    if (!tag) continue;
    const lname = localName(tag);
    if (lname === 'rPr' || lname === 'instrText' || lname === 'fldChar' || lname === 'delText') {
      continue;
    }

    if (lname === 't') {
      const text = collectPlainText(nodeChildren(child));
      if (text) {
        tokens.push({ type: 'text', text, bold, italic, ...marks, code });
      }
    } else if (lname === 'tab') {
      tokens.push({ type: 'text', text: '\t', bold: false, italic: false, strike: false });
    } else if (lname === 'noBreakHyphen') {
      tokens.push({ type: 'text', text: '-', bold, italic, ...marks });
    } else if (lname === 'br') {
      const brType = (getAttr(child, 'type') || '').toLowerCase();
      if (brType === 'page') {
        tokens.push({ type: 'pageBreak' });
      } else {
        tokens.push({ type: 'br' });
      }
    } else if (lname === 'cr') {
      tokens.push({ type: 'br' });
    } else if (lname === 'footnoteReference') {
      const fnId = getAttr(child, 'id');
      if (fnId && fnId !== '-1' && fnId !== '0') {
        tokens.push({ type: 'footnote', id: `fn:${fnId}` });
      }
    } else if (lname === 'endnoteReference') {
      const enId = getAttr(child, 'id');
      if (enId && enId !== '-1' && enId !== '0') {
        tokens.push({ type: 'footnote', id: `en:${enId}` });
      }
    } else if (lname === 'footnoteRef' || lname === 'endnoteRef') {
      // Reference marker inside footnotes.xml / endnotes.xml itself — skipped.
    } else if (lname === 'commentReference') {
      if (child[wordMark]) tokens.push({ type: 'comment', text: child[wordMark] });
    } else if (lname === 'drawing' || lname === 'pict' || lname === 'object' || lname === 'AlternateContent') {
      const kids = nodeChildren(child);
      const inside = nodeChildren(lname === 'AlternateContent' ? findChild(kids, 'Choice') || findChild(kids, 'Fallback') : child);
      const boxes = findDescendants(inside, 'txbxContent');
      let pictures = drawnPictures(inside);
      // What only a newer Word can draw brings a picture of itself for the others.
      const instead = boxes.length || pictures.some((x) => x.id) ? [] : drawnPictures(nodeChildren(findChild(kids, 'Fallback')));
      if (instead.length) pictures = instead;
      if (boxes.length && sideEffects) {
        sideEffects.textBoxNodes.push(...boxes);
        addWarning(sideEffects.warnings, 'Text box content was extracted as plain paragraphs.');
      }
      tokens.push(...pictures);
    } else if (lname === 'sym') {
      const ch = getAttr(child, 'char');
      if (ch && /^[0-9a-f]+$/i.test(ch)) {
        const code = parseInt(ch, 16);
        if (code >= 0x20 && code <= 0xffff) {
          tokens.push({ type: 'text', text: String.fromCharCode(code), bold, italic, ...marks });
        }
      }
    }
  }
  return tokens;
}

/** A node of ours as the equations are read. */
const asElement = (node) => (node['#text'] !== undefined ? { type: 'text', data: String(node['#text']) } : { type: 'tag', name: nodeTag(node) || '', attribs: Object.fromEntries(Object.entries(node[':@'] || {}).map(([k, v]) => [k.replace(/^@_/, ''), v])), children: nodeChildren(node).map(asElement) });

function extractParagraphTokens(pChildren, styles, rels, baseStyle, sideEffects) {
  const tokens = [];
  const context = {
    marks: baseStyle?.headingLevel || baseStyle?.isTitle ? {} : baseStyle?.marks,
    baseBold: Boolean(baseStyle && baseStyle.bold && !baseStyle.headingLevel && !baseStyle.isTitle),
    baseItalic: Boolean(baseStyle && baseStyle.italic && !baseStyle.headingLevel && !baseStyle.isTitle && !baseStyle.isQuote),
  };

  function walk(nodes, target) {
    for (const node of nodes) {
      const tag = nodeTag(node);
      if (!tag) continue;
      const lname = localName(tag);
      if (node[wordMark]) target.push({ type: 'comment', text: node[wordMark] });
      if (
        lname === 'pPr' ||
        lname === 'del' ||
        lname === 'moveFrom' ||
        lname === 'bookmarkStart' ||
        lname === 'bookmarkEnd' ||
        lname === 'proofErr' ||
        lname === 'commentRangeStart' ||
        lname === 'commentRangeEnd'
      ) {
        continue;
      }
      if (lname === 'r') {
        target.push(...extractRunTokens(node, styles, context, sideEffects));
      } else if (lname === 'hyperlink') {
        const rId = getAttr(node, 'id');
        const rel = rId ? rels.get(rId) : null;
        const url = rel ? rel.target : '';
        const linkChildren = [];
        walk(nodeChildren(node), linkChildren);
        const said = linkChildren.filter((t) => t.type !== 'picture');
        target.push(...linkChildren.filter((t) => t.type === 'picture'));
        if (said.length) {
          target.push({ type: 'link', url, children: said });
        }
      } else if (lname === 'oMath' || lname === 'oMathPara') {
        const text = equationText(asElement(node));
        if (text) target.push({ type: 'text', text, bold: false, italic: false, strike: false });
        if (sideEffects) addWarning(sideEffects.warnings, 'Equations were written out as plain text.');
      } else if (
        lname === 'ins' ||
        lname === 'moveTo' ||
        lname === 'fldSimple' ||
        lname === 'smartTag' ||
        lname === 'sdt' ||
        lname === 'sdtContent' ||
        lname === 'customXml'
      ) {
        walk(nodeChildren(node), target);
      } else if (lname === 'AlternateContent') {
        const kids = nodeChildren(node);
        walk(nodeChildren(findChild(kids, 'Choice') || findChild(kids, 'Fallback')), target);
      }
    }
  }

  walk(pChildren, tokens);
  return tokens;
}

function parseDocxParagraph(pNode, styles, numbering, rels, warnings = null) {
  const pChildren = nodeChildren(pNode);
  const pPr = findChild(pChildren, 'pPr');
  let styleId = '';
  let outlineLvl = null;
  let pageBreakBefore = false;
  let jc = null;
  let listInfo = null;
  let isQuoteIndent = false;
  let endsSection = false;

  if (pPr) {
    const pPrKids = nodeChildren(pPr);
    const pStyleEl = findChild(pPrKids, 'pStyle');
    if (pStyleEl) styleId = getAttr(pStyleEl, 'val') || '';

    const outEl = findChild(pPrKids, 'outlineLvl');
    if (outEl) {
      const val = Number(getAttr(outEl, 'val'));
      if (Number.isInteger(val) && val >= 0 && val <= 5) outlineLvl = val;
    }

    const pbEl = findChild(pPrKids, 'pageBreakBefore');
    if (pbEl && parseXmlFlag(pbEl)) pageBreakBefore = true;

    const jcEl = findChild(pPrKids, 'jc');
    if (jcEl) jc = getAttr(jcEl, 'val') || null;

    const sectEl = findChild(pPrKids, 'sectPr');
    if (sectEl) {
      const type = findChild(nodeChildren(sectEl), 'type');
      endsSection = !type || getAttr(type, 'val') !== 'continuous';
    }

    const numPr = findChild(pPrKids, 'numPr');
    if (numPr) {
      const numKids = nodeChildren(numPr);
      const ilvlEl = findChild(numKids, 'ilvl');
      const numIdEl = findChild(numKids, 'numId');
      const ilvl = ilvlEl ? (getAttr(ilvlEl, 'val') ?? '0') : '0';
      const numId = numIdEl ? (getAttr(numIdEl, 'val') ?? '') : '';
      if (numId && numId !== '0') {
        const kind = numbering.get(`${numId}:${ilvl}`) || 'unordered';
        listInfo = { level: Math.max(0, Number(ilvl) || 0), ordered: kind === 'ordered', numId, of: numbering.get(`${numId}:of`) ?? numId, from: numbering.get(`${numId}:${ilvl}:from`), anew: numbering.has(`${numId}:${ilvl}:anew`) };
      }
    }

    const indEl = findChild(pPrKids, 'ind');
    const pBdrEl = findChild(pPrKids, 'pBdr');
    if (indEl && !listInfo) {
      const left = Number(getAttr(indEl, 'left') || 0);
      const right = Number(getAttr(indEl, 'right') || 0);
      const hasLeftBorder = Boolean(pBdrEl && findChild(nodeChildren(pBdrEl), 'left'));
      if (left >= 720 && (right >= 360 || hasLeftBorder)) {
        isQuoteIndent = true;
      }
    }
  }

  const style = styles.get(styleId) || null;
  let headingLevel = style ? style.headingLevel : null;
  if (headingLevel === null && outlineLvl !== null) {
    headingLevel = outlineLvl + 1;
  }
  if (headingLevel === null && styleId) {
    const m = /^heading\s*([1-6])$/i.exec(styleId);
    if (m) headingLevel = Number(m[1]);
  }

  const isTitle = Boolean((style && style.isTitle) || /^title$/i.test(styleId));
  const isSubtitle = Boolean((style && style.isSubtitle) || /^subtitle$/i.test(styleId));
  const isSceneBreakStyle = Boolean((style && style.isSceneBreak) || /^scene\s*break$/i.test(styleId));
  const isQuote = Boolean(
    !headingLevel &&
    !isTitle &&
    !isSubtitle &&
    !listInfo &&
    ((style && style.isQuote) || /quote|blockquote|blocktext/i.test(styleId) || isQuoteIndent)
  );
  if (!listInfo && style && style.isList && !headingLevel) {
    listInfo = { level: 0, ordered: Boolean(style.isOrderedList), numId: styleId };
  }

  const sideEffects = { warnings, textBoxNodes: [] };
  const rawTokens = extractParagraphTokens(pChildren, styles, rels, style, sideEffects);

  let leadingPageBreak = pageBreakBefore;
  let trailingPageBreak = false;
  let sawContent = false;
  const tokens = [];
  const pictures = []; // a chapter names a picture on a line of its own: before the words of this paragraph, or after

  for (const tok of rawTokens) {
    if (tok.type === 'picture') {
      pictures.push({ ...tok, after: sawContent, newPage: leadingPageBreak });
      continue;
    }
    if (tok.type === 'pageBreak') {
      if (!sawContent) {
        leadingPageBreak = true;
      } else {
        trailingPageBreak = true;
      }
      continue;
    }
    if (tok.type === 'text' && tok.text.trim()) {
      sawContent = true;
    } else if (tok.type === 'link' || tok.type === 'footnote') {
      sawContent = true;
    }
    tokens.push(tok);
  }

  const plainText = tokensPlainText(tokens).trim();
  const isAllBold =
    plainText.length > 0 &&
    tokens.every((t) => t.type !== 'text' || !t.text.trim() || t.bold);

  return {
    styleId,
    headingLevel,
    isTitle,
    isSubtitle,
    isSceneBreak: isSceneBreakStyle || (headingLevel === null && isSceneBreakText(plainText)),
    isSceneBreakStyle,
    endsSection,
    isQuote,
    quoteLevel: (isQuote && style?.quoteLevel) || 1,
    isVerse: Boolean(style?.isVerse) && !headingLevel && !listInfo,
    isCode: styleId === 'CodeBlock' && !listInfo,
    listInfo,
    jc: jc || (style ? style.jc : null),
    isAllBold,
    leadingPageBreak,
    trailingPageBreak,
    isCaption: /^caption$/i.test(style?.name || styleId),
    tokens,
    plainText,
    pictures,
    quoted: Boolean(listInfo && style?.isQuote),
    textBoxNodes: sideEffects.textBoxNodes,
  };
}

const NOTE_PICTURES = 'Pictures in the notes were left out.';

function parseDocxNotePart(zip, partPath, relsPath, rootTag, itemTag, prefix, styles, numbering, outMap, warnings) {
  const xml = zip.readEntryText(partPath);
  if (!xml) return;
  const doc = parseOrderedXml(xml, partPath);
  const root = findChild(doc, rootTag);
  if (!root) return;

  const noteRels = parseDocxRels(zip, relsPath);

  for (const item of findChildren(nodeChildren(root), itemTag)) {
    const id = getAttr(item, 'id');
    const type = (getAttr(item, 'type') || '').toLowerCase();
    if (!id || id === '-1' || id === '0' || type === 'separator' || type === 'continuationseparator') {
      continue;
    }
    const paras = [];
    if (hasDescendant(nodeChildren(item), new Set(['oMath']))) addWarning(warnings, 'Equations were written out as plain text.');
    for (const node of nodeChildren(item)) {
      const kind = localName(nodeTag(node) || '');
      if (kind === 'tbl') {
        const found = [];
        collectDocxBodyParagraphs([node], styles, numbering, noteRels, found, null);
        for (const x of found) {
          if (x.pictures.length) addWarning(warnings, NOTE_PICTURES);
          const rendered = x.table ? tableMarkdown(x, null).replace(/\n/g, '\n    ') : renderInlineTokens(x.tokens, null, { escapeInline: true }).trim();
          if (rendered) paras.push(rendered);
        }
        continue;
      }
      if (kind !== 'p') continue;
      const p = parseDocxParagraph(node, styles, numbering, noteRels, null);
      if (p.pictures.length) addWarning(warnings, NOTE_PICTURES);
      const rendered = endedLines(renderInlineTokens(p.tokens, null, { escapeInline: true }).trim());
      if (rendered) paras.push(rendered.replace(/\n(?=[^\n])/g, '\n    '));
    }
    if (paras.length) {
      outMap.set(`${prefix}:${id}`, paras.join('\n\n    '));
    }
  }
}

function parseDocxNotes(zip, styles, numbering, warnings) {
  const map = new Map();
  parseDocxNotePart(
    zip,
    'word/footnotes.xml',
    'word/_rels/footnotes.xml.rels',
    'footnotes',
    'footnote',
    'fn',
    styles,
    numbering,
    map,
    warnings
  );
  parseDocxNotePart(
    zip,
    'word/endnotes.xml',
    'word/_rels/endnotes.xml.rels',
    'endnotes',
    'endnote',
    'en',
    styles,
    numbering,
    map,
    warnings
  );
  return map;
}

/** The rows of a table or the cells of a row, also where Word has wrapped them (a content control, a tracked change). */
function partsOf(node, name) {
  return nodeChildren(node).flatMap((k) => { const is = localName(nodeTag(k) || ''); return is === name ? [k] : /^(?:sdt|sdtContent|ins|moveTo|customXml)$/.test(is) ? partsOf(k, name) : []; });
}

function tableMarkdown({ table, sides }, footnoteHandler) {
  const row = (cells) => `| ${cells.join(' | ')} |`;
  const [head, ...rows] = table.map((r) => r.map((c) => renderInlineTokens(c, footnoteHandler, { escapeInline: true }).trim().replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')));
  return [row(head), row(head.map((_, c) => (/right|end/.test(sides[c]) ? '---:' : sides[c] === 'center' ? ':---:' : '---'))), ...rows.map(row)].join('\n');
}

/** A Word table with two columns or more, every cell in its place. Null for one that only holds a layout. */
function readDocxTable(node, styles, numbering, rels, warnings) {
  const space = (text) => ({ type: 'text', text, bold: false, italic: false, strike: false }), rows = [], sides = [], said = [], pictures = [];
  for (const tr of partsOf(node, 'tr')) {
    const before = findChild(nodeChildren(findChild(nodeChildren(tr), 'trPr')), 'gridBefore'), cells = Array.from({ length: Math.min(62, Number(getAttr(before, 'val')) || 0) }, () => []);
    for (const tc of partsOf(tr, 'tc')) {
      if (hasDescendant(nodeChildren(tc), new Set(['tbl', 'txbxContent']))) return null;
      const paras = [], tokens = [];
      collectDocxBodyParagraphs(nodeChildren(tc), styles, numbering, rels, paras, said);
      for (const p of paras) {
        if (p.headingLevel !== null || p.listInfo || p.leadingPageBreak || p.trailingPageBreak) return null;
        pictures.push(...p.pictures.map((x) => ({ ...x, after: true })));
        if (!p.plainText && !p.tokens.some((t) => t.type === 'footnote')) continue;
        if (tokens.length) tokens.push(space(' '));
        tokens.push(...p.tokens);
      }
      if (paras[0]?.jc) sides[cells.length] = paras[0].jc;
      cells.push(tokens);
      const span = findChild(nodeChildren(findChild(nodeChildren(tc), 'tcPr')), 'gridSpan');
      for (let n = Math.min(62, Number(getAttr(span, 'val')) || 1); n > 1; n--) cells.push([]);
    }
    if (cells.some((c) => c.length)) rows.push(cells);
  }
  const wide = Math.max(0, ...rows.map((r) => r.length));
  if (wide < 2) return null;
  for (const r of rows) while (r.length < wide) r.push([]);
  for (const x of said) addWarning(warnings, x);
  const tokens = rows.flatMap((r, i) => [...(i ? [{ type: 'br' }] : []), ...r.filter((c) => c.length).flatMap((c, k) => [...(k ? [space(' | ')] : []), ...c])]);
  return {
    styleId: '', headingLevel: null, isTitle: false, isSubtitle: false, isSceneBreak: false, isQuote: false, listInfo: null, jc: null, isAllBold: false,
    leadingPageBreak: false, trailingPageBreak: false, tokens, plainText: tokensPlainText(tokens).trim(), pictures, textBoxNodes: [], table: rows, sides,
  };
}

function collectDocxBodyParagraphs(bodyNodes, styles, numbering, rels, out, warnings) {
  // Word sets a table's caption above it.
  const ofTable = (node, p) => {
    const next = bodyNodes.slice(bodyNodes.indexOf(node) + 1).find((n) => /^(?:p|tbl|sdt)$/.test(localName(nodeTag(n) || '')));
    return Boolean(next) && localName(nodeTag(next)) === 'tbl' && /^tab(?:le|\.|elle|leau|la|ella|ela|el)?\b/i.test(p.plainText);
  };
  for (const node of bodyNodes) {
    const tag = nodeTag(node);
    if (!tag) continue;
    const lname = localName(tag);
    if (lname === 'p') {
      const p = parseDocxParagraph(node, styles, numbering, rels, warnings);
      const over = out.at(-1);
      if (p.isCaption && over?.pictures.length && !over.plainText && !over.pictures.at(-1).caption && !collectTokenFootnoteIds(p.tokens).length && !ofTable(node, p)) {
        // What Word sets under a picture is that picture's caption, and stands nowhere else.
        over.pictures.at(-1).caption = p.tokens;
        Object.assign(p, { tokens: [], plainText: '' });
      }
      out.push(p);
      if (p.textBoxNodes && p.textBoxNodes.length > 0) {
        for (const txbx of p.textBoxNodes) {
          collectDocxBodyParagraphs(nodeChildren(txbx), styles, numbering, rels, out, warnings);
        }
      }
    } else if (lname === 'sdt') {
      const content = findChild(nodeChildren(node), 'sdtContent');
      if (content) collectDocxBodyParagraphs(nodeChildren(content), styles, numbering, rels, out, warnings);
    } else if (lname === 'ins' || lname === 'moveTo' || lname === 'customXml') {
      collectDocxBodyParagraphs(nodeChildren(node), styles, numbering, rels, out, warnings);
    } else if (lname === 'tbl') {
      const table = readDocxTable(node, styles, numbering, rels, warnings);
      if (table) { out.push(table); continue; }
      let addedRow = false;
      for (const tr of partsOf(node, 'tr')) {
        const cellTokenGroups = [];
        const pictures = [];
        for (const tc of partsOf(tr, 'tc')) {
          const cellParas = [];
          collectDocxBodyParagraphs(nodeChildren(tc), styles, numbering, rels, cellParas, warnings);
          const mergedCellTokens = [];
          for (const cp of cellParas) {
            pictures.push(...cp.pictures.map((x) => ({ ...x, after: true })));
            const hasCellContent = Boolean(cp.plainText || cp.tokens.some((t) => t.type === 'footnote'));
            if (!hasCellContent) continue;
            if (mergedCellTokens.length > 0) {
              mergedCellTokens.push({ type: 'text', text: ' ', bold: false, italic: false, strike: false });
            }
            mergedCellTokens.push(...cp.tokens);
          }
          if (mergedCellTokens.length > 0) {
            cellTokenGroups.push(mergedCellTokens);
          }
        }
        if (cellTokenGroups.length > 0 || pictures.length > 0) {
          addedRow ||= cellTokenGroups.length > 0;
          const rowTokens = [];
          for (let ci = 0; ci < cellTokenGroups.length; ci++) {
            if (ci > 0) {
              rowTokens.push({ type: 'text', text: ' | ', bold: false, italic: false, strike: false });
            }
            rowTokens.push(...cellTokenGroups[ci]);
          }
          out.push({
            styleId: '',
            headingLevel: null,
            isTitle: false,
            isSubtitle: false,
            isSceneBreak: false,
            isQuote: false,
            listInfo: null,
            jc: null,
            isAllBold: false,
            leadingPageBreak: false,
            trailingPageBreak: false,
            tokens: rowTokens,
            plainText: tokensPlainText(rowTokens).trim(),
            pictures,
            textBoxNodes: [],
          });
        }
      }
      if (addedRow) {
        addWarning(warnings, 'Tables were flattened to plain text rows.');
      }
    }
  }
}

function isLikelyHeadingAfterPageBreak(p) {
  const t = p.plainText;
  if (!t || t.length > 120 || t.includes('\n')) return false;
  if (p.isSceneBreak || p.isQuote || p.listInfo) return false;
  if (p.headingLevel !== null && p.headingLevel <= 2) return true;
  if (isExplicitChapterHeading(t) || isPartHeading(t) || isRomanHeadingLine(t, true)) return true;
  if (/[.!?]$/.test(t)) return false;
  const isCentered = p.jc === 'center';
  const isAllCaps = t.length >= 2 && /[A-Z]/.test(t) && t === t.toUpperCase();
  return isCentered || isAllCaps || p.isAllBold;
}

function renderDocxChapterBlocks(paras, notesMap, headingFootnoteIds = [], warnings = null) {
  const fnNumbers = new Map();
  const fnOrder = [];

  function footnoteHandler(fnId) {
    if (!fnNumbers.has(fnId)) {
      const next = fnOrder.length + 1;
      fnNumbers.set(fnId, next);
      fnOrder.push(fnId);
    }
    return `[^${fnNumbers.get(fnId)}]`;
  }

  // Register footnotes attached to the title, part heading, or split chapter heading first so they
  // keep original order and are emitted at the end of the chapter.
  const headingMarkers = [];
  for (const fnId of headingFootnoteIds) {
    if (notesMap.has(fnId)) {
      const marker = footnoteHandler(fnId);
      if (!headingMarkers.includes(marker)) {
        headingMarkers.push(marker);
      }
    }
  }

  const chunks = [];
  const counters = new Map();
  const begun = new Set();
  let i = 0;
  while (i < paras.length) {
    const p = paras[i];
    if (p.picture) {
      chunks.push(p.picture);
      i++;
      continue;
    }
    if (!p.listInfo) counters.clear(); // a picture between two steps of a list does not begin it again
    if (!p.plainText && !p.tokens.some((t) => t.type === 'footnote')) {
      i++;
      continue;
    }

    if (p.listInfo) {
      const listLines = [];
      const room = []; // the room each number or point takes: what stands inside its item begins after it
      const before = p.quoted ? '> ' : '';
      let shown = null;
      while (i < paras.length && paras[i].listInfo && paras[i].quoted === p.quoted) {
        const item = paras[i];
        const lineText = renderInlineTokens(item.tokens, footnoteHandler, { escapeInline: true }).trim();
        if (lineText) {
          const { level, ordered, numId, of = numId, from, anew } = item.listInfo;
          // Two numberings of one kind are one list, unless the second says that it begins anew: other programs write them so.
          const fresh = anew && !begun.has(`${numId}:${level}`);
          begun.add(`${numId}:${level}`);
          const key = `${of}:${level}`;
          if (fresh) counters.delete(key);
          // A list inside an item begins again under the next one, and another list after this one stands apart from it.
          for (const k of counters.keys()) if (k.startsWith(`${of}:`) && Number(k.slice(of.length + 1)) > level) counters.delete(k);
          if (shown && level === 0 && shown.ordered && ordered && (fresh || shown.of !== of)) listLines.push(before.trimEnd());
          if (level === 0) shown = { ordered, of };
          let mark = '-';
          if (ordered) {
            const num = counters.has(key) ? counters.get(key) + 1 : from ?? 1;
            counters.set(key, num);
            mark = `${num}.`;
          }
          room.length = Math.min(room.length, level);
          const indent = ' '.repeat(room.reduce((sum, w) => sum + (w || 0), 0));
          while (room.length < level) room.push(0);
          room[level] = mark.length + 1;
          // A line ended inside an item goes on under its words.
          const lines = lineText.split(/\s*\n\s*/).join(`  \n${before}${indent}${' '.repeat(room[level])}`);
          listLines.push(`${before}${indent}${mark} ${lines}`);
        }
        i++;
      }
      if (listLines.length) chunks.push(listLines.join('\n'));
      continue;
    }

    if (p.table) {
      chunks.push(tableMarkdown(p, footnoteHandler));
      i++;
      continue;
    }

    if (p.isSceneBreak) {
      chunks.push(/^(?:#|\*\s*\*\s*\*|⁂)$/.test(p.plainText) ? '***' : p.plainText);
      i++;
      continue;
    }

    if (p.isVerse) {
      // The lines of a poem, each where it stands. A program that makes a paragraph of every line has them one after the other.
      const poem = [];
      const own = (x) => x?.isVerse && x.isQuote === p.isQuote;
      const oneLine = (x) => !x.tokens.some((t) => t.type === 'br');
      do {
        if (poem.length && paras[i].afterGap) poem.push('');
        poem.push(...renderInlineTokens(paras[i].tokens, footnoteHandler, { escapeInline: true }).split('\n').map((l) => l.trimEnd()));
        i++;
      } while (own(paras[i]) && oneLine(paras[i]) && oneLine(paras[i - 1]));
      chunks.push(poem.map((l) => `${p.isQuote ? '> ' : ''}|${l ? ` ${l}` : ''}`).join('\n'));
      continue;
    }

    if (p.isCode) {
      const code = tokensPlainText(p.tokens);
      const fence = '`'.repeat(Math.max(3, ...(code.match(/`+/g) || []).map((x) => x.length + 1)));
      chunks.push(`${fence}\n${code}\n${fence}`);
      const atCode = p.tokens.filter(t => t.type === 'comment' && !t.text.startsWith('<!-- ax-word-start '));
      if (atCode.length) {
        chunks.push(atCode.map(t => t.text).join(''));
        if (warnings) addWarning(warnings, 'A comment on code follows the code block.');
      }
      i++;
      continue;
    }

    // Word splits a continuous italic span at every manual line break.
    // Join it only inside a single paragraph, never over a blank line.
    const tokens = [];
    for (const tok of p.tokens) {
      const prev = tokens.at(-2);
      if (tok.type === 'text' && tok.italic && !tok.code && tokens.at(-1)?.type === 'br' &&
          prev?.type === 'text' && runKeys.every(key => !!prev[key] === !!tok[key])) {
        tokens.pop();
        tokens[tokens.length - 1] = { ...prev, text: prev.text + '\n' + tok.text };
      } else tokens.push(tok);
    }
    const rendered = renderInlineTokens(tokens, footnoteHandler, { escapeInline: true }).trim();
    if (!rendered) {
      i++;
      continue;
    }

    if (p.headingLevel !== null) {
      const level = Math.max(1, Math.min(6, p.headingLevel));
      chunks.push(`${'#'.repeat(level)} ${rendered.replace(/\s*\n\s*/g, ' ')}`);
    } else if (p.isQuote) {
      const quoted = endedLines(rendered)
        .split('\n')
        .map((line) => (line.trim() ? `${'> '.repeat(p.quoteLevel)}${line.trimStart()}` : '> '.repeat(p.quoteLevel).trimEnd()))
        .join('\n');
      const before = paras[i - 1];
      // Inside one quotation the empty line is part of it, or what is deeper in would go on with the words above.
      if (before?.isQuote && !before.isVerse && Math.max(before.quoteLevel, p.quoteLevel) > 1 && chunks.length) chunks.push(`${chunks.pop()}\n>\n${quoted}`);
      else chunks.push(quoted);
    } else {
      chunks.push(endedLines(escapeMarkdownBlockStart(rendered)));
    }
    i++;
  }

  if (headingMarkers.length > 0) {
    const joinedBody = chunks.join('\n\n');
    const missingMarkers = headingMarkers.filter((m) => !joinedBody.includes(m));
    if (missingMarkers.length > 0) {
      const suffix = missingMarkers.join('');
      if (chunks.length === 0) {
        chunks.push(suffix);
      } else {
        let targetIdx = chunks.findIndex(
          (c) => !isSceneBreakText(c) && !pictureIn(c) && !/^\s*(?:`{3,}|~{3,})/.test(c) && !/^<!--[\s\S]*-->$/.test(c.trim())
        );
        if (targetIdx < 0) targetIdx = 0;
        if (pictureIn(chunks[targetIdx])) chunks.push(suffix);
        else chunks[targetIdx] = `${chunks[targetIdx].replace(/[ \t]+$/, '')}${suffix}`;
      }
      addWarning(
        warnings,
        'Footnotes on the title or chapter headings were attached to the opening text so they stay visible.'
      );
    }
  }

  if (fnOrder.length > 0) {
    const defs = [];
    for (const fnId of fnOrder) {
      const num = fnNumbers.get(fnId);
      const body = notesMap.get(fnId);
      if (body !== undefined) {
        defs.push(`[^${num}]: ${body}`);
      }
    }
    if (defs.length) {
      chunks.push(defs.join('\n\n'));
    }
  }

  return chunks.join('\n\n');
}

/**
 * The first page of a standard manuscript: a name and a count of words, perhaps an address, the title, perhaps a
 * subtitle and "by" somebody, and then a new page. Anything else on that page means it is not one, and it is kept.
 */
function readManuscriptTitlePage(paras, author) {
  const length = paras.findIndex((p, i) => i > 0 && (p.newSection || p.leadingPageBreak));
  if (length < 2 || length > 20) return null;
  const page = paras.slice(0, length);
  if (!/(?:^|\t)\s*(?:(?:about|approximately|approx\.?|circa|c\.)\s*)?\d[\d.,\u00a0\u202f ]*\s*words?$/i.test(page[0].plainText)) return null;
  if (page.some((p) => p.headingLevel !== null || p.listInfo || p.isQuote || collectTokenFootnoteIds(p.tokens).length)) return null;
  const at = page.findIndex((p) => p.isTitle);
  if (at < 1) return null;
  let subtitle = '';
  let by = '';
  const rest = page.slice(at + 1);
  for (let i = 0; i < rest.length; i++) {
    const text = rest[i].plainText.trim();
    if (rest[i].isSubtitle && !subtitle) subtitle = text;
    else if (/^by$/i.test(text) && i === rest.length - 2) by = rest[++i].plainText.trim();
    else if (/^by\s+\S/i.test(text) && i === rest.length - 1) by = text.replace(/^by\s+/i, '');
    else return null;
  }
  // Whatever else the page said (an address above the title, another name beside the count) is named to you.
  const first = page[0].plainText.split('\t');
  const names = [author, by].map((n) => String(n || '').trim().toLowerCase());
  const other = page.slice(1, at).map((p) => p.plainText.trim());
  if (first.length > 1 && first[0].trim() && !names.includes(first[0].trim().toLowerCase())) other.unshift(first[0].trim());
  return { length, title: page[at].plainText.trim(), subtitle, author: by, other };
}

/**
 * Takes away the "THE END" a manuscript closes with: the last words before any bibliography, set as a scene break,
 * or centred in a document with a manuscript's title page. Words of your own are set as ordinary paragraphs.
 */
function removeEndMark(paras, manuscript) {
  for (let i = paras.length - 1; i >= 0; i--) {
    const p = paras[i];
    if (p.plainText === 'THE END' && (p.isSceneBreakStyle || (manuscript && p.jc === 'center'))) {
      paras.splice(i, 1);
      return true;
    }
    if (p.headingLevel !== 1 && !/bibliography/i.test(p.styleId)) return false;
  }
  return false;
}

/**
 * Parts with names of their own: "The North" over "Chapter 1" and "Chapter 2". The chapters under them say so, and
 * there are two or more, as a single one is the book's title. Takes the headings in order, gives their places.
 */
function namedParts(headings, level) {
  const found = [];
  headings.forEach((h, i) => {
    if (h.level !== level || isExplicitChapterHeading(h.title)) return;
    // "Introduction" can stand under any chapter of a thesis: only one that is called a chapter counts.
    for (let j = i + 1; j < headings.length && headings[j].level > level; j++) {
      if (headings[j].level === level + 1 && /^ch/i.test(headings[j].title) && isExplicitChapterHeading(headings[j].title)) { found.push(i); break; }
    }
  });
  return found.length >= 2 ? found : [];
}

function findPartH1IndicesInDocx(bodyParas) {
  const headings = bodyParas.flatMap((p, at) => (p.headingLevel ? [{ level: p.headingLevel, title: p.plainText.trim(), at }] : []));
  const partIndices = new Set(namedParts(headings, 1).map((i) => headings[i].at));
  for (let i = 0; i < bodyParas.length; i++) {
    const p = bodyParas[i];
    if (p.headingLevel !== 1 || !isPartHeading(p.plainText, { asHeading: true })) continue;
    // Check if there is at least one Heading 2 before the next Heading 1.
    for (let j = i + 1; j < bodyParas.length; j++) {
      if (bodyParas[j].headingLevel === 1) break;
      if (bodyParas[j].headingLevel === 2) {
        partIndices.add(i);
        break;
      }
    }
  }
  return partIndices;
}

const leftOutPictures = (n) => (n === 1 ? 'A picture could not be brought in.' : `${n} pictures could not be brought in.`);

// Attach the marks before chapter detection. A heading, a text box or a deleted
// passage can disappear from the body, so account for every comment afterwards.
const wordMark = Symbol('wordMark');
function readWordComments(zip, body, warnings) {
  const starts = new Map(), ends = new Map(), references = new Map();
  for (const [tag, positions] of [['commentRangeStart', starts], ['commentRangeEnd', ends], ['commentReference', references]]) {
    for (const node of findDescendants(body, tag)) positions.set(getAttr(node, 'id'), node);
  }
  const notes = [];
  const xml = zip.readEntryText('word/comments.xml');
  if (xml) {
    const comments = findDescendants(parseOrderedXml(xml, 'word/comments.xml'), 'comment');
    if (!comments.length) addWarning(warnings, 'The Word comments file contained no readable comments.');
    const extended = zip.readEntryText('word/commentsExtended.xml');
    const parents = new Map(), ids = new Map();
    if (extended) {
      for (const ex of findDescendants(parseOrderedXml(extended, 'word/commentsExtended.xml'), 'commentEx')) {
        if (getAttr(ex, 'paraIdParent')) parents.set(getAttr(ex, 'paraId'), getAttr(ex, 'paraIdParent'));
      }
    }
    const paragraphsOf = comments.map(c => findDescendants(nodeChildren(c), 'p'));
    const keys = paragraphsOf.map((ps, i) => {
      const key = getAttr(ps.at(-1), 'paraId');
      if (key) ids.set(key, i);
      return key;
    });
    for (const c of comments) {
      const key = getAttr(c, 'id'), id = notes.length;
      const author = getAttr(c, 'author') || '', date = getAttr(c, 'date') || '';
      const paragraphs = paragraphsOf[id].map((p) => {
        const content = (nodes) => nodes.map((node) => {
          const tag = localName(nodeTag(node));
          if (tag === 't') return collectPlainText(nodeChildren(node));
          if (tag === 'tab') return '\t';
          if (tag === 'br' || tag === 'cr') return '\n';
          return tag === 'del' ? '' : content(nodeChildren(node));
        }).join('');
        return content(nodeChildren(p));
      });
      if (!paragraphs.join('').trim() || hasDescendant(nodeChildren(c), new Set(['drawing', 'object', 'pict']))) {
        addWarning(warnings, 'Only the text of a Word comment could be brought in. Keep the original document.');
      }
      const parent = ids.get(parents.get(keys[id]));
      const note = wordNote(id, author, date, paragraphs.join('\n\n'), parent);
      notes.push({ ...note, parent, startAt: starts.get(key), endAt: ends.get(key) || references.get(key) });
      references.delete(key);
      starts.delete(key);
      ends.delete(key);
    }
  }
  // A reply may have no anchor in document.xml. It follows the parent at that parent's words.
  for (const [id, note] of notes.entries()) {
    const seen = new Set([id]);
    let root = note;
    while (root.parent != null && !seen.has(root.parent)) {
      seen.add(root.parent);
      root = notes[root.parent];
    }
    if (root !== note) root.replies = (root.replies || '') + note.end;
  }
  for (const note of notes) {
    if (note.parent != null || !note.endAt || note.endAt[wordMark]) continue;
    if (note.startAt) note.startAt[wordMark] = note.start;
    note.endAt[wordMark] = note.end + (note.replies || '');
  }
  if (references.size || starts.size || ends.size) addWarning(warnings, 'A Word comment was marked in the text but its contents were missing.');
  return (chapters, title) => {
    const placed = new Set();
    for (const chapter of chapters) {
      for (const match of chapter.text.matchAll(/<!-- ax-word-end (\d+) /g)) placed.add(+match[1]);
    }
    const lost = notes.filter((_, i) => !placed.has(i));
    if (lost.length) {
      addWarning(warnings, 'Some Word comments had no place in the draft. They are at the end of the last chapter.');
      for (const ch of chapters) ch.text = ch.text.replace(/<!-- ax-word-start (\d+) -->/g, (start, id) => placed.has(+id) ? start : '');
      if (!chapters.length) chapters.push({ title, text: '' });
      chapters.at(-1).text += '\n\n' + lost.map(note => note.end).join('');
    }
    return finalizeChapters(chapters, title);
  };
}

function parseDocxBuffer(buffer, filename, options = {}, budget, taken) {
  const warnings = [];
  const zip = openSafeZip(buffer, budget);
  const docXml = zip.readEntryText('word/document.xml');
  if (!docXml) {
    throw httpError(400, 'Word document is missing word/document.xml.');
  }

  const docTree = parseOrderedXml(docXml, 'word/document.xml');
  const documentEl = findChild(docTree, 'document');
  const bodyEl = documentEl ? findChild(nodeChildren(documentEl), 'body') : null;
  if (!bodyEl) {
    throw httpError(400, 'Word document is missing a valid w:body element.');
  }

  const coreProps = parseDocxCoreProps(zip);
  const styles = parseDocxStyles(zip);
  const numbering = parseDocxNumbering(zip);
  const docRels = parseDocxRels(zip, 'word/_rels/document.xml.rels');
  const notesMap = parseDocxNotes(zip, styles, numbering, warnings);

  // Where a picture stands in the document is read here, and which file of the zip it is.
  const found = picturesFrom(zip.readEntryBytes, taken);
  let leftOut = 0;
  const stand = ({ id, cut, mirror, turn, caption, newPage }) => {
    const rel = docRels.get(id);
    const name = rel && !/^external$/i.test(rel.targetMode) ? found.take(path.posix.resolve('/word', rel.target).slice(1), { cut, mirror, turn }) : null;
    if (!name) leftOut += 1;
    const said = caption ? renderInlineTokens(caption, null, { escapeInline: true }).replace(/\s+/g, ' ').trim() : '';
    const line = (words) => `![${words}](${FOLDER}${name})`;
    // Its caption stands under it as words where the picture cannot come, or could not be read again as a caption.
    const picture = !name ? escapeMarkdownBlockStart(said) : pictureIn(line(said))?.caption === said ? line(said) : `${line('')}\n\n${escapeMarkdownBlockStart(said)}`;
    return picture ? [{ picture, newPage, listInfo: null }] : [];
  };

  const withComments = readWordComments(zip, nodeChildren(bodyEl), warnings);
  readNoteCrossReferences(nodeChildren(bodyEl));
  const allParas = [];
  collectDocxBodyParagraphs(nodeChildren(bodyEl), styles, numbering, docRels, allParas, warnings);

  // Propagate trailing page breaks, and section ends, onto the next non-empty paragraph.
  let pendingBreak = false;
  let pendingSection = false;
  let gap = false; // an empty paragraph: between two lines of a poem it parts the stanzas
  let waiting = []; // pictures: they wait for the next words, so that chapters are found by the words alone
  const paras = [];
  for (const p of allParas) {
    if (pendingSection) p.newSection = true;
    pendingSection = Boolean(p.endsSection);
    const hasContent = Boolean(p.plainText || p.tokens.some((t) => t.type === 'footnote'));
    const own = p.pictures.filter((x) => hasContent && !x.after).flatMap((x) => stand({ ...x, newPage: true }));
    const loose = p.pictures.filter((x) => !hasContent || x.after).flatMap((x) => stand({ ...x, newPage: !hasContent && (x.newPage || pendingBreak) }));
    if (!hasContent) {
      gap = true;
      waiting.push(...loose);
      if (p.leadingPageBreak || p.trailingPageBreak) pendingBreak = true;
      pendingSection ||= Boolean(p.newSection);
      continue;
    }
    p.afterGap = gap;
    gap = false;
    if (pendingBreak) {
      p.leadingPageBreak = true;
      pendingBreak = false;
    }
    if (p.trailingPageBreak) {
      pendingBreak = true;
    }
    p.above = [...waiting, ...own];
    waiting = loose;
    paras.push(p);
  }
  if (leftOut) addWarning(warnings, leftOutPictures(leftOut));
  const everything = [...paras];

  let title = coreProps.title || '';
  let subtitle = coreProps.subtitle || '';
  let byline =
    (typeof options.byline === 'string' && options.byline.trim()) ||
    (typeof options.author === 'string' && options.author.trim()) ||
    coreProps.author ||
    '';
  const kind = normalizeKind(options.kind);
  const splitMode = options.splitMode || 'auto';

  // A title page set as a manuscript's gives the title and who wrote it; it is not a chapter.
  const titlePage = readManuscriptTitlePage(paras, coreProps.author);
  if (titlePage) {
    // The page is what you see and may have retyped; the file's properties still say what it was. The page wins,
    // except where its title is only the kept one as the format sets it, in capitals. Compared as the export
    // writes it: going down from capitals would not give "ß" back.
    const asSet = (s) => String(s).replace(/\s+/g, ' ').trim().toUpperCase();
    if (titlePage.title && titlePage.title.replace(/\s+/g, ' ').trim() !== asSet(title)) title = titlePage.title;
    subtitle = titlePage.subtitle || subtitle;
    if (!options.byline?.trim?.() && !options.author?.trim?.()) byline = titlePage.author || byline;
    addWarning(warnings, titlePage.other.length
      ? `The title page was read as the title and author. These lines of it were not kept: ${titlePage.other.join(' / ')}`
      : 'The title page was read as the title and author.');
  }
  const framed = removeEndMark(paras, Boolean(titlePage));

  // Extract leading Title / Subtitle style paragraphs before chapter prose begins,
  // carrying any footnotes attached to them into the first chapter.
  let bodyStart = titlePage ? titlePage.length : 0;
  const leadingTitleFns = [];
  while (bodyStart < paras.length && (paras[bodyStart].isTitle || paras[bodyStart].isSubtitle)) {
    if (paras[bodyStart].isTitle && !title) {
      title = paras[bodyStart].plainText;
    } else if (paras[bodyStart].isSubtitle && !subtitle) {
      subtitle = paras[bodyStart].plainText;
    }
    leadingTitleFns.push(...collectTokenFootnoteIds(paras[bodyStart].tokens));
    bodyStart++;
  }

  // Skip an explicit author byline paragraph immediately after Title/Subtitle when it matches
  // the document's own author metadata and is followed by a heading or split.
  if (!titlePage && bodyStart > 0 && coreProps.author && bodyStart < paras.length) {
    const authorNorm = coreProps.author.trim().toLowerCase();
    const cur = paras[bodyStart];
    const next = paras[bodyStart + 1];
    if (cur && cur.headingLevel === null && !cur.isQuote && !cur.listInfo) {
      const curText = cur.plainText.trim().toLowerCase();
      if (
        curText === 'by' &&
        next &&
        next.headingLevel === null &&
        next.plainText.trim().toLowerCase() === authorNorm &&
        bodyStart + 2 < paras.length
      ) {
        leadingTitleFns.push(...collectTokenFootnoteIds(cur.tokens), ...collectTokenFootnoteIds(next.tokens));
        bodyStart += 2;
      } else if (
        (curText === authorNorm || curText === `by ${authorNorm}` || curText.startsWith(`${authorNorm} \u00b7 `)) &&
        bodyStart + 1 < paras.length &&
        (paras[bodyStart + 1].headingLevel !== null || isPartHeading(paras[bodyStart + 1].plainText) || isExplicitChapterHeading(paras[bodyStart + 1].plainText))
      ) {
        leadingTitleFns.push(...collectTokenFootnoteIds(cur.tokens));
        bodyStart += 1;
      }
    }
  }

  const bodyParas = paras.slice(bodyStart);
  // The pictures of a title page, or of a closing line, that is not kept go on to the words after it.
  const stays = new Set(bodyParas);
  let carried = [];
  for (const p of everything) {
    carried.push(...p.above);
    if (stays.has(p)) { p.above = carried; carried = []; }
  }
  const last = [...carried, ...waiting];
  const finalTitle = (typeof options.title === 'string' && options.title.trim()) || title || (options.chapterFile ? chapterFileTitle(filename) : titleFromFilename(filename));
  const finalSubtitle = (typeof options.subtitle === 'string' && options.subtitle.trim()) || subtitle || '';

  if (bodyParas.length === 0) {
    const text = leadingTitleFns.length || last.length ? renderDocxChapterBlocks(last, notesMap, leadingTitleFns, warnings) : '';
    return {
      title: finalTitle,
      subtitle: finalSubtitle,
      byline,
      author: byline,
      kind,
      parts: [],
      chapters: withComments([{ title: finalTitle, part: 1, text }], finalTitle),
      pictures: found.all,
      warnings,
    };
  }

  if (splitMode === 'none') {
    const text = renderDocxChapterBlocks([...bodyParas.flatMap((p) => [...p.above, p]), ...last], notesMap, leadingTitleFns, warnings);
    return {
      title: finalTitle,
      subtitle: finalSubtitle,
      byline,
      author: byline,
      kind,
      parts: [],
      chapters: withComments([{ title: finalTitle, part: 1, text }], finalTitle),
      pictures: found.all,
      warnings,
    };
  }

  const h1Count = bodyParas.filter((p) => p.headingLevel === 1).length;
  const h2Count = bodyParas.filter((p) => p.headingLevel === 2).length;
  const explicitChCount = bodyParas.filter(
    (p) => !p.isQuote && !p.listInfo && isExplicitChapterHeading(p.plainText)
  ).length;

  const partH1Indices =
    splitMode === 'auto' || splitMode === 'h2' ? findPartH1IndicesInDocx(bodyParas) : new Set();

  // If the document opens with a non-Part Heading 1 immediately followed by a Part Heading 1
  // (e.g. Heading 1 "My Book" above Heading 1 "Part One" / Heading 2 "Chapter One"), treat it
  // as the book title rather than creating an empty chapter.
  let bookTitleParaIdx = -1;
  if (
    partH1Indices.size > 0 &&
    bodyParas.length >= 2 &&
    bodyParas[0].headingLevel === 1 &&
    !partH1Indices.has(0) &&
    !isExplicitChapterHeading(bodyParas[0].plainText) &&
    partH1Indices.has(1)
  ) {
    bookTitleParaIdx = 0;
    if (!(typeof options.title === 'string' && options.title.trim()) && !title) {
      title = bodyParas[0].plainText;
    }
    leadingTitleFns.push(...collectTokenFootnoteIds(bodyParas[0].tokens));
  }

  const effectiveFinalTitle =
    (typeof options.title === 'string' && options.title.trim()) || title || finalTitle;

  function isSplitHeading(p, idx, inPartWithH2) {
    if (splitMode === 'h1') return p.headingLevel === 1;
    if (splitMode === 'h2') return p.headingLevel === 2;
    if (p.headingLevel === 1) return true;
    if (inPartWithH2 && p.headingLevel === 2) return true;
    if (p.leadingPageBreak && idx > 0 && isLikelyHeadingAfterPageBreak(p)) return true;
    if (h1Count === 0 && explicitChCount > 0 && !p.isQuote && !p.listInfo && isExplicitChapterHeading(p.plainText)) {
      return true;
    }
    if (h1Count === 0 && explicitChCount === 0 && h2Count >= 2 && p.headingLevel === 2) {
      return true;
    }
    return false;
  }

  const parts = [];
  const rawChapters = [];
  let currentPart = 1;
  let inPartWithH2 = false;
  let currentTitle = null;
  let currentParas = [];
  let currentHeadingFns = [...leadingTitleFns];
  let pendingPartFns = [];
  let hasSplit = false;
  let ahead = []; // pictures that stand before the first words of the chapter to come

  /** A picture above a heading ends the chapter before it, unless a new page began between the two. */
  function putAbove(p) {
    const opens = p.above.findIndex((x) => x.newPage);
    const before = currentTitle === null && currentParas.length === 0 ? 0 : opens < 0 ? p.above.length : opens;
    currentParas.push(...p.above.slice(0, before));
    ahead.push(...p.above.slice(before));
  }

  function flushCurrentChapter(defaultTitle = 'Opening') {
    if (currentTitle !== null || currentParas.length > 0) {
      rawChapters.push({
        title: currentTitle || defaultTitle,
        part: currentPart,
        text: renderDocxChapterBlocks(currentParas, notesMap, currentHeadingFns, warnings),
      });
      currentTitle = null;
      currentParas = [];
      currentHeadingFns = [];
    }
  }

  for (let i = 0; i < bodyParas.length; i++) {
    const p = bodyParas[i];
    if (i === bookTitleParaIdx) {
      ahead.push(...p.above);
      continue;
    }

    // Heading 1 Part header with Heading 2 chapters beneath it (works alongside Prologue / Epilogue H1s).
    if (partH1Indices.has(i)) {
      putAbove(p);
      flushCurrentChapter('Opening');
      const partNum = parts.length + 1;
      parts.push({ n: partNum, title: wordPartName(p.plainText) });
      currentPart = partNum;
      inPartWithH2 = true;
      pendingPartFns.push(...collectTokenFootnoteIds(p.tokens));
      hasSplit = true;
      continue;
    }

    if (isSplitHeading(p, i, inPartWithH2)) {
      putAbove(p);
      const nextIsSplit = bodyParas
        .slice(i + 1)
        .some((q, off) => partH1Indices.has(i + 1 + off) || isSplitHeading(q, i + 1 + off, inPartWithH2));

      // A heading with nothing under it but the next heading names a part, however long it is.
      const overNext = p.headingLevel === 1 && bodyParas[i + 1] && isSplitHeading(bodyParas[i + 1], i + 1, inPartWithH2);
      if (p.headingLevel !== 2 && nextIsSplit && isPartHeading(p.plainText, { asHeading: Boolean(overNext) })) {
        flushCurrentChapter('Opening');
        const partNum = parts.length + 1;
        parts.push({ n: partNum, title: wordPartName(p.plainText) });
        currentPart = partNum;
        pendingPartFns.push(...collectTokenFootnoteIds(p.tokens));
        hasSplit = true;
        continue;
      }

      flushCurrentChapter('Opening');
      if (p.headingLevel === 1) {
        // Standalone H1 chapter (such as Prologue or Epilogue) is not inside an H2-split Part.
        inPartWithH2 = false;
      }
      currentTitle = p.plainText;
      currentParas.push(...ahead.splice(0));
      currentHeadingFns = [...currentHeadingFns, ...pendingPartFns, ...collectTokenFootnoteIds(p.tokens)];
      pendingPartFns = [];
      hasSplit = true;
      continue;
    }

    if (pendingPartFns.length > 0) {
      currentHeadingFns.push(...pendingPartFns);
      pendingPartFns = [];
    }
    currentParas.push(...ahead.splice(0), ...p.above, p);
  }
  currentParas.push(...ahead, ...last);

  if (pendingPartFns.length > 0) {
    currentHeadingFns.push(...pendingPartFns);
    pendingPartFns = [];
  }
  if (currentTitle !== null || currentParas.length > 0 || currentHeadingFns.length > 0) {
    rawChapters.push({
      title: currentTitle || (hasSplit ? `Chapter ${rawChapters.length + 1}` : effectiveFinalTitle),
      part: currentPart,
      text: renderDocxChapterBlocks(currentParas, notesMap, currentHeadingFns, warnings),
    });
  }

  // The manuscript format writes "Chapter 2 — " before a chapter's own title. It is taken off again, where the
  // number is the chapter's own place.
  if (titlePage || framed) {
    rawChapters.forEach((ch, i) => { ch.title = String(ch.title).replace(new RegExp(`^Chapter ${i + 1} \u2014 (?=\\S)`), ''); });
  }

  return {
    title: effectiveFinalTitle,
    subtitle: finalSubtitle,
    byline,
    author: byline,
    kind,
    parts,
    chapters: withComments(rawChapters, effectiveFinalTitle),
    pictures: found.all,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Markdown (.md, .markdown) parser & shared footnote utilities
// ---------------------------------------------------------------------------

function parseYamlScalar(raw) {
  const v = String(raw || '').trim();
  if (!v || v === 'null' || v === '~') return '';
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"')
      ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, "'");
  }
  return v;
}

function extractYamlFrontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!match) return { fm: {}, body: text };

  const rawLines = match[1].split('\n');
  const fm = {};
  const keys = [];
  let hasKnownKey = false;
  let lastKey = null;
  let lastKeyAcceptsUnindentedList = false;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (keys.length === 0) return { fm: {}, body: text };
      continue;
    }
    if (trimmed.startsWith('#')) continue;

    if (lastKey && (/^\s+-\s+.+$/.test(line) || /^\s{2,}\S/.test(line))) {
      continue;
    }
    if (lastKey && lastKeyAcceptsUnindentedList && /^\s*-\s+.+$/.test(line)) {
      continue;
    }

    // Accept lowercase YAML keys and capitalized known metadata keys (e.g. "Title:", "Author:"),
    // while still rejecting epistolary prose like "Date: the third of May" or "Place: Whitby".
    const kv = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) {
      return { fm: {}, body: text };
    }

    const rawKey = kv[1];
    const key = rawKey.toLowerCase();
    if (rawKey !== key && !KNOWN_FRONT_MATTER_KEYS.has(key)) {
      return { fm: {}, body: text };
    }

    const value = parseYamlScalar(kv[2]);
    fm[key] = value;
    keys.push(key);
    lastKey = key;
    lastKeyAcceptsUnindentedList = kv[2].trim() === '';
    if (KNOWN_FRONT_MATTER_KEYS.has(key)) {
      hasKnownKey = true;
    }
  }

  if (keys.length === 0 || !hasKnownKey) {
    return { fm: {}, body: text };
  }

  if (keys.length === 1) {
    const onlyKey = keys[0];
    if (onlyKey === 'date') {
      if (!ISO_DATE_VALUE_RE.test(fm.date)) {
        return { fm: {}, body: text };
      }
    } else if (!SOLO_FRONT_MATTER_KEYS.has(onlyKey)) {
      return { fm: {}, body: text };
    }
  }

  return { fm, body: text.slice(match[0].length) };
}

function scanMarkdownHeadings(lines) {
  const headings = [];
  let fenceChar = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (fenceChar) continue;

    const hMatch = /^(#{1,6})\s+(\S.*)$/.exec(line);
    if (hMatch) {
      const title = hMatch[2].replace(/\s+#+\s*$/, '').trim();
      headings.push({ lineIndex: i, level: hMatch[1].length, title });
    }
  }
  return headings;
}

function extractHeadingFootnoteRefs(rawTitle) {
  const refs = [];
  const seen = new Set();
  for (const m of String(rawTitle || '').matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      refs.push(m[1]);
    }
  }
  const cleanTitle = String(rawTitle || '').replace(/\[\^([^\]\s]+)\](?!:)/g, '').replace(/\s+/g, ' ').trim();
  return { title: cleanTitle || String(rawTitle || '').trim(), refs };
}

function isMarkdownBlockStarter(line) {
  const s = String(line || '');
  if (!s.trim()) return true;
  if (/^\[\^[^\]\s]+\]:/.test(s)) return true;
  if (/^#{1,6}\s/.test(s)) return true;
  if (/^\s*(?:`{3,}|~{3,})/.test(s)) return true;
  if (/^\s*>/.test(s)) return true;
  if (/^\s*(?:[-*+]|\d+[.)])\s/.test(s)) return true;
  if (isSceneBreakText(s) || /^\s*(?:[-*_]\s*){3,}$/.test(s)) return true;
  return false;
}

function extractMarkdownFootnoteDefsFromText(text) {
  const lines = String(text || '').split('\n');
  const kept = [];
  const defs = [];
  let fenceChar = null;
  let fenceLen = 0;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      kept.push(line);
      i++;
      continue;
    }

    if (!fenceChar) {
      const defMatch = /^\[\^([^\]\s]+)\]:(.*)$/.exec(line);
      if (defMatch) {
        const label = defMatch[1];
        const defLines = [line];
        i++;
        let sawBlank = false;
        while (i < lines.length) {
          const next = lines[i];
          if (next.trim() === '') {
            // Blank line continues the footnote only if followed by an indented paragraph.
            if (i + 1 < lines.length && /^(?: {2,}|\t)\S/.test(lines[i + 1])) {
              defLines.push(next);
              sawBlank = true;
              i++;
              continue;
            }
            break;
          }
          if (/^(?: {2,}|\t)\S/.test(next)) {
            defLines.push(next);
            sawBlank = false;
            i++;
            continue;
          }
          // Unindented lazy continuation line within the same footnote paragraph (no blank line before it).
          if (!sawBlank && !isMarkdownBlockStarter(next)) {
            defLines.push(next);
            i++;
            continue;
          }
          break;
        }
        defs.push({ label, text: defLines.join('\n') });
        continue;
      }
    }

    kept.push(line);
    i++;
  }

  return { body: trimBlankEdgeLines(kept.join('\n')), defs };
}

function findMarkdownFootnoteRefs(text) {
  const lines = String(text || '').split('\n');
  const refs = [];
  const seen = new Set();
  let fenceChar = null;
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (fenceChar) continue;

    const withoutCode = line.replace(/`+[^`]*`+/g, '');
    for (const m of withoutCode.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
      const label = m[1];
      if (!seen.has(label)) {
        seen.add(label);
        refs.push(label);
      }
    }
  }
  return refs;
}

function rewriteMarkdownFootnoteRefs(text, labelMap) {
  if (labelMap.size === 0) return text;
  const lines = String(text || '').split('\n');
  let fenceChar = null;
  let fenceLen = 0;
  const out = [];

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      out.push(line);
      continue;
    }
    if (fenceChar) {
      out.push(line);
      continue;
    }

    // Rewrite references outside inline code spans.
    const parts = line.split(/(`+[^`]*`+)/g);
    for (let pi = 0; pi < parts.length; pi += 2) {
      parts[pi] = parts[pi].replace(/\[\^([^\]\s]+)\](?!:)/g, (match, label) => {
        return labelMap.has(label) ? `[^${labelMap.get(label)}]` : match;
      });
    }
    out.push(parts.join(''));
  }
  return out.join('\n');
}

function joinMarkdownScenes(sceneTexts, separator = '\n\n***\n\n') {
  const nonEmpty = sceneTexts.map((s) => trimBlankEdgeLines(s)).filter(Boolean);
  if (nonEmpty.length === 0) return '';
  if (nonEmpty.length === 1) return nonEmpty[0];

  let nextNum = 1;
  const bodies = [];
  const allDefs = [];

  for (const scene of nonEmpty) {
    const { body, defs } = extractMarkdownFootnoteDefsFromText(scene);
    if (defs.length === 0) {
      bodies.push(scene);
      continue;
    }

    const defByLabel = new Map();
    for (const d of defs) {
      if (!defByLabel.has(d.label)) defByLabel.set(d.label, d.text);
    }

    const labelMap = new Map();
    const orderedLabels = [];
    for (const ref of findMarkdownFootnoteRefs(body)) {
      if (defByLabel.has(ref) && !labelMap.has(ref)) {
        labelMap.set(ref, String(nextNum++));
        orderedLabels.push(ref);
      }
    }
    for (const d of defs) {
      if (!labelMap.has(d.label)) {
        labelMap.set(d.label, String(nextNum++));
        orderedLabels.push(d.label);
      }
    }

    const rewrittenBody = rewriteMarkdownFootnoteRefs(body, labelMap);
    if (rewrittenBody) bodies.push(rewrittenBody);

    for (const oldLabel of orderedLabels) {
      const newLabel = labelMap.get(oldLabel);
      const rawDef = defByLabel.get(oldLabel);
      const rewrittenDef = rawDef.replace(/^\[\^[^\]\s]+\]:/, `[^${newLabel}]:`);
      allDefs.push(rewrittenDef);
    }
  }

  const joined = bodies.join(separator);
  if (allDefs.length === 0) return joined;
  return joined ? `${joined}\n\n${allDefs.join('\n\n')}` : allDefs.join('\n\n');
}

function attachHeadingFootnoteRefsToBody(body, headingRefs) {
  if (!Array.isArray(headingRefs) || headingRefs.length === 0) {
    return { body, attached: false };
  }
  const existing = new Set(findMarkdownFootnoteRefs(body));
  const missing = [];
  for (const ref of headingRefs) {
    if (!existing.has(ref) && !missing.includes(ref)) {
      missing.push(ref);
    }
  }
  if (missing.length === 0) {
    return { body, attached: false };
  }
  const suffix = missing.map((r) => `[^${r}]`).join('');
  const trimmed = trimBlankEdgeLines(body || '');
  if (!trimmed) {
    return { body: suffix, attached: true };
  }

  // Scan lines while tracking fenced code blocks and multi-line HTML comments so we never
  // split inside a code block, append onto a closing fence, or hide a marker inside a comment.
  const lines = trimmed.split('\n');
  let fenceChar = null;
  let fenceLen = 0;
  let inHtmlComment = false;
  let targetLineIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false;
      continue;
    }
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (fenceChar) continue;
    const t = line.trim();
    if (!t || isSceneBreakText(t) || /^<!--[\s\S]*-->$/.test(t)) continue;
    if (t.startsWith('<!--') && !t.includes('-->')) {
      inHtmlComment = true;
      continue;
    }

    // Found the start of the first prose block outside fences/comments: advance to its last line.
    let endIdx = i;
    while (
      endIdx + 1 < lines.length &&
      lines[endIdx + 1].trim() !== '' &&
      !/^\s*(`{3,}|~{3,})/.test(lines[endIdx + 1]) &&
      !lines[endIdx + 1].trim().startsWith('<!--') &&
      !isSceneBreakText(lines[endIdx + 1].trim())
    ) {
      endIdx += 1;
    }
    targetLineIdx = endIdx;
    break;
  }

  if (targetLineIdx < 0) {
    return { body: `${suffix}\n\n${trimmed}`, attached: true };
  }
  lines[targetLineIdx] = `${lines[targetLineIdx].replace(/[ \t]+$/, '')}${suffix}`;
  return { body: lines.join('\n'), attached: true };
}

function redistributeMarkdownFootnotes(rawChapters, warnings = null) {
  const hasAnyHeadingRefs = rawChapters.some(
    (ch) => Array.isArray(ch.headingFootnoteRefs) && ch.headingFootnoteRefs.length > 0
  );
  if (rawChapters.length <= 1 && !hasAnyHeadingRefs) return rawChapters;

  const strippedBodies = [];
  const localDefsByChapter = [];
  const allDefs = [];

  for (let i = 0; i < rawChapters.length; i++) {
    const { body, defs } = extractMarkdownFootnoteDefsFromText(rawChapters[i].text);
    strippedBodies.push(body);
    const localMap = new Map();
    for (const d of defs) {
      const entry = { label: d.label, text: d.text, originChapter: i, used: false };
      allDefs.push(entry);
      if (!localMap.has(d.label)) {
        localMap.set(d.label, entry);
      }
    }
    localDefsByChapter.push(localMap);
  }

  if (allDefs.length === 0 && !hasAnyHeadingRefs) return rawChapters;

  const chapterDefs = rawChapters.map(() => []);

  // Pass 1: Claim local (same-chapter) definitions first so per-chapter [^1] numbering never collides.
  const unresolvedRefsByChapter = rawChapters.map(() => []);
  for (let i = 0; i < rawChapters.length; i++) {
    const headingRefs = Array.isArray(rawChapters[i].headingFootnoteRefs)
      ? rawChapters[i].headingFootnoteRefs
      : [];
    const bodyRefs = findMarkdownFootnoteRefs(strippedBodies[i]);
    const combinedRefs = [];
    const seen = new Set();
    for (const ref of [...headingRefs, ...bodyRefs]) {
      if (!seen.has(ref)) {
        seen.add(ref);
        combinedRefs.push(ref);
      }
    }

    const localMap = localDefsByChapter[i];
    for (const label of combinedRefs) {
      if (localMap.has(label)) {
        const entry = localMap.get(label);
        entry.used = true;
        chapterDefs[i].push({ label, text: entry.text });
      } else {
        unresolvedRefsByChapter[i].push(label);
      }
    }
  }

  // Pass 2: Resolve cross-chapter references from unclaimed definitions first, else any matching definition.
  for (let i = 0; i < rawChapters.length; i++) {
    for (const label of unresolvedRefsByChapter[i]) {
      const candidate =
        allDefs.find((d) => d.label === label && !d.used) ||
        allDefs.find((d) => d.label === label);
      if (candidate) {
        candidate.used = true;
        chapterDefs[i].push({ label, text: candidate.text });
      }
    }
  }

  // Pass 3: Keep any unreferenced orphan definitions in their original chapter so no words are lost.
  for (const entry of allDefs) {
    if (!entry.used) {
      chapterDefs[entry.originChapter].push({ label: entry.label, text: entry.text });
    }
  }

  return rawChapters.map((ch, idx) => {
    const headingRefs = Array.isArray(ch.headingFootnoteRefs) ? ch.headingFootnoteRefs : [];
    const attached = attachHeadingFootnoteRefsToBody(strippedBodies[idx], headingRefs);
    if (attached.attached) {
      addWarning(
        warnings,
        'Footnotes on the title or chapter headings were attached to the opening text so they stay visible.'
      );
    }
    const body = attached.body;
    const defs = chapterDefs[idx].map((d) => d.text);
    if (defs.length === 0) return { ...ch, text: body };
    const joinedDefs = defs.join('\n\n');
    const combined = body ? `${body}\n\n${joinedDefs}` : joinedDefs;
    return { ...ch, text: combined };
  });
}

const STANDALONE_H2_MATTER_RE = /^(?:dedication|epigraph|prologue|epilogue|preface|foreword|introduction|conclusion|afterword|interlude|coda|bibliography|references|works\s+cited|further\s+reading|appendix(?:\b.*)?|notes|endnotes|(?:a\s+)?notes?\s+on\s+.+|(?:author|translator|editor)['\u2019]?s?\s+notes?|about\s+the\s+(?:author|book)|acknowledg(?:e)?ments?(?:\s+and\s+thanks)?|thanks|glossary|colophon|index)$/i;

function findPartLinesInMarkdown(headings, partLevel = 1, lines = null) {
  const chapterLevel = partLevel + 1;
  const candidates = [];
  const allPartLevelLines = new Set();
  const named = new Set(namedParts(headings.map((h) => ({ level: h.level, title: extractHeadingFootnoteRefs(h.title).title.trim() })), partLevel));
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    if (h.level !== partLevel || !(named.has(i) || isPartHeading(h.title, { asHeading: true }))) continue;
    allPartLevelLines.add(h.lineIndex);
    const children = [];
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].level <= partLevel) break;
      if (headings[j].level === chapterLevel) children.push(headings[j]);
    }
    // "# Part One" with nothing under it but "# Chapter 1", both of one size
    const after = headings[i + 1];
    const alone = partLevel === 1 && lines && after?.level === 1 && !isPartHeading(after.title, { asHeading: true }) &&
      lines.slice(h.lineIndex + 1, after.lineIndex).every((l) => !l.trim());
    if (children.length > 0 || alone) candidates.push({ heading: h, children });
  }
  if (candidates.length === 0) return new Set();
  // Parts and chapters of one size: a part with a motto under it, or with nothing yet, is a part like the others.
  if (candidates.some((c) => c.children.length === 0)) {
    return candidates.length * 2 >= allPartLevelLines.size ? allPartLevelLines : new Set(candidates.filter((c) => c.children.length).map((c) => c.heading.lineIndex));
  }

  if (partLevel === 2) {
    const candidateLines = new Set(candidates.map((c) => c.heading.lineIndex));
    const otherH2s = headings.filter((h) => h.level === 2 && !allPartLevelLines.has(h.lineIndex));

    // If sibling `##` headings are explicitly numbered chapters ("## Chapter 1"), `##` is the chapter level.
    const hasExplicitChapterSiblingH2 = otherH2s.some((h) => {
      const clean = extractHeadingFootnoteRefs(h.title).title.trim();
      return /^chapter\b|^ch\.\s/i.test(clean);
    });
    if (hasExplicitChapterSiblingH2) return new Set();

    // If any candidate has explicit chapter children (`### Chapter 1`, `### I`, etc.), treat it as a part
    // regardless of trailing matter headings or intro text.
    const hasExplicitChapterChild = candidates.some(({ children }) =>
      children.some((c) => {
        const clean = extractHeadingFootnoteRefs(c.title).title.trim();
        return isExplicitChapterHeading(clean) || isRomanHeadingLine(clean, true);
      })
    );
    if (hasExplicitChapterChild) return candidateLines;

    // Two or more `## Part ...` headings (including an empty draft part such as `## Part Two`) indicate real parts.
    if (allPartLevelLines.size >= 2) {
      return candidateLines;
    }

    // A single `## Part ...` heading among other non-frontmatter `##` chapters (e.g. `## Arrival`, `## Return`)
    // is a chapter whose title happens to look like a part, not a part.
    const hasOrdinaryChapterH2 = otherH2s.some(
      (h) => !STANDALONE_H2_MATTER_RE.test(extractHeadingFootnoteRefs(h.title).title.trim())
    );
    if (hasOrdinaryChapterH2) return new Set();

    // A lone `## Part ...` heading with multi-paragraph or lengthy non-blockquote body prose
    // before non-chapter `###` subheadings is a chapter with subheadings, not a part.
    // A single short intro paragraph or blockquote epigraph stays a part.
    const { heading, children } = candidates[0];
    if (Array.isArray(lines)) {
      const paragraphs = [];
      let cur = [];
      for (let li = heading.lineIndex + 1; li < children[0].lineIndex; li++) {
        const trimmed = lines[li].trim();
        if (!trimmed) {
          if (cur.length) {
            paragraphs.push(cur.join(' '));
            cur = [];
          }
          continue;
        }
        if (trimmed.startsWith('>')) continue;
        cur.push(trimmed);
      }
      if (cur.length) paragraphs.push(cur.join(' '));
      const totalChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
      if (paragraphs.length >= 2 || totalChars > 240) {
        return new Set();
      }
    }
    return candidateLines;
  }

  return new Set(candidates.map((c) => c.heading.lineIndex));
}

function isLeadingTitleMetaOnly(lines, { byline, subtitle }) {
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  const bylineNorm = String(byline || '').trim().toLowerCase();
  const subNorm = String(subtitle || '').trim().toLowerCase();
  return nonEmpty.every((line) => {
    const low = line.toLowerCase();
    if (bylineNorm && (low === `by ${bylineNorm}` || low === bylineNorm)) return true;
    if (subNorm && (low === `*${subNorm}*` || low === `_${subNorm}_` || low === subNorm)) return true;
    return false;
  });
}

function parseMarkdownDraft(rawText, filename, options = {}, warnings = []) {
  const normalized = normalizeNewlines(rawText);
  const { fm, body } = extractYamlFrontMatter(normalized);

  if (!body.trim()) {
    throw httpError(400, 'Markdown draft contains no text.');
  }

  let title = (typeof options.title === 'string' && options.title.trim()) || fm.title || '';
  const subtitle = (typeof options.subtitle === 'string' && options.subtitle.trim()) || fm.subtitle || '';
  const byline =
    (typeof options.byline === 'string' && options.byline.trim()) ||
    (typeof options.author === 'string' && options.author.trim()) ||
    fm.byline ||
    fm.author ||
    '';
  const kind = normalizeKind(options.kind || fm.kind);
  const splitMode = options.splitMode || 'auto';

  const lines = body.split('\n');
  const firstNonBlankIdx = lines.findIndex((l) => l.trim() !== '');
  const headings = scanMarkdownHeadings(lines);
  const h1s = headings.filter((h) => h.level === 1);
  const h2s = headings.filter((h) => h.level === 2);

  if (splitMode === 'none') {
    const finalTitle = title || titleFromFilename(filename);
    return {
      title: finalTitle,
      subtitle,
      byline,
      author: byline,
      kind,
      parts: [],
      chapters: finalizeChapters([{ title: finalTitle, part: 1, text: body }], finalTitle),
      warnings,
    };
  }

  const partH1Lines =
    splitMode === 'auto' || splitMode === 'h2' ? findPartLinesInMarkdown(headings, 1, lines) : new Set();
  const partH2Lines =
    splitMode === 'auto' && partH1Lines.size === 0 ? findPartLinesInMarkdown(headings, 2, lines) : new Set();

  let splitLevel = null;
  let bookTitleHeadingIdx = -1;
  let mixedPartMode = false;
  let activePartLines = partH1Lines;
  let activePartLevel = 1;

  if (splitMode === 'h1') {
    if (h1s.length > 0) splitLevel = 1;
  } else if (splitMode === 'h2') {
    if (h1s.length === 1 && h1s[0].lineIndex === firstNonBlankIdx && !partH1Lines.has(h1s[0].lineIndex)) {
      bookTitleHeadingIdx = h1s[0].lineIndex;
      if (!title) title = extractHeadingFootnoteRefs(h1s[0].title).title;
    } else if (partH1Lines.size > 0) {
      mixedPartMode = true;
      if (
        h1s.length >= 2 &&
        h1s[0].lineIndex === firstNonBlankIdx &&
        !partH1Lines.has(h1s[0].lineIndex) &&
        partH1Lines.has(h1s[1].lineIndex) &&
        !isExplicitChapterHeading(extractHeadingFootnoteRefs(h1s[0].title).title) &&
        lines.slice(h1s[0].lineIndex + 1, h1s[1].lineIndex).every((l) => l.trim() === '')
      ) {
        bookTitleHeadingIdx = h1s[0].lineIndex;
        if (!title) title = extractHeadingFootnoteRefs(h1s[0].title).title;
      }
    }
    if (h2s.length > 0) splitLevel = 2;
  } else {
    // auto
    if (partH1Lines.size > 0) {
      mixedPartMode = true;
      splitLevel = 1;
      if (
        h1s.length >= 2 &&
        h1s[0].lineIndex === firstNonBlankIdx &&
        !partH1Lines.has(h1s[0].lineIndex) &&
        partH1Lines.has(h1s[1].lineIndex) &&
        !isExplicitChapterHeading(extractHeadingFootnoteRefs(h1s[0].title).title) &&
        lines.slice(h1s[0].lineIndex + 1, h1s[1].lineIndex).every((l) => l.trim() === '')
      ) {
        bookTitleHeadingIdx = h1s[0].lineIndex;
        if (!title) title = extractHeadingFootnoteRefs(h1s[0].title).title;
      }
    } else if (
      partH2Lines.size > 0 &&
      (h1s.length === 0 || (h1s.length === 1 && h1s[0].lineIndex === firstNonBlankIdx))
    ) {
      if (h1s.length === 1) {
        bookTitleHeadingIdx = h1s[0].lineIndex;
        if (!title) title = extractHeadingFootnoteRefs(h1s[0].title).title;
      }
      mixedPartMode = true;
      activePartLines = partH2Lines;
      activePartLevel = 2;
      splitLevel = 2;
    } else if (h1s.length >= 2) {
      splitLevel = 1;
    } else if (h1s.length === 1 && h1s[0].lineIndex === firstNonBlankIdx && h2s.length >= 1) {
      bookTitleHeadingIdx = h1s[0].lineIndex;
      if (!title) title = extractHeadingFootnoteRefs(h1s[0].title).title;
      splitLevel = 2;
    } else if (h1s.length === 0 && h2s.length >= 2) {
      splitLevel = 2;
    } else if (h1s.length === 1) {
      splitLevel = 1;
    } else if (h2s.length === 1) {
      splitLevel = 2;
    }
  }

  const finalTitle = title || titleFromFilename(filename);

  if (!splitLevel && !mixedPartMode) {
    return {
      title: finalTitle,
      subtitle,
      byline,
      author: byline,
      kind,
      parts: [],
      chapters: finalizeChapters([{ title: finalTitle, part: 1, text: body }], finalTitle),
      warnings,
    };
  }

  const parts = [];
  const rawChapters = [];
  const headingByLine = new Map(headings.map((h) => [h.lineIndex, h]));

  let currentPart = 1;
  let inPartWithSubChapters = false;
  let currentTitle = null;
  let currentHeadingRefs = [];
  let pendingPartRefs = [];
  let currentLines = [];

  function flushChapter(fallback) {
    if (
      currentTitle === null &&
      rawChapters.length === 0 &&
      parts.length === 0 &&   // under a part's title a line is yours, even one that is your name
      bookTitleHeadingIdx >= 0 &&
      isLeadingTitleMetaOnly(currentLines, { byline, subtitle })
    ) {
      currentLines = [];
      return;
    }
    if (currentTitle !== null || currentLines.join('\n').trim()) {
      rawChapters.push({
        title: currentTitle || fallback,
        part: currentPart,
        text: currentLines.join('\n'),
        headingFootnoteRefs: currentHeadingRefs,
      });
      currentTitle = null;
      currentHeadingRefs = [];
      currentLines = [];
    }
  }

  for (let i = 0; i < lines.length; i++) {
    if (i === bookTitleHeadingIdx) {
      const th = headingByLine.get(i);
      if (th) pendingPartRefs.push(...extractHeadingFootnoteRefs(th.title).refs);
      continue;
    }
    const h = headingByLine.get(i);

    if (h && mixedPartMode && activePartLines.has(i)) {
      flushChapter('Opening');
      const { title: partTitle, refs } = extractHeadingFootnoteRefs(h.title);
      const partNum = parts.length + 1;
      parts.push({ n: partNum, title: partTitle });
      currentPart = partNum;
      inPartWithSubChapters = true;
      pendingPartRefs.push(...refs);
      continue;
    }

    const startsChapter =
      h &&
      (mixedPartMode
        ? h.level === activePartLevel || (inPartWithSubChapters && h.level === activePartLevel + 1)
        : h.level === splitLevel);

    if (startsChapter) {
      flushChapter('Opening');
      if (mixedPartMode && h.level === activePartLevel) {
        inPartWithSubChapters = false;
      }
      const { title: cleanTitle, refs } = extractHeadingFootnoteRefs(h.title);
      currentTitle = cleanTitle;
      currentHeadingRefs = [...pendingPartRefs, ...refs];
      pendingPartRefs = [];
      continue;
    }

    currentLines.push(lines[i]);
  }

  if (pendingPartRefs.length > 0) {
    currentHeadingRefs.push(...pendingPartRefs);
    pendingPartRefs = [];
  }
  flushChapter(finalTitle);

  if (rawChapters.length === 0) {
    throw httpError(400, 'Markdown draft contains no text.');
  }

  const chaptersWithNotes = redistributeMarkdownFootnotes(rawChapters, warnings);

  return {
    title: finalTitle,
    subtitle,
    byline,
    author: byline,
    kind,
    parts,
    chapters: finalizeChapters(chaptersWithNotes, finalTitle),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Plain text (.txt) parser
// ---------------------------------------------------------------------------

function extractSectionTitleAndBody(sectionText, index) {
  const trimmed = trimBlankEdgeLines(sectionText);
  if (!trimmed) return null;
  const lines = trimmed.split('\n');
  const first = lines[0].trim();

  if (
    lines.length >= 2 &&
    first.length <= 100 &&
    (isExplicitChapterHeading(first) ||
      isRomanHeadingLine(first, true) ||
      (lines[1].trim() === '' && !/[.!?]$/.test(first)))
  ) {
    const rest = trimBlankEdgeLines(lines.slice(1).join('\n'));
    if (rest) {
      return { title: first, text: rest };
    }
  }
  return { title: `Chapter ${index + 1}`, text: trimmed };
}

function parsePlainTextDraft(rawText, filename, options = {}, warnings = []) {
  const normalized = normalizeNewlines(rawText);
  if (!normalized.trim()) {
    throw httpError(400, 'Plain text draft is empty.');
  }

  const finalTitle = (typeof options.title === 'string' && options.title.trim()) || titleFromFilename(filename);
  const subtitle = (typeof options.subtitle === 'string' && options.subtitle.trim()) || '';
  const byline =
    (typeof options.byline === 'string' && options.byline.trim()) ||
    (typeof options.author === 'string' && options.author.trim()) ||
    '';
  const kind = normalizeKind(options.kind);
  const splitMode = options.splitMode || 'auto';

  if (splitMode === 'none') {
    return {
      title: finalTitle,
      subtitle,
      byline,
      author: byline,
      kind,
      parts: [],
      chapters: finalizeChapters([{ title: finalTitle, part: 1, text: normalized }], finalTitle),
      warnings,
    };
  }

  // 1. Form feed splitting (\f)
  if (normalized.includes('\f')) {
    const sections = normalized.split('\f').filter((s) => s.trim() !== '');
    if (sections.length >= 2) {
      const rawChapters = [];
      for (let i = 0; i < sections.length; i++) {
        const extracted = extractSectionTitleAndBody(sections[i], i);
        if (extracted) rawChapters.push({ ...extracted, part: 1 });
      }
      return {
        title: finalTitle,
        subtitle,
        byline,
        author: byline,
        kind,
        parts: [],
        chapters: finalizeChapters(rawChapters, finalTitle),
        warnings,
      };
    }
  }

  const lines = normalized.split('\n');

  // 2. Explicit `===` divider splitting
  const eqDividerIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^={3,}\s*$/.test(lines[i])) {
      const prevBlank = i === 0 || lines[i - 1].trim() === '';
      const nextBlank = i === lines.length - 1 || lines[i + 1].trim() === '';
      if (prevBlank && nextBlank) eqDividerIndices.push(i);
    }
  }

  // 3. Chapter / Part / Roman numeral line detection
  const markers = [];
  const romanCandidates = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const prevBlank = i === 0 || lines[i - 1].trim() === '';
    const nextBlank = i === lines.length - 1 || lines[i + 1].trim() === '';

    if (prevBlank && isPartHeading(trimmed)) {
      markers.push({ lineIndex: i, kind: 'part', title: trimmed });
      continue;
    }
    if (prevBlank && isExplicitChapterHeading(trimmed)) {
      markers.push({ lineIndex: i, kind: 'chapter', title: trimmed });
      continue;
    }
    if (prevBlank && nextBlank && isRomanHeadingLine(trimmed, true)) {
      romanCandidates.push({ lineIndex: i, kind: 'chapter', title: trimmed });
    }
  }

  if (romanCandidates.length >= 2 || (romanCandidates.length >= 1 && markers.length >= 1)) {
    markers.push(...romanCandidates);
    markers.sort((a, b) => a.lineIndex - b.lineIndex);
  }

  const hasChapterMarkers = markers.some((m) => m.kind === 'chapter');
  if (hasChapterMarkers) {
    const markerByLine = new Map(markers.map((m) => [m.lineIndex, m]));
    const parts = [];
    const rawChapters = [];
    let currentPart = 1;
    let currentTitle = null;
    let currentLines = [];

    for (let i = 0; i < lines.length; i++) {
      const marker = markerByLine.get(i);
      if (marker) {
        const prevText = trimBlankEdgeLines(currentLines.join('\n'));
        if (currentTitle === null && prevText) {
          rawChapters.push({ title: 'Front Matter', part: currentPart, text: prevText });
        } else if (currentTitle !== null) {
          rawChapters.push({ title: currentTitle, part: currentPart, text: prevText });
        }

        if (marker.kind === 'part') {
          const partNum = parts.length + 1;
          parts.push({ n: partNum, title: marker.title });
          currentPart = partNum;
          currentTitle = null;
          currentLines = [];
        } else {
          currentTitle = marker.title;
          currentLines = [];
        }
        continue;
      }
      currentLines.push(lines[i]);
    }

    const tailText = trimBlankEdgeLines(currentLines.join('\n'));
    if (currentTitle !== null || tailText) {
      rawChapters.push({
        title: currentTitle || `Chapter ${rawChapters.length + 1}`,
        part: currentPart,
        text: tailText,
      });
    }

    return {
      title: finalTitle,
      subtitle,
      byline,
      author: byline,
      kind,
      parts,
      chapters: finalizeChapters(rawChapters, finalTitle),
      warnings,
    };
  }

  // Fall back to `===` divider splitting if present
  if (eqDividerIndices.length > 0) {
    const sections = [];
    let start = 0;
    for (const idx of eqDividerIndices) {
      const chunk = lines.slice(start, idx).join('\n');
      if (chunk.trim()) sections.push(chunk);
      start = idx + 1;
    }
    const last = lines.slice(start).join('\n');
    if (last.trim()) sections.push(last);

    if (sections.length >= 2) {
      const rawChapters = [];
      for (let i = 0; i < sections.length; i++) {
        const extracted = extractSectionTitleAndBody(sections[i], i);
        if (extracted) rawChapters.push({ ...extracted, part: 1 });
      }
      return {
        title: finalTitle,
        subtitle,
        byline,
        author: byline,
        kind,
        parts: [],
        chapters: finalizeChapters(rawChapters, finalTitle),
        warnings,
      };
    }
  }

  // Fallback: single chapter
  return {
    title: finalTitle,
    subtitle,
    byline,
    author: byline,
    kind,
    parts: [],
    chapters: finalizeChapters([{ title: finalTitle, part: 1, text: normalized }], finalTitle),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// RTF to Markdown converter (for Scrivener)
// ---------------------------------------------------------------------------

function decodeCp1252Byte(byte) {
  if (CP1252_HIGH[byte] !== undefined) return CP1252_HIGH[byte];
  return String.fromCharCode(byte);
}

export function rtfToMarkdown(rtfString, warnings = null) {
  const input = String(rtfString ?? '');
  if (!input.trim()) return '';
  if (!/^\s*\{\\rtf/i.test(input)) {
    return trimBlankEdgeLines(normalizeNewlines(input));
  }

  const stack = [];
  let state = { bold: false, italic: false, uc: 1, skip: false, ignorable: false };
  const paragraphs = [];
  let currentTokens = [];
  const footnotes = [];
  let activeFootnote = null;

  function emitText(text) {
    if (state.skip || !text) return;
    const tok = {
      type: 'text',
      text,
      bold: state.bold,
      italic: state.italic,
      strike: false,
    };
    if (activeFootnote) {
      activeFootnote.tokens.push(tok);
    } else {
      currentTokens.push(tok);
    }
  }

  function finishParagraph() {
    if (state.skip) return;
    if (activeFootnote) {
      const rendered = renderInlineTokens(activeFootnote.tokens, null, { escapeInline: true }).replace(/[ \t]+$/g, '');
      if (rendered.trim()) activeFootnote.paragraphs.push(rendered.trim());
      activeFootnote.tokens = [];
      return;
    }
    const plain = tokensPlainText(currentTokens).trim();
    const rendered = isSceneBreakText(plain)
      ? plain
      : renderInlineTokens(currentTokens, null, { escapeInline: true });
    paragraphs.push(rendered.replace(/[ \t]+$/g, ''));
    currentTokens = [];
  }

  function closeActiveFootnote() {
    if (!activeFootnote) return;
    if (activeFootnote.tokens.length > 0) {
      const rendered = renderInlineTokens(activeFootnote.tokens, null, { escapeInline: true }).replace(/[ \t]+$/g, '');
      if (rendered.trim()) activeFootnote.paragraphs.push(rendered.trim());
    }
    const body = activeFootnote.paragraphs.join('\n\n    ').trim();
    activeFootnote = null;
    if (body) {
      footnotes.push(body);
      const num = footnotes.length;
      currentTokens.push({ type: 'text', text: `[^${num}]`, bold: false, italic: false, strike: false });
    }
  }

  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    if (ch === '{') {
      stack.push({ ...state });
      state.ignorable = false;
      i++;
      continue;
    }

    if (ch === '}') {
      const closingDepth = stack.length;
      if (activeFootnote && closingDepth === activeFootnote.startDepth) {
        closeActiveFootnote();
      }
      state = stack.length > 0 ? stack.pop() : { bold: false, italic: false, uc: 1, skip: false, ignorable: false };
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    if (ch === '\\') {
      i++;
      if (i >= len) break;
      const next = input[i];

      if (next === '\r' || next === '\n') {
        if (next === '\r' && input[i + 1] === '\n') i += 2;
        else i += 1;
        finishParagraph();
        continue;
      }

      if (next === '*') {
        state.ignorable = true;
        i++;
        continue;
      }

      if (next === '\\' || next === '{' || next === '}') {
        if (state.ignorable) {
          state.skip = true;
          state.ignorable = false;
        }
        emitText(next);
        i++;
        continue;
      }
      if (next === '~') {
        emitText('\u00A0');
        i++;
        continue;
      }
      if (next === '_') {
        emitText('-');
        i++;
        continue;
      }
      if (next === '-') {
        i++;
        continue;
      }

      if (next === "'") {
        const hex = input.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          const byte = parseInt(hex, 16);
          emitText(decodeCp1252Byte(byte));
          i += 3;
          continue;
        }
        i++;
        continue;
      }

      if (/[a-zA-Z]/.test(next)) {
        let wordEnd = i;
        while (wordEnd < len && /[a-zA-Z]/.test(input[wordEnd])) wordEnd++;
        const word = input.slice(i, wordEnd);
        i = wordEnd;

        let param = null;
        if (i < len && (input[i] === '-' || (input[i] >= '0' && input[i] <= '9'))) {
          let numEnd = i + 1;
          while (numEnd < len && input[numEnd] >= '0' && input[numEnd] <= '9') numEnd++;
          const rawNum = input.slice(i, numEnd);
          if (/^-?\d+$/.test(rawNum)) {
            param = parseInt(rawNum, 10);
            i = numEnd;
          }
        }

        if (i < len && input[i] === ' ') {
          i++;
        }

        if (word === 'bin' && param !== null && param > 0) {
          i = Math.min(len, i + param);
          continue;
        }

        if (word === 'footnote' && !state.skip && !activeFootnote) {
          state.ignorable = false;
          state.bold = false;
          state.italic = false;
          activeFootnote = { startDepth: stack.length, paragraphs: [], tokens: [] };
          continue;
        }

        if (state.ignorable) {
          state.skip = true;
          state.ignorable = false;
          if (word === 'pict') {
            addWarning(warnings, 'Embedded pictures in RTF were not imported.');
          }
          continue;
        }

        if (RTF_SKIP_DESTINATIONS.has(word)) {
          state.skip = true;
          if (word === 'pict') {
            addWarning(warnings, 'Embedded pictures in RTF were not imported.');
          }
          continue;
        }

        if (state.skip) continue;

        if (word === 'chftn') {
          continue;
        } else if (word === 'par' || word === 'page') {
          finishParagraph();
        } else if (word === 'line') {
          if (activeFootnote) activeFootnote.tokens.push({ type: 'br' });
          else currentTokens.push({ type: 'br' });
        } else if (word === 'tab') {
          emitText('\t');
        } else if (word === 'plain') {
          state.bold = false;
          state.italic = false;
        } else if (word === 'i') {
          state.italic = param === null ? true : param !== 0;
        } else if (word === 'b') {
          state.bold = param === null ? true : param !== 0;
        } else if (word === 'uc') {
          state.uc = param !== null && param >= 0 ? param : 1;
        } else if (word === 'u' && param !== null) {
          if (param > 0xffff && param <= 0x10ffff) {
            emitText(String.fromCodePoint(param));
          } else {
            const cp = param < 0 ? param + 65536 : param;
            emitText(String.fromCharCode(cp & 0xffff));
          }
          let toSkip = state.uc;
          while (toSkip > 0 && i < len) {
            const c = input[i];
            if (c === '{' || c === '}') break;
            if (c === '\r' || c === '\n') {
              i++;
              continue;
            }
            if (c === '\\') {
              if (input[i + 1] === "'" && /^[0-9a-fA-F]{2}$/.test(input.slice(i + 2, i + 4))) {
                i += 4;
              } else if (i + 1 < len && (input[i + 1] === '\\' || input[i + 1] === '{' || input[i + 1] === '}')) {
                i += 2;
              } else {
                break;
              }
            } else {
              i++;
            }
            toSkip--;
          }
        } else if (word === 'emdash') {
          emitText('\u2014');
        } else if (word === 'endash') {
          emitText('\u2013');
        } else if (word === 'lquote') {
          emitText('\u2018');
        } else if (word === 'rquote') {
          emitText('\u2019');
        } else if (word === 'ldblquote') {
          emitText('\u201C');
        } else if (word === 'rdblquote') {
          emitText('\u201D');
        } else if (word === 'bullet') {
          emitText('\u2022');
        } else if (word === 'enspace' || word === 'emspace' || word === 'qmspace') {
          emitText(' ');
        }
        continue;
      }

      i++;
      continue;
    }

    if (state.ignorable) {
      state.skip = true;
      state.ignorable = false;
    }
    emitText(ch);
    i++;
  }

  if (activeFootnote) {
    closeActiveFootnote();
  }
  if (currentTokens.length > 0) {
    finishParagraph();
  }

  // Join paragraphs BEFORE scanning for Scrivener inline footnotes so multi-paragraph
  // {\Scrv_fn=Para one.\par Para two.\Scrv_fn} spans are matched intact.
  const rawJoined = paragraphs
    .map((p) => p.replace(/^[ \t]+(?=\S)/, '').trim())
    .filter(Boolean)
    .join('\n\n');

  let cleanedBody = rawJoined.replace(/<!?\$Scr_[A-Za-z0-9_:.-]+>/g, '');
  cleanedBody = cleanedBody.replace(/\{\\Scrv_fn=([\s\S]*?)\\(?:end_)?Scrv_fn\}/g, (_match, fnBody) => {
    const fnParas = String(fnBody || '')
      .replace(/<!?\$Scr_[A-Za-z0-9_:.-]+>/g, '')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (fnParas.length === 0) return '';
    footnotes.push(fnParas.join('\n\n    '));
    return `[^${footnotes.length}]`;
  });

  const bodyParas = cleanedBody
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (isSceneBreakText(p) ? p : escapeMarkdownBlockStart(p)));

  if (footnotes.length > 0) {
    const defs = footnotes.map((body, idx) => {
      const clean = body.replace(/<!?\$Scr_[A-Za-z0-9_:.-]+>/g, '').trim();
      return `[^${idx + 1}]: ${clean}`;
    });
    bodyParas.push(defs.join('\n\n'));
  }

  return bodyParas.join('\n\n');
}

// ---------------------------------------------------------------------------
// Scrivener (.scriv directory & .scriv.zip) parser
// ---------------------------------------------------------------------------

function extractBinderItem(node) {
  const children = nodeChildren(node);
  const titleEl = findChild(children, 'Title');
  const metaEl = findChild(children, 'MetaData');
  const childrenEl = findChild(children, 'Children');

  let includeInCompile = true;
  if (metaEl) {
    const incEl = findChild(nodeChildren(metaEl), 'IncludeInCompile');
    if (incEl) {
      const val = collectPlainText(nodeChildren(incEl)).trim().toLowerCase();
      if (val === 'no' || val === 'false' || val === '0') {
        includeInCompile = false;
      }
    }
  }

  const subItems = [];
  if (childrenEl) {
    for (const sub of findChildren(nodeChildren(childrenEl), 'BinderItem')) {
      subItems.push(extractBinderItem(sub));
    }
  }

  return {
    type: getAttr(node, 'Type') || '',
    uuid: getAttr(node, 'UUID') || '',
    id: getAttr(node, 'ID') || '',
    title: titleEl ? collectPlainText(nodeChildren(titleEl)).trim() : '',
    includeInCompile,
    children: subItems,
  };
}

function findDraftFolder(binderItems) {
  for (const item of binderItems) {
    if (item.type.toLowerCase() === 'draftfolder') return item;
  }
  for (const item of binderItems) {
    if (
      item.type.toLowerCase() === 'folder' &&
      /^(?:draft|manuscript)$/i.test(item.title)
    ) {
      return item;
    }
  }
  return null;
}

function isSafeScrivKey(val) {
  return typeof val === 'string' && val.length > 0 && /^[A-Za-z0-9._-]+$/.test(val) && !val.includes('..');
}

function isScrivenerPartFolder(folder, options) {
  const title = String(folder.title || '').trim();
  if (isPartHeading(title) || /^act\s+(?:[ivxlcdm]+|\d+|one|two|three|four|five)\b/i.test(title)) {
    return true;
  }
  // Explicitly titled chapter folders (e.g. "Chapter 1", "Chapter 2", "Prologue") are always chapters,
  // even if they contain a nested scene subfolder like "Flashback".
  if (isExplicitChapterHeading(title)) {
    return false;
  }
  const activeKids = folder.children.filter((s) => s.includeInCompile || options.includeExcluded);
  if (activeKids.length === 0) return false;
  const subFolders = activeKids.filter((s) => s.type.toLowerCase() === 'folder');
  if (subFolders.length === 0) return false;
  if (subFolders.some((sf) => isExplicitChapterHeading(sf.title))) return true;
  return subFolders.length >= 2 && subFolders.length >= activeKids.length / 2;
}

function parseScrivenerCommentsXml(commentsXml, warnings) {
  const extractedFootnotes = [];
  let sawComment = false;
  try {
    const tree = parseOrderedXml(commentsXml, 'Scrivener content.comments');
    const comments = findDescendants(tree, 'Comment');
    for (const c of comments) {
      const isFootnote = /^(?:yes|true|1)$/i.test(getAttr(c, 'Footnote') || '');
      const textEl = findChild(nodeChildren(c), 'CommentText') || c;
      const raw = collectPlainText(nodeChildren(textEl)).trim();
      if (!raw) continue;
      if (isFootnote) {
        const rendered = /^\s*\{\\rtf/i.test(raw) ? rtfToMarkdown(raw, warnings) : raw;
        if (rendered) extractedFootnotes.push(rendered);
      } else {
        sawComment = true;
      }
    }
  } catch {
    addWarning(warnings, 'Scrivener content.comments file could not be parsed and was skipped.');
    return extractedFootnotes;
  }

  if (extractedFootnotes.length > 0) {
    addWarning(
      warnings,
      'Scrivener inspector footnotes in content.comments were appended at the end of their chapter.'
    );
  }
  if (sawComment) {
    addWarning(warnings, 'Scrivener inspector comments in content.comments were not imported.');
  }
  return extractedFootnotes;
}

async function parseScrivenerProject(scrivxXml, projectName, readRelativeText, options = {}) {
  const warnings = [];
  const tree = parseOrderedXml(scrivxXml, 'Scrivener .scrivx');
  const projectEl = findChild(tree, 'ScrivenerProject');
  if (!projectEl) {
    throw httpError(400, 'Invalid Scrivener project file: missing ScrivenerProject root.');
  }
  const binderEl = findChild(nodeChildren(projectEl), 'Binder');
  if (!binderEl) {
    throw httpError(400, 'Invalid Scrivener project file: missing Binder.');
  }

  const topItems = findChildren(nodeChildren(binderEl), 'BinderItem').map(extractBinderItem);
  const draftFolder = findDraftFolder(topItems);
  if (!draftFolder) {
    throw httpError(400, 'Scrivener project does not contain a Draft or Manuscript folder.');
  }

  let excludedCount = 0;
  function filterActive(items) {
    const out = [];
    for (const item of items) {
      if (!item.includeInCompile && !options.includeExcluded) {
        excludedCount++;
        continue;
      }
      out.push(item);
    }
    return out;
  }

  async function readItemContent(item) {
    let rawContent = null;
    let isRtf = true;
    let synopsis = '';
    let extraFootnotes = [];

    if (isSafeScrivKey(item.uuid)) {
      rawContent = await readRelativeText(`Files/Data/${item.uuid}/content.rtf`);
      if (rawContent === null) {
        const txt = await readRelativeText(`Files/Data/${item.uuid}/content.txt`);
        if (txt !== null) {
          rawContent = txt;
          isRtf = false;
        }
      }
      const syn = await readRelativeText(`Files/Data/${item.uuid}/synopsis.txt`);
      if (syn) synopsis = normalizeNewlines(syn).trim();

      const commentsXml = await readRelativeText(`Files/Data/${item.uuid}/content.comments`);
      if (commentsXml) {
        extraFootnotes = parseScrivenerCommentsXml(commentsXml, warnings);
      }
    }

    if (rawContent === null && isSafeScrivKey(item.id)) {
      rawContent = await readRelativeText(`Files/Docs/${item.id}.rtf`);
      if (rawContent === null) {
        const txt = await readRelativeText(`Files/Docs/${item.id}.txt`);
        if (txt !== null) {
          rawContent = txt;
          isRtf = false;
        }
      }
      if (!synopsis) {
        const syn = await readRelativeText(`Files/Docs/${item.id}_synopsis.txt`);
        if (syn) synopsis = normalizeNewlines(syn).trim();
      }
    }

    let text = rawContent === null
      ? ''
      : isRtf
        ? rtfToMarkdown(rawContent, warnings)
        : trimBlankEdgeLines(normalizeNewlines(rawContent));

    if (extraFootnotes.length > 0) {
      const { defs } = extractMarkdownFootnoteDefsFromText(text);
      let nextIdx = defs.length + 1;
      const appended = extraFootnotes.map((fn) => `[^${nextIdx++}]: ${fn}`);
      text = text ? `${text}\n\n${appended.join('\n\n')}` : appended.join('\n\n');
    }

    return { text, synopsis };
  }

  async function collectNestedScenes(item, acc) {
    const { text, synopsis } = await readItemContent(item);
    if (text) acc.texts.push(text);
    if (synopsis && !acc.synopsis) acc.synopsis = synopsis;
    for (const child of filterActive(item.children)) {
      await collectNestedScenes(child, acc);
    }
  }

  const activeTop = filterActive(draftFolder.children);
  const parts = [];
  const rawChapters = [];

  for (const child of activeTop) {
    const childType = child.type.toLowerCase();

    if (childType === 'folder' && isScrivenerPartFolder(child, options)) {
      const partNum = parts.length + 1;
      const partTitle = child.title || `Part ${partNum}`;
      parts.push({ n: partNum, title: partTitle });

      const folderOwn = await readItemContent(child);
      if (folderOwn.text) {
        rawChapters.push({
          title: partTitle,
          part: partNum,
          text: folderOwn.text,
          summary: folderOwn.synopsis,
        });
      }

      for (const sub of filterActive(child.children)) {
        const acc = { texts: [], synopsis: '' };
        await collectNestedScenes(sub, acc);
        rawChapters.push({
          title: sub.title || `Chapter ${rawChapters.length + 1}`,
          part: partNum,
          text: joinMarkdownScenes(acc.texts),
          summary: acc.synopsis,
        });
      }
    } else {
      const acc = { texts: [], synopsis: '' };
      await collectNestedScenes(child, acc);
      rawChapters.push({
        title: child.title || `Chapter ${rawChapters.length + 1}`,
        part: parts.length > 0 ? parts.length : 1,
        text: joinMarkdownScenes(acc.texts),
        summary: acc.synopsis,
      });
    }
  }

  if (excludedCount > 0) {
    addWarning(
      warnings,
      `Skipped ${excludedCount} binder ${excludedCount === 1 ? 'item' : 'items'} marked excluded from compile.`
    );
  }

  const finalTitle =
    (typeof options.title === 'string' && options.title.trim()) ||
    titleFromFilename(projectName);
  const finalSubtitle = (typeof options.subtitle === 'string' && options.subtitle.trim()) || '';
  const byline =
    (typeof options.byline === 'string' && options.byline.trim()) ||
    (typeof options.author === 'string' && options.author.trim()) ||
    '';
  const kind = normalizeKind(options.kind);

  if (rawChapters.length === 0) {
    throw httpError(400, 'Scrivener project draft folder contains no chapters.');
  }

  const splitMode = options.splitMode || 'auto';
  if (splitMode === 'none') {
    const combined = joinMarkdownScenes(rawChapters.map((c) => c.text));
    return {
      title: finalTitle,
      subtitle: finalSubtitle,
      byline,
      author: byline,
      kind,
      parts: [],
      chapters: finalizeChapters([{ title: finalTitle, part: 1, text: combined }], finalTitle),
      warnings,
    };
  }

  return {
    title: finalTitle,
    subtitle: finalSubtitle,
    byline,
    author: byline,
    kind,
    parts,
    chapters: finalizeChapters(rawChapters, finalTitle),
    warnings,
  };
}

// A folder sorts by the number at the front of a filename. Once a chapter
// has a place in the book, Studio supplies that number from its position.
function chapterFileTitle(file) {
  const stem = path.posix.basename(file).replace(/\.(?:md|markdown|docx)$/i, '');
  const unnumbered = stem.replace(/^(?:chapter[ _-]+)?\d{1,3}(?:[.)_-]\s*|\s+[-–—]?\s*)(?=\S)/i, '');
  return titleFromFilename(unnumbered + '.md');
}

function chapterFromFile(file, body, supplied) {
  const key = s => s.normalize('NFC').replace(/[-_\s]+/g, ' ').trim().toLowerCase();
  // Only a leading `#` (level-1) heading names the chapter itself; `##` subsections belong to the chapter text.
  const heading = /^(?:[ \t]*\n)* {0,3}(#)(?!#)[ \t]+([^\n]+)(?:\n+|$)/.exec(body);
  const words = heading?.[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
  const matches = words && (!supplied || key(words) === key(supplied));
  return {
    title: supplied || (matches && words) || chapterFileTitle(file),
    text: matches ? body.slice(heading[0].length) : body,
  };
}

/** A path as a text writes it, with its spaces and letters as they are. */
function plainPath(s) {
  try { return decodeURIComponent(s.trim()); } catch { return s.trim(); }
}

function parseMarkdownZip(zip, filename, options = {}) {
  const warnings = [];
  const folder = /\.folder\.zip$/i.test(filename);
  const mdEntries = [];
  let images = 0;
  for (const entry of zip.entries) {
    if (entry.isDirectory) continue;
    const norm = normalizeZipEntryPath(entry.entryName);
    if (norm.startsWith('__MACOSX/') || path.posix.basename(norm).startsWith('._')) continue;
    if (/\.(?:md|markdown)$/i.test(norm) || (folder && /\.docx$/i.test(norm))) {
      mdEntries.push({ norm, base: path.posix.basename(norm) });
    } else if (/\.(?:png|jpe?g|gif|webp|svg)$/i.test(norm)) {
      images += 1;
    }
  }
  if (mdEntries.length === 0) return null;
  // A picture on a line of its own comes along, when its file lies in the zip. An example of code is left as it is.
  const eachPicture = (text, from, put) => {
    let fence = '';
    return text.split('\n').map((line) => {
      const [, mark, more] = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line) || [];
      if (fence) {
        if (mark?.startsWith(fence) && !more.trim()) fence = '';
        return line;
      }
      if (mark) { fence = mark; return line; }
      const m = /^\s{0,3}!\[(.*)\]\(<?([^()<>]+?)>?(?:\s+(?:"[^"]*"|'[^']*'))?\)\s*$/.exec(line);
      if (!m || /^(?:[a-z][a-z\d+.-]*:|[/\\#])/i.test(m[2])) return line;
      const where = path.posix.join(path.posix.dirname(from), plainPath(m[2]));
      return put(line, where.startsWith('..') ? '' : where, m[1]) ?? line;
    }).join('\n');
  };
  const missing = new Set(); // what a text names in vain keeps its name, or it would show another picture
  const found = picturesFrom(zip.readEntryBytes, missing);
  const withPictures = (all) => {
    for (const { text, from } of all) eachPicture(text, from, (line, where) => { const p = pictureIn(line); if (p && !(where && zip.getEntry(where))) missing.add(p.name); });
    return all.map(({ text, from }) => eachPicture(text, from, (_line, where, said) => {
      const name = where && found.take(where), put = name && `![${said}](${FOLDER}${name})`;
      return put && pictureIn(put) ? put : null;
    }));
  };
  const told = () => { if (images > found.all.size) addWarning(warnings, leftOutPictures(images - found.all.size)); return { pictures: found.all }; };

  // Prefer README.md at the shallowest depth as the manifest of a by-chapter Markdown export.
  const readmeEntry = folder ? null : mdEntries
    .filter((e) => e.base.toLowerCase() === 'readme.md')
    .sort((a, b) => a.norm.split('/').length - b.norm.split('/').length)[0] || null;

  let rootPrefix = '';
  let readmeFm = {};
  let readmeTitle = '';
  let readmeSubtitle = '';
  let readmeByline = '';
  const readmeChapterOrder = [];

  if (readmeEntry) {
    rootPrefix = path.posix.dirname(readmeEntry.norm);
    if (rootPrefix === '.') rootPrefix = '';
    const readmeText = normalizeNewlines(decodeTextBuffer(zip.readEntryBuffer(zip.getEntry(readmeEntry.norm)), warnings));
    const parsedReadme = extractYamlFrontMatter(readmeText);
    readmeFm = parsedReadme.fm || {};
    const bodyLines = parsedReadme.body.split('\n');
    let inContents = false;
    for (const line of bodyLines) {
      const trimmed = line.trim();
      if (!readmeTitle && /^#\s+(.+)$/.test(trimmed)) {
        readmeTitle = trimmed.replace(/^#\s+/, '').replace(/\s*#+\s*$/, '').trim();
        continue;
      }
      if (!readmeSubtitle && /^\*([^*]+)\*$/.test(trimmed)) {
        readmeSubtitle = trimmed.slice(1, -1).trim();
        continue;
      }
      if (!readmeByline && /^By\s+(.+)$/i.test(trimmed)) {
        readmeByline = trimmed.replace(/^By\s+/i, '').trim();
        continue;
      }
      if (/^##\s+Contents\b/i.test(trimmed)) {
        inContents = true;
        continue;
      }
      if (inContents && /^##\s+/.test(trimmed)) {
        inContents = false;
        continue;
      }
      if (inContents) {
        const m = /^\d+\.\s+\[(.+)\]\(([^)\r\n]+)\)\s*$/.exec(trimmed);
        if (m) {
          const linkTarget = m[2].trim().replace(/^\.\//, '');
          const resolved = rootPrefix ? path.posix.normalize(`${rootPrefix}/${linkTarget}`) : path.posix.normalize(linkTarget);
          if (zip.getEntry(resolved)) {
            readmeChapterOrder.push({ path: resolved, title: m[1].trim() });
          }
        }
      }
    }
  }

  // Single-file Markdown zip (e.g. single Markdown export bundled with pictures)
  const nonReadmeMds = mdEntries.filter((e) => e.norm !== readmeEntry?.norm);
  if (!folder && readmeChapterOrder.length === 0 && nonReadmeMds.length === 1) {
    const raw = normalizeNewlines(decodeTextBuffer(zip.readEntryBuffer(zip.getEntry(nonReadmeMds[0].norm)), warnings));
    const [text] = withPictures([{ text: raw, from: nonReadmeMds[0].norm }]);
    return { ...parseMarkdownDraft(text, nonReadmeMds[0].base || filename, options, warnings), ...told() };
  }

  let chapterSpecs = [...readmeChapterOrder];
  const listedPaths = new Set(chapterSpecs.map((s) => s.path.toLowerCase()));
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  const unlisted = nonReadmeMds
    .filter((e) => !listedPaths.has(e.norm.toLowerCase()) && (folder || e.base.toLowerCase() !== 'bibliography.md'))
    .sort((a, b) => {
      if (folder) {
        const left = path.posix.dirname(a.norm), right = path.posix.dirname(b.norm);
        if (left !== right) return left === '.' ? -1 : right === '.' ? 1 : byName(left, right) || left.localeCompare(right);
      }
      return byName(a.norm, b.norm);
    });
  if (chapterSpecs.length === 0 && unlisted.length === 0) {
    const fallback = nonReadmeMds.slice().sort((a, b) => a.norm.localeCompare(b.norm, undefined, { numeric: true, sensitivity: 'base' }));
    chapterSpecs = fallback.map((e) => ({ path: e.norm, title: '' }));
  } else {
    for (const e of unlisted) {
      chapterSpecs.push({ path: e.norm, title: '' });
    }
  }

  const rawChapters = [];
  const seenParts = new Set();
  const folders = new Map(), wordPictures = new Map();
  const inParts = folder && chapterSpecs.some(x => x.path.includes('/'));
  function partOf(file) {
    if (!inParts) return 1;
    const dir = path.posix.dirname(file);
    if (!folders.has(dir)) folders.set(dir, { n: folders.size + 1, title: dir === '.' ? filename.slice(0, -11) : dir.split('/').join(' / ') });
    return folders.get(dir).n;
  }

  for (let i = 0; i < chapterSpecs.length; i++) {
    const spec = chapterSpecs[i];
    const entry = zip.getEntry(spec.path);
    if (!entry) continue;
    if (folder && /\.docx$/i.test(spec.path)) {
      const draft = parseDocxBuffer(zip.readEntryBuffer(entry), path.posix.basename(spec.path), { chapterFile: true }, zip.budget, missing);
      for (const warning of draft.warnings) addWarning(warnings, spec.path + ' — ' + warning);
      for (const [name, picture] of draft.pictures) {
        wordPictures.set(name, picture);
        missing.add(name);
      }
      for (const ch of draft.chapters) rawChapters.push({ ...ch, part: partOf(spec.path), word: true });
      continue;
    }
    const raw = normalizeNewlines(decodeTextBuffer(zip.readEntryBuffer(entry), warnings));
    const { fm, body } = extractYamlFrontMatter(raw);

    const supplied = (typeof fm.title === 'string' && fm.title.trim()) || spec.title;
    const chapter = chapterFromFile(spec.path, body, supplied);
    const parsedPart = Number(fm.part);
    const part = folder ? partOf(spec.path) : Number.isInteger(parsedPart) && parsedPart >= 1 ? parsedPart : 1;
    seenParts.add(part);

    rawChapters.push({
      ...chapter,
      part,
      from: spec.path,
    });
  }
  const markdown = rawChapters.filter(ch => !ch.word);
  withPictures(markdown).forEach((text, i) => { markdown[i].text = text; });
  const included = told();
  for (const [name, picture] of wordPictures) included.pictures.set(name, picture);

  if (rawChapters.length === 0) {
    throw httpError(400, 'Zip archive contains no Markdown chapters.');
  }

  const title =
    (typeof options.title === 'string' && options.title.trim()) ||
    readmeFm.title ||
    readmeTitle ||
    (folder ? filename.slice(0, -11) : titleFromFilename(filename));
  const subtitle =
    (typeof options.subtitle === 'string' && options.subtitle.trim()) ||
    readmeFm.subtitle ||
    readmeSubtitle ||
    '';
  const byline =
    (typeof options.byline === 'string' && options.byline.trim()) ||
    (typeof options.author === 'string' && options.author.trim()) ||
    readmeFm.byline ||
    readmeFm.author ||
    readmeByline ||
    '';
  const kind = normalizeKind(options.kind || readmeFm.kind);

  const parts = folder ? [...folders.values()] : seenParts.size > 1 || [...seenParts].some((n) => n > 1)
    ? [...seenParts].sort((a, b) => a - b).map((n) => ({ n, title: `Part ${n}` }))
    : [];

  return {
    title,
    subtitle,
    byline,
    author: byline,
    kind,
    parts,
    chapters: finalizeChapters(rawChapters, title),
    ...included,
    warnings,
  };
}

async function parseScrivenerZipBuffer(buffer, filename, options = {}) {
  const zip = openSafeZip(buffer);

  let scrivxEntry = null;
  for (const entry of zip.entries) {
    if (entry.isDirectory) continue;
    const norm = normalizeZipEntryPath(entry.entryName);
    if (norm.startsWith('__MACOSX/') || path.posix.basename(norm).startsWith('._')) continue;
    if (norm.toLowerCase().endsWith('.scrivx')) {
      scrivxEntry = norm;
      break;
    }
  }

  if (!scrivxEntry) {
    const mdZip = parseMarkdownZip(zip, filename, options);
    if (mdZip) return mdZip;
    throw httpError(400, 'Zip archive does not contain a Scrivener (.scrivx) project or Markdown chapters.');
  }

  const scrivxXml = zip.readEntryText(scrivxEntry);
  const rootPrefix = path.posix.dirname(scrivxEntry);
  const projectName =
    rootPrefix && rootPrefix !== '.'
      ? path.posix.basename(rootPrefix)
      : path.posix.basename(scrivxEntry);

  const readRelativeText = async (relPath) => {
    const full = rootPrefix && rootPrefix !== '.' ? `${rootPrefix}/${relPath}` : relPath;
    return zip.readEntryText(full);
  };

  return parseScrivenerProject(scrivxXml, projectName || filename, readRelativeText, options);
}

async function parseScrivenerDir(dirPath, options = {}) {
  const rootDir = path.resolve(dirPath);
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const scrivxFile = entries.find(
    (e) => e.isFile() && !e.name.startsWith('._') && e.name.toLowerCase().endsWith('.scrivx')
  );
  if (!scrivxFile) {
    throw httpError(400, 'Scrivener directory does not contain a .scrivx project file.');
  }

  const scrivxPath = safeResolve(rootDir, scrivxFile.name);
  const scrivxXml = await fs.readFile(scrivxPath, 'utf8');

  const readRelativeText = async (relPath) => {
    const targetPath = safeResolve(rootDir, ...relPath.split('/'));
    try {
      return await fs.readFile(targetPath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  };

  const projectName = path.basename(rootDir) || scrivxFile.name;
  return parseScrivenerProject(scrivxXml, projectName, readRelativeText, options);
}

// ---------------------------------------------------------------------------
// Public parsing & preview API
// ---------------------------------------------------------------------------

function detectFormat(filename, explicitFormat) {
  if (typeof explicitFormat === 'string' && explicitFormat.trim()) {
    const f = explicitFormat.trim().toLowerCase().replace(/^\./, '');
    if (f === 'docx') return 'docx';
    if (f === 'md' || f === 'markdown') return 'markdown';
    if (f === 'txt' || f === 'text') return 'text';
    if (f === 'zip' || f === 'scriv' || f === 'scrivener' || f === 'scrivx') return 'scrivener-zip';
    throw httpError(400, `Unsupported draft format: ${explicitFormat}`);
  }

  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.txt')) return 'text';
  if (lower.endsWith('.scriv.zip') || lower.endsWith('.zip')) return 'scrivener-zip';
  throw httpError(400, `A draft comes in from a Word, Markdown or text file, or a Scrivener project${path.extname(lower) ? `, not from ${path.extname(lower)}` : ''}.`);
}

export async function parseDraftBuffer(buffer, filename, options = {}) {
  const buf = Buffer.isBuffer(buffer)
    ? buffer
    : buffer instanceof Uint8Array
      ? Buffer.from(buffer)
      : null;

  if (!buf || buf.length === 0) {
    throw httpError(400, 'Draft file is empty.');
  }

  const format = detectFormat(filename, options.format);

  if (format === 'docx') {
    return parseDocxBuffer(buf, filename, options);
  }
  if (format === 'markdown') {
    const warnings = [];
    const decoded = decodeTextBuffer(buf, warnings);
    return parseMarkdownDraft(decoded, filename, options, warnings);
  }
  if (format === 'text') {
    const warnings = [];
    const decoded = decodeTextBuffer(buf, warnings);
    return parsePlainTextDraft(decoded, filename, options, warnings);
  }
  if (format === 'scrivener-zip') {
    return parseScrivenerZipBuffer(buf, filename, options);
  }

  throw httpError(400, `Unsupported draft format: ${format}`);
}

export async function parseDraftPath(filePath, options = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw httpError(400, 'Draft file path is required.');
  }

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw httpError(404, 'Draft file or directory not found.');
    }
    throw err;
  }

  if (stat.isDirectory()) {
    return parseScrivenerDir(filePath, options);
  }

  if (filePath.toLowerCase().endsWith('.scrivx')) {
    return parseScrivenerDir(path.dirname(filePath), options);
  }

  const buffer = await fs.readFile(filePath);
  return parseDraftBuffer(buffer, path.basename(filePath), options);
}

function buildPreviewResult(parsed) {
  const byline = String(parsed.byline || parsed.author || '').trim();
  return {
    title: parsed.title,
    subtitle: parsed.subtitle || '',
    byline,
    author: byline,
    kind: parsed.kind,
    parts: Array.isArray(parsed.parts) ? parsed.parts : [],
    chapters: parsed.chapters.map((ch) => ({
      n: ch.n,
      title: ch.title,
      part: ch.part,
      firstWords: extractFirstWords(ch.text),
      words: ch.words,
      text: ch.text,
      ...(ch.summary ? { summary: ch.summary } : {}),
    })),
    ...(parsed.pictures?.size ? { pictures: toldOf(parsed.pictures) } : {}),
    warnings: Array.isArray(parsed.warnings) ? [...parsed.warnings] : [],
  };
}

/** The preview of a draft, and the pictures in it. */
export async function previewDraftWithPictures(buffer, filename, options = {}) {
  const parsed = await parseDraftBuffer(buffer, filename, options);
  return { preview: buildPreviewResult(parsed), pictures: parsed.pictures || new Map() };
}

export async function previewDraftBuffer(buffer, filename, options = {}) {
  return (await previewDraftWithPictures(buffer, filename, options)).preview;
}

export async function previewDraftPath(filePath, options = {}) {
  const parsed = await parseDraftPath(filePath, options);
  return buildPreviewResult(parsed);
}

// ---------------------------------------------------------------------------
// Public archive import & commit API (atomic allocation & writes)
// ---------------------------------------------------------------------------

async function allocateManuscriptDir(archiveDir, title) {
  const manuscriptsRoot = safeResolve(archiveDir, 'manuscripts');
  await fs.mkdir(manuscriptsRoot, { recursive: true });

  const baseSlug = slugify(given(title), 'manuscript');
  let msId = `ms-${baseSlug}`;
  let msDir = safeResolve(manuscriptsRoot, msId);
  let suffix = 2;

  for (;;) {
    try {
      await fs.mkdir(msDir);
      return { msId, msDir };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        msId = `ms-${baseSlug}-${suffix}`;
        msDir = safeResolve(manuscriptsRoot, msId);
        suffix += 1;
        continue;
      }
      throw err;
    }
  }
}

async function writeImportedManuscript(archiveDir, parsed, options = {}) {
  if (typeof archiveDir !== 'string' || !archiveDir.trim()) {
    throw httpError(400, 'Archive directory is required.');
  }

  const title =
    (typeof options.title === 'string' && options.title.trim()) ||
    (parsed.title && String(parsed.title).trim()) ||
    'Untitled Draft';
  const subtitle =
    options.subtitle !== undefined && options.subtitle !== null
      ? String(options.subtitle).trim()
      : String(parsed.subtitle || '').trim();
  const byline =
    options.byline !== undefined && options.byline !== null
      ? String(options.byline).trim()
      : options.author !== undefined && options.author !== null
        ? String(options.author).trim()
        : String(parsed.byline || parsed.author || '').trim();
  const kind = normalizeKind(options.kind || parsed.kind);

  const rawParts = parsed.parts;
  if (rawParts !== undefined && rawParts !== null && !Array.isArray(rawParts)) {
    throw httpError(400, 'Draft parts must be an array.');
  }
  const parts = Array.isArray(rawParts)
    ? rawParts.map((p, idx) => {
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
          throw httpError(400, `Part ${idx + 1} must be an object.`);
        }
        return {
          n: Number.isInteger(p.n) && p.n >= 1 ? p.n : idx + 1,
          title: String(p.title || `Part ${idx + 1}`),
        };
      })
    : [];

  const pictures = wanted(parsed.chapters, parsed.pictures);
  const { msId, msDir } = await allocateManuscriptDir(archiveDir, title);
  await keepPictures(msDir, pictures);
  const today = todayIso();
  const chapterMetaList = [];
  const chapters = [];

  for (let i = 0; i < parsed.chapters.length; i++) {
    const ch = parsed.chapters[i];
    const n = i + 1;
    const nn = formatChapterKey(n);
    const chId = formatChapterId(msId, n);
    const chTitle = String(ch.title || '').trim() || `Chapter ${n}`;
    const chFile = `${nn}-${slugify(chTitle, 'chapter')}.md`;
    const chText = String(ch.text ?? '');
    const chWords = wordsIn(chText);
    const chPart = Number.isInteger(ch.part) && ch.part >= 1 ? ch.part : 1;

    // Preserve the person's prose verbatim, atomically.
    await atomicWriteFile(safeResolve(msDir, chFile), chText, 'utf8');

    const metaEntry = {
      id: chId,
      manuscriptId: msId,
      n,
      title: chTitle,
      file: chFile,
      part: chPart,
      words: chWords,
      status: 'drafted',
      lastEdited: today,
      summary: ch.summary ? String(ch.summary) : '',
      motifs: [],
    };
    chapterMetaList.push(metaEntry);
    chapters.push({
      ...metaEntry,
      text: chText,
    });
  }

  const totalWords = chapterMetaList.reduce((sum, c) => sum + c.words, 0);

  const manuscript = {
    id: msId,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(byline ? { byline, author: byline } : {}),
    kind,
    status: 'drafting',
    started: today,
    words: totalWords,
    targetWords: null, // how long it is to be is yours to say
    premise: options.premise != null ? String(options.premise) : '',
    synopsis: [],
    parts,
    characters: [],
    motifs: [],
    chapters: chapterMetaList,
  };

  await atomicWriteJson(safeResolve(msDir, 'manuscript.json'), manuscript);

  return { manuscript, chapters };
}

export async function commitDraftSplit(archiveDir, split, pictures = null) {
  if (!split || typeof split !== 'object' || Array.isArray(split)) {
    throw httpError(400, 'Draft split must be an object.');
  }
  if (!Array.isArray(split.chapters) || split.chapters.length === 0) {
    throw httpError(400, 'Draft split must include at least one chapter.');
  }

  const normalizedChapters = split.chapters.map((ch, idx) => {
    if (!ch || typeof ch !== 'object') {
      throw httpError(400, `Chapter ${idx + 1} must be an object.`);
    }
    return {
      n: idx + 1,
      title: typeof ch.title === 'string' && ch.title.trim() ? ch.title.trim() : `Chapter ${idx + 1}`,
      part: Number.isInteger(ch.part) && ch.part >= 1 ? ch.part : 1,
      text: typeof ch.text === 'string' ? ch.text : '',
      summary: typeof ch.summary === 'string' ? ch.summary : '',
    };
  });

  if (split.parts !== undefined && split.parts !== null && !Array.isArray(split.parts)) {
    throw httpError(400, 'Draft parts must be an array.');
  }
  const normalizedParts = Array.isArray(split.parts)
    ? split.parts.map((p, idx) => {
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
          throw httpError(400, `Part ${idx + 1} must be an object.`);
        }
        return {
          n: Number.isInteger(p.n) && p.n >= 1 ? p.n : idx + 1,
          title: typeof p.title === 'string' && p.title.trim() ? p.title.trim() : `Part ${idx + 1}`,
        };
      })
    : [];

  return writeImportedManuscript(
    archiveDir,
    {
      title: typeof split.title === 'string' && split.title.trim() ? split.title.trim() : 'Untitled Draft',
      subtitle: typeof split.subtitle === 'string' ? split.subtitle.trim() : '',
      byline: typeof split.byline === 'string'
        ? split.byline.trim()
        : typeof split.author === 'string'
          ? split.author.trim()
          : '',
      kind: normalizeKind(split.kind),
      parts: normalizedParts,
      chapters: normalizedChapters,
      pictures,
    },
    { premise: split.premise }
  );
}

export async function importDraftBuffer(archiveDir, buffer, filename, options = {}) {
  const parsed = await parseDraftBuffer(buffer, filename, options);
  return writeImportedManuscript(archiveDir, parsed, options);
}

export async function importDraftPath(archiveDir, filePath, options = {}) {
  const parsed = await parseDraftPath(filePath, options);
  return writeImportedManuscript(archiveDir, parsed, options);
}
