// UI test: a link, a row or a card of the app let go over something you write in leaves it as it was, in the Studio, a plan,
// a note, a note in the margin, a question and Search; and chosen words, chapters, notes and what comes from outside still go
// where you take them. Made-up texts only; every drag is one of the mouse.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), srv = await startRealServer(), ms = path.join(srv.archiveDir, 'manuscripts', 'ms-salt-clock'), notes = path.join(srv.archiveDir, 'memory', 'notes');
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
write(path.join(ms, 'manuscript.json'), JSON.stringify({
  id: 'ms-salt-clock', title: 'The Salt Clock', kind: 'novel', created: '2026-01-01T00:00:00.000Z',
  chapters: [{ n: 1, title: 'The Harbour', file: '01-the-harbour.md', summary: 'The tide is late.' }, { n: 2, title: 'The Lighthouse', file: '02-the-lighthouse.md', summary: 'Fog.' }],
}, null, 2) + '\n');
write(path.join(ms, '01-the-harbour.md'), 'A quiet harbour morning<!-- check the tide --> before the boats left.\n\nThe salt wind turned at noon across the stone pier.\n');
write(path.join(ms, '02-the-lighthouse.md'), 'The lantern glass held steady through the fog.\n');
write(path.join(notes, 'Loose.md'), 'Lanterns are counted at dusk.\n\nThe second paragraph.\n');
write(path.join(notes, 'Sibling.md'), 'A note to file.\n');
write(path.join(notes, 'Harbour', 'Tide.md'), 'High tide at six.\n');
const browser = await launchBrowser();

const texts = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.md')).sort().map((f) => [f.replaceAll('\\', '/'), fs.readFileSync(path.join(dir, f), 'utf8')]));
const middle = async (what) => { await what.scrollIntoViewIfNeeded(); const b = await what.boundingBox(); assert.ok(b, 'it is on the screen'); return [b.x + b.width / 2, b.y + Math.min(b.height / 2, 14)]; };
const at = async (what) => (Array.isArray(what) ? what : middle(what));
async function carry(p, from, to) {
  const [x, y] = await at(from), [u, v] = await at(to); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 6, y + 3, { steps: 3 }); await p.mouse.move(u, v, { steps: 8 }); await p.mouse.up();
}
/** The middle of some words of the Studio's page. */
const place = (p, words, way = .5) => p.evaluate(([words, way]) => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf(words); if (i < 0) throw new Error('not there: ' + words); const c = v.coordsAtPos(i + Math.round(words.length * way)); return [c.left, (c.top + c.bottom) / 2]; }, [words, way]);
const written = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString());
async function open(hash) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv); const p = await ctx.newPage(), errors = []; p.on('pageerror', (e) => errors.push(e.message));
  // What was let go is counted, so that a drag that never began is not taken for one that was refused.
  await p.addInitScript(() => { window.carried = 0; addEventListener('dragstart', () => { window.carried++; }, true); });
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day${hash}`); return { p, done: async () => { assert.deepEqual(errors, []); await ctx.close(); } };
}
const studio = async () => { const o = await open('#studio/ms-salt-clock/01'); await o.p.waitForFunction(() => AX.state.page?.view); await o.p.keyboard.press('Control+\\'); await o.p.locator('#rail-here .pp-row.chapter').nth(1).waitFor(); await o.p.evaluate(() => document.fonts.ready); return o; };
const graph = (p) => p.locator('#places a[href="#graph"]');

try {
  await runner.check('links and chapters of the bar let go over the Studio’s page or a chapter’s name leave every word', async () => {
    const { p, done } = await studio(), was = await written(p), files = texts(ms), text = await place(p, 'salt wind turned'), name = await place(p, 'The Harbour');
    for (const from of [graph(p), p.locator('#to-settings'), p.locator('#head .wordmark'), p.locator('#rail-here .pp-book-home')]) for (const to of [text, name]) await carry(p, from, to);
    for (const to of [text, name]) await carry(p, p.locator('#rail-here .pp-row.chapter').nth(1), to);
    // A link that can be carried off, such as one out of a book, puts no address there either.
    await p.evaluate(() => { const a = document.createElement('a'); a.id = 'made'; a.href = 'https://example.org/lantern'; a.textContent = 'A lantern'; a.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99'; document.body.append(a); });
    const before = await p.evaluate(() => window.carried); for (const to of [text, name]) await carry(p, p.locator('#made'), to); assert.equal(await p.evaluate(() => window.carried) - before, 2, 'it was carried');
    await p.waitForTimeout(500); assert.equal(await written(p), was); assert.deepEqual(texts(ms), files); assert.equal(await p.evaluate(() => location.hash), '#studio/ms-salt-clock/01', 'and you are where you were'); await done();
  });

  await runner.check('nor does a note in the margin, a question, Search or a plan take them', async () => {
    const { p, done } = await studio(), files = texts(ms);
    const made = () => p.evaluate(() => { const a = document.createElement('a'); a.id = 'made'; a.href = 'https://example.org/lantern'; a.textContent = 'A lantern'; a.style.cssText = 'position:fixed;left:40%;bottom:8px;z-index:9999'; (document.querySelector('dialog[open]') || document.body).append(a); });
    await made(); const margin = p.locator('.note .nt[contenteditable]').first(); await margin.click(); const said = await margin.textContent(); for (const from of [graph(p), p.locator('#made')]) await carry(p, from, margin); assert.equal(await margin.textContent(), said, 'the note in the margin');
    await p.locator('#ask').click(); const ask = p.locator('textarea.thr-ask').first(); await ask.waitFor(); for (const from of [graph(p), p.locator('#made')]) await carry(p, from, ask); assert.equal(await ask.inputValue(), '', 'the question'); await p.keyboard.press('Escape');
    await p.locator('#to-search').click(); const search = p.locator('#finder input').first(); await search.waitFor(); await p.evaluate(() => document.getElementById('made')?.remove()); await made(); await carry(p, p.locator('#made'), search); assert.equal(await search.inputValue(), '', 'Search'); await p.keyboard.press('Escape');
    assert.deepEqual(texts(ms), files);
    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/ms-salt-clock/home`); await p.reload(); await p.locator('.tb-plan-card .tb-card-readonly, .tb-sheet-slip, .tb-plan-add').first().click();
    const plan = p.locator('textarea.tb-slip-editor').first(); await plan.waitFor(); const planned = await plan.inputValue(); await made(); await carry(p, p.locator('#made'), plan); const card = p.locator('.tb-slot[draggable="true"]').nth(1); if (await card.isVisible()) await carry(p, card, plan); assert.equal(await plan.inputValue(), planned, 'the plan'); await done();
  });

  await runner.check('nor a note or its name; and words you have chosen still go into it', async () => {
    const { p, done } = await open('#human-memory/n/Loose.md'), files = texts(notes), row = p.locator('#rail-here .nc-tree a.nc-note[data-id="Sibling.md"]'), name = p.locator('textarea.ns-title').first(); await row.waitFor(); await name.waitFor(); const was = await name.inputValue();
    const second = await middle(p.locator('.sheet .md-block').nth(1));
    for (const to of [name, second]) { await p.mouse.click(...second); await p.locator('.sheet textarea.md-edit').waitFor(); for (const from of [graph(p), row]) await carry(p, from, to); } assert.ok(await p.evaluate(() => window.carried) >= 2, 'the row was carried'); assert.equal(await name.inputValue(), was); await p.waitForTimeout(500); assert.deepEqual(texts(notes), files);
    const words = await p.evaluate(() => { const t = document.createTreeWalker(document.querySelector('.sheet .md-block'), NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 8); getSelection().removeAllRanges(); getSelection().addRange(r); const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
    await carry(p, words, name); assert.match(await name.inputValue(), /Lanterns/, 'chosen words'); await done();
  });

  await runner.check('chapters change places, a note goes into a folder, and words move in the Studio and come from outside', async () => {
    const { p, done } = await studio(), names = () => p.$$eval('#rail-here .pp-row.chapter .pp-t', (l) => l.map((x) => x.firstChild.data));
    const from = await place(p, 'wind'); await p.mouse.dblclick(...from); await carry(p, from, await place(p, 'stone pier', 1)); await p.waitForFunction(() => /The salt\s+turned/.test(AX.state.page.view.state.doc.toString())); assert.match(await written(p), /stone pier ?wind|stone pierwind/, 'moved by the mouse');
    await p.evaluate(() => { const v = AX.state.page.view, c = v.coordsAtPos(v.state.doc.toString().indexOf('boats left')), d = new DataTransfer(); d.setData('text/plain', 'https://example.org/tide '); d.setData('text/uri-list', 'https://example.org/tide'); v.contentDOM.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d, clientX: c.left, clientY: c.top + 4 })); }); assert.match(await written(p), /https:\/\/example\.org\/tide/, 'from outside');
    const [a, b] = [await p.locator('#rail-here .pp-row.chapter').nth(0).boundingBox(), await p.locator('#rail-here .pp-row.chapter').nth(1).boundingBox()]; await carry(p, [b.x + 50, b.y + b.height / 2], [a.x + 50, a.y + 4]); await waitForCondition(async () => (await names())[0] === 'The Lighthouse', 'the chapters change places'); await done();
    const n = await open('#human-memory/n/Loose.md'), tree = n.p.locator('#rail-here .nc-tree'); await tree.locator('a.nc-note[data-id="Sibling.md"]').waitFor(); await carry(n.p, tree.locator('a.nc-note[data-id="Sibling.md"]'), tree.locator('.nc-row[data-branch="Harbour"]')); await waitForCondition(() => fs.existsSync(path.join(notes, 'Harbour', 'Sibling.md')), 'the note is in the folder'); await n.done();
  });
} finally { await browser.close().catch(() => {}); await srv.stop().catch(() => {}); }
process.exit(runner.finish() ? 1 : 0);
