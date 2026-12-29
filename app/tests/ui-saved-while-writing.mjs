#!/usr/bin/env node
// UI test: who writes on without a pause is saved all the same: a note, a new note, today, an older day and a template.
// When the file changes elsewhere meanwhile, the page stays under your hands and is yours from then on, beside the other.
import { DAYBOOK, notesAt } from './helpers/daybook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const put = (at, text) => (fs.mkdirSync(path.dirname(path.join(srv.archiveDir, at)), { recursive: true }), fs.writeFileSync(path.join(srv.archiveDir, at), text));
  put('memory/notes/Harbour.md', 'The boats lay still.\n');
  put('memory/yours/h-2025-03-05.md', '---\nid: h-2025-03-05\ndate: 2025-03-05\n---\n\nThe ferry was late.\n');
  put('templates/note/Walk.md', 'Seen today.\n');
  put('memory/notes/Quay.md', 'The quay was empty.\n');
  put('memory/notes/Cove.md', 'The seals were there.\n');
  put('memory/notes/Slow.md', 'The tide was out.\n');
  put('memory/yours/h-2025-03-06.md', '---\nid: h-2025-03-06\ndate: 2025-03-06\n---\n\nNo wind.\n');
  put('memory/yours/h-2025-03-07.md', '---\nid: h-2025-03-07\ndate: 2025-03-07\n---\n\nFog all day.\n');
  put('memory/notes/Reed.md', 'The reeds were high.\n');
  put('templates/note/Shore.md', 'Shells.\n');
  put('templates/note/Dune.md', 'Sand.\n');
  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);

  /** Writes a letter every 150 ms, without a pause, until the archive has some of the words. */
  const writesOn = (what, place, begin) =>
    runner.check(`${what} is saved while you write on`, async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      let saves = 0,
        said = '';
      page.on('response', r => {
        const asked = r.request();
        if (!['POST', 'PUT'].includes(asked.method()) || !r.ok() || !/\/api\/(notes\/file|memory|templates)/.test(r.url())) return;
        const { content, body, page: template } = asked.postDataJSON() || {};
        const words = content ?? body ?? template ?? '';
        if (/lantern/.test(words)) saves++, (said = words);
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${notesAt(place)}`);
      await begin(page);
      const from = Date.now();
      let gap = 0, // the longest wait between two letters: on a slow computer it is a pause
        last = from,
        k = 0;
      while (!saves && Date.now() - from < 15000) {
        await page.keyboard.press(('lantern '[k++ % 8]).replace(' ', 'Space'));
        await page.waitForTimeout(Math.max(0, last + 150 - Date.now()));
        gap = Math.max(gap, Date.now() - last);
        last = Date.now();
      }
      const took = Date.now() - from;
      must(saves, `not saved in ${took} ms of writing; the longest gap was ${gap} ms`);
      must(gap > 650 || (took > 3500 && saves === 1), `saved after ${took} ms already, ${saves} times: ${said}`);
      // What came after it follows.
      const words = () => page.evaluate(() => document.activeElement.value ?? '');
      const all = await words();
      for (let i = 0; i < 100 && !said.includes(all.trim()); i++) await page.waitForTimeout(50);
      must(all.length > 8 && said.includes(all.trim()), `the last words did not follow: ${JSON.stringify([all, said])}`);
      await page.close();
    });
  const end = async (page, box) => {
    await page.locator(box).first().click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' ');
  };
  await Promise.all([
    writesOn('a note', '/n/Harbour.md', page => end(page, '.ns-body .sheet p')),
    writesOn('a new note', '/new', async page => {
      await page.waitForSelector('.ns-title:focus');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.md-edit:focus');
    }),
    writesOn('a template', '/templates/note/Walk.md', page => end(page, '.sheet p')),
  ]);
  await Promise.all([
    writesOn('today', '', page => page.locator('.today .db-write').click()),
    writesOn('an older day', '', page => end(page, '.db-day[data-id="h-2025-03-05"] .sheet p')),
  ]);

  /** Another program writes the file two seconds after you began. You write on for eight, pause, and go on. */
  const meets = (what, place, box, file, theirs, versions, then = () => {}) =>
    runner.check(`${what} that changes elsewhere stays under your hands, and all you write is beside it`, async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      let refused = 0;
      page.on('response', r => r.request().method() === 'PUT' && [404, 409].includes(r.status()) && refused++);
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${notesAt(place)}`);
      await end(page, box);
      await page.evaluate(() => (document.activeElement.same = true));
      const same = () => page.evaluate(() => !!document.activeElement.same),
        from = Date.now();
      let wrote = '',
        last = from;
      for (let k = 0; k < 40 || Date.now() - from < 8000; k++) {
        if (theirs && k >= 14) put(file, theirs), (theirs = '');
        const letter = 'lantern '[k % 8];
        await page.keyboard.press(letter.replace(' ', 'Space'));
        wrote += letter;
        await page.waitForTimeout(Math.max(0, last + 150 - Date.now()));
        last = Date.now();
        must(await same(), `after ${last - from} ms the page went away, ${wrote.length} letters in`);
      }
      await page.waitForTimeout(1500);
      must(refused, 'no save met the other text');
      must(await same(), 'the page went away when you paused');
      await page.keyboard.type(' and on');
      const all = wrote.trim();
      let now = [];
      for (let i = 0; i < 100; i++) {
        now = await versions();
        if (now.some(x => x.includes(all) && / and on\s*$/.test(x))) break;
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(1000); // nothing more comes after it
      now = await versions();
      must(now.length === 2 && now.filter(x => x.includes('From elsewhere.')).length === 1 && now.filter(x => x.includes(all) && / and on\s*$/.test(x)).length === 1, `${all} in ${JSON.stringify(now)}`);
      must(refused === 1, `${refused} saves were refused`);
      await then(page);
      await page.close();
    });
  const files = (folder, name) => () =>
    fs.readdirSync(path.join(srv.archiveDir, folder)).filter(f => f.startsWith(name)).map(f => fs.readFileSync(path.join(srv.archiveDir, folder, f), 'utf8'));
  const says = (page, ...words) => page.waitForFunction(all => all.every(w => decodeURIComponent(location.hash).includes(w) || document.getElementById('main').innerText.includes(w)), words);
  await Promise.all([
    meets('a note', '/n/Quay.md', '.ns-body .sheet p', 'memory/notes/Quay.md', 'From elsewhere.\n', files('memory/notes', 'Quay'), async page => {
      await says(page, 'n/Quay (yours, ');
      must((await page.inputValue('.ns-title')).startsWith('Quay (yours, '), 'the page has the name of the other one');
    }),
    meets('a template', '/templates/note/Shore.md', '.sheet p', 'templates/note/Shore.md', 'From elsewhere.\n', files('templates/note', 'Shore'), async page => {
      await says(page, 'note/Shore (yours).md');
      must((await page.inputValue('.ns-title')) === 'Shore (yours)', 'the page has the name of the other one');
    }),
    meets('an older day', '', '.db-day[data-id="h-2025-03-06"] .sheet p', 'memory/yours/h-2025-03-06.md', '---\nid: h-2025-03-06\ndate: 2025-03-06\n---\n\nFrom elsewhere.\n', async () =>
      files('memory/yours', '')().filter(x => /^date: "?2025-03-06/m.test(x)), async page => {
      await page.keyboard.press('Escape');
      await says(page, 'From elsewhere.', 'and on'); // once you leave the box, the day has both
    }),
    runner.check('while a save takes long, not every letter asks for another', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      const sent = [];
      let held = null;
      await page.route('**/api/notes/file', async route => {
        if (route.request().method() !== 'PUT') return route.continue();
        sent.push(Date.now());
        await (held ||= new Promise(done => setTimeout(done, 7000)));
        return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' });
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Slow.md`);
      await end(page, '.ns-body .sheet p');
      const from = Date.now();
      while (Date.now() - from < 13500) await page.keyboard.press('a'), await page.waitForTimeout(140);
      must(sent.length && sent.length <= 4, `${sent.length} saves in 13 seconds: ${sent.map(t => t - from).join(' ')}`);
      await page.unroute('**/api/notes/file');
      await page.close({ runBeforeUnload: false });
    }),
  ]);
  const notes = () => Object.fromEntries(fs.readdirSync(path.join(srv.archiveDir, 'memory/notes')).map(f => [f, (fs.statSync(path.join(srv.archiveDir, 'memory/notes', f)).isFile() ? fs.readFileSync(path.join(srv.archiveDir, 'memory/notes', f), 'utf8') : '')]));
  const until = async (ok, what) => {
    for (let i = 0; i < 100; i++) {
      if (ok(notes())) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(what + ': ' + JSON.stringify(notes()));
  };
  await Promise.all([
    runner.check('the name you are giving a note goes to what you wrote, also when the note changes elsewhere just then', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      const met = page.waitForResponse(r => r.request().method() === 'PUT' && r.status() === 409);
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Cove.md`);
      await end(page, '.ns-body .sheet p');
      await page.keyboard.type('And seals.');
      put('memory/notes/Cove.md', 'From elsewhere.\n');
      await page.click('.ns-title');
      await page.keyboard.press('Control+a');
      await page.keyboard.type('Seals');
      await met;
      await page.waitForTimeout(400);
      await page.keyboard.type(' at noon');
      must((await page.inputValue('.ns-title')) === 'Seals at noon', 'the name you gave it: ' + (await page.inputValue('.ns-title')));
      await page.keyboard.press('Enter');
      await until(n => n['Seals at noon.md']?.includes('And seals.') && n['Cove.md'] === 'From elsewhere.\n' && !Object.keys(n).some(x => x.startsWith('Cove (')), 'the names');
      await page.close();
    }),
    runner.check('a note without a name still takes it from its first line when it changed elsewhere', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/new/Weir`);
      await page.waitForSelector('.ns-title:focus');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.type('Herons');
      await page.waitForFunction(() => location.hash.includes('/n/Weir/'));
      const at = decodeURIComponent(page.url().split('/n/')[1]);
      put('memory/notes/' + at, 'From elsewhere.\n');
      const met = page.waitForResponse(r => r.request().method() === 'PUT' && r.status() === 409);
      await page.keyboard.type(' at dusk');
      await met;
      await page.waitForFunction(() => location.hash.includes('yours'));
      must((await page.inputValue('.ns-title')) === '', 'it has a name you did not give it: ' + (await page.inputValue('.ns-title')));
      await page.evaluate(() => (location.hash = '#human-memory/n/Harbour.md'));
      const weir = () => files('memory/notes/Weir', '')();
      for (let i = 0; i < 100 && !fs.existsSync(path.join(srv.archiveDir, 'memory/notes/Weir/Herons at dusk.md')); i++) await page.waitForTimeout(100);
      must(weir().length === 2 && fs.readFileSync(path.join(srv.archiveDir, 'memory/notes/Weir/Herons at dusk.md'), 'utf8').includes('Herons at dusk') && fs.readFileSync(path.join(srv.archiveDir, 'memory/notes', at), 'utf8') === 'From elsewhere.\n', JSON.stringify(weir()));
      await page.close();
    }),
  ]);
  await Promise.all([
    runner.check('a day pressed twice while its words are on their way is one day: what you write is known until it is saved', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      let asked = 0;
      await page.route('**/api/memory/h-2025-03-07', async route => {
        if (route.request().method() === 'GET') asked++, await new Promise(done => setTimeout(done, 300 * asked));
        return route.continue();
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${DAYBOOK}`);
      await page.locator('.db-day[data-id="h-2025-03-07"] .sheet').focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(60);
      await page.keyboard.press('Enter');
      await page.waitForSelector('.md-edit:focus');
      await page.waitForTimeout(700); // a second answer would be here by now
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' lantern words');
      const field = await page.evaluate(() => [document.activeElement.className, document.activeElement.value, document.querySelector('.db-day[data-id="h-2025-03-07"]')?.innerText].join(' | '));
      const kept = await page.evaluate(async () => {
        dispatchEvent(new Event('alexandria:keep'));
        while (document.documentElement.dataset.keeping === 'yes') await new Promise(r => setTimeout(r, 20));
        return document.documentElement.dataset.keeping || 'kept';
      });
      const now = fs.readFileSync(path.join(srv.archiveDir, 'memory/yours/h-2025-03-07.md'), 'utf8');
      must(kept === 'kept' && /Fog all day\.\s+lantern words/.test(now), `${kept}: ${now} The field: ${field}`);
      await page.close();
    }),
    runner.check('a name you chose to write over is still chosen when the note changes elsewhere just then', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/notes/file', async route => {
        if (route.request().method() === 'PUT') await new Promise(done => setTimeout(done, 1500)); // you have chosen the name before it is refused
        return route.continue();
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Reed.md`);
      await end(page, '.ns-body .sheet p');
      await page.keyboard.type('And geese.');
      put('memory/notes/Reed.md', 'From elsewhere.\n');
      await page.click('.ns-title');
      await page.keyboard.press('Control+a');
      await page.waitForFunction(() => document.querySelector('.ns-title').value.startsWith('Reed (yours'));
      await page.keyboard.type('Geese');
      await page.keyboard.press('Enter');
      await until(n => n['Geese.md']?.includes('And geese.') && n['Reed.md'] === 'From elsewhere.\n', 'the names');
      await page.close();
    }),
    runner.check('a template that changes elsewhere while you give it a name: your words get the name, and you write on', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/templates/note/Dune.md`);
      await end(page, '.sheet p');
      put('templates/note/Dune.md', 'From elsewhere.\n');
      await page.keyboard.type('one');
      await page.click('.ns-title');
      await page.keyboard.press('Control+a');
      await page.keyboard.type('Beach');
      await page.keyboard.press('Enter');
      await page.keyboard.type('Now and further. ', { delay: 60 });
      const beach = path.join(srv.archiveDir, 'templates/note/Beach.md'),
        now = () => (fs.existsSync(beach) ? fs.readFileSync(beach, 'utf8') : '');
      for (let i = 0; i < 100 && !(now().includes('Now and further.') && now().includes('Sand. one')); i++) await page.waitForTimeout(100);
      const all = fs.readdirSync(path.dirname(beach)).filter(x => /^(Dune|Beach)/.test(x)).sort().join();
      must(now().includes('Now and further.') && now().includes('Sand. one') && all === 'Beach.md,Dune.md', `${all}: ${now()}`);
      await page.close();
    }),
  ]);
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
