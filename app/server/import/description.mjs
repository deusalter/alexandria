// Extract and clean book descriptions from EPUB (dc:description) and PDF (XMP dc:description / Subject),
// and backfill existing books once in the background from their kept original without changing any other word.
import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { withWorkLock } from './common.mjs';

const MAX_DESCRIPTION_CHARS = 12000;
const MAX_OPF_BYTES = 2 * 1024 * 1024;
const NOISE_RE = /^(?:none|n\/a|unknown|unspecified|untitled|no description|https?:\/\/\S+|urn:\S+|isbn[-:\s]*[0-9x-]+|(?:created|generated|converted|produced)\s+(?:by|with)\s+.+)$/i;

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  bull: '\u2022',
  middot: '\u00b7',
};

function decodeHtmlEntities(str) {
  return String(str || '').replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g, (m, dec, hex, name) => {
    if (dec !== undefined) {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    if (hex !== undefined) {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    const low = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, low) ? NAMED_ENTITIES[low] : m;
  });
}

/** Clean markup from a book description into plain paragraphs separated by blank lines. */
export function cleanDescription(raw) {
  if (raw == null) return '';
  const joined = Array.isArray(raw)
    ? raw.map((x) => (x == null ? '' : String(x))).filter((s) => s.trim()).join('\n\n')
    : String(raw);
  if (!joined.trim()) return '';

  let s = joined.replace(/\r\n?/g, '\n');
  // Decode once first so escaped HTML inside XML (<dc:description>&lt;p&gt;...</dc:description>) is parsed as markup.
  s = decodeHtmlEntities(s);
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>\s*<br\s*\/?>/gi, '\n\n');
  s = s.replace(/<\/(?:p|div|blockquote|li|section|article|h[1-6]|tr)\s*>/gi, '\n\n');
  s = s.replace(/<(?:p|div|blockquote|li|h[1-6]|hr)\b[^>]*>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeHtmlEntities(s);
  s = s.replace(/\u00a0/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

  const paras = [];
  for (const part of s.split(/\n\s*\n+/)) {
    const clean = part.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
    if (clean) paras.push(clean);
  }
  const out = paras.join('\n\n').trim();
  if (!out || !/\p{L}/u.test(out)) return '';
  if (NOISE_RE.test(out)) return '';
  if (out.length > MAX_DESCRIPTION_CHARS) {
    return out.slice(0, MAX_DESCRIPTION_CHARS).trimEnd();
  }
  return out;
}

/** Distinguish a prose PDF Subject from a bare keyword list like "history, ships, maps". */
export function isProsePdfSubject(raw) {
  const s = cleanDescription(raw);
  if (!s) return false;
  if (s.length < 30 && !/[.!?。！？]/.test(s)) return false;
  const parts = s.split(/[;,]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3 && !/[.!?。！？]/.test(s)) {
    const avg = parts.reduce((n, p) => n + p.length, 0) / parts.length;
    if (avg < 24) return false;
  }
  return true;
}

/** Extract description from PDF metadata (`info` + XMP `getXmp`). */
export function extractPdfDescription(info, getXmp) {
  const xmpDesc = typeof getXmp === 'function' ? getXmp('dc:description', 'pdf:description') : null;
  if (xmpDesc) {
    const cleaned = cleanDescription(xmpDesc);
    if (cleaned) return cleaned;
  }
  if (info && info.Subject) {
    if (isProsePdfSubject(info.Subject)) {
      return cleanDescription(info.Subject);
    }
  }
  return '';
}

/** Extract dc:description values directly from raw OPF XML so inline XHTML paragraphs survive cleaning. */
export function extractOpfDescriptionFromXml(opfXml) {
  if (!opfXml || typeof opfXml !== 'string') return '';
  const stripped = opfXml.replace(/<!--[\s\S]*?-->/g, '');
  const metaMatch = /<(?:[a-z0-9_-]+:)?metadata\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?metadata>/i.exec(stripped);
  const scope = metaMatch ? metaMatch[1] : stripped;
  const hits = [];
  const re = /<(?:dc:)?description\b[^>]*>([\s\S]*?)<\/(?:dc:)?description>/gi;
  let m;
  while ((m = re.exec(scope)) !== null) {
    const raw = m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1');
    const cleaned = cleanDescription(raw);
    if (cleaned) hits.push(cleaned);
  }
  return hits.join('\n\n');
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  allowBooleanAttributes: true,
});

function safeZipEntry(zip, entryPath) {
  const norm = path.posix.normalize(String(entryPath || '').replace(/\\/g, '/').replace(/^\/+/, ''));
  if (!norm || norm === '.' || norm.startsWith('..') || norm.includes('/../') || norm.includes('\0')) return null;
  const direct = zip.getEntry(norm);
  if (direct) return direct;
  const lower = norm.toLowerCase();
  for (const e of zip.getEntries()) {
    const p = path.posix.normalize(String(e.entryName || '').replace(/\\/g, '/').replace(/^\/+/, ''));
    if (p.toLowerCase() === lower) return e;
  }
  return null;
}

/** Read only container.xml and the OPF metadata from an EPUB buffer to extract dc:description. */
export function extractDescriptionFromEpubBuffer(buf) {
  if (!buf || !buf.length) return '';
  let zip;
  try {
    zip = new AdmZip(buf);
  } catch {
    return '';
  }
  const containerEntry = safeZipEntry(zip, 'META-INF/container.xml');
  if (!containerEntry || containerEntry.header.size > MAX_OPF_BYTES) return '';
  const containerXml = containerEntry.getData().toString('utf8');
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(containerXml)) return '';
  let parsed;
  try {
    parsed = xmlParser.parse(containerXml);
  } catch {
    return '';
  }
  const rawRoots = parsed?.container?.rootfiles?.rootfile;
  const roots = Array.isArray(rawRoots) ? rawRoots : rawRoots ? [rawRoots] : [];
  const opfRoot = roots.find((r) => r?.['@_media-type'] === 'application/oebps-package+xml') || roots[0];
  const opfPath = opfRoot?.['@_full-path'];
  if (!opfPath) return '';
  const opfEntry = safeZipEntry(zip, opfPath);
  if (!opfEntry || opfEntry.header.size > MAX_OPF_BYTES) return '';
  const opfXml = opfEntry.getData().toString('utf8');
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(opfXml)) return '';
  return extractOpfDescriptionFromXml(opfXml);
}

let pdfjsModPromise = null;
async function loadPdfjs() {
  if (!pdfjsModPromise) pdfjsModPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsModPromise;
}

/** Read only the document metadata dictionary / XMP from a PDF buffer to extract its description. */
export async function extractDescriptionFromPdfBuffer(buf) {
  if (!buf || !buf.length) return '';
  let loadingTask = null;
  try {
    const pdfjsLib = await loadPdfjs();
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: pdfjsLib.VerbosityLevel?.ERRORS ?? 0,
    });
    const doc = await loadingTask.promise;
    const metaObj = await doc.getMetadata().catch(() => null);
    const info = metaObj?.info || {};
    const xmp = metaObj?.metadata || null;
    const xmpAll = xmp && typeof xmp.getAll === 'function' ? xmp.getAll() : {};
    const getXmp = (...keys) => {
      for (const k of keys) {
        const val = xmp && typeof xmp.get === 'function' ? xmp.get(k) : xmpAll[k];
        if (val !== undefined && val !== null && val !== '') return val;
        const alt = xmpAll[k];
        if (alt !== undefined && alt !== null && alt !== '') return alt;
      }
      return null;
    };
    return extractPdfDescription(info, getXmp);
  } catch {
    return '';
  } finally {
    if (loadingTask) await loadingTask.destroy().catch(() => {});
  }
}

async function statOrNull(p) {
  try {
    return await fs.stat(p);
  } catch {
    return null;
  }
}

/**
 * Backfill `description` for a single existing book from its kept original (`source.epub` or `source.pdf`).
 * Never modifies chapters or any other metadata field; writes atomically under `withWorkLock`.
 */
export async function backfillBookDescription(archiveDir, workId) {
  const base = path.resolve(archiveDir);
  const bookDir = safeResolve(base, 'books', workId);
  const metaPath = safeResolve(bookDir, 'meta.json');
  const existing = await readJsonIfExists(metaPath, null).catch(() => null);
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return { changed: false };
  if (existing.guide || existing.descriptionChecked) return { changed: false };
  if (typeof existing.description === 'string' && existing.description.trim()) return { changed: false };

  const epubPath = safeResolve(bookDir, 'source.epub');
  const pdfPath = safeResolve(bookDir, 'source.pdf');
  let kind = null;
  let sourcePath = null;
  if (await statOrNull(epubPath)) { kind = 'epub'; sourcePath = epubPath; }
  else if (await statOrNull(pdfPath)) { kind = 'pdf'; sourcePath = pdfPath; }
  if (!kind || !sourcePath) return { changed: false };

  let buf;
  try {
    buf = await fs.readFile(sourcePath);
  } catch {
    return { changed: false };
  }

  const description = kind === 'epub'
    ? extractDescriptionFromEpubBuffer(buf)
    : await extractDescriptionFromPdfBuffer(buf);

  let addedDescription = false;
  await withWorkLock(path.resolve(bookDir), async () => {
    const latest = await readJsonIfExists(metaPath, null).catch(() => null);
    if (!latest || typeof latest !== 'object' || Array.isArray(latest)) return;
    if (latest.descriptionChecked) return;
    if (typeof latest.description === 'string' && latest.description.trim()) return;
    const next = { ...latest, descriptionChecked: true };
    if (description) {
      next.description = description;
      addedDescription = true;
    }
    await atomicWriteJson(metaPath, next);
  });

  if (addedDescription) {
    await notifyArchiveChanged(base, [`books/${workId}/meta.json`]).catch(() => {});
  }
  return { changed: addedDescription, description };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Background scheduler that walks existing books once after startup and backfills missing descriptions
 * from their kept original EPUB/PDF without altering any other word of the book.
 */
export function startDescriptionBackfillScheduler(archiveDir, {
  isBusy = () => false,
  initialDelayMs = Number.isFinite(Number(process.env.ALEXANDRIA_DESC_DELAY_MS)) ? Number(process.env.ALEXANDRIA_DESC_DELAY_MS) : 900,
  betweenBooksMs = Number.isFinite(Number(process.env.ALEXANDRIA_DESC_STEP_MS)) ? Number(process.env.ALEXANDRIA_DESC_STEP_MS) : 80,
} = {}) {
  const base = path.resolve(archiveDir);
  let stopped = false;
  let timer = null;

  const schedule = (ms, fn) => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; if (!stopped) void fn(); }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  };

  const run = async () => {
    if (stopped) return;
    if (isBusy()) { schedule(500, run); return; }
    const entries = await fs.readdir(safeResolve(base, 'books'), { withFileTypes: true }).catch(() => []);
    const ids = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
    for (let i = 0; i < ids.length; i++) {
      if (stopped) break;
      if (isBusy()) {
        schedule(500, run);
        break;
      }
      try {
        await backfillBookDescription(base, ids[i]);
      } catch {
        // Non-fatal; leave the book untouched.
      }
      if (!stopped && betweenBooksMs > 0) await sleep(betweenBooksMs);
    }
  };

  schedule(Math.max(0, initialDelayMs), run);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = null;
    },
  };
}
