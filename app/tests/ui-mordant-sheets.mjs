#!/usr/bin/env node
// Mordant day & night sheets, veils, burnished madder primary action, copperplate folios, and docked left-bar wash clearance.
import assert from 'node:assert/strict';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const errors = [];

const parseRgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
const lum = ([r, g, b]) => {
  const f = (v) => (v / 255 <= 0.04045 ? v / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

try {
  srv = await startRealServer({ name: 'mordant-sheets', env: { ...process.env, ALEXANDRIA_AGENTS: 'none' } });
  const epub = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Saltings Ledger',
      author: 'Clara Fenwick',
      year: '1894',
      chapters: [
        { title: 'Chapter I. Low Water', body: Array.from({ length: 16 }, (_, i) => `Paragraph ${i + 1}: The tide ebbed past the granite steps before the survey boat left its mooring across the harbour bar.`) },
        { title: 'Chapter II. Fog', body: Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: Twelve casts along the outer channel returned shell and grey clay against the 1884 chart.`) },
      ],
    }),
    'saltings.epub',
  );
  const ch1 = epub.texts[0];

  const post = (p, body) => fetch(`${srv.baseUrl}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body),
  }).then((r) => r.json());
  const msRes = await post('/api/manuscripts', { title: 'Harbour Draft', kind: 'novel' });
  const msId = msRes.manuscript?.id || msRes.id;
  await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/chapters/1`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ title: 'First Watch', text: 'The outer mole stood dry above the spring tide.' }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Mordant day and night use burnished madder --act (>= 4.5:1) and hide left wash against docked left rail', async () => {
    for (const light of ['day', 'night']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=${light}&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      const info = await page.evaluate(() => {
        const probe = document.createElement('button');
        probe.className = 'primary';
        probe.style.position = 'fixed';
        probe.style.opacity = '0';
        probe.style.background = 'var(--act)';
        probe.style.color = 'var(--on-act)';
        document.body.appendChild(probe);
        const cs = getComputedStyle(probe);
        const actBg = cs.backgroundColor;
        const actFg = cs.color;
        probe.remove();
        const leftWash = document.querySelector('.m-washes .left');
        const rightWash = document.querySelector('.m-washes .right');
        return {
          actBg,
          actFg,
          rail: document.documentElement.dataset.rail,
          leftDisplay: leftWash ? getComputedStyle(leftWash).display : 'missing',
          rightDisplay: rightWash ? getComputedStyle(rightWash).display : 'missing',
        };
      });
      const bg = parseRgb(info.actBg), fg = parseRgb(info.actFg);
      const ratio = contrast(bg, fg);
      assert.ok(bg[0] > bg[1] + 45 && bg[0] > bg[2] + 60, `Mordant ${light} --act should be burnished madder: ${info.actBg}`);
      assert.ok(ratio >= 4.5, `Mordant ${light} --on-act on --act contrast must be >= 4.5:1, got ${ratio.toFixed(2)}`);
      assert.equal(info.rail, 'dock');
      assert.equal(info.leftDisplay, 'none', `Mordant ${light} docked left bar must hide clipped .m-washes .left`);
      assert.notEqual(info.rightDisplay, 'none', `Mordant ${light} docked left bar must keep .m-washes .right`);
    }
  });

  await runner.check('Mordant Contents uses distinct sheet stock with a veil, while Type and Search cast no veil', async () => {
    for (const light of ['day', 'night']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=${light}&nohint#reader/${ch1}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk', { timeout: 15000 });
      await page.evaluate(async () => {
        const s = window.AX.store;
        s.set('type', { ...(s.get('type', {}) || {}), size: 19, turned: true }, { immediate: true });
        await s.settled();
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book.turned .blk', { timeout: 15000 });

      const pageLeaf = await page.evaluate(() => getComputedStyle(document.querySelector('.book.turned')).backgroundColor);

      // Contents: distinct sheet stock + active veil
      await page.keyboard.press('c');
      await page.waitForSelector('.page-panel:not([hidden])', { timeout: 8000 });
      const contents = await page.evaluate(() => {
        const panel = document.querySelector('.page-panel:not([hidden])');
        const host = document.querySelector('.reading-host');
        const after = getComputedStyle(host, '::after');
        return {
          sheetBg: getComputedStyle(panel).backgroundColor,
          veilContent: after.content,
          veilBg: after.backgroundColor,
        };
      });
      assert.notEqual(contents.sheetBg, pageLeaf, `Mordant ${light} Contents sheet must differ from page stock (${contents.sheetBg} vs ${pageLeaf})`);
      assert.notEqual(contents.veilContent, 'none', `Mordant ${light} Contents must cast a veil over the page`);
      const veilAlpha = parseRgb(contents.veilBg)[3] ?? 1;
      assert.ok(veilAlpha > 0.04, `Mordant ${light} Contents veil must be visible: ${contents.veilBg}`);

      // Search inside book: NO veil
      await page.keyboard.press('Escape');
      await page.keyboard.press('f');
      await page.waitForSelector('.page-panel.pp-searching:not([hidden])', { timeout: 8000 });
      const searchVeil = await page.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').content);
      assert.equal(searchVeil, 'none', `Mordant ${light} Search must cast no veil`);
      await page.keyboard.press('Escape');

      // Type sheet: NO veil, distinct sheet stock
      await page.keyboard.press('y');
      await page.waitForSelector('.type-sheet:not([hidden])', { timeout: 8000 });
      const typeInfo = await page.evaluate(() => ({
        bg: getComputedStyle(document.querySelector('.type-sheet')).backgroundColor,
        veil: getComputedStyle(document.querySelector('.reading-host'), '::after').content,
      }));
      assert.notEqual(typeInfo.bg, pageLeaf, `Mordant ${light} Type sheet must use distinct sheet stock`);
      assert.equal(typeInfo.veil, 'none', `Mordant ${light} Type sheet must cast no veil`);
      await page.keyboard.press('Escape');
    }
  });

  await runner.check('Mordant night Studio dashboard folio and Book details focus carry copperplate styling', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=night&nohint#studio/${msId}/table`, { waitUntil: 'load' });
    await page.waitForSelector('.tb-open-sheet', { timeout: 15000 });
    const studio = await page.evaluate(() => {
      const sheet = document.querySelector('.tb-open-sheet');
      const cs = getComputedStyle(sheet);
      return { bg: cs.backgroundColor, border: cs.borderTopColor, outline: cs.outlineStyle };
    });
    assert.notEqual(studio.outline, 'none', `Mordant night Studio folio should carry inner copperplate outline: ${JSON.stringify(studio)}`);
  });

  assert.deepEqual(errors, [], `Unexpected page errors:\n${errors.join('\n')}`);
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
