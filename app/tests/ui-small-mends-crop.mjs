#!/usr/bin/env node
// Regression check for four small layout/contrast mends:
// 1. Reader footer .read-left contrast >= 4.5:1 without opacity dampening.
// 2. Notes folder tree .nc-more ("...") button >= 24px wide.
// 3. Legenda Notes h1.ns-title not clipped vertically at 2560 and 150% text scale.
// 4. Export .press-return minimum width >= 24px.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  authenticateContext, startRealServer, launchBrowser,
  createRunner, createSampleEpub, importEpubApi,
} from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

const body = Array.from({ length: 24 }, (_, i) =>
  `Paragraph ${i + 1}: The coastal soundings continue along the shelf with steady depth measurements across the bay.`
);
const epub = createSampleEpub({
  title: 'Coastal Soundings',
  author: 'Elena Vance',
  chapters: [
    { title: 'Chapter One', body },
    { title: 'Chapter Two', body },
  ],
});
const { work } = await importEpubApi(srv.baseUrl, epub, 'coastal.epub');

const notesDir = path.join(srv.archiveDir, 'memory', 'notes', 'Field');
await fs.mkdir(notesDir, { recursive: true });
await fs.writeFile(path.join(notesDir, 'Survey Note.md'), '---\ncreated: 2026-06-12\n---\n\nA short field note.\n', 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const msDir = path.join(srv.archiveDir, 'manuscripts', 'ms-crop');
await fs.mkdir(msDir, { recursive: true });
const longCh = 'The river ran past the weir in winter fog while the soundings were entered in pencil. '.repeat(24);
await fs.writeFile(path.join(msDir, '01.md'), Array.from({ length: 6 }, () => longCh).join('\n\n') + '\n', 'utf8');
await fs.writeFile(path.join(msDir, '02.md'), Array.from({ length: 6 }, () => longCh).join('\n\n') + '\n', 'utf8');
await fs.writeFile(path.join(msDir, 'manuscript.json'), JSON.stringify({
  id: 'ms-crop',
  title: 'Short Export',
  kind: 'novel',
  parts: [],
  chapters: [
    { id: 'ms-crop/01', n: 1, title: 'An Account of the Soundings Undertaken Across the Northern Estuary During the Winter Solstice', file: '01.md' },
    { id: 'ms-crop/02', n: 2, title: 'The Outer Channel and Winter Benchmarks', file: '02.md' },
  ],
}), 'utf8');

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await authenticateContext(page.context(), srv);
page.setDefaultTimeout(10000);
page.on('pageerror', e => pageErrors.push(e.message));

const open = async (theme, light, hash, opts = {}) => {
  await page.setViewportSize({ width: opts.width || 1280, height: opts.height || 800 });
  await page.goto('about:blank');
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  if (opts.fontPct) {
    await page.evaluate(pct => { document.documentElement.style.fontSize = pct; }, opts.fontPct);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
};

try {
  await runner.check('Reader .read-left has full opacity and >= 4.5:1 contrast across Proof, Mordant, Legenda', async () => {
    for (const [theme, light] of [
      ['proof', 'night'], ['proof', 'day'],
      ['mordant', 'day'], ['mordant', 'night'],
      ['legenda', 'night'], ['legenda', 'day'],
    ]) {
      await open(theme, light, `reader/${work.id}`, { width: 1280, height: 800 });
      await page.waitForSelector('.read-foot .read-left');
      const res = await page.evaluate(() => {
        const parse = str => {
          const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?/.exec(str || '');
          return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : [0, 0, 0, 0];
        };
        const blend = (fg, bg) => {
          const a = fg[3];
          return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
        };
        const lum = ([r, g, b]) => [r, g, b].map(c => {
          const v = c / 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        const el = document.querySelector('.read-foot .read-left');
        const cs = getComputedStyle(el);
        const fg = parse(cs.color);
        let bg = [255, 255, 255, 1];
        const chain = [];
        for (let cur = el; cur; cur = cur.parentElement) chain.unshift(parse(getComputedStyle(cur).backgroundColor));
        for (const c of chain) if (c[3] > 0) bg = blend(c, bg);
        const effFg = blend([fg[0], fg[1], fg[2], fg[3] * parseFloat(cs.opacity)], bg);
        const l1 = lum(effFg), l2 = lum(bg);
        return { opacity: parseFloat(cs.opacity), ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) };
      });
      assert.equal(res.opacity, 1, `${theme}/${light}: .read-left opacity is ${res.opacity}, expected 1`);
      assert.ok(res.ratio >= 4.5, `${theme}/${light}: .read-left contrast ${res.ratio.toFixed(2)}:1 < 4.5:1`);
    }
  });

  await runner.check('Notes folder tree .nc-more button is at least 24px wide', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
      await open(theme, light, 'human-memory/f/Field', { width: 1280, height: 800 });
      await page.waitForSelector('.nc-row > .nc-more');
      const w = await page.evaluate(() => document.querySelector('.nc-row > .nc-more').getBoundingClientRect().width);
      assert.ok(w >= 23.5, `${theme}/${light}: .nc-more width is ${w.toFixed(1)}px (< 24px)`);
    }
  });

  await runner.check('Legenda Notes heading does not clip vertically at 2560 or 150% text scale', async () => {
    for (const cfg of [
      { width: 2560, height: 1440, fontPct: '' },
      { width: 1280, height: 800, fontPct: '150%' },
    ]) {
      await open('legenda', 'night', 'human-memory/n/Field%2FSurvey%20Note.md', cfg);
      await page.waitForSelector('.mind .ns-title');
      const m = await page.evaluate(() => {
        const h = document.querySelector('.mind .ns-title');
        return { sh: h.scrollHeight, ch: h.clientHeight };
      });
      assert.ok(m.sh <= m.ch + 2, `Legenda .ns-title clipped vertically (${m.sh} > ${m.ch}) at ${cfg.width}/${cfg.fontPct}`);
    }
  });

  await runner.check('Export .press-return button is rendered and at least 24px wide alongside a long chapter title', async () => {
    for (const cfg of [
      { width: 1024, height: 768, fontPct: '' },
      { width: 1280, height: 800, fontPct: '150%' },
    ]) {
      await open('proof', 'night', 'export/ms-crop', cfg);
      await page.waitForSelector('.press-return:not([hidden])');
      const box = await page.evaluate(() => {
        const btn = document.querySelector('.press-return:not([hidden])');
        const r = btn.getBoundingClientRect();
        return { text: btn.textContent.trim(), width: r.width, height: r.height };
      });
      assert.ok(box.text.length > 0, `Export .press-return has no label at ${cfg.width}/${cfg.fontPct}`);
      assert.ok(box.width >= 23.5 && box.height >= 23.5, `Export .press-return "${box.text}" is ${box.width.toFixed(1)}x${box.height.toFixed(1)}px (< 24px) at ${cfg.width}/${cfg.fontPct}`);
    }
  });

  assert.equal(pageErrors.length, 0, `unexpected page errors: ${pageErrors.join('; ')}`);
} finally {
  await browser.close();
  await srv.stop();
}

runner.finish();
