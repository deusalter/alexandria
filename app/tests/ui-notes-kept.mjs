#!/usr/bin/env node
// UI test: Notes, a few of them: what is typed is kept, shown and linked where it says, whatever happens to its folder.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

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
  fs.mkdirSync(path.join(root, 'Garden', 'Beds'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const has = name => fs.existsSync(path.join(root, name));
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  put('Garden/dot.png', Buffer.from(dot, 'base64'));
  put('Garden/Seen.md', 'Once.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  browser = await launchBrowser();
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

  await runner.check('a picture named a moment ago is shown at once', async () => {
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Dots');
    await page.keyboard.press('Enter');
    await page.keyboard.type('A dot: ![[dot.png]]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth === 1);
  });

  await runner.check('a new page left by Escape is no file, and a note whose name is wiped keeps it', async () => {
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

  await runner.check('the name on the page is the one its file has', async () => {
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

  await runner.check('a name you give while an earlier one, or the first words, are on their way is the one it gets', async () => {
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
  await runner.check('a folder is made on the first page, and renamed or thrown away with the last words in it', async () => {
    await at('');
    await page.click('.nc-make');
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
      await page.click('.nc-here .nc-more');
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
    await page.click('.nc-here .nc-more');
    await page.click('.mind-menu >> text=/^Move$/');
    await page.waitForSelector('.nc-moving');
    await row('.nc-dir', 'Garden').click();
    await page.waitForFunction(() => document.querySelector('.nc-here')?.textContent.startsWith('Garden'));
    await page.click('text=Put it here');
    await page.waitForFunction(() => document.querySelector('.nc-here')?.textContent.startsWith('Barn 1.0'));
    await row('.fp-row', 'Tools').click();
    await page.waitForSelector('.sheet .md-block');
    await more(' Rake.');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    must(!has('Garden/Barn 1.0'), 'the folder is still there');
    await page.route('**/api/notes/trash/restore', async r => {
      const res = await r.fetch();
      await new Promise(s => { releaseRestore = s; });
      await r.fulfill({ response: res }).catch(() => {});
    });
    await page.click('#toast >> text=Undo');
    await waitForCondition(() => has('Garden/Barn 1.0/Tools.md'), 'it did not come back');
    must(read('Garden/Barn 1.0/Tools.md').includes('Spade. Fork. Rake.'), read('Garden/Barn 1.0/Tools.md'));
  });

  await runner.check('all that leads to a short note can be reached, by wheel and by keyboard', async () => {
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

  await runner.check('a file that begins with a sign nobody sees shows its properties, and keeps the sign', async () => {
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

  await runner.check('what a line leads to stands beside it as soon as it is saved, however the link is written', async () => {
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
    await page.click('.nc-here .nc-more');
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
    await page.click('.nc-here .nc-more');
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

  await runner.check('a link says which of two notes it means, and one not written yet goes where it says', async () => {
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
    await open('Kitchen/Jam.md');
    must(has('Kitchen/Jam.md') && !has('Garden/Jam.md'), 'it was made in the wrong folder');
  });

  await runner.check('words written elsewhere while a note gets a new name, or in another encoding, are never written over', async () => {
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
    await waitForCondition(() => kept('Said meanwhile.'), 'what you wrote is not beside it');
    must(!has('Garden/Pond.md') && read('Garden/Pondside.md') === 'Theirs.\n', 'the other words are gone');
    await page.unroute('**/api/notes/move');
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

  await runner.check('while your words are on their way slowly, the menu opens where you pressed and a name you write stays', async () => {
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
    await page.click('.nc-here .nc-more'); // the note is made, and the column drawn again, while this waits
    await page.click('.mind-menu >> text=New folder');
    await page.keyboard.type('Half a na');
    await page.waitForSelector('.nc-note.on');
    await page.keyboard.type('me');
    must((await page.inputValue('.nc-name')) === 'Half a name', 'the name you were writing went away');
    must(await page.evaluate(() => document.activeElement.matches('.nc-name')), 'it lost the cursor');
    await page.keyboard.press('Escape');
    await page.unroute('**/api/notes/**');
  });

  await runner.check('a note you leave and open again before its last words are saved has them', async () => {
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

  await runner.check('a note you open while its folder is being renamed is saved under the new name, and Undo leaves you where you are', async () => {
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
    await page.click('.nc-here .nc-more');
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
    // Undo of the trash, pressed from elsewhere
    await page.click('.nc-here .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    await page.evaluate(() => (location.hash = '#library'));
    await page.waitForFunction(() => !document.querySelector('.nc-here'));
    await page.click('#toast >> text=Undo');
    await waitForCondition(() => has('Attic/Two.md'), 'it did not come back');
    await page.waitForTimeout(500);
    must((await page.evaluate(() => location.hash)) === '#library', 'you were taken back to your notes');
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

  await runner.check('words typed in the open note just before its folder has its new name go into the renamed folder', async () => {
    fs.mkdirSync(path.join(root, 'Cellar'));
    put('Cellar/One.md', 'One.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Cellar/One.md');
    await page.waitForSelector('.sheet .md-block');
    const move = await slowMove();
    await page.click('.nc-here .nc-more');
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

  await runner.check('a note opened while it is moved to another folder stays there, also when you rename it', async () => {
    fs.mkdirSync(path.join(root, 'Porch'));
    fs.mkdirSync(path.join(root, 'Yard'));
    put('Porch/Step.md', 'Step.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/Porch/Step.md');
    await page.waitForSelector('.sheet .md-block');
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=/^Move$/');
    await page.waitForSelector('.nc-moving');
    await row('.nc-up a', 'Notes').click();
    await row('.nc-dir', 'Yard').click();
    await page.waitForFunction(() => document.querySelector('.nc-here')?.textContent.startsWith('Yard'));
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
    await page.waitForFunction(() => document.querySelector('.nc-here')?.textContent.startsWith('Yard'));
    await page.fill('textarea.ns-title', 'Stair');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Yard/Stair.md'), 'it did not stay in Yard: ' + fs.readdirSync(path.join(root, 'Porch')));
  });

  // Every PUT of a note is refused while `refuse` says so.
  let refuse = false;
  const full = () =>
    page.route('**/api/notes/file', r => (refuse && r.request().method() === 'PUT' ? r.fulfill({ status: 507, json: { error: 'full' } }) : r.continue()));
  const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));

  await runner.check('a note you left takes its waiting words along when it, or its folder, gets another name', async () => {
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
    await page.click('.nc-here .nc-more'); // the folder they are both in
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

  await runner.check('the window asks while words you took back are on their way, and after what could not be saved', async () => {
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

  await runner.check('before the window closes: a cursor alone changes no file, and what cannot be saved is asked about once', async () => {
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
    await at('');
    let tries = 0;
    await page.route('**/api/memory', r => (tries++, r.abort()));
    await page.locator('.today .db-write').fill('Not yet.');
    must((await keep()) === 'failed' && tries <= 2, `tried ${tries} times`);
    await page.unroute('**/api/memory');
    must((await keep()) === 'kept', 'today was not kept');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
