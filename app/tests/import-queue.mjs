import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';
import { enterArchiveRequest, withExclusiveArchiveAccess } from '../server/archive-gate.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';

let failed = 0;
let activeToken = '';

const rawFetch = globalThis.fetch;
const fetch = (url, init = {}) => {
  const headers = new Headers(init.headers || {});
  if (activeToken && !headers.has('X-Alexandria-Token')) {
    headers.set('X-Alexandria-Token', activeToken);
  }
  return rawFetch(url, { ...init, headers });
};

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function bootServer(archiveDir) {
  const srv = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
  activeToken = srv.token || '';
  return { ...srv, baseUrl: `http://127.0.0.1:${srv.port}` };
}

async function apiJson(baseUrl, method, reqPath, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

function evalCorpus(code) {
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

function buildEpub({ title, author, body }) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'utf8'
  ));
  zip.addFile('OEBPS/content.opf', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language><dc:identifier id="bookid">urn:uuid:${crypto.randomUUID()}</dc:identifier></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>`,
    'utf8'
  ));
  zip.addFile('OEBPS/ch1.xhtml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1</title></head><body><h1>Chapter 1</h1><p>${body}</p></body></html>`,
    'utf8'
  ));
  return zip.toBuffer();
}

function buildDocx({ title, author, body }) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    'utf8'
  ));
  zip.addFile('_rels/.rels', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'utf8'
  ));
  zip.addFile('docProps/core.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator></cp:coreProperties>`,
    'utf8'
  ));
  zip.addFile('word/document.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${title}</w:t></w:r></w:p><w:p><w:r><w:t>${body}</w:t></w:r></w:p></w:body></w:document>`,
    'utf8'
  ));
  return zip.toBuffer();
}

function buildMinimalPdf(title, text) {
  const esc = (s) => String(s).replace(/[\\()]/g, '\\$&');
  const stream = `BT /F1 18 Tf 72 720 Td (${esc(title)}) Tj 0 -30 Td /F1 12 Tf (${esc(text)}) Tj ET`;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(stream, 'latin1')} >> stream\n${stream}\nendstream endobj`,
    `6 0 obj << /Title (${esc(title)}) /Author (PDF Author) >> endobj`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${obj}\n`;
  }
  const xrefOff = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer << /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOff}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function buildSolidPng(width, height, r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      const off = y * stride + 1 + x * 3;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function waitFor(predicate, timeoutMs = 20_000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for queue state.');
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-queue-test-'));
  let srv = null;

  try {
    srv = await bootServer(tmpArchive);

    // 1. Unified POST /api/import handles EPUB, DOCX, Markdown, HTML, plain text (and PDF when pdf.mjs is present)
    let epubWorkId = '';
    let epubAddedAt = '';
    await check('POST /api/import imports all available supported formats synchronously', async () => {
      let hasPdf = false;
      try {
        const mod = await import('../server/import/pdf.mjs');
        hasPdf = typeof mod.importPdfBuffer === 'function';
      } catch {
        hasPdf = false;
      }

      const samples = [
        { name: 'voyage.epub', fmt: 'epub', buf: buildEpub({ title: 'Northern Voyage', author: 'Clara North', body: 'The compass needle settled toward magnetic north at dusk.' }) },
        ...(hasPdf ? [{ name: 'report.pdf', fmt: 'pdf', buf: buildMinimalPdf('Arctic Paper', 'Glacial ice shelves advance slowly across the coastal plain.') }] : []),
        { name: 'memoir.docx', fmt: 'docx', buf: buildDocx({ title: 'Harbour Memoir', author: 'Tomas Bell', body: 'Lanterns hung from every bollard along the stone quay.' }) },
        { name: 'notes.md', fmt: 'md', buf: Buffer.from('---\ntitle: Tidal Notes - Maya Lin\nauthor: Maya Lin\n---\n\n# Spring Tides\n\n### Neap\n\nLow water at dusk.\n\n### Spring\n\nHigh water reached the upper wall before noon.\n', 'utf8') },
        { name: 'essay.html', fmt: 'html', buf: Buffer.from('<!doctype html><html><head><title>Soundings</title><meta name="author" content="Jules Verne"></head><body><h1>Soundings</h1><p>Lead weights struck chalk at forty fathoms.</p></body></html>', 'utf8') },
        { name: 'journal.txt', fmt: 'txt', buf: Buffer.from('Chapter 1: Departure\n\nWe weighed anchor as the fog lifted from the outer bar.\n', 'utf8') },
      ];

      for (const s of samples) {
        const res = await fetch(`${srv.baseUrl}/api/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-filename': s.name },
          body: s.buf,
        });
        assert.equal(res.status, 200, `Expected 200 importing ${s.name}, got ${res.status}`);
        const data = await res.json();
        assert.ok(data.work && data.work.id, `Missing work for ${s.name}`);
        assert.equal(data.work.sourceFormat, s.fmt);
        assert.ok(Array.isArray(data.texts) && data.texts.length >= 1);
        assert.ok(Math.abs(Date.now() - Date.parse(data.work.addedAt)) < 60000, `The moment it came is not kept: ${data.work.addedAt}`);
        if (s.fmt === 'epub') { epubWorkId = data.work.id; epubAddedAt = data.work.addedAt; }
        if (s.fmt === 'md') {
          assert.equal(data.work.title, 'Tidal Notes');
          // Verify lone H1 followed directly by H3s (no H2 between) is preserved in TOC when frontmatter title differs!
          assert.ok(JSON.stringify(data.work.toc).includes('Spring Tides'), 'Lone H1 before H3s must not be dropped');
        }
      }

      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`)).text());
      assert.equal(A.works.length, samples.length);
    });

    // 2. Non-blocking queue + SSE events + duplicates (same -> replace / keep-both) + failures under 90 chars
    let persistedQueueIds = [];
    await check('Queue processes non-blocking, streams SSE, handles duplicates and plain errors without pausing', async () => {
      // Edit Northern Voyage so we verify Replace preserves user edits and annotations
      const patchRes = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(epubWorkId)}`, {
        note: 'Keep this personal note during replace.',
        tags: ['arctic'],
      });
      assert.equal(patchRes.status, 200);

      // Connect SSE stream
      const sseController = new AbortController();
      const sseEvents = [];
      const sseRes = await fetch(`${srv.baseUrl}/api/import/events`, { signal: sseController.signal });
      assert.equal(sseRes.status, 200);
      assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));

      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      const readLoop = (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            sseBuf += decoder.decode(value, { stream: true });
            const chunks = sseBuf.split('\n\n');
            sseBuf = chunks.pop() || '';
            for (const c of chunks) {
              const evMatch = c.match(/^event:\s*(.+)$/m);
              const dataMatch = c.match(/^data:\s*(.+)$/m);
              if (evMatch && dataMatch) {
                sseEvents.push({ event: evMatch[1].trim(), data: JSON.parse(dataMatch[1]) });
              }
            }
          }
        } catch {
          // aborted at end of check
        }
      })();

      try {
        // Enqueue: (a) duplicate by title+author, (b) bad unsupported file, (c) corrupt epub, (d) valid new book
        const dupMd = Buffer.from('---\ntitle: Northern Voyage\nauthor: Clara North\n---\n\n# Revised Chapter\n\nUpdated text for the voyage.\n', 'utf8');
        const freshMd = Buffer.from('---\ntitle: Southern Reef (Cruz, Elena)\nauthor: Elena Cruz\n---\n\n# Atoll\n\nCoral heads glowed amber beneath clear water.\n', 'utf8');

        const enqueue = async (filename, buf) => {
          const r = await fetch(`${srv.baseUrl}/api/import/queue`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'x-filename': filename },
            body: buf,
          });
          assert.equal(r.status, 202, `Expected 202 for ${filename}, got ${r.status}`);
          return (await r.json()).item;
        };

        const itemDup = await enqueue('northern-voyage-copy.md', dupMd);
        const itemBad = await enqueue('secret-photo-991.xyz', Buffer.from('binary garbage', 'utf8'));
        const itemCorrupt = await enqueue('broken-book-777.epub', Buffer.from('not a valid zip file', 'utf8'));
        const itemFresh = await enqueue('southern-reef.md', freshMd);

        // Server stays responsive while queue runs (generous limit catches a hang/block)
        const healthStart = Date.now();
        const health = await apiJson(srv.baseUrl, 'GET', '/api/health');
        assert.equal(health.status, 200);
        assert.ok(Date.now() - healthStart < 15_000, 'Server blocked during import queue');

        // Wait for all 4 items to reach terminal states without stopping for duplicates or failures
        const finalList = await waitFor(async () => {
          const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
          const map = new Map(res.json.items.map((x) => [x.id, x]));
          const allDone = [itemDup.id, itemBad.id, itemCorrupt.id, itemFresh.id].every((id) => {
            const st = map.get(id)?.state;
            return st && st !== 'waiting' && st !== 'reading';
          });
          return allDone ? res.json.items : null;
        });

        // Order is newest last
        assert.deepEqual(
          finalList.map((x) => x.id),
          [itemDup.id, itemBad.id, itemCorrupt.id, itemFresh.id]
        );

        const dupState = finalList.find((x) => x.id === itemDup.id);
        assert.equal(dupState.state, 'same');
        assert.equal(dupState.same, epubWorkId);

        const badState = finalList.find((x) => x.id === itemBad.id);
        assert.equal(badState.state, 'failed');
        assert.ok(badState.error && badState.error.length < 90, `Error too long: ${badState.error}`);
        assert.ok(!badState.error.includes('secret-photo-991.xyz'), `Error must not repeat filename: ${badState.error}`);

        const corruptState = finalList.find((x) => x.id === itemCorrupt.id);
        assert.equal(corruptState.state, 'failed');
        assert.ok(corruptState.error && corruptState.error.length < 90);
        assert.ok(!corruptState.error.includes('broken-book-777.epub'));

        const freshState = finalList.find((x) => x.id === itemFresh.id);
        assert.equal(freshState.state, 'done');
        assert.equal(freshState.work.title, 'Southern Reef');

        // Verify SSE received snapshot + item updates (wait briefly for SSE stream chunk delivery)
        await waitFor(
          () =>
            sseEvents.some((e) => e.event === 'snapshot') &&
            sseEvents.some((e) => e.event === 'item' && e.data.item.id === itemFresh.id && e.data.item.state === 'done'),
          5000
        );

        // Act on duplicate: Replace preserves user note & tags on epubWorkId
        const repRes = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(itemDup.id)}`, { action: 'replace' });
        assert.equal(repRes.status, 200);
        const replaced = await waitFor(async () => {
          const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
          const cur = res.json.items.find((x) => x.id === itemDup.id);
          return cur && cur.state === 'done' ? cur : null;
        });
        assert.equal(replaced.work.id, epubWorkId);
        assert.equal(replaced.work.note, 'Keep this personal note during replace.');
        assert.deepEqual(replaced.work.tags, ['arctic']);
        assert.equal(replaced.work.addedAt, epubAddedAt, 'A replaced book has a new place in the order they came');

        // Enqueue exact-file duplicate of Southern Reef and choose keep-both
        const dup2 = await enqueue('southern-reef-second.md', freshMd);
        const dup2Same = await waitFor(async () => {
          const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
          const cur = res.json.items.find((x) => x.id === dup2.id);
          return cur && cur.state === 'same' ? cur : null;
        });
        assert.equal(dup2Same.same, freshState.work.id);

        const kbRes = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(dup2.id)}`, { action: 'keep-both' });
        assert.equal(kbRes.status, 200);
        const kept = await waitFor(async () => {
          const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
          const cur = res.json.items.find((x) => x.id === dup2.id);
          return cur && cur.state === 'done' ? cur : null;
        });
        assert.notEqual(kept.work.id, freshState.work.id);

        // Retry failed item works cleanly (transitions back to failed) and dismiss removes it
        const retryRes = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(itemBad.id)}`, { action: 'retry' });
        assert.equal(retryRes.status, 200);
        const failedAgain = await waitFor(async () => {
          const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
          const cur = res.json.items.find((x) => x.id === itemBad.id);
          return cur && cur.state === 'failed' ? cur : null;
        });
        assert.equal(failedAgain.retryable, false, 'a permanently unreadable file is marked non-retryable');

        const disRes = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(itemBad.id)}`, { action: 'dismiss' });
        assert.equal(disRes.status, 200);
        const afterDismiss = await apiJson(srv.baseUrl, 'GET', '/api/import');
        assert.equal(afterDismiss.json.items.some((x) => x.id === itemBad.id), false);
        persistedQueueIds = afterDismiss.json.items.map((x) => x.id);
      } finally {
        sseController.abort();
        await readLoop;
      }
    });

    // 3. Cancel-all cancels waiting items & queue persists across server reload
    await check('POST /api/import/cancel-all cancels waiting items and queue survives reload', async () => {
      // Restart server first and verify persisted queue
      await srv.close();
      closeImportQueue(tmpArchive);
      srv = await bootServer(tmpArchive);

      const reloaded = await apiJson(srv.baseUrl, 'GET', '/api/import');
      assert.equal(reloaded.status, 200);
      assert.deepEqual(reloaded.json.items.map((x) => x.id), persistedQueueIds);

      // Enqueue a burst of 8 files and immediately cancel-all waiting
      const enqueued = [];
      for (let i = 1; i <= 8; i++) {
        const res = await fetch(`${srv.baseUrl}/api/import?queue=1`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-filename': `burst-${i}.md` },
          body: Buffer.from(`# Burst Book ${i}\n\nParagraph for burst book number ${i}.\n`, 'utf8'),
        });
        assert.equal(res.status, 202);
        enqueued.push((await res.json()).item);
      }

      const cancelAllRes = await apiJson(srv.baseUrl, 'POST', '/api/import/cancel-all', {});
      assert.equal(cancelAllRes.status, 200);
      assert.ok(cancelAllRes.json.cancelled >= 1, `Expected at least 1 waiting item cancelled, got ${cancelAllRes.json.cancelled}`);

      const settled = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const map = new Map(res.json.items.map((x) => [x.id, x]));
        const ready = enqueued.every((e) => {
          const st = map.get(e.id)?.state;
          return st && st !== 'waiting' && st !== 'reading';
        });
        return ready ? map : null;
      });
      const cancelledItem = enqueued.map((e) => settled.get(e.id)).find((x) => x && x.state === 'cancelled');
      assert.ok(cancelledItem, 'Expected at least one burst item to end in cancelled state');
      const retryCancelled = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(cancelledItem.id)}`, { action: 'retry' });
      assert.equal(retryCancelled.status, 200);
      const retriedDone = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === cancelledItem.id);
        return cur && cur.state === 'done' ? cur : null;
      });
      assert.ok(retriedDone.work && retriedDone.work.id);
    });

    // 4. Folder queue defaults collection to folder basename and rejects traversal
    await check('Folder queue imports supported files with folder collection and rejects outside paths', async () => {
      const folderDir = path.join(tmpArchive, 'inbox', 'Field Papers');
      await fs.mkdir(folderDir, { recursive: true });
      await fs.writeFile(path.join(folderDir, '.hidden.md'), '# Hidden\n\nIgnored.\n', 'utf8');
      await fs.writeFile(path.join(folderDir, 'glacier.md'), '---\ntitle: Glacier Log\nauthor: Nora Ice\n---\n\n# Day 1\n\nBlue crevasses opened along the moraine.\n', 'utf8');
      await fs.writeFile(path.join(folderDir, 'wind.txt'), 'Chapter 1: Wind\n\nKatabatic gusts swept down the valley.\n', 'utf8');

      // Outside-archive path is rejected
      const evil = await apiJson(srv.baseUrl, 'POST', '/api/import/queue', { folder: '../outside' });
      assert.equal(evil.status, 403);

      const qRes = await apiJson(srv.baseUrl, 'POST', '/api/import/queue', { folder: 'inbox/Field Papers' });
      assert.equal(qRes.status, 202);
      assert.equal(qRes.json.collection, 'Field Papers');
      assert.equal(qRes.json.total, 2);

      const ids = qRes.json.items.map((x) => x.id);
      const doneItems = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const found = ids.map((id) => res.json.items.find((x) => x.id === id));
        return found.every((x) => x && x.state === 'done') ? found : null;
      });
      for (const item of doneItems) {
        assert.deepEqual(item.work.collections, ['Field Papers']);
      }
    });

    // 5. PUT/DELETE /api/works/:id/cover (trash old cover, read dimensions) and PATCH binding
    await check('PUT/DELETE /api/works/:id/cover and PATCH binding work and trash replaced covers', async () => {
      const png1 = buildSolidPng(120, 180, 130, 42, 48); // deep crimson
      const png2 = buildSolidPng(160, 240, 38, 76, 112); // deep slate blue

      const put1 = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(epubWorkId)}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: png1,
      });
      assert.equal(put1.status, 200);
      const w1 = (await put1.json()).work;
      assert.deepEqual(w1.cover, { file: 'cover.png', width: 120, height: 180 });
      assert.match(w1.spineColor, /^#[0-9a-f]{6}$/);

      // GET cover returns the uploaded bytes
      const get1 = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(epubWorkId)}/cover`);
      assert.equal(get1.status, 200);
      assert.equal(Buffer.from(await get1.arrayBuffer()).length, png1.length);

      // Replace cover -> old cover moves to trash/covers/
      const put2 = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(epubWorkId)}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: png2,
      });
      assert.equal(put2.status, 200);
      const w2 = (await put2.json()).work;
      assert.deepEqual(w2.cover, { file: 'cover.png', width: 160, height: 240 });
      const trashedCovers1 = await fs.readdir(path.join(tmpArchive, 'trash', 'covers'));
      assert.equal(trashedCovers1.length, 1);

      // Reject non-image cover upload
      const badCover = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(epubWorkId)}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/svg+xml' },
        body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8'),
      });
      assert.equal(badCover.status, 400);

      // PATCH binding accepts 'cloth' / 'picture' and rejects invalid values
      const bindCloth = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(epubWorkId)}`, { binding: 'cloth' });
      assert.equal(bindCloth.status, 200);
      assert.equal(bindCloth.json.work.binding, 'cloth');

      const bindBad = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(epubWorkId)}`, { binding: 'leather' });
      assert.equal(bindBad.status, 400);

      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`)).text());
      const corpusWork = A.works.find((w) => w.id === epubWorkId);
      assert.equal(corpusWork.binding, 'cloth');
      assert.deepEqual({ ...corpusWork.cover }, { file: 'cover.png', width: 160, height: 240 });

      // DELETE cover moves current cover to trash/covers/ and clears meta.cover
      const delCover = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(epubWorkId)}/cover`);
      assert.equal(delCover.status, 200);
      assert.equal(delCover.json.work.cover, undefined);
      const trashedCovers2 = await fs.readdir(path.join(tmpArchive, 'trash', 'covers'));
      assert.equal(trashedCovers2.length, 2);

      const getMissing = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(epubWorkId)}/cover`);
      assert.equal(getMissing.status, 404);
    });

    // 6. Regressions: Replace trashes earlier source & keeps chosen cover, re-import keeps chosen cover,
    //    folder/path imports preserve local pictures, and cancel during large write never lies.
    await check('Replace trashes previous source, re-import keeps custom cover, folder/path keep local images, mid-write cancel is truthful', async () => {
      const customPng = buildSolidPng(140, 210, 44, 92, 68);

      // (a) Replace moves earlier source file to trash/replaced/ and preserves chosen PNG cover
      const origMd = Buffer.from('---\ntitle: My Long Journey\nauthor: Ada Writer\n---\n\n# First\n\nORIGINAL FIRST EDITION text here.\n', 'utf8');
      const revMd = Buffer.from('---\ntitle: My Long Journey\nauthor: Ada Writer\n---\n\n# Revised\n\nREVISED SECOND EDITION text here.\n', 'utf8');

      const qA = await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'a.md' },
        body: origMd,
      });
      assert.equal(qA.status, 202);
      const itemA = (await qA.json()).item;
      const doneA = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === itemA.id);
        return cur && cur.state === 'done' ? cur : null;
      });
      const journeyId = doneA.work.id;

      const putJourneyCover = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(journeyId)}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: customPng,
      });
      assert.equal(putJourneyCover.status, 200);

      const qB = await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'b.md' },
        body: revMd,
      });
      assert.equal(qB.status, 202);
      const itemB = (await qB.json()).item;
      await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === itemB.id);
        return cur && cur.state === 'same' ? cur : null;
      });

      const repB = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(itemB.id)}`, { action: 'replace' });
      assert.equal(repB.status, 200);
      const doneB = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === itemB.id);
        return cur && cur.state === 'done' ? cur : null;
      });
      assert.deepEqual(doneB.work.cover, { file: 'cover.png', width: 140, height: 210 });
      const getJourneyCover = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(journeyId)}/cover`);
      assert.equal(getJourneyCover.status, 200);
      assert.deepEqual(Buffer.from(await getJourneyCover.arrayBuffer()), customPng);

      const trashedReplaced = await fs.readdir(path.join(tmpArchive, 'trash', 'replaced'));
      const origTrashName = trashedReplaced.find((f) => f.includes(journeyId) && f.endsWith('source.md'));
      assert.ok(origTrashName, `Expected original source.md in trash/replaced/, found: ${trashedReplaced.join(', ')}`);
      const trashedBytes = await fs.readFile(path.join(tmpArchive, 'trash', 'replaced', origTrashName), 'utf8');
      assert.ok(trashedBytes.includes('ORIGINAL FIRST EDITION'));

      // A file you put in a book's folder, and the old details, go to the trash and are not deleted.
      await fs.mkdir(path.join(tmpArchive, 'books', journeyId, 'mine'), { recursive: true });
      await fs.writeFile(path.join(tmpArchive, 'books', journeyId, 'mine', 'thoughts.txt'), 'KEEP-THESE-WORDS');
      const qAgain = await (await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'c.md' },
        body: origMd,
      })).json();
      const stateOf = (id, state) => waitFor(async () => (await apiJson(srv.baseUrl, 'GET', '/api/import')).json.items.find((x) => x.id === id && x.state === state) || null);
      await stateOf(qAgain.item.id, 'same');
      assert.equal((await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(qAgain.item.id)}`, { action: 'replace' })).status, 200);
      await stateOf(qAgain.item.id, 'done');
      const kept = (await fs.readdir(path.join(tmpArchive, 'trash', 'replaced'), { recursive: true })).map((f) => f.split(path.sep).join('/'));
      const mine = kept.find((f) => f.endsWith('/mine/thoughts.txt'));
      assert.ok(mine, kept.join(', '));
      assert.equal(await fs.readFile(path.join(tmpArchive, 'trash', 'replaced', mine), 'utf8'), 'KEEP-THESE-WORDS');
      assert.ok(kept.includes(mine.replace('mine/thoughts.txt', 'meta.json')), 'the old details are kept');

      // (b) Re-importing an EPUB with its own cover preserves a user-chosen cover
      const epubWithCoverZip = new AdmZip(buildEpub({ title: 'Cover Keep Test', author: 'Sam Keeper', body: 'Book text.' }));
      const builtInPng = buildSolidPng(80, 120, 180, 50, 50);
      epubWithCoverZip.addFile('OEBPS/cover.png', builtInPng);
      const origOpf = epubWithCoverZip.readAsText('OEBPS/content.opf');
      const opfWithCover = origOpf
        .replace('</metadata>', '<meta name="cover" content="cover-img"/></metadata>')
        .replace('</manifest>', '<item id="cover-img" href="cover.png" media-type="image/png" properties="cover-image"/></manifest>');
      epubWithCoverZip.updateFile('OEBPS/content.opf', Buffer.from(opfWithCover, 'utf8'));
      const coverEpubBuf = epubWithCoverZip.toBuffer();

      const imp1 = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/epub+zip', 'x-filename': 'cover-keep.epub' },
        body: coverEpubBuf,
      });
      assert.equal(imp1.status, 200);
      const keepId = (await imp1.json()).work.id;

      const putKeep = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(keepId)}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: customPng,
      });
      assert.equal(putKeep.status, 200);

      const imp2 = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/epub+zip', 'x-filename': 'cover-keep.epub' },
        body: coverEpubBuf,
      });
      assert.equal(imp2.status, 200);
      const imp2Work = (await imp2.json()).work;
      assert.deepEqual(imp2Work.cover, { file: 'cover.png', width: 140, height: 210 });
      const getKeepCover = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(keepId)}/cover`);
      assert.equal(getKeepCover.status, 200);
      assert.deepEqual(Buffer.from(await getKeepCover.arrayBuffer()), customPng);

      // (c) Folder queue and local-path import preserve local images for both Markdown and HTML
      const picDir = path.join(tmpArchive, 'inbox', 'Illustrated');
      await fs.mkdir(picDir, { recursive: true });
      await fs.writeFile(path.join(picDir, 'pic.png'), customPng);
      await fs.writeFile(path.join(picDir, 'doc.md'), '---\ntitle: Illustrated MD\nauthor: Lena Art\n---\n\n# Plate\n\n![a picture](pic.png)\n\nCaption text.\n', 'utf8');
      await fs.writeFile(path.join(picDir, 'page.html'), '<!doctype html><html><head><title>Illustrated HTML</title><meta name="author" content="Lena Art"></head><body><h1>Plate</h1><p><img src="pic.png" alt="a picture"></p></body></html>', 'utf8');

      const qFolder = await apiJson(srv.baseUrl, 'POST', '/api/import/queue', { folder: 'inbox/Illustrated' });
      assert.equal(qFolder.status, 202);
      const folderDone = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const found = qFolder.json.items.map((it) => res.json.items.find((x) => x.id === it.id));
        return found.every((x) => x && x.state === 'done') ? found : null;
      });
      for (const it of folderDone) {
        const assetsDir = path.join(tmpArchive, 'books', it.work.id, 'assets');
        const assets = await fs.readdir(assetsDir);
        assert.ok(assets.length >= 1, `Expected local image copied to assets/ for ${it.filename}`);
      }

      // Also verify sync POST /api/import { path } copies local image
      const pathDir = path.join(tmpArchive, 'inbox', 'PathPics');
      await fs.mkdir(pathDir, { recursive: true });
      await fs.writeFile(path.join(pathDir, 'fig.png'), customPng);
      await fs.writeFile(path.join(pathDir, 'single.md'), '---\ntitle: Single Path Pic\nauthor: Pat Local\n---\n\n# View\n\n![fig](fig.png)\n', 'utf8');
      const syncPathRes = await apiJson(srv.baseUrl, 'POST', '/api/import', { path: 'inbox/PathPics/single.md' });
      assert.equal(syncPathRes.status, 200);
      const syncAssets = await fs.readdir(path.join(tmpArchive, 'books', syncPathRes.json.work.id, 'assets'));
      assert.ok(syncAssets.length >= 1, 'Expected local image copied on sync path import');

      // (d) Cancel during a large 500-chapter write never reports cancelled while leaving a book on disk
      const hugeChapters = Array.from({ length: 500 }, (_, i) => `# Chapter ${i + 1}\n\nParagraph text for chapter ${i + 1} with enough words.\n`).join('\n');
      const hugeMd = Buffer.from(`---\ntitle: Huge Cancelled Tome\nauthor: Slow Scribe\n---\n\n${hugeChapters}`, 'utf8');
      const qHuge = await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'huge.md' },
        body: hugeMd,
      });
      assert.equal(qHuge.status, 202);
      const hugeItem = (await qHuge.json()).item;
      await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === hugeItem.id);
        return cur && cur.state !== 'waiting' ? cur : null;
      }, 5000);
      const cancelHuge = await apiJson(srv.baseUrl, 'POST', `/api/import/${encodeURIComponent(hugeItem.id)}`, { action: 'cancel' });
      assert.equal(cancelHuge.status, 200);
      const finalHuge = cancelHuge.json.item;
      let hugeExists = false;
      try {
        await fs.stat(path.join(tmpArchive, 'books', 'w-huge-cancelled-tome'));
        hugeExists = true;
      } catch {
        hugeExists = false;
      }
      if (finalHuge.state === 'cancelled') {
        assert.equal(hugeExists, false, 'Cancelled import must not leave books/w-huge-cancelled-tome on disk');
      } else {
        assert.equal(finalHuge.state, 'done', `Unexpected post-cancel state: ${finalHuge.state}`);
        assert.equal(hugeExists, true);
      }
    });

    // 7. Large-batch queue behavior: cancel-all { dismiss: true }, crash-after-write recovery, compact queue JSON
    await check('cancel-all { dismiss: true } removes cancelled items in one write, crash-after-write recovers as done (not same), and queue JSON trims toc/calibreMeta', async () => {
      // (a) cancel-all with dismiss: true removes all waiting items in a single write
      const batchDir = path.join(tmpArchive, 'inbox', 'BulkCancel');
      await fs.mkdir(batchDir, { recursive: true });
      for (let i = 0; i < 25; i++) {
        await fs.writeFile(
          path.join(batchDir, `cancel-book-${i}.md`),
          `---\ntitle: Cancel Volume ${i}\nauthor: Bulk Author ${i}\n---\n\n# One\n\nText ${i}.\n`,
          'utf8'
        );
      }
      const beforeItems = (await apiJson(srv.baseUrl, 'GET', '/api/import')).json.items.length;
      const enq = await apiJson(srv.baseUrl, 'POST', '/api/import/queue', { folder: 'inbox/BulkCancel' });
      assert.equal(enq.status, 202);
      const enqIds = new Set(enq.json.items.map((x) => x.id));
      const cancelDis = await apiJson(srv.baseUrl, 'POST', '/api/import/cancel-all', {
        includeReading: true,
        dismiss: true,
      });
      assert.equal(cancelDis.status, 200);
      assert.ok(cancelDis.json.cancelled >= 1, 'Expected at least 1 item cancelled');
      assert.ok(cancelDis.json.dismissed >= cancelDis.json.cancelled, 'All cancelled items (including prior cancelled) must be dismissed');
      assert.equal(
        cancelDis.json.items.some((x) => x.state === 'cancelled' || (enqIds.has(x.id) && x.state === 'waiting')),
        false,
        'No cancelled or newly cancelled waiting items should remain after cancel-all { dismiss: true }'
      );

      // (a2) Sending cancel-all { dismiss: true } AFTER an earlier Stop also drops previously cancelled entries
      const enq2 = await apiJson(srv.baseUrl, 'POST', '/api/import/queue', { folder: 'inbox/BulkCancel' });
      assert.equal(enq2.status, 202);
      const stopOnly = await apiJson(srv.baseUrl, 'POST', '/api/import/cancel-all', { includeReading: true });
      assert.equal(stopOnly.status, 200);
      if (stopOnly.json.cancelled > 0) {
        const dismissLater = await apiJson(srv.baseUrl, 'POST', '/api/import/cancel-all', { dismiss: true });
        assert.equal(dismissLater.status, 200);
        assert.ok(dismissLater.json.dismissed >= stopOnly.json.cancelled, 'Second call with dismiss:true must drop previously cancelled items');
        assert.equal(dismissLater.json.items.some((x) => x.state === 'cancelled'), false);
      }

      // (a3) A cut-off or malformed POST /api/import/cancel-all must reject and leave queued items uncancelled
      const cutDir = path.join(tmpArchive, 'inbox', 'CutCancel');
      await fs.mkdir(cutDir, { recursive: true });
      for (let i = 1; i <= 10; i++) {
        await fs.writeFile(
          path.join(cutDir, `cut-book-${i}.md`),
          `---\ntitle: Cut Cancel Volume ${i}\nauthor: Cut Author ${i}\n---\n\n# One\n\nText ${i}.\n`,
          'utf8'
        );
      }
      const enqCut = await apiJson(srv.baseUrl, 'POST', '/api/import/queue', { folder: 'inbox/CutCancel' });
      assert.equal(enqCut.status, 202);
      const cutIds = new Set(enqCut.json.items.map((x) => x.id));
      const badJsonRes = await fetch(`${srv.baseUrl}/api/import/cancel-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"dismiss":',
      });
      assert.equal(badJsonRes.status, 400, `Malformed JSON cancel-all must return 400, got ${badJsonRes.status}`);
      const cutPort = Number(new URL(srv.baseUrl).port);
      const cutSock = await new Promise((resolve, reject) => {
        const s = net.connect({ host: '127.0.0.1', port: cutPort }, () => resolve(s));
        s.on('error', reject);
      });
      cutSock.on('error', () => {});
      cutSock.write(
        `POST /api/import/cancel-all HTTP/1.1\r\nHost: 127.0.0.1:${cutPort}\r\nX-Alexandria-Token: ${activeToken}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"dismiss":true`
      );
      await new Promise((r) => setTimeout(r, 40));
      cutSock.destroy();
      await new Promise((r) => setTimeout(r, 80));
      const afterCut = await apiJson(srv.baseUrl, 'GET', '/api/import');
      assert.equal(afterCut.status, 200);
      const cutCancelled = afterCut.json.items.filter((x) => cutIds.has(x.id) && x.state === 'cancelled');
      assert.equal(
        cutCancelled.length,
        0,
        `Cut-off or malformed cancel-all must not cancel waiting items (cancelled ${cutCancelled.length})`
      );
      // Clean up remaining items from this sub-check.
      await apiJson(srv.baseUrl, 'POST', '/api/import/cancel-all', { includeReading: true, dismiss: true });

      // (b) Crash-after-write recovery for BOTH sourcePath AND staged upload whose staged file is already gone
      const crashFile = path.join(tmpArchive, 'inbox', 'crash-after-write.md');
      await fs.writeFile(
        crashFile,
        '---\ntitle: Crash Window Chronicle\nauthor: Maya Harbor\n---\n\n# Chapter One\n\nQuiet waves hit the seawall.\n',
        'utf8'
      );
      const syncImp = await apiJson(srv.baseUrl, 'POST', '/api/import', { path: 'inbox/crash-after-write.md' });
      assert.equal(syncImp.status, 200);
      const crashWorkId = syncImp.json.work.id;
      const crashMetaPath = path.join(tmpArchive, 'books', crashWorkId, 'meta.json');
      const crashMeta = JSON.parse(await fs.readFile(crashMetaPath, 'utf8'));
      crashMeta.importQueueId = 'imp-crashed-right-after-write';
      await fs.writeFile(crashMetaPath, JSON.stringify(crashMeta, null, 2), 'utf8');

      // Also upload a book through POST /api/import/queue (staged upload) and simulate a crash where
      // its staged file is already gone while import-queue.json still says state: 'reading'
      const upBuf = Buffer.from('---\ntitle: Uploaded Crash Book\nauthor: Nora Quay\n---\n\n# Tide\n\nFog cleared at noon.\n', 'utf8');
      const upRes = await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'uploaded-crash.md' },
        body: upBuf,
      });
      assert.equal(upRes.status, 202);
      const upItem = (await upRes.json()).item;
      const upDone = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === upItem.id);
        return cur && cur.state === 'done' ? cur : null;
      }, 10000);
      const upWorkId = upDone.work.id;
      const queuePath = path.join(tmpArchive, '.alexandria', 'import-queue.json');
      await waitFor(async () => {
        const d = JSON.parse(await fs.readFile(queuePath, 'utf8'));
        return d.items.some((x) => x.id === upItem.id && x.state === 'done') ? true : null;
      }, 5000);

      await srv.close();
      closeImportQueue(tmpArchive);
      const qData = JSON.parse(await fs.readFile(queuePath, 'utf8'));
      qData.items.push({
        id: 'imp-crashed-right-after-write',
        filename: 'crash-after-write.md',
        state: 'reading',
        stagedPath: null,
        sourcePath: 'inbox/crash-after-write.md',
        sourceDir: 'inbox',
        collections: [],
        calibreMeta: {
          calibreId: 77,
          calibreKey: 'crash-lib:77',
          series: 'Seawall Trilogy',
          seriesIndex: 2,
          tags: ['Coastal'],
        },
        mode: 'normal',
        replaceWorkId: null,
      });
      // Revert the staged upload entry to state: 'reading' with a missing stagedPath (simulating kill after commit/unlink)
      const upDiskRec = qData.items.find((x) => x.id === upItem.id);
      assert.ok(upDiskRec, 'Expected uploaded item in persisted queue');
      upDiskRec.state = 'reading';
      delete upDiskRec.work;
      upDiskRec.stagedPath = `.alexandria/import-staging/${upItem.id}.md`;
      await fs.writeFile(queuePath, JSON.stringify(qData, null, 2), 'utf8');

      srv = await bootServer(tmpArchive);
      const recovered = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === 'imp-crashed-right-after-write');
        return cur && cur.state !== 'waiting' && cur.state !== 'reading' ? cur : null;
      }, 10000);
      assert.equal(recovered.state, 'done', `Expected recovered item to finish as 'done', got '${recovered.state}'`);
      assert.equal(recovered.work.id, crashWorkId);
      assert.equal(recovered.work.series, 'Seawall Trilogy', 'Unfinished calibreMeta must be applied on crash recovery');

      const upRecovered = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === upItem.id);
        return cur && cur.state !== 'waiting' && cur.state !== 'reading' ? cur : null;
      }, 10000);
      assert.equal(upRecovered.state, 'done', `Expected staged upload crash recovery as 'done', got '${upRecovered.state}'`);
      assert.equal(upRecovered.work.id, upWorkId);

      // (c) Persisted import-queue.json trims toc/textIds/calibreMeta on done items
      const recOnDisk = await waitFor(async () => {
        const persisted = JSON.parse(await fs.readFile(queuePath, 'utf8'));
        const rec = persisted.items.find((x) => x.id === 'imp-crashed-right-after-write');
        return rec && rec.state === 'done' ? rec : null;
      }, 5000);
      assert.equal(recOnDisk.calibreMeta, null, 'calibreMeta must be cleared after done');
      assert.equal(recOnDisk.work.toc, undefined, 'bulky toc must not be stored in import-queue.json');
      assert.equal(recOnDisk.work.textIds, undefined, 'textIds must not be stored in import-queue.json');

      // (d) Orphaned staging files and stale build-* folders are swept when import-queue.json is valid,
      //     but an unreadable/corrupt import-queue.json NEVER sweeps staged uploads!
      await srv.close();
      closeImportQueue(tmpArchive);
      const stageDir = path.join(tmpArchive, '.alexandria', 'import-staging');
      await fs.mkdir(stageDir, { recursive: true });
      const orphanFile = path.join(stageDir, 'imp-orphan-sigkill.md');
      await fs.writeFile(orphanFile, 'orphan staging payload', 'utf8');
      const staleBuildDir = path.join(stageDir, 'build-stale-crash');
      await fs.mkdir(staleBuildDir, { recursive: true });
      await fs.writeFile(path.join(staleBuildDir, 'partial.json'), '{}', 'utf8');
      const oldTime = new Date(Date.now() - 120_000);
      await fs.utimes(staleBuildDir, oldTime, oldTime);
      srv = await bootServer(tmpArchive);
      await apiJson(srv.baseUrl, 'GET', '/api/import');
      assert.equal(await fs.stat(orphanFile).then(() => true, () => false), false, 'Orphaned staging file must be swept on restart');
      assert.equal(await fs.stat(staleBuildDir).then(() => true, () => false), false, 'Stale build-* folder must be swept on restart');

      // Corrupt queue file must NOT delete staged uploads
      await srv.close();
      closeImportQueue(tmpArchive);
      const keptStaged = path.join(stageDir, 'imp-keep-on-corrupt.md');
      await fs.writeFile(keptStaged, 'do not delete on corrupt queue json', 'utf8');
      const prevQueueText = await fs.readFile(queuePath, 'utf8');
      await fs.writeFile(queuePath, '{corrupt json', 'utf8');
      srv = await bootServer(tmpArchive);
      await apiJson(srv.baseUrl, 'GET', '/api/import');
      assert.equal(await fs.stat(keptStaged).then(() => true, () => false), true, 'Unreadable queue file must never sweep staged uploads');
      await srv.close();
      closeImportQueue(tmpArchive);
      await fs.writeFile(queuePath, prevQueueText, 'utf8');
      await fs.unlink(keptStaged).catch(() => {});
      srv = await bootServer(tmpArchive);

      // (e) A concurrent one-off import outside the queue is still detected as 'same' by subsequent queued items
      const dupBuf = Buffer.from('---\ntitle: Concurrent One-Off\nauthor: River Stone\n---\n\n# One\n\nConcurrent body.\n', 'utf8');
      const otherBuf = Buffer.from('---\ntitle: Queue Warmup Book\nauthor: Lake Stone\n---\n\n# One\n\nWarmup body.\n', 'utf8');
      // Warm up queue dupIndex with one queued item
      const qWarm = await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'warmup.md' },
        body: otherBuf,
      });
      assert.equal(qWarm.status, 202);
      const warmId = (await qWarm.json()).item.id;
      await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        return res.json.items.find((x) => x.id === warmId && x.state === 'done') || null;
      }, 10000);
      // Direct non-queue import adds Concurrent One-Off
      const directPath = path.join(tmpArchive, 'inbox', 'concurrent-oneoff.md');
      await fs.writeFile(directPath, dupBuf);
      const directRes = await apiJson(srv.baseUrl, 'POST', '/api/import', { path: 'inbox/concurrent-oneoff.md' });
      assert.equal(directRes.status, 200);
      // Now enqueue the exact same book through the queue -> must pause in 'same'
      const qDup = await fetch(`${srv.baseUrl}/api/import/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-filename': 'concurrent-oneoff.md' },
        body: dupBuf,
      });
      assert.equal(qDup.status, 202);
      const dupItemId = (await qDup.json()).item.id;
      const dupItem = await waitFor(async () => {
        const res = await apiJson(srv.baseUrl, 'GET', '/api/import');
        const cur = res.json.items.find((x) => x.id === dupItemId);
        return cur && cur.state !== 'waiting' && cur.state !== 'reading' ? cur : null;
      }, 10000);
      assert.equal(dupItem.state, 'same', `Expected duplicate after concurrent one-off import to pause in 'same', got '${dupItem.state}'`);
      assert.equal(dupItem.same, directRes.json.work.id);
    });
  } finally {
    if (srv) { try { await srv.close(); } catch {} }
    closeImportQueue(tmpArchive);
    try { await fs.rm(tmpArchive, { recursive: true, force: true }); } catch {}
  }

  await check('nothing is imported while a restore runs, and a restore is refused while a book comes in', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-queue-gate-'));
    await ensureArchiveLayout(dir);
    // The gate's own timer does not hold the process open, as a server would.
    const open = setInterval(() => {}, 1000);
    try {
      const queue = getImportQueue(dir);
      let restored;
      const restoring = new Promise((resolve) => { restored = resolve; });
      const held = withExclusiveArchiveAccess(dir, () => restoring);
      const first = await queue.enqueueBuffer(Buffer.from('A made-up book about the tide.\n'), 'tide.txt');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const state = async (id) => (await queue.list()).items.find((item) => item.id === id)?.state;
      assert.equal(await state(first.id), 'waiting');
      let refused;
      const done = new Promise((resolve) => queue.on('change', ({ item }) => {
        if (item?.state === 'reading') refused ||= withExclusiveArchiveAccess(dir, async () => 'ran', { drainTimeoutMs: 0 }).then((r) => r, (err) => err.statusCode);
        if (item?.state === 'done' || item?.state === 'failed') resolve(item.state);
      }));
      restored();
      await held;
      assert.equal(await done, 'done');
      assert.equal(await refused, 409);
      // Once the books are in, a restore runs.
      assert.equal(await withExclusiveArchiveAccess(dir, async () => 'ran'), 'ran');
    } finally {
      clearInterval(open);
      closeImportQueue(dir);
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  await check('a restore asked for while a book is still uploading waits until the book is in', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-queue-upload-'));
    await ensureArchiveLayout(dir);
    const open = setInterval(() => {}, 1000);
    try {
      const queue = getImportQueue(dir);
      // The upload's request is open; the restore is asked for; then the upload arrives and its request ends.
      const request = await enterArchiveRequest(dir);
      let seen;
      let id;
      const restore = withExclusiveArchiveAccess(dir, async () => { seen = (await queue.list()).items.find((item) => item.id === id)?.state; });
      id = (await queue.enqueueBuffer(Buffer.from('A made-up book about the weir.\n'), 'weir.txt')).id;
      request();
      await restore;
      assert.equal(seen, 'done');
    } finally {
      clearInterval(open);
      closeImportQueue(dir);
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
