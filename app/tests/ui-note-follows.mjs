#!/usr/bin/env node
// A note that is open while its file is written elsewhere: with nothing unsaved the page takes the new words by itself, and your cursor
// and what you are looking at stay where they were. With something unsaved nothing moves, and both versions are kept.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null, page = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes', 'Bar'), file = n => path.join(root, n + '.md');
  /** As a sync program writes: whole, beside it, and then in its place. */
  // On Linux the server does not hear of a file again once it was replaced (#78): there the window is come back to instead.
  const nudge = () => page?.evaluate(() => { setTimeout(() => dispatchEvent(new Event('focus')), 300); }).catch(() => {});
  const put = (n, text, told = true) => {
    if (told && process.platform === 'linux') nudge();
    const part = path.join(srv.archiveDir, 'part.tmp');
    fs.writeFileSync(part, text);
    for (let i = 0; ; i++) try { return fs.renameSync(part, file(n)); } catch (e) { if (i > 40) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); } // Windows, while somebody reads it
  };
  const is = n => fs.readFileSync(file(n), 'utf8');
  const long = (from, to) => Array.from({ length: to - from }, (_, i) => `Sounding ${from + i}: ${'four fathoms over sand. '.repeat(6)}\n`).join('\n');
  fs.mkdirSync(root, { recursive: true });
  put('Tides', 'High at noon.\r\n\r\nLow at six.\r\n'); put('Log', long(0, 40)); put('Pilot', 'Ask at the mill.\n'); put('Mill', 'By the bar.\n'); put('Ways', 'See [[Mill]] first.\n'); put('Quiet', 'Slack water.\n');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.__ready = true; }); } };
  });
  const at = async n => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Bar/${n}.md`); await page.waitForSelector('.sheet .md-block'); await page.waitForFunction(() => window.__ready); };
  const shows = words => page.waitForFunction(w => document.querySelector('.sheet').innerText.includes(w), words);
  const count = () => fs.readdirSync(root).filter(n => n.includes('(yours')).length;
  const block = words => page.locator('.sheet .md-block', { hasText: words }).first();
  const top = words => block(words).evaluate(x => Math.round(x.getBoundingClientRect().top));
  /** The browser measures lines the first time they come into view, and moves them a little: until they have stood still. */
  const atRest = () => page.evaluate(async () => { let was = '', still = 0; for (let i = 0; i < 300 && still < 12; i++) { await new Promise(requestAnimationFrame); const now = [...document.querySelectorAll('.sheet > *')].map(x => Math.round(x.getBoundingClientRect().top)).join(); still = now === was ? still + 1 : 0; was = now; } });
  const edit = async words => { await block(words).click({ position: { x: 2, y: 8 } }); await page.waitForSelector('.md-edit:focus'); };
  const box = () => page.evaluate(() => { const b = document.activeElement; return b.matches('.md-edit') ? { words: b.value, a: b.selectionStart, z: b.selectionEnd, top: Math.round(b.getBoundingClientRect().top) } : null; });
  const files = count();

  await runner.check('new words appear by themselves, and what you write next goes into the same file', async () => {
    await at('Tides');
    put('Tides', 'High at one.\r\n\r\nLow at six.\r\n'); await shows('High at one.');
    await edit('Low at six.'); await page.keyboard.press('End'); await page.keyboard.type(' Or seven.');
    await waitForCondition(() => is('Tides') === 'High at one.\r\n\r\nLow at six. Or seven.\r\n', 'not in the file: ' + JSON.stringify(is('Tides')));
    must(count() === files, 'a second copy was made: ' + fs.readdirSync(root));
  });
  await runner.check('the cursor stays between the same letters, and its line where it was, whatever comes above it', async () => {
    await at('Log'); await block('Sounding 20:').scrollIntoViewIfNeeded(); await edit('Sounding 20:'); await atRest();
    await page.evaluate(() => document.activeElement.setSelectionRange(9, 11));
    const was = await box();
    put('Log', 'Begun again.\n\n' + long(0, 40).replace('Sounding 3:', 'Sounding three, twice:')); await page.waitForFunction(() => document.querySelector('.sheet').textContent.includes('Begun again.'));
    const now = await box();
    must(now && now.words === was.words && now.a === 9 && now.z === 11, 'the cursor: ' + JSON.stringify(now)); must(Math.abs(now.top - was.top) <= 1, `the line went from ${was.top} to ${now.top}`);
    put('Log', is('Log').replace('Sounding 20: four', 'Sounding 20: about four')); await page.waitForFunction(() => /about four/.test(document.activeElement.value));
    const then = await box(); must(then.a === 9 && then.z === 11 && Math.abs(then.top - was.top) <= 1, 'its own line written: ' + JSON.stringify(then));
    await page.keyboard.press('ArrowLeft'); await page.keyboard.type('0');
    await waitForCondition(() => is('Log').includes('Sounding 020: about four') && is('Log').startsWith('Begun again.'), 'what was typed then'); must(count() === files, 'a second copy was made: ' + fs.readdirSync(root));
  });
  await runner.check('what is written above and below at once, or begins like your line, does not take the cursor', async () => {
    for (const [name, was, now, line, words, want] of [
      ['Two', '# Pilot\n\nAsk at the mill.\n', '# Pilot and much longer\n\nAsk at the mill.\n\nThe end.\n', 'Ask at', 'Ask at the mill.', 'XAsk at the mill.'],
      ['List', '- bread\n- milk\n', '- bread\n- eggs\n- milk\n', 'bread', null, '- Xmilk'],
      ['Rope', 'We meet the harbour master with the long rope at the old pier.\n', 'We meet the harbour warden with the very long and heavy rope at the old pier.\n\nThe end.\n', 'We meet', 'pier', 'old Xpier'],
      ['Milk', '- bread\n- [ ] buy milk\n', '- bread\n- [ ] buy eggs\n- [ ] buy milk and two loaves\n', 'buy', 'milk', 'buy Xmilk'],
      ['Wind', 'Fog.\n\nThe wind drops.\n', 'Fog.\n\nThe tide turns.\n\nThe wind drops.\n', 'The wind', 'The wind drops.', 'XThe wind drops.'],
    ]) {
      put(name, was); await at(name); await edit(line);
      await page.evaluate(w => { const b = document.activeElement, i = w ? b.value.indexOf(w) : b.value.indexOf('milk'); b.setSelectionRange(i, i); }, words);
      put(name, now); await page.waitForFunction(([w, t]) => (document.querySelector('.sheet').innerText + document.activeElement.value).includes(w) && document.activeElement.matches('.md-edit') && t, [{ Two: 'The end.', Rope: 'The end.', Milk: 'eggs', List: 'eggs', Wind: 'The tide turns.' }[name], true]);
      await page.keyboard.type('X'); await waitForCondition(() => is(name).includes('X'), name + ' was not saved');
      must(is(name) === now.replace(want.replace('X', ''), want), name + ': ' + JSON.stringify(is(name)));
    }
    must(count() === files, 'a second copy was made');
  });
  await runner.check('when the line you were in is gone, nothing you type goes into another', async () => {
    put('Gone', 'One.\n\nThe ferry did not run.\n\nThree.\n'); await at('Gone'); await edit('The ferry');
    put('Gone', 'One.\n\nThree.\n'); await page.waitForFunction(() => !document.querySelector('.md-edit') && !/ferry/.test(document.querySelector('.sheet').textContent));
    await page.keyboard.type('X'); await page.waitForTimeout(900); must(is('Gone') === 'One.\n\nThree.\n', is('Gone'));
  });
  await runner.check('nor into the line after it, and what you are looking at stays', async () => {
    put('Calls', '- [ ] call Anna\n- [ ] call Omar\n\n' + long(0, 12)); await at('Calls'); await page.getByText('call Anna').click(); await page.waitForSelector('.md-edit:focus'); await page.evaluate(() => { const b = document.activeElement, i = b.value.indexOf('Anna') + 4; b.setSelectionRange(i, i); });
    await atRest(); const was = await top('Sounding 2:'), now = 'Far more.\n\n'.repeat(5) + '- [ ] call Omar today\n\n' + long(0, 12);
    put('Calls', now); await page.waitForFunction(() => /Omar today/.test(document.querySelector('.sheet').textContent)); must(!(await box()), 'the cursor went to another');
    must(Math.abs(await top('Sounding 2:') - was) <= 1, `the page went from ${was} to ${await top('Sounding 2:')}`);
    await page.keyboard.type('X'); await page.waitForTimeout(900); must(is('Calls') === now, is('Calls').slice(0, 120));
  });
  await runner.check('a page you only read stays at the lines you are at', async () => {
    await at('Log'); await page.evaluate(() => { const s = document.querySelector('.ns.scroller'); s.scrollTop = s.scrollHeight / 2; });
    await atRest();
    const name = await page.evaluate(() => { const e = document.querySelector('.ns.scroller').getBoundingClientRect().top; return [...document.querySelectorAll('.sheet .md-block')].find(x => x.getBoundingClientRect().top > e + 5).textContent.slice(0, 13); }), was = await top(name);
    put('Log', 'Much before.\n\n'.repeat(12) + is('Log')); await page.waitForFunction(() => document.querySelector('.sheet').textContent.includes('Much before.'));
    must(Math.abs(await top(name) - was) <= 1, `${name} went from ${was} to ${await top(name)}`);
  });
  await runner.check('an empty line at the end is still yours to write on', async () => {
    await at('Pilot'); await page.click('.sheet-end'); await page.waitForSelector('.md-edit:focus');
    put('Pilot', 'Ask at the mill, early.\n'); await shows('early.'); must(is('Pilot') === 'Ask at the mill, early.\n', 'the file was touched');
    await page.keyboard.type('Bring rope.'); await waitForCondition(() => is('Pilot').startsWith('Ask at the mill, early.\n\nBring rope.'), is('Pilot')); must(count() === files, 'a second copy was made: ' + fs.readdirSync(root));
  });
  await runner.check('words you have selected to copy stay selected, and the new ones come after', async () => {
    await at('Tides'); await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('.sheet .md-block')));
    put('Tides', 'High at two.\n'); await page.waitForTimeout(1200); must((await page.evaluate(() => String(getSelection()))).includes('High at one.'), 'the selection is gone');
    await page.evaluate(() => getSelection().removeAllRanges()); await shows('High at two.');
  });
  await runner.check('a link that follows a note you moved is written on the open page too', async () => {
    await at('Ways');
    await page.evaluate(async () => { const { linksFollowed } = await import('/ui/js/mind/folders.js'), { api } = await import('/ui/js/archive.js'); linksFollowed(await api('POST', '/api/notes/move', { from: 'Bar/Mill.md', to: 'Bar/Old mill.md', updateLinks: true })); });
    await shows('See Old mill first.');
  });
  await runner.check('with something unsaved nothing on the page moves, and both are kept', async () => {
    await at('Pilot'); await edit('Ask at the mill');
    await page.route('**/api/notes/file', r => (r.request().method() === 'PUT' ? setTimeout(() => r.continue().catch(() => {}), 1500) : r.continue()));
    await page.keyboard.press('Home'); await page.keyboard.type('Never ');
    put('Pilot', 'Someone else.\n'); await page.waitForTimeout(900);
    must((await box())?.words.startsWith('Never Ask at the mill'), 'the page moved: ' + JSON.stringify(await box()));
    await page.waitForFunction(() => /yours, /.test(decodeURIComponent(location.hash)));
    must(is('Pilot') === 'Someone else.\n', 'the other one was written over'); const mine = fs.readdirSync(root).find(n => n.startsWith('Pilot (yours')); must(fs.readFileSync(path.join(root, mine), 'utf8').startsWith('Never Ask at the mill'), 'yours is lost');
  });
  await runner.check('a change nobody told of is there when you come back to the window', async () => {
    await page.unroute('**/api/notes/file'); await page.route('**/api/events**', r => r.abort());
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Bar/Quiet.md`); await shows('Slack water.');
    put('Quiet', 'The tide turned.\n', false); await page.waitForTimeout(600); must((await page.textContent('.sheet')).includes('Slack water.'), 'it was told of');
    await page.evaluate(() => dispatchEvent(new Event('focus'))); await shows('The tide turned.'); await page.unroute('**/api/events**');
  });
  await runner.check('a note that is gone stays on the page', async () => {
    await at('Tides'); fs.unlinkSync(file('Tides')); await page.waitForTimeout(900); must((await page.textContent('.sheet')).includes('High at two.'), 'the page went with it');
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
