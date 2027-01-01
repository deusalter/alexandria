// Fast Studio <-> Dashboard round-trip: parked editor reuse, idle prewarm, instant warm Dashboard
// from live state, parting saves preserved on disk, click-to-caret, and Dashboard mutation safety.
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

const PARA = 'Ines stood beside the *harbour* mole and checked the **brass rule** against the winter tide while Hale set down the lantern near the sea-wall.';
const makeChapter = (n, paras = 6) => Array.from({ length: paras }, (_, i) => `Chapter ${n}, paragraph ${i + 1}: ${PARA}`).join('\n\n');

await studioSuite(({ t, check, open, here, within }) => [
  () => check('Studio -> Dashboard -> Write keeps the editor alive, saves on leave, updates live text, and cleans up when leaving Studio', async () => {
    const chapters = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}`, text: makeChapter(i + 1, 8) }));
    const a = await t.archive({ title: 'The Salt Assize', kind: 'novel', chapters });
    const p = await open(a, `/${t.MS}/05`, await t.context({ viewport: { width: 1920, height: 1080 } }));
    await here(p);

    // Mark the living EditorView instance so we can verify reuse across Studio -> Dashboard -> Write
    await p.evaluate(() => { AX.state.page.view.__aliveMark = 'same-editor'; });

    // Type a new sentence in chapter 5, then go straight to Dashboard via Alt+M
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Chapter 5, paragraph 8:');
      v.dispatch({ selection: { anchor: idx + 23 }, scrollIntoView: true });
      v.focus();
    });
    await p.keyboard.type(' Fresh tide marks.');
    await p.keyboard.press('Alt+m');
    await p.waitForSelector('.page.studio-table .tb-open-sheet[data-n="5"]');

    // Dashboard shows the newly typed words immediately AND the parting save lands on disk
    ok((await p.locator('.tb-open-prose').textContent()).includes('Fresh tide marks.'), 'Dashboard shows newly typed words immediately');
    equal(await p.locator('.writing-page').count(), 0, 'parked editor is detached from DOM while Dashboard stands');
    await within(() => a.files()['05'].includes('Fresh tide marks.'), 'parting save persisted typed words to disk');

    // Return to Write on chapter 2 by clicking chapter 2 pile -> reuses living editor & navigates to ch 2
    await p.locator('.tb-sheet[data-n="2"] .tb-sheet-open').click();
    await p.waitForFunction(() => AX.state.page?.view && location.hash.includes('/02'));
    equal(await p.evaluate(() => AX.state.page.view.__aliveMark), 'same-editor', 'returning from Dashboard reused the living editor');
    ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'editor regains focus after unparking');

    // Back to Dashboard, then add a new chapter (13) on Dashboard -> must drop stale parked editor and show ch 13 when opened
    await p.keyboard.press('Alt+m');
    await p.waitForSelector('.page.studio-table .tb-open-sheet');
    await p.locator('.tb-add-chapter').click();
    await p.waitForSelector('.tb-sheet[data-n="13"]');
    await p.locator('.tb-sheet[data-n="13"] .tb-sheet-open').click();
    await p.waitForSelector('.tb-empty-act:text-is("Write")');
    await p.locator('.tb-slot[data-n="13"] .tb-empty-act:text-is("Write")').click();
    await p.waitForFunction(() => AX.state.page?.view && location.hash.includes('/13'));
    equal(await p.evaluate(() => AX.state.page.view.state.doc.toString().split(/\uE000[^\uE001]*\uE001/).length - 1), 13, 'newly created chapter 13 is present in editor');

    // Leave Studio for Library -> parked editor is destroyed cleanly (no leaked handlers/DOM)
    await p.keyboard.press('Alt+m');
    await p.waitForSelector('.page.studio-table .tb-open-sheet');
    await p.evaluate(() => { location.hash = '#library'; });
    await p.waitForSelector('.page.library, #shelf, .lib-empty, .reading-host', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(150);
    equal(await p.locator('.writing-page').count(), 0, 'no editor DOM remains after leaving Studio');
    await p.close();
  }),

  () => check('idle prewarm on cold Dashboard makes Write reuse the prebuilt editor and still sees external edits', async () => {
    const chapters = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}`, text: makeChapter(i + 1, 6) }));
    const a = await t.archive({ title: 'Idle Warm', kind: 'novel', chapters });
    const p = t.watch(await (await t.context({ viewport: { width: 1920, height: 1080 } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/table`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-table .tb-open-sheet');
    await p.evaluate(() => document.fonts.ready);
    // Allow idle prewarm to build the detached parked editor
    await p.waitForTimeout(700);
    equal(await p.locator('.writing-page').count(), 0, 'idle prewarm stays detached while Dashboard is shown');

    // Simulate an external edit to chapter 8 before clicking Write
    const cur = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
    await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
      base: Object.fromEntries(Object.entries(cur.texts).map(([k, v]) => [k, v.rev])),
      orderRev: cur.orderRev,
      order: cur.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
      texts: { '08': cur.texts['08'].text + '\n\nExternal arrival.' },
    });

    await p.click('.tb-write-btn');
    await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.writing-page .cm-content'));
    await p.waitForFunction(() => AX.state.page.view.state.doc.toString().includes('External arrival.'), { timeout: 8000 });
    ok(await p.evaluate(() => AX.state.page.view.state.doc.toString().includes('External arrival.')), 'unparked editor catches up with external edit');

    // Return to Dashboard (editor is now parked) and verify an external plan edit still raises a 409 conflict while typing
    await a.api('PUT', `/api/manuscripts/${t.MS}/plans/8`, { plan: 'Initial plan.' });
    await p.keyboard.press('Alt+m');
    await p.waitForSelector('.tb-plan-card .tb-card-readonly');
    await p.locator('.tb-plan-card .tb-card-readonly').click();
    await p.waitForSelector('.tb-plan-card .tb-slip-editor');
    await p.locator('.tb-plan-card .tb-slip-editor').focus();
    const openN = Number(await p.locator('.tb-open-sheet').getAttribute('data-n'));
    const curPlan = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans[String(openN).padStart(2, '0')];
    await a.api('PUT', `/api/manuscripts/${t.MS}/plans/${openN}`, { plan: 'External plan update.', rev: curPlan.rev });
    await p.waitForTimeout(200);
    await p.fill('.tb-plan-card .tb-slip-editor', 'My local plan edit.');
    await p.waitForSelector('.tb-plan-conflict .tb-conflict-btn');
    ok(await p.locator('.tb-plan-conflict .tb-conflict-btn').first().isVisible(), 'parked editor does not swallow 409 plan conflict on Dashboard');
    await p.locator('.tb-plan-conflict .tb-conflict-btn', { hasText: 'Keep mine' }).click();
    await p.waitForSelector('.tb-plan-conflict', { state: 'hidden' });
    await p.close();
  }),

  () => check('entering Studio Dashboard and unparking into Write avoids duplicate asked, suggestions, plans, styles, and templates fetches', async () => {
    const a = await t.archive({
      title: 'Quiet Entry',
      chapters: [
        { n: 1, title: 'Low Water', text: makeChapter(1, 3) },
        { n: 2, title: 'High Water', text: makeChapter(2, 3) },
      ],
    });
    const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
    const p = t.watch(await ctx.newPage());
    const apiCalls = [];
    p.on('request', (req) => {
      const u = new URL(req.url());
      if (u.pathname.startsWith('/api/')) apiCalls.push(`${req.method()} ${u.pathname}`);
    });
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#library`, { timeout: 45000 });
    await p.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await p.waitForTimeout(200);

    apiCalls.length = 0;
    await p.evaluate((ms) => window.AX.go(`#studio/${ms}/home`), t.MS);
    await p.waitForSelector('.page.studio-table .tb-sheet', { timeout: 15000 });
    await p.waitForTimeout(800);
    const count = (path) => apiCalls.filter((c) => c === path).length;
    equal(count(`GET /api/manuscripts/${t.MS}/asked`), 1, `Dashboard must fetch /asked once, got ${JSON.stringify(apiCalls)}`);
    equal(count(`GET /api/manuscripts/${t.MS}/suggestions`), 1, `Dashboard must fetch /suggestions once, got ${JSON.stringify(apiCalls)}`);
    equal(count('GET /api/templates'), 0, `Dashboard warm-park must not fetch /templates, got ${JSON.stringify(apiCalls)}`);
    equal(count('GET /api/styles'), 0, `Dashboard warm-park must not fetch /styles, got ${JSON.stringify(apiCalls)}`);

    apiCalls.length = 0;
    await p.locator('.tb-open-hit, .tb-sheet-open').first().click();
    await p.waitForFunction(() => !!window.AX.state.page?.view, null, { timeout: 10000 });
    await p.waitForTimeout(300);
    equal(count(`GET /api/manuscripts/${t.MS}/asked`), 0, `Unparking Write must reuse Dashboard /asked, got ${JSON.stringify(apiCalls)}`);
    equal(count(`GET /api/manuscripts/${t.MS}/suggestions`), 0, `Unparking Write must reuse Dashboard /suggestions, got ${JSON.stringify(apiCalls)}`);
    equal(count(`GET /api/manuscripts/${t.MS}/plans`), 1, `Unparking Write must fetch /plans at most once, got ${JSON.stringify(apiCalls)}`);
    await p.close();
  }),
]);
