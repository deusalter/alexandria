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
  nav,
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
    }, { title: 'The Return', body: ['The lighthouse keeper put away the lanterns.'] }],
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
    }, { title: 'New Year', body: ['The boats came home laden with the first herring of January.'] }],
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

  // Every check has a page of its own: it says nothing about what the one before it left behind, and does not wait for it.
  let page, ear, cdp;
  const open = async () => {
    await page?.close();
    page = await ctx.newPage();
    page.setDefaultTimeout(PATIENCE);
    ear = await listen(page);
    page.on('pageerror', e => errors.push(e.message));
    cdp = await ctx.newCDPSession(page);
    await cdp.send('Accessibility.enable');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`, { waitUntil: 'load' });
    await page.waitForSelector('#graph-host[data-state="ready"]', { state: 'attached', timeout: PATIENCE });
  };
  const check = (name, fn) => runner.check(name, async () => {
    await open();
    await fn();
    ok(await page.locator('.gc:not([hidden]), .gc-over').count() === 0, 'A card is left open');
  });

  /** Lets the picture draw a few frames of its own. */
  const drawn = () => page.evaluate(() => new Promise(done => {
    const w = document.querySelector('#graph-host iframe.graph-frame:not([hidden])').contentWindow;
    let n = 0;
    const next = () => (++n > 4 ? done() : w.requestAnimationFrame(next));
    next();
  }));
  /** Reads the page until it is as it should be, and still is some frames later: the picture is drawn after the card, so
      that nothing is in the way can be true only because nothing has moved yet. Gives back what stood there last. */
  const settled = async (read, good, given) => {
    const end = Date.now() + PATIENCE;
    for (;;) {
      let now = await page.evaluate(read, given);
      if (good(now)) { await drawn(); now = await page.evaluate(read, given); }
      if (good(now) || Date.now() > end) return now;
      await page.waitForTimeout(50);
    }
  };
  const name = async () => (await page.locator('.gc h2').textContent())?.trim();
  const another = (was, what) => waitForCondition(async () => { const now = await name(); return now && now !== was; }, what, PATIENCE);

  /** Walks from the thing whose card is open to one that has an `echoes` tie: into what a thing holds, or on to the next hub. */
  // Archived pairs also say echoes, but open the two pages. Here we need an ordinary tie.
  const findEcho = () => page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map((b, i) => ({ i, inside: b.dataset.inside || b.dataset.discovery, label: b.getAttribute('aria-label') || '' })).find(t => !t.inside && t.label.startsWith('echoes:')));
  const toEcho = async () => {
    let cross = await findEcho();
    for (let h = 0; h < 6 && !cross; h++) {
      const hasInside = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].findIndex(b => b.dataset.inside));
      if (hasInside >= 0) {
        const was = await name();
        for (let s = 0; s <= hasInside; s++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowRight');
        await another(was, 'Did not step into what ' + was + ' holds');
        cross = await findEcho();
        if (cross) break;
      }
      const was = await name();
      await page.keyboard.press('PageDown');
      await another(was, 'PageDown stayed on ' + was);
      cross = await findEcho();
    }
    ok(cross, 'Expected an echoes tie to follow in the real graph');
    return cross;
  };

  await check('Graph has one h1, hides decorative #graph-host from AX tree, and never traps Tab', async () => {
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

  await check('Arrows walk from a thing to its ties, into a link with why, across to the far end, and back', async () => {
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
    const cross = await toEcho();

    // Focus that cross-tie purely with ArrowDown presses
    for (let step = 0; step <= cross.i; step++) await page.keyboard.press('ArrowDown');
    const focusedTie = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    ok(focusedTie === cross.label, `Expected ArrowDown to focus "${cross.label}", got "${focusedTie}"`);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-node.png') });

    // ArrowRight follows the tie to the link card showing both ends and why
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.gc .gc-why');
    const linkState = await settled(() => {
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
    }, l => l.ghostIns === 0 && l.litIds.length === 2 && l.activeCls === 'gc-end');
    ok(linkState.ends.length === 2 && linkState.why, 'Link card missing ends or why: ' + JSON.stringify(linkState));
    ok(linkState.litIds.length === 2 && linkState.endIds.every(id => linkState.litIds.includes(id)), 'Lit tie ends in picture do not match card ends: ' + JSON.stringify(linkState));
    ok(linkState.ghostIns === 0, 'Ghost inscription stayed visible over Cloisonne link: ' + linkState.ghostIns);
    ok(linkState.activeCls === 'gc-end', 'Focus not on far end of link: ' + JSON.stringify(linkState));
    ok(linkState.said && linkState.said.includes(linkState.why), 'Why they are tied is not said: ' + JSON.stringify(linkState));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

    // ArrowRight on the far end walks onto that node
    const targetName = linkState.activeName;
    await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() === targetName, `Did not walk to ${targetName}`);

    // With a node card open and focus moved outside .gc, ArrowRight focuses its first tie (does not jump hubs)
    await page.evaluate(() => {
      const w = document.querySelector('.gfoot-which');
      (w?.getClientRects().length ? w : document.querySelector('.graph-stage')).focus();
    });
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

    // Esc closes the card and returns focus cleanly (not BODY and not inside hidden .gc)
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });
    const afterEsc = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      cls: document.activeElement?.className || '',
      role: document.activeElement?.getAttribute('role') || '',
      inCard: Boolean(document.activeElement?.closest('.gc')),
      whichVisible: Boolean(document.querySelector('.gfoot-which')?.getClientRects().length),
    }));
    const goodRest = afterEsc.whichVisible
      ? (afterEsc.tag === 'BUTTON' && afterEsc.cls.includes('gfoot-which'))
      : (afterEsc.cls.includes('graph-stage') && afterEsc.role === 'application');
    ok(goodRest && !afterEsc.inCard, 'Esc did not restore focus cleanly to graph rest target: ' + JSON.stringify(afterEsc));
  });

  await check('Arrow walk works across a discovery tie (.gc-over) without losing the trail', async () => {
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

    // The passages cannot take the focus: they are heard with Open, each once and with its book.
    const way = await page.evaluate(() => ({
      said: [...document.querySelectorAll('.gc-over a.main')].map(a => a.getAttribute('aria-description')).join(),
      seen: [...document.querySelectorAll('.gc-over .leaf')].map(l => ['.lf-words', '.lf-book', '.lf-chapter'].map(c => l.querySelector(c).textContent.trim())),
    }));
    ok(way.seen.length === 2 && way.seen.flat().every(w => w && way.said.split(w).length === 2), 'The passages are not heard: ' + JSON.stringify(way));
    way.last = way.seen.findIndex(l => way.said.endsWith(l.slice(1).join(', ')));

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
    const farBook = (await page.locator('.gc .gc-head .gc-kind').textContent())?.trim();
    ok(way.last >= 0 && farBook.startsWith(way.seen[way.last][1]), `The passage heard last is not the one → leads to: ${farBook}, ${JSON.stringify(way)}`);

    // From that passage straight to the other: heard the other way round, the far one last.
    const over = await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].findIndex(b => !b.dataset.inside && b.getAttribute('aria-label').startsWith('echoes: ')));
    if (over >= 0) {
      const names = await page.evaluate(i => { const b = document.querySelectorAll('.gc-ties button')[i]; b.focus(); return b.getAttribute('aria-label'); }, over);
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.gc-over a.main');
      const back = await page.evaluate(() => document.querySelector('.gc-over a.main').getAttribute('aria-description'));
      const other = way.seen[1 - way.last];
      ok(back.endsWith(other.slice(1).join(', ')) && names.includes(other[1]), 'From a passage to the other, heard: ' + JSON.stringify({ names, back }));
      await page.keyboard.press('ArrowLeft');
      await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() === farTitle, 'ArrowLeft did not come back to the passage');
    } else throw new Error('The passage is not tied to the other one: ' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.gc-ties button')].map(b => b.getAttribute('aria-label')))));

    // ArrowLeft from the far end still remembers the trail back to "Two benchmarks"
    await page.keyboard.press('ArrowLeft');
    await waitForCondition(async () => (await page.locator('.gc h2').textContent())?.trim() === 'Two benchmarks', 'Trail lost after crossing discovery tie');

    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });
  });

  await check('A screen reader hands the arrows over, and hears what a thing is, first and once', async () => {
    // The two pages of the discovery are here already: where they take more than a moment, the card says meanwhile why.
    await page.evaluate(async ids => { const { openChapter } = await import('/ui/js/archive.js'); for (const id of ids) await openChapter(id); }, [t1, t2]);
    await page.evaluate(() => document.querySelector('.graph-stage')?.focus());
    await ear.said();
    ear.kept.length = 0;
    const node = await ear.press('ArrowDown', { some: true });
    const thing = await name();
    ok(node.length === 1 && node[0].startsWith(thing + ', ') && node[0].endsWith('Open, button'), 'Heard at a thing: ' + JSON.stringify(node));
    const walk = [];
    for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'PageDown']) walk.push([key, await ear.press(key, { some: true })]);
    for (const [key, heard] of walk) ok(heard.length === 1 && !twice(heard).length, `${key} is not said once: ${JSON.stringify(heard)}`);
    ok(!ear.kept.length, 'Keys the screen reader would keep for itself: ' + ear.kept.join(' '));

    // Find says that there is nothing, once, however much more you write.
    await page.locator('.gfoot-find').focus();
    await ear.said();
    await page.keyboard.type('qzxv', { delay: 60 });
    const none = await ear.said({ quiet: 400 });
    ok(none.filter(l => l.includes('Nothing by that name')).length === 1, 'Heard when nothing is found: ' + JSON.stringify(none));
    await page.evaluate(() => { const w = document.querySelector('.gfoot-which'); (w?.getClientRects().length ? w : document.querySelector('.graph-stage'))?.focus(); }); // and not again when you come back to it
    await page.locator('.gfoot-find').focus();
    await ear.said();
    await page.keyboard.type('j');
    const still = await ear.said({ quiet: 400 });
    ok(!still.some(l => l.includes('Nothing by that name')), 'Heard again after coming back: ' + JSON.stringify(still));
    await page.keyboard.press('Escape');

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

    // A thing with more ties than are listed says so at the last of them, as the line under it does.
    const drawing = page.frames().find(x => x.url().includes('/graphs/'));
    await drawing.evaluate(() => {
      const to = i => ({ id: String(i), kind: 'cites', by: 'book', why: null, discovery: null, to: { id: 'x-' + i, title: 'Tide ' + i, kind: 'note', by: 'you' } });
      window.parent.postMessage({ type: 'graph.select', node: { id: 'x-0', title: 'Tides', kind: 'note', by: 'you', tied: 9, ties: [to(1), to(2)] } }, '*');
    });
    await page.waitForSelector('.gc-ties button >> text=Tide 2');
    await page.locator('.gc-ties button').first().focus();
    await ear.said();
    const last = await ear.press('ArrowDown');
    ok(last.length === 1 && last[0].includes('Tide 2') && last[0].split('and 7 more').length === 2, 'Heard at the last tie: ' + JSON.stringify(last));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });

    // Discovery opened externally while focus is at the foot of the graph moves focus into .gc-over and is heard;
    // pressing "sure" announces what would make it wrong and lets keyboard focus reach it.
    await page.locator('.gfoot-find').focus();
    await ear.said();
    await drawing.evaluate(() => {
      window.parent.postMessage({
        type: 'graph.link',
        link: {
          id: 'd-001',
          kind: 'bridges',
          by: 'claude',
          why: 'Both observers anchor their measurements to granite marks cut above the tide.',
          discovery: 'd-001',
          source: { id: 't-1:1', title: 'The Northern Soundings · Sounding Lead', kind: 'passage', by: 'book' },
          target: { id: 't-2:1', title: 'Salt Marsh Notes · Granite Skerries', kind: 'passage', by: 'book' },
        },
      }, '*');
    });
    await page.waitForSelector('.gc-over a.main');
    const fromFoot = await ear.said({ quiet: 400 });
    const footFocus = await page.evaluate(() => ({
      inOver: Boolean(document.activeElement?.closest('.gc-over')),
      activeText: document.activeElement?.textContent?.trim(),
    }));
    ok(footFocus.inOver && footFocus.activeText === 'Open', 'Discovery from .gfoot did not focus Open: ' + JSON.stringify(footFocus));
    ok(fromFoot.some(l => l.includes('Two benchmarks')), 'Discovery from .gfoot was silent: ' + JSON.stringify(fromFoot));

    const sureBtn = page.locator('.gc-over .th-sure');
    await sureBtn.focus();
    await ear.said();
    await page.keyboard.press('Enter');
    const doubtSaid = await ear.said({ quiet: 400 });
    const doubtState = await page.evaluate(() => {
      const btn = document.querySelector('.gc-over .th-sure');
      const d = document.querySelector('.gc-over .th-doubt');
      return {
        expanded: btn?.getAttribute('aria-expanded'),
        controls: btn?.getAttribute('aria-controls'),
        doubtId: d?.id,
        hidden: d?.hidden,
        tabIndex: d?.tabIndex,
      };
    });
    ok(doubtState.expanded === 'true' && !doubtState.hidden && doubtState.controls && doubtState.controls === doubtState.doubtId && doubtState.tabIndex === 0, 'Bad .th-doubt state: ' + JSON.stringify(doubtState));
    ok(doubtSaid.some(l => l.includes('If neither text mentions a datum.')), 'Opening .th-doubt was not heard: ' + JSON.stringify(doubtSaid));
    await page.keyboard.press('ArrowDown');
    const focusedDoubt = await page.evaluate(() => document.activeElement?.classList?.contains('th-doubt'));
    ok(focusedDoubt, 'ArrowDown from .th-sure did not reach .th-doubt');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gc[hidden]', { state: 'attached' });
  });

  for (const [label, gid] of [['Murmuration', 'murmuration'], ['Planet', 'planet']]) {
    await check(`Works across ${label} (Mordant night) too`, async () => {
      await page.evaluate(() => window.AX.setLight('night'));
      await nav.graph(page, label);
      await page.waitForSelector(`#graph-host[data-graph="${gid}"][data-state="ready"]`, { state: 'attached', timeout: PATIENCE });
      await page.evaluate(() => document.getElementById('main')?.focus());
      await page.keyboard.press('ArrowDown');
      await page.waitForSelector('.gc:not([hidden]) h2');
      // Step to an echoes cross-tie link so both ends light up beside .gc
      const cross = await toEcho();
      for (let s = 0; s <= cross.i; s++) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.gc .gc-why');
      const seen = await settled((g) => {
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
      }, s => s.match && !s.overlap.length, gid);
      ok(seen.match, `${label}: lit ends do not match card ends`);
      ok(seen.overlap.length === 0, `${label}: focus label runs under .gc card: ${JSON.stringify(seen.overlap)}`);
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
    });
  }

  ok(errors.length === 0, 'Page errors: ' + errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
