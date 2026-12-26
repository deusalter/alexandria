import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import { readJsonBody, readRawBody } from '../server/http.mjs';
import { startServer } from '../server/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');

let failed = 0;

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
  const res = await startServer({
    archiveDir,
    archive: archiveDir,
    port: 0,
    host: '127.0.0.1',
  });
  const server = res?.server || res;
  const addr = server && typeof server.address === 'function' ? server.address() : null;
  const port = res?.port ?? (addr && typeof addr === 'object' ? addr.port : null);
  assert.ok(port, 'Server did not bind to a port');
  const baseUrl = res?.url || `http://127.0.0.1:${port}`;
  const close = async () => {
    if (typeof res?.close === 'function') {
      await res.close();
    } else if (server && typeof server.close === 'function') {
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  };
  return { server, port, baseUrl, token: res?.token, headers: res?.token ? { 'X-Alexandria-Token': res.token } : {}, close };
}

function rawHttpGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: rawPath,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function apiJson(srv, method, reqPath, body, headers = {}) {
  const baseUrl = typeof srv === 'string' ? srv : srv.baseUrl;
  const authHeaders = typeof srv === 'object' && srv?.headers ? srv.headers : {};
  const init = {
    method,
    headers: { ...authHeaders, ...headers },
  };
  if (body !== undefined) {
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function evalCorpus(code) {
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

function buildMinimalEpubBuffer() {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Test Voyage</dc:title>
    <dc:creator>Ada Tester</dc:creator>
    <dc:language>en</dc:language>
    <dc:date>1892</dc:date>
    <dc:identifier id="bookid">urn:uuid:12345678-1234-1234-1234-1234567890ab</dc:identifier>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/ch1.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>Chapter One</title>
    <style>body { color: red; }</style>
    <script>window.__alexandriaXss = true; alert("xss");</script>
  </head>
  <body>
    <h1>Chapter One</h1>
    <p>The white whale swam through silent water beneath an unlit sky.</p>
    <p>A second paragraph recorded in the ship log for verification.</p>
    <script>document.body.innerHTML = "evil";</script>
  </body>
</html>`,
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/ch2.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter Two</title></head>
  <body>
    <h1>Chapter Two</h1>
    <p>The chart marked the reef as existence doubtful.</p>
  </body>
</html>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

async function loadTestEpub() {
  const inboxDir = path.join(APP_DIR, 'starter-library');
  try {
    const entries = await fs.readdir(inboxDir, { withFileTypes: true });
    const epubEntry = entries.find((e) => e.isFile() && e.name.toLowerCase().endsWith('.epub'));
    if (epubEntry) {
      const buf = await fs.readFile(path.join(inboxDir, epubEntry.name));
      return { buffer: buf, filename: epubEntry.name, synthetic: false };
    }
  } catch {
    // Fall back to generated minimal EPUB.
  }
  return {
    buffer: buildMinimalEpubBuffer(),
    filename: 'test-voyage.epub',
    synthetic: true,
  };
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-api-test-'));
  let srv = null;

  let importedWorkId = null;
  let importedTextId = null;
  let blockQuote = 'silent water';
  let annotation1 = null;
  let annotation2 = null;
  let manuscriptId = null;
  const chapterMarkdown =
    'The lighthouse beam swept the salt flat.\n\nShe wrote the date in pencil and closed the book.';
  let memoryEntry = null;
  const memoryBody =
    'First paragraph of your memory entry.\n\nSecond paragraph kept verbatim without changes.';

  try {
    srv = await bootServer(tmpArchive);

    await check('--help prints the options and starts nothing', async () => {
      for (const flag of ['--help', '-h']) {
        // Were a server to start, this would not come back before the time runs out.
        const { stdout } = await promisify(execFile)(process.execPath, [path.join(APP_DIR, 'server', 'index.mjs'), '--port', '0', flag], { timeout: 20000 });
        assert.match(stdout, /--port[\s\S]*--archive/);
        assert.doesNotMatch(stdout, /listening/);
      }
    });

    await check('npm start begins without a warning of Node about its own parts', async () => {
      const [, ...args] = JSON.parse(await fs.readFile(path.join(APP_DIR, 'package.json'), 'utf8')).scripts.start.split(' ');
      const { stderr } = await promisify(execFile)(process.execPath, [...args, '--help'], { cwd: APP_DIR, timeout: 20000 });
      assert.equal(stderr, '');
    });

    await check('an option that does not exist is named, and nothing starts', async () => {
      for (const given of [['--halp'], ['--help=1'], ['--prot', '0'], ['4181']]) {
        const run = promisify(execFile)(process.execPath, [path.join(APP_DIR, 'server', 'index.mjs'), '--port', '0', ...given], { timeout: 20000 });
        const err = await run.then(() => assert.fail(`${given[0]} was taken`), (e) => e);
        assert.equal(err.code, 1, given[0]);
        assert.ok(err.stderr.includes(`There is no option ${given[0]}.`), err.stderr);
        assert.doesNotMatch(err.stdout, /listening/);
      }
    });

    // 1. GET /api/health on fresh archive
    await check('GET /api/health on fresh archive', async () => {
      const { status, json } = await apiJson(srv, 'GET', '/api/health');
      assert.equal(status, 200, `Expected 200, got ${status}`);
      assert.equal(json?.ok, true, 'Expected ok: true');
      assert.ok(json?.counts && typeof json.counts === 'object', 'Missing counts');
      for (const key of ['works', 'texts', 'annotations', 'manuscripts', 'memory', 'summons']) {
        assert.equal(json.counts[key], 0, `Expected counts.${key} === 0, got ${json.counts[key]}`);
      }
    });

    // 2. GET /api/corpus.js on fresh archive
    await check('GET /api/corpus.js defines window.ALEXANDRIA and makeGraph works', async () => {
      const res = await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers });
      assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
      const code = await res.text();
      assert.ok(code.length > 0, 'Empty corpus.js');
      const A = evalCorpus(code);
      assert.ok(A && typeof A === 'object', 'window.ALEXANDRIA not defined');
      assert.equal(A.meta?.live, true, 'Expected A.meta.live === true');
      assert.equal(typeof A.makeGraph, 'function', 'Expected A.makeGraph to be a function');
      const g = A.makeGraph({ nodes: 50, seed: 1 });
      assert.ok(g && Array.isArray(g.nodes) && Array.isArray(g.edges), 'makeGraph did not return { nodes, edges }');
    });

    // 3. Static routes and root redirect
    await check('GET / redirects to the interface, which loads the real archive', async () => {
      const rootRes = await rawHttpGet(srv.port, '/');
      assert.ok(
        [301, 302, 303, 307, 308].includes(rootRes.status),
        `Expected redirect status on /, got ${rootRes.status}`
      );
      assert.equal(
        rootRes.headers.location,
        '/ui/index.html',
        `Unexpected redirect location: ${rootRes.headers.location}`
      );

      const liveRes = await fetch(`${srv.baseUrl}/ui/index.html`, { headers: srv.headers });
      assert.equal(liveRes.status, 200, `Expected 200 on shell index, got ${liveRes.status}`);
      const liveHtml = await liveRes.text();
      assert.ok(liveHtml.includes('/api/corpus.js'), 'Missing /api/corpus.js in shell index');
      assert.ok(!liveHtml.includes('/design/'), 'The interface must not load prototype files');
    });

    // 4. Path traversal check
    await check('Path traversal requests are rejected', async () => {
      const r1 = await rawHttpGet(srv.port, '/ui/../../package.json');
      assert.ok(
        [400, 403, 404].includes(r1.status),
        `Expected 400/403/404 for raw traversal, got ${r1.status}`
      );
      const r2 = await rawHttpGet(srv.port, '/ui/..%2f..%2fpackage.json');
      assert.ok(
        [400, 403, 404].includes(r2.status),
        `Expected 400/403/404 for encoded traversal, got ${r2.status}`
      );
    });

    // 5. POST /api/import with a real EPUB
    await check('POST /api/import imports EPUB and strips scripts', async () => {
      const { buffer, filename } = await loadTestEpub();
      const res = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          ...srv.headers,
          'Content-Type': 'application/epub+zip',
          'x-filename': filename,
        },
        body: buffer,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      assert.ok(res.status === 200 || res.status === 201, `Expected 200/201, got ${res.status}: ${text}`);
      assert.ok(json?.work?.id, 'Response missing work.id');
      assert.equal(json.work.year, null, `Expected distributor dc:date not to be used as work.year, got ${json.work.year}`);
      assert.equal(json.work.yearLabel, '', `Expected empty yearLabel when no original-publication date, got ${json.work.yearLabel}`);
      assert.ok(Array.isArray(json?.texts) && json.texts.length > 0, 'Response missing texts array');

      importedWorkId = json.work.id;
      importedTextId = json.texts[0];

      const bookDir = path.join(tmpArchive, 'books', importedWorkId);
      assert.ok(await fileExists(path.join(bookDir, 'source.epub')), 'Missing source.epub on disk');
      assert.ok(await fileExists(path.join(bookDir, 'meta.json')), 'Missing meta.json on disk');

      const textDir = path.join(bookDir, 'text');
      const textFiles = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
      assert.ok(textFiles.length > 0, 'Missing text/*.json files on disk');

      for (const tf of textFiles) {
        const tObj = JSON.parse(await fs.readFile(path.join(textDir, tf), 'utf8'));
        const serialized = JSON.stringify(tObj.blocks || []);
        assert.ok(!/<script/i.test(serialized), `Found <script in ${tf}`);
        assert.ok(!serialized.includes('__alexandriaXss'), `Found script body in ${tf}`);
        if (tObj.id === importedTextId && Array.isArray(tObj.blocks) && tObj.blocks.length > 0) {
          const firstBlock = tObj.blocks.find((b) => typeof b.text === 'string' && b.text.trim().length > 0);
          if (firstBlock) {
            blockQuote = firstBlock.text.slice(0, Math.min(32, firstBlock.text.length));
          }
        }
      }
    });

    // 6. POST /api/annotations
    await check('POST /api/annotations creates annotation on block 1', async () => {
      assert.ok(importedTextId, 'Skipping: no imported text');
      const { status, json, text } = await apiJson(srv, 'POST', '/api/annotations', {
        textId: importedTextId,
        block: 1,
        start: 0,
        end: blockQuote.length,
        quote: blockQuote,
        kind: 'note',
        note: 'Initial marginal thought.',
      });
      assert.ok(status === 200 || status === 201, `Expected 200/201, got ${status}: ${text}`);
      assert.ok(json?.annotation?.id, 'Response missing annotation.id');
      assert.equal(json.annotation.workId, importedWorkId);
      assert.equal(json.annotation.textId, importedTextId);
      assert.equal(json.annotation.note, 'Initial marginal thought.');
      assert.equal(json.annotation.target, `${importedTextId}:1`);
      annotation1 = json.annotation;
    });

    await check('POST /api/annotations sent again with the same key makes no second annotation', async () => {
      const body = { textId: annotation1.textId, block: annotation1.target, start: 0, end: 4, quote: 'Once', note: 'Once', kind: 'note', key: 'w1 draft-1' };
      const post = async (more) => (await apiJson(srv, 'POST', '/api/annotations', { ...body, ...more })).json.annotation;
      const first = await post(), again = await post({ note: 'Once more' }), other = await post({ key: 'w1 draft-2' });
      assert.equal(again.id, first.id); assert.equal(again.note, 'Once'); assert.equal(first.key, undefined); assert.notEqual(other.id, first.id);
      for (const a of [other, first]) await apiJson(srv, 'DELETE', `/api/annotations/${a.id}`);
      const next = await post(); assert.equal(next.note, 'Once');
      await apiJson(srv, 'DELETE', `/api/annotations/${next.id}`);
    });

    // A window sends a new note and is gone before the answer comes, and another window rewrites the note. What the first one
    // left is sent again when a book is opened next.
    await check('a note rewritten since its first save keeps its words when that save is sent again', async () => {
      const body = { textId: annotation1.textId, block: annotation1.target, start: 0, end: 4, quote: 'Once', kind: 'note', key: 'w1 left behind' };
      const post = async (note) => (await apiJson(srv, 'POST', '/api/annotations', { ...body, note })).json.annotation;
      const first = await post('I think');
      const { json } = await apiJson(srv, 'PATCH', `/api/annotations/${first.id}`, { note: 'Rewritten in the second window', rev: first.rev });
      const mine = 'I think the tide had turned', again = await post(mine);
      const notes = (await apiJson(srv, 'GET', '/api/corpus.json')).json.annotations;
      assert.equal(notes.find((x) => x.id === first.id).note, 'Rewritten in the second window');
      assert.notEqual(again.id, json.annotation.id, 'what was left behind is a note of its own');
      assert.equal(notes.find((x) => x.id === again.id).note, mine);
      assert.equal((await post(mine)).id, again.id, 'and that one is not made twice');
      for (const x of [first, again]) await apiJson(srv, 'DELETE', `/api/annotations/${x.id}`);
    });

    // 7. PATCH /api/annotations/:id
    await check('PATCH /api/annotations/:id updates note and kind', async () => {
      assert.ok(annotation1?.id, 'Skipping: no annotation to patch');
      const { status, json, text } = await apiJson(
        srv,
        'PATCH',
        `/api/annotations/${encodeURIComponent(annotation1.id)}`,
        { note: 'Revised marginal thought.', kind: 'objection' }
      );
      assert.equal(status, 200, `Expected 200, got ${status}: ${text}`);
      assert.equal(json?.annotation?.id, annotation1.id);
      assert.equal(json.annotation.note, 'Revised marginal thought.');
      assert.equal(json.annotation.kind, 'objection');
      annotation1 = json.annotation;
    });

    // 8. Second annotation + DELETE first annotation
    await check('DELETE /api/annotations/:id removes first annotation while keeping second', async () => {
      assert.ok(importedTextId && annotation1?.id, 'Skipping: missing prior annotation');
      const create2 = await apiJson(srv, 'POST', '/api/annotations', {
        textId: importedTextId,
        block: 1,
        start: 0,
        end: blockQuote.length,
        quote: blockQuote,
        kind: 'mark',
        note: 'Second surviving note.',
      });
      assert.ok(create2.status === 200 || create2.status === 201, `Create 2 failed: ${create2.status}`);
      annotation2 = create2.json?.annotation;
      assert.ok(annotation2?.id && annotation2.id !== annotation1.id, 'Second annotation id collision');

      const del = await apiJson(
        srv,
        'DELETE',
        `/api/annotations/${encodeURIComponent(annotation1.id)}`
      );
      assert.equal(del.status, 200, `Expected 200 on DELETE, got ${del.status}: ${del.text}`);
      assert.equal(del.json?.ok, true, 'Expected { ok: true }');

      const jsonlPath = path.join(tmpArchive, 'notes', `${importedWorkId}.jsonl`);
      const raw = await fs.readFile(jsonlPath, 'utf8');
      const ids = raw
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l).id);
      assert.ok(!ids.includes(annotation1.id), 'Deleted annotation still in JSONL');
      assert.ok(ids.includes(annotation2.id), 'Surviving annotation missing from JSONL');
    });

    await check('a new mark never takes the number of a torn line', async () => {
      const jsonlPath = path.join(tmpArchive, 'notes', `${importedWorkId}.jsonl`);
      const before = await fs.readFile(jsonlPath, 'utf8');
      const torn = '{"id":"a-941","note":"half of a ';
      await fs.writeFile(jsonlPath, `${before.trimEnd()}\n${torn}\n`);
      const made = await apiJson(srv, 'POST', '/api/annotations', { textId: importedTextId, block: 1, start: 0, end: blockQuote.length, quote: blockQuote, kind: 'mark', note: 'After the torn line.' });
      assert.match(made.json?.annotation?.id, /^a-942-[0-9a-f]{8}$/);
      assert.ok((await fs.readFile(jsonlPath, 'utf8')).includes(torn), 'the torn line is still there');
      await fs.writeFile(jsonlPath, before);
    });

    // 9. POST /api/manuscripts
    await check('POST /api/manuscripts creates manuscript', async () => {
      const { status, json, text } = await apiJson(srv, 'POST', '/api/manuscripts', {
        title: 'Test Novel',
        kind: 'novel',
      });
      assert.ok(status === 200 || status === 201, `Expected 200/201, got ${status}: ${text}`);
      assert.ok(json?.manuscript?.id?.startsWith('ms-'), 'Expected manuscript.id starting with ms-');
      assert.equal(json.manuscript.title, 'Test Novel');
      assert.equal(json.manuscript.kind, 'novel');
      manuscriptId = json.manuscript.id;
      assert.ok(
        await fileExists(path.join(tmpArchive, 'manuscripts', manuscriptId, 'manuscript.json')),
        'Missing manuscript.json on disk'
      );
    });

    // 10. PUT /api/manuscripts/:msId/chapters/1
    await check('PUT /api/manuscripts/:msId/chapters/1 saves exact Markdown verbatim', async () => {
      assert.ok(manuscriptId, 'Skipping: no manuscript');
      const { status, json, text } = await apiJson(
        srv,
        'PUT',
        `/api/manuscripts/${encodeURIComponent(manuscriptId)}/chapters/1`,
        { title: 'Salt Flat', text: chapterMarkdown }
      );
      assert.equal(status, 200, `Expected 200, got ${status}: ${text}`);
      assert.equal(json?.chapter?.id, `${manuscriptId}/01`);
      assert.equal(json?.chapter?.title, 'Salt Flat');
      assert.ok(typeof json?.words === 'number' && json.words > 0, 'Expected positive word count');
      assert.ok(json?.chapter?.file, 'Expected chapter.file');

      const mdPath = path.join(tmpArchive, 'manuscripts', manuscriptId, json.chapter.file);
      assert.ok(await fileExists(mdPath), 'Chapter .md file missing on disk');
      const diskText = await fs.readFile(mdPath, 'utf8');
      assert.equal(diskText, chapterMarkdown, 'Chapter .md on disk did not match verbatim text');
    });

    // 11. POST /api/memory
    await check('POST /api/memory creates memory entry on disk', async () => {
      const { status, json, text } = await apiJson(srv, 'POST', '/api/memory', {
        date: '2026-12-20',
        title: 'Winter Tide',
        body: memoryBody,
        links: ['t-one: "two", three', 'w-three'],
      });
      assert.ok(status === 200 || status === 201, `Expected 200/201, got ${status}: ${text}`);
      assert.ok(json?.entry?.id?.startsWith('h-2026-12-20'), 'Unexpected memory entry id');
      assert.equal(json.entry.title, 'Winter Tide');
      assert.ok(json.entry.source?.endsWith('.md'), 'Expected entry.source .md filename');
      memoryEntry = json.entry;

      const memPath = path.join(tmpArchive, 'memory', 'yours', memoryEntry.source);
      assert.ok(await fileExists(memPath), 'Memory .md file missing on disk');
      const diskText = await fs.readFile(memPath, 'utf8');
      assert.ok(diskText.includes(memoryBody), 'Memory body not stored verbatim on disk');
      assert.ok(diskText.includes('\nlinks:\n  - "t-one: \\"two\\", three"\n  - "w-three"\n'), 'What it links to is not in its file');
    });

    // 12. PUT /api/state and GET /api/state
    await check('PUT /api/state and GET /api/state persist key/value, reject forbidden keys, and ignore stale seq writes', async () => {
      const p1 = await apiJson(srv, 'PUT', '/api/state', { key: 'theme', value: 'mordant' });
      assert.equal(p1.status, 200, `PUT theme failed: ${p1.status}`);
      const p2 = await apiJson(srv, 'PUT', '/api/state', { key: 'lastPlace', value: '#library' });
      assert.equal(p2.status, 200, `PUT lastPlace failed: ${p2.status}`);

      const g = await apiJson(srv, 'GET', '/api/state');
      assert.equal(g.status, 200, `GET state failed: ${g.status}`);
      assert.equal(g.json?.state?.theme, 'mordant');
      assert.equal(g.json?.state?.lastPlace, '#library');
      assert.equal('_rev' in (g.json?.state || {}), false, 'GET /api/state must omit _rev metadata');

      const bad = await apiJson(srv, 'PUT', '/api/state', { key: '__proto__', value: 'nope' });
      assert.equal(bad.status, 400, `Expected 400 for __proto__ key, got ${bad.status}`);
      const badRev = await apiJson(srv, 'PUT', '/api/state', { key: '_rev', value: {} });
      assert.equal(badRev.status, 400, `Expected 400 for _rev key, got ${badRev.status}`);
      const badSeq = await apiJson(srv, 'PUT', '/api/state', { key: 'theme', value: 'proof', seq: 0 });
      assert.equal(badSeq.status, 400, `Expected 400 for seq: 0, got ${badSeq.status}`);

      // Newer seq wins and a late lower seq never overwrites it.
      const baseSeq = Date.now() * 1000 + 10000;
      const newer = await apiJson(srv, 'PUT', '/api/state', { key: 'theme', value: 'tacet', seq: baseSeq + 10 });
      assert.equal(newer.status, 200);
      assert.equal(newer.json?.state?.theme, 'tacet');
      const stale = await apiJson(srv, 'PUT', '/api/state', { key: 'theme', value: 'proof', seq: baseSeq + 9 });
      assert.equal(stale.status, 200);
      assert.equal(stale.json?.state?.theme, 'tacet', 'Stale seq must not overwrite newer theme');

      // Deleting a key records a tombstone in state.json._rev and blocks stale resurrection.
      const cleared = await apiJson(srv, 'PUT', '/api/state', { key: 'tempFlag', value: 'yes', seq: baseSeq + 11 });
      assert.equal(cleared.status, 200);
      const removed = await apiJson(srv, 'PUT', '/api/state', { key: 'tempFlag', seq: baseSeq + 12 });
      assert.equal(removed.status, 200);
      assert.equal('tempFlag' in (removed.json?.state || {}), false, 'Deleted key should be absent from state');
      const resurrect = await apiJson(srv, 'PUT', '/api/state', { key: 'tempFlag', value: 'old', seq: baseSeq + 11 });
      assert.equal(resurrect.status, 200);
      assert.equal('tempFlag' in (resurrect.json?.state || {}), false, 'Stale seq must not resurrect deleted key');

      const rawState = JSON.parse(await fs.readFile(path.join(tmpArchive, 'state.json'), 'utf8'));
      assert.equal(rawState._rev?.theme?.seq, baseSeq + 10);
      assert.equal(typeof rawState._rev?.theme?.at, 'number');
      assert.equal(rawState._rev?.tempFlag?.seq, baseSeq + 12);
      assert.equal(rawState._rev?.tempFlag?.deleted, true);

      // A list several windows change: what was put in and taken out counts by its time, however late or often it comes.
      const did = async (...d) => { const r = await apiJson(srv, 'PUT', '/api/state', { key: 'bookmarks.w-x', did: d }); return r.status === 200 ? r.json.state['bookmarks.w-x'].map((x) => x.at).join('') : r.status; };
      const s = baseSeq + 20, [a, b, c] = ['a', 'b', 'c'].map((at) => ({ at }));
      assert.equal(await did({ s, put: a }, { s: s + 1, put: b }), 'ab');
      assert.equal(await did({ s: s + 3, out: a }), 'b');
      assert.equal(await did({ s: s + 2, put: a }, { s: s + 4, put: c }), 'bc', 'A late one must not bring back what was taken out after it');
      assert.equal(await did({ s: s + 3, out: a }, { s: s + 1, put: b }), 'bc', 'The same once more changes nothing');
      assert.equal(await did({ s: s + 5, put: a }), 'bca', 'Put in again later');
      assert.equal(await did({ s: 5, put: { at: 'd' } }), 'bcad', 'One that waited for months is not lost');
      for (const wrong of [[], [{ s, put: a, out: a }], [{ put: a }], [{ s: 0, put: a }], [null]]) assert.equal(await did(...wrong), 400, JSON.stringify(wrong));
      assert.equal((await apiJson(srv, 'PUT', '/api/state', { key: 'theme', did: [{ s: s + 6, put: a }] })).status, 400, 'The theme is no list');
      assert.equal((await apiJson(srv, 'GET', '/api/state')).json.state.theme, 'tacet');

      // Unreadable state.json stays untouched on GET, and is copied verbatim into .trash/ before PUT replaces it.
      const statePath = path.join(tmpArchive, 'state.json');
      const corruptText = '<<<<<<< mine\n{"theme":"tacet","views":[{"name":"kept-before-conflict"}]}\n';
      await fs.writeFile(statePath, corruptText, 'utf8');
      const gCorrupt = await apiJson(srv, 'GET', '/api/state');
      assert.equal(gCorrupt.status, 200);
      assert.deepEqual(gCorrupt.json?.state, {});
      assert.equal(await fs.readFile(statePath, 'utf8'), corruptText, 'GET must not overwrite unreadable state.json');

      const afterCorrupt = await apiJson(srv, 'PUT', '/api/state', { key: 'theme', value: 'mordant' });
      assert.equal(afterCorrupt.status, 200);
      assert.equal(afterCorrupt.json?.state?.theme, 'mordant');
      const trashDir = path.join(tmpArchive, '.trash');
      const trashFiles = (await fs.readdir(trashDir)).filter((f) => f.endsWith('state.json'));
      assert.ok(trashFiles.length >= 1, 'Expected unreadable state.json to be backed up in .trash/');
      const trashedTexts = await Promise.all(trashFiles.map((f) => fs.readFile(path.join(trashDir, f), 'utf8')));
      assert.ok(trashedTexts.includes(corruptText), 'Expected exact unreadable state.json contents in .trash/');

      // Restore lastPlace for subsequent checks.
      const restorePlace = await apiJson(srv, 'PUT', '/api/state', { key: 'lastPlace', value: '#library' });
      assert.equal(restorePlace.status, 200);
    });

    // 13. GET /api/agents
    await check('GET /api/agents returns claude, codex, antigravity', async () => {
      const { status, json, text } = await apiJson(srv, 'GET', '/api/agents');
      assert.equal(status, 200, `Expected 200, got ${status}: ${text}`);
      assert.ok(Array.isArray(json), 'Expected agents array');
      const ids = json.map((a) => a.id);
      for (const expected of ['claude', 'codex', 'antigravity']) {
        assert.ok(ids.includes(expected), `Missing agent ${expected}`);
      }
      assert.equal(json.length, 3, `Expected 3 agents, got ${json.length}`);
    });

    // 14. Restart server on the same temp archive and verify persistence
    await check('Server restart preserves book, annotation, manuscript, memory, and state', async () => {
      await srv.close();
      srv = await bootServer(tmpArchive);

      const health = await apiJson(srv, 'GET', '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.json?.ok, true);
      assert.ok(health.json.counts.works >= 1, 'Works count lost after restart');
      assert.ok(health.json.counts.texts >= 1, 'Texts count lost after restart');
      assert.equal(health.json.counts.annotations, 1, `Expected 1 surviving annotation, got ${health.json.counts.annotations}`);
      assert.equal(health.json.counts.manuscripts, 1, 'Manuscript count lost after restart');
      assert.equal(health.json.counts.memory, 1, 'Memory count lost after restart');

      const corpusRes = await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers });
      assert.equal(corpusRes.status, 200);
      const A = evalCorpus(await corpusRes.text());

      const importedWork = A.works.find((w) => w.id === importedWorkId);
      assert.ok(importedWork, 'Imported book missing in corpus after restart');
      assert.equal(importedWork.year, null, 'Empty work.year should remain null in corpus');
      assert.equal(importedWork.yearLabel, '', 'Empty work.yearLabel should remain empty string in corpus');
      for (const lbl of [A.label(importedWorkId), A.label(importedTextId), A.label(`${importedTextId}:1`)]) {
        assert.ok(lbl && !/\bundefined\b|\bnull\b/i.test(lbl), `Label contains undefined/null: ${lbl}`);
        assert.ok(!/·\s*·|^\s*·|·\s*$/.test(lbl), `Label contains stray separator: ${lbl}`);
      }
      assert.ok(A.texts.some((t) => t.id === importedTextId), 'Imported text missing in corpus after restart');
      assert.ok(
        A.annotations.some((a) => a.id === annotation2?.id && a.note === 'Second surviving note.'),
        'Surviving annotation missing in corpus after restart'
      );
      assert.ok(
        !A.annotations.some((a) => a.id === annotation1?.id),
        'Deleted annotation reappeared after restart'
      );

      const ms = A.manuscripts.find((m) => m.id === manuscriptId);
      assert.ok(ms, 'Manuscript missing in corpus after restart');
      const ch1 = (ms.chapters || []).find((c) => c.n === 1);
      assert.ok(ch1, 'Chapter 1 missing in corpus after restart');
      const chText = Array.isArray(ch1.text) ? ch1.text.join('\n\n') : String(ch1.text || '');
      assert.ok(
        chText.includes('The lighthouse beam swept the salt flat.'),
        'Chapter 1 text missing in corpus after restart'
      );

      const mem = A.memories.find((m) => m.id === memoryEntry?.id);
      assert.ok(mem && mem.title === 'Winter Tide', 'Memory entry missing in corpus after restart');

      const stateRes = await apiJson(srv, 'GET', '/api/state');
      assert.equal(stateRes.status, 200);
      assert.equal(stateRes.json?.state?.theme, 'mordant', 'State theme lost after restart');
      assert.equal(stateRes.json?.state?.lastPlace, '#library', 'State lastPlace lost after restart');
    });

    // 14. Aborted or truncated mutation body settles cleanly, writes nothing, and never deadlocks server shutdown
    await check('aborted or half-sent mutation leaves disk untouched and srv.close() returns quickly', async () => {
      const withTimeout = (promise, ms, label) =>
        Promise.race([
          promise,
          new Promise((_, reject) => {
            const t = setTimeout(() => reject(new Error(`Timed out after ${ms} ms waiting for ${label}`)), ms);
            if (typeof t.unref === 'function') t.unref();
          }),
        ]);

      for (const reader of [readRawBody, readJsonBody]) {
        const alreadyDead = Object.assign(new EventEmitter(), { headers: {}, aborted: false, destroyed: true, complete: false, readableEnded: false });
        await withTimeout(
          assert.rejects(() => reader(alreadyDead), (e) => e && e.statusCode === 400),
          3000,
          `${reader.name} (already destroyed)`
        );

        const destroyedComplete = Object.assign(new EventEmitter(), { headers: {}, aborted: false, destroyed: true, complete: true, readableEnded: false });
        await withTimeout(
          assert.rejects(() => reader(destroyedComplete), (e) => e && e.statusCode === 400),
          3000,
          `${reader.name} (destroyed complete)`
        );

        const closesMidBody = Object.assign(new EventEmitter(), { headers: { 'content-length': '64' }, aborted: false, destroyed: false, complete: false, readableEnded: false });
        const pending = reader(closesMidBody);
        closesMidBody.emit('data', Buffer.from('{"partial":'));
        closesMidBody.emit('close');
        await withTimeout(
          assert.rejects(() => pending, (e) => e && e.statusCode === 400),
          3000,
          `${reader.name} (closes mid-body)`
        );
      }

      // All of it had arrived before the sender went: it is read, however late.
      for (const [reader, saved] of [[readJsonBody, (b) => b.words], [readRawBody, (b) => JSON.parse(b).words]]) {
        for (const leave of ['end', 'destroy']) {
          let read;
          const got = new Promise((resolve) => { read = resolve; });
          const late = http.createServer(async (req, res) => {
            while (!req.destroyed) await new Promise((r) => setTimeout(r, 5));
            read(await reader(req).then(saved, (e) => e.message));
            res.end();
          });
          await new Promise((r) => late.listen(0, '127.0.0.1', r));
          const body = JSON.stringify({ words: 'the last line' });
          const sock = net.connect(late.address().port, '127.0.0.1', () => sock.write(`PUT / HTTP/1.1\r\nHost: a\r\nContent-Length: ${body.length}\r\n\r\n${body}`, () => setTimeout(() => sock[leave](), 30)));
          sock.on('error', () => {});
          try {
            assert.equal(await withTimeout(got, 3000, `${reader.name} after ${leave}()`), 'the last line', `${reader.name} after ${leave}()`);
          } finally {
            sock.destroy();
            late.closeAllConnections();
            late.close();
          }
        }
      }

      const statePath = path.join(tmpArchive, 'state.json');
      const beforeDisk = await fs.readFile(statePath, 'utf8');

      // Case A: client cuts off a PUT /api/state mid-body; nothing on disk changes.
      const cutSock = await new Promise((resolve, reject) => {
        const s = net.connect({ host: '127.0.0.1', port: srv.port }, () => resolve(s));
        s.on('error', reject);
      });
      cutSock.on('error', () => {});
      cutSock.write(
        `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nX-Alexandria-Token: ${srv.token}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"state":{"theme":"cut-off"}`
      );
      await new Promise((r) => setTimeout(r, 40));
      cutSock.destroy();
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(await fs.readFile(statePath, 'utf8'), beforeDisk, 'Cut-off PUT modified state.json on disk');

      // Case B: hold a half-sent PUT /api/state open while closing the server;
      // srv.close() must return within 2 s and leave state.json untouched.
      const openSock = await new Promise((resolve, reject) => {
        const s = net.connect({ host: '127.0.0.1', port: srv.port }, () => resolve(s));
        s.on('error', reject);
      });
      openSock.on('error', () => {});
      openSock.write(
        `PUT /api/state HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nX-Alexandria-Token: ${srv.token}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"state":{"theme":"half-sent"}`
      );
      await new Promise((r) => setTimeout(r, 60));

      const t0 = performance.now();
      const closed = await Promise.race([
        srv.close().then(() => 'closed'),
        new Promise((r) => setTimeout(() => r('timeout'), 4000)),
      ]);
      const closeMs = performance.now() - t0;
      openSock.destroy();
      srv = null;
      assert.equal(closed, 'closed', 'srv.close() deadlocked waiting on a half-sent mutation request');
      assert.ok(closeMs < 2000, `srv.close() took ${Math.round(closeMs)} ms with a half-sent request open (expected < 2000 ms)`);
      assert.equal(await fs.readFile(statePath, 'utf8'), beforeDisk, 'Half-sent PUT during srv.close() modified state.json on disk');
    });
  } finally {
    if (srv) {
      try { await srv.close(); } catch {}
    }
    try {
      await fs.rm(tmpArchive, { recursive: true, force: true });
    } catch {}
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
