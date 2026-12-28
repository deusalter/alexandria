// Panels (Contents, Notes beside) settle with one dress() for what is in sight without jumping the words,
// and chapter jumps (Alt+PageDown / Alt+PageUp) update the foot at once while typing keeps its pause.
import { equal, ok } from './helpers/bare.mjs';
import { openStudio } from './helpers/studio.mjs';

const t = await openStudio();
try {
  const para = (n, i) => `Chapter ${n}, paragraph ${i}: Ines stood beside the harbour mole checking the brass rule against the winter tide while Hale set down the lantern near the sea-wall.`;
  const shortCh = (n) => Array.from({ length: 4 }, (_, i) => para(n, i + 1)).join('\n\n');
  const tallCh = (n) => Array.from({ length: 18 }, (_, i) => para(n, i + 1)).join('\n\n');

  await t.runner.check('Contents and Notes beside do not jump words and run one dress() after movement', async () => {
    const a = await t.archive({
      title: 'Steady Words',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Low Water', text: tallCh(1) },
        { n: 2, title: 'High Water', text: tallCh(2) },
        { n: 3, title: 'Slack Tide', text: tallCh(3) },
      ],
    });
    const ctx = await t.context({ viewport: { width: 1920, height: 1080 } });
    const p = t.watch(await ctx.newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/1`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view);
    await p.evaluate(() => document.fonts.ready);

    // Scroll into the middle of chapter 1 so we can detect any vertical jump.
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Chapter 1, paragraph 9:');
      v.dispatch({ selection: { anchor: idx + 10 }, scrollIntoView: true });
      v.scrollDOM.scrollTop = Math.max(200, v.scrollDOM.scrollTop);
      v.focus();
    });
    await p.waitForTimeout(200);

    const topVisibleLine = () => p.evaluate(() => {
      const sc = AX.state.page.view.scrollDOM;
      const box = sc.getBoundingClientRect();
      const lines = [...document.querySelectorAll('.writing-page .cm-line')];
      const first = lines.find((el) => el.getBoundingClientRect().bottom > box.top + 8);
      return {
        scrollTop: Math.round(sc.scrollTop),
        text: first?.textContent?.slice(0, 32) || '',
        top: first ? Math.round(first.getBoundingClientRect().top - box.top) : null,
      };
    });

    // Count furniture redraws (sides.dress() runs once per dress() cycle).
    await p.evaluate(() => {
      const furn = document.querySelector('.writing-page > .furniture');
      window.__dressCalls = 0;
      window.__dressObs = new MutationObserver(() => { window.__dressCalls++; });
      window.__dressObs.observe(furn, { childList: true });
    });

    const before = await topVisibleLine();
    await p.keyboard.press('Alt+c');
    await p.waitForSelector('.desk-panel.pp-toc:not([hidden]) .pp-row');
    await p.waitForTimeout(160);
    const withContents = await topVisibleLine();
    const callsContents = await p.evaluate(() => window.__dressCalls);
    equal(withContents.text, before.text, 'top visible line stays the same when Contents opens at 1920x1080');
    ok(Math.abs(withContents.scrollTop - before.scrollTop) <= 4, `scrollTop did not jump on Contents open (${before.scrollTop} -> ${withContents.scrollTop})`);
    ok(callsContents <= 2, `at most one dress() cycle ran for Contents open (mutations=${callsContents})`);

    await p.evaluate(() => { window.__dressCalls = 0; });
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.querySelector('.desk-panel.pp-toc')?.hidden);
    await p.waitForTimeout(160);
    const afterClose = await topVisibleLine();
    const callsClose = await p.evaluate(() => window.__dressCalls);
    equal(afterClose.text, before.text, 'top visible line stays the same when Contents closes');
    ok(Math.abs(afterClose.scrollTop - before.scrollTop) <= 4, `scrollTop did not jump on Contents close (${before.scrollTop} -> ${afterClose.scrollTop})`);
    ok(callsClose <= 2, `at most one dress() cycle ran for Contents close (mutations=${callsClose})`);

    // Now open Notes beside at 1280x800 where the page narrows and measure changes.
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.waitForTimeout(200);
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Chapter 1, paragraph 9:');
      v.dispatch({ selection: { anchor: idx + 10 }, scrollIntoView: true });
      v.focus();
      window.__dressCalls = 0;
    });
    await p.waitForTimeout(120);
    const beforeBeside = await topVisibleLine();
    await p.keyboard.press('Alt+b');
    await p.waitForSelector('.desk-beside:not([hidden])');
    await p.waitForTimeout(200);
    const withBeside = await topVisibleLine();
    const callsBeside = await p.evaluate(() => window.__dressCalls);
    equal(withBeside.text, beforeBeside.text, 'top visible line stays anchored when Notes beside narrows the page');
    ok(callsBeside <= 2, `at most one dress() cycle ran for Notes beside open (mutations=${callsBeside})`);

    await p.evaluate(() => window.__dressObs?.disconnect());

    await p.keyboard.press('Alt+b');
    await p.waitForFunction(() => document.querySelector('.desk-beside')?.hidden);
    await p.close();
  });

  await t.runner.check('only in-sight chapter openings are drawn until scrolled into view', async () => {
    const a = await t.archive({
      title: 'Two Openings',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'First Harbour', text: tallCh(1) },
        { n: 2, title: 'Second Harbour', text: tallCh(2) },
      ],
    });
    const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
    const p = t.watch(await ctx.newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/1`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view);
    await p.evaluate(() => document.fonts.ready);

    // Wait for chapter 1's Proof opening canvas to draw after idle.
    await p.waitForFunction(() => {
      const opens = [...document.querySelectorAll('.ed-opens .opens')];
      return opens.length >= 1 && opens[0].children.length > 0;
    }, { timeout: 10000 });

    const stateAtTop = await p.evaluate(() => {
      const sc = AX.state.page.view.scrollDOM.getBoundingClientRect();
      const lines = [...document.querySelectorAll('.cm-line.ed-opening')];
      const opens = [...document.querySelectorAll('.ed-opens .opens')];
      return {
        lines: lines.map((l) => {
          const r = l.getBoundingClientRect();
          return { text: l.textContent.trim(), inSight: r.bottom > sc.top && r.top < sc.bottom };
        }),
        drawnCount: opens.filter((e) => e.children.length > 0).length,
      };
    });
    ok(stateAtTop.lines.some((l) => l.text.includes('First Harbour') && l.inSight), 'chapter 1 opening is in sight');
    equal(stateAtTop.drawnCount, 1, 'only the in-sight chapter opening is drawn at top of chapter 1');

    // Scroll smoothly to chapter 2 and verify its opening draws once in sight.
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Second Harbour');
      v.dispatch({ selection: { anchor: idx }, scrollIntoView: true });
    });
    await p.waitForFunction(() => {
      const lines = [...document.querySelectorAll('.cm-line.ed-opening')];
      const opens = [...document.querySelectorAll('.ed-opens .opens')];
      return lines.some((l) => l.textContent.includes('Second Harbour')) && opens.some((e) => e.children.length > 0 && parseFloat(e.style.top) > 500);
    }, { timeout: 10000 });

    await p.close();
  });

  await t.runner.check('Alt+PageDown updates the foot chapter name immediately while typing keeps its pause', async () => {
    const a = await t.archive({
      title: 'Quick Jump',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Harbour Dawn', text: shortCh(1) },
        { n: 2, title: 'Salt Quay', text: shortCh(2) },
        { n: 3, title: 'Outer Mole', text: shortCh(3) },
      ],
    });
    const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
    const p = t.watch(await ctx.newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/1`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view);
    await p.waitForFunction(() => document.querySelector('.read-foot .read-name')?.textContent?.includes('Harbour Dawn'));
    await p.evaluate(() => AX.state.page.view.focus());

    // Measure immediate update on Alt+PageDown via MutationObserver on .read-place.
    await p.evaluate(() => {
      const place = document.querySelector('.read-place');
      window.__jumpResult = null;
      window.__jumpT0 = performance.now();
      window.__jumpMo?.disconnect();
      window.__jumpMo = new MutationObserver(() => {
        const text = place.textContent || '';
        if (text.includes('Salt Quay')) {
          window.__jumpResult = { ms: performance.now() - window.__jumpT0, text, hash: location.hash };
          window.__jumpMo.disconnect();
        }
      });
      window.__jumpMo.observe(place, { childList: true, subtree: true, characterData: true });
    });
    await p.keyboard.press('Alt+PageDown');
    const afterDown = await p.evaluate(() => ({ res: window.__jumpResult, place: document.querySelector('.read-place')?.textContent, hash: location.hash, active: document.activeElement?.className }));
    ok(afterDown.res && afterDown.res.ms >= 0 && afterDown.res.ms < 120, `Alt+PageDown updated foot chapter name immediately (${JSON.stringify(afterDown)})`);
    ok(afterDown.hash.endsWith('/02'), `location.hash updated to /02 immediately (got ${afterDown.hash})`);

    // Alt+PageUp back to chapter 1 also updates immediately.
    await p.evaluate(() => {
      const place = document.querySelector('.read-place');
      window.__jumpResult = null;
      window.__jumpT0 = performance.now();
      window.__jumpMo?.disconnect();
      window.__jumpMo = new MutationObserver(() => {
        const text = place.textContent || '';
        if (text.includes('Harbour Dawn')) {
          window.__jumpResult = { ms: performance.now() - window.__jumpT0, text, hash: location.hash };
          window.__jumpMo.disconnect();
        }
      });
      window.__jumpMo.observe(place, { childList: true, subtree: true, characterData: true });
    });
    await p.keyboard.press('Alt+PageUp');
    const afterUp = await p.evaluate(() => ({ res: window.__jumpResult, place: document.querySelector('.read-place')?.textContent, hash: location.hash }));
    ok(afterUp.res && afterUp.res.ms >= 0 && afterUp.res.ms < 120, `Alt+PageUp updated foot chapter name immediately (${JSON.stringify(afterUp)})`);

    // Ordinary typing still keeps its 250 ms debounce before updating the foot word count.
    const beforeWords = await p.locator('.read-foot .read-n').textContent();
    await p.evaluate(() => {
      const v = AX.state.page.view;
      v.dispatch({ changes: { from: v.state.selection.main.head, insert: ' lantern ' }, userEvent: 'input.type' });
    });
    const immediatelyAfterType = await p.locator('.read-foot .read-n').textContent();
    equal(immediatelyAfterType, beforeWords, 'typing keeps the foot word count paused immediately after input');
    await p.waitForFunction((prev) => document.querySelector('.read-foot .read-n')?.textContent !== prev, beforeWords, { timeout: 2000 });

    await p.close();
  });
} finally {
  await t.finish();
}
