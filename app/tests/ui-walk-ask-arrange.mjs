#!/usr/bin/env node
// Behaviour walk: Ask (@) and Arrange (hand, Step back, U hold, H panel) through the screen only.
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  MOCK_AGENTS,
  makeSse,
  importEpubApi,
  selectSubstringInBlock,
  pressShortcut,
  waitForCondition,
  authenticateContext,
  nav,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
});

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const ch1Id = imported.texts[0];
  const readerUrl = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint#reader/${ch1Id}`;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.route('**/api/agents', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(MOCK_AGENTS),
  }));

  // 1. Ask on selected text: sends agent/prompt/anchor, streamed answer appears and stays in the margin, archived summon persists across reload, Go to offers last answer
  await runner.check('Ask: @ on selected text sends agent/prompt/anchor, streamed answer appears and stays in the margin, archived summon survives reload, Go to offers last answer', async () => {
    let capturedSummonBody = null;
    const summonRecord = {
      id: 's-walk-01',
      date: '2026-12-21',
      surface: 'reader',
      agent: 'codex',
      anchor: { ref: `${ch1Id}:1`, quote: 'mark cut into stone' },
      prompt: 'What is the stone mark for?',
      response: ['The stone mark establishes a fixed tidal datum above salt reach.'],
      residue: {
        gloss: 'The stone mark establishes a fixed tidal datum above salt reach.',
        crossrefs: [],
        memory: [],
      },
    };

    await page.route('**/api/summon', route => {
      try {
        capturedSummonBody = route.request().postDataJSON();
      } catch {
        capturedSummonBody = null;
      }
      // Persist to archive/summons/ as the real server endpoint does, so reload rendering of saved summons is verified.
      const sDir = path.join(srv.archiveDir, 'summons');
      fs.mkdirSync(sDir, { recursive: true });
      fs.writeFileSync(path.join(sDir, `${summonRecord.id}.json`), JSON.stringify(summonRecord, null, 2));
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'delta', data: { text: 'The stone mark establishes ' } },
          { event: 'delta', data: { text: 'a fixed tidal datum above salt reach.' } },
          { event: 'done', data: { summon: summonRecord } },
        ]),
      });
    });

    try {
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      // Select passage text before pressing @
      await selectSubstringInBlock(page, '.column [data-block]:nth-of-type(1)', 'mark cut into stone');
      await pressShortcut(page, '@', { waitGuard: true });
      await page.waitForSelector('.margin.left .dl-line', { timeout: 5000 });
      await page.waitForSelector('.dl-who button[data-agent="codex"]', { timeout: 5000 });

      // Choose Codex by clicking its button
      await page.locator('.dl-who button[data-agent="codex"]').click();
      const askInput = page.locator('.dl-line');
      await askInput.fill('@codex What is the stone mark for?');
      await askInput.press('Enter');

      // Streamed answer appears in left margin
      await page.waitForFunction(
        () => document.querySelector('.margin.left .summon.answer .ans-body')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );

      // Verify /api/summon received the chosen agent, prompt, and selected passage anchor
      if (!capturedSummonBody || capturedSummonBody.agent !== 'codex') {
        throw new Error(`Expected /api/summon agent "codex", got ${JSON.stringify(capturedSummonBody)}`);
      }
      if (!String(capturedSummonBody.prompt || '').includes('What is the stone mark for?')) {
        throw new Error(`Expected /api/summon prompt to include question, got ${JSON.stringify(capturedSummonBody)}`);
      }
      if (!capturedSummonBody.anchor || !String(capturedSummonBody.anchor.quote || '').includes('mark cut into stone')) {
        throw new Error(`Expected /api/summon anchor quote "mark cut into stone", got ${JSON.stringify(capturedSummonBody)}`);
      }
      if (capturedSummonBody.anchor.textId !== ch1Id) {
        throw new Error(`Expected /api/summon anchor.textId "${ch1Id}", got ${JSON.stringify(capturedSummonBody.anchor)}`);
      }

      // Esc closes it, and it stays in the margin
      await page.keyboard.press('Escape');
      await page.waitForFunction(
        () => document.querySelector('.margin.left .dlg') === null &&
              document.querySelector('.margin.left')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );

      // Reload and confirm kept answer still in margin
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
      await page.waitForFunction(
        () => document.querySelector('.margin.left')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );

      // Search offers Last answer. G in the Reader goes to a page.
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) .fi-hit', { timeout: 5000 });
      const gotoText = await page.locator('#finder').innerText();
      if (!/Last answer/i.test(gotoText)) {
        throw new Error('Expected Search to offer Last answer, got: ' + gotoText.slice(0, 140));
      }
      await page.locator('#finder .fi-hit', { hasText: /Last answer/i }).first().click();
      await page.waitForFunction(
        () => document.querySelector('.summon.answer .ans-body')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );
      await page.keyboard.press('Escape');
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 2. Ask: an objection is a reply
  await runner.check('Ask: an objection goes on under the answer, in your own words', async () => {
    await page.route('**/api/summon', route => route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      body: makeSse([
        { event: 'delta', data: { text: 'The surveyors worked only in winter.' } },
        { event: 'done', data: { summon: { id: 's-walk-02', agent: 'claude', prompt: 'When did they work?', response: ['The surveyors worked only in winter.'] } } },
      ]),
    }));

    try {
      await nav.clickHead(page, '#ask');
      await page.waitForSelector('.dl-line', { timeout: 5000 });
      await page.waitForSelector('.dl-who button[data-agent="claude"]', { timeout: 5000 });
      const askInput = page.locator('.dl-line');
      await askInput.fill('@claude When did they work?');
      await askInput.press('Enter');
      await page.waitForFunction(
        () => document.querySelector('.summon.answer .ans-body')?.innerText.includes('only in winter'),
        undefined,
        { timeout: 6000 }
      );

      await askInput.fill('No — the text says calm weather, not winter.');
      await askInput.press('Enter');
      await page.waitForFunction(
        () => [...document.querySelectorAll('.dl-q')].at(-1)?.textContent === 'No — the text says calm weather, not winter.' && !document.querySelector('.dl-form').hidden,
        undefined,
        { timeout: 6000 }
      );
      await page.keyboard.press('Escape');
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 3. Ask: error from agent is shown plainly
  await runner.check('Ask: error from the agent is shown plainly', async () => {
    await page.route('**/api/summon', route => route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      body: makeSse([
        { event: 'error', data: { message: 'Claude CLI exited with status 1.' } },
      ]),
    }));

    try {
      await nav.clickHead(page, '#ask');
      await page.waitForSelector('.dl-line', { timeout: 5000 });
      const askInput = page.locator('.dl-line');
      await askInput.fill('@claude Explain this line.');
      await askInput.press('Enter');

      await page.waitForFunction(
        (sel) => Array.from(document.querySelectorAll(sel)).some(el => /Claude CLI exited with status 1/i.test(el.textContent || '')),
        UI_SELECTORS.summonError,
        { timeout: 6000 }
      );
      await page.keyboard.press('Escape');
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 4. Ask: cancel while running
  await runner.check('Ask: Stop while an answer comes aborts the request and gives the line back', async () => {
    let pendingRoute = null;
    let requestAborted = false;
    const onReqFailed = req => {
      if (req.url().includes('/api/summon')) requestAborted = true;
    };
    page.on('requestfailed', onReqFailed);

    // Hold /api/summon open indefinitely (never auto-abort) until Stop aborts it or finally cleans up
    await page.route('**/api/summon', route => {
      pendingRoute = route;
    });

    try {
      await nav.clickHead(page, '#ask');
      await page.waitForSelector('.dl-line', { timeout: 5000 });
      const askInput = page.locator('.dl-line');
      await askInput.fill('@claude Explain the whole chapter.');
      await askInput.press('Enter');

      await page.locator('.dlg').getByRole('button', { name: 'Stop' }).click();
      await page.waitForSelector('.dl-line', { timeout: 3000 });
      await waitForCondition(() => requestAborted, 'Stop did not abort the /api/summon request', 3000);
      await page.keyboard.press('Escape');
    } finally {
      page.off('requestfailed', onReqFailed);
      if (pendingRoute) {
        try { await pendingRoute.abort('aborted'); } catch {}
      }
      await page.unroute('**/api/summon');
    }
  });

  // 5. Arrange: changes page, signed with agent's name, U held shows as it was, H lists it, Step back undoes it
  await runner.check('Arrange: sends full request, applies changes, signed with agent name, U hold previews original, H lists it, Step back undoes', async () => {
    let capturedArrangeBody = null;
    await page.route('**/api/arrange', route => {
      try {
        capturedArrangeBody = route.request().postDataJSON();
      } catch {
        capturedArrangeBody = null;
      }
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'progress', data: { message: 'Tuning the page…' } },
          {
            event: 'done',
            data: {
              id: 'arr-walk-01',
              agent: 'claude',
              scope: 'shell',
              say: 'Loosened the leading and quieted the chrome for night reading.',
              do: [
                {
                  agent: 'claude-code',
                  verb: 'tokens.tune',
                  target: { surface: 'reader' },
                  params: { leading: 1.74 },
                  reason: 'Easier line spacing.',
                },
                {
                  agent: 'claude-code',
                  verb: 'layout.arrange',
                  target: { region: 'chrome' },
                  params: { state: 'quiet' },
                  reason: 'Quieter navigation.',
                },
              ],
              refused: [],
              ms: 80,
            },
          },
        ]),
      });
    });

    try {
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      const beforeLeading = await page.evaluate(() => document.documentElement.style.getPropertyValue('--leading'));

      await nav.clickHead(page, '#ask');
      await page.waitForSelector('.dl-line', { timeout: 5000 });
      await page.waitForSelector('.dl-who button[data-agent="claude"]', { timeout: 5000 });
      const askInput = page.locator('.dl-line');
      await askInput.fill('@claude set this page for reading late at night');
      await askInput.press('Enter');

      // Page changes & signed in #stamp with agent name
      await page.waitForFunction(
        () => document.body.classList.contains('chrome-quiet') &&
              document.documentElement.style.getPropertyValue('--leading').trim() === '1.74' &&
              !document.getElementById('stamp').hidden,
        undefined,
        { timeout: 6000 }
      );
      if (!capturedArrangeBody || capturedArrangeBody.agent !== 'claude' || capturedArrangeBody.place !== 'reader') {
        throw new Error(`Expected /api/arrange agent "claude" and place "reader", got ${JSON.stringify(capturedArrangeBody)}`);
      }
      if (!String(capturedArrangeBody.request || '').includes('reading late at night')) {
        throw new Error(`Expected /api/arrange request text, got ${JSON.stringify(capturedArrangeBody)}`);
      }
      if (!capturedArrangeBody.state || typeof capturedArrangeBody.state !== 'object') {
        throw new Error(`Expected /api/arrange state object, got ${JSON.stringify(capturedArrangeBody)}`);
      }
      const stampText = await page.locator('#stamp').innerText();
      if (!/Claude Code/i.test(stampText)) {
        throw new Error(`Expected #stamp to sign with Claude Code, got "${stampText}"`);
      }

      // Hold U: shows page as it was while held, restores arrangement on release
      await page.waitForTimeout(740);
      await page.keyboard.down('u');
      await page.waitForFunction(
        () => document.body.classList.contains('holding') && !document.body.classList.contains('chrome-quiet'),
        undefined,
        { timeout: 4000 }
      );
      const heldStamp = await page.locator('#stamp').innerText();
      if (!/As it was/i.test(heldStamp)) throw new Error(`Expected #stamp to say "As it was" while holding U, got "${heldStamp}"`);
      await page.keyboard.up('u');
      await page.waitForFunction(
        () => !document.body.classList.contains('holding') && document.body.classList.contains('chrome-quiet'),
        undefined,
        { timeout: 4000 }
      );

      // Hand panel (H) lists the arrangement
      await pressShortcut(page, 'h', { waitGuard: true });
      await page.waitForSelector('#hand:not([hidden])', { timeout: 4000 });
      const handText = await page.locator('#hand').innerText();
      if (!/Claude Code/i.test(handText) || !/1\.74/.test(handText)) {
        throw new Error(`Expected hand panel to list arrangement, got: ${handText.slice(0, 200)}`);
      }

      // The Hold button does the same with the mouse
      const hold = await page.locator('#hand').getByRole('button', { name: /as it was/i }).boundingBox();
      await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2);
      await page.mouse.down();
      await page.waitForFunction(() => document.body.classList.contains('holding') && !document.body.classList.contains('chrome-quiet'), undefined, { timeout: 4000 });
      await page.mouse.up();
      await page.waitForFunction(() => !document.body.classList.contains('holding') && document.body.classList.contains('chrome-quiet'), undefined, { timeout: 4000 });

      await page.keyboard.press('Escape');
      await page.waitForSelector('#hand[hidden]', { state: 'attached', timeout: 4000 });

      // Step back undoes it
      await page.locator('#stamp').getByRole('button', { name: /Step back/i }).click();
      await page.waitForFunction(
        (origLeading) => document.getElementById('stamp').hidden &&
          !document.body.classList.contains('chrome-quiet') &&
          document.documentElement.style.getPropertyValue('--leading') === origLeading,
        beforeLeading,
        { timeout: 6000 }
      );
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  await runner.check('Ask dock: under reduced motion, Escape, outside press, and navigation close without error and restore focus', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'load' });
      const target = page.locator('.page.library a[href^="#reader/"], .page.library .shelf-book').first();
      await target.waitFor({ timeout: 6000 });

      // 1. Escape closes Ask dock and restores focus to the book on the shelf
      await target.focus();
      await page.waitForTimeout(740);
      await page.keyboard.press('@');
      await page.waitForSelector('.dl-dock .dl-line', { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-dock', { state: 'detached', timeout: 3000 });
      const afterEsc = await page.evaluate(() => Boolean(document.activeElement?.closest('.page.library a[href^="#reader/"], .page.library .shelf-book')));
      if (!afterEsc) throw new Error(`Expected focus back on shelf after Escape, got ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)}`);

      // 2. Press outside closes Ask dock cleanly without error and restores focus
      await target.focus();
      await page.waitForTimeout(740);
      await page.keyboard.press('@');
      await page.waitForSelector('.dl-dock .dl-line', { timeout: 5000 });
      await page.locator('.page.library .lib-head, .page.library h1, .page.library').first().click({ position: { x: 20, y: 20 } });
      await page.waitForSelector('.dl-dock', { state: 'detached', timeout: 3000 });
      const afterOut = await page.evaluate(() => Boolean(document.activeElement?.closest('.page.library a[href^="#reader/"], .page.library .shelf-book')));
      if (!afterOut) throw new Error(`Expected focus back on shelf after outside press, got ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)}`);

      // 3. Going to another place while Ask dock is open closes it without error
      await nav.clickHead(page, '#ask');
      await page.waitForSelector('.dl-dock .dl-line', { timeout: 5000 });
      await page.evaluate(() => { location.hash = '#human-memory'; });
      await page.waitForSelector('.page.mind, .page.notes', { timeout: 6000 });
      await page.waitForSelector('.dl-dock', { state: 'detached', timeout: 3000 });
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  });

  await runner.check('Ask & Arrange: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
