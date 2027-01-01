// With a long novel the left bar gives its height to the chapters: the project's own links and the other projects run on in lines.
import fs from 'node:fs';
import { equal, openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;
const NOVEL = { title: 'Long Tide', parts: [], chapters: Array.from({ length: 40 }, (_, i) => ({ n: i + 1, title: `Night ${i + 1}`, text: 'The tide came in.' })) };

// On the writing page the numbers of the chapter stand above the list, so fewer fit there than on the desk.
for (const [width, height, desk, write] of [[1280, 800, 11, 7], [1920, 1080, 11, 10]]) {
  await check(`40 chapters, bar open, ${width}x${height}: ${desk} in sight on the desk, ${write} on a page, and every link of the project whole`, async () => {
    const a = await t.archive(NOVEL);
    for (const title of ['A Second Harbour With A Rather Long Name', 'Third Quay']) await a.api('POST', '/api/manuscripts', { title, kind: 'novel' });
    const p = t.watch(await (await t.context({ viewport: { width, height } })).newPage());
    for (const [hash, most] of [['home', desk], ['01', write]]) {
      await p.goto('about:blank');
      await p.goto(`${a.base}/ui/index.html?nav=left&theme=proof&light=night&nohint#studio/${t.MS}/${hash}`, { timeout: 45000 });
      await p.waitForSelector(hash === 'home' ? '.page.studio-table' : '.writing-page .cm-content');
      if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
      await p.waitForSelector('#rail-here.is-studio .rh-pinned .rh-item');
      await p.waitForFunction(() => document.querySelectorAll('#rail-here.is-studio :is(.rh-ch, .pp-row.chapter)').length === 40 && document.querySelectorAll('.rh-proj-list .rh-item').length === 3);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(1200);
      const got = await p.evaluate(() => {
        const rows = [...document.querySelectorAll('#rail-here.is-studio :is(.rh-ch, .pp-row.chapter)')], pane = rows[0].closest('.rh-chapters, .pp-list').getBoundingClientRect(), pinned = document.querySelector('#rail-here .rh-pinned'), pr = pinned.getBoundingClientRect();
        return {
          pane: Math.round(pane.height), links: Math.round(pr.height), row: Math.round(rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top),
          seen: rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= pane.top - 1 && b.bottom <= pane.bottom + 1; }).length,
          paneOver: pane.height / Math.max(1, pr.height),
          cut: [...pinned.querySelectorAll('.rh-item')].filter((x) => { const b = x.getBoundingClientRect(); return b.height < 23.5 || b.bottom > pr.bottom + 1 || b.right > pr.right + 1 || (!x.closest('.rh-proj-list') && x.scrollWidth > x.clientWidth + 1); }).map((x) => x.textContent),
          scrolls: pinned.scrollHeight - pinned.clientHeight,
        };
      });
      ok(got.seen >= most, `${hash}: ${got.seen} chapters in sight, wanted ${most}: ${JSON.stringify(got)}`);
      ok(got.paneOver > 1.5, `${hash}: the chapters have half as much again as the room of the links: ${JSON.stringify(got)}`);
      equal(got.cut, [], `${hash}: no link is cut`);
      ok(got.scrolls <= 1, `${hash}: the links do not scroll: ${got.scrolls}`);
    }
  });
}

await check('in every theme the links of the project stand on no more lines than in Mordant', async () => {
  const a = await t.archive(NOVEL);
  for (const title of ['A Second Harbour With A Rather Long Name', 'Third Quay']) await a.api('POST', '/api/manuscripts', { title, kind: 'novel' });
  const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
  const themes = [...fs.readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8').matchAll(/(?:href|data-lazy)="themes\/([\w-]+)\/theme\.css"/g)].map((m) => m[1]);
  ok(themes.length >= 11 && themes.includes('mordant'), `themes: ${themes}`);
  const lines = {};
  for (const theme of ['mordant', ...themes.filter((x) => x !== 'mordant')]) {
    await p.goto('about:blank');
    await p.goto(`${a.base}/ui/index.html?nav=left&theme=${theme}&light=day&nohint#studio/${t.MS}/home`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-table');
    if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
    await p.waitForFunction(() => document.querySelectorAll('.rh-proj-list .rh-item').length === 3);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(700);
    lines[theme] = await p.evaluate(() => [...document.querySelectorAll('#rail-here :is(.rh-tools-grid, .rh-proj-list)')].map((list) => new Set([...list.querySelectorAll('.rh-item')].map((x) => Math.round(x.getBoundingClientRect().top))).size));
  }
  // A theme's letters may be wider than Mordant's, which can take one line more; one under another is seven.
  const most = lines.mordant.map((n) => n + 1);
  equal(Object.entries(lines).filter(([, got]) => got.some((n, i) => n > most[i])), [], `lines of links, Mordant ${lines.mordant}: ${JSON.stringify(lines)}`);
  console.log('lines', JSON.stringify(lines));
});

await t.finish();
