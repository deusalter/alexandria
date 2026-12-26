#!/usr/bin/env node
// The whole archive on an earlier day: which pages are not as they were, the way to each, the whole day brought back and undone, and the ways in.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes', 'Bar'), file = n => path.join(root, n + '.md'), is = n => (fs.existsSync(file(n)) ? fs.readFileSync(file(n), 'utf8') : null);
  const put = (n, text) => fs.writeFileSync(file(n), text), day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const take = n => captureArchiveSnapshot(srv.archiveDir, { auto: true, day: day(n) });
  fs.mkdirSync(root, { recursive: true });
  put('One', 'First.\n'); put('Two', 'First.\n'); put('Later', 'Early words.\n'); await take(9);
  put('One', 'Second.\n'); put('Lost', 'Two posts in line.\n'); await take(5);
  await take(4); // nothing changed
  for (let i = 0; i < 45; i++) put('Many ' + i, 'Old.\n');
  put('Later', 'Middle words.\n'); await take(3);
  put('Later', 'Last words.\n');
  put('One', 'Third.\n'); fs.unlinkSync(file('Lost')); await take(2);
  put('New', 'Written since.\n');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const rows = () => page.locator('.ad-row').evaluateAll(x => x.map(r => r.querySelector('b').textContent + ':' + r.querySelector('i').textContent));
  const button = name => page.getByRole('button', { name, exact: true });
  const said = words => page.waitForFunction(w => !document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes(w), words);
  const settled = () => page.waitForSelector('.ad-text:not(.old) > *');

  await runner.check('a day on which nothing changed is no line; the newest is open, and says that all is as it was', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#days`);
    await page.waitForSelector('.eg-row'); await settled();
    must((await page.locator('.eg-row').count()) === 4, 'lines: ' + await page.locator('.eg-row').count());
    must(/Everything is as it was/.test(await page.textContent('.ad-text')) && !(await button('Bring this day back').count()), 'the newest day: ' + await page.textContent('.ad-text'));
  });
  await runner.check('an earlier day says what is gone and what has changed, and leaves out what is new', async () => {
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    await page.waitForFunction(d => location.hash.includes(d), 'v=' + day(5));
    await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length === 3);
    must((await rows()).join() === 'Lost:Gone,Later:Changed,One:Changed', (await rows()).join());
    must((await page.textContent('.ad-text h2')) === 'Notes', 'the place');
  });
  await runner.check('a page there leads to itself on that day, and Back to the day', async () => {
    await page.locator('.ad-row').first().press('Enter');
    await page.waitForFunction(() => /Two posts in line/.test(document.querySelector('.tw-text')?.textContent));
    must((await page.getByRole('link', { name: 'All pages' }).count()) === 1, 'no way back to all pages');
    await page.goBack(); await page.waitForFunction(() => document.querySelectorAll('.ad-row').length === 3);
  });
  await runner.check('a page that did not change on that day opens with the words it had on it, not with later ones', async () => {
    await page.locator('.eg-list').press('Enter'); // from the day to its pages
    must(await page.evaluate(() => document.activeElement.matches('.ad-row')), 'Enter does not lead to the pages');
    await page.locator('.ad-row', { hasText: 'Later' }).press('Enter');
    await page.waitForFunction(() => document.querySelector('.tw-fork')); const said = await page.textContent('.tw-text');
    must(/Early/.test(said) && !/Middle/.test(said), said);
    await page.goBack(); await page.waitForFunction(() => document.querySelectorAll('.ad-row').length === 3);
  });
  await runner.check('the whole day comes back, what you wrote since stays, and Undo is exact', async () => {
    await button('Bring this day back').press('Enter'); await said('is back');
    must(is('One') === 'Second.\n' && is('Lost') === 'Two posts in line.\n' && is('New') === 'Written since.\n' && is('Many 3') === 'Old.\n', 'not as that day: ' + is('One') + is('Lost'));
    await page.waitForFunction(() => /Everything is as it was/.test(document.querySelector('.ad-text').textContent));
    await page.locator('#toast button').click(); await said('As it was');
    must(is('One') === 'Third.\n' && is('Lost') === null && is('New') === 'Written since.\n', 'not undone: ' + is('One') + is('Lost'));
    await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length === 3);
  });
  await runner.check('Undo leaves what you wrote after going back, on a page that came back and on one that did not, and says so', async () => {
    await button('Bring this day back').press('Enter'); await said('is back');
    put('One', 'Second.\nAnd more since.\n'); put('Two', 'First.\nAlso since.\n');
    await page.locator('#toast button').click(); await said('As it was, except');
    must(is('One') === 'Second.\nAnd more since.\n' && is('Two') === 'First.\nAlso since.\n', 'later words are gone: ' + is('One') + is('Two'));
    must(is('Later') === 'Last words.\n' && is('Lost') === null, 'the rest was not undone: ' + is('Later') + is('Lost'));
    put('One', 'Third.\n'); put('Two', 'First.\n');
  });
  await runner.check('what did not come back with a day is said, and so is a day that cannot be brought back now', async () => {
    const answer = (status, body) => page.route('**/api/history/days/*/restore', r => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }), { times: 1 });
    await page.reload(); await page.waitForSelector('.ad-row');
    await answer(200, { ok: true, checkpointId: null, madePrivate: ['a', 'b'], changedMeanwhile: ['c'], booksNotBroughtBack: [{ id: 'w-x', title: 'X' }], notKept: ['memory/notes/a.png', 'memory/notes/b.png'] });
    await button('Bring this day back').press('Enter'); await said('is back. 2 notes stay closed to agents. 1 page has newer words and stays as it is. 1 book stays in the trash. 2 files were not kept from that day.');
    must(!(await page.locator('#toast button').count()), 'an Undo of nothing');
    await page.waitForSelector('.page.all:not([aria-busy])'); await answer(200, { ok: true, checkpointId: 'x' });
    await button('Bring this day back').press('Enter'); await page.waitForSelector('#toast button'); await page.waitForSelector('.page.all:not([aria-busy])');
    await answer(200, { ok: true, leftFiles: ['manuscripts/ms-a/01-one.md', 'manuscripts/ms-a/manuscript.json', 'memory/notes/a.md', 'memory/notes/b.md'] });
    await page.locator('#toast button').click(); await said('As it was, except a draft and 2 pages you have changed since.');
    await page.waitForSelector('.page.all:not([aria-busy])'); await answer(409, { error: 'Cannot restore day "x": historical content for "y" is missing or damaged.' });
    await button('Bring this day back').press('Enter'); await said('A page of that day is damaged, so the day cannot be brought back. Everything is as it was.');
    await page.waitForSelector('.page.all:not([aria-busy])'); await answer(409, { error: 'Your privacy choices cannot be read, so going back could show agents a private page.' });
    await button('Bring this day back').press('Enter'); await said('What you keep from agents cannot be read, and they could see a private page of that day. Everything is as it was.');
    await page.waitForSelector('.page.all:not([aria-busy])'); must(await page.evaluate(() => document.activeElement.textContent) === 'Bring this day back', 'the keyboard is nowhere');
    // A page may have any name: what is said does not come from the words of an error.
    await answer(409, { error: 'Cannot restore day "x": historical content for "memory/notes/It stopped halfway.md" is missing or damaged.' });
    await button('Bring this day back').press('Enter'); await said('A page of that day is damaged');
    await page.waitForSelector('.page.all:not([aria-busy])'); await page.route('**/api/history/days/*/restore', r => r.abort(), { times: 1 }); await page.route('**/api/history/restore-status', r => r.abort(), { times: 1 });
    await page.route('**/api/history/days', r => r.abort(), { times: 1 });
    await button('Bring this day back').press('Enter'); await said('Alexandria did not answer. Some pages may have come back.');
    await page.waitForSelector('.page.all:not([aria-busy])'); must(await page.evaluate(() => document.activeElement.textContent) === 'Bring this day back', 'the keyboard is nowhere when nothing answers');
    // An Undo that could not be done says why.
    await answer(200, { ok: true, checkpointId: 'x' });
    await button('Bring this day back').press('Enter'); await page.waitForSelector('#toast button'); await page.waitForSelector('.page.all:not([aria-busy])');
    await answer(409, { error: 'Your privacy choices cannot be read, so going back could show agents a private page.' });
    await button('Undo').press('Enter'); await said('It could not be undone: what you keep from agents cannot be read. What was there is kept as a day of its own.');
    await page.waitForSelector('.page.all:not([aria-busy])');
  });
  await runner.check('a day that did not come back is not said to be back, and one that only has to be finished is finished', async () => {
    const answer = (url, status, body) => page.route(url, r => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }), { times: 1 }), ready = () => page.waitForSelector('.page.all:not([aria-busy])');
    const id = await page.evaluate(() => location.hash.split('v=')[1]), lastReport = () => ({ ok: true, endedIn: 'new', snapshotId: id, day: '2024-02-03', at: new Date(Date.now() + 500).toISOString() });
    // The last report is of this day, for its end was still to be tidied. The answer is a no all the same.
    await answer('**/api/history/days/*/restore', 409, { error: 'Cannot restore day "x": historical content for "y" is missing or damaged.' }); await answer('**/api/history/restore-status', 200, { pendingRecovery: false, elsewhere: [], lastReport: lastReport() });
    await button('Bring this day back').press('Enter'); await said('A page of that day is damaged'); await ready();
    // It is back and its answer was lost, and something is left to tidy.
    await page.route('**/api/history/days/*/restore', r => r.abort(), { times: 1 }); await answer('**/api/history/restore-status', 200, { pendingRecovery: true, pendingPhase: 'committed', elsewhere: [], lastReport: lastReport() });
    await button('Bring this day back').press('Enter'); await said(' is back.'); await ready();
    // The one before is still to be tidied: that brings nothing back to what it was.
    await answer('**/api/history/days/*/restore', 500, { error: 'It could not be tidied.' }); await answer('**/api/history/restore-status', 200, { pendingRecovery: true, pendingPhase: 'committed', elsewhere: [], lastReport: { ...lastReport(), snapshotId: 'another' } });
    await button('Bring this day back').press('Enter'); await said('An earlier day has not finished coming back.'); await ready();
    await answer('**/api/history/days/*/restore', 409, { error: 'An earlier restore has not finished.' }); await answer('**/api/history/restore-status', 200, { pendingRecovery: true, pendingPhase: 'committed', elsewhere: [], lastReport: lastReport() });
    await button('Bring this day back').press('Enter'); await said('An earlier day has not finished coming back.'); await ready(); must(!(await button('Put everything back').count()), 'nothing is put back by this');
    await answer('**/api/history/recover', 200, { interrupted: false, recovered: false, endedIn: 'new', lastReport: lastReport() }); // another window was first
    await button('Finish').press('Enter'); await said('3 February 2024 is back.'); await ready();
  });
  await runner.check('a day that stopped halfway says what is not as it was, and is put back there', async () => {
    const answer = (url, status, body) => page.route(url, r => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }), { times: 1 }), notPutBack = ['manuscripts/ms-a/01-one.md', 'memory/notes/a.md'];
    await answer('**/api/history/days/*/restore', 500, { error: 'Going back stopped halfway.' }); await answer('**/api/history/restore-status', 200, { pendingRecovery: true, elsewhere: [], lastReport: { ok: false, endedIn: null, notPutBack } });
    await button('Bring this day back').press('Enter'); await said('It stopped halfway, and a draft and a page are not as they were.');
    await answer('**/api/history/recover', 200, { ok: false, interrupted: true, endedIn: null, notPutBack: notPutBack.slice(1) });
    await button('Put everything back').press('Enter'); await said('It stopped halfway, and a page is not as it was.'); await button('Try again').waitFor();
    // And one that really stopped, as when the computer goes off.
    const now = ['One', 'Two', 'Later', 'Lost'].map(is).join(), id = await page.evaluate(() => location.hash.split('v=')[1]);
    await restoreArchiveToDaySafe(srv.archiveDir, id, { _faultAfter: 'mid-swap' }).then(() => { throw new Error('it did not stop'); }, e => must(e.code === 'SIMULATED_CRASH', e.message)); must(['One', 'Two', 'Later', 'Lost'].map(is).join() !== now, 'nothing had come back');
    await page.waitForSelector('.page.all:not([aria-busy])'); await button('Bring this day back').press('Enter'); await said('An earlier day has not finished coming back.');
    await button('Put everything back').press('Enter'); await said('Everything is as it was before.'); must(['One', 'Two', 'Later', 'Lost'].map(is).join() === now, 'not as it was: ' + ['One', 'Two', 'Later', 'Lost'].map(is).join());
  });
  await runner.check('a day whose answer is lost on the way is back all the same, and that is said, with its Undo', async () => {
    await page.waitForSelector('.page.all:not([aria-busy])'); await page.route('**/api/history/days/*/restore', async r => { await r.fetch(); await r.abort(); }, { times: 1 });
    await button('Bring this day back').press('Enter'); await said('is back.'); must(is('One') === 'Second.\n', 'not back: ' + is('One'));
    await page.waitForSelector('.page.all:not([aria-busy])'); await button('Undo').press('Enter'); await said('As it was'); must(is('One') === 'Third.\n', 'not undone: ' + is('One'));
  });
  await runner.check('a draft is named once, by its chapters', async () => {
    const of = path => ({ path, domain: 'manuscript', title: path, status: 'changed', openRoute: '#studio/ms-a' });
    await page.route('**/api/history/days/*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ files: [of('manuscripts/ms-a/manuscript.json'), of('manuscripts/ms-a/01-opening.md'), of('manuscripts/ms-b/manuscript.json')] }) }));
    await page.reload(); await page.waitForSelector('.ad-row');
    must((await rows()).join() === 'ms-b:Changed,Opening:Changed' || (await rows()).join() === 'Opening:Changed,ms-b:Changed', (await rows()).join());
    // A chapter you have is called what you call it: its file cannot have every sign that its title has.
    const draft = path.join(srv.archiveDir, 'manuscripts', 'ms-a');
    fs.mkdirSync(draft, { recursive: true });
    fs.writeFileSync(path.join(draft, '01-opening.md'), 'It began at the weir.\n');
    fs.writeFileSync(path.join(draft, 'manuscript.json'), JSON.stringify({ id: 'ms-a', title: 'The Weir', chapters: [{ n: 1, title: 'Why? The Opening', file: '01-opening.md' }] }));
    await page.waitForFunction(() => window.ALEXANDRIA.manuscripts.some(m => m.id === 'ms-a'));
    await page.reload(); await page.waitForSelector('.ad-row');
    must((await rows()).includes('Why? The Opening:Changed'), (await rows()).join());
    fs.rmSync(draft, { recursive: true });
    await page.unroute('**/api/history/days/*');
  });
  await runner.check('many pages of one place are not all drawn at once', async () => {
    for (let i = 0; i < 45; i++) put('Many ' + i, 'Newer.\n');
    await page.reload(); await page.waitForSelector('.eg-list'); await settled();
    await page.locator('.eg-row').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length === 40);
    const more = page.locator('.ad-more'), left = parseInt(await more.textContent(), 10); await more.press('Enter');
    await page.waitForFunction(n => document.querySelectorAll('.ad-row').length === n && document.activeElement.classList.contains('ad-row'), 40 + left);
    must(left >= 5, 'left: ' + left);
  });
  await runner.check('the trash and the settings lead there', async () => {
    await page.evaluate(() => { location.hash = '#settings/archive'; });
    await page.getByRole('link', { name: 'Go back' }).press('Enter'); await page.waitForSelector('.eg-row');
    await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); await api('POST', '/api/notes/trash', { path: 'Bar/Two.md' }); location.hash = '#human-memory/trash'; });
    await page.locator('.tr-row').getByRole('link', { name: 'Earlier days' }).press('Enter');
    await page.waitForFunction(() => /First\./.test(document.querySelector('.tw-text')?.textContent));
  });
  await runner.check('a question, a source and a chapter are called what you call them, in the place where you have them', async () => {
    const at = (rel, words) => { const f = path.join(srv.archiveDir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, words); };
    const all = (q, s, c) => { at('scholar/projects/proj-light/notes/rn-2612240358260732.md', `---\nid: rn-2612240358260732\nkind: question\ntitle: ${q}\n---\n`); at('scholar/sources/marsh-1901.json', JSON.stringify({ id: 'marsh-1901', title: s, author: [{ family: 'Marsh' }] })); at('manuscripts/ms-salt/01-the-keeper-s-lamp.md', c); at('memory/agents/claude/m-1.jsonl', c); };
    at('scholar/projects/proj-light/project.json', JSON.stringify({ id: 'proj-light', title: 'The light' })); at('manuscripts/ms-salt/manuscript.json', JSON.stringify({ id: 'ms-salt', title: 'Salt', kind: 'novel', chapters: [{ id: 'ms-salt/01', n: 1, title: 'The keeper’s lamp', file: '01-the-keeper-s-lamp.md' }] }));
    all('Who lit it?', 'Lights', 'One.'); const { id } = await captureArchiveSnapshot(srv.archiveDir, { checkpoint: true, name: 'Before' }); all('Who lit it in winter?', 'Lights of the Coast', 'One, two.');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&r=2#days?v=${encodeURIComponent(id)}`); await page.waitForSelector('.ad-text:not(.old) .ad-row');
    const got = await page.locator('.ad-text section').evaluateAll(x => x.map(s => [s.querySelector('h2').textContent, ...[...s.querySelectorAll('.ad-row')].map(r => r.querySelector('b').textContent + ' / ' + r.querySelector('span').textContent)].join(': ')));
    must(got.join(' | ') === 'Studio: The keeper’s lamp / Salt | Questions: Who lit it in winter? / The light | Sources: Lights of the Coast / Marsh', got.join(' | '));
  });
  await runner.check('no errors on the page', async () => must(!errors.length, errors.join('; ')));
} catch (e) {
  await runner.check('the page could be driven', () => { throw e; });
} finally {
  if (browser) await browser.close();
  if (srv) await (srv.close ? srv.close() : srv.stop());
}
process.exit(runner.finish() ? 1 : 0);
