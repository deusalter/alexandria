#!/usr/bin/env node
// UI test: your days. The first words of today make its file; an older day opens where you press it and only what you
// type changes in its file; two versions are both kept; a letter you were sent cannot be written over.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createSampleEpub, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-daybook-')),
  yours = path.join(dir, 'memory', 'yours');
fs.mkdirSync(yours, { recursive: true });
const put = (name, text) => fs.writeFileSync(path.join(yours, name), text),
  read = name => fs.readFileSync(path.join(yours, name), 'utf8');
// Odd spacing, Windows line ends and lines the app knows nothing of: all of it has to survive.
const HEAD = '---\r\nid: h-2025-03-04\r\ndate: 2025-03-04\r\ntitle: The estuary\r\nkind: journal\r\nweather: "fog"\r\n---\r\n\r\n';
const BODY = 'Fog on the estuary.\r\n\r\n\r\n- [ ] ask about the *tide* tables\r\n- buy rope  \r\n\r\nThe ferry did not run.\r\n';
put('2025-03-04-the-estuary.md', HEAD + BODY);
put(
  '2025-03-05-letter.md',
  '---\nid: h-2025-03-05\ndate: 2025-03-05\ntitle: From the pilot\nkind: letter\nvoice: correspondent\n---\n\nThe bar has shifted.\n',
);
put('2025-01-02-first.md', '---\nid: h-2025-01-02\ndate: 2025-01-02\ntitle: First\n---\n\nThe year began with rain.\n');

let srv = null,
  browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  const book = await (
    await fetch(`${srv.baseUrl}/api/import`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
      body: createSampleEpub(),
    })
  ).json();
  const call = async (method, url, body) => {
    const r = await fetch(srv.baseUrl + url, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };

  /** Until the server has heard of a file another program wrote: the system tells it a moment later. */
  const heard = async test => {
    for (let i = 0; i < 100; i++) {
      if ((await call('GET', '/api/corpus.json')).body.memories.some(test)) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('the server never heard of the file');
  };

  await runner.check('an entry is read as it is in its file, and saved without touching the rest of it', async () => {
    const was = (await call('GET', '/api/memory/h-2025-03-04')).body.body;
    must(was === BODY, `read: ${JSON.stringify(was)}`);
    must((await call('PUT', '/api/memory/h-2025-03-04', { body: BODY + 'More.', was })).status === 200, 'it was not saved');
    must(read('2025-03-04-the-estuary.md') === HEAD + BODY + 'More.', 'more than the text changed');
    must((await call('PUT', '/api/memory/h-2025-03-04', { body: 'x', was })).status === 409, 'a newer version was written over');
    must((await call('PUT', '/api/memory/h-2025-03-05', { body: 'x' })).status === 403, 'a letter from somebody else was changed');
    must((await call('PUT', '/api/memory/h-1999-01-01', { body: 'x' })).status === 404, 'an entry that is not there was saved');
    must((await call('PUT', '/api/memory/h-2025-03-04', {})).status === 400, 'an entry without text was saved');
    must(read('2025-03-04-the-estuary.md') === HEAD + BODY + 'More.', 'a refused change was written');
    put('2025-03-04-the-estuary.md', HEAD + BODY);
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = (arg = '') =>
    page
      .goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${arg}`)
      .then(() => page.reload())
      .then(() => page.waitForSelector('.db'));
  const file = async (name, test) => {
    for (let i = 0; i < 80; i++) {
      if (fs.existsSync(path.join(yours, name)) && test(read(name))) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`${name}: ${fs.existsSync(path.join(yours, name)) ? JSON.stringify(read(name)) : 'is not there'}`);
  };
  const newest = () => fs.readdirSync(yours).filter(n => /^\d/.test(n) && !/^2025/.test(n));

  await runner.check('days stand newest first, with today open', async () => {
    await at();
    must((await page.getAttribute('.db-day >> nth=0', 'data-id')) === 'today', 'today is not first');
    const ids = await page.locator('.db-day').evaluateAll(d => d.map(x => x.dataset.id));
    must(ids.join() === 'today,h-2025-03-05,h-2025-03-04,h-2025-01-02', ids.join());
    must((await page.locator('.db-day[data-id="h-2025-03-05"] .sheet').count()) === 0, 'a letter you were sent can be written on');
  });

  await runner.check('what you take out of today while its file is being made does not come back', async () => {
    let go, asked;
    const until = new Promise(r => (go = r)),
      there = new Promise(r => (asked = r));
    await page.route('**/api/memory', async r => (r.request().method() === 'POST' && (asked(), await until), r.continue()));
    const closes = () => page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await page.locator('.today .db-write').click();
    await page.keyboard.type('Never mind.');
    await there;
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    must(!(await closes()), 'the window may close, and the words come back');
    go();
    for (let i = 0; i < 80 && !newest().length; i++) await new Promise(r => setTimeout(r, 100));
    await file(newest()[0], t => !t.includes('Never mind.'));
    await page.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await page.unroute('**/api/memory');
    fs.unlinkSync(path.join(yours, newest()[0]));
    for (let i = 0; i < 100 && (await call('GET', '/api/corpus.json')).body.memories.some(m => !/^2025/.test(m.date)); i++) await new Promise(r => setTimeout(r, 100));
    await at();
  });

  await runner.check('what you take back on a day while it is on its way goes after it when the window closes', async () => {
    let written, answer;
    const there = new Promise(r => (written = r)),
      answered = new Promise(r => (answer = r)),
      sent = [];
    await page.route('**/api/memory/h-2025-03-04', async r => {
      if (r.request().method() !== 'PUT') return r.continue();
      sent.push(r.request().postDataJSON().body);
      if (sent.length > 1) return r.continue();
      const res = await r.fetch();
      written();
      await answered;
      await r.fulfill({ response: res });
    });
    await page.locator('.db-day[data-id="h-2025-03-04"] .sheet p', { hasText: 'The ferry did not run.' }).click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' Ghost.');
    await there;
    for (let i = 0; i < 7; i++) await page.keyboard.press('Backspace');
    await page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
    for (let i = 0; i < 40 && sent.length < 2; i++) await new Promise(r => setTimeout(r, 50));
    must(sent.length === 2 && sent[0].includes('Ghost') && !sent[1].includes('Ghost'), 'it closes, and the words you took back are in the file: ' + JSON.stringify(sent));
    await file('2025-03-04-the-estuary.md', t => t === HEAD + BODY);
    answer();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await page.unroute('**/api/memory/h-2025-03-04');
    await file('2025-03-04-the-estuary.md', t => t === HEAD + BODY);
    await at();
  });

  await runner.check('the first words of today make its file, and it goes on in the same one', async () => {
    await page.waitForFunction(() => document.querySelectorAll('.fe i').length === 3); // a line for each day with words, and none for today yet
    let fail = 1;
    await page.route('**/api/memory', r => (r.request().method() === 'POST' && fail-- > 0 ? r.abort() : r.continue()));
    await page.locator('.today .db-write').click();
    await page.waitForSelector('.db-write:focus');
    await page.keyboard.type('Rain all day. ', { delay: 5 });
    await page.waitForFunction(() => !document.getElementById('toast').hidden); // the first try did not get through
    await page.waitForFunction(() => document.querySelectorAll('.fe i').length === 4 && document.querySelector('.fe i').classList.contains('on')); // today has its line as soon as it has words
    const long = await page.evaluate(() => document.querySelector('.fe i').offsetWidth);
    await page.keyboard.type('Then it stopped.', { delay: 60 });
    await page.waitForFunction(was => document.querySelector('.fe i').offsetWidth > was, long); // and it grows with them
    for (let i = 0; i < 80 && !newest().length; i++) await new Promise(r => setTimeout(r, 100));
    must(newest().length === 1, `files for today: ${newest()}`);
    await file(newest()[0], t => t.endsWith('\n\nRain all day. Then it stopped.'));
    await at();
    must((await page.textContent('.today .sheet')).includes('Then it stopped.'), 'today is not shown again');
    await page.locator('.today .sheet-end').click();
    await page.waitForSelector('.today .md-edit:focus');
    await page.keyboard.type('Stars.');
    await file(newest()[0], t => t.endsWith('Rain all day. Then it stopped.\n\nStars.'));
    must(newest().length === 1, 'today was given a second file');
  });

  await runner.check('N makes a note from the Daybook, and leaves today as it was', async () => {
    const before = read(newest()[0]);
    await at();
    await page.locator('.db').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('n');
    await page.waitForSelector('.ns-title');
    must((await page.evaluate(() => location.hash)).startsWith('#human-memory/new'), await page.evaluate(() => location.hash));
    must(read(newest()[0]) === before, 'today was written in');
    await at();
  });

  await runner.check('a menu you open while the words of today are on their way stays open, and keeps the keyboard', async () => {
    for (const late of [1, 2]) { // the answer that is held back until the menu is open: the first, or one that is asked for after it
      let asked = 0, go, answered = 0;
      const menu = new Promise(r => (go = r)), words = u => /^\/api\/memory\/[^/]+$/.test(u.pathname);
      await page.route(words, async r => {
        if (r.request().method() !== 'GET') return r.continue();
        const n = ++asked;
        const response = await r.fetch();
        if (n >= late) await menu;
        await r.fulfill({ response });
        answered++;
      });
      await page.goto(page.url().replace(/#.*/, '#human-memory/daybook'));
      await page.reload();
      await page.locator('.db-day.today .db-then').waitFor({ state: 'attached' });
      await page.locator('.db-day.today .sheet p').first().click();
      await waitForCondition(() => asked >= late || (answered && page.locator('.db-day.today .md-edit:focus').count()), 'today was not asked for');
      await page.locator('.db-day.today .db-then').press('Enter');
      await page.waitForSelector('.menu-list button:focus');
      go();
      await waitForCondition(() => answered === asked, 'no answer');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 100))));
      must(await page.locator('.menu-list button:focus').count() === 1, `the menu was taken away by answer ${late}`);
      await page.keyboard.press('Escape');
      await page.unroute(words);
    }
  });

  await runner.check('a box is ticked on a day that is not open, and a press between paragraphs opens the one above', async () => {
    put('2025-02-02-list.md', '---\nid: h-2025-02-02\ndate: 2025-02-02\ntitle: List\n---\n\n- [ ] rope\n- [ ] lamp\n\nSecond.\n\nThird.\n');
    await heard(m => m.id === 'h-2025-02-02');
    await page.goto(page.url().replace(/#.*/, '#human-memory/h-2025-02-02'));
    await page.reload();
    await page.waitForSelector('.db-day.found .md-box');
    await page.locator('.db-day.found .md-box').nth(1).click();
    await file('2025-02-02-list.md', t => t.includes('- [ ] rope\n- [x] lamp'));
    await page.reload();
    const second = page.locator('.db-day.found .md-block', { hasText: 'Second.' });
    await second.waitFor();
    await second.evaluate(e => e.scrollIntoView({ block: 'center' }));
    const r = await second.boundingBox();
    await page.mouse.click(r.x + 20, r.y + r.height + 3);
    await page.waitForSelector('.md-edit:focus');
    must((await page.inputValue('.md-edit')) === 'Second.', await page.inputValue('.md-edit'));
    fs.unlinkSync(path.join(yours, '2025-02-02-list.md'));
  });

  await runner.check('today, emptied again, is still there to be written on', async () => {
    const name = newest()[0],
      { id } = (await call('GET', '/api/corpus.json')).body.memories.find(m => !/^2025/.test(m.date));
    must((await call('PUT', '/api/memory/' + id, { body: '' })).status === 200, 'it cannot be emptied');
    await at();
    await page.waitForSelector('.today .db-write');
    await page.fill('.today .db-write', 'Once more.');
    await file(name, t => t.endsWith('Once more.'));
    must(newest().length === 1, 'today was given a second file');
    // Another program adds to it while you go on in the same box: both are kept.
    const both = read(name) + ' From elsewhere.';
    fs.writeFileSync(path.join(yours, name), both);
    await page.locator('.today .db-write').press('End');
    await page.keyboard.type(' And more.');
    for (let i = 0; i < 80 && newest().length < 2; i++) await new Promise(r => setTimeout(r, 100));
    must(read(name) === both, 'the other version was written over');
    const other = newest().find(n => n !== name);
    must(other && read(other).endsWith('Once more. And more.'), 'your words are gone');
    fs.unlinkSync(path.join(yours, other));
  });

  await runner.check('today, emptied again: the first letters are kept when the window closes at once, or its file is gone', async () => {
    const name = newest()[0],
      { id } = (await call('GET', '/api/corpus.json')).body.memories.find(m => !/^2025/.test(m.date)),
      empty = async () => {
        must((await call('PUT', '/api/memory/' + id, { body: '\n' })).status === 200, 'it cannot be emptied'); // with the line end another program leaves
        await at();
        await page.waitForSelector('.today .db-write');
      };
    // Whatever is asked of the file meanwhile is answered later and later.
    let slow = 0;
    const entry = /\/api\/memory\/[^/?]+$/;
    await page.route(entry, async r => {
      if (r.request().method() === 'GET') await new Promise(done => setTimeout(done, (slow += 700)));
      await r.continue().catch(() => {});
    });
    await empty();
    await page.locator('.today .db-write').pressSequentially('Fog');
    await page.reload(); // the window goes, long before the pause after which words are saved
    await file(name, t => t.endsWith('Fog'));
    must(newest().length === 1, 'today was given a second file: ' + newest());
    await empty();
    slow = 0;
    fs.unlinkSync(path.join(yours, name));
    await page.locator('.today .db-write').pressSequentially('Two');
    for (let i = 0; i < 80 && !newest().length; i++) await new Promise(r => setTimeout(r, 100));
    await page.locator('.today .db-write').pressSequentially(' lamps.');
    await file(newest()[0], t => t.endsWith('Two lamps.'));
    await page.waitForTimeout(slow);
    must(newest().length === 1, 'today has two files: ' + newest());
    await page.unroute(entry);
  });

  await runner.check('an older day opens where you press it, and only what you type changes', async () => {
    await page.goto(page.url().replace(/#.*/, '#human-memory/h-2025-03-04'));
    await page.waitForSelector('.db-day.found');
    const line = page.locator('.db-day.found .md-block', { hasText: 'The ferry' });
    await line.click({ position: { x: 3, y: 10 } });
    await page.waitForSelector('.md-edit:focus');
    must((await page.inputValue('.md-edit')) === 'The ferry did not run.', await page.inputValue('.md-edit'));
    await page.keyboard.press('Home');
    await page.keyboard.type('Again: ');
    await file('2025-03-04-the-estuary.md', t => t === HEAD + BODY.replace('The ferry', 'Again: The ferry'));
    await page.keyboard.press('Escape');
    await page.locator('.db-day.found .md-box').first().click();
    await file('2025-03-04-the-estuary.md', t => t === HEAD + BODY.replace('The ferry', 'Again: The ferry').replace('[ ]', '[x]'));
    // The room at its end, with nothing left in it, is no change.
    const whole = read('2025-03-04-the-estuary.md');
    await page.click('.db-day.found .sheet-end');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('x');
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(1000);
    must(read('2025-03-04-the-estuary.md') === whole, 'a line was added to it');
    await page.keyboard.press('Escape');
  });

  await runner.check('a day changed somewhere else is kept, and so is what you wrote', async () => {
    await page.locator('.db-day.found .md-block', { hasText: 'Again' }).click();
    await page.waitForSelector('.md-edit:focus');
    put('2025-03-04-the-estuary.md', HEAD + 'Written on another computer.\r\n');
    const made = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/api/memory'));
    await page.keyboard.press('End');
    await page.keyboard.type(' Nor the next day.');
    await page.keyboard.press('Escape'); // the other one is there once you leave the box
    await page.waitForFunction(() => document.querySelectorAll('.db-day[data-date="2025-03-04"]').length === 2);
    must(read('2025-03-04-the-estuary.md') === HEAD + 'Written on another computer.\r\n', 'the other version was written over');
    const other = fs.readdirSync(yours).find(n => n.startsWith('2025-03-04') && n !== '2025-03-04-the-estuary.md');
    must(read(other).endsWith('Again: The ferry did not run. Nor the next day.\r\n'), read(other));
    must((await made).postDataJSON().beside === 'h-2025-03-04', 'it does not say beside which day, so it is not as private');
    const text = await page.locator('.db-day[data-date="2025-03-04"]').allInnerTexts();
    must(text.some(t => t.includes('another computer')) && text.some(t => t.includes('Nor the next day')), text.join(' | '));
  });

  await runner.check('a note beside a book stands on its day, and leads back to the book', async () => {
    const text = book.texts?.[0] || book.work?.texts?.[0] || (await page.evaluate(() => ALEXANDRIA.works[0].anchorTexts[0]));
    const words = await page.evaluate(async id => (await ALEXANDRIA.loadText(id)).blocks.find(b => b.kind !== 'head' && b.text.length > 40), text);
    const made = await call('POST', '/api/annotations', {
      textId: text,
      target: words.id,
      quote: words.text.slice(0, 30),
      kind: 'note',
      note: 'Compare the tide tables.',
    });
    must(made.status < 300, JSON.stringify(made));
    // Under what you write today there is as much air as between any two entries, also while it grows.
    await at();
    const under = pick => page.evaluate(pick => { const rows = [...document.querySelectorAll('.db-day')], i = rows.findIndex(r => r.matches(pick)), words = [...rows[i].lastElementChild.querySelectorAll('.md-block, .md-edit, .db-text p')].at(-1); return [Math.round(rows[i + 1].getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom), words.getBoundingClientRect().bottom <= rows[i].getBoundingClientRect().bottom + 1]; }, pick);
    const [any] = await under('[data-id="h-2025-03-05"]');
    must(await page.locator('.db-day.today + .db-day.today .db-note').count(), 'the note does not follow what you wrote today');
    await page.locator('.today .sheet-end').first().click();
    await page.waitForSelector('.today .md-edit:focus');
    for (const words of ['', 'The lamps were lit at four, and the water stood so low that the old posts could be counted from the wall. '.repeat(4)]) {
      await page.keyboard.insertText(words);
      const [air, within] = await under('.today');
      must(air === any && air > 0 && within, `${air} px under today, ${any} px under another day`);
    }
    await page.evaluate(() => document.querySelector('.md-edit').select());
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await at('/notes');
    must((await page.locator('.db-day').count()) === 1, 'more than the notes in books are shown');
    must((await page.textContent('.db-note .mk-you')) === 'Compare the tide tables.', 'the note is not there');
    must((await page.textContent('.db-note q')) === words.text.slice(0, 30), 'the words it was written beside are not there');
    await page.locator('.db-note').first().hover();
    const [edit, del] = await page.locator('.db-note').first().locator('.live-note-act').evaluateAll(all => all.map(e => e.getBoundingClientRect()).map(r => [r.left, r.right]));
    must(del[0] - edit[1] >= 10, `Edit and Delete stand ${del[0] - edit[1]} apart`);
    // However long the name of the book is, they stay beside its first line.
    const long = 'The Life and Strange Surprizing Adventures of Robinson Crusoe, of York, Mariner, Who Lived Eight and Twenty Years All Alone in an Un-inhabited Island · I Go to Sea';
    for (const called of [long, long.replace(/ /g, '_')]) {
      const [name, act, two] = await page.locator('.db-note').first().evaluate((row, called) => {
        const from = row.querySelector('.db-from'), was = from.textContent, words = document.createRange();
        from.textContent = called; words.selectNodeContents(from);
        const lines = [...words.getClientRects()], it = row.querySelector('.live-note-act').getBoundingClientRect();
        from.textContent = was;
        return [[lines[0].top, Math.max(...lines.map(r => r.right))], [it.top, it.left], lines.length > 1];
      }, called);
      must(two && act[1] > name[1] && Math.abs(act[0] - name[0]) < 12, `beside a long name: ${JSON.stringify([name, act, two])}`);
    }
    await page.click('.db-quote');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
  });

  await runner.check('what you write in a note here is kept when you leave it, wherever you go, unless you take it back', async () => {
    const row = page.locator('.db-note').first(), field = page.locator('.live-hn-input'),
      note = async () => (await call('GET', '/api/corpus.json')).body.annotations.find(a => a.note?.startsWith('Compare'))?.note,
      saved = async words => { for (let i = 0; i < 100; i++) { if ((await note()) === words) return; await new Promise(r => setTimeout(r, 50)); } throw new Error(`${JSON.stringify(await note())}, not ${words}`); },
      write = async words => { await at('/notes'); await row.hover(); await row.getByRole('button', { name: 'Edit' }).click(); await field.fill(words); };
    // Taken back: nothing changes.
    await write('Compare nothing.');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await row.hover(); await row.getByRole('button', { name: 'Edit' }).click(); await field.fill('Compare nothing.');
    await page.keyboard.press('Escape');
    must((await row.locator('.mk-you').textContent()) === 'Compare the tide tables.', 'what was taken back is shown');
    must((await note()) === 'Compare the tide tables.', 'what was taken back was saved');
    // You press beside it.
    await write('Compare both tables.');
    await page.mouse.click(1270, 790);
    await field.waitFor({ state: 'detached' });
    must((await row.locator('.mk-you').textContent()) === 'Compare both tables.', 'the list does not show it');
    await saved('Compare both tables.');
    // You press something that leads away: it gets the press, though the note grew shorter above it.
    await write('Compare all.');
    await row.locator('.db-from').click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await saved('Compare all.');
    // You go back by the browser, with the caret still in it.
    await write('Compare all of them.');
    await page.evaluate(() => { location.hash = '#library'; });
    await saved('Compare all of them.');
    // The archive does not answer: the words wait here, the bar says so, and they arrive.
    await write('Compare them again.');
    const refused = r => (r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No"}' }) : r.continue());
    await page.route('**/api/annotations/*', refused);
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForFunction(() => document.getElementById('unsent')?.hidden === false, null, { timeout: 15000 });
    must((await note()) === 'Compare all of them.', 'it was there already');
    await page.waitForTimeout(1800); // by now it was sent again, in vain
    must(await page.evaluate(() => Object.values(localStorage).some(v => v.includes('Compare them again.'))), 'the window did not keep it');
    await page.unroute('**/api/annotations/*', refused);
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await saved('Compare them again.');
    await page.waitForFunction(() => document.getElementById('unsent').hidden && !Object.keys(localStorage).some(k => k.startsWith('alexandria.unsaved-notes')));
    await at('/notes');
    must((await row.locator('.mk-you').textContent()) === 'Compare them again.', 'the list shows older words');
    // You are quicker than the part of the app that keeps them: all of it happens in one moment, and the last time the window goes in it too.
    for (const [words, how] of [['Compare them at once.', 'elsewhere'], ['Compare them today.', 'away']]) {
      await at('/notes');
      await row.waitFor();
      await page.evaluate(([words, how]) => {
        [...document.querySelectorAll('.db-note .live-note-act')].find(b => b.textContent === 'Edit').click();
        const field = document.querySelector('.live-hn-input');
        field.value = words;
        if (how === 'away') dispatchEvent(new Event('pagehide'));
        else field.blur();
        sessionStorage.kept = Object.entries(localStorage).some(([k, v]) => k.startsWith('alexandria.unsaved-notes') && v.includes(words));
        if (how === 'away') location.reload();
      }, [words, how]).catch(e => { if (how !== 'away') throw e; });
      await page.waitForFunction(() => sessionStorage.kept);
      must((await page.evaluate(() => sessionStorage.kept)) === 'true', `nothing keeps ${words}`);
      await saved(words);
      await page.waitForFunction(() => !Object.keys(localStorage).some(k => k.startsWith('alexandria.unsaved-notes')));
      await page.evaluate(() => sessionStorage.removeItem('kept'));
    }
    await at('/notes');
    must((await row.locator('.mk-you').textContent()) === 'Compare them today.', 'the list shows older words');
  });

  await runner.check('every place you marked stands under Marks, with a note or without one', async () => {
    const text = await page.evaluate(() => ALEXANDRIA.works[0].anchorTexts[0]),
      words = await page.evaluate(async id => (await ALEXANDRIA.loadText(id)).blocks.findLast(b => b.kind !== 'head' && b.text.length > 40), text),
      marked = words.text.slice(5, 38);
    const made = await call('POST', '/api/annotations', { textId: text, target: words.id, quote: marked, kind: 'highlight' });
    must(made.status < 300, JSON.stringify(made));
    await at('/notes');
    must((await page.locator('.db-day').count()) === 1, 'a mark without a note stands among the notes');
    await page.click('.nc-list >> text=Marks');
    await page.waitForFunction(() => location.hash === '#human-memory/marks' && document.querySelectorAll('.db-note').length === 2);
    must((await page.getAttribute('.nc-list >> text=Marks', 'aria-current')) === 'page' && !(await page.locator('.nc-day.on', { hasText: 'Daybook' }).count()), 'the column does not say where you are');
    must((await page.locator('.db-write').count()) === 0, 'a box to write in stands among the marks');
    const row = page.locator('.db-note', { hasText: marked });
    must((await row.locator('.mk-you').count()) === 0, 'it has a note nobody wrote');
    const order = await page.locator('.db-note').evaluateAll(rows => rows.map(r => [!!r.querySelector('.db-from'), !!r.querySelector('.mk-you')]));
    must(JSON.stringify(order) === '[[true,true],[false,false]]', 'they do not stand as you read them, under the name of their chapter: ' + JSON.stringify(order));
    const named = await page.evaluate(() => ALEXANDRIA.works[0].title);
    must((await page.textContent('.db-note .db-from')).startsWith(named), 'it does not say which book they are from');
    const over = await page.locator('.db-note > .db-from').first().evaluate(from => { const was = from.textContent; from.textContent = 'Lanterns'.repeat(50); const over = from.scrollWidth - from.clientWidth; from.textContent = was; return over; });
    must(over <= 0, `a name without a space runs ${over} px out of the day`);
    await page.locator('.db-from', { hasText: named }).waitFor(); // and you can see it
    await row.locator('.db-quote').click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
  });

  await runner.check('marks in several chapters stand in the order of the book, also before you have opened it', async () => {
    const { texts } = (await call('GET', '/api/works/' + (await page.evaluate(() => ALEXANDRIA.works[0].id)) + '/texts?include=blocks')).body,
      long = t => t.blocks.filter(b => b.kind !== 'head' && b.kind !== 'h' && (b.text || '').length > 24);
    const [one, two] = texts, last = long(two).at(-1);
    must(texts.length > 1 && long(one).length && last, 'the book of this check has too few words');
    // The later one first, and after its words a note that quotes nothing.
    for (const [t, b] of [[two, last], [one, long(one)[0]]]) {
      const made = await call('POST', '/api/annotations', { textId: t.id, block: b.id, quote: b.text.slice(2, 22), start: 2, end: 22, kind: 'highlight' });
      must(made.status < 300, JSON.stringify(made));
    }
    must((await call('POST', '/api/annotations', { textId: two.id, block: last.id, quote: '', start: 23, end: 23, kind: 'note', note: 'Read this chapter again.' })).status < 300, 'the note was not taken');
    await page.reload();
    await at('/marks');
    await page.waitForFunction(() => document.querySelectorAll('.db-note').length === 5);
    must(!(await page.evaluate(() => ALEXANDRIA.isWorkTextsLoaded(ALEXANDRIA.works[0].id))), 'the whole book is here, so this checks nothing');
    const rows = await page.locator('.db-note').evaluateAll(all => all.map(r => ({ from: r.querySelector(':scope > .db-from')?.textContent || '', link: !!r.querySelector('a'), said: r.textContent })));
    const named = rows.filter(r => r.from).map(r => r.from), places = [one, two].map(t => named.findIndex(n => n.includes(t.title)));
    must(named.length === 2 && places[0] === 0 && places[1] === 1, 'each chapter is not named once, in the order of the book: ' + JSON.stringify(rows));
    must(rows.at(-2).said.includes(last.text.slice(2, 22)) && rows.at(-1).said.includes('Read this chapter again.'), 'the last words of the book do not stand last: ' + JSON.stringify(rows));
    must(rows.every(r => r.link), 'a note does not lead to its book: ' + JSON.stringify(rows));
    // The note that quotes nothing belongs to the chapter it is in, and names its book in line with what can be done.
    const set = await page.locator('.db-day', { hasText: 'Read this chapter again.' }).evaluate(d => [getComputedStyle(d).marginTop, ...['.db-from', 'button'].map(x => { const r = d.querySelector('.db-do ' + x).getBoundingClientRect(); return r.top + r.height / 2; })]);
    must(set[0] === '0px' && Math.abs(set[1] - set[2]) < 2, 'it does not stand as the others do: ' + set);
  });

  await runner.check('an agent can put the days in another order', async () => {
    await at();
    await page.evaluate(() => {
      window.alexandria.direct([
        {
          agent: 'claude-code',
          verb: 'list.arrange',
          target: { surface: 'human-memory' },
          params: { list: 'entries', order: 'chronological' },
          reason: 'From the start.',
        },
      ]);
    });
    await page.waitForFunction(() => document.querySelectorAll('.db-day')[1]?.dataset.id === 'h-2025-01-02');
    must((await page.locator('.db-note').count()) === 0, 'notes in books are shown among the entries');
  });

  await runner.check('the edge has a line for each day with words, and none for a day still empty', async () => {
    await page.evaluate(() => (location.hash = '#library')); await page.waitForSelector('.fe', { state: 'detached' });
    await page.evaluate(() => (location.hash = '#human-memory')); await page.waitForSelector('.fe i');
    const got = await page.evaluate(() => ({ lines: document.querySelectorAll('.fe i').length, days: document.querySelectorAll('.db-day').length, empty: document.querySelector('.db-day.today .sheet, .db-day.today textarea')?.textContent.trim() === '' }));
    must(got.lines === got.days - (got.empty ? 1 : 0), JSON.stringify(got));
  });
  await runner.check('two files that ask for the same name are never taken for each other', async () => {
    put('2024-02-10-beta.md', '---\ndate: 2024-02-10\ntitle: Beta\n---\n\nBody of beta.\n');
    await heard(m => m.title === 'Beta');
    put('2024-02-10-alpha.md', '---\ndate: 2024-02-10\ntitle: Alpha\n---\n\nBody of alpha.\n');
    let entries;
    for (let i = 0; i < 80; i++) {
      entries = (await call('GET', '/api/corpus.json')).body.memories.filter(m => m.date === '2024-02-10');
      if (entries.length === 2) break;
      await new Promise(r => setTimeout(r, 100));
    }
    must(entries.length === 2, 'they are not both there');
    for (const m of entries) {
      const { body } = await call('GET', '/api/memory/' + m.id);
      must(body.body === `Body of ${m.title.toLowerCase()}.\n`, `${m.title} opens ${JSON.stringify(body)}`);
    }
  });

  await runner.check('the last words before the window closes go in, or beside what changed meanwhile', async () => {
    put('2024-03-01-last.md', '---\nid: h-2024-03-01\ndate: 2024-03-01\ntitle: Last\n---\n\nOne.\n');
    const last = (body, was) => call('PUT', '/api/memory/h-2024-03-01', { body, was, beside: '2024-03-01' });
    must((await last('One. Two.\n', ['Zero.\n', 'One.\n'])).status === 200, 'refused');
    must(read('2024-03-01-last.md').endsWith('One. Two.\n'), 'not saved');
    put('2024-03-01-last.md', '---\nid: h-2024-03-01\ndate: 2024-03-01\ntitle: Last\n---\n\nElsewhere.\n');
    must((await last('One. Two. Three.\n', ['One.\n', 'One. Two.\n'])).status === 200, 'refused');
    must(read('2024-03-01-last.md').endsWith('Elsewhere.\n'), 'the other version was written over');
    const all = fs.readdirSync(yours).filter(n => n.startsWith('2024-03-01'));
    must(all.length === 2 && all.some(n => read(n).includes('One. Two. Three.')), 'your words are gone');
  });

  await runner.check('the last words before the window closes are kept even if the file is gone', async () => {
    put('2024-03-02-gone.md', '---\nid: h-2024-03-02\ndate: 2024-03-02\ntitle: Gone\n---\n\nOne.\n');
    for (let i = 0; i < 80 && (await call('GET', '/api/memory/h-2024-03-02')).status !== 200; i++) await new Promise(r => setTimeout(r, 100));
    fs.unlinkSync(path.join(yours, '2024-03-02-gone.md'));
    must((await call('PUT', '/api/memory/h-2024-03-02', { body: 'One. Two.\n', was: 'One.\n', beside: '2024-03-02' })).status === 200, 'refused');
    const again = fs.readdirSync(yours).filter(n => n.startsWith('2024-03-02'));
    must(again.length === 1 && read(again[0]).includes('One. Two.'), 'your words went with the file');
  });

  await runner.check('a day whose words begin with its date says it once; the heading is there when you write, and stays in the file', async () => {
    const file = '---\nid: h-2024-05-04\ndate: 2024-05-04\ntitle: 2024-05-04\n---\n\n# 2024-05-04\n\nThe gate was open.\n';
    put('2024-05-04.md', file);
    await heard(m => m.id === 'h-2024-05-04');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory`);
    await page.reload();
    const words = page.locator('.db-text', { hasText: 'The gate was open.' }), heading = words.locator('h1, h2, h3');
    await words.first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    must((await heading.count()) === 1 && !(await heading.isVisible()), 'it says its date twice');
    must(await words.locator('p').first().evaluate(p => Math.abs(p.getBoundingClientRect().top - p.closest('.db-text').getBoundingClientRect().top) < 1), 'its first words stand lower than those of other days');
    // The archive is read again because of the new file. A press right before the days are drawn again finds them gone.
    const open = page.locator('.db-text', { has: page.locator('textarea') });
    await words.locator('p', { hasText: 'The gate was open.' }).click();
    await page.waitForFunction(() => document.querySelector('.db-text textarea'), null, { timeout: 5000 }).catch(() => words.locator('p', { hasText: 'The gate was open.' }).click());
    await open.waitFor();
    must((await open.locator('textarea').inputValue()).includes('The gate was open.') && /2024-05-04/.test(await open.innerText()), 'another paragraph is open, or the heading is not there when you write: ' + (await open.innerHTML()));
    await page.keyboard.press('Escape');
    must(read('2024-05-04.md') === file, 'the file was changed');
    // Found, it says it once as well, and what it is called besides its date where it is called something.
    const names = await page.evaluate(async () => {
      const { calledOf } = await import('/ui/js/mind/daybook.js'), date = '2024-05-04';
      return ['2024-05-04', '4 May 2024', 'Saturday 4 May 2024', 'The gate', ''].map(title => calledOf({ title, date })).concat(calledOf(undefined), calledOf({ title: 'No day' }));
    });
    must(JSON.stringify(names) === JSON.stringify(['', '', '', 'The gate', '', '', 'No day']), JSON.stringify(names));
    await page.locator('.tool', { hasText: 'Search' }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('gate was open');
    const found = page.locator('[role=option]', { hasText: 'gate was open' });
    await found.waitFor();
    must((await found.innerText()).replace(/\s+/g, ' ').trim().endsWith('4 May 2024') && !(await found.innerText()).includes('2024-05'), 'found, it says: ' + (await found.innerText()));
    // Its file calls it 2024-05-04: it is found by that too.
    await page.getByRole('combobox', { name: 'Search' }).fill('2024-05-04');
    await page.locator('[role=option]', { hasText: '4 May 2024' }).first().waitFor();
    await page.keyboard.press('Escape');
    // Moved in from Obsidian it is called what its heading says. Between two paragraphs, and at the foot of the window, it is what you pressed that opens.
    const many = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the third.`);
    put('2024-05-03.md', `---\nid: h-2024-05-03\ndate: 2024-05-03\ntitle: Friday 3 May 2024\n---\n\n# Friday 3 May 2024\n\n${many.join('\n\n')}\n`);
    await heard(m => m.id === 'h-2024-05-03');
    for (const [what, where] of [['between two', 'gap'], ['at the foot', 'foot']]) {
      await page.reload();
      const day = page.locator('.db-text', { hasText: 'Line 2 of the third.' }), line = n => day.locator('p', { hasText: `Line ${n} of the third.` });
      await line(2).waitFor();
      await page.evaluate(() => document.fonts.ready);
      must(!(await day.innerText()).includes('May'), 'it says its date twice: ' + (await day.innerText()).slice(0, 80));
      const box = page.locator('.db-text textarea'), opened = () => box.waitFor({ timeout: 5000 }).then(() => true, () => false);
      const press = async () => {
        if (where === 'gap') {
          await line(2).scrollIntoViewIfNeeded();
          const a = await line(2).boundingBox(), b = await line(3).boundingBox();
          await page.mouse.click(a.x + 40, (a.y + a.height + b.y) / 2);
        } else {
          // Until it stays there: a page that was opened again is still going back to where it was.
          let a = null;
          await waitForCondition(async () => {
            await line(2).evaluate(el => (el.closest('.db').scrollTop += el.getBoundingClientRect().top - innerHeight + 14));
            a = await line(2).boundingBox();
            await page.waitForTimeout(250);
            return (await line(2).boundingBox()).y === a.y;
          }, 'the line does not stay at the foot', 20000);
          await page.mouse.click(a.x + 40, a.y + 6);
        }
      };
      await press();
      if (!(await opened())) await press(); // the days were drawn again under the first one
      await box.waitFor();
      must(/^Line [23] of the third\.$/.test(await box.inputValue()), what + ': ' + JSON.stringify(await box.inputValue()));
      await page.keyboard.press('Escape');
    }
    // The days move while the file of the one you pressed is on its way: it is still what you pressed that opens.
    await page.route('**/api/memory/h-2024-05-03', async route => { await new Promise(done => setTimeout(done, 600)); await route.continue(); });
    await page.reload();
    const third = page.locator('.db-text p', { hasText: 'Line 9 of the third.' });
    await third.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await third.scrollIntoViewIfNeeded();
    await third.click();
    await page.evaluate(() => { const db = document.querySelector('.db'); db.scrollTop += db.scrollTop > 200 ? -120 : 120; });
    await page.locator('.db-text textarea').waitFor();
    must((await page.locator('.db-text textarea').inputValue()) === 'Line 9 of the third.', 'moved meanwhile: ' + (await page.locator('.db-text textarea').inputValue()));
    await page.keyboard.press('Escape');
    await page.unroute('**/api/memory/h-2024-05-03');
    const told = await page.evaluate(async () => {
      const { onlyDate } = await import('/ui/js/mind/daybook.js');
      return ['2024-05-04', 'Saturday 4 May 2024', 'May 4th, 2024', '04.05.2024', 'Sat, 4 May 2024', '5 May 2024', '4 May', '4 May 2024: the gate', 'The gate'].map(w => onlyDate(w, '2024-05-04')).concat(onlyDate('Sept 4, 2024', '2024-09-04'), onlyDate('Se 4, 2024', '2024-09-04'));
    });
    must(told.join() === 'true,true,true,true,true,false,false,false,false,true,false', told.join());
    // On every day of a year, also on 12 December, and a day whose file has no whole date is called what it says.
    const twice = await page.evaluate(async () => {
      const { calledOf, iso, longDate, onlyDate } = await import('/ui/js/mind/daybook.js'), out = [];
      for (let d = new Date(2024, 0, 1, 12); d.getFullYear() === 2024; d.setDate(d.getDate() + 1)) {
        const date = iso(d), [day, month, year] = longDate(date).split(' ');
        for (const words of [date, longDate(date), `Sunday ${longDate(date)}`, `${month} ${day}, ${year}`, `${month.slice(0, 3)} ${day} ${year}`]) if (!onlyDate(words, date)) out.push(words);
      }
      return [out, calledOf({ title: 'Winter 2024', date: '2024' })];
    });
    must(JSON.stringify(twice) === '[[],"Winter 2024"]', JSON.stringify(twice).slice(0, 300));
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
