import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer, startServer } from '../server/index.mjs';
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
