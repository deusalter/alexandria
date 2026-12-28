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
import { importEpubApi, createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';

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
      'The lantern at the quay echoes the earlier harbour scene. '.repeat(14);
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
    must(knowsLabel.startsWith('knows: '), `Quiet knows line shown: ${knowsLabel}`);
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

    // 6. Pressing E with nothing selected explains the whole page in view.
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.evaluate(() => document.querySelector('.book .column')?.focus());
    const beforeWhole = seenCalls.length;
    await page.keyboard.press('e');
    await page.waitForSelector('.ex-card .ex-scope', { timeout: 8000 });
    await waitForCondition(async () => (await page.locator('.ex-card .ex-turn p').count()) > 0, 'Expected Reader state', 8000);
    must(seenCalls.length === beforeWhole + 1, 'E with no selection triggered whole-page Explain');
    must(seenCalls[beforeWhole].prompt.includes('Page currently in view (explain this):'), 'Whole-page Explain prompt sent');
    await page.keyboard.press('Escape');
    await ctx.close();
  });

  for (const width of [1920, 1280]) await runner.check('Proof facing pages at ' + width + ': outer margin or shared leaf keeps the passage visible', async () => {
    const ctx = await browser.newContext({ viewport: { width, height: width === 1920 ? 1080 : 800 } });
    const surface = width === 1920 ? '.margin.left .ex-card' : '.at-leaf.ex-leaf';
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
    const geom = await page.evaluate(({orig, surface}) => {
      const leaf = document.querySelector(surface)?.getBoundingClientRect();
      const col = document.querySelector('.book .column')?.getBoundingClientRect();
      return { leaf, col, orig };
    }, { orig: selRect, surface });
    must(geom.leaf, 'Explanation appeared');
    if (width === 1920) must(geom.leaf.right <= geom.col.left && geom.leaf.left >= 0, 'Answer fits wholly in the outer margin');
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
      await gloss.hover();
      await page.mouse.wheel(0, 240);
      await page.waitForFunction(() => document.querySelector('.ex-card')?.scrollTop > 0);
      await gloss.evaluate(el => { el.scrollTop = 0; });
    }

    // Close with × button -> leaves quiet sign
    await page.click(surface + ' :is(.lf-close, .ex-close)');
    await waitForCondition(async () => (await page.locator(surface + ':not([hidden])').count()) === 0, 'Expected Reader state', 4000);
    const sign = page.locator('.ex-sign .ex-sign-btn:visible').last();
    await sign.waitFor({ timeout: 5000 });

    // Reopen from quiet sign and close by clicking outside
    await sign.click();
    await page.waitForSelector(surface + ':not([hidden]) .ex-turn p', { timeout: 6000 });
    await page.mouse.click(width * .68, 540);
    await waitForCondition(async () => (await page.locator(surface + ':not([hidden])').count()) === 0, 'Expected Reader state', 4000);

    if (width === 1920) {
      const delayed = await selectWordsInBlock(page, '[data-block="' + firstBlockId + '"]', 15, 29);
      holdAnswer = Promise.withResolvers();
      try {
        await page.click('.selbar button:text-is("Explain")');
        await page.waitForSelector('.ex-card .ans-pulse');
        const next = texts.find(t => t.id !== textId).id;
        await page.keyboard.press('ArrowRight');
        await page.waitForSelector('.book[data-text="' + next + '"] .blk');
        must(!await page.locator('.ex-card:visible').count(), 'An unfinished answer stays behind');
        holdAnswer.resolve();
        const answered = await page.waitForFunction(quote =>
          window.ALEXANDRIA.summons.find(s => s.anchor?.quote === quote && s.response?.length)?.id, delayed.quote);
        await page.keyboard.press('ArrowLeft');
        const returned = page.locator(`[data-explain="${await answered.jsonValue()}"] .ex-sign-btn`);
        await returned.click();
        await page.waitForSelector('.ex-card .ex-turn p');
        must((await page.locator('.ex-card .ex-turn p').first().textContent()).includes('harbour quay'), 'The finished answer returned with the passage');
      } finally { holdAnswer.resolve(); holdAnswer = null; }
    }
    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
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
