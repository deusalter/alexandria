#!/usr/bin/env node
// Legenda: its letters hold together at every size, one line stands where two would lie side by side, the ground of a page
// is the ground around it, and what you asked an agent is shown as you wrote it.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive();
const open = async (to, light = 'day', size = { width: 1280, height: 800 }) => {
  const p = t.watch(await (await t.context({ viewport: size })).newPage()); await p.goto(`${a.base}/ui/index.html?fresh&nohint&theme=legenda&light=${light}${to}`);
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'legenda' && document.getElementById('main')?.childElementCount); await p.evaluate(() => document.fonts.ready); return p;
};

await Promise.all([
  check('no large word is set in the cut of Bodoni whose thin strokes vanish on a screen', async () => {
    const p = await open('#library'); let seen = 0;
    for (const to of ['#library', '#settings', '#settings/keys', '#sources', '#questions', '#discovery', '#human-memory', '#studio/ms-the-salt-road/01']) {
      await p.evaluate((h) => { location.hash = h; }, to); await p.waitForFunction((h) => location.hash.startsWith(h.split('/')[0]) && !document.getElementById('main').getAnimations({ subtree: true }).some((x) => x.playState === 'running' && (!x.timeline || x.timeline instanceof DocumentTimeline) && x.effect.getTiming().iterations !== Infinity) && document.getElementById('main').innerText.trim(), to);
      const { large, thin } = await p.evaluate(() => {
        const all = [...document.querySelectorAll('body *')].filter((e) => !e.closest('.look') && e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())).map((e) => [e, getComputedStyle(e)]).filter(([, s]) => /Bodoni/.test(s.fontFamily) && parseFloat(s.fontSize) >= 20);
        return { large: all.length, thin: all.filter(([, s]) => !/"opsz" 1\d\b/.test(s.fontVariationSettings)).map(([e]) => e.textContent.trim().slice(0, 20)) };
      });
      equal(thin, [], to); seen += large;
    }
    ok(seen > 12, 'large words looked at: ' + seen); await p.context().close();
  }),
  check('beside open Contents there is no second line, and there is one again when they are closed', async () => {
    const p = await open('#studio/ms-the-salt-road/01'); await p.waitForSelector('.lg-rule-v', { state: 'attached' });
    const lines = () => p.evaluate(() => [...document.querySelectorAll('.lg-rule-v')].filter((x) => x.getClientRects().length).length), panel = p.locator('.reading-host > .page-panel:not([hidden])');
    if (await panel.count()) { await p.keyboard.press('Alt+c'); await panel.waitFor({ state: 'detached' }).catch(() => {}); }
    equal(await lines(), 2, 'closed'); await p.keyboard.press('Alt+c'); await panel.waitFor(); equal(await lines(), 1, 'open'); await p.context().close();
  }),
  check('at night the page is no slab: its ground is that beside it, at every height', async () => {
    const p = await open('#studio/ms-the-salt-road/01', 'night', { width: 1920, height: 1080 }); await p.waitForSelector('.cm-content');
    const edge = await p.evaluate(() => AX.state.page.col.getBoundingClientRect().left), dot = async (x, y) => (await p.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
    for (const y of [90, 540, 960]) equal(await dot(Math.round(edge) - 6, y), await dot(Math.round(edge) + 3, y), 'at ' + y); await p.context().close();
  }),
  check('what you asked stands under the answer in your own letters, not in capitals', async () => {
    const p = await open('#library'), css = await p.evaluate(() => { const el = document.createElement('div'); el.innerHTML = '<div class="gloss mk-agent" data-agent="claude"><div class="gf label"><span class="mk-asked">Does he mean slowly?</span></div></div>'; document.getElementById('main').append(el); const s = getComputedStyle(el.querySelector('.mk-asked')); return [s.textTransform, s.letterSpacing, s.color === getComputedStyle(document.documentElement).getPropertyValue('--ink-you') || s.color]; });
    equal(css, ['none', 'normal', 'rgb(36, 56, 200)'], 'your words'); await p.context().close();
  }),
]);
await t.finish();
