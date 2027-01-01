import { openStudio, ok, equal } from './helpers/studio.mjs';

const t = await openStudio();
await t.runner.check('The first margin note is the first reason to colour a Studio vine', async () => {
  const a = await t.archive();
  const p = t.watch(await (await t.context({ viewport: { width: 1600, height: 960 } })).newPage());
  await p.goto(a.base + '/ui/index.html?theme=mordant&nohint#studio');
  await p.waitForSelector('.tb-open-sheet');
  await p.evaluate(async id => {
    const { Wash } = await import('/ui/themes/mordant/wash.js');
    const away = Wash.away;
    window.sheets = 0;
    Wash.away = (jobs, ...args) => {
      if (jobs.some(job => job.seed === 5 && job.layers.length === 6)) window.sheets++;
      return away(jobs, ...args);
    };
    const { go } = await import('/ui/js/router.js');
    go('#studio/' + id + '/01');
  }, t.MS);
  await p.waitForSelector('.writing-page .m-leaves', { state: 'attached' });
  equal(await p.evaluate(() => window.sheets), 0, 'no flowers or leaves in the empty margin');
  await p.evaluate(() => {
    const view = AX.state.page.view;
    const from = view.state.doc.toString().indexOf('before light.') + 'before light.'.length;
    view.dispatch({ changes: { from, insert: '<!-- Check the tide. -->' }, userEvent: 'input.note' });
  });
  await p.waitForSelector('.writing-page .note .nt');
  await p.waitForSelector('.m-leaves .m-tint', { state: 'attached' });
  await p.waitForSelector('.m-leaves .m-tint[href]', { state: 'attached' });
  equal(await p.evaluate(() => window.sheets), 1, 'both leaves share one painting');
  ok(await p.evaluate(() => [...document.querySelectorAll('.m-leaves .m-tint')].every(e => e.getAttribute('href')?.startsWith('data:image/png'))), 'the note has colour');
  await p.close();
});
await t.finish();
