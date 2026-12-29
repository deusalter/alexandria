#!/usr/bin/env node
// UI test for PR 3 (agents/quick):
// - Shift+A in Reader opens compact Quick Ask leaf at the chosen words (never covering them)
// - Enter sends quick ephemeral request; answer renders with reported model signature, "Ask Opus", and "Keep"
// - Clicking "Ask Opus" escalates with trigger: 'stronger' and remembers escalation; clicking "Keep" puts it in the margin
// - Esc without Keep leaves no stray margin gloss; closing before sending preserves draft
// - Narrow margin (< 300px, facing pages in Proof night 1920x1080): full Ask opens in the shared leaf, and model list opens inline inside the leaf
// - Settings -> Agents shows today's plain-words count and never displays forbidden jargon (token, router, context, effort)
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const errors = [];

try {
  const { work } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Salt Road',
      author: 'Henry Aldridge',
      year: '1902',
      chapters: [{
        title: 'Chapter One',
        body: [
          'The lighthouse keeper listened for the bell in the fog before lighting the upper lamp.',
          'Far down the shingle, a lantern answered twice and went dark behind the breakwater.',
          'By midnight the harbour ledger lay open to the entries from November, and the tide began to turn.',
        ],
      }],
    }),
    'the-salt-road.epub',
  );
  const meta = await (await fetch(`${srv.baseUrl}/api/works/${work.id}`, { headers: srv.headers })).json();
  const chapterId = meta.anchorTexts?.[0]?.id || meta.texts?.[0]?.id;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  const mockAgents = [
    {
      id: 'claude',
      installed: true,
      signedIn: true,
      version: '2.1.4',
      today: { questions: 12, large: 3, label: '12 questions, 3 of them large' },
      models: [{ id: 'haiku', label: 'Haiku' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }, { id: 'fable', label: 'Fable' }],
    },
    {
      id: 'codex',
      installed: true,
      signedIn: true,
      version: '0.118.0',
      today: { questions: 2, large: 0, label: '2 questions' },
      models: [{ id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' }, { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }],
    },
    { id: 'antigravity', installed: false, signedIn: false, version: null, today: { questions: 0, large: 0, label: '' }, models: [] },
  ];
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));

  const open = async (hash, theme = 'mordant', light = 'day') => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#${hash}`);
  };

  await runner.check('Shift+A opens Quick Ask leaf at chosen words, streams short answer, escalates with Ask Opus, and Keep adds it to the margin', async () => {
    const calls = [];
    await page.route('**/api/summon', async (r) => {
      const body = r.request().postDataJSON();
      calls.push(body);
      const isStronger = body.trigger === 'stronger';
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: null, turnId: 'quick-1', agent: 'claude' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: isStronger ? 'Shingle is coarse rounded beach gravel piled up by the surf.' : 'A pebbly beach.' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          turn: {
            id: 'quick-1',
            by: 'claude',
            model: isStronger ? 'claude-opus-5-6' : 'claude-haiku-5-5-20260401',
            text: isStronger ? 'Shingle is coarse rounded beach gravel piled up by the surf.' : 'A pebbly beach.',
            status: 'done',
          },
          route: isStronger
            ? { tier: 'strong', kind: 'define', strongerModel: null, strongerLabel: null }
            : { tier: 'quick', kind: 'define', strongerModel: 'opus', strongerLabel: 'Opus' },
        })}\n\n`,
      ].join('');
      await r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    // Press Shift+A -> opens compact quick leaf
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');

    // Verify leaf does not overlap the marked words
    const overlap = await page.evaluate(() => {
      const leaf = document.querySelector('.qk-leaf').getBoundingClientRect();
      const mark = document.querySelector('.book .asked')?.getBoundingClientRect();
      if (!mark) return false;
      return !(leaf.bottom <= mark.top + 1 || leaf.top >= mark.bottom - 1 || leaf.right <= mark.left + 1 || leaf.left >= mark.right - 1);
    });
    assert.equal(overlap, false, 'Quick leaf must never cover the chosen words');

    // Type draft, press Escape without sending, reopen -> draft is preserved
    await page.fill('.qk-leaf .qk-line', 'What does shingle mean?');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), 'What does shingle mean?');

    // Enter sends quick ephemeral request
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-keep');
    assert.equal(calls[0].quick, true);
    assert.equal(calls[0].ephemeral, true);
    assert.equal(calls[0].model, 'auto');
    assert.equal(await page.locator('.qk-leaf .qk-sig').textContent(), 'Claude Code · Haiku 5.5');

    // Foot offers "Ask Opus" (names the stronger model!) and "Keep"
    const askUp = page.locator('.qk-leaf .qk-up');
    assert.equal(await askUp.textContent(), 'Ask Opus');
    const close = await page.locator('.qk-leaf .lf-close').boundingBox();
    const question = await page.locator('.qk-leaf .qk-q').boundingBox();
    assert.ok(close.x >= question.x + question.width && close.y < question.y + question.height && close.y + close.height > question.y);
    await askUp.click();
    await page.waitForFunction(() => document.querySelector('.qk-leaf .qk-sig')?.textContent === 'Claude Code · Opus 5.6');
    assert.equal(calls[1].trigger, 'stronger');
    assert.equal(calls[1].quick, false);
    const remembered = await page.evaluate(async id => {
      const { escalatedKinds } = await import('/ui/js/models.js');
      return [escalatedKinds(id), escalatedKinds('another-book'), escalatedKinds()];
    }, work.id);
    assert.deepEqual(remembered, [['define'], [], []]);
    assert.equal(await page.locator('.qk-leaf .qk-up').count(), 0, 'no Ask stronger button once already on strongest');

    // Press Keep -> saves into summons/ and adds gloss to margin
    await page.locator('.qk-leaf .qk-keep').click();
    await page.waitForFunction(() => document.querySelector('.qk-leaf .qk-keep')?.textContent === 'Kept');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.waitForSelector('.margin.left .gloss[data-agent="claude"]');
    await page.unroute('**/api/summon');
  });

  await runner.check('Facing pages (narrow margin < 300px) opens full Ask in the shared leaf with inline model picker', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await open(`reader/${chapterId}`, 'proof', 'night');
    await page.waitForSelector('[data-block]');
    // Switch to facing pages mode if not already in Pages
    const isTurning = await page.evaluate(() => Boolean(document.querySelector('.reading-host.turning')));
    if (!isTurning) {
      await page.keyboard.press('p');
      await page.waitForSelector('.reading-host.turning');
    }
    const leftW = await page.evaluate(() => document.querySelector('.margin.left')?.getBoundingClientRect().width || 0);
    assert.ok(leftW < 300, `Expected narrow left margin in facing pages, got ${leftW}px`);

    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');

    // Opening the model list inside the leaf renders INLINE inside the leaf (never floating over book text)
    await page.locator('.dl-leaf .dl-who [data-agent="claude"]').click();
    await page.waitForSelector('.dl-leaf .mdl-list.is-inline');
    const insideLeaf = await page.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const list = document.querySelector('.mdl-list');
      return Boolean(leaf && list && leaf.contains(list));
    });
    assert.equal(insideLeaf, true, 'Model list must open inside the leaf when leaf is active');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mdl-list', { state: 'detached' });
    // Second Escape closes the leaf itself
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('A press beside the question closes it, and it never lies on words that stand in several pieces', async () => {
    const thrown = [], heard = (e) => thrown.push(e.message);
    page.on('pageerror', heard);
    // From inside a word in italics on into the next paragraph.
    const pieces = () => page.evaluate(() => {
      const inSight = (r) => r.width > 200 && r.top > 80 && r.bottom < innerHeight - 60 && r.left > 0 && r.right < innerWidth;
      const all = document.createTreeWalker(document.querySelector('.book'), NodeFilter.SHOW_TEXT), long = [];
      while (all.nextNode()) if (all.currentNode.length > 70 && all.currentNode.parentElement.closest('[data-block]')?._text) long.push(all.currentNode);
      const at = long.findIndex((n, i) => long[i + 1] && inSight(long[i + 1].parentElement.getBoundingClientRect()) && inSight(n.parentElement.getBoundingClientRect())), text = long[at], next = long[at + 1];
      if (!text) return false;
      const word = document.createRange(); word.setStart(text, 25); word.setEnd(text, 40); const em = document.createElement('em'); word.surroundContents(em);
      const range = document.createRange(); range.setStart(em.firstChild, 4); range.setEnd(next, 40);
      const s = getSelection(); s.removeAllRanges(); s.addRange(range); return true;
    });
    const covers = (leaf) => page.evaluate((leaf) => {
      const l = document.querySelector(leaf).getBoundingClientRect(), words = [...document.querySelectorAll('.book .asked')].flatMap((m) => [...m.getClientRects()]);
      return { pieces: document.querySelectorAll('.book .asked').length, over: words.some((r) => l.left < r.right - 1 && l.right > r.left + 1 && l.top < r.bottom - 1 && l.bottom > r.top + 1) };
    }, leaf);
    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    if (await page.locator('.reading-host.turning').count()) { await page.keyboard.press('p'); await page.waitForSelector('.reading-host:not(.turning)'); }
    assert.equal(await pieces(), true, 'a passage with a word in italics');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    let is = await covers('.qk-leaf');
    assert.ok(is.pieces >= 3 && !is.over, JSON.stringify(is));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await open(`reader/${chapterId}`, 'proof', 'night');
    await page.waitForSelector('[data-block]');
    if (!await page.locator('.reading-host.turning').count()) { await page.keyboard.press('p'); await page.waitForSelector('.reading-host.turning'); }
    assert.equal(await pieces(), true, 'a passage with a word in italics on facing pages');
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');
    is = await covers('.dl-leaf');
    assert.ok(is.pieces >= 3 && !is.over, JSON.stringify(is));
    const beside = await page.evaluate(() => { const l = document.querySelector('.dl-leaf').getBoundingClientRect(); return { x: l.left > innerWidth / 2 ? 300 : innerWidth - 300, y: 300 }; });
    await page.mouse.click(beside.x, beside.y);
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
    assert.ok(await page.locator('.reading-host.turning').count(), 'the page stays');

    // A quick question belongs to its page: it goes when you do.
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf');
    await page.evaluate(async () => (await import('/ui/js/router.js')).go('#library'));
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // Nor does it open where you have gone on to, when what it needs takes its time to come.
    let come; const held = new Promise((r) => { come = r; });
    await page.route('**/js/quick-ask.js', async (r) => { await held; await r.continue(); });
    await open(`reader/${chapterId}`, 'proof', 'night');
    await page.waitForSelector('[data-block]');
    const wanted = page.waitForRequest('**/js/quick-ask.js');
    await page.keyboard.press('Shift+A'); await wanted;
    await page.evaluate(async () => (await import('/ui/js/router.js')).go('#library'));
    await page.waitForSelector('.page.library');
    const came = page.waitForResponse('**/js/quick-ask.js'); come(); await came;
    await page.evaluate(async () => { await import('/ui/js/quick-ask.js'); await new Promise((r) => setTimeout(r, 50)); });
    assert.equal(await page.locator('.qk-leaf').count(), 0, 'it opened over the Library');
    // Nor after a whole Ask that you opened and closed meanwhile.
    const again = new Promise((r) => { come = r; });
    await page.unroute('**/js/quick-ask.js');
    await page.route('**/js/quick-ask.js', async (r) => { await again; await r.continue(); });
    await open(`reader/${chapterId}`, 'proof', 'night');
    await page.waitForSelector('[data-block]');
    const more = page.waitForRequest('**/js/quick-ask.js');
    await page.keyboard.press('Shift+A'); await more;
    await page.keyboard.press('a'); await page.waitForSelector('.dl-line');
    await page.keyboard.press('Escape'); await page.waitForSelector('.dl-line', { state: 'detached' });
    const here = page.waitForResponse('**/js/quick-ask.js'); come(); await here;
    await page.evaluate(async () => { await import('/ui/js/quick-ask.js'); await new Promise((r) => setTimeout(r, 50)); });
    assert.equal(await page.locator('.qk-leaf').count(), 0, 'it opened after the other was closed');
    await page.unroute('**/js/quick-ask.js');

    // Words at the foot of the right page that go on after you turn it: only those in sight count.
    const long = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Watch', author: 'Ann Pell', chapters: [{ title: 'Night', body: Array.from({ length: 40 }, (_, i) => 'Hour ' + i + ': the lamp was trimmed and the glass was turned, and nobody on the wall had anything to tell the others. '.repeat(4 + i % 3)) }] }), 'watch.epub');
    await page.evaluate(async id => { await (await import('/ui/js/archive.js')).refresh(); (await import('/ui/js/router.js')).go('#reader/' + id); }, long.work.id);
    await page.waitForFunction(() => document.querySelector('.book .column')?.innerText.includes('Hour 3'));
    assert.ok(await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect(), all = document.createTreeWalker(document.querySelector('.book .column'), NodeFilter.SHOW_TEXT), r = document.createRange();
      const left = (n, i) => { r.setStart(n, i); r.setEnd(n, i + 1); return r.getClientRects()[0]?.left ?? -1; };
      while (all.nextNode()) {
        const n = all.currentNode; if (n.length < 120 || !n.parentElement.closest('[data-block]')?._text) continue;
        if (left(n, 0) > col.right || left(n, n.length - 2) < col.right) continue;
        let at = 0; while (left(n, at) < col.right) at++;
        if (at < 30 || n.length - at < 30) continue;
        const range = document.createRange(); range.setStart(n, at - 30); range.setEnd(n, at + 30); const s = getSelection(); s.removeAllRanges(); s.addRange(range); return true;
      }
    }), 'a paragraph goes on after the right page');
    const answer = { turn: { n: 1, id: 'quick-9', agent: 'claude', prompt: 'What is this?', status: 'done', text: 'The watch of the night, hour by hour. '.repeat(6), effort: 'quick', date: new Date().toISOString() } };
    await page.route('**/api/summon', (r) => r.fulfill({ contentType: 'text/event-stream', body: `event: done\ndata: ${JSON.stringify(answer)}\n\n` }));
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.keyboard.type('What is this?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.qk-leaf .qk-keep');
    is = await covers('.qk-leaf');
    const room = await page.evaluate(() => { const b = document.querySelector('.qk-leaf').getBoundingClientRect(); return { high: b.height, side: b.left > innerWidth / 2 }; });
    assert.ok(!is.over && room.side && room.high > 200, JSON.stringify({ is, room }));
    // It goes with its words when you turn the page, and closes when they are gone.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => { const b = document.querySelector('.qk-leaf').getBoundingClientRect(); return b.right < innerWidth / 2; });
    is = await covers('.qk-leaf');
    assert.ok(!is.over, 'on the next page ' + JSON.stringify(is));
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.setViewportSize({ width: 1280, height: 800 });
    page.off('pageerror', heard);
    assert.deepEqual(thrown, []);
  });

  await runner.check('Settings -> Agents shows today usage in plain words and never uses forbidden jargon', async () => {
    await open('settings/agents', 'mordant', 'day');
    await page.waitForSelector('.set-agent[data-agent="claude"]');
    const rowText = await page.locator('.set-agent[data-agent="claude"]').textContent();
    assert.match(rowText, /12 questions today, 3 of them large · 2\.1\.4/);
    assert.match(rowText, /Alexandria chooses/);
    const pageText = (await page.locator('.page').innerText()).toLowerCase();
    for (const forbidden of ['token', 'router', 'context', 'effort']) {
      assert.ok(!pageText.includes(forbidden), `Forbidden word "${forbidden}" found on Settings screen`);
    }
  });

  await runner.check('No page errors occurred', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
