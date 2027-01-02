#!/usr/bin/env node
// UI test: templates. Made from an ordinary page, used from the names under an empty one, with the files as the judge.
import { notesAt } from './helpers/daybook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { closeArchiveIndex } from '../server/archive.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { clearSettingsPendingCache, localSettingsStatePath } from '../server/sync/archive-meta.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, pressShortcut, startRealServer, waitForCondition } from './ui-harness.mjs';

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
    const to = `${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${notesAt(place)}`;
    await page.goto(to);
    await page.waitForURL(to);
    await page.reload();
  };
  const name = n => page.getByRole('navigation', { name: 'Templates' }).getByRole('button', { name: n });
  const item = n => page.locator('.menu-list button', { hasText: n }).first();
  const focused = () => page.evaluate(() => document.activeElement.textContent || document.activeElement.value);

  await runner.check('before there is anything: the first day has a page of its own, and an empty sheet becomes a template', async () => {
    await at('/daybook');
    await page.locator('.db.is-first .today .db-write').waitFor();
    await at('/trash');
    await page.getByRole('heading', { name: 'The trash is empty' }).waitFor();
    await at('/templates');
    const sheets = page.getByRole('group', { name: 'New template' }).getByRole('button');
    await sheets.first().waitFor();
    must((await sheets.allInnerTexts()).map(x => x.split('\n').pop()).join() === 'Notes,Days,Books,Chapters', 'sheets: ' + await sheets.allInnerTexts());
    await sheets.nth(3).press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/templates/chapter/') && document.activeElement.matches('.ns-title'));
    must(list(path.join(tpl, 'chapter')).length === 1, 'not one template: ' + list(path.join(tpl, 'chapter')));
    await at('/templates');
    await page.locator('.tp-row').waitFor();
    must(await sheets.count() === 4, 'no sheets under the list');
    fs.rmSync(path.join(tpl, 'chapter'), { recursive: true });
    const said = await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); await api('POST', '/api/notes/file', { folder: 'Port', title: 'Oil sellers', content: '' }); return api('POST', '/api/notes/move', { from: 'Field walk.md', to: 'Port/Oil sellers.md' }).catch(e => e.message); });
    must(said === 'There is already a note called Oil sellers in Port.', said);
    fs.rmSync(path.join(notes, 'Port'), { recursive: true });
  });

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
    // Left without a name it takes its first line for one. A page loaded anew before that is done would leave it Untitled, for the checks below too.
    await page.evaluate(() => { location.hash = '#human-memory/templates'; });
    await until(() => list(notes).includes('the tide.md') && !list(notes).includes(made), 'it has no name from its first line: ' + list(notes));
  });

  await runner.check('the links of a template lead on from the folder of the new note, before you write', async () => {
    const sub = path.join(notes, 'Sub'), links = path.join(tpl, 'note', 'With links.md');
    fs.mkdirSync(sub);
    fs.mkdirSync(path.dirname(links), { recursive: true });
    fs.writeFileSync(path.join(notes, 'Near.md'), 'At the top.\n');
    fs.writeFileSync(path.join(sub, 'Near.md'), 'In the folder.\n');
    fs.writeFileSync(links, '[near](./Near.md) [below](#Heard)\n' + '\nA line.\n'.repeat(60) + '\n## Heard\n');
    await at('/f/Sub');
    await page.locator('.fp').waitFor();
    await pressShortcut(page, 'n');
    await name('With links').click();
    await page.keyboard.press('Escape');
    await page.locator('.ns-body a.wl', { hasText: 'below' }).click();
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('.ns-body h3')].find(x => x.textContent === 'Heard')?.getBoundingClientRect(); return r && r.top >= 0 && r.bottom <= innerHeight; });
    await page.locator('.ns-body a.wl', { hasText: 'near' }).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Sub/Near.md');
    must(list(sub).join() === 'Near.md', 'a note was made: ' + list(sub));
    fs.rmSync(sub, { recursive: true });
    fs.rmSync(path.join(notes, 'Near.md'));
    fs.rmSync(links);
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
    await at('/daybook');
    await name('Morning').click();
    // It is a page at once, as every other day is, and the caret stands where the template says.
    const filled = () => page.waitForFunction(() => { const e = document.activeElement; return e?.matches('.today .sheet .md-edit') && e.value === 'Weather: \nRead:' && e.selectionStart === 9; });
    await filled();
    must(!list(days).length, 'a day was written before you wrote: ' + list(days));
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.activeElement?.matches('.db-write') && !document.activeElement.value);
    must(!list(days).length, 'a day was written though you took it back: ' + list(days));
    await name('Morning').click();
    await filled();
    await page.keyboard.type('fog');
    await until(() => list(days).length === 1 && read(days, list(days)[0]).includes('Weather: fog\nRead:'), 'the day was not kept');
  });

  await runner.check('a day becomes a template that opens with its name ready to type', async () => {
    await at('/daybook');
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
    await at('/daybook');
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

  await runner.check('the name you give a note stands where its template asks for it, until you have written on the page', async () => {
    const sees = (fn, what) => page.waitForFunction(fn).catch(async () => { throw new Error(what + ': ' + JSON.stringify(await page.evaluate(() => [location.hash, document.querySelector('textarea.ns-title')?.value, document.querySelector('.ns-body')?.innerText, document.activeElement.className]))); });
    const says = () => page.evaluate(() => document.querySelector('.ns-body')?.innerText || ''), first = page.locator('.ns-body .md-block').first();
    const note = n => (list(notes).includes(n + '.md') ? read(notes, n + '.md').replaceAll('\r', '') : null), title = page.locator('textarea.ns-title');
    const begin = async () => {
      await at('/new');
      await sees(() => /Seen on/.test(document.querySelector('.ns-body')?.innerText || ''), 'the template is not on a new note');
      await title.focus();
    };
    fs.writeFileSync(path.join(tpl, 'note', 'Field walk.md'), '---\ndefault: true\n---\n\n# {{title}}\r\n\r\nSeen on the walk\r\n\r\n{{cursor}}\r\n');
    await begin();
    await page.keyboard.type('Terns $& all');
    must(/Terns \$& all/.test(await first.textContent()), 'the name is not on the page as you write it: ' + JSON.stringify(await says()));
    must((await focused()) === 'Terns $& all', 'the keyboard left the name');
    await page.keyboard.press('Enter');
    await page.locator('.ns-body textarea.md-edit').waitFor();
    await page.keyboard.type('six of them');
    await until(() => list(notes).some(f => f.startsWith('Terns') && read(notes, f).includes('six of them')), 'the words are not in the file');
    const file = list(notes).find(f => f.startsWith('Terns')).slice(0, -3);
    must(note(file).startsWith('# Terns $& all\n\nSeen on the walk\n\nsix of them'), 'the file does not have the name: ' + JSON.stringify(note(file)));
    // A first heading that is letter by letter the old name follows the new name, and one Step back takes both back.
    await sees(() => location.hash.startsWith('#human-memory/n/'), 'the address is not the note’s');
    await title.fill('Waders');
    await title.press('Enter');
    await until(() => note('Waders')?.includes('six of them'), 'not renamed');
    must(note('Waders').startsWith('# Waders\n\nSeen on the walk\n\nsix of them'), 'matching heading did not follow rename: ' + JSON.stringify(note('Waders')));
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await until(() => note(file)?.startsWith('# Terns $& all\n') && note('Waders') === null, 'Step back did not restore name and heading: ' + JSON.stringify(list(notes)));
    // Once you have changed the heading yourself, renaming leaves the page untouched.
    await page.locator('.ns-body .md-block', { hasText: 'Seen on the walk' }).click();
    const headEdit = page.locator('.ns-body textarea.md-edit');
    await headEdit.waitFor();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowUp');
    await sees(() => document.querySelector('.ns-body textarea.md-edit')?.value === '# Terns $& all', 'ArrowUp did not enter the leading heading');
    await headEdit.fill('# Terns on the marsh');
    await page.keyboard.press('Escape');
    await until(() => note(file)?.startsWith('# Terns on the marsh\n'), 'edited heading was not saved: ' + JSON.stringify(note(file)));
    await title.fill('Waders');
    await title.press('Enter');
    await until(() => note('Waders')?.includes('six of them'), 'not renamed after editing heading');
    must(note('Waders').startsWith('# Terns on the marsh\n'), 'a heading you changed yourself was altered: ' + JSON.stringify(note('Waders')));
    // A name that is taken goes from the page as it goes from its field.
    await begin();
    await page.keyboard.type('Waders');
    must(/Waders/.test(await first.textContent()), 'the name is not on the page');
    let go;
    const held = new Promise(r => (go = r)); // the note is made, and the page does not know yet
    await page.route('**/api/notes/file', async r => {
      const res = await r.fetch();
      if (res.ok()) await held;
      await r.fulfill({ response: res });
    }, { times: 2 });
    await page.keyboard.press('Enter');
    await page.locator('#toast', { hasText: 'already a note called Waders' }).waitFor();
    await sees(() => !/Waders/.test(document.querySelector('.ns-body').innerText + (document.querySelector('.ns-body textarea')?.value || '')), 'a name that is taken stays on the page');
    await until(() => note('Untitled') != null && !note('Untitled').includes('Waders'), 'the file has a name that is another note’s: ' + JSON.stringify(note('Untitled')));
    must((await title.inputValue()) === '', 'the name that is taken is still there');
    // You had gone on into the page, and are there still. Asked for again, it leaves the note as nameless as it was.
    await title.fill('Waders');
    await title.press('Enter');
    go();
    await sees(() => document.querySelector('textarea.ns-title').value === '', 'a name that is taken stays');
    await page.keyboard.type('and the tide');
    await until(() => note('Untitled').includes('and the tide'), 'words written after a name that was taken are lost: ' + JSON.stringify(note('Untitled')));
    must(note('Untitled').replace(/\s+/g, ' ').startsWith('# Seen on the walk and the tide'), 'the page was changed: ' + JSON.stringify(note('Untitled')));
    // One step back takes the template and the name in it.
    await begin();
    await page.keyboard.type('Knots');
    await page.keyboard.press('Enter');
    await page.locator('.ns-body textarea.md-edit').waitFor();
    await page.keyboard.press('Control+z');
    await name('Field walk').waitFor();
    must(!/Knots|Seen/.test(await says()), 'one Ctrl+Z did not take it back: ' + JSON.stringify(await says()));
    await sees(() => location.hash.startsWith('#human-memory/n/'), 'the note was not made'); // or the next page is this note, once it is made
    // Where the name is all a template asks for, the templates lie under an empty page and go with the name's first letter.
    fs.writeFileSync(path.join(tpl, 'note', 'Field walk.md'), '---\ndefault: true\n---\n\n{{title}}\n\n{{cursor}}\n');
    await at('/new');
    await title.fill('S');
    await sees(() => /S/.test(document.querySelector('.ns-body .md-block')?.textContent || ''), 'the name is not on the page');
    await title.fill('');
    await name('Field walk').waitFor();
    await title.fill('Solo');
    await name('Field walk').waitFor({ state: 'hidden' });
    fs.writeFileSync(path.join(tpl, 'note', 'Field walk.md'), '---\ndefault: true\n---\n\n## Seen\n\n{{cursor}}\n');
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
    // Another has its name by now: it stands beside that one.
    fs.mkdirSync(path.join(srv.archiveDir, 'trash', 'templates'), { recursive: true }); fs.writeFileSync(path.join(srv.archiveDir, 'trash', 'templates', '1700000000000-0a1b2c3d-day__Log.md'), 'An older log.\n');
    await page.reload(); await page.locator('.tr-row', { hasText: 'Log' }).getByRole('button', { name: 'Put back' }).click();
    await page.waitForSelector('#toast >> text=“Log” is back as “Log 2”.'); must(read(path.join(tpl, 'day'), 'Log 2.md') === 'An older log.\n', 'not beside it: ' + list(path.join(tpl, 'day'))); fs.unlinkSync(path.join(tpl, 'day', 'Log 2.md'));
  });

  await runner.check('an empty chapter has your chapter templates in its card, and Ctrl+Z takes the one chosen back', async () => {
    const inCard = page.locator('.pp-card').getByRole('button', { name: 'Scene' }); // the page has them too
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
    await page.keyboard.press('F2');
    must(!(await inCard.isVisible()), 'the names lie in a chapter with words');
    await page.locator('.desk-panel .pp-row.chapter', { hasText: 'Toll' }).click();
    await page.locator('.desk-panel .pp-row[aria-selected=true] .pp-more').click();
    await inCard.click();
    await until(() => chapter('02').replaceAll('\r', '').startsWith('Where: Toll'), 'the chapter was not filled: ' + list(ms));
    must(!(await inCard.isVisible()), 'the names stayed over a filled chapter');
    must(chapter('01') === 'Nobody spoke.', 'another chapter was changed');
    await page.keyboard.press('Control+z'); // the list has the keys
    await inCard.waitFor();
    await until(() => chapter('02') === '', 'Ctrl+Z did not take it back');
    // the one that starts every chapter is written into a new one
    fs.writeFileSync(path.join(tpl, 'chapter', 'Scene.md'), '---\ndefault: true\n---\n\nWhere: {{chapter}}\n{{cursor}}\n');
    await page.reload();
    await page.waitForSelector('.writing-page .cm-content');
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.desk-panel .pp-row.here');
    await page.keyboard.press('F2');
    await page.waitForFunction(() => document.querySelector('.pp-card .tp-names button'));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Insert');
    await until(() => list(ms).some(f => f.startsWith('03') && chapter('03').startsWith('Where:')), 'a new chapter did not start with it: ' + list(ms));
    const who = await page.evaluate(() => document.activeElement.className);
    must(who.includes('pp-name'), 'the chapter’s name is not ready to type: ' + who);
    await page.keyboard.type('Bay');
    await page.keyboard.press('Enter'); // into the page, at the place the template left for you
    await page.waitForFunction(() => document.activeElement.closest('.cm-content'));
    await page.keyboard.type('XX');
    await until(() => chapter('03').replaceAll('\r', '').startsWith('Where: Bay\nXX'), 'the words went elsewhere, or the name is not where the template asks for it: ' + JSON.stringify(chapter('03')));
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Control+Enter'); // a chapter begun where you write has it too
    await until(() => list(ms).some(f => f.startsWith('04') && chapter('04').startsWith('Where:')), 'Ctrl+Enter made an empty chapter: ' + list(ms));
    // Its name, written on the page, stands in it too, and Enter goes on to where the template left a place for you.
    const heading = page.locator('.writing-page .cm-line.ed-opening').last();
    await page.keyboard.type('Pier'); // you are still at its name
    await until(() => chapter('04').replaceAll('\r', '') === 'Where: Pier\n\n', 'the name you wrote on the page is not in its chapter: ' + JSON.stringify(chapter('04')));
    await page.keyboard.press('Enter');
    await page.keyboard.type('YY');
    await until(() => chapter('04').includes('YY'), 'Enter went to another chapter');
    must(chapter('04').replaceAll('\r', '').startsWith('Where: Pier\nYY'), 'Enter went elsewhere: ' + JSON.stringify(chapter('04')));
    await heading.click({ position: await heading.evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); const b = [...r.getClientRects()].at(-1), o = el.getBoundingClientRect(); return { x: b.x - o.x + 5, y: b.y - o.y + b.height / 2 }; }) }); // the name itself: the air above it is empty page
    await page.keyboard.press('End');
    await page.keyboard.type('s');
    await page.keyboard.press('ArrowDown');
    await until(() => JSON.parse(read(ms, 'manuscript.json')).chapters.some(c => c.title === 'Piers'), 'the name was not kept');
    must(chapter('04').replaceAll('\r', '').startsWith('Where: Pier\nYY'), 'a chapter you had written in was changed: ' + JSON.stringify(chapter('04')));
    // Two chapters made one after the other both have it, though the first answer comes when you are in the second.
    let goOn = null;
    const held = new Promise(r => (goOn = r));
    let asked = 0;
    await page.route('**/api/templates/render', async r => (++asked === 1 ? (await held, r.continue()) : r.continue()));
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.desk-panel .pp-row.here');
    await page.locator('.pp-end').getByRole('button', { name: 'New chapter' }).click();
    await page.locator('.pp-end').getByRole('button', { name: 'New chapter' }).click();
    await until(() => list(ms).some(f => f.startsWith('06') && chapter('06').startsWith('Where:')), 'the second new chapter did not start with it: ' + list(ms));
    goOn();
    await until(() => chapter('05').startsWith('Where:'), 'the first of two new chapters is empty');
    must((await page.evaluate(() => document.activeElement.className)).includes('pp-name'), 'the name is not ready to type');
    await page.unroute('**/api/templates/render');
    // Named, and gone into, before the template is there: you are at the place it leaves for you all the same.
    let comes = null;
    const late = new Promise(r => (comes = r));
    await page.route('**/api/templates/render', async r => (await late, r.continue()));
    await page.locator('.pp-end').getByRole('button', { name: 'New chapter' }).click();
    await page.waitForFunction(() => document.activeElement.className.includes('pp-name') && !document.activeElement.value);
    await page.keyboard.type('Cove');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.closest('.cm-content'));
    comes();
    const cove = () => list(ms).filter(f => /^07/.test(f)).map(f => read(ms, f).replaceAll('\r', ''))[0] || '';
    await until(() => cove().startsWith('Where: Cove'), 'the seventh chapter did not start with it: ' + list(ms));
    await page.keyboard.type('ZZ');
    await until(() => cove().includes('ZZ'), 'the words went to another chapter');
    must(cove().startsWith('Where: Cove\nZZ'), 'the words went elsewhere: ' + JSON.stringify(cove()));
    await page.unroute('**/api/templates/render');
  });

  await runner.check('the empty chapter you stand in has them under the caret; the arrows pass, Tab goes to them, and they are never text', async () => {
    const ms = path.join(srv.archiveDir, 'manuscripts', 'ms-tide'), chapter = n => read(ms, list(ms).find(f => f.startsWith(n))).replaceAll('\r', '');
    fs.mkdirSync(ms, { recursive: true });
    for (const [file, words] of [['01-low.md', ''], ['02-ebb.md', 'The water went.'], ['03-neap.md', '']]) fs.writeFileSync(path.join(ms, file), words);
    fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id: 'ms-tide', title: 'Tide', kind: 'novel', parts: [], chapters: ['Low', 'Ebb', 'Neap'].map((title, i) => ({ id: 'ms-tide/0' + (i + 1), n: i + 1, title, file: `0${i + 1}-${title.toLowerCase()}.md` })) }));
    await page.setViewportSize({ width: 1280, height: 1080 });   // two names, large as they are, and the words under the second
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#studio/ms-tide/01`).then(() => page.reload());
    const names = page.locator('.writing-page .cm-content .tp-names'), stands = () => page.evaluate(() => { const n = getSelection().anchorNode; return (n.nodeType === 1 ? n : n.parentElement).closest('.cm-line')?.textContent ?? null; });
    const writing = () => page.evaluate(() => document.activeElement.classList.contains('cm-content'));
    const scene = step => names.getByRole('button', { name: 'Scene' }).waitFor().catch(async e => {
      throw new Error(step + ' at ' + await stands() + ' with focus on ' + await focused() + ': ' + e.message);
    });
    await scene('arrival');
    must((await names.count()) === 1, 'more than the chapter the caret stands in has them: ' + await names.count());
    must((await writing()) && (await stands()) === '', 'the caret is not on the empty line');
    const y = async l => (await l.boundingBox()).y, next = page.locator('.writing-page .ed-opening', { hasText: 'Ebb' });
    const nextPlan = page.locator('.ch-plan-slot[data-chapter="2"]');
    must((await y(names)) < (await y(nextPlan)), 'the next plan comes before the current templates');
    must((await y(names)) < (await y(next)), 'the names do not lie before the next chapter');
    await page.keyboard.press('ArrowDown');
    must((await writing()) && (await stands()) === 'Ebb', 'Down did not go on to the next chapter: ' + await stands() + ' | ' + await focused());
    await names.waitFor({ state: 'hidden' });
    await page.keyboard.press('ArrowUp');
    must((await writing()) && (await stands()) === '', 'Up did not come back to the empty line: ' + await stands() + ' | ' + await focused());
    await scene('ArrowUp');
    // A click in the chapter below moves nothing, while the button is down or after: the room stays.
    const ebb = page.locator('.writing-page .cm-line', { hasText: 'The water went.' }), was = await y(ebb);
    const box = await ebb.evaluate(e => { const r = document.createRange(); r.selectNodeContents(e); const { x, y, height } = r.getClientRects()[0]; return { x, y, height }; }); // its words, not the air around them
    await page.mouse.move(box.x + 30, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + box.height / 2 + 2); // straight down: sideways it may pass half a letter, which chooses it
    const held = await y(ebb);
    await page.mouse.up();
    must(held === was && (await y(ebb)) === was, 'the page moved under the pointer: ' + [was, held, await y(ebb)]);
    must((await page.evaluate(() => getSelection().toString())) === '', 'a click selected words: ' + await page.evaluate(() => getSelection().toString()));
    await names.waitFor({ state: 'hidden' });
    await page.locator('.writing-page .cm-line.ed-blank').first().click(); // and back
    await scene('click');
    const word = await ebb.evaluate(line => { const r = document.createRange(), t = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode(), at = t.data.indexOf('water'); r.setStart(t, at); r.setEnd(t, at + 5); const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.dblclick(word.x, word.y);
    must((await page.evaluate(() => getSelection().toString())) === 'water', 'a double click took other words: ' + await page.evaluate(() => getSelection().toString()));
    await page.locator('.writing-page .cm-line.ed-blank').first().click();
    await scene('double click');
    await page.keyboard.type('The ebb.'); // words typed here are this chapter's, though another follows
    await until(() => chapter('01') === 'The ebb.' && chapter('02') === 'The water went.', 'the typing went astray: ' + JSON.stringify([chapter('01'), chapter('02')]));
    await names.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await scene('clear');
    await page.waitForSelector('.desk-host.away'); // you have written and stopped: the first Esc is still the names’
    await page.keyboard.press('Tab');
    must((await focused()) === 'Scene', 'Tab did not go to the names: ' + await focused());
    await page.keyboard.press('Escape');
    must((await writing()) && (await stands()) === '', 'Esc did not come back to the caret: ' + await focused());
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await until(() => chapter('01').startsWith('Where: Low\n'), 'the chapter was not filled: ' + JSON.stringify(chapter('01')));
    must((await writing()) && (await names.count()) === 0, 'the names stayed, or the keys did not go back to the page');
    must(chapter('02') === 'The water went.' && chapter('03') === '', 'another chapter was changed');
    await page.keyboard.press('Control+z');
    await until(() => chapter('01') === '', 'one Ctrl+Z did not take it back: ' + JSON.stringify(chapter('01')));
    await names.getByRole('button', { name: 'Scene' }).click(); // by the mouse
    await until(() => chapter('01').startsWith('Where: Low\n'), 'a click did not fill it');
    await page.keyboard.type('XX');
    await until(() => chapter('01').startsWith('Where: Low\nXX'), 'the cursor is not where the template left it: ' + JSON.stringify(chapter('01')));
    await page.keyboard.press('Control+z'); // what you typed, not the template with it
    await until(() => chapter('01').startsWith('Where: Low\n') && !chapter('01').includes('X'), 'one Ctrl+Z took the template with your words: ' + JSON.stringify(chapter('01')));
    await page.keyboard.press('Control+End'); // the last chapter, also empty
    await scene('last chapter');
    await page.keyboard.type('o');
    await names.waitFor({ state: 'hidden' });
    await until(() => chapter('03') === 'o', 'the names became text: ' + JSON.stringify(chapter('03')));
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await runner.check('an empty note on a book shows the book templates only once you are in it', async () => {
    const { work } = await importEpubApi(srv.baseUrl, createSampleEpub());
    fs.mkdirSync(path.join(tpl, 'book'), { recursive: true });
    fs.writeFileSync(path.join(tpl, 'book', 'Verdict.md'), '{{book}}, by {{author}}:\r\n{{cursor}}');
    for (const other of ['To look up', 'What it argues', 'Where I read it']) fs.writeFileSync(path.join(tpl, 'book', other + '.md'), other + ': ');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library/${work.id}/details`).then(() => page.reload());
    const box = page.locator('#bs-note');
    await box.waitFor();
    await page.waitForSelector('.bs-names .tp-names button', { state: 'attached' });
    must(!(await name('Verdict').isVisible()), 'the names show before you are in the note');
    const places = () => page.evaluate(() => ['.bs-title', '#bs-note', '.bs-edit-btn'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top)).join());
    const rested = async f => {
      for (let was = '', now = await f(); ; was = now, now = await f()) {
        if (was === now) return now;
        await page.waitForTimeout(120);
      }
    };
    const small = { width: 900, height: 700 }, size = page.viewportSize(), sizes = [];
    for (const s of [small, size]) sizes.push((await page.setViewportSize(s), await rested(places)));
    const at = sizes[1];
    await box.focus();
    await name('Verdict').waitFor();
    must((await places()) === at, 'going into the note moved what you see: ' + at + ' then ' + await places());
    const inside = () => page.evaluate(() => { const a = document.querySelector('#bs-note').getBoundingClientRect(); return [...document.querySelectorAll('.bs-names .tp-names > *')].every(e => { const b = e.getBoundingClientRect(); return b.top > a.top + 20 && b.bottom <= a.bottom && b.left >= a.left && b.right <= a.right; }); });
    must(await inside(), 'the names do not lie in the note');
    for (const [i, s] of [small, size].entries()) {
      await page.setViewportSize(s);
      must((await rested(places)) === sizes[i], `the window was made ${s.width} wide while you are in the note: ${sizes[i]} then ${await places()}`);
      must(await inside(), 'the names do not lie in the note, ' + s.width + ' wide');
    }
    await page.keyboard.press('ArrowDown');
    must((await focused()) === 'To look up', 'Down did not reach the names: ' + await focused());
    await page.keyboard.press('ArrowUp');
    must(await box.evaluate(e => e === document.activeElement), 'Up does not lead back to the note');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    must((await focused()) === 'Verdict', 'Right did not reach the next name: ' + await focused());
    await page.keyboard.press('Enter');
    await page.waitForFunction(t => document.querySelector('#bs-note').value === `${t[0]}, by ${t[1]}:\n`, [work.title, work.author]);
    await page.keyboard.press('Control+z');
    must((await box.inputValue()) === '', 'Ctrl+Z did not take it back');
    await name('Verdict').click();
    await page.waitForFunction(() => /, by .*:\n$/.test(document.querySelector('#bs-note').value));
    await page.keyboard.type('slow');
    const note = () => JSON.parse(read(srv.archiveDir, 'books', work.id, 'meta.json')).note || '';
    await page.locator('.bs-edit-btn').focus(); // leaving the note keeps it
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
    const elsewhere = async () => {
      await page.locator('.nc-foot a', { hasText: 'Trash' }).click();
      await page.waitForSelector('.nc-foot a[href$="trash"][aria-current=page]');
    };
    await elsewhere();
    await page.goBack();
    await page.locator('.ns-body', { hasText: 'Start kept' }).waitFor(); // your words, not what the file still says
    await elsewhere();
    await page.evaluate(() => dispatchEvent(new Event('alexandria:keep')));
    await page.waitForFunction(() => document.documentElement.dataset.keeping === 'failed');
    refuse = false;
    await until(() => read(tpl, 'note', 'Held.md').includes('kept'), 'the words never reached the file');
    must(list(path.join(tpl, 'note')).filter(f => f.startsWith('Held')).length === 1, 'there are two of it: ' + list(path.join(tpl, 'note')));
    await page.unroute('**/api/templates/file');
    // Words you take back while they are on their way are asked about, and a new name keeps the ones that wait.
    let hold = null;
    await page.route('**/api/templates/file', async r => {
      if (r.request().method() !== 'PUT' || !('page' in r.request().postDataJSON())) return r.continue();
      const res = await r.fetch();
      await hold;
      await r.fulfill({ response: res });
    });
    const slowly = () => {
      let on;
      hold = new Promise(done => (on = done));
      return on;
    };
    const write = async words => {
      if (!(await page.locator('.ns-body .md-edit').count())) await page.locator('.ns-body .md-block').first().click();
      await page.waitForSelector('.ns-body .md-edit:focus');
      await page.keyboard.press('Control+a');
      await page.keyboard.type(words);
    };
    await page.goBack();
    await page.locator('.ns-body', { hasText: 'Start kept' }).waitFor();
    let on = slowly();
    await write('Start kept, ghost');
    await until(() => read(tpl, 'note', 'Held.md').includes('ghost'), 'it was not sent');
    await write('Start kept');
    must(await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), 'it closes, and the words you took back are in the file');
    on();
    await until(() => !read(tpl, 'note', 'Held.md').includes('ghost'), 'they stay in the file');
    on = slowly();
    await write('Start kept, edited');
    await page.locator('textarea.ns-title').fill('Better');
    await page.locator('.nc-foot a', { hasText: 'Templates' }).click();
    await page.locator('.tp-row', { hasText: 'Better' }).or(page.locator('.tp-row', { hasText: 'Held' })).first().waitFor();
    on();
    await until(() => list(path.join(tpl, 'note')).includes('Better.md'), 'it has no new name');
    await elsewhere();
    refuse = true;
    await page.unroute('**/api/templates/file');
    await page.route('**/api/templates/file', r => (refuse && 'page' in (r.request().postDataJSON() || {}) ? r.fulfill({ status: 507, json: { error: 'full' } }) : r.continue()));
    await at('/templates/note/Better.md');
    await write('Start kept, edited, waiting');
    await page.locator('#toast', { hasText: 'Not saved yet' }).waitFor();
    await page.locator('textarea.ns-title').fill('Best');
    await page.locator('.nc-foot a', { hasText: 'Templates' }).click();
    await until(() => list(path.join(tpl, 'note')).includes('Best.md'), 'it has no new name');
    await elsewhere();
    await page.locator('.nc-foot a', { hasText: 'Templates' }).click();
    await page.locator('.tp-row', { hasText: 'Best' }).click();
    await page.locator('.ns-body', { hasText: 'Start kept, edited, waiting' }).waitFor();
    await write('Start kept, edited, waiting, more');
    refuse = false;
    await until(() => read(tpl, 'note', 'Best.md').includes('waiting, more'), 'the words never reached the file');
    must(!list(path.join(tpl, 'note')).some(f => /^(Held|Better|Best .*)/.test(f)), 'there are two of it: ' + list(path.join(tpl, 'note')));
    await page.unroute('**/api/templates/file');
    for (const f of list(days)) fs.rmSync(path.join(days, f));
    fs.rmSync(path.join(tpl, 'day'), { recursive: true, force: true });
    await at('/daybook');
    await page.locator('.db-write').pressSequentially('A first line');
    await page.locator('.db-day.today button.db-then').waitFor({ state: 'attached' });
  });

  await runner.check('what a template is written into stays closed to agents through undo, redo, clearing, rewriting, and chapter reorder', async () => {
    const mcp = createMcpDispatcher({ archiveDir: srv.archiveDir, agent: 'claude' });
    const askAgent = async (tool, args) => {
      const r = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } });
      return (r?.result?.content || []).map(c => c.text || '').join('\n');
    };
    const assertHidden = async (needle, ref, label) => {
      const found = await askAgent('search_archive', { query: needle });
      must(!found.includes(needle), `${label}: search_archive returned closed text (${needle})`);
      if (ref) {
        const readOut = await askAgent('read_passage', { ref });
        must(!readOut.includes(needle), `${label}: read_passage returned closed text (${ref})`);
      }
    };

    // 1. Closed source note: "Use as a template" disables Books with a short line; Notes/Days/Chapters work.
    fs.writeFileSync(path.join(notes, 'ClosedSource.md'), 'Amber harbour lantern.\n');
    fs.writeFileSync(path.join(notes, 'NoteUndoRedo.md'), '');
    fs.writeFileSync(path.join(notes, 'NoteClearUndo.md'), '');
    fs.writeFileSync(path.join(notes, 'NoteRewrite.md'), '');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await fetch(`${srv.baseUrl}/api/privacy/exclusions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: JSON.stringify({ ref: 'note:ClosedSource.md', kind: 'linked-note', label: 'ClosedSource.md', excluded: true }),
    });

    await at('/n/ClosedSource.md');
    await page.locator('.ns-head .nc-more').click();
    await item('Use as a template').click();
    const booksMenuRow = page.locator('[role=menu] button', { hasText: 'Books' });
    await booksMenuRow.waitFor({ state: 'visible' });
    must(await booksMenuRow.isDisabled(), 'Books kind must be disabled for a closed note');
    must(/Cannot start closed/i.test(await booksMenuRow.innerText()), 'Books row should explain why: ' + (await booksMenuRow.innerText()));
    await page.keyboard.press('Escape');

    for (const [kind, tName, body] of [
      ['note', 'ClosedNoteTpl', 'Quartz seawall marker. {{cursor}}'],
      ['day', 'ClosedDayTpl', 'Basalt beacon diary. {{cursor}}'],
      ['chapter', 'ClosedChapterTpl', 'Alder jetty passage. {{cursor}}'],
    ]) {
      const res = await fetch(`${srv.baseUrl}/api/templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...srv.headers },
        body: JSON.stringify({ kind, name: tName, content: body, fromPage: true, fromNote: 'ClosedSource.md', replace: true }),
      });
      must(res.ok, `creating ${kind} template failed: ${res.status}`);
    }

    // 2a. Note: press -> undo -> redo (stays closed)
    await at('/n/NoteUndoRedo.md');
    await name('ClosedNoteTpl').click();
    await until(() => read(notes, 'NoteUndoRedo.md').includes('Quartz seawall marker.'), 'note template not saved');
    await assertHidden('Quartz seawall marker', 'note:NoteUndoRedo.md', 'note after template');
    await page.keyboard.press('Control+z');
    await until(() => read(notes, 'NoteUndoRedo.md').trim() === '', 'note undo did not empty');
    await page.keyboard.press('Control+y');
    await until(() => read(notes, 'NoteUndoRedo.md').includes('Quartz seawall marker.'), 'note redo did not restore template');
    await assertHidden('Quartz seawall marker', 'note:NoteUndoRedo.md', 'note after undo+redo');

    // 2b. Note: press -> type -> select all & delete -> undo (stays closed)
    await at('/n/NoteClearUndo.md');
    await name('ClosedNoteTpl').click();
    await page.locator('.ns-body .md-edit').waitFor();
    await page.keyboard.type('Copper foghorn bell.');
    await page.keyboard.press('Escape');
    await until(() => read(notes, 'NoteClearUndo.md').includes('Copper foghorn bell.'), 'note typed text not saved');
    await page.locator('.ns-body .md-block').first().click();
    await page.locator('.ns-body .md-edit').waitFor();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await until(() => read(notes, 'NoteClearUndo.md').trim() === '', 'note delete all not saved');
    await page.keyboard.press('Control+z');
    await until(() => read(notes, 'NoteClearUndo.md').includes('Copper foghorn bell.'), 'note undo after delete all did not restore');
    await assertHidden('Copper foghorn bell', 'note:NoteClearUndo.md', 'note after delete+undo');

    // 2c. Note: press -> delete all -> write anew (stays closed)
    await at('/n/NoteRewrite.md');
    await name('ClosedNoteTpl').click();
    await page.locator('.ns-body .md-edit').waitFor();
    await until(() => read(notes, 'NoteRewrite.md').includes('Quartz seawall marker.'), 'note rewrite template not saved');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await until(() => read(notes, 'NoteRewrite.md').trim() === '', 'note clear not saved');
    await page.locator('.sheet-end').click();
    await page.keyboard.type('Saffron mooring buoy.');
    await page.keyboard.press('Escape');
    await until(() => read(notes, 'NoteRewrite.md').includes('Saffron mooring buoy.'), 'note rewritten text not saved');
    await assertHidden('Saffron mooring buoy', 'note:NoteRewrite.md', 'note after clear+rewrite');

    // 3a. Day: press -> undo -> redo (stays closed)
    const clearDays = () => { for (const f of list(days)) fs.rmSync(path.join(days, f)); };
    const dayBody = f => read(days, f).replace(/^---[\s\S]*?---\s*/, '').trim();
    const dayRef = () => {
      const f = list(days).find(x => x.endsWith('.md'));
      return f ? 'h-' + f.replace(/\.md$/, '') : null;
    };
    const clearTodayRule = async () => {
      const ref = dayRef();
      if (ref) await fetch(`${srv.baseUrl}/api/privacy/exclusions?ref=${encodeURIComponent(ref)}`, { method: 'DELETE', headers: srv.headers });
    };
    const freshDaybook = async () => {
      clearDays();
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/daybook`).then(() => page.reload());
      await page.locator('.db-write').waitFor();
    };

    await freshDaybook();
    await name('ClosedDayTpl').click();
    await page.locator('.today .md-edit').waitFor();
    await page.keyboard.type('First entry.');
    await until(() => list(days).some(f => dayBody(f).includes('First entry.')), 'day template not saved');
    await assertHidden('Basalt beacon diary', dayRef(), 'day after template');
    await assertHidden('First entry', dayRef(), 'day typed text after template');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await until(() => list(days).every(f => !dayBody(f).includes('First entry.')), 'day first undo did not step back');
    await page.keyboard.press('Control+z');
    await until(() => list(days).every(f => dayBody(f) === ''), 'day second undo did not empty');
    await page.keyboard.press('Control+y');
    await until(() => list(days).some(f => dayBody(f).includes('Basalt beacon diary.')), 'day redo did not restore template');
    await assertHidden('Basalt beacon diary', dayRef(), 'day after undo+redo');

    // 3b. Day: press -> type -> delete all -> undo (stays closed)
    await clearTodayRule();
    await freshDaybook();
    await name('ClosedDayTpl').click();
    await page.locator('.today .md-edit').waitFor();
    await page.keyboard.type('Granite harbour wall.');
    await page.keyboard.press('Escape');
    await until(() => list(days).some(f => dayBody(f).includes('Granite harbour wall.')), 'day typed text not saved');
    await page.locator('.today .md-block').first().click();
    await page.locator('.today .md-edit').waitFor();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await until(() => list(days).every(f => dayBody(f) === ''), 'day delete all not saved');
    await page.keyboard.press('Control+z');
    await until(() => list(days).some(f => dayBody(f).includes('Granite harbour wall.')), 'day undo after delete all did not restore');
    await assertHidden('Granite harbour wall', dayRef(), 'day after delete+undo');

    // 3c. Day: press -> delete all -> write anew (stays closed)
    await clearTodayRule();
    await freshDaybook();
    await name('ClosedDayTpl').click();
    await page.locator('.today .md-edit').waitFor();
    await page.keyboard.type('Temporary line.');
    await until(() => list(days).some(f => dayBody(f).includes('Temporary line.')), 'day rewrite template not saved');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await until(() => list(days).every(f => dayBody(f) === ''), 'day clear not saved');
    await page.locator('.today .sheet-end').click();
    await page.keyboard.type('Juniper drydock ledger.');
    await page.keyboard.press('Escape');
    await until(() => list(days).some(f => dayBody(f).includes('Juniper drydock ledger.')), 'day rewritten text not saved');
    await assertHidden('Juniper drydock ledger', dayRef(), 'day after clear+rewrite');

    // 4. Book page ("Your note"): a closed book template is refused and never closes the book.
    fs.mkdirSync(path.join(tpl, 'book'), { recursive: true });
    fs.writeFileSync(path.join(tpl, 'book', 'HandClosedBook.md'), '---\nagents: off\n---\n\nQuiet book body.\n');
    const { work } = await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: 'Harbour Guide',
        author: 'A. Writer',
        chapters: [{ title: 'Tides', body: ['Silver breakwater soundings along the north pier.'] }],
      }),
    );
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library/${work.id}/details`).then(() => page.reload());
    const bookBox = page.locator('#bs-note');
    await bookBox.waitFor();
    await page.waitForSelector('.bs-names .tp-names button', { state: 'attached' });
    await bookBox.click();
    const bookTplBtn = page.locator('.bs-names .tp-names button', { hasText: 'HandClosedBook' }).first();
    await bookTplBtn.waitFor({ state: 'visible', timeout: 10000 });
    await bookTplBtn.click();
    await page.locator('#toast', { hasText: 'Book notes cannot start closed to agents.' }).waitFor({ state: 'visible', timeout: 5000 });
    must((await bookBox.inputValue()).trim() === '', 'closed book template should not write into book note');
    must((await askAgent('search_archive', { query: 'Silver breakwater soundings' })).includes('Silver breakwater'), 'book must stay open to agents');

    // 5. Studio chapters: press -> undo -> redo; press -> type -> delete all -> undo;
    //    press -> delete all -> write anew; and chapter moved to another place in the order afterwards.
    const msId = 'ms-quiet-draft';
    const msDir = path.join(srv.archiveDir, 'manuscripts', msId);
    fs.mkdirSync(msDir, { recursive: true });
    fs.writeFileSync(path.join(msDir, '01-first.md'), 'Opening daylight chapter words.');
    fs.writeFileSync(path.join(msDir, '02-second.md'), '');
    fs.writeFileSync(path.join(msDir, '03-third.md'), '');
    fs.writeFileSync(path.join(msDir, '04-fourth.md'), '');
    fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
      id: msId,
      title: 'Quiet Draft',
      kind: 'novel',
      parts: [],
      chapters: [
        { id: `${msId}/01`, n: 1, title: 'First', file: '01-first.md' },
        { id: `${msId}/02`, n: 2, title: 'Second', file: '02-second.md' },
        { id: `${msId}/03`, n: 3, title: 'Third', file: '03-third.md' },
        { id: `${msId}/04`, n: 4, title: 'Fourth', file: '04-fourth.md' },
      ],
    }));
    const readCh = (n) => {
      const meta = JSON.parse(read(msDir, 'manuscript.json'));
      const ch = meta.chapters?.find(c => c.n === n);
      return ch?.file && fs.existsSync(path.join(msDir, ch.file)) ? read(msDir, ch.file) : '';
    };

    const selectChapterBody = async (chN) => {
      await page.evaluate((n) => {
        const view = window.AX?.state?.page?.view;
        const doc = view.state.doc.toString();
        const mark = '\uE000\uE003' + [...String(n)].map((d) => String.fromCharCode(0xE010 + +d)).join('') + '\uE001';
        const at = doc.indexOf(mark);
        if (at < 0) throw new Error('chapter mark not found for ' + n);
        const nl = doc.indexOf('\n', at);
        const from = nl + 1;
        const nextMark = doc.indexOf('\uE000', from);
        const to = nextMark >= 0 ? nextMark - 1 : doc.length;
        view.dispatch({ selection: { anchor: from, head: to } });
        view.focus();
      }, chN);
    };

    // 5a. Chapter 2: press -> undo -> redo (stays closed)
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#studio/${msId}/02`).then(() => page.reload());
    const chTplBtn = () => page.locator('.tp-names button', { hasText: 'ClosedChapterTpl' }).first();
    await chTplBtn().waitFor({ state: 'visible', timeout: 10000 });
    await chTplBtn().click();
    await until(() => readCh(2).includes('Alder jetty passage.'), 'ch2 template not saved');
    await assertHidden('Alder jetty passage', `${msId}/02`, 'ch2 after template');
    await page.keyboard.press('Control+z');
    await until(() => readCh(2).trim() === '', 'ch2 undo did not empty');
    await page.keyboard.press('Control+y');
    await until(() => readCh(2).includes('Alder jetty passage.'), 'ch2 redo did not restore');
    await assertHidden('Alder jetty passage', `${msId}/02`, 'ch2 after undo+redo');

    // 5b. Chapter 3: press -> type -> delete all -> undo (stays closed)
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#studio/${msId}/03`);
    await chTplBtn().waitFor({ state: 'visible', timeout: 10000 });
    await chTplBtn().click();
    await until(() => readCh(3).includes('Alder jetty passage.'), 'ch3 template not saved');
    await page.keyboard.type('Cypress capstan secret.');
    await until(() => readCh(3).includes('Cypress capstan secret.'), 'ch3 typed text not saved');
    await selectChapterBody(3);
    await page.keyboard.press('Backspace');
    await until(() => readCh(3).trim() === '', 'ch3 delete all not saved');
    await page.keyboard.press('Control+z');
    await until(() => readCh(3).includes('Cypress capstan secret.'), 'ch3 undo after delete did not restore');
    await assertHidden('Cypress capstan secret', `${msId}/03`, 'ch3 after delete+undo');

    // 5c. Chapter 4: press -> delete all -> write anew (stays closed)
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#studio/${msId}/04`);
    await chTplBtn().waitFor({ state: 'visible', timeout: 10000 });
    await chTplBtn().click();
    await until(() => readCh(4).includes('Alder jetty passage.'), 'ch4 template not saved');
    await selectChapterBody(4);
    await page.keyboard.press('Backspace');
    await until(() => readCh(4).trim() === '', 'ch4 clear not saved');
    await page.keyboard.type('Rowan tideway ledger.');
    await until(() => readCh(4).includes('Rowan tideway ledger.'), 'ch4 rewritten text not saved');
    await assertHidden('Rowan tideway ledger', `${msId}/04`, 'ch4 after clear+rewrite');

    // 5d. Reorder chapter 2 to first place in the manuscript: chapter 2 stays closed and chapter 1 stays open
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#studio/${msId}/02`);
    await page.evaluate(() => window.AX?.state?.page?.view?.focus());
    await page.keyboard.press('Alt+c');
    await page.locator('#desk-list').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#desk-list .pp-row.here', { hasText: 'Second' }).waitFor({ state: 'visible', timeout: 10000 });
    await page.keyboard.press('Alt+ArrowUp');
    await until(() => {
      const meta = JSON.parse(read(msDir, 'manuscript.json'));
      return meta.chapters?.[0]?.n === 2;
    }, 'chapter 2 was not reordered to first place');
    await assertHidden('Alder jetty passage', `${msId}/02`, 'ch2 after reorder');
    must((await askAgent('search_archive', { query: 'Opening daylight chapter words' })).includes('Opening daylight'), 'open chapter 1 should remain readable after reorder');

    // 6. When settings are still arriving, the note menu says "Waiting for settings" and making a template starts it closed without writing a lasting rule on the source.
    fs.writeFileSync(path.join(notes, 'HeldOpen.md'), 'Waiting source words.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    const archiveJsonPath = path.join(srv.archiveDir, 'archive.json');
    const exclPath = path.join(srv.archiveDir, 'privacy', 'exclusions.json');
    const markerPath = localSettingsStatePath(srv.archiveDir);
    const prevArchiveJson = fs.existsSync(archiveJsonPath) ? fs.readFileSync(archiveJsonPath, 'utf8') : null;
    const prevExcl = fs.existsSync(exclPath) ? fs.readFileSync(exclPath, 'utf8') : null;
    const prevMarker = fs.existsSync(markerPath) ? fs.readFileSync(markerPath, 'utf8') : null;
    fs.rmSync(exclPath, { force: true });
    fs.rmSync(markerPath, { force: true });
    fs.writeFileSync(archiveJsonPath, JSON.stringify({
      version: 1,
      settings: { count: 2, updated: new Date().toISOString() },
    }));
    clearSettingsPendingCache(srv.archiveDir);
    try {
      await at('/n/HeldOpen.md');
      await page.locator('.ns-head .nc-more').click();
      const useTplItem = item('Use as a template');
      must(/Waiting for settings/i.test(await useTplItem.innerText()), 'menu line should say waiting for settings: ' + (await useTplItem.innerText()));
      await useTplItem.click();
      const heldBooks = page.locator('[role=menu] button', { hasText: 'Books' });
      await heldBooks.waitFor({ state: 'visible' });
      must(await heldBooks.isDisabled(), 'Books kind must be disabled while settings are waiting');
      must(/Waiting for settings/i.test(await heldBooks.innerText()), 'Books row should say waiting: ' + (await heldBooks.innerText()));
      await page.locator('[role=menu] button', { hasText: 'Notes' }).click();
      await until(() => fs.existsSync(path.join(tpl, 'note', 'HeldOpen.md')), 'held template was not created');
      must(/agents:\s*off/i.test(read(tpl, 'note', 'HeldOpen.md')), 'template made while waiting should start closed');
      must(!fs.existsSync(exclPath), 'held template must not write a lasting rule on disk');
    } finally {
      if (prevArchiveJson != null) fs.writeFileSync(archiveJsonPath, prevArchiveJson);
      else fs.rmSync(archiveJsonPath, { force: true });
      if (prevExcl != null) fs.writeFileSync(exclPath, prevExcl);
      if (prevMarker != null) fs.writeFileSync(markerPath, prevMarker);
      clearSettingsPendingCache(srv.archiveDir);
    }
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) {
    try { closeArchiveIndex(srv.archiveDir); } catch {}
    try { closeNoteIndex(srv.archiveDir); } catch {}
    await srv.stop();
  }
}
process.exit(runner.finish() ? 1 : 0);
