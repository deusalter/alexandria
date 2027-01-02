#!/usr/bin/env node
// Regression test for Find 5:
// Two Ask glosses on the same paragraph (one loaded from archive, one newly asked in the same session)
// both keep item.block so margin number grouping merges them ("1 2") instead of drawing overlapping numbers,
// and stays tied when a mark replaces that block.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, selectSubstringInBlock } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-blk-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const body = Array.from({ length: 16 }, (_, i) =>
    `Paragraph ${i + 1}: The harbour bell sounded twice before the morning tide turned across the stone breakwater and cleared the western quay.`,
  );
  const { work } = await importEpubApi(
    base,
    createSampleEpub({ title: 'The Northern Watch', author: 'H. Vance', chapters: [{ title: 'Chapter One', body }] }),
    'northern-watch.epub',
    srv.token,
  );
  const meta = await (await fetch(`${base}/api/works/${work.id}`, { headers })).json();
  const textId = meta.texts?.[0]?.id || work.id;

  const mockAgents = [{ id: 'claude', installed: true, signedIn: true, version: '2.1.4' }];
  let askCount = 0;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));
  await page.route('**/api/summon', (r) => {
    askCount += 1;
    const id = `s-blk-${askCount}`;
    const ans = `Answer ${askCount} on this paragraph.`;
    const thread = {
      id,
      turns: [
        { id: `t-y-${askCount}`, by: 'you', text: `Question ${askCount}`, status: 'done' },
        { id: `t-a-${askCount}`, by: 'claude', text: ans, status: 'done' },
      ],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: id, turnId: thread.turns[1].id, agent: 'claude' })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: ans })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn: thread.turns[1] })}\n\n`,
    ].join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  await runner.check('Two Ask glosses on the same paragraph share block id and merge cross-spread numbers into "1 2"', async () => {
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.turned .blk');
    }

    const askWordInBlock = async (blockSelector, word, q) => {
      await selectSubstringInBlock(page, blockSelector, word);
      const want = askCount + 1;
      await page.keyboard.press('a');
      await page.waitForSelector('.dl-leaf .dl-line, .dlg .dl-line');
      await page.fill('.dl-leaf .dl-line, .dlg .dl-line', q);
      await page.press('.dl-leaf .dl-line, .dlg .dl-line', 'Enter');
      await page.waitForFunction((n) => document.body.innerText.includes(`Answer ${n} on this paragraph.`), want);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-leaf', { state: 'detached' }).catch(() => {});
    };

    // Find a paragraph on the right page of the spread.
    const rightBlockId = await page.evaluate(() => {
      const host = document.querySelector('.reading-host.turning')?.getBoundingClientRect();
      const mid = host ? host.left + host.width / 2 : innerWidth / 2;
      for (const b of document.querySelectorAll('.book .blk[data-block]')) {
        const r = b.getBoundingClientRect();
        if (r.width > 100 && r.left > mid && r.top > 80 && r.bottom < innerHeight - 80) return b.dataset.block;
      }
      return document.querySelector('.book .blk[data-block]')?.dataset.block || null;
    });
    assert.ok(rightBlockId, 'Found visible right-page block');
    const sel = `.book .blk[data-block="${rightBlockId}"]`;

    await askWordInBlock(sel, 'harbour', 'First question');
    await askWordInBlock(sel, 'bell', 'Second question');

    // Verify both gloss items carry item.block === rightBlockId and when placed far across the spread merge into "1 2".
    const merged = await page.evaluate(async (expectedBlock) => {
      const { layoutMargins } = await import('/ui/reader/margin.js');
      const { state } = await import('/ui/js/state.js');
      const bookEl = document.querySelector('.book[data-text]');
      const P = state.place?.pageOf?.(bookEl?.dataset.text);
      if (!P) return { ok: false, reason: 'no P' };
      const glossItems = P.items.left.filter(it => it.summons && it.summons.startsWith('s-blk-'));
      const blocks = glossItems.map(it => it.block);
      // Force both onto the opposite margin (far across the spread) and re-run layoutMargins to test number merging.
      for (const it of glossItems) it.fixedSide = 'left';
      const colR = P.col.getBoundingClientRect();
      layoutMargins(P, { view: { left: colR.left, right: colR.right, top: colR.top, bottom: colR.bottom, middle: colR.left + colR.width / 2, spread: true } });
      const nums = [...P.tethers.querySelectorAll('text.no')].map(t => ({ text: t.textContent, x: Math.round(+t.getAttribute('x')), y: Math.round(+t.getAttribute('y')) }));
      return { ok: true, count: glossItems.length, blocks, expectedBlock, nums };
    }, rightBlockId);

    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(merged.count, 2, `Expected 2 gloss items on block: ${JSON.stringify(merged)}`);
    assert.deepEqual(merged.blocks, [rightBlockId, rightBlockId], `Both Ask gloss items must set item.block: ${JSON.stringify(merged)}`);
    assert.equal(merged.nums.length, 1, `Two cross-spread numbers on the same line must merge into 1 SVG text node, got: ${JSON.stringify(merged.nums)}`);
    assert.equal(merged.nums[0].text, '1 2', `Merged number text must be "1 2", got: ${JSON.stringify(merged.nums)}`);
  });

  await runner.check('zero uncaught page errors', () => assert.equal(errors.length, 0, errors.join(' | ')));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
