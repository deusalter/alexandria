#!/usr/bin/env node
// A chapter goes to another book from its own menu in Contents, with what belongs to it, and one Step back brings it back
// (server/manuscripts/move-chapter.mjs, ui/studio/move-away.js).
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const is = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const at = (...p) => path.join(srv.archiveDir, ...p);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof text === 'string' ? text : JSON.stringify(text)); };
  const read = (rel) => fs.readFileSync(at(rel), 'utf8');
  const chapters = (ms) => JSON.parse(read(`manuscripts/${ms}/manuscript.json`)).chapters;
  const book = (id, title, names, parts = []) => {
    put(`manuscripts/${id}/manuscript.json`, { id, title, kind: 'novel', parts, chapters: names.map((t, i) => ({ id: `${id}/0${i + 1}`, n: i + 1, title: t, file: `0${i + 1}-${t.toLowerCase()}.md`, part: parts[0]?.n ?? null })) });
    names.forEach((t, i) => put(`manuscripts/${id}/0${i + 1}-${t.toLowerCase()}.md`, `The words of ${t}.\n`));
  };
  book('ms-tide', 'Long Tide', ['Ebb', 'Flow']);
  book('ms-pond', 'The Pond', ['Ice'], [{ n: 1, title: 'Winter' }, { n: 2, title: 'Thaw' }]);
  book('ms-salt', 'Salt', ['Pan']);
  put('manuscripts/ms-tide/plans/02-flow.md', '---\nstatus: planned\n---\n\n## Plan\n\nThe water returns.\n');
  put('manuscripts/ms-tide/suggestions.json', [{ id: 's-0001', agent: 'claude', date: '2026-01-01T00:00:00Z', chapter: 2, words: 'words', instead: 'sounds', before: '', after: '', state: 'open', kind: '' }]);
  put('notes/ms-tide.jsonl', JSON.stringify({ id: 'a-1-x', textId: 'ms-tide/02', workId: 'ms-tide', block: 'ms-tide/02:1', start: 0, end: 3, quote: 'The', kind: 'note', note: 'mine' }) + '\n');
  put('summons/s-1.json', { id: 's-1', anchor: { ref: 'ms-tide/02', workId: 'ms-tide' }, turns: [] });
  put('memory/notes/see.md', 'See [the flow](#studio/ms-tide/02).\n');
  put('privacy/exclusions.json', { version: 1, items: [{ ref: 'ms-tide/02', kind: 'chapter', label: 'Flow', added: '2026-01-01' }] });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));
  const api = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const said = () => page.evaluate(() => document.body.innerText);
  const openCard = async (title) => {
    await page.keyboard.press('Alt+c');
    const panel = page.locator('.pp-toc');
    await panel.waitFor();
    await panel.locator('.pp-row.chapter', { hasText: title }).click({ position: { x: 20, y: 8 } });
    await page.keyboard.press('Alt+c').catch(() => {});
    if (!(await panel.isVisible())) await page.keyboard.press('Alt+c');
    await panel.locator('.pp-row.chapter', { hasText: title }).hover();
    await panel.locator('.pp-row.chapter', { hasText: title }).locator('.pp-more').click();
  };

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/ms-tide/01`);
  await page.waitForSelector('.cm-content');

  await runner.check('the chapter’s menu names the other books, typing narrows them, Enter moves it to the part you choose', async () => {
    await openCard('Flow');
    await page.getByRole('button', { name: 'Move to another book' }).click();
    const box = page.getByRole('combobox', { name: 'Move to which book' });
    await box.waitFor();
    is((await page.locator('.pp-away [role=option]').allTextContents()).sort(), ['Salt', 'The Pond'], 'the books');
    await page.keyboard.type('pon');
    is(await page.locator('.pp-away [role=option]').allTextContents(), ['The Pond'], 'narrowed');
    await page.keyboard.press('Enter');
    await page.getByRole('combobox', { name: 'To which part' }).waitFor();
    is(await page.locator('.pp-away [role=option][aria-selected=true]').textContent(), 'Thaw', 'the end is chosen');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => chapters('ms-pond').length === 2, 'it did not arrive');
    await waitForCondition(async () => (await said()).includes('Moved to The Pond.'), 'nothing was said');
    is(chapters('ms-tide').map((c) => c.title), ['Ebb'], 'left behind');
    is(chapters('ms-pond').map((c) => [c.title, c.part]), [['Ice', 1], ['Flow', 1]], 'in the part');
    must(!(await page.locator('.cm-content').innerText()).includes('The words of Flow'), 'the page still shows it');
  });

  await runner.check('what belongs to it went along, and an agent still may not read it', async () => {
    const file = chapters('ms-pond')[1].file;
    is(read(`manuscripts/ms-pond/${file}`), 'The words of Flow.\n', 'the words');
    must(!fs.existsSync(at('manuscripts/ms-tide/02-flow.md')), 'its file is still there');
    must(read('manuscripts/ms-pond/plans/02-flow.md').includes('The water returns.'), 'the plan');
    is(JSON.parse(read('manuscripts/ms-pond/suggestions.json')).map((s) => s.chapter), [2], 'the changes beside it');
    is(JSON.parse(read('notes/ms-pond.jsonl').trim()).block, 'ms-pond/02:1', 'the margin note');
    is(JSON.parse(read('summons/s-1.json')).anchor, { ref: 'ms-pond/02', workId: 'ms-pond' }, 'the question');
    is(read('memory/notes/see.md'), 'See [the flow](#studio/ms-pond/02).\n', 'the link');
    must(JSON.parse(read('privacy/exclusions.json')).items.some((x) => x.ref === 'ms-pond/02'), 'it opened to agents');
    const versions = await api('GET', '/api/manuscripts/ms-pond/versions');
    const its = (Array.isArray(versions) ? versions : Object.values(versions)).filter((v) => v?.only);
    must(its.length, 'no version of it came along: ' + JSON.stringify(versions));
  });

  await runner.check('one Step back brings it back to its place, with everything', async () => {
    await page.getByRole('button', { name: 'Step back' }).click();
    await waitForCondition(async () => (await said()).includes('It is here again.'), 'it did not come back');
    is(chapters('ms-tide').map((c) => [c.n, c.title, c.file]), [[1, 'Ebb', '01-ebb.md'], [2, 'Flow', '02-flow.md']], 'as it was');
    is(chapters('ms-pond').map((c) => c.title), ['Ice'], 'gone from there');
    is(read('manuscripts/ms-tide/02-flow.md'), 'The words of Flow.\n', 'the words');
    is(JSON.parse(read('manuscripts/ms-tide/suggestions.json')).map((s) => s.chapter), [2], 'the changes beside it');
    is(read('memory/notes/see.md'), 'See [the flow](#studio/ms-tide/02).\n', 'the link');
    is(JSON.parse(read('summons/s-1.json')).anchor, { ref: 'ms-tide/02', workId: 'ms-tide' }, 'the question');
    await waitForCondition(async () => (await page.locator('.cm-content').innerText()).includes('The words of Flow'), 'the page does not show it').catch(async (e) => { throw new Error(e.message + ' ::: page=' + JSON.stringify(await page.locator('.cm-content').innerText()) + ' disk=' + JSON.stringify(chapters('ms-tide')) + ' foot=' + JSON.stringify((await said()).slice(-200)) + ' url=' + page.url()); });
  });

  await runner.check('what cannot go along is said in one line before it moves, and restoring a brought version touches that chapter only', async () => {
    put('manuscripts/ms-tide/asked/a-0001.json', { id: 'a-0001', about: { n: 2 }, changes: [] });
    is((await api('GET', '/api/manuscripts/ms-tide/chapters/2/move?to=ms-salt')).says, 'Stays in “Long Tide”: the work you asked of agents on it.', 'the line');
    const done = await api('POST', '/api/manuscripts/ms-tide/chapters/2/move', { to: 'ms-salt' });
    is(done.status, 200, 'moved');
    const only = (await api('GET', '/api/manuscripts/ms-salt/versions'));
    const version = (Array.isArray(only) ? only : Object.values(only)).find((v) => v?.only);
    is((await api('POST', `/api/manuscripts/ms-salt/versions/${version.id}/restore`, {})).status, 200, 'restored');
    is(chapters('ms-salt').map((c) => c.title), ['Pan', 'Flow'], 'the other chapter stayed');
    is((await api('POST', `/api/chapter-moves/${done.move}/back`)).status, 200, 'back');
    is((await api('POST', `/api/chapter-moves/${done.move}/back`)).status, 404, 'only once');
    is((await api('POST', '/api/manuscripts/ms-tide/chapters/2/move', { to: 'ms-tide' })).status, 400, 'its own book');
  });

  await runner.check('no page errors', async () => { is(errors, [], 'errors'); });
} finally {
  await browser?.close();
  await srv?.stop();
}
process.exit(runner.finish() ? 1 : 0);
