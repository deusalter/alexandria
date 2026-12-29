#!/usr/bin/env node
// UI test: a picture an agent put on your graph: changed, beside a look of one graph, and thrown away. The rest of -asked.
import { MADE, askedFor, atMurmuration, must } from './helpers/pictures-asked.mjs';

await askedFor(async at => {
  const { runner, page, srv, asked, says, shows, direct, until } = at;
  await atMurmuration(at);
  await direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'embers-under-glass' } }]);
  await shows(MADE.title, 'cloisonne');

  await runner.check('asked to change the one it wears, an agent is given that one', async () => {
    const n = await page.evaluate(() => window.asked.length);
    await direct([{ agent: 'claude-code', verb: 'graph.compose', params: { graph: 'cloisonne', wish: 'colder', change: true } }]);
    await page.click('.sh-blank >> text=Send it'); // Claude Code has not seen your graph before
    const { from, wish } = await asked(n + 1);
    must(from === 'embers-under-glass' && wish === 'colder', `${from}, ${wish}`);
    await page.click('.sh-stop');
    await page.goBack();
    await shows(MADE.title, 'cloisonne');
  });

  await runner.check('a look an agent gave to one graph does not keep you from another', async () => {
    const choose = async name => {
      await page.click('.gfoot-which');
      await page.click(`.mind-menu >> text=${name}`);
      return shows(name, name === 'Cloisonné' ? 'cloisonne' : 'murmuration');
    };
    await choose('Cloisonné');
    await direct([
      {
        agent: 'claude-code',
        verb: 'graph.direct',
        params: { list: [{ verb: 'light', target: { all: true }, params: { weather: 'rain' } }] },
      },
    ]);
    await page.waitForFunction(() => window.alexandria.log.at(-1).status !== 'sent');
    must((await page.evaluate(() => window.alexandria.log.at(-1).status)) === 'applied', 'the graph refuses it');
    // Back restored Cloisonn?. Our next choice must win both now and on reload.
    await choose('Murmuration');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#graph`); // without “fresh”, which forgets
    await shows('Murmuration', 'murmuration');
    must(/Step back/.test(await choose('Cloisonné')), 'the look it gave has gone from its graph');
    await choose('Murmuration');
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.click('.pictures[data-ready] .sh[data-here] >> text=Wear');
    must(!/Step back/.test(await shows(MADE.title, 'cloisonne')), 'what you put on is signed by an agent');
  });

  await runner.check('thrown away, a picture an agent put on is off the graph, and Undo puts it on', async () => {
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Murmuration');
    await direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'embers-under-glass' } }]);
    must(/Step back/.test(await shows(MADE.title, 'cloisonne')), 'it is not signed');
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.waitForSelector('.pictures[data-ready]');
    await page.waitForTimeout(760);
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => /is in the trash/.test(document.getElementById('toast').textContent));
    await page.evaluate(() => (location.hash = '#graph'));
    // The foot says so before the graph is drawn.
    await until('Murmuration at the foot', () => document.querySelector('.gfoot-which .gn')?.textContent === 'Murmuration');
    must(!/Step back/.test(await page.locator('#stamp').innerText()), 'its agent still signs it');
    await page.evaluate(() => document.querySelector('#toast button').click()); // on a slow machine the word has gone by now
    await shows(MADE.title, 'cloisonne');
  });
}, { kept: true });
