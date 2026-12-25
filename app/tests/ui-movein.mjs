#!/usr/bin/env node
// UI test: moving in from Obsidian. A small vault is looked at, its folders are sent where they go, the copy is made,
// and the vault is untouched. The archive's own routes answer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-vault-'));
const files = {
  'Tides/Spring tide.md': 'High water. See [[Neap tide]] and [[Nowhere]].\n',
  'Tides/Charts/Neap tide.md': 'Low water.\n',
  'Tides/Charts/Old/Shoals.md': 'A shoal.\n',
  'Tides/Charts/Old/Shoals-DESKTOP-9K2AB1C.md': 'A shoal, seen from another computer.\n',
  '.obsidian/app.json': '{}',
  'Board.canvas': '{"nodes":[],"edges":[]}',
  ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Tools/script ${i}.js`, 'x()'])),
  'Work/Payroll.md': 'Not for here.\n',
  'Work/Plan.canvas': '{"nodes":[],"edges":[]}',
  'Days/2026-03-01.md': 'Rain all day.\n',
  'Days/2026-03-02.md': 'Sun.\n',
};
const look = () =>
  fs
    .readdirSync(vault, { recursive: true })
    .map(f => [f, fs.statSync(path.join(vault, f))])
    .map(([f, s]) => [f, s.size, s.isFile() ? s.mtimeMs : 0].join())
    .join('\n');

try {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
    fs.writeFileSync(path.join(vault, f), text);
  }
  const before = look();
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`);
  const start = async () => {
    await page.fill('.mv-where', vault);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mv-row');
  };
  const row = name => page.locator(`.mv-row[data-path="${name}"]`);
  const send = async (name, to) => {
    await row(name).locator('[data-key^=to]').click();
    await page.click(`.mind-menu >> text="${to}"`);
  };

  await runner.check('a folder that is not there is said to be missing, and what you typed stays', async () => {
    await at('human-memory');
    await page.click('.nc-list >> text=From Obsidian');
    await page.fill('.mv-where', path.join(vault, 'nothing'));
    await page.click('text=Look inside');
    await page.waitForSelector('.mv-error');
    must((await page.inputValue('.mv-where')).endsWith('nothing'), 'the path is gone');
  });

  await runner.check('the folders are listed with what is in them, and open one inside another', async () => {
    await start();
    must((await row('Tides').textContent()).includes('4 notes'), 'the count of a folder holds the ones in it');
    must((await row('Tides/Charts').count()) === 0, 'it is open already');
    await row('Tides').locator('button.mv-name').click();
    must((await row('Tides/Charts').count()) === 1, 'it does not open');
    must(/^7 notes/.test(await page.textContent('.mv-foot span')), 'every note is counted once: ' + (await page.textContent('.mv-foot span')));
    must(/Your days/.test(await row('Days').textContent()), 'dated notes are your days');
  });

  await runner.check('an empty folder is said to have nothing in it', async () => {
    const none = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-none-'));
    await at('human-memory/movein');
    await page.reload();
    await page.fill('.mv-where', none);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mv-error >> text=nothing in this folder');
    fs.rmdirSync(none);
    await start();
    await row('Tides').locator('button.mv-name').click();
  });

  await runner.check('a choice goes for the folders inside, and Leave out leaves them out', async () => {
    await send('Work', 'Leave out');
    await page.waitForSelector('.mv-row.out');
    must(/^6 notes/.test(await page.textContent('.mv-foot span')), 'still counted');
    const stays = await page.innerText('.mv-stays');
    must(/You leave it out\s+Work/.test(stays), stays);
    must(/Only Obsidian can show it\s+Board\.canvas/.test(stays), 'a canvas is not named: ' + stays);
    must(!stays.includes('Plan.canvas'), 'what stays behind is said to come');
    must(!/script 29\.js/.test(stays) || !/script 3\.js/.test(stays), 'all are told at once');
    await page.click('.mv-all');
    must(await page.evaluate(() => document.activeElement.matches('.mv-stays')), 'the focus is lost');
    must((await page.innerText('.mv-stays')).split('.js').length > 30, 'not every one that stays behind is named');
    must(/Obsidian configuration folder\s+\.obsidian/.test(stays), 'what stays behind and why is not said before the copy: ' + stays);
  });

  await runner.check('agents may read a folder only when you say so, one by one or all', async () => {
    const boxes = () => page.locator('.mv-may').evaluateAll(all => all.map(x => x.getAttribute('aria-checked')));
    must((await boxes()).every(x => x === 'false'), 'one is on before you chose');
    await page.locator('.mv-may').first().click();
    must((await boxes()).every(x => x === 'true'), 'all of them do not turn on');
    await page.keyboard.press('Space');
    must((await boxes()).every(x => x === 'false'), 'they do not turn off by keyboard');
    await row('Days').locator('.mv-may').click();
    must((await boxes())[0] === 'mixed' && (await row('Days').locator('.mv-may').getAttribute('aria-checked')) === 'true', 'one alone does not turn on');
    must((await row('Tides').locator('.mv-may').getAttribute('aria-checked')) === 'false', 'another turned on with it');
    await row('Tides/Charts').locator('.mv-may').click();
    must((await row('Work').locator('.mv-may').count()) === 0, 'it asks about what stays behind');
  });

  await runner.check('the copy is made, the notes open, and the vault is as it was', async () => {
    await page.click('text=Copy them in');
    await page.waitForSelector('.mv-report');
    const said = await page.innerText('.mv-report');
    must(/notes are here/.test(said) && /2 days/.test(said) && /1 link leads nowhere/.test(said), said);
    await page.click('summary >> text=link leads nowhere');
    must(/Nowhere/.test(await page.textContent('.mv-report [open] li')), 'the link is not named');
    await page.click('summary >> text=1 file is a sync program’s copy of another one');
    must(/Shoals-DESKTOP-9K2AB1C\.md\s*Shoals\.md/.test(await page.textContent('.mv-report')), 'a note that is left out of the lists is not named');
    must(
      !(await fetch(`${srv.baseUrl}/api/notes/list?recursive=1&q=Payroll`, { headers: srv.headers }).then(r => r.json())).notes.length,
      'what was left out came too',
    );
    const now = await fetch(`${srv.baseUrl}/api/notes/list?folder=Tides`, { headers: srv.headers }).then(r => r.json());
    must(now.notes.length === 3 && now.notes.every(n => n.allowAgents === n.path.includes('/Charts/')), 'agents may read other notes than you allowed: ' + JSON.stringify(now.notes.map(n => [n.path, n.allowAgents])));
    await page.click('text=Open them');
    await page.click('.nt-col >> text=Tides');
    await page.click('.fp-row >> text=Spring tide');
    await page.waitForSelector('.nt-leaf >> text=High water');
    must(look() === before, 'the vault was changed');
  });

  await runner.check('moved again with agents let in, it says how many notes stay private, and shows which', async () => {
    fs.writeFileSync(path.join(vault, 'Tides', 'Slack water.md'), 'It came after the first move.\n');
    await at('human-memory/movein');
    await page.reload();
    await start();
    if ((await page.locator('.mv-may').first().getAttribute('aria-checked')) !== 'true') await page.locator('.mv-may').first().click();
    await send('Work', 'Leave out');
    await page.click('text=Copy them in');
    await page.waitForSelector('.mv-report');
    const said = await page.innerText('.mv-report');
    must(/2 notes stay private/.test(said), 'it does not say so: ' + said);
    must(!(await page.locator('.mv-report li a', { hasText: 'Tides/Spring tide.md' }).first().isVisible()), 'it lists them before you ask');
    await page.locator('summary', { hasText: 'stay private' }).focus();
    await page.keyboard.press('Enter');
    const named = await page.locator('.mv-report [open] li').allInnerTexts();
    must(named.join('|') === 'Tides/Slack water.md|Tides/Spring tide.md', 'other notes are named: ' + named.join('|'));
    await page.click('.mv-report [open] a >> text=Spring tide');
    await page.waitForSelector('.nt-leaf >> text=High water');
  });

  await runner.check('a chapter that has just come to a manuscript you keep private is named, and its name leads to it', async () => {
    const move = async agents => {
      await at('human-memory/movein');
      await page.reload();
      await start();
      const all = page.locator('.mv-may').first();
      if ((await all.getAttribute('aria-checked')) !== String(agents)) await all.click();
      if ((await all.getAttribute('aria-checked')) !== String(agents)) await all.click();
      await send('Novel', 'Studio');
      await page.click('text=Copy them in');
      await page.waitForSelector('.mv-report');
    };
    fs.mkdirSync(path.join(vault, 'Novel'));
    fs.writeFileSync(path.join(vault, 'Novel', '01 The mole.md'), '# The mole\n\nNobody stood on it.\n');
    await move(false);
    fs.writeFileSync(path.join(vault, 'Novel', '02 The lamp.md'), '# The lamp\n\nIt was lit at noon.\n');
    let slow = 0;
    await page.route('**/api/corpus.json*', async r => {
      await new Promise(go => setTimeout(go, slow));
      await r.continue();
    });
    slow = 700;
    await move(true);
    await page.locator('summary', { hasText: 'stay private' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mv-report [open] a >> text=02 The lamp', { timeout: 9000 }).catch(async () => {
      throw new Error('its name leads nowhere: ' + (await page.innerText('.mv-report')));
    });
    must(await page.evaluate(() => document.activeElement.matches('summary')), 'the focus is lost');
    await page.click('.mv-report [open] a >> text=02 The lamp');
    await page.waitForSelector('text=It was lit at noon');
    await page.unroute('**/api/corpus.json*');
  });

  await runner.check('a copy that is under way is shown again after a reload, and Stop stops it', async () => {
    let state = { running: true, stopping: false, done: 40, total: 900, folder: 'Tides' };
    await page.route('**/api/notes/import/obsidian/progress', r => r.fulfill({ json: state }));
    await page.route('**/api/notes/import/obsidian/stop', r => {
      state = { running: false, stopping: false, lastReport: { stopped: true, remaining: 860, copied: 40, notesImported: 40 } };
      return r.fulfill({ json: { stopping: true, running: true } });
    });
    await at('human-memory/movein');
    await page.reload();
    await page.waitForSelector('.mv-now');
    must((await page.textContent('.mv-now b')) === '40', await page.textContent('.mv-now'));
    await page.click('.mv-now >> text=Stop');
    await page.waitForSelector('.mv-report');
    const said = await page.innerText('.mv-report');
    must(/40 notes are here/.test(said) && /860 files still to come/.test(said), said);
    await page.unroute('**/api/notes/import/obsidian/progress');
    await page.unroute('**/api/notes/import/obsidian/stop');
  });

  await runner.check('a copy that failed while the page was away says why', async () => {
    let state = { running: true, done: 5, total: 900, folder: 'Research' };
    await page.route('**/api/notes/import/obsidian/progress', r => r.fulfill({ json: state }));
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#human-memory/movein`);
    await page.reload();
    await page.waitForSelector('.mv-now');
    state = { running: false, lastError: 'The disk is full.' };
    await page.waitForSelector('.mv-error >> text=The disk is full.');
    must((await page.inputValue('.mv-where')) === vault, 'where it was is forgotten');
    await page.unroute('**/api/notes/import/obsidian/progress');
  });

  await runner.check('Settings leads there', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/archive`);
    await page.click('a[href="#human-memory/movein"]');
    await page.waitForSelector('.mv-where');
  });

  await runner.check('looking again says it is here already, and Esc goes back', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#human-memory/movein`);
    await page.waitForSelector('.mv-where');
    must((await page.inputValue('.mv-where')) === vault, 'where it was is forgotten');
    await start();
    must(/here already/.test(await row('Tides').textContent()), 'it does not say so');
    await page.waitForTimeout(740);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mv-where');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.nt-col');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(vault, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
