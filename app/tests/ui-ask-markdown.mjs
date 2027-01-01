#!/usr/bin/env node
// Regression suite for shared safe Markdown rendering across Ask, Explain, and Quick Ask:
// - Lists (ul/ol), blockquotes, pipe tables (horizontally scrollable without widening the leaf),
//   headings, inline code, fenced code, bold/italic all render identically across all three surfaces.
// - Zero raw HTML is ever parsed or executed from an answer (XSS payloads stay literal text).
// Uses mocked / stand-in agents only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, dressAll, importEpubApi, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-md-'));
let srv = null;
let browser = null;
let sseSrv = null;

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
  let customAnswer = null;
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));
  await page.route('**/api/summon', async (r) => {
    const b = r.request().postDataJSON();
    seq += 1;
    const isExplain = Boolean(b.explain);
    const threadId = b.threadId || (isExplain ? `ex-md-${seq}` : `ask-md-${seq}`);
    const ans = customAnswer ?? RICH_ANSWER;
    const turn = { id: `t-${seq}`, by: 'claude', text: ans, status: 'done', model: 'claude-sonnet-4-6' };
    const thread = {
      id: threadId,
      kind: isExplain ? 'explain' : 'ask',
      agent: 'claude',
      turns: [{ id: `q-${seq}`, by: 'you', text: b.prompt || 'Explain', status: 'done' }, turn],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId, turnId: turn.id, agent: 'claude' })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: ans })}\n\n`,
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
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-card', { state: 'detached' });
  });

  await runner.check('Narrow margin tables keep words whole and scroll sideways; long identifiers never widen Explain or Quick Ask', async () => {
    customAnswer = [
      '| Character | Writes to | Where from | Destination | Vessel | Date |',
      '|---|---|---|---|---|---|',
      '| Robert Walton | Margaret Saville | Petersburgh | Archangel | Polar Brig | Dec 11 |',
      '| Victor Frankenstein | Elizabeth Lavenza | Ingolstadt | Geneva | Packet Boat | Mar 28 |',
      '',
      'Long identifier: supercalifragilisticexpialidocious_harbour_breakwater_lantern_identifier_0123456789',
    ].join('\n');
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    }

    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', 'Letters table?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .ans-body .ans-table');

    const tbl = await page.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const wrap = leaf.querySelector('.ans-table-wrap');
      const table = wrap.querySelector('.ans-table');
      const brokenWords = [];
      const checkWords = ['Character', 'Frankenstein', 'Ingolstadt', 'Petersburgh'];
      const range = document.createRange();
      const walk = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const n = walk.currentNode;
        for (const w of checkWords) {
          const at = n.nodeValue.indexOf(w);
          if (at < 0) continue;
          range.setStart(n, at);
          range.setEnd(n, at + w.length);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
          if (rects.length > 1) brokenWords.push({ word: w, rects: rects.length });
        }
      }
      return {
        wrapClientW: Math.round(wrap.clientWidth),
        wrapScrollW: Math.round(wrap.scrollWidth),
        tableW: Math.round(table.getBoundingClientRect().width),
        brokenWords,
        leafOverflow: leaf.scrollWidth > leaf.clientWidth + 2,
        rightEdgeInitially: wrap.hasAttribute('data-scroll-right'),
        leftEdgeInitially: wrap.hasAttribute('data-scroll-left'),
        maskInitially: getComputedStyle(wrap).maskImage || getComputedStyle(wrap).webkitMaskImage || '',
      };
    });
    assert.ok(tbl.wrapScrollW > tbl.wrapClientW + 20, `Narrow-margin table must scroll sideways instead of squishing: ${JSON.stringify(tbl)}`);
    assert.deepEqual(tbl.brokenWords, [], `Words inside table must stay whole without mid-word breaks: ${JSON.stringify(tbl)}`);
    assert.equal(tbl.leafOverflow, false, `Narrow Ask leaf must not overflow horizontally: ${JSON.stringify(tbl)}`);
    assert.equal(tbl.rightEdgeInitially, true, `Wide table shows right soft edge cue when more lies to the right: ${JSON.stringify(tbl)}`);
    assert.equal(tbl.leftEdgeInitially, false, `Wide table does not show left edge cue at scrollLeft=0: ${JSON.stringify(tbl)}`);
    assert.ok(tbl.maskInitially.includes('linear-gradient'), `Wide table uses mask-image soft edge cue: ${JSON.stringify(tbl)}`);
    const atEnd = await page.evaluate(() => {
      const wrap = document.querySelector('.dl-leaf .ans-table-wrap');
      wrap.scrollLeft = wrap.scrollWidth;
      wrap.dispatchEvent(new Event('scroll'));
      return { left: wrap.hasAttribute('data-scroll-left'), right: wrap.hasAttribute('data-scroll-right') };
    });
    assert.equal(atEnd.left, true, `Scrolled table shows left soft edge cue: ${JSON.stringify(atEnd)}`);
    assert.equal(atEnd.right, false, `Fully scrolled table clears right edge cue: ${JSON.stringify(atEnd)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // Explain & Quick Ask wrap long unbroken identifiers without scrolling the whole card sideways.
    await selectSentence(2);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn .ans-table');
    const exOver = await page.evaluate(() => {
      const body = document.querySelector('.ex-leaf > .lf-body');
      return { scrollW: body.scrollWidth, clientW: body.clientWidth };
    });
    assert.ok(exOver.scrollW <= exOver.clientW + 2, `Explain narrow leaf body must not scroll sideways: ${JSON.stringify(exOver)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });

    await selectSentence(3);
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'Check width?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-ans .ans-table');
    const qkOver = await page.evaluate(() => {
      const body = document.querySelector('.qk-leaf > .lf-body');
      return { scrollW: body.scrollWidth, clientW: body.clientWidth };
    });
    assert.ok(qkOver.scrollW <= qkOver.clientW + 2, `Quick Ask narrow leaf body must not scroll sideways: ${JSON.stringify(qkOver)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    customAnswer = null;
  });

  await runner.check('Year paragraphs stay paragraphs, only 1. interrupts prose, indented sub-lists and fenced code render cleanly, and pathological inputs stay linear', async () => {
    const res = await page.evaluate(async () => {
      const { renderAnswer, renderAnswerInto } = await import('/ui/js/mind/answer-md.js');
      const mount = (md) => {
        const div = document.createElement('div');
        renderAnswerInto(div, md);
        return div;
      };

      // 1. Year starting a paragraph and non-1. under prose
      const yr1 = mount('1816. That was the year without a summer.');
      const yr2 = mount('Before the storm.\n1984. It was cold.');
      const ol1 = mount('Before the list.\n1. First item\n2. Second item');
      const ol3 = mount('3. Third point\n4. Fourth point');

      // 2. 4-space indented sub-items and 4-space indented fenced code under a list item
      const nested = mount([
        '- Parent item',
        '    - Child bullet A',
        '    - Child bullet B',
        '    ```js',
        '    const x = **not bold**;',
        '    ```',
        '- Next parent',
      ].join('\n'));

      // 3. Pathological shapes: 8,000-space heading, 5,000 nested ">", 150,000-item list
      const t0 = performance.now();
      const headNodes = renderAnswer('# ' + ' '.repeat(8000) + 'Heading\n\n# Heading' + ' '.repeat(8000));
      const tHead = performance.now() - t0;

      const t1 = performance.now();
      const quoteNodes = renderAnswer('> '.repeat(5000) + 'deep quote');
      const tQuote = performance.now() - t1;

      const bigLines = [];
      for (let i = 0; i < 150000; i++) bigLines.push('- item ' + i);
      const bigMd = bigLines.join('\n');
      const t2 = performance.now();
      const bigNodes = renderAnswer(bigMd);
      const tBig = performance.now() - t2;

      return {
        yr1Ol: yr1.querySelectorAll('ol').length,
        yr1Text: yr1.querySelector('p')?.textContent || '',
        yr2Ol: yr2.querySelectorAll('ol').length,
        yr2Paras: yr2.querySelectorAll('p').length,
        ol1Paras: ol1.querySelectorAll('p').length,
        ol1Items: [...ol1.querySelectorAll('ol > li')].map((li) => li.textContent.trim()),
        ol3Start: ol3.querySelector('ol')?.getAttribute('start'),
        ol3Items: [...ol3.querySelectorAll('ol > li')].map((li) => li.textContent.trim()),
        nestedChildren: [...nested.querySelectorAll('ul.ans-list > li > ul.ans-list > li')].map((li) => li.textContent.trim()),
        nestedPreCode: nested.querySelector('ul.ans-list > li > pre.ans-pre > code')?.textContent || '',
        nestedPreStrong: nested.querySelectorAll('pre.ans-pre strong').length,
        headCount: headNodes.length,
        tHead: Math.round(tHead),
        quoteCount: quoteNodes.length,
        tQuote: Math.round(tQuote),
        bigListItems: bigNodes[0]?.children?.length || 0,
        tBig: Math.round(tBig),
      };
    });

    assert.equal(res.yr1Ol, 0, `Year paragraph must not become an ordered list: ${JSON.stringify(res)}`);
    assert.equal(res.yr1Text, '1816. That was the year without a summer.');
    assert.equal(res.yr2Ol, 0, `Non-1. line under prose must not interrupt paragraph: ${JSON.stringify(res)}`);
    assert.equal(res.yr2Paras, 1);
    assert.equal(res.ol1Paras, 1);
    assert.deepEqual(res.ol1Items, ['First item', 'Second item'], '1. directly under prose starts an ordered list');
    assert.equal(res.ol3Start, '3');
    assert.deepEqual(res.ol3Items, ['Third point', 'Fourth point']);
    assert.deepEqual(res.nestedChildren, ['Child bullet A', 'Child bullet B'], `4-space indented sub-items must render as nested list: ${JSON.stringify(res)}`);
    assert.equal(res.nestedPreCode, 'const x = **not bold**;', `4-space indented fenced code must render verbatim without backticks: ${JSON.stringify(res)}`);
    assert.equal(res.nestedPreStrong, 0, 'Markdown bold inside indented fenced code must not parse');
    assert.ok(res.headCount === 2 && res.tHead < 500, `8000-space heading must finish linearly: ${JSON.stringify(res)}`);
    assert.ok(res.quoteCount === 1 && res.tQuote < 500, `5000 nested > must not overflow stack and finish fast: ${JSON.stringify(res)}`);
    assert.ok(res.bigListItems === 150000 && res.tBig < 8000, `150,000-item list must not overflow stack and stay linear: ${JSON.stringify(res)}`);
  });

  await runner.check('Table scrolled sideways stays at its scrollLeft while more of the answer arrives', async () => {
    let releaseSecond = null;
    const part1 = [
      '| Character | Writes to | Where from | Destination | Vessel | Date |',
      '|---|---|---|---|---|---|',
      '| Robert Walton | Margaret Saville | Petersburgh | Archangel | Polar Brig | Dec 11 |',
      '| Victor Frankenstein | Elizabeth Lavenza | Ingolstadt | Geneva | Packet Boat | Mar 28 |',
      '',
    ].join('\n');
    const part2 = '\nMore text arrives after the table while you inspect the right column.';

    const ssePort = await new Promise((resolve) => {
      sseSrv = createServer((req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
        });
        if (req.method === 'OPTIONS') return res.end();
        const turn = { id: 't-stream-1', by: 'claude', text: part1 + part2, status: 'done', model: 'claude-sonnet-4-6' };
        const thread = { id: 'ask-stream-1', kind: 'ask', agent: 'claude', turns: [{ id: 'q-stream-1', by: 'you', text: 'Stream table', status: 'done' }, turn] };
        res.write(`event: started\ndata: ${JSON.stringify({ threadId: thread.id, turnId: turn.id, agent: 'claude' })}\n\n`);
        res.write(`event: delta\ndata: ${JSON.stringify({ text: part1 })}\n\n`);
        releaseSecond = () => {
          res.write(`event: delta\ndata: ${JSON.stringify({ text: part2 })}\n\n`);
          res.write(`event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`);
          res.end();
        };
      }).listen(0, '127.0.0.1', () => resolve(sseSrv.address().port));
    });

    await page.unroute('**/api/summon');
    await page.route('**/api/summon', (r) => r.continue({ url: `http://127.0.0.1:${ssePort}/api/summon` }));

    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', 'Stream table');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .ans-table-wrap');

    const scrolledTo = await page.evaluate(() => {
      const wrap = document.querySelector('.dl-leaf .ans-table-wrap');
      wrap.scrollLeft = 90;
      return wrap.scrollLeft;
    });
    assert.ok(scrolledTo >= 40, `Expected table wrapper to scroll sideways, got ${scrolledTo}`);

    releaseSecond();
    await page.waitForFunction(() => (document.querySelector('.dl-leaf .ans-body')?.textContent || '').includes('inspect the right column'));
    const afterScroll = await page.evaluate(() => {
      const w = document.querySelector('.dl-leaf .ans-table-wrap');
      return w ? { scrollLeft: w.scrollLeft, scrollW: w.scrollWidth, clientW: w.clientWidth } : null;
    });
    assert.equal(afterScroll?.scrollLeft, scrolledTo, `Table scrollLeft must stay put as streaming continues (was ${scrolledTo}, now ${JSON.stringify(afterScroll)})`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
  });

  await runner.check('All 11 themes (day and night) keep >= 4.5:1 contrast for every Markdown element in Ask, Explain, and Quick Ask', async () => {
    await page.unroute('**/api/summon');
    await page.route('**/api/summon', (r) => {
      const b = r.request().postDataJSON();
      seq += 1;
      const isExplain = Boolean(b.explain);
      const threadId = b.threadId || (isExplain ? `ex-con-${seq}` : `ask-con-${seq}`);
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

    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (await page.locator('.reading-host.turning').count()) {
      await page.click('.read-foot button:text-is("Scroll")');
      await page.waitForSelector('.reading-host:not(.turning) .book [data-block]');
    }
    await dressAll(page);

    const THEMES = ['engine', 'fairsheet', 'glossa', 'habitus', 'legenda', 'lucubration', 'mordant', 'proof', 'selvedge', 'tacet', 'zwischenraum'];
    const checkSurfaceContrast = async (surfaceName, selector) => {
      const failures = await page.evaluate(({ themes, sel, surf }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const c2d = canvas.getContext('2d', { willReadFrequently: true });
        const toRgba = (cssColor) => {
          if (!cssColor || cssColor === 'transparent' || cssColor === 'rgba(0, 0, 0, 0)') return [0, 0, 0, 0];
          c2d.clearRect(0, 0, 1, 1);
          c2d.fillStyle = cssColor;
          c2d.fillRect(0, 0, 1, 1);
          const d = c2d.getImageData(0, 0, 1, 1).data;
          return [d[0], d[1], d[2], d[3] / 255];
        };
        const over = (fg, bg) => {
          const a = fg[3] + bg[3] * (1 - fg[3]);
          if (a <= 0) return [0, 0, 0, 0];
          return [
            (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
            (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
            (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
            a,
          ];
        };
        const lum = ([r, g, b]) => {
          const f = (v) => {
            const s = v / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ratio = (fg, bg) => {
          const l1 = lum(fg), l2 = lum(bg);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const effectiveBg = (node) => {
          const chain = [];
          for (let cur = node; cur && cur.nodeType === 1; cur = cur.parentElement) {
            chain.push(toRgba(getComputedStyle(cur).backgroundColor));
            const bef = getComputedStyle(cur, '::before');
            if (bef && bef.content && bef.content !== 'none' && bef.position === 'absolute' && parseFloat(bef.zIndex) < 0) {
              const bBg = toRgba(bef.backgroundColor);
              if (bBg[3] > 0) chain.push(bBg);
            }
          }
          let acc = [255, 255, 255, 1];
          for (let i = chain.length - 1; i >= 0; i--) {
            if (chain[i][3] > 0) acc = over(chain[i], acc);
          }
          return acc;
        };

        const pieces = [
          ['heading', '.ans-h'],
          ['paragraph', '> p:not(.ans-h)'],
          ['bold', 'strong'],
          ['italic', 'em'],
          ['inline-code', 'code.ans-inline-code'],
          ['ul-item', 'ul.ans-list > li'],
          ['ol-item', 'ol.ans-list > li'],
          ['quote', 'blockquote.ans-quote > p'],
          ['table-th', '.ans-table th'],
          ['table-td', '.ans-table td'],
          ['pre-code', 'pre.ans-pre code'],
        ];

        const prevTheme = document.documentElement.dataset.theme;
        const prevLight = document.documentElement.dataset.light;
        const bad = [];
        for (const theme of themes) {
          for (const light of ['day', 'night']) {
            document.documentElement.dataset.theme = theme;
            document.documentElement.dataset.light = light;
            const rootEl = document.querySelector(sel);
            if (!rootEl) { bad.push(`${surf} ${theme}/${light}: missing ${sel}`); continue; }
            for (const [name, q] of pieces) {
              const target = q.startsWith('>') ? rootEl.querySelector(':scope ' + q) : rootEl.querySelector(q);
              if (!target) { bad.push(`${surf} ${theme}/${light}: missing ${name}`); continue; }
              const bg = effectiveBg(target);
              const rawFg = toRgba(getComputedStyle(target).color);
              const fg = over(rawFg, bg);
              const cr = ratio(fg, bg);
              if (cr < 4.5) {
                bad.push(`${surf} ${theme}/${light} ${name}: contrast ${cr.toFixed(2)} < 4.5 (fg=${getComputedStyle(target).color} bg=rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])}))`);
              }
            }
          }
        }
        document.documentElement.dataset.theme = prevTheme;
        document.documentElement.dataset.light = prevLight;
        return bad;
      }, { themes: THEMES, sel: selector, surf: surfaceName });
      assert.deepEqual(failures, [], `Contrast failures in ${surfaceName}:\n${failures.join('\n')}`);
    };

    // 1. Ask in scrolled margin (where Mordant day sets cream on dark blue)
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.margin.left .dlg .dl-line:focus');
    await page.fill('.margin.left .dlg .dl-line', 'Check contrast');
    await page.press('.margin.left .dlg .dl-line', 'Enter');
    await page.waitForSelector('.margin.left .dlg .ans-body .ans-table');
    await checkSurfaceContrast('Ask', '.margin.left .dlg .ans-body');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.margin.left .dlg', { state: 'detached' });

    // 2. Explain in scrolled margin
    await selectSentence(4);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector(':is(.ex-card, .ex-leaf) .ex-turn .ans-table');
    await checkSurfaceContrast('Explain', ':is(.ex-card, .ex-leaf) .ex-turn');
    await page.keyboard.press('Escape');
    await page.waitForSelector(':is(.ex-card, .ex-leaf)', { state: 'detached' });

    // 3. Quick Ask leaf
    await selectSentence(3);
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'Check contrast');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-ans .ans-table');
    await checkSurfaceContrast('Quick Ask', '.qk-leaf .qk-ans');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
  });

  assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close();
  if (sseSrv) sseSrv.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
