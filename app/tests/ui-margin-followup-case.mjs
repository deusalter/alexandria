#!/usr/bin/env node
// A question or follow-up question shown in a margin gloss renders in the person's own letters, never forced to capitals.
import fs from 'node:fs';
import path from 'node:path';
import {
  authenticateContext,
  startRealServer,
  launchBrowser,
  createRunner,
  createSampleEpub,
  importEpubApi,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (a, b, msg) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg}: expected ${sb}, got ${sa}`);
};

const SHOT_DIR = process.env.MARGIN_CASE_SHOT_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const srv = await startRealServer({ env: { ALEXANDRIA_AGENTS: 'none' } });
const browser = await launchBrowser();
const pageErrors = [];

const put = (at, text) => {
  const file = path.join(srv.archiveDir, at);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const body = Array.from({ length: 12 }, (_, i) =>
  `Paragraph ${i + 1}. In the long quiet hours before dawn, the observatory dome swung slowly toward the meridian while the assistant recorded the barometric pressure, the chill of the iron rail, and the steady tick of the sidereal clock in the narrow linen-bound ledger beside the brass eyepiece.`);

const { work } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({
    title: 'Meridian Ledger',
    author: 'Clara Finch',
    year: '1898',
    chapters: [{ title: 'Chapter 1. The Observatory Hill', body }],
  }),
  'meridian-followup-case.epub',
);

const meta = JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'books', work.id, 'meta.json'), 'utf8'));
const chId = meta.toc[0].textId;

put('summons/s-fu1.json', JSON.stringify({
  id: 's-fu1',
  agent: 'claude',
  date: '2026-12-21',
  prompt: 'Why did dry air stabilize the chronometer?',
  response: ['Low humidity kept the oil film even on the balance pivots.'],
  followups: [
    { who: 'you', text: 'How many arc-minutes was the drift?' },
    { who: 'claude', text: 'Under three arc-minutes over a full winter quarter, according to Osterwald.' },
  ],
  anchor: {
    workId: work.id,
    textId: chId,
    block: `${chId}:1`,
    ref: `${chId}:1`,
    start: 0,
    quote: 'Paragraph 1. In the long quiet hours before dawn',
  },
  place: 'reader',
  surface: 'reader',
}));

const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await authenticateContext(context, srv);
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

try {
  for (const [theme, light, w, h, shotName] of [
    ['proof', 'night', 1920, 1080, '01-proof-night-1920-margin-followup.png'],
    ['engine', 'day', 1440, 900, ''],
    ['mordant', 'day', 1280, 800, '02-mordant-day-1280-margin-followup.png'],
    ['fairsheet', 'day', 1440, 900, ''],
    ['glossa', 'day', 1440, 900, ''],
    ['habitus', 'night', 1440, 900, ''],
    ['legenda', 'night', 1440, 900, ''],
    ['lucubration', 'night', 1440, 900, ''],
    ['selvedge', 'day', 1440, 900, ''],
    ['tacet', 'day', 1440, 900, ''],
    ['zwischenraum', 'night', 1440, 900, ''],
  ]) {
    await runner.check(`${theme} (${light}): follow-up question in margin keeps the person's own letter case`, async () => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader/${chId}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      if (await page.locator('.book.turned').count()) {
        await page.click('.read-foot button:text-is("Pages")');
        await page.waitForSelector('.book.scrolled .blk');
      }
      await page.waitForSelector('.book .margin .gloss .mk-asked');
      await page.locator('.book .blk').first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(120);

      const style = await page.locator('.book .margin .gloss .mk-asked').first().evaluate((el) => {
        const cs = getComputedStyle(el);
        const pCs = getComputedStyle(el.parentElement);
        return {
          text: el.textContent.trim(),
          rendered: el.innerText.trim(),
          textTransform: cs.textTransform,
          parentTextTransform: pCs.textTransform,
          fontVariantCaps: cs.fontVariantCaps,
        };
      });

      equal(style.text, 'How many arc-minutes was the drift?', 'follow-up question text');
      equal(style.rendered, 'How many arc-minutes was the drift?', 'rendered case must match original letters');
      equal(style.textTransform, 'none', `${theme} .mk-asked text-transform must be none`);
      equal(style.parentTextTransform, 'none', `${theme} .gf text-transform must be none`);
      equal(style.fontVariantCaps, 'normal', `${theme} .mk-asked font-variant-caps must be normal`);

      if (SHOT_DIR && shotName) {
        await page.screenshot({ path: path.join(SHOT_DIR, shotName) });
      }
    });
  }

  await runner.check('No page errors occurred', async () => {
    equal(pageErrors.length, 0, 'page errors: ' + pageErrors.join('; '));
  });
} finally {
  await browser.close();
  await srv.stop();
}

process.exit(runner.finish() ? 1 : 0);
