// Shared navigation check helper run across all five graphs (split into ui-graph-nav-a.mjs and ui-graph-nav-b.mjs):
// - single press on an openable >= 6 px item opens it directly (no lasting card);
// - Back restores the exact same graph, camera view/zoom, and briefly lights the opened item;
// - dragging > 4 px pans/turns without opening anything;
// - right-click and key `i` open the inspect card (ties and reasons);
// - double press on empty space zooms nearer;
// - wheel zooms continuously without a mid-zoom hard stop;
// - Escape unwinds Legend -> Find -> Inspect Card -> Whole view;
// - keyboard arrows take a thing, walk ties, and Enter opens it.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi, waitForCondition } from '../ui-harness.mjs';

const PATIENCE = process.env.CI ? 45000 : 15000;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const near = (a, b) => {
  const [p, q] = [a, b].map((v) => (JSON.stringify(v).match(/-?\d+(\.\d+)?(e-?\d+)?/g) || []).map(Number));
  return p.length > 0 && p.length === q.length && p.every((n, i) => Math.abs(n - q[i]) < 0.03 * Math.max(1, Math.abs(n)));
};

export async function runGraphNavSuite(graphs, { includeContract = false, includeKeyboard = false } = {}) {
  const runner = createRunner();
  const errors = [];
  let srv = null, browser = null;
  try {
    srv = await startRealServer();
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: 'The Northern Soundings',
        author: 'Clara Fenwick',
        year: '1894',
        chapters: [
          { title: 'Chapter 1. Benchmarks', body: ['Granite benchmarks cut above spring tide hold the sounding lead datum.'] },
          { title: 'Chapter 2. Lanterns', body: ['Harbour lanterns guide vessels past the outer shoal.'] },
        ],
      }),
      'soundings.epub',
    );
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: 'Harbour Datums',
        author: 'Arthur Venn',
        year: '1902',
        chapters: [
          { title: 'Chapter 1. Low Water', body: ['Every tide table rests on a granite benchmark and sounding lead mark.'] },
        ],
      }),
      'datums.epub',
    );
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: 'Tide Almanac',
        author: 'M. Hale',
        year: '1911',
        chapters: [
          { title: 'Chapter 1. Spring Tides', body: ['Spring tides reveal the lower stonework along the quay.'] },
        ],
      }),
      'almanac.epub',
    );
    const folders = ['Fieldnotes', 'Coast', 'Craft'];
    for (const folder of folders) {
      const dir = path.join(srv.archiveDir, 'memory', 'notes', folder);
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 1; i <= 5; i++) {
        const title = `${folder} Note ${i}`;
        fs.writeFileSync(path.join(dir, `${title}.md`), `# ${title}\n\nBenchmarks and soundings in ${folder}. Links to [[Fieldnotes Note 1]].\n`, 'utf8');
      }
    }

    browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(PATIENCE);
    page.on('pageerror', (e) => errors.push(e.message));

    const frameFor = (slug) => page.frames().find((f) => f.url().includes(`/graphs/${slug}/`) && !f.isDetached());

    const openGraph = async (label, slug) => {
      if (!page.url().includes('#graph') || !(await page.locator('.gfoot-which').count())) {
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`);
        await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
      }
      const cur = (await page.locator('.gfoot-which .gn').textContent().catch(() => ''))?.trim();
      if (cur !== label) {
        await page.click('.gfoot-which');
        await page.locator('.mind-menu').getByText(label, { exact: true }).click();
        await page.waitForFunction((x) => document.querySelector('.gfoot-which .gn')?.textContent?.trim() === x, label);
      }
      await waitForCondition(
        () =>
          page.evaluate((s) => {
            const host = document.querySelector('#graph-host');
            const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
            return host?.dataset.state === 'ready' && !!f && f.src.includes(`/${s}/`) && !!f.contentWindow?.graph?.resting?.();
          }, slug),
        `${slug} settled`,
        25000,
      );
    };

    const waitRest = async (slug, step = '') => {
      const f = frameFor(slug);
      must(f, `missing frame for ${slug} (${step})`);
      await f.waitForFunction(() => window.graph?.resting?.(), null, { timeout: PATIENCE }).catch(() => {
        throw new Error(`${slug}: did not rest at ${step}`);
      });
    };

    const frameOffset = () =>
      page.evaluate(() => {
        const r = document.querySelector('#graph-host iframe:not([hidden])').getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });

    const findOpenableSpot = async (slug) => {
      const f = frameFor(slug);
      const box = await frameOffset();
      const pt = await f.evaluate(() => {
        const g = window.ALEXANDRIA?.makeGraph?.({ nodes: 5000, seed: 1 });
        if (!g) return null;
        for (const preferType of ['work', 'note']) {
          for (let i = 0; i < g.nodes.length; i++) {
            const n = g.nodes[i];
            if (n.type !== preferType) continue;
            const p = window.graph.at(i);
            if (p && p[0] > 80 && p[0] < innerWidth - 80 && p[1] > 80 && p[1] < innerHeight - 100) {
              return { x: p[0], y: p[1], id: n.ref || n.id, label: n.label, i };
            }
          }
        }
        return null;
      });
      must(pt, `${slug}: no openable node found in viewport`);
      return { ...pt, px: Math.round(box.x + pt.x), py: Math.round(box.y + pt.y) };
    };

    for (const [label, slug] of graphs) {
      await runner.check(`${label}: wheel, drag > 4px, right-click & i card, Escape unwind, single press open, and Back restore`, async () => {
        await openGraph(label, slug);
        const f = frameFor(slug);
        const box = await frameOffset();
        const homeView = await f.evaluate(() => window.graph.view());

        // 1. Wheel zooms smoothly without a hard mid-zoom stop.
        const cx = Math.round(box.x + box.w * 0.5), cy = Math.round(box.y + box.h * 0.5);
        await page.mouse.move(cx, cy);
        for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -140);
        await waitForCondition(() => f.evaluate(() => window.graph.away()), `${slug}: wheel did not mark away`, 8000);
        await waitRest(slug, 'wheel-mid');
        const midView = await f.evaluate(() => window.graph.view());
        must(!near(midView, homeView), `${slug}: wheel did not zoom in`);
        for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -140);
        await waitRest(slug, 'wheel-deep');
        const deepView = await f.evaluate(() => window.graph.view());
        must(!near(deepView, midView), `${slug}: continued wheel hit a mid-zoom stop`);

        // 2. Escape unwinds from zoomed view back to whole view.
        await page.keyboard.press('Escape');
        await waitForCondition(() => f.evaluate(() => !window.graph.away()), `${slug}: Escape did not clear away`, 8000);
        await waitRest(slug, 'esc-whole');
        const afterEscWhole = await f.evaluate(() => window.graph.view());
        must(near(afterEscWhole, homeView), `${slug}: Escape from zoomed view did not return to whole view`);

        // 3. Drag > 4 px pans/turns and NEVER opens anything.
        const spot = await findOpenableSpot(slug);
        const beforeDragHash = await page.evaluate(() => location.hash);
        await page.mouse.move(spot.px, spot.py);
        await page.mouse.down();
        await page.mouse.move(spot.px + 36, spot.py + 22, { steps: 5 });
        await page.mouse.up();
        await waitRest(slug, 'after-drag');
        must((await page.evaluate(() => location.hash)) === beforeDragHash, `${slug}: drag > 4px navigated away`);
        must(!(await page.locator('.gc:not([hidden])').count()), `${slug}: drag > 4px opened card`);

        await page.keyboard.press('Escape');
        await waitForCondition(() => f.evaluate(() => !window.graph.away()), `${slug}: Escape after drag did not clear away`, 8000);
        await waitRest(slug, 'esc-after-drag');

        // 4. Right-click opens inspect card with ties/reasons without navigating away.
        const spot2 = await findOpenableSpot(slug);
        await page.mouse.click(spot2.px, spot2.py, { button: 'right' });
        await page.waitForSelector('.gc:not([hidden]) h2', { timeout: 10000 });
        must((await page.evaluate(() => location.hash)).startsWith('#graph'), `${slug}: right-click left graph`);

        // 5. Escape unwinds: Legend -> Find -> Inspect Card -> Whole.
        await page.waitForTimeout(760);
        await page.keyboard.press('l');
        await waitForCondition(() => f.evaluate(() => window.graph.legend()), `${slug}: legend opened`, 8000);
        await page.keyboard.press('Escape');
        await waitForCondition(() => f.evaluate(() => !window.graph.legend()), `${slug}: Escape closed legend`, 8000);
        must(await page.locator('.gc:not([hidden])').count(), `${slug}: Escape closed card while closing legend`);

        await page.waitForTimeout(760);
        await page.keyboard.press('/');
        await page.keyboard.type('Northern');
        await page.waitForSelector('.gfoot-hits button', { timeout: 8000 });
        await page.keyboard.press('Escape');
        must(!(await page.locator('.gfoot-hits').isVisible()), `${slug}: Escape closed Find`);
        must(await page.locator('.gc:not([hidden])').count(), `${slug}: Escape closed card while closing Find`);

        await page.keyboard.press('Escape');
        await waitForCondition(() => page.locator('.gc:not([hidden])').count().then((n) => n === 0), `${slug}: Escape closed card`, 8000);

        // 6. Key `i` opens inspect card and toggles it closed.
        await page.waitForTimeout(760);
        await page.keyboard.press('i');
        await page.waitForSelector('.gc:not([hidden]) h2', { timeout: 8000 });
        await page.waitForTimeout(760);
        await page.keyboard.press('i');
        await waitForCondition(() => page.locator('.gc:not([hidden])').count().then((n) => n === 0), `${slug}: second i closed card`, 8000);

        // 7. Double press on open space zooms nearer (skip Cloisonné where every pixel is a pane).
        await page.keyboard.press('0');
        await waitRest(slug, 'before-dbl');
        const beforeDbl = await f.evaluate(() => window.graph.view());
        if (slug !== 'cloisonne') {
          await page.mouse.dblclick(Math.round(box.x + 70), Math.round(box.y + 70));
          await waitRest(slug, 'after-dbl');
          const afterDbl = await f.evaluate(() => window.graph.view());
          must(!near(afterDbl, beforeDbl), `${slug}: double press on empty space did not zoom nearer`);
        }

        // 8. Single press on a >= 6px openable item opens directly, and Back restores exact view + briefly lights it.
        if (slug === 'pixelfield') {
          await page.keyboard.press('0');
          await waitRest(slug, 'return to the titled hills');
        }
        await page.mouse.move(cx, cy);
        await page.mouse.wheel(0, -180);
        await waitRest(slug, 'pre-open');
        let openSpot;
        if (slug === 'pixelfield') {
          // A book centre can be a sub-six-pixel dot. Its printed title is always readable.
          const title = await f.evaluate(() => window.__pf.titles().find(({ box: [l, t, r, b] }) =>
            l > 0 && t > 0 && r < innerWidth && b < innerHeight - 70));
          must(title, 'no book title visible for a direct press');
          const [l, t, r, b] = title.box;
          openSpot = { px: box.x + (l + r) / 2, py: box.y + (t + b) / 2 };
        } else openSpot = await findOpenableSpot(slug);
        const preOpenView = await f.evaluate(() => window.graph.view());
        await page.mouse.click(openSpot.px, openSpot.py);
        await waitForCondition(
          () => page.evaluate(() => /^#(reader|studio|human-memory)\b/.test(location.hash)),
          `${slug}: single press did not open target`,
          12000,
        );
        await page.goBack();
        await waitForCondition(
          () =>
            page.evaluate((s) => {
              const host = document.querySelector('#graph-host');
              const fr = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
              return location.hash.startsWith('#graph') && host?.dataset.state === 'ready' && !!fr && fr.src.includes(`/${s}/`);
            }, slug),
          `${slug}: Back did not return to same graph`,
          15000,
        );
        const restoredFrame = frameFor(slug);
        await waitForCondition(() => restoredFrame.evaluate(() => window.graph?.flashing?.() !== null), `${slug}: Back did not briefly light the opened item`, 8000);
        await waitRest(slug, 'post-back');
        const postBackView = await restoredFrame.evaluate(() => window.graph.view());
        must(near(postBackView, preOpenView), `${slug}: Back view ${JSON.stringify(postBackView)} !== pre-open ${JSON.stringify(preOpenView)}`);
        must(!(await page.locator('.gc:not([hidden])').count()), `${slug}: Back left a card open`);

        await page.keyboard.press('Escape');
        await page.keyboard.press('0');
        await waitRest(slug, 'cleanup');
      });
    }

    if (includeContract) {
      await runner.check('Hosted contract: < 6 px press zooms nearer instead of opening; >= 6 px opens with pre-approach view', async () => {
        const p2 = await ctx.newPage();
        await p2.goto(`${srv.baseUrl}/ui/graphs/hosted.js?hosted=1`);
        const res = await p2.evaluate(async () => {
          const { hosted } = await import('/ui/graphs/hosted.js');
          const sent = [], zooms = [];
          let curView = { x: 10, y: 20, z: 1.5 }, litNow = null;
          window.addEventListener('message', (e) => { if (e.data?.type?.startsWith('graph.')) sent.push(e.data); });
          const api = hosted({
            graph: { nodes: [{ id: 'w-1', type: 'work', label: 'Walden', provenance: 'book', cluster: 0 }], edges: [], clusters: [] },
            sched: { isResting: () => true, wake() {} },
            choose() {},
            chooseLink() {},
            light: (s) => { litNow = s ? [...s] : null; },
            bring() {},
            at: () => [200, 150],
            view: () => ({ ...curView }),
            giveBack: (v) => { curView = { ...v }; },
            restore: (v) => { curView = { ...v }; },
            move() {},
            zoom: (f) => { curView.z *= f; zooms.push(['center', f]); },
            zoomAt: (f, x, y) => { curView.z *= f; zooms.push(['at', f, x, y]); },
            whole: () => { curView = { x: 0, y: 0, z: 1 }; },
            pickLink: () => -1,
          });
          api.pressed(0, 200, 150, { size: 5.2 });
          await new Promise((r) => setTimeout(r, 30));
          const openAfterTiny = sent.filter((m) => m.type === 'graph.open').length;
          const zoomAfterTiny = zooms.slice();
          const beforeOpen = { ...curView };
          api.pressed(0, 200, 150, { size: 8 });
          await new Promise((r) => setTimeout(r, 30));
          const openMsg = sent.find((m) => m.type === 'graph.open');
          window.postMessage({ type: 'graph.control', op: 'restore', view: beforeOpen, away: true, flashId: 'w-1' }, location.origin);
          await new Promise((r) => setTimeout(r, 30));
          return { openAfterTiny, zoomAfterTiny, openMsg, restoredView: curView, litNow, flashing: window.graph.flashing() };
        });
        await p2.close();
        must(res.openAfterTiny === 0, `< 6 px press opened item: ${JSON.stringify(res)}`);
        must(res.zoomAfterTiny.length === 1 && res.zoomAfterTiny[0][0] === 'at', `< 6 px press did not zoomAt pointer: ${JSON.stringify(res.zoomAfterTiny)}`);
        must(res.openMsg?.id === 'w-1' && res.openMsg?.view?.z > 2, `>= 6 px press did not emit graph.open with saved view: ${JSON.stringify(res.openMsg)}`);
        must(res.flashing === 'w-1' && res.litNow?.includes(0), `restore did not flash opened item: ${JSON.stringify(res)}`);
      });
    }

    if (includeKeyboard) {
      await runner.check('Keyboard arrows take a thing, walk ties, and Enter opens directly', async () => {
        await openGraph('Uranographia', 'celestial');
        await page.evaluate(() => document.getElementById('main')?.focus());
        await page.keyboard.press('ArrowDown');
        await page.waitForSelector('.gc:not([hidden]) h2', { timeout: 10000 });
        await page.keyboard.press('Enter');
        await waitForCondition(
          () => page.evaluate(() => /^#(reader|studio|human-memory)\b/.test(location.hash)),
          'Enter from keyboard walk did not open item',
          10000,
        );
        await page.goBack();
        await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
      });
    }

    must(errors.length === 0, `page errors: ${errors.join('; ')}`);
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  return runner.finish();
}
