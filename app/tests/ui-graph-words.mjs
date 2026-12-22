#!/usr/bin/env node
// UI test: walking the five graphs in words by keyboard arrows alone (core 5 / #256).
// Verifies no iframe Tab trap, single h1, polite #say announcements, arrow walk across
// nodes -> ties -> link (with why) -> far end -> back, PageDown across hubs, and Esc focus return.
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 40000 : 15000;
const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const errors = [];
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  // Two books sharing distinctive words so the real graph builds cross-book `echoes` ties with `why`.
  await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'The Northern Soundings',
    author: 'Clara Fenwick',
    year: '1894',
    chapters: [{
      title: 'On Benchmarks',
      body: [
        'Every coast begins with a hydrographer benchmark cut into granite skerries above the highest spring tide, where salt cannot blur the plumbline.',
        'Surveyors logged every sounding lead mark and shoal fathom beside the tide table in pencil.',
      ],
    }],
  }), 'northern-soundings.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Letters from the Salt Marsh',
    author: 'Thomas Aldridge',
    year: '1908',
    chapters: [{
      title: 'Winter Tides',
      body: [
        'A conscientious hydrographer checks the granite skerries benchmark and plumbline before measuring each shoal fathom at low water.',
        'Our tide table held white paper and a pencil sounding beside the outer shoal.',
      ],
    }],
  }), 'salt-marsh.epub');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', e => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Accessibility.enable');

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`, { waitUntil: 'load' });
  await page.waitForSelector('#graph-host[data-state="ready"]', { state: 'attached', timeout: PATIENCE });

  await runner.check('Graph has one h1, hides decorative #graph-host from AX tree, and never traps Tab', async () => {
    const ax = await cdp.send('Accessibility.getFullAXTree');
    const h1s = (ax.nodes || []).filter(n => !n.ignored && n.role?.value === 'heading' && (n.properties || []).some(p => p.name === 'level' && p.value?.value === 1));
    ok(h1s.length === 1 && h1s[0].name?.value === 'Graph', `Expected 1 Graph h1, got ${JSON.stringify(h1s.map(h => h.name?.value))}`);

    const hiddenHost = await page.evaluate(() => ({
      hostHidden: document.getElementById('graph-host')?.getAttribute('aria-hidden'),
      frameTab: document.querySelector('#graph-host iframe.graph-frame')?.getAttribute('tabindex'),
    }));
    ok(hiddenHost.hostHidden === 'true' && hiddenHost.frameTab === '-1', 'Graph host/iframe exposed to Tab/AX: ' + JSON.stringify(hiddenHost));

    await page.evaluate(() => document.getElementById('main')?.focus());
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press('Tab');
      const tag = await page.evaluate(() => document.activeElement?.tagName);
      ok(tag !== 'IFRAME', `Tab landed on IFRAME at step ${i}`);
    }
  });

  await runner.check('Arrows walk from a thing to its ties, into a link with why, across to the far end, and back', async () => {
    await page.evaluate(() => document.getElementById('main')?.focus());
    // 1. ArrowDown starts at the first hub/book, lights it up, opens .gc, focuses Open, announces in #say
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.gc:not([hidden]) h2');
    const first = await page.evaluate(() => ({
      title: document.querySelector('.gc h2')?.textContent?.trim(),
      active: document.activeElement?.textContent?.trim(),
      said: document.getElementById('say')?.textContent?.trim(),
      ties: [...document.querySelectorAll('.gc-ties button')].map(b => ({ label: b.getAttribute('aria-label'), inside: b.dataset.inside })),
    }));
    ok(first.title && first.active === 'Open', 'Did not open and focus node card: ' + JSON.stringify(first));
    ok(first.said && first.said.includes(first.title), 'Node not announced in #say: ' + JSON.stringify(first));
    ok(first.ties.length > 0 && first.ties.every(t => t.label && t.label.includes(':')), 'Tie buttons missing full aria-label: ' + JSON.stringify(first.ties));

    // 2. Walk down to a tie and follow it with ArrowRight (if first node only has `holds`, step into its chapter to find a cross-tie `echoes`)
    let linkFound = false;
    const findCrossTie = async () => {
      const ties = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map((b, i) => ({ i, inside: b.dataset.inside, label: b.getAttribute('aria-label') })));
      return ties.find(t => !t.inside);
    };
    let cross = await findCrossTie();
    if (!cross) {
      // Step into first contained chapter via ArrowDown -> ArrowRight
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await waitForCondition(async () => (await page.locator('.gc h2').textContent()) !== first.title, 'Did not step into contained node');
      cross = await findCrossTie();
    }
    ok(cross, 'Expected a cross-tie (echoes) to follow in the real graph');

    // Focus that cross-tie purely with ArrowDown presses
    for (let step = 0; step <= cross.i; step++) await page.keyboard.press('ArrowDown');
    const focusedTie = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    ok(focusedTie === cross.label, `Expected ArrowDown to focus "${cross.label}", got "${focusedTie}"`);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-node.png') });

    // ArrowRight follows the tie to the link card showing both ends and why
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.gc .gc-why');
    await page.waitForTimeout(150);
    const linkState = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const doc = f?.contentDocument;
      const lit = f?.contentWindow?.graph?.lit?.() || [];
      const ghostIns = doc ? [...doc.querySelectorAll('#ins .ins:not(.pin)')].filter(el => el.classList.contains('on') && el.style.visibility !== 'hidden').length : -1;
      return {
        ends: [...document.querySelectorAll('.gc-end .gc-name')].map(e => e.textContent.trim()),
        endIds: [...document.querySelectorAll('.gc-end')].map(e => e.dataset.id),
        why: document.querySelector('.gc-why')?.textContent?.trim(),
        activeCls: document.activeElement?.className,
        activeName: document.activeElement?.querySelector('.gc-name')?.textContent?.trim(),
        said: document.getElementById('say')?.textContent?.trim(),
        litIds: lit.map(x => x.id),
        ghostIns,
      };
    });
    ok(linkState.ends.length === 2 && linkState.why, 'Link card missing ends or why: ' + JSON.stringify(linkState));
    ok(linkState.litIds.length === 2 && linkState.endIds.every(id => linkState.litIds.includes(id)), 'Lit tie ends in picture do not match card ends: ' + JSON.stringify(linkState));
    ok(linkState.ghostIns === 0, 'Ghost inscription stayed visible over Cloisonne link: ' + linkState.ghostIns);
    ok(linkState.activeCls === 'gc-end', 'Focus not on far end of link: ' + JSON.stringify(linkState));
    ok(linkState.said && linkState.said.includes(linkState.why), 'Link reason not announced in #say: ' + JSON.stringify(linkState));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    linkFound = true;
    ok(linkFound, 'Did not reach link card');

    // ArrowRight on the far end walks onto that node
    const targetName = linkState.activeName;
    await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() === targetName, `Did not walk to ${targetName}`);

    // ArrowLeft steps cleanly back to the previous node
    await page.keyboard.press('ArrowLeft');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() !== targetName, 'ArrowLeft did not step back');

    // PageDown moves to another hub
    const beforeHub = (await page.locator('.gc h2').textContent())?.trim();
    await page.keyboard.press('PageDown');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() !== beforeHub, 'PageDown did not move to next hub');

    // Esc closes the card and returns focus cleanly (not BODY)
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });
    const afterEsc = await page.evaluate(() => ({ tag: document.activeElement?.tagName, cls: document.activeElement?.className }));
    ok(afterEsc.tag === 'BUTTON' && afterEsc.cls.includes('gfoot-which'), 'Esc did not restore focus to graph foot button: ' + JSON.stringify(afterEsc));
  });

  await runner.check('Works across Murmuration and Planet (Mordant night) too', async () => {
    await page.evaluate(() => window.AX.setLight('night'));
    for (const [label, gid] of [['Murmuration', 'murmuration'], ['Planet', 'planet']]) {
      await page.click('.gfoot-which');
      await page.click(`.mind-menu >> text=${label}`);
      await page.waitForSelector(`#graph-host[data-graph="${gid}"][data-state="ready"]`, { state: 'attached', timeout: PATIENCE });
      await page.evaluate(() => document.getElementById('main')?.focus());
      await page.keyboard.press('ArrowDown');
      await page.waitForSelector('.gc:not([hidden]) h2');
      // Step to a cross-tie link so both ends light up
      const ties = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map((b, i) => ({ i, inside: b.dataset.inside })));
      let cross = ties.find(t => !t.inside);
      if (!cross) {
        const was = (await page.locator('.gc h2').textContent())?.trim();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowRight');
        await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() !== was, `${label}: did not step into chapter`);
        const chTies = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map((b, i) => ({ i, inside: b.dataset.inside })));
        cross = chTies.find(t => !t.inside);
      }
      ok(cross, `${label}: expected a cross-tie`);
      for (let s = 0; s <= cross.i; s++) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.gc .gc-why');
      await page.waitForTimeout(300);
      const match = await page.evaluate(() => {
        const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
        const litIds = (f?.contentWindow?.graph?.lit?.() || []).map(x => x.id);
        const endIds = [...document.querySelectorAll('.gc-end')].map(e => e.dataset.id);
        return litIds.length === 2 && endIds.every(id => litIds.includes(id));
      });
      ok(match, `${label}: lit ends do not match card ends`);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, `-${gid}-night.png`) });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.gc[hidden]', { state: 'attached' });
    }
  });

  ok(errors.length === 0, 'Page errors: ' + errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
