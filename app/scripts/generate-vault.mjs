// Deterministic synthetic Obsidian vault generator for benchmarking and testing.
// Usage:
//   node scripts/generate-vault.mjs --out <dir> [--notes 1750] [--long-notes 135] [--txt 620] [--target-words 8200000] [--seed 42]
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const DEFAULTS = Object.freeze({
  notes: 1750,
  longNotes: 135,
  longNoteMinWords: 10000,
  txtFiles: 620,
  targetWords: 8200000,
  seed: 42,
});

const MANUSCRIPT_DIR = 'Manuscript/The Salt Meridian';

const MANUSCRIPT_CHAPTERS = [
  '01-The-Sounding-Lead',
  '02-Copper-Plate-Drift',
  '03-Tide-Tables-of-Leith',
  '04-The-Glass-Meridian',
  '05-Fog-Signal-at-Skerry',
  '06-Chronometer-Error',
  '07-Winter-Anchorage',
  '08-The-Red-Azimuth',
  '09-Survey-of-the-Shoals',
  '10-Lantern-House-Ledger',
  '11-Bearing-by-Dead-Reckoning',
  '12-The-Salt-Meridian',
];

const FOLDER_TEMPLATES = [
  // Depth 6 folders
  'Research/Cartography/Hydrography/Charts/Nineteenth/Soundings',
  'Research/Optics/Catadioptric/Fresnel/Orders/First-Order',
  'Sources/Archives/Admiralty/Logs/Atlantic/Winter',
  'Projects/Expeditions/North-Sea/Vessels/Instruments/Chronometers',
  // Depth 4-5 folders
  'Research/Cartography/Hydrography/Tides',
  'Research/Horology/Marine/Escapements/Temperature',
  'Research/Meteorology/Barometry/North-Atlantic',
  'Research/Botany/Coastal/Salt-Marsh/Specimens',
  'Sources/Monographs/Navigation/Tables',
  'Sources/Letters/Observatory/Correspondence',
  'Sources/Periodicals/Transactions/Hydrographic',
  'Journal/2023/Q4/November',
  'Journal/2024/Q1/February',
  'Journal/2024/Q3/August',
  'Journal/2025/Q2/May',
  'Journal/2026/Q1/January',
  'Projects/Atlas/Plates/Copper',
  'Projects/Fieldwork/Estuaries/Transects',
  'Projects/Restoration/Bindery/Ledgers',
  'Manuscript/The Salt Meridian/Drafts/Early',
  // Depth 1-3 folders
  'Sources',
  'Journal',
  'Research',
  'Projects',
  'Reference',
  'Reference/Glossaries/Maritime',
  'Reference/Indexes/Subjects',
  'Reference/Checklists',
];

const TXT_FOLDERS = [
  'Sources/Logs/Raw',
  'Research/Cartography/Hydrography/Charts/Nineteenth/Soundings',
  'Research/Meteorology/Barometry/North-Atlantic',
  'Journal/2024/Q1/February',
  'Journal/2025/Q2/May',
  'Projects/Fieldwork/Estuaries/Transects',
  'Reference/Transcripts',
  'Sources/Letters/Observatory/Correspondence',
];

const TOPIC_NOUNS = [
  'Meridian', 'Sounding', 'Barometer', 'Chronometer', 'Azimuth', 'Sextant',
  'Beacon', 'Shoal', 'Estuary', 'Leadline', 'Binnacle', 'Almanac',
  'Compass', 'Lantern', 'Breakwater', 'Headland', 'Isotherm', 'Tideway',
  'Fathom', 'Cairn', 'Quadrant', 'Astrolabe', 'Calipers', 'Plumb',
  'Gnomon', 'Parallax', 'Pendulum', 'Vernier', 'Lens', 'Prism',
  'Plate', 'Vellum', 'Ledger', 'Folio', 'Colophon', 'Graticule',
  'Loxodrome', 'Rhumb', 'Contour', 'Datum', 'Bench', 'Sluice',
  'Channel', 'Sound', 'Atoll', 'Reef', 'Anchorage', 'Harbor',
];

const TOPIC_MODIFIERS = [
  'Northern', 'Coastal', 'Winter', 'Tidal', 'Admiralty', 'Copperplate',
  'Glass', 'Catadioptric', 'Barometric', 'Nineteenth', 'Pelagic', 'Littoral',
  'Astral', 'Magnetic', 'Geodetic', 'Survey', 'Observatory', 'Harbor',
  'Estuarine', 'Sounding', 'Meridional', 'Solar', 'Lunar', 'Equinoctial',
  'Drift', 'Salt', 'Brass', 'Slate', 'Basalt', 'Granite',
];

const TAG_POOL = [
  'research/cartography/soundings',
  'research/optics/fresnel',
  'research/horology/chronometers',
  'research/meteorology/barometry',
  'manuscript/salt-meridian/chapter',
  'manuscript/salt-meridian/revision',
  'sources/admiralty/logs',
  'sources/observatory/letters',
  'journal/fieldwork/winter',
  'journal/fieldwork/estuary',
  'projects/atlas/engraving',
  'projects/bindery/restoration',
  'reference/glossary/maritime',
  'reference/datum/calibration',
];

const SENTENCE_SUBJECTS = [
  'The hydrographic survey ledger',
  'An engraved copper plate from the northern station',
  'The brass marine chronometer in its gimballed box',
  'Each barometric reading logged before dawn',
  'The catadioptric ring inside the lantern room',
  'A revised tide table compiled for the outer shoals',
  'The weighted sounding lead armed with tallow',
  'Every vernier scale cut into the silvered arc',
  'The coastal botanical press kept above the tideline',
  'A sequence of cross-bearings taken from the basalt headland',
  'The mercury column suspended beside the chart table',
  'Each hand-sewn gathering in the observatory folio',
  'The corrected rhumb line drawn across the graticule',
  'An acoustic fog bell tested during slack water',
  'The slate benchmark set into the granite quay',
  'A winter drift bottle recovered past the outer skerry',
];

const SENTENCE_VERBS = [
  'records a steady departure from the baseline datum',
  'confirms the seasonal shift along the deep channel',
  'registers half a fathom of shoaling after the spring gale',
  'aligns closely with the meridian transit measured at noon',
  'requires an index correction before plotting on linen paper',
  'reveals faint pencil annotations beneath the iron-gall ink',
  'demonstrates how temperature drift alters the daily rate',
  'separates true magnetic variation from local hull deviation',
  'marks the boundary between coarse shell gravel and blue clay',
  'preserves the exact interval between double flashes on the horizon',
  'compares earlier triangulation angles against the newer chain',
  'establishes a repeatable reference for subsequent coastal work',
  'highlights the narrow margin between chart scale and ground truth',
  'documents the slow migration of sandbars across the estuary mouth',
  'verifies the refraction constant above cold surface currents',
  'summarizes three weeks of patient observation under overcast skies',
];

const SENTENCE_CLAUSES = [
  'while the ebb current draws silt past the outer channel markers',
  'because small rounding errors compound across sixty nautical miles',
  'whenever barometric pressure drops sharply ahead of an Atlantic trough',
  'provided the observer waits for the horizon haze to settle',
  'although the older Admiralty sheets omitted the submerged ledge',
  'until fresh triangulation stations confirm the western shoreline',
  'wherever lantern refraction bends light over the cold swell',
  'after the brass screws are cleaned and re-seated against the frame',
  'so the engraver can transfer each contour without stretching the sheet',
  'before winter ice forces the survey cutter back into port',
  'since every sounding must be reduced to mean low water springs',
  'despite the salt spray coating the glass prism before midnight',
  'even when two chronometers disagree by three seconds per fortnight',
  'as long as the field notebook retains the original unadjusted figures',
  'through a calm spell that allows clear sights of the southern stars',
  'within a corridor bounded by granite cairns on the upper ridge',
];

const SENTENCE_TAILS = [
  'Nothing in the margin contradicts the primary measurement.',
  'Cross-checks from adjacent stations keep the residual within narrow bounds.',
  'The corrected value belongs in the working appendix rather than the title sheet.',
  'Further verification awaits the next spring tide and a steadier breeze.',
  'The plain record remains legible without any speculative reconstruction.',
  'Earlier drafts treated the discrepancy as instrument wear rather than current set.',
  'Archiving the raw figures beside the reduced table prevents quiet drift later.',
  'A brief marginal index connects this observation to the wider coastal series.',
];

const UNRESOLVED_TARGETS = [
  'Unresolved Target',
  'Unresolved Target/Missing Appendix',
  'Missing Ledger 1849',
  'Unfiled Sounding Sheet',
  'Lost Observatory Dispatch',
];

// --- Fast deterministic PRNG (Mulberry32) ---

function mixSeed(a, b, c = 0) {
  let h = (a | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (b | 0), 0x85ebca6b);
  h = Math.imul(h ^ (c | 0), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function makeRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

// Conservative O(n) word counter: counts alphanumeric/Unicode words (hyphen breaks words, apostrophe stays inside).
function countWords(text) {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const isWordChar =
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 48 && c <= 57) ||
      c >= 128;
    if (isWordChar) {
      if (!inWord) {
        count++;
        inWord = true;
      }
    } else if (c !== 39) {
      inWord = false;
    }
  }
  return count;
}

// --- CRC32 & minimal valid binary generators (zero external dependencies) ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function makeMinimalPng(width, height, rgbA, rgbB) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const col = ((x >> 2) + (y >> 2)) % 2 === 0 ? rgbA : rgbB;
      const off = rowOff + 1 + x * 3;
      raw[off] = col[0];
      raw[off + 1] = col[1];
      raw[off + 2] = col[2];
    }
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function escapePdfText(str) {
  return str.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function makeMinimalPdf(title, lines) {
  const streamLines = ['BT', '/F1 14 Tf', '72 740 Td', `(${escapePdfText(title)}) Tj`, '/F1 11 Tf', '0 -24 Td'];
  for (const line of lines) {
    streamLines.push(`(${escapePdfText(line)}) Tj`, '0 -16 Td');
  }
  streamLines.push('ET');
  const stream = streamLines.join('\n') + '\n';
  const streamBytes = Buffer.byteLength(stream, 'utf8');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamBytes} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  const header = '%PDF-1.4\n';
  const offsets = [0];
  let cursor = Buffer.byteLength(header, 'utf8');
  let body = header;
  for (const obj of objects) {
    offsets.push(cursor);
    body += obj;
    cursor += Buffer.byteLength(obj, 'utf8');
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'utf8');
}

function makeZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const sum = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6);  // flags
    local.writeUInt16LE(0, 8);  // method: STORE
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0x5421, 12); // mod date (deterministic)
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8);  // flags
    central.writeUInt16LE(0, 10); // method: STORE
    central.writeUInt16LE(0, 12); // mod time
    central.writeUInt16LE(0x5421, 14); // mod date
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk start
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function xmlEscape(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function makeMinimalDocx(title, paragraphs) {
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const paraXml = [title, ...paragraphs]
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(p)}</w:t></w:r></w:p>`)
    .join('');

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${paraXml}<w:sectPr/></w:body>` +
    '</w:document>';

  return makeZipBuffer([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
  ]);
}

function makeMinimalSvg(title, accentHex) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">',
    `  <title>${xmlEscape(title)}</title>`,
    '  <rect width="240" height="240" fill="#f7f4ec"/>',
    `  <circle cx="120" cy="120" r="88" fill="none" stroke="${accentHex}" stroke-width="2"/>`,
    '  <line x1="120" y1="18" x2="120" y2="222" stroke="#2c353d" stroke-width="1.5"/>',
    '  <line x1="18" y1="120" x2="222" y2="120" stroke="#2c353d" stroke-width="1.5"/>',
    `  <polygon points="120,28 132,120 120,108 108,120" fill="${accentHex}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

// --- Pre-generated prose pools for high-throughput deterministic assembly ---

function buildProsePools(seed) {
  const rng = makeRng(mixSeed(seed, 0x51a7f00d));
  const paragraphs = [];

  for (let i = 0; i < 96; i++) {
    const sentenceCount = randInt(rng, 4, 6);
    const sentences = [];
    for (let s = 0; s < sentenceCount; s++) {
      const subj = pick(rng, SENTENCE_SUBJECTS);
      const verb = pick(rng, SENTENCE_VERBS);
      const clause = pick(rng, SENTENCE_CLAUSES);
      const tail = s % 2 === 1 ? ` ${pick(rng, SENTENCE_TAILS)}` : '';
      sentences.push(`${subj} ${verb}, ${clause}.${tail}`);
    }
    const text = sentences.join(' ');
    paragraphs.push({ text, words: countWords(text) });
  }

  const mediumChunks = [];
  for (let i = 0; i < 24; i++) {
    const heading = `### Field Section ${String(i + 1).padStart(2, '0')} — ${pick(rng, TOPIC_MODIFIERS)} ${pick(rng, TOPIC_NOUNS)}`;
    const parts = [heading];
    let words = countWords(heading);
    for (let p = 0; p < 5; p++) {
      const para = paragraphs[(i * 7 + p * 11) % paragraphs.length];
      parts.push(para.text);
      words += para.words;
    }
    mediumChunks.push({ text: parts.join('\n\n'), words });
  }

  const largeChunks = [];
  for (let i = 0; i < 16; i++) {
    const heading = `## Extended Survey Dossier ${String(i + 1).padStart(2, '0')} — ${pick(rng, TOPIC_MODIFIERS)} ${pick(rng, TOPIC_NOUNS)}`;
    const parts = [heading];
    let words = countWords(heading);
    for (let m = 0; m < 4; m++) {
      const chunk = mediumChunks[(i * 3 + m * 5) % mediumChunks.length];
      parts.push(chunk.text);
      words += chunk.words;
    }
    largeChunks.push({ text: parts.join('\n\n'), words });
  }

  return { paragraphs, mediumChunks, largeChunks };
}

function formatDate(seedInt) {
  const year = 2023 + (seedInt % 4);
  const month = 1 + ((seedInt >>> 2) % 12);
  const day = 1 + ((seedInt >>> 6) % 28);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function relativePosixPath(fromDir, toRelPath) {
  const rel = path.posix.relative(fromDir || '.', toRelPath);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

// --- Plan vault layout & word budgets ---

function buildNotePlans(opts) {
  const { notes, longNotes, longNoteMinWords, targetWords, seed } = opts;
  const rng = makeRng(mixSeed(seed, 0x10ca7e));
  const plans = [];

  const chapterCount = Math.min(MANUSCRIPT_CHAPTERS.length, notes);
  for (let i = 0; i < chapterCount; i++) {
    const stem = MANUSCRIPT_CHAPTERS[i];
    const title = stem.replace(/^\d+-/, '').replaceAll('-', ' ');
    plans.push({
      index: i,
      folder: MANUSCRIPT_DIR,
      fileName: `${stem}.md`,
      relPath: `${MANUSCRIPT_DIR}/${stem}.md`,
      stem,
      title,
      alias: `Salt Meridian Ch ${i + 1}`,
      blockId: `datum-${String(i + 1).padStart(4, '0')}`,
      isChapter: true,
      chapterNumber: i + 1,
      isLong: false,
      targetWords: 0,
    });
  }

  // Ensure every folder template (including all depth-6 folders and all top-level folders) gets early coverage.
  for (let i = chapterCount; i < notes; i++) {
    const offset = i - chapterCount;
    const folder = offset < FOLDER_TEMPLATES.length
      ? FOLDER_TEMPLATES[offset]
      : pick(rng, FOLDER_TEMPLATES);
    const mod = TOPIC_MODIFIERS[(i * 7 + Math.floor(i / TOPIC_NOUNS.length)) % TOPIC_MODIFIERS.length];
    const noun = TOPIC_NOUNS[(i * 13 + offset) % TOPIC_NOUNS.length];
    const num = String(i + 1).padStart(4, '0');
    const stem = `${mod}-${noun}-${num}`;
    const title = `${mod} ${noun} ${num}`;
    plans.push({
      index: i,
      folder,
      fileName: `${stem}.md`,
      relPath: `${folder}/${stem}.md`,
      stem,
      title,
      alias: `${noun} Log ${num}`,
      blockId: `datum-${num}`,
      isChapter: false,
      chapterNumber: null,
      isLong: false,
      targetWords: 0,
    });
  }

  // Exercise duplicate-basename-across-folders and non-ASCII filenames whenever vault size permits
  if (plans.length >= chapterCount + 4) {
    const dupA = plans[chapterCount + 1];
    const dupB = plans[chapterCount + 2];
    if (dupA.folder !== dupB.folder) {
      for (const dp of [dupA, dupB]) {
        dp.stem = 'Shared-Bearing-Log';
        dp.fileName = 'Shared-Bearing-Log.md';
        dp.relPath = `${dp.folder}/Shared-Bearing-Log.md`;
        dp.title = `Shared Bearing Log (${path.posix.basename(dp.folder)})`;
        dp.duplicateStem = true;
      }
    }
    const unicodeNote = plans[chapterCount + 3];
    unicodeNote.stem = 'Éphémérides-Boréales';
    unicodeNote.fileName = 'Éphémérides-Boréales.md';
    unicodeNote.relPath = `${unicodeNote.folder}/Éphémérides-Boréales.md`;
    unicodeNote.title = 'Éphémérides Boréales';
  }

  // Choose deterministic set of long notes distributed across folders (including some chapters & deep notes).
  const actualLongCount = Math.min(longNotes, notes);
  const chosenLong = new Set();
  if (actualLongCount > 0) {
    const step = notes / actualLongCount;
    for (let k = 0; k < actualLongCount; k++) {
      let idx = Math.min(notes - 1, Math.floor(k * step));
      while (chosenLong.has(idx)) idx = (idx + 1) % notes;
      chosenLong.add(idx);
      plans[idx].isLong = true;
    }
  }

  // Allocate word targets so:
  // 1) Every long note strictly exceeds longNoteMinWords (by at least +250 words).
  // 2) Total words across .md notes alone comfortably meets targetWords (with a small safety margin).
  // 3) Normal notes stay below longNoteMinWords whenever feasible.
  const longBaseMin = longNoteMinWords + 250;
  const longBaseMax = Math.max(longBaseMin + 400, Math.round(longNoteMinWords * 1.55));
  const normalCap = Math.max(90, Math.floor(longNoteMinWords * 0.72));
  const normalFloor = Math.min(180, normalCap);

  let longBudget = 0;
  for (const plan of plans) {
    if (plan.isLong) {
      plan.targetWords = randInt(rng, longBaseMin, longBaseMax);
      longBudget += plan.targetWords;
    }
  }

  const normalPlans = plans.filter((p) => !p.isLong);
  const desiredMdTotal = Math.ceil(targetWords * 1.01);
  let remaining = Math.max(0, desiredMdTotal - longBudget);

  if (normalPlans.length > 0) {
    const maxNormalTotal = normalPlans.length * normalCap;
    const normalAllocation = Math.min(remaining, maxNormalTotal);
    const avgNormal = Math.max(normalFloor, Math.ceil(normalAllocation / normalPlans.length));

    let assignedNormal = 0;
    for (let i = 0; i < normalPlans.length; i++) {
      const jitter = 0.65 + rng() * 0.7;
      let w = Math.round(avgNormal * jitter);
      w = Math.max(normalFloor, Math.min(normalCap, w));
      normalPlans[i].targetWords = w;
      assignedNormal += w;
    }

    // Top up normal notes if jitter left us slightly under normalAllocation.
    let deficit = normalAllocation - assignedNormal;
    if (deficit > 0) {
      for (let i = 0; i < normalPlans.length && deficit > 0; i++) {
        const room = normalCap - normalPlans[i].targetWords;
        if (room > 0) {
          const add = Math.min(room, Math.ceil(deficit / (normalPlans.length - i)));
          normalPlans[i].targetWords += add;
          deficit -= add;
        }
      }
    }

    remaining = Math.max(0, desiredMdTotal - longBudget - (normalAllocation - Math.max(0, deficit)));
  }

  if (remaining > 0 && actualLongCount > 0) {
    const longPlans = plans.filter((p) => p.isLong);
    const perLongAdd = Math.ceil(remaining / longPlans.length);
    for (const p of longPlans) {
      p.targetWords += perLongAdd;
    }
  } else if (remaining > 0 && normalPlans.length > 0) {
    const perNormalAdd = Math.ceil(remaining / normalPlans.length);
    for (const p of normalPlans) {
      p.targetWords += perNormalAdd;
    }
  }

  return plans;
}

function buildSampleAttachments(plans) {
  const firstChapter = plans[0]?.relPath || `${MANUSCRIPT_DIR}/01-The-Sounding-Lead.md`;
  const secondNote = plans[Math.min(1, plans.length - 1)]?.relPath || firstChapter;
  const deepNote = plans.find((p) => p.folder.split('/').length >= 6)?.relPath || secondNote;

  const canvasMain = {
    nodes: [
      { id: 'n-chapter', type: 'file', file: firstChapter, x: -240, y: -120, width: 320, height: 180 },
      { id: 'n-deep', type: 'file', file: deepNote, x: 180, y: -120, width: 320, height: 180 },
      { id: 'n-summary', type: 'text', text: 'Meridian calibration board linking chapter drafts and hydrographic soundings.', x: -20, y: 140, width: 340, height: 120 },
    ],
    edges: [
      { id: 'e-1', fromNode: 'n-chapter', toNode: 'n-deep', label: 'survey evidence' },
      { id: 'e-2', fromNode: 'n-deep', toNode: 'n-summary', label: 'datum notes' },
    ],
  };

  const canvasResearch = {
    nodes: [
      { id: 'r-1', type: 'file', file: deepNote, x: 0, y: 0, width: 300, height: 160 },
      { id: 'r-2', type: 'text', text: 'Compare nineteenth-century lead-line soundings against corrected tide tables.', x: 380, y: 20, width: 300, height: 120 },
    ],
    edges: [
      { id: 're-1', fromNode: 'r-1', toNode: 'r-2', label: 'verify' },
    ],
  };

  const csvSoundings = [
    'station,latitude,longitude,fathoms,bottom,year',
    'Skerry-01,56.124,-2.581,14.5,shell-sand,1857',
    'Skerry-02,56.138,-2.540,19.0,blue-clay,1857',
    'Leith-04,55.989,-3.168,8.2,fine-gravel,1858',
    'Bell-Rock-07,56.434,-2.384,23.6,broken-stone,1859',
    'May-Isle-11,56.186,-2.556,16.8,coarse-sand,1861',
  ].join('\n') + '\n';

  const csvChronometer = [
    'instrument,temperature_c,daily_rate_sec,station',
    'Chronometer-14,4.2,+0.18,Leith',
    'Chronometer-14,12.5,+0.04,Leith',
    'Chronometer-14,20.0,-0.11,Observatory',
    'Chronometer-29,5.0,-0.09,North-Skerry',
  ].join('\n') + '\n';

  return [
    {
      relPath: 'Reference/Attachments/meridian-chart.png',
      data: makeMinimalPng(16, 16, [28, 59, 87], [229, 220, 198]),
    },
    {
      relPath: 'Research/Charts/sounding-grid.png',
      data: makeMinimalPng(16, 16, [74, 96, 82], [240, 236, 224]),
    },
    {
      relPath: 'Reference/Attachments/admiralty-excerpt.pdf',
      data: makeMinimalPdf('Admiralty Hydrographic Excerpt', [
        'Synthetic archival plate for vault generator verification.',
        'Station: North Sea Meridian Sector IV.',
        'All soundings reduced to mean low water springs.',
      ]),
    },
    {
      relPath: 'Projects/Reports/meridian-brief.docx',
      data: makeMinimalDocx('The Salt Meridian — Survey Brief', [
        'This synthetic Word document verifies OOXML attachment handling.',
        'Cross-reference the copper-plate sounding sheets before final engraving.',
      ]),
    },
    {
      relPath: 'Research/Charts/soundings-1857.csv',
      data: csvSoundings,
    },
    {
      relPath: 'Projects/Data/chronometer-trials.csv',
      data: csvChronometer,
    },
    {
      relPath: 'Reference/Attachments/compass-rose.svg',
      data: makeMinimalSvg('Synthetic Compass Rose', '#8b3a2b'),
    },
    {
      relPath: 'Research/Charts/fresnel-profile.svg',
      data: makeMinimalSvg('Fresnel Lens Profile', '#2b5d73'),
    },
    {
      relPath: 'Projects/Boards/Salt Meridian Outline.canvas',
      data: JSON.stringify(canvasMain, null, 2) + '\n',
    },
    {
      relPath: 'Research/Cartography/Hydrography Map.canvas',
      data: JSON.stringify(canvasResearch, null, 2) + '\n',
    },
  ];
}

function buildSkippedNoiseFiles() {
  return [
    {
      relPath: '.obsidian/app.json',
      data: JSON.stringify({ strictLineBreaks: false, useMarkdownLinks: false, attachmentFolderPath: 'Reference/Attachments' }, null, 2) + '\n',
    },
    {
      relPath: '.obsidian/workspace.json',
      data: JSON.stringify({ main: { id: 'synthetic-root', type: 'split', children: [] }, active: 'synthetic-leaf' }, null, 2) + '\n',
    },
    {
      relPath: '.git/HEAD',
      data: 'ref: refs/heads/main\n',
    },
    {
      relPath: '.trash/deleted.md',
      data: '# Deleted Note\n\nThis file sits in .trash and should be skipped.\n',
    },
    {
      relPath: '.hidden-sync/state.json',
      data: JSON.stringify({ version: 1, cursor: 'synthetic-0001' }) + '\n',
    },
    {
      relPath: '.DS_Store',
      data: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x42, 0x75, 0x64, 0x31, 0x00, 0x00, 0x00, 0x00]),
    },
    {
      relPath: 'Thumbs.db',
      data: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00]),
    },
    {
      relPath: '~$draft.docx',
      data: Buffer.from('SYNTHETIC_OFFICE_LOCKFILE\n', 'utf8'),
    },
    {
      relPath: 'tool.exe',
      data: Buffer.from('SYNTHETIC_NON_EXECUTABLE_FIXTURE_BINARY\n', 'utf8'),
    },
    {
      relPath: 'helper.ps1',
      data: '# Synthetic fixture PowerShell script\nWrite-Output "synthetic-fixture"\n',
    },
    {
      relPath: 'script.js',
      data: '// Synthetic fixture JavaScript file\nexport const syntheticFixture = true;\n',
    },
    {
      relPath: 'scratch.tmp',
      data: 'synthetic temporary buffer\n',
    },
  ];
}

// --- Render one Markdown note deterministically ---

function renderNote(plan, plans, pools, opts, unresolvedTargetsByIdx) {
  const rng = makeRng(mixSeed(opts.seed, 0x707e5, plan.index));
  const totalNotes = plans.length;
  const peerA = plans[(plan.index + 1) % totalNotes];
  const peerB = plans[(plan.index + Math.max(2, Math.floor(totalNotes / 3))) % totalNotes];
  const peerC = plans[(plan.index + Math.max(3, Math.floor(totalNotes / 5))) % totalNotes];

  const created = formatDate(mixSeed(opts.seed, plan.index, 1));
  const updated = formatDate(mixSeed(opts.seed, plan.index, 2));
  const tag1 = TAG_POOL[plan.index % TAG_POOL.length];
  const tag2 = TAG_POOL[(plan.index * 5 + 3) % TAG_POOL.length];
  const inlineTag = TAG_POOL[(plan.index * 7 + 1) % TAG_POOL.length];

  const parts = [];
  let words = 0;

  const pushBlock = (block, precomputedWords) => {
    parts.push(block);
    words += precomputedWords !== undefined ? precomputedWords : countWords(block);
  };

  // 1. YAML Front Matter
  const fmLines = [
    '---',
    `title: "${plan.title}"`,
    `aliases: ["${plan.alias}", "${plan.title} Ref"]`,
    'tags:',
    `  - ${tag1}`,
    `  - ${tag2}`,
    `created: ${created}`,
    `updated: ${updated}`,
    `catalog_id: "SM-${String(plan.index + 1).padStart(4, '0')}"`,
    `status: ${plan.isChapter ? 'manuscript' : (plan.isLong ? 'dossier' : 'active')}`,
    `sector: "Meridian-${1 + (plan.index % 8)}"`,
  ];
  if (plan.isChapter) {
    fmLines.push('book: "The Salt Meridian"');
    fmLines.push(`chapter: ${plan.chapterNumber}`);
  }
  fmLines.push('---');
  pushBlock(fmLines.join('\n'));

  // 2. Title & Opening with Wiki-links, local Markdown link, nested tag, highlight, footnote ref, block ID
  const peerATarget = peerA.duplicateStem ? `${peerA.folder}/${peerA.stem}` : peerA.stem;
  const peerBQualified = `${peerB.folder}/${peerB.stem}`;
  const relMdLink = relativePosixPath(plan.folder, peerC.relPath)
    .split('/')
    .map((seg) => (seg === '.' || seg === '..' ? seg : encodeURIComponent(seg)))
    .join('/');
  const relCsvLink = relativePosixPath(plan.folder, 'Research/Charts/soundings-1857.csv');
  const brokenTarget = unresolvedTargetsByIdx.get(plan.index) || null;

  const introLines = [
    `# ${plan.title}`,
    '',
    `## Field Observations`,
    '',
    `Cross-reference [[${peerATarget}]], [[${peerBQualified}|${peerB.title}]], [[${peerATarget}#Field Observations]], and [[${peerATarget}#^${peerA.blockId}]]. ` +
    `A local link points to [${peerC.title}](${relMdLink}) and the [1857 Soundings Table](${relCsvLink}). ` +
    `This entry tracks ==calibrated meridian bearings== under #${inlineTag} with source citation[^1].` +
    (brokenTarget ? ` Pending archival trace for [[${brokenTarget}]].` : '') +
    ` ^${plan.blockId}`,
  ];
  pushBlock(introLines.join('\n'));

  // 3. Embeds (attachments and note sections)
  if (plan.index % 3 === 0) {
    const embedImg = plan.index % 6 === 0 ? 'meridian-chart.png' : 'compass-rose.svg';
    pushBlock(`![[${embedImg}]]\n\n![[${peerA.stem}#Field Observations]]`);
  }

  // 4. Callout, Tasks, and GFM Table (with escaped pipe wiki-link)
  if (plan.index % 2 === 0 || plan.index < 6) {
    const calloutKind = plan.index % 4 === 0 ? 'note' : (plan.index % 4 === 2 ? 'warning' : 'tip');
    pushBlock([
      `> [!${calloutKind}] Datum Check`,
      `> Compare [[${peerA.stem}]] against the reduced tide column before copying figures into the atlas.`,
    ].join('\n'));

    pushBlock([
      '## Survey Ledger',
      '',
      '| Station | Linked Record | Depth (fathoms) |',
      '| --- | --- | ---: |',
      `| North-${(plan.index % 9) + 1} | [[${peerBQualified}\\|${peerB.alias}]] | ${(10 + (plan.index % 17) * 0.5).toFixed(1)} |`,
      `| Outer-${(plan.index % 7) + 1} | [[${peerA.stem}\\|${peerA.alias}]] | ${(14 + (plan.index % 13) * 0.5).toFixed(1)} |`,
    ].join('\n'));

    pushBlock([
      `- [ ] Verify lead-line soundings against [[${peerA.stem}]]`,
      `- [x] Record barometric correction for [[${peerBQualified}|${peerB.title}]]`,
    ].join('\n'));
  }

  // 5. Fenced code blocks (including dataview, templater, and [[CodeFake]] inside code)
  if (plan.index === 0 || plan.index % 17 === 0) {
    pushBlock([
      '```dataview',
      'TABLE status, sector, updated',
      `FROM #${tag1}`,
      'WHERE contains(file.outlinks, [[CodeFake]])',
      'SORT updated DESC',
      '```',
    ].join('\n'));
  } else if (plan.index === 1 || plan.index % 19 === 0) {
    pushBlock([
      '```templater',
      '<%* const ref = "[[CodeFake]]"; tR += tp.file.title + " :: " + ref; %>',
      '```',
    ].join('\n'));
  } else if (plan.index === 2 || plan.index % 13 === 0) {
    pushBlock([
      '```js',
      '// Non-link token inside fenced code must be ignored by link parsers.',
      'const sample = "[[CodeFake]]";',
      'export function reduceSounding(fathoms, tide) { return fathoms - tide; }',
      '```',
    ].join('\n'));
  }

  // 6. Fast body fill from pre-generated pools to hit plan.targetWords accurately
  const footer = `[^1]: Hydrographic Survey Ledger, entry SM-${String(plan.index + 1).padStart(4, '0')} (${created}).`;
  const footerWords = countWords(footer);
  const target = plan.targetWords;

  while (words + footerWords < target) {
    const gap = target - (words + footerWords);
    let chunk;
    if (gap >= 2600) {
      chunk = pools.largeChunks[(plan.index + parts.length * 3 + Math.floor(rng() * pools.largeChunks.length)) % pools.largeChunks.length];
    } else if (gap >= 650) {
      chunk = pools.mediumChunks[(plan.index + parts.length * 5 + Math.floor(rng() * pools.mediumChunks.length)) % pools.mediumChunks.length];
    } else {
      chunk = pools.paragraphs[(plan.index + parts.length * 7 + Math.floor(rng() * pools.paragraphs.length)) % pools.paragraphs.length];
    }
    pushBlock(chunk.text, chunk.words);
  }

  pushBlock(footer, footerWords);

  return {
    content: parts.join('\n\n') + '\n',
    words,
  };
}

function renderTxtFile(index, seed, pools) {
  const rng = makeRng(mixSeed(seed, 0x777111, index));
  const folder = TXT_FOLDERS[index % TXT_FOLDERS.length];
  const fileName = `field-log-${String(index + 1).padStart(4, '0')}.txt`;
  const relPath = `${folder}/${fileName}`;
  const date = formatDate(mixSeed(seed, index, 99));
  const header = `FIELD LOG ${String(index + 1).padStart(4, '0')} — DATE ${date} — STATION SECTOR ${(index % 12) + 1}`;
  const paraCount = randInt(rng, 2, 5);
  const parts = [header];
  let words = countWords(header);
  for (let p = 0; p < paraCount; p++) {
    const para = pools.paragraphs[(index * 11 + p * 7 + randInt(rng, 0, 15)) % pools.paragraphs.length];
    parts.push(para.text);
    words += para.words;
  }
  return {
    relPath,
    folder,
    content: parts.join('\n\n') + '\n',
    words,
  };
}

async function runWithConcurrency(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

function folderDepth(relFilePath) {
  const parts = relFilePath.split('/');
  return Math.max(0, parts.length - 1);
}

/**
 * Generate a fast, deterministic synthetic Obsidian vault on disk.
 * @param {string} outDir
 * @param {object} [options]
 */
export async function generateSyntheticVault(outDir, options = {}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('generateSyntheticVault requires a non-empty outDir path');
  }

  const startedAt = performance.now();
  const resolvedOut = path.resolve(outDir);

  const opts = {
    notes: options.notes !== undefined ? Number(options.notes) : DEFAULTS.notes,
    longNotes: options.longNotes !== undefined ? Number(options.longNotes) : DEFAULTS.longNotes,
    longNoteMinWords: options.longNoteMinWords !== undefined ? Number(options.longNoteMinWords) : DEFAULTS.longNoteMinWords,
    txtFiles: options.txtFiles !== undefined
      ? Number(options.txtFiles)
      : (options.txt !== undefined ? Number(options.txt) : DEFAULTS.txtFiles),
    targetWords: options.targetWords !== undefined ? Number(options.targetWords) : DEFAULTS.targetWords,
    seed: options.seed !== undefined ? Number(options.seed) : DEFAULTS.seed,
  };

  for (const [k, v] of Object.entries(opts)) {
    if (!Number.isFinite(v) || v < 0) {
      throw new Error(`Invalid option "${k}": expected a non-negative finite number`);
    }
  }
  opts.notes = Math.floor(opts.notes);
  opts.longNotes = Math.floor(opts.longNotes);
  opts.longNoteMinWords = Math.floor(opts.longNoteMinWords);
  opts.txtFiles = Math.floor(opts.txtFiles);
  opts.targetWords = Math.floor(opts.targetWords);
  opts.seed = Math.floor(opts.seed);
  const force = Boolean(options.force);

  try {
    const existing = await fsp.readdir(resolvedOut);
    if (existing.length > 0 && !force) {
      throw new Error(`Output directory "${resolvedOut}" is not empty. Pass --force (or { force: true }) to overwrite.`);
    }
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  const pools = buildProsePools(opts.seed);
  const plans = buildNotePlans(opts);
  const attachments = buildSampleAttachments(plans);
  const noiseFiles = buildSkippedNoiseFiles();

  // Controlled set of intentionally broken [[Unresolved Target]] links rotating across all 5 targets
  const brokenCount = Math.min(plans.length, Math.min(18, Math.max(5, Math.round(plans.length * 0.008))));
  const unresolvedTargetsByIdx = new Map();
  for (let b = 0; b < brokenCount; b++) {
    let idx = b === 0 ? 0 : Math.min(plans.length - 1, Math.floor((b * plans.length) / brokenCount));
    while (unresolvedTargetsByIdx.has(idx) && idx + 1 < plans.length) idx++;
    unresolvedTargetsByIdx.set(idx, UNRESOLVED_TARGETS[b % UNRESOLVED_TARGETS.length]);
  }

  // Create all needed directories once upfront
  const dirSet = new Set([resolvedOut]);
  const addParentDir = (relPath) => {
    const dir = path.posix.dirname(relPath);
    if (dir && dir !== '.') {
      dirSet.add(path.join(resolvedOut, ...dir.split('/')));
    }
  };
  for (const p of plans) addParentDir(p.relPath);
  for (const a of attachments) addParentDir(a.relPath);
  for (const n of noiseFiles) addParentDir(n.relPath);
  for (let i = 0; i < Math.min(opts.txtFiles, TXT_FOLDERS.length); i++) {
    dirSet.add(path.join(resolvedOut, ...TXT_FOLDERS[i].split('/')));
  }

  await Promise.all([...dirSet].map((d) => fsp.mkdir(d, { recursive: true })));

  // Track metrics
  let totalWords = 0;
  let longNotesOver10k = 0;
  let maxDepth = 0;

  // Write attachments & skippable noise in parallel
  const staticWrites = [
    ...attachments.map((a) => ({ relPath: a.relPath, data: a.data, countDepth: true })),
    ...noiseFiles.map((n) => ({ relPath: n.relPath, data: n.data, countDepth: false })),
  ];
  await runWithConcurrency(staticWrites, 32, async (item) => {
    if (item.countDepth) {
      const d = folderDepth(item.relPath);
      if (d > maxDepth) maxDepth = d;
    }
    const dest = path.join(resolvedOut, ...item.relPath.split('/'));
    await fsp.writeFile(dest, item.data);
  });

  // Stream-generate and write all Markdown notes with bounded concurrency
  await runWithConcurrency(plans, 48, async (plan) => {
    const { content, words } = renderNote(plan, plans, pools, opts, unresolvedTargetsByIdx);
    totalWords += words;
    if (words > 10000) longNotesOver10k++;
    const d = folderDepth(plan.relPath);
    if (d > maxDepth) maxDepth = d;
    const dest = path.join(resolvedOut, ...plan.relPath.split('/'));
    await fsp.writeFile(dest, content, 'utf8');
  });

  // Stream-generate and write all plain .txt files with bounded concurrency
  const txtIndices = Array.from({ length: opts.txtFiles }, (_, i) => i);
  await runWithConcurrency(txtIndices, 48, async (idx) => {
    const txt = renderTxtFile(idx, opts.seed, pools);
    totalWords += txt.words;
    const d = folderDepth(txt.relPath);
    if (d > maxDepth) maxDepth = d;
    const dest = path.join(resolvedOut, ...txt.relPath.split('/'));
    await fsp.writeFile(dest, txt.content, 'utf8');
  });

  const ms = Math.round(performance.now() - startedAt);
  return {
    outDir: resolvedOut,
    notes: plans.length,
    longNotesOver10k,
    txtFiles: opts.txtFiles,
    attachments: attachments.length,
    skippedNoise: noiseFiles.length,
    totalWords,
    maxDepth,
    ms,
  };
}

// --- CLI interface ---

export function parseCliArgs(argv) {
  const parsed = { out: null, options: {}, help: false };
  const flagMap = {
    '--out': 'out',
    '--notes': 'notes',
    '--long-notes': 'longNotes',
    '--long-note-min-words': 'longNoteMinWords',
    '--txt': 'txtFiles',
    '--txt-files': 'txtFiles',
    '--target-words': 'targetWords',
    '--seed': 'seed',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
      continue;
    }
    if (arg === '--force') {
      parsed.options.force = true;
      continue;
    }
    let flag = arg;
    let value;
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flag = arg.slice(0, eq);
      value = arg.slice(eq + 1);
    }
    const key = flagMap[flag];
    if (!key) {
      throw new Error(`Unknown argument: ${arg}`);
    }
    if (value === undefined) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
      value = argv[++i];
    }
    if (key === 'out') {
      parsed.out = value;
    } else {
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0) {
        throw new Error(`Invalid numeric value for ${flag}: ${value}`);
      }
      parsed.options[key] = num;
    }
  }
  return parsed;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const { out, options, help } = parseCliArgs(process.argv.slice(2));
    if (help || !out) {
      const usage = 'Usage: node scripts/generate-vault.mjs --out <dir> [--notes 1750] [--long-notes 135] [--txt 620] [--target-words 8200000] [--seed 42] [--force]';
      if (help) {
        console.log(usage);
        process.exit(0);
      } else {
        console.error(usage);
        process.exit(1);
      }
    }
    const summary = await generateSyntheticVault(out, options);
    console.log(JSON.stringify(summary, null, 2));
  } catch (err) {
    console.error(err?.message || String(err));
    process.exit(1);
  }
}
