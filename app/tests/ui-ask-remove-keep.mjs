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
let onSummonDone = null;
const standin = async ({ prompt, onDelta, signal }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: null });
  if (next.wait) await next.wait;
  if (next.fail) throw new Error(next.fail);
  onDelta(next.text || 'An answer.');
  if (next.hold) {
    await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
  }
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
    req.on('end', () => {
      Promise.resolve(handleSummon(req, res, srv.archiveDir, JSON.parse(raw), { runner: standin })).finally(() => {
        const cb = onSummonDone;
        onSummonDone = null;
        cb?.();
      });
    });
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

  await runner.check('failed Ask conversation shows Try again first and can be removed', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { fail: 'Connection dropped.' };
    await page.locator('.dl-line').fill('Will this fail?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForSelector('.dl-failed');
    await page.waitForSelector('.dl-remove');
    const order = await page.evaluate(() => {
      const again = document.querySelector('.dl-again button');
      const rem = document.querySelector('.dl-remove');
      return {
        againText: again?.textContent?.trim(),
        tryFirst: Boolean(again && rem && (again.compareDocumentPosition(rem) & Node.DOCUMENT_POSITION_FOLLOWING)),
      };
    });
    must(order.againText === 'Try again' && order.tryFirst, `Failed Ask must show Try again before Remove: ${JSON.stringify(order)}`);
    await page.locator('.dl-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.dlg').count() === 0, 'failed Ask dialogue should close on Remove');
  });

  await runner.check('stopped Ask conversation can be removed', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    const doneStop = new Promise((r) => { onSummonDone = r; });
    next = { text: 'Partial stopped reply.', hold: true };
    await page.locator('.dl-line').fill('Stop mid-stream?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .ans-body')?.textContent || '').includes('Partial stopped reply.'));
    await page.locator('.dl-foot button:text-is("Stop")').click();
    await doneStop;
    await page.waitForSelector('.dl-remove');
    await page.locator('.dl-remove').click();
    await page.waitForSelector('.dlg', { state: 'detached' });
    await page.waitForSelector('#toast:not([hidden]) button');
  });

  await runner.check('Quick Ask Keep -> Remove -> Step back restores gloss, and failed Quick Ask shows Try again first then Remove', async () => {
    await page.evaluate(() => {
      const b = document.querySelectorAll('.book .column [data-block]')[1] || document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n = null;
      while (w.nextNode()) {
        if (!w.currentNode.parentElement?.closest('.pn') && w.currentNode.nodeValue.trim().length > 10) { n = w.currentNode; break; }
      }
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(24, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    next = { text: 'A quick margin answer.' };
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.locator('.qk-leaf .qk-line').fill('Quick meaning?');
    await page.locator('.qk-leaf .qk-line').press('Enter');
    await page.waitForSelector('.qk-leaf .qk-keep');
    const glossesBefore = await page.locator('.margin .gloss').count();
    await page.locator('.qk-leaf .qk-keep').click();
    await page.waitForFunction(() => document.querySelector('.qk-leaf .qk-keep')?.textContent?.trim() === 'Kept');
    await page.waitForFunction((n) => document.querySelectorAll('.margin .gloss').length === n + 1, glossesBefore);

    await page.locator('.qk-leaf .qk-remove').click();
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.waitForSelector('#toast:not([hidden]) button');
    const afterRemove = await page.evaluate(() => [...document.querySelectorAll('.margin .gloss')].map(e => ({ cls: e.className, text: e.textContent.slice(0, 60) })));
    must(afterRemove.length === glossesBefore, `Quick Ask gloss should be gone after Remove (before=${glossesBefore}, after=${JSON.stringify(afterRemove)})`);

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.margin .gloss').length === n + 1, glossesBefore);

    // Failed Quick Ask: Try again is first, followed by Remove.
    next = { fail: 'Quick network drop.' };
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.locator('.qk-leaf .qk-line').fill('Will quick fail?');
    await page.locator('.qk-leaf .qk-line').press('Enter');
    await page.waitForSelector('.qk-leaf .qk-retry .qk-remove');
    const qkBtns = await page.locator('.qk-leaf .qk-retry button').allTextContents();
    must(qkBtns[0] === 'Try again' && qkBtns.includes('Remove'), `Failed Quick Ask must put Try again first and offer Remove: ${JSON.stringify(qkBtns)}`);
    await page.locator('.qk-leaf .qk-retry .qk-remove').click();
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
  });

  await runner.check('failed Explain shows Try again first and can be removed', async () => {
    await page.evaluate(() => {
      const b = document.querySelectorAll('.book .column [data-block]')[2] || document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n = null;
      while (w.nextNode()) {
        if (!w.currentNode.parentElement?.closest('.pn') && w.currentNode.nodeValue.trim().length > 10) { n = w.currentNode; break; }
      }
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(20, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.querySelector('.book .column')?.focus();
    });
    next = { fail: 'Explain dropped.' };
    await page.keyboard.press('e');
    await page.waitForSelector(':is(.ex-card, .ex-leaf) .ex-retry');
    await page.waitForSelector(':is(.ex-card, .ex-leaf) .ex-remove');
    const exOrder = await page.evaluate(() => {
      const retry = document.querySelector(':is(.ex-card, .ex-leaf) .ex-retry');
      const rem = document.querySelector(':is(.ex-card, .ex-leaf) .ex-remove');
      return {
        retryText: retry?.textContent?.trim(),
        tryFirst: Boolean(retry && rem && (retry.compareDocumentPosition(rem) & Node.DOCUMENT_POSITION_FOLLOWING)),
      };
    });
    must(exOrder.retryText === 'Try again' && exOrder.tryFirst, `Failed Explain must put Try again before Remove: ${JSON.stringify(exOrder)}`);
    await page.locator(':is(.ex-card, .ex-leaf) .ex-remove').click();
    await page.waitForSelector(':is(.ex-card, .ex-leaf)', { state: 'detached' });
  });

  must(errors.length === 0, 'page errors: ' + errors.join('; '));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  if (agents) await new Promise(r => agents.close(r));
}

runner.finish();
