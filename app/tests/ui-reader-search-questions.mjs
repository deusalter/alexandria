#!/usr/bin/env node
// In-book Search (F) also finds your questions and their answers (including follow-ups),
// listed after the hits in the text under one plain name ("Questions"); pressing leads to the line with the answer open.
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

const SHOT_DIR = process.env.READER_SEARCH_Q_SHOT_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const srv = await startRealServer({ env: { ALEXANDRIA_AGENTS: 'none' } });
const browser = await launchBrowser();
const pageErrors = [];

const put = (at, text) => {
  const file = path.join(srv.archiveDir, at);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const para = (ch, p, special = '') =>
  `Chapter ${ch}, paragraph ${p}. ${special ? special + ' ' : ''}` +
  'In the long quiet hours before dawn, the observatory dome swung slowly toward the meridian while the assistant recorded the barometric pressure, the chill of the iron rail, and the steady tick of the sidereal clock in the narrow ledger.';

const chapters = [
  {
    title: 'Chapter 1. The Observatory Hill',
    body: Array.from({ length: 14 }, (_, i) => para(1, i + 1, i === 4 ? 'The brass chronometer kept a steady rate through the winter frost.' : '')),
  },
  {
    title: 'Chapter 2. Osterwald’s Lemma',
    body: Array.from({ length: 14 }, (_, i) => para(2, i + 1, i === 8 ? 'Osterwald’s Lemma states that dry winter air limits chronometer drift.' : '')),
  },
  {
    title: 'Chapter 3. The Return to Harbour',
    body: Array.from({ length: 14 }, (_, i) => para(3, i + 1)),
  },
];

const { work } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({ title: 'Meridian Ledger', author: 'Clara Finch', year: '1898', chapters }),
  'meridian-search.epub',
);

const meta = JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'books', work.id, 'meta.json'), 'utf8'));
const chIds = meta.toc.map((t) => t.textId);

const seedSummons = (s) => put(`summons/${s.id}.json`, JSON.stringify(s));
seedSummons({
  id: 's-sq1',
  agent: 'claude',
  date: '2026-12-21',
  prompt: 'Why does dry winter air keep chronometer drift so small?',
  response: ['Low humidity stabilizes the lubricant viscosity on the balance staff and keeps the bimetallic rim predictable.'],
  followups: [
    { who: 'you', text: 'What alloy did they use for the balance spring?' },
    { who: 'claude', text: 'Late nineteenth-century makers shifted to invar-like nickel steel to tame thermal lag.' },
  ],
  anchor: { workId: work.id, textId: chIds[1], block: `${chIds[1]}:9`, ref: `${chIds[1]}:9`, start: 0, quote: 'Osterwald’s Lemma states that dry winter air limits chronometer drift.' },
  place: 'reader',
  surface: 'reader',
});
seedSummons({
  id: 's-sq2',
  kind: 'explain',
  agent: 'codex',
  date: '2026-12-22',
  prompt: 'Explain this passage',
  response: ['A marine chronometer kept indoors at an observatory still needed a dry cellar to avoid hairspring rust.'],
  anchor: { workId: work.id, textId: chIds[0], block: `${chIds[0]}:5`, ref: `${chIds[0]}:5`, start: 0, end: 66, quote: 'The brass chronometer kept a steady rate through the winter frost.' },
  explain: { depth: 'brief', wholePage: false },
  place: 'reader',
  surface: 'reader',
});

const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await authenticateContext(context, srv);
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

try {
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${chIds[2]}`, { waitUntil: 'load' });
  await page.waitForSelector('.book .blk');
  await page.waitForFunction(() => (window.ALEXANDRIA?.summons?.length || 0) >= 2);
  if (!(await page.locator('.book.turned').count())) {
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });
  }

  await runner.check('In-book Search lists question and answer hits after text hits under one plain "Questions" heading', async () => {
    await page.keyboard.press('f');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-find');
    await page.locator('.page-panel .pp-find').fill('chronometer');
    await page.waitForSelector('.page-panel .pp-q-head');
    // What was asked is here already, the words of the book are looked for: both must come.
    await page.waitForSelector('.page-panel .pp-list > .pp-row:not(.pp-question)');

    const structure = await page.locator('.page-panel .pp-list > *').evaluateAll((els) =>
      els.map((el) => ({
        cls: el.className,
        text: el.textContent.replace(/\s+/g, ' ').trim(),
      })));

    const firstTextHit = structure.findIndex((x) => x.cls.includes('pp-row') && !x.cls.includes('pp-question'));
    const qHeadIdx = structure.findIndex((x) => x.cls.includes('pp-q-head'));
    const qRows = structure.filter((x) => x.cls.includes('pp-question'));

    ok(firstTextHit >= 0, 'expected text hits for "chronometer": ' + JSON.stringify(structure));
    ok(qHeadIdx > firstTextHit, `Questions heading must stand after text hits (text=${firstTextHit}, head=${qHeadIdx})`);
    equal(structure[qHeadIdx].text, 'Questions', 'plain Questions heading');
    equal(qRows.length, 2, 'both question and explain hits matched "chronometer"');
    ok(structure.slice(qHeadIdx + 1).every((x) => x.cls.includes('pp-question')), 'all question hits grouped under the single heading');

    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '01-proof-night-1920-search-questions.png') });
    }
  });

  await runner.check('Searching a word found only in an answer or follow-up finds the question and opens the answer at its line', async () => {
    // "viscosity" is only in the agent's answer, not in the book text
    await page.locator('.page-panel .pp-find').fill('viscosity');
    await page.waitForSelector('.page-panel .pp-row.pp-question .pp-q-ans b:has-text("viscosity")');
    const countText = await page.locator('.page-panel .pp-count').textContent();
    equal(countText?.trim(), '1', 'count includes answer-only hit');

    // Follow-up word "invar" also matches
    await page.locator('.page-panel .pp-find').fill('invar');
    await page.waitForSelector('.page-panel .pp-row.pp-question .pp-q-ans b:has-text("invar")');

    // Pressing the hit jumps to Chapter 2 and opens the Ask answer (showing the latest follow-up turn)
    await page.locator('.page-panel .pp-row.pp-question').first().click();
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    await page.waitForSelector('.dlg >> text=invar-like nickel steel', { timeout: 6000 });
    const activeCh = await page.evaluate(() => document.querySelector('.book')?.dataset.text || '');
    equal(activeCh, chIds[1], 'jumped to Chapter 2 from in-book search');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'hidden' });
  });

  await runner.check('Pressing an Explain search hit jumps to its line and opens the Explain card', async () => {
    await page.keyboard.press('f');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-find');
    await page.locator('.page-panel .pp-find').fill('hairspring');
    await page.waitForSelector('.page-panel .pp-row.pp-question');
    await page.locator('.page-panel .pp-row.pp-question').first().click();
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    await page.waitForSelector(':is(.ex-leaf, .ex-card) >> text=dry cellar to avoid hairspring rust', { timeout: 6000 });
    const activeCh = await page.evaluate(() => document.querySelector('.book')?.dataset.text || '');
    equal(activeCh, chIds[0], 'jumped to Chapter 1 for Explain hit');
    await page.keyboard.press('Escape');
  });

  await runner.check('Mordant day 1280x800 renders in-book search question hits cleanly', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${chIds[2]}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('f');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-find');
    await page.locator('.page-panel .pp-find').fill('chronometer');
    await page.waitForSelector('.page-panel .pp-q-head');
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '02-mordant-day-1280-search-questions.png') });
    }
  });

  await runner.check('No page errors occurred', async () => {
    equal(pageErrors.length, 0, 'page errors: ' + pageErrors.join('; '));
  });
} finally {
  await browser.close();
  await srv.stop();
}

runner.finish();
