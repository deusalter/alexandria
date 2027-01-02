// Fast Open Ask (Alt+K): leaf appears and takes focus at once while plan, choices and agents fill in after.
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

const PARA = 'Ines stood beside the *harbour* mole and checked the **brass rule** against the winter tide while Hale set down the lantern near the sea-wall.';
const makeChapter = (n, paras = 6) => Array.from({ length: paras }, (_, i) => `Chapter ${n}, paragraph ${i + 1}: ${PARA}`).join('\n\n');

await studioSuite(({ t, check, open, here }) => [
  () => check('Ask leaf appears and takes focus before /asked/plan and /api/agents respond, then fills in without losing typed text', async () => {
    const chapters = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}`, text: makeChapter(i + 1, 6) }));
    const a = await t.archive({ title: 'The Salt Assize', kind: 'novel', chapters });
    const ctx = await t.context({ viewport: { width: 1920, height: 1080 } });
    const p = t.watch(await ctx.newPage());

    let releasePlan, releaseAgents;
    let planHits = 0, agentsHits = 0;
    const holdPlan = new Promise((r) => { releasePlan = r; });
    const holdAgents = new Promise((r) => { releaseAgents = r; });

    await p.route('**/asked/plan', async (route) => {
      planHits++;
      await holdPlan;
      await route.continue();
    });
    await p.route('**/api/agents', async (route) => {
      agentsHits++;
      await holdAgents;
      await route.continue();
    });

    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/03`, { timeout: 45000 });
    await here(p);
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Chapter 3, paragraph 2:');
      v.dispatch({ selection: { anchor: idx + 15 }, scrollIntoView: true });
      v.focus();
    });
    await p.waitForFunction(() => AX.state.page.view.hasFocus);

    // Press Alt+K while both /asked/plan and /api/agents are held indefinitely
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.thr-asking .thr-ask', { timeout: 3000 });
    const instant = await p.evaluate(() => {
      const el = document.querySelector('.thr-asking');
      const ta = el?.querySelector('.thr-ask');
      const r = el?.getBoundingClientRect();
      return {
        visible: Boolean(el && !el.hidden && r && r.width > 100 && r.height > 80),
        focused: document.activeElement === ta,
        title: el?.querySelector('.thr-name')?.textContent?.trim() || '',
      };
    });
    equal(instant.visible, true, 'Ask leaf is visible immediately while plan & agents are held');
    equal(instant.focused, true, 'Ask textarea has focus immediately while plan & agents are held');
    ok(instant.title.includes('Chapter 3'), `Ask title shown immediately ("${instant.title}")`);

    // Type while plan & agents are still pending
    await p.keyboard.type('Tighten the winter tide rhythm.');
    equal(await p.inputValue('.thr-asking .thr-ask'), 'Tighten the winter tide rhythm.', 'typed text accepted before hydration');

    // Release plan and agents -> sources, choices, mode fill in without disturbing typed text or focus
    releaseAgents();
    releasePlan();
    await p.waitForSelector('.thr-asking .thr-with button', { timeout: 10000 });
    await p.waitForSelector('.thr-asking .thr-mode:not([hidden])', { timeout: 10000 });

    const settled = await p.evaluate(() => ({
      value: document.querySelector('.thr-asking .thr-ask')?.value,
      focused: document.activeElement === document.querySelector('.thr-asking .thr-ask'),
      told: document.querySelector('.thr-asking .thr-with')?.textContent?.trim() || '',
      workShown: !document.querySelector('.thr-asking .thr-go:not(.thr-answer)')?.hidden,
    }));
    equal(settled.value, 'Tighten the winter tide rhythm.', 'typed text preserved after hydration');
    equal(settled.focused, true, 'focus preserved after hydration');
    ok(settled.told.includes('reads'), `reads summary populated ("${settled.told}")`);
    equal(settled.workShown, true, 'Work button shown once plan arrives');
    ok(planHits >= 1 && agentsHits >= 1, `plan (${planHits}) and agents (${agentsHits}) ran after open`);

    // Lazy-initialized reads picker opens cleanly when clicked
    await p.locator('.thr-asking .thr-with button').first().click();
    await p.waitForSelector('.thr-asking .thr-pick:not([hidden]) .thr-find');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.thr-asking .thr-pick', { state: 'hidden' });

    // Close by × returns focus to manuscript
    await p.locator('.thr-asking .thr-close').click();
    await p.waitForSelector('.thr-asking', { state: 'detached' });
    equal(await p.evaluate(() => AX.state.page.view.hasFocus), true, 'closing Ask returns focus to editor');
    await p.close();
    await ctx.close();
  }),

  () => check('closing Ask before hydration starts cancels cleanly without leaving stale state', async () => {
    const a = await t.archive({ title: 'Quick Cancel', kind: 'novel', chapters: [{ n: 1, title: 'One', text: makeChapter(1, 4) }] });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    let planCalled = 0;
    await p.route('**/asked/plan', (r) => { planCalled++; return r.continue(); });
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.thr-asking');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.thr-asking', { state: 'detached' });
    await p.waitForTimeout(150);
    equal(await p.locator('.thr-asking').count(), 0, 'Ask stays closed');
    equal(await p.evaluate(() => AX.state.page.view.hasFocus), true, 'editor regains focus');
    ok(planCalled <= 1, 'no runaway plan requests on quick open+close');
    await p.close();
  }),
]);
