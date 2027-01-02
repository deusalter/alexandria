#!/usr/bin/env node
// UI test: Notes. A vault of 1,750 notes in folders six deep: opened, written, named, linked, moved, thrown away and found,
// by mouse and keyboard, with the files on disk as the judge.
import fs from 'node:fs';
import path from 'node:path';
import { generateSyntheticVault } from './fixtures/generate-vault.mjs';
import { brokenWords } from './narrow.mjs';
import { authenticateContext, createRunner, launchBrowser, pressShortcut, startRealServer, waitForCondition, dressAll } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  await generateSyntheticVault(root);
  fs.mkdirSync(path.join(root, 'Garden', 'Beds'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const has = name => fs.existsSync(path.join(root, name));
  put('Garden/South wall.md', 'Warm by noon.\r\n\r\n## Soil\r\n\r\nThin.\r\n');
  put('Garden/Diary.md', 'Beans went in by the [[South wall]] today.\n');
  fs.mkdirSync(path.join(root, 'Counted'));
  for (const name of ['Day 10.md', 'Day 2.md', 'Day 1.md', 'Zoo.md', 'apple.md', 'Plan 10.png', 'Plan 9.png']) put('Counted/' + name, name.endsWith('.md') ? 'Some words.\n' : '');
  // How a note begins is kept to 140 letters: in a word, in a link, and in one long run of letters.
  fs.mkdirSync(path.join(root, 'Cut'));
  put('Cut/word.md', 'The tide '.repeat(15) + 'uncovers the bar.\n');
  put('Cut/link.md', 'The tide '.repeat(15) + 'at [[The bar]] is out.\n');
  put('Cut/stop.md', 'The tide '.repeat(14) + 'is out today. Tomorrow it is not.\n');
  put('Cut/space.md', 'The tides '.repeat(14) + 'turn.\n');
  put('Cut/run.md', '潮'.repeat(200) + '\n');
  put('Cut/whole.md', 'Out by noon\n');
  put('Cut/said.md', 'The tide '.repeat(12) + 'is out. He said “Come down.” Then nobody spoke.\n');
  put('Cut/comma.md', 'The tide '.repeat(14) + 'is so low, uncovering the bar.\n');
  put('Cut/german.md', 'The tide '.repeat(13) + 'Er rief: „Komm.“ Niemand sprach.\n');
  put('Cut/french.md', 'The tide '.repeat(13) + 'Il dit : « Viens. » Personne ne parla.\n');
  put('Cut/chinese.md', '潮水退得很远，'.repeat(30) + '\n');
  // One picture and nothing to read, before all the others by its name; and one of each beside it.
  fs.mkdirSync(path.join(root, 'Attic'));
  put('Attic/map.png', Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.mkdirSync(path.join(root, 'Attic too'));
  put('Attic too/map.png', Buffer.from('89504e470d0a1a0a', 'hex'));
  put('Attic too/What it shows.md', 'The bar at low water.\n');
  put('Garden/old.md', Buffer.from([0x63, 0x61, 0x66, 0xe9]));

  // How a note begins, with marks that only mean something in the source.
  fs.mkdirSync(path.join(root, 'Typed'));
  put('Typed/fold.md', '<details>\n<summary>More about the <u>harbour</u></summary>\n\nIt is old.\n');
  put('Typed/foot.md', 'Low water is at noon.^[So says the [[Harbour]] master.] Then it turns.\n');
  put('Typed/table.md', 'Boat | Sails\n--- | ---\nHeron | two\n');
  put('Typed/tight.md', 'Boat|Sails\n---|---\nHeron|two\n\nThey are old.\n');
  put('Typed/code.md', 'Write `<div>one</div>` for <b>one</b> of them.\n');
  put('Typed/year.md', 'She left in 1990. Then $a + b$ - so she said - was all.\n');
  put('Typed/part.md', 'See [[Garden/South wall#Soil]] \\*first\\*,&nbsp;then dig.\n');
  put('Typed/list.md', '1. Bread\n2. Salt\n');
  put('Typed/tasks.md', 'To do:\n- [ ] Dig\n- [x] Sow\n');
  put('Typed/plain.md', 'If a < b, use `<br>` and <3 of them.\n');

  // What a vault keeps its pictures in: more of them than are drawn at once, and a file that is none.
  fs.mkdirSync(path.join(root, 'Prints'));
  for (let i = 0; i < 63; i++) put(`Prints/View ${i}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${i % 2 ? 300 : 900}" height="600"><rect width="100%" height="100%" fill="#6d8f8a"/></svg>`);
  put('Prints/Costs.csv', 'a,b\n');

  // Read once before the browser comes: a slow computer takes some seconds over 1,750 notes the first time.
  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${place}`).then(() => page.reload());
  const open = name => page.waitForFunction(n => decodeURIComponent(location.hash) === '#human-memory/n/' + n, name);
  const row = (kind, words) => page.locator(kind, { hasText: words }).first();

  await runner.check('folders are a page of contents, and a folder opens on its notes', async () => {
    await at('');
    await page.waitForSelector('.nc-dir');
    await page.waitForSelector('.fp-newest .fp-row');
    await row('.nc-dir', 'Garden').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Garden');
    must((await page.locator('.nc-dir', { hasText: 'Beds' }).count()) === 1, 'the folder inside it is missing');
    await page.locator('.nc-way .nc-here').click();
    await page.waitForSelector('.fp-row');
    must((await page.textContent('.fp .ns-title')).trim() === 'Garden', 'the folder is not named');
    await row('.fp-row', 'Diary').click();
    await open('Garden/Diary.md');
    must((await page.textContent('.sheet .wl')) === 'South wall', 'the link does not read as a link');
  });

  await runner.check('a folder with only pictures comes after those with something to read, and says how many', async () => {
    await at('');
    await page.waitForSelector('.nc-dir');
    const said = await page.$$eval('.nc-dir', l => l.map(e => [...e.querySelectorAll('span, b')].map(x => x.textContent)));
    const i = said.findIndex(x => x[0] === 'Attic');
    must(said[i][1] === '1 picture', 'it says ' + said[i][1]);
    must(i === said.length - 1, 'it comes before ' + said[i + 1]);
    must(said.find(x => x[0] === 'Attic too')[1] === '1', 'a folder with a note is not counted by its notes');
  });

  await runner.check('names with numbers are counted, and capitals do not come first', async () => {
    await at('/f/Counted');
    await page.waitForFunction(() => document.querySelectorAll('.nc-tree .nc-note').length === 7);
    must((await page.locator('.nc-tree .nc-note').allTextContents()).join() === 'apple,Day 1,Day 2,Day 10,Zoo,Plan 9.png,Plan 10.png', (await page.locator('.nc-tree .nc-note').allTextContents()).join());

  });

  await runner.check('names that have gone up in the list fade under the line, and none does at its beginning', async () => {
    await at('/f/Cut');
    const gone = (to) => page.evaluate((y) => { const l = document.querySelector('.nc-list'); l.style.maxHeight = '120px'; l.scrollTop = y; return parseFloat(getComputedStyle(l).getPropertyValue('--nc-gone')); }, to);
    await page.waitForFunction(() => document.querySelectorAll('.nc-list a').length > 8);
    await waitForCondition(async () => (await gone(200)) > 20, 'a name is cut under the line');
    await waitForCondition(async () => (await gone(0)) === 0, 'the first name fades');
  });

  await runner.check('how a note begins never stops inside a word', async () => {
    await at('/f/Cut');
    await page.waitForFunction(() => document.querySelectorAll('.fp-opening').length === 11);
    const says = async name => (await row('.fp-row', name).locator('.fp-opening').textContent()).trim();
    const whole = 'The tide '.repeat(15).trim();
    must((await says('word')) === whole + '…', await says('word'));
    must((await says('link')) === whole + ' at…', await says('link'));
    must((await says('stop')) === 'The tide '.repeat(14) + 'is out today.', await says('stop'));
    must((await says('space')) === 'The tides '.repeat(14).trim() + '…', await says('space'));
    must((await says('run')) === '潮'.repeat(140) + '…', await says('run'));
    must((await says('whole')) === 'Out by noon', await says('whole'));
    must((await says('said')) === 'The tide '.repeat(12) + 'is out. He said “Come down.”', await says('said'));
    must((await says('comma')) === 'The tide '.repeat(14) + 'is so low…', await says('comma'));
    must((await says('german')) === 'The tide '.repeat(13) + 'Er rief: „Komm.“', await says('german'));
    must((await says('french')) === 'The tide '.repeat(13) + 'Il dit : « Viens. »', await says('french'));
    must(/^[^…]*远…$/.test(await says('chinese')), await says('chinese'));
    await at('/f/Typed');
    await row('.fp-row', 'fold').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.fp-opening').length === 10);
    for (const [name, words] of [['fold', 'More about the harbour'], ['foot', 'Low water is at noon. Then it turns.'], ['table', 'Boat · Sails · Heron · two'], ['tight', 'Boat · Sails · Heron · two'], ['code', 'Write <div>one</div> for one of them.'], ['year', 'She left in 1990. Then a + b - so she said - was all.'], ['part', 'See South wall › Soil *first*, then dig.'], ['list', 'Bread Salt'], ['tasks', 'To do: Dig Sow'], ['plain', 'If a < b, use <br> and <3 of them.']]) must((await says(name)) === words, `${name}: ${await says(name)}`);
    for (const [typed, read] of [
      ['| Vessel | Masts |\n| --- | :-: |\n| Schooner | two |', 'Vessel · Masts · Schooner · two'],
      ['Vessel|Masts\r\n-|-\r\nSloop|one\r\n\r\nThey are old.', 'Vessel · Masts · Sloop · one They are old.'],
      ['| A |\n| -- |\n| 1 |\nMore.\n\n| C | D |\n|---|---|\n| 3 | - |', 'A · 1 More. C · D · 3 · -'],
      ['Use `` `<div>` `` for a <b>box</b>.', 'Use  <div>  for a box.'],
    ]) {
      const got = await page.evaluate(async s => (await import('/ui/js/mind/folders.js')).asRead(s), typed);
      must(got === read, `where it is found, ${JSON.stringify(typed)} reads ${JSON.stringify(got)}`);
    }
    await at('/n/Garden/Diary.md');
    await page.waitForSelector('.sheet .wl');
  });

  await runner.check('the pictures of a folder lie on its page, and Back leads to the one you opened', async () => {
    await at('/f/Prints');
    const prints = page.locator('a.fp-print'), come = () => page.waitForFunction(() => document.querySelector('.fp-print img')?.naturalWidth > 0);
    await come();
    must((await prints.count()) === 60, `${await prints.count()} at once`);
    must((await page.locator('.fp-print img').count()) < 60, 'those out of sight are read as well');
    must((await page.textContent('a.fp-file')) === 'Costs.csv', 'the other file is missing');
    must((await page.locator('.fp .mbt.main').count()) === 0, 'it is taken for an empty folder');
    await page.locator('.fp > button', { hasText: '3 more' }).click();
    must((await prints.count()) === 63 && (await page.locator('.fp > button').count()) === 0, 'not all of them came');
    must((await page.evaluate(() => [...document.querySelectorAll('.fp-print')].indexOf(document.activeElement))) === 60, 'the keyboard is not on the first new one');
    const last = prints.nth(61), name = await last.getAttribute('aria-label');
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await open('Prints/' + name);
    await page.goBack();
    await come();
    must((await prints.count()) === 63, 'after Back there are fewer');
    await page.waitForFunction(name => { const at = document.querySelector(`.fp-print[aria-label="${name}"]`).getBoundingClientRect(); return at.top < innerHeight && at.bottom > 0; }, name);
    await at('/n/Garden/Diary.md');
    await page.waitForSelector('.sheet .wl');
  });

  await runner.check('a link leads to its note, which says who links to it', async () => {
    await page.click('.sheet .wl');
    await open('Garden/South wall.md');
    await page.waitForSelector('.mg-from');
    must((await page.textContent('.mg-from .mg-say')).trim() === 'Beans went in by the South wall today.', await page.textContent('.mg-from .mg-say'));
    await page.click('.mg-from');
    await open('Garden/Diary.md');
  });

  await runner.check('a note it leads to stands beside the line that names it, and goes with it', async () => {
    const level = () =>
      page.evaluate(() => {
        const a = document.querySelector('.sheet .wl').getBoundingClientRect(),
          b = document.querySelector('.mg-to .mg-title').getBoundingClientRect();
        return Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 8;
      });
    await page.waitForSelector('.mg-to');
    must((await page.textContent('.mg-to .mg-title')) === 'South wall', await page.textContent('.mg-to'));
    must((await page.textContent('.mg-to .mg-say')) === 'Warm by noon.', 'it does not say how that note begins');
    await page.waitForFunction(() => document.querySelector('.mg path'));
    await waitForCondition(level, 'it is not level with its line');
    await page.click('.sheet .md-block', { position: { x: 4, y: 8 } });
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('Escape');
    await page.click('.mg-to');
    await open('Garden/South wall.md');
    await page.goBack();
    await open('Garden/Diary.md');
  });

  await runner.check('what stands beside a long note is drawn again where it was: the page stays, and so does the keyboard', async () => {
    put('Garden/Long walk.md', Array.from({ length: 60 }, (_, i) => `Step ${i} along the path.`).join('\n\n') + '\n\nThen the [[South wall]] again.\n');
    put('Garden/On walking.md', 'I took the Long walk twice.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    // The places that name it come after the rest, and draw all of it again. Held, so that you are down the page by then.
    let come;
    const held = new Promise(r => (come = r)), mentions = '**/api/notes/mentions*';
    await page.route(mentions, async r => { await held; await r.continue(); });
    await at('/n/Garden/Long walk.md');
    await page.waitForFunction(() => document.querySelector('.mg path'));
    await page.evaluate(() => { const s = document.querySelector('.ns.scroller'); s.scrollTop = s.scrollHeight; });
    await page.focus('.mg-to');
    // What you see stays: the last line's place. Not the scroll position, which moves as paragraphs above are measured.
    const where = () => page.evaluate(() => Math.round([...document.querySelectorAll('.sheet > .md-block')].at(-1).getBoundingClientRect().top));
    await page.waitForFunction(() => new Promise(done => { const s = document.querySelector('.ns.scroller'), was = s.scrollTop; requestAnimationFrame(() => requestAnimationFrame(() => done(was > 500 && s.scrollTop === was))); }));
    const was = await where();
    // Asked in the same moment as it is drawn: a note is level with its line then too, not only a frame later.
    await page.evaluate(() => { const seen = (window.__level = []); new MutationObserver(() => { const a = document.querySelector('.sheet .wl').getBoundingClientRect(), b = document.querySelector('.mg-to .mg-title').getBoundingClientRect(); seen.push(Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 8); }).observe(document.querySelector('.mg'), { childList: true }); });
    come();
    await page.waitForSelector('.mg-named');
    const now = await page.evaluate(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return [document.activeElement.className.split(' ')[0], window.__level]; });
    must(Math.abs((await where()) - was) < 2, `the last line went from ${was} to ${await where()}`);
    must(now[0] === 'mg-to', 'the keyboard went to ' + now[0]);
    must(now[1].length && now[1].every(Boolean), 'drawn again, it was not level: ' + now[1]);
    await page.unroute(mentions);
  });

  await runner.check('the headings of a long note unfold in the column, and what was written last is on the first page', async () => {
    put('Garden/Long.md', '# Long\n\n## One\n\nA.\n\n## Two\n\nB.\n\n## Three\n\nC.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Long.md');
    await page.waitForSelector('.nc-heads');
    must((await page.locator('.nc-heads button').allTextContents()).join() === 'One,Two,Three', 'the headings are not those');
    must((await page.locator('.is-name').count()) === 1 && !(await page.isVisible('.is-name')), 'it says its name twice');
    await at('');
    await page.waitForSelector('.fp-newest .fp-row');
    must((await page.locator('.fp-newest .fp-row b').first().textContent()).startsWith('Long'), await page.textContent('.fp-newest'));
    await at('/n/Garden/Diary.md');
    await page.waitForSelector('.ns');
  });

  await runner.check('in the smallest window a note and the daybook have room to be read', async () => {
    await page.setViewportSize({ width: 600, height: 800 });
    for (const [where, sel] of [['/daybook', '.nt-leaf .db'], ['/f/Garden', '.nt-leaf .fp'], ['/n/Garden/Diary.md', '.nt-leaf .ns']]) { // the note last: what follows goes on from it
      await at(where); await page.waitForSelector(sel);
      const wide = await page.locator('.nt-leaf').evaluate((el) => el.clientWidth), broken = await brokenWords(page, '.nts');
      must(wide > 320 && !broken.length, `${sel}: ${wide} wide, ${broken.join(', ')}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('a new note has no file until it is written on, then takes its name and links', async () => {
    const files = fs.readdirSync(path.join(root, 'Garden')).length;
    await pressShortcut(page, 'n');
    await page.waitForSelector('.ns-title:focus');
    must(fs.readdirSync(path.join(root, 'Garden')).length === files, 'an empty file was made');
    await page.keyboard.type('Planting plan');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('Beans by the [[South');
    await page.waitForSelector('.sheet-links button.on');
    await page.keyboard.press('Enter');
    await page.keyboard.type(' in May.');
    await waitForCondition(
      () => has('Garden/Planting plan.md') && read('Garden/Planting plan.md') === 'Beans by the [[South wall]] in May.',
      'the note is not in its file',
    );
    await open('Garden/Planting plan.md');
    await page.waitForSelector('.nc-note.on');
    must((await page.textContent('.nc-note.on')) === 'Planting plan', 'the column does not show it');
  });

  await runner.check('a note without a name takes it from its first line', async () => {
    await page.click('.nc-top >> text=New');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Slugs: the usual war');
    await page.keyboard.press('Escape');
    await row('.nc-note', 'Diary').click();
    await waitForCondition(() => has('Garden/Slugs the usual war.md'), 'it was not named');
    must(!has('Garden/Untitled.md'), 'the nameless file is still there');
  });

  await runner.check('a new name is followed by every link, and nothing else in those notes changes', async () => {
    await row('.nc-note', 'South wall').click();
    await open('Garden/South wall.md');
    await page.click('textarea.ns-title'); // a note that is slow has its name there first, only to read
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Sunny wall');
    await page.keyboard.press('Enter');
    await open('Garden/Sunny wall.md');
    must(read('Garden/Diary.md') === 'Beans went in by the [[Sunny wall]] today.\n', read('Garden/Diary.md'));
    must(read('Garden/Planting plan.md') === 'Beans by the [[Sunny wall]] in May.', read('Garden/Planting plan.md'));
    must(read('Garden/Sunny wall.md') === 'Warm by noon.\r\n\r\n## Soil\r\n\r\nThin.\r\n', 'its own words changed');
  });

  await runner.check('renaming a note whose first heading is its name renames both, never shows both, and one Step back undoes both', async () => {
    put('Garden/Old Title.md', '# Old Title\n\n## Details\n\nStill here.\n');
    put('Garden/Keep Heading.md', '# Different Heading\n\nUntouched.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    await at('/n/Garden/Old Title.md');
    await page.waitForSelector('textarea.ns-title');
    must((await page.locator('.is-name').count()) === 1 && !(await page.isVisible('.is-name')), 'matching H1 hidden before rename');
    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('New Title');
    await page.keyboard.press('Enter');
    await open('Garden/New Title.md');
    await waitForCondition(() => has('Garden/New Title.md') && read('Garden/New Title.md').startsWith('# New Title\n'), 'leading heading did not rename with title');
    must(!has('Garden/Old Title.md'), 'old file still exists');
    must((await page.locator('.is-name').count()) === 1 && !(await page.isVisible('.is-name')), 'both title and heading visible after rename');
    const visibleH2s = await page.locator('.sheet h2:visible').allTextContents();
    must(!visibleH2s.some(t => t.trim() === 'Old Title' || t.trim() === 'New Title'), 'duplicate heading visible on page: ' + visibleH2s.join(', '));
    // One Step back undoes both filename and heading
    await page.waitForSelector('#toast >> text=Step back');
    await page.click('#toast >> text=Step back');
    await open('Garden/Old Title.md');
    await waitForCondition(() => has('Garden/Old Title.md') && read('Garden/Old Title.md').startsWith('# Old Title\n'), 'Step back did not restore filename and heading together');
    must(!has('Garden/New Title.md'), 'new file still exists after Step back');
    must((await page.locator('textarea.ns-title').inputValue()) === 'Old Title', 'title did not revert on Step back');
    must((await page.locator('.is-name').count()) === 1 && !(await page.isVisible('.is-name')), 'heading became visible after Step back');

    // A heading that says something else is left alone
    await at('/n/Garden/Keep Heading.md');
    await page.waitForSelector('textarea.ns-title');
    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Renamed Keep');
    await page.keyboard.press('Enter');
    await open('Garden/Renamed Keep.md');
    await waitForCondition(() => has('Garden/Renamed Keep.md'), 'file did not rename');
    await page.keyboard.press('Escape');
    must(read('Garden/Renamed Keep.md') === '# Different Heading\n\nUntouched.\n', 'non-matching heading was altered: ' + read('Garden/Renamed Keep.md'));
    must(await page.locator('.sheet h2', { hasText: 'Different Heading' }).isVisible(), 'non-matching heading should remain visible');

    // Return to Sunny wall for the subsequent move/trash test
    await at('/n/Garden/Sunny wall.md');
    await page.waitForSelector('.ns-head .nc-more');
  });

  await runner.check('a note is moved into another folder, thrown away, and put back', async () => {
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=/^Move$/');
    await page.waitForSelector('.nc-moving');
    const moveGeom = await page.evaluate(() => {
      const name = document.querySelector('.nc-moving');
      const acts = document.querySelector('.nc-move-acts');
      const put = acts?.querySelector('button');
      const cancel = acts?.querySelectorAll('button')[1];
      return {
        text: name?.textContent,
        overflow: name ? name.scrollWidth > name.clientWidth + 1 : true,
        nameRect: name?.getBoundingClientRect(),
        putRect: put?.getBoundingClientRect(),
        cancelRect: cancel?.getBoundingClientRect(),
      };
    });
    must(moveGeom.text === 'Sunny wall' && !moveGeom.overflow, `Move header must show whole note name (${JSON.stringify(moveGeom)})`);
    must(moveGeom.putRect && moveGeom.cancelRect && moveGeom.putRect.top >= moveGeom.nameRect.bottom - 1 && Math.abs(moveGeom.putRect.top - moveGeom.cancelRect.top) < 6, `Put it here and Cancel stand on one row under the name (${JSON.stringify(moveGeom)})`);
    await row('.nc-dir', 'Beds').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Beds');
    await page.click('text=Put it here');
    await open('Garden/Beds/Sunny wall.md');
    must(has('Garden/Beds/Sunny wall.md') && !has('Garden/Sunny wall.md'), 'the file did not move');
    await page.waitForSelector('.ns-head .nc-more');
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await waitForCondition(() => !has('Garden/Beds/Sunny wall.md'), 'it is still in its folder');
    await page.click('.nc-foot >> text=Trash');
    await page.click('.tr-row:has-text("Sunny wall") >> text=Put back');
    await waitForCondition(() => has('Garden/Beds/Sunny wall.md'), 'it did not come back');
    await waitForCondition(() => page.evaluate(() => document.getElementById('toast')?.hidden === true), 'Put back clears the stale In the trash Undo toast');
    // A foot message never outlives the place it speaks of.
    await page.evaluate(() => { location.hash = '#human-memory/n/Garden/Beds/Sunny%20wall.md'; });
    await page.waitForSelector('.ns-head .nc-more');
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.lib-lead');
    await waitForCondition(() => page.evaluate(() => document.getElementById('toast')?.hidden === true), 'leaving Notes clears the foot toast');
    await page.evaluate(() => { location.hash = '#human-memory/trash'; });
    await page.waitForSelector('.tr-row:has-text("Sunny wall")');
    await page.click('.tr-row:has-text("Sunny wall") >> text=Put back');
    await waitForCondition(() => has('Garden/Beds/Sunny wall.md'), 'it came back after leaving and returning');
    // Another has its name by then: it stands beside that one, and you are told under what name.
    const post = async (to, body) => must((await fetch(srv.baseUrl + to, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })).ok, to);
    await post('/api/notes/trash', { path: 'Garden/Beds/Sunny wall.md' });
    await post('/api/notes/file', { path: 'Garden/Beds/Sunny wall.md', content: 'Another wall.\n' });
    await page.reload();
    await page.click('.tr-row:has-text("Sunny wall") >> text=Put back');
    await page.waitForSelector('#toast >> text=“Sunny wall” is back as “Sunny wall 2”.');
    await waitForCondition(() => has('Garden/Beds/Sunny wall 2.md'), 'it did not come back beside the other');
    must(read('Garden/Beds/Sunny wall.md') === 'Another wall.\n', 'the other was written over');
  });

  await runner.check('in the trash each says what it begins with and the day it went, and the keyboard goes on to the next when one is put back', async () => {
    const post = async (to, body) => must((await fetch(srv.baseUrl + to, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })).ok, to);
    for (const [name, words] of [['Stones', 'Flat ones, by the gate.'], ['Moss', 'Under the **north** wall.'], ['Reed', 'x'], ['Ivy', 'Nobody planted it.']]) { await post('/api/notes/file', { path: `Gate/${name}.md`, content: words + '\n' }); await post('/api/notes/trash', { path: `Gate/${name}.md` }); }
    await at('/trash'); await page.waitForSelector('.tr-row');
    const rows = await page.locator('.tr-row').evaluateAll(all => all.slice(0, 4).map(r => ['.fp-when', 'b', '.fp-opening', '.fp-in > span'].map(s => r.querySelector(s)?.textContent)));
    const today = await page.evaluate(() => new Date().getDate()); must(rows.map(r => r.slice(1).join()).join('; ') === 'Ivy,Nobody planted it.,Gate; Reed,,Gate; Moss,Under the north wall.,Gate; Stones,Flat ones, by the gate.,Gate', JSON.stringify(rows)); must(parseInt(rows[0][0], 10) === today && !rows[1][0], 'the day is not said, or said twice: ' + rows.map(r => r[0]));
    await page.locator('.tr-row', { hasText: 'Ivy' }).getByRole('button', { name: 'Put back' }).press('Enter'); await waitForCondition(() => has('Gate/Ivy.md'), 'not back');
    await page.waitForFunction(() => !/Ivy/.test(document.querySelector('.tr')?.textContent) && document.activeElement?.closest('.tr-row')?.textContent.includes('Reed')); await page.keyboard.press('Enter'); await waitForCondition(() => has('Gate/Reed.md'), 'the next is not one key away');
    // Whatever lies there, the page is there: a note without a word, one that is only a heading, a picture, a list in another kind of file. A single letter is not said, a single sign that is a word is.
    fs.mkdirSync(path.join(root, 'Shed'), { recursive: true }); const lies = { 'Bare.md': '', 'Head.md': '# Only a heading\n', 'Link.md': '[a](https://example.com)\n', 'Alef.md': 'ا\n', 'Water.md': '水\n', 'List.txt': 'Rope and pegs.\n', 'Map.png': 'x' };
    for (const [name, words] of Object.entries(lies)) { fs.writeFileSync(path.join(root, 'Shed', name), words); await waitForCondition(async () => (await fetch(srv.baseUrl + '/api/notes/trash', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ path: 'Shed/' + name }) })).ok, name + ' is not thrown away'); }
    await at('/trash'); await page.waitForSelector('.tr-row:has-text("Shed")'); const shed = await page.locator('.tr-row', { hasText: 'Shed' }).evaluateAll((all) => all.map((r) => [r.querySelector('b').textContent.replace(/\..*/, ''), r.querySelector('.fp-opening')?.textContent || '']).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((r) => r.join(': ')));
    must(shed.join('; ') === 'Alef: ; Bare: ; Head: ; Link: ; List: Rope and pegs.; Map: ; Water: 水', shed.join('; '));
    // In a window of any width a name keeps clear of the words beside it.
    await post('/api/notes/file', { path: 'Gate/Herbarium of the marshes.md', content: 'Bog myrtle.\n' }); await post('/api/notes/trash', { path: 'Gate/Herbarium of the marshes.md' }); const was = page.viewportSize();
    for (const width of [1280, 900, 700]) {
      await page.setViewportSize({ width, height: 800 }); await at('/trash'); await page.waitForSelector('.tr-row:has-text("Herbarium")');
      const close = await page.evaluate(async () => {
        const { themeOrder, wear } = await import('/ui/js/themes.js'), { theme, light } = document.documentElement.dataset, out = [];
        for (const id of themeOrder) {
          wear(id, light); const all = [...document.querySelectorAll('.tr-row')], face = getComputedStyle(all[0].querySelector('b')); await document.fonts.load(`${face.fontStyle} ${face.fontSize} ${face.fontFamily}`, 'Herbarium');
          for (const row of all) { const words = document.createRange(); words.selectNodeContents(row.querySelector('b')); const name = words.getBoundingClientRect(), back = [...row.children].at(-1).getBoundingClientRect(); if (name.right > back.left - 4 || name.width < 90 && /Herbarium/.test(row.textContent)) out.push([id, row.querySelector('b').textContent, Math.round(name.right), Math.round(back.left)].join(' ')); }
        }
        wear(theme, light); return out;
      });
      must(!close.length, `${width}: ${close.join('; ')}`);
    }
    await page.setViewportSize(was);
  });

  await runner.check('in every theme the words at the foot of the list stand in one line', async () => {
    await dressAll(page);
    const narrow = '.nts:has(.is-canvas)', stands = () => page.evaluate(async () => {
      const { themeOrder, wear } = await import('/ui/js/themes.js');
      const { theme, light } = document.documentElement.dataset, out = [];
      for (const id of themeOrder) {
        wear(id, light);
        const words = [...document.querySelectorAll('.nc-foot > *')], face = getComputedStyle(words[0]);
        await document.fonts.load(`${face.fontSize} ${face.fontFamily}`, words.map(el => el.textContent).join(''));
        const [first, ...next] = words.map(el => { const all = document.createRange(); all.selectNodeContents(el); return all.getBoundingClientRect(); });
        if (new Set(words.map(el => el.offsetTop)).size !== 1 || next.some((r, i) => r.left - (i ? next[i - 1] : first).right < 6)) out.push(id);
      }
      wear(theme, light);
      return out;
    });
    const broken = await stands();
    must(!broken.length, `in ${broken.join(', ')} they take two lines, or run together`);
    const was = decodeURIComponent(page.url().split('#human-memory')[1] || '');
    put('Foot.canvas', '{"nodes":[],"edges":[]}');
    await at('/n/Foot.canvas');
    await page.waitForSelector('.nts .is-canvas');
    await page.waitForSelector('.nc-foot');
    const beside = await stands();
    must(!beside.length, `beside a canvas, in ${beside.join(', ')} they take two lines, or run together`);
    await at(was);
    await page.waitForSelector('.nc-foot');
  });

  await runner.check('a note changed somewhere else is kept, and so is what you wrote', async () => {
    await at('/n/Garden/Diary.md');
    await page
      .locator('.sheet .md-block')
      .first()
      .click({ position: { x: 2, y: 8 } });
    await page.waitForSelector('.md-edit:focus');
    await new Promise(r => setTimeout(r, 30));
    put('Garden/Diary.md', 'From another computer.\n');
    await page.keyboard.press('Home');
    await page.keyboard.type('Broad ');
    await page.waitForFunction(() => /yours, /.test(decodeURIComponent(location.hash)));
    must(read('Garden/Diary.md') === 'From another computer.\n', 'the other version was written over');
    const mine = fs.readdirSync(path.join(root, 'Garden')).find(n => n.startsWith('Diary (yours'));
    must(read('Garden/' + mine).startsWith('Broad Beans went in'), 'what you wrote is lost');
  });

  await runner.check('words find notes and days, by keyboard', async () => {
    await pressShortcut(page, 'Escape');
    await pressShortcut(page, 'f');
    await page.keyboard.type('planting plan');
    await row('.nc-hit', 'Planting plan').waitFor();
    must(!/\[\[|\]\]/.test(await page.textContent('.nc-list')), 'links are shown as they are typed');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await open('Garden/Planting plan.md');
    // A word in a long list of tags is shown in it, also when the list is cut off after it.
    put('Garden/Tagged.md', `---\ntags: [${Array.from({ length: 60 }, (_, i) => (i === 3 ? 'wheelbarrow' : 'bed-' + i)).join(', ')}]\n---\nNothing else.\n`);
    await fetch(srv.baseUrl + '/api/notes/tree?sync=1', { headers: srv.headers });
    await pressShortcut(page, 'Escape');
    await pressShortcut(page, 'f');
    await page.locator('.nc-find').fill('wheelbarrow');
    await row('.nc-hit', 'Tagged').waitFor();
    must(/bed-2, wheelbarrow, bed-4/.test(await row('.nc-hit', 'Tagged').innerText()), 'the tag is not shown: ' + (await row('.nc-hit', 'Tagged').innerText()));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await open('Garden/Tagged.md');
    fs.unlinkSync(path.join(root, 'Garden/Tagged.md'));
    await at('/n/Garden/Planting plan.md');
  });

  await runner.check('private goes for all in a folder, and agents may read all of it only when you say all', async () => {
    fs.mkdirSync(path.join(root, 'Garden', 'Beds', 'North'), { recursive: true });
    const may = async folder => (await (await fetch(srv.baseUrl + '/api/notes/tree?folder=' + encodeURIComponent(folder), { headers: srv.headers })).json()).allowAgents;
    const choose = async (label, now) => {
      await at('/f/Garden');
      await page.click('.nc-row .nc-more');
      await page.locator('.mind-menu button', { hasText: label }).last().click();
      await waitForCondition(async () => String([await may('Garden'), await may('Garden/Beds/North')]) === now, label);
    };
    await choose(/^Private$/, 'false,false');
    await fetch(srv.baseUrl + '/api/notes/privacy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: JSON.stringify({ folder: 'Garden/Beds', allowAgents: true }),
    });
    must((await may('Garden/Beds/North')) === true, 'a folder inside cannot be opened alone');
    await choose(/^Private$/, 'false,false');
    await fetch(srv.baseUrl + '/api/notes/privacy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: JSON.stringify({ folder: 'Garden/Beds', allowAgents: false }),
    });
    await choose(/^Agents may read$/, 'true,false');
    await choose(/^Agents may read all of it$/, 'true,true');
    // So it is when the folder is spelled one way on the disk and another in the address, and for a note you had opened by itself.
    const [here, disk] = ['NFC', 'NFD'].map(form => 'Garden/Été'.normalize(form)), sud = disk + '/Süd'.normalize('NFD');
    fs.mkdirSync(path.join(root, sud), { recursive: true });
    fs.writeFileSync(path.join(root, disk, 'Plan.md'), 'Beans by the wall.\n');
    const put = (url, method, body) => fetch(srv.baseUrl + url, { method, headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) });
    const plan = async () => (await (await fetch(srv.baseUrl + '/api/notes/tree?folder=' + encodeURIComponent(disk), { headers: srv.headers })).json()).files.find(n => n.path.endsWith('Plan.md'))?.allowAgents;
    await waitForCondition(async () => (await plan()) !== undefined, 'the note is not in the list');
    await put('/api/notes/privacy', 'PUT', { folders: [{ folder: 'Garden', allowAgents: false }, { folder: sud, allowAgents: true }] });
    await put('/api/privacy/exclusions', 'POST', { ref: `note:${disk}/Plan.md`, allow: true });
    must((await may(sud)) === true && (await plan()) === true, 'neither can be opened alone');
    await at('/f/' + encodeURIComponent(here));
    await page.click('.nc-here .nc-more, .nc-more');
    await page.locator('.mind-menu button', { hasText: /^Private$/ }).last().click();
    await waitForCondition(async () => (await may(sud)) === false && (await plan()) === false, 'what is in it stays open');
    fs.rmSync(path.join(root, disk), { recursive: true });
    await put('/api/notes/privacy', 'PUT', { folder: 'Garden', allowAgents: true });
    // An older rule about a folder in it can stand there without the space before its name.
    fs.mkdirSync(path.join(root, ' Loft', 'Chest'), { recursive: true });
    fs.writeFileSync(path.join(root, ' Loft', 'Chest', 'Linen.md'), 'Folded by the wall.\n');
    await put('/api/notes/privacy', 'PUT', { folder: 'Loft/Chest', allowAgents: false });
    await waitForCondition(async () => (await may(' Loft/Chest')) === false, 'the older rule does not close it');
    await at('/f/' + encodeURIComponent(' Loft'));
    await page.click('.nc-here .nc-more, .nc-more');
    await page.locator('.mind-menu button', { hasText: /^Agents may read all of it$/ }).click();
    await waitForCondition(async () => (await may(' Loft/Chest')) === true, 'all of it is not open');
    fs.rmSync(path.join(root, ' Loft'), { recursive: true });
    await put('/api/notes/privacy', 'PUT', { folder: 'Loft/Chest', allowAgents: true });
  });

  await runner.check('the window asks before it closes only while older words are still on their way', async () => {
    await at('/n/Garden/Diary.md');
    await page.waitForSelector('.sheet');
    const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
    must(!(await asks()), 'it asks though nothing was written');
    let go;
    const held = new Promise(r => (go = r));
    await page.route('**/api/notes/file', async r => {
      if (r.request().method() === 'PUT') await held;
      await r.continue();
    });
    await page.click('.sheet-end');
    const sent = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/api/notes/file'));
    await page.keyboard.type('Peas.');
    await sent;
    await page.keyboard.type(' Leeks.');
    must(await asks(), 'it closes over your last words');
    go();
    await waitForCondition(() => read('Garden/Diary.md').includes('Peas. Leeks.'), 'they are not in the file');
    await waitForCondition(async () => !(await asks()), 'it still asks');
    await page.unroute('**/api/notes/file');
  });

  await runner.check('a note that is slow has its name, and one that could not be read is asked for again', async () => {
    let how = 'slow',
      go;
    const held = new Promise(r => (go = r));
    await page.route('**/api/notes/file?**', async r => {
      const now = how;
      if (now === 'slow') await held;
      if (now === 'bad') return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' });
      await r.continue();
    });
    await at('/n/Garden/Diary.md');
    await page.waitForSelector('h1.ns-title');
    how = 'bad';
    go();
    await page.waitForSelector('textarea.ns-title');
    must(!(await page.$('h1.ns-title')), 'its name is there twice');
    await at('/n/Garden/Diary.md');
    await page.waitForSelector('text=This note could not be read.');
    how = '';
    await page.click('text=Try again');
    await page.waitForSelector('textarea.ns-title');
    must(!(await page.$('.mind-empty')), 'it still says it could not be read');
    await page.unroute('**/api/notes/file?**');
  });

  await runner.check('a picture is shown, and a file that is neither is saved as a copy', async () => {
    const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    put('Garden/dot.png', Buffer.from(dot, 'base64'));
    put('Garden/plan.pdf', '%PDF-1.4');
    put('Garden/Seen.md', '![[dot.png]]\n\n![x](javascript:window.ran=1) [half](100%.md)\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Seen.md');
    await page.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth === 1);
    must(!(await page.locator('.sheet a[href^=javascript]').count()), 'an address that runs is a link');
    await at('/n/Garden/dot.png');
    await page.waitForFunction(() => document.querySelector('.ns-file img')?.naturalWidth === 1);
    await at('/n/Garden/plan.pdf');
    await page.waitForSelector('.nc-note.file');
    must((await page.locator('.nt-col [data-id="Garden/plan.pdf"]').count()) === 1, 'it is listed twice');
    const [got] = await Promise.all([page.waitForEvent('download'), page.click('text=Save a copy')]);
    must(got.suggestedFilename() === 'plan.pdf', got.suggestedFilename());
  });

  await runner.check('the pages of a PDF are shown, and only those in view are kept drawn', async () => {
    const count = 30,
      parts = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, i) => `${3 + i * 2} 0 R`).join(' ')}] >>`];
    for (let i = 0; i < count; i++) {
      const ink = '0 0 0 rg 40 40 220 320 re f';
      parts.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents ${4 + i * 2} 0 R >>`, `<< /Length ${ink.length} >>\nstream\n${ink}\nendstream`);
    }
    let pdf = '%PDF-1.4\n';
    const starts = parts.map((p, i) => {
      const start = pdf.length;
      pdf += `${i + 1} 0 obj\n${p}\nendobj\n`;
      return start;
    });
    const table = pdf.length;
    pdf += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${starts.map(s => String(s).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
    put('Garden/Survey.pdf', pdf);
    await at('/n/Garden/Survey.pdf');
    const inked = n =>
      page.waitForFunction(n => {
        const c = document.querySelector(`.ns-page[data-page="${n}"] canvas`);
        return c && c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[0] < 40;
      }, n);
    await inked(1);
    await inked(2); // the next one is ready before you come to it
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => {
      const c = document.querySelector('.ns-page canvas');
      return c && c.width >= Math.floor(c.parentElement.clientWidth) - 1;
    });
    // A window too small to show any of it, and large again.
    await page.evaluate(() => { document.querySelector('.ns-pdf').style.width = 0; });
    await page.waitForFunction(() => !document.querySelector('.ns-pdf').clientWidth);
    await page.waitForTimeout(300);
    await page.evaluate(() => (document.querySelector('.ns-pdf').style.width = ''));
    await page.waitForFunction(() => { const c = document.querySelector('.ns-page canvas'); return c && c.width >= Math.floor(c.parentElement.clientWidth) - 1; });
    await inked(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    must((await page.locator('.ns-page').count()) === count, 'pages are missing');
    await page.locator('.ns-page').last().scrollIntoViewIfNeeded();
    await inked(count);
    await page.waitForFunction(() => document.querySelectorAll('.ns-page canvas').length < 10);
    // Files from elsewhere have names without a space.
    put('Garden/A_Survey_of_the_Northern_Shoals_between_the_Two_Lights_with_Soundings_Taken_at_Slack_Water_1899.pdf', pdf);
    await at('/n/Garden/A_Survey_of_the_Northern_Shoals_between_the_Two_Lights_with_Soundings_Taken_at_Slack_Water_1899.pdf');
    await page.waitForFunction(() => { const e = document.querySelector('.is-pdf .ns-title'); return e?.textContent.startsWith('A_Survey') && e.scrollWidth <= e.clientWidth; });
  });

  await runner.check('a file that is not plain text is never opened for writing', async () => {
    await at('/n/Garden/old.md');
    await page.waitForSelector('.nt-leaf .mind-empty');
    must((await page.locator('.nt-leaf .sheet').count()) === 0, 'it can be written on');
  });

  await runner.check('the name Obsidian gives a paragraph is not one of its words', async () => {
    const said = await page.evaluate(async () => {
      const { noteWords } = await import('/ui/js/mind/note-leaf.js');
      return ['The pond froze. ^pond-1', '^pond-1\n\nThen it thawed.', 'Two ^mid words, 3^2'].map(x => noteWords(x).flat().map(w => w.textContent ?? w).join('').trim());
    });
    must(JSON.stringify(said) === JSON.stringify(['The pond froze.', 'Then it thawed.', 'Two ^mid words, 3^2']), JSON.stringify(said));
  });

  await runner.check('a new note shows where to write, leaves no file when empty, and suggests its first words as a name you can overwrite', async () => {
    await at('/f/Garden');
    const beforeFiles = fs.readdirSync(path.join(root, 'Garden')).sort();
    await page.click('.nc-top >> text=New');
    await page.waitForSelector('.ns-title:focus');
    const emptyPrompt = await page.evaluate(() => {
      const end = document.querySelector('.sheet.is-empty > .sheet-end[data-prompt="Write"]');
      if (!end) return null;
      const before = getComputedStyle(end, '::before'), after = getComputedStyle(end, '::after');
      return { beforeW: parseFloat(before.width), afterText: after.content };
    });
    must(emptyPrompt && emptyPrompt.beforeW > 0 && emptyPrompt.afterText.includes('Write'), 'missing visible empty paragraph prompt: ' + JSON.stringify(emptyPrompt));
    await page.keyboard.press('Enter');
    await page.waitForSelector('.md-edit:focus');
    must((await page.getAttribute('.md-edit', 'placeholder')) === 'Write', 'open empty paragraph lacks Write placeholder');
    // Leaving an untouched new note leaves no file behind
    await page.locator('.nc-crumb[data-dest=""]').click();
    await row('.nc-list a', 'Daybook').click();
    await page.waitForSelector('.db');
    must(JSON.stringify(fs.readdirSync(path.join(root, 'Garden')).sort()) === JSON.stringify(beforeFiles), 'empty new note left a file behind');
    // Clearing an autosaved new note and leaving discards the empty draft
    await at('/f/Garden');
    await page.click('.nc-top >> text=New');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x');
    await open('Garden/Untitled.md');
    await page.keyboard.press('Backspace');
    await page.locator('.nc-crumb[data-dest=""]').click();
    await row('.nc-list a', 'Daybook').click();
    await page.waitForSelector('.db');
    await waitForCondition(() => !has('Garden/Untitled.md'), 'cleared autosaved new note left Untitled.md behind');
    // A newer revision written elsewhere is never discarded when this window clears and leaves
    await at('/f/Garden');
    await page.click('.nc-top >> text=New');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Rain');
    await open('Garden/Untitled.md');
    await page.keyboard.press('Escape');
    const cur = (await (await fetch(`${srv.baseUrl}/api/notes/file?path=Garden%2FUntitled.md`, { headers: srv.headers })).json()).note;
    await fetch(`${srv.baseUrl}/api/notes/file`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Garden/Untitled.md', content: 'Snow', expectedRev: cur.rev }),
    });
    await page.waitForFunction(() => document.querySelector('.ns-title')?.placeholder === 'Snow');
    // Now overwrite on disk again while this window clears locally before leaving -> newer revision must survive
    await page.click('.sheet .md-block');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    const cur2 = (await (await fetch(`${srv.baseUrl}/api/notes/file?path=Garden%2FUntitled.md`, { headers: srv.headers })).json()).note;
    await fetch(`${srv.baseUrl}/api/notes/file`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Garden/Untitled.md', content: 'Keep from other window', expectedRev: cur2.rev }),
    });
    await page.locator('.nc-crumb[data-dest=""]').click();
    await row('.nc-list a', 'Daybook').click();
    await page.waitForSelector('.db');
    await page.waitForTimeout(300);
    must(has('Garden/Untitled.md') && read('Garden/Untitled.md') === 'Keep from other window', 'newer revision was discarded or overwritten');
    fs.unlinkSync(path.join(root, 'Garden', 'Untitled.md'));
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    // Typing only in the text suggests its first words as the title, which you can leave as-is or overwrite
    await at('/f/Garden');
    await page.click('.nc-top >> text=New');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Salt on the windowpane');
    await page.waitForFunction(() => document.querySelector('.ns-title')?.placeholder === 'Salt on the windowpane');
    must((await page.inputValue('.ns-title')) === '', 'suggested title should remain overwritable placeholder');
    await page.click('.ns-title');
    await page.keyboard.type('Storm log');
    await page.keyboard.press('Enter');
    await open('Garden/Storm log.md');
    must(has('Garden/Storm log.md') && !has('Garden/Untitled.md'), 'overwriting suggested title did not name the file');
    must(read('Garden/Storm log.md') === 'Salt on the windowpane', 'body changed on overwrite');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
