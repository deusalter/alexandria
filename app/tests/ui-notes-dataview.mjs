#!/usr/bin/env node
// What a note asks of the others in the words of Dataview stands answered on its page, follows the notes, and changes none.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DAY, NOTES, writeAsks } from './fixtures/asks.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
const is = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
};
let srv = null,
  browser = null;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-ui-asks-')),
  file = p => path.join(root, 'memory', 'notes', p),
  day = path.join(root, 'memory', 'yours', '2026-03-14.md');
try {
  writeAsks(root);
  srv = await startRealServer({ archiveDir: root });
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(context, srv);
  const open = async (p, seen) => {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${p.split('/').map(encodeURIComponent).join('/')}`);
    await page.waitForSelector(seen, { timeout: 20000 });
    return page;
  };
  const cells = l => l.locator('tbody tr').evaluateAll(rows => rows.map(r => [...r.children].map(c => c.textContent)));

  await runner.check('a table, groups, tasks and a list stand where the note asks for them', async () => {
    const page = await open('Harbour.md', '.md-base .md-task'),
      all = page.locator('.md-base');
    await waitForCondition(async () => (await all.count()) === 4 && (await page.locator('.md-base:empty').count()) === 0, 'not all are answered');
    is(await all.nth(0).locator('th').allTextContents(), ['Boat', 'kind', 'Mast', 'Seen', 'Keeper'], 'its columns');
    is(await cells(all.nth(0)), [['Marten', 'ketch', '14.25', '14 Mar 2026', 'Mara'], ['Petrel', 'cutter', '12', '31 Jan 2026', ''], ['Wren', 'dinghy', '3.1', '2 Nov 2025', 'The keeper']], 'a table');
    is(await all.nth(1).locator('tbody tr').evaluateAll(rows => rows.map(r => [r.children[0].textContent, [...r.children[1].querySelectorAll('a')].map(a => a.textContent), r.children[2].textContent])), [['North quay', ['Marten', 'Wren'], '2'], ['South quay', ['Petrel'], '1']], 'groups');
    is([await all.nth(2).locator('.md-base-group').allTextContents(), await all.nth(2).locator('.md-task').allTextContents()], [['Petrel', 'Marten'], ['Find the second oar', 'Paint the name', 'Ask Mara about the rope [due:: 2026-03-20]', 'Tar the hull 📅 2026-04-02']], 'tasks');
    is(await all.nth(2).locator('.md-box').evaluateAll(l => l.map(b => b.disabled)), [false, false, false, false], 'boxes');
    is(await all.nth(3).locator('li').allTextContents(), ['Marten · patient', 'Petrel · restless'], 'a list');
    await all.nth(0).locator('a', { hasText: 'Wren' }).click();
    await waitForCondition(async () => (await page.locator('h1').first().textContent()) === 'Wren', 'its link does not lead there');
    await page.close();
  });

  await runner.check('it follows your notes, and pressed it is the words you wrote', async () => {
    const page = await open('Harbour.md', '.md-base td'),
      first = page.locator('.md-base').first();
    fs.writeFileSync(file('Boats/Wren.md'), NOTES['Boats/Wren.md'].replace('3.1', '31'));
    await waitForCondition(async () => (await cells(first))[0]?.[0] === 'Wren', 'the change is not seen');
    await first.locator('th').first().click();
    is(await page.locator('.md-edit').inputValue(), NOTES['Harbour.md'].match(/```dataview\nTABLE WITHOUT[\s\S]*?\n```/)[0], 'its words');
    await page.keyboard.press('Escape');
    await first.locator('td').first().waitFor();
    is(fs.readFileSync(file('Harbour.md'), 'utf8'), NOTES['Harbour.md'], 'the file');
    fs.writeFileSync(file('Boats/Wren.md'), NOTES['Boats/Wren.md']);
    await page.close();
  });

  await runner.check('what cannot be worked out stays as it was written, and is named', async () => {
    fs.writeFileSync(file('Odd.md'), 'Before.\n\n```dataview\nTABLE meta(file.link).path\n```\n\n```dataview\nLIST FROM #nowhere\n```\n\n```dataviewjs\nwindow.ran = true;\n```\n\n```dataview\nLIST WITHOUT ID "![[Odd]] <img src=x onerror=\'window.ran=1\'>" FROM "Odd"\n```\n');
    const page = await open('Odd.md', '.md-base .md-embed-lost'),
      all = page.locator('.md-base');
    await waitForCondition(async () => (await all.count()) === 3 && (await page.locator('.md-base:empty').count()) === 0, 'not all are answered');
    is([await all.nth(0).locator('pre').textContent(), await all.nth(0).locator('.md-embed-lost').textContent()], ['TABLE meta(file.link).path', 'This cannot be worked out here: meta()'], 'what is not known');
    is(await all.nth(1).textContent(), 'Nothing here.', 'nothing');
    is(await page.locator('.sheet > * pre[data-lang=dataviewjs], .sheet pre[data-lang=dataviewjs]').first().textContent(), 'window.ran = true;', 'a script');
    is([await all.nth(2).locator('.md-embed, img[src=x]').count(), await page.evaluate(() => window.ran ?? null)], [0, null], 'something ran, or shows itself in itself');
    await page.close();
  });
  await runner.check('a day asks too, and your own box beside an answer is the one that is ticked', async () => {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/h-2026-03-14`);
    const its = page.locator('.db-day', { hasText: 'A clear day.' });
    await waitForCondition(async () => (await its.locator('.md-base li').allTextContents()).join() === 'Find the second oar,Paint the name,Marten · ketch, 14.25 m', 'the day is not answered');
    await its.locator('.sheet > ul .md-box').click();
    await waitForCondition(() => fs.readFileSync(day, 'utf8') !== DAY, 'nothing is ticked');
    is(fs.readFileSync(day, 'utf8'), DAY.replace('- [ ] Buy rope', '- [x] Buy rope'), 'the day');
    is(await its.locator('.md-base li').count(), 3, 'its answers');
    is(fs.readFileSync(file('Boats/Petrel.md'), 'utf8'), NOTES['Boats/Petrel.md'], 'the note');
    await page.close();
  });

  await runner.check('a view of a base is shown in a day too', async () => {
    fs.writeFileSync(path.join(root, 'memory', 'yours', '2026-01-31.md'), '---\nid: h-2026-01-31\ndate: 2026-01-31\nkind: journal\n---\n\nStorm.\n\n```base\nfilters: file.inFolder("Boats") && height > 5 && file.name != this.file.name\nviews:\n  - type: table\n    order: [file.name, height]\n```\n');
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/h-2026-01-31`);
    await waitForCondition(async () => JSON.stringify(await cells(page.locator('.db-day', { hasText: 'Storm.' }))) === '[["Marten","14.25"],["Petrel","12"]]', 'the day does not show it');
    await page.close();
  });

  await runner.check('no error on any page', () => is(errors, [], 'errors'));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
