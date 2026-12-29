#!/usr/bin/env node
// Verifies that cloud placeholder files (.onedrive / .icloud) surface the "Still arriving"
// notice in Studio and Reader and clear automatically once hydrated.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';

const MS_ID = 'ms-salt';
const WORK_ID = 'w-harbor';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-still-arriving-'));
const runner = createRunner();
const browser = await launchBrowser();
let srv = null;

try {
  await ensureArchiveLayout(root);

  // Novel with chapter 1 present and chapter 2 as a .onedrive placeholder
  const msDir = path.join(root, 'manuscripts', MS_ID);
  await fs.mkdir(msDir, { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id: MS_ID,
    title: 'The Salt Assize',
    kind: 'novel',
    chapters: [
      { id: `${MS_ID}/01`, n: 1, title: 'The Tally', file: '01-the-tally.md' },
      { id: `${MS_ID}/02`, n: 2, title: 'Cold Water', file: '02-cold-water.md' },
    ],
  });
  await atomicWriteFile(path.join(msDir, '01-the-tally.md'), 'Ines counted the baskets on the quay.\n', 'utf8');
  await fs.writeFile(path.join(msDir, '02-cold-water.md.onedrive'), Buffer.alloc(0));

  // Book with chapter 1 present and chapter 2 as a .onedrive placeholder
  const textDir = path.join(root, 'books', WORK_ID, 'text');
  await fs.mkdir(textDir, { recursive: true });
  await atomicWriteJson(path.join(root, 'books', WORK_ID, 'meta.json'), {
    id: WORK_ID,
    title: 'The Harbor Chronicles',
    short: 'Harbor Chronicles',
    author: 'Clara Vermeer',
    authorSort: 'Vermeer, Clara',
    year: 1894,
    language: 'English',
    kind: 'novel',
    status: 'reading',
    progress: 0.2,
    pages: 100,
    quotable: true,
    textIds: ['t-harbor-1', 't-harbor-2'],
  });
  await atomicWriteJson(path.join(textDir, '001.json'), {
    id: 't-harbor-1',
    workId: WORK_ID,
    n: 1,
    title: 'I. The Lower Quay',
    short: 'The Lower Quay',
    label: 'Chapter 1',
    form: 'prose',
    words: 40,
    blocks: [
      { id: 't-harbor-1:1', kind: 'h', text: 'I. The Lower Quay' },
      { id: 't-harbor-1:2', kind: 'p', text: 'The morning tide drew back from the timber pilings.' },
    ],
    footnotes: [],
  });
  await fs.writeFile(path.join(textDir, '002.json.onedrive'), Buffer.alloc(0));

  srv = await startServer({ archiveDir: root, port: 0 });
  const base = `http://${srv.host}:${srv.port}`;

  await runner.check('Studio shows "Still arriving" on a .onedrive placeholder chapter and clears when hydrated', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(15000));

    await page.goto(`${base}/ui/index.html?theme=proof&light=night&nohint#studio/${MS_ID}/02`, { timeout: 45000 });
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForSelector('p#two');
    const text = await page.textContent('p#two');
    assert.equal(text.trim(), 'Still arriving');

    // Hydrate chapter 2 placeholder -> "Still arriving" disappears and chapter text arrives
    await fs.rm(path.join(msDir, '02-cold-water.md.onedrive'), { force: true });
    await atomicWriteFile(path.join(msDir, '02-cold-water.md'), 'Cold water slapped against the pilings.\n', 'utf8');
    await page.waitForFunction(() => !document.querySelector('#two'), { timeout: patient(10000) });

    await ctx.close();
  });

  await runner.check('Reader shows "Still arriving" when a book chapter is a .onedrive placeholder', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(15000));

    await page.goto(`${base}/ui/index.html?theme=proof&light=night&nohint#reader/${WORK_ID}`, { timeout: 45000 });
    await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.());
    await page.waitForSelector('p#two');
    const text = await page.textContent('p#two');
    assert.equal(text.trim(), 'Still arriving');

    await ctx.close();
  });
} finally {
  await browser.close();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
