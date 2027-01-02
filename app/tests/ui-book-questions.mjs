#!/usr/bin/env node
// Shared book questions list:
// 1. Reader's Contents panel shows Questions beside Contents and Notes (question first, chapter and page,
//    first words of the answer; pressing leads to the exact line with the answer open).
// 2. Book's own page lays questions among its slips by the page they stand on, with their count,
//    matching the Reader's exact order and whole-book page numbers; pressing opens the line with the answer open.
// 3. Also works when a book has only questions (no marks/notes) and in the Reader's left column.
import fs from 'node:fs';
import path from 'node:path';
import {
  authenticateContext,
  startRealServer,
  launchBrowser,
  createRunner,
  createSampleEpub,
  importEpubApi,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (a, b, msg) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg}: expected ${sb}, got ${sa}`);
};

const SHOT_DIR = process.env.BOOK_QUESTIONS_SHOT_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const srv = await startRealServer({ env: { ALEXANDRIA_AGENTS: 'none' } });
const browser = await launchBrowser();
const pageErrors = [];

const post = async (at, body, method = 'POST') => {
  const r = await fetch(srv.baseUrl + at, {
    method,
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${at}: ${await r.text()}`);
  return r.json();
};
const put = (at, text) => {
  const file = path.join(srv.archiveDir, at);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const para = (ch, p, special = '') =>
  `Chapter ${ch}, paragraph ${p}. ${special ? special + ' ' : ''}` +
  'In the long quiet hours before dawn, the observatory dome swung slowly toward the meridian while the assistant recorded the barometric pressure, the chill of the iron rail, and the steady tick of the sidereal clock in the narrow linen-bound ledger beside the brass eyepiece.';

const chapters = [
  {
    title: 'Chapter 1. The Observatory Hill',
    body: Array.from({ length: 18 }, (_, i) => para(1, i + 1, i === 5 ? 'The glass lens had been ground in Munich during the dry winter of eighty-four.' : '')),
  },
  {
    title: 'Chapter 2. Osterwald’s Lemma',
    body: Array.from({ length: 18 }, (_, i) => para(2, i + 1, i === 10 ? 'Osterwald’s Lemma holds that the chronometer drift stays under three arc-minutes in dry winter air.' : '')),
  },
  {
    title: 'Chapter 3. The Brass Astrolabe',
    body: Array.from({ length: 18 }, (_, i) => para(3, i + 1, i === 7 ? 'The vernier scale on the outer ring was divided into twentieths of a degree.' : '')),
  },
  {
    title: 'Chapter 4. The Winter Ledger',
    body: Array.from({ length: 18 }, (_, i) => para(4, i + 1, i === 4 ? 'Every night without cloud was entered in iron-gall ink at the foot of the page.' : '')),
  },
  {
    title: 'Chapter 5. The Return to Harbour',
    body: Array.from({ length: 16 }, (_, i) => para(5, i + 1)),
  },
];

const { work } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({ title: 'Meridian Ledger', author: 'Clara Finch', year: '1898', chapters }),
  'meridian-ledger.epub',
);

const { work: qOnlyWork } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({
    title: 'Quiet Treatise',
    author: 'Martin Hale',
    year: '1904',
    chapters: [
      { title: 'First Part', body: Array.from({ length: 12 }, (_, i) => para(1, i + 1)) },
      { title: 'Second Part', body: Array.from({ length: 12 }, (_, i) => para(2, i + 1)) },
    ],
  }),
  'quiet-treatise.epub',
);

const readMeta = (id) => JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'books', id, 'meta.json'), 'utf8'));
const meta = readMeta(work.id);
const chIds = meta.toc.map((t) => t.textId);
const qOnlyMeta = readMeta(qOnlyWork.id);
const qOnlyCh1 = qOnlyMeta.toc[0].textId;

// Seed two marks (one with a note) so Contents has Contents + Marks + Notes + Questions
await post('/api/annotations', {
  workId: work.id,
  textId: chIds[0],
  block: `${chIds[0]}:2`,
  start: 0,
  end: 36,
  quote: 'Chapter 1, paragraph 2. In the long',
  note: 'Opening mood of the observatory.',
  date: '2026-12-20',
});
await post('/api/annotations', {
  workId: work.id,
  textId: chIds[3],
  block: `${chIds[3]}:9`,
  start: 0,
  end: 36,
  quote: 'Chapter 4, paragraph 9. In the long',
  note: '',
  date: '2026-12-21',
});

// Seed 4 questions on Meridian Ledger (Ask + Explain + Codex Ask) across ch 1, 2, 3, 4
const seedSummons = (s) => put(`summons/${s.id}.json`, JSON.stringify(s));
seedSummons({
  id: 's-q1',
  agent: 'claude',
  date: '2026-12-20',
  prompt: 'Why was the lens ground in Munich?',
  response: ['Munich opticians like Fraunhofer had perfected flint glass free of striae by the mid-nineteenth century.'],
  anchor: { workId: work.id, textId: chIds[0], block: `${chIds[0]}:6`, ref: `${chIds[0]}:6`, start: 24, quote: 'The glass lens had been ground in Munich' },
  place: 'reader',
  surface: 'reader',
});
seedSummons({
  id: 's-q2',
  agent: 'claude',
  date: '2026-12-21',
  prompt: 'Why does dry winter air keep chronometer drift under three arc-minutes?',
  response: ['Low humidity stabilizes the oil viscosity on the balance staff and keeps the bimetallic rim predictable.'],
  anchor: { workId: work.id, textId: chIds[1], block: `${chIds[1]}:11`, ref: `${chIds[1]}:11`, start: 25, quote: 'Osterwald’s Lemma holds that the chronometer drift stays under three arc-minutes' },
  place: 'reader',
  surface: 'reader',
});
seedSummons({
  id: 's-q3',
  kind: 'explain',
  agent: 'codex',
  date: '2026-12-22',
  prompt: 'Explain this passage',
  response: ['A twentieth-of-a-degree vernier lets an observer read three-minute intervals without magnifying the main scale.'],
  anchor: { workId: work.id, textId: chIds[2], block: `${chIds[2]}:8`, ref: `${chIds[2]}:8`, start: 24, end: 88, quote: 'The vernier scale on the outer ring was divided into twentieths of a degree.' },
  explain: { depth: 'brief', wholePage: false },
  place: 'reader',
  surface: 'reader',
});
seedSummons({
  id: 's-q4',
  agent: 'antigravity',
  date: '2026-12-23',
  prompt: 'Why did astronomers prefer iron-gall ink for cold nights?',
  response: ['Iron-gall ink resists smudging on damp rag paper and stays legible in logbooks for centuries.'],
  anchor: { workId: work.id, textId: chIds[3], block: `${chIds[3]}:5`, ref: `${chIds[3]}:5`, start: 24, quote: 'Every night without cloud was entered in iron-gall ink' },
  place: 'reader',
  surface: 'reader',
});

// Seed 1 question on Quiet Treatise (zero marks, zero notes)
seedSummons({
  id: 's-qonly',
  agent: 'claude',
  date: '2026-12-24',
  prompt: 'What kind of treatise is this?',
  response: ['A brief seasonal chronicle of nocturnal measurements.'],
  anchor: { workId: qOnlyWork.id, textId: qOnlyCh1, block: `${qOnlyCh1}:4`, ref: `${qOnlyCh1}:4`, start: 0, quote: 'Chapter 1, paragraph 4.' },
  place: 'reader',
  surface: 'reader',
});

const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await authenticateContext(context, srv);
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

try {
  // Open Meridian Ledger on Chapter 5 in Proof night 1920x1080 facing pages
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${chIds[4]}`, { waitUntil: 'load' });
  await page.waitForSelector('.book .blk');
  await page.waitForFunction(() => (window.ALEXANDRIA?.summons?.length || 0) >= 5);
  if (!(await page.locator('.book.turned').count())) {
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });
  }
  // Wait for whole-book page counts to settle so both Reader and Book page share exact counts
  await page.waitForFunction(() => (globalThis.ALEXANDRIA_PAGE_COUNTS || []).some((r) => r.exact?.length === 5 && r.exact.every(Number.isInteger)), null, { timeout: 20000 });
  // The number under your eyes does not jump when the count is done: it is taken over when you turn a page.
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((id) => document.querySelector('.book')?.dataset.text === id && /\d of \d/.test(document.querySelector('.reading-host')?.textContent || ''), chIds[3], { timeout: 10000 });

  let readerQuestionList = [];

  await runner.check('Reader Contents panel lists the book’s questions beside Contents and Notes with chapter, page, and answer preview', async () => {
    // Open Contents panel via T
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden])');
    const tabLabels = await page.locator('.page-panel .pp-tabs button').allTextContents();
    ok(tabLabels.includes('Contents'), `missing Contents tab: ${tabLabels}`);
    ok(tabLabels.includes('Notes'), `missing Notes tab: ${tabLabels}`);
    ok(tabLabels.includes('Questions'), `missing Questions tab: ${tabLabels}`);

    await page.locator('.page-panel .pp-tabs button', { hasText: 'Questions' }).click();
    await page.waitForSelector('.page-panel .pp-row.pp-question');

    readerQuestionList = await page.locator('.page-panel .pp-row.pp-question').evaluateAll((els) =>
      els.map((r) => ({
        ask: r.querySelector('.pp-q-ask')?.textContent?.trim() || '',
        ans: r.querySelector('.pp-q-ans')?.textContent?.trim() || '',
        page: r.querySelector('.pp-p')?.textContent?.trim() || '',
        aria: r.getAttribute('aria-label') || '',
      })));

    equal(readerQuestionList.length, 4, 'Reader Contents Questions count');
    ok(readerQuestionList[0].ask.includes('lens ground in Munich'), 'first question order: ' + readerQuestionList[0].ask);
    ok(readerQuestionList[1].ask.includes('chronometer drift'), 'second question order: ' + readerQuestionList[1].ask);
    ok(readerQuestionList[2].ask.includes('Explain'), 'third Explain entry: ' + readerQuestionList[2].ask);
    ok(readerQuestionList[3].ask.includes('iron-gall ink'), 'fourth question order: ' + readerQuestionList[3].ask);
    ok(readerQuestionList.every((q) => q.ans.length > 10 && /^\d+$/.test(q.page)), 'each row needs answer preview & page: ' + JSON.stringify(readerQuestionList));

    const heads = await page.locator('.page-panel .pp-head').allTextContents();
    ok(heads.length === 4, `expected 4 chapter headers, got ${heads.length}: ${heads}`);

    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '01-proof-night-1920-reader-questions.png') });
    }
  });

  await runner.check('Pressing a question in Reader Contents jumps to its exact line and opens the answer (Ask and Explain)', async () => {
    // Press Chapter 2 Ask question while on Chapter 5
    await page.locator('.page-panel .pp-row.pp-question', { hasText: 'chronometer drift' }).click();
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    await page.waitForSelector('.dlg >> text=Low humidity stabilizes the oil viscosity', { timeout: 6000 });
    const activeCh = await page.evaluate(() => document.querySelector('.book')?.dataset.text || '');
    equal(activeCh, chIds[1], 'jumped to Chapter 2');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'hidden' });

    // Press Chapter 3 Explain entry -> opens Explain card at Chapter 3
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel .pp-row.pp-question');
    await page.locator('.page-panel .pp-row.pp-question', { hasText: 'vernier scale' }).click();
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    await page.waitForSelector(':is(.ex-leaf, .ex-card) >> text=twentieth-of-a-degree vernier', { timeout: 6000 });
    const explainCh = await page.evaluate(() => document.querySelector('.book')?.dataset.text || '');
    equal(explainCh, chIds[2], 'jumped to Chapter 3 for Explain');
    await page.keyboard.press('Escape');
  });

  await runner.check('Book’s own page lays questions among its slips by page, matching the Reader list and opening the answer', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library/${work.id}/details`, { waitUntil: 'load' });
    await page.waitForSelector('.book-sheet .bs-tabs');

    const tabs = await page.locator('.bs-tab').allTextContents();
    ok(tabs.some((t) => t === '2 marks'), `missing 2 marks tab: ${tabs}`);
    ok(tabs.some((t) => t === '1 note'), `missing 1 note tab: ${tabs}`);
    ok(tabs.some((t) => t === '4 questions'), `missing 4 questions tab: ${tabs}`);

    await page.locator('.bs-tab', { hasText: '4 questions' }).click();
    await page.waitForSelector('.bs-item.is-question');

    // Wait briefly if chapter blocks are fetched for exact break positioning
    await waitForCondition(async () => {
      const items = await page.locator('.bs-item.is-question').evaluateAll((els) =>
        els.map((el) => ({
          pg: (el.querySelector('.bs-pg')?.textContent || '').replace(/^p\.\s*/, '').trim(),
          q: el.querySelector('.bs-snip-q')?.textContent?.trim() || '',
          a: el.querySelector('.bs-snip-ans')?.textContent?.trim() || '',
        })));
      return items.length === 4 && items.every((it, i) => it.pg === readerQuestionList[i].page);
    }, 'book page question page numbers did not match Reader Contents', 6000);

    const bookPageQuestions = await page.locator('.bs-item.is-question').evaluateAll((els) =>
      els.map((el) => ({
        pg: (el.querySelector('.bs-pg')?.textContent || '').replace(/^p\.\s*/, '').trim(),
        q: el.querySelector('.bs-snip-q')?.textContent?.trim() || '',
        a: el.querySelector('.bs-snip-ans')?.textContent?.trim() || '',
      })));

    equal(bookPageQuestions.map((x) => x.q), readerQuestionList.map((x) => x.ask), 'same questions in same order');
    equal(bookPageQuestions.map((x) => x.pg), readerQuestionList.map((x) => x.page), 'same whole-book page numbers');
    ok(bookPageQuestions.every((x) => x.a.length > 10), 'answer previews shown on book page');

    // Focused passage above shows the active question & answer
    const focusQ = await page.locator('.bs-focus .bs-focus-q').textContent();
    const focusAns = await page.locator('.bs-focus .bs-focus-ans').textContent();
    ok(focusQ && focusAns, `focused question missing: ${focusQ} / ${focusAns}`);

    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '02-proof-night-1920-book-page-questions.png') });
    }

    // Pressing a question row on the book's own page opens Reader at that exact line with the answer open
    await page.locator('.bs-item.is-question', { hasText: 'chronometer drift' }).click();
    await page.waitForSelector('.book .blk', { timeout: 8000 });
    await page.waitForSelector('.dlg >> text=Low humidity stabilizes the oil viscosity', { timeout: 8000 });
    const hash = await page.evaluate(() => location.hash);
    ok(hash.startsWith(`#reader/${chIds[1]}?at=${chIds[1]}:11`), `wrong hash after clicking book page question: ${hash}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('A book with only questions (no marks or notes) shows its question slip and Questions tab', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library/${qOnlyWork.id}/details`, { waitUntil: 'load' });
    await page.waitForSelector('.book-sheet .bs-item.is-question');
    const tabs = await page.locator('.bs-tab').allTextContents();
    ok(tabs.includes('1 question'), `missing 1 question tab: ${tabs}`);
    const focusQ = await page.locator('.bs-focus .bs-focus-q').textContent();
    ok(focusQ?.includes('What kind of treatise'), 'focus question missing on question-only book: ' + focusQ);
  });

  await runner.check('Mordant day 1280x800 renders both Reader Questions and Book page Questions cleanly', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${chIds[4]}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel .pp-tabs button');
    await page.locator('.page-panel .pp-tabs button', { hasText: 'Questions' }).click();
    await page.waitForSelector('.page-panel .pp-row.pp-question');
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '03-mordant-day-1280-reader-questions.png') });
    }
    await page.keyboard.press('Escape');

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${work.id}/details`, { waitUntil: 'load' });
    await page.waitForSelector('.book-sheet .bs-tab');
    await page.locator('.bs-tab', { hasText: '4 questions' }).click();
    await page.waitForSelector('.bs-item.is-question');
    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '04-mordant-day-1280-book-page-questions.png') });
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
