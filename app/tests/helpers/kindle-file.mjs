// Small Kindle files for tests, written the way Kindle's own tools write them: a database of records, the text packed
// in pieces of 4096 bytes, and tables that say where things are.
const NONE = 0xffffffff;
const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(v, i * 2)); return b; };
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
const ascii = (s) => Buffer.from(s, 'latin1');

/** The database around the records. */
export function database(records, { name = 'A_book', kind = 'BOOKMOBI' } = {}) {
  const head = Buffer.alloc(78);
  head.write(name, 0, 31, 'latin1');
  head.write(kind, 60, 8, 'latin1');
  head.writeUInt16BE(records.length, 76);
  let at = 78 + records.length * 8 + 2;
  const list = records.map((r, i) => { const line = u32(at, i * 2); at += r.length; return line; });
  return Buffer.concat([head, ...list, Buffer.alloc(2), ...records]);
}

// ---------- packing ----------

/** PalmDOC: runs that stood before point back, a space goes into the letter after it, and other bytes are named as such. */
function palmDoc(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    let best = 0, back = 0;
    for (let from = Math.max(0, i - 2047); from < i; from++) {
      let n = 0;
      while (n < 10 && i + n < src.length && src[from + n] === src[i + n]) n++;
      if (n > best) { best = n; back = i - from; }
    }
    if (best >= 3) { out.push(0x80 | (back >> 5), ((back & 31) << 3) | (best - 3)); i += best; continue; }
    if (src[i] === 32 && src[i + 1] >= 64 && src[i + 1] < 128) { out.push(src[i + 1] ^ 128); i += 2; continue; }
    if (src[i] === 0 || (src[i] >= 9 && src[i] < 128)) { out.push(src[i++]); continue; }
    const run = [src[i++]];
    while (run.length < 8 && i < src.length && (src[i] >= 128 || (src[i] >= 1 && src[i] <= 8))) run.push(src[i++]);
    out.push(run.length, ...run);
  }
  return Buffer.from(out);
}

/** HUFF/CDIC: 128 words with codes of 8 bits, 256 with codes of 9. Some words are themselves packed. */
function huffman(text) {
  const often = [...new Set(text.toString('latin1').match(/ [a-z]{2,8}(?= )/g) || [])].slice(0, 100);
  const words = [...often.map(ascii), ...Array.from({ length: 256 }, (_, i) => Buffer.from([i]))];
  while (words.length < 384) words.push(ascii(`(${words.length})`));
  const pack = (src, from = 0) => {
    let bits = '';
    for (let i = 0; i < src.length;) {
      let k = words.findIndex((w, n) => n >= from && w.length > 1 && src.subarray(i, i + w.length).equals(w));
      if (k < 0) k = often.length + src[i];
      bits += k < 128 ? (0xff - k).toString(2).padStart(8, '0') : (0x17f - k).toString(2).padStart(9, '0');
      i += words[k].length;
    }
    return Buffer.from((bits.match(/.{1,8}/g) || []).map((b) => parseInt(b.padEnd(8, '0'), 2)));
  };
  const cdic = (list) => {
    const entries = list.map(([w, plain]) => Buffer.concat([u16(w.length | (plain ? 0x8000 : 0)), w]));
    let at = entries.length * 2;
    return Buffer.concat([ascii('CDIC'), u32(16, words.length, 8), ...entries.map((e) => { const o = u16(at); at += e.length; return o; }), ...entries]);
  };
  // Every third of the longer words is kept packed in letters.
  const kept = words.map((w, i) => (i < often.length && i % 3 === 0 ? [pack(w, often.length), false] : [w, true]));
  const short = Array.from({ length: 256 }, (_, first) => (first >= 0x80 ? (0xff << 8) | 0x80 | 8 : (0x17f << 8) | 9));
  const limits = Array.from({ length: 32 }, (_, i) => (i + 1 === 8 ? [0x80, 0xff] : i + 1 === 9 ? [0, 0x17f] : [NONE, 0])).flat();
  const huff = Buffer.concat([ascii('HUFF'), u32(24, 24, 24 + 1024, 0, 0), u32(...short), u32(...limits)]);
  return { pack, records: [huff, cdic(kept.slice(0, 256)), cdic(kept.slice(256))] };
}

/** A dictionary whose words are made of nothing: 127 of them are the same 8192 codes, each for an empty word. */
function ofNothing() {
  const [huff] = huffman(Buffer.from('a')).records;
  const cdic = (entries, offsets) => Buffer.concat([ascii('CDIC'), u32(16, 384, 8), u16(...offsets), ...entries]);
  const nothing = u16(0x8000), codes = Buffer.concat([u16(8192), Buffer.alloc(8192, 0xff)]);
  const at = 256 * 2;
  return { pack: () => Buffer.from(Array.from({ length: 127 }, (_, i) => 0xfe - i)), records: [huff, cdic([nothing, codes], Array.from({ length: 256 }, (_, i) => (i > 0 && i < 128 ? at + 2 : at))), cdic([nothing], Array(128).fill(128 * 2))] };
}

/** The text in records. `trailing` 3: the bytes of a letter that is cut in two stand after its first half, and one more entry follows. */
function textRecords(text, packing, trailing) {
  const huff = packing === 'huff' ? huffman(text) : packing === 'nothing' ? ofNothing() : null;
  const pack = huff ? huff.pack : packing === 'palm' ? palmDoc : (b) => b;
  const out = [];
  for (let at = 0; at < text.length; at += 4096) {
    let record = pack(text.subarray(at, at + 4096));
    if (trailing & 1) {
      let rest = 0;
      while (rest < 3 && at + 4096 + rest < text.length && (text[at + 4096 + rest] & 0xc0) === 0x80) rest++;
      record = Buffer.concat([record, text.subarray(at + 4096, at + 4096 + rest), Buffer.from([rest])]);
    }
    if (trailing & 2) record = Buffer.concat([record, Buffer.from([1, 2, 3, 0x84])]);
    out.push(record);
  }
  return { records: out, dictionary: huff?.records || [], compression: huff ? 17480 : packing === 'palm' ? 2 : 1 };
}

// ---------- tables ----------

const forward = (v) => { const out = [(v & 0x7f) | 0x80]; for (let r = Math.floor(v / 128); r; r = Math.floor(r / 128)) out.unshift(r & 0x7f); return Buffer.from(out); };

/** kinds: [[tag, values each, mask]]; rows: [{ name, control, values: [numbers in the order of the kinds] }]. */
function table(kinds, rows, words = []) {
  const tagx = Buffer.concat([ascii('TAGX'), u32(12 + (kinds.length + 1) * 4, 1), Buffer.from([...kinds.flatMap((k) => [...k, 0]), 0, 0, 0, 1])]);
  const head = (count, idxt) => { const b = Buffer.alloc(192); b.write('INDX', 0, 'latin1'); b.writeUInt32BE(192, 4); b.writeUInt32BE(idxt, 20); b.writeUInt32BE(count, 24); return b; };
  const entries = rows.map((r) => Buffer.concat([Buffer.from([r.name.length]), ascii(r.name), Buffer.from([r.control]), ...r.values.map(forward)]));
  const some = [];
  for (let i = 0; i === 0 || i < entries.length; i += 1000) some.push(entries.slice(i, i + 1000));
  const records = [Buffer.concat([head(some.length, 192 + tagx.length), tagx, ascii('IDXT')]), ...some.map((list) => {
    let at = 192;
    const starts = list.map((e) => { const s = at; at += e.length; return s; });
    return Buffer.concat([head(list.length, at), ...list, ascii('IDXT'), u16(...starts)]);
  })];
  if (words.length) records.push(Buffer.concat(words.flatMap((w) => [forward(w.length), w])));
  return records;
}
const offsets = (words) => { let at = 0; return words.map((w) => { const s = at; at += w.length + forward(w.length).length; return s; }); };

/** The contents: [{ label, level?, pos }], or { label, level?, piece, off } in the newer kind. */
function contentsTable(contents, encode) {
  const words = contents.map((c) => encode(c.label));
  const at = offsets(words);
  // Tag 21 has a mask of two bits, both set: the number of bytes of its values stands first.
  const kinds = [[1, 1, 1], [2, 1, 2], [3, 1, 4], [4, 1, 8], [21, 1, 0x30], [6, 2, 0x80]];
  return table(kinds, contents.map((c, i) => ({
    name: String(i).padStart(3, '0'),
    control: 0x0f | 0x30 | (c.piece === undefined ? 0 : 0x80),
    values: [2, c.pos || 0, 10, at[i], c.level || 0, 1, 2, ...(c.piece === undefined ? [] : [c.piece, c.off || 0])],
  })), words);
}

// ---------- the first record ----------

function firstRecord({ text, records, compression, version, codepage, title, exth, trailing, encryption = 0, at = {} }) {
  const head = Buffer.alloc(280, 0xff);
  u16(compression, 0).copy(head, 0);
  u32(text.length).copy(head, 4);
  u16(records.length, 4096, encryption, 0).copy(head, 8);
  head.write('MOBI', 16, 'latin1');
  u32(264, 2, codepage, 1, version).copy(head, 20);
  const letters = codepage === 65001 ? (s) => Buffer.from(s) : codepage === 1251 ? russian : ascii;
  const bytes = letters(title);
  const lines = exth.map(([type, value]) => { const b = Buffer.isBuffer(value) ? value : typeof value === 'number' ? u32(value) : letters(value); return Buffer.concat([u32(type, b.length + 8), b]); });
  const more = Buffer.concat(lines);
  const pad = Buffer.alloc((4 - (more.length % 4)) % 4);
  const extra = Buffer.concat([ascii('EXTH'), u32(12 + more.length, lines.length), more, pad]);
  u32(280 + extra.length, bytes.length, 9).copy(head, 84);
  u32(at.pictures ?? NONE, at.huff ?? NONE, at.huffCount ?? 0).copy(head, 108);
  u32(0x50).copy(head, 128);
  u32(at.fdst ?? NONE).copy(head, 192);
  u32(trailing).copy(head, 240);
  u32(at.ncx ?? NONE, at.fragments ?? NONE, at.skeletons ?? NONE, NONE, at.guide ?? NONE).copy(head, 244);
  return Buffer.concat([head, extra, bytes, Buffer.alloc(8)]);
}

/** The letters of Windows for Russian. */
const russian = (s) => Buffer.from([...s].map((c) => { const n = c.codePointAt(0); return n >= 0x410 && n <= 0x44f ? n - 0x350 : n; }));
const said = ({ authors = [], cover, more = [] }) => [...authors.map((a) => [100, a]), ...more, ...(cover === undefined ? [] : [[201, cover]])];

/**
 * The older kind. `html` is one long page: {{name}} is a link to the place [[name]], {{pic:1}} a picture.
 * contents: [{ label, to: name, level? }].
 */
function olderRecords({ html, title, contents = [], pictures = [], packing = 'palm', trailing = 0, codepage = 65001, encryption, behind, ...rest }) {
  const encode = codepage === 65001 ? (s) => Buffer.from(s) : codepage === 1251 ? russian : (s) => Buffer.from(s.replace(/[—“”’]/g, (c) => ({ '—': '\x97', '“': '\x93', '”': '\x94', '’': '\x92' })[c]), 'latin1');
  // A link has ten digits, so that the places do not move when it is filled in.
  const long = html.replace(/\{\{pic:(\d+)\}\}/g, (_, n) => `<img recindex="${n.padStart(5, '0')}" alt="A drawing">`).replace(/\{\{([\w-]+)\}\}/g, 'filepos=\u0001$1\u0002');
  const place = new Map();
  let bytes = Buffer.alloc(0);
  for (const part of long.split(/(\[\[[\w-]+\]\]|\u0001[\w-]+\u0002)/)) {
    const mark = /^\[\[([\w-]+)\]\]$/.exec(part);
    if (mark) { place.set(mark[1], bytes.length); continue; }
    bytes = Buffer.concat([bytes, part.startsWith('\u0001') ? Buffer.from(part.slice(1, -1).padEnd(10, '\u0003').slice(0, 10)) : encode(part)]);
  }
  const names = [...long.matchAll(/\u0001([\w-]+)\u0002/g)].map((m) => m[1]);
  let from = 0;
  for (const name of names) {
    const hole = Buffer.from(name.padEnd(10, '\u0003').slice(0, 10));
    from = bytes.indexOf(Buffer.concat([ascii('filepos='), hole]), from) + 8;
    if (!place.has(name)) throw new Error(`no such place: ${name}`);
    bytes.write(String(place.get(name)).padStart(10, '0'), from, 'latin1');
  }
  const { records, dictionary, compression } = textRecords(bytes, packing, trailing);
  const ncx = contents.length ? contentsTable(contents.map((c) => ({ ...c, pos: place.get(c.to) })), encode) : [];
  const at = {};
  let next = 1 + records.length;
  if (dictionary.length) { at.huff = next; at.huffCount = dictionary.length; next += dictionary.length; }
  if (ncx.length) { at.ncx = next; next += ncx.length; }
  if (pictures.length) { at.pictures = next; next += pictures.length; }
  const exth = said({ ...rest, more: [...(rest.more || []), ...(behind ? [[121, next + 1]] : [])] });
  return [firstRecord({ text: bytes, records, compression, version: 6, codepage, title, exth, trailing, encryption, at }), ...records, ...dictionary, ...ncx, ...pictures];
}
export const olderKindle = (book) => database([...olderRecords(book), ascii('\xe9\x8e\r\n')], { name: book.title.replace(/[^\w]+/g, '_') });

/**
 * The newer kind. pages: [{ skeleton: '…|…', pieces: ['…', …] }], the pieces stand where the bar is.
 * `again`: how often the tables name the whole text once more, as pages and as files.
 * In the text {{piece:3:name}} is a link to the element with this id in piece 3, {{flow:1:text/css}} and {{pic:1}} are files.
 */
function newerRecords({ pages, flows = [], title, contents = [], guide = [], pictures = [], packing = 'palm', trailing = 3, again = {}, ...rest }) {
  const five = (n, width) => n.toString(32).toUpperCase().padStart(width, '0');
  const all = pages.flatMap((p) => p.pieces);
  const offOf = (n, id) => { const i = Buffer.from(fill(all[n], true)).indexOf(`id="${id}"`); return i < 0 ? 0 : Buffer.from(fill(all[n], true)).lastIndexOf('<', i); };
  function fill(s, dry) {
    return s.replace(/\{\{piece:(\d+):([\w-]*)\}\}/g, (_, n, id) => `kindle:pos:fid:${five(Number(n), 4)}:off:${five(dry ? 0 : offOf(Number(n), id), 10)}`)
      .replace(/\{\{flow:(\d+):([\w/+]+)\}\}/g, (_, n, type) => `kindle:flow:${five(Number(n), 4)}?mime=${type}`)
      .replace(/\{\{pic:(\d+)\}\}/g, (_, n) => `kindle:embed:${five(Number(n), 4)}?mime=image/png`);
  }
  let text = Buffer.alloc(0);
  const skeletons = [];
  const fragments = [];
  for (const [n, page] of pages.entries()) {
    const start = text.length;
    const [before, after] = page.skeleton.split('|').map((s) => Buffer.from(fill(s)));
    skeletons.push({ name: `SKEL${String(n).padStart(10, '0')}`, control: 10, values: [page.pieces.length, page.pieces.length, start, before.length + after.length, start, before.length + after.length] });
    text = Buffer.concat([text, before, after]);
    let at = start + before.length;
    for (const piece of page.pieces) {
      const bytes = Buffer.from(fill(piece));
      fragments.push({ name: String(at).padStart(10, '0'), control: 15, values: [0, n, fragments.length, at - start, bytes.length] });
      text = Buffer.concat([text, bytes]);
      at += bytes.length;
    }
  }
  for (let i = 0; i < (again.pages || 0); i++) skeletons.push({ name: `SKEL${String(pages.length + i).padStart(10, '0')}`, control: 10, values: [0, 0, 0, text.length, 0, text.length] });
  const parts = [text, ...flows.map((f) => Buffer.from(fill(f)))];
  const whole = Buffer.concat(parts);
  const { records, dictionary, compression } = textRecords(whole, packing, trailing);
  const at = {};
  let next = 1 + records.length;
  const more = [];
  const put = (key, list) => { if (!list.length) return; at[key] = next; next += list.length; more.push(...list); };
  put('huff', dictionary); at.huffCount = dictionary.length;
  put('fragments', table([[2, 1, 1], [3, 1, 2], [4, 1, 4], [6, 2, 8]], fragments, [ascii('P-//*[@id=\'x\']')]));
  put('skeletons', table([[1, 1, 3], [6, 2, 12]], skeletons));
  if (contents.length) put('ncx', contentsTable(contents.map((c) => ({ ...c, off: offOf(c.piece, c.id || '') })), (s) => Buffer.from(s)));
  if (guide.length) put('guide', table([[1, 1, 1], [6, 2, 2]], guide.map((g) => ({ name: g.type, control: 3, values: [0, g.piece, 0] })), [ascii('x')]));
  put('pictures', pictures);
  let end = 0;
  put('fdst', [Buffer.concat([ascii('FDST'), u32(12, parts.length + (again.files || 0)), ...parts.map((p) => { const line = u32(end, end + p.length); end += p.length; return line; }), ...Array.from({ length: again.files || 0 }, () => u32(0, text.length))])]);
  return [firstRecord({ text: whole, records, compression, version: 8, codepage: 65001, title, exth: said(rest), trailing, encryption: rest.encryption, at }), ...records, ...more];
}
export const newerKindle = (book) => database([...newerRecords(book), ascii('\xe9\x8e\r\n')], { name: book.title.replace(/[^\w]+/g, '_') });

/** Both kinds in one file, as Kindle's own tool leaves them: the newer one stands behind a line that says so. */
export const bothKindles = (older, newer) => database([...olderRecords({ ...older, behind: true }), ascii('BOUNDARY'), ...newerRecords({ ...newer, pictures: [] }), ascii('\xe9\x8e\r\n')], { name: 'Both' });

/** A plain text for the Palm. */
export function palmText(text, name) {
  const { records, compression } = textRecords(Buffer.from(text, 'latin1'), 'palm', 0);
  return database([Buffer.concat([u16(compression, 0), u32(text.length), u16(records.length, 4096), u32(1234)]), ...records], { name, kind: 'TEXtREAd' });
}
