#!/usr/bin/env node
// UI test: a picture of your graph that is kept (ui/js/mind/pictures.js): handed on and taken in again, thrown away and had back,
// drawn anew with what has come since, leafed to, and changed by an agent. The agent is a stand-in; the graphs, the server and
// the files are real.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, importEpubApi } from './ui-harness.mjs';
import { MADE, must, picturesSuite } from './helpers/pictures.mjs';

await picturesSuite(async ({ check, srv, page, open, asked, says, middle, paintings, kept, painted, leafTo }) => {
  await painted();

  let file = null;
  await check('handed on, it is a plain file without what is yours', async () => {
    const [got] = await Promise.all([page.waitForEvent('download'), page.click('.sh[data-here] >> text=Hand on')]);
    file = path.join(srv.archiveDir, '..', `handed-${path.basename(srv.archiveDir)}.json`);
    await got.saveAs(file);
    const given = JSON.parse(fs.readFileSync(file, 'utf8'));
    must(given.title === MADE.title && given.pane.colour === MADE.pane.colour, JSON.stringify(given));
    must(!given.reason && !given.wish && !given.groups, 'it carries words about your things');
  });

  await check('thrown away it is in the trash, and Undo has it back', async () => {
    await page.waitForTimeout(760); // a key soon after another is taken for typing
    await page.keyboard.press('Delete');
    await paintings(0);
    must(!kept(), `still there: ${kept()}`);
    await page.waitForFunction(() => /is in the trash/.test(document.getElementById('toast').textContent));
    await page.evaluate(() => document.querySelector('#toast button').click()); // on a slow machine the word has gone by now
    await middle(MADE.title);
    must(kept() === 'embers-under-glass.jpg,embers-under-glass.json', kept());
  });

  await check('a file from somebody else is drawn on your graph; one that is no picture is turned away', async () => {
    const other = file.replace('handed-', 'other-');
    fs.writeFileSync(other, '{"hello": 1}');
    await page.setInputFiles('.sh-blank input[type=file]', other);
    await page.waitForFunction(() => /not a picture/.test(document.getElementById('toast').textContent));
    await page.setInputFiles('.sh-blank input[type=file]', file);
    await paintings(2);
    fs.rmSync(other);
    fs.rmSync(file);
  });

  await check(
    'a painting you stop at is drawn again with what has come since, and the one that is kept stays as it was',
    async () => {
      const file = path.join(srv.archiveDir, 'compositions', 'embers-under-glass.jpg'),
        was = fs.readFileSync(file, 'base64');
      await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Low Tide', author: 'Clara Fenwick', year: '1901' }), 'two.epub');
      await open('');
      await leafTo('embers-under-glass');
      const now = page.locator('.sh[data-here][data-id=embers-under-glass] .sh-pic[src^="blob:"]');
      await now.waitFor();
      // The kept one hangs there first. How far what hangs there now is from it:
      const far = () =>
        now.evaluate(async (img, kept) => {
          const seen = async src => {
            const i = Object.assign(new Image(), { src }),
              pen = new OffscreenCanvas(64, 40).getContext('2d');
            await i.decode();
            pen.drawImage(i, 0, 0, 64, 40);
            return pen.getImageData(0, 0, 64, 40).data;
          };
          const [a, b] = [await seen(img.src), await seen(kept)];
          return a.reduce((most, v, k) => Math.max(most, Math.abs(v - b[k])), 0);
        }, `data:image/jpeg;base64,${was}`);
      let off = 0;
      for (const end = Date.now() + 60000; off <= 30 && Date.now() < end; off = await far()) await page.waitForTimeout(400);
      must(off > 30, `the picture is not of today: ${off}`);
      must(fs.readFileSync(file, 'base64') === was, 'the one that is kept was changed');
      // and when you come back to the pictures it hangs there, as it was drawn
      await page.evaluate(() => (location.hash = '#library'));
      await page.waitForSelector('.pictures', { state: 'detached' });
      await page.evaluate(() => (location.hash = '#graph/pictures'));
      await page.waitForFunction(() => document.querySelector('.sh[data-id=embers-under-glass] .sh-pic')?.naturalWidth > 0);
      off = await far();
      must(off > 30, `it is not the picture of today any more: ${off}`);
    },
  );

  await check('arrows leaf from sheet to sheet', async () => {
    const at = () => page.evaluate(() => [...document.querySelectorAll('.sh')].findIndex(s => 'here' in s.dataset));
    for (const [key, want] of [
      ['Home', 0],
      ['ArrowRight', 1],
      ['End', 7],
      ['ArrowLeft', 6],
    ]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
      must((await at()) === want, `${key} leads to ${await at()}`);
    }
    // out of the line on the blank one as well, and no further than the first
    await page.keyboard.press('Home');
    await page.locator('.sh-blank input.sh-title').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(700);
    must((await at()) === 1, `out of the empty line the arrow leads to ${await at()}`);
    must(
      await page.evaluate(
        () => !document.querySelector('.sh[data-here] .sh-foot').inert && document.querySelector('.sheets').scrollLeft > 0,
      ),
      'its foot cannot be used',
    );
  });

  await check(
    'Change lays the sheet over a picture: an agent gets that one and what should be different, and the first stays',
    async () => {
      const n = await page.evaluate(() => window.asked.length),
        before = kept();
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowRight');
      await page.click('.sh[data-here] >> text=Change');
      await page.waitForSelector('.sh-blank[data-here][data-over]');
      await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0);
      await page.keyboard.type('colder');
      await page.click('.sh-who button[data-agent=claude]');
      await page.click('.sh-blank >> text=Send it');
      const { from, wish, graph, composition } = await asked(n + 1);
      must(/^embers-under-glass/.test(from) && wish === 'colder' && graph === 'cloisonne' && !composition, `${from}, ${wish}, ${graph}`);
      await says('done', { composition: { ...MADE, title: 'Cold Glass', colours: { coal: '#041022', ember: '#2060e0' } } });
      must((await asked(n + 2)).from === from, 'at its second look it does not know what it was to change');
      await says('done', { done: true });
      await middle('Cold Glass');
      must(kept() === `cold-glass.jpg,cold-glass.json,${before}`, kept());
      must((await page.locator('.sh-blank[data-over]').count()) === 0, 'the sheet still lies on it');
    },
  );
});
