#!/usr/bin/env node
// A note on an earlier day: found from the note, chosen along the edge by keys and by pointer, brought back, undone, kept beside, put together, forgotten.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes', 'Bar'), file = n => path.join(root, n + '.md'), read = n => fs.readFileSync(file(n), 'utf8');
  fs.mkdirSync(root, { recursive: true });
  const yours = path.join(srv.archiveDir, 'memory', 'yours', '2026-12-10-fog.md'), fog = words => `---\nid: h-2026-12-10\ndate: 2026-12-10\ntitle: 10 December 2026\nkind: journal\nvoice: human\n---\n\n${words}\n`;
  fs.mkdirSync(path.dirname(yours), { recursive: true });
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const text = (post, more = '') => `The bar has moved.\n\n${post} feet at the post.\n\nThe pilot laughed.\n${more}`;
  const draft = path.join(srv.archiveDir, 'manuscripts', 'ms-bar'), flood = path.join(draft, '01-chapter.md'), chapter = words => fs.writeFileSync(flood, words + '\n');
  fs.mkdirSync(draft, { recursive: true }); fs.writeFileSync(path.join(draft, 'manuscript.json'), JSON.stringify({ id: 'ms-bar', title: 'The Bar', kind: 'novel', chapters: [{ id: 'ms-bar/01', n: 1, title: '', file: '01-chapter.md' }] }));
  const NAMES = ['Back', 'Beside', 'Hand', 'Late', 'Forget', 'Gone'];
  for (const [n, post] of [[40, 'Five'], [9, 'Six'], [8, 'Six'], [2, 'Seven']]) {
    for (const x of NAMES) fs.writeFileSync(file(x), text(post));
    fs.writeFileSync(yours, fog(post + ' boats went out.'));
    chapter(n === 40 ? 'It came at noon.' : `It came at ${n === 9 ? 'dusk' : 'dawn'}.\n\nThe widow counted ninety steps.\n\nNobody asked.`);
    await captureArchiveSnapshot(srv.archiveDir, { auto: true, day: day(n) });
  }
  chapter('It came at midnight.\n\nNobody asked.\n\nThe lamp was out.');
  for (const x of NAMES) fs.writeFileSync(file(x), text('Nine', '\nBox 14.\n'));
  fs.writeFileSync(yours, fog('Nine boats went out.'));
  fs.unlinkSync(file('Gone')); fs.writeFileSync(file('New'), 'Written today.\n');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const goTo = hash => page.evaluate(x => { location.hash = x; }, hash);
  const note = n => `#human-memory/n/Bar/${n}.md`, at = n => page.waitForFunction(x => decodeURIComponent(location.hash) === x, note(n));
  const button = name => page.getByRole('button', { name, exact: true });
  const side = i => page.locator('.tw-side').nth(i);
  const shows = words => page.waitForFunction(w => document.querySelector('.tw-text')?.textContent.includes(w), words);
  const open = async n => { await goTo('#library'); await goTo(`#days/memory/notes/Bar/${n}.md`); await shows('Seven'); };

  await runner.check('the note’s menu leads to its earlier days, one line for each day it changed', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${note('Back')}`);
    await page.locator('.ns .nc-more').press('Enter');
    await page.getByRole('menuitem', { name: 'Earlier days' }).or(button('Earlier days')).first().click();
    await shows('Seven');
    must((await page.locator('.eg-row').count()) === 3, 'lines: ' + await page.locator('.eg-row').count());
    must((await page.locator('.tw-side mark').allTextContents()).join('|') === 'Nine|Seven|Box 14.', 'marked: ' + await page.locator('.tw-side mark').allTextContents());
    const on = await page.locator('#places [aria-current]').allTextContents(); must(on.join() === 'Notes', 'marked in the bar: ' + on);
  });
  await runner.check('Down goes to the day before, and the address keeps it', async () => {
    must(await page.evaluate(() => document.activeElement.classList.contains('eg-list')), 'the edge does not have the focus');
    await page.keyboard.press('ArrowDown'); await shows('Six');
    await page.keyboard.press('ArrowDown'); await shows('Five');
    await page.keyboard.press('Home'); await shows('Seven');
    await page.keyboard.press('End'); await shows('Five');
    await page.reload(); await shows('Five');
    must((await page.locator('.eg-row[aria-selected=true]').count()) === 1, 'one is chosen');
  });
  await runner.check('a line is chosen by pressing it', async () => {
    await page.locator('.eg-row').nth(1).click(); await shows('Six');
  });
  await runner.check('it is brought back as it was, and Undo gives you today’s again', async () => {
    const now = read('Back');
    await button('Bring back').press('Enter'); await at('Back');
    must(read('Back') === text('Six'), 'the file: ' + read('Back'));
    await page.waitForFunction(() => document.querySelector('.ns .sheet, .ns')?.textContent.includes('Six feet'));
    await page.locator('#toast button').click();
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('As it was'));
    must(read('Back') === now, 'not as it was: ' + read('Back'));
  });
  await runner.check('it is kept beside today’s, which stays', async () => {
    const now = read('Beside');
    await open('Beside'); await button('Keep beside').press('Enter'); await at('Beside');
    const files = fs.readdirSync(root).filter(x => x.startsWith('Beside'));
    must(files.length === 2 && read('Beside') === now, files.join());
    must(files.some(x => fs.readFileSync(path.join(root, x), 'utf8') === text('Seven')), 'the earlier words');
  });
  await runner.check('one passage of that day, in today’s page; Escape forgets nothing you wrote', async () => {
    await open('Hand');
    await side(1).press('Enter');
    must((await side(1).getAttribute('aria-pressed')) === 'true', 'not taken');
    await button('Put together').press('Enter');
    must((await page.inputValue('.tw-hand')) === text('Seven', '\nBox 14.\n'), 'made: ' + await page.inputValue('.tw-hand'));
    await page.keyboard.press('Control+End'); await page.keyboard.type('Ask the clerk.');
    await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork');
    await button('Put together').press('Enter');
    must((await page.inputValue('.tw-hand')).endsWith('Ask the clerk.'), 'what you wrote is gone');
    await button('Keep this').press('Enter'); await at('Hand');
    must(read('Hand') === text('Seven', '\nBox 14.\n') + 'Ask the clerk.', read('Hand'));
  });
  await runner.check('one passage you cut goes back into its chapter, and what you wrote since stays; not when the chapter has just changed', async () => {
    const taken = async () => { await goTo('#library'); await goTo('#days/manuscripts/ms-bar/01-chapter.md'); await shows('ninety'); const fork = page.locator('.tw-fork', { hasText: 'ninety' }); await fork.locator('.tw-side').last().press('Enter'); await button('Put together').press('Enter'); };
    const made = 'It came at midnight.\n\nThe widow counted ninety steps.\n\nNobody asked.\n\nThe lamp was out.\n', now = fs.readFileSync(flood, 'utf8');
    await taken(); must((await page.inputValue('.tw-hand')) === made, 'made: ' + JSON.stringify(await page.inputValue('.tw-hand')));
    chapter('Written meanwhile.'); await button('Keep this').press('Enter'); await page.waitForFunction(() => /just changed/.test(document.body.textContent));
    must(fs.readFileSync(flood, 'utf8') === 'Written meanwhile.\n', 'it was written over'); must((await page.inputValue('.tw-hand')) === made, 'what you put together is gone');
    fs.writeFileSync(flood, now); await taken(); await button('Keep this').press('Enter'); await page.waitForFunction(() => location.hash === '#studio/ms-bar/01' && document.querySelector('#main')?.textContent.includes('ninety steps'));
    must(fs.readFileSync(flood, 'utf8') === made, 'the file: ' + fs.readFileSync(flood, 'utf8')); const [its] = JSON.parse(fs.readFileSync(path.join(draft, 'manuscript.json'), 'utf8')).chapters; must(its.title === '' && its.file === '01-chapter.md', 'it had no title: ' + JSON.stringify(its));
  });
  await runner.check('when the page changed meanwhile nothing is brought back, and what you wrote stays', async () => {
    await open('Late'); await button('Put together').press('Enter'); await page.fill('.tw-hand', 'Mine by hand.');
    fs.writeFileSync(file('Late'), text('Ten'));
    await button('Keep this').press('Enter');
    await page.waitForFunction(() => /just changed/.test(document.body.textContent));
    must(read('Late') === text('Ten'), 'it was written over');
    await page.waitForFunction(() => document.querySelector('.tw-hand')?.value === 'Mine by hand.');
    await button('Back to both').press('Enter'); await shows('Ten');
  });
  await runner.check('a page that is gone can be brought back', async () => {
    await goTo('#days/memory/notes/Bar/Gone.md'); await page.waitForFunction(() => /Seven feet/.test(document.querySelector('.tw-text')?.textContent) && !document.querySelector('.tw-side'));
    await button('Bring back').press('Enter'); await at('Gone');
    must(read('Gone') === text('Seven'), 'the file');
  });
  await runner.check('a day of the daybook has earlier days too, without what stands above it in its file', async () => {
    await goTo('#human-memory');
    await page.locator('.db-day[data-id="h-2026-12-10"] .db-then').press('Enter');
    await page.getByRole('menuitem', { name: 'Earlier days' }).press('Enter');
    await page.waitForSelector('.tw-fork');
    must((await page.textContent('.tw-head h1')) === '10 December 2026', await page.textContent('.tw-head h1'));
    must((await page.locator('.tw-side').allTextContents()).join('|') === 'Nine boats went out.|Seven boats went out.', (await page.locator('.tw-side').allTextContents()).join('|'));
    must(!/voice|journal/.test(await page.textContent('.tw-text')), 'the top of the file is shown');
    await button('Bring back').press('Enter');
    await page.waitForFunction(() => /Seven boats/.test(document.querySelector('.db-day[data-id="h-2026-12-10"]')?.textContent || ''));
    must(fs.readFileSync(yours, 'utf8') === fog('Seven boats went out.'), 'the file');
  });
  await runner.check('one passage of an earlier day goes into a day of the daybook, and the top of its file stays', async () => {
    fs.writeFileSync(yours, fog('Nine boats went out.\n\nNone came back.'));
    await goTo('#library'); await goTo('#days/memory/yours/2026-12-10-fog.md'); await page.waitForFunction(() => /None came back/.test(document.querySelector('.tw-text')?.textContent));
    await page.keyboard.press('Home'); await page.locator('.eg-row').last().click(); await shows('Five boats');
    await side(1).press('Enter'); await button('Put together').press('Enter');
    must((await page.inputValue('.tw-hand')) === 'Five boats went out.\n', 'made: ' + JSON.stringify(await page.inputValue('.tw-hand')));
    await page.keyboard.press('Control+End'); await page.keyboard.type('Fog.');
    // another day and back: what was pressed and written is still there
    await page.locator('.eg-row').first().click(); await page.waitForSelector('.tw-fork');
    await page.locator('.eg-row').last().click(); await shows('Five boats');
    await button('Put together').press('Enter');
    must((await page.inputValue('.tw-hand')).endsWith('Fog.'), 'what you wrote is gone');
    await button('Keep this').press('Enter');
    await page.waitForFunction(() => /Fog\./.test(document.querySelector('.db-day[data-id="h-2026-12-10"]')?.textContent || ''));
    must(fs.readFileSync(yours, 'utf8') === fog('Five boats went out.') + 'Fog.', fs.readFileSync(yours, 'utf8'));
  });
  await runner.check('of two files of one day without a name of their own, neither is written in place of the other', async () => {
    const two = ['alpha', 'beta'].map(x => path.join(path.dirname(yours), '2026-12-08-' + x + '.md'));
    fs.writeFileSync(two[0], 'old.\n'); fs.writeFileSync(two[1], 'Beta old.\n'); await captureArchiveSnapshot(srv.archiveDir, { auto: true, day: day(3) });
    fs.writeFileSync(two[0], 'new.\n'); fs.writeFileSync(two[1], 'Beta new.\n');
    await goTo('#library'); await page.waitForFunction(async () => { const { A, refresh } = await import('/ui/js/archive.js'); if (!A.get('h-2026-12-08')) await refresh([{ kind: 'notes' }]); return !!A.get('h-2026-12-08'); }, null, { polling: 300 });
    let may = 0;
    for (const [i, x] of ['alpha', 'beta'].entries()) {
      await goTo('#library'); await goTo('#days/memory/yours/2026-12-08-' + x + '.md'); await page.waitForSelector('.tw-fork');
      if (!(await button('Put together').count())) continue;
      may++; await side(1).press('Enter'); await button('Put together').press('Enter'); await button('Keep this').press('Enter');
      for (let n = 0; n < 90 && !two.some(x => /old/.test(fs.readFileSync(x, 'utf8'))); n++) await page.waitForTimeout(100);
      must(/old/.test(fs.readFileSync(two[i], 'utf8')) && /new/.test(fs.readFileSync(two[1 - i], 'utf8')), 'the other file was written');
      break;
    }
    must(may === 1, 'one of the two can be written: ' + may);
  });
  await runner.check('a note kept beside, or brought back from nothing, is in its folder at once', async () => {
    await goTo('#human-memory/f/Bar'); await page.waitForFunction(() => /Late/.test(document.querySelector('#main').textContent));
    const before = fs.readdirSync(root); await goTo('#library'); await goTo('#days/memory/notes/Bar/Late.md'); await button('Keep beside').press('Enter'); await at('Late');
    const made = fs.readdirSync(root).find(x => !before.includes(x)).replace('.md', '');
    await goTo('#human-memory/f/Bar'); await page.waitForFunction(x => document.querySelector('#main').textContent.includes(x), made);
    fs.unlinkSync(file('Gone'));
    await goTo('#human-memory/f/Bar'); await page.waitForFunction(() => /Late/.test(document.querySelector('#main').textContent));
    await goTo('#days/memory/notes/Bar/Gone.md'); await button('Bring back').press('Enter'); await at('Gone');
    await goTo('#human-memory/f/Bar'); await page.waitForFunction(() => /Gone/.test(document.querySelector('#main').textContent));
  });
  await runner.check('forgetting asks once, begins on the answer that keeps them, and leaves the page itself', async () => {
    await open('Forget'); await button('Bring back').press('Enter'); await at('Forget'); // which leaves a copy in the trash
    const now = read('Forget'), copies = () => fs.readdirSync(path.join(srv.archiveDir, '.trash')).filter(f => f.endsWith('Bar__Forget.md')).length, kept = () => fs.readdirSync(path.join(srv.archiveDir, 'history', 'days')).filter(d => fs.readFileSync(path.join(srv.archiveDir, 'history', 'days', d), 'utf8').includes('Bar/Forget.md')).length;
    must(copies() === 1, 'copies in the trash: ' + copies());
    await goTo('#library'); await goTo('#days/memory/notes/Bar/Forget.md'); await button('Forget these days').press('Enter');
    must((await page.evaluate(() => document.activeElement.textContent)) === 'Keep them', 'the focus');
    await page.keyboard.press('Escape');
    must((await button('Forget these days').count()) === 1 && kept() > 0, 'Escape did not keep them');
    await button('Forget these days').press('Enter'); await button('Forget them').press('Enter');
    await page.waitForFunction(() => /No earlier days yet/.test(document.querySelector('#main').textContent));
    must(read('Forget') === now && kept() === 0 && copies() === 0, 'left: ' + kept() + ', ' + copies());
  });
  await runner.check('from a day you open the page that had the name then, and it comes back beside the one that has it now', async () => {
    fs.writeFileSync(file('Twice'), 'A bell.\n'); const { id } = await captureArchiveSnapshot(srv.archiveDir, { name: 'Bell', checkpoint: true }); await trashPath(srv.archiveDir, 'Bar/Twice.md');
    fs.writeFileSync(file('Twice'), 'A lamp.\n'); await captureArchiveSnapshot(srv.archiveDir, { name: 'Lamp', checkpoint: true }); await moveNoteOrFolder(srv.archiveDir, 'Bar/Twice.md', 'Bar/Lamp.md');
    fs.writeFileSync(file('Twice'), 'A rope.\n');
    await goTo('#days?v=' + encodeURIComponent(id)); await page.locator('a.ad-row', { hasText: 'Twice' }).first().press('Enter'); await shows('A bell.');
    await page.reload(); await shows('A bell.'); must((await page.locator('.eg-row').count()) === 1, 'lines: ' + await page.locator('.eg-row').count());
    await button('Bring back').press('Enter'); await at('Twice 2');
    must(read('Twice') === 'A rope.\n' && read('Twice 2') === 'A bell.\n' && read('Lamp') === 'A lamp.\n', 'the three of them');
  });
  await runner.check('a page with no earlier days says so, and leads back', async () => {
    await goTo('#days/memory/notes/Bar/New.md'); await page.waitForFunction(() => /No earlier days yet/.test(document.querySelector('#main').textContent) && location.hash.includes('New'));
    await page.getByRole('link', { name: 'Back to the page' }).press('Enter'); await at('New');
  });
  await runner.check('the edge by itself: names always stand, Enter goes beneath the day and Escape back, new days keep the chosen one, a held key asks once', async () => {
    const got = await page.evaluate(async () => {
      const { edge } = await import('/ui/js/edge.js'), day = i => new Date(2026, 5, 20 - i, 9).toISOString(), until = async is => { for (const t = performance.now(); !is() && performance.now() - t < 8000;) await new Promise(r => setTimeout(r, 10)); }; // what it never came to is said below
      const all = Array.from({ length: 300 }, (_, i) => ({ key: 'k' + i, at: day(i), words: 80000 - i * 40 + (i === 3 ? 900 : 0), name: { 4: 'Before Lena read it', 200: 'First whole draft' }[i] }));
      const asked = [], out = {}, box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0 auto 0 0;width:300px;height:700px;display:flex;flex-direction:column;z-index:99';
      const e = edge(all, { chosen: 'k0', now: 80010, choose: k => asked.push(k) }); e.el.style.flex = '1';
      box.append(e.el); document.body.append(box);
      const list = box.querySelector('.eg-list'), key = (k, repeat = false) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, repeat, bubbles: true, cancelable: true }));
      const named = () => [...box.querySelectorAll('.eg-name')].filter(x => x.offsetHeight > 10 && x.getBoundingClientRect().bottom <= 701).map(x => x.textContent).join();
      await until(() => named().split(',').length === 2); out.names = named();
      out.marks = [0, 2, 3].map(i => box.querySelectorAll('.eg-row')[i].querySelector('u, s')?.tagName).join();
      list.focus(); key('ArrowDown'); await until(() => asked.length);
      await new Promise(r => setTimeout(r, 150)); // longer than the edge rests: only a key that is held is not asked for at once now
      for (let i = 0; i < 19; i++) key('ArrowDown', true); await until(() => asked.length > 1);
      out.asked = [asked[0], asked.at(-1), asked.length];
      const b = document.createElement('input'); b.style.height = '120px'; e.beneath(b);
      const top = x => x.getBoundingClientRect(), fits = () => top(b).top >= top(box.querySelector('[aria-selected=true]')).bottom - 1 && top(box.querySelectorAll('.eg-row')[21]).top >= top(b).bottom - 1;
      await until(() => fits() && named().split(',').length === 2); out.room = fits(); out.after = named();
      key('Enter'); out.inside = document.activeElement === b; key('Escape'); out.back = document.activeElement === list;
      e.set([{ key: 'new', at: day(-1), words: 5 }, ...all], 80010); out.kept = box.querySelector('[aria-selected=true]').id;
      b.focus(); e.set(all.filter(x => x.key !== 'k20'), 80010); out.focus = document.activeElement === list; await until(() => asked.at(-1) !== 'k20'); out.gone = asked.at(-1);
      asked.push(null); e.set([]); e.set(all.slice(0, 2)); await until(() => asked.at(-1)); out.filled = asked.at(-1);
      const few = document.createElement('div'); few.style.cssText = 'position:fixed;top:0;left:400px;width:280px;height:300px;display:flex;flex-direction:column';
      const small = edge(all.slice(0, 6).map((x, i) => ({ ...x, name: i % 3 ? undefined : 'Named ' + i }))); small.el.style.flex = '1'; few.append(small.el); document.body.append(few);
      const stand = () => [...few.querySelectorAll('.eg-name')].filter(x => x.offsetHeight > 10).length; await until(() => stand() === 2); out.few = stand(); small.destroy(); few.remove();
      const two = edge(all.slice(0, 3)), ink = getComputedStyle(box.querySelector('.eg-row:not(.open)')).color; box.append(two.el);
      out.ids = new Set([...box.querySelectorAll('[id]')].map(x => x.id)).size === box.querySelectorAll('[id]').length;
      box.style.setProperty('--eg-soft', 'rgb(1, 2, 3)'); out.ink = getComputedStyle(box.querySelector('.eg-row:not(.open)')).color === 'rgb(1, 2, 3)' && ink !== 'rgb(1, 2, 3)';
      two.destroy(); e.destroy(); box.remove(); return out;
    });
    must(got.names === 'Before Lena read it,First whole draft' && got.after === got.names, 'names: ' + got.names + ' / ' + got.after);
    must(got.marks === 'U,S,U', 'added and taken out: ' + got.marks);
    must(got.asked[0] === 'k1' && got.asked[1] === 'k20' && got.asked[2] === 2, 'asked: ' + got.asked);
    must(got.ids && got.ink, 'two edges, and their ink: ' + got.ids + ', ' + got.ink);
    must(got.focus && got.filled === 'k0' && got.few === 2, 'focus, a list filled again, names in a small one: ' + JSON.stringify(got));
    must(got.room && got.inside && got.back, 'beneath the day: ' + JSON.stringify(got));
    must(/^eg-\d+-21$/.test(got.kept) && got.gone && got.gone !== 'k20', 'after new days: ' + got.kept + ', ' + got.gone);
  });
  await runner.check('no errors on the page', async () => must(!errors.length, errors.join('; ')));
} catch (e) {
  await runner.check('the page could be driven', () => { throw e; });
} finally {
  if (browser) await browser.close();
  closeAllNoteIndexes(); // opened here too, and Windows deletes no open file
  if (srv) await (srv.close ? srv.close() : srv.stop());
}
process.exit(runner.finish() ? 1 : 0);
