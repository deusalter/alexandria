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
    const res = await fetch(`${baseUrl}/api/health`, { headers, signal: AbortSignal.timeout(1500) });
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

export async function startRealServer({ archiveDir, port = 0, keepArchive = false } = {}) {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error('app/server/index.mjs does not exist yet');
  }
  const ownsArchive = !archiveDir && !keepArchive;
  const dir = archiveDir || fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-archive-'));
  let chosenPort = port;
  const proc = spawn(process.execPath, [SERVER_ENTRY, '--archive', dir, '--port', String(chosenPort)], {
    cwd: REPO_ROOT,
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
    new Promise((r) => setTimeout(() => r(null), 8000)),
    new Promise((r) => proc.once('exit', () => r(null))),
  ]);
  if (!started || !started.port || !started.token) {
    proc.kill();
    throw new Error(`Server did not start: ${stderr}`);
  }
  chosenPort = started.port;
  const token = started.token;
  const baseUrl = `http://127.0.0.1:${chosenPort}`;
  const authUrl = `${baseUrl}/?token=${encodeURIComponent(token)}`;
  const headers = { 'X-Alexandria-Token': token };
  const deadline = Date.now() + 8000;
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
          return startRealServer({ archiveDir: dir, port: chosenPort, keepArchive: !ownsArchive });
        },
      };
    }
    await new Promise(r => setTimeout(r, 150));
  }
  proc.kill();
  throw new Error(`Timed out waiting for server at ${baseUrl}. stderr: ${stderr}`);
}

export async function launchBrowser() {
  return chromium.launch({
    channel: 'msedge',
    headless: true,
    args: [
      ...(process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--hide-scrollbars',
    ],
  });
}

export function createRunner() {
  let failed = 0;
  return {
    async check(name, fn) {
      try {
        await fn();
        console.log(`PASS ${name}`);
      } catch (err) {
        failed++;
        console.log(`FAIL ${name} — ${err && err.message ? err.message : String(err)}`);
      }
    },
    finish() {
      console.log(`failed: ${failed}`);
      return failed;
    },
  };
}
