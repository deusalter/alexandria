#!/usr/bin/env node
// UI test for Explain in the Reader:
// - Selection bar Explain (E) button + zero-typing brief streaming
// - Wide scrolled margin (.ex-card) vs facing pages shared leaf (.at-leaf.ex-leaf)
// - Facing pages leaf never covers the chosen passage and stays on its half-page
// - Inline More (deeper turn) and inline follow-up line reuse the same thread
// - Quiet knows: line toggle + per-book Leave out / Put back
// - Escape / × / outside-click put it away, leaving a quiet sign (.ex-sign) that reopens it
// - Pressing E with nothing selected explains the whole page in view (wholePage: true)
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { saveBookStory } from '../server/agents/knows.mjs';
import { importEpubApi, createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, nav, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;
let agents = null;

const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

const seenCalls = [];
let holdAnswer;
const standIn = async ({ prompt, useMcp, onDelta }) => {
  seenCalls.push({ prompt, useMcp });
  let reply;
  if (prompt.includes('YOUR TASK (go deeper)')) {
    reply = 'Deeper look: the syntax pairs salt and iron to signal the coming winter watch. ' +
      'The lantern at the quay echoes the earlier harbour scene. '.repeat(36);
  } else if (prompt.includes('YOUR TASK (follow-up question)')) {
    reply = 'The lantern marks the third quay where the boat waits before dawn.';
  } else if (prompt.includes('Page currently in view (explain this):')) {
    reply = 'This page introduces the winter coast and sets the narrator on the quay at dusk.';
  } else {
    reply = 'The narrator steps onto the harbour quay at dusk, watching the lanterns sway in the fog.\n\n```alexandria-story\nThe narrator arrived at the winter harbour quay at dusk.\n```';
  }
  if (holdAnswer) await holdAnswer.promise;
  onDelta(reply);
  return reply;
};

const startStandInServer = () =>
  new Promise((resolve) => {
    agents = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
      if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(srv.archiveDir, name)));
      if (name) return hearAnswer(srv.archiveDir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"Not running."}');
      if (req.method === 'GET') {
        return getConversation(srv.archiveDir, path.basename(req.url))
          .then((c) => withMemory(srv.archiveDir, c))
          .then((conversation) => res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })));
      }
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const q = JSON.parse(raw);
        handleSummon(req, res, srv.archiveDir, q, { runner: standIn });
      });
    });
    agents.listen(0, '127.0.0.1', () => resolve(agents.address().port));
  });

async function selectWordsInBlock(page, blockSel, startOffset = 0, length = 36) {
  return page.evaluate(async ({ sel, start, len }) => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const el = document.querySelector(sel);
    if (!el || !el._text) return null;
    const end = Math.min(el._text.length, start + len);
    const r = rangeOf(el, start, end);
    if (!r) return null;
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    const rect = r.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, quote: el._text.slice(start, end) };
  }, { sel: blockSel, start: startOffset, len: length });
}

try {
  srv = await startRealServer({ name: 'ui-explain' });
  const agentPort = await startStandInServer();
  const imported = await importEpubApi(srv.baseUrl, createSampleEpub());
  const workId = imported.work.id;

  // Second book with an accented title and a multi-spread chapter (including a long paragraph that crosses spread 1 -> spread 2).
  const words = ['amber', 'basalt', 'cedar', 'drifting', 'estuary', 'fathom', 'granite', 'harbour', 'inlet', 'jetty', 'kelp', 'lantern', 'mooring', 'narrows', 'osprey', 'pier', 'quay', 'reef', 'shoal', 'tidal', 'undertow', 'vessel', 'wharf', 'zenith'];
  const longPara = (seed, repeats = 14) =>
    Array.from({ length: repeats }, (_, i) =>
      `${seed} clause #${i + 1} (${words[i % words.length]}-${words[(i * 7 + 3) % words.length]}) follows the winter tide along the harbour wall, where stone steps meet pale mist before dawn and the brass reflection holds over the channel.`
    ).join(' ');
  const longBook = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Mémoires d’outre-tombe: Winter Coast',
    author: 'Clara Fenwick',
    chapters: [
      {
        title: 'Chapter I. Across the Sound',
        body: [
          'The winter lighthouse stood above the northern breakwater before the first ferry crossed the channel.',
          longPara('Opening harbour passage', 26),
          longPara('Mid-spread crossing paragraph', 22),
          longPara('Third harbour paragraph', 14),
        ],
      },
      {
        title: 'Chapter II. Quiet Water',
        body: [
          longPara('Second chapter opening', 10),
          longPara('Second chapter follow-on', 8),
        ],
      },
    ],
  }));
  const longWorkId = longBook.work.id;
  const { texts: longTexts } = await (await fetch(srv.baseUrl + '/api/works/' + longWorkId + '/texts?include=blocks', { headers: srv.headers })).json();
  const longTextId = longTexts[0].id;
  const longBlocks = longTexts[0].blocks.filter((b) => b.text && b.text.length > 40);
  const longText2Id = longTexts[1].id;
  const longText2Blocks = longTexts[1].blocks.filter((b) => b.text && b.text.length > 40);

  const { texts } = await (await fetch(srv.baseUrl + "/api/works/" + workId + "/texts?include=blocks", { headers: srv.headers })).json();
  const textId = texts[0].id;
  const firstBlockId = texts[0].blocks.find(b => b.text?.includes("Every coast")).id;

  // Seed one note and story-so-far so the quiet knows: line appears with items.
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
    body: JSON.stringify({
      workId,
      textId,
      block: firstBlockId,
      target: firstBlockId,
      start: 0,
      end: 18,
      kind: 'note', quote: 'Every coast begins',
      note: 'EXPLAIN_UI_NOTE_99 Check the winter harbour imagery.',
    }),
  });
  await saveBookStory(srv.archiveDir, workId, {
    horizon: { textId, chapterIdx: 0, blockId: firstBlockId, blockIdx: 0 },
    summary: 'The story opens by the winter harbour.',
    agent: 'claude',
    threadId: 's-seed',
  });

  browser = await launchBrowser();

  await runner.check('Scrolled wide margin: selection bar Explain, More, follow-up, knows line, Escape -> quiet sign -> reopen, and E whole page', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
            { id: 'claude', name: 'Claude Code', installed: true },
            { id: 'codex', name: 'Codex', installed: false },
            { id: 'antigravity', name: 'Antigravity', installed: false },
          ]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });

    // 1. Select words and click Explain in the selection bar (no typing!).
    const selRect = await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 0, 32);
    must(selRect, 'Selected words in opening paragraph');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    const beforeBrief = seenCalls.length;
    await page.click('.selbar button:text-is("Explain")');

    // Wide scrolled margin uses .ex-card in the left margin, never covering the book column.
    await page.waitForSelector('.ex-card .ex-turn p', { timeout: 8000 });
    must(seenCalls.length === beforeBrief + 1, 'One agent call fired immediately with no typing');
    must(seenCalls[beforeBrief].useMcp === false, 'MCP tools stay off for Explain');
    const briefText = (await page.locator('.ex-card .ex-turn').first().textContent()).trim();
    must(briefText.includes('harbour quay at dusk'), `Brief explanation streamed: ${briefText}`);
    must(!briefText.includes('alexandria-story'), 'Hidden story block not shown in prose');

    // Verify card sits in left margin without overlapping book column.
    const boxes = await page.evaluate((blkId) => {
      const card = document.querySelector('.ex-card')?.getBoundingClientRect();
      const blk = document.querySelector(`[data-block="${blkId}"]`)?.getBoundingClientRect();
      return { card, blk };
    }, firstBlockId);
    must(boxes.card && boxes.blk && boxes.card.right <= boxes.blk.left + 4, `Margin card must not cover book text (card.right=${boxes.card?.right}, blk.left=${boxes.blk?.left})`);

    const saved = page.waitForResponse(r => r.url().endsWith('/api/notes/file') && r.request().method() === 'POST');
    await page.click('.ex-card .ex-keep');
    const { note } = await (await saved).json();
    const read = await fetch(srv.baseUrl + '/api/notes/file?path=' + encodeURIComponent(note.path), { headers: srv.headers });
    const { note: kept } = await read.json();
    must(kept.content.includes(briefText) && kept.content.includes('Claude') && kept.content.includes(selRect.quote), 'Note keeps passage, answer and signature');
    must(!kept.content.includes('alexandria-story'), 'No story metadata in Notes');

    // 2. Quiet knows: line appears and expands on click.
    await page.waitForSelector('.ex-card .ex-knows-toggle', { timeout: 5000 });
    const knowsLabel = (await page.locator('.ex-card .ex-knows-toggle').textContent()).trim();
    must(!/^knows:/i.test(knowsLabel) && /this (chapter|page)/i.test(knowsLabel), `Quiet knows line shown: ${knowsLabel}`);
    await page.click('.ex-card .ex-knows-toggle');
    await page.waitForSelector('.ex-card .ex-knows-list .ex-knows-item', { timeout: 4000 });
    const omit = page.locator('.ex-card .ex-knows-out').first();
    await omit.click();
    await page.waitForSelector('.ex-card .ex-knows-out[aria-pressed="true"]');
    await omit.click();
    await page.waitForSelector('.ex-card .ex-knows-out[aria-pressed="true"]', { state: 'detached' });
    await page.click('.ex-card .ex-knows-toggle');

    // 3. Inline More streams deeper explanation in the same view.
    const beforeMore = seenCalls.length;
    await page.click('.ex-card .ex-more');
    await waitForCondition(async () => (await page.locator('.ex-card .ex-turn[data-depth="more"] p').count()) > 0, 'Expected Reader state', 8000);
    must(seenCalls.length === beforeMore + 1, 'More fired second turn');
    const moreText = (await page.locator('.ex-card .ex-turn[data-depth="more"]').textContent()).trim();
    must(moreText.includes('Deeper look:'), `Deeper explanation appeared: ${moreText}`);

    // 4. Inline follow-up input sends follow-up on Enter.
    const beforeFollow = seenCalls.length;
    await page.fill('.ex-card .ex-follow', 'What does the lantern mark?');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => (await page.locator('.ex-card .ex-turn[data-depth="followup"] p').count()) > 0, 'Expected Reader state', 8000);
    must(seenCalls.length === beforeFollow + 1, 'Follow-up fired third turn');
    const followText = (await page.locator('.ex-card .ex-turn[data-depth="followup"]').textContent()).trim();
    must(followText.includes('third quay'), `Follow-up answer appeared: ${followText}`);

    // 5. Escape puts Explain away and leaves a quiet sign (.ex-sign) that reopens it.
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.ex-card').count()) === 0, 'Expected Reader state', 4000);
    await page.waitForSelector('.ex-sign .ex-sign-btn', { timeout: 5000 });

    await page.click('.ex-sign .ex-sign-btn');
    await page.waitForSelector('.ex-card .ex-turn[data-depth="followup"] p', { timeout: 6000 });
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.ex-card').count()) === 0, 'Expected Reader state', 4000);

    // 5b. Asking Explain again on the very same words (same block, same start and end) opens the existing explanation with NO second agent call.
    const anySurf = ':is(.ex-card, .at-leaf.ex-leaf:not([hidden]))';
    const beforeReuse = seenCalls.length;
    await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 0, 32);
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.ex-card .ex-turn[data-depth="followup"] p', { timeout: 6000 });
    must(seenCalls.length === beforeReuse, `Explain on the very same words must not call agent again (was ${beforeReuse}, now ${seenCalls.length})`);
    // Since More was already used on this explanation, Ask again offers a second look in one press.
    await page.waitForSelector('.ex-card .ex-again', { timeout: 4000 });
    await page.click('.ex-card .ex-again');
    await waitForCondition(async () => seenCalls.length === beforeReuse + 1, 'Ask again starts a fresh explanation', 6000);
    await page.waitForSelector(`${anySurf} .ex-turn p`, { timeout: 8000 });
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(anySurf).count()) === 0, 'Expected Reader state', 4000);

    // 5c. On a brief explanation without More yet, asking Explain again on the same words reopens it with 0 calls and keeps only More (no extra button).
    const beforeSpan2 = seenCalls.length;
    await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 6, 18);
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector(`${anySurf} .ex-more`, { timeout: 8000 });
    must(seenCalls.length === beforeSpan2 + 1, 'Fresh span fired 1 agent call');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(anySurf).count()) === 0, 'Expected Reader state', 4000);
    await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 6, 18);
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector(`${anySurf} .ex-more`, { timeout: 6000 });
    must(seenCalls.length === beforeSpan2 + 1, 'Re-explaining brief span must not call agent again');
    must((await page.locator(`${anySurf} .ex-more`).textContent()).trim() === 'More', 'Brief explanation keeps More as the one second-look button');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(anySurf).count()) === 0, 'Expected Reader state', 4000);

    // 6. Pressing E with nothing selected explains the whole page in view, with a visible space before "· This page".
    // Three signs already stand in the opening margin from steps 1, 5b, and 5c, so the crowded-margin rule may open E in the shared leaf.
    const wholeSurf = ':is(.ex-card, .at-leaf.ex-leaf:not([hidden]))';
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.evaluate(() => document.querySelector('.book .column')?.focus());
    const beforeWhole = seenCalls.length;
    await page.keyboard.press('e');
    await page.waitForSelector(`${wholeSurf} .ex-scope`, { timeout: 8000 });
    await waitForCondition(async () => (await page.locator(`${wholeSurf} .ex-turn p`).count()) > 0, 'Expected Reader state', 8000);
    must(seenCalls.length === beforeWhole + 1, 'E with no selection triggered whole-page Explain');
    must(seenCalls[beforeWhole].prompt.includes('Page currently in view (explain this):'), 'Whole-page Explain prompt sent');
    const scopeGap = await page.evaluate(() => {
      const name = document.querySelector(':is(.ex-card, .at-leaf.ex-leaf:not([hidden])) .ex-sig .mk-name')?.getBoundingClientRect();
      const scope = document.querySelector(':is(.ex-card, .at-leaf.ex-leaf:not([hidden])) .ex-sig .ex-scope')?.getBoundingClientRect();
      return name && scope ? Math.round((scope.left - name.right) * 10) / 10 : -1;
    });
    must(scopeGap >= 2, `Whole-page signature must keep a visible space before "· This page" (gap=${scopeGap}px)`);
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(wholeSurf).count()) === 0, 'Expected Reader state', 4000);
    // Pressing E again on the very same page reopens the existing whole-page explanation without a second call.
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.evaluate(() => document.querySelector('.book .column')?.focus());
    await page.keyboard.press('e');
    await page.waitForSelector(`${wholeSurf} .ex-scope`, { timeout: 6000 });
    must(seenCalls.length === beforeWhole + 1, 'Whole-page Explain on the same page must not call agent again');
    await page.keyboard.press('Escape');
    await ctx.close();
  });

  for (const width of [1920, 1280]) await runner.check('Proof facing pages at ' + width + ': shared leaf keeps passage visible, agent name uncut, above foot, and A opens Ask while streaming', async () => {
    const ctx = await browser.newContext({ viewport: { width, height: width === 1920 ? 1080 : 800 } });
    const surface = '.at-leaf.ex-leaf';
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}?at=${firstBlockId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned .blk', { timeout: 10000 });

    const selRect = await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 0, 34);
    must(selRect, 'Selected passage in facing pages');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');

    await page.waitForSelector(surface + ':not([hidden]) .ex-turn p', { timeout: 8000 });
    const geom = await page.evaluate(({ orig, surface }) => {
      const el = document.querySelector(surface);
      const leaf = el?.getBoundingClientRect();
      const col = document.querySelector('.book .column')?.getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const nameEl = el?.querySelector('.ex-sig .mk-name');
      const nameCut = nameEl ? nameEl.scrollWidth > nameEl.clientWidth + 1 : true;
      return { leaf, col, orig, foot, innerHeight: window.innerHeight, nameText: nameEl?.textContent?.trim() || '', nameCut };
    }, { orig: selRect, surface });
    must(geom.leaf, 'Explanation appeared in shared leaf when outer margin is narrower than the card needs');
    must(!geom.nameCut && /Claude/.test(geom.nameText), `Agent name must never be cut (${JSON.stringify(geom)})`);
    must(geom.leaf.bottom <= geom.innerHeight - 4 && (!geom.foot || geom.leaf.bottom <= geom.foot.top + 2), 'Explanation stays above the foot of the window');
    const overlapsY = geom.leaf.top < geom.orig.bottom - 2 && geom.leaf.bottom > geom.orig.top + 2;
    const overlapsX = geom.leaf.left < geom.orig.right - 2 && geom.leaf.right > geom.orig.left + 2;
    must(!(overlapsX && overlapsY), `Explain leaf must never cover the chosen words (leaf=${JSON.stringify(geom.leaf)}, words=${JSON.stringify(geom.orig)})`);

    if (width === 1920) {
      const gloss = page.locator(surface);
      await gloss.locator('.ex-more').click();
      await gloss.locator('[data-depth="more"] p').waitFor();
      await gloss.locator('.ex-keep').waitFor();
      const bottom = await gloss.evaluate(el => el.getBoundingClientRect().bottom);
      must(bottom < await page.locator('.read-foot').evaluate(el => el.getBoundingClientRect().top), 'Long answer stays above the foot');
      const body = gloss.locator('.lf-body');
      await body.hover();
      await page.mouse.wheel(0, 240);
      await page.waitForFunction(() => document.querySelector('.ex-leaf .lf-body')?.scrollTop > 0);
      await body.evaluate(el => { el.scrollTop = 0; });
    }

    // Close with × button -> leaves quiet sign
    await page.click(surface + ' :is(.lf-close, .ex-close)');
    await waitForCondition(async () => (await page.locator(surface + ':not([hidden])').count()) === 0, 'Expected Reader state', 4000);
    const sign = page.locator('.ex-sign .ex-sign-btn:visible').last();
    await sign.waitFor({ timeout: 5000 });

    // Reopen from quiet sign and close by clicking outside the leaf
    await sign.click();
    await page.waitForSelector(surface + ':not([hidden]) .ex-turn p', { timeout: 6000 });
    const outsidePt = await page.evaluate((sel) => {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      if (r && r.left > window.innerWidth * 0.45) return { x: Math.round(window.innerWidth * 0.25), y: 540 };
      return { x: Math.round(window.innerWidth * 0.75), y: 540 };
    }, surface);
    await page.mouse.click(outsidePt.x, outsidePt.y);
    await waitForCondition(async () => (await page.locator(surface + ':not([hidden])').count()) === 0, 'Expected Reader state', 4000);

    if (width === 1920) {
      const delayed = await selectWordsInBlock(page, '[data-block="' + firstBlockId + '"]', 15, 29);
      holdAnswer = Promise.withResolvers();
      try {
        await page.click('.selbar button:text-is("Explain")');
        await page.waitForSelector(surface + ' .ans-pulse');
        // Pressing A while Explain is streaming closes Explain visibly and opens Ask
        await page.keyboard.press('a');
        await page.waitForSelector('.at-leaf.dl-leaf:not([hidden]) textarea', { timeout: 5000 });
        must(!await page.locator(surface + ':visible').count(), 'Explain stepped aside when A opened Ask');
        await page.keyboard.press('Escape');
        await waitForCondition(async () => (await page.locator('.at-leaf.dl-leaf:not([hidden])').count()) === 0, 'Ask closed', 4000);
        holdAnswer.resolve();
        const answered = await page.waitForFunction(quote =>
          window.ALEXANDRIA.summons.find(s => s.anchor?.quote === quote && s.response?.length)?.id, delayed.quote);
        const returned = page.locator(`[data-explain="${await answered.jsonValue()}"] .ex-sign-btn`);
        await returned.waitFor({ timeout: 5000 });
        await returned.click();
        await page.waitForSelector(surface + ' .ex-turn p');
        must((await page.locator(surface + ' .ex-turn p').first().textContent()).includes('harbour quay'), 'The finished answer returned with the passage');
        await page.keyboard.press('Escape');
        await waitForCondition(async () => (await page.locator(surface + ':not([hidden])').count()) === 0, 'Explain closed', 4000);
      } finally { holdAnswer.resolve(); holdAnswer = null; }

      // Turning the page while Explain streams also keeps the unfinished answer behind
      const delayed2 = await selectWordsInBlock(page, '[data-block="' + firstBlockId + '"]', 0, 22);
      holdAnswer = Promise.withResolvers();
      try {
        await page.click('.selbar button:text-is("Explain")');
        await page.waitForSelector(surface + ' .ans-pulse');
        const next = texts.find(t => t.id !== textId).id;
        await page.keyboard.press('ArrowRight');
        await page.waitForSelector('.book[data-text="' + next + '"] .blk');
        must(!await page.locator(surface + ':visible').count(), 'An unfinished answer stays behind');
        holdAnswer.resolve();
      } finally { holdAnswer.resolve(); holdAnswer = null; }
    }
    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  // ---- Regression checks for all 6 review findings ----

  await runner.check('1 & 5 & 6 (facing pages 1920): E on mid-paragraph spread, one sign per explanation on its own side across refresh/turn/reload (no stray 0), and bare margin press does not turn page', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#reader/${longTextId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });

    // (5a) Open Explain on a LEFT-page passage; while open, trigger an archive refresh and ensure no duplicate sign appears.
    const leftPick = await page.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = (col.left + col.right) / 2;
      for (const el of document.querySelectorAll('.book .blk')) {
        if (!el._text || el._text.length < 40) continue;
        for (let off = 10; off + 24 <= el._text.length; off += 40) {
          const r = rangeOf(el, off, off + 24);
          const rects = [...(r?.getClientRects() || [])].filter((x) => x.width > 0 && x.height > 0);
          if (rects.length && rects[0].left >= col.left - 2 && rects[0].right <= mid + 2 && rects[0].top >= col.top - 2 && rects[0].bottom <= col.bottom + 2) {
            const s = getSelection(); s.removeAllRanges(); s.addRange(r);
            return { block: el.dataset.block, quote: el._text.slice(off, off + 24).trim() };
          }
        }
      }
      return null;
    });
    must(leftPick, 'Selected a passage on the left page of spread 1');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.at-leaf.ex-leaf .ex-keep', { timeout: 8000 });

    // Trigger archive refresh (follow) while .ex-leaf is open by creating a small highlight via API.
    const leftId = await page.evaluate((q) => window.ALEXANDRIA.summons.find((s) => s.anchor?.quote === q)?.id, leftPick.quote);
    must(leftId, 'Left explanation saved in archive');
    await fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      body: JSON.stringify({ workId: longWorkId, textId: longTextId, block: longBlocks[0].id, target: longBlocks[0].id, start: 30, end: 42, kind: 'highlight', quote: longBlocks[0].text.slice(30, 42) }),
    });
    await page.waitForTimeout(250);
    const signsWhileOpen = await page.locator(`.ex-sign[data-explain="${leftId}"]`).count();
    must(signsWhileOpen === 0, `No duplicate .ex-sign while .ex-leaf is open (found ${signsWhileOpen})`);

    // (6b) Click the empty outer right margin (.turner.next) while .ex-leaf is open on the left page: closes leaf, does NOT turn page.
    const pageBefore = (await page.locator('.read-n').textContent()).trim();
    const rightMarginPoint = await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      return { x: Math.min(window.innerWidth - 20, Math.round(col.right + (window.innerWidth - col.right) * 0.5)), y: Math.round(col.top + col.height * 0.5) };
    });
    await page.mouse.click(rightMarginPoint.x, rightMarginPoint.y);
    await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf:not([hidden])').count()) === 0, 'Leaf closed on outer right margin click', 4000);
    await page.waitForTimeout(200);
    const pageAfter = (await page.locator('.read-n').textContent()).trim();
    must(pageAfter === pageBefore, `Press beside .ex-leaf must not turn page (before="${pageBefore}", after="${pageAfter}")`);
    must((await page.locator(`.margin.left .ex-sign[data-explain="${leftId}"]`).count()) === 1, 'Left explanation left one sign in left margin');

    // (5b) Select a passage on the RIGHT page of spread 1 -> explain -> close -> one sign in .margin.right.
    const rightPick = await page.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = (col.left + col.right) / 2;
      for (const el of document.querySelectorAll('.book .blk')) {
        if (!el._text || el._text.length < 40) continue;
        for (let off = 0; off + 36 <= el._text.length; off += 70) {
          const r = rangeOf(el, off, off + 36);
          const rects = [...(r?.getClientRects() || [])].filter((x) => x.width > 0 && x.height > 0);
          if (rects.length && rects[0].left >= mid + 10 && rects[0].right <= col.right + 2 && rects[0].top >= col.top && rects[0].bottom <= col.bottom) {
            const s = getSelection(); s.removeAllRanges(); s.addRange(r);
            return { block: el.dataset.block, quote: el._text.slice(off, off + 36).trim() };
          }
        }
      }
      return null;
    });
    must(rightPick, 'Selected a passage on the right page of spread 1');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.at-leaf.ex-leaf .ex-keep', { timeout: 8000 });
    const rightId = await page.evaluate((q) => window.ALEXANDRIA.summons.find((s) => s.anchor?.quote === q)?.id, rightPick.quote);
    must(rightId, 'Right explanation saved in archive');
    await page.click('.at-leaf.ex-leaf .lf-close');
    await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf:not([hidden])').count()) === 0, 'Right leaf closed', 4000);
    await page.waitForSelector(`.margin.right .ex-sign[data-explain="${rightId}"]`, { timeout: 5000 });
    must((await page.locator(`.ex-sign[data-explain="${rightId}"]`).count()) === 1, 'Exactly one sign for right-page explanation after close');

    // Trigger follow() again via API and check there is still one sign on each side.
    await fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      body: JSON.stringify({ workId: longWorkId, textId: longTextId, block: longBlocks[0].id, target: longBlocks[0].id, start: 45, end: 56, kind: 'highlight', quote: longBlocks[0].text.slice(45, 56) }),
    });
    await page.waitForTimeout(300);
    must((await page.locator(`.ex-sign[data-explain="${rightId}"]`).count()) === 1, 'Still one sign for right-page explanation after refresh');
    must((await page.locator(`.margin.right .ex-sign[data-explain="${rightId}"]`).count()) === 1, 'Right-page sign stays in right margin after refresh');

    // Turn forward until a spread starts mid-paragraph (works identically across Windows & Linux font metrics).
    let turnsForward = 0, midPara = null;
    for (let step = 0; step < 3; step++) {
      const beforeSheet = await page.evaluate(() => window.AX?.state?.page?.flow?.sheetIndex ?? -1);
      await page.keyboard.press('ArrowRight');
      turnsForward += 1;
      await page.waitForFunction((was) => {
        const f = window.AX?.state?.page?.flow;
        return f && !f.leafBusy && f.sheetIndex !== was;
      }, beforeSheet, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(80);
      midPara = await page.evaluate(() => {
        const book = document.querySelector('.book:not(.leaf-stage)');
        const col = book.querySelector('.column').getBoundingClientRect();
        for (const el of book.querySelectorAll('.blk')) {
          const rects = [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
          const visible = rects.some((r) => r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 4 && r.top < col.bottom - 4);
          if (visible) return { block: el.dataset.block, startsBeforeSpread: rects[0].left < col.left - 2 };
        }
        return null;
      });
      if (midPara?.startsBeforeSpread) break;
    }
    must(midPara && midPara.startsBeforeSpread, `Found a spread starting mid-paragraph (${JSON.stringify(midPara)})`);
    await page.evaluate(() => { getSelection().removeAllRanges(); document.querySelector('.book.reading-now .column')?.focus({ preventScroll: true }); });
    await page.keyboard.press('e');
    await page.waitForSelector('.at-leaf.ex-leaf:not([hidden]) .ex-turn p', { timeout: 8000 });
    const spread2Box = await page.evaluate(() => {
      const card = document.querySelector('.at-leaf.ex-leaf')?.getBoundingClientRect();
      const head = document.getElementById('head')?.getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      return { card, head, foot, innerHeight: window.innerHeight };
    });
    must(spread2Box.card && spread2Box.card.width > 200 && spread2Box.card.height > 60, `E on mid-paragraph spread shows visible leaf (${JSON.stringify(spread2Box.card)})`);
    must(spread2Box.card.bottom <= (spread2Box.foot?.top ?? spread2Box.innerHeight) + 2, 'Mid-paragraph spread leaf stays above the foot');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf:not([hidden])').count()) === 0, 'Closed spread 2 leaf', 4000);

    // Return to spread 1 and check right-page sign after turn and after full reload (without ?fresh so facing-pages mode persists).
    for (let step = 0; step < turnsForward; step++) {
      const beforeSheet = await page.evaluate(() => window.AX?.state?.page?.flow?.sheetIndex ?? -1);
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction((was) => {
        const f = window.AX?.state?.page?.flow;
        return f && !f.leafBusy && f.sheetIndex !== was;
      }, beforeSheet, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(80);
    }
    await waitForCondition(async () => (await page.locator(`.margin.right .ex-sign[data-explain="${rightId}"]:visible`).count()) === 1, 'Right sign returned in right margin after turn', 5000);
    await page.waitForTimeout(350);
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night#reader/${longTextId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });
    await waitForCondition(async () => (await page.locator(`.margin.right .ex-sign[data-explain="${rightId}"]:visible`).count()) === 1, 'Right sign stays in right margin after reload', 8000);
    must((await page.locator(`.ex-sign[data-explain="${rightId}"]`).count()) === 1, 'Exactly one right-page sign after reload');
    must((await page.locator(`.margin.left .ex-sign[data-explain="${leftId}"]:visible`).count()) === 1, 'Left-page sign stays in left margin after reload');
    const gutterZeros = await page.evaluate(() => [...document.querySelectorAll('.tethers text')].map((t) => t.textContent.trim()).filter((t) => t === '0'));
    must(gutterZeros.length === 0, `No stray "0" in gutter after reload (found ${JSON.stringify(gutterZeros)})`);

    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('2 (narrow facing pages 1280): quiet signs stand in outer margin strip like note diamonds and never cover title, drop cap, or prose', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#reader/${longTextId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.full-book.narrow .blk', { timeout: 10000 });

    // Also create one explanation anchored on the LEFT page of this 1280 spread so both outer edges are checked.
    const narrowLeft = await page.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = (col.left + col.right) / 2;
      for (const el of document.querySelectorAll('.book .blk')) {
        if (!el._text || el._text.length < 40) continue;
        for (let off = 10; off + 24 <= el._text.length; off += 40) {
          const r = rangeOf(el, off, off + 24);
          const rects = [...(r?.getClientRects() || [])].filter((x) => x.width > 0 && x.height > 0);
          if (rects.length && rects[0].left >= col.left - 2 && rects[0].right <= mid + 2 && rects[0].top >= col.top - 2 && rects[0].bottom <= col.bottom + 2) {
            const s = getSelection(); s.removeAllRanges(); s.addRange(r);
            return true;
          }
        }
      }
      return false;
    });
    must(narrowLeft, 'Selected left-page passage at 1280');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.at-leaf.ex-leaf .ex-keep', { timeout: 8000 });
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf:not([hidden])').count()) === 0, 'Closed narrow leaf', 4000);
    await page.waitForSelector('.ex-sign:visible', { timeout: 6000 });

    const layout = await page.evaluate(() => {
      const book = document.querySelector('.book:not(.leaf-stage)');
      const col = book.querySelector('.column').getBoundingClientRect();
      const visibleRects = (sel) => [...book.querySelectorAll(sel)]
        .flatMap((el) => [...el.getClientRects()])
        .filter((r) => r.width > 0 && r.height > 0 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1);
      const textBoxes = [...visibleRects('.text-title'), ...visibleRects('p.drop'), ...visibleRects('.blk')];
      const signs = [...book.querySelectorAll('.ex-sign:not([hidden])')].map((el) => ({
        side: el.parentElement?.classList.contains('right') ? 'right' : 'left',
        id: el.dataset.explain,
        rect: el.getBoundingClientRect(),
      }));
      return { col, textBoxes, signs };
    });
    must(layout.signs.some((s) => s.side === 'left') && layout.signs.some((s) => s.side === 'right'), `Expected both left and right signs on narrow spread (${JSON.stringify(layout.signs)})`);
    for (const s of layout.signs) {
      must(s.rect.width <= 30 && s.rect.height <= 30, `Narrow sign should be compact diamond (${JSON.stringify(s.rect)})`);
      if (s.side === 'left') must(s.rect.right <= layout.col.left + 1, `Left sign must stay left of text column (sign.right=${s.rect.right}, col.left=${layout.col.left})`);
      else must(s.rect.left >= layout.col.right - 1, `Right sign must stay right of text column (sign.left=${s.rect.left}, col.right=${layout.col.right})`);
      for (const box of layout.textBoxes) {
        const hitX = s.rect.left < box.right && s.rect.right > box.left;
        const hitY = s.rect.top < box.bottom && s.rect.bottom > box.top;
        must(!(hitX && hitY), `Narrow sign must never overlap title, drop cap, or prose (sign=${JSON.stringify(s.rect)}, box=${JSON.stringify(box)})`);
      }
    }
    // Clicking the compact diamond reopens the explanation leaf.
    await page.locator('.book .ex-sign:not([hidden]) .ex-sign-btn').first().click();
    await page.waitForSelector('.at-leaf.ex-leaf:not([hidden]) .ex-turn p', { timeout: 6000 });
    await page.keyboard.press('Escape');
    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('3 & 4 & 6 (scrolled Mordant day 1280): card top never behind #head when scrolled mid-paragraph, Keep as note succeeds repeatedly with no 409, and clicking empty margin opens no Ask composer', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    const noteStatuses = [];
    page.on('response', (res) => {
      if (res.url().endsWith('/api/notes/file') && res.request().method() === 'POST') noteStatuses.push(res.status());
    });

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day#reader/${longText2Id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });
    if (await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.scrolled .blk', { timeout: 10000 });

    // (4) Scroll partway down the long opening paragraph so its top is above the top bar (headSpace().top) while its bottom stays well inside view.
    const scrolled = await page.evaluate(async (blkId) => {
      const { headSpace } = await import('/ui/js/head-space.js');
      const run = document.querySelector('.page-run');
      const blk = document.querySelector(`[data-block="${blkId}"]`);
      const topEdge = headSpace().top;
      run.scrollTop += Math.max(0, Math.round(blk.getBoundingClientRect().top - topEdge + 90));
      const r = blk.getBoundingClientRect();
      return { blkTop: r.top, blkBottom: r.bottom, topEdge };
    }, longText2Blocks[0].id);
    must(scrolled.blkTop < scrolled.topEdge && scrolled.blkBottom > scrolled.topEdge + 60, `Scrolled partway down opening paragraph (${JSON.stringify(scrolled)})`);

    await page.evaluate(() => { getSelection().removeAllRanges(); document.querySelector('.book.reading-now .column')?.focus({ preventScroll: true }); });
    await page.keyboard.press('e');
    await page.waitForSelector('.ex-card .ex-turn p', { timeout: 8000 });

    const cardGeom = await page.evaluate(async () => {
      const { headSpace } = await import('/ui/js/head-space.js');
      const card = document.querySelector('.ex-card').getBoundingClientRect();
      const closeBtn = document.querySelector('.ex-card .ex-close').getBoundingClientRect();
      const topEdge = headSpace().top;
      const foot = document.querySelector('.read-foot').getBoundingClientRect();
      return { card, closeBtn, topEdge, foot };
    });
    must(cardGeom.card.top >= cardGeom.topEdge - 1, `Card top must never clip behind top edge (card.top=${cardGeom.card.top}, topEdge=${cardGeom.topEdge})`);
    must(cardGeom.closeBtn.top >= cardGeom.topEdge - 1, `Card close button must be fully below top edge (close.top=${cardGeom.closeBtn.top}, topEdge=${cardGeom.topEdge})`);
    must(cardGeom.card.bottom <= cardGeom.foot.top + 2, `Card bottom stays above .read-foot (card.bottom=${cardGeom.card.bottom}, foot.top=${cardGeom.foot.top})`);

    // (3) Keep as note twice on the same book (first after brief, second after More) + a third time on a fresh selection: all 201, zero 409s!
    const keptPaths = [];
    const keepOnce = async () => {
      const resp = page.waitForResponse((r) => r.url().endsWith('/api/notes/file') && r.request().method() === 'POST');
      await page.click('.ex-card .ex-keep');
      const r = await resp;
      must(r.status() === 201, `Keep as note returned ${r.status()} instead of 201`);
      const body = await r.json();
      keptPaths.push(body.note.path);
    };
    await keepOnce();
    await page.click('.ex-card .ex-more');
    await waitForCondition(async () => (await page.locator('.ex-card .ex-turn[data-depth="more"] p').count()) > 0, 'More turn finished', 8000);
    await keepOnce();

    // (6a) Click empty left margin outside .ex-card (and clear of any .ex-sign) -> closes .ex-card and opens NO Ask composer.
    const emptyLeftPoint = await page.evaluate(async () => {
      const { headSpace } = await import('/ui/js/head-space.js');
      const margin = document.querySelector('.book .margin.left').getBoundingClientRect();
      const topEdge = headSpace().top;
      const foot = document.querySelector('.read-foot').getBoundingClientRect();
      const x = Math.round(margin.left + margin.width * 0.5);
      for (let y = Math.round(topEdge + 20); y < Math.round(foot.top - 20); y += 16) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !hit.closest('.ex-card, .ex-sign, #head, #rail-edge, .read-foot')) return { x, y };
      }
      return { x: Math.round(margin.left + 8), y: Math.round(foot.top - 24) };
    });
    await page.mouse.click(emptyLeftPoint.x, emptyLeftPoint.y);
    await waitForCondition(async () => (await page.locator('.ex-card').count()) === 0, 'Card closed on empty margin click', 4000);
    await page.waitForTimeout(200);
    must((await page.locator('.summon.composer, .ask-composer, textarea[placeholder]').count()) === 0, 'Clicking empty left margin beside .ex-card must not open an Ask composer');

    // Second explanation in the same accented-title book -> Keep as note succeeds with a third distinct note path.
    const sel2 = await selectWordsInBlock(page, `[data-block="${longText2Blocks[1].id}"]`, 0, 30);
    must(sel2, 'Selected second passage');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.ex-card .ex-turn p', { timeout: 8000 });
    await keepOnce();
    must(new Set(keptPaths).size === 3, `Three Keep as note clicks must create 3 distinct notes (${JSON.stringify(keptPaths)})`);
    must(!noteStatuses.includes(409), `No 409 responses from /api/notes/file (${JSON.stringify(noteStatuses)})`);

    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Evening trial mends (Proof night 1920 facing pages): E always explains, Shift+E opens Evidence, quiet sign survives Notes->Back/chapter reload/reload/turn with non-zero size, and narrow margin hides knows until name or More', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });

    // (1) With words chosen on opening drop-cap paragraph, button titles use canonical space-separated keys (E / Shift E, and foot Full uses Shift F), E explains (not Evidence), Shift+E opens Evidence.
    const picked = await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 0, 30);
    must(picked, 'Selected words starting at offset 0 of opening paragraph');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    const explainTitle = await page.locator('.selbar button:text-is("Explain")').getAttribute('title');
    must(explainTitle === 'Explain (E)', `Explain button title is Explain (E), got ${explainTitle}`);
    await page.click('.selbar .sel-more');
    const evTitle = await page.locator('.selbar button:text-is("Evidence")').getAttribute('title');
    const expectedEvKey = await page.evaluate(async () => (await import('/ui/js/commands.js')).keyLabel('Shift E'));
    must(evTitle === `Evidence (${expectedEvKey})`, `Evidence button title is Evidence (${expectedEvKey}), got ${evTitle}`);
    const fullTitle = await page.locator('.read-foot button:text-is("Full")').getAttribute('title');
    if (fullTitle) must(!/\b(?:Ctrl|Shift|Alt|Cmd)\+/.test(fullTitle), `Reader Full button title must use space-separated keys, got ${fullTitle}`);

    // Press Shift+E -> opens Evidence picker (not Explain).
    await page.keyboard.press('Shift+E');
    await page.waitForSelector('.ev-pick', { timeout: 5000 });
    must((await page.locator('.ex-card').count()) === 0, 'Shift+E opened Evidence, not Explain');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ev-pick', { state: 'detached', timeout: 5000 });

    // Select words again and press plain E -> opens Explain in the shared leaf (margin at 1920 facing pages is narrower than the card needs).
    const picked2 = await selectWordsInBlock(page, `[data-block="${firstBlockId}"]`, 0, 30);
    must(picked2, 'Re-selected opening words');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
    const callsBeforeE = seenCalls.length;
    await page.keyboard.press('e');
    await page.waitForSelector('.at-leaf.ex-leaf .ex-keep', { timeout: 8000 });
    must((await page.locator('.ev-pick').count()) === 0, 'Plain E with chosen words opened Explain, not Evidence');
    must(seenCalls.length === callsBeforeE + 1 && !seenCalls[callsBeforeE].prompt.includes('Page currently in view'), 'Plain E with chosen words explained the selection');

    // (3) Shared leaf at 1920 facing pages: stands in outer margin off prose, agent name never cut, stays above foot; narrow margin folds knows until More.
    const leafState = await page.evaluate(() => {
      const leaf = document.querySelector('.at-leaf.ex-leaf');
      const sig = leaf?.querySelector('.ex-sig .mk-name');
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const lr = leaf?.getBoundingClientRect();
      return {
        side: leaf?.dataset?.side || '',
        narrow: Boolean(leaf?.classList.contains('is-narrow')),
        leafW: lr?.width || 0,
        leafBottom: lr?.bottom || 0,
        footTop: foot?.top || window.innerHeight,
        sigText: sig?.textContent.trim() || '',
        sigCut: sig ? sig.scrollWidth > sig.clientWidth + 1 : true,
        knowsCount: leaf?.querySelectorAll('.ex-knows-toggle').length || 0,
      };
    });
    must(leafState.leafW >= 190 && (leafState.side === 'margin' || leafState.leafW >= 320), `Shared leaf should be readable in margin or full width, got ${JSON.stringify(leafState)}`);
    must(!leafState.sigCut && /Claude/.test(leafState.sigText), `Agent name must never be cut (${JSON.stringify(leafState)})`);
    must(leafState.leafBottom <= leafState.footTop + 2, `Explain leaf must never extend below the foot (${JSON.stringify(leafState)})`);
    if (!leafState.narrow) must(leafState.knowsCount >= 1, `knows: toggle visible in wide leaf (${JSON.stringify(leafState)})`);

    // Pressing More expands deeper explanation cleanly inside the leaf.
    await page.click('.at-leaf.ex-leaf .ex-more');
    await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf .ex-turn[data-depth="more"] p').count()) > 0, 'More turn rendered in leaf', 8000);
    await page.waitForSelector('.at-leaf.ex-leaf .ex-knows-toggle', { timeout: 4000 });

    const signId = await page.evaluate((q) => window.ALEXANDRIA.summons.findLast((s) => s.anchor?.quote === q)?.id, picked2.quote);
    must(signId, 'Saved Explain thread id found');

    const assertSignVisible = async (when) => {
      await waitForCondition(async () => {
        const b = await page.evaluate((id) => {
          const el = document.querySelector(`.margin.left .ex-sign[data-explain="${id}"]`);
          if (!el || el.hidden) return null;
          const r = el.getBoundingClientRect();
          return { w: r.width, h: r.height, x: r.left, y: r.top };
        }, signId);
        return b && b.w > 80 && b.h > 30;
      }, `Quiet sign visible with non-zero size ${when}`, 8000);
    };

    // (2) Close with Esc -> visible sign -> go to Notes -> press Back -> STILL visible (never 0x0)!
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf:not([hidden])').count()) === 0, 'Closed leaf with Esc', 4000);
    await assertSignVisible('right after Esc');

    await nav.place(page, '#human-memory');
    await page.waitForFunction(() => location.hash.startsWith('#human-memory'), { timeout: 6000 });
    await nav.clickHead(page, '#back');
    await page.waitForSelector('.book.turned.spread .blk', { timeout: 10000 });
    await assertSignVisible('after going to Notes and pressing Back');

    // Switch to another chapter and back (chapter loaded again) -> STILL visible!
    const otherTextId = texts.find((t) => t.id !== textId).id;
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, otherTextId);
    await page.waitForSelector(`.book[data-text="${otherTextId}"] .blk`, { timeout: 10000 });
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, textId);
    await page.waitForSelector(`.book[data-text="${textId}"].turned.spread .blk`, { timeout: 10000 });
    await assertSignVisible('after chapter loaded again');

    // Full page reload -> STILL visible!
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`.book[data-text="${textId}"].turned.spread .blk`, { timeout: 10000 });
    await assertSignVisible('after full reload');

    // Turn away and back -> STILL visible!
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector(`.book[data-text="${otherTextId}"] .blk`, { timeout: 8000 });
    await page.keyboard.press('ArrowLeft');
    await page.waitForSelector(`.book[data-text="${textId}"].turned.spread .blk`, { timeout: 8000 });
    await assertSignVisible('after turning away and back');

    // Check Settings -> Keys lists E = Explain and Shift E = Evidence.
    await page.evaluate(() => { location.hash = '#settings/keys'; });
    await page.waitForFunction(() => document.body.innerText.includes('Explain') && document.body.innerText.includes('Evidence'), { timeout: 6000 });

    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Review follow-ups: J-chosen sentence stays highlighted while explained, and scrolled ch-1 end sign opens in ch-1 below #head with no duplicate', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      }),
    );
    await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
    await page.route('**/api/conversations/**', (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day#reader/${longTextId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 10000 });

    // (a) Press J to choose a sentence, then E -> explain-passage highlight must be populated while Explain is open.
    await page.keyboard.press('j');
    await page.waitForSelector('.passage-line', { timeout: 5000 });
    await page.keyboard.press('e');
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 8000 });
    const hlInfo = await page.evaluate(() => {
      const h = CSS.highlights.get('explain-passage');
      const r = h ? [...h][0] : null;
      return { size: h?.size || 0, text: r ? r.toString().trim() : '' };
    });
    must(hlInfo.size > 0 && hlInfo.text.length > 4, `Sentence chosen with J must remain highlighted while explained (${JSON.stringify(hlInfo)})`);
    const jSignId = await page.evaluate(({ textId, quote }) => {
      const norm = (s) => String(s || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
      const want = norm(quote);
      return window.ALEXANDRIA.summons.findLast((s) => s.kind === 'explain' && s.anchor?.textId === textId && (!want || norm(s.anchor?.quote) === want))?.id;
    }, { textId: longTextId, quote: hlInfo.text });
    must(jSignId, 'J explanation saved');

    // (a2) Unsent follow-up draft persists per explanation across press beside, Esc, ×, page turn, Library+Back, and reload;
    // belongs only to this explanation; clears when emptied or sent.
    const draftMsg = 'Why does the northern breakwater matter?';
    await page.fill(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', draftMsg);
    // 1. Press beside
    await page.mouse.click(960, 400);
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed on outside press', 4000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === draftMsg, 'Draft survived press beside');
    // 2. Esc
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed on Esc', 4000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === draftMsg, 'Draft survived Esc');
    // 3. × button
    await page.click(':is(.ex-card, .at-leaf.ex-leaf) :is(.ex-close, .lf-close)');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed on ×', 4000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === draftMsg, 'Draft survived ×');
    // 4. Library and Back (float the left bar by hover rather than clicking #rail-edge, so Reader stays unpinned)
    if (await nav.isLeft(page)) {
      await page.mouse.move(4, 300);
      await waitForCondition(async () => page.evaluate(() => {
        const h = document.getElementById('head');
        return document.documentElement.dataset.railPeek === 'true' && h && !h.inert && Math.abs(h.getBoundingClientRect().left) < 1;
      }), 'Left bar floated from edge', 4000);
      await page.locator('#places a[href="#library"]').first().click();
    } else {
      await nav.place(page, '#library');
    }
    await page.waitForFunction(() => location.hash.startsWith('#library'), { timeout: 6000 });
    await nav.clickHead(page, '#back');
    await page.waitForSelector(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`, { timeout: 8000 });
    // The bar waits under the pointer after Back: the pointer goes to the page, and the bar goes away
    await page.mouse.move(700, 420);
    await waitForCondition(async () => page.evaluate(() => !document.documentElement.dataset.railPeek && document.getElementById('head').getBoundingClientRect().right <= 0), 'The bar went away once the pointer was on the page', 6000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === draftMsg, 'Draft survived Library and Back');
    // 5. Full reload
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day#reader/${longTextId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`, { timeout: 10000 });
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === draftMsg, 'Draft survived full reload');
    // 6. Switch to Pages and turn page while open, turn back -> draft survives page turn!
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed before Pages', 4000);
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned .blk', { timeout: 8000 });
    await waitForCondition(async () => page.evaluate((id) => {
      const r = document.querySelector(`.ex-sign[data-explain="${id}"] .ex-sign-btn`)?.getBoundingClientRect();
      return Boolean(r && r.width > 10 && r.height > 10 && r.left >= 0 && r.right <= window.innerWidth);
    }, jSignId), 'Explain sign settled in Pages mode', 6000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    const pageBeforeTurn = await page.locator('.read-place').textContent();
    await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0
      && (await page.locator('.leaf-stage.active').count()) === 0
      && (await page.locator('.read-place').textContent()) !== pageBeforeTurn, 'Turned forward and closed Explain', 6000);
    await page.keyboard.press('ArrowLeft');
    await waitForCondition(async () => (await page.locator('.leaf-stage.active').count()) === 0
      && await page.evaluate((id) => {
        const el = document.querySelector(`.ex-sign[data-explain="${id}"] .ex-sign-btn`);
        const r = el?.getBoundingClientRect();
        return Boolean(el && !el.closest('[hidden]') && r && r.width > 4 && r.height > 4 && r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight);
      }, jSignId), 'Turned back and sign settled', 6000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === draftMsg, 'Draft survived page turn');
    // Emptying clears draft; sending clears draft
    await page.fill(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', '');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed after emptying', 4000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === '', 'Emptying cleared draft');
    await page.fill(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', 'Sent follow-up question');
    await page.press(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', 'Enter');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf) .ex-turn[data-depth="followup"] p').count()) > 0, 'Follow-up sent', 8000);
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed after send', 4000);
    await page.click(`.ex-sign[data-explain="${jSignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 6000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === '', 'Sending cleared draft');
    // Leave a fresh draft on jSignId to verify it does NOT bleed into a different explanation below!
    await page.fill(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', 'Only for first explanation');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed', 4000);
    if (await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.scrolled .blk', { timeout: 8000 });

    // (b) Explain last paragraph of Chapter 1, verify its draft input is empty (isolated from jSignId), close to sign,
    // scroll so Chapter 2 is active while Chapter 1's sign is near top bar, click sign.
    const lastCh1Block = longBlocks.at(-1).id;
    await page.locator(`[data-block="${lastCh1Block}"]`).scrollIntoViewIfNeeded();
    await selectWordsInBlock(page, `[data-block="${lastCh1Block}"]`, 0, 32);
    await page.keyboard.press('e');
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow', { timeout: 8000 });
    must(await page.inputValue(':is(.ex-card, .at-leaf.ex-leaf) .ex-follow') === '', 'Another explanation must not see the first explanation draft');
    const ch1SignId = await page.evaluate((b) => window.ALEXANDRIA.summons.findLast((s) => s.anchor?.block === b)?.id, lastCh1Block);
    must(ch1SignId, 'Saved ch1 end explanation');
    await page.keyboard.press('Escape');
    await page.waitForSelector(`.book[data-text="${longTextId}"] .ex-sign[data-explain="${ch1SignId}"]`, { timeout: 5000 });

    // Scroll down until Chapter 2 loads and is in view while ch1's sign sits right under the top edge.
    await page.evaluate(async (id) => {
      const { headSpace } = await import('/ui/js/head-space.js');
      const sc = document.querySelector('.reading-host > .page-run, .scroller');
      const sign = document.querySelector(`.ex-sign[data-explain="${id}"]`);
      if (sc && sign) {
        const sr = sign.getBoundingClientRect();
        const topEdge = headSpace().top;
        sc.scrollTop += Math.max(0, sr.top - (topEdge + 4));
      }
    }, ch1SignId);
    await page.waitForTimeout(350);
    await page.click(`.ex-sign[data-explain="${ch1SignId}"] .ex-sign-btn`);
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-turn p', { timeout: 6000 });
    const reopenState = await page.evaluate(async (text1) => {
      const { headSpace } = await import('/ui/js/head-space.js');
      const card = document.querySelector('.ex-card, .at-leaf.ex-leaf');
      const topEdge = headSpace().top;
      const cr = card?.getBoundingClientRect();
      const inBook = card?.closest('.book')?.dataset.text || 'leaf';
      return { top: cr?.top ?? -1, topEdge, inBook, text1 };
    }, longTextId);
    must(reopenState.top >= reopenState.topEdge - 2, `Reopened card must not hide behind top edge (${JSON.stringify(reopenState)})`);
    must(reopenState.inBook === longTextId || reopenState.inBook === 'leaf', `Reopened card must stay in ch1 or leaf, not ch2 (${JSON.stringify(reopenState)})`);
    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator(':is(.ex-card, .at-leaf.ex-leaf):not([hidden])').count()) === 0, 'Closed reopened card', 4000);
    const totalCopies = await page.locator(`.ex-sign[data-explain="${ch1SignId}"]`).count();
    must(totalCopies === 1, `Closing reopened ch1 end card must leave exactly 1 sign, got ${totalCopies}`);

    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('Crowded margin (5 and 12 signs): Explain takes the leaf in view in scrolled and facing modes at 1920 and 1280', async () => {
    const targetBlock = longText2Blocks[0];
    const seedExplain = async (i) => {
      const start = Math.min(i * 12, Math.max(0, targetBlock.text.length - 16));
      const quote = targetBlock.text.slice(start, start + 14).trim() || 'harbour';
      const res = await fetch(`http://127.0.0.1:${agentPort}/api/summon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
        body: JSON.stringify({
          agent: 'claude',
          place: 'reader',
          anchor: { workId: longWorkId, textId: longText2Id, block: targetBlock.id, start, quote, chosen: true },
          explain: { depth: 'brief', wholePage: false },
        }),
      });
      await res.text();
    };

    const verifyAt = async ({ signCount, mode, width, height }) => {
      const ctx = await browser.newContext({ viewport: { width, height } });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(6000);
      page.on('pageerror', (e) => errors.push(String(e)));

      await page.route('**/api/agents', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
        }),
      );
      await page.route('**/api/summon', (route) => route.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
      await page.route('**/api/conversations/**', (route) => {
        const u = new URL(route.request().url());
        return route.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
      });

      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night#reader/${longText2Id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book .blk', { timeout: 10000 });
      const wantTurned = mode === 'facing';
      if (wantTurned !== (await page.locator('.book.turned').count()) > 0) {
        await page.keyboard.press('p');
      }
      await page.waitForSelector(wantTurned ? '.book.turned .blk' : '.book.scrolled .blk', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      const ch2Sel = `.book[data-text="${longText2Id}"]`;
      await waitForCondition(async () => (await page.locator(`${ch2Sel} .ex-sign`).count()) >= signCount, `At least ${signCount} signs in ${mode} ${width}x${height}`, 8000);

      const selRect = await selectWordsInBlock(page, `[data-block="${targetBlock.id}"]`, 20, 26);
      must(selRect, `Selected words in ${mode} ${width}x${height} (${signCount} signs)`);
      await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")', { timeout: 5000 });
      await page.click('.selbar button:text-is("Explain")');

      // Must take the shared leaf and stay completely inside the window.
      await page.waitForSelector('.at-leaf.ex-leaf:not([hidden]) .ex-turn p', { timeout: 8000 });
      const geom = await page.evaluate(async ({ orig, blkId }) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const el = document.querySelector('.at-leaf.ex-leaf');
        const r = el?.getBoundingClientRect();
        const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
        const blk = document.querySelector(`[data-block="${blkId}"]`);
        const live = blk && blk._text ? rangeOf(blk, 20, Math.min(blk._text.length, 46))?.getBoundingClientRect() : null;
        return {
          inDom: Boolean(el),
          cardCount: document.querySelectorAll('.ex-card').length,
          r: r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null,
          footTop: foot && foot.height > 0 ? foot.top : window.innerHeight,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          orig: live && (live.width || live.height) ? { left: live.left, right: live.right, top: live.top, bottom: live.bottom } : orig,
        };
      }, { orig: selRect, blkId: targetBlock.id });
      const label = `${signCount} signs, ${mode}, ${width}x${height}`;
      must(geom.inDom && geom.r, `Expected .at-leaf.ex-leaf (${label}): ${JSON.stringify(geom)}`);
      must(geom.cardCount === 0, `Crowded margin must use leaf, not .ex-card (${label})`);
      must(geom.r.top >= 0 && geom.r.bottom <= geom.innerHeight + 1 && geom.r.bottom <= geom.footTop + 2, `Leaf vertically inside window (${label}): ${JSON.stringify(geom)}`);
      must(geom.r.left >= 0 && geom.r.right <= geom.innerWidth + 1 && geom.r.height >= 80, `Leaf horizontally inside window and tall enough (${label}): ${JSON.stringify(geom)}`);
      const overlapsY = geom.r.top < geom.orig.bottom - 2 && geom.r.bottom > geom.orig.top + 2;
      const overlapsX = geom.r.left < geom.orig.right - 2 && geom.r.right > geom.orig.left + 2;
      must(!(overlapsX && overlapsY), `Leaf must not cover the chosen words (${label}): ${JSON.stringify(geom)}`);

      await page.keyboard.press('Escape');
      await waitForCondition(async () => (await page.locator('.at-leaf.ex-leaf:not([hidden])').count()) === 0, `Closed leaf (${label})`, 4000);

      // Reopening an existing sign from the crowded margin also opens the leaf in view.
      await page.locator(`${ch2Sel} .ex-sign .ex-sign-btn:visible`).first().click();
      await page.waitForSelector('.at-leaf.ex-leaf:not([hidden]) .ex-turn p', { timeout: 6000 });
      const reopened = await page.evaluate(() => {
        const r = document.querySelector('.at-leaf.ex-leaf')?.getBoundingClientRect();
        return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height, iw: window.innerWidth, ih: window.innerHeight } : null;
      });
      must(reopened && reopened.top >= 0 && reopened.bottom <= reopened.ih + 1 && reopened.left >= 0 && reopened.right <= reopened.iw + 1 && reopened.h >= 80,
        `Reopened sign must be inside window (${label}): ${JSON.stringify(reopened)}`);
      await page.keyboard.press('Escape');
      await ctx.close();
    };

    for (let i = 0; i < 5; i++) await seedExplain(i);
    for (const [width, height] of [[1920, 1080], [1280, 800]]) {
      for (const mode of ['scrolled', 'facing']) {
        await verifyAt({ signCount: 5, mode, width, height });
      }
    }

    for (let i = 5; i < 12; i++) await seedExplain(i);
    for (const [width, height] of [[1920, 1080], [1280, 800]]) {
      for (const mode of ['scrolled', 'facing']) {
        await verifyAt({ signCount: 12, mode, width, height });
      }
    }

    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  if (agents) {
    agents.closeAllConnections?.();
    agents.close();
  }
}

process.exit(runner.finish() ? 1 : 0);
