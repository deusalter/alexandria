// _sfnt.mjs — a small, dependency-free font inspector (TTF / OTF / WOFF2).
// Reads only the tables the pantry needs to tell the truth about a file:
//   name (family, version, licence), head (unitsPerEm), OS/2 (x-height, cap-height, weight),
//   hhea (ascender/descender), fvar (variable axes), GSUB/GPOS (feature tags), cmap (coverage).
// None of those are transformed inside WOFF2, so a WOFF2 only needs its brotli stream inflated.
import zlib from 'node:zlib';

const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep',
  'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS',
  'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln',
  'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf',
  'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

function tablesFromSfnt(buf) {
  const n = buf.readUInt16BE(4);
  const t = {};
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = buf.toString('latin1', o, o + 4);
    const off = buf.readUInt32BE(o + 8), len = buf.readUInt32BE(o + 12);
    t[tag] = buf.subarray(off, off + len);
  }
  return t;
}

function tablesFromWoff2(buf) {
  const numTables = buf.readUInt16BE(12);
  const totalCompressed = buf.readUInt32BE(20);
  let p = 48;
  const base128 = () => { let v = 0; for (let i = 0; i < 5; i++) { const b = buf[p++]; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) return v >>> 0; } throw new Error('bad UIntBase128'); };
  const dir = [];
  for (let i = 0; i < numTables; i++) {
    const flags = buf[p++];
    let tag;
    if ((flags & 0x3f) === 0x3f) { tag = buf.toString('latin1', p, p + 4); p += 4; } else tag = KNOWN[flags & 0x3f];
    const ver = flags >> 6;
    const origLength = base128();
    const transformed = (tag === 'glyf' || tag === 'loca') ? ver !== 3 : ver !== 0;
    const length = transformed ? base128() : origLength;
    dir.push({ tag, length, transformed });
  }
  const data = zlib.brotliDecompressSync(buf.subarray(p, p + totalCompressed));
  const t = {}; let off = 0;
  for (const d of dir) { if (!d.transformed) t[d.tag] = data.subarray(off, off + d.length); else t[d.tag] = null; off += d.length; }
  t.__tags = dir.map((d) => d.tag);
  return t;
}

export function readTables(buf) {
  const sig = buf.toString('latin1', 0, 4);
  if (sig === 'wOF2') return tablesFromWoff2(buf);
  if (sig === 'wOFF') throw new Error('WOFF1 not supported');
  const t = tablesFromSfnt(buf); t.__tags = Object.keys(t); return t;
}

function readName(tb) {
  const out = {}, best = {};
  if (!tb) return out;
  const count = tb.readUInt16BE(2), strOff = tb.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 12;
    const pid = tb.readUInt16BE(o), lang = tb.readUInt16BE(o + 4), nid = tb.readUInt16BE(o + 6);
    const len = tb.readUInt16BE(o + 8), off = tb.readUInt16BE(o + 10);
    const raw = tb.subarray(strOff + off, strOff + off + len);
    let s;
    if (pid === 3 || pid === 0) { const sw = Buffer.from(raw); sw.swap16(); s = sw.toString('utf16le'); }
    else s = raw.toString('latin1');
    const pri = (pid === 3 && lang === 0x409) ? 3 : (pid === 1 && lang === 0) ? 2 : 1;
    if (!(nid in best) || pri > best[nid]) { best[nid] = pri; out[nid] = s; }
  }
  return out;
}

function featureTags(tb) {
  if (!tb || tb.length < 10) return [];
  const fl = tb.readUInt16BE(6);
  if (!fl) return [];
  const n = tb.readUInt16BE(fl);
  const set = new Set();
  for (let i = 0; i < n; i++) set.add(tb.toString('latin1', fl + 2 + i * 6, fl + 6 + i * 6));
  return [...set].sort();
}

function readFvar(tb, names) {
  if (!tb) return null;
  const axesOff = tb.readUInt16BE(4), count = tb.readUInt16BE(8), size = tb.readUInt16BE(10);
  const axes = {};
  for (let i = 0; i < count; i++) {
    const o = axesOff + i * size;
    const tag = tb.toString('latin1', o, o + 4);
    const f = (x) => Math.round(tb.readInt32BE(x) / 65536 * 1000) / 1000;
    axes[tag] = { min: f(o + 4), default: f(o + 8), max: f(o + 12), name: names[tb.readUInt16BE(o + 18)] || tag };
  }
  return axes;
}

function readCmap(tb) {
  const ranges = []; // [start, end] inclusive
  if (!tb) return ranges;
  const n = tb.readUInt16BE(2);
  let best = null;
  for (let i = 0; i < n; i++) {
    const pid = tb.readUInt16BE(4 + i * 8), eid = tb.readUInt16BE(6 + i * 8), off = tb.readUInt32BE(8 + i * 8);
    const fmt = tb.readUInt16BE(off);
    const score = fmt === 12 ? 3 : fmt === 4 ? 2 : 0;
    if (score && (pid === 3 || pid === 0) && (!best || score > best.score)) best = { off, fmt, score, eid };
  }
  if (!best) return ranges;
  const o = best.off;
  if (best.fmt === 12) {
    const g = tb.readUInt32BE(o + 12);
    for (let i = 0; i < g; i++) ranges.push([tb.readUInt32BE(o + 16 + i * 12), tb.readUInt32BE(o + 20 + i * 12)]);
  } else {
    const segX2 = tb.readUInt16BE(o + 6);
    for (let i = 0; i < segX2; i += 2) {
      const end = tb.readUInt16BE(o + 14 + i), start = tb.readUInt16BE(o + 16 + segX2 + i);
      if (start !== 0xffff) ranges.push([start, end]);
    }
  }
  return ranges;
}

export function inspect(buf) {
  const t = readTables(buf);
  const names = readName(t.name);
  const head = t.head, os2 = t['OS/2'], hhea = t.hhea;
  const upm = head ? head.readUInt16BE(18) : 1000;
  const info = {
    family: names[16] || names[1], subfamily: names[17] || names[2], version: names[5], copyright: names[0],
    licence: names[13], licenceUrl: names[14], designer: names[9], manufacturer: names[8],
    upm, tables: t.__tags,
    color: t.__tags.includes('COLR') ? 'COLR' : t.__tags.includes('SVG ') ? 'SVG' : t.__tags.includes('CBDT') ? 'CBDT' : null,
    outlines: t.__tags.includes('CFF ') ? 'CFF' : t.__tags.includes('CFF2') ? 'CFF2' : 'TrueType',
    axes: readFvar(t.fvar, names),
    gsub: featureTags(t.GSUB), gpos: featureTags(t.GPOS),
  };
  if (os2) {
    info.weightClass = os2.readUInt16BE(4);
    const ver = os2.readUInt16BE(0);
    if (ver >= 2 && os2.length >= 90) { info.xHeight = os2.readInt16BE(86) / upm; info.capHeight = os2.readInt16BE(88) / upm; }
    info.typoAscender = os2.readInt16BE(68) / upm; info.typoDescender = os2.readInt16BE(70) / upm;
  }
  if (hhea) { info.ascender = hhea.readInt16BE(4) / upm; info.descender = hhea.readInt16BE(6) / upm; info.lineGap = hhea.readInt16BE(8) / upm; }
  const ranges = readCmap(t.cmap);
  info.has = (cp) => ranges.some(([a, b]) => cp >= a && cp <= b);
  info.glyphCount = ranges.reduce((s, [a, b]) => s + (b - a + 1), 0);
  return info;
}
