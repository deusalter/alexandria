#!/usr/bin/env node
// You are writing, and the light, the theme or the arrangement changes: nothing you type is lost, and the caret stays where it is.
import { startRealServer, launchBrowser, authenticateContext, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [], ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const browser = await launchBrowser(), servers = [];
const checks = []; // each has an archive of its own, and three run side by side
const within = (name, fn) => checks.push(() => check(name, async () => {
  const srv = await startRealServer(); servers.push(srv);
  const ask = async (method, at, body) => (await fetch(srv.baseUrl + at, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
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
    ['it becomes narrow again', () => p.setViewportSize({ width: 800, height: 800 }), async () => await p.evaluate(() => innerWidth) === 800],
    ['and wide again', () => p.setViewportSize({ width: 1280, height: 800 }), async () => await p.evaluate(() => innerWidth) === 1280],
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
  const draft = async () => JSON.stringify(await ask('GET', `/api/manuscripts/${ms.id}/draft`)), field = (p) => p.evaluate(() => { const at = document.activeElement; return at.value ?? at.textContent; });
  await fn({ open, light, theme, through, ask, work, ms, draft, field });
}));

  within('in the Studio', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    const p = await open('#studio/' + ms.id); await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Control+End'); const from = await p.evaluate(() => AX.state.page.view.state.doc.length);
    await through(p, () => p.evaluate((n) => AX.state.page.view.state.doc.toString().slice(n), from), async (want) => JSON.stringify(await ask('GET', `/api/manuscripts/${ms.id}/draft`)).includes(want)); await p.context().close();
  });

  within('in a footnote', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    const p = await open('#studio/' + ms.id); await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Control+End'); await p.keyboard.press('Control+Alt+f'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await through(p, () => p.evaluate(() => document.activeElement.textContent), async (want) => JSON.stringify(await ask('GET', `/api/manuscripts/${ms.id}/draft`)).includes('[^1]: ' + want)); await p.context().close();
  });

  within('in a note beside your own words', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    const p = await open('#studio/' + ms.id); await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Control+End'); await p.keyboard.press('Control+Alt+m'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await through(p, () => field(p), async (want) => (await draft()).includes(want)); await p.context().close();
  });

  within('a new note with nothing in it yet stays while the window changes, and so does a question', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    const p = await open('#studio/' + ms.id); await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, version: '2.1.4' }, { id: 'codex', installed: false }, { id: 'antigravity', installed: false }] })); await p.waitForFunction(() => window.AX?.state.page?.view);
    const sizes = async () => { for (const width of [800, 1280, 800, 1280, 800]) { await p.setViewportSize({ width, height: 800 }); await p.waitForTimeout(350); } };
    await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Control+End'); await p.keyboard.press('Control+Alt+m'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await sizes(); await p.keyboard.type('The first word of it.'); ok(await field(p) === 'The first word of it.', 'the note: ' + await field(p)); await waitForCondition(async () => (await draft()).includes('The first word of it.'), 'not saved');
    await p.setViewportSize({ width: 1280, height: 800 }); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.press('Alt+a'); await p.waitForFunction(() => document.activeElement.matches('.dlg textarea')); await p.keyboard.type('alpha '); await sizes(); await p.keyboard.type('beta '); ok(await field(p) === 'alpha beta ', 'the question: ' + await field(p));
    await p.setViewportSize({ width: 1280, height: 800 }); for (const to of ['fairsheet', 'mordant', 'legenda']) { const going = p.evaluate((theme) => { window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme }, reason: 'You asked for it.' }]); }, to); await p.keyboard.type('abcdefghijklmnop ', { delay: 6 }); await going; }
    ok(await field(p) === 'alpha beta ' + 'abcdefghijklmnop '.repeat(3), 'the question, by an agent: ' + await field(p)); await p.context().close();
  });

  within('in the title of a new manuscript', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    const p = await open('#studio/new'); await p.waitForSelector('.begin-title'); await p.focus('.begin-title'); await p.keyboard.type('The '); let going = p.emulateMedia({ colorScheme: 'dark' }); await p.keyboard.type('Lighthouse', { delay: 8 }); await going; await waitForCondition(async () => await light(p) === 'night', 'not dark');
    await p.evaluate(() => { window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: 'legenda' }, reason: 'You asked for it.' }]); }); await p.keyboard.type(' Keeper'); await p.waitForTimeout(900); ok(await field(p) === 'The Lighthouse Keeper', JSON.stringify(await field(p)));
    await p.keyboard.press('Enter'); await p.waitForFunction(() => window.AX?.state.page?.view); await p.context().close();
  });

  within('in a question beside a place, by an agent and by a change of light', async ({ open, light, field }) => {
    const p = await open('#human-memory'); await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, version: '2.1.4' }] })); await p.click('#ask'); await p.waitForFunction(() => document.activeElement.matches('.dlg textarea')); let want = '';
    for (const theme of ['fairsheet', 'legenda', 'mordant']) { await p.evaluate(() => { document.querySelector('#main .page').old = true; }); const going = p.evaluate((x) => { window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: x }, reason: 'You asked for it.' }]); }, theme); await p.keyboard.type('abcdefghijklmnop ', { delay: 6 }); await going; want += 'abcdefghijklmnop '; ok(await p.evaluate(() => !document.querySelector('#main .page').old), 'the place is not in the new theme'); }
    const dark = p.emulateMedia({ colorScheme: 'dark' }); await p.keyboard.type('and here', { delay: 6 }); await dark; await waitForCondition(async () => await light(p) === 'night', 'not dark'); ok(await field(p) === want + 'and here', JSON.stringify(await field(p)));
    await p.keyboard.press('Escape'); await waitForCondition(() => p.evaluate(() => !document.querySelector('.dlg')), 'it does not close'); await p.context().close();
  });

  within('in a field of any other place, by an agent', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    for (const [hash, at, surface] of [['#human-memory', '.db-write', 'human-memory'], [`#library/${work.id}/details`, '#det-note', 'library']]) {
      const p = await open(hash); await p.locator(at).click(); await p.evaluate(() => { document.querySelector('#main .page').old = true; }); const was = await field(p);
      for (const d of [{ verb: 'theme.switch', params: { theme: 'fairsheet' } }, { verb: 'tokens.tune', target: { surface }, params: { leading: 1.74 } }]) { await p.keyboard.type('Before it ', { delay: 8 }); const going = p.evaluate((x) => window.alexandria.direct([{ agent: 'claude', reason: 'You asked for it.', ...x }])[0].status, d); await p.keyboard.type('and after it. ', { delay: 8 }); ok(await going === 'applied', d.verb + ': ' + await going); }
      await p.waitForTimeout(900); ok(await field(p) === was + 'Before it and after it. '.repeat(2), `${hash}: ${JSON.stringify(await field(p))}`); ok(await theme(p) === 'fairsheet', 'the colours wait too');
      await p.evaluate(() => document.activeElement.blur()); await waitForCondition(() => p.evaluate(() => !document.querySelector('#main .page').old), hash + ': not drawn again afterwards'); await p.context().close();
    }
  });

  within('in a note beside a book', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    const p = await open('#reader/' + work.id); await p.waitForSelector('.column [data-block]'); await p.locator('.column [data-block]').last().click({ clickCount: 3 }); await p.waitForSelector('.selbar:not([hidden])'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await through(p, () => p.locator('.nt').first().evaluate((x) => x.textContent), async (want) => JSON.stringify(await ask('GET', '/api/corpus.json')).includes(want)); await p.context().close();
  });

  // Other fields: the place is drawn again when you have left them.
  within('in a field of any other place, by a change of light', async ({ open, light, theme, through, ask, work, ms, draft, field }) => {
    for (const [hash, field, reach] of [['#human-memory', '.db-write'], [`#library/${work.id}/details`, '#det-note']]) {
      const p = await open(hash); await p.locator(field).click(); await p.evaluate(() => { document.querySelector('#main .page').old = true; }); await p.keyboard.type('Before it after it.', { delay: 8 }); for (let i = 0; i < 9; i++) await p.keyboard.press('ArrowLeft'); const going = p.emulateMedia({ colorScheme: 'dark' }); await p.keyboard.type('and ', { delay: 30 }); await going;
      await waitForCondition(async () => await light(p) === 'night', 'not dark'); await p.waitForTimeout(1300); const got = await p.evaluate(() => document.activeElement.value); ok(got === 'Before it and after it.', `${hash}: ${JSON.stringify(got)}`);
      await p.evaluate(() => document.activeElement.blur()); await waitForCondition(() => p.evaluate(() => !document.querySelector('#main .page').old), hash + ': not drawn again afterwards'); await waitForCondition(() => p.evaluate(() => { const m = document.querySelector('#main'); return [m.innerText, ...[...m.querySelectorAll('textarea')].map((x) => x.value)].join().includes('Before it and after it.'); }), hash + ': gone afterwards'); await p.context().close();
    }
  });

try {
  await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
  await check('no script failed', () => ok(!errors.length, errors.join(' | ')));
} finally { await browser.close(); await Promise.all(servers.map((s) => s.stop())); }
process.exit(finish() ? 1 : 0);
