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

    // Under 200 ms: less than the pause of 250, also on a slow machine.
    // Measure in-page latency from keydown to .read-place update (synchronous via immediate tellNow(), not the 250 ms debounce).
    const watchJump = (want) => p.evaluate((needle) => {
      const place = document.querySelector('.read-place');
      window.__jumpResult = null;
      window.__jumpKeyT0 = null;
      const onKey = (e) => {
        if (e.altKey && (e.key === 'PageDown' || e.key === 'PageUp')) {
          window.__jumpKeyT0 = performance.now();
          window.removeEventListener('keydown', onKey, true);
        }
      };
      window.addEventListener('keydown', onKey, true);
      window.__jumpMo?.disconnect();
      window.__jumpMo = new MutationObserver(() => {
        const text = place.textContent || '';
        if (text.includes(needle)) {
          window.__jumpResult = { ms: window.__jumpKeyT0 == null ? -1 : performance.now() - window.__jumpKeyT0, text, hash: location.hash };
          window.__jumpMo.disconnect();
        }
      });
      window.__jumpMo.observe(place, { childList: true, subtree: true, characterData: true });
    }, want);

    await watchJump('Salt Quay');
    await p.keyboard.press('Alt+PageDown');
    const afterDown = await p.evaluate(() => ({ res: window.__jumpResult, place: document.querySelector('.read-place')?.textContent, hash: location.hash }));
    ok(afterDown.res && afterDown.res.ms >= 0 && afterDown.res.ms < 200, `Alt+PageDown updated foot chapter name immediately (${JSON.stringify(afterDown)})`);
    ok(afterDown.hash.endsWith('/02'), `location.hash updated to /02 immediately (got ${afterDown.hash})`);

    // Alt+PageUp back to chapter 1 also updates immediately.
    await watchJump('Harbour Dawn');
    await p.keyboard.press('Alt+PageUp');
    const afterUp = await p.evaluate(() => ({ res: window.__jumpResult, place: document.querySelector('.read-place')?.textContent, hash: location.hash }));
    ok(afterUp.res && afterUp.res.ms >= 0 && afterUp.res.ms < 200, `Alt+PageUp updated foot chapter name immediately (${JSON.stringify(afterUp)})`);

    // On a long chapter (> 60,000 characters), typing keeps its debounce pause before updating the foot word count,
    // while Alt+PageDown still updates the foot immediately.
    const longCh = Array.from({ length: 420 }, (_, i) => para(3, i + 1)).join('\n\n');
    const aLong = await t.archive({
      title: 'Long Pause',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Long Chapter', text: longCh },
        { n: 2, title: 'After Long', text: shortCh(2) },
      ],
    });
    const pLong = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
    await pLong.goto(`${aLong.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/1`, { timeout: 45000 });
    await pLong.waitForFunction(() => AX.state.page?.view);
    await pLong.waitForFunction(() => document.querySelector('.read-foot .read-name')?.textContent?.includes('Long Chapter'));
    await pLong.evaluate(() => AX.state.page.view.focus());

    const beforeWords = await pLong.locator('.read-foot .read-n').textContent();
    await pLong.evaluate(() => {
      const v = AX.state.page.view;
      v.dispatch({ changes: { from: v.state.selection.main.head, insert: ' lantern ' }, userEvent: 'input.type' });
    });
    const immediatelyAfterType = await pLong.locator('.read-foot .read-n').textContent();
    equal(immediatelyAfterType, beforeWords, 'typing in a long chapter keeps the foot word count paused immediately after input');
    await pLong.waitForFunction((prev) => document.querySelector('.read-foot .read-n')?.textContent !== prev, beforeWords, { timeout: 2000 });

    await pLong.evaluate(() => {
      const place = document.querySelector('.read-place');
      window.__jumpResult = null;
      window.__jumpKeyT0 = null;
      const onKey = (e) => {
        if (e.altKey && e.key === 'PageDown') {
          window.__jumpKeyT0 = performance.now();
          window.removeEventListener('keydown', onKey, true);
        }
      };
      window.addEventListener('keydown', onKey, true);
      window.__jumpMo?.disconnect();
      window.__jumpMo = new MutationObserver(() => {
        if (location.hash.endsWith('/02')) {
          window.__jumpResult = { ms: window.__jumpKeyT0 == null ? -1 : performance.now() - window.__jumpKeyT0, text: place.textContent, hash: location.hash };
          window.__jumpMo.disconnect();
        }
      });
      window.__jumpMo.observe(place, { childList: true, subtree: true, characterData: true });
    });
    await pLong.keyboard.press('Alt+PageDown');
    const afterLongJump = await pLong.evaluate(() => ({ res: window.__jumpResult, place: document.querySelector('.read-place')?.textContent, hash: location.hash }));
    ok(afterLongJump.res && afterLongJump.res.ms >= 0 && afterLongJump.res.ms < 200, `Alt+PageDown from a long chapter updated foot immediately (${JSON.stringify(afterLongJump)})`);

    await pLong.close();
    await p.close();
  });

  await t.runner.check('One-press chapter step arrows in foot and printed-book next-chapter line at chapter end', async () => {
    const a = await t.archive({
      title: 'Two Volumes',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Low Water', text: shortCh(1) },
        { n: 2, title: 'The Brass Rule', text: shortCh(2) },
        { n: 3, title: 'Winter Crossing', text: shortCh(3) },
      ],
    });
    const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/1`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.read-foot .read-name')?.textContent?.includes('Low Water'));

    // Foot step buttons stay on the same single row as .read-name with hover titles
    const footGeo = await p.evaluate(() => {
      const foot = document.querySelector('.read-foot').getBoundingClientRect();
      const prev = document.querySelector('.read-place .ch-prev');
      const name = document.querySelector('.read-place .read-name');
      const next = document.querySelector('.read-place .ch-next');
      const pr = prev?.getBoundingClientRect(), nr = name?.getBoundingClientRect(), xr = next?.getBoundingClientRect();
      return {
        footH: Math.round(foot.height),
        prevDisabled: Boolean(prev?.disabled),
        nextDisabled: Boolean(next?.disabled),
        nextTitle: next?.title,
        sameRow: Boolean(pr && nr && xr && Math.abs(pr.top + pr.height / 2 - (nr.top + nr.height / 2)) <= 3 && Math.abs(xr.top + xr.height / 2 - (nr.top + nr.height / 2)) <= 3),
        ordered: Boolean(pr && nr && xr && pr.right <= nr.left + 2 && nr.right <= xr.left + 2),
      };
    });
    ok(footGeo.footH <= 52 && footGeo.sameRow && footGeo.ordered, `foot chapter steps share one row beside title: ${JSON.stringify(footGeo)}`);
    equal(footGeo.prevDisabled, true, 'prev disabled on chapter 1');
    equal(footGeo.nextDisabled, false, 'next enabled on chapter 1');
    equal(footGeo.nextTitle, 'The Brass Rule', 'next hover title names chapter 2');

    // What the hint says; under the pointer it stands in the description instead of the title.
    const hint = (which) => p.locator('.read-place ' + which).evaluate((e) => e.getAttribute('title') ?? e.getAttribute('aria-description'));

    // One press on foot › steps to Chapter 2
    await p.locator('.read-place .ch-next').click();
    await p.waitForFunction(() => location.hash.endsWith('/02') && document.querySelector('.read-foot .read-name')?.textContent?.includes('The Brass Rule'));
    equal(await hint('.ch-prev'), 'Low Water', 'prev hover title names chapter 1');
    equal(await hint('.ch-next'), 'Winter Crossing', 'next hover title names chapter 3');

    // One press on foot ‹ steps back to Chapter 1
    await p.locator('.read-place .ch-prev').click();
    await p.waitForFunction(() => location.hash.endsWith('/01') && document.querySelector('.read-foot .read-name')?.textContent?.includes('Low Water'));

    // Printed-book next-chapter line at the end of Chapter 1 leads to Chapter 2 on one press
    const tailBtn = p.locator('.writing-page .ch-tail-next', { hasText: 'The Brass Rule' }).first();
    await tailBtn.scrollIntoViewIfNeeded();
    await tailBtn.waitFor({ state: 'visible', timeout: 5000 });
    await tailBtn.click();
    await p.waitForFunction(() => location.hash.endsWith('/02') && document.querySelector('.read-foot .read-name')?.textContent?.includes('The Brass Rule'));

    // On last chapter, foot › stays present and is disabled (even while Back to Chapter 1 shows)
    await p.locator('.read-place .ch-next').click();
    await p.waitForFunction(() => location.hash.endsWith('/03'));
    equal(await p.locator('.read-place .ch-next').isDisabled(), true, 'next disabled on last chapter');

    await p.close();
  });
} finally {
  await t.finish();
}
