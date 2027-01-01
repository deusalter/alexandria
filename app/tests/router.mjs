import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT_ROUTE_FILES, DEFERRED_ROUTE_HINTS, createAppServer, startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/archive.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { compileRoute, loadRoutes, loadRoutesTwoTier, hasRouteMatch } from '../server/router.mjs';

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

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-router-test-'));
  const tmpArchive = path.join(tmpRoot, 'archive');

  try {
    // 1. Default route directory loads cleanly and exposes all expected endpoints
    await check('loadRoutes discovers all built-in route modules', async () => {
      const routes = await loadRoutes();
      assert.ok(routes.length >= 13, `Expected at least 13 built-in routes, got ${routes.length}`);
      const keys = new Set(routes.flatMap((r) => r.methods.map((m) => `${m} ${r.normalizedKey}`)));
      for (const expected of [
        'GET /api/health',
        'GET /api/corpus.js',
        'POST /api/import',
        'POST /api/annotations',
        'PATCH /api/annotations/:*',
        'DELETE /api/annotations/:*',
        'POST /api/manuscripts',
        'PUT /api/manuscripts/:*/chapters/:*',
        'POST /api/memory',
        'GET /api/agents',
        'POST /api/summon',
        'POST /api/arrange',
        'GET /api/state',
        'PUT /api/state',
      ]) {
        assert.ok(keys.has(expected), `Missing built-in route ${expected}`);
      }
    });

    // 2. Dropping a new file into a routes directory is picked up without editing any central list
    await check('auto-discovers dropped route modules, ignores helpers/docs, and sorts specificity', async () => {
      const customRoutesDir = path.join(tmpRoot, 'routes-auto');
      await fs.mkdir(customRoutesDir, { recursive: true });

      // Non-.mjs and _-prefixed files must be ignored.
      await fs.writeFile(path.join(customRoutesDir, 'README.md'), '# ignored\n', 'utf8');
      await fs.writeFile(
        path.join(customRoutesDir, '_helper.mjs'),
        'export const tag = "helper";\n',
        'utf8'
      );

      // Parameterized route in alphabetically earlier file (a-items.mjs)
      await fs.writeFile(
        path.join(customRoutesDir, 'a-items.mjs'),
        `import { tag } from './_helper.mjs';
export const routes = [
  {
    method: 'GET',
    path: '/api/items/:id',
    paramLabels: { id: 'item id' },
    async handler(_req, res, { params, query, sendJson }) {
      sendJson(res, 200, { kind: 'param', id: params.id, q: query.get('q'), tag });
    },
  },
  {
    method: 'DELETE',
    path: '/api/items/:id',
    async handler(_req, res, { params, sendJson }) {
      sendJson(res, 200, { deleted: params.id });
    },
  },
];
`,
        'utf8'
      );

      // Static route in alphabetically later file (z-special.mjs) must still win over :id
      await fs.writeFile(
        path.join(customRoutesDir, 'z-special.mjs'),
        `export default [
  {
    method: 'GET',
    path: '/api/items/special',
    async handler(_req, res, { sendJson }) {
      sendJson(res, 200, { kind: 'static' });
    },
  },
  {
    method: ['GET', 'HEAD'],
    path: /^\\/api\\/regex\\/(?<slug>[a-z]+)\\/(.+)$/,
    async handler(_req, res, { method, params, match, sendJson }) {
      if (method === 'HEAD') {
        res.writeHead(200, { 'X-Matched': params.slug });
        res.end();
        return;
      }
      sendJson(res, 200, { slug: params.slug, tail: match[2] });
    },
  },
];
`,
        'utf8'
      );

      const srv = await startServer({ archiveDir: tmpArchive, routesDir: customRoutesDir, port: 0 });
      try {
        const base = `http://127.0.0.1:${srv.port}`;
        const h = { 'X-Alexandria-Token': srv.token };

        // Static wins over parameterized
        const rStatic = await fetch(`${base}/api/items/special`, { headers: h });
        assert.equal(rStatic.status, 200);
        assert.deepEqual(await rStatic.json(), { kind: 'static' });

        // Parameterized + query string
        const rParam = await fetch(`${base}/api/items/book-42?q=whale`, { headers: h });
        assert.equal(rParam.status, 200);
        assert.deepEqual(await rParam.json(), {
          kind: 'param',
          id: 'book-42',
          q: 'whale',
          tag: 'helper',
        });

        // Wrong method on /api/items/book-42 -> 405 with Allow
        const r405 = await fetch(`${base}/api/items/book-42`, { method: 'POST', headers: h });
        assert.equal(r405.status, 405);
        assert.equal(r405.headers.get('allow'), 'GET, DELETE');

        // Empty trailing segment does not match :id -> 404
        const rEmpty = await fetch(`${base}/api/items/`, { headers: h });
        assert.equal(rEmpty.status, 404);

        // Path traversal / slash in encoded param -> 400
        const rBadParam = await fetch(`${base}/api/items/a%2Fb`, { headers: h });
        assert.equal(rBadParam.status, 400);
        const badBody = await rBadParam.json();
        assert.match(badBody.error, /item id/i);

        // RegExp route with GET and HEAD
        const rRegex = await fetch(`${base}/api/regex/books/a/b/c`, { headers: h });
        assert.equal(rRegex.status, 200);
        assert.deepEqual(await rRegex.json(), { slug: 'books', tail: 'a/b/c' });

        const rHead = await fetch(`${base}/api/regex/books/a/b`, { method: 'HEAD', headers: h });
        assert.equal(rHead.status, 200);
        assert.equal(rHead.headers.get('x-matched'), 'books');

        // Unknown endpoint -> 404
        const r404 = await fetch(`${base}/api/does-not-exist`, { headers: h });
        assert.equal(r404.status, 404);
      } finally {
        await srv.close();
      }
    });

    // 3. Duplicate routes across files fail loudly at load time
    await check('loadRoutes rejects duplicate method+path across files', async () => {
      const dupDir = path.join(tmpRoot, 'routes-dup');
      await fs.mkdir(dupDir, { recursive: true });
      await fs.writeFile(
        path.join(dupDir, 'one.mjs'),
        `export const routes = [{ method: 'GET', path: '/api/works/:id', handler() {} }];\n`,
        'utf8'
      );
      await fs.writeFile(
        path.join(dupDir, 'two.mjs'),
        `export const routes = [{ method: 'GET', path: '/api/works/:workId', handler() {} }];\n`,
        'utf8'
      );

      await assert.rejects(() => loadRoutes(dupDir), /Duplicate route GET \/api\/works\/:workId/);
    });

    // 4. Invalid module export fails loudly at load time
    await check('loadRoutes rejects module without routes array', async () => {
      const badDir = path.join(tmpRoot, 'routes-bad');
      await fs.mkdir(badDir, { recursive: true });
      await fs.writeFile(path.join(badDir, 'broken.mjs'), 'export const nope = 1;\n', 'utf8');

      await assert.rejects(() => loadRoutes(badDir), /must export a routes array/);
    });

    // 4b. Syntax error in route module includes the filename
    await check('loadRoutes names the offending file on syntax error', async () => {
      const synDir = path.join(tmpRoot, 'routes-syntax');
      await fs.mkdir(synDir, { recursive: true });
      await fs.writeFile(path.join(synDir, 'bad-syntax.mjs'), 'export const routes = [\n', 'utf8');

      await assert.rejects(() => loadRoutes(synDir), /bad-syntax\.mjs/);
    });

    // 5. compileRoute rejects invalid patterns and flags
    await check('compileRoute rejects non-/api paths, duplicate params, and stateful regexes', async () => {
      assert.throws(() => compileRoute({ method: 'GET', path: '/other', handler() {} }, 't.mjs'), /must start with \/api/);
      assert.throws(() => compileRoute({ method: 'GET', path: '/api/:id/:id', handler() {} }, 't.mjs'), /duplicate parameter/);
      assert.throws(() => compileRoute({ method: 'GET', path: /^\/api\/x$/g, handler() {} }, 't.mjs'), /must not use \/g or \/y/);
    });

    // 6. createAppServer lazily loads routes when used without startServer
    await check('createAppServer lazily loads routes without startServer', async () => {
      const server = createAppServer({ archiveDir: tmpArchive });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const { port } = server.address();
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
          headers: { 'X-Alexandria-Token': server.alexandriaToken },
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.ok, true);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    // 7. Built-in 405 Allow headers remain accurate
    await check('built-in endpoints return 405 with accurate Allow headers', async () => {
      const srv = await startServer({ archiveDir: tmpArchive, port: 0 });
      try {
        const base = `http://127.0.0.1:${srv.port}`;
        const h = { 'X-Alexandria-Token': srv.token };

        const rHealth = await fetch(`${base}/api/health`, { method: 'POST', headers: h });
        assert.equal(rHealth.status, 405);
        assert.equal(rHealth.headers.get('allow'), 'GET');

        const rState = await fetch(`${base}/api/state`, { method: 'DELETE', headers: h });
        assert.equal(rState.status, 405);
        assert.equal(rState.headers.get('allow'), 'GET, PUT');

        const rAnn = await fetch(`${base}/api/annotations/a-001`, { method: 'GET', headers: h });
        assert.equal(rAnn.status, 405);
        assert.equal(rAnn.headers.get('allow'), 'PATCH, DELETE');
      } finally {
        await srv.close();
      }
    });

    // 8. Two-tier route loading serves boot routes immediately and loads deferred routes on demand
    await check('loadRoutesTwoTier serves boot routes immediately and loads deferred routes cleanly', async () => {
      const plan = await loadRoutesTwoTier(['data.mjs', 'state.mjs']);
      assert.equal(plan.fullRoutes, null, 'full routes must not be loaded before loadRest()');
      assert.equal(hasRouteMatch(plan.bootRoutes, 'GET', '/api/health'), true);
      assert.equal(hasRouteMatch(plan.bootRoutes, 'GET', '/api/collections'), false);
      const full = await plan.loadRest();
      assert.equal(plan.fullRoutes, full);
      assert.equal(hasRouteMatch(full, 'GET', '/api/collections'), true);

      // Verify startServer serves both a boot route and a deferred route immediately after listening
      const srv = await startServer({ archiveDir: tmpArchive, port: 0 });
      try {
        const base = `http://127.0.0.1:${srv.port}`;
        const h = { 'X-Alexandria-Token': srv.token };
        const [rBoot, rDeferred] = await Promise.all([
          fetch(`${base}/api/health`, { headers: h }),
          fetch(`${base}/api/collections`, { headers: h }),
        ]);
        assert.equal(rBoot.status, 200);
        assert.equal(rDeferred.status, 200);
      } finally {
        await srv.close();
      }
    });

    // 9. Every writing endpoint is ready in the boot tier, every built-in route resolves without
    // bulk-loading all deferred modules, and warmRest respects shouldPause.
    await check('saving routes live in the boot tier and every built-in route resolves without bulk loadRest', async () => {
      const bootPlan = await loadRoutesTwoTier(BOOT_ROUTE_FILES, undefined, { hints: DEFERRED_ROUTE_HINTS });
      assert.equal(bootPlan.fullRoutes, null);
      for (const [method, samplePath] of [
        ['PUT', '/api/memory/h-2026-01-01-shore'],
        ['POST', '/api/memory'],
        ['PUT', '/api/notes/file'],
        ['PUT', '/api/manuscripts/ms-1/draft'],
        ['PUT', '/api/manuscripts/ms-1/chapters/01'],
        ['POST', '/api/annotations'],
        ['PATCH', '/api/annotations/a-1'],
        ['PUT', '/api/state'],
      ]) {
        assert.equal(
          hasRouteMatch(bootPlan.bootRoutes, method, samplePath),
          true,
          `${method} ${samplePath} must be ready in BOOT_ROUTE_FILES`
        );
      }

      // Every route in app/server/routes/*.mjs must resolve via BOOT_ROUTE_FILES or DEFERRED_ROUTE_HINTS
      // without falling through to loadRest().
      const allRoutes = await loadRoutes();
      const byFile = new Map();
      for (const r of allRoutes) {
        if (!byFile.has(r.sourceFile)) byFile.set(r.sourceFile, []);
        byFile.get(r.sourceFile).push(r);
      }
      for (const [fileName, fileRoutes] of byFile) {
        if (BOOT_ROUTE_FILES.includes(fileName)) continue;
        for (const route of fileRoutes) {
          if (route.kind !== 'string') continue;
          const samplePath = route.pattern.replace(/:[^/]+/g, 'sample');
          const fresh = await loadRoutesTwoTier(BOOT_ROUTE_FILES, undefined, { hints: DEFERRED_ROUTE_HINTS });
          const resolved = await fresh.resolve(route.methods[0], samplePath);
          assert.equal(
            hasRouteMatch(resolved, route.methods[0], samplePath),
            true,
            `${route.methods[0]} ${samplePath} (${fileName}) did not match after resolve`
          );
          assert.equal(
            fresh.fullRoutes,
            null,
            `${route.methods[0]} ${samplePath} (${fileName}) fell through to bulk loadRest()`
          );
        }
      }

      // warmRest pauses immediately when shouldPause() is true and finishes once allowed.
      const pausedPlan = await loadRoutesTwoTier(BOOT_ROUTE_FILES, undefined, { hints: DEFERRED_ROUTE_HINTS });
      await pausedPlan.warmRest({ shouldPause: () => true });
      assert.equal(pausedPlan.fullRoutes, null, 'warmRest must not finish while paused');
      await pausedPlan.warmRest({ shouldPause: () => false });
      assert.ok(pausedPlan.fullRoutes, 'warmRest must finish once unpaused');
    });

    // 10. Order of things: saving a day, a note, and a chapter never waits for cold indexing to finish.
    await check('saving a day, a note, and a chapter finishes before cold indexing ends', async () => {
      const coldDir = path.join(tmpRoot, 'cold-order');
      await generateSyntheticArchive({ archiveDir: coldDir, books: 10, notes: 0, manuscripts: 0, seed: 2, force: true });
      const dayRel = 'memory/yours/2026-01-01-shore.md';
      const dayHead = '---\nid: h-order-shore\ndate: 2026-01-01\ntitle: Shore\n---\n\n';
      await fs.mkdir(path.join(coldDir, 'memory', 'yours'), { recursive: true });
      await fs.writeFile(path.join(coldDir, dayRel), dayHead + 'Low water.', 'utf8');

      const msDir = path.join(coldDir, 'manuscripts', 'ms-order');
      await fs.mkdir(msDir, { recursive: true });
      const chBefore = 'The tide reached the outer marker before dawn.';
      await fs.writeFile(path.join(msDir, '01-tide-1.md'), chBefore, 'utf8');
      await fs.writeFile(
        path.join(msDir, 'manuscript.json'),
        JSON.stringify({ id: 'ms-order', title: 'Order', kind: 'novel', chapters: [{ n: 1, file: '01-tide-1.md', title: 'Tide 1', words: 8 }], words: 8 }),
        'utf8'
      );

      const notesDir = path.join(coldDir, 'memory', 'notes');
      await fs.mkdir(notesDir, { recursive: true });
      const noteBefore = 'Station 0. See [[Station 1]].';
      await fs.writeFile(path.join(notesDir, 'Station 0.md'), noteBefore, 'utf8');
      for (let i = 1; i < 600; i++) {
        await fs.writeFile(
          path.join(notesDir, `Station ${i}.md`),
          `The tide at station ${i}. Compare [[Station ${(i + 1) % 600}]] and [[Station ${(i + 17) % 600}]]. #shore`,
          'utf8'
        );
      }

      const srv = await startServer({ archiveDir: coldDir, port: 0 });
      try {
        const index = getActiveArchiveIndex(coldDir);
        assert.equal(index.isColdIndexing(), true, 'archive must still be cold indexing when saves start');
        const base = `http://127.0.0.1:${srv.port}`;
        const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
        const timeline = [];
        const coldDone = index.waitForColdIndex().then(() => { timeline.push('cold-index-done'); });

        const putSave = async (label, url, payload, rel, expected) => {
          const res = await fetch(`${base}${url}`, { method: 'PUT', headers, body: JSON.stringify(payload) });
          assert.equal(res.status, 200, `${label} save failed with ${res.status}`);
          const onDisk = await fs.readFile(path.join(coldDir, rel), 'utf8');
          assert.equal(onDisk, expected, `${label} bytes missing on disk at reply`);
          timeline.push(label);
        };

        const dayAfter = 'Low water. High water.';
        const noteAfter = noteBefore + ' A new line.';
        const chAfter = chBefore + '!';
        await Promise.all([
          coldDone,
          putSave('day', '/api/memory/h-order-shore', { was: 'Low water.', body: dayAfter }, dayRel, dayHead + dayAfter),
          putSave('note', '/api/notes/file', { path: 'Station 0.md', expectedRev: contentRevision(noteBefore), content: noteAfter }, 'memory/notes/Station 0.md', noteAfter),
          putSave('chapter', '/api/manuscripts/ms-order/draft', { order: [{ n: 1, title: 'Tide 1' }], texts: { '01': chAfter }, base: { '01': contentRevision(chBefore) } }, 'manuscripts/ms-order/01-tide-1.md', chAfter),
        ]);

        const indexPos = timeline.indexOf('cold-index-done');
        for (const label of ['day', 'note', 'chapter']) {
          const savePos = timeline.indexOf(label);
          assert.ok(savePos !== -1 && savePos < indexPos, `${label} waited for cold index (${timeline.join(' -> ')})`);
        }
      } finally {
        await srv.close();
      }
    });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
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
