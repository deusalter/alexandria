#!/usr/bin/env node
// Live state.json refresh test:
// When another computer updates state.json on disk (e.g. a newer reading place in a book),
// an already-open browser refreshes its in-memory store instead of opening the stale chapter
// and overwriting state.json back to the older place.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';

const WORK_ID = 'w-harbor';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-live-state-sync-'));
const runner = createRunner();
const browser = await launchBrowser();
let srv = null;

async function writeBook(dir) {
  const textDir = path.join(dir, 'books', WORK_ID, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textIds = [];
  for (let n = 1; n <= 3; n += 1) {
    const id = `t-harbor-${n}`;
    textIds.push(id);
    const blocks = [
      { id: `${id}:1`, kind: 'h', text: `Chapter ${n}` },
      ...Array.from({ length: 14 }, (_, i) => ({
        id: `${id}:${i + 2}`,
        kind: 'p',
        text: `Chapter ${n} paragraph ${i + 1}. The tide drew back across the stone quay while the lantern burned behind frosted glass.`,
      })),
    ];
    await atomicWriteJson(path.join(textDir, `${String(n).padStart(3, '0')}.json`), {
      id,
      workId: WORK_ID,
      n,
      title: `Chapter ${n}`,
      short: `Chapter ${n}`,
      label: `Chapter ${n}`,
      form: 'prose',
      words: 240,
      blocks,
      footnotes: [],
    });
  }
  await atomicWriteJson(path.join(dir, 'books', WORK_ID, 'meta.json'), {
    id: WORK_ID,
    title: 'Harbor Notes',
    short: 'Harbor Notes',
    author: 'Clara Vermeer',
    authorSort: 'Vermeer, Clara',
    year: 1901,
    language: 'English',
    kind: 'novel',
    status: 'reading',
    progress: 0.3,
    pages: 120,
    quotable: true,
    textIds,
  });
}

try {
  await ensureArchiveLayout(root);
  await writeBook(root);
  const t1 = Date.now() * 1000;
  await atomicWriteJson(path.join(root, 'state.json'), {
    theme: 'proof',
    light: 'night',
    [`place.${WORK_ID}`]: { textId: 't-harbor-2', block: 't-harbor-2:5', at: 0, book: 0.45 },
    _rev: {
      theme: { seq: t1, at: Date.now() },
      light: { seq: t1 + 1, at: Date.now() },
      [`place.${WORK_ID}`]: { seq: t1 + 2, at: Date.now() },
    },
  });

  srv = await startServer({ archiveDir: root, port: 0 });
  const base = `http://${srv.host}:${srv.port}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(15000));

  await runner.check('already-open browser picks up a synced reading place from state.json without overwriting it', async () => {
    await page.goto(`${base}/ui/index.html?theme=proof&light=night&nohint#library`, { timeout: 45000 });
    await page.waitForSelector('.shelf, .lib-hand, main');

    // Verify initial store has Chapter 2
    const before = await page.evaluate((id) => window.AX?.store?.get?.(`place.${id}`), WORK_ID);
    assert.equal(before?.textId, 't-harbor-2');

    // Simulate another computer advancing to Chapter 3 and syncing state.json to disk
    const curState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    const nextSeq = Math.max(Date.now() * 1000 + 50000, (curState._rev?.[`place.${WORK_ID}`]?.seq || 0) + 10000);
    curState[`place.${WORK_ID}`] = { textId: 't-harbor-3', block: 't-harbor-3:4', at: 0, book: 0.78 };
    curState._rev = {
      ...(curState._rev || {}),
      [`place.${WORK_ID}`]: { seq: nextSeq, at: Date.now() + 5000 },
    };
    await atomicWriteJson(path.join(root, 'state.json'), curState);

    // Wait for the already-open browser's store to refresh from SSE / state.json
    await page.waitForFunction(
      (id) => window.AX?.store?.get?.(`place.${id}`)?.textId === 't-harbor-3',
      WORK_ID,
      { timeout: patient(10000) }
    );

    // Navigate to the book in the same open tab -> must open Chapter 3 and preserve it on disk
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, WORK_ID);
    await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-3', { timeout: patient(10000) });
    await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });

    const diskAfter = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    assert.equal(diskAfter[`place.${WORK_ID}`]?.textId, 't-harbor-3', 'state.json on disk kept Chapter 3');
  });

  await runner.check('local unsent key is not overwritten by a concurrent state.json refresh', async () => {
    // Pause PUT /api/state briefly while a refresh happens
    let releasePut;
    const putHeld = new Promise((r) => { releasePut = r; });
    await page.route('**/api/state', async (route) => {
      if (route.request().method() === 'PUT') {
        await putHeld;
      }
      await route.continue();
    });

    await page.evaluate(() => {
      window.AX.store.set('custom.localKey', 'from-this-tab', { immediate: true });
    });
    await page.evaluate(async () => { await window.AX.store.refresh(); });
    const valDuring = await page.evaluate(() => window.AX.store.get('custom.localKey'));
    assert.equal(valDuring, 'from-this-tab', 'in-flight local write survived refresh');
    releasePut();
    await page.unroute('**/api/state');
  });

  await ctx.close();
} finally {
  await browser.close();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
