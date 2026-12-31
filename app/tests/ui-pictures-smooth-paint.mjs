#!/usr/bin/env node
// Profile & regression test for #graph/pictures at 2560x1440: painting washes, offscreen pause, and blurred draft reveal.
// Arrival and leafing are in ui-pictures-smooth.mjs.
import { must, profile, runPicturesSmooth } from './helpers/pictures-smooth.mjs';

await runPicturesSmooth(async ({ runner, page, cdp, measureBaseline }) => {
  await runner.check('profile painting washes, offscreen pause, and draft reveal at 2560x1440', async () => {
    const { baseline, judgeSmooth } = await measureBaseline();

    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.waitForSelector('.pictures[data-ready]');

    // Scenario C: While one is drawn (washes blooming on blank sheet + blurred draft reveal)
    await page.keyboard.press('Home');
    await page.waitForSelector('.sh-blank[data-here]');
    await page.waitForFunction(() => !document.querySelector('.sh-blank .sh-foot')?.inert);
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.fill('.sh-blank input.sh-title', 'amber lantern over dark glass');
    await page.click('.sh-who button[data-agent=claude]');
    await page.locator('.sh-blank >> text=Send it').waitFor({ timeout: 120000 });
    await page.click('.sh-blank >> text=Send it');
    await page.waitForFunction(() => window.asked.length === 1);

    const painting = await profile(cdp, page, 'painting-washes', async () => {
      const swatches = [
        ['coal', '#200604'], ['amber', '#d97b1c'], ['ochre', '#c89b3c'],
        ['slate', '#2a3d52'], ['vermilion', '#c9341e'], ['umber', '#59331e'],
      ];
      for (const [name, hex] of swatches) {
        await page.evaluate(([n, h]) => window.says('colour', { name: n, hex: h }), [name, hex]);
        await page.waitForTimeout(200);
      }
      await page.waitForTimeout(800);
    });

    // Out-of-sight painting check (just 2 sheets away — offscreen, NOT End): move right twice, confirm blank is wholly left of strip,
    // send another colour AND the first composition (draft), verify zero wash canvases or draft images are drawn while offscreen,
    // verify the painting job still progresses (asked.length === 2), then press Home and confirm catch-up once blank enters view.
    const washesBeforeAway = await page.evaluate(() => document.querySelectorAll('.sh-blank .sh-wash canvas').length);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(450);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => {
      const strip = document.querySelector('.sheets'),
        blank = document.querySelector('.sh-blank');
      return !!strip && !!blank && blank.getBoundingClientRect().right <= strip.getBoundingClientRect().left + 1;
    });
    await page.evaluate(() => window.says('colour', { name: 'indigo', hex: '#1d2d5c' }));
    await page.waitForTimeout(250);
    const washesWhileAway = await page.evaluate(() => document.querySelectorAll('.sh-blank .sh-wash canvas').length);
    must(washesWhileAway === washesBeforeAway, `blank sheet drew wash canvas while offscreen (${washesBeforeAway} -> ${washesWhileAway})`);
    await page.evaluate(() => window.says('done', {
      composition: {
        graph: 'cloisonne',
        title: 'Amber Lantern',
        colours: { coal: '#200604', amber: '#d97b1c' },
        pane: { colour: 'mix(amber, coal, 0.2)' },
        ground: { colour: 'coal' },
        reason: 'Warm panes over dark lead.',
      },
    }));
    await page.waitForFunction(() => window.asked.length === 2, null, { timeout: 120000 });
    await page.waitForTimeout(250);
    const draftWhileAway = await page.evaluate(() => document.querySelector('.sh-blank .sh-draft')?.getAttribute('src') || '');
    must(!draftWhileAway, `blank sheet drew blurred draft while offscreen: ${draftWhileAway.slice(0, 48)}`);

    const draftReveal = await profile(cdp, page, 'draft-reveal', async () => {
      await page.keyboard.press('Home');
      await page.waitForFunction(() => document.querySelector('.sh-blank .sh-draft[src^="data:image/jpeg"]'), null, { timeout: 15000 });
      await page.waitForTimeout(600);
    });
    await page.evaluate(() => window.says('done', { done: true }));

    const verdict = judgeSmooth(painting);
    must(verdict.ok, `painting-washes not smooth (${verdict.reasons.join(', ')}; baseline p95=${baseline.p95}ms own=${baseline.ownWork}ms maxTask=${baseline.maxTaskMs}ms): longCount=${painting.longCount} longMax=${painting.longMax}ms longSum=${painting.longSum}ms p95=${painting.p95}ms ownWork=${painting.ownWork}ms mainWork=${painting.mainWork}ms`);
    must(painting.activeFilters.every(f => !f.includes('sh-water')), `live SVG filter #sh-water running during washes: ${painting.activeFilters}`);
    must(draftReveal.activeFilters.every(f => !f.includes('blur(')), `live full-sheet CSS blur running on draft: ${draftReveal.activeFilters}`);
  });
});
