#!/usr/bin/env node
// UI test: saved Ask glosses open on one press (including when folded), never ghost onto the next spread,
// outermost strip stays free for page turners, and Proof shows no mojibake in inferred headers.
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null, browser = null, agents = null;
const must = (ok, what) => { if (!ok) throw new Error(what); };

const standin = async ({ prompt, onDelta }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: null });
  onDelta('Melville contrasts classical despair with a quiet, practical voyage to sea.');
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

const para = (n) => `Paragraph ${n}. The harbour bell sounded twice before the morning tide turned across the stone breakwater, while the lanterns along the western quay still burned pale against the grey salt mist. Old mariners watched the shoal buoy dip beneath the cross-current and recorded each sounding in the leather ledger beside the watch-house stair.`;

try {
  const port = await startStandin();
  srv = await startRealServer();
  const imp = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'spread.epub' },
    body: createSampleEpub({
      title: 'Northern Soundings',
      author: 'H. Vance',
      chapters: [{ title: 'Chapter One', body: Array.from({ length: 18 }, (_, i) => para(i + 1)) }],
    }),
  });
  must(imp.ok, 'import sample epub');
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PATCH',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: { turned: true, size: 20 }, nav: 'left', takenAgents: ['claude'], lastAgent: 'claude' }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce', bypassCSP: true });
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

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&nav=left#library`);
  await page.waitForFunction(() => window.ALEXANDRIA?.texts?.length > 0);
  const textId = await page.evaluate(() => window.ALEXANDRIA.texts[0].id);

  await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night&nav=left#reader/${textId}`);
  await page.waitForSelector('.book .column [data-block]');
  if (!(await page.locator('.book.turned.spread').count())) {
    await page.locator('.read-foot button', { hasText: 'Pages' }).click();
  }
  await page.waitForSelector('.book.turned.spread .column [data-block]');
  await page.waitForTimeout(300);

  // Seed two Ask conversations on the right-hand page of spread 1 so they fold in the right margin.
  const rightBlock = await page.evaluate(() => {
    const col = document.querySelector('.book.turned .column').getBoundingClientRect();
    const mid = col.left + col.width / 2;
    for (const b of document.querySelectorAll('.book .column [data-block]')) {
      const r = [...b.getClientRects()].find((x) => x.width > 10 && x.left >= mid && x.right <= col.right + 2 && x.top >= col.top && x.bottom <= col.bottom);
      if (r) return { id: b.dataset.block, text: b._text };
    }
    return null;
  });
  must(rightBlock, 'found block on right page of spread 1');

  for (const [q, sub] of [
    ['Why does the bell sound twice?', 'harbour bell sounded twice'],
    ['What is the leather ledger for?', 'recorded each sounding'],
  ]) {
    await page.evaluate(async ({ id, sub }) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const el = document.querySelector(`[data-block="${id}"]`);
      const at = el._text.indexOf(sub);
      const r = rangeOf(el, at, at + sub.length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }, { id: rightBlock.id, sub });
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    await page.locator('.dl-line').fill(q);
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.dl-a .ans-body p').length >= 1 && !document.querySelector('.dl-form')?.hidden);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('.dl-leaf').length === 0);
  }

  await runner.check('folded Ask gloss opens on one click, outermost strip stays free for turning, and nothing ghosts onto spread 2', async () => {
    // 1. Outermost right strip at the gloss's vertical center hits .turner.next, not the gloss.
    const glossBox = await page.locator('.book .margin.right .gloss').first().boundingBox();
    must(glossBox && glossBox.width > 20, 'gloss visible in right margin of spread 1');
    const rightEdgeHit = await page.evaluate(({ y }) => {
      const el = document.elementFromPoint(window.innerWidth - 12, y);
      return el ? el.className : '';
    }, { y: glossBox.y + glossBox.height / 2 });
    must(rightEdgeHit.includes('turner'), `outermost right strip must hit .turner.next, got "${rightEdgeHit}"`);
    must(glossBox.x + glossBox.width <= 1920 - 30, `gloss must end before outermost turning strip (right=${Math.round(glossBox.x + glossBox.width)})`);

    // 2. Single click on the gloss (even when folded) opens the conversation immediately.
    await page.locator('.book .margin.right .gloss').first().click();
    await page.waitForSelector('.dl-leaf .dl-a .ans-body p');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('.dl-leaf').length === 0);

    // 3. Proof theme inferred header has no mojibake (Â·).
    const inferredContent = await page.evaluate(() => {
      const who = document.querySelector('.book .gloss.mk-inferred .who');
      return who ? getComputedStyle(who, '::after').content : '';
    });
    must(!inferredContent.includes('Â'), `Proof inferred ::after must not contain mojibake: ${inferredContent}`);

    // 4. Turning to spread 2 via the outermost right strip leaves zero spread-1 glosses visible on spread 2.
    await page.mouse.click(1920 - 12, glossBox.y + glossBox.height / 2);
    await page.waitForTimeout(350);
    const leaked = await page.evaluate(() =>
      [...document.querySelectorAll('.book .margin .gloss')].filter((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && r.width > 0 && r.height > 0;
      }).map((el) => el.innerText.slice(0, 40)),
    );
    must(leaked.length === 0, `no spread-1 glosses may leak onto spread 2, found: ${JSON.stringify(leaked)}`);
  });

  must(errors.length === 0, 'page errors: ' + errors.join('; '));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  if (agents) await new Promise(r => agents.close(r));
}

runner.finish();
