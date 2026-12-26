// Shared Playwright harness and minimal EPUB fixture generator for app/tests/ui-*.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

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
    <dc:date>${year}</dc:date>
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

export async function authenticateContext(ctx, srv) {
  if (!srv || !srv.token) return;
  const payload = { token: srv.token, origin: srv.baseUrl };
  await ctx.addInitScript(({ token, origin }) => {
    if (window.location.origin === origin) {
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

export async function startRealServer({ archiveDir, port = 0, keepArchive = false, env = process.env } = {}) {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error('app/server/index.mjs does not exist yet');
  }
  const ownsArchive = !archiveDir && !keepArchive;
  const dir = archiveDir || fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-archive-'));
  let chosenPort = port;
  const proc = spawn(process.execPath, [SERVER_ENTRY, '--archive', dir, '--port', String(chosenPort)], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
        async restart() {
          if (proc.exitCode === null) {
            proc.kill();
            await new Promise(r => proc.once('exit', r));
          }
          return startRealServer({ archiveDir: dir, port: chosenPort, keepArchive: !ownsArchive, env });
        },
      };
    }
    await new Promise(r => setTimeout(r, 150));
  }
  proc.kill();
  throw new Error(`Timed out waiting for server at ${baseUrl}. stderr: ${stderr}`);
}

// GitHub's machines draw without a graphics card and run several suites at once, so a page can take many times longer
// there. A wait ends as soon as what it waits for is there, so a longer limit costs a passing check nothing.
const PATIENCE = 20000;
export const patient = (ms) => (process.env.CI ? Math.max(ms, PATIENCE) : ms);
async function bePatient(browser) {
  const page = await browser.newPage();
  for (const thing of [page, page.mainFrame(), page.locator('html')]) {
    const kind = Object.getPrototypeOf(thing); if (kind.patient) continue; kind.patient = true;
    for (const name of Object.getOwnPropertyNames(kind)) {
      if (!/^(waitFor|click|dblclick|fill|press|hover|focus|check|type|goto|reload|selectOption|setInputFiles|innerText|textContent|inputValue|getAttribute)/.test(name) || typeof kind[name] !== 'function') continue;
      const plain = kind[name];
      kind[name] = function (...args) { return plain.apply(this, args.map((a) => (a && Object.getPrototypeOf(a) === Object.prototype && a.timeout > 0 ? { ...a, timeout: patient(a.timeout) } : a))); };
    }
  }
  await page.close();
  return browser;
}

// A refusal set up while a page is open is in force only when the page's own process has heard of it, and a busy page hears
// late: what it asks for at once still goes to the server, and the check then waits for something that never comes. So
// page.route() returns when a question of ours no longer reaches the server.
const inForce = new WeakSet(), PROBE = '/ui/index.html?is-it-in-force';
async function routeInForce(browser) {
  const page = await browser.newPage(), kind = Object.getPrototypeOf(page), plain = kind.route, all = kind.unrouteAll;
  await page.close();
  if (plain.inForce) return browser;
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
  return browser;
}

// The browser draws a note or a row of a long list only once it knows that it is in sight (content-visibility). Asked for its words
// in the moment it came, it says that there are none. Something in sight that has words is asked again until it says them.
async function wordsOnceDrawn(browser) {
  const page = await browser.newPage(), kind = Object.getPrototypeOf(page.locator('body')), plain = kind.innerText;
  await page.close();
  if (plain.onceDrawn) return;
  kind.innerText = async function (...args) {
    for (let i = 0; ; i++) {
      const said = await plain.apply(this, args);
      if (said.trim() || i === 20 || !await this.evaluate((e) => !!e.textContent.trim() && e.checkVisibility() && getComputedStyle(e).fontSize !== '0px', null, ...args).catch(() => false)) return said;
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  kind.innerText.onceDrawn = true;
}

export async function launchBrowser({ args = [] } = {}) {
  const browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS ? undefined : 'msedge', // there, the small browser ci.yml installs
    headless: true,
    args: [
      ...(process.platform === 'win32' && !process.env.ALEX_TEST_NO_GPU ? ['--enable-gpu', '--use-angle=d3d11'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--hide-scrollbars', ...args,
    ],
  });
  await routeInForce(browser);
  await wordsOnceDrawn(browser);
  return process.env.CI ? bePatient(browser) : browser;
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
  '#discovery',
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
export async function waitForCondition(fn, message, timeoutMs = 6000, intervalMs = 50) {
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
