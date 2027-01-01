#!/usr/bin/env node
// A question that got no answer stands there again when you press Ask at the same place, and a long code line is all there.
// The archive's own conversations answer; the agent is a stand-in.
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const asked = [];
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
    req.on('end', () => { const q = JSON.parse(raw); asked.push(q); handleSummon(req, res, srv.archiveDir, q, { runner: words }); });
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
    await page.waitForSelector('.sheet .md-block');
    await page.waitForFunction(() => window.ALEXANDRIA);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('@');
    await line.waitFor();
  };
  const ask = async said => { await line.fill(said); await line.press('Enter'); };

  await runner.check('after a failed answer, Ask at the same place shows it again with Try again, and the line is empty', async () => {
    await open();
    next = { fail: 'Claude Code is signed out.' };
    await ask('Where did the ferry go?');
    await page.waitForSelector('.dl-failed');
    await open();
    await page.waitForSelector('.dl-failed');
    must((await page.locator('.dl-q').last().innerText()).includes('Where did the ferry go?'), 'the question is not shown');
    must(await line.inputValue() === '', 'in the line: ' + await line.inputValue());
    // Closed and opened again without a thing done, it is there still: nothing of yours is dropped.
    await open();
    await page.waitForSelector('.dl-failed');
    next = { text: 'It crossed the water.' };
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForFunction(() => /crossed the water/.test(document.querySelector('.dl-a .ans-body')?.textContent || ''));
    must(asked.at(-1).retry === true, 'it was not the same turn that was asked');
    await open();
    must(await line.inputValue() === '' && await page.locator('.dl-failed').count() === 0, 'what is answered comes back as waiting');
  });

  await runner.check('something else asked there goes alone, and the old words do not come back', async () => {
    next = { fail: 'Claude Code is signed out.' };
    await open();
    await ask('Who is Ada?');
    await page.waitForSelector('.dl-failed');
    await open();
    await page.waitForSelector('.dl-failed');
    next = { text: 'Nobody here.' };
    await ask('And the light?');
    await page.waitForFunction(() => /Nobody here/.test([...document.querySelectorAll('.dl-a .ans-body')].at(-1)?.textContent || ''));
    must(asked.at(-1).prompt === 'And the light?', 'sent: ' + JSON.stringify(asked.at(-1).prompt));
    await open();
    must(await line.inputValue() === '', 'in the line: ' + await line.inputValue());
  });

  await runner.check('a long code line is all there in the card', async () => {
    next = { text: 'Like this:\n\n```js\n' + LINE + '\n```\n' };
    await open();
    await ask('Show me');
    await page.waitForSelector('.dl-a .ans-pre');
    const cut = await page.locator('.dl-a .ans-pre').last().evaluate(e => e.scrollWidth - e.clientWidth);
    must(cut <= 1, `${cut}px of it is past the edge`);
    must((await page.locator('.dl-a .ans-pre code').last().textContent()) === LINE, 'its words were changed');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  agents?.closeAllConnections();
  agents?.close();
}
process.exit(runner.finish() ? 1 : 0);
