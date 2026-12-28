import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const moby = 'w-moby-dick', walden = 'w-walden-and-on-the-duty-of-civil-disobedience', frank = 'w-frankenstein';
const t = await openReader([moby, walden, frank]);
t.timezoneId = 'UTC';
const folder = path.join(t.dir, 'reading', 'sessions');
fs.mkdirSync(folder, { recursive: true });

function sitting(book, day, hour, from) {
  const dir = path.join(t.dir, 'books', book, 'text');
  const chapter = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).find(c => c.words > 1200);
  const start = Date.UTC(2026, 11, day, hour);
  return {
    id: book + '-' + day + '-' + hour, book, chapter: chapter.id,
    start: new Date(start).toISOString(), end: new Date(start + 420000).toISOString(),
    from, to: from + 1500, kind: 'read', words: 1500, seconds: 420, paceSeconds: 420, paceWords: 1500, pages: 6, printed: false,
  };
}

const rows = [sitting(walden, 24, 19, 0)];
const save = () => fs.writeFileSync(path.join(folder, '2026-12.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
save();

await t.runner.check('one evening frames a single candle calmly without an empty calendar', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.clock.setFixedTime(new Date('2026-12-24T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 1, 'one candle');
  equal(await p.locator('.cd-months').count(), 0, 'no month strip');
  ok((await p.innerText('.cd-callouts')).includes('Walden'), 'names the book');
});

await t.runner.check('the Reader door to Your reading appears from the first evening even in another book', async () => {
  const p = await t.page('#reader/t-moby-dick-42');
  await p.waitForSelector('.read-door .read-year.is-alone');
  ok((await p.innerText('.read-door')).includes('Your reading'), 'plain door label');
  await p.click('.read-door .read-year');
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 1, 'opens Your reading directly');
});

rows.unshift(sitting(moby, 22, 17, 0), sitting(moby, 24, 18, 100));
rows.push(sitting(frank, 23, 19, 0));
save();

await t.runner.check('a three-day beginning renders cleanly across all eleven themes without overflow or errors', async () => {
  const errs = [];
  const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=proof' });
  p.on('pageerror', e => errs.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-24T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 3, 'three candles');

  for (const theme of ['proof', 'mordant', 'legenda', 'zwischenraum', 'lucubration', 'engine', 'fairsheet', 'glossa', 'habitus', 'selvedge', 'tacet']) {
    for (const light of ['day', 'night']) {
      await p.evaluate(async ([th, lt]) => {
        await window.AX.userSetTheme(th);
        await window.AX.setLight(lt);
      }, [theme, light]);
      // Theme changes can remount the page. Measure the same frame that is ready.
      const frame = await p.waitForFunction(([th, lt]) => {
        const { theme, light } = document.documentElement.dataset;
        if (theme !== th || light !== lt) return false;
        const page = document.querySelector('.cd-page');
        const canvas = document.querySelector('.cd-canvas');
        if (!canvas?.width || !canvas.height || document.querySelectorAll('.cd-hit').length !== 3) return false;
        const info = document.querySelector('.cd-book-info')?.getBoundingClientRect();
        return {
          theme: document.documentElement.dataset.theme,
          light: document.documentElement.dataset.light,
          w: canvas?.width || 0,
          h: canvas?.height || 0,
          fits: !info || info.bottom <= window.innerHeight + 2,
          noXOverflow: page.scrollWidth <= page.clientWidth + 2,
        };
      }, [theme, light]);
      const geom = await frame.jsonValue();
      await frame.dispose();
      equal(geom.theme, theme, `theme ${theme}`);
      equal(geom.light, light, `light ${light}`);
      ok(geom.w > 200 && geom.h > 200 && geom.fits && geom.noXOverflow, `${theme}/${light}: ${JSON.stringify(geom)}`);
    }
  }
  equal(errs.length, 0, 'no page errors: ' + errs.join('; '));
});

await t.finish();
