// Regression tests for:
// 1. Theme trial Enter on a focused button outside #try-bar activates that button instead of keeping (#1799).
// 2. Settings -> About in a browser never renders literal "null" when desktop Logs is absent (#1821).
// 3. Bring-in running progress line stays visible across TACET, Selvedge, Habitus, Fair Sheet, and Glossa,
//    and Habitus primary buttons drop clip-path under forced-colors: active (#1980, #1973, #1965, #1941, #1936).
// 4. Obsidian canvas Ctrl + mouse wheel zooms smoothly (~1.1x/notch) while trackpad pinch stays responsive (#1918).
import fs from 'node:fs';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  const imported = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Salt Wharf',
      author: 'Clara Fenwick',
      chapters: [
        { title: 'Chapter 1. Low Water', body: ['Lanterns stood along the quay before the morning tide turned.'] },
        { title: 'Chapter 2. The Bar', body: ['The pilot boat cleared the outer piling at first light.'] },
      ],
    }),
    'salt-wharf.epub',
    srv.token,
  );
  ok(imported?.work?.id, 'sample book imported');

  // Seed an Obsidian canvas note under memory/notes/.
  const canvasPath = path.join(srv.archiveDir, 'memory', 'notes', 'Board.canvas');
  fs.mkdirSync(path.dirname(canvasPath), { recursive: true });
  fs.writeFileSync(canvasPath, JSON.stringify({
    nodes: [
      { id: 'n1', type: 'text', text: 'Harbour notes', x: 0, y: 0, width: 220, height: 120 },
    ],
    edges: [],
  }, null, 2));

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('theme trial Enter on a focused Reader button activates that button instead of ending the trial', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.look-lectern .look-try');
    await page.click('.look-lectern .look-try');
    await page.waitForSelector('#try-bar');
    await page.waitForSelector('.reading-host .book .blk');

    // Step once to a different theme so we can confirm Enter does not keep it.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.documentElement.dataset.theme !== 'mordant');

    // Focus Reader's Contents button in the footer and press Enter.
    const contentsBtn = page.locator('.read-foot button').filter({ hasText: /Contents/i }).first();
    await contentsBtn.waitFor({ state: 'visible' });
    await contentsBtn.focus();
    await page.keyboard.press('Enter');

    // Trial bar must still be open, and the Contents panel should have opened.
    await page.waitForSelector('.page-panel:not([hidden])');
    equal(await page.locator('#try-bar').count(), 1, 'trial stayed open after Enter on Contents');

    // Close Contents panel on first Escape (or cancel trial), then ensure trial closes cleanly back to mordant.
    await page.keyboard.press('Escape');
    if (await page.locator('#try-bar').count()) await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('#try-bar').count()) === 0, 'trial closed on Escape', 6000);
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant');
  });

  await runner.check('Settings -> About in a browser never renders literal null', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nopharos&theme=mordant&light=day#settings/about`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.set-about .set-about-head');
    const bad = await page.evaluate(() => {
      const about = document.querySelector('.set-about');
      const directNull = [...about.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() === 'null');
      const anyNullLine = about.innerText.split(/\r?\n/).some((line) => line.trim() === 'null');
      return { directNull, anyNullLine };
    });
    equal(bad, { directNull: false, anyNullLine: false }, 'no literal null in About');
  });

  await runner.check('bring-in running progress line stays visible across themed .primary buttons and Habitus drops clip-path in forced-colors', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nopharos&theme=mordant&light=day#bring-in`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.bringin .bring-none .primary');

    await page.evaluate(() => document.querySelector('.page.bringin').classList.add('reading'));
    const themes = ['tacet', 'selvedge', 'habitus', 'fairsheet', 'glossa'];
    for (const id of themes) {
      await page.evaluate(async (themeId) => {
        const { dress } = await import('/ui/js/loader.js');
        const { wear } = await import('/ui/js/themes.js');
        await dress(themeId);
        wear(themeId, 'day', { transient: true });
      }, id);
      await page.waitForFunction((themeId) => document.documentElement.dataset.theme === themeId, id);
      await page.locator('.page.bringin .bring-none .primary').hover();
      const style = await page.evaluate(() => {
        const btn = document.querySelector('.page.bringin .bring-none .primary');
        const cs = getComputedStyle(btn);
        return {
          image: cs.backgroundImage,
          repeat: cs.backgroundRepeat,
          size: cs.backgroundSize,
          anim: cs.animationName,
        };
      });
      ok(style.image.includes('linear-gradient') && !style.image.includes('repeating-linear-gradient'), `${id} keeps linear-gradient progress line: ${JSON.stringify(style)}`);
      equal(style.repeat, 'no-repeat', `${id} progress line no-repeat`);
      ok(style.size.includes('2px'), `${id} progress line height 2px: ${style.size}`);
      equal(style.anim, 'bring-run', `${id} progress animation active`);
    }

    // Check Habitus primary button drops clip-path under forced-colors: active so focus rings are not clipped.
    await page.evaluate(async () => {
      const { dress } = await import('/ui/js/loader.js');
      const { wear } = await import('/ui/js/themes.js');
      await dress('habitus');
      wear('habitus', 'day', { transient: true });
    });
    await page.emulateMedia({ forcedColors: 'active' });
    const forcedClip = await page.evaluate(() => getComputedStyle(document.querySelector('.page.bringin .bring-none .primary')).clipPath);
    equal(forcedClip, 'none', `Habitus forced-colors clip-path should be none, got ${forcedClip}`);
    await page.emulateMedia({ forcedColors: 'none' });
  });

  await runner.check('Obsidian canvas Ctrl + mouse wheel zooms smoothly (~1.1x/notch) while trackpad pinch stays responsive', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nopharos&theme=mordant&light=day#human-memory/n/Board.canvas`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cv .cv-node[data-node-id="n1"]');

    const getScale = () => page.evaluate(() => {
      const t = document.querySelector('.cv-stage')?.style.transform || '';
      const m = /scale\(([^)]+)\)/.exec(t);
      return m ? parseFloat(m[1]) : NaN;
    });
    const sendWheel = (opts) => page.evaluate((o) => {
      const vp = document.querySelector('.cv');
      const r = vp.getBoundingClientRect();
      vp.dispatchEvent(new WheelEvent('wheel', {
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        bubbles: true,
        cancelable: true,
        ...o,
      }));
    }, opts);

    // 1. Discrete Ctrl + mouse wheel notch (deltaY = -100, deltaMode = 0).
    const s0 = await getScale();
    ok(Number.isFinite(s0) && s0 > 0, `initial canvas scale: ${s0}`);
    await sendWheel({ deltaY: -100, deltaMode: 0, ctrlKey: true });
    const s1 = await getScale();
    const rMouse = s1 / s0;
    ok(rMouse > 1.05 && rMouse < 1.25, `Ctrl + mouse wheel notch should zoom ~1.12x, got ${rMouse.toFixed(3)}x`);

    // 2. Line-mode Ctrl + mouse wheel notch (deltaY = -3, deltaMode = 1).
    await sendWheel({ deltaY: -3, deltaMode: 1, ctrlKey: true });
    const s2 = await getScale();
    const rLine = s2 / s1;
    ok(rLine > 1.02 && rLine < 1.20, `Ctrl + line-mode wheel notch should zoom ~1.06x, got ${rLine.toFixed(3)}x`);

    // 3. Trackpad pinch tick (small deltaY = -10, deltaMode = 0, ctrlKey = true).
    await sendWheel({ deltaY: -10, deltaMode: 0, ctrlKey: true });
    const s3 = await getScale();
    const rPinch = s3 / s2;
    ok(rPinch > 1.06 && rPinch < 1.15, `Trackpad pinch tick should keep responsive ~1.09x rate, got ${rPinch.toFixed(3)}x`);
  });

  await runner.check('zero uncaught page errors', () => equal(errors, [], 'page errors'));
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop?.().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
