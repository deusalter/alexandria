#!/usr/bin/env node
// UI test: a vault with templates is moved in, and they are there the first time you begin a note.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-vault-'));
const files = {
  '.obsidian/templates.json': '{"folder":"Forms"}',
  '.obsidian/daily-notes.json': '{"template":"Forms/Every day"}',
  'Garden/Beans.md': 'Sow in May.\n',
  'Forms/Every day.md': '## Weather\n',
  'Forms/Meeting.md': '## Who was there\n\nOn {{date:YYYY}}, by the harbour\n',
  'Forms/Week.md': 'Week <% tp.date.now("WW") %>\n',
};
let srv = null,
  browser = null;

try {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
    fs.writeFileSync(path.join(vault, f), text);
  }
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/${place}`);
  const row = name => page.locator(`.mv-row[data-path="${name}"]`);

  await runner.check('before anything is copied, the folder goes to Templates, and what only Obsidian can carry out is said in one line', async () => {
    await at('movein');
    await page.fill('.mv-where', vault);
    await page.keyboard.press('Enter');
    await row('Forms').waitFor();
    must(/3 notes/.test(await row('Forms').innerText()) && /Templates/.test(await row('Forms').innerText()), await row('Forms').innerText());
    must((await row('Forms').locator('.mv-may').count()) === 0, 'it asks whether agents may read templates, which they never are given');
    const stays = await page.innerText('.mv-stays');
    must(/Templates\s+Templater’s commands stay as they are\s+Week$/m.test(stays.trim()), stays);
    await page.locator('.mv-top .mv-may').click();
    must((await page.locator('.mv-top .mv-may').getAttribute('aria-checked')) === 'true', 'all of it cannot be opened to agents any more');
  });

  await runner.check('sent to Notes instead, the line about them goes, and comes back with them', async () => {
    const send = async to => {
      await row('Forms').locator('[data-key^=to]').click();
      await page.click(`.mind-menu >> text="${to}"`);
    };
    await send('Notes');
    must(!/Templater/.test(await page.innerText('.mv-stays')), 'it still speaks of templates');
    must((await row('Forms').locator('.mv-may').count()) === 1, 'a folder of notes cannot be opened to agents');
    await send('Templates');
    must(/Templater/.test(await page.innerText('.mv-stays')), 'the line does not come back');
  });

  await runner.check('after the copy they lie under a new note, and the one for daily notes under Days', async () => {
    await page.click('text=Copy them in');
    await page.waitForSelector('.mv-report');
    const said = await page.innerText('.mv-report');
    must(/1 note is here/.test(said) && /3 templates/.test(said), said);
    await at('templates');
    await page.waitForSelector('text=Every day');
    const all = (await page.locator('.nt-leaf, .page').first().innerText()).replace(/\s+/g, ' ');
    must(/Notes.*Meeting.*Week.*Days.*Every day/.test(all), all);
    await at('new');
    await page.getByRole('navigation', { name: 'Templates' }).getByRole('button', { name: 'Meeting' }).click();
    await page.waitForSelector(`text=On ${new Date().getFullYear()}, by the harbour`);
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(vault, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
