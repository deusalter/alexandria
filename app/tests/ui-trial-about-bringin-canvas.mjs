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
    const themes = ['mordant', 'proof', 'tacet', 'selvedge', 'habitus', 'fairsheet', 'glossa'];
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
          bg: cs.backgroundColor,
          color: cs.color,
          image: cs.backgroundImage,
          repeat: cs.backgroundRepeat,
          size: cs.backgroundSize,
          anim: cs.animationName,
        };
      });
      ok(style.image.includes('linear-gradient') && !style.image.includes('repeating-linear-gradient'), `${id} keeps linear-gradient progress line: ${JSON.stringify(style)}`);
      ok(style.image.includes(style.color) && !style.image.includes(style.bg), `${id} progress line on primary uses ink (--on-act), not button fill: ${JSON.stringify(style)}`);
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

  await runner.check('Ctrl + mouse wheel (~1.13x/notch) and real Chromium touchpad pinch work on canvas, pictures, and graphs', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nopharos&theme=mordant&light=day#human-memory/n/Board.canvas`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cv .cv-node[data-node-id="n1"]');
    const cdp = await page.context().newCDPSession(page);
    const settleFrame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const pinchAt = async (x, y, scaleFactor) => {
      await page.evaluate(() => {
        window.__pinchLog = [];
        window.__pinchFn = (e) => window.__pinchLog.push(Number(e.deltaY.toFixed(2)));
        addEventListener('wheel', window.__pinchFn, { capture: true, passive: true });
      });
      await cdp.send('Input.synthesizePinchGesture', {
        x: Math.round(x), y: Math.round(y), scaleFactor, relativeSpeed: 40, gestureSourceType: 'mouse',
      });
      await settleFrame();
      return page.evaluate(() => {
        removeEventListener('wheel', window.__pinchFn, { capture: true });
        const dys = window.__pinchLog || [];
        const sum = dys.reduce((a, b) => a + b, 0);
        const max = dys.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
        const capped = dys.filter((d) => Math.abs(d * 0.009) > 0.12).length;
        return `events=${dys.length} sumDy=${sum.toFixed(1)} maxAbsDy=${max.toFixed(2)} capped=${capped}`;
      });
    };

    const getCanvasScale = () => page.evaluate(() => {
      const t = document.querySelector('.cv-stage')?.style.transform || '';
      const m = /scale\(([^)]+)\)/.exec(t);
      return m ? parseFloat(m[1]) : NaN;
    });
    const vpBox = await page.locator('.cv').boundingBox();
    const cx = vpBox.x + vpBox.width / 2, cy = vpBox.y + vpBox.height / 2;

    // 1. Real Ctrl + mouse wheel notch on canvas: capped to ~1.13x.
    const s0 = await getCanvasScale();
    ok(Number.isFinite(s0) && s0 > 0, `initial canvas scale: ${s0}`);
    await page.mouse.move(cx, cy);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    const s1 = await getCanvasScale();
    const rMouse = s1 / s0;
    ok(rMouse > 1.06 && rMouse < 1.20, `canvas Ctrl + mouse wheel notch should zoom ~1.13x, got ${rMouse.toFixed(3)}x`);

    // 2. Real Chromium touchpad pinch out (x2) and pinch in (x0.67) on canvas.
    const cInInfo = await pinchAt(cx, cy, 2);
    const s2 = await getCanvasScale();
    const rPinchIn = s2 / s1;
    ok(rPinchIn > 1.5 && rPinchIn < 2.3, `canvas Chromium pinch x2 should zoom responsively, got ${rPinchIn.toFixed(3)}x (${cInInfo})`);

    const cOutInfo = await pinchAt(cx, cy, 0.67);
    const s3 = await getCanvasScale();
    const rPinchOut = s3 / s2;
    ok(rPinchOut > 0.50 && rPinchOut < 0.82, `canvas Chromium pinch x0.67 should zoom out responsively, got ${rPinchOut.toFixed(3)}x (${cOutInfo})`);

    // 3. Pictures (plate.js): Ctrl + mouse wheel notch capped (~1.13x) and Chromium pinch x2 stays responsive.
    const plateBox = await page.evaluate(async () => {
      const { makePlate } = await import('/ui/reader/plate.js');
      const host = document.createElement('div');
      host.id = 'test-plate-host';
      host.style.cssText = 'position:fixed;inset:0;z-index:200;';
      document.body.append(host);
      const img = document.createElement('img');
      img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#888"/></svg>');
      img.width = 400; img.height = 300; img.dataset.drawn = '';
      document.body.append(img);
      await img.decode().catch(() => {});
      window.__testPlate = { plate: makePlate({ host, scale: () => 1, onClose: () => {} }), host, img };
      window.__testPlate.plate.show(img, { said: 'Engraving' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = host.querySelector('.near-stage').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const getPlateScale = () => page.evaluate(() => {
      const m = /scale\(([^)]+)\)/.exec(document.querySelector('#test-plate-host .near-pic')?.style.transform || '');
      return m ? parseFloat(m[1]) : NaN;
    });
    const p0 = await getPlateScale();
    await page.mouse.move(plateBox.x, plateBox.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    const p1 = await getPlateScale();
    const rPlateWheel = p1 / p0;
    ok(rPlateWheel > 1.06 && rPlateWheel < 1.20, `picture Ctrl + mouse wheel notch should zoom ~1.13x, got ${rPlateWheel.toFixed(3)}x`);

    const pInfo = await pinchAt(plateBox.x, plateBox.y, 2);
    const p2 = await getPlateScale();
    const rPlatePinch = p2 / p1;
    ok(rPlatePinch > 1.5 && rPlatePinch < 2.3, `picture Chromium pinch x2 should zoom responsively, got ${rPlatePinch.toFixed(3)}x (${pInfo})`);
    await page.evaluate(() => { window.__testPlate?.plate.destroy(); window.__testPlate?.host.remove(); window.__testPlate?.img.remove(); delete window.__testPlate; });

    // 4. Graph (Atlas): Ctrl + mouse wheel notch capped (~1.13x) and Chromium pinch x2 stays responsive.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nopharos&theme=mordant&light=day#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(document.querySelector('#graph-host iframe')?.contentWindow?.graph?.view?.()));
    await page.evaluate(() => new Promise((done) => {
      const win = document.querySelector('#graph-host iframe').contentWindow;
      win.requestAnimationFrame(() => win.requestAnimationFrame(done));
    }));
    const gBox = await page.locator('#graph-host iframe').boundingBox();
    const gx = gBox.x + gBox.width / 2, gy = gBox.y + gBox.height / 2;
    const getGraphScale = () => page.evaluate(() => document.querySelector('#graph-host iframe')?.contentWindow?.graph?.view?.()?.k ?? NaN);
    const g0 = await getGraphScale();
    await page.mouse.move(gx, gy);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    const g1 = await getGraphScale();
    const rGraphWheel = g1 / g0;
    ok(rGraphWheel > 1.06 && rGraphWheel < 1.20, `graph Ctrl + mouse wheel notch should zoom ~1.13x, got ${rGraphWheel.toFixed(3)}x (g0=${g0}, g1=${g1})`);

    await pinchAt(gx, gy, 2);
    const g2 = await getGraphScale();
    const rGraphPinch = g2 / g1;
    ok(rGraphPinch > 1.5 && rGraphPinch < 2.3, `graph Chromium pinch x2 should zoom responsively, got ${rGraphPinch.toFixed(3)}x (g1=${g1}, g2=${g2})`);

    await cdp.detach();
  });

  await runner.check('zero uncaught page errors', () => equal(errors, [], 'page errors'));
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop?.().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
