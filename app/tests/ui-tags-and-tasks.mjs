#!/usr/bin/env node
// UI test: a tag you press finds what has the tag, in your notes and your days; what a note asks in the words of Tasks is
// answered from both; a canvas and a base are found by their names before notes that only say the word.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-ui-tags-'));
const is = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
const put = (rel, text) => { const f = path.join(root, 'memory', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const day = (date, text) => put(`yours/${date}.md`, `---\nid: h-${date}\ndate: ${date}\ntitle: ${date}\nkind: journal\n---\n\n${text}\n`);
const HOME = 'What is open.\n\n```tasks\nnot done\ngroup by filename\n```\n\n```tasks\ndue sometime\n```\n';
put('notes/Home.md', HOME);
put('notes/Boats/Marten.md', '---\ntags: [harbour]\n---\nA ketch.\n\n- [ ] Tar the hull\n- [x] Mend the net\n');
put('notes/Harbour lights.md', 'The harbour at night, and no tag.\n');
put('notes/Plan.canvas', '{"nodes":[{"id":"a","type":"text","text":"Sails","x":0,"y":0,"width":200,"height":100}],"edges":[]}');
for (let n = 0; n < 5; n++) put(`notes/Planks ${n}.md`, 'Planning the plan, plank by plank.\n');
day('2026-03-14', 'Rowed out. #harbour/north\n\n- [ ] Buy rope'); day('2026-03-15', 'Stayed away from the harbour.');
let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: root, keepArchive: true }), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.setDefaultTimeout(patient(12000)); page.on('pageerror', e => errors.push(e.message));
  const at = async (hash, seen) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/${hash}`); await page.locator(seen).first().waitFor(); };
  const hits = () => page.locator('.nc-hit .nc-t').allInnerTexts();

  await runner.check('a tag you press finds what has it or one under it, among notes and days, and not the word', async () => {
    await at('n/Boats/Marten.md', '.md-tag'); await page.locator('.ns .md-tag').click();
    await waitForCondition(async () => (await hits()).length === 2, 'what is found').catch(async () => is(await hits(), ['Marten', '14 March 2026'], 'found'));
    is(await hits(), ['Marten', '14 March 2026'], 'found');
    await page.locator('.nc-find').fill('harbour');
    await waitForCondition(async () => (await hits()).length === 4, 'the word finds them all');
    await page.locator('.nc-find').fill('');
  });
  await runner.check('what is to be done is answered from notes and days, each with where it stands; a line that is not known is named', async () => {
    await at('n/Home.md', '.md-base .md-task');
    const all = page.locator('.md-base');
    is([await all.first().locator('.md-base-group').allTextContents(), await all.first().locator('.md-task').allTextContents()], [['14 March 2026', 'Marten'], ['Buy rope 14 March 2026', 'Tar the hull Marten']], 'what is open');
    await all.nth(1).locator('.md-embed-lost').waitFor();
    is([await all.nth(1).locator('pre').textContent(), await all.nth(1).locator('.md-embed-lost').textContent()], ['due sometime', 'This cannot be worked out here: due sometime'], 'what is not known');
    is(fs.readFileSync(path.join(root, 'memory/notes/Home.md'), 'utf8'), HOME, 'the note');
    await all.first().locator('.md-from', { hasText: '14 March' }).click();
    await page.waitForFunction(() => location.hash.endsWith('/h-2026-03-14'));
  });
  await runner.check('Search knows a canvas by its name, before notes that begin so, and a tag as a tag', async () => {
    await at('n/Home.md', '.ns'); await page.locator('header a, header button', { hasText: 'Search' }).first().click();
    const named = () => page.locator('#finder [role=option]').evaluateAll(l => l.map(x => x.innerText.split('\n')[0].trim()));
    await page.keyboard.type('plan');
    await waitForCondition(async () => (await named())[0] === 'Plan', 'the canvas is first');
    await page.keyboard.press('Control+a'); await page.keyboard.type('tag:harbour');
    await waitForCondition(async () => { const all = await named(); return all.includes('Marten') && !all.includes('Harbour lights') && !all.some(x => /Stayed away/.test(x)); }, 'only what has the tag');
  });
  await runner.check('no errors in the page', async () => is(errors, [], 'errors'));
} finally {
  await browser?.close(); await srv?.stop(false); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
