#!/usr/bin/env node
// UI test: Backlinks count at the head of a note, one press turns the margin to Linked from at the top
// (and back to Links out), and backlinks appear and open in Studio Beside too.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  const msDir = path.join(srv.archiveDir, 'manuscripts', 'ms-harbour');
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({ id: 'ms-harbour', title: 'The Harbour', kind: 'novel', parts: [], chapters: [{ n: 1, title: 'First Light', file: '01.md' }] }));
  fs.writeFileSync(path.join(msDir, '01.md'), 'See [[Clara]] along the pier.\n');

  // Separate project with a linked folder of many alphabetical body-mention notes plus a plot note matching "Master Beat Sheet"
  const msMeridian = path.join(srv.archiveDir, 'manuscripts', 'ms-meridian');
  fs.mkdirSync(msMeridian, { recursive: true });
  fs.writeFileSync(path.join(msMeridian, 'manuscript.json'), JSON.stringify({ id: 'ms-meridian', title: 'The Meridian', kind: 'novel', parts: [], chapters: [{ n: 1, title: 'Low Tide', file: '01.md' }] }));
  fs.writeFileSync(path.join(msMeridian, 'belongs.json'), JSON.stringify({ folders: ['The Meridian'] }));
  fs.writeFileSync(path.join(msMeridian, '01.md'), 'Before dawn the tide-bell struck twice.\n');
  for (let i = 1; i <= 25; i++) {
    put(`The Meridian/characters/Admiralty Councillor ${String(i).padStart(2, '0')}.md`, `# Admiralty Councillor ${i}\n\nCross-referenced against [[Act I — Master Beat Sheet]].\n`);
  }
  put('The Meridian/plot/Act I — Master Beat Sheet.md', '# Act I — Master Beat Sheet\n\nChapter beats for the harbour council.\n');

  // Clara has many outgoing links (pushing backlinks below the fold) AND 3 incoming backlinks
  put('Characters/Clara.md', '# Clara\n\nWorks at [[Old Foundry]], visits [[North Quay]], repairs [[Brass Astrolabe]], reads [[Optics]], watches [[Harbour Lantern]], and writes [[Ledger]].\n');
  for (const name of ['Old Foundry', 'North Quay', 'Brass Astrolabe', 'Optics', 'Harbour Lantern', 'Ledger']) {
    put(`Places/${name}.md`, `# ${name}\n\nLong enough description for ${name} to fill a full preview card in the right margin beside the note.\n`);
  }
  put('Scenes/Scene 01.md', '# Scene 01\n\n[[Clara]] calibrates the crown glass before dawn.\n');
  put('Scenes/Scene 02.md', '# Scene 02\n\nThe guild threatens [[Clara]] over the wharf lease.\n');
  put('Scenes/Scene 03.md', '# Scene 03\n\n[[Clara]] signs the harbour ledger in frost.\n');

  // Character note with YAML front matter, intro paragraph, outgoing links on paragraph 2, and many long-titled backlinks
  put('Characters/Clara-Profile.md', '---\nrole: protagonist\nstatus: active\nfaction: Old Meridian Observatory\nupdated: 2026-12-29\n---\n\nClara keeps the brass instruments at the Old Meridian Observatory and verifies the harbour soundings against the winter stars before dawn.\n\nHer closest ally is [[Old Foundry]] and her adversary sits beside [[North Quay]]. See also [[Brass Astrolabe]] and [[Optics]].\n');
  for (let i = 1; i <= 12; i++) {
    put(`Council/Admiralty Councillor ${String(i).padStart(2, '0')} — Long Title Ledger Entry.md`, `# Admiralty Councillor ${i}\n\nConnects directly to [[Clara-Profile]] and the altered harbour tables.\n`);
  }

  // Hub note with many paragraphs, one note linking 10 times (sorts first!), and 120 other distinct notes (130 backlinks total).
  put('Atlas/Soundings-Ledger.md', '# Soundings Ledger\n\n' + Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1}: Winter harbor soundings and timber tallies recorded along the northern quay when the ice closed.`).join('\n\n') + '\n');
  put('A-First/Repeater.md', '# Repeater\n\n' + Array.from({ length: 10 }, (_, i) => `Section ${i + 1}: Checked [[Soundings-Ledger]] for entry ${i + 1}.`).join('\n\n') + '\n');
  for (let i = 1; i <= 120; i++) {
    put(`Archive/Note-${String(i).padStart(3, '0')}.md`, `# Note ${i}\n\nWinter harbor record cross-referenced to [[Soundings-Ledger]] on day ${i}.\n`);
  }

  srv = await srv.restart();
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('head shows backlink count and one press turns the margin to Linked from at the top', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Characters/Clara.md`);
    await page.waitForSelector('.ns-back-count');
    must((await page.textContent('.ns-back-count')).trim() === '3 backlinks', 'wrong count: ' + (await page.textContent('.ns-back-count')));

    // Press the backlink count: margin turns to Linked from at the top (hiding outgoing cards)
    await page.locator('.ns-back-count').click();
    await page.waitForSelector('.mg-switch');
    const turned = await page.evaluate(() => {
      const from = document.querySelector('.mg .mg-from'), side = document.querySelector('.nt-side');
      return {
        pressed: document.querySelector('.ns-back-count')?.getAttribute('aria-pressed'),
        outgoingCount: document.querySelectorAll('.mg .mg-to').length,
        incomingCount: document.querySelectorAll('.mg .mg-from').length,
        inView: from && from.getBoundingClientRect().top < side.getBoundingClientRect().bottom,
      };
    });
    must(turned.pressed === 'true', 'aria-pressed not true');
    must(turned.outgoingCount === 0, 'outgoing links still shown in incoming mode: ' + turned.outgoingCount);
    must(turned.incomingCount === 3, 'missing incoming links: ' + turned.incomingCount);
    must(turned.inView, 'Linked from did not move into sight at the top of the margin');

    // Pressing Links out flips back to outgoing links
    await page.locator('.mg-switch').click();
    await page.waitForSelector('.mg .mg-to');
    must((await page.getAttribute('.ns-back-count', 'aria-pressed')) === 'false', 'did not return to outgoing mode');
  });

  await runner.check('backlinks show and open inside Studio Beside', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#studio/ms-harbour/01`);
    await page.waitForSelector('.cm-content');
    // Open Beside via Alt+b, then pick Clara from Notes
    await page.keyboard.press('Alt+b');
    await page.waitForSelector('.desk-beside:not([hidden]) .beside-book');
    await page.locator('.beside-book', { hasText: 'Clara' }).first().click();
    await page.waitForSelector('.note-beside .ns-back-count');
    must((await page.textContent('.note-beside .ns-back-count')).trim() === '3 backlinks', 'missing count in Beside');
    await page.waitForSelector('.note-beside .ns-backlinks .ns-bl');
    must((await page.locator('.note-beside .ns-backlinks .ns-bl').count()) === 3, 'missing backlinks in Beside');
    const besideLayout = await page.evaluate(() => {
      const bl = document.querySelector('.note-beside .ns-backlinks .ns-bl');
      const by = bl?.querySelector('.mg-by')?.getBoundingClientRect();
      const say = bl?.querySelector('.mg-say')?.getBoundingClientRect();
      const body = document.querySelector('.note-beside .ns-body')?.getBoundingClientRect();
      const section = document.querySelector('.note-beside .ns-backlinks')?.getBoundingClientRect();
      const scroller = document.querySelector('.note-beside .ns')?.getBoundingClientRect();
      return {
        byBot: by && Math.round(by.bottom),
        sayTop: say && Math.round(say.top),
        gap: body && section && Math.round(section.top - body.bottom),
        inView: section && scroller && section.top < scroller.bottom,
      };
    });
    must(besideLayout.sayTop >= besideLayout.byBot - 1, 'inline backlink title and snippet ran on one line: ' + JSON.stringify(besideLayout));
    must(besideLayout.inView && besideLayout.gap < 180, 'backlinks sat below an empty pane gap in Beside: ' + JSON.stringify(besideLayout));

    // Clicking a backlink in Beside opens that note inside Beside (without leaving Studio!)
    await page.locator('.note-beside .ns-backlinks .ns-bl', { hasText: 'Scene 01' }).click();
    await waitForCondition(async () => (await page.textContent('.note-beside')).includes('crown glass'), 'clicking backlink in Beside did not open Scene 01 in Beside');
    must(await page.evaluate(() => location.hash.startsWith('#studio/ms-harbour')), 'clicking backlink left Studio');
  });

  await runner.check('narrow inline backlinks stack, sync aria-pressed, hide on widen, and stay off paper', async () => {
    await page.setViewportSize({ width: 820, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#human-memory/n/Characters/Clara.md`);
    await page.waitForSelector('.ns-back-count');
    must((await page.getAttribute('.ns-back-count', 'aria-pressed')) === 'false', 'expected aria-pressed=false before narrow toggle');

    await page.locator('.ns-back-count').click();
    await page.waitForSelector('.ns-backlinks:not([hidden]) .ns-bl');
    const openNarrow = await page.evaluate(() => {
      const bl = document.querySelector('.ns-backlinks .ns-bl');
      const by = bl?.querySelector('.mg-by')?.getBoundingClientRect();
      const say = bl?.querySelector('.mg-say')?.getBoundingClientRect();
      return {
        pressed: document.querySelector('.ns-back-count')?.getAttribute('aria-pressed'),
        byBot: by && Math.round(by.bottom),
        sayTop: say && Math.round(say.top),
      };
    });
    must(openNarrow.pressed === 'true', 'aria-pressed did not become true in narrow mode: ' + JSON.stringify(openNarrow));
    must(openNarrow.sayTop >= openNarrow.byBot - 1, 'narrow inline backlink title and snippet did not stack: ' + JSON.stringify(openNarrow));

    await page.emulateMedia({ media: 'print' });
    const printDisp = await page.evaluate(() => getComputedStyle(document.querySelector('.ns-backlinks')).display);
    await page.emulateMedia({ media: 'screen' });
    must(printDisp === 'none', 'inline backlinks should not print: display=' + printDisp);

    await page.setViewportSize({ width: 1440, height: 800 });
    await waitForCondition(async () => page.evaluate(() => {
      const sec = document.querySelector('.ns-backlinks');
      const btn = document.querySelector('.ns-back-count');
      return !!sec?.hidden && btn?.getAttribute('aria-pressed') === 'false';
    }), 'widening window did not hide inline backlinks and reset aria-pressed');
  });

  await runner.check('Studio Beside search ranks title matches ahead of alphabetical body mentions', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#studio/ms-meridian/01`);
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+b');
    await page.waitForSelector('.desk-beside input.pp-find');
    await page.fill('.desk-beside input.pp-find', 'Master Beat Sheet');
    await waitForCondition(async () => {
      const first = (await page.locator('.desk-beside .beside-book .begin-name').first().textContent().catch(() => '')).trim();
      return first === 'Act I — Master Beat Sheet';
    }, 'title match did not rank first in Beside search');
    const topName = (await page.locator('.desk-beside .beside-book .begin-name').first().textContent()).trim();
    must(topName === 'Act I — Master Beat Sheet', 'expected Act I — Master Beat Sheet first, got ' + topName);
  });

  await runner.check('hub note shows four distinct notes first, stays in sight when reopened mid-note, and expands in fast scrollable batches', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#human-memory/n/Atlas/Soundings-Ledger.md`);
    await page.waitForSelector('.mg-from');
    const init = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.mg-from')];
      const hrefs = items.map(el => el.getAttribute('href'));
      return {
        countText: document.querySelector('.ns-back-count')?.textContent?.trim(),
        shown: items.length,
        distinct: new Set(hrefs).size,
        more: document.querySelector('.mg-more')?.textContent?.trim(),
      };
    });
    must(init.countText === '130 backlinks', 'expected 130 backlinks, got ' + init.countText);
    must(init.shown === 4 && init.distinct === 4, 'first 4 backlinks must come from 4 distinct notes: ' + JSON.stringify(init));
    must(init.more === '126 more', 'expected 126 more, got ' + init.more);

    // Scroll to the middle, leave, and come back: links stay in sight in the right margin.
    await page.evaluate(() => {
      const sc = document.querySelector('.ns.scroller') || document.querySelector('.ns');
      sc.scrollTop = 480;
      sc.dispatchEvent(new Event('scroll'));
    });
    await page.waitForTimeout(150);
    await page.evaluate(() => { location.hash = '#human-memory/n/Scenes/Scene%2001.md'; });
    await page.waitForSelector('.ns-title');
    await page.evaluate(() => { location.hash = '#human-memory/n/Atlas/Soundings-Ledger.md'; });
    await page.waitForSelector('.mg-from');
    await page.waitForTimeout(150);
    const mid = await page.evaluate(() => {
      const sc = document.querySelector('.ns.scroller') || document.querySelector('.ns');
      const side = document.querySelector('.nt-side').getBoundingClientRect();
      const first = document.querySelector('.mg-from').getBoundingClientRect();
      return { scrollTop: Math.round(sc.scrollTop), firstTop: Math.round(first.top), sideTop: Math.round(side.top), sideBot: Math.round(side.bottom) };
    });
    must(mid.scrollTop > 200, 'expected restored mid-note scroll, got ' + JSON.stringify(mid));
    must(mid.firstTop >= mid.sideTop - 1 && mid.firstTop < mid.sideBot - 20, 'backlinks drifted out of sight on mid-note return: ' + JSON.stringify(mid));

    // Expanding loads a bounded batch (not all 130 at once) with native scrolling and bottom fade, and scrolling loads more.
    await page.click('.mg-more');
    await page.waitForFunction(() => document.querySelectorAll('.mg-from').length === 44);
    const expanded = await page.evaluate(() => {
      const side = document.querySelector('.nt-side');
      const cs = getComputedStyle(side);
      return {
        overflowY: cs.overflowY,
        hasFade: side.classList.contains('mg-fade-bot'),
        moreText: document.querySelector('.mg-more')?.textContent?.trim(),
        scrollable: side.scrollHeight > side.clientHeight + 2,
      };
    });
    must(expanded.overflowY === 'auto' && expanded.scrollable, 'expanded backlinks should scroll natively: ' + JSON.stringify(expanded));
    must(expanded.hasFade, 'overflowing backlinks should fade softly at the bottom: ' + JSON.stringify(expanded));
    must(expanded.moreText === '86 more', 'expected 86 more after first batch, got ' + expanded.moreText);

    // Scrolling to the bottom appends the next batch automatically.
    await page.evaluate(() => {
      const side = document.querySelector('.nt-side');
      side.scrollTop = side.scrollHeight;
      side.dispatchEvent(new Event('scroll'));
    });
    await page.waitForFunction(() => document.querySelectorAll('.mg-from').length === 84);
  });

  await runner.check('Linked from block never overlaps outgoing link cards at 1280x800 in Mordant', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#human-memory/n/Characters/Clara-Profile.md`);
    await page.waitForSelector('.mg .mg-to');
    await page.waitForSelector('.mg .mg-into .mg-from');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);
    const geom = await page.evaluate(() => {
      const into = document.querySelector('.mg .mg-into').getBoundingClientRect();
      const outs = [...document.querySelectorAll('.mg .mg-to')].filter(el => !el.hidden).map(el => el.getBoundingClientRect());
      const overlaps = outs.filter(r => into.bottom > r.top + 1 && into.top < r.bottom - 1);
      return { intoTop: Math.round(into.top), intoBot: Math.round(into.bottom), outCount: outs.length, firstOutTop: outs[0] ? Math.round(outs[0].top) : null, overlaps: overlaps.length };
    });
    must(geom.outCount >= 2, 'expected outgoing cards: ' + JSON.stringify(geom));
    must(geom.overlaps === 0, 'Linked from overlapped outgoing cards: ' + JSON.stringify(geom));
    await page.setViewportSize({ width: 1440, height: 800 });
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
