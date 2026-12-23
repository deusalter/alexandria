#!/usr/bin/env node
// You are writing, and the light, the theme or the arrangement changes: nothing you type is lost, and the caret stays where it is.
import { startRealServer, launchBrowser, authenticateContext, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [], ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser();
const ask = async (method, at, body) => (await fetch(srv.baseUrl + at, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
try {
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub()), made = await ask('POST', '/api/manuscripts', { title: 'The Two Ledgers' }), ms = made.manuscript || made;
  const open = async (hash) => {
    const cx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' }); await authenticateContext(cx, srv);
    const p = await cx.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`); await p.waitForFunction(() => window.AX?.state.place); await p.evaluate(() => import('/ui/js/themes.js').then((m) => m.chooseLight('computer'))); return p;
  };
  const light = (p) => p.evaluate(() => document.documentElement.dataset.light), theme = (p) => p.evaluate(() => document.documentElement.dataset.theme);
  // Each change comes in the middle of a word; typing goes on without waiting for it.
  const changes = (p) => [
    ['the computer goes dark', () => p.emulateMedia({ colorScheme: 'dark' }), async () => await light(p) === 'night'],
    ['the computer goes light', () => p.emulateMedia({ colorScheme: 'light' }), async () => await light(p) === 'day'],
    ['an agent changes the theme and the lines', () => p.evaluate(() => { window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: 'legenda' }, reason: 'You asked for it.' }, { agent: 'claude', verb: 'tokens.tune', target: { surface: AX.state.route.surface }, params: { leading: 1.74 }, reason: 'Open leading.' }]); }), async () => await theme(p) === 'legenda'],
    ['the window becomes narrow', () => p.setViewportSize({ width: 820, height: 800 }), async () => await p.evaluate(() => innerWidth) === 820],
    ['the window becomes wide', () => p.setViewportSize({ width: 1500, height: 800 }), async () => await p.evaluate(() => innerWidth) === 1500],
    ['all of it is taken back', () => p.evaluate(() => { window.alexandria.revert(); }), async () => await theme(p) === 'mordant'],
  ];
  const through = async (p, words, said) => {
    let want = '';
    for (const [what, change, done] of changes(p)) {
      await p.keyboard.type('Before it ', { delay: 8 }); const going = change(); await p.keyboard.type('and after it. ', { delay: 8 }); await going; await waitForCondition(done, what + ': it did not come'); want += 'Before it and after it. ';
      const got = await words(); ok(got === want, `${what}: ${JSON.stringify(got.slice(-60))}`);
    }
    // The caret is where it was, also in the middle of the words.
    for (let i = 0; i < 14; i++) await p.keyboard.press('ArrowLeft'); await p.emulateMedia({ colorScheme: 'dark' }); await waitForCondition(async () => await light(p) === 'night', 'not dark'); await p.keyboard.type('here '); want = want.slice(0, -14) + 'here ' + want.slice(-14);
    ok(await words() === want, 'the caret went elsewhere: ' + JSON.stringify((await words()).slice(-60))); await waitForCondition(() => said(want.trim()), 'not saved');
  };

  await check('in the Studio', async () => {
    const p = await open('#studio/' + ms.id); await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Control+End'); const from = await p.evaluate(() => AX.state.page.view.state.doc.length);
    await through(p, () => p.evaluate((n) => AX.state.page.view.state.doc.toString().slice(n), from), async (want) => JSON.stringify(await ask('GET', `/api/manuscripts/${ms.id}/draft`)).includes(want)); await p.context().close();
  });

  await check('in a footnote', async () => {
    const p = await open('#studio/' + ms.id); await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Control+End'); await p.keyboard.press('Control+Alt+f'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await through(p, () => p.evaluate(() => document.activeElement.textContent), async (want) => JSON.stringify(await ask('GET', `/api/manuscripts/${ms.id}/draft`)).includes('[^1]: ' + want)); await p.context().close();
  });

  await check('in a note beside a book', async () => {
    const p = await open('#reader/' + work.id); await p.waitForSelector('.column [data-block]'); await p.locator('.column [data-block]').last().click({ clickCount: 3 }); await p.waitForSelector('.selbar:not([hidden])'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await through(p, () => p.locator('.nt').first().evaluate((x) => x.textContent), async (want) => JSON.stringify(await ask('GET', '/api/corpus.json')).includes(want)); await p.context().close();
  });

  // Other fields: the place is drawn again when you have left them.
  await check('in a field of any other place, by a change of light', async () => {
    for (const [hash, field, reach] of [['#human-memory', '.db-write'], [`#library/${work.id}/details`, '#det-note']]) {
      const p = await open(hash); await p.locator(field).click(); await p.evaluate(() => { document.querySelector('#main .page').old = true; }); await p.keyboard.type('Before it after it.', { delay: 8 }); for (let i = 0; i < 9; i++) await p.keyboard.press('ArrowLeft'); const going = p.emulateMedia({ colorScheme: 'dark' }); await p.keyboard.type('and ', { delay: 30 }); await going;
      await waitForCondition(async () => await light(p) === 'night', 'not dark'); await p.waitForTimeout(1300); const got = await p.evaluate(() => document.activeElement.value); ok(got === 'Before it and after it.', `${hash}: ${JSON.stringify(got)}`);
      await p.evaluate(() => document.activeElement.blur()); await waitForCondition(() => p.evaluate(() => !document.querySelector('#main .page').old), hash + ': not drawn again afterwards'); await waitForCondition(() => p.evaluate(() => { const m = document.querySelector('#main'); return [m.innerText, ...[...m.querySelectorAll('textarea')].map((x) => x.value)].join().includes('Before it and after it.'); }), hash + ': gone afterwards'); await p.context().close();
    }
  });

  await check('no script failed', () => ok(!errors.length, errors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(finish() ? 1 : 0);
