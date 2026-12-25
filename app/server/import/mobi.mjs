// Kindle's own files, MOBI and AZW3 (without copy protection), made into an EPUB in memory, which is then read like any
// other. A MOBI is a small database (PDB): its first record says what the others are. The older kind holds one long
// page of HTML with links by byte; the newer one (KF8, in an AZW3 or behind an older one in the same file) holds the
// pages of an EPUB cut into pieces, with tables that say how they go together.
import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { textContent } from 'domutils';
import { parseDocument } from 'htmlparser2';

import { httpError, safeResolve } from './common.mjs';
import { importEpubBuffer } from './epub.mjs';
import { IMPORT_LIMITS } from '../import-guard.mjs';

const NONE = 0xffffffff;
const damaged = () => httpError(400, 'This Kindle file is damaged and cannot be read.');
const shut = () => httpError(400, 'This Kindle file is protected against copying and cannot be opened here.');
const tooMuch = () => httpError(413, 'This Kindle file holds more than can be read safely.');
/** Tables can name one place many times, so that a small file becomes a large one: every sum has an end. */
const upTo = (most) => { let sum = 0; return (n) => { if ((sum += n) > most) throw tooMuch(); }; };
/** How many of these, which stand in order, begin at a place or before it. */
const countTo = (list, place, begins = (x) => x.at) => { let [low, high] = [0, list.length]; while (low < high) { const mid = (low + high) >> 1; if (begins(list[mid]) <= place) low = mid + 1; else high = mid; } return low; };
const otherKind = () => httpError(400, 'This kind of Kindle file cannot be read here. MOBI and AZW3 can.');
const xml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const base32 = (s) => parseInt(s, 32);

/** By the first bytes: a book, or a plain text for the Palm, which is where the kind comes from. */
export const isMobi = (buf) => buf.length > 78 && /^(?:BOOKMOBI|TEXtREAd)$/.test(buf.toString('latin1', 60, 68));

// ---------- the records ----------

function recordsOf(buf) {
  const count = buf.readUInt16BE(76);
  const starts = Array.from({ length: count }, (_, i) => buf.readUInt32BE(78 + i * 8));
  starts.push(buf.length);
  if (!count || starts.some((s, i) => s > buf.length || (i && s < starts[i - 1]))) throw damaged();
  return starts.slice(0, -1).map((s, i) => buf.subarray(s, starts[i + 1]));
}

/** What the first record of a book says. `at` is its number: in a file with both kinds, the numbers of the newer count from there. */
function headerOf(records, at) {
  const r = records[at];
  if (!r || r.length < 16) throw damaged();
  const head = { at, compression: r.readUInt16BE(0), textRecords: r.readUInt16BE(8), encryption: 0, codepage: 1252, version: 1, exth: new Map() };
  if (r.toString('latin1', 16, 20) !== 'MOBI') return head;
  head.encryption = r.readUInt16BE(12);
  const length = r.readUInt32BE(20);
  const u32 = (offset) => (offset + 4 <= 16 + length && offset + 4 <= r.length ? r.readUInt32BE(offset) : NONE);
  const index = (offset) => (u32(offset) === NONE ? NONE : u32(offset) + at);
  head.codepage = u32(28);
  head.version = u32(36);
  head.locale = u32(92);
  head.firstResource = index(108);
  head.huff = index(112);
  head.huffCount = u32(116);
  head.trailing = length >= 0xe4 && r.length >= 244 ? r.readUInt16BE(242) : 0;
  head.ncx = index(244);
  head.fdst = index(192);
  head.fragments = index(248);
  head.skeletons = index(252);
  head.guide = index(260);
  const decode = decoderOf(head);
  const [nameAt, nameLength] = [u32(84), u32(88)];
  if (nameAt !== NONE && nameAt + nameLength <= r.length) head.name = decode(r.subarray(nameAt, nameAt + nameLength));
  const exthAt = 16 + length;
  if (u32(128) !== NONE && u32(128) & 0x40 && r.toString('latin1', exthAt, exthAt + 4) === 'EXTH') {
    let pos = exthAt + 12;
    for (let n = r.readUInt32BE(exthAt + 8); n > 0 && pos + 8 <= r.length; n--) {
      const [type, size] = [r.readUInt32BE(pos), r.readUInt32BE(pos + 4)];
      if (size < 8 || pos + size > r.length) break;
      if (!head.exth.has(type)) head.exth.set(type, []);
      head.exth.get(type).push(r.subarray(pos + 8, pos + size));
      pos += size;
    }
  }
  return head;
}
const LETTERS = { 65001: 'utf-8', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5' };
const decoderOf = ({ codepage }) => { const d = new TextDecoder(LETTERS[codepage] || (codepage >= 1250 && codepage <= 1258 ? `windows-${codepage}` : 'windows-1252')); return (b) => d.decode(b); };
const numberIn = (head, type) => { const b = head.exth.get(type)?.[0]; return b && b.length === 4 && b.readUInt32BE(0) !== NONE ? b.readUInt32BE(0) : null; };

// ---------- the text ----------

/** PalmDOC: a byte is itself, begins a run of bytes, points back, or is a space and a letter. */
const room = Buffer.alloc(65536);
function unpackPalmDoc(src) {
  const out = room;
  let n = 0;
  for (let i = 0; i < src.length && n < out.length - 10;) {
    const c = src[i++];
    if (c >= 1 && c <= 8) { for (let k = 0; k < c && i < src.length; k++) out[n++] = src[i++]; }
    else if (c < 128) out[n++] = c;
    else if (c >= 192) { out[n++] = 32; out[n++] = c ^ 128; }
    else {
      const pair = (c << 8) | (src[i++] ?? 0);
      const back = (pair >> 3) & 0x07ff;
      if (!back || back > n) throw damaged();
      for (let k = (pair & 7) + 3; k > 0; k--, n++) out[n] = out[n - back];
    }
  }
  return Buffer.from(out.subarray(0, n));
}

const MOST_IN_RECORD = 1024 * 1024; // a record holds 4096 bytes of text, or a little more
/** HUFF/CDIC: a code book, and dictionaries whose entries can themselves be packed. */
function huffReader(records, { huff, huffCount }) {
  const book = records[huff];
  if (!book || book.toString('latin1', 0, 4) !== 'HUFF' || !(huffCount > 1)) throw damaged();
  const [table, limits] = [book.readUInt32BE(8), book.readUInt32BE(12)];
  const short = Array.from({ length: 256 }, (_, i) => {
    const v = book.readUInt32BE(table + i * 4);
    const bits = v & 0x1f;
    return { bits, whole: (v & 0x80) !== 0, max: bits ? (((v >>> 8) + 1) * 2 ** (32 - bits)) - 1 : 0 };
  });
  const min = [0];
  const max = [0];
  for (let bits = 1; bits <= 32; bits++) {
    min.push(book.readUInt32BE(limits + (bits - 1) * 8) * 2 ** (32 - bits));
    max.push((book.readUInt32BE(limits + (bits - 1) * 8 + 4) + 1) * 2 ** (32 - bits) - 1);
  }
  const words = [];
  const unpacked = upTo(IMPORT_LIMITS.maxTotalParsedHtmlBytes);
  const empty = upTo(200_000); // codes that stand for nothing
  for (let r = huff + 1; r < huff + huffCount; r++) {
    const cdic = records[r];
    if (!cdic || cdic.toString('latin1', 0, 4) !== 'CDIC') throw damaged();
    const [phrases, bits] = [cdic.readUInt32BE(8), cdic.readUInt32BE(12)];
    for (let i = 0, n = Math.min(2 ** bits, phrases - words.length); i < n; i++) {
      const at = 16 + cdic.readUInt16BE(16 + i * 2);
      const length = cdic.readUInt16BE(at);
      words.push({ bytes: cdic.subarray(at + 2, at + 2 + (length & 0x7fff)), plain: (length & 0x8000) !== 0 });
    }
  }
  const unpack = (src, depth = 0) => {
    if (depth > 32) throw damaged();
    const out = [];
    let size = 0;
    for (let bit = 0, end = src.length * 8; ;) {
      let code = 0; // the next 32 bits
      const byte = bit >> 3;
      for (let k = 0; k < 5; k++) code = code * 256 + (src[byte + k] ?? 0);
      code = Math.floor(code / 2 ** (8 - (bit & 7))) % 2 ** 32;
      let { bits, whole, max: top } = short[Math.floor(code / 2 ** 24)];
      if (!whole) { while (bits <= 32 && code < min[bits]) bits++; top = max[bits]; }
      if (!bits || bits > 32) throw damaged();
      bit += bits;
      if (bit > end) return Buffer.concat(out);
      const word = words[Math.floor((top - code) / 2 ** (32 - bits))];
      if (!word) throw damaged();
      if (!word.plain) { word.plain = true; word.bytes = unpack(word.bytes, depth + 1); unpacked(word.bytes.length); }
      if ((size += word.bytes.length) > MOST_IN_RECORD || out.length > MOST_IN_RECORD) throw damaged();
      if (word.bytes.length) out.push(word.bytes); else empty(1);
    }
  };
  return unpack;
}

/** Bytes at the end of a record that are not of the text. Their sizes stand last, written from behind. */
function withoutTrailing(record, flags) {
  let end = record.length;
  for (let f = flags >> 1; f; f >>= 1) {
    if (!(f & 1)) continue;
    let size = 0;
    for (let k = 0, i = end - 1; k < 4 && i >= 0; k++, i--) {
      size |= (record[i] & 0x7f) << (7 * k);
      if (record[i] & 0x80) break;
    }
    end -= size;
  }
  if (flags & 1) end -= (record[end - 1] & 3) + 1;
  return record.subarray(0, Math.max(0, end));
}

function textOf(records, head) {
  const unpack = head.compression === 1 ? (b) => b : head.compression === 2 ? unpackPalmDoc : head.compression === 17480 ? huffReader(records, head) : null;
  if (!unpack) throw damaged();
  const parts = [];
  const more = upTo(IMPORT_LIMITS.maxTotalParsedHtmlBytes);
  for (let i = 1; i <= head.textRecords; i++) {
    if (!records[head.at + i]) throw damaged();
    const part = unpack(withoutTrailing(records[head.at + i], head.trailing || 0));
    more(part.length);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// ---------- the tables ----------

const forward = (b, at) => { let v = 0; let n = 0; for (; n < 5 && at + n < b.length;) { const c = b[at + n++]; v = v * 128 + (c & 0x7f); if (c & 0x80) break; } return [v, n]; };

const MOST_IN_TABLE = 1_000_000; // rows and values
const MOST_IN_WORDS = 2000; // the bytes of one line of the contents
/** A table: [{ name, tags: Map(number -> values) }], and the words its entries point to. */
function tableOf(records, at) {
  const meta = records[at];
  if (at === NONE || !meta || meta.toString('latin1', 0, 4) !== 'INDX') return { rows: [], words: () => null };
  const tagx = meta.readUInt32BE(4);
  if (meta.toString('latin1', tagx, tagx + 4) !== 'TAGX') throw damaged();
  const [tagsEnd, controls] = [meta.readUInt32BE(tagx + 4), meta.readUInt32BE(tagx + 8)];
  if (tagx + tagsEnd > meta.length) throw damaged();
  const kinds = [];
  for (let p = tagx + 12; p < tagx + tagsEnd; p += 4) kinds.push({ tag: meta[p], each: meta[p + 1], mask: meta[p + 2], end: meta[p + 3] === 1 });
  const rows = [];
  const more = upTo(MOST_IN_TABLE);
  const count = meta.readUInt32BE(24);
  for (let r = at + 1; r <= at + count; r++) {
    const data = records[r];
    if (!data || data.toString('latin1', 0, 4) !== 'INDX') throw damaged();
    const [idxt, n] = [data.readUInt32BE(20), data.readUInt32BE(24)];
    for (let i = 0; i < n; i++) {
      const start = data.readUInt16BE(idxt + 4 + i * 2);
      const tags = new Map();
      const control = start + 1 + data[start];
      let [p, c] = [control + controls, control];
      const asked = [];
      for (const { tag, each, mask, end } of kinds) {
        if (end) { c++; continue; }
        const value = data[c] & mask;
        if (!value) continue;
        const several = (mask & (mask - 1)) !== 0;
        if (value === mask && several) { const [bytes, used] = forward(data, p); p += used; asked.push({ tag, each, bytes }); }
        else asked.push({ tag, each, times: value === mask ? 1 : value / (mask & -mask) });
      }
      for (const { tag, each, times, bytes } of asked) {
        const values = [];
        const stop = bytes === undefined ? null : p + bytes;
        while (stop === null ? values.length < times * each : p < stop) { const [v, used] = forward(data, p); if (!used) throw damaged(); p += used; values.push(v); more(1); }
        tags.set(tag, values);
      }
      more(1);
      rows.push({ name: data.subarray(start + 1, control), tags });
    }
  }
  const words = (offset) => {
    const b = records[at + count + 1 + Math.floor(offset / 0x10000)];
    if (!b) return null;
    const [length, used] = forward(b, offset % 0x10000);
    return b.subarray((offset % 0x10000) + used, (offset % 0x10000) + used + Math.min(length, MOST_IN_WORDS));
  };
  return { rows, words };
}

/** The contents of the book: [{ label, level, pos } or, in the newer kind, { label, level, piece, off }]. */
function contentsOf(records, head, decode) {
  const { rows, words } = tableOf(records, head.ncx ?? NONE);
  if (rows.length > IMPORT_LIMITS.maxEntries) throw tooMuch();
  return rows.map(({ tags }) => {
    const label = tags.has(3) ? words(tags.get(3)[0]) : null;
    return { label: label ? decode(label).trim() : '', level: tags.get(4)?.[0] || 0, pos: tags.get(1)?.[0], piece: tags.get(6)?.[0], off: tags.get(6)?.[1] };
  }).filter((e) => e.label);
}

// ---------- pictures ----------

const KINDS = [[/^\xff\xd8\xff/, 'jpg', 'image/jpeg'], [/^\x89PNG/, 'png', 'image/png'], [/^GIF8/, 'gif', 'image/gif'], [/^BM/, 'bmp', 'image/bmp'], [/^RIFF....WEBP/s, 'webp', 'image/webp']];
/** The pictures, by the number links have for them (from 1). What is no picture keeps its number. */
function picturesOf(records, heads) {
  const out = [];
  heads.forEach((head, i) => {
    const end = heads[i + 1] ? heads[i + 1].at - 1 : records.length;
    if (head.firstResource === NONE || head.firstResource === undefined) return;
    for (let r = Math.max(head.firstResource, head.at + 1); r < end; r++) {
      const kind = KINDS.find(([rx]) => rx.test(records[r].toString('latin1', 0, 16)));
      out.push(kind ? { name: `images/${String(out.length + 1).padStart(5, '0')}.${kind[1]}`, type: kind[2], bytes: records[r] } : null);
    }
  });
  return out;
}

// ---------- the older kind: one long page ----------

const MOST_LINKS = 500_000;
const PAGE_BREAK = /<\s*(?:mbp:)?pagebreak\b[^>]*>(?:\s*<\/\s*(?:mbp:)?pagebreak\s*>)?/gi;

// Margins are quotations in quotations here. A line that is only a link is not a quotation.
const ONLY_A_LINK = /(?<!<blockquote\b[^<>]*>\s*)(?:<blockquote\b[^<>]*>\s*)+(<a\b[^<>]*\bhref=[^<>]*>(?:(?!<\/?(?:blockquote|a)\b)[\s\S]){1,400}?<\/a>)\s*(?:<\/blockquote\s*>\s*)+/gi;
const HREF = /\bhref\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const SRC = /\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const plainly = (html) => textContent(parseDocument(html.replace(/<[^>]*>/g, ' '))).replace(/[^\p{L}\p{N}&]+/gu, ' ').trim().toLowerCase();

/** The older kind knows no headings: a line in large letters is one when the contents call the place by its words. */
function withHeadings(html, names) {
  return html.replace(/(?<!<span id="p\d+"><\/span>\s*)((?:<span id="p\d+"><\/span>\s*)*<span id="p(\d+)"><\/span>\s*)<(p|div|blockquote)\b[^>]*>((?:(?!<\/?(?:p|div|blockquote|table|img)\b)[\s\S]){1,2000}?)<\/\3\s*>/gi, (all, anchor, p, tag, inside) => {
    const name = names.get(Number(p));
    return name && plainly(inside) === plainly(name.label) ? `${anchor}<h${Math.min(6, name.level + 2)}>${inside}</h${Math.min(6, name.level + 2)}>` : all;
  });
}

function oldBook(raw, contents, pictures, decode) {
  const text = raw.toString('latin1'); // a letter is a byte, so that places in it are what links say
  const places = new Set(contents.map((c) => c.pos));
  const led = upTo(MOST_LINKS);
  for (const m of text.matchAll(/\bfilepos\s*=\s*["']?(\d+)/gi)) { led(1); places.add(Number(m[1])); }
  // A place in the middle of a tag is the one before it.
  const anchors = [...places].filter((p) => p >= 0 && p <= text.length).sort((a, b) => a - b).map((p) => {
    const before = text.slice(Math.max(0, p - 2000), p);
    const open = before.lastIndexOf('<');
    return { p, at: open > before.lastIndexOf('>') ? p - before.length + open : p };
  });
  const cuts = [0];
  for (const m of text.matchAll(PAGE_BREAK)) cuts.push(m.index);
  if (cuts.length > IMPORT_LIMITS.maxSpineItems) throw tooMuch();
  cuts.push(text.length);
  const pages = [];
  const pageOf = new Map();
  let next = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    let html = '';
    let from = cuts[i];
    const mine = [];
    for (; next < anchors.length && (anchors[next].at < cuts[i + 1] || i + 2 === cuts.length); next++) {
      html += text.slice(from, anchors[next].at) + `<span id="p${anchors[next].p}"></span>`;
      from = anchors[next].at;
      mine.push(anchors[next].p);
    }
    html += text.slice(from, cuts[i + 1]);
    html = html.replace(PAGE_BREAK, '');
    if (!html.replace(/<[^>]*>|\s|&nbsp;/g, '') && !/<img\b/i.test(html) && pages.length) { pages.at(-1).html += html; for (const p of mine) pageOf.set(p, pages.length); continue; }
    pages.push({ html });
    for (const p of mine) pageOf.set(p, pages.length);
  }
  const file = (n) => `text/${String(n).padStart(4, '0')}.xhtml`;
  const to = (p) => (pageOf.has(p) ? `${file(pageOf.get(p))}#p${p}` : null);
  const guide = [...text.matchAll(/<reference\b[^>]*>/gi)].map(([tag]) => ({ type: /\btype\s*=\s*["']?([\w.-]+)/i.exec(tag)?.[1]?.toLowerCase(), href: to(Number(/\bfilepos\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? NaN)) })).filter((g) => g.type && g.href);
  let listed = contents.map((c) => ({ label: c.label, level: c.level, href: to(c.pos) }));
  if (!listed.length) {
    // Without a table, the page of contents is one.
    const n = guide.find((g) => g.type === 'toc')?.href.match(/(\d+)\.xhtml/)?.[1];
    listed = [...(pages[n - 1]?.html || '').matchAll(/<a\b[^>]*\bfilepos\s*=\s*["']?(\d+)[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ label: textContent(parseDocument(decode(Buffer.from(m[2], 'latin1')))).replace(/\s+/g, ' ').trim(), level: 0, href: to(Number(m[1])) })).filter((e) => e.label);
  }
  const names = new Map(listed.filter((c) => c.href).map((c) => [Number(c.href.split('#p')[1]), c]));
  return {
    guide,
    contents: listed.filter((c) => c.href),
    pages: pages.map(({ html }, i) => {
      const body = html
        .replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>|<\/?(?:html|body)\b[^>]*>|<head\b[^>]*>[\s\S]*?<\/head\s*>|<guide\b[^>]*>[\s\S]*?<\/guide\s*>/gi, '')
        .replace(/<a\b([^>]*?)\bfilepos\s*=\s*["']?(\d+)["']?([^>]*)>/gi, (_, a, p, b) => `<a${a.replace(HREF, '')}href="${to(Number(p)) ? '../' + to(Number(p)) : ''}"${b.replace(HREF, '')}>`)
        .replace(/<a\s*>\s*<\/a\s*>/gi, '') // where a place was: many of them make a table look like a list of links
        .replace(ONLY_A_LINK, '<p>$1</p>')
        .replace(/<img\b([^>]*?)\brecindex\s*=\s*["']?(\d+)["']?([^>]*)>/gi, (_, a, n, b) => (pictures[Number(n) - 1] ? `<img${a.replace(SRC, '')}src="../${pictures[Number(n) - 1].name}"${b.replace(SRC, '')}>` : ''));
      return { name: file(i + 1), html: `<html><head><meta charset="utf-8"/></head><body>${withHeadings(decode(Buffer.from(body, 'latin1')), names)}</body></html>` };
    }),
    others: [],
  };
}

// ---------- the newer kind: the pages of an EPUB, in pieces ----------

function newBook(raw, records, head, contents, pictures, decode) {
  let flows = [raw];
  // Every byte of the text stands in one flow, and in one page.
  const more = upTo(Math.min(raw.length * 4 + 65536, IMPORT_LIMITS.maxTotalParsedHtmlBytes * 2));
  const cut = upTo(IMPORT_LIMITS.maxTotalParsedHtmlBytes * 8);
  const led = upTo(Math.min(raw.length * 4 + 1024 * 1024, IMPORT_LIMITS.maxTotalParsedHtmlBytes)); // a long id, and thousands of links to it
  const fdst = records[head.fdst];
  if (head.fdst !== NONE && fdst?.toString('latin1', 0, 4) === 'FDST') {
    const at = fdst.readUInt32BE(4);
    const count = fdst.readUInt32BE(8);
    if (count > IMPORT_LIMITS.maxEntries) throw tooMuch();
    flows = Array.from({ length: count }, (_, i) => raw.subarray(fdst.readUInt32BE(at + i * 8), fdst.readUInt32BE(at + i * 8 + 4)));
    for (const flow of flows) more(flow.length);
  }
  const text = flows[0].toString('latin1');
  const pieces = tableOf(records, head.fragments).rows.map(({ name, tags }) => ({ at: Number(name.toString('latin1')), length: tags.get(6)?.[1] || 0 }));
  const pages = [];
  let next = 0;
  const skeletons = tableOf(records, head.skeletons).rows;
  if (skeletons.length > IMPORT_LIMITS.maxSpineItems) throw tooMuch();
  for (const { tags } of skeletons) {
    const [start, length] = tags.get(6) || [];
    if (!Number.isFinite(start) || !Number.isFinite(length)) throw damaged();
    let from = start + length;
    let [before, pieced, behind] = [text.slice(start, from), '', '']; // a piece mostly goes where the last one ended
    for (let n = tags.get(1)?.[0] || 0; n > 0; n--, next++) {
      const piece = pieces[next];
      if (!piece) throw damaged();
      const at = piece.at - start;
      if (at !== before.length + pieced.length) { const html = before + pieced + behind; cut(html.length); [before, pieced, behind] = [html.slice(0, at), '', html.slice(at)]; }
      pieced += text.slice(from, from + piece.length);
      from += piece.length;
    }
    const html = before + pieced + behind;
    more(html.length);
    pages.push({ start, html });
  }
  if (!pages.length) pages.push({ start: 0, html: text });
  for (const p of pages) {
    const body = p.html.search(/<body\b/i);
    p.ids = [...p.html.matchAll(/<[^<>]*?\s(?:id|name)\s*=\s*["']([^"'<>]+)["']/gi)].filter((m) => m.index > body).map((m) => ({ at: m.index, id: m[1] }));
  }
  const file = (n) => `text/${String(n + 1).padStart(4, '0')}.xhtml`;
  /** The last id before a place in a piece, which is what a link there means. */
  const to = (piece, off) => {
    if (!pieces[piece]) return null;
    const pos = pieces[piece].at + off;
    const n = Math.max(0, countTo(pages, pos, (p) => p.start) - 1);
    const { start, ids } = pages[n];
    const before = countTo(ids, pos - start);
    const place = file(n) + (before ? '#' + ids[before - 1].id : '');
    led(place.length);
    return place;
  };
  const flowName = (n) => { const css = !/^\s*(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE[^>]*>\s*)?<svg\b/i.test(flows[n].toString('latin1', 0, 2000)); return `flows/${String(n).padStart(4, '0')}.${css ? 'css' : 'svg'}`; };
  const linked = (html, up) => html
    .replace(/kindle:pos:fid:([0-9a-v]+):off:([0-9a-v]+)/gi, (_, piece, off) => { const at = to(base32(piece), base32(off)); return at ? up + at : ''; })
    .replace(/kindle:flow:([0-9a-v]+)\?mime=[\w/+.-]+/gi, (_, n) => (flows[base32(n)] ? up + flowName(base32(n)) : ''))
    .replace(/kindle:embed:([0-9a-v]+)(?:\?mime=[\w/+.-]+)?/gi, (_, n) => (pictures[base32(n) - 1] ? up + pictures[base32(n) - 1].name : ''));
  const guide = tableOf(records, head.guide ?? NONE);
  if (guide.rows.length > IMPORT_LIMITS.maxEntries) throw tooMuch();
  return {
    guide: guide.rows.map(({ name, tags }) => ({ type: name.toString('latin1').toLowerCase(), href: tags.has(6) ? to(tags.get(6)[0], tags.get(6)[1] || 0) : null })).filter((g) => g.href),
    contents: contents.map((c) => ({ label: c.label, level: c.level, href: c.piece === undefined ? null : to(c.piece, c.off || 0) })).filter((c) => c.href),
    pages: pages.map(({ html }, i) => ({ name: file(i), html: decode(Buffer.from(linked(html, '../'), 'latin1')).replace(/^\s*<\?xml[^>]*\?>/, '') })),
    others: flows.slice(1).map((flow, i) => ({ name: flowName(i + 1), type: flowName(i + 1).endsWith('css') ? 'text/css' : 'image/svg+xml', bytes: Buffer.from(linked(decode(flow), '../')) })),
  };
}

// ---------- notes ----------

const A_MARK = /^[\s([]*(\d{1,4}|\*{1,4}|[†‡§])[\s)\].]*$/;
const A_LINK = /<a\b[^<>]*\bhref=(["'])\.\.\/([^"'<>#]+)#((?:(?!\1)[^<>])+)\1[^<>]*>([\s\S]{0,200}?)<\/a\s*>/gi;
const LINE_BEGINS = /((?:<(?:span|a)\b[^<>]*>\s*<\/(?:span|a)>\s*)*)<(p|div|li|blockquote)\b[^<>]*>(?:\s|&nbsp;|[[(]|<\/?(?:span|a|sup|b|i|u|font|small|strong|em)\b(?![^<>]*\bhref=)[^<>]*>)*$/i;
const WHOLE_LINES = /^\s*(?:<(p|blockquote)\b[^<>]*>(?:(?!<\/?(?:p|blockquote|h[1-6])\b)[\s\S])*<\/\1\s*>\s*)+$/i;

/**
 * Kindle's tools drop what says that a line is a note. What stays is two short marks that lead to each other, one of
 * them at the beginning of a line: that line is the note, with the lines up to the next note when both stand in a list
 * of notes. Between two notes that stand under their own lines there is the book itself. pages: [{ name, html }].
 */
function withNotes(pages) {
  const marks = [];
  const byName = new Map(pages.map((page) => {
    const mine = { page, ids: new Map(), marks: [], edits: [] };
    for (const m of page.html.matchAll(/\s(?:id|name)=(["'])((?:(?!\1)[^<>])+)\1/g)) if (!mine.ids.has(m[2])) mine.ids.set(m[2], m.index);
    for (const m of page.html.matchAll(A_LINK)) {
      const says = A_MARK.exec(m[4].replace(/<[^>]*>/g, ''))?.[1];
      if (!says) continue;
      const before = page.html.slice(Math.max(0, m.index - 600), m.index);
      const line = LINE_BEGINS.exec(before);
      const mark = { mine, says, at: m.index, end: m.index + m[0].length, file: m[2], id: m[3], begins: line ? m.index - before.length + line.index : null, tagAt: line ? m.index - before.length + line.index + line[1].length : null, tag: line?.[2].toLowerCase() };
      mine.marks.push(mark);
      marks.push(mark);
    }
    return [page.name, mine];
  }));
  const placeOf = ({ file, id }) => byName.get(file)?.ids.get(id);
  for (const note of marks) {
    const there = note.begins === null ? undefined : placeOf(note);
    if (there === undefined) continue;
    const home = byName.get(note.file);
    const { html } = note.mine.page;
    const close = new RegExp(`</${note.tag}\\s*>`, 'i').exec(html.slice(note.end, note.end + 50000));
    if (!close) continue;
    const stop = note.end + close.index + close[0].length;
    // What the other mark leads to is this line, or stands right behind it.
    const isHere = (at) => at >= note.begins && (at < stop || (at < stop + 300 && !html.slice(stop, at).replace(/<[^<>]*>?|\s/g, '')));
    const ref = home.marks.slice(countTo(home.marks, there - 600), countTo(home.marks, there + 599)).find((r) => r.begins === null && !r.called && byName.get(r.file) === note.mine && isHere(placeOf(r)));
    if (!ref) continue;
    ref.called = true;
    note.called = ref;
    note.stop = stop;
  }
  for (const { page, marks: here, edits } of byName.values()) {
    const notes = here.filter((m) => m.stop);
    notes.forEach((note, i) => {
      const next = notes[i + 1]?.begins;
      if (next > note.stop && next - note.stop < 20000 && !(here[countTo(here, note.stop)]?.at < next) && WHOLE_LINES.test(page.html.slice(note.stop, next))) note.stop = next;
      const kind = ` epub:type="footnote" id="${note.called.id.replace(/"/g, '&quot;')}"`;
      if (note.tag === 'li') edits.push([note.tagAt + 3, kind]);
      else edits.push([note.tagAt, `<aside${kind}>`], [note.stop, '</aside>']);
      // Its mark stands first, as the reader of notes knows it.
      const more = /^\s*[)\].]*\s*/.exec(page.html.slice(note.end, note.end + 20))[0].length;
      edits.push([note.at - ('[('.includes(page.html[note.at - 1]) ? 1 : 0), /\d/.test(note.says) ? `[${note.says}] ` : `${note.says} `, note.end + more]);
    });
    for (const ref of here) if (ref.called === true) edits.push([ref.at + 2, ' epub:type="noteref"']);
    let from = 0;
    let html = '';
    for (const [at, words, to = at] of edits.sort((a, b) => a[0] - b[0])) { html += page.html.slice(from, at) + words; from = to; }
    page.html = html + page.html.slice(from);
  }
  return pages;
}

// ---------- the EPUB ----------

const listOf = (head, type, decode) => (head.exth.get(type) || []).slice(0, 1000).map((b) => decode(b.subarray(0, 65536)).trim()).filter(Boolean);

/** A plain text for the Palm: its lines are its paragraphs. */
function plainText(raw, decode) {
  const lines = decode(raw).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return { guide: [], contents: [], others: [], pages: [{ name: 'text/0001.xhtml', html: `<html><head><meta charset="utf-8"/></head><body>${lines.map((l) => `<p>${xml(l)}</p>`).join('')}</body></html>` }] };
}

function epubOf({ pages, others, guide, contents }, pictures, head, cover, decode) {
  const zip = new AdmZip();
  const put = (name, bytes) => { zip.addFile(name, Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)); zip.getEntry(name).header.method = 0; };
  put('mimetype', 'application/epub+zip');
  put('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const there = pictures.filter(Boolean);
  const files = [...withNotes(pages).map(({ name, html }) => ({ name, bytes: Buffer.from(html), type: 'application/xhtml+xml' })), ...others, ...there];
  if (files.length + 4 > IMPORT_LIMITS.maxEntries) throw tooMuch();
  for (const f of files) put(f.name, f.bytes);
  const say = (tag, values, more = '') => values.map((v) => `<dc:${tag}${more}>${xml(v)}</dc:${tag}>`).join('');
  const title = listOf(head, 503, decode)[0] || head.name || '';
  // The lines of the contents, one within the other as their levels say.
  let map = '';
  const depth = [];
  contents.forEach((c, i) => {
    while (depth.length && depth.at(-1) >= c.level) { map += '</navPoint>'; depth.pop(); }
    map += `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${xml(c.label)}</text></navLabel><content src="${xml(c.href)}"/>`;
    depth.push(c.level);
  });
  map += '</navPoint>'.repeat(depth.length);
  put('toc.ncx', `<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${map}</navMap></ncx>`);
  put('book.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">${say('title', [title].filter(Boolean))}${say('creator', listOf(head, 100, decode), ' opf:role="aut"')}${say('publisher', listOf(head, 101, decode))}${say('subject', listOf(head, 105, decode))}${say('date', listOf(head, 106, decode))}${say('description', listOf(head, 103, decode))}${say('language', [listOf(head, 524, decode)[0] || LOCALES[head.locale & 0xff]].filter(Boolean))}${cover ? '<meta name="cover" content="cover-picture"/>' : ''}</metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${files.map((f, i) => `<item id="${f === cover ? 'cover-picture' : 'f' + i}" href="${f.name}" media-type="${f.type}"/>`).join('')}</manifest><spine toc="ncx"${listOf(head, 527, decode)[0] === 'rtl' ? ' page-progression-direction="rtl"' : ''}>${pages.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine><guide>${guide.map((g) => `<reference type="${xml(g.type)}" href="${xml(g.href)}"/>`).join('')}</guide></package>`);
  return zip.toBuffer();
}
// The languages of the older files are numbers of Windows.
const LOCALES = { 1: 'ar', 4: 'zh', 5: 'cs', 6: 'da', 7: 'de', 8: 'el', 9: 'en', 10: 'es', 11: 'fi', 12: 'fr', 13: 'he', 14: 'hu', 16: 'it', 17: 'ja', 18: 'ko', 19: 'nl', 20: 'no', 21: 'pl', 22: 'pt', 24: 'ro', 25: 'ru', 29: 'sv', 31: 'tr', 34: 'uk', 57: 'hi' };

/** The EPUB this Kindle file would be. */
export function epubFromMobi(buf) {
  if (/^\xeaDRMION/.test(buf.toString('latin1', 0, 8))) throw shut();
  if (/^(?:CONT|TPZ)/.test(buf.toString('latin1', 0, 4))) throw otherKind(); // KFX, and Topaz
  if (!isMobi(buf)) throw httpError(400, 'File is not a Kindle book.');
  try {
    const records = recordsOf(buf);
    const first = headerOf(records, 0);
    if (first.encryption) throw shut();
    const behind = first.version === 8 ? null : numberIn(first, 121);
    const heads = [first, ...(behind && records[behind] ? [headerOf(records, behind)] : [])];
    const head = heads.at(-1);
    if (head.encryption) throw shut();
    const decode = decoderOf(head);
    const pictures = picturesOf(records, heads);
    const contents = contentsOf(records, head, decode);
    const raw = textOf(records, head);
    if (raw.toString('latin1', 0, 4) === '%MOP') throw otherKind(); // the pages of a printed book
    const book = head.version === 8 ? newBook(raw, records, head, contents, pictures, decode)
      : head.name === undefined && !/<(?:html|p|div|br)\b/i.test(raw.toString('latin1', 0, 20000)) ? plainText(raw, decode)
        : oldBook(raw, contents, pictures, decode);
    head.name ||= buf.toString('latin1', 0, 32).replace(/\0[\s\S]*$/, '').replace(/_/g, ' ').trim();
    const cover = numberIn(head, 201) ?? numberIn(first, 201);
    return epubOf(book, pictures, head, cover === null ? null : pictures[cover] || null, decode);
  } catch (err) {
    if (err?.statusCode || err?.status) throw err;
    throw damaged();
  }
}

export async function importMobiBuffer(archiveDir, buffer, filename = 'book.mobi', options = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length > IMPORT_LIMITS.maxArchiveBytes) throw httpError(413, 'This Kindle file is larger than can be read safely.');
  const format = path.extname(filename).toLowerCase() === '.azw3' ? 'azw3' : 'mobi';
  return importEpubBuffer(archiveDir, epubFromMobi(buf), filename, { ...options, source: { buffer: buf, format } });
}

export async function importMobiFile(archiveDir, filePath, options = {}) {
  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  return importMobiBuffer(archiveDir, await fs.readFile(resolved), path.basename(resolved), options);
}
