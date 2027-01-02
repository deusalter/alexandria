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

  await runner.check('An answer that broke off and is kept says what went out for it', async () => {
    await page.route('**/api/summon', (r) => r.fulfill({ status: 200, contentType: 'text/event-stream', body: `event: started\ndata: ${JSON.stringify({ threadId: null, turnId: 'quick-1', agent: 'claude', outboundId: 'out-0042' })}\n\nevent: delta\ndata: ${JSON.stringify({ text: 'A wall built out into' })}\n\n` }));
    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'What is a breakwater?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-keep:not([disabled])');
    const sent = page.waitForRequest('**/api/conversations/keep');
    await page.locator('.qk-leaf .qk-keep').click();
    const body = (await sent).postDataJSON();
    assert.deepEqual([body.response, body.outboundId], ['A wall built out into', 'out-0042']);
    await page.waitForFunction(() => document.querySelector('.qk-leaf .qk-keep')?.textContent === 'Kept');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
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

    // Opened from the bar / shortcut with nothing chosen in facing pages:
    // at 1920x1080 (outer margin < 340px), stands at 340-420px in free space or on the facing page away from the left page being read;
    // at 2560x1440 (outer margin >= 340px), stands in the outer margin covering ZERO words on either page.
    const barAskInfo = await page.evaluate(() => {
      const el = document.querySelector('.dl-leaf');
      const lr = el.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const leftText = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 12 && r.height > 8 && r.right > col.left + 1 && r.left < mid - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const coversLeft = leftText.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      return { side: el.dataset.side, narrow: el.classList.contains('is-narrow'), coversLeft, width: Math.round(lr.width), left: Math.round(lr.left), right: Math.round(lr.right) };
    });
    assert.ok(['clear', 'facing'].includes(barAskInfo.side), '1920x1080 unchosen Ask must stand in clear space or on facing page (never squeezed < 340px): ' + JSON.stringify(barAskInfo));
    assert.ok(barAskInfo.width >= 340 && barAskInfo.width <= 424, '1920x1080 unchosen Ask must be 340-420px wide: ' + JSON.stringify(barAskInfo));
    assert.equal(barAskInfo.coversLeft, false, '1920x1080 unchosen Ask must never cover the left page being read: ' + JSON.stringify(barAskInfo));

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

    // At 1280x800 with facing pages on a short chapter (empty right page), unchosen Ask covers zero words.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(200);
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');
    const narrowVpInfo = await page.evaluate(() => {
      const el = document.querySelector('.dl-leaf');
      const lr = el.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const leftText = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 12 && r.height > 8 && r.right > col.left + 1 && r.left < mid - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const coversLeft = leftText.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      return { side: el.dataset.side, narrow: el.classList.contains('is-narrow'), coversLeft, width: Math.round(lr.width) };
    });
    assert.ok(['margin', 'clear', 'facing'].includes(narrowVpInfo.side), '1280x800 unchosen Ask must stand in margin, clear space, or facing page: ' + JSON.stringify(narrowVpInfo));
    assert.equal(narrowVpInfo.coversLeft, false, '1280x800 unchosen Ask must never cover the left page being read: ' + JSON.stringify(narrowVpInfo));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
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
    const beside = await page.evaluate(() => {
      const l = document.querySelector('.dl-leaf').getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const blks = [...document.querySelectorAll('.book .column [data-block]')].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 10 && r.height > 10);
      const last = blks.at(-1);
      const x = Math.round(l.left > mid ? col.left + 40 : col.right - 40);
      const y = last ? Math.round(Math.min(col.bottom - 20, last.bottom + 24)) : Math.round(col.bottom - 40);
      return { x, y };
    });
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
    const room = await page.evaluate(() => { const b = document.querySelector('.qk-leaf').getBoundingClientRect(); return { high: b.height, width: Math.round(b.width), onFacing: b.right < innerWidth / 2 }; });
    assert.ok(!is.over && room.onFacing && room.high > 200 && room.width >= 340 && room.width <= 424, JSON.stringify({ is, room }));
    // It goes with its words when you turn the page (moving to the right facing page as words move to the left page), and closes when they are gone.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => { const b = document.querySelector('.qk-leaf').getBoundingClientRect(); return b.left > innerWidth / 2; });
    is = await covers('.qk-leaf');
    assert.ok(!is.over, 'on the next page ' + JSON.stringify(is));
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // Tall multi-paragraph choice in facing pages: leaf moves to margin or facing page instead of crushing into a tiny strip below.
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
    const tallChosen = await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const probe = document.createRange();
      const leftPts = [];
      const walk = document.createTreeWalker(document.querySelector('.book .column'), NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const n = walk.currentNode;
        if (!n.parentElement?.closest?.('[data-block]')?._text || n.length < 4) continue;
        for (let i = 0; i < n.length; i += 24) {
          probe.setStart(n, i);
          probe.setEnd(n, Math.min(n.length, i + 1));
          const r = probe.getClientRects()[0];
          if (r && r.width > 0 && r.left >= col.left && r.right <= mid - 4 && r.top >= col.top && r.bottom <= col.bottom - 48) {
            leftPts.push({ n, i, top: r.top, bottom: r.bottom });
          }
        }
      }
      if (leftPts.length < 4) return { pts: leftPts.length };
      const first = leftPts[0], last = leftPts.at(-1);
      const r = document.createRange();
      r.setStart(first.n, first.i);
      r.setEnd(last.n, last.i + 1);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      const rs = [...r.getClientRects()].filter((x) => x.width > 4 && x.height > 4);
      return { pts: leftPts.length, top: Math.round(Math.min(...rs.map(x => x.top))), bottom: Math.round(Math.max(...rs.map(x => x.bottom))) };
    });
    assert.ok(tallChosen && tallChosen.bottom - tallChosen.top > 400, 'tall selection covering most of left page: ' + JSON.stringify(tallChosen));
    const longAnswer = Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1}: The watch keeps its lamp trimmed along the breakwater while the tide turns in the dark.`).join('\n\n');
    await page.unroute('**/api/summon');
    await page.route('**/api/summon', (r) => r.fulfill({
      contentType: 'text/event-stream',
      body: `event: done\ndata: ${JSON.stringify({
        thread: {
          id: 's-tall-leaf',
          agent: 'claude',
          turns: [
            { id: 'turn-1', by: 'you', text: 'What connects these paragraphs?', status: 'done' },
            { id: 'turn-2', by: 'claude', text: longAnswer, status: 'done' },
          ],
        },
        turn: { id: 'turn-2', by: 'claude', text: longAnswer, status: 'done' },
      })}\n\n`,
    }));
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');
    await page.locator('.dl-leaf .dl-line').fill('What connects these paragraphs?');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await page.waitForFunction(() => document.querySelector('.dl-leaf .dl-said')?.innerText.includes('Paragraph 10'));
    await page.waitForSelector('.dl-leaf .dl-foot button:has-text("Open out")');
    const tallInfo = await page.evaluate(() => {
      const leafEl = document.querySelector('.dl-leaf');
      const lr = leafEl.getBoundingClientRect();
      const body = leafEl.querySelector('.dl-said') || leafEl.querySelector('.lf-body');
      const br = body.getBoundingClientRect();
      const cs = getComputedStyle(body);
      const bottomFadeBeforeScroll = body.hasAttribute('data-scroll-bottom');
      const topFadeBeforeScroll = body.hasAttribute('data-scroll-top');
      const mask = cs.maskImage || cs.webkitMaskImage || '';
      const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const rg = document.createRange();
      let cutLine = false;
      for (let n; (n = walk.nextNode());) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue;
        rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) {
          if (r.width > 0 && r.height > 0 && r.top < br.bottom - 1 && r.bottom > br.bottom + 1) { cutLine = true; break; }
        }
        if (cutLine) break;
      }
      const openOut = leafEl.querySelector('.dl-foot .dl-open');
      const words = [...document.querySelectorAll('.book .asked')].flatMap((m) => [...m.getClientRects()]);
      const over = words.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      body.scrollTop = body.scrollHeight;
      body.dispatchEvent(new Event('scroll'));
      const openRect = openOut?.getBoundingClientRect();
      return {
        side: leafEl.dataset.side,
        height: Math.round(lr.height),
        bottomFadeBeforeScroll,
        topFadeBeforeScroll,
        mask,
        cutLine,
        topFadeAfterScroll: body.hasAttribute('data-scroll-top'),
        bottomFadeAfterScroll: body.hasAttribute('data-scroll-bottom'),
        scrolls: body.scrollHeight > body.clientHeight + 20 && body.scrollTop > 0,
        openOutVisible: Boolean(openRect && openRect.bottom <= lr.bottom + 1 && openRect.top >= lr.top - 1),
        over,
      };
    });
    assert.ok(['margin', 'facing'].includes(tallInfo.side), 'tall choice on facing pages must move to margin or facing page: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.over, false, 'tall choice leaf must not cover chosen words: ' + JSON.stringify(tallInfo));
    assert.ok(tallInfo.height >= 300, 'tall choice leaf must get generous room: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.scrolls, true, 'long answer must scroll inside the leaf: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.bottomFadeBeforeScroll, true, 'fallback leaf must show bottom scroll fade from the first moment: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.topFadeBeforeScroll, false, 'no top fade before scrolling: ' + JSON.stringify(tallInfo));
    assert.ok(tallInfo.mask.includes('linear-gradient'), 'scroll edge fade uses mask-image: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.cutLine, false, 'fallback leaf must end on a whole line: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.topFadeAfterScroll, true, 'top fade appears once scrolled to bottom: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.bottomFadeAfterScroll, false, 'bottom fade clears at end of scroll: ' + JSON.stringify(tallInfo));
    assert.equal(tallInfo.openOutVisible, true, 'last row (Open out) must be reachable and uncut inside the leaf: ' + JSON.stringify(tallInfo));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // Full two-page spread at 1280x800 (outer margin < 190px): unchosen Ask falls back cleanly to the facing page, never covering the left page being read.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(200);
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');
    const fullSpread1280 = await page.evaluate(() => {
      const el = document.querySelector('.dl-leaf');
      const lr = el.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const leftText = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 12 && r.height > 8 && r.right > col.left + 1 && r.left < mid - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const coversLeft = leftText.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      return { side: el.dataset.side, narrow: el.classList.contains('is-narrow'), coversLeft, width: Math.round(lr.width) };
    });
    assert.equal(fullSpread1280.side, 'facing', '1280x800 full spread with <190px margin must fall back to facing page: ' + JSON.stringify(fullSpread1280));
    assert.equal(fullSpread1280.narrow, false, '1280x800 facing-page Ask must use full width, not narrow margin form: ' + JSON.stringify(fullSpread1280));
    assert.equal(fullSpread1280.coversLeft, false, '1280x800 facing-page Ask must never cover the left page being read: ' + JSON.stringify(fullSpread1280));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // Tall choice spanning across both pages of a wide spread (1920x1080): must not cover the right-page chosen words.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(200);
    const bothChosen = await page.evaluate(() => {
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const walk = document.createTreeWalker(document.querySelector('.book .column'), NodeFilter.SHOW_TEXT);
      const probe = document.createRange();
      const leftPts = [], rightPts = [];
      while (walk.nextNode()) {
        const n = walk.currentNode;
        if (!n.parentElement?.closest?.('[data-block]')?._text || n.length < 4) continue;
        for (let i = 0; i < n.length; i += 24) {
          probe.setStart(n, i);
          probe.setEnd(n, Math.min(n.length, i + 1));
          const r = probe.getClientRects()[0];
          if (!r || r.width <= 0 || r.top < host.top || r.bottom > host.bottom - 48) continue;
          if (r.left >= host.left && r.right <= mid - 4) leftPts.push({ n, i, top: r.top, bottom: r.bottom });
          else if (r.left >= mid + 4 && r.right <= host.right) rightPts.push({ n, i, top: r.top, bottom: r.bottom });
        }
      }
      if (leftPts.length < 3 || rightPts.length < 3) return { left: leftPts.length, right: rightPts.length };
      const first = leftPts[0], last = rightPts[Math.min(rightPts.length - 1, Math.floor(rightPts.length * 0.65))];
      const r = document.createRange();
      r.setStart(first.n, first.i);
      r.setEnd(last.n, last.i + 1);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      return { left: leftPts.length, right: rightPts.length };
    });
    assert.ok(bothChosen.left >= 3 && bothChosen.right >= 3, 'cross-spread selection must cover both pages: ' + JSON.stringify(bothChosen));
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');
    await page.locator('.dl-leaf .dl-line').fill('How does this passage cross the spread?');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await page.waitForFunction(() => document.querySelector('.dl-leaf .dl-said')?.innerText.includes('Paragraph 10'));
    const bothInfo = await page.evaluate(() => {
      const leafEl = document.querySelector('.dl-leaf');
      const lr = leafEl.getBoundingClientRect();
      const body = leafEl.querySelector('.dl-said') || leafEl.querySelector('.lf-body');
      const br = body.getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const rightWords = [...document.querySelectorAll('.book .asked')]
        .flatMap((m) => [...m.getClientRects()])
        .filter((r) => r.width > 0 && r.height > 0 && (r.left + r.right) / 2 > mid && r.right <= host.right);
      const overRight = rightWords.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const rg = document.createRange();
      let cutLine = false;
      for (let n; (n = walk.nextNode());) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue;
        rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) {
          if (r.width > 0 && r.height > 0 && r.top < br.bottom - 1 && r.bottom > br.bottom + 1) { cutLine = true; break; }
        }
        if (cutLine) break;
      }
      return {
        side: leafEl.dataset.side,
        rightWords: rightWords.length,
        overRight,
        bottomFade: body.hasAttribute('data-scroll-bottom'),
        cutLine,
        insideViewport: lr.left >= 0 && lr.right <= innerWidth && lr.top >= 0 && lr.bottom <= innerHeight,
      };
    });
    assert.ok(bothInfo.rightWords > 0, 'cross-spread selection must mark words on the right page: ' + JSON.stringify(bothInfo));
    assert.equal(bothInfo.overRight, false, 'tall choice spanning both pages must not be covered on the right page: ' + JSON.stringify(bothInfo));
    assert.equal(bothInfo.bottomFade, true, 'cross-spread fallback leaf must show bottom scroll fade immediately: ' + JSON.stringify(bothInfo));
    assert.equal(bothInfo.cutLine, false, 'cross-spread fallback leaf must end on a whole line: ' + JSON.stringify(bothInfo));
    assert.equal(bothInfo.insideViewport, true, 'cross-spread fallback leaf must stay inside viewport: ' + JSON.stringify(bothInfo));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // Narrow single-page view with a tall choice: falls back over the end of the choice (leaving its beginning visible) with >= 280px room and scrolling.
    await page.setViewportSize({ width: 760, height: 720 });
    await page.waitForTimeout(200);
    const narrowChosen = await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const vis = [...document.querySelectorAll('.book [data-block]')].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 120 && r.height > 40 && r.left >= col.left - 2 && r.right <= col.right + 2 && r.top >= col.top && r.bottom <= col.bottom;
      });
      if (vis.length < 2) return null;
      const first = vis[0], last = vis.at(-1);
      const r = document.createRange();
      r.setStart(first, 0);
      r.setEnd(last, last.childNodes.length);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      return { top: Math.round(first.getBoundingClientRect().top), bottom: Math.round(last.getBoundingClientRect().bottom) };
    });
    if (narrowChosen && narrowChosen.bottom - narrowChosen.top > 300) {
      await page.keyboard.press('Alt+a');
      await page.waitForSelector('.dl-leaf .dlg .dl-line:focus');
      await page.locator('.dl-leaf .dl-line').fill('Summarize this page');
      await page.locator('.dl-leaf .dl-line').press('Enter');
      await page.waitForFunction(() => document.querySelector('.dl-leaf .dl-said')?.innerText.includes('Paragraph 10'));
      const narrowInfo = await page.evaluate((ancTop) => {
        const leafEl = document.querySelector('.dl-leaf');
        const lr = leafEl.getBoundingClientRect();
        const body = leafEl.querySelector('.dl-said') || leafEl.querySelector('.lf-body');
        body.scrollTop = body.scrollHeight;
        return {
          side: leafEl.dataset.side,
          height: Math.round(lr.height),
          beginningClear: lr.top > ancTop + 20,
          scrolls: body.scrollHeight > body.clientHeight + 20 && body.scrollTop > 0,
        };
      }, narrowChosen.top);
      assert.equal(narrowInfo.side, 'over-end', 'single-page tall choice must fall back over the end of the choice: ' + JSON.stringify(narrowInfo));
      assert.ok(narrowInfo.height >= 280, 'narrow tall choice must not crush into a 100px slit: ' + JSON.stringify(narrowInfo));
      assert.equal(narrowInfo.beginningClear, true, 'beginning of choice must remain visible above the leaf: ' + JSON.stringify(narrowInfo));
      assert.equal(narrowInfo.scrolls, true, 'long answer must scroll inside the narrow leaf: ' + JSON.stringify(narrowInfo));
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-leaf', { state: 'detached' });
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    page.off('pageerror', heard);
    assert.deepEqual(thrown, []);
  });

  await runner.check('Quick question reuses an existing answer for the same question on the same words and offers Ask again', async () => {
    const calls = [];
    let replyNum = 0;
    await page.route('**/api/summon', async (r) => {
      const body = r.request().postDataJSON();
      calls.push(body);
      replyNum += 1;
      const text = `Shingle reply #${replyNum}: coarse rounded beach gravel.`;
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: null, turnId: 'qk-' + replyNum, agent: 'claude' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          turn: { id: 'qk-' + replyNum, by: 'claude', model: 'claude-haiku-5-5-20260401', text, status: 'done' },
          route: { tier: 'quick', kind: 'define', strongerModel: null, strongerLabel: null },
        })}\n\n`,
      ].join('');
      await r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    const selectWord = async (word) => {
      await page.waitForFunction((w) => [...document.querySelectorAll('.book [data-block]')].some((b) => (b._text || '').replace(/\u00ad/g, '').includes(w)), word).catch(async () => {
        const dump = await page.evaluate(() => ({ hash: location.hash, blocks: [...document.querySelectorAll('.book [data-block]')].map((b) => b._text || b.textContent).slice(0, 4) }));
        throw new Error(`Could not find "${word}" in reader blocks: ${JSON.stringify(dump)}`);
      });
      await page.evaluate(async (w) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const blk = [...document.querySelectorAll('.book [data-block]')].find((b) => (b._text || '').replace(/\u00ad/g, '').includes(w));
        const clean = blk._text.replace(/\u00ad/g, '');
        const cleanStart = clean.indexOf(w);
        let start = 0, end = 0, seen = 0;
        for (let i = 0; i < blk._text.length; i++) {
          if (blk._text[i] === '\u00ad') continue;
          if (seen === cleanStart) start = i;
          seen++;
          if (seen === cleanStart + w.length) { end = i + 1; break; }
        }
        const r = rangeOf(blk, start, end);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      }, word);
    };

    await open(`reader/${work.id}`, 'mordant', 'day');
    await page.waitForSelector('[data-block]');

    // 1. Look up "bell", then open Quick question on the same word -> 1 agent call
    await selectWord('bell');
    await page.keyboard.press('w');
    await page.waitForSelector('.word-leaf');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.word-leaf', { state: 'detached' });
    await selectWord('bell');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'What is this bell?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-ans:has-text("Shingle reply #1")');
    assert.equal(calls.length, 1, 'first quick question fires one agent call');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // 2. Same question on the very same words -> reuses answer with ZERO second agent call, shows Ask again
    await selectWord('bell');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'What is this bell?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-ans:has-text("Shingle reply #1")');
    assert.equal(calls.length, 1, 'same quick question on same words must make no second agent call');
    assert.equal(await page.locator('.qk-leaf .qk-again').textContent(), 'Ask again');

    // 3. Pressing Ask again fires a fresh call
    await page.locator('.qk-leaf .qk-again').click();
    await page.waitForSelector('.qk-leaf .qk-ans:has-text("Shingle reply #2")');
    assert.equal(calls.length, 2, 'Ask again triggers a fresh agent call');

    // 4. Keep it, reload the page (emptying session cache), ask again -> still reuses from archive with 0 calls
    await page.locator('.qk-leaf .qk-keep').click();
    await page.waitForFunction(() => document.querySelector('.qk-leaf .qk-keep')?.textContent === 'Kept');
    await open(`reader/${work.id}`, 'mordant', 'day');
    await page.waitForSelector('[data-block]');
    await selectWord('bell');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'What is this bell?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-ans:has-text("Shingle reply #2")');
    assert.equal(calls.length, 2, 'kept quick question reuses saved answer after reload with no agent call');
    assert.equal(await page.locator('.qk-leaf .qk-again').textContent(), 'Ask again');
    assert.equal(await page.locator('.qk-leaf .qk-keep').textContent(), 'Kept');
    await page.keyboard.press('Escape');
    await page.unroute('**/api/summon');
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
