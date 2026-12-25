#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js). An agent is asked, sees what it made and mends it; what is left
// is kept, and worn until you choose something else. The agent is a stand-in; the graphs, the server and the files are real.
import { MADE, must, picturesSuite } from './helpers/pictures.mjs';

await picturesSuite(async ({ check, srv, page, open, asked, says, middle, kept, red, byName }) => {
  let plain = 0;

  await check('without a painting the five drawings hang there, the one you have in front of you', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`);
    await page.waitForSelector('#graph-host[data-state=ready]');
    plain = await byName();
    await open();
    const all = await page.evaluate(() => [...document.querySelectorAll('.sh')].map(s => s.getAttribute('aria-label')));
    must(all.length === 6 && all[0] === 'A blank sheet' && all[1] === 'Cloisonné', all.join());
    await page.waitForFunction(() => document.querySelector('.sh[data-here] img').naturalWidth === 1600);
    must((await page.locator('.sh[data-here] >> text=Wear').count()) === 0, 'you are to put on what you have on');
  });

  await check('the first sheet is blank, with the agents that are on this computer', async () => {
    await page.keyboard.press('Home');
    await page.waitForFunction(() => document.querySelectorAll('.sh-who button').length === 2);
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0);
  });

  await check('before an agent is sent your graph for the first time, you see the picture that goes, and may say no', async () => {
    await page.fill('.sh-blank input.sh-title', 'warm, like the end of a fire');
    for (const answer of ['Not now', 'Send it']) {
      await page.click('.sh-who button[data-agent=claude]');
      await page.waitForFunction(() => document.activeElement.textContent === 'Send it');
      must(
        /titles in it, will be sent to Claude Code/.test(await page.locator('.sh-who').innerText()),
        'it does not say what goes to whom',
      );
      const whole = await page.evaluate(async () => {
        const img = document.querySelector('.sh-draft');
        await img.decode();
        const { filter, scale } = getComputedStyle(img);
        return `${img.naturalWidth} ${filter} ${scale} ${window.asked.length}`;
      });
      must(/^1280 none (1|none) 0$/.test(whole), `its width, blur, scale, and what was sent before your yes: ${whole}`);
      await page.click(`.sh-blank >> text=${answer}`);
      if (answer === 'Send it') continue;
      await page.waitForFunction(() => document.querySelectorAll('.sh-who button').length === 2);
      must((await page.inputValue('.sh-blank input.sh-title')) === 'warm, like the end of a fire', 'your words are gone');
    }
  });

  await check('an agent gets your wish and the picture, is told why something was refused, and sees what it made', async () => {
    const first = await asked(1);
    must(first.agent === 'claude' && first.graph === 'cloisonne' && /end of a fire/.test(first.wish), JSON.stringify(first).slice(0, 200));
    must(first.picture.startsWith('/9j/') && !first.nameless, 'it was not shown the graph');
    await says('colour', { name: 'coal', hex: '#200604' });
    await says('colour', { name: 'ember', hex: '#e01404' });
    await page.waitForFunction(() => document.querySelectorAll('.sh-wash i').length === 2);
    await says('done', { refused: 'pane.colour: there is no fact called “warmth”.', attempt: { graph: 'cloisonne' } });
    const second = await asked(2);
    must(/warmth/.test(second.refused) && second.attempt.graph === 'cloisonne', 'it was not told why');
    must((await page.locator('.sh-draft').isHidden()) && !kept(), 'something is shown that was refused');
    await says('done', { composition: MADE });
    const third = await asked(3);
    must(third.composition.title === MADE.title && !third.refused, 'it was not given what it made');
    must(third.picture.startsWith('/9j/') && third.picture !== first.picture, 'it did not see what it made');
    must(!kept(), 'it was kept before the agent was done');
    await says('done', { done: true });
    await middle(MADE.title);
    must(kept() === 'embers-under-glass.jpg,embers-under-glass.json', kept());
    const foot = await page.locator('.sh[data-here] .sh-foot').innerText();
    must(/Claude Code/.test(foot) && /glows/.test(foot), foot);
    must((await page.inputValue('.sh-blank input.sh-title')) === '', 'the wish still stands on the blank sheet');
  });

  await check('Enter wears it: the graph is drawn so, says whose it is, and is so again after a restart', async () => {
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#graph');
    for (const again of [false, true]) {
      if (again)
        await page
          .goto(`${srv.baseUrl}/ui/index.html?nohint#library`)
          .then(() => page.goto(`${srv.baseUrl}/ui/index.html?nohint#graph`))
          .then(() => page.reload());
      await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
      must(/Embers Under Glass\s*Claude Code/.test(await page.locator('.gfoot-which').innerText()), 'its title is not at the foot');
      await page.waitForTimeout(700); // the picture that stood there until then has gone
      let now = 0;
      for (let i = 0; i < 60 && now <= plain + 15; i++) (await page.waitForTimeout(250), (now = await red())); // a slow computer draws the first one late
      must(now > plain + 15, `it does not wear it${again ? ' after a restart' : ''}: ${now}, and ${plain} without it`);
    }
  });

  await check('a graph chosen by its name takes it off, and Pictures leads to it again', async () => {
    const now = await byName();
    must(Math.abs(now - plain) <= 3, `it is still worn: ${now}, and ${plain} before it was`);
    await page.click('.gfoot >> text=Pictures');
    await page.waitForSelector('.pictures[data-ready]');
    await middle(MADE.title);
  });
});
