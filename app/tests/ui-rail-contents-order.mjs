#!/usr/bin/env node
// Verifies that the Reader left-rail Contents list keeps canonical spine order even when a book is opened directly past Chapter 1.
import assert from 'node:assert/strict';
import { openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('opening a book directly at Chapter 42 keeps left-rail Contents in canonical spine order', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?nav=left&theme=proof&light=night', ready: '.book .blk' });
  await p.waitForFunction(() => window.ALEXANDRIA?.isWorkTextsLoaded('w-moby-dick'), null, { timeout: 15000 });

  // Open or peek the left rail so the Reader Contents list is rendered.
  const isFolded = await p.evaluate(() => document.documentElement.dataset.railFolded === 'true');
  if (isFolded) {
    await p.mouse.move(960, 540);
    await p.mouse.move(2, 540);
    await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
  }
  await p.waitForSelector('#head .rh-list[data-work="w-moby-dick"] .rh-ch', { timeout: 10000 });

  const { expected, actual } = await p.evaluate(() => {
    const work = window.ALEXANDRIA.get('w-moby-dick');
    const expectedIds = (work.anchorTexts || []).slice(0, 12);
    const actualIds = [...document.querySelectorAll('#head .rh-list[data-work="w-moby-dick"] .rh-ch')]
      .slice(0, 12)
      .map((el) => el.dataset.text);
    return { expected: expectedIds, actual: actualIds };
  });

  assert.equal(actual.length, expected.length, `Expected ${expected.length} initial chapters in rail`);
  assert.deepEqual(actual, expected, `Rail Contents must follow canonical spine order (got ${JSON.stringify(actual)} vs ${JSON.stringify(expected)})`);
  await p.close();
});

await t.finish();
