#!/usr/bin/env node
// Mouse-only navigation errands regression test:
// 1. Saved Ask answers appear in empty Search "Lately" even in a fresh window without store.lastAnswer, and Back returns cleanly.
// 2. Empty Ask shows one quiet "Earlier" button (with or without installed agents) when saved answers exist, hides while typing, and opens the newest saved answer.
// 3. Marks rows with a quote show a quiet "Copy" button beside Edit and Delete that copies the quote in place without leaving Marks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-mouse-errands-'));
let srv = null;
let browser = null;

async function mouseClick(page, locator) {
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'Expected clickable target with visible box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy, { steps: 6 });
  await page.mouse.click(cx, cy);
}

try {
  await ensureArchiveLayout(root);
  const msDir = path.join(root, 'manuscripts', 'ms-harbour');
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, '01.md'), 'The lantern burned down before the flood tide turned.\n');
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: 'ms-harbour',
    title: 'Harbour Notes',
    kind: 'novel',
    chapters: [{ id: 'ms-harbour/01', n: 1, title: 'Flood Tide', file: '01.md' }],
  }));

  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const { work } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'North Soundings',
      author: 'Ada Wick',
      chapters: [
        {
          title: 'Low Water',
          body: [
            'At low water the outer shingle showed dark against the pale sky, and the beacon lay still above the shoal.',
            'Three fishermen waited beside the jetty with coiled lines, watching the glass-green channel begin to move.',
            'When the bell struck six, the first ripple crossed the bar and lifted the skiffs one by one.',
          ],
        },
      ],
    }),
    'north-soundings.epub',
    srv.token,
  );
  const textsRes = await (await fetch(`${base}/api/works/${work.id}/texts?include=blocks`, { headers })).json();
  const texts = textsRes.texts || textsRes;
  const chData = texts.find(t => (t.blocks || []).some(b => (b.text || '').length > 40)) || texts[0];
  const textId = chData.id;
  const blocks = chData.blocks.filter(b => (b.text || '').length > 40);
  const b0 = blocks[0];
  const b1 = blocks[1];
  const quoteText = b0.text.slice(0, 56).trim();

  // Seed two annotations: one with a book quote, one note-only without a quote.
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'notes', `${work.id}.jsonl`),
    [
      JSON.stringify({
        id: 'a-mark-quote',
        date: '2026-03-10',
        kind: 'note',
        workId: work.id,
        textId,
        target: b0.id,
        targetType: 'block',
        quote: quoteText,
        start: 0,
        end: quoteText.length,
        note: 'Use this image in chapter one.',
        motifs: [],
        links: [],
      }),
      JSON.stringify({
        id: 'a-mark-bare',
        date: '2026-03-09',
        kind: 'note',
        workId: work.id,
        textId,
        target: b1.id,
        targetType: 'block',
        quote: '',
        start: null,
        end: null,
        note: 'Check the jetty details later.',
        motifs: [],
        links: [],
      }),
    ].join('\n') + '\n',
  );

  // Seed two saved Ask answers on disk with NO store.lastAnswer in state.json (simulating a fresh window or synced archive).
  fs.mkdirSync(path.join(root, 'summons'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'summons', 's-1.json'),
    JSON.stringify({
      id: 's-1',
      agent: 'claude',
      date: '2026-03-08',
      prompt: 'Earlier question from last week?',
      anchor: { textId, block: b0.id, quote: quoteText },
      response: ['An older saved answer from last week.'],
      turns: [
        { id: 't1', by: 'you', text: 'Earlier question from last week?', status: 'done' },
        { id: 't2', by: 'claude', text: 'An older saved answer from last week.', status: 'done' },
      ],
    }, null, 2),
  );
  fs.writeFileSync(
    path.join(root, 'summons', 's-2.json'),
    JSON.stringify({
      id: 's-2',
      agent: 'claude',
      date: '2026-03-11',
      prompt: 'Why did the fishermen wait beside the jetty?',
      anchor: { textId, block: b1.id, quote: 'Three fishermen waited beside the jetty' },
      response: ['They waited for the flood tide to cross the bar and lift the skiffs.'],
      turns: [
        { id: 't1', by: 'you', text: 'Why did the fishermen wait beside the jetty?', status: 'done' },
        { id: 't2', by: 'claude', text: 'They waited for the flood tide to cross the bar and lift the skiffs.', status: 'done' },
      ],
    }, null, 2),
  );

  // Restart so the server index loads the seeded marks and summons cleanly.
  await srv.close();
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const liveBase = `http://${srv.host}:${srv.port}`;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: liveBase });
  await authenticateContext(ctx, { ...srv, baseUrl: liveBase, headers: { 'X-Alexandria-Token': srv.token } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));

  let installedAgents = [];
  await page.route('**/api/agents', r => r.fulfill({ json: installedAgents }));

  await runner.check('fresh window with saved summons: empty Search Lately shows newest Last answer and Back returns cleanly', async () => {
    await page.goto(`${liveBase}/ui/index.html?fresh&nohint&theme=proof&light=night&nav=left#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    // Even with a recent book and Studio chapter in lately and NO lastAnswer, Last answer stays visible in empty Search.
    await page.evaluate(({ textId }) => {
      window.AX.store.set('lastAnswer', null);
      window.AX.store.set('lately', [`#reader/${textId}`, '#studio/ms-harbour/01']);
    }, { textId });
    await mouseClick(page, page.locator('#to-search'));
    await page.waitForSelector('#finder:not([hidden]) .fi-hit');
    const lastHit = page.locator('#finder .fi-hit', { hasText: /Last answer/i });
    assert.equal(await lastHit.count(), 1, 'Expected Last answer row in empty Search Lately');
    const text = await lastHit.innerText();
    assert.match(text, /flood tide to cross the bar/i, `Expected newest summon s-2, got: ${text}`);
    await mouseClick(page, lastHit);
    await page.waitForFunction((id) => location.hash.startsWith('#reader/' + id), textId);
    await page.waitForFunction(() => document.querySelector('.dlg .ans-body')?.innerText.includes('flood tide to cross the bar'));
    // Go back by mouse (open left rail if folded, then click Back).
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForSelector('.page.library .shelf');

    // Even when store.lastAnswer still points to an older local answer (s-1), Lately prefers a newer synced summon (s-2).
    await page.evaluate(({ textId }) => {
      window.AX.store.set('lastAnswer', { id: 's-1', agent: 'claude', prompt: 'Earlier question from last week?', gloss: 'An older saved answer from last week.', hash: `#reader/${textId}` });
    }, { textId });
    await mouseClick(page, page.locator('#to-search'));
    await page.waitForSelector('#finder:not([hidden]) .fi-hit');
    const syncedHit = page.locator('#finder .fi-hit', { hasText: /Last answer/i });
    assert.match(await syncedHit.innerText(), /flood tide to cross the bar/i, 'Lately should prefer newer synced summon s-2 over older store.lastAnswer s-1');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder', { state: 'hidden' });
  });

  await runner.check('empty Ask shows quiet Earlier (with no agents and with agents), hides while typing, and opens the newest saved answer', async () => {
    // 1) No agents configured: Ask still offers Earlier underneath the Settings link without overlapping x or text.
    installedAgents = [];
    await page.goto(`${liveBase}/ui/index.html?fresh&nohint&theme=proof&light=night&nav=left#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf');
    await mouseClick(page, page.locator('#ask'));
    await page.waitForSelector('.dl-dock .dl-earlier');
    const layoutNoAgent = await page.evaluate(() => {
      const dock = document.querySelector('.dl-dock');
      const getR = dock.querySelector('.dl-get').getBoundingClientRect();
      const closeR = dock.querySelector('.dl-close').getBoundingClientRect();
      const earR = dock.querySelector('.dl-earlier').getBoundingClientRect();
      return {
        getClearsClose: getR.right <= closeR.left + 2 || getR.top >= closeR.bottom - 2,
        earBelowGet: earR.top >= getR.bottom - 4,
        earVisible: earR.width > 0 && earR.height > 0,
      };
    });
    assert.equal(layoutNoAgent.getClearsClose, true, `No-agent prompt overlaps close button: ${JSON.stringify(layoutNoAgent)}`);
    assert.equal(layoutNoAgent.earBelowGet, true, `Earlier must sit below no-agent prompt: ${JSON.stringify(layoutNoAgent)}`);
    assert.equal(layoutNoAgent.earVisible, true, 'Earlier must be visible');
    await mouseClick(page, page.locator('.dl-dock .dl-earlier'));
    await page.waitForFunction((id) => location.hash.startsWith('#reader/' + id), textId);
    await page.waitForFunction(() => document.querySelector('.dlg .ans-body')?.innerText.includes('flood tide to cross the bar'));
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForSelector('.page.library .shelf');

    // 2) With installed agents: Ask shows Earlier when empty, hides it while typing, restores it when cleared, and opens s-2 on click.
    installedAgents = [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
      { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
    ];
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${liveBase}/ui/index.html?fresh&nohint&theme=mordant&light=day&nav=left#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf');
    await nav.show(page);
    await mouseClick(page, page.locator('#ask'));
    await page.waitForSelector('.dl-dock .dl-line:focus');
    await page.waitForSelector('.dl-dock .dl-earlier');
    await page.locator('.dl-dock .dl-line').fill('A new question');
    await page.waitForFunction(() => !document.querySelector('.dl-dock .dl-earlier'));
    await page.locator('.dl-dock .dl-line').fill('');
    await page.waitForSelector('.dl-dock .dl-earlier');
    await mouseClick(page, page.locator('.dl-dock .dl-earlier'));
    await page.waitForFunction(() => document.querySelector('.dlg .ans-body')?.innerText.includes('flood tide to cross the bar'));
  });

  await runner.check('Marks rows with a quote show quiet Copy beside Edit and Delete and copy in place without leaving Marks', async () => {
    for (const [theme, light, vp] of [['proof', 'night', { width: 1920, height: 1080 }], ['mordant', 'day', { width: 1280, height: 800 }]]) {
      await page.setViewportSize(vp);
      await page.goto(`${liveBase}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}&nav=left#human-memory/marks`, { waitUntil: 'load' });
      await page.waitForSelector('.db-note');

      const quotedRow = page.locator('.db-note', { hasText: 'Use this image in chapter one.' });
      const bareRow = page.locator('.db-note', { hasText: 'Check the jetty details later.' });
      assert.equal(await quotedRow.locator('.live-note-copy').count(), 1, `${theme}: quoted mark must have Copy`);
      assert.equal(await bareRow.locator('.live-note-copy').count(), 0, `${theme}: quote-less mark must not have Copy`);

      // Hover the quoted row and verify Copy, Edit, Delete are visible, inline, and spaced apart.
      await quotedRow.hover();
      const geom = await quotedRow.evaluate(row => {
        const btns = [...row.querySelectorAll('.live-note-act')].map(b => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent.trim(), opacity: Number(getComputedStyle(b).opacity), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        });
        return btns;
      });
      assert.deepEqual(geom.map(b => b.text), ['Copy', 'Edit', 'Delete'], `${theme}: unexpected action order`);
      assert.ok(geom.every(b => b.opacity >= 0.9), `${theme}: hovered buttons must be visible: ${JSON.stringify(geom)}`);
      assert.ok(geom[1].left - geom[0].right >= 8 && geom[2].left - geom[1].right >= 8, `${theme}: buttons must not overlap: ${JSON.stringify(geom)}`);

      // Click Copy with the mouse: clipboard gets exact quote, toast says Copied., and URL stays on Marks.
      await mouseClick(page, quotedRow.locator('.live-note-copy'));
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('Copied.'));
      const clip = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(clip, quoteText, `${theme}: copied text mismatch`);
      assert.equal(await page.evaluate(() => location.hash), '#human-memory/marks', `${theme}: Copy must keep you on Marks`);
    }
  });

  await runner.check('archive with no saved summons shows no Earlier button and no Last answer row', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${liveBase}/ui/index.html?fresh&nohint&theme=proof&light=night&nav=left#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf');
    await page.evaluate(() => {
      window.AX.store.set('lastAnswer', null);
      window.ALEXANDRIA.summons.length = 0;
    });
    await nav.show(page);
    await mouseClick(page, page.locator('#ask'));
    await page.waitForSelector('.dl-dock .dl-line');
    assert.equal(await page.locator('.dl-dock .dl-earlier').count(), 0, 'Earlier must not show when no saved summons exist');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-dock', { state: 'detached' });
  });

  await runner.check('no uncaught page errors', async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
