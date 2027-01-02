#!/usr/bin/env node
// UI test: Notes, a few of them: what is typed is kept, shown and linked where it says, whatever happens to its folder.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { inLanes } from './helpers/lanes.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const browser = await launchBrowser();

await inLanes(runner.check, [/^(a note you|words typed|the window asks|before the window)/], async (check, after) => {
  const srv = await startRealServer();
  after(() => srv.stop());
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(path.join(root, 'Garden', 'Beds'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const has = name => fs.existsSync(path.join(root, name));
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  put('Garden/dot.png', Buffer.from(dot, 'base64'));
  put('Garden/Seen.md', 'Once.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  // The app may change the address while we are on the way, and Playwright can take that for the arrival: the reload
  // then comes back to where we were. So the address is the one asked for before the page is reloaded.
  const at = async place => {
    const to = `${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${place}`;
    await page.goto(to);
    await page.waitForURL(to);
    await page.reload();
  };
  const open = name => page.waitForFunction(n => decodeURIComponent(location.hash) === '#human-memory/n/' + n, name);
  const row = (kind, words) => page.locator(kind, { hasText: words }).first();

  await check('a picture named a moment ago is shown at once', async () => {
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Dots');
    await page.keyboard.press('Enter');
    await page.keyboard.type('A dot: ![[dot.png]]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth === 1);
  });

  await check('a new page left by Escape is no file, and a note whose name is wiped keeps it', async () => {
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Never mind');
    await page.keyboard.press('Escape');
    must((await page.inputValue('.ns-title')) === '' && !has('Garden/Never mind.md'), 'Escape kept it');
    await at('/n/Garden/Seen.md');
    await page.click('.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-title').value === 'Seen');
    must(has('Garden/Seen.md'), 'the file lost its name');
  });

  await check('the name on the page is the one its file has', async () => {
    put('Garden/Low.md', 'Once.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Low.md');
    const says = name => page.waitForFunction(n => document.querySelector('textarea.ns-title').value === n, name);
    const call = async name => {
      await page.fill('textarea.ns-title', name);
      await page.keyboard.press('Enter');
    };
    await call('Low: water?');
    await says('Low water');
    must(has('Garden/Low water.md'), 'the file has another name');
    await call('Low water??'); // nothing to rename
    await says('Low water');
    await call('???');
    await says('Low water');
  });

  await check('a name you give while an earlier one, or the first words, are on their way is the one it gets', async () => {
    const hold = async url => {
      let go, asked;
      const until = new Promise(r => (go = r)),
        there = new Promise(r => (asked = r));
      await page.route(url, async r => (asked(), await until, r.continue()), { times: 1 });
      return { there, go };
    };
    const call = async name => {
      await page.fill('textarea.ns-title', name);
      await page.keyboard.press('Enter');
    };
    const arrives = async (file, name) => {
      for (let i = 0; i < 80 && !has(file); i++) await page.waitForTimeout(50);
      must(has(file), file + ' is not there');
      must((await page.inputValue('textarea.ns-title')) === name, 'the page calls it ' + (await page.inputValue('textarea.ns-title')));
    };
    let held = await hold('**/api/notes/move');
    await call('First name');
    await held.there;
    await call('Second name');
    held.go();
    await arrives('Garden/Second name.md', 'Second name');
    held = await hold('**/api/notes/file');
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('They sing at dusk.');
    await held.there;
    await call('Frog diary');
    held.go();
    await arrives('Garden/Frog diary.md', 'Frog diary');
    must(read('Garden/Frog diary.md').includes('They sing at dusk.'), 'its words are gone');
  });

  let releaseRestore = null;
  await check('a folder is made on the first page, and renamed or thrown away with the last words in it', async () => {
    await at('');
    await page.click('.nc-make >> text=New folder');
    await page.keyboard.type('Shed 1.0');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Shed 1.0'), 'the folder was not made');
    put('Shed 1.0/Tools.md', 'Spade.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/' + encodeURIComponent('Shed 1.0') + '/Tools.md');
    const more = async words => {
      await page.click('.sheet .md-block');
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.press('Control+End');
      await page.keyboard.type(words);
      await page.click('.nc-row .nc-more');
    };
    await more(' Fork.');
    await page.click('.mind-menu >> text=Rename');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Barn 1.0');
    await page.keyboard.press('Enter');
    await row('.fp-row', 'Tools').click();
    await open('Barn 1.0/Tools.md');
    must(read('Barn 1.0/Tools.md').includes('Spade. Fork.'), read('Barn 1.0/Tools.md'));
    must(!has('Shed 1.0'), 'the old folder came back');
    await page.waitForSelector('.sheet .md-block');
    // a dot in its name does not make it a file
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=/^Move$/');
    await page.waitForSelector('.nc-moving');
    await page.locator('.nc-crumb[data-dest=""]').click();
    await row('.nc-dir', 'Garden').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Garden');
    await page.click('text=Put it here');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Garden/Barn 1.0/Tools.md');
    await page.waitForSelector('.sheet .md-block');
    await more(' Rake.');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await waitForCondition(() => !has('Garden/Barn 1.0'), 'the folder is still there');
    await page.route('**/api/notes/trash/restore', async r => {
      const res = await r.fetch();
      await new Promise(s => { releaseRestore = s; });
      await r.fulfill({ response: res }).catch(() => {});
    });
    await page.click('#toast >> text=Undo');
    await waitForCondition(() => has('Garden/Barn 1.0/Tools.md'), 'it did not come back');
    must(read('Garden/Barn 1.0/Tools.md').includes('Spade. Fork. Rake.'), read('Garden/Barn 1.0/Tools.md'));
  });

  await check('all that leads to a short note can be reached, by wheel and by keyboard', async () => {
    put('Garden/Hub.md', 'Short.\n');
    for (let i = 10; i < 25; i++) put(`Garden/Spoke ${i}.md`, `Number ${i} [[Hub]] and [[Seen|others]] [too](Seen.md).\n`);
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Garden/Hub.md`);
    await waitForCondition(() => releaseRestore, 'restore response ready');
    const done = page.waitForResponse(r => r.url().includes('/api/notes/trash/restore'));
    releaseRestore();
    releaseRestore = null;
    await done;
    await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
    await page.unroute('**/api/notes/trash/restore');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Garden/Hub.md', 'late undo took the page away');
    await page.reload();
    await page.click('.mg-more');
    await page.waitForFunction(() => document.querySelectorAll('.mg-from').length === 15);
    must((await page.textContent('.mg-from .mg-say')).trim() === 'Number 10 Hub and others too.', await page.textContent('.mg-from .mg-say'));
    const seen = () =>
      page.evaluate(() => {
        const a = [...document.querySelectorAll('.mg-from')].at(-1).getBoundingClientRect(),
          b = document.querySelector('.nt-side').getBoundingClientRect();
        return a.top >= b.top && a.bottom <= b.bottom;
      });
    await waitForCondition(async () => !(await seen()), 'there is nothing to reach'); // they take their places a moment after they are there
    const side = await page.locator('.nt-side').boundingBox();
    await page.mouse.move(side.x + 40, side.y + 200);
    await page.mouse.wheel(0, 5000);
    await waitForCondition(seen, 'the wheel does not reach the last');
    await page.mouse.wheel(0, -5000);
    await waitForCondition(async () => !(await seen()), 'it does not come back');
    await page.locator('.mg-from').first().focus();
    for (let i = 0; i < 14; i++) await page.keyboard.press('Tab');
    await waitForCondition(seen, 'Tab goes where nothing is seen');
    // Beside a page that turns, the margin is back at its top when the page is.
    put('Garden/Hub.md', 'See [[Seen]].\n\n' + 'A line of it.\n\n'.repeat(24));
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Hub.md');
    await page.locator('.mg-more').focus();
    await page.keyboard.press('Enter');
    const inSight = () => page.evaluate(() => {
      const a = document.activeElement.getBoundingClientRect(),
        b = document.querySelector('.nt-side').getBoundingClientRect();
      return document.activeElement.matches('.mg-from') && a.top >= b.top && a.bottom <= b.bottom;
    });
    await page.waitForFunction(() => document.querySelectorAll('.mg-from').length === 15);
    must(await inSight(), 'the first of the rest is not in sight');
    const leaf = await page.locator('.nt-leaf').boundingBox();
    await page.mouse.move(leaf.x + 200, leaf.y + 200);
    const top = () => page.evaluate(() => document.querySelector('.ns').scrollTop);
    await page.mouse.wheel(0, 5000);
    await waitForCondition(async () => (await top()) > 50, 'the page does not turn');
    await page.mouse.wheel(0, 5000);
    await waitForCondition(seen, 'the last is not reached over the page');
    await page.mouse.wheel(0, -(await top()));
    await waitForCondition(async () => (await top()) === 0, 'the page is not at its top');
    await waitForCondition(() => page.evaluate(() => /translateY\(-?0px\)/.test(document.querySelector('.mg').style.transform)), 'the margin stayed behind');
  });

  await check('a file that begins with a sign nobody sees shows its properties, and keeps the sign', async () => {
    put('Garden/Signed.md', '\uFEFF---\nstatus: draft\n---\n\nIts words.\n');
    put('Garden/Headed.md', '\uFEFF## At the wall\n\nWarm.\n');
    await at('/n/Garden/Signed.md');
    await page.locator('.sheet .md-front', { hasText: 'draft' }).waitFor();
    must(!(await page.textContent('.sheet')).includes('---'), 'its properties stand there as words');
    await page.locator('.sheet .md-block', { hasText: 'Its words.' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' And more.');
    await waitForCondition(() => read('Garden/Signed.md') === '\uFEFF---\nstatus: draft\n---\n\nIts words. And more.\n', 'the file is not as it was: ' + JSON.stringify(read('Garden/Signed.md')));
    await at('/n/Garden/Headed.md');
    await page.locator('.sheet h3', { hasText: /^At the wall$/ }).waitFor();
  });

  await check('what a line leads to stays beside it while you write in it, and can be pressed from there', async () => {
    const long = 'Words that fill the line before the link comes, so that it is in the second one. ';
    put('Garden/Path.md', long + 'See [[Garden/Seen|what was seen]] there.\n\nThen [[Seen]] again.\n');
    await at('/n/Garden/Path.md');
    const to = page.locator('.mg-to:not([hidden])', { hasText: 'Seen' }), name = to.locator('.mg-title'), box = page.locator('.md-edit');
    await name.waitFor();
    /** Where its name is, once it has its place: what is beside a note is drawn anew when the note is saved. */
    const where = async () => (await page.waitForFunction(() => { const a = [...document.querySelectorAll('.mg-to:not([hidden])')].find(x => x.style.top && /Seen/.test(x.textContent)), r = a?.querySelector('.mg-title').getBoundingClientRect(); return r && { x: r.x, y: r.y, height: r.height }; })).jsonValue();
    /** How far its name is from the line the link is on: drawn, or in the words under your hands. */
    const off = async () => {
      const [r, line] = [await where(), await page.evaluate(() => {
        const field = document.querySelector('.md-edit'), a = document.querySelector('.sheet .wl').getClientRects()[0], all = field?.getBoundingClientRect();
        return field?.value.includes('Garden/Seen') ? all.top + all.height * 0.75 : a.top + a.height / 2;
      })];
      return Math.abs(r.y + r.height / 2 - line);
    };
    must((await off()) < 8, 'it is not beside its line');
    await page.locator('.sheet .md-block').first().click({ position: { x: 4, y: 8 } });
    await page.waitForSelector('.md-edit:focus');
    must(await box.evaluate(b => b.offsetHeight > 40 && b.offsetHeight < 70), 'the words are not on two lines');
    await page.waitForTimeout(100);
    must((await to.count()) === 1 && (await off()) < 8, 'it does not stand beside the line you write in');
    // Written on above it, it goes down with its line; changed itself, it stays.
    await page.keyboard.press('Control+Home');
    await page.keyboard.type('One\nand two\n');
    await page.waitForFunction(() => { const b = document.querySelector('.md-edit').getBoundingClientRect(), t = document.querySelector('.mg-to:not([hidden]) .mg-title')?.getBoundingClientRect(); return t && t.top > b.top + b.height * 0.7; });
    await box.evaluate(b => { const to = b.value.indexOf('what was') + 4; b.setSelectionRange(to, to); });
    for (const letter of ' then') { await page.keyboard.type(letter); await where(); must((await to.count()) === 1, 'it went while its link was written in'); }
    await waitForCondition(() => /what then was seen/.test(read('Garden/Path.md')), 'it was not kept');
    // The words are drawn when you press beside them, and the lines move. What you pressed opens all the same.
    const r = await where();
    await page.mouse.move(r.x + 6, r.y + r.height / 2);
    await page.mouse.down();
    await page.waitForFunction(() => !document.querySelector('.md-edit'));
    await page.waitForTimeout(100);
    await page.mouse.up();
    await open('Garden/Seen.md');
    // In a cell of a table too.
    put('Garden/Row.md', 'Above.\n\n| One | Two |\n| --- | --- |\n| plain | [[Seen\\|the one seen]] |\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Row.md');
    await name.waitFor();
    await page.locator('.sheet td', { hasText: 'plain' }).click();
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('.md-edit')?.value === '[[Seen|the one seen]]');
    await page.waitForTimeout(100);
    const [there, cell] = [await where(), await box.boundingBox()];
    must(Math.abs(there.y + there.height / 2 - cell.y - cell.height / 2) < 8, 'it is not beside the cell you write in');
    // Words too long for the cell break in it where they broke before.
    put('Garden/Long.md', 'Above.\n\n| One | Two |\n| --- | --- |\n| plain | ' + 'a'.repeat(44) + ' ' + 'b'.repeat(44) + ' [[Seen\\|deep]] |\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Long.md');
    await name.waitFor();
    await page.locator('.sheet td', { hasText: 'plain' }).click();
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('.md-edit')?.value.endsWith('[[Seen|deep]]'));
    await page.waitForTimeout(100);
    const [deep, tall] = [await where(), await box.boundingBox()];
    must(deep.y + deep.height / 2 < tall.y + tall.height && deep.y + deep.height / 2 > tall.y + tall.height / 2, 'it is not beside the last line of the cell: ' + JSON.stringify([deep, tall]));
  });

  await check('it stands by the link you see: not by one that is folded away, and not by one that is code', async () => {
    put('Garden/Buoy.md', 'It rocks.\n');
    put('Garden/Folds.md', '> [!note]- Folded\n> [[Seen]] is in here.\n\nThen the [[Buoy]].\n\n' + 'Words between them.\n\n'.repeat(12) + 'And [[Seen]].\n');
    put('Garden/Coded.md', '---\nrelated: "[[Buoy]]"\n---\n\nOne writes `[[Seen]]` or $[[Seen]]$ for it.\n\n' + 'Words between them.\n\n'.repeat(6) + 'And [[Seen]].\n\n' + 'Words after them.\n\n'.repeat(6) + 'A \\` then the [[Path]] and \\` too.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    /** How far each name is from the last link to it that is drawn. */
    const off = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mg-to:not([hidden])')].map(x => { const r = x.querySelector('.mg-title').getBoundingClientRect(), a = [...document.querySelectorAll('.sheet a.wl')].filter(y => y.getAttribute('href') === x.getAttribute('href') && y.getClientRects().length).at(-1)?.getClientRects()[0]; return [x.querySelector('.mg-title').textContent, a ? Math.round(Math.abs(r.y + r.height / 2 - a.y - a.height / 2)) : null]; })));
    const level = async (names, why) => { let got; try { await waitForCondition(async () => { got = await off(); return names.every(n => got[n] != null && got[n] < 8) && Object.keys(got).length === names.length; }, why); } catch (e) { throw new Error(e.message + ': ' + JSON.stringify(got)); } };
    await at('/n/Garden/Folds.md');
    await level(['Buoy', 'Seen'], 'one that is folded away pushes the others down');
    await at('/n/Garden/Coded.md');
    await level(['Buoy', 'Seen', 'Path'], 'they do not stand beside their lines');
    await page.locator('.sheet .md-block', { hasText: 'One writes' }).click({ position: { x: 4, y: 8 } });
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('X');
    await page.waitForTimeout(100);
    await level(['Buoy', 'Seen', 'Path'], 'it went to what is only code');
    await page.locator('.sheet .md-block', { hasText: 'A ` then' }).click({ position: { x: 4, y: 8 } });
    await page.waitForFunction(() => document.querySelector('.md-edit')?.value.startsWith('A \\` then'));
    await page.waitForTimeout(100);
    must((await page.locator('.mg-to:not([hidden])').count()) === 3, 'a sign that begins no code hid the link after it');
    await page.locator('.sheet .md-front .md-props-raw').click({ force: true });
    await page.waitForSelector('.md-edit.is-front');
    await page.waitForTimeout(100);
    must((await page.locator('.mg-to:not([hidden])').count()) === 3, 'what the properties lead to went while you write in them');
  });

  await check('what a line leads to stands beside it as soon as it is saved, however the link is written', async () => {
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('First [[Hub]] then [seen](./Seen.md) ![[dot.png]]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => [...document.querySelectorAll('.mg-to:not([hidden]) .mg-title')].map(x => x.textContent).join() === 'Hub,Seen');
    await page.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth === 1);
    // Named by its first line before the folder it is in gets another name.
    await row('.nc-top a, .nc-top button', 'New').click();
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Draft thought');
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=Rename');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Orchard');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Orchard/Draft thought.md'), 'it was left without a name');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/f/Orchard');
    must(!has('Garden') && read('Orchard/Draft thought.md') === 'Draft thought', 'the old folder came back');
    await page.waitForTimeout(300);
    must(await page.evaluate(() => document.getElementById('toast').hidden || !/not found/.test(document.getElementById('toast').textContent)), 'it says something is missing');
    // Trashing the folder of an unnamed note leaves it behind instead of keeping a stale editor open.
    await row('.nc-top a, .nc-top button', 'New').click();
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Draft trash');
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory');
    await page.click('#toast >> text=Undo');
    await waitForCondition(() => has('Orchard/Draft trash.md'), 'trashed folder did not come back');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/f/Orchard');
    fs.unlinkSync(path.join(root, 'Orchard', 'Draft trash.md'));
    fs.renameSync(path.join(root, 'Orchard'), path.join(root, 'Garden'));
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
  });

  await check('a link says which of two notes it means, and one not written yet goes where it says', async () => {
    fs.mkdirSync(path.join(root, 'Kitchen'), { recursive: true });
    put('Garden/Twin.md', 'One.\n');
    put('Kitchen/Twin.md', 'Two.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Pair');
    await page.keyboard.press('Enter');
    await page.keyboard.type('[[Twin');
    await page.locator('.sheet-links button', { hasText: 'Kitchen' }).click();
    await page.keyboard.type(' and [[Kitchen/Jam]]');
    await page.keyboard.press('Escape');
    await waitForCondition(
      () => has('Garden/Pair.md') && read('Garden/Pair.md') === '[[Kitchen/Twin|Twin]] and [[Kitchen/Jam]]',
      'the links are not those',
    );
    await page.locator('.sheet .wl').nth(1).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('#human-memory/new/Kitchen?name=Jam'));
    await page.waitForSelector('.md-edit:focus');
    must(!has('Kitchen/Jam.md') && !has('Garden/Jam.md'), 'an unwritten link must not create a file before typing');
    await page.keyboard.type('Strawberry.');
    await open('Kitchen/Jam.md');
    must(has('Kitchen/Jam.md') && !has('Garden/Jam.md'), 'it was made in the wrong folder');
  });

  await check('words written elsewhere while a note gets a new name, or in another encoding, are never written over', async () => {
    const kept = said => fs.readdirSync(path.join(root, 'Garden')).some(n => /\(yours/.test(n) && read('Garden/' + n).includes(said));
    put('Garden/Pond.md', 'Mine.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Pond.md');
    let typed;
    const written = new Promise(done => (typed = done));
    await page.route('**/api/notes/move', async r => {
      put('Garden/Pond.md', 'Theirs.\n');
      await written;
      await r.continue();
    });
    await page.click('.ns-title');
    await page.keyboard.type('side');
    await page.click('.sheet-end');
    await page.keyboard.type('Said meanwhile.');
    typed();
    const countOf = (text, sub) => text.split(sub).length - 1;
    const mergedHere = () =>
      has('Garden/Pondside.md')
      && countOf(read('Garden/Pondside.md'), 'Theirs.') === 1
      && countOf(read('Garden/Pondside.md'), 'Said meanwhile.') === 1;
    await waitForCondition(() => mergedHere() || kept('Said meanwhile.'), 'what you wrote was neither merged nor kept beside it');
    must(!has('Garden/Pond.md'), 'the old name is still on disk');
    if (mergedHere()) {
      must(read('Garden/Pondside.md').includes('Theirs.') && read('Garden/Pondside.md').includes('Said meanwhile.'), 'both sentences must be in Garden/Pondside.md');
      // Typing afterwards continues to save into Garden/Pondside.md with both earlier sentences intact.
      await page.keyboard.type(' And later.');
      await waitForCondition(
        () => {
          const text = read('Garden/Pondside.md');
          return countOf(text, 'Theirs.') === 1 && countOf(text, 'Said meanwhile.') === 1 && countOf(text, 'And later.') === 1;
        },
        'words typed after rename merge were not saved with both sentences intact',
      );
      await page.unroute('**/api/notes/move');
      // Step back restores Garden/Pond.md with all words intact.
      await page.locator('#toast button', { hasText: 'Step back' }).click();
      await waitForCondition(
        () => has('Garden/Pond.md') && !has('Garden/Pondside.md'),
        'Step back did not restore Garden/Pond.md',
      );
      const backText = read('Garden/Pond.md');
      must(
        countOf(backText, 'Theirs.') === 1 && countOf(backText, 'Said meanwhile.') === 1 && countOf(backText, 'And later.') === 1,
        'Step back lost words: ' + JSON.stringify(backText),
      );
    } else {
      must(read('Garden/Pondside.md') === 'Theirs.\n', 'the other words are gone');
      await page.unroute('**/api/notes/move');
    }
    const latin = Buffer.from('Caf\xe9.\n', 'latin1');
    put('Garden/Shelf.md', 'Mine.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Shelf.md');
    await page.click('.sheet-end');
    put('Garden/Shelf.md', latin);
    await page.keyboard.type('Said on the shelf.');
    await waitForCondition(() => kept('Said on the shelf.'), 'what you wrote is not kept');
    await page.waitForFunction(() => /yours, /.test(decodeURIComponent(location.hash))); // the page goes there a moment after the file is made
    must(fs.readFileSync(path.join(root, 'Garden/Shelf.md')).equals(latin), 'the other bytes are gone');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('(yours')); // it goes to what it kept
  });

  await check('while your words are on their way slowly, the menu opens where you pressed and a name you write stays', async () => {
    put('Garden/Slow.md', 'Once.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await row('.nc-note', 'Slow').waitFor();
    await page.route('**/api/notes/**', async r => {
      await new Promise(s => setTimeout(s, 900));
      await r.continue().catch(() => {});
    });
    await page.keyboard.press('Enter');
    await page.keyboard.type('Slowly said');
    await page.click('.nc-row .nc-more'); // the note is made, and the column drawn again, while this waits
    await page.click('.mind-menu >> text=New folder');
    await page.keyboard.type('Half a na');
    await page.waitForSelector('.nc-note.on');
    await page.keyboard.type('me');
    must((await page.inputValue('.nc-name')) === 'Half a name', 'the name you were writing went away');
    must(await page.evaluate(() => document.activeElement.matches('.nc-name')), 'it lost the cursor');
    await page.keyboard.press('Escape');
    await page.unroute('**/api/notes/**');
  });

  await check('a note you leave and open again before its last words are saved has them', async () => {
    put('Garden/Held.md', 'Once.\n');
    put('Garden/Ashore.md', 'Dry.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Held.md');
    let refuse = false,
      slow = 0;
    await page.route('**/api/notes/file', async r => {
      if (r.request().method() !== 'PUT') return r.continue();
      if (refuse) return r.fulfill({ status: 507, json: { error: 'full' } });
      await new Promise(s => setTimeout(s, slow));
      await r.continue();
    });
    const go = async name => {
      await row('.nc-note', name).click();
      await open('Garden/' + name + '.md').catch(async () => {
        throw new Error(`${name} did not open: ${JSON.stringify(await shown())}`);
      });
    };
    const write = async words => {
      await page.locator('.sheet .md-block', { hasText: 'Once.' }).first().click();
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.press('Control+End');
      await page.keyboard.type(words);
    };
    const shown = () => page.evaluate(() => [decodeURIComponent(location.hash), ...[...document.querySelectorAll('.sheet .md-block, .sheet textarea')].map(e => e.value ?? e.textContent)]);
    const says = words =>
      page.waitForFunction(w => [...document.querySelectorAll('.sheet .md-block')].map(e => e.textContent.trim()).join('|') === w, words).catch(async () => {
        throw new Error(`the page does not say ${JSON.stringify(words)}: ${JSON.stringify(await shown())}`);
      });
    slow = 900; // it is on its way
    await write(' Twice.');
    await go('Ashore');
    await go('Held');
    await says('Once. Twice.');
    refuse = true; // and now it cannot be saved
    await write(' Again.');
    await go('Ashore');
    await page.locator('#toast', { hasText: 'Not saved yet' }).waitFor();
    await go('Held');
    await says('Once. Twice. Again.');
    refuse = false;
    const until = async (test, what) => {
      for (let i = 0; i < 160 && !test(); i++) await page.waitForTimeout(50);
      must(test(), what + ': ' + fs.readdirSync(path.join(root, 'Garden')).filter(f => f.startsWith('Held')));
    };
    await until(() => read('Garden/Held.md') === 'Once. Twice. Again.\n', 'they never reached the file');
    must(fs.readdirSync(path.join(root, 'Garden')).filter(f => f.startsWith('Held')).length === 1, 'there are two of it');
    // It changed elsewhere meanwhile: both are kept.
    refuse = true;
    await write(' Mine.');
    await go('Ashore');
    put('Garden/Held.md', 'Theirs.\n');
    await go('Held');
    await says('Once. Twice. Again. Mine.');
    refuse = false;
    await until(() => fs.readdirSync(path.join(root, 'Garden')).some(f => f.startsWith('Held (yours') && read('Garden/' + f).includes('Mine.')), 'your words are gone');
    must(read('Garden/Held.md') === 'Theirs.\n', 'the other version was written over');
    await page.unroute('**/api/notes/file');
  });

  await check('a note you open while its folder is being renamed is saved under the new name, and Undo leaves you where you are', async () => {
    fs.mkdirSync(path.join(root, 'Loft'));
    put('Loft/One.md', 'One.\n');
    put('Loft/Two.md', 'Two.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Loft/One.md');
    await page.waitForSelector('.sheet .md-block');
    // the move is held before it reaches the server, and its answer after
    let asked, send, moved, answer;
    const there = new Promise(r => (asked = r)),
      sent = new Promise(r => (send = r)),
      done = new Promise(r => (moved = r)),
      answered = new Promise(r => (answer = r));
    await page.route('**/api/notes/move', async r => {
      asked();
      await sent;
      const res = await r.fetch();
      moved();
      await answered;
      await r.fulfill({ response: res });
    }, { times: 1 });
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=Rename');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Attic');
    await page.keyboard.press('Enter');
    await there;
    await row('.nc-list .nc-note', 'Two').click();
    await open('Loft/Two.md');
    await page.click('.sheet .md-block');
    await page.waitForSelector('.md-edit:focus');
    send();
    await done;
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Three.');
    await page.waitForTimeout(1200); // longer than a save waits: nothing may go to the old name
    answer();
    await waitForCondition(() => has('Attic/Two.md') && read('Attic/Two.md').includes('Two. Three.'), 'the words are not in the renamed folder');
    await open('Attic/Two.md');
    must(!has('Loft'), 'the old folder came back');
    must(fs.readdirSync(path.join(root, 'Attic')).length === 2, 'a copy was made: ' + fs.readdirSync(path.join(root, 'Attic')));
    // Undo of the trash inside Notes restores the folder; leaving Notes for another place clears the foot toast
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await page.click('#toast >> text=Undo');
    await waitForCondition(() => has('Attic/Two.md'), 'it did not come back');
    await page.waitForSelector('.nc-row .nc-more');
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await page.evaluate(() => (location.hash = '#library'));
    await page.waitForFunction(() => !document.querySelector('.nc-tree'));
    must(await page.evaluate(() => document.getElementById('toast')?.hidden === true), 'leaving Notes did not clear the foot toast');
  });

  // The server has moved it; the answer is held until you say.
  const slowMove = async () => {
    let moved, answer;
    const done = new Promise(r => (moved = r)),
      answered = new Promise(r => (answer = r));
    await page.route('**/api/notes/move', async r => {
      const res = await r.fetch();
      moved();
      await answered;
      await r.fulfill({ response: res });
    }, { times: 1 });
    return { done, answer };
  };
  const write = async words => {
    await page.click('.sheet .md-block');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('Control+End');
    await page.keyboard.type(words);
  };

  await check('words typed in the open note just before its folder has its new name go into the renamed folder', async () => {
    fs.mkdirSync(path.join(root, 'Cellar'));
    put('Cellar/One.md', 'One.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Cellar/One.md');
    await page.waitForSelector('.sheet .md-block');
    const move = await slowMove();
    await page.click('.nc-row .nc-more');
    await page.click('.mind-menu >> text=Rename');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Vault');
    await page.keyboard.press('Enter');
    await move.done;
    await write(' Extra.');
    move.answer(); // before a save by itself is due
    await waitForCondition(() => has('Vault/One.md') && read('Vault/One.md').includes('One. Extra.'), 'the words are not in the renamed folder');
    await page.waitForTimeout(1200);
    must(!has('Cellar'), 'the old folder came back');
    must(fs.readdirSync(path.join(root, 'Vault')).length === 1, 'a copy was made: ' + fs.readdirSync(path.join(root, 'Vault')));
  });

  await check('a note opened while it is moved to another folder stays there, also when you rename it', async () => {
    fs.mkdirSync(path.join(root, 'Porch'));
    fs.mkdirSync(path.join(root, 'Yard'));
    put('Porch/Step.md', 'Step.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Porch/Step.md');
    await page.waitForSelector('.sheet .md-block');
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=/^Move$/');
    await page.waitForSelector('.nc-moving');
    await page.locator('.nc-crumb[data-dest=""]').click();
    await row('.nc-dir', 'Yard').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Yard');
    let asked, send;
    const there = new Promise(r => (asked = r)),
      sent = new Promise(r => (send = r));
    await page.route('**/api/notes/move', async r => (asked(), await sent, r.continue()), { times: 1 });
    await page.click('text=Put it here');
    await there;
    await page.evaluate(() => (location.hash = '#human-memory/n/Porch/Step.md')); // the note is read where it still is
    await page.waitForSelector('.ns-head .nc-more');
    send();
    await open('Yard/Step.md');
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Yard' && !!document.querySelector('.nc-tree .nc-note.on'));
    await page.fill('textarea.ns-title', 'Stair');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Yard/Stair.md'), 'it did not stay in Yard: ' + fs.readdirSync(path.join(root, 'Porch')));
  });

  // Every PUT of a note is refused while `refuse` says so.
  let refuse = false;
  const full = () =>
    page.route('**/api/notes/file', r => (refuse && r.request().method() === 'PUT' ? r.fulfill({ status: 507, json: { error: 'full' } }) : r.continue()));
  const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));

  await check('a note you left takes its waiting words along when it, or its folder, gets another name', async () => {
    fs.mkdirSync(path.join(root, 'Reeds'));
    put('Reeds/Start.md', 'Start.\n');
    put('Reeds/Dry.md', 'Dry.\n');
    put('Reeds/Untitled.md', '');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    const there = async file => {
      await open(file).catch(async () => {
        throw new Error(`${file} did not open: ${await page.evaluate(() => decodeURIComponent(location.hash) + ' ' + document.querySelector('.nc-list')?.innerText)}, ${fs.readdirSync(root, { recursive: true })}`);
      });
      await page.waitForSelector('.sheet .sheet-end');
    };
    const to = async (name, file) => {
      await row('.nc-note', name).click();
      await there(file);
    };
    const says = words =>
      page.waitForFunction(w => [...document.querySelectorAll('.sheet .md-block')].map(e => e.textContent.trim()).join('|') === w, words).catch(async () => {
        throw new Error(`the page does not say ${JSON.stringify(words)}: ${JSON.stringify(await page.locator('.sheet').innerText())}`);
      });
    const kept = async (file, words) => {
      for (let i = 0; i < 200 && !(has(file) && read(file) === words); i++) await page.waitForTimeout(50);
      must(has(file) && read(file) === words, `${file} says ${has(file) ? JSON.stringify(read(file)) : 'nothing'}: ${fs.readdirSync(path.join(root, path.dirname(file)))}`);
    };
    await full();
    refuse = true;
    await at('/n/Reeds/Start.md');
    await page.waitForSelector('.sheet .md-block');
    await write(' Unsaved.');
    await page.locator('#toast', { hasText: 'Not saved yet' }).waitFor();
    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Moved');
    await to('Dry', 'Reeds/Dry.md');
    await to('Moved', 'Reeds/Moved.md');
    await says('Start. Unsaved.');
    await write(' Extra.');
    await to('Dry', 'Reeds/Dry.md');
    await page.click('.nc-row .nc-more'); // the folder they are both in
    await page.click('.mind-menu >> text=Rename');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Rushes');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#human-memory/f/Rushes');
    await to('Moved', 'Rushes/Moved.md');
    await says('Start. Unsaved. Extra.');
    await write(' Again.');
    refuse = false;
    await kept('Rushes/Moved.md', 'Start. Unsaved. Extra. Again.\n');
    // one that gets its name from its first words
    refuse = true;
    await to('Untitled', 'Rushes/Untitled.md');
    await page.click('.sheet-end');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('Morning thought');
    await to('Dry', 'Rushes/Dry.md');
    await to('Morning thought', 'Rushes/Morning thought.md');
    await says('Morning thought');
    await write(', and more');
    refuse = false;
    await kept('Rushes/Morning thought.md', 'Morning thought, and more');
    const all = fs.readdirSync(path.join(root, 'Rushes')).sort().join();
    must(all === 'Dry.md,Morning thought.md,Moved.md' && !has('Reeds'), 'there are others: ' + all);
    await page.unroute('**/api/notes/file');
  });

  await check('the window asks while words you took back are on their way, and after what could not be saved', async () => {
    put('Garden/Ghost.md', 'Once.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Ghost.md');
    await page.waitForSelector('.sheet .md-block');
    let written, answer;
    const there = new Promise(r => (written = r)),
      answered = new Promise(r => (answer = r));
    await page.route('**/api/notes/file', async r => {
      if (r.request().method() !== 'PUT') return r.fallback();
      const res = await r.fetch();
      written();
      await answered;
      await r.fulfill({ response: res });
    });
    await write(' Ghost.');
    await there;
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Once.');
    must(await asks(), 'it closes, and the words you took back are in the file');
    answer();
    await waitForCondition(() => read('Garden/Ghost.md') === 'Once.\n', 'they stay in the file');
    await page.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await page.unroute('**/api/notes/file');
    await full();
    refuse = true;
    await page.keyboard.press('Escape');
    await write(' Precious.');
    await page.locator('#toast', { hasText: 'Not saved yet' }).waitFor();
    await row('.nc-note', 'Ashore').click();
    await open('Garden/Ashore.md');
    await page.waitForTimeout(300); // it is not trying at this moment
    must(await asks(), 'it closes without a word, and they are gone');
    refuse = false;
    await waitForCondition(() => read('Garden/Ghost.md') === 'Once. Precious.\n', 'they never reached the file');
    await page.unroute('**/api/notes/file');
  });

  await check('before the window closes: a cursor alone changes no file, and what cannot be saved is asked about once', async () => {
    const keep = () => page.evaluate(async () => {
      dispatchEvent(new CustomEvent('alexandria:keep'));
      while (document.documentElement.dataset.keeping === 'yes') await new Promise(r => setTimeout(r, 20));
      return document.documentElement.dataset.keeping || 'kept';
    });
    put('Garden/Still.md', 'Once.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Garden/Still.md');
    await page.click('.sheet-end');
    await page.waitForSelector('.md-edit:focus');
    must((await keep()) === 'kept' && read('Garden/Still.md') === 'Once.\n', 'the file was changed: ' + JSON.stringify(read('Garden/Still.md')));
    await page.keyboard.type('Twice.');
    must((await keep()) === 'kept' && read('Garden/Still.md') === 'Once.\n\nTwice.', 'what was written there is not kept');
    // a name that is refused
    await page.route('**/api/notes/move', r => r.abort());
    await page.click('.ns-title');
    await page.keyboard.type(' water');
    must((await keep()) === 'failed', 'a new name was lost without a word');
    await page.unroute('**/api/notes/move');
    // a name and nothing else
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.route('**/api/notes/file', r => r.abort());
    await page.keyboard.type('Only a name');
    must((await keep()) === 'failed', 'a name alone was lost without a word');
    await page.unroute('**/api/notes/file');
    must((await keep()) === 'kept' && has('Garden/Only a name.md'), 'the name was not kept');
    // today, which is tried once
    await at('/daybook');
    let tries = 0;
    await page.route('**/api/memory', r => (tries++, r.abort()));
    await page.locator('.today .db-write').fill('Not yet.');
    must((await keep()) === 'failed' && tries <= 2, `tried ${tries} times`);
    await page.unroute('**/api/memory');
    must((await keep()) === 'kept', 'today was not kept');
    // a refused title on a cleared draft fails close, retains the title for retry, and does not discard the draft
    put('Garden/Ideas.md', 'Existing.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x');
    await open('Garden/Untitled.md');
    await waitForCondition(() => has('Garden/Untitled.md') && read('Garden/Untitled.md') === 'x', 'autosaved draft for refused rename');
    await page.keyboard.press('Backspace');
    await waitForCondition(() => read('Garden/Untitled.md') === '', 'cleared draft before refused rename');
    await page.route('**/api/notes/move', r => r.fulfill({ status: 409, json: { error: 'There is already a note of that name there.' } }));
    await page.click('.ns-title');
    await page.keyboard.type('Ideas');
    must((await keep()) === 'failed', 'a refused title on a cleared draft refuses close');
    must((await page.inputValue('.ns-title')) === 'Ideas', 'attempted title is retained for retry');
    await page.unroute('**/api/notes/move');
    must(has('Garden/Untitled.md'), 'refused rename does not discard the draft');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Fresh Ideas');
    must((await keep()) === 'kept', 'retried unique title saves on close');
    await waitForCondition(() => has('Garden/Fresh Ideas.md') && !has('Garden/Untitled.md'), 'retried title moved the draft');
    // a name another note has already is kept too, with the next number, and the other note stays as it is
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('y');
    await open('Garden/Untitled.md');
    await waitForCondition(() => has('Garden/Untitled.md') && read('Garden/Untitled.md') === 'y', 'autosaved draft for a taken name');
    await page.click('.ns-title');
    await page.keyboard.type('Ideas');
    must((await keep()) === 'kept', 'a taken name does not hold the window');
    await waitForCondition(() => has('Garden/Ideas 2.md') && !has('Garden/Untitled.md'), 'the taken name got the next number');
    must(read('Garden/Ideas 2.md') === 'y' && read('Garden/Ideas.md') === 'Existing.\n', 'the words of either note changed');
    // a new autosaved note cleared before closing the window leaves no empty file behind
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x');
    await open('Garden/Untitled.md');
    await waitForCondition(() => has('Garden/Untitled.md') && read('Garden/Untitled.md') === 'x', 'autosaved draft');
    await page.keyboard.press('Backspace');
    await waitForCondition(() => read('Garden/Untitled.md') === '', 'cleared draft autosaved');
    must((await keep()) === 'kept', 'window closes cleanly after discarding empty draft');
    await waitForCondition(() => !has('Garden/Untitled.md'), 'closing window discards empty autosaved draft');
  });

  await check('while the root folders are still coming, Reading your notes sits below Daybook without moving it, and a direct day marks Daybook at once', async () => {
    fs.mkdirSync(path.join(srv.archiveDir, 'memory', 'yours'), { recursive: true });
    fs.writeFileSync(
      path.join(srv.archiveDir, 'memory', 'yours', '2026-02-03-day.md'),
      '---\nid: h-2026-02-03\ndate: 2026-02-03\ntitle: Quiet water\nkind: journal\n---\n\nStill.\n',
    );
    const holdTree = async () => {
      let release = () => {};
      const gate = new Promise(r => (release = r));
      const handler = async r => { await gate; await r.continue().catch(() => {}); };
      await page.route('**/api/notes/tree*', handler);
      return { release: async () => { release(); await page.unroute('**/api/notes/tree*', handler).catch(() => {}); } };
    };
    // 1. Root with slow /api/notes/tree: Daybook stands first, Reading your notes appears after 600 ms below it, and folders replace the notice with zero jump.
    let held = await holdTree();
    try {
      await page.goto('about:blank');
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/daybook`);
      const dayLink = page.locator('.nc-day[href$="/daybook"]');
      await dayLink.waitFor({ state: 'visible' });
      const beforeBox = await dayLink.boundingBox();
      const notice = page.locator('.nc-pane[data-folder=""] > p.nc-none', { hasText: 'Reading your notes' });
      await notice.waitFor({ state: 'visible', timeout: 3000 });
      const noticeBox = await notice.boundingBox();
      must(noticeBox.y >= beforeBox.y + beforeBox.height - 1, 'Reading your notes must sit below Daybook');
      const midBox = await dayLink.boundingBox();
      must(Math.abs(midBox.y - beforeBox.y) < 1 && Math.abs(midBox.x - beforeBox.x) < 1, 'Daybook moved when Reading your notes appeared');
      await held.release();
      await notice.waitFor({ state: 'detached', timeout: 5000 });
      await page.locator('.nc-dir', { hasText: 'Garden' }).waitFor({ state: 'visible', timeout: 5000 });
      const afterBox = await dayLink.boundingBox();
      must(Math.abs(afterBox.y - beforeBox.y) < 1 && Math.abs(afterBox.x - beforeBox.x) < 1, 'Daybook jumped when folders arrived');
    } finally {
      await held.release();
    }
    // 2. Direct open at a day while /api/notes/tree is still held: Daybook is highlighted immediately.
    held = await holdTree();
    try {
      await page.goto('about:blank');
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/h-2026-02-03`);
      const dayLink = page.locator('.nc-day[href$="/daybook"]');
      await dayLink.waitFor({ state: 'visible' });
      must(await dayLink.evaluate(el => el.classList.contains('on') && el.getAttribute('aria-current') === 'page'), 'Daybook was not marked on direct open of a day');
    } finally {
      await held.release();
    }
  });
});
await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
await browser.close();
process.exit(runner.finish() ? 1 : 0);
