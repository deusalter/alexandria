#!/usr/bin/env node
// Graph first-open guard: opening #graph skips unrelated lazy stylesheets, renders the calm
// pencil/cached veil before requesting the graph iframe, and serves /api/corpus.js?mode=graph
// with exact round-trip of tricky characters via JSON.parse.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const tmpArchive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-first-open-'));
let srv = null;
let browser = null;

try {
  await generateSyntheticArchive({
    archiveDir: tmpArchive,
    books: 4,
    chapters: 3,
    notes: 16,
    manuscripts: 1,
    memories: 2,
    seed: 19,
    force: true,
  });

  // Add a note containing tricky characters for inline script JSON.parse escaping.
  const trickyNote = path.join(tmpArchive, 'memory', 'notes', 'Tricky Script Note.md');
  fs.mkdirSync(path.dirname(trickyNote), { recursive: true });
  fs.writeFileSync(
    trickyNote,
    '# Tricky Script Note\n\nMentions "quotes", \\backslashes\\, </script> tags, and line\u2028sep.\n',
    'utf8',
  );

  srv = await startRealServer({ archiveDir: tmpArchive, keepArchive: true });
  for (const end = Date.now() + 60000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    assert.ok(Date.now() < end, 'archive still indexing');
    await new Promise(r => setTimeout(r, 100));
  }

  await runner.check('/api/corpus.js?mode=graph evaluates cleanly via JSON.parse and preserves tricky strings', async () => {
    const res = await fetch(`${srv.baseUrl}/api/corpus.js?mode=graph`, { headers: srv.headers });
    assert.equal(res.status, 200);
    const script = await res.text();
    assert.ok(script.includes('var A = JSON.parse('), 'expected JSON.parse wrapper for A');
    assert.ok(script.includes('var PRECOMPUTED_GRAPH = JSON.parse('), 'expected JSON.parse wrapper for PRECOMPUTED_GRAPH');
    assert.ok(!script.includes('</script>'), 'script must escape </script>');
    const ctx = { window: {} };
    ctx.globalThis = ctx;
    vm.runInNewContext(script, ctx);
    const A = ctx.window.ALEXANDRIA;
    assert.ok(A && typeof A.makeGraph === 'function', 'ALEXANDRIA.makeGraph should exist');
    const g = A.makeGraph({ seed: 1 });
    assert.ok(Array.isArray(g.nodes) && g.nodes.length > 0, 'graph should have nodes');
    const tricky = (A.linkedNotes || []).find(n => String(n.title || n.relPath || '').includes('Tricky'));
    if (tricky) {
      assert.ok(String(tricky.opening || '').includes('</script>'), 'tricky opening should round-trip verbatim');
      assert.ok(String(tricky.opening || '').includes('\u2028'), 'line separator should round-trip verbatim');
    }
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.requestIdleCallback = () => 0; });

  const requests = [];
  page.on('request', req => {
    const url = req.url();
    if (url.startsWith(srv.baseUrl)) requests.push(url.slice(srv.baseUrl.length).split('?')[0]);
  });

  await runner.check('opening #graph skips unrelated lazy stylesheets and mounts veil before iframe', async () => {
    let sawVeilBeforeIframe = null;
    await page.route(/\/graphs\/\w+\/index\.html/, async route => {
      sawVeilBeforeIframe ??= await page.evaluate(() => Boolean(document.querySelector('.gv-sketch, .gv-pic'))).catch(() => false);
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&fresh=1#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state=ready]', { timeout: 25000 });
    assert.equal(sawVeilBeforeIframe, true, 'pencil/cached veil must be in DOM before graph iframe is requested');

    const extraCss = requests.filter(r => /\/ui\/css\/(desk|studio-table|your-reading|questions|table|press|bringin|sources|settings|backup|filing)\.css$/.test(r));
    assert.deepEqual(extraCss, [], `Graph waited for unrelated stylesheets on first open: ${extraCss.join(', ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(tmpArchive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
