// Shared Playwright harness and minimal EPUB fixture generator for app/tests/ui-*.mjs.
import { assertTempAppData, ensureTestAppData } from './helpers/test-app-data.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { resolveAppDataDir } from '../server/sync/archive-meta.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dir, '..', '..');
export const SERVER_ENTRY = path.join(REPO_ROOT, 'app', 'server', 'index.mjs');

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(body);

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(body.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);
    locals.push(lh, body);

    const ch = Buffer.alloc(46 + nameBuf.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(body.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    nameBuf.copy(ch, 46);
    centrals.push(ch);

    offset += lh.length + body.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, eocd]);
}

export function createSampleEpub({
  title = 'The Northern Soundings',
  author = 'Clara Fenwick',
  year = '1894',
  description = '',
  chapters = [
    {
      title: 'Chapter I. On Benchmarks',
      body: [
        'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line.',
        'The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure.',
        'When fog settled over the outer skerries, the chart held nothing but white paper and a date in pencil.',
      ],
    },
    {
      title: 'Chapter II. White Paper',
      body: [
        'Nothing on a nautical chart speaks louder than an empty bay where soundings stop.',
        'A conscientious hydrographer leaves doubt visible rather than inventing a shoal.',
      ],
    },
  ],
} = {}) {
  const manifestItems = chapters.map((_, i) =>
    `<item id="ch${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`
  ).join('\n    ');
  const spineItems = chapters.map((_, i) => `<itemref idref="ch${i + 1}"/>`).join('\n    ');
  const navItems = chapters.map((c, i) => `<li><a href="ch${i + 1}.xhtml">${c.title}</a></li>`).join('\n      ');

  const entries = [
    { name: 'mimetype', data: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    },
    {
      name: 'OEBPS/content.opf',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
    <dc:date>${year}</dc:date>${description ? `\n    <dc:description>${description}</dc:description>` : ''}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    ${manifestItems}
  </manifest>
  <spine>
    ${spineItems}
  </spine>
</package>`,
    },
    {
      name: 'OEBPS/nav.xhtml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body><nav epub:type="toc"><ol>${navItems}</ol></nav></body>
</html>`,
    },
  ];

  chapters.forEach((c, i) => {
    const paras = c.body.map(p => `<p>${p}</p>`).join('\n  ');
    entries.push({
      name: `OEBPS/ch${i + 1}.xhtml`,
      data: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${c.title}</title></head>
<body>
  <h1>${c.title}</h1>
  ${paras}
</body>
</html>`,
    });
  });

  return makeZip(entries);
}

export async function checkHealth(baseUrl, token) {
  try {
    const headers = token ? { 'X-Alexandria-Token': token } : {};
    const res = await fetch(`${baseUrl}/api/health`, { headers, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** A library of a suite is one that has been read in: its books open scrolled, unless the suite chose pages. asNew: as a library
    nobody has read in yet, whose first book opens as an open book (ui-reader-open-book-default tries that). */
export async function authenticateContext(ctx, srv, { asNew = false } = {}) {
  if (!srv || !srv.token) return;
  const payload = { token: srv.token, origin: srv.baseUrl, asNew: asNew || Boolean(srv.asNew) };
  await ctx.addInitScript(({ token, origin, asNew }) => {
    if (window.location.origin === origin) {
      if (!asNew) {
        // Each of the two is set once, by a script of the page: what is done then comes after it, and before the app starts.
        const once = (name, then) => Object.defineProperty(window, name, {
          configurable: true, enumerable: true, get: () => undefined,
          set(v) { Object.defineProperty(window, name, { configurable: true, enumerable: true, writable: true, value: v }); then(v); },
        });
        once('ALEXANDRIA_STATE', (v) => { if (v && typeof v === 'object' && typeof v.type?.turned !== 'boolean') v.type = { ...v.type, turned: false }; });
        // ?fresh forgets that again as the app starts, and so does a page that hears of another one's change and reads the archive
        // anew: the same answer then, as long as nothing was chosen. Only now that the list of books is there: archive.js looks once.
        once('ALEXANDRIA', () => {
          import('/ui/js/store.js').then(({ store }) => {
            const get = store.get;
            store.get = (key, fallback) => { const x = get.call(store, key, fallback); return key === 'type' && typeof x?.turned !== 'boolean' ? { ...x, turned: false } : x; };
          }).catch(() => {});
        });
      }
      window.localStorage.setItem('alexandria.token', token);
      window.__lastLetter = -1000; window.addEventListener('keydown', (e) => { if (e.key.length === 1) window.__lastLetter = performance.now(); }, true);
    }
  }, payload);
  for (const p of ctx.pages()) {
    try {
      await p.evaluate(({ token, origin }) => {
        if (window.location.origin === origin) {
          window.localStorage.setItem('alexandria.token', token);
        }
      }, payload);
    } catch {}
  }
}

const serverTokensByBaseUrl = new Map();
const activeServers = new Set();

export async function startRealServer({ archiveDir, port = 0, keepArchive = false, env = process.env } = {}) {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error('app/server/index.mjs does not exist yet');
  }
  if (env === process.env) env = { ...env, ALEXANDRIA_AGENTS: 'none' }; // nobody's own agent is asked: who needs one brings a stand-in and an environment
  else env = { ...env };
  if (!Object.prototype.hasOwnProperty.call(env, 'ALEXANDRIA_APP_DATA')) {
    env.ALEXANDRIA_APP_DATA = ensureTestAppData();
  }
  env.ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA = '1';
  assertTempAppData(resolveAppDataDir({ env }), 'ui-harness server');
  const ownsArchive = !archiveDir && !keepArchive;
  const dir = archiveDir || fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-archive-'));
  let chosenPort = port;
  const proc = spawn(process.execPath, [SERVER_ENTRY, '--archive', dir, '--port', String(chosenPort)], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeServers.add(proc);
  proc.once('exit', () => activeServers.delete(proc));
  let stderr = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });

  let stdout = '';
  const bound = new Promise((resolve) => proc.stdout.on('data', (d) => {
    stdout += d.toString();
    const m = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/);
    if (m) resolve({ port: Number(m[1]), token: m[2] });
  }));
  const started = await Promise.race([
    bound,
    new Promise((r) => setTimeout(() => r(null), process.env.CI ? 60000 : 20000).unref()),
    new Promise((r) => proc.once('exit', () => r(null))),
  ]);
  if (!started || !started.port || !started.token) {
    proc.kill();
    throw new Error(`Server did not start: ${stderr}`);
  }
  chosenPort = started.port;
  const token = started.token;
  const baseUrl = `http://127.0.0.1:${chosenPort}`;
  serverTokensByBaseUrl.set(baseUrl, token);
  const authUrl = `${baseUrl}/?token=${encodeURIComponent(token)}`;
  const headers = { 'X-Alexandria-Token': token };
  const deadline = Date.now() + patient(20000);
  while (Date.now() < deadline) {
    if (proc.exitCode != null) throw new Error(`Server exited early (${proc.exitCode}): ${stderr}`);
    const h = await checkHealth(baseUrl, token);
    if (h && h.ok) {
      return {
        baseUrl,
        authUrl,
        port: chosenPort,
        token,
        headers,
        archiveDir: dir,
        async stop(removeArchive = ownsArchive) {
          if (proc.exitCode === null) {
            proc.kill();
            await new Promise(r => proc.once('exit', r));
          }
          if (removeArchive) fs.rmSync(dir, { recursive: true, force: true });
        },
        async restart({ newPort = false } = {}) {
          if (proc.exitCode === null) {
            proc.kill();
            await new Promise(r => proc.once('exit', r));
          }
          return startRealServer({ archiveDir: dir, port: newPort ? 0 : chosenPort, keepArchive: !ownsArchive, env });
        },
      };
    }
    await new Promise(r => setTimeout(r, 25));
  }
  proc.kill();
  throw new Error(`Timed out waiting for server at ${baseUrl}. stderr: ${stderr}`);
}

let starterCacheDir = null;
/** Populates `dir` with the ten starter books from scripts/seed.mjs, caching one clean copy per
    day+inputs signature (starter-library, server, ui, and scripts) in os.tmpdir()
    so suites do not re-parse ten EPUBs every time. */
export function seedStarterArchive(dir) {
  const appDir = path.join(REPO_ROOT, 'app');
  const runFresh = (target) => {
    const res = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', target], { cwd: appDir, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`seed failed: ${res.stderr || res.stdout}`);
  };
  if (!starterCacheDir) {
    try {
      const h = crypto.createHash('sha1').update(new Date().toISOString().slice(0, 10));
      const hashPath = (p) => {
        const st = fs.statSync(p);
        if (st.isDirectory()) {
          for (const name of fs.readdirSync(p).sort()) hashPath(path.join(p, name));
        } else {
          h.update(`${path.relative(appDir, p)}:${st.size}:${Math.trunc(st.mtimeMs)};`);
        }
      };
      for (const rel of ['starter-library', 'server', 'ui', 'scripts']) {
        hashPath(path.join(appDir, rel));
      }
      starterCacheDir = path.join(os.tmpdir(), `alex-starters-${h.digest('hex').slice(0, 12)}`);
    } catch {
      runFresh(dir);
      return;
    }
  }
  if (!fs.existsSync(path.join(starterCacheDir, 'books'))) {
    const tmp = `${starterCacheDir}.tmp-${process.pid}-${Date.now()}`;
    fs.mkdirSync(tmp, { recursive: true });
    try {
      runFresh(tmp);
      try {
        fs.renameSync(tmp, starterCacheDir);
      } catch {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    } catch (err) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
  }
  if (fs.existsSync(path.join(starterCacheDir, 'books'))) {
    fs.cpSync(starterCacheDir, dir, { recursive: true });
  } else {
    runFresh(dir);
  }
}

// GitHub's machines draw without a graphics card and run several suites at once, so a page can take many times longer
// there. A wait ends as soon as what it waits for is there, so a longer limit costs a passing check nothing.
const PATIENCE = 20000;
export const patient = (ms) => (process.env.CI ? Math.max(ms, PATIENCE) : ms);

// A refusal set up while a page is open is in force only when the page's own process has heard of it, and a busy page hears
// late: what it asks for at once still goes to the server, and the check then waits for something that never comes. So
// page.route() returns when a question of ours no longer reaches the server.
const inForce = new WeakSet(), PROBE = '/ui/index.html?is-it-in-force';
let browserProtosPatched = false;
async function patchBrowserPrototypes(browser) {
  if (browserProtosPatched) return browser;
  const page = await browser.newPage();
  try {
    const kind = Object.getPrototypeOf(page), plain = kind.route, all = kind.unrouteAll;
    if (!plain.inForce) {
      kind.route = async function (...args) {
        const done = await plain.apply(this, args);
        if (inForce.has(this) || !/^http/.test(this.url())) return done;
        inForce.add(this);
        await plain.call(this, (u) => u.href.endsWith(PROBE), (r) => r.fulfill({ status: 204 }));
        await this.evaluate(async (probe) => { while ((await fetch(probe)).status !== 204) await new Promise((r) => setTimeout(r, 10)); }, PROBE);
        return done;
      };
      kind.route.inForce = true;
      kind.unrouteAll = function (...args) { inForce.delete(this); return all.apply(this, args); };   // ours goes with the rest
    }
    if (process.env.CI) {
      for (const thing of [page, page.mainFrame(), page.locator('html')]) {
        const proto = Object.getPrototypeOf(thing); if (proto.patient) continue; proto.patient = true;
        for (const name of Object.getOwnPropertyNames(proto)) {
          if (!/^(waitFor|click|dblclick|fill|press|hover|focus|check|type|goto|reload|selectOption|setInputFiles|innerText|textContent|inputValue|getAttribute)/.test(name) || typeof proto[name] !== 'function') continue;
          const orig = proto[name];
          proto[name] = function (...args) { return orig.apply(this, args.map((a) => (a && Object.getPrototypeOf(a) === Object.prototype && a.timeout > 0 ? { ...a, timeout: patient(a.timeout) } : a))); };
        }
      }
    }
    browserProtosPatched = true;
  } finally {
    await page.close();
  }
  return browser;
}

export async function launchBrowser({ args = [] } = {}) {
  const browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS ? undefined : 'msedge', // there, the small browser ci.yml installs
    headless: true,
    args: [
      ...(process.platform === 'win32' && !process.env.ALEX_TEST_NO_GPU ? ['--enable-gpu', '--use-angle=d3d11'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--ignore-gpu-blocklist',
      ...(process.platform === 'linux' ? ['--disable-gpu-rasterization', '--disable-accelerated-2d-canvas'] : []), // no graphics card at GitHub: the processor draws a page twice as fast by itself as through a pretend card
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--hide-scrollbars', ...args,
    ],
  });
  let closing = false;
  const realClose = browser.close.bind(browser);
  browser.close = (...closeArgs) => {
    closing = true;
    return realClose(...closeArgs);
  };
  browser.on('disconnected', () => {
    if (closing) return;
    for (const p of activeServers) {
      try { if (p.exitCode === null) p.kill(); } catch {}
    }
    console.error('FAIL browser closed from outside');
    process.exit(1);
  });
  return patchBrowserPrototypes(browser);
}

/** The same thing for each of these, in two browsers side by side. Where the processor draws, a browser draws all its pages
    one after the other, on one core: two pages of the same one only keep each other waiting. do_(item, browser) */
export async function inTwoBrowsers(browsers, items, do_) {
  const queue = [...items];
  await Promise.all(browsers.map(async (browser) => { while (queue.length) await do_(queue.shift(), browser); }));
}

export function createRunner() {
  let failed = 0;
  const open = new Set(); // the checks begun and not ended
  return {
    async check(name, fn) {
      const begun = { name };
      open.add(begun);
      try {
        await fn();
        console.log(`PASS ${name}`);
      } catch (err) {
        failed++;
        console.log(`FAIL ${name} — ${err && err.message ? err.message : String(err)}`);
      } finally {
        open.delete(begun);
      }
    },
    finish() {
      for (const { name } of open) {
        failed++;
        console.log(`FAIL ${name} — still running when the suite ended`);
      }
      console.log(`failed: ${failed}`);
      return failed;
    },
  };
}

// One table of selectors and wording patterns for labels/classes currently in flux
// (e.g. "Her ..." -> "Your ...", .mk-her -> .mk-you, .live-* prefixes).
export const UI_SELECTORS = {
  // Wording patterns (accept both current and renamed forms)
  yourMemoryText: /(?:Her|Your) memory/i,
  notesInBooksText: /(?:Her|Your) notes in books/i,
  manuscriptsLabelText: /(?:Her )?manuscripts/i,
  yourContraryText: /(?:her|your) contrary/i,

  // Elements whose class names may lose the live- prefix or change mk-her -> mk-you
  emptyState: '.live-empty, [data-empty], .empty-state',
  fileInput: 'input[type="file"][accept*="epub"], .live-import-input',
  humanMark: '.mk-her, .mk-you',
  chapNav: 'nav[aria-label="Chapters"], .live-chap-nav',
  editor: '.writing-page .cm-content',
  arrangeCard: '.live-arrange-card, .summon.answer[data-arrange], .summon.answer',
  arrangeStepBack: 'button:has-text("Step back")',
  summonError: '.live-summon-err, .dl-failed',
};

export const ALL_THEMES = [
  'mordant',
  'zwischenraum',
  'proof',
  'habitus',
  'engine',
  'legenda',
  'glossa',
  'fairsheet',
  'selvedge',
  'tacet',
  'lucubration',
];

export const ALL_PLACES = [
  '#library',
  '#reader',
  '#studio',
  '#human-memory',
  '#graph',
];

export const MOCK_AGENTS = [
  { id: 'claude', installed: true, version: '1.0.0' },
  { id: 'codex', installed: true, version: '1.0.0' },
  { id: 'antigravity', installed: true, version: '1.0.0' },
];

export function makeSse(events) {
  return events
    .map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n`)
    .join('\n') + '\n';
}

export async function importEpubApi(baseUrl, epubBuf, filename = 'book.epub', token = serverTokensByBaseUrl.get(baseUrl)) {
  const headers = { 'Content-Type': 'application/epub+zip', 'x-filename': filename };
  if (token) headers['X-Alexandria-Token'] = token;
  const res = await fetch(`${baseUrl}/api/import`, {
    method: 'POST',
    headers,
    body: epubBuf,
  });
  if (!res.ok) throw new Error(`Import ${filename} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function selectSubstringInBlock(page, blockSelector, needle) {
  const ok = await page.evaluate(({ sel, needle }) => {
    const blk = document.querySelector(sel);
    if (!blk) return false;
    const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.parentElement && n.parentElement.closest('.pn, .speaker, .fnref, .fnmark')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    // A long word may hold soft hyphens, which are not seen.
    const words = new RegExp([...needle].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\u00ad?'));
    let node;
    while ((node = walker.nextNode())) {
      const hit = words.exec(node.data), idx = hit ? hit.index : -1;
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + hit[0].length);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
        return true;
      }
    }
    return false;
  }, { sel: blockSelector, needle });
  if (!ok) throw new Error(`Could not select "${needle}" in ${blockSelector}`);
}

// The shell ignores printable keys pressed within 700ms of another printable key (typing-burst guard). Waits until that
// long has gone by since the last one, which is often so already: authenticateContext() has the page note when it was. A page
// that does not know waits all of it.
export const lettersApart = (page) => page.waitForFunction(() => performance.now() - (window.__lastLetter ??= performance.now()) > 720, null, { polling: 20 });
export async function pressShortcut(page, key, { waitGuard = true } = {}) {
  if (waitGuard) await lettersApart(page);
  await page.keyboard.press(key);
}

/** Whether something that must not happen does so all the same, within so many ms. They are never made longer, as a wait
    for something that must come is on a busy machine (patient): here every passing check waits all of them. */
export async function within(page, ms, fn, arg) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await page.evaluate(fn, arg)) return true;
  return !!await page.evaluate(fn, arg);
}

// Wait for a condition with a clear error message on timeout.
/** As page.waitForFunction, for a function that has to wait itself: that one takes the promise of an async function for a yes. */
export const waitInPage = (page, fn, arg, what = 'it does not come about in the page', timeoutMs = 15000) => waitForCondition(() => page.evaluate(fn, arg), what, timeoutMs);

export async function waitForCondition(fn, message, timeoutMs = 6000, intervalMs = 25) {
  const deadline = Date.now() + patient(timeoutMs);
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fn();
      if (res) return res;
    } catch (e) {
      lastErr = e;
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error(lastErr ? `${message} (${lastErr.message})` : message);
}

/** Every sheet that waits to be wanted (ui/js/loader.js), themes and screens: for a test that reads at once what it puts on. */
export const dressAll = (page) => page.evaluate(() => Promise.all([...document.querySelectorAll('link[data-lazy]')].map((link) => link.sheet || new Promise((done, fail) => {
  link.addEventListener('load', done, { once: true });
  link.addEventListener('error', () => fail(new Error(link.dataset.lazy + ' did not come')), { once: true });
  if (!link.getAttribute('href')) link.href = link.dataset.lazy;
}))).then(() => {}));

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactRe = (name) => (name instanceof RegExp ? name : new RegExp('^' + escapeRe(name) + '$', 'i'));

const LIBRARY_ORDER_NAMES = [
  ['by shelf', 'By shelf'],
  ['last opened first', 'Last opened'],
  ['by author', 'Author'],
  ['by title', 'Title'],
  ['by year', 'Year'],
  ['by date added', 'Date added'],
  ['most marked first', 'Most marked'],
];

const GRAPH_NAMES = {
  celestial: 'Uranographia',
  cloisonne: 'Cloisonné',
  murmuration: 'Murmuration',
  pixelfield: 'Pixelfield',
  planet: 'Planet',
};

/** Where controls live in either navigation layout (left bar by default, or top bar via ?nav=top).
    Use these instead of hard-coding page-only selectors for controls that moved into the left bar
    (#rail-here, #places, #tools, #ways) or fold away while reading, writing, or on narrow windows.
    Every method inspects the live DOM so the same suite passes with either bar. */
export const nav = {
  /** True when the left navigation bar is active. */
  isLeft: (page) => page.evaluate(() => document.documentElement.dataset.nav === 'left'),

  /** True when the left bar is currently open or peeking (so duplicate page controls are hidden). */
  isRailOpen: (page) => page.evaluate(() => {
    const d = document.documentElement.dataset;
    return d.nav === 'left' && (d.railFolded !== 'true' || d.railPeek === 'true');
  }),

  /** Ensure #head (places, Back/Forward, Search/Ask/Settings, #rail-here) is open and clickable.
      No-op in top-bar mode or when the left bar is already open. */
  async show(page) {
    const folded = await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return d.nav === 'left' && d.railFolded === 'true' && d.railPeek !== 'true';
    });
    if (!folded) return;
    const edge = page.locator('#rail-edge');
    if (await edge.isVisible()) await edge.click();
    else await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => {
      const h = document.getElementById('head');
      return Boolean(h && !h.inert && getComputedStyle(h).visibility !== 'hidden' && h.getBoundingClientRect().left >= -1);
    }, undefined, { timeout: 6000 });
  },

  /** Fold the left bar out of sight if it is open or peeking. No-op in top-bar mode. */
  async hide(page) {
    if (!await nav.isRailOpen(page)) return;
    const isFoldedPeek = await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return d.railFolded === 'true' && d.railPeek === 'true';
    });
    if (isFoldedPeek) {
      const vp = page.viewportSize() || { width: 1000, height: 640 };
      await page.mouse.move(Math.round(vp.width * 0.7), Math.round(vp.height * 0.5));
      await page.evaluate(() => {
        if (document.getElementById('head')?.contains(document.activeElement)) document.activeElement.blur();
      });
      await within(page, 120, () => document.documentElement.dataset.railPeek !== 'true');
    }
    if (await nav.isRailOpen(page)) {
      await page.evaluate(() => {
        if (document.activeElement?.tagName === 'IFRAME') document.getElementById('main')?.focus?.();
      });
      await page.keyboard.press('Control+\\');
    }
    await page.waitForFunction(() => {
      const d = document.documentElement.dataset;
      return d.railFolded === 'true' && d.railPeek !== 'true';
    }, undefined, { timeout: 6000 });
  },

  /** Float the folded left bar by resting at the left edge without pinning nav.keep.reader/writing.
      Falls back to nav.show(page) when a selection bar or overlay blocks hover-peek. */
  async peek(page) {
    const folded = await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return d.nav === 'left' && d.railFolded === 'true' && d.railPeek !== 'true';
    });
    if (!folded) return;
    const probe = await page.evaluate(() => ({
      blocked: Boolean(document.querySelector('.selbar:not([hidden]), .near-plate:not([hidden])') || document.body.classList.contains('in-pharos')),
      mac: document.documentElement.classList.contains('desktop-mac'),
    }));
    if (!probe.blocked) {
      const vp = page.viewportSize() || { width: 1280, height: 800 };
      const y = Math.min(Math.round(vp.height * 0.5), 360);
      await page.mouse.move(Math.round(vp.width * 0.5), y);
      await page.mouse.move(probe.mac ? 6 : 2, y);
      const shown = await page.waitForFunction(() => {
        const h = document.getElementById('head');
        return Boolean(document.documentElement.dataset.railPeek === 'true' && h && !h.inert && getComputedStyle(h).visibility !== 'hidden' && h.getBoundingClientRect().left >= -1);
      }, undefined, { timeout: 1500 }).then(() => true, () => false);
      if (shown) return;
    }
    await nav.show(page);
  },

  /** Click a control inside #head (#places, #back, #forward, #to-search, #ask, #to-settings, .wordmark),
      floating the left bar first when it is folded so Reader/Studio keep their layout and margins. */
  async clickHead(page, selector) {
    await nav.peek(page);
    await page.locator(selector).first().click();
  },

  /** Open one of the five places from #places by hash ("#library", "#studio", …) or label ("Library", …). */
  async place(page, hrefOrName) {
    await nav.peek(page);
    if (String(hrefOrName).startsWith('#')) {
      await page.locator(`#places a[href="${hrefOrName}"]`).first().click();
    } else {
      await page.locator('#places a.place').filter({ hasText: exactRe(hrefOrName) }).first().click();
    }
  },

  /** Choose a Library shelf narrowing ("All books", "Being read", "Marked", "Not opened yet",
      "Manuscripts", a collection name, "Your reading", or a waiting-highlights entry). */
  async libraryShow(page, name) {
    const inRail = await page.evaluate(() => {
      const d = document.documentElement.dataset;
      if (d.nav !== 'left' || (d.railFolded === 'true' && d.railPeek !== 'true')) return false;
      const lead = document.querySelector('.page.library:has(.shelf) .lib-lead > h1');
      return Boolean(lead && (getComputedStyle(lead).display === 'none' || lead.getBoundingClientRect().width <= 2));
    });
    if (inRail) {
      await nav.show(page);
      const shelves = page.locator('#rail-here .rh-group').filter({ has: page.locator('.rh-label', { hasText: /^Shelves$/ }) });
      const item = shelves.locator('.rh-item').filter({ hasText: exactRe(name) }).first();
      if (await item.count()) { await item.click(); return; }
      const fallback = page.locator('#rail-here .rh-item').filter({ hasText: exactRe(name) }).first();
      if (await fallback.count()) { await fallback.click(); return; }
    }
    if (name === 'Your reading') {
      await page.locator('.page.library .lib-reading').first().click();
      return;
    }
    await page.getByRole('button', { name: /^Which books/ }).first().click();
    if (name instanceof RegExp) {
      await page.locator('.menu-list button').filter({ hasText: name }).first().click();
    } else {
      const radio = page.getByRole('menuitemradio', { name, exact: true });
      if (await radio.count()) await radio.first().click();
      else await page.locator('.menu-list button', { hasText: name }).first().click();
    }
  },

  /** Choose a Library shelf order. Accepts either the top-bar label ("by author", "last opened first", …)
      or the left-bar label ("Author", "Last opened", …). */
  async libraryOrder(page, name) {
    const lower = String(name).toLowerCase();
    const pair = LIBRARY_ORDER_NAMES.find(([top, left]) => top.toLowerCase() === lower || left.toLowerCase() === lower);
    const topName = pair ? pair[0] : String(name);
    const leftName = pair ? pair[1] : String(name);
    const inRail = await page.evaluate(() => {
      const d = document.documentElement.dataset;
      if (d.nav !== 'left' || (d.railFolded === 'true' && d.railPeek !== 'true')) return false;
      const lead = document.querySelector('.page.library:has(.shelf) .lib-lead > h1');
      return Boolean(lead && (getComputedStyle(lead).display === 'none' || lead.getBoundingClientRect().width <= 2));
    });
    if (inRail) {
      await nav.show(page);
      const group = page.locator('#rail-here .rh-group').filter({ has: page.locator('.rh-label', { hasText: /^Order$/ }) });
      await group.locator('button.rh-item').filter({ hasText: exactRe(leftName) }).first().click();
      return;
    }
    await page.getByRole('button', { name: /^Order/ }).first().click();
    const radio = page.getByRole('menuitemradio', { name: topName, exact: true });
    if (await radio.count()) await radio.first().click();
    else await page.locator('.menu-list button', { hasText: topName }).first().click();
  },

  /** Open the Library's "Add from" menu (whether on the page or adopted into #rail-here) and optionally choose an item. */
  async addFrom(page, item) {
    const inRail = await page.evaluate(() => Boolean(document.querySelector('#rail-here .lib-from, #rail-here .rh-act')));
    if (inRail) await nav.show(page);
    await page.getByRole('button', { name: 'Add from' }).first().click();
    if (item != null) {
      const btn = item instanceof RegExp
        ? page.locator('.menu-list button').filter({ hasText: item }).first()
        : page.locator('.menu-list button', { hasText: item }).first();
      await btn.click();
    }
  },

  /** Switch to one of the five graphs via Settings → Look ("Uranographia", "Cloisonné", … or id "celestial", …). */
  async graph(page, idOrName) {
    const label = GRAPH_NAMES[String(idOrName).toLowerCase()] || String(idOrName);
    const prevHash = await page.evaluate(() => location.hash || '#graph');
    const wasSettings = prevHash.startsWith('#settings');
    const hideIfPeeking = async () => {
      if (await page.evaluate(() => document.documentElement.dataset.railPeek === 'true')) await nav.hide(page);
    };
    if (!wasSettings || (prevHash !== '#settings' && prevHash !== '#settings/look')) {
      await nav.clickHead(page, '#to-settings');
      await page.waitForSelector('.page.settings');
      if (!(await page.locator('.set-graphs [role="radio"]').count())) {
        await nav.settingsSection(page, 'look');
      }
      await page.waitForSelector('.set-graphs [role="radio"]');
    }
    await hideIfPeeking();
    await page.locator('.set-graphs [role="radio"]').filter({ hasText: exactRe(label) }).first().click();
    if (!wasSettings) {
      const target = prevHash.startsWith('#graph') ? prevHash : '#graph';
      if (target === '#graph') {
        await nav.place(page, '#graph');
      } else {
        await page.evaluate(h => { location.hash = h; }, target);
      }
      await page.waitForSelector('.page.graph');
      await hideIfPeeking();
    }
  },

  /** Read the names of all graphs offered in Settings → Look. */
  async graphNames(page) {
    const prevHash = await page.evaluate(() => location.hash || '#graph');
    const wasSettings = prevHash.startsWith('#settings');
    if (!wasSettings || (prevHash !== '#settings' && prevHash !== '#settings/look')) {
      await nav.clickHead(page, '#to-settings');
      await page.waitForSelector('.page.settings');
      if (!(await page.locator('.set-graphs [role="radio"]').count())) {
        await nav.settingsSection(page, 'look');
      }
      await page.waitForSelector('.set-graphs [role="radio"]');
    }
    const names = await page.locator('.set-graphs [role="radio"] .sg-name').allTextContents();
    if (!wasSettings) {
      await page.evaluate(h => { location.hash = h; }, prevHash);
      if (prevHash.startsWith('#graph')) await page.waitForSelector('.page.graph');
    }
    return names;
  },

  /** Open a Graph view or action ("Pictures", "Days", "Legend") from #rail-here or .gfoot. */
  async graphView(page, name) {
    const inRail = await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return d.nav === 'left' && (d.railFolded !== 'true' || d.railPeek === 'true') && Boolean(document.querySelector('#rail-here .rh-item'));
    });
    if (inRail) {
      await nav.show(page);
      await page.locator('#rail-here .rh-item').filter({ hasText: exactRe(name) }).first().click();
      return;
    }
    if (/^pictures$/i.test(name)) await page.locator('.page.graph .gfoot a[href="#graph/pictures"]').click();
    else if (/^days$/i.test(name)) await page.locator('.page.graph .gfoot a[href="#graph/days"]').click();
    else await page.locator('.page.graph .gfoot').getByRole('button', { name }).click();
  },

  /** Open a Settings section ("Look", "Agents", "Archive", "Keys", "About" or its hash id) in #rail-here or .set-nav. */
  async settingsSection(page, idOrLabel) {
    const id = String(idOrLabel).toLowerCase();
    const sel = `a[href="#settings/${id}"]`;
    const navHidden = await page.evaluate(() => {
      const s = document.querySelector('.page.settings > .set-nav');
      return !s || getComputedStyle(s).display === 'none';
    });
    if (navHidden && await nav.isLeft(page)) {
      await nav.show(page);
      const byHref = page.locator(`#rail-here ${sel}`);
      if (await byHref.count()) await byHref.first().click();
      else await page.locator('#rail-here a.rh-item').filter({ hasText: exactRe(idOrLabel) }).first().click();
      return;
    }
    const byHref = page.locator(`.page.settings > .set-nav ${sel}`);
    if (await byHref.count()) await byHref.first().click();
    else await page.locator('.page.settings > .set-nav a').filter({ hasText: exactRe(idOrLabel) }).first().click();
  },

  /** Click a Studio tool ("People", "Notes", "Days", "Sources", "Versions", "Questions", "Export", "All projects")
      whether it stands in #rail-here or on the Studio page. */
  async studioTool(page, name) {
    if (await nav.isRailOpen(page)) {
      const item = page.locator('#rail-here.is-studio .rh-pinned .rh-item').filter({ hasText: exactRe(name) }).first();
      if (await item.count()) { await item.click(); return; }
    }
    await page.locator('#main .tb-ways, #main .sh-tools, #main .sh-works, #main .read-foot')
      .locator('a, button').filter({ hasText: exactRe(name) }).first().click();
  },

  /** Open a Reader chapter by title, using #rail-here when the left bar is open or .read-foot Contents otherwise. */
  async readerChapter(page, title) {
    if (await nav.isRailOpen(page)) {
      const contentsTab = page.locator('#rail-here .rh-tabs').getByRole('tab', { name: 'Contents', exact: true });
      if (await contentsTab.count()) await contentsTab.click();
      await page.locator('#rail-here .rh-ch', { hasText: title }).first().click();
      return;
    }
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    await page.locator('.page-panel .pp-row.chapter', { hasText: title }).first().click();
  },

  /** Locator for a Reader panel tab ("Contents", "Notes", "Marks", "Bookmarks") scoped to .page-panel
      so it never collides with #rail-here's tablist. */
  readerPanelTab: (page, name) => page.locator('.page-panel').getByRole('tab', { name, exact: true }),

  /** Locator for the Notes column (.nt-col), whether adopted into #rail-here or standing inside #main .nts. */
  notesCol: (page) => page.locator('#rail-here.is-notes > .nt-col, #main .nts > .nt-col').first(),
};
