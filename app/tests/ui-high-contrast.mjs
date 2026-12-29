#!/usr/bin/env node
// With the high contrast of the computer on, what is shown elsewhere by a colour alone is still to be seen: what is done,
// which one is chosen, which cloth a book has.
import { ALL_THEMES, authenticateContext, createRunner, dressAll, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}`), srv = await startRealServer(), errors = [];
const { work, texts: [ch1] } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
await fetch(srv.baseUrl + '/api/notes/file', { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ folder: '', title: 'Low water', content: '- [ ] measure\n- [x] mark\n- [/] draw\n- [-] row\n' }) });
const browser = await launchBrowser();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', forcedColors: 'active' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.setDefaultTimeout(process.env.CI ? 30000 : 8000); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
  await dressAll(page); // a theme is worn once its sheet is here, and these read it at once
  const go = async (hash, sel) => { await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); };
  const looks = (sel, ...what) => page.$$eval(sel, (all, what) => all.map((e) => { const s = getComputedStyle(e); return what.map((w) => s[w]).join(' / '); }), what);
  const outlined = async (sel) => { const all = await looks(sel, 'outlineStyle', 'outlineWidth'); return all.length > 0 && all.every((x) => x === 'solid / 2px'); };
  const lined = async (sel) => { const all = await looks(sel, 'textDecorationLine'); return all.length > 0 && all.every((x) => x === 'underline'); };

  await runner.check('A task that is done, begun or dropped does not look like one that is open, in any theme', async () => {
    await go('#human-memory/n/Low%20water.md', '.md-box');
    for (const theme of ALL_THEMES) {
      await page.evaluate((t) => window.AX.userSetTheme(t), theme); await page.waitForSelector('.md-box');
      const all = await looks('.md-box', 'backgroundColor', 'backgroundImage', 'boxShadow'), [open, done, begun, dropped] = await looks('.md-box', 'backgroundColor', 'backgroundImage');
      ok(all.length === 4 && new Set([open, done, begun, dropped]).size === 4, `${theme}: ${JSON.stringify(all)}`);
    }
    await page.evaluate(() => window.AX.userSetTheme('mordant'));
  });

  await runner.check('The cloths of a book have their colours, and the one it has is framed', async () => {
    await go(`#library/${work.id}/details?edit=1`, '.det-cloth button'); const all = await looks('.det-cloth button', 'backgroundColor'); ok(new Set(all).size > 15, `${new Set(all).size} colours`);
    ok((await looks('.det-cloth [aria-checked=true]', 'outlineStyle')).join() === 'solid', 'the frame');
  });

  await runner.check('The hit you are on in Search, the row of a panel and its tab are to be seen', async () => {
    await page.keyboard.press('Control+k'); await page.keyboard.press('F2'); await page.waitForSelector('.fi-hit[aria-selected=true]'); ok(await outlined('.fi-hit[aria-selected=true]'), 'the hit'); ok(!(await outlined('.fi-hit[aria-selected=false]')), 'the others'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await go('#reader/' + ch1, '.reading-body'); await page.keyboard.press('c'); await page.waitForSelector('.pp-row[aria-selected=true]'); ok(await outlined('.pp-row[aria-selected=true]'), 'the row');
    ok(await lined('.pp-tabs [aria-selected=true]') && !(await lined('.pp-tabs [aria-selected=false]')), 'the tab'); ok(await lined('.read-foot [aria-expanded=true]'), 'the button that opened it');
  });

  await runner.check('The part of Settings, the note and the chapter you are at are to be seen, and where the keyboard is', async () => {
    for (const width of [1280, 800]) {
      await page.evaluate(() => document.getElementById('main')?.focus());
      await page.setViewportSize({ width, height: 800 }); await go('#settings/look', '.page.settings');
      const navSel = await page.evaluate(() => {
        const s = document.querySelector('.page.settings > .set-nav');
        return s && getComputedStyle(s).display !== 'none' ? '.set-nav a' : '#rail-here a.rh-item';
      });
      await page.waitForSelector(`${navSel}.on`);
      ok(await outlined(`${navSel}.on`) && !(await outlined(`${navSel}:not(.on)`)), 'Settings, ' + width);
      await page.focus(`${navSel}:not(.on)`); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await page.focus(`${navSel}.on`); equal(await looks(`${navSel}.on`, 'outlineStyle'), ['double'], 'with the keyboard on it, ' + width);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const before = (sel) => page.$$eval(sel, (all) => all.map((e) => getComputedStyle(e, '::before').backgroundColor)), ground = await page.evaluate(() => { const p = document.body.appendChild(document.createElement('p')); p.style.cssText = 'forced-color-adjust: none; background: Canvas'; const c = getComputedStyle(p).backgroundColor; p.remove(); return c; });
    await go('#human-memory/n/Low%20water.md', '.nc-list a.on'); const note = await before('.nc-list a.on'); ok(note.length === 1 && note[0] !== ground, 'the note: ' + note);
    await go('#reader/' + ch1, '.reading-body'); await page.keyboard.press('c'); await page.waitForSelector('.pp-row.here'); const here = await before('.pp-row.here'); ok(here.length === 1 && here[0] !== ground, 'the chapter: ' + here);
  });

  await runner.check('No errors in the page', () => ok(!errors.length, errors.join('; ')));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
