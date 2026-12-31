#!/usr/bin/env node
// What the app remembers (state.json) follows what was changed: also a list or record that was changed where it lies,
// also when very much changes in one moment, and also when one thing in a lot is refused.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, waitForCondition } from './ui-harness.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ax-remembered-')), runner = createRunner();
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8')); } catch { return {}; } };
await ensureArchiveLayout(root);
fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify({ kept: { page: { marked: [{ id: 'a' }] } } }));
const srv = await startServer({ archiveDir: root, port: 0 }), base = `http://${srv.host}:${srv.port}`, browser = await launchBrowser();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
  const page = await ctx.newPage(); page.setDefaultTimeout(patient(15000));
  await page.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#library`); await page.waitForFunction(() => window.AX?.store);

  await runner.check('a record changed where it lies is told, each time', async () => {
    await page.evaluate(() => { const { store } = window.AX, kept = store.get('kept'); kept.page.marked[0].is = 'read'; store.set('kept', kept); });
    await waitForCondition(() => state().kept?.page.marked[0].is === 'read', 'the first change is on disk');
    await page.evaluate(() => { const { store } = window.AX, kept = store.get('kept'); kept.page.marked.push({ id: 'b' }); store.set('kept', kept); });
    await waitForCondition(() => state().kept?.page.marked.length === 2, 'the second change is on disk');
  });
  await runner.check('the same again is not told again', async () => {
    let told = 0; const count = (r) => { if (r.method() === 'PUT' && r.url().endsWith('/api/state') && /"kept"/.test(r.postData() || '')) told++; };
    page.on('request', count);
    await page.evaluate(async () => { const { store } = window.AX; store.set('kept', structuredClone(store.get('kept'))); store.set('after', 1); await store.settled(); });
    page.off('request', count); assert.equal(told, 0); assert.equal(state().after, 1);
  });
  await runner.check('two hundred things and a long one in one moment are all kept', async () => {
    await page.evaluate(async () => { const { store } = window.AX; for (let i = 0; i < 200; i++) store.set(`many.${i}`, { i }); store.set('long', 'word '.repeat(30000)); await store.settled(); });
    const now = state(); assert.equal(Object.keys(now).filter((k) => k.startsWith('many.')).length, 200); assert.equal(now.long?.length, 150000);
  });
  await runner.check('much more than a browser sends at a time is all told without another word', async () => {
    await page.evaluate(() => { const { store } = window.AX; for (let i = 0; i < 8; i++) store.set(`big.${i}`, { t: 'x'.repeat(30000) }); });
    await waitForCondition(() => Object.keys(state()).filter((k) => k.startsWith('big.')).length === 8, 'all eight are on disk');
  });
  await runner.check('one that is refused takes nothing with it', async () => {
    await page.route('**/api/state', (route) => (/"refused"/.test(route.request().postData() || '') ? route.fulfill({ status: 413, contentType: 'application/json', body: '{"error":"Request body is too large."}' }) : route.continue()));
    await page.evaluate(() => { const { store } = window.AX; store.set('before-it', 1); store.set('refused', 2); store.set('behind-it', 3); });
    await waitForCondition(() => state()['before-it'] === 1 && state()['behind-it'] === 3, 'its neighbours are on disk');
    assert.equal(state().refused, undefined); await page.unroute('**/api/state');
  });
  await ctx.close();
} finally {
  await browser.close(); await srv.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
