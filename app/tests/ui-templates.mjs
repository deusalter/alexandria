#!/usr/bin/env node
// UI test: templates. Made from an ordinary page, used from the names under an empty one, with the files as the judge.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const notes = path.join(srv.archiveDir, 'memory', 'notes'), days = path.join(srv.archiveDir, 'memory', 'yours'), tpl = path.join(srv.archiveDir, 'templates');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, 'Field walk.md'), '---\nid: n-1\ntags: [field]\n---\n\n## Seen\n\n\n## Heard\n ^abc\n');
  const list = dir => { try { return fs.readdirSync(dir).filter(x => !x.startsWith('.')).sort(); } catch { return []; } };
  const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
  const until = (fn, what) => waitForCondition(async () => fn(), what).catch(e => { throw new Error(e.message + ' | notes ' + list(notes).map(f => f + '=' + JSON.stringify(read(notes, f))).join() + ' | days ' + list(days).map(f => JSON.stringify(read(days, f))).join() + ' | tpl/day ' + list(path.join(tpl, 'day')).map(f => f + '=' + JSON.stringify(read(tpl, 'day', f))).join()); });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  // A save that has just made a note changes the address when its answer comes, and Playwright can take that for the
  // arrival: the reload then comes back to the note. So the address is the one asked for before the page is reloaded.
  const at = async place => {
    const to = `${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${place}`;
    await page.goto(to);
    await page.waitForURL(to);
    await page.reload();
  };
  const name = n => page.getByRole('navigation', { name: 'Templates' }).getByRole('button', { name: n });
  const item = n => page.locator('.menu-list button', { hasText: n }).first();
  const focused = () => page.evaluate(() => document.activeElement.textContent || document.activeElement.value);

  await runner.check('an ordinary note becomes a template by two presses of Enter, without what names that note', async () => {
    await at('/n/Field%20walk.md');
    await page.locator('.ns-head .nc-more').press('Enter');
    await item('Use as a template').press('Enter');
    must((await focused()) === 'Notes', 'the focus is not on Notes: ' + await focused());
    await page.keyboard.press('Enter');
    await until(() => read(tpl, 'note', 'Field walk.md') === '---\ntags: [field]\n---\n\n## Seen\n\n\n## Heard\n', 'the template is not the page without its id');
    await page.locator('#toast', { hasText: 'Field walk is a template' }).waitFor();
    must(read(notes, 'Field walk.md').includes('id: n-1'), 'the note itself was changed');
  });

  await runner.check('its name lies under a new note; choosing it fills the page and makes no file until you write', async () => {
    await at('/new');
    await name('Field walk').waitFor();
    await page.locator('.ns-title').press('Enter'); // into the page
    await page.keyboard.press('ArrowDown');
    must((await focused()) === 'Field walk', 'Down did not reach the names: ' + await focused());
    await page.keyboard.press('ArrowUp');
    await page.locator('.ns-body .md-edit').waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('.ns-body h3', { hasText: 'Heard' }).or(page.locator('.ns-body .md-edit')).first().waitFor();
    await name('Field walk').waitFor({ state: 'hidden' }); // the page is filled
    must(list(notes).join() === 'Field walk.md', 'a file was made before you wrote: ' + list(notes));
    // Ctrl+Z takes it back, and the names return
    await page.keyboard.press('Control+z');
    await name('Field walk').waitFor();
    await name('Field walk').click();
    await page.locator('.ns-body textarea.md-edit').waitFor();
    await page.keyboard.type(' the tide');
    await until(() => list(notes).length === 2, 'writing on it made no file');
    const made = list(notes).find(f => f !== 'Field walk.md');
    await until(() => read(notes, made).includes('the tide') && read(notes, made).includes('## Heard'), 'the words are not in the file');
    // The page takes the note's address when the save has answered. The next check goes to /new, where it still is until then.
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/'));
  });

  await runner.check('an empty page works without the names: Tab reaches the writing first, and they go with the first letter', async () => {
    const stops = async () => {
      const seen = [];
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        seen.push(await page.evaluate(() => (document.activeElement.closest('.tp-names') ? 'name' : document.activeElement.matches('.sheet-end, .md-edit, .db-write') ? 'writing' : 'other')));
        if (seen.at(-1) === 'name') break;
      }
      return seen.join();
    };
    await at('/new');
    await name('Field walk').waitFor();
    await page.locator('.ns-title').focus();
    const order = await stops();
    must(/writing.*name/.test(order), 'Tab does not reach the writing before the names: ' + order);
    await page.locator('.ns-title').press('Enter');
    await page.keyboard.type('a');
    await name('Field walk').waitFor({ state: 'hidden' });
    await page.keyboard.press('Backspace');
    await name('Field walk').waitFor();
  });

  await runner.check('today takes a day template, and is kept only once you write on it', async () => {
    fs.mkdirSync(path.join(tpl, 'day'), { recursive: true });
    fs.writeFileSync(path.join(tpl, 'day', 'Morning.md'), 'Weather: {{cursor}}\nRead:\n');
    await at('');
    await name('Morning').click();
    const box = page.locator('.db-write');
    await page.waitForFunction(() => document.querySelector('.db-write').value === 'Weather: \nRead:\n');
    must(!list(days).length, 'a day was written before you wrote: ' + list(days));
    await page.keyboard.press('Control+z');
    must((await box.inputValue()) === '', 'Ctrl+Z did not take it back');
    await name('Morning').click();
    await page.waitForFunction(() => document.querySelector('.db-write').value === 'Weather: \nRead:\n');
    await page.keyboard.type('fog');
    await until(() => list(days).length === 1 && read(days, list(days)[0]).includes('Weather: fog\nRead:'), 'the day was not kept');
  });

  await runner.check('a day becomes a template that opens with its name ready to type', async () => {
    await at('');
    await page.locator('.db-day.today .db-then').press('Enter');
    await item('Use as a template').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/templates/day/'));
    await page.locator('textarea.ns-title').waitFor();
    await page.waitForFunction(() => document.activeElement.matches('textarea.ns-title') && document.activeElement.selectionEnd > 0);
    await page.keyboard.type('Log');
    await page.keyboard.press('Enter');
    await until(() => list(path.join(tpl, 'day')).join() === 'Log.md,Morning.md', 'not renamed: ' + list(path.join(tpl, 'day')));
    must(read(tpl, 'day', 'Log.md').includes('Weather: fog'), 'the words did not come');
    await page.goBack();
    await page.waitForSelector('.db-day.today');
  });

  await runner.check('one template starts every note; the Templates page marks it', async () => {
    await at('/templates');
    await page.locator('.tp-kind').nth(1).waitFor();
    must((await page.locator('.tp-kind').allTextContents()).join() === 'Notes,Days', 'kinds: ' + await page.locator('.tp-kind').allTextContents());
    await page.locator('a.fp-row', { hasText: 'Field walk' }).click();
    await page.locator('.ns-head .nc-more').press('Enter');
    await item('Start every note with this').press('Enter');
    await until(() => read(tpl, 'note', 'Field walk.md').includes('default: true'), 'not chosen');
    await at('/templates');
    await page.getByRole('img', { name: 'Every note' }).waitFor();
    const before = list(notes).length;
    await at('/new');
    await page.locator('.ns-body', { hasText: 'Seen' }).or(page.locator('.ns-body .md-edit')).first().waitFor();
    await page.waitForFunction(() => /Heard/.test(document.querySelector('.ns-body')?.innerText || document.querySelector('.md-edit')?.value || ''));
    await at('');
    must(list(notes).length === before, 'a note was kept that nobody wrote');
    // it leaves you at the name, and going into the page goes to the place it left for you
    fs.writeFileSync(path.join(tpl, 'note', 'Field walk.md'), '---\ndefault: true\n---\n\n## Seen\n\n{{cursor}}\n');
    await at('/new');
    await page.waitForFunction(() => /Seen/.test(document.querySelector('.ns-body')?.innerText || ''));
    await page.locator('textarea.ns-title').focus();
    await page.keyboard.type('Gulls');
    await page.keyboard.press('Enter');
    await page.locator('.ns-body textarea.md-edit').waitFor();
    await page.keyboard.type('gulls');
    await until(() => list(notes).includes('Gulls.md') && read(notes, 'Gulls.md').includes('## Seen\n\ngulls'), 'the words went elsewhere: ' + (list(notes).includes('Gulls.md') && JSON.stringify(read(notes, 'Gulls.md'))));
  });

  await runner.check('a template goes to the trash and comes back to its own kind', async () => {
    await at('/templates/day/Log.md');
    await page.locator('.ns-head .nc-more').press('Enter');
    await item('Move to the trash').press('Enter');
    await until(() => list(path.join(tpl, 'day')).join() === 'Morning.md', 'still there');
    await page.waitForFunction(() => location.hash === '#human-memory/templates'); // the page leaves once the server has answered
    await at('/trash');
    await page.locator('.tr-row', { hasText: 'Log' }).getByRole('button', { name: 'Put back' }).click();
    await until(() => list(path.join(tpl, 'day')).join() === 'Log.md,Morning.md', 'not put back');
  });

  await runner.check('an empty chapter has your chapter templates in its card, and Ctrl+Z takes the one chosen back', async () => {
    const ms = path.join(srv.archiveDir, 'manuscripts', 'ms-road'), chapter = n => read(ms, list(ms).find(f => f.startsWith(n)));
    fs.mkdirSync(ms, { recursive: true });
    fs.writeFileSync(path.join(ms, '01-gate.md'), 'Nobody spoke.');
    fs.writeFileSync(path.join(ms, '02-toll.md'), '');
    fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id: 'ms-road', title: 'Road', kind: 'novel', parts: [], chapters: [{ id: 'ms-road/01', n: 1, title: 'Gate', file: '01-gate.md' }, { id: 'ms-road/02', n: 2, title: 'Toll', file: '02-toll.md' }] }));
    fs.mkdirSync(path.join(tpl, 'chapter'), { recursive: true });
    fs.writeFileSync(path.join(tpl, 'chapter', 'Scene.md'), 'Where: {{chapter}}\n{{cursor}}\n');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#studio/ms-road/01`).then(() => page.reload());
    await page.waitForSelector('.writing-page .cm-content');
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.desk-panel .pp-row.here');
    must(!(await name('Scene').isVisible()), 'the names lie in a chapter with words');
    await page.locator('.desk-panel .pp-row.chapter', { hasText: 'Toll' }).click();
    await name('Scene').click();
    await until(() => chapter('02').replaceAll('\r', '').startsWith('Where: Toll'), 'the chapter was not filled: ' + list(ms));
    must(!(await name('Scene').isVisible()), 'the names stayed over a filled chapter');
    must(chapter('01') === 'Nobody spoke.', 'another chapter was changed');
    await page.keyboard.press('Control+z'); // the list has the keys
    await name('Scene').waitFor();
    await until(() => chapter('02') === '', 'Ctrl+Z did not take it back');
    // the one that starts every chapter is written into a new one
    fs.writeFileSync(path.join(tpl, 'chapter', 'Scene.md'), '---\ndefault: true\n---\n\nWhere: {{chapter}}\n{{cursor}}\n');
    await page.reload();
    await page.waitForSelector('.writing-page .cm-content');
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.desk-panel .pp-row.here');
    await page.waitForFunction(() => document.querySelector('.pp-card .tp-names button'));
    await page.keyboard.press('Insert');
    await until(() => list(ms).some(f => f.startsWith('03') && chapter('03').startsWith('Where:')), 'a new chapter did not start with it: ' + list(ms));
    const who = await page.evaluate(() => document.activeElement.className);
    must(who.includes('pp-name'), 'the chapter’s name is not ready to type: ' + who);
    await page.keyboard.type('Bay');
    await page.keyboard.press('Enter'); // into the page, at the place the template left for you
    await page.waitForFunction(() => document.activeElement.closest('.cm-content'));
    await page.keyboard.type('XX');
    await until(() => chapter('03').replaceAll('\r', '').startsWith('Where: \nXX'), 'the words went elsewhere: ' + JSON.stringify(chapter('03')));
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Control+Enter'); // a chapter begun where you write has it too
    await until(() => list(ms).some(f => f.startsWith('04') && chapter('04').startsWith('Where:')), 'Ctrl+Enter made an empty chapter: ' + list(ms));
  });

  await runner.check('an empty note on a book shows the book templates only once you are in it', async () => {
    const { work } = await importEpubApi(srv.baseUrl, createSampleEpub());
    fs.mkdirSync(path.join(tpl, 'book'), { recursive: true });
    fs.writeFileSync(path.join(tpl, 'book', 'Verdict.md'), '{{book}}, by {{author}}:\r\n{{cursor}}');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library/${work.id}/details`).then(() => page.reload());
    const box = page.locator('#det-note');
    await box.waitFor();
    await page.waitForSelector('.det-row .tp-names button', { state: 'attached' });
    must(!(await name('Verdict').isVisible()), 'the names show before you are in the note');
    const places = () => page.evaluate(() => ['#det-title', '#det-note', '#det-language'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top)).join());
    const at = await places();
    await box.focus();
    await name('Verdict').waitFor();
    must((await places()) === at, 'going into the note moved what you see: ' + at + ' then ' + await places());
    await page.keyboard.press('ArrowDown');
    must((await focused()) === 'Verdict', 'Down did not reach the names: ' + await focused());
    await page.keyboard.press('Enter');
    await page.waitForFunction(t => document.querySelector('#det-note').value === `${t[0]}, by ${t[1]}:\n`, [work.title, work.author]);
    await page.keyboard.press('Control+z');
    must((await box.inputValue()) === '', 'Ctrl+Z did not take it back');
    await name('Verdict').click();
    await page.waitForFunction(() => /, by .*:\n$/.test(document.querySelector('#det-note').value));
    await page.keyboard.type('slow');
    const note = () => JSON.parse(read(srv.archiveDir, 'books', work.id, 'meta.json')).note || '';
    await page.locator('#det-title').focus(); // leaving the note keeps it
    await until(() => note().endsWith(':\nslow'), 'the note was not kept: ' + JSON.stringify(note()));
  });

  await runner.check('words on a template that cannot be saved keep the window waiting, and today has its menu once it has a file', async () => {
    fs.writeFileSync(path.join(tpl, 'note', 'Held.md'), 'Start\n');
    await at('/templates/note/Held.md');
    await page.locator('textarea.ns-title').waitFor();
    let refuse = true;
    await page.route('**/api/templates/file', r => (refuse && r.request().method() === 'PUT' ? r.fulfill({ status: 507, json: { error: 'full' } }) : r.continue()));
    await page.locator('.ns-body .md-block').first().click();
    await page.keyboard.type(' kept');
    await page.locator('#toast', { hasText: 'Not saved yet' }).waitFor();
    await page.locator('.nc-foot a', { hasText: 'Trash' }).click(); // you go elsewhere
    await page.waitForSelector('.nc-foot a[href$="trash"][aria-current=page]');
    await page.evaluate(() => dispatchEvent(new Event('alexandria:keep')));
    await page.waitForFunction(() => document.documentElement.dataset.keeping === 'failed');
    refuse = false;
    await until(() => read(tpl, 'note', 'Held.md').includes('kept'), 'the words never reached the file');
    await page.unroute('**/api/templates/file');
    for (const f of list(days)) fs.rmSync(path.join(days, f));
    fs.rmSync(path.join(tpl, 'day'), { recursive: true, force: true });
    await at('');
    await page.locator('.db-write').pressSequentially('A first line');
    await page.locator('.db-day.today button.db-then').waitFor({ state: 'attached' });
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
