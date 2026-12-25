#!/usr/bin/env node
// UI test: in Glossa every chapter in the contents of a book ends in a rule as long as the chapter is beside the longest, and red
// as far as you have read. It stands nearer to its own name than to the next, drawing it moves no row, nobody hears it, and it goes when the theme does.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), must = (ok, what) => { if (!ok) throw new Error(what); }, near = (a, b, by, what) => must(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
const LINE = 'The ice was sounded before it broke up, early in the year, with a compass, a chain and a line. '.repeat(5), LONG = [2, 8, 4, 1], SUM = 15; // paragraphs
let srv = null, browser = null;
try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Soundings', chapters: LONG.map((n, i) => ({ title: ['Early', 'The Long One, which Has a Name that Takes More than a Single Line', 'Later', 'Last'][i], body: Array(n).fill(LINE) })) }), 'one.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Many', chapters: Array.from({ length: 300 }, (_, i) => ({ title: 'Part ' + (i + 1), body: Array(1 + i % 3).fill(LINE) })) }), 'many.epub');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const id = (title) => 'w-' + title.toLowerCase();
  const open = async (title, theme = 'glossa') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#reader/${id(title)}`); await page.waitForSelector('.book .fpara, .book p'); await page.waitForTimeout(300); };
  // How far you are, as the Reader keeps it.
  const at = (title, book) => page.evaluate(async ([key, book]) => { const { store } = await import('/ui/js/store.js'); store.set(key, { ...store.get(key, {}), book }); }, ['place.' + id(title), book]);
  const press = () => page.locator('.read-foot').getByRole('button', { name: 'Contents', exact: true }).click();
  const drawn = () => page.evaluate(() => [...document.querySelectorAll('.page-panel .pp-row.chapter')].map((r) => { const x = r.querySelector('.gl-long'); if (!x) return null; const b = x.getBoundingClientRect(); return { wide: b.width, high: b.height, read: parseFloat(getComputedStyle(x).getPropertyValue('--read')) / 100, inside: b.top >= r.querySelector('.pp-t').getBoundingClientRect().bottom && b.bottom < r.getBoundingClientRect().bottom, own: b.top - r.querySelector('.pp-t').getBoundingClientRect().bottom, next: (r.nextElementSibling?.querySelector('.pp-t').getBoundingClientRect().top ?? 1e6) - b.bottom, hidden: x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).pointerEvents === 'none' }; }));
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.page-panel .pp-row')].map((r) => Math.round(r.getBoundingClientRect().height * 10)).join());
  const shown = () => page.waitForSelector('.page-panel .gl-long', { state: 'attached' });

  await runner.check('each rule is as long as its chapter beside the longest, and the longer the heavier', async () => {
    await open('Soundings'); await at('Soundings', 6 / SUM); await press(); await shown(); const x = await drawn(); must(x.length === 4 && x.every(Boolean), 'a chapter has none');
    x.forEach((r, i) => { near(r.wide / x[1].wide, LONG[i] / 8, .02, 'length of chapter ' + (i + 1)); must(r.inside, 'it leaves the row of its chapter, or stands in its name'); must(r.own * 2 < r.next, `${r.own} from its own name, ${r.next} from the next`); must(r.high <= 6.5, r.high + ' high'); must(r.hidden, 'it is heard or in the way'); });
    must(x[1].high > x[2].high && x[2].high > x[0].high && x[0].high > x[3].high, 'the longer is not heavier');
  });
  await runner.check('it is red as far as you have read', async () => {
    const see = async (parts, want) => { await press(); await at('Soundings', parts / SUM); await press(); await shown(); (await drawn()).forEach((r, i) => near(r.read, want[i], .03, `${parts} of ${SUM} read, chapter ${i + 1}`)); };
    (await drawn()).forEach((r, i) => near(r.read, [1, .5, 0, 0][i], .03, 'chapter ' + (i + 1)));
    await see(0, [0, 0, 0, 0]); await see(12, [1, 1, .5, 0]); await see(15, [1, 1, 1, 1]);
  });
  await runner.check('names found by searching have theirs, and passages have none', async () => {
    await page.locator('.page-panel .pp-find').first().fill('Later'); await page.waitForFunction(() => document.querySelectorAll('.page-panel .pp-row.chapter .gl-long').length === 1); near((await drawn())[0].read, 1, .01, 'read');
    await page.locator('.page-panel .pp-find').first().fill('compass'); await page.waitForSelector('.page-panel .pp-row.words'); must(await page.locator('.gl-long').count() === 0, 'a passage has a rule'); await page.keyboard.press('Escape');
  });
  await runner.check('it does not outlast the theme, and moves no row', async () => {
    await press(); await shown(); const tall = await rows();
    await page.evaluate(async () => (await import('/ui/js/themes.js')).userSetTheme('mordant')); await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && !document.querySelector('.gl-long'));
    await page.evaluate(async () => (await import('/ui/js/themes.js')).userSetTheme('glossa')); await page.waitForFunction(() => document.documentElement.dataset.theme === 'glossa'); await shown();
    must((await drawn()).length === 4 && await page.locator('.gl-long').count() === 4, 'back in Glossa a chapter has none, or two');
    await page.evaluate(() => document.querySelectorAll('.gl-long').forEach((x) => x.remove())); must(await rows() === tall, 'a row is taller with it');
  });
  await runner.check('three hundred chapters have three hundred, at every size inside the panel', async () => {
    for (const [width, height] of [[700, 800], [1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await open('Many'); await press(); await shown();
      const bad = await page.evaluate(() => { const list = document.querySelector('.page-panel .pp-list').getBoundingClientRect(), all = [...document.querySelectorAll('.gl-long')]; return all.length !== 300 ? all.length + ' of them' : all.some((x) => { const b = x.getBoundingClientRect(); return b.left < list.left || b.right > list.right || b.width < 4; }) ? 'one is outside, or too small to see' : ''; }); must(!bad, `${width}×${height}: ${bad}`);
    }
  });
  must(!errors.length, errors.join('\n'));
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
