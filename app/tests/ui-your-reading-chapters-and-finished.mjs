// Your reading: real chapter names (including discovered headings from #1960, never raw "Pages 1-40") on both
// the laid table and evening captions, honest labels/aria-label for a book finished via its last line, and
// keyboard focus preserved when activating "Still reading".
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const { check } = runner;
const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-yr-ch-fin-'));
let srv = null;
let browser = null;

async function seedSyntheticBook(workId, title, blocks) {
  const bookDir = path.join(archiveDir, 'books', workId);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textId = `t-${workId.slice(2)}-1`;
  const ch = {
    id: textId,
    workId,
    title: 'Pages 1-40',
    form: 'prose',
    words: blocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0),
    chars: blocks.reduce((s, b) => s + b.text.length, 0),
    blocks: blocks.map((b, i) => ({ id: `${textId}:${i + 1}`, n: i + 1, ...b })),
    footnotes: [],
  };
  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
    id: workId, title, short: title, author: 'Maren Hale',
    kind: 'novel', language: 'English', sourceFormat: 'pdf',
    textIds: [textId],
    toc: [{ label: 'Pages 1-40', textId, depth: 0, chars: ch.chars }],
  }, null, 2) + '\n');
  await fs.writeFile(path.join(textDir, '001.json'), JSON.stringify(ch, null, 2) + '\n');
  return textId;
}

const para = (n) => `The river crossed the low marsh near the stone bridge and the lanterns burned steadily through the dusk (${n}). `.repeat(4).trim();

const plainTextId = await seedSyntheticBook('w-plain-scan', 'Harbour Notes', [
  { kind: 'p', text: para(1) },
  { kind: 'p', text: para(2) },
  { kind: 'p', text: para(3) },
  { kind: 'p', text: para(4) },
]);

const headedBlocks = [];
for (const speaker of ['MARA', 'JONAS', 'MARA', 'CLARA', 'JONAS']) {
  headedBlocks.push({ kind: 'p', text: speaker });
  for (let k = 1; k <= 6; k++) headedBlocks.push({ kind: 'p', text: para(`${speaker}-${k}`) });
}
const headedTextId = await seedSyntheticBook('w-headed-scan', 'Voices on the River', headedBlocks);

const openPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', reducedMotion: 'reduce' });
  await authenticateContext(ctx, { baseUrl: srv.baseUrl, token: srv.token });
  const p = await ctx.newPage();
  p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
  await p.waitForSelector('.lib-lead');
  return p;
};

try {
  srv = await startRealServer({ archiveDir });
  browser = await launchBrowser();

  await check('laid table omits raw "Pages 1-40" when no headings exist and shows discovered heading when headings exist', async () => {
    const p = await openPage();
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-plain-scan', { textId: tid, block: `${tid}:2`, at: 0, book: 0.42 });
      location.hash = '#your-reading';
    }, plainTextId);
    await p.waitForSelector('.cd-book-info.is-laid');
    const plainSub = await p.locator('.cd-laid-ch').textContent();
    assert.ok(!/Pages?\s*1\s*[-–]\s*40/i.test(plainSub || ''), 'laid table must not show raw Pages 1-40: ' + plainSub);
    assert.ok((plainSub || '').includes('42%'), 'laid table keeps percentage: ' + plainSub);

    // Move to the headed scan book at JONAS's first chapter (2nd heading is at block 8).
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-headed-scan', { textId: tid, block: `${tid}:9`, at: 0, book: 0.32 });
      location.hash = '#library';
    }, headedTextId);
    await p.waitForSelector('.page.library');
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-book-info.is-laid');
    await p.waitForFunction(() => (document.querySelector('.cd-laid-ch')?.textContent || '').includes('JONAS'));
    const headedSub = await p.locator('.cd-laid-ch').textContent();
    assert.ok(headedSub.includes('JONAS') && !/Pages?\s*1/i.test(headedSub), 'laid table shows discovered real heading JONAS: ' + headedSub);
    await p.context().close();
  });

  await check('finished book on laid table says Read again, offers Still reading, and keeps focus on keyboard activation', async () => {
    const p = await openPage();
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
      store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
      location.hash = '#your-reading';
    }, headedTextId);
    await p.waitForSelector('.cd-book-info.is-laid');

    const hitAria = await p.locator('.cd-book-hit').getAttribute('aria-label');
    const hitHref = await p.locator('.cd-book-hit').getAttribute('href');
    const goText = (await p.locator('.cd-laid-go').textContent()).trim();
    const subText = (await p.locator('.cd-laid-ch').textContent()).trim();

    assert.equal(hitAria, 'Read Voices on the River again', '.cd-book-hit aria-label says Read again when finished');
    assert.ok(hitHref.includes('?from=start'), '.cd-book-hit href starts from beginning: ' + hitHref);
    assert.equal(goText, 'Read Voices on the River again', 'laid table primary link says Read again');
    assert.ok(subText.includes('Finished') && subText.includes('Still reading'), 'laid table shows Finished and Still reading: ' + subText);

    // Activate Still reading by keyboard (Enter): must switch back to reading AND keep focus off document.body!
    const btn = p.locator('.cd-laid-ch .still-reading');
    await btn.focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (document.querySelector('.cd-laid-go')?.textContent || '').startsWith('Continue '));
    const afterFocus = await p.evaluate(() => ({
      tag: document.activeElement?.tagName,
      cls: document.activeElement?.className || '',
      go: document.querySelector('.cd-laid-go')?.textContent?.trim() || '',
      aria: document.querySelector('.cd-book-hit')?.getAttribute('aria-label') || '',
    }));
    assert.equal(afterFocus.go, 'Continue Voices on the River');
    assert.equal(afterFocus.aria, 'Continue Voices on the River');
    assert.ok(afterFocus.tag === 'A' && afterFocus.cls.includes('cd-laid-go'), 'focus stays on book link after Still reading: ' + JSON.stringify(afterFocus));
    await p.context().close();
  });

  await check('evening caption uses discovered heading for synthetic page-range book, and candle-table Still reading preserves keyboard focus', async () => {
    const folder = path.join(archiveDir, 'reading', 'sessions');
    await fs.mkdir(folder, { recursive: true });
    const chWords = headedBlocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0);
    const toWord = Math.round(chWords * 0.7);
    const row = {
      id: 'hd-1', book: 'w-headed-scan', chapter: headedTextId,
      start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:25:00Z',
      kind: 'read', from: Math.round(chWords * 0.55), to: toWord,
      seconds: 1500, words: Math.round(chWords * 0.15),
      paceWords: Math.round(chWords * 0.15), paceSeconds: 1500, pages: 8, printed: false,
    };
    await fs.writeFile(path.join(folder, '2026-12.jsonl'), JSON.stringify(row) + '\n');

    const p = await openPage();
    await p.clock.setFixedTime(new Date('2026-12-26T21:00:00Z'));
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
      store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
      location.hash = '#your-reading';
    }, headedTextId);
    await p.waitForSelector('.cd-hit');
    await p.waitForFunction(() => /CLARA/.test(document.querySelector('.cd-note-today')?.innerText || ''));
    const note = await p.innerText('.cd-note-today');
    assert.ok(note.includes('CLARA') && !/Pages?\s*1/i.test(note), 'evening caption shows discovered heading CLARA: ' + note);

    assert.equal(await p.locator('.cd-book-hit').getAttribute('aria-label'), 'Read Voices on the River again', 'candle-table hit aria-label says Read again');
    const stillBtn = p.locator('.cd-book-info .still-reading');
    await stillBtn.waitFor();
    await stillBtn.focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (document.querySelector('.cd-book-info')?.textContent || '').includes('Reading'));
    const active = await p.evaluate(() => ({
      tag: document.activeElement?.tagName,
      cls: document.activeElement?.className || '',
      aria: document.querySelector('.cd-book-hit')?.getAttribute('aria-label') || '',
    }));
    assert.equal(active.aria, 'Continue Voices on the River');
    assert.ok(active.tag === 'A' && active.cls.includes('cd-book-title'), 'candle-table Still reading preserves focus on book title: ' + JSON.stringify(active));
    await p.context().close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
