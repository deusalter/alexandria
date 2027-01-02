#!/usr/bin/env node
// What is long in an answer is all there in the card: a code line, an address, a list three deep; a wide table says it goes on.
// The archive's own conversations answer; the agent is a stand-in.
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
const LINE = 'const tide = await harbour.readEveryGauge({ between: ["the mole", "the old light"], soundings: 12000 });';
let next = {}, srv = null, browser = null, agents = null;
const words = async ({ onDelta }) => {
  if (next.fail) throw new Error(next.fail);
  onDelta(next.text || 'An answer.');
};
const start = () => new Promise(resolve => {
  agents = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
    if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(srv.archiveDir, name)));
    if (name) return hearAnswer(srv.archiveDir, name, res) || res.writeHead(404).end('{}');
    if (req.method === 'GET')
      return getConversation(srv.archiveDir, path.basename(req.url)).then(c => withMemory(srv.archiveDir, c)).then(conversation =>
        res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })));
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => { const q = JSON.parse(raw); handleSummon(req, res, srv.archiveDir, q, { runner: words }); });
  }).listen(0, '127.0.0.1', () => resolve(agents.address().port));
});

try {
  const [port, startedSrv, startedBrowser] = await Promise.all([start(), startRealServer(), launchBrowser()]);
  srv = startedSrv;
  browser = startedBrowser;
  const notes = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, 'Ferry.md'), '# Ferry\n\nThe ferry left at dawn.\n');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await ctx.addInitScript(port => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(url)) || /(\/api\/answers\/(?!left$).+)$/.exec(url) || [];
      return real(kept ? `http://127.0.0.1:${port}${kept}` : String(url).endsWith('/api/summon') ? `http://127.0.0.1:${port}/` : url, o);
    };
  }, port);
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: id === 'claude' })) }));
  const line = page.locator('.dl-line');
  const open = async () => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/n/Ferry.md`);
    await page.waitForSelector('.sheet p.md-block, .sheet .md-block:not(.is-name)');
    await page.waitForFunction(() => window.ALEXANDRIA);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('@');
    await line.waitFor();
  };
  const ask = async said => { await line.fill(said); await line.press('Enter'); };

  const ADDRESS = 'https://example.org/archive/harbour/ferries/timetables/winter/' + 'north-quay-'.repeat(12) + 'index.html';
  const head = Array.from({ length: 8 }, (_, i) => 'Gauge ' + (i + 1));
  const row = cells => '| ' + cells.join(' | ') + ' |';
  const TABLE = [row(head), row(head.map(() => '---')), row(head.map((_, i) => 'high water ' + i))].join('\n');
  const LIST = '- The mole\n  - The old light\n    - The lowest step, where the soundings were written down every morning of the winter';
  next = { text: ['Like this:', '```js\n' + LINE + '\n```', ADDRESS, 'Or `' + ADDRESS + '`.', TABLE, LIST].join('\n\n') };
  await open();
  await ask('Show me');
  await page.waitForSelector('.dl-a .ans-table');
  const answer = page.locator('.dl-a .ans-body').last();
  /** How far anything of the answer stands past its right edge, not counting what is inside something that scrolls and says so. */
  const past = sel => answer.evaluate((body, sel) => {
    const edge = body.getBoundingClientRect().right;
    const range = document.createRange();
    let worst = 0;
    for (const el of body.querySelectorAll(sel)) {
      range.selectNodeContents(el);
      for (const r of range.getClientRects()) worst = Math.max(worst, r.right - edge);
    }
    return Math.round(worst);
  }, sel);

  await runner.check('a long code line is all there, with its words unchanged', async () => {
    const cut = await answer.locator('.ans-pre').evaluate(e => e.scrollWidth - e.clientWidth);
    must(cut <= 1, cut + 'px of it is past the edge');
    must(await past('.ans-pre code') <= 1, 'past the card: ' + await past('.ans-pre code'));
    must((await answer.locator('.ans-pre code').textContent()) === LINE, 'its words were changed');
  });

  await runner.check('a long address, bare and in code letters, is all there', async () => {
    must(await past('p, a, .ans-inline-code') <= 1, 'past the card: ' + await past('p, a, .ans-inline-code'));
  });

  await runner.check('a list three deep is all there', async () => {
    must(await answer.locator('ul ul ul > li').count() === 1, 'it is not three deep');
    must(await past('li') <= 1, 'past the card: ' + await past('li'));
  });

  await runner.check('a wide table says that it goes on, and the keyboard reaches its end', async () => {
    const wrap = answer.locator('.ans-table-wrap');
    must(await wrap.evaluate(e => e.scrollWidth - e.clientWidth > 2), 'the table is not wider than the card: nothing is tried');
    must(await wrap.getAttribute('data-scroll-right') !== null, 'nothing says that it goes on');
    await wrap.focus();
    for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => { const w = document.querySelector('.dl-a .ans-table-wrap'); return w.scrollWidth - w.clientWidth - w.scrollLeft <= 2 && !w.hasAttribute('data-scroll-right'); });
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  agents?.closeAllConnections();
  agents?.close();
}
process.exit(runner.finish() ? 1 : 0);
