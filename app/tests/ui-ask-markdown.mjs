#!/usr/bin/env node
// Regression suite for shared safe Markdown rendering across Ask, Explain, and Quick Ask:
// - Lists (ul/ol), blockquotes, pipe tables (horizontally scrollable without widening the leaf),
//   headings, inline code, fenced code, bold/italic all render identically across all three surfaces.
// - Zero raw HTML is ever parsed or executed from an answer (XSS payloads stay literal text).
// Uses mocked / stand-in agents only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-md-'));
let srv = null;
let browser = null;

const RICH_ANSWER = [
  '### Harbour Signals',
  '',
  'The bell carries **two meanings** in *this passage* with `slack water` noted:',
  '',
  '- Marks the turn of the tide',
  '- Warns vessels near the breakwater',
  '',
  '1. First stroke at low ebb',
  '2. Second stroke before the flood',
  '',
  '> The lanterns along the western quay still burned pale.',
  '',
  '| Signal | Meaning | Chapter |',
  '| --- | :---: | ---: |',
  '| Double bell | Slack water before ebb | 1 |',
  '| Quay lantern | Breakwater clearance | 2 |',
  '',
  '```',
  'bell(2) -> clear_bar()',
  '```',
  '',
  'Literal HTML must stay text: <img src=x onerror="window.__xss=1"><script>window.__xss=2</script><a href="javascript:window.__xss=3">bad</a>',
].join('\n');

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const body = Array.from({ length: 14 }, (_, i) =>
    `Paragraph ${i + 1}: The harbour bell sounded twice before the morning tide turned across the stone breakwater, and the lanterns along the western quay still burned pale against the grey salt mist.`,
  );
  const { work } = await importEpubApi(
    base,
    createSampleEpub({ title: 'The Northern Watch', author: 'H. Vance', chapters: [{ title: 'Chapter One', body }] }),
    'northern-watch.epub',
    srv.token,
  );
  const meta = await (await fetch(`${base}/api/works/${work.id}`, { headers })).json();
  const textId = meta.texts?.[0]?.id || work.id;

  const mockAgents = [{ id: 'claude', installed: true, signedIn: true, version: '2.1.4' }];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  let seq = 0;
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));
  await page.route('**/api/summon', (r) => {
    const b = r.request().postDataJSON();
    seq += 1;
    const isExplain = Boolean(b.explain);
    const threadId = b.threadId || (isExplain ? `ex-md-${seq}` : `ask-md-${seq}`);
    const turn = { id: `t-${seq}`, by: 'claude', text: RICH_ANSWER, status: 'done', model: 'claude-sonnet-4-6' };
    const thread = {
      id: threadId,
      kind: isExplain ? 'explain' : 'ask',
      agent: 'claude',
      turns: [{ id: `q-${seq}`, by: 'you', text: b.prompt || 'Explain', status: 'done' }, turn],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId, turnId: turn.id, agent: 'claude' })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: RICH_ANSWER })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`,
    ].join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  const selectSentence = async (blockIndex = 1) => {
    await page.evaluate((idx) => {
      const blk = document.querySelectorAll('.book [data-block]')[idx];
      const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walker.nextNode()) {
        const cur = walker.currentNode;
        if (!cur.parentElement?.closest('.pn') && cur.nodeValue.trim().length > 30) { node = cur; break; }
      }
      const range = document.createRange();
      range.setStart(node, 14);
      range.setEnd(node, Math.min(node.length, 62));
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }, blockIndex);
  };

  const inspectMarkdown = (selector) => page.evaluate((sel) => {
    const rootEl = document.querySelector(sel);
    if (!rootEl) return null;
    const leaf = rootEl.closest('.at-leaf');
    const wrap = rootEl.querySelector('.ans-table-wrap');
    return {
      heading: rootEl.querySelector('.ans-h')?.textContent.trim() || '',
      strong: rootEl.querySelector('strong')?.textContent.trim() || '',
      em: rootEl.querySelector('em')?.textContent.trim() || '',
      inlineCode: rootEl.querySelector('code.ans-inline-code')?.textContent.trim() || '',
      ulItems: [...rootEl.querySelectorAll('ul.ans-list > li')].map((li) => li.textContent.trim()),
      olItems: [...rootEl.querySelectorAll('ol.ans-list > li')].map((li) => li.textContent.trim()),
      quote: rootEl.querySelector('blockquote.ans-quote')?.textContent.trim() || '',
      tableHeads: [...rootEl.querySelectorAll('.ans-table thead th')].map((th) => th.textContent.trim()),
      tableRows: rootEl.querySelectorAll('.ans-table tbody tr').length,
      preCode: rootEl.querySelector('pre.ans-pre code')?.textContent.trim() || '',
      rawHtmlNodes: rootEl.querySelectorAll('img, script, a, iframe, svg').length,
      hasLiteralImgTag: rootEl.textContent.includes('<img src=x onerror="window.__xss=1">'),
      xssRan: Boolean(window.__xss),
      wrapOverflowX: wrap ? getComputedStyle(wrap).overflowX : null,
      leafOverflow: leaf ? leaf.scrollWidth > leaf.clientWidth + 2 : false,
      docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  }, selector);

  const verifyRich = (info, label) => {
    assert.ok(info, `${label}: answer container present`);
    assert.equal(info.heading, 'Harbour Signals', `${label}: heading rendered`);
    assert.equal(info.strong, 'two meanings', `${label}: bold rendered`);
    assert.equal(info.em, 'this passage', `${label}: italic rendered`);
    assert.equal(info.inlineCode, 'slack water', `${label}: inline code rendered`);
    assert.deepEqual(info.ulItems, ['Marks the turn of the tide', 'Warns vessels near the breakwater'], `${label}: unordered list rendered`);
    assert.deepEqual(info.olItems, ['First stroke at low ebb', 'Second stroke before the flood'], `${label}: ordered list rendered`);
    assert.equal(info.quote, 'The lanterns along the western quay still burned pale.', `${label}: blockquote rendered`);
    assert.deepEqual(info.tableHeads, ['Signal', 'Meaning', 'Chapter'], `${label}: pipe table headers rendered`);
    assert.equal(info.tableRows, 2, `${label}: pipe table body rows rendered`);
    assert.equal(info.preCode, 'bell(2) -> clear_bar()', `${label}: fenced code block rendered`);
    assert.equal(info.rawHtmlNodes, 0, `${label}: zero raw HTML tags parsed into DOM`);
    assert.equal(info.hasLiteralImgTag, true, `${label}: raw HTML kept as literal escaped text`);
    assert.equal(info.xssRan, false, `${label}: XSS payload never executed`);
    assert.equal(info.wrapOverflowX, 'auto', `${label}: table wrapper scrolls horizontally`);
    assert.equal(info.leafOverflow, false, `${label}: narrow leaf never widens beyond bounds`);
    assert.equal(info.docOverflow, false, `${label}: document has no horizontal scroll`);
  };

  await runner.check('1920x1080 Proof night facing (narrow 218px leaf): Ask, Explain, and Quick Ask all render lists, quotes, tables, code, and escape HTML identically', async () => {
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    }

    // 1. Ask leaf
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', 'What do the signals mean?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .ans-body .ans-table');
    verifyRich(await inspectMarkdown('.dl-leaf .ans-body'), 'Ask (Proof facing narrow leaf)');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // 2. Explain leaf
    await selectSentence(2);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn .ans-table');
    verifyRich(await inspectMarkdown('.ex-leaf .ex-turn'), 'Explain (Proof facing narrow leaf)');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });

    // 3. Quick Ask leaf
    await selectSentence(3);
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'Signals table?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-ans .ans-table');
    verifyRich(await inspectMarkdown('.qk-leaf .qk-ans'), 'Quick Ask (Proof facing narrow leaf)');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
  });

  await runner.check('1920x1080 Mordant day scrolled (wide margin): Ask and Explain margin cards render Markdown and escape raw HTML cleanly', async () => {
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (await page.locator('.reading-host.turning').count()) {
      await page.click('.read-foot button:text-is("Scroll")');
      await page.waitForSelector('.reading-host:not(.turning) .book [data-block]');
    }

    // Ask in wide margin
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.margin.left .dlg .dl-line:focus');
    await page.fill('.margin.left .dlg .dl-line', 'List the signals');
    await page.press('.margin.left .dlg .dl-line', 'Enter');
    await page.waitForSelector('.margin.left .dlg .ans-body .ans-table');
    verifyRich(await inspectMarkdown('.margin.left .dlg .ans-body'), 'Ask (Mordant scrolled margin)');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.margin.left .dlg', { state: 'detached' });

    // Explain in wide margin
    await selectSentence(2);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-card .ex-turn .ans-table');
    verifyRich(await inspectMarkdown('.ex-card .ex-turn'), 'Explain (Mordant scrolled margin)');
  });

  assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
