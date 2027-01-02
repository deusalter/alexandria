#!/usr/bin/env node
// Book details wrapping/targets/thin-book page ticks and display-font spacing in Engine, Zwischenraum, Habitus, Tacet.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  authenticateContext, startRealServer, launchBrowser,
  createRunner, createSampleEpub, importEpubApi,
} from './ui-harness.mjs';
import { layoutPageTicks } from '../ui/js/places/book-draw.js';

const runner = createRunner();

await runner.check('thin-book page ticks never overlap and single-page books draw one tick', () => {
  const thin = layoutPageTicks(300, 324, 20, 2);
  assert.equal(thin.single, false);
  assert.ok(thin.startBox.bottom < thin.endBox.top, `ticks overlap: ${JSON.stringify(thin)}`);
  assert.ok(thin.startBox.top >= 0, 'top tick clipped above canvas');

  const thick = layoutPageTicks(200, 340, 13, 320);
  assert.equal(thick.single, false);
  assert.equal(thick.startBox.top, 200);
  assert.equal(thick.endBox.bottom, 340);

  const one = layoutPageTicks(300, 324, 16, 1);
  assert.equal(one.single, true);
  assert.equal(one.endBox.bottom, 324);
});

const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

const longWord = 'Donaudampfschifffahrtsgesellschaftskapitaenswitwe';
const epub = createSampleEpub({
  title: 'Short Monograph',
  author: 'Elena Vance',
  chapters: [{ title: 'Opening', body: [`${longWord} opens the first page cleanly without overflowing the column.`] }],
});
const { work } = await importEpubApi(srv.baseUrl, epub, 'short.epub');

// Seed one note so Notes has content for Habitus/Tacet checks
const notesDir = path.join(srv.archiveDir, 'memory', 'notes', 'Field');
await fs.mkdir(notesDir, { recursive: true });
await fs.writeFile(path.join(notesDir, 'Survey Note.md'), '---\ncreated: 2026-06-12\n---\n\nA short field note.\n', 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await authenticateContext(page.context(), srv);
page.setDefaultTimeout(10000);
page.on('pageerror', e => pageErrors.push(e.message));

const open = async (theme, light, hash, opts = {}) => {
  if (opts.width && opts.height) await page.setViewportSize({ width: opts.width, height: opts.height });
  await page.goto('about:blank');
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  if (opts.fontPct) {
    await page.evaluate(pct => { document.documentElement.style.fontSize = pct; }, opts.fontPct);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
};

try {
  await runner.check('Book details wraps long opening words and keeps Edit details at least 24px tall', async () => {
    for (const cfg of [
      { width: 1280, height: 800, fontPct: '150%' },
      { width: 1920, height: 1080, fontPct: '' },
    ]) {
      await open('proof', 'night', `library/${work.id}/details`, cfg);
      await page.waitForSelector('.bs-opening-p');
      await page.waitForSelector('button.word.bs-edit-btn');
      const m = await page.evaluate(() => {
        const p = document.querySelector('.bs-opening-p');
        const margin = document.querySelector('.bs-margin');
        const btn = document.querySelector('button.word.bs-edit-btn');
        const pr = p.getBoundingClientRect();
        const mr = margin.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        return {
          pScrollW: p.scrollWidth,
          pClientW: p.clientWidth,
          pRight: pr.right,
          mRight: mr.right,
          btnH: br.height,
        };
      });
      assert.ok(m.pScrollW <= m.pClientW + 2, `opening paragraph overflows horizontally (${m.pScrollW} > ${m.pClientW}) at ${cfg.width}`);
      assert.ok(m.pRight <= m.mRight + 2, `opening paragraph extends past margin (${m.pRight} > ${m.mRight}) at ${cfg.width}`);
      assert.ok(m.btnH >= 23.5, `Edit details button too short (${m.btnH}px) at ${cfg.width}`);
    }
  });

  await runner.check('Engine and Zwischenraum reader headings clear their chapter labels', async () => {
    for (const theme of ['engine', 'zwischenraum']) {
      await open(theme, 'day', `reader/${work.id}`, { width: 1280, height: 800 });
      await page.waitForSelector('.book .text-head');
      const gap = await page.evaluate(() => {
        const chap = document.querySelector('.book .text-head .chap');
        const title = document.querySelector('.book .text-head :is(.book-title, .text-title)');
        if (!chap || !title) return null;
        return title.getBoundingClientRect().top - chap.getBoundingClientRect().bottom;
      });
      if (gap !== null) {
        assert.ok(gap >= -1, `${theme}: chapter label overlaps title (gap ${gap.toFixed(1)}px)`);
      }
    }
  });

  await runner.check('Habitus and Tacet Bodoni titles clear their boxes and labels', async () => {
    for (const theme of ['habitus', 'tacet']) {
      await open(theme, 'day', 'human-memory/n/Field%2FSurvey%20Note.md', { width: 1280, height: 800 });
      await page.waitForSelector('.mind .ns-title');
      const noteCheck = await page.evaluate(() => {
        const h = document.querySelector('.mind .ns-title');
        return { sh: h.scrollHeight, ch: h.clientHeight };
      });
      assert.ok(noteCheck.sh <= noteCheck.ch + 2, `${theme}: note title clipped vertically (${noteCheck.sh} > ${noteCheck.ch})`);

      await open(theme, 'day', `library/${work.id}`, { width: 1280, height: 800 });
      await page.waitForSelector('.page.library .lib-title');
      const libCheck = await page.evaluate(() => {
        const who = document.querySelector('.page.library .lib-by');
        const title = document.querySelector('.page.library .lib-title');
        if (!who || !title) return null;
        return title.getBoundingClientRect().top - who.getBoundingClientRect().bottom;
      });
      if (libCheck !== null) {
        assert.ok(libCheck >= -1, `${theme}: library author overlaps title (gap ${libCheck.toFixed(1)}px)`);
      }
    }
  });

  assert.equal(pageErrors.length, 0, `unexpected page errors: ${pageErrors.join('; ')}`);
} finally {
  await browser.close();
  await srv.stop();
}

runner.finish();
