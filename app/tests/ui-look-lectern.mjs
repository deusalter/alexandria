#!/usr/bin/env node
// UI test: Settings → Look lectern & adaptive shelves (1 shelf for 11 real themes, 2 shelves for 30;
// standing plate & 1-col ledger for 5 real graphs, 2-col ledger for 20), fixed lectern, step-back undo,
// recent-first ordering, 2D arrow walking, and zero scrolling for the chooser at 1280x800.
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 45000 : 20000;
const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

let srv = null, browser = null;
try {
  srv = await startRealServer();
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('11 real themes use 1 shelf and 5 real graphs use 1 column; lectern stays fixed; no scroll needed for chooser at 1280x800', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.look-lectern .look-words');
    await page.waitForSelector('.set-graph-plate .sgp-art canvas.sgp-canvas');
    await page.waitForTimeout(250);

    const before = await page.evaluate(() => {
      const lec = document.querySelector('.look-lectern').getBoundingClientRect();
      const graphBlock = document.querySelector('.set-graph-block').getBoundingClientRect();
      const shelves = [...document.querySelectorAll('.look-shelf')];
      const cols = [...document.querySelectorAll('.set-graphs .sg-col')];
      return {
        tiers: document.querySelector('.look-case')?.dataset.tiers,
        shelfCounts: shelves.map((s) => s.querySelectorAll('.look').length),
        graphCols: document.querySelector('.set-graphs')?.dataset.cols,
        colCounts: cols.map((c) => c.querySelectorAll('.set-graph').length),
        lectern: { left: Math.round(lec.left), top: Math.round(lec.top), width: Math.round(lec.width) },
        chooserBottom: Math.round(graphBlock.bottom),
        viewportH: window.innerHeight,
        plateTitle: document.querySelector('.set-graph-plate .sgp-name')?.textContent?.trim(),
        lecternTitle: document.querySelector('.look-lectern b')?.textContent?.trim(),
      };
    });

    must(before.tiers === '1' && before.shelfCounts.length === 1 && before.shelfCounts[0] === 11, `expected 1 shelf of 11 real themes: ${JSON.stringify(before)}`);
    must(before.graphCols === '1' && before.colCounts.length === 1 && before.colCounts[0] === 5, `expected 1 column of 5 real graphs: ${JSON.stringify(before)}`);
    must(before.chooserBottom <= before.viewportH, `chooser extends below 1280x800 (${before.chooserBottom} > ${before.viewportH})`);
    must(before.lecternTitle === 'Progressive Proof', `expected Progressive Proof on lectern, got ${before.lecternTitle}`);
    must(before.plateTitle === 'Pixelfield', `expected Pixelfield on standing plate, got ${before.plateTitle}`);

    // Choose Mordant: lectern must stay in the exact same place, theme worn at once, one Step back undoes it.
    await page.locator('.look-case .look[data-id="mordant"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant');
    const afterPick = await page.evaluate(() => {
      const lec = document.querySelector('.look-lectern').getBoundingClientRect();
      return {
        left: Math.round(lec.left),
        top: Math.round(lec.top),
        width: Math.round(lec.width),
        title: document.querySelector('.look-lectern b')?.textContent?.trim(),
      };
    });
    must(
      Math.abs(afterPick.left - before.lectern.left) <= 1
        && Math.abs(afterPick.top - before.lectern.top) <= 1
        && Math.abs(afterPick.width - before.lectern.width) <= 1,
      `lectern moved on theme switch: ${JSON.stringify(before.lectern)} -> ${JSON.stringify(afterPick)}`,
    );
    must(afterPick.title === 'Mordant', `lectern title did not turn to Mordant: ${afterPick.title}`);

    // One step back (Backspace) undoes the theme change back to Proof.
    await page.keyboard.press('Backspace');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof');

    // Graph choice + one step back (Backspace) undoes it back to Pixelfield.
    await page.locator('.set-graphs .set-graph[data-id="planet"]').click();
    await page.waitForFunction(() => document.querySelector('.set-graph-plate .sgp-name')?.textContent?.trim() === 'Planet');
    await page.keyboard.press('Backspace');
    await page.waitForFunction(() => document.querySelector('.set-graph-plate .sgp-name')?.textContent?.trim() === 'Pixelfield');
  });

  await runner.check('recently used themes and graphs stand first on the next visit', async () => {
    await page.locator('.look-case .look[data-id="legenda"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'legenda');
    await page.locator('.set-graphs .set-graph[data-id="murmuration"]').click();
    await page.waitForFunction(() => document.querySelector('.set-graph-plate .sgp-name')?.textContent?.trim() === 'Murmuration');
    await page.waitForTimeout(200);

    // Re-open Settings → Look to verify recent-first snapshot on arrival.
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'domcontentloaded' });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.look-case .look');

    const firsts = await page.evaluate(() => ({
      firstTheme: document.querySelector('.look-case .look')?.dataset.id,
      hasThemeGap: Boolean(document.querySelector('.look-case .look-gap')),
      firstGraph: document.querySelector('.set-graphs .set-graph')?.dataset.id,
      hasGraphRecentEnd: Boolean(document.querySelector('.set-graphs .set-graph.recent-end')),
    }));
    must(firsts.firstTheme === 'legenda' && firsts.hasThemeGap, `recent theme should stand first before gap: ${JSON.stringify(firsts)}`);
    must(firsts.firstGraph === 'murmuration' && firsts.hasGraphRecentEnd, `recent graph should stand first above divider: ${JSON.stringify(firsts)}`);
  });

  await runner.check('30 themes and 20 graphs (test data only) use 2 balanced shelves and 2 ledger columns with 2D arrow walking and fit at 1280x800', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.look-case .look');

    // Register 19 test-only themes (total 30) and 15 test-only graphs (total 20) in memory, then re-open Settings → Look.
    await page.evaluate(async () => {
      const { registerTheme, themeOrder } = await import('/ui/js/themes.js');
      const { GRAPHS } = await import('/ui/js/places/graph.js');
      const extraThemes = [
        'Colophon', 'Mezzotint', 'Rubric', 'Vellum', 'Portolan', 'Drypoint', 'Folio', 'Aquatint',
        'Noctuary', 'Bifolium', 'Palimpsest', 'Lithograph', 'Verdigris', 'Pica', 'Intaglio',
        'Deckle', 'Cancellaresca', 'Chiaroscuro', 'Sanguine',
      ];
      for (const name of extraThemes) {
        const id = 'test-' + name.toLowerCase();
        if (!themeOrder.includes(id)) registerTheme({ id, name, conditions: ['day', 'night'], graph: 'celestial' });
      }
      const extraGraphs = [
        'Portolan', 'Herbarium', 'Score', 'Loom', 'Strata', 'Folio', 'Bathymetry', 'Orrery',
        'Woodcut', 'Ledger', 'Tapestry', 'Seismograph', 'Astrolabe', 'Tide Chart', 'Archipelago',
      ];
      for (const name of extraGraphs) {
        const id = 'test-' + name.toLowerCase().replace(/\s+/g, '');
        if (!GRAPHS[id]) GRAPHS[id] = { id, name, embed: true, url: () => 'graphs/planet/index.html?embed=1&hosted=1' };
      }
      const { redraw } = await import('/ui/js/router.js');
      redraw({ keepScroll: false });
    });
    await page.waitForFunction(() => document.querySelectorAll('.look-case .look').length === 30);

    const many = await page.evaluate(() => {
      const shelves = [...document.querySelectorAll('.look-shelf')];
      const cols = [...document.querySelectorAll('.set-graphs .sg-col')];
      const graphBlock = document.querySelector('.set-graph-block').getBoundingClientRect();
      return {
        tiers: document.querySelector('.look-case')?.dataset.tiers,
        shelfCounts: shelves.map((s) => s.querySelectorAll('.look').length),
        graphCols: document.querySelector('.set-graphs')?.dataset.cols,
        colCounts: cols.map((c) => c.querySelectorAll('.set-graph').length),
        chooserBottom: Math.round(graphBlock.bottom),
        viewportH: window.innerHeight,
      };
    });

    must(many.tiers === '2' && many.shelfCounts[0] === 15 && many.shelfCounts[1] === 15, `expected 2 shelves of 15+15: ${JSON.stringify(many)}`);
    must(many.graphCols === '2' && many.colCounts[0] === 10 && many.colCounts[1] === 10, `expected 2 columns of 10+10: ${JSON.stringify(many)}`);
    must(many.chooserBottom <= many.viewportH, `30/20 chooser extends below 1280x800 (${many.chooserBottom} > ${many.viewportH})`);

    // 2D arrow navigation across 2 theme shelves (ArrowDown jumps from upper shelf col 0 to lower shelf col 0)
    await page.locator('.look-case .look').first().focus();
    await page.keyboard.press('ArrowDown');
    const jumpedSpine = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.look-case .look')];
      return all.indexOf(document.activeElement);
    });
    must(jumpedSpine === 15, `ArrowDown from shelf 1 col 0 should land on shelf 2 col 0 (index 15), got ${jumpedSpine}`);

    // 2D arrow navigation across 2 graph columns (ArrowRight jumps from col 1 row 0 to col 2 row 0)
    await page.locator('.set-graphs .set-graph').first().focus();
    await page.keyboard.press('ArrowRight');
    const jumpedGraph = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.set-graphs .set-graph')];
      return all.indexOf(document.activeElement);
    });
    must(jumpedGraph === 10, `ArrowRight from col 1 row 0 should land on col 2 row 0 (index 10), got ${jumpedGraph}`);
  });

  await ctx.close();
  must(errors.length === 0, `page errors: ${errors.join('; ')}`);
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

runner.finish();
