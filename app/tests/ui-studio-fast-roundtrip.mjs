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
    await p.waitForSelector('.page.studio-front .sf-page-now');

    // Front page shows the newly typed words immediately AND the parting save lands on disk
    ok((await p.locator('.sf-page-now .sf-prose').textContent()).includes('Fresh tide marks.'), 'Front page shows newly typed words immediately');
    equal(await p.locator('.writing-page').count(), 0, 'parked editor is detached from DOM while Front page stands');
    await within(() => a.files()['05'].includes('Fresh tide marks.'), 'parting save persisted typed words to disk');

    // Return to Write on chapter 2 via left bar -> reuses living editor & navigates to ch 2
    await p.locator('#rail-here a[data-ch="2"]').click();
    await p.waitForFunction(() => AX.state.page?.view && location.hash.includes('/02'));
    equal(await p.evaluate(() => AX.state.page.view.__aliveMark), 'same-editor', 'returning from Front page reused the living editor');
    ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'editor regains focus after unparking');

    // Leave Studio for Library -> parked editor is destroyed cleanly (no leaked handlers/DOM)
    await p.keyboard.press('Alt+m');
    await p.waitForSelector('.page.studio-front .sf-sheet');
    await p.evaluate(() => { location.hash = '#library'; });
    await p.waitForSelector('.page.library, #shelf, .lib-empty, .reading-host', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(150);
    equal(await p.locator('.writing-page').count(), 0, 'no editor DOM remains after leaving Studio');
    await p.close();
  }),

  () => check('idle prewarm on cold Front page makes Write reuse the prebuilt editor and still sees external edits', async () => {
    const chapters = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}`, text: makeChapter(i + 1, 6) }));
    const a = await t.archive({ title: 'Idle Warm', kind: 'novel', chapters });
    const p = t.watch(await (await t.context({ viewport: { width: 1920, height: 1080 } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/table`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-front .sf-sheet');
    await p.evaluate(() => document.fonts.ready);
    // Allow idle prewarm to build the detached parked editor
    await p.waitForTimeout(700);
    equal(await p.locator('.writing-page').count(), 0, 'idle prewarm stays detached while Front page is shown');

    // Simulate an external edit to chapter 8 before clicking Write
    const cur = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
    await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
      base: Object.fromEntries(Object.entries(cur.texts).map(([k, v]) => [k, v.rev])),
      orderRev: cur.orderRev,
      order: cur.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
      texts: { '08': cur.texts['08'].text + '\n\nExternal arrival.' },
    });

    await p.click('.sf-write');
    await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.writing-page .cm-content'));
    await p.waitForFunction(() => AX.state.page.view.state.doc.toString().includes('External arrival.'), { timeout: 8000 });
    ok(await p.evaluate(() => AX.state.page.view.state.doc.toString().includes('External arrival.')), 'unparked editor catches up with external edit');
    await p.close();
  }),

  () => check('entering Studio Front page and unparking into Write avoids duplicate asked, suggestions, plans, styles, and templates fetches', async () => {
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
    await p.waitForSelector('.page.studio-front .sf-sheet', { timeout: 15000 });
    await p.waitForTimeout(800);
    const count = (path) => apiCalls.filter((c) => c === path).length;
    ok(count(`GET /api/manuscripts/${t.MS}/asked`) <= 1, `Front page must fetch /asked at most once, got ${JSON.stringify(apiCalls)}`);
    ok(count(`GET /api/manuscripts/${t.MS}/suggestions`) <= 1, `Front page must fetch /suggestions at most once, got ${JSON.stringify(apiCalls)}`);
    equal(count('GET /api/templates'), 0, `Front page warm-park must not fetch /templates, got ${JSON.stringify(apiCalls)}`);
    equal(count('GET /api/styles'), 0, `Front page warm-park must not fetch /styles, got ${JSON.stringify(apiCalls)}`);

    apiCalls.length = 0;
    await p.locator('.sf-page-now').click();
    await p.waitForFunction(() => !!window.AX.state.page?.view, null, { timeout: 10000 });
    await p.waitForTimeout(300);
    ok(count(`GET /api/manuscripts/${t.MS}/asked`) <= 1, `Unparking Write must not double-fetch /asked, got ${JSON.stringify(apiCalls)}`);
    ok(count(`GET /api/manuscripts/${t.MS}/suggestions`) <= 1, `Unparking Write must not double-fetch /suggestions, got ${JSON.stringify(apiCalls)}`);
    ok(count(`GET /api/manuscripts/${t.MS}/plans`) <= 1, `Unparking Write must fetch /plans at most once, got ${JSON.stringify(apiCalls)}`);
    await p.close();
  }),
]);
