// History, one page for what were two: the days you wrote on as a calendar, the versions you named in the same line, and the
// page as it stood beside them.
import { equal, openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;
const BOOK = { title: 'Long Tide', parts: [], chapters: [{ n: 1, title: 'Low Water', text: 'The stake stood clear.\n' }] };
const day = (d, written) => ({ day: d, written, out: 0 });
const DAYS = [day('2026-11-02', 1200), day('2026-11-04', 300), day('2026-11-12', 60), day('2026-12-01', 700)];

// A version kept with the words it had then, and shown as kept on an earlier day.
async function archive() {
  const a = await t.archive(BOOK);
  await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Before the gulls' });
  const { manuscript, texts } = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  await a.api('PUT', `/api/manuscripts/${manuscript.id}/chapters/1`, { text: 'The stake stood clear.\n\nThe gulls came back.\n', expectedRev: texts['01'].rev });
  return a;
}
async function open(a, hash) {
  const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
  await p.route('**/days', (r) => r.fulfill({ json: { today: '2026-12-22', words: 2260, before: 0, days: DAYS, target: null } }));
  await p.route(/\/versions$/, async (r) => {
    if (r.request().method() !== 'GET') return r.continue();
    const got = await r.fetch();
    await r.fulfill({ response: got, json: (await got.json()).map((v) => (v.name ? { ...v, at: '2026-11-04T10:00:00' } : v)) });
  });
  await p.goto(`${a.base}/ui/index.html?nav=left&theme=proof&light=night&nohint#studio/${t.MS}/${hash}`, { timeout: 45000 });
  return p;
}
const chosen = (p) => p.evaluate(() => document.querySelector('.ht-list [aria-selected=true]')?.getAttribute('aria-label'));
const here = (p) => p.waitForSelector('.desk-panel.history:not([hidden]) .ht-list [aria-selected=true]', { timeout: 20000 });

await check('the days stand newest first, and a version you named stands among them by its name', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  equal(await p.evaluate(() => location.hash), `#studio/${t.MS}/history`);
  const all = await p.$$eval('.ht-list [role=option]', (l) => l.map((x) => x.getAttribute('aria-label')));
  ok(all.some((x) => /^Before the gulls, 4 November/.test(x)), `the named version: ${all.join(' | ')}`);
  ok(all.indexOf('1 December 2026, 700 written') < all.findIndex((x) => x.startsWith('2 November')), 'newest week first');
  equal(await p.$$eval('.ht-month', (l) => l.map((x) => x.textContent.replace(/ \d{4}$/, ''))).then((l) => l.includes('November')), true);
});

await check('a chosen version shows what has changed since, brings a chapter back, and Undo takes that away again', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  await p.click('.ht-named:has-text("Before the gulls")');
  await p.waitForSelector('.desk-then:not([hidden]) ins');
  ok((await p.textContent('.desk-then ins')).includes('The gulls came back.'), 'what was put in since is marked');
  await p.click('.desk-panel.history .pp-foot button:text-is("Bring back")');
  await p.waitForFunction(() => !AX.state.page.view.state.doc.toString().includes('gulls'));
  await p.click('.read-foot button:text-is("Undo"), button:text-is("Undo")');
  await p.waitForFunction(() => AX.state.page.view.state.doc.toString().includes('The gulls came back.'));
});

await check('by keyboard: Left and Right a day, Up and Down a week, Enter into the page and Escape back to the writing', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  await p.focus('.ht-list');
  await p.keyboard.press('Home');
  const newest = await chosen(p);
  await p.keyboard.press('ArrowLeft');
  ok((await chosen(p)) !== newest, 'Left goes back');
  await p.keyboard.press('ArrowRight');
  equal(await chosen(p), newest, 'Right comes on again');
  await p.keyboard.press('End');
  equal(await chosen(p), '2 November 2026, 1,200 written');
  await p.keyboard.press('ArrowUp');
  ok((await chosen(p)) !== '2 November 2026, 1,200 written', 'Up is a later week');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.desk-panel.history', { state: 'hidden' });
  await p.waitForFunction((id) => location.hash === `#studio/${id}/01`, t.MS);
});

await check('the old addresses and the old keys lead here', async () => {
  const a = await archive();
  for (const old of ['days', 'versions']) {
    const p = await open(a, old);
    await here(p);
    equal(await p.evaluate(() => location.hash), `#studio/${t.MS}/history`, old);
  }
  const p = await open(a, '01');
  await p.waitForSelector('.writing-page .cm-content');
  for (const key of ['Alt+j', 'Alt+v']) {
    await p.keyboard.press(key);
    await here(p);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-panel.history', { state: 'hidden' });
  }
});

await check('a writing target laid or stepped back while History is open redraws, and breaks nothing', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  await p.evaluate(async (ms) => {
    const { hand } = await import('/ui/js/hand.js');
    hand.layout.laid.aim = { manuscript: ms, words: 500 };
    AX.state.place.again();
    delete hand.layout.laid.aim;
    AX.state.place.again();
  }, t.MS);
  ok(await p.isVisible('.desk-panel.history'), 'History stays open');
});

await check('History opened from the front page, with the writing kept behind it, has the keyboard', async () => {
  const a = await archive(), p = await open(a, '01');
  await p.waitForSelector('.cm-content');
  await p.waitForFunction(() => location.hash.endsWith('/01'));
  await p.waitForTimeout(600);
  await p.keyboard.press('Alt+h');
  await p.waitForSelector('.page.studio-front .sf-sheet');
  await p.locator('#rail-here :is(a, button):has-text("History"):visible').first().click();
  await here(p);
  await p.waitForFunction(() => document.activeElement?.classList.contains('ht-list'), null, { timeout: 10000 });
});

await check('going straight to a chapter puts History away', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  await p.evaluate((ms) => { location.hash = '#studio/' + ms + '/01'; }, t.MS);
  await p.waitForSelector('.desk-panel.history', { state: 'hidden' });
  ok(await p.isHidden('.desk-then'), 'and the page as it stood with it');
});

await check('the three words at the foot stand on one row in Proof at 1280 wide', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  await p.click('.ht-named:has-text("Before the gulls")');
  await p.waitForSelector('.desk-panel.history .pp-foot:not([hidden])');
  await p.evaluate(() => document.fonts.ready);
  const tops = await p.$$eval('.desk-panel.history .pp-foot button:not([hidden])', (l) => l.map((x) => Math.round(x.getBoundingClientRect().top)));
  equal(tops.length, 3);
  equal(new Set(tops).size, 1, `one row: ${tops}`);
});

await check('History is headed "History" with "Keep this version" revealing the name line, Escape puts it away, Enter keeps named or unnamed', async () => {
  const a = await archive(), p = await open(a, 'history');
  await here(p);
  equal(await p.textContent('.desk-panel.history .ht-head'), 'History');
  ok(await p.isVisible('.desk-panel.history .pp-keep-trigger'), 'Keep this version button is visible');
  equal(await p.textContent('.desk-panel.history .pp-keep-trigger'), 'Keep this version');
  ok(await p.isHidden('.desk-panel.history .pp-new'), 'name input starts hidden');

  await p.click('.desk-panel.history .pp-keep-trigger');
  await p.waitForSelector('.desk-panel.history .pp-new:not([hidden])');
  ok(await p.evaluate(() => document.activeElement?.matches('.desk-panel.history .pp-new input')), 'focus lands in name input');

  // Escape dismisses the name line without closing History, and returns focus to Keep this version
  await p.keyboard.type('Not kept');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.desk-panel.history .pp-new', { state: 'hidden' });
  ok(await p.isVisible('.desk-panel.history'), 'History stays open after dismissing name line');
  ok(await p.evaluate(() => document.activeElement?.matches('.desk-panel.history .pp-keep-trigger')), 'focus returns to Keep this version');

  // Named version via Enter
  await p.click('.desk-panel.history .pp-keep-trigger');
  await p.keyboard.type('Evening pass');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.desk-panel.history .pp-new', { state: 'hidden' });
  await p.waitForSelector('.ht-named:has-text("Evening pass")');

  // Empty name keeps an unnamed version as before
  const beforeCount = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).length;
  await p.click('.desk-panel.history .pp-keep-trigger');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.desk-panel.history .pp-new', { state: 'hidden' });
  const afterVersions = await a.api('GET', `/api/manuscripts/${t.MS}/versions`);
  ok(afterVersions.length > beforeCount, `empty name keeps a version (${beforeCount} -> ${afterVersions.length})`);
});

await check('History and Contents keep full light when clear or beside, move the column at 1280, dim only when narrow, and mark ins/del distinctly', async () => {
  const a = await archive();
  // Change chapter 1 so both del ("clear") and ins ("oak ", "tall", "The gulls came back.") exist against "Before the gulls"
  const { texts } = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  await a.api('PUT', `/api/manuscripts/${t.MS}/chapters/1`, { text: 'The oak stake stood tall.\n\nThe gulls came back.\n', expectedRev: texts['01'].rev });
  const p = await open(a, 'history');
  await here(p);
  await p.click('.ht-named:has-text("Before the gulls")');
  await p.waitForSelector('.desk-then:not([hidden]) ins');

  for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['mordant', 'night'], ['legenda', 'day'], ['legenda', 'night']]) {
    await p.evaluate(([th, lt]) => {
      document.documentElement.dataset.theme = th;
      document.documentElement.dataset.light = lt;
    }, [theme, light]);

    // 1920x1080: free margin, no veil, no overlap
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.waitForFunction(() => !document.querySelector('.desk-host')?.classList.contains('panel-over'));
    const wide = await p.evaluate(() => {
      const host = document.querySelector('.desk-host');
      const panel = document.querySelector('.desk-panel.history').getBoundingClientRect();
      const col = document.querySelector('.desk-then .then-in').getBoundingClientRect();
      return {
        veil: getComputedStyle(host, '::after').content,
        clear: col.left >= panel.right - 1,
        over: host.classList.contains('panel-over'),
      };
    });
    equal(wide, { veil: 'none', clear: true, over: false }, `${theme} ${light} 1920 History`);

    // 1280x800: clear of panel (either free margin or shifted beside), full light, distinct legible ins & del
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.waitForFunction(() => {
      const host = document.querySelector('.desk-host');
      const panel = document.querySelector('.desk-panel.history')?.getBoundingClientRect();
      const col = document.querySelector('.desk-then .then-in')?.getBoundingClientRect();
      return Boolean(host && panel && col && !host.classList.contains('panel-over') && col.left >= panel.right - 1);
    });
    const mid = await p.evaluate(() => {
      const host = document.querySelector('.desk-host');
      const panel = document.querySelector('.desk-panel.history').getBoundingClientRect();
      const col = document.querySelector('.desk-then .then-in').getBoundingClientRect();
      const ins = document.querySelector('.desk-then ins');
      const del = document.querySelector('.desk-then del');
      const csIns = ins && getComputedStyle(ins);
      const csDel = del && getComputedStyle(del);
      return {
        veil: getComputedStyle(host, '::after').content,
        clear: col.left >= panel.right - 1,
        over: host.classList.contains('panel-over'),
        insBg: csIns?.backgroundColor,
        insShadow: csIns?.boxShadow,
        delLine: csDel?.textDecorationLine,
        delColor: csDel?.textDecorationColor,
        distinct: Boolean(csIns && csDel && csIns.backgroundColor !== csDel.backgroundColor && csDel.textDecorationLine.includes('line-through') && csIns.boxShadow !== 'none'),
      };
    });
    equal(mid.veil, 'none', `${theme} ${light} 1280 History has no veil`);
    equal(mid.clear, true, `${theme} ${light} 1280 History column clears panel`);
    equal(mid.over, false, `${theme} ${light} 1280 History is not overlay`);
    equal(mid.distinct, true, `${theme} ${light} 1280 ins/del distinct: ${JSON.stringify(mid)}`);
  }

  // Beside regime (1000px): sheet would reach centered words, so column shifts beside with full light
  await p.evaluate(() => { document.documentElement.dataset.theme = 'proof'; document.documentElement.dataset.light = 'night'; });
  await p.setViewportSize({ width: 1000, height: 800 });
  await p.waitForFunction(() => document.querySelector('.desk-host')?.classList.contains('panel-beside'));
  const besideState = await p.evaluate(() => {
    const host = document.querySelector('.desk-host');
    const panel = document.querySelector('.desk-panel.history').getBoundingClientRect();
    const col = document.querySelector('.desk-then .then-in').getBoundingClientRect();
    return { veil: getComputedStyle(host, '::after').content, clear: col.left >= panel.right - 1, beside: host.classList.contains('panel-beside') };
  });
  equal(besideState, { veil: 'none', clear: true, beside: true }, '1000px History shifts column beside with full light');

  // Narrow window (620px): panel lies over the page and Proof dims it; Contents at 1920 (incl. Notes tab) keeps full light
  await p.setViewportSize({ width: 620, height: 800 });
  await p.waitForFunction(() => document.querySelector('.desk-host')?.classList.contains('panel-over'));
  const narrowVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.desk-host'), '::after').content);
  ok(narrowVeil !== 'none', `Proof night narrow overlay must dim page: ${narrowVeil}`);

  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.keyboard.press('Escape');
  await p.waitForSelector('.desk-panel.history', { state: 'hidden' });
  await p.locator('.read-foot button').filter({ hasText: /^Contents$/ }).click();
  await p.waitForSelector('.desk-panel.pp-toc:not([hidden])');
  await p.locator('.desk-panel.pp-toc .pp-tab', { hasText: 'Notes' }).click();
  const notesWideVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.desk-host'), '::after').content);
  equal(notesWideVeil, 'none', 'Proof night 1920 Contents Notes tab keeps full light');
});

await t.finish();
