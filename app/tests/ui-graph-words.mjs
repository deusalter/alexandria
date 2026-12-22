#!/usr/bin/env node
// UI test: walking the five graphs in words by keyboard arrows alone (core 5 / #256).
// Verifies no iframe Tab trap, single h1, polite #say announcements, arrow walk across
// nodes -> ties -> link (with why) -> far end -> back, PageDown across hubs, and Esc focus return.
import fs from 'node:fs/promises';
import path from 'node:path';
import { EAR, listen, twice } from './ear.mjs';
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
  const imp1 = await importEpubApi(srv.baseUrl, createSampleEpub({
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
  const imp2 = await importEpubApi(srv.baseUrl, createSampleEpub({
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

  // Add a real discovery tying paragraph 1 of each chapter so the graph carries a discovery edge (.gc-over).
  const t1 = imp1.texts[0], t2 = imp2.texts[0];
  await fs.mkdir(path.join(srv.archiveDir, 'discoveries'), { recursive: true });
  await fs.writeFile(path.join(srv.archiveDir, 'discoveries', 'd-001.json'), JSON.stringify({
    id: 'd-001',
    date: '2026-12-01',
    agent: 'claude',
    title: 'Two benchmarks',
    kind: 'resonance',
    thesis: 'Both observers anchor their measurements to granite marks cut above the tide.',
    explanation: 'Each opens with a physical datum cut into coastal rock.',
    strength: 0.9,
    status: 'kept',
    wrongIf: 'If neither text mentions a datum.',
    nodes: [
      { ref: `${t1}:1`, start: 0, end: 52, quote: 'Every coast begins with a hydrographer benchmark cut' },
      { ref: `${t2}:1`, start: 0, end: 54, quote: 'A conscientious hydrographer checks the granite skerries' },
    ],
    motifs: [],
  }, null, 2));

  browser = await launchBrowser({ args: EAR });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  const ear = await listen(page);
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
      ties: [...document.querySelectorAll('.gc-ties button')].map(b => ({ label: b.getAttribute('aria-label'), inside: b.dataset.inside })),
    }));
    ok(first.title && first.active === 'Open', 'Did not open and focus node card: ' + JSON.stringify(first));
    ok(first.ties.length > 0 && first.ties.every(t => t.label && t.label.includes(':')), 'Tie buttons missing full aria-label: ' + JSON.stringify(first.ties));

    // 2. Walk down to a tie and follow it with ArrowRight (if first node only has `holds`, step into its chapter to find a cross-tie `echoes`)
    let linkFound = false;
    const findCrossTie = async () => {
      const ties = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map((b, i) => ({ i, inside: b.dataset.inside, label: b.getAttribute('aria-label') || '' })));
      return ties.find(t => !t.inside && t.label.startsWith('echoes:'));
    };
    let cross = await findCrossTie();
    if (!cross) {
      // Find a book hub, then step into its chapter where the echoes tie lives
      for (let h = 0; h < 6 && !cross; h++) {
        const hasInside = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].findIndex(b => b.dataset.inside));
        if (hasInside >= 0) {
          const wasTitle = (await page.locator('.gc h2').textContent())?.trim();
          for (let s = 0; s <= hasInside; s++) await page.keyboard.press('ArrowDown');
          await page.keyboard.press('ArrowRight');
          await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() !== wasTitle, 'Did not step into contained node');
          cross = await findCrossTie();
          if (cross) break;
        }
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(80);
        cross = await findCrossTie();
      }
    }
    ok(cross, 'Expected an echoes cross-tie to follow in the real graph');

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
        said: document.activeElement?.closest('[role="group"]')?.getAttribute('aria-label'),
        litIds: lit.map(x => x.id),
        ghostIns,
      };
    });
    ok(linkState.ends.length === 2 && linkState.why, 'Link card missing ends or why: ' + JSON.stringify(linkState));
    ok(linkState.litIds.length === 2 && linkState.endIds.every(id => linkState.litIds.includes(id)), 'Lit tie ends in picture do not match card ends: ' + JSON.stringify(linkState));
    ok(linkState.ghostIns === 0, 'Ghost inscription stayed visible over Cloisonne link: ' + linkState.ghostIns);
    ok(linkState.activeCls === 'gc-end', 'Focus not on far end of link: ' + JSON.stringify(linkState));
    ok(linkState.said && linkState.said.includes(linkState.why), 'Why they are tied is not said: ' + JSON.stringify(linkState));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    linkFound = true;
    ok(linkFound, 'Did not reach link card');

    // ArrowRight on the far end walks onto that node
    const targetName = linkState.activeName;
    await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() === targetName, `Did not walk to ${targetName}`);

    // With a node card open and focus moved outside .gc, ArrowRight focuses its first tie (does not jump hubs)
    await page.locator('.gfoot-which').focus();
    await page.keyboard.press('ArrowRight');
    const afterOutsideRight = await page.evaluate(() => ({
      title: document.querySelector('.gc h2')?.textContent?.trim(),
      inTies: !!document.activeElement?.closest?.('.gc-ties'),
    }));
    ok(afterOutsideRight.title === targetName && afterOutsideRight.inTies, 'ArrowRight with focus outside card jumped away: ' + JSON.stringify(afterOutsideRight));

    // ArrowLeft from a tie returns to Open, then ArrowLeft steps cleanly back to the previous node
    await page.keyboard.press('ArrowLeft');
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

  await runner.check('Arrow walk works across a discovery tie (.gc-over) without losing the trail', async () => {
    // Walk from the first book -> its chapter -> its discovery tie (which opens .gc-over and hides .gc)
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.gc:not([hidden]) h2');
    // Reach the discovery node "Two benchmarks" via Find or PageDown
    let foundDisc = false;
    for (let i = 0; i < 12; i++) {
      const h2 = (await page.locator('.gc h2').textContent())?.trim();
      if (h2 === 'Two benchmarks') { foundDisc = true; break; }
      await page.keyboard.press('PageDown');
      await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() !== h2, 'PageDown stuck');
    }
    ok(foundDisc, 'Could not reach discovery node "Two benchmarks" via PageDown');
    // Step into a passage tied to the discovery, then follow the discovery tie between the two passages
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.gc-over');
    // .gc is now hidden while .gc-over is visible: ArrowDown/ArrowUp must stay inside .gc-over
    await page.keyboard.press('ArrowDown');
    const inOver = await page.evaluate(() => ({
      overOpen: !!document.querySelector('.gc-over'),
      activeInOver: !!document.activeElement?.closest?.('.gc-over'),
    }));
    ok(inOver.overOpen && inOver.activeInOver, 'ArrowDown inside discovery overlay escaped or closed it: ' + JSON.stringify(inOver));

    // ArrowLeft on .gc-over steps back cleanly to "Two benchmarks" (closing .gc-over)
    await page.keyboard.press('ArrowLeft');
    await waitForCondition(async () => !await page.locator('.gc-over').count() && (await page.locator('.gc h2').textContent())?.trim() === 'Two benchmarks', 'ArrowLeft from .gc-over did not step back to Two benchmarks');

    // Follow the discovery tie again, then ArrowRight crosses to the far end node
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.gc-over');
    await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => !await page.locator('.gc-over').count() && (await page.locator('.gc:not([hidden]) h2').count()) === 1, 'ArrowRight from .gc-over did not cross to far end');
    const farTitle = (await page.locator('.gc h2').textContent())?.trim();
    ok(farTitle && farTitle !== 'Two benchmarks', 'ArrowRight from .gc-over stayed on same node: ' + farTitle);

    // ArrowLeft from the far end still remembers the trail back to "Two benchmarks"
    await page.keyboard.press('ArrowLeft');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() === 'Two benchmarks', 'Trail lost after crossing discovery tie');

    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });
  });

  await runner.check('A screen reader hands the arrows over, and hears what a thing is, first and once', async () => {
    await page.locator('.gfoot-which').focus();
    await ear.said();
    ear.kept.length = 0;
    const node = await ear.press('ArrowDown');
    const name = (await page.locator('.gc h2').textContent()).trim();
    ok(node.length === 1 && node[0].startsWith(name + ', ') && node[0].endsWith('Open, button'), 'Heard at a thing: ' + JSON.stringify(node));
    const walk = [];
    for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'PageDown']) walk.push([key, await ear.press(key)]);
    for (const [key, heard] of walk) ok(heard.length === 1 && !twice(heard).length, `${key} is not said once: ${JSON.stringify(heard)}`);
    ok(!ear.kept.length, 'Keys the screen reader would keep for itself: ' + ear.kept.join(' '));

    // Chosen while you are somewhere else, it is announced, both ends and why, and the focus stays.
    await page.locator('#to-search').focus();
    await ear.said();
    const id = await page.evaluate(() => {
      const w = document.querySelector('#graph-host iframe.graph-frame').contentWindow;
      const n = document.querySelector('.gc-ties button').dataset.toId;
      w.postMessage({ type: 'graph.control', op: 'go', id: n }, '*');
      return n;
    });
    const away = await ear.said({ quiet: 400 });
    ok(id && away.length === 1 && away[0].startsWith('¶ '), 'Heard from elsewhere: ' + JSON.stringify(away));
    ok(await page.evaluate(() => document.activeElement.id === 'to-search'), 'The focus was taken');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });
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
      // Step to an echoes cross-tie link so both ends light up beside .gc
      const findEcho = () => page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map((b, i) => ({ i, inside: b.dataset.inside, label: b.getAttribute('aria-label') || '' })).find(t => !t.inside && t.label.startsWith('echoes:')));
      let cross = await findEcho();
      for (let h = 0; h < 6 && !cross; h++) {
        const hasInside = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].findIndex(b => b.dataset.inside));
        if (hasInside >= 0) {
          const was = (await page.locator('.gc h2').textContent())?.trim();
          for (let s = 0; s <= hasInside; s++) await page.keyboard.press('ArrowDown');
          await page.keyboard.press('ArrowRight');
          await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() !== was, `${label}: did not step into chapter`);
          cross = await findEcho();
          if (cross) break;
        }
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(80);
        cross = await findEcho();
      }
      ok(cross, `${label}: expected an echoes cross-tie`);
      for (let s = 0; s <= cross.i; s++) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.gc .gc-why');
      await page.waitForTimeout(300);
      const check = await page.evaluate((g) => {
        const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
        const litIds = (f?.contentWindow?.graph?.lit?.() || []).map(x => x.id);
        const endIds = [...document.querySelectorAll('.gc-end')].map(e => e.dataset.id);
        const overlap = [];
        if (g === 'planet' && f?.contentDocument) {
          const fr = f.getBoundingClientRect();
          const cr = document.querySelector('.gc')?.getBoundingClientRect();
          if (cr) {
            for (const lb of f.contentDocument.querySelectorAll('#labels .lb.focus')) {
              const st = f.contentWindow.getComputedStyle(lb);
              if (st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
              const r = lb.getBoundingClientRect();
              const L = fr.left + r.left, R = fr.left + r.right, T = fr.top + r.top, B = fr.top + r.bottom;
              if (L < cr.right && R > cr.left && T < cr.bottom && B > cr.top) overlap.push({ text: lb.textContent.trim(), R, cardLeft: cr.left });
            }
          }
        }
        return { match: litIds.length === 2 && endIds.every(id => litIds.includes(id)), overlap };
      }, gid);
      ok(check.match, `${label}: lit ends do not match card ends`);
      ok(check.overlap.length === 0, `${label}: focus label runs under .gc card: ${JSON.stringify(check.overlap)}`);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, `-${gid}-night.png`) });
      if (gid === 'planet') {
        // Names may stand in all of the room there is once the window is larger, without choosing anything again.
        const across = () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          return Math.max(0, ...[...f.contentDocument.querySelectorAll('#labels .lb')].filter(lb => f.contentWindow.getComputedStyle(lb).visibility !== 'hidden' && parseFloat(f.contentWindow.getComputedStyle(lb).opacity) > 0.05).map(lb => lb.getBoundingClientRect().right));
        });
        await page.setViewportSize({ width: 1920, height: 1000 });
        const edge = await page.evaluate(() => document.querySelector('.gc').getBoundingClientRect().left);
        await waitForCondition(async () => { const x = await across(); return x > 912 && x <= edge; }, 'Planet: names keep to the old, smaller room', PATIENCE);
        await page.setViewportSize({ width: 1280, height: 800 });
      }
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
