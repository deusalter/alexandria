// Regression guard: highlights on the first line of a chapter opening paragraph (p.first::first-line)
// must visibly paint in every theme, day and night (Chromium drops CSS linear-gradient() on inline
// descendants inside ::first-line).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authenticateContext,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  selectSubstringInBlock,
  startRealServer,
} from './ui-harness.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const THEMES_DIR = path.join(APP_DIR, 'ui', 'themes');

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('ok  ', name);
  } catch (err) {
    failed++;
    console.log('FAIL:', name);
    console.log(' ', err?.stack || err);
  }
}

await check('no theme stylesheet uses a CSS gradient() background on mark.hl', async () => {
  const themes = fs.readdirSync(THEMES_DIR).sort();
  assert.ok(themes.length >= 11, `expected at least 11 themes, found ${themes.length}`);
  const bad = [];
  for (const theme of themes) {
    const cssPath = path.join(THEMES_DIR, theme, 'theme.css');
    if (!fs.existsSync(cssPath)) continue;
    const css = fs.readFileSync(cssPath, 'utf8');
    // Extract every rule whose selector mentions mark.hl and check its declaration block.
    const ruleRe = /([^{}]*mark\.hl[^{}]*)\{([^}]*)\}/gi;
    let m;
    while ((m = ruleRe.exec(css))) {
      if (/\b(?:linear|radial|conic)-gradient\s*\(/i.test(m[2])) {
        bad.push(`${theme}: ${m[1].trim()}`);
      }
    }
  }
  assert.deepEqual(bad, [], `CSS gradient() on mark.hl breaks inside p.first::first-line: ${bad.join('; ')}`);
});

let server = null;
let browser = null;
try {
  server = await startRealServer();
  const epubBuf = createSampleEpub({
    title: 'First Line Highlight Test',
    author: 'Clara Fenwick',
    chapters: [{
      title: 'Chapter One',
      body: [
        'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line across the grey channel.',
        'Second paragraph for comparison right beneath the opening paragraph.',
      ],
    }],
  });
  const imported = await importEpubApi(server.baseUrl, epubBuf, 'first-line.epub', server.token);
  const textId = imported.work.startTextId;

  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, server);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  // Create a highlight starting on line 1 and wrapping onto line 2 of p.first.
  await page.goto(`${server.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${textId}`, { timeout: 30000 });
  await page.waitForSelector('.page.reading .column p.first');
  await selectSubstringInBlock(page, '.page.reading .column p.first', 'mark cut into stone above the highest tide, where');
  await page.waitForSelector('.selbar:not([hidden]) button:has-text("Mark")');
  await page.click('.selbar button:has-text("Mark")');
  await page.waitForSelector('.page.reading .column p.first mark.hl');

  async function assertLineOnePaints(theme, light, extraClass = '') {
    await page.goto(`${server.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader/${textId}`, { timeout: 30000 });
    await page.waitForSelector('.page.reading .column p.first mark.hl');
    await page.evaluate((cls) => {
      const m = document.querySelector('.page.reading .column p.first mark.hl');
      if (cls) m.classList.add(cls);
    }, extraClass);

    const info = await page.evaluate(() => {
      const m = document.querySelector('.page.reading .column p.first mark.hl');
      const rects = [...m.getClientRects()].filter((r) => r.width > 4 && r.height > 4);
      const cs = getComputedStyle(m);
      return {
        rectCount: rects.length,
        r0: rects[0] ? { x: Math.floor(rects[0].left), y: Math.floor(rects[0].top), width: Math.ceil(rects[0].width), height: Math.ceil(rects[0].height) } : null,
        bgImg: cs.backgroundImage,
      };
    });
    assert.ok(info.r0 && info.rectCount >= 2, `${theme} ${light}: expected highlight spanning >=2 lines, got ${info.rectCount}`);
    assert.ok(!/gradient\(/i.test(info.bgImg), `${theme} ${light}: computed backgroundImage must not be a CSS gradient (${info.bgImg})`);

    // Strip only background & text-decoration (leaving text color and padding intact) so the pixel diff measures only the highlight paint.
    const clip = {
      x: Math.max(0, info.r0.x - 1),
      y: Math.max(0, info.r0.y - 1),
      width: info.r0.width + 2,
      height: info.r0.height + 6,
    };
    const withMark = await page.screenshot({ clip });
    await page.evaluate(() => {
      const m = document.querySelector('.page.reading .column p.first mark.hl');
      m.style.setProperty('background', 'none', 'important');
      m.style.setProperty('text-decoration', 'none', 'important');
      m.style.setProperty('border-bottom', 'none', 'important');
    });
    const withoutMark = await page.screenshot({ clip });
    assert.ok(!withMark.equals(withoutMark), `${theme} ${light} ${extraClass}: line-1 highlight painted zero visible pixels`);
  }

  for (const [theme, light, extra] of [
    ['mordant', 'day', ''],
    ['mordant', 'night', ''],
    ['mordant', 'day', 'k-objection'],
    ['mordant', 'night', 'k-objection'],
    ['lucubration', 'day', ''],
    ['lucubration', 'night', ''],
    ['glossa', 'day', ''],
    ['legenda', 'day', ''],
  ]) {
    await check(`line-1 mark visibly paints in ${theme} (${light}${extra ? ' ' + extra : ''})`, () =>
      assertLineOnePaints(theme, light, extra)
    );
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.stop(false).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
