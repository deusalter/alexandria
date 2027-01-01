#!/usr/bin/env node
// Verifies that the "Two versions" tab (#two) remains visible while writing in Studio
// (body.writing) and is never clipped at the top edge when no top bar is shown.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';

const MS_ID = 'ms-salt';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-two-tab-'));
const runner = createRunner();
const browser = await launchBrowser();
let srv = null;

try {
  await ensureArchiveLayout(root);
  const msDir = path.join(root, 'manuscripts', MS_ID);
  await fs.mkdir(msDir, { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id: MS_ID,
    title: 'The Salt Assize',
    kind: 'novel',
    chapters: [{ id: `${MS_ID}/01`, n: 1, title: 'The Tally', file: '01-the-tally.md' }],
  });
  await atomicWriteFile(path.join(msDir, '01-the-tally.md'), 'Ines counted the salt sacks on the lower quay.\n', 'utf8');
  await atomicWriteFile(path.join(msDir, '01-the-tally-MacBook-Pro.md'), 'Ines counted the salt sacks while rain fell on the quay.\n', 'utf8');

  srv = await startServer({ archiveDir: root, port: 0 });
  const base = `http://${srv.host}:${srv.port}`;

  await runner.check('Two versions tab stays visible while writing and is not clipped at the top edge', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(patient(15000));

    await page.goto(`${base}/ui/index.html?theme=proof&light=night&nohint#studio/${MS_ID}/01`, { timeout: 45000 });
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForSelector('a#two');

    // Focus the editor and type so body enters writing/quiet state
    await page.evaluate(() => {
      const v = AX.state.page.view;
      v.dispatch({ selection: { anchor: v.state.doc.length } });
      v.focus();
    });
    await page.keyboard.type(' Another sentence while typing.');

    const info = await page.evaluate(() => {
      const el = document.querySelector('a#two');
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        text: el.textContent.trim(),
        opacity: Number(cs.opacity),
        top: r.top,
        right: r.right,
        width: r.width,
        height: r.height,
        bodyClasses: document.body.className,
      };
    });

    assert.equal(info.text, 'Two versions');
    assert.ok(info.opacity >= 0.75, `expected visible #two while writing, got opacity=${info.opacity} (classes=${info.bodyClasses})`);
    assert.ok(info.top >= 4, `expected #two clear of the top edge, got top=${info.top}`);
    assert.ok(info.width > 40 && info.height >= 20, `expected non-collapsed #two box`);

    await ctx.close();
  });
} finally {
  await browser.close();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
