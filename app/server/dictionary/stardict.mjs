// Reads the two dictionary formats a person may put in their archive: StarDict (.ifo, .idx, .dict or .dict.dz, and
// .syn, the dictionary's own list of other forms) and tab-separated text. Files are only read. Whatever markup an
// entry carries comes out as plain text: no tags, no links, nothing that loads anything.
import { isUtf8 } from 'node:buffer';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { Parser } from 'htmlparser2';

const MB = 1024 * 1024;
export const LIMITS = { info: 64 * 1024, index: 64 * MB, text: 64 * MB, data: 512 * MB, unpacked: 128 * MB, entry: MB };
const LONGEST = 30_000; // characters of one entry that are shown

/** A reason, in words for the person, that a file is left out. */
export class Unread extends Error {}

async function sized(file, limit) {
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat) return null;
  if (stat.isSymbolicLink()) throw new Unread('It is a link to somewhere else. Put the file itself here.');
  if (!stat.isFile()) return null;
  if (stat.size > limit) throw new Unread(`It is larger than ${Math.round(limit / MB)} MB.`);
  return stat.size;
}

const unzip = (bytes, limit) => {
  try {
    return zlib.gunzipSync(bytes, { maxOutputLength: limit });
  } catch (err) {
    throw new Unread(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'Unpacked, it is too large.' : 'Its compressed file is damaged.');
  }
};

/** base + one of the endings, whole, unzipped if its name says so; null if there is none. */
async function whole(base, endings, limit) {
  for (const ending of endings) {
    if (await sized(base + ending, limit) === null) continue;
    const bytes = await fs.readFile(base + ending);
    return ending.endsWith('.gz') ? unzip(bytes, limit) : bytes;
  }
  return null;
}

async function slice(file, at, size) {
  const handle = await fs.open(file, 'r');
  try {
    const out = Buffer.alloc(size);
    const { bytesRead } = await handle.read(out, 0, size, at);
    if (bytesRead !== size) throw new Unread('Its text is shorter than its list of words says.');
    return out;
  } finally {
    await handle.close();
  }
}

/**
 * The text of a .dict.dz, a stretch at a time. dictzip is a gzip file cut into chunks that can each be opened alone,
 * with their lengths written in the header; a plain gzip file has no such list and is unpacked whole.
 */
async function zipped(file, size) {
  const head = await slice(file, 0, Math.min(size, 70_000));
  if (head[0] !== 0x1f || head[1] !== 0x8b || head[2] !== 8) throw new Unread('Its compressed file is damaged.');
  const flags = head[3];
  let at = 10;
  let chunks = null;
  if (flags & 4) {
    const end = at + 2 + head.readUInt16LE(at);
    for (at += 2; at + 4 <= end; at += 4 + head.readUInt16LE(at + 2)) {
      if (head[at] !== 0x52 || head[at + 1] !== 0x41) continue; // "RA"
      const length = head.readUInt16LE(at + 6);
      const sizes = Array.from({ length: head.readUInt16LE(at + 8) }, (_, i) => head.readUInt16LE(at + 10 + 2 * i));
      chunks = { length, sizes };
    }
    at = end;
  }
  for (const flag of [8, 16]) if (flags & flag) at = head.indexOf(0, at) + 1; // the name and the comment
  if (flags & 2) at += 2;
  if (!chunks?.length) {
    const all = unzip(await fs.readFile(file), LIMITS.unpacked);
    return async (from, length) => all.subarray(from, from + length);
  }
  const starts = [at];
  for (const n of chunks.sizes) starts.push(starts.at(-1) + n);
  return async (from, length) => {
    const first = Math.floor(from / chunks.length);
    const last = Math.floor((from + Math.max(length, 1) - 1) / chunks.length);
    if (last >= chunks.sizes.length) throw new Unread('Its text is shorter than its list of words says.');
    const open = [];
    for (let i = first; i <= last; i++) {
      const packed = await slice(file, starts[i], chunks.sizes[i]);
      try {
        open.push(zlib.inflateRawSync(packed, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: chunks.length }));
      } catch {
        throw new Unread('Its compressed file is damaged.');
      }
    }
    return Buffer.concat(open).subarray(from - first * chunks.length, from - first * chunks.length + length);
  };
}

const BLOCK = new Set(['br', 'p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'dt', 'dd', 'def', 'ex']);
// Lewis and Short marks each sense as an element of its own and prints its number by stylesheet.
const HIDDEN = new Set(['script', 'style', 'iframe', 'object', 'noscript', 'template', 'rref']);

/** The words of a piece of HTML, Pango or XDXF. `lines` keeps the source's own line breaks, which HTML does not. */
export function unmarked(markup, lines = false) {
  let out = '';
  let hidden = 0;
  let first = false; // an entry's first sense runs on from its headword, as the dictionary prints it
  const parser = new Parser({
    onopentag(name, attributes) {
      if (HIDDEN.has(name)) hidden++;
      else if (name === 'entryfree') first = true;
      else if (name === 'sense') {
        if (!first && !hidden) out += `\n${attributes.n ? `${attributes.n}. ` : ''}`;
        first = false;
      }
      else if (BLOCK.has(name)) out += '\n';
    },
    ontext(text) {
      if (!hidden) out += lines ? text : text.replace(/\s+/g, ' ');
    },
    onclosetag(name) {
      if (HIDDEN.has(name)) hidden = Math.max(0, hidden - 1);
      else if (BLOCK.has(name) && name !== 'br') out += '\n';
      else if (name === 'entryfree') first = false;
    },
  }, { decodeEntities: true, recognizeSelfClosing: true });
  parser.end(markup);
  return out;
}

const tidy = (text) => {
  const out = text.replace(/\r/g, '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return out.length > LONGEST ? `${out.slice(0, LONGEST)}…` : out;
};

/** One entry of a .dict: a run of fields, each with a letter for its kind, given once in the .ifo or before each. */
function fields(bytes, sequence) {
  const out = [];
  let at = 0;
  for (let i = 0; at < bytes.length && (!sequence || i < sequence.length); i++) {
    const kind = sequence ? sequence[i] : String.fromCharCode(bytes[at++]);
    const lastOfSequence = sequence && i === sequence.length - 1;
    let end = bytes.length;
    let next = bytes.length;
    if (kind >= 'A' && kind <= 'Z') { // sounds and pictures, led by their length
      if (!lastOfSequence) { next = at + 4 + bytes.readUInt32BE(at); at = next; }
      else at = next;
      continue;
    }
    if (!lastOfSequence) {
      const zero = bytes.indexOf(0, at);
      if (zero >= 0) { end = zero; next = zero + 1; }
    }
    const text = bytes.toString('utf8', at, end);
    if (kind === 'r') { /* a list of files: nothing to read */ }
    else if ('hgxkw'.includes(kind)) out.push(unmarked(text, kind !== 'h'));
    else out.push(text);
    at = next;
  }
  return tidy(out.join('\n'));
}

const breathe = () => new Promise(setImmediate); // indexing a large dictionary must not hold the server still

/** The .ifo of a StarDict dictionary, as the names and values it gives. */
export async function stardictInfo(file) {
  if (await sized(file, LIMITS.info) === null) throw new Unread('It is not there.');
  const [magic, ...lines] = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!magic.startsWith("StarDict's dict ifo file")) throw new Unread('It does not begin as a StarDict file does.');
  return Object.fromEntries(lines.filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
}

/**
 * Opens a StarDict dictionary by its .ifo. `add(word, n, isForm)` is told every headword and every other form the
 * dictionary lists; `entry(n)` then reads one.
 */
export async function openStardict(ifo, add) {
  const info = await stardictInfo(ifo);
  const base = ifo.slice(0, -'.ifo'.length);
  const wide = info.idxoffsetbits === '64' ? 8 : 4;
  const index = await whole(base, ['.idx', '.idx.gz'], LIMITS.index);
  if (!index) throw new Unread('Its list of words (.idx) is not there.');

  const starts = [];
  for (let at = 0; at < index.length;) {
    const zero = index.indexOf(0, at);
    if (zero < 0 || zero + 1 + wide + 4 > index.length) throw new Unread('Its list of words is cut off.');
    add(index.toString('utf8', at, zero), starts.length, false);
    starts.push(at);
    at = zero + 1 + wide + 4;
    if (starts.length % 20_000 === 0) await breathe();
  }

  const synonyms = await whole(base, ['.syn', '.syn.gz', '.syn.dz'], LIMITS.index);
  for (let at = 0, n = 0; synonyms && at < synonyms.length; n++) {
    const zero = synonyms.indexOf(0, at);
    if (zero < 0 || zero + 5 > synonyms.length) throw new Unread('Its list of forms (.syn) is cut off.');
    const of = synonyms.readUInt32BE(zero + 1);
    if (of < starts.length) add(synonyms.toString('utf8', at, zero), of, true);
    at = zero + 5;
    if (n % 20_000 === 19_999) await breathe();
  }

  const plain = await sized(`${base}.dict`, LIMITS.data);
  let read;
  if (plain !== null) read = (from, length) => slice(`${base}.dict`, from, length);
  else {
    const size = await sized(`${base}.dict.dz`, LIMITS.data);
    if (size === null) throw new Unread('Its text (.dict or .dict.dz) is not there.');
    read = await zipped(`${base}.dict.dz`, size);
  }

  return {
    name: info.bookname || null,
    words: starts.length,
    async entry(n) {
      const zero = index.indexOf(0, starts[n]);
      const from = wide === 8 ? Number(index.readBigUInt64BE(zero + 1)) : index.readUInt32BE(zero + 1);
      const length = index.readUInt32BE(zero + 1 + wide);
      if (length > LIMITS.entry) throw new Unread('One of its entries is impossibly long.');
      const bytes = await read(from, length);
      if (bytes.length !== length) throw new Unread('Its text is shorter than its list of words says.');
      return { word: index.toString('utf8', starts[n], zero), text: fields(bytes, info.sametypesequence) };
    },
  };
}

/**
 * A tab-separated dictionary: one entry to a line, the word, a tab, its meaning. As in StarDict's own tab files, the
 * word may be followed by other forms of it after "|", and "\n" in the meaning is a new line.
 */
export async function openTabbed(file, add) {
  const bytes = await whole(file, [''], LIMITS.text);
  if (!bytes) throw new Unread('It is not there.');
  if (!isUtf8(bytes) || bytes.includes(0)) throw new Unread('It is not saved as UTF-8. Save it again in that encoding.');
  const lines = [];
  let at = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0;
  for (let n = 0; at < bytes.length; n++) {
    let end = bytes.indexOf(10, at);
    if (end < 0) end = bytes.length;
    const tab = bytes.indexOf(9, at);
    if (tab > at && tab < end) {
      const [word, ...others] = bytes.toString('utf8', at, tab).split('|');
      add(word, lines.length, false);
      for (const form of others) add(form, lines.length, true);
      lines.push([at, tab, end]);
    }
    at = end + 1;
    if (n % 20_000 === 19_999) await breathe();
  }
  if (!lines.length) throw new Unread('No line in it has a word, a tab and a meaning.');
  const escapes = { n: '\n', t: ' ', '\\': '\\' };
  return {
    name: null,
    words: lines.length,
    async entry(n) {
      const [start, tab, end] = lines[n];
      const meaning = bytes.toString('utf8', tab + 1, Math.min(end, tab + 1 + LIMITS.entry)).replace(/\\([nt\\])/g, (_, c) => escapes[c]);
      return {
        word: bytes.toString('utf8', start, tab).split('|')[0].trim(),
        text: tidy(/<\/?[a-z][^<>]*>/i.test(meaning) ? unmarked(meaning, true) : meaning),
      };
    },
  };
}
