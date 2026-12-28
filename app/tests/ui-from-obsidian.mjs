#!/usr/bin/env node
// UI test: the first weeks of someone who comes from Obsidian. Their days are in the daybook and the links to them lead
// there; what a day shows is there; a note has the name of its file everywhere, and begins with words, not with signs.
import { DAYBOOK } from './helpers/daybook.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-weeks-'));
const files = {
  'Home.md': 'Yesterday was [[2026-11-20]], and before it [[Daily/2026-11-19 Thursday|the day before]]. No such day: [[2026-11-01]]. As a path: [Thursday](Daily/2026-11-19%20Thursday.markdown).\n\n![[2026-11-20]]\n\n![[2026-11-21#Evening]]\n\n![that Thursday](Daily/2026-11-19%20Thursday.md)\n',
  'Garden/Kitchen garden.md': '---\ntags: [project]\n---\n# What to do with the garden\n\n| Bed | Plant |\n| --- | --- |\n| One | Peas |\n\n![[bed plan.png|300]]\n\n%% ask about the wall %%\n\n> [!tip]+ Peas\n> want *cool* nights,[^1] says [the almanac](https://example.org/peas) in [[Home|its]] own way.\n\n[^1]: Page 4.\n',
  'Garden/Beans.md': 'Beans follow peas.\n',
  'Garden/202611201530.md': '# A thought about frost\n\nIt comes at dawn.\n',
  'Garden/bed plan.png': PNG,
  'Daily/2026-11-19 Thursday.md': 'Rain.\n',
  'Daily/2026-11-20.md': '# Friday\n\nPeas went in. See [[Kitchen garden]] and [the beans](../Garden/Beans.md).\n\n![[bed plan.png|120]]\n\n![[Beans]]\n',
  'Daily/2026-11-21.md': 'Sun.\n\n## Evening\n\nStars over the wall.\n\n## Night\n\nFrost.\n',
  'Daily/2026-11-12.md': 'Before the drawing.\n\n```mermaid\nflowchart TD\n  A[Dig] --> B[Rake]\n  B --> C[Sow]\n  C --> D[Water]\n  D --> E[Wait]\n  E --> F[Pick]\n  F --> G[Cook]\n```\n\nJust below it.\n\nAnd further on.\n\n- [ ] Mend the gate\n- [ ] Oil the hinge\n',
  '.obsidian/app.json': '{}',
};
for (const [f, text] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
  fs.writeFileSync(path.join(vault, f), text);
}

let srv = null, browser = null;
try {
  srv = await startRealServer();
  const call = async (method, url, body) => {
    const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return r.json();
  };
  const { report } = await call('POST', '/api/notes/import/obsidian/run', { vaultPath: vault, folders: [{ path: '', action: 'notes' }, { path: 'Garden', action: 'notes' }, { path: 'Daily', action: 'daybook' }] });
  await waitForCondition(async () => (await call('GET', '/api/corpus.json')).memories?.length === 4, 'the days did not come');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  const at = async (place) => { await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${place}`); await page.reload(); };
  const hash = () => page.evaluate(() => decodeURIComponent(location.hash));
  const list = async () => (await call('GET', '/api/notes/list?recursive=true&limit=99')).notes;

  await runner.check('a link to a day leads to that day, and makes no note of its name', async () => {
    must(JSON.stringify(report.unresolved.map((x) => x.link)).includes('2026-11-01') && report.unresolved.length === 1, 'said to lead nowhere: ' + JSON.stringify(report.unresolved));
    const before = (await list()).length;
    await at('#human-memory/n/Home.md');
    const links = page.locator('.ns .sheet > p').first().locator('a.wl');
    await links.first().waitFor();
    must((await links.evaluateAll((all) => all.map((a) => a.classList.contains('new')).join())) === 'false,false,true,false', 'a day is drawn as a note that is not there');
    await links.nth(1).click();
    await page.locator('.db-day.found', { hasText: 'Rain.' }).waitFor();
    await page.goBack();
    await links.first().click();
    await page.locator('.db-day.found', { hasText: 'Peas went in.' }).waitFor();
    must((await list()).length === before, 'an empty note was made');
  });

  await runner.check('a day shown in a note has its words, or the part that was asked for', async () => {
    await at('#human-memory/n/Home.md');
    await page.locator('.ns .sheet .md-embed .md-embed img').waitFor(); // the picture of that day, which has no words
    const shown = page.locator('.ns .sheet .md-embed:not([data-kind="image"])');
    // By what stands there: a day further down that is not painted yet has no innerText.
    const words = (all) => all.evaluateAll((els) => els.map((e) => e.textContent.trim()));
    await waitForCondition(async () => (await words(shown)).every(Boolean), 'one of them stays empty');
    const all = await words(shown), part = all.filter((t) => t.includes('Evening')).at(-1);
    must(/^20 November 2026/.test(all[0]) && all[0].includes('Peas went in.'), all[0]);
    must(part.includes('Stars over the wall.') && !part.includes('Frost'), part);
    must(all.at(-1).includes('Rain.'), 'by its path: ' + all.at(-1));
  });

  await runner.check('a day shows its pictures, and its links lead on', async () => {
    await at(DAYBOOK);
    const day = page.locator('.db-day', { hasText: 'Peas went in.' });
    await day.locator('img').waitFor();
    await waitForCondition(() => day.locator('img').evaluate((i) => i.complete && i.naturalWidth > 0 && i.width === 120), 'the picture did not come, or not as wide as it was asked for');
    must(await day.locator('h3').count() === 0, 'what the day begins with stands over it once more');
    must((await day.innerText()).match(/Friday/g).length === 2, 'the weekday and its heading: ' + await day.innerText());
    await day.locator('a.wl', { hasText: 'the beans' }).click();
    await waitForCondition(async () => (await hash()) === '#human-memory/n/Garden/Beans.md', 'the link leads to ' + await hash());
  });

  await runner.check('a press below a drawing opens the paragraph you pressed, and Space ticks one box after another', async () => {
    await at(DAYBOOK);
    const day = page.locator('.db-day', { hasText: 'Just below it.' }), line = day.locator('.md-block', { hasText: 'Just below it.' });
    await day.locator('.md-mermaid-svg svg').waitFor();
    await line.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const r = await line.boundingBox();
    await page.mouse.click(r.x + 30, r.y + r.height / 2);
    await page.waitForSelector('.md-edit:focus');
    must((await page.inputValue('.md-edit')) === 'Just below it.', 'it opened ' + JSON.stringify(await page.inputValue('.md-edit')));
    const now = await page.locator('.md-edit').boundingBox();
    must(Math.abs(now.y - r.y) < 30, `it went from ${r.y} to ${now.y}`);
    await at(DAYBOOK);
    await day.locator('.md-box').first().focus();
    await page.keyboard.press('Space');
    await waitForCondition(() => page.evaluate(() => document.activeElement.matches('.md-box') && document.activeElement.closest('.db-day').querySelectorAll('.md-box')[0] === document.activeElement), 'the keyboard left the box');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    const day12 = () => fs.readFileSync(path.join(srv.archiveDir, 'memory', 'yours', fs.readdirSync(path.join(srv.archiveDir, 'memory', 'yours')).find((n) => n.startsWith('2026-11-12'))), 'utf8');
    await waitForCondition(() => day12().includes('- [x] Mend the gate\n- [x] Oil the hinge'), 'not both are ticked: ' + day12().slice(-60));
  });

  await runner.check('a note is called by its file wherever it is named, and begins with its first words', async () => {
    const all = await list(), garden = all.find((n) => n.path === 'Garden/Kitchen garden.md');
    must(garden.title === 'Kitchen garden', 'listed as ' + garden.title);
    must(all.find((n) => n.path === 'Garden/202611201530.md').title === 'A thought about frost', 'a row of digits is no name');
    await at('#human-memory/f/Garden');
    const row = page.locator('.fp-row', { hasText: 'Kitchen garden' });
    await row.locator('.fp-opening').waitFor();
    const said = (await row.innerText()).replace(/\s+/g, ' ');
    must(said.includes('Peas want cool nights, says the almanac in its own way.'), said);
    await at('#human-memory');
    await page.keyboard.press('Control+k');
    await page.keyboard.type('Kitchen gard');
    await page.locator('#finder .fi-hit', { hasText: 'Kitchen garden' }).first().waitFor();
  });

  await runner.check('a name that is taken is said to be, and the words you are writing do not become the name', async () => {
    await at('#human-memory/n/Garden/Beans.md');
    await page.fill('textarea.ns-title', 'Kitchen garden');
    await page.keyboard.press('Enter');
    await page.locator('#toast', { hasText: 'There is already a note called Kitchen garden in Garden.' }).waitFor();
    must((await page.inputValue('textarea.ns-title')) === 'Beans', 'the name it had is gone');
    await at('#human-memory/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Beans');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Another one, and');
    await page.locator('#toast', { hasText: 'already a note called Beans' }).waitFor();
    await page.keyboard.type(' more of it.');
    await waitForCondition(async () => (await list()).some((n) => n.path === 'Garden/Untitled.md' && /more of it/.test(n.opening)), 'not kept under a name of its own');
    must(!(await list()).some((n) => /^Another/.test(n.path.split('/').pop())), 'half a sentence became its name');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(vault, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
