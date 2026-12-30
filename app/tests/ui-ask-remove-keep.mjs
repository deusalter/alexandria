#!/usr/bin/env node
// UI test: removing Ask and Explain answers with one Step back, and keeping an Ask answer as a note.
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null, browser = null, agents = null;
const must = (ok, what) => { if (!ok) throw new Error(what); };

let next = { text: 'A concise answer about the passage.' };
const standin = async ({ prompt, onDelta }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: null });
  if (next.fail) throw new Error(next.fail);
  onDelta(next.text || 'An answer.');
};

const startStandin = () => new Promise((resolve) => {
  agents = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
    if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(srv.archiveDir, name)));
    if (name) return hearAnswer(srv.archiveDir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not running"}');
    if (req.method === 'GET') {
      return getConversation(srv.archiveDir, path.basename(req.url)).then(c => withMemory(srv.archiveDir, c)).then(conversation =>
        res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })),
      );
    }
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => handleSummon(req, res, srv.archiveDir, JSON.parse(raw), { runner: standin }));
  }).listen(0, '127.0.0.1', () => resolve(agents.address().port));
});

try {
  const port = await startStandin();
  srv = await startRealServer();
  const imp = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  must(imp.ok, 'import sample epub');
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PATCH',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: { turned: false, size: 18 }, takenAgents: ['claude'], lastAgent: 'claude' }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript((p) => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const u = String(url);
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(u)) || /(\/api\/answers\/(?!left$).+)$/.exec(u) || [];
      return real(kept ? `http://127.0.0.1:${p}${kept}` : u.endsWith('/api/summon') ? `http://127.0.0.1:${p}/` : url, o);
    };
  }, port);

  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
  await page.waitForFunction(() => window.ALEXANDRIA?.texts?.length > 0);
  const textId = await page.evaluate(() => window.ALEXANDRIA.texts[0].id);

  await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#reader/${textId}`);
  await page.waitForSelector('.book .column [data-block]');

  await runner.check('Ask answer can be kept as a note, removed, and restored with one Step back', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { text: 'The opening scene establishes the narrator’s quiet resolve.' };
    await page.locator('.dl-line').fill('What does this opening establish?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForSelector('.dl-keep');

    const beforeNotes = (await (await fetch(`${srv.baseUrl}/api/notes/list`, { headers: srv.headers })).json()).total;
    await page.locator('.dl-keep').click();
    await page.waitForFunction(() => document.querySelector('.dl-keep')?.textContent?.trim() === 'Kept');
    const afterNotes = (await (await fetch(`${srv.baseUrl}/api/notes/list`, { headers: srv.headers })).json()).total;
    must(afterNotes === beforeNotes + 1, `expected standalone notes ${beforeNotes + 1}, got ${afterNotes}`);

    await page.locator('.dl-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.margin .gloss').count() === 0, 'gloss should be gone from margin after Remove');

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.margin .gloss').length === 1);
  });

  await runner.check('Explain can be removed and restored with one Step back', async () => {
    // Select first paragraph text and press E
    await page.evaluate(() => {
      const b = document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(20, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    next = { text: 'A brief explanation of the opening phrase.' };
    await page.keyboard.press('e');
    await page.waitForSelector('.ex-remove');

    await page.locator('.ex-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.margin .ex-sign').count() === 0, 'ex-sign should be gone after Remove');

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.margin .ex-sign').length === 1);
  });

  await runner.check('failed Ask conversation can still be removed', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { fail: 'Connection dropped.' };
    await page.locator('.dl-line').fill('Will this fail?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForSelector('.dl-failed');
    await page.waitForSelector('.dl-remove');
    await page.locator('.dl-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.dlg').count() === 0, 'failed Ask dialogue should close on Remove');
  });

  must(errors.length === 0, 'page errors: ' + errors.join('; '));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  if (agents) await new Promise(r => agents.close(r));
}

runner.finish();
