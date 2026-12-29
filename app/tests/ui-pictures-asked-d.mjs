#!/usr/bin/env node
// UI test: thrown away, a picture an agent put on your graph is off the graph, and Undo puts it on. The rest of -asked is in -asked, -b and -c.
import { MADE, askedFor, atMurmuration, must } from './helpers/pictures-asked.mjs';
import { nav } from './ui-harness.mjs';

await askedFor(async at => {
  const { runner, page, shows, direct, until } = at;
  await atMurmuration(at);

  await runner.check('thrown away, a picture an agent put on is off the graph, and Undo puts it on', async () => {
    await nav.graph(page, 'Murmuration');
    await direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'embers-under-glass' } }]);
    must(/Step back/.test(await shows(MADE.title, 'cloisonne')), 'it is not signed');
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.waitForSelector('.pictures[data-ready]');
    await page.waitForTimeout(760);
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => /is in the trash/.test(document.getElementById('toast').textContent));
    await page.evaluate(() => (location.hash = '#graph'));
    // The graph returns to Murmuration before the drawing finishes.
    await until('Murmuration is back', () => document.getElementById('graph-host')?.dataset.graph === 'murmuration' && !document.querySelector('.gfoot-which'));
    must(!/Step back/.test(await page.locator('#stamp').innerText()), 'its agent still signs it');
    await page.evaluate(() => document.querySelector('#toast button').click()); // on a slow machine the word has gone by now
    await shows(MADE.title, 'cloisonne');
  });
}, { kept: true });
