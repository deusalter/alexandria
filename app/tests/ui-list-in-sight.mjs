#!/usr/bin/env node
// Something comes into a list while you read further down in it. The row you look at stays where it is on the screen: in Sources,
// Questions, Errands, Search, the column of your notes, a folder, a long note, and the contents of a manuscript.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitInPage } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-list-in-sight-')), errors = [], nn = (n) => String(n).padStart(3, '0');
const put = (file, words) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof words === 'string' ? words : JSON.stringify(words)); };
const source = (id, family) => put(`scholar/sources/${id}.json`, { id, type: 'book', title: 'On the tides of ' + family, author: [{ family, given: 'Ada' }], issued: { 'date-parts': [[1901]] }, publisher: 'Pier', 'publisher-place': 'Leith' });
for (let n = 10; n < 60; n++) source('s-' + n, 'Mole ' + n);
for (let n = 100; n < 160; n++) put(`memory/notes/Harbour/Mole ${n}.md`, `The lamp of mole ${n} is out.\n`);
const MS = 'ms-road', chapters = Array.from({ length: 50 }, (_, i) => ({ n: i + 1, title: 'Milestone ' + (i + 1), file: nn(i + 1) + '.md' }));
for (const c of chapters) put(`manuscripts/${MS}/${c.file}`, 'The road went on.\n');
put(`manuscripts/${MS}/manuscript.json`, { id: MS, title: 'The Road', kind: 'novel', parts: [], chapters });
let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const api = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { 'Content-Type': 'application/json', ...srv.headers }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`${url}: ${await r.text()}`); return r.json(); };
  const opened = async (run) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); try { await authenticateContext(ctx, srv); await run((...a) => open(ctx, ...a)); } finally { await ctx.close(); } };
  async function open(ctx, hash, ready, theme = 'mordant') {
    const page = await ctx.newPage(); page.setDefaultTimeout(patient(15000)); page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=day${hash}`); await page.waitForSelector(ready); return page;
  }
  /** Scrolls the box down, lets something come, and says when the first whole row in sight has moved. rows: what they are, known by their words. */
  async function stays(page, box, rows, come, comes, most = 1, to = 417) {
    const still = () => page.evaluate(async (box) => { let was = NaN, same = 0; for (let i = 0; i < 200 && same < 6; i++) { await new Promise(requestAnimationFrame); const s = document.querySelector(box)?.scrollTop; same = s === was ? same + 1 : 0; was = s; } }, box);
    const at = (words = null) => page.evaluate(([box, rows, words]) => { const b = document.querySelector(box), top = b.getBoundingClientRect().top, r = [...b.querySelectorAll(rows)].find((x) => words ? x.textContent === words : x.getBoundingClientRect().top >= top + 40); return r && { words: r.textContent, y: Math.round(r.getBoundingClientRect().top) }; }, [box, rows, words]);
    await still(); await page.evaluate(([box, to]) => { const b = document.querySelector(box); if (b.scrollHeight < b.clientHeight + 500) throw new Error('it has no more than fits: ' + b.scrollHeight); if (to !== null) b.scrollTop = to; }, [box, to]); await still();
    const was = await at(); await come(); await waitInPage(page, comes[0], comes[1], 'nothing comes'); await still(); const now = await at(was.words);
    if (!now || Math.abs(now.y - was.y) > most) throw new Error(`“${was.words}” stood at ${was.y}, and now ${now ? 'at ' + now.y : 'is not there'}; there is “${(await at())?.words}”`);
  }
  const says = (box, words) => [([box, words]) => document.querySelector(box)?.textContent.includes(words), [box, words]];
  const checks = [
    ['Sources: some that another program wrote', async (open) => {
      const page = await open('#sources', '.src.one'); await stays(page, '.sources .pp-list', '.src-what', () => { source('s-1', 'Abbot'); source('s-2', 'Abbess'); source('s-3', 'Acre'); }, [() => document.querySelectorAll('.src.one').length === 53]);
    }],
    ['Questions: claims under the first of them', async (open) => {
      const { project } = await api('POST', '/api/scholar/projects', { title: 'Tides' }), base = `/api/scholar/projects/${project.id}/notes`, add = (kind, title, parentId, more) => api('POST', base, { kind, title, parentId, ...more }).then((x) => x.note.id);
      const first = await add('question', 'What came first?'), claim = await add('claim', 'The sea did.', first); for (let n = 0; n < 30; n++) await add('question', 'Question ' + nn(n)); for (let n = 0; n < 30; n++) await add('evidence', 'It rose ' + nn(n), claim, { links: [{ ref: claim, relation: 'supports' }] });
      const page = await open('#questions', '.ask-c'); await page.click('.ask-side .ask-c'); await page.waitForSelector('.ask-supports li');
      await stays(page, '.ask-scroll', '.ask-q', async () => { for (const x of 'abcd') await add('claim', 'Another claim ' + x, first); }, says('.ask-scroll', 'Another claim d'));
    }],
    ['Errands: one that came back', async (open) => {
      const page = await open('#library', '.page.library'), one = (n, state) => ({ id: 'e-' + n, question: 'Who put out lamp ' + nn(n) + '?', agent: 'claude', state, books: [], asked: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T11:00:00Z', calls: { made: 1, ceiling: 9 }, findings: [], unread: [] }); let list = Array.from({ length: 40 }, (_, n) => one(n, 'done'));
      await page.route('**/api/errands', (r) => r.fulfill({ json: { errands: list } })); await page.evaluate(() => { location.hash = '#errands'; }); await page.waitForSelector('.ea-row');
      await stays(page, '.ea', '.ea-q', async () => { list = [{ ...one(90, 'done'), isNew: true }, ...list]; await page.evaluate(async () => (await import('/ui/js/errands.js')).loadErrands()); }, says('.ea', 'lamp 090'));
    }],
    ['Search: notes that have your words too', async (open) => {
      const page = await open('#library', '.page.library'); await page.keyboard.press('Control+k'); await page.keyboard.type('mole'); await page.waitForSelector('.fi-hit'); await page.locator('button.fi-group[data-kind=notes]').click(); await waitInPage(page, () => document.querySelectorAll('.fi-hit').length > 40);
      await stays(page, '.fi-list', '.fi-name, .fi-line', () => put('memory/notes/Mole.md', 'A mole.\n'), [() => [...document.querySelectorAll('.fi-hit')].some((x) => /^Mole(?! \d)/.test(x.textContent))]);
    }],
    ['the column of your notes: another in the folder', async (open) => {
      const page = await open('#human-memory/n/Harbour/Mole%20150.md', '.nc-note.on');
      await waitInPage(page, () => {
        const list = document.querySelector('.nc-list'), on = list?.querySelector('.nc-note.on');
        if (!list || !on || list.scrollHeight < list.clientHeight + 500) return false;
        const lr = list.getBoundingClientRect(), or = on.getBoundingClientRect();
        return or.top >= lr.top - 2 && or.bottom <= lr.bottom + 2;
      }, 'open note is not in sight');
      await stays(page, '.nc-list', '.nc-note', () => put('memory/notes/Harbour/Beacon.md', 'Lit.\n'), [() => document.querySelector('.nc-branch[data-branch="Harbour"] a.nc-dir b')?.textContent?.trim() === '61']);
      // Scrolling back to the top shows the newly arrived note, and keyboard traversal reaches every note from top to bottom.
      await page.evaluate(() => { const b = document.querySelector('.nc-list'); b.scrollTop = 0; b.dispatchEvent(new Event('scroll')); });
      await waitInPage(page, () => document.querySelector('.nc-list')?.textContent.includes('Beacon'), 'Beacon is not at the top after scrolling');
      await page.locator('.nc-tree a.nc-note[data-id="Harbour/Beacon.md"]').focus();
      await page.keyboard.press('End');
      await waitInPage(page, () => document.activeElement?.dataset?.id === 'Harbour/Mole 159.md', 'End did not reach the last note');
      await page.keyboard.press('Home');
      await waitInPage(page, () => document.activeElement?.dataset?.id === 'Harbour' || document.activeElement?.dataset?.id === '', 'Home did not reach the top of the tree');
    }],
    ['the contents of a manuscript: one is longer now', async (open) => {
      const page = await open(`#studio/${MS}/001`, '.cm-content'); await page.keyboard.press('Alt+c'); const list = '.desk-panel:not([hidden]) .pp-list'; await waitInPage(page, (l) => document.querySelectorAll(l + ' .pp-row').length >= 50, list);
      await stays(page, list, '.pp-t', () => page.evaluate(() => { const { view } = AX.state.page; view.dispatch({ changes: { from: view.state.selection.main.head, insert: 'It rained on the road. ' } }); }), [(l) => /, 2\d* words|, [5-9] words/.test(document.querySelector(l + ' .pp-row').ariaLabel || document.querySelector(l + ' .pp-row').getAttribute('aria-label')), list]);
    }],
    // Run this after the other window has finished adding Beacon in the same folder.
    ['the column of your notes: drawn again three times', async (open) => {
      const page = await open('#human-memory/n/Harbour/Mole%20150.md', '.nc-note.on');
      await waitInPage(page, () => {
        const list = document.querySelector('.nc-list'), on = list?.querySelector('.nc-note.on');
        if (!list || !on || list.scrollHeight < list.clientHeight + 500) return false;
        const lr = list.getBoundingClientRect(), or = on.getBoundingClientRect();
        return or.top >= lr.top - 2 && or.bottom <= lr.bottom + 2;
      }, 'open note is not in sight');
      await stays(page, '.nc-list', '.nc-note', () => page.evaluate(async () => { const { redraw } = await import('/ui/js/router.js'); for (let i = 0; i < 3; i++) { document.querySelector('.nc-list')._old = true; redraw(); for (let n = 0; n < 200 && !document.querySelector('.nc-list .nc-note'); n++) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 150)); } }), [() => { const l = document.querySelector('.nc-list'); return !l._old && l.querySelector('.nc-note'); }]);
    }],
    ['a note: drawn again twice in one moment', async (open) => {
      put('memory/notes/Tides.md', Array.from({ length: 200 }, (_, n) => `Tide ${nn(n)}. ` + 'It went out. '.repeat(3 + n * 7 % 40)).join('\n\n'));
      const page = await open('#human-memory/n/Tides.md', '.ns .sheet > .md-block'); await page.evaluate(() => document.querySelectorAll('.ns .sheet > .md-block')[120].scrollIntoView());
      await stays(page, '.ns', '.sheet > .md-block', () => page.evaluate(async () => { document.querySelector('.ns')._old = true; const { redraw } = await import('/ui/js/router.js'); redraw(); redraw(); }), [() => { const f = document.querySelector('.ns'); return f && !f._old && f.querySelector('.sheet > .md-block'); }], 3, null);
    }],
    ['a folder: drawn again for another light', async (open) => {
      const page = await open('#human-memory/f/Harbour', '.fp-row'); await stays(page, '.fp', '.fp-row b', () => page.evaluate(async () => { document.querySelector('.fp')._old = true; (await import('/ui/js/router.js')).redraw(); }), [() => { const f = document.querySelector('.fp'); return f && !f._old && f.querySelector('.fp-row'); }]);
    }],
  ];
  const only = process.argv[2]; for (let i = 0; i < checks.length; i += 3) await Promise.all(checks.slice(i, i + 3).filter(([name]) => !only || name.startsWith(only)).map(([name, run]) => runner.check(name, () => opened(run))));
  await runner.check('no errors in the pages', () => { if (errors.length) throw new Error([...new Set(errors)].join(' | ')); });
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
