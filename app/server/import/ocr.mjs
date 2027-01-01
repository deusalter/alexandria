import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  httpError,
  collapseProseWhitespace,
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  wordCount,
} from './common.mjs';
import { readJsonIfExists, stillHolds, untilKept } from '../fs-atomic.mjs';
import { enqueueWrite, archiveQueueKey } from '../writes.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { registerShutdownHook } from '../runtime-hooks.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WIN_HELPER_PATH = path.join(__dirname, 'ocr-win.ps1');
const MAC_HELPER_PATH = path.join(__dirname, 'ocr-macos.js');

const OCR_STATE_REL = 'ocr-state.json';
const PAGE_TIMEOUT_MS = 60_000;
const CAPABILITIES_TIMEOUT_MS = 15_000;

class BookDeletedError extends Error {
  constructor() {
    super('Book was removed during optical recognition.');
    this.name = 'BookDeletedError';
  }
}

const materializedHelpers = new Map();

/**
 * Resolve an external OS helper script path so PowerShell and osascript can execute it
 * both in development and inside a packaged Electron app (`app.asar` / `app.asar.unpacked`).
 */
export async function resolveOcrHelperPath(sourcePath) {
  const isAsar = /(?:^|[\\/])app\.asar(?:[\\/]|$)/i.test(sourcePath);
  if (!isAsar) {
    return sourcePath;
  }
  const unpacked = sourcePath.replace(/app\.asar(?=[\\/])/i, 'app.asar.unpacked');
  try {
    const st = await fs.stat(unpacked);
    if (st.isFile()) return unpacked;
  } catch {
    // Fall back to materializing a real file on disk from Electron's patched fs
  }
  if (materializedHelpers.has(sourcePath)) {
    const cached = materializedHelpers.get(sourcePath);
    try {
      const st = await fs.stat(cached);
      if (st.isFile()) return cached;
    } catch {
      materializedHelpers.delete(sourcePath);
    }
  }
  const content = await fs.readFile(sourcePath);
  const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 12);
  const dir = path.join(os.tmpdir(), 'alexandria-ocr-helpers');
  await ensureDir(dir);
  const target = path.join(dir, `${hash}-${path.basename(sourcePath)}`);
  try {
    await fs.stat(target);
  } catch {
    await atomicWriteFile(target, content);
  }
  materializedHelpers.set(sourcePath, target);
  return target;
}

async function dirExists(p) {
  try {
    const st = await fs.stat(p);
    return st.isDirectory();
  } catch {
    return false;
  }
}

async function fileExists(p) {
  try {
    const st = await fs.stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

async function writeStateIfBookExists(bookDir, statePath, stateObj) {
  if (!(await dirExists(bookDir))) return false;
  try {
    await fs.stat(safeResolve(bookDir, 'meta.json'));
  } catch {
    return false;
  }
  await atomicWriteJson(statePath, stateObj);
  return true;
}

// Track every spawned OS OCR helper so nothing is ever left behind on stop or app exit.
const liveChildren = new Set();

function trackChild(child) {
  liveChildren.add(child);
  const untrack = () => liveChildren.delete(child);
  child.once('exit', untrack);
  child.once('close', untrack);
  child.once('error', untrack);
  return child;
}

function killChildHard(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    child.kill();
  } catch {
    // ignore
  }
  const t = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }, 1500);
  if (typeof t.unref === 'function') t.unref();
}

export function shutdownAllOcrWorkers() {
  for (const job of activeJobs.values()) {
    job.stop();
  }
  activeJobs.clear();
  for (const child of [...liveChildren]) {
    killChildHard(child);
  }
  liveChildren.clear();
}
registerShutdownHook('ocr', shutdownAllOcrWorkers);

process.once('exit', () => {
  for (const child of [...liveChildren]) {
    try { child.kill(); } catch {}
  }
});

// ---------- Language Matching (Never Silently Fall Back to English!) ----------

const LANGUAGE_DISPLAY_NAMES = {
  en: 'English',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  nl: 'Dutch',
  ru: 'Russian',
  pl: 'Polish',
  tr: 'Turkish',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  ar: 'Arabic',
  he: 'Hebrew',
  el: 'Greek',
  sv: 'Swedish',
  da: 'Danish',
  no: 'Norwegian',
  fi: 'Finnish',
  cs: 'Czech',
  uk: 'Ukrainian',
  la: 'Latin',
};

const NAME_TO_BCP47 = {
  english: 'en',
  french: 'fr',
  français: 'fr',
  francais: 'fr',
  german: 'de',
  deutsch: 'de',
  spanish: 'es',
  español: 'es',
  espanol: 'es',
  italian: 'it',
  italiano: 'it',
  portuguese: 'pt',
  português: 'pt',
  dutch: 'nl',
  nederlands: 'nl',
  russian: 'ru',
  polish: 'pl',
  turkish: 'tr',
  japanese: 'ja',
  chinese: 'zh',
  korean: 'ko',
  arabic: 'ar',
  hebrew: 'he',
  greek: 'el',
  swedish: 'sv',
  danish: 'da',
  norwegian: 'no',
  finnish: 'fi',
  czech: 'cs',
  ukrainian: 'uk',
  latin: 'la',
};

// Tesseract 3-letter ISO 639-2/T codes -> BCP-47 primary tag
const TESS_TO_BCP47 = {
  eng: 'en',
  fra: 'fr',
  fre: 'fr',
  deu: 'de',
  ger: 'de',
  spa: 'es',
  ita: 'it',
  por: 'pt',
  nld: 'nl',
  dut: 'nl',
  rus: 'ru',
  pol: 'pl',
  tur: 'tr',
  jpn: 'ja',
  chi_sim: 'zh-Hans',
  chi_tra: 'zh-Hant',
  kor: 'ko',
  ara: 'ar',
  heb: 'he',
  ell: 'el',
  swe: 'sv',
  dan: 'da',
  nor: 'no',
  fin: 'fi',
  ces: 'cs',
  ukr: 'uk',
  lat: 'la',
};

export function normalizeBookLanguageTag(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'en';
  const lower = s.toLowerCase();
  if (NAME_TO_BCP47[lower]) return NAME_TO_BCP47[lower];
  // Handle BCP-47 like "fr-FR", "en_US", "zh-Hans"
  const clean = s.replace(/_/g, '-');
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(clean)) {
    return clean;
  }
  return lower.slice(0, 12);
}

function primarySubtag(tag) {
  return String(tag || '').toLowerCase().split(/[-_]/)[0];
}

function humanLanguageName(tag) {
  const prim = primarySubtag(tag);
  return LANGUAGE_DISPLAY_NAMES[prim] || String(tag || 'that language');
}

export function matchInstalledLanguage(requestedRaw, installedLanguages, platform = process.platform) {
  const requested = normalizeBookLanguageTag(requestedRaw);
  const reqLower = requested.toLowerCase();
  const reqPrimary = primarySubtag(requested);
  const list = Array.isArray(installedLanguages) ? installedLanguages : [];

  // 1. Exact tag match (e.g. "zh-Hans" or "fr-FR")
  for (const item of list) {
    if (String(item.tag || '').toLowerCase() === reqLower) {
      return { ok: true, tag: item.tag, name: item.name || humanLanguageName(item.tag), tesseractCode: item.tesseractCode };
    }
  }
  // 2. Primary language match (e.g. "fr" -> "fr-FR" or "en" -> "en-US")
  for (const item of list) {
    if (primarySubtag(item.tag) === reqPrimary) {
      return { ok: true, tag: item.tag, name: item.name || humanLanguageName(item.tag), tesseractCode: item.tesseractCode };
    }
  }

  // Strictly refuse: NEVER fall back to English for another language!
  const label = humanLanguageName(requested);
  const where =
    platform === 'win32'
      ? 'Install it in Windows Language Settings to recognise this book.'
      : platform === 'darwin'
        ? 'That language is not supported by Apple Vision on this Mac.'
        : 'Install the matching Tesseract language pack to recognise this book.';
  return {
    ok: false,
    missingLanguage: requested,
    error: `Optical recognition for ${label} (${requested}) is not installed on this computer. ${where}`,
  };
}

// ---------- Low-Level OS Engine Adapters (Arg-Array Spawn ONLY, Zero Shell) ----------

function isExecutionPolicyError(stderr) {
  const s = String(stderr || '');
  return /execution\s*policy|running scripts is disabled|cannot be loaded|UnauthorizedAccess|PSSecurityException/i.test(s);
}

function runArgProcess(exe, args, { timeoutMs = CAPABILITIES_TIMEOUT_MS, lowPriority = false } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = trackChild(
        spawn(exe, args, {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      );
    } catch (err) {
      reject(err);
      return;
    }

    if (lowPriority && child.pid) {
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // ignore priority errors
      }
    }

    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killChildHard(child);
      reject(httpError(504, 'Optical recognition helper took too long to respond.'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.on('data', (c) => stdoutChunks.push(c));
    child.stderr.on('data', (c) => stderrChunks.push(c));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}

let cachedCapabilities = null;

export async function getOcrCapabilities({ forceRefresh = false, _provider = null } = {}) {
  if (_provider && typeof _provider.getCapabilities === 'function') {
    return _provider.getCapabilities();
  }
  if (!forceRefresh && cachedCapabilities) return cachedCapabilities;

  const platform = process.platform;
  let result;

  if (platform === 'win32') {
    try {
      const winHelper = await resolveOcrHelperPath(WIN_HELPER_PATH);
      const proc = await runArgProcess('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        winHelper,
        '-Capabilities',
      ]);
      if (proc.code !== 0) {
        const msg = isExecutionPolicyError(proc.stderr)
          ? 'Windows policy prevents running the local optical recognition helper on this computer.'
          : 'Windows optical recognition is not available on this computer.';
        result = { available: false, engine: 'windows-ocr', platform, languages: [], unavailableReason: msg };
      } else {
        const line = proc.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
        const parsed = JSON.parse(line);
        const langs = Array.isArray(parsed.languages) ? parsed.languages : [];
        result = {
          available: Boolean(parsed.ok && langs.length > 0),
          engine: 'windows-ocr',
          platform,
          languages: langs,
          unavailableReason: langs.length === 0 ? 'No Windows OCR language packs are installed.' : null,
        };
      }
    } catch (err) {
      const msg = isExecutionPolicyError(err?.message)
        ? 'Windows policy prevents running the local optical recognition helper on this computer.'
        : 'Windows optical recognition is not available on this computer.';
      result = { available: false, engine: 'windows-ocr', platform, languages: [], unavailableReason: msg };
    }
  } else if (platform === 'darwin') {
    try {
      const macHelper = await resolveOcrHelperPath(MAC_HELPER_PATH);
      const proc = await runArgProcess('osascript', [
        '-l',
        'JavaScript',
        macHelper,
        'capabilities',
      ]);
      if (proc.code !== 0) {
        result = {
          available: false,
          engine: 'apple-vision',
          platform,
          languages: [],
          unavailableReason: 'Apple Vision text recognition is not available on this Mac.',
        };
      } else {
        const line = proc.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
        const parsed = JSON.parse(line);
        const langs = Array.isArray(parsed.languages) ? parsed.languages : [];
        result = {
          available: Boolean(parsed.ok && langs.length > 0),
          engine: 'apple-vision',
          platform,
          languages: langs,
          unavailableReason: langs.length === 0 ? 'No Apple Vision recognition languages were reported.' : null,
        };
      }
    } catch {
      result = {
        available: false,
        engine: 'apple-vision',
        platform,
        languages: [],
        unavailableReason: 'Apple Vision text recognition is not available on this Mac.',
      };
    }
  } else {
    // Linux: optional local tesseract CLI (zero new npm packages)
    try {
      const proc = await runArgProcess('tesseract', ['--list-langs']);
      if (proc.code !== 0) {
        result = {
          available: false,
          engine: 'tesseract',
          platform,
          languages: [],
          unavailableReason: 'Install tesseract-ocr on this computer to recognise scanned pages.',
        };
      } else {
        const rawLines = (proc.stdout + '\n' + proc.stderr)
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && !/^list of available languages/i.test(s) && s !== 'osd');
        const langs = rawLines.map((code) => {
          const bcp = TESS_TO_BCP47[code] || code;
          return { tag: bcp, name: humanLanguageName(bcp), tesseractCode: code };
        });
        result = {
          available: langs.length > 0,
          engine: 'tesseract',
          platform,
          languages: langs,
          unavailableReason: langs.length === 0 ? 'No Tesseract language packs are installed.' : null,
        };
      }
    } catch {
      result = {
        available: false,
        engine: 'tesseract',
        platform,
        languages: [],
        unavailableReason: 'Install tesseract-ocr on this computer to recognise scanned pages.',
      };
    }
  }

  cachedCapabilities = result;
  return result;
}

// Persistent low-priority Windows OCR worker (opens PDF once, processes one page at a time)
class WindowsOcrSession {
  constructor() {
    this.child = null;
    this.rl = null;
    this.pending = null;
    this.stderrBuf = '';
    this.closed = false;
  }

  async start() {
    if (this.child) return;
    const winHelper = await resolveOcrHelperPath(WIN_HELPER_PATH);
    this.child = trackChild(
      spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          winHelper,
          '-Worker',
        ],
        {
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        }
      )
    );
    if (this.child.pid) {
      try {
        os.setPriority(this.child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // ignore
      }
    }
    this.child.stderr.on('data', (chunk) => {
      this.stderrBuf += chunk.toString('utf8');
      if (this.stderrBuf.length > 4096) this.stderrBuf = this.stderrBuf.slice(-4096);
    });
    this.rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed || !this.pending) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
      }
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      p.resolve(parsed);
    });
    this.child.once('close', (code) => {
      this.closed = true;
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        const msg = isExecutionPolicyError(this.stderrBuf)
          ? 'Windows policy prevents running the local optical recognition helper on this computer.'
          : `Optical recognition helper stopped unexpectedly (code ${code}).`;
        p.reject(httpError(500, msg));
      }
    });

    // Wait for { ok: true, ready: true } handshake
    const ready = await this._waitResponse(CAPABILITIES_TIMEOUT_MS);
    if (!ready || !ready.ok) {
      throw httpError(500, ready?.error || 'Could not start Windows optical recognition helper.');
    }
  }

  _waitResponse(timeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(httpError(500, 'Optical recognition helper is closed.'));
        return;
      }
      const timer = setTimeout(() => {
        if (this.pending) {
          this.pending = null;
          this.close();
          reject(httpError(504, 'Optical recognition timed out on a page.'));
        }
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.pending = { resolve, reject, timer };
    });
  }

  async recognizePdfPage(pdfPath, pageNum, langTag, { dpiScale = 2.0 } = {}) {
    await this.start();
    const wait = this._waitResponse(PAGE_TIMEOUT_MS);
    this.child.stdin.write(
      JSON.stringify({ cmd: 'page', pdf: path.resolve(pdfPath), page: pageNum, lang: langTag, dpiScale }) + '\n'
    );
    const resp = await wait;
    if (!resp || !resp.ok) {
      throw httpError(500, resp?.error || `Failed to recognise page ${pageNum}.`);
    }
    return resp.result;
  }

  async recognizeImageFile(imagePath, langTag) {
    await this.start();
    const wait = this._waitResponse(PAGE_TIMEOUT_MS);
    this.child.stdin.write(
      JSON.stringify({ cmd: 'image', imagePath: path.resolve(imagePath), lang: langTag }) + '\n'
    );
    const resp = await wait;
    if (!resp || !resp.ok) {
      throw httpError(500, resp?.error || 'Failed to recognise image.');
    }
    return resp.result;
  }

  close() {
    this.closed = true;
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      const err = new Error('Optical recognition stopped.');
      err.name = 'AbortError';
      p.reject(err);
    }
    if (this.rl) {
      try { this.rl.close(); } catch {}
      this.rl = null;
    }
    if (this.child) {
      try {
        if (this.child.stdin && !this.child.stdin.destroyed) {
          this.child.stdin.write('{"cmd":"quit"}\n');
          this.child.stdin.end();
        }
      } catch {}
      killChildHard(this.child);
      this.child = null;
    }
  }
}

class MacOsOcrSession {
  constructor() {
    this.closed = false;
  }

  async recognizePdfPage(pdfPath, pageNum, langTag, { dpiScale = 2.0 } = {}) {
    if (this.closed) {
      const err = new Error('Optical recognition stopped.');
      err.name = 'AbortError';
      throw err;
    }
    const macHelper = await resolveOcrHelperPath(MAC_HELPER_PATH);
    const proc = await runArgProcess(
      'osascript',
      ['-l', 'JavaScript', macHelper, 'page', path.resolve(pdfPath), String(pageNum), String(langTag), String(dpiScale)],
      { timeoutMs: PAGE_TIMEOUT_MS, lowPriority: true }
    );
    if (proc.code !== 0) {
      throw httpError(500, proc.stderr.trim() || `Apple Vision failed on page ${pageNum}.`);
    }
    const line = proc.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
    const parsed = JSON.parse(line);
    if (!parsed || !parsed.ok) {
      throw httpError(500, parsed?.error || `Apple Vision failed on page ${pageNum}.`);
    }
    return parsed.result;
  }

  async recognizeImageFile(imagePath, langTag) {
    if (this.closed) {
      const err = new Error('Optical recognition stopped.');
      err.name = 'AbortError';
      throw err;
    }
    const macHelper = await resolveOcrHelperPath(MAC_HELPER_PATH);
    const proc = await runArgProcess(
      'osascript',
      ['-l', 'JavaScript', macHelper, 'image', path.resolve(imagePath), String(langTag)],
      { timeoutMs: PAGE_TIMEOUT_MS, lowPriority: true }
    );
    if (proc.code !== 0) {
      throw httpError(500, proc.stderr.trim() || 'Apple Vision failed on image.');
    }
    const line = proc.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
    const parsed = JSON.parse(line);
    if (!parsed || !parsed.ok) {
      throw httpError(500, parsed?.error || 'Apple Vision failed on image.');
    }
    return parsed.result;
  }

  close() {
    this.closed = true;
  }
}

export function createOcrSession(platform = process.platform, _provider = null) {
  if (_provider && typeof _provider.createSession === 'function') {
    return _provider.createSession();
  }
  if (platform === 'win32') return new WindowsOcrSession();
  if (platform === 'darwin') return new MacOsOcrSession();
  throw httpError(501, 'Built-in optical recognition on Linux requires tesseract-ocr.');
}

// ---------- Honest Uncertainty Assessment & Paragraph Reconstruction ----------

function isSuspiciousOcrWord(word) {
  const s = String(word || '').trim();
  if (!s || s.length <= 1) return false;
  // Mixed letters + internal digits/symbols typical of OCR misreads (e.g. "th3", "rn|n", "a#c", "l0ng")
  const hasLetter = /\p{L}/u.test(s);
  const hasDigit = /\d/.test(s);
  const hasStrangeSym = /[~`^|\\§¦¤¨¬]/u.test(s);
  if (hasStrangeSym) return true;
  if (hasLetter && hasDigit && !/^(?:\d+(?:st|nd|rd|th)|[A-Z]{1,2}\d+|v\d+)$/.test(s)) {
    return true;
  }
  // Unusual internal punctuation inside a word (e.g. "l;ght", "b!ack")
  if (/^\p{L}+[!?;:|/\\]\p{L}+$/u.test(s)) return true;
  return false;
}

export function buildBlocksFromOcrPage(rawResult, { textId, pageNum, pageLabel, engine, language }) {
  const pageW = Number(rawResult?.width) || 0;
  const pageH = Number(rawResult?.height) || 0;
  const r4 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000;
  const normBox = (x, y, w, h) => {
    if (!(pageW > 0 && pageH > 0 && w > 0 && h > 0)) return null;
    const nx = r4(x / pageW);
    const ny = r4(y / pageH);
    const nw = r4(Math.min(1 - nx, w / pageW));
    const nh = r4(Math.min(1 - ny, h / pageH));
    return nw > 0 && nh > 0 ? [nx, ny, nw, nh] : null;
  };
  const lines = Array.isArray(rawResult?.lines) ? rawResult.lines : [];
  const cleanedLines = lines
    .map((l) => ({
      text: collapseProseWhitespace(l?.text || ''),
      x: typeof l?.x === 'number' ? l.x : 0,
      y: typeof l?.y === 'number' ? l.y : 0,
      w: typeof l?.w === 'number' ? l.w : 0,
      h: typeof l?.h === 'number' ? l.h : 16,
      confidence: typeof l?.confidence === 'number' ? l.confidence : null,
      words: Array.isArray(l?.words) ? l.words : null,
    }))
    .filter((l) => l.text.length > 0);

  if (cleanedLines.length === 0) {
    return [
      {
        id: `${textId}:p${pageNum}-empty`,
        type: 'para',
        kind: 'p',
        page: pageNum,
        pageLabel: pageLabel || String(pageNum),
        text: `[Page ${pageLabel || pageNum}: no readable text could be recognised — view the original page.]`,
        machineReading: true,
        ocr: {
          engine,
          language,
          uncertain: true,
          confidence: 0,
          reason: 'no-text-recognised',
        },
      },
    ];
  }

  // Median line height to detect paragraph breaks and large headings
  const heights = cleanedLines.map((l) => l.h).filter((h) => h > 0).sort((a, b) => a - b);
  const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 16;

  // Group consecutive lines into paragraphs based on vertical gap
  const groups = [];
  let cur = [cleanedLines[0]];
  for (let i = 1; i < cleanedLines.length; i++) {
    const prev = cleanedLines[i - 1];
    const line = cleanedLines[i];
    const gap = line.y - (prev.y + prev.h);
    const bigHeightJump = Math.abs(line.h - prev.h) > medianH * 0.45;
    if (gap > medianH * 0.85 || gap < -medianH * 0.5 || bigHeightJump) {
      groups.push(cur);
      cur = [line];
    } else {
      cur.push(line);
    }
  }
  groups.push(cur);

  const blocks = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const grp = groups[gi];
    let text = '';
    const uncertainSpans = [];
    const uncertainBoxes = [];
    const confValues = [];
    let bMinX = Infinity, bMinY = Infinity, bMaxX = 0, bMaxY = 0;

    for (let li = 0; li < grp.length; li++) {
      const line = grp[li];
      if (line.w > 0 && line.h > 0) {
        if (line.x < bMinX) bMinX = line.x;
        if (line.y < bMinY) bMinY = line.y;
        if (line.x + line.w > bMaxX) bMaxX = line.x + line.w;
        if (line.y + line.h > bMaxY) bMaxY = line.y + line.h;
      }
      let piece = line.text;
      if (li > 0) {
        if (text.endsWith('-') && /^[a-z]/.test(piece)) {
          text = text.slice(0, -1);
        } else {
          text += ' ';
        }
      }
      const lineStart = text.length;
      text += piece;
      const lineEnd = text.length;

      if (typeof line.confidence === 'number') {
        confValues.push(line.confidence);
        if (line.confidence < 0.72) {
          uncertainSpans.push([lineStart, lineEnd]);
          uncertainBoxes.push(normBox(line.x, line.y, line.w, line.h));
        }
      } else {
        // When the OS engine does not expose float confidence (Windows WinRT),
        // flag suspicious OCR-corrupted tokens honestly rather than smoothing them over.
        const wordRe = /\S+/g;
        let m;
        let wordIdx = 0;
        while ((m = wordRe.exec(piece))) {
          if (isSuspiciousOcrWord(m[0])) {
            uncertainSpans.push([lineStart + m.index, lineStart + m.index + m[0].length]);
            let wb = null;
            if (Array.isArray(line.words) && line.words.length > 0) {
              const cand = line.words[wordIdx]?.text === m[0]
                ? line.words[wordIdx]
                : line.words.find((w) => w && w.text === m[0]);
              if (cand && typeof cand.x === 'number' && typeof cand.y === 'number') {
                wb = normBox(cand.x, cand.y, cand.w, cand.h);
              }
            }
            if (!wb && line.w > 0 && line.h > 0 && piece.length > 0) {
              const wx = line.x + line.w * (m.index / piece.length);
              const ww = line.w * (m[0].length / piece.length);
              wb = normBox(wx, line.y, ww, line.h);
            }
            uncertainBoxes.push(wb);
          }
          wordIdx++;
        }
      }
    }

    const blockBox = Number.isFinite(bMinX) ? normBox(bMinX, bMinY, bMaxX - bMinX, bMaxY - bMinY) : null;
    const avgH = grp.reduce((s, l) => s + l.h, 0) / grp.length;
    const isHeading = grp.length <= 2 && text.length <= 120 && avgH >= medianH * 1.28 && !/[.,;]$/.test(text);
    const avgConfidence =
      confValues.length > 0
        ? Math.round((confValues.reduce((a, b) => a + b, 0) / confValues.length) * 1000) / 1000
        : null;
    const isUncertain =
      uncertainSpans.length > 0 ||
      (avgConfidence !== null && avgConfidence < 0.78);

    blocks.push({
      id: `${textId}:p${pageNum}-b${gi + 1}`,
      type: isHeading ? 'heading' : 'para',
      kind: isHeading ? 'h' : 'p',
      ...(isHeading ? { level: 2 } : {}),
      page: pageNum,
      pageLabel: pageLabel || String(pageNum),
      text,
      machineReading: true,
      ocr: {
        engine,
        language,
        uncertain: isUncertain,
        ...(avgConfidence !== null ? { confidence: avgConfidence } : {}),
        ...(uncertainSpans.length > 0 ? { uncertainSpans } : {}),
        ...(uncertainBoxes.some(Boolean) ? { uncertainBoxes } : {}),
        ...(blockBox ? { box: blockBox } : {}),
      },
    });
  }

  return blocks;
}

// ---------- Annotation Preservation Across Re-Recognition (Requirement 3) ----------

function normForAnchor(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function findQuoteSpanInNewBlocks(newBlocks, quote) {
  if (!quote || !quote.trim()) return null;
  // 1. Exact substring match
  for (const b of newBlocks) {
    const idx = b.text.indexOf(quote);
    if (idx !== -1) {
      return { blockId: b.id, start: idx, end: idx + quote.length, quote: b.text.slice(idx, idx + quote.length) };
    }
  }
  // 2. Case/whitespace-insensitive word match
  const qWords = normForAnchor(quote).split(/[^a-z0-9\p{L}\p{N}]+/u).filter(Boolean);
  if (qWords.length === 0) return null;
  for (const b of newBlocks) {
    const tokens = [];
    const re = /[\p{L}\p{N}]+/gu;
    let m;
    while ((m = re.exec(b.text))) {
      tokens.push({ w: normForAnchor(m[0]), start: m.index, end: m.index + m[0].length });
    }
    if (tokens.length < qWords.length) continue;
    for (let i = 0; i <= tokens.length - qWords.length; i++) {
      let ok = true;
      for (let k = 0; k < qWords.length; k++) {
        if (tokens[i + k].w !== qWords[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const start = tokens[i].start;
        const end = tokens[i + qWords.length - 1].end;
        return { blockId: b.id, start, end, quote: b.text.slice(start, end) };
      }
    }
  }
  return null;
}

async function preserveMarksForRecognisedPage(archiveDir, workId, oldPageBlocks, newPageBlocks) {
  const oldIds = new Set(oldPageBlocks.map((b) => b.id));
  if (oldIds.size === 0) return;

  const notesPath = safeResolve(archiveDir, 'notes', `${workId}.jsonl`);
  await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), () => untilKept(async () => {
    let raw;
    try {
      raw = await fs.readFile(notesPath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }

    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return;

    let changed = false;
    const updatedLines = [];
    for (const line of lines) {
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        updatedLines.push(line);
        continue;
      }
      const target = obj.target || obj.block;
      if (!target || !oldIds.has(target)) {
        updatedLines.push(line);
        continue;
      }
      // Check if the exact same block ID still has the same quote at [start, end]
      const sameBlock = newPageBlocks.find((b) => b.id === target);
      if (
        sameBlock &&
        typeof obj.start === 'number' &&
        typeof obj.end === 'number' &&
        obj.quote &&
        sameBlock.text.slice(obj.start, obj.end) === obj.quote
      ) {
        updatedLines.push(line);
        continue;
      }

      // Re-anchor mark/note by its exact words onto the newly recognised page blocks
      const found = findQuoteSpanInNewBlocks(newPageBlocks, obj.quote || '');
      if (found) {
        const next = {
          ...obj,
          target: found.blockId,
          ...(obj.block ? { block: found.blockId } : {}),
          start: found.start,
          end: found.end,
        };
        updatedLines.push(JSON.stringify(next));
        changed = true;
      } else {
        // Never delete or drop a mark/note even if re-OCR could not re-find its words
        updatedLines.push(line);
      }
    }

    if (changed) {
      await atomicWriteFile(notesPath, updatedLines.join('\n') + '\n', 'utf8', { beforeRename: () => stillHolds(notesPath, raw) });
    }
  }));
}

// ---------- Page-by-Page Resumable OCR Job Manager ----------

const activeJobs = new Map();   // `${archiveDir}::${workId}` -> OcrJob
const startingJobs = new Map(); // `${archiveDir}::${workId}` -> Promise (prevents concurrent double-start races)

function jobKey(archiveDir, workId) {
  return `${path.resolve(archiveDir)}::${workId}`;
}

export async function getWorkOcrStatus(archiveDir, workId) {
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
  if (!meta) throw httpError(404, 'Book not found.');
  const state = await readJsonIfExists(safeResolve(bookDir, OCR_STATE_REL), null);
  const live = activeJobs.get(jobKey(archiveDir, workId));

  return {
    workId,
    scanned: Boolean(meta.scanned),
    hasTextLayer: meta.hasTextLayer !== false && !meta.scanned,
    machineReading: Boolean(meta.machineReading),
    ocr: state || meta.ocrProgress || null,
    active: Boolean(live && live.status === 'running'),
  };
}

async function applyPageBlocksToBook(archiveDir, workId, pageNum, pageBlocks, stateSnapshot) {
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const metaPath = safeResolve(bookDir, 'meta.json');
  const chPath = safeResolve(bookDir, 'text', '001.json');
  const pdfPath = safeResolve(bookDir, 'source.pdf');
  const statePath = safeResolve(bookDir, OCR_STATE_REL);

  let oldPageBlocks = [];

  await enqueueWrite(archiveQueueKey(archiveDir, `book:${workId}`), async () => {
    // If the book folder or meta.json is gone, the book was deleted/trashed mid-OCR:
    // abort cleanly without ever recreating its folder.
    if (!(await dirExists(bookDir)) || !(await fileExists(metaPath))) {
      throw new BookDeletedError();
    }
    if (!(await fileExists(pdfPath))) {
      throw new Error('The original PDF file could not be found in this book folder.');
    }
    const meta = await readJsonIfExists(metaPath, null);
    let ch = null;
    try {
      ch = await readJsonIfExists(chPath, null);
    } catch {
      throw new Error('Book files could not be read.');
    }
    if (!meta || !ch || !Array.isArray(ch.blocks)) {
      throw new Error('Book files could not be found.');
    }

    const existingBlocks = ch.blocks;
    oldPageBlocks = existingBlocks.filter((b) => b.page === pageNum && b.kind !== 'pdf-page');

    // Replace the placeholder / prior OCR blocks for `pageNum`, keeping every other page's blocks intact!
    // Also remove the "no text layer" notice once page 1+ has recognised machine-reading text,
    // and keep a concise honest machine-reading notice only in metadata (never faking book prose).
    const nextBlocks = [];
    let inserted = false;
    for (const b of existingBlocks) {
      if (
        b.kind === 'p' &&
        !b.machineReading &&
        /appears to be scanned pages with no text layer/i.test(b.text || '')
      ) {
        continue;
      }
      if (b.page === pageNum) {
        if (!inserted) {
          nextBlocks.push(...pageBlocks);
          inserted = true;
        }
        continue;
      }
      if (!inserted && typeof b.page === 'number' && b.page > pageNum) {
        nextBlocks.push(...pageBlocks);
        inserted = true;
      }
      nextBlocks.push(b);
    }
    if (!inserted) {
      nextBlocks.push(...pageBlocks);
    }

    // Re-number sequential `n` while preserving stable per-page block IDs (`t-slug-1:p1-b1`)
    for (let i = 0; i < nextBlocks.length; i++) {
      nextBlocks[i].n = i + 1;
    }

    const totalWords = nextBlocks.reduce((s, b) => s + (b.kind === 'pdf-page' ? 0 : wordCount(b.text || '')), 0);
    const totalChars = nextBlocks.reduce((s, b) => s + (b.kind === 'pdf-page' ? 0 : (b.text || '').length), 0);
    const uncertainBlocks = nextBlocks.filter((b) => b.ocr && b.ocr.uncertain).length;

    ch.blocks = nextBlocks;
    ch.words = totalWords;
    ch.chars = totalChars;
    ch.machineReading = true;
    ch.ocr = {
      engine: stateSnapshot.engine,
      language: stateSnapshot.language,
      completedPages: stateSnapshot.completedPages.length,
      totalPages: stateSnapshot.totalPages,
      uncertainBlocks,
    };

    meta.machineReading = true;
    meta.ocr = {
      engine: stateSnapshot.engine,
      language: stateSnapshot.language,
      status: stateSnapshot.status,
      done: stateSnapshot.completedPages.length,
      total: stateSnapshot.totalPages,
      uncertainBlocks,
      updatedAt: new Date().toISOString(),
    };
    meta.ocrProgress = { ...meta.ocr };
    // Keep `meta.scanned` truthful: once all pages are recognised, keep `scanned: true` AND `machineReading: true`
    // so Original page view & provenance remain always available!

    await atomicWriteJson(chPath, ch);
    await atomicWriteJson(metaPath, meta);
    await atomicWriteJson(statePath, stateSnapshot);
  });

  // Preserve & re-anchor any existing marks/notes on this page across re-recognition!
  if (oldPageBlocks.length > 0) {
    await preserveMarksForRecognisedPage(archiveDir, workId, oldPageBlocks, pageBlocks);
  }

  await notifyArchiveChanged(archiveDir, ['books', 'notes']).catch(() => {});
}

export function startWorkOcr(
  archiveDir,
  workId,
  { language = null, force = false, startPage = 1, dpiScale = 2.0, _provider = null } = {}
) {
  const key = jobKey(archiveDir, workId);
  const running = activeJobs.get(key);
  if (running && running.status === 'running') {
    return Promise.resolve({ ...running.snapshot(), _job: running });
  }
  const inFlight = startingJobs.get(key);
  if (inFlight) {
    return inFlight;
  }

  const startPromise = (async () => {
    const bookDir = safeResolve(archiveDir, 'books', workId);
    const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
    if (!meta || typeof meta !== 'object') {
      throw httpError(404, 'Book not found.');
    }

    // Requirement 1: NEVER recognise over a PDF that already has a text layer!
    if (meta.sourceFormat !== 'pdf') {
      throw httpError(400, 'Optical recognition is only for scanned PDF books.');
    }
    if (meta.hasTextLayer === true || meta.scanned !== true) {
      throw httpError(400, 'This PDF already has a text layer and does not need optical recognition.');
    }

    const pdfPath = safeResolve(bookDir, 'source.pdf');
    try {
      const st = await fs.stat(pdfPath);
      if (!st.isFile()) throw new Error('missing');
    } catch {
      throw httpError(404, 'The original PDF file could not be found in this book folder.');
    }

    // Check OS OCR capabilities & strict language match (NEVER fall back French -> English!)
    const caps = await getOcrCapabilities({ _provider });
    if (!caps.available) {
      throw httpError(503, caps.unavailableReason || 'Optical recognition is not available on this computer.');
    }

    const requestedLang = language || meta.language || 'en';
    const langMatch = matchInstalledLanguage(requestedLang, caps.languages, caps.platform);
    if (!langMatch.ok) {
      throw httpError(400, langMatch.error);
    }

    const existing = activeJobs.get(key);
    if (existing && existing.status === 'running') {
      return { ...existing.snapshot(), _job: existing };
    }

    const totalPages = Math.max(1, Number(meta.pageCount || 1));
    const statePath = safeResolve(bookDir, OCR_STATE_REL);
    const prevState = !force ? await readJsonIfExists(statePath, null) : null;
    const completedSet = new Set(
      Array.isArray(prevState?.completedPages)
        ? prevState.completedPages.filter((p) => Number.isInteger(p) && p >= 1 && p <= totalPages)
        : []
    );

    // If already completed and not forced, return immediately
    if (!force && completedSet.size >= totalPages) {
      return {
        workId,
        status: 'done',
        engine: prevState?.engine || caps.engine,
        language: prevState?.language || langMatch.tag,
        done: totalPages,
        total: totalPages,
        completedPages: [...completedSet].sort((a, b) => a - b),
        error: null,
      };
    }

    const textId = (Array.isArray(meta.textIds) && meta.textIds[0]) || meta.startTextId || `t-${workId.replace(/^w-/, '')}-1`;
    const failStaleRunningState = async (message) => {
      const existingState = prevState || (await readJsonIfExists(statePath, null));
      if (existingState && existingState.status === 'running') {
        await writeStateIfBookExists(bookDir, statePath, {
          ...existingState,
          status: 'failed',
          error: message,
        }).catch(() => {});
      }
    };
    let chExisting = null;
    try {
      chExisting = await readJsonIfExists(safeResolve(bookDir, 'text', '001.json'), null);
    } catch {
      await failStaleRunningState('Book files could not be read.');
      throw httpError(422, 'Book files could not be read.');
    }
    if (!chExisting || !Array.isArray(chExisting.blocks)) {
      await failStaleRunningState('Book files could not be found.');
      throw httpError(404, 'Book files could not be found.');
    }
    const pageLabels = new Map();
    if (chExisting && Array.isArray(chExisting.blocks)) {
      for (const b of chExisting.blocks) {
        if (b.page && b.pageLabel && !pageLabels.has(b.page)) {
          pageLabels.set(b.page, b.pageLabel);
        }
      }
    }

    const emitter = new EventEmitter();
    const job = {
      workId,
      archiveDir,
      status: 'running',
      engine: caps.engine,
      language: langMatch.tag,
      totalPages,
      completedSet,
      error: null,
      stopped: false,
      session: null,
      emitter,
      donePromise: null,
      snapshot() {
        const completedPages = [...this.completedSet].sort((a, b) => a - b);
        return {
          workId: this.workId,
          status: this.status,
          engine: this.engine,
          language: this.language,
          done: completedPages.length,
          total: this.totalPages,
          completedPages,
          error: this.error,
        };
      },
      stop() {
        this.stopped = true;
        if (this.status === 'running') {
          this.status = 'paused';
        }
        if (this.session) {
          this.session.close();
        }
      },
    };

    activeJobs.set(key, job);

    // Persist initial running state only if the book still exists
    if (!(await writeStateIfBookExists(bookDir, statePath, job.snapshot()))) {
      activeJobs.delete(key);
      throw httpError(404, 'Book not found.');
    }

    job.donePromise = (async () => {
      const session = createOcrSession(caps.platform, _provider);
      job.session = session;
      const firstPage = Number.isInteger(startPage) && startPage >= 1 && startPage <= totalPages ? startPage : 1;
      const pageOrder = [];
      for (let p = firstPage; p <= totalPages; p++) pageOrder.push(p);
      for (let p = 1; p < firstPage; p++) pageOrder.push(p);
      try {
        for (const pageNum of pageOrder) {
          if (job.stopped) {
            job.status = 'paused';
            await writeStateIfBookExists(bookDir, statePath, job.snapshot());
            break;
          }
          if (job.completedSet.has(pageNum)) continue;

          // Yield between pages so reading & HTTP requests stay responsive
          await new Promise((r) => setImmediate(r));
          if (job.stopped) {
            job.status = 'paused';
            await writeStateIfBookExists(bookDir, statePath, job.snapshot());
            break;
          }
          if (!(await dirExists(bookDir))) {
            throw new BookDeletedError();
          }

          const rawPage = await session.recognizePdfPage(pdfPath, pageNum, langMatch.tag, { dpiScale });
          if (job.stopped) {
            job.status = 'paused';
            await writeStateIfBookExists(bookDir, statePath, job.snapshot());
            break;
          }

          const pageBlocks = buildBlocksFromOcrPage(rawPage, {
            textId,
            pageNum,
            pageLabel: pageLabels.get(pageNum) || String(pageNum),
            engine: caps.engine,
            language: langMatch.tag,
          });

          const nextCompleted = [...job.completedSet, pageNum].sort((a, b) => a - b);
          const nextStatus = nextCompleted.length >= totalPages ? 'done' : job.status;
          const snap = {
            ...job.snapshot(),
            status: nextStatus,
            done: nextCompleted.length,
            completedPages: nextCompleted,
          };
          await applyPageBlocksToBook(archiveDir, workId, pageNum, pageBlocks, snap);
          job.completedSet.add(pageNum);
          if (!job.stopped) {
            job.status = nextStatus;
            emitter.emit('progress', snap);
          }
        }

        if (!job.stopped && job.completedSet.size >= totalPages) {
          job.status = 'done';
          await writeStateIfBookExists(bookDir, statePath, job.snapshot());
        }
      } catch (err) {
        if (err instanceof BookDeletedError) {
          // Book was trashed/deleted: stop silently and never recreate its folder!
          job.status = 'paused';
        } else if (job.stopped || (err && err.name === 'AbortError')) {
          job.status = 'paused';
          await writeStateIfBookExists(bookDir, statePath, job.snapshot()).catch(() => {});
        } else {
          job.status = 'failed';
          job.error = err?.message || 'Optical recognition failed.';
          await writeStateIfBookExists(bookDir, statePath, job.snapshot()).catch(() => {});
        }
      } finally {
        session.close();
        job.session = null;
        if (activeJobs.get(key) === job) {
          activeJobs.delete(key);
        }
        emitter.emit('end', job.snapshot());
      }
    })();

    return {
      ...job.snapshot(),
      _job: job,
    };
  })().finally(() => {
    if (startingJobs.get(key) === startPromise) {
      startingJobs.delete(key);
    }
  });

  startingJobs.set(key, startPromise);
  return startPromise;
}

export async function stopWorkOcr(archiveDir, workId) {
  const key = jobKey(archiveDir, workId);
  const pendingStart = startingJobs.get(key);
  if (pendingStart) {
    await pendingStart.catch(() => {});
  }
  const job = activeJobs.get(key);
  if (job) {
    job.stop();
    if (job.donePromise) {
      await job.donePromise.catch(() => {});
    }
    return job.snapshot();
  }
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const statePath = safeResolve(bookDir, OCR_STATE_REL);
  const state = await readJsonIfExists(statePath, null);
  if (state && state.status === 'running') {
    state.status = 'paused';
    await writeStateIfBookExists(bookDir, statePath, state);
  }
  return state || { workId, status: 'idle', done: 0, total: 0, completedPages: [], error: null };
}
