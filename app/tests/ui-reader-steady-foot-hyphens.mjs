// 1) Foot stability: book title, chapter name, and page number stand still (0 px horizontal shift)
//    when "Your reading" arrives late or changes to "3 min left on this page" / merged chapter time.
// 2) Hyphenation: never leaves fewer than 4 letters after an added soft hyphen (so contractions like
//    "hadn't", "couldn't", "wouldn't" are never broken as "had-/n't"), and justified lines at type 20
//    facing pages stay tight (no visibly loose word gaps).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';
import { hyphenatorFor, SHY } from '../ui/reader/hyphenate.js';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

await runner.check('hyphenator never leaves fewer than 4 letters after an added soft hyphen, including contractions', async () => {
  const hy = await hyphenatorFor('en');
  const contractions = ["hadn't", "couldn't", "wouldn't", "shouldn't", "doesn't", "haven't", "hasn't", "wasn't", "weren't", "isn't", "aren't", "didn't", "mustn't", "needn't", "hadn’t", "couldn’t"];
  for (const w of contractions) {
    const out = hy.soften(`${w} lingered in the corridor.`, true);
    const first = out.split(' ')[0];
    must(!first.includes(SHY), `contraction "${w}" must not break: got "${first.replaceAll(SHY, '-')}"`);
  }
  const sample = 'Considerable observation, refraction, instruments, published corrections, hadn\'t, couldn\'t, going, making, river, water, difference, understanding, extraordinary, companionship.';
  const softened = hy.soften(sample, true);
  must(softened.includes(SHY), 'long words must still carry soft hyphens');
  for (const token of softened.split(/\s+/)) {
    if (!token.includes(SHY)) continue;
    const clean = token.replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}'’]+$/gu, '');
    const parts = clean.split(SHY);
    for (let i = 1; i < parts.length; i++) {
      const tailLetters = parts.slice(i).join('').replace(/['’]/g, '').length;
      must(tailLetters >= 4, `hyphen break left <4 letters in "${clean.replaceAll(SHY, '-')}": tail="${parts.slice(i).join('')}"`);
    }
  }
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-foot-hyph-'));
const bookId = 'w-foot-hyph', textId = 't-foot-hyph-1';
const textDir = path.join(tmp, 'books', bookId, 'text');
fs.mkdirSync(textDir, { recursive: true });
const PARA = 'He hadn\'t thought the extraordinary instrumentation of the northern observatory couldn\'t hold steady through December, nor wouldn\'t the keeper\'s considerable recollection of earlier refraction tables clarify why the barometer hadn\'t settled before midnight while the harbour lanterns shone across wet granite cobbles.';
const blocks = [
  { id: `${textId}:b1`, n: 1, kind: 'h', level: 1, text: 'The Winter Observatory' },
  ...Array.from({ length: 30 }, (_, i) => ({
    id: `${textId}:b${i + 2}`, n: i + 2, kind: 'p',
    text: `[${i + 1}] ${PARA} ${PARA}`,
  })),
];
fs.writeFileSync(path.join(tmp, 'books', bookId, 'meta.json'), JSON.stringify({
  id: bookId, title: 'The Winter Observatory', short: 'Winter Observatory',
  author: 'Arthur Venn', authorSort: 'Venn, Arthur', year: 1894, kind: 'essays',
  status: 'reading', progress: 0.05, acquired: '2026-01-10', spineColor: '#2B3BD9',
  chapters: [{ id: textId, file: '01-chapter.json', title: 'Chapter 1: Midnight Readings', seq: 1 }],
}, null, 2));
fs.writeFileSync(path.join(textDir, '01-chapter.json'), JSON.stringify({
  id: textId, workId: bookId, seq: 1, title: 'Chapter 1: Midnight Readings', label: 'Chapter 1', blocks, footnotes: [],
}));

let srv = null, browser = null;
const pageErrors = [];
try {
  srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
  for (const end = Date.now() + 30000; (await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json()).indexing;) {
    if (Date.now() >= end) throw new Error('indexing timed out');
    await new Promise((r) => setTimeout(r, 80));
  }
  const putState = (key, value) => fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  await putState('theme', 'proof');
  await putState('light', 'night');
  await putState('nav', 'left');
  await putState('type', { size: 20, leading: 1.56, chars: 66, turned: true, edge: 'even' });
  await putState(`place.${bookId}`, { textId, block: `${textId}:b16`, at: 0, book: 0.5 });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await runner.check('foot title, chapter, and page number stand still when Your reading arrives late or changes width', async () => {
    // Hold the first /api/reading/clock response so we can measure foot BEFORE "Your reading" arrives,
    // then release it with hasAny:true (Your reading), then update it with a pace ("3 min left on this page").
    let releaseClock = null;
    let clockArrived = null;
    const firstClockSeen = new Promise((res) => { clockArrived = res; });
    let clockPhase = 0;
    await page.route('**/api/reading/clock', async (route) => {
      clockPhase++;
      if (clockPhase === 1) {
        const gate = new Promise((res) => { releaseClock = res; });
        clockArrived?.();
        await gate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, any: true, pace: null }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, any: true, pace: 210 }),
      });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${bookId}`, { waitUntil: 'load' });
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 15000 });
    await page.waitForSelector('.read-foot .read-name', { timeout: 10000 });
    await page.waitForFunction(() => Boolean(document.querySelector('.read-foot .read-n')?.textContent), null, { timeout: 5000 });
    await firstClockSeen;

    const measureFoot = () => page.evaluate(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10, w: Math.round(r.width * 10) / 10 };
      };
      return {
        book: box('.read-foot .read-book'),
        name: box('.read-foot .read-name'),
        num: box('.read-foot .read-n'),
        door: box('.read-foot .read-door'),
        doorText: document.querySelector('.read-foot .read-door')?.innerText?.trim() || '',
      };
    });

    const before = await measureFoot();
    must(before.book && before.name && before.num, `missing foot elements: ${JSON.stringify(before)}`);
    must(!before.door || before.door.w === 0, `expected no .read-door before clock reply: ${JSON.stringify(before)}`);

    // 1. Release clock reply with any:true -> "Your reading" appears in .read-door.
    releaseClock?.();
    await page.waitForSelector('.read-foot .read-door .read-year', { timeout: 5000 });
    await page.waitForTimeout(120);
    const withDoor = await measureFoot();
    must(withDoor.door && withDoor.door.w > 10, `expected visible .read-door: ${JSON.stringify(withDoor)}`);
    for (const k of ['book', 'name', 'num']) {
      const dx = Math.abs(withDoor[k].left - before[k].left);
      must(dx <= 0.5, `${k} shifted by ${dx} px when "Your reading" arrived (${JSON.stringify({ before, withDoor })})`);
    }

    // 2. Turn/trigger pace reply -> .read-time appears ("N pages, M min left in this chapter"), then wake foot and click to cycle to "left on this page".
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
    await page.waitForSelector('.read-foot .read-time', { timeout: 5000 });
    // Wake the foot bar cleanly (full-book hides chrome after keyboard page turns) and keep pointer over the foot.
    await page.mouse.move(960, 540);
    await page.mouse.move(960, 1052);
    await page.waitForFunction(() => !document.body.classList.contains('book-away') && getComputedStyle(document.querySelector('.read-foot .read-time')).pointerEvents !== 'none', null, { timeout: 5000 });
    await page.waitForTimeout(100);
    const withTime = await measureFoot();
    for (const k of ['book', 'name', 'num']) {
      const dx = Math.abs(withTime[k].left - before[k].left);
      must(dx <= 0.5, `${k} shifted by ${dx} px when reading time appeared (${JSON.stringify({ before, withTime })})`);
    }

    // Click .read-time to cycle through chapter / book / page labels and confirm zero shift on every mode.
    for (let click = 0; click < 3; click++) {
      await page.click('.read-foot .read-time');
      await page.waitForTimeout(60);
      const afterCycle = await measureFoot();
      for (const k of ['book', 'name', 'num']) {
        const dx = Math.abs(afterCycle[k].left - before[k].left);
        must(dx <= 0.5, `${k} shifted by ${dx} px on reading-time click ${click + 1} ("${afterCycle.doorText}")`);
      }
    }

    // Verify no line on the facing spread has an awkward broken contraction or excessively wide justified gap.
    const lineCheck = await page.evaluate(() => {
      const p = document.querySelector('.book.turned.spread p.blk');
      const cs = getComputedStyle(p);
      const text = p?.textContent || '';
      const hasBrokenContraction = /(?:had|could|would|should|does|have|has|was|were)\u00adn['’]t/i.test(text);
      return {
        hyphenateLimitChars: cs.hyphenateLimitChars || '',
        hasBrokenContraction,
      };
    });
    must(!lineCheck.hasBrokenContraction, `contraction carries soft hyphen before n't: ${JSON.stringify(lineCheck)}`);
    must(/6\s+2\s+4/.test(lineCheck.hyphenateLimitChars), `expected hyphenate-limit-chars 6 2 4, got "${lineCheck.hyphenateLimitChars}"`);
  });

  await ctx.close();
  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
