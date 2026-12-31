// 1) Foot stability: book title, chapter name, and page number stand still (<= 1 px horizontal shift)
//    across 1280x800, 1440x900, and 1920x1080 — with both a short title and a long title — when
//    "Your reading" arrives late, when reading pace arrives, and on every click cycling chapter / book / page.
//    Also verifies "N left in this chapter" stays visible when showing book or page time wherever there is room,
//    and that narrow/long-title layouts drop the same items consistently regardless of what the time says.
// 2) Hyphenation: never leaves fewer than 4 letters after an added soft hyphen (so contractions like
//    "hadn't", "couldn't", "wouldn't" are never broken as "had-/n't"), and hyphenate-limit-chars is 6 2 4.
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
const PARA = 'He hadn\'t thought the extraordinary instrumentation of the northern observatory couldn\'t hold steady through December, nor wouldn\'t the keeper\'s considerable recollection of earlier refraction tables clarify why the barometer hadn\'t settled before midnight while the harbour lanterns shone across wet granite cobbles.';

function seedBook(id, { title, short, chTitle, chLabel }) {
  const tid1 = `t-${id}-1`, tid2 = `t-${id}-2`;
  const textDir = path.join(tmp, 'books', id, 'text');
  fs.mkdirSync(textDir, { recursive: true });
  const makeBlocks = (tid, heading, count) => [
    { id: `${tid}:b1`, n: 1, kind: 'h', level: 1, text: heading },
    ...Array.from({ length: count }, (_, i) => ({
      id: `${tid}:b${i + 2}`, n: i + 2, kind: 'p',
      text: `[${i + 1}] ${PARA} ${PARA}`,
    })),
  ];
  fs.writeFileSync(path.join(tmp, 'books', id, 'meta.json'), JSON.stringify({
    id, title, short,
    author: 'Arthur Venn', authorSort: 'Venn, Arthur', year: 1894, kind: 'essays',
    status: 'reading', progress: 0.25, acquired: '2026-01-10', spineColor: '#2B3BD9',
    chapters: [
      { id: tid1, file: '01-chapter.json', title: chTitle, seq: 1 },
      { id: tid2, file: '02-chapter.json', title: 'Epilogue', seq: 2 },
    ],
  }, null, 2));
  fs.writeFileSync(path.join(textDir, '01-chapter.json'), JSON.stringify({
    id: tid1, workId: id, seq: 1, title: chTitle, label: chLabel, blocks: makeBlocks(tid1, title, 34), footnotes: [],
  }));
  fs.writeFileSync(path.join(textDir, '02-chapter.json'), JSON.stringify({
    id: tid2, workId: id, seq: 2, title: 'Epilogue', label: 'Epilogue', blocks: makeBlocks(tid2, 'Epilogue', 18), footnotes: [],
  }));
  return { id, tid: tid1 };
}

const shortBook = seedBook('w-foot-short', {
  title: 'Heart of Darkness',
  short: 'Heart of Darkness',
  chTitle: 'Part II',
  chLabel: 'Part II',
});
const longBook = seedBook('w-foot-long', {
  title: 'The Divine Comedy of Dante Alighieri',
  short: 'The Divine Comedy of Dante Alighieri',
  chTitle: 'Inferno: Canto XXXIV — The Frozen Lake',
  chLabel: 'Canto XXXIV',
});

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
  await putState('theme', 'mordant');
  await putState('light', 'day');
  await putState('nav', 'left');
  await putState('type', { size: 20, leading: 1.56, chars: 66, turned: true, edge: 'even' });
  await putState(`place.${shortBook.id}`, { textId: shortBook.tid, block: `${shortBook.tid}:b14`, at: 0, book: 0.4 });
  await putState(`place.${longBook.id}`, { textId: longBook.tid, block: `${longBook.tid}:b14`, at: 0, book: 0.4 });

  browser = await launchBrowser();

  async function verifySteadyFoot({ book, label, w, h, turned = true, expectLeftWithBookTime }) {
    await putState('type', { size: 20, leading: 1.56, chars: 66, turned, edge: 'even' });
    await putState('reading.left', 'chapter');
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`${label} ${w}x${h} ${turned ? 'pages' : 'scroll'}: ${e.message}`));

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

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${book.id}`, { waitUntil: 'load' });
    await page.waitForSelector(turned ? '.book.turned.spread .blk' : '.book.scrolled .blk', { timeout: 15000 });
    await page.waitForSelector('.read-foot .read-name', { timeout: 10000 });
    await page.waitForFunction(() => Boolean(document.querySelector('.read-foot .read-n')?.textContent) && window.AX?.state?.page?.bookPages?.complete, null, { timeout: 10000 });
    await firstClockSeen;

    const measureFoot = () => page.evaluate(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || el.hidden) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0) return null;
        return { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10, w: Math.round(r.width * 10) / 10 };
      };
      const foot = document.querySelector('.read-foot');
      return {
        footClass: foot?.className || '',
        book: box('.read-foot .read-book'),
        name: box('.read-foot .read-name'),
        num: box('.read-foot .read-n'),
        left: box('.read-foot .read-left'),
        leftText: document.querySelector('.read-foot .read-left')?.innerText?.trim() || '',
        door: box('.read-foot .read-door'),
        doorText: document.querySelector('.read-foot .read-door')?.innerText?.trim() || '',
        timeText: document.querySelector('.read-foot .read-time')?.innerText?.trim() || '',
        actsNear: box('.read-foot .acts:not(.far)'),
        actsFar: box('.read-foot .acts.far'),
        tail: box('.read-foot .read-tail'),
      };
    });

    const assertNoOverlap = (m, phase) => {
      const coreLeft = m.book?.left ?? m.name?.left ?? m.num?.left;
      const rightEdge = Math.max(m.num?.right || 0, m.tail?.right || 0);
      if (m.actsNear && coreLeft != null) {
        must(m.actsNear.right <= coreLeft + 1, `${label} ${w}x${h} (${phase}): left acts overlap core (${JSON.stringify(m)})`);
      }
      if (m.actsFar && rightEdge > 0) {
        must(rightEdge <= m.actsFar.left + 1, `${label} ${w}x${h} (${phase}): tail/count overlaps right acts (${JSON.stringify(m)})`);
      }
    };

    const before = await measureFoot();
    must(before.book && before.name && before.num, `${label} ${w}x${h}: missing foot elements (${JSON.stringify(before)})`);
    must(!before.door, `${label} ${w}x${h}: expected no .read-door before clock reply (${JSON.stringify(before)})`);
    assertNoOverlap(before, 'before-clock');

    // 1. Release clock reply with any:true -> "Your reading" arrives late.
    releaseClock?.();
    await page.waitForSelector('.read-foot .read-door .read-year', { state: 'attached', timeout: 5000 });
    await page.waitForTimeout(120);
    const withDoor = await measureFoot();
    assertNoOverlap(withDoor, 'with-door');
    for (const k of ['book', 'name', 'num']) {
      const dx = Math.abs(withDoor[k].left - before[k].left);
      must(dx <= 1, `${label} ${w}x${h}: ${k} shifted by ${dx} px when "Your reading" arrived (${JSON.stringify({ before, withDoor })})`);
    }
    must(withDoor.footClass === before.footClass, `${label} ${w}x${h}: foot mode changed when "Your reading" arrived (${before.footClass} -> ${withDoor.footClass})`);

    // 2. Turn forward and back (or scroll) to receive reading pace -> time appears, then wake foot and cycle through chapter / book / page.
    if (turned) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => !window.AX.state.page.flow.leafBusy, null, { timeout: 5000 });
    } else {
      await page.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop += 600; });
      await page.waitForTimeout(80);
      await page.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop -= 600; });
    }
    await page.waitForSelector('.read-foot .read-time', { state: 'attached', timeout: 5000 });
    await page.mouse.move(Math.round(w / 2), Math.round(h / 2));
    await page.mouse.move(Math.round(w / 2), h - 24);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'), null, { timeout: 5000 });
    await page.waitForTimeout(100);

    const withTime = await measureFoot();
    assertNoOverlap(withTime, 'with-time');
    const numDeltaHalf = (before.num.w - withTime.num.w) / 2;
    for (const k of ['book', 'name', 'num']) {
      const dx = Math.abs((withTime[k].left - before[k].left) - numDeltaHalf);
      must(dx <= 1, `${label} ${w}x${h}: ${k} shifted by ${dx.toFixed(1)} px when reading time arrived (${JSON.stringify({ before, withTime })})`);
    }
    must(withTime.footClass === before.footClass, `${label} ${w}x${h}: foot mode changed when reading time arrived (${before.footClass} -> ${withTime.footClass})`);

    if (!withTime.footClass.includes('foot-no-time')) {
      let sawLeftOnBook = false, sawLeftOnPage = false;
      for (let click = 0; click < 3; click++) {
        await page.click('.read-foot .read-time');
        await page.waitForTimeout(60);
        const afterCycle = await measureFoot();
        assertNoOverlap(afterCycle, `cycle-${click + 1}`);
        for (const k of ['book', 'name', 'num']) {
          const dx = Math.abs(afterCycle[k].left - withTime[k].left);
          must(dx <= 1, `${label} ${w}x${h}: ${k} shifted by ${dx} px on click ${click + 1} ("${afterCycle.timeText}") (${JSON.stringify({ withTime, afterCycle })})`);
        }
        must(afterCycle.footClass === before.footClass, `${label} ${w}x${h}: foot mode changed on click ${click + 1} (${before.footClass} -> ${afterCycle.footClass})`);
        if (/left in this book/.test(afterCycle.timeText) && afterCycle.left && /left in this chapter/.test(afterCycle.leftText)) {
          sawLeftOnBook = true;
        }
        if (/left on this page/.test(afterCycle.timeText) && afterCycle.left && /left in this chapter/.test(afterCycle.leftText)) {
          sawLeftOnPage = true;
        }
      }
      if (expectLeftWithBookTime) {
        must(sawLeftOnBook && sawLeftOnPage, `${label} ${w}x${h}: expected "N left in this chapter" to stay visible with both book (${sawLeftOnBook}) and page (${sawLeftOnPage}) reading time`);
      }
    }

    if (w === 1920 && book === shortBook) {
      const lineCheck = await page.evaluate(() => {
        const p = document.querySelector('.book.turned.spread p.blk');
        const cs = getComputedStyle(p);
        const text = p?.textContent || '';
        const hasBrokenContraction = /(?:had|could|would|should|does|have|has|was|were)\u00adn['’]t/i.test(text);
        return { hyphenateLimitChars: cs.hyphenateLimitChars || '', hasBrokenContraction };
      });
      must(!lineCheck.hasBrokenContraction, `contraction carries soft hyphen before n't: ${JSON.stringify(lineCheck)}`);
      must(/6\s+2\s+4/.test(lineCheck.hyphenateLimitChars), `expected hyphenate-limit-chars 6 2 4, got "${lineCheck.hyphenateLimitChars}"`);
    }

    await ctx.close();
  }

  await runner.check('steady foot at 1280x800, 1440x900, and 1920x1080 with short and long titles, keeping "N left in this chapter" when room allows', async () => {
    await verifySteadyFoot({ book: shortBook, label: 'short-scrolled', w: 1280, h: 800, turned: false, expectLeftWithBookTime: true });
    for (const [w, h] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      await verifySteadyFoot({ book: shortBook, label: 'short', w, h, turned: true, expectLeftWithBookTime: true });
      await verifySteadyFoot({ book: longBook, label: 'long', w, h, turned: true, expectLeftWithBookTime: w >= 1920 });
    }
  });

  must(pageErrors.length === 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

runner.finish();
