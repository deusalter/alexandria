#!/usr/bin/env node
// UI test: moving in from Obsidian. A small vault is looked at, its folders are sent where they go, the copy is made,
// and the vault is untouched. The archive's own routes answer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-vault-'));
const life = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-life-')); // another, with your days in a folder of notes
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
  'Barometer.md': 'It falls. See [[Neap tide]].\n',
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
  const old = Date.parse('2019-05-02T09:00:00Z') / 1000;
  fs.utimesSync(path.join(vault, 'Tides/Charts/Old/Shoals.md'), old, old);
  const before = look();
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  // Exercise manual entry independently of any vaults found on this computer.
  await page.route('**/api/import/found*', r => r.fulfill({ json: { obsidian: [] } }));
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`);
  const start = async () => {
    await page.fill('.mv-where', vault);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.nb [role=option]');
  };
  const all = () => page.locator('.nb-all').innerText();
  const strip = () => page.locator('.nb-hand').innerText();
  const names = () => page.locator('.nb [role=option]').evaluateAll(list => list.map(x => x.getAttribute('aria-label').split(',')[0]));
  /** What stands on the shelf, from left to right, once it is drawn. */
  const stands = async (want, what) => {
    let now = '';
    await waitForCondition(async () => (now = (await names()).join()) === want, what).catch(() => {
      throw new Error(`${what}: ${now}`);
    });
  };
  const take = async name => {
    await page.locator(`.nb [role=option][aria-label^="${name}"]`).click();
    await page.locator('.nb-hand h2', { hasText: name }).waitFor();
  };
  const send = async (name, to) => {
    await take(name);
    await page.click('.nb-hand [data-key=to]');
    await page.click(`.mind-menu >> text="${to}"`);
  };
  const may = () => page.locator('.nb-hand [data-key=may]').getAttribute('aria-checked');
  const every = page.locator('.lib-do [data-key="may|*"]');
  const letAll = async word => {
    await every.click();
    await page.click(`.mind-menu >> text="${word}"`);
  };
  /** The folders that carry the agents' three dots, full or in outline. */
  const dotted = how => page.locator(`.nb [role=option]:has(.nb-dots.${how})`).evaluateAll(list => list.map(x => x.getAttribute('aria-label').split(',')[0]).join());
  /** Nothing is open to agents: neither said, nor drawn, nor ticked for any folder. */
  const closed = async when => {
    must((await every.innerText()) === 'Agents may read nothing', `${when}: ${await every.innerText()}`);
    must((await page.locator('.nb .nb-dots').count()) === 0, when + ': a folder looks open to agents');
    for (const name of (await names()).slice(0, 4)) {
      await take(name);
      must((await may()) === 'false', `${when}: ${name} is ticked`);
    }
  };

  await runner.check('a folder that is not there is said to be missing, and what you typed stays', async () => {
    await at('human-memory');
    await page.click('.nc-list >> text=Bring in a folder');
    await page.locator('h1', { hasText: 'A folder of notes' }).waitFor();
    // Browser (no desktop chooser): path line comes first, Look inside stays hidden until something is typed
    must(await page.locator('.mv-choose').count() === 0, 'no Choose a folder button in browser without desktop chooser');
    must(await page.locator('.mv-go').isHidden(), 'Look inside stays hidden while path line is empty');
    await page.fill('.mv-where', path.join(vault, 'nothing'));
    await page.locator('.mv-go').waitFor({ state: 'visible' });
    await page.click('text=Look inside');
    await page.waitForSelector('.mv-error');
    must((await page.inputValue('.mv-where')).endsWith('nothing'), 'the path is gone');

    // Desktop app (alexandriaDesktop.chooseFolder present): one large Choose a folder button above the quiet path line, choosing goes straight to preview
    await page.fill('.mv-where', '');
    await page.keyboard.press('Escape');
    await page.evaluate((v) => {
      window.alexandriaDesktop = { ...(window.alexandriaDesktop || {}), chooseFolder: async () => v };
      window.AX.store.set('movein.path', '');
    }, vault);
    await page.click('.nc-list >> text=Bring in a folder');
    await page.locator('.mv-choose.main', { hasText: 'Choose a folder' }).waitFor();
    must(await page.locator('.mv-go').isHidden(), 'Look inside stays hidden until text is typed under desktop chooser');
    await page.click('.mv-choose');
    await page.waitForSelector('.nb [role=option]');
    await page.evaluate(() => { if (window.alexandriaDesktop) delete window.alexandriaDesktop.chooseFolder; });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mv-where');
  });

  await runner.check('each folder stands on the shelf under the place it goes to, with its years, and lies open below', async () => {
    await start();
    await stands('Loose notes,Tides,Work,Days,The rest', 'on the shelf');
    must((await page.locator('.nb .m-name').allInnerTexts()).join() === 'Notes,Your days,Stays behind', 'the names under it: ' + (await page.locator('.nb .m-name').allInnerTexts()));
    must(/^8 notes · 2 other files/.test(await all()), 'every note is counted once: ' + (await all()));
    await take('Tides');
    must((await strip()).includes(`4 notes · 2019–${new Date().getFullYear()}`), 'the count of a folder holds the ones in it: ' + (await strip()));
    must(/Spring tide\s+High water\. See Neap tide and Nowhere\./.test(await strip()), 'the note written last does not lie open: ' + (await strip()));
    const slip = page.locator('.nb [role=option][aria-label^="Tides"] .nb-slip');
    must(new RegExp(`2019\\s*${new Date().getFullYear()}`).test(await slip.textContent()) || (await page.locator('.nb [role=option][aria-label^="Tides"]').textContent()).includes(`2019–${new Date().getFullYear()}`), 'it does not say how old it is');
    await take('Days');
    must(/Your days/.test(await strip()), 'dated notes are your days');
  });

  await runner.check('nothing is open to agents when you come, and nothing is sent as open when you only copy', async () => {
    await closed('on arriving');
    let sent = null;
    await page.route('**/api/notes/import/obsidian/run*', r => ((sent = r.request().postDataJSON()), r.abort()));
    await page.click('text=Copy them in');
    await waitForCondition(() => sent, 'nothing was sent');
    must(sent.folders.length > 1 && sent.folders.every(x => x.allowAgents === false), 'sent as open: ' + JSON.stringify(sent.folders));
    await page.unroute('**/api/notes/import/obsidian/run*');
    await page.waitForSelector('.mv-error');
    await start();
  });

  await runner.check('Enter looks inside a folder, and Esc comes back to it', async () => {
    await take('Tides');
    await page.focus('.nb .shelf');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.nb [role=option][aria-label^="Charts"]');
    await stands('Loose notes,Charts', 'inside it');
    must(/^8 notes/.test(await all()), 'what comes is counted from here only: ' + (await all()));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.nb [role=option][aria-label^="Tides"]');
    await stands('Loose notes,Tides,Work,Days,The rest', 'it does not come back');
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
  });

  await runner.check('what you leave out stays on the shelf in outline, and Space takes it along again', async () => {
    await send('Work', 'Leave out');
    await stands('Loose notes,Tides,Days,Work,The rest', 'where it stands');
    must(await page.locator('.nb [role=option][aria-label^="Work"]').evaluate(x => x.classList.contains('offered')), 'it looks as if it came');
    must(/^7 notes/.test(await all()), 'still counted: ' + (await all()));
    must((await page.locator('.nb-hand [data-key=may]').count()) === 0, 'it asks about what stays behind');
    await page.focus('.nb .shelf');
    await page.keyboard.press('Space');
    await stands('Loose notes,Tides,Work,Days,The rest', 'it does not come back');
    await page.keyboard.press('Delete');
    must(/^7 notes/.test(await all()), 'Delete does not leave it out');
    await take('The rest');
    const rest = await page.locator('.nb-last p').allInnerTexts();
    must(rest.length === 31 && rest.some(x => /^\.obsidian\s+Obsidian configuration folder/.test(x)) && rest.some(x => /script 29\.js/.test(x)), 'not every one that stays behind is named: ' + rest.length + ' ' + rest.slice(0, 3));
    must((await page.locator('.nb-hand [data-key]').count()) === 1, 'it can be sent somewhere');
  });

  await runner.check('what lies loose is sent somewhere alone: the folders beside it stay where they were', async () => {
    await send('Loose notes', 'Leave out');
    await stands('Tides,Days,Loose notes,Work,The rest', 'where they stand');
    await send('Loose notes', 'Notes');
    await stands('Loose notes,Tides,Days,Work,The rest', 'and back');
  });

  await runner.check('agents may read a folder only when you say so, one by one or all, and it shows on the shelf', async () => {
    must((await dotted('all')) + (await dotted('some')) === '', 'one is open before you chose');
    await letAll('all of it');
    must((await every.innerText()) === 'Agents may read all of it' && (await dotted('all')) === 'Loose notes,Tides,Days', 'all of them do not open: ' + (await dotted('all')));
    must(await page.evaluate(() => document.activeElement.dataset.key === 'may|*'), 'the focus is lost');
    await letAll('nothing');
    must((await every.innerText()) === 'Agents may read nothing' && (await dotted('all')) === '', 'they do not close again');
    await take('Days');
    await page.focus('.nb-hand [data-key=may]');
    await page.keyboard.press('Space');
    must((await every.innerText()) === 'Agents may read some of it' && (await may()) === 'true' && (await dotted('all')) === 'Days', 'one alone does not open, by keyboard');
    must(await page.evaluate(() => document.activeElement.matches('.nb-hand [data-key=may]')), 'the focus is lost');
    await page.keyboard.press('Space');
    must((await may()) === 'false', 'it does not close again');
    await page.keyboard.press('Space');
  });

  await runner.check('a folder of which agents may read a part says so', async () => {
    await take('Tides');
    must((await may()) === 'false', 'another opened with it');
    await page.focus('.nb .shelf');
    await page.keyboard.press('Enter');
    await stands('Loose notes,Charts', 'inside it');
    await take('Charts');
    await page.click('.nb-hand [data-key=may]');
    await page.keyboard.press('Escape');
    await stands('Loose notes,Tides,Days,Work,The rest', 'it does not come back');
    await take('Tides');
    must((await may()) === 'mixed' && /Agents may read some of it/.test(await strip()) && (await dotted('some')) === 'Tides', 'what is open in it is not said: ' + (await strip()));
  });

  await runner.check('the copy is made, the notes themselves are on the page, and the vault is as it was', async () => {
    await page.click('text=Copy them in');
    await page.waitForSelector('.ar-lead');
    must((await page.innerText('.ar h1')) === path.basename(vault), 'whose notes they are is not said');
    const said = await page.innerText('.ar-foot');
    must(/4 notes · 2 days · 1 other file/.test(said) && /1 link leads nowhere/.test(said), said);
    const shown = await page.innerText('.ar-main');
    must(/Neap tide/.test(await page.innerText('.ar-lead h2')) && /High water\. See Neap tide and Nowhere\./.test(shown), 'the note the others lead to is not there: ' + shown);
    must(/2\s+Monday\s+March 2026\s+Sun\./.test(shown) && !/kind:|---/.test(shown), 'the days are not there, or not as you wrote them: ' + shown);
    await page.click('.ar-look >> text=link leads nowhere');
    must(/Nowhere/.test(await page.innerText('.ar-list li')) && (await page.locator('.ar-lead').count()) === 0, 'the link is not named');
    await page.click('.ar-look >> text=file is a sync program’s copy');
    must(/Shoals-DESKTOP-9K2AB1C\.md\s*Shoals\.md/.test(await page.innerText('.ar-list')), 'a note that is left out of the lists is not named');
    await page.keyboard.press('Enter');
    must((await page.locator('.ar-lead').count()) === 1 && (await page.locator('.ar-look [aria-expanded=true]').count()) === 0, 'the notes do not come back');
    must(
      !(await fetch(`${srv.baseUrl}/api/notes/list?recursive=1&q=Payroll`, { headers: srv.headers }).then(r => r.json())).notes.length,
      'what was left out came too',
    );
    const now = await fetch(`${srv.baseUrl}/api/notes/list?folder=Tides`, { headers: srv.headers }).then(r => r.json());
    must(now.notes.length === 3 && now.notes.every(n => n.allowAgents === n.path.includes('/Charts/')), 'agents may read other notes than you allowed: ' + JSON.stringify(now.notes.map(n => [n.path, n.allowAgents])));
    must(look() === before, 'the vault was changed');
  });

  await runner.check('a note on the page opens, and Back leads to the page again', async () => {
    await page.click('.ar-from a >> text=Spring tide');
    await page.waitForSelector('.nt-leaf >> text=High water');
    await page.goBack();
    await page.waitForSelector('.ar-lead');
    await page.click('text=Open them');
    await page.locator('.nc-tree').getByText('Tides', { exact: true }).first().click();
    await page.waitForSelector('.fp-row >> text=Spring tide');
  });

  await runner.check('moved again with agents let in, it says how many notes stay private, and shows which', async () => {
    fs.writeFileSync(path.join(vault, 'Tides', 'Slack water.md'), 'It came after the first move.\n');
    await at('human-memory/movein');
    await page.reload();
    await start();
    must(/3 new or changed/.test(await all()), 'it does not say what is not here yet, the folder you left out with it: ' + (await all()));
    await closed('looking again, after a copy that let agents read one folder');
    await letAll('all of it');
    await send('Work', 'Leave out');
    await page.click('text=Copy them in');
    await page.waitForSelector('.ar-lead');
    must(/3 notes stay private/.test(await page.innerText('.ar-foot')), 'it does not say so: ' + (await page.innerText('.ar-foot')));
    await page.locator('.ar-look button', { hasText: 'stay private' }).focus();
    await page.keyboard.press('Enter');
    const named = await page.locator('.ar-list li').allInnerTexts();
    must(named.join('|') === 'Barometer.md|Tides/Slack water.md|Tides/Spring tide.md', 'other notes are named: ' + named.join('|'));
    await page.click('.ar-list a >> text=Spring tide');
    await page.waitForSelector('.nt-leaf >> text=High water');
  });

  await runner.check('a chapter that has just come to a manuscript you keep private is named, and its name leads to it', async () => {
    const move = async agents => {
      await at('human-memory/movein');
      await page.reload();
      await start();
      if (agents) await letAll('all of it');
      await send('Novel', 'Studio');
      await page.click('text=Copy them in');
      await page.waitForSelector('.ar-lead');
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
    await page.locator('.ar-look button', { hasText: 'stay private' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ar-list a >> text=02 The lamp', { timeout: 9000 }).catch(async () => {
      throw new Error('its name leads nowhere: ' + (await page.innerText('.ar')));
    });
    must(await page.evaluate(() => document.activeElement.matches('.ar-look button')), 'the focus is lost');
    await page.click('.ar-list a >> text=02 The lamp');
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
    await page.waitForSelector('.ar-foot');
    const said = await page.innerText('.ar-foot');
    must(/40 notes/.test(said) && /860 files still to come/.test(said), said);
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
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/archive`);
    await page.click('a[href="#human-memory/movein"]');
    await page.waitForSelector('.mv-where');
    must((await page.inputValue('.mv-where')) === vault, 'where it was is forgotten');
    await start();
    must(/here already/.test(await all()), 'it does not say so: ' + (await all()));
    must((await page.innerText('.nb-hand .primary')) === 'Open them', 'it would copy them once more');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mv-where');
    await page.keyboard.press('Escape');
    must(await page.inputValue('.mv-where') === vault, 'Escape lost the path');
    must(!await page.locator('.mv-where').evaluate(el => el === document.activeElement), 'Escape left the path focused');
    await page.keyboard.press('Escape');
    await page.waitForURL('**#settings/archive');
  });

  // A folder of notes with your days and what is yours alone in it: on the shelf they stand beside it.
  const lookAt = async () => {
    await at('human-memory/movein');
    await page.reload();
    await page.fill('.mv-where', life);
    await page.keyboard.press('Enter');
    await stands('Attic,Life,Life / Daily', 'what is in it');
  };
  const hold = async name => {
    await page.locator('.nb [role=option]').nth((await names()).indexOf(name)).click();
    await page.waitForFunction(n => document.querySelector('.nb-hand h2').textContent === n, name);
    await page.focus('.nb .shelf');
  };
  await runner.check('what you say of a folder goes for nothing that stands beside it: your days in it stay closed', async () => {
    for (const [f, text] of [['Attic/Trunk.md', 'Two coats.\n'], ['Life/Idea.md', 'A house with a door on each side.\n'], ['Life/Names/One.md', 'Nobody is told.\n'], ['Life/Daily/2025-03-01.md', 'Rain.\n'], ['Life/Daily/2025-03-02.md', 'Sun.\n']]) {
      fs.mkdirSync(path.dirname(path.join(life, f)), { recursive: true });
      fs.writeFileSync(path.join(life, f), text);
    }
    fs.mkdirSync(path.join(life, 'Empty'));
    await lookAt();
    await hold('Life');
    await page.click('.nb-hand [data-key=may]');
    must((await dotted('all')) === 'Life' && (await dotted('some')) === '', `open: ${await dotted('all')}; in part: ${await dotted('some')}`);
    let sent = null;
    await page.route('**/api/notes/import/obsidian/run*', r => ((sent = r.request().postDataJSON()), r.abort()));
    await page.click('text=Copy them in');
    await waitForCondition(() => sent, 'nothing was sent');
    const of = p => sent.folders.find(x => x.path === p);
    must(of('Life').allowAgents === true && of('Life/Daily').allowAgents === false && of('Life/Daily').action === 'daybook', JSON.stringify(sent.folders));
    await page.unroute('**/api/notes/import/obsidian/run*');
    await page.waitForSelector('.mv-error');
  });
  await runner.check('a folder in a manuscript that agents may read is still a part of it, and so is one you send there', async () => {
    await lookAt();
    await hold('Life');
    await page.click('.nb-hand [data-key=to]');
    await page.click('.mind-menu >> text="Studio"');
    await stands('Attic,Life / Daily,Life', 'the manuscript');
    await hold('Life');
    await page.keyboard.press('Enter');
    await stands('Daily,Loose notes,Names', 'inside it');
    await hold('Names');
    await page.click('.nb-hand [data-key=may]');
    await send('Names', 'Notes');
    await stands('Names,Daily,Loose notes', 'a part of it among the notes');
    await send('Names', 'Studio');
    await stands('Daily,Loose notes,Names', 'and back');
    let sent = null;
    await page.route('**/api/notes/import/obsidian/run*', r => ((sent = r.request().postDataJSON()), r.abort()));
    await page.click('text=Copy them in');
    await waitForCondition(() => sent, 'nothing was sent');
    const said = sent.folders.map(x => [x.path, x.action || '', x.allowAgents].join()).sort();
    must(JSON.stringify(said) === JSON.stringify([',notes,false', 'Life,manuscript,false', 'Life/Daily,daybook,false', 'Life/Names,,true']), JSON.stringify(said));
    await page.unroute('**/api/notes/import/obsidian/run*');
    await page.waitForSelector('.mv-error');
  });
  await runner.check('a folder left out and taken along again is as it was: what you left out in it stays out, and your days go where they went', async () => {
    await lookAt();
    await hold('Life');
    await page.keyboard.press('Enter');
    await stands('Loose notes,Names,Daily', 'inside it');
    await hold('Names');
    // one right after the other, as fast as keys can come
    await page.evaluate(() => ['Delete', 'Escape'].forEach(key => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))));
    await stands('Attic,Life,Life / Daily,Life / Names', 'what you left out in it');
    must((await page.innerText('.nb-hand h2')) === 'Life', 'the one you were in is not in hand: ' + (await page.innerText('.nb-hand h2')));
    await page.focus('.nb .shelf');
    await page.keyboard.press('Space');
    await stands('Attic,Life / Daily,Life', 'left out');
    await page.keyboard.press('Space');
    await stands('Attic,Life,Life / Daily,Life / Names', 'taken along again');
  });
  await runner.check('with everything left out there is nothing to copy, and Cancel leaves from inside a folder', async () => {
    for (const name of ['Attic', 'Life', 'Life / Daily']) {
      await hold(name);
      await page.keyboard.press('Delete');
      await page.waitForFunction(n => [...document.querySelectorAll('.nb [role=option].offered')].some(x => x.getAttribute('aria-label').split(',')[0] === n), name === 'Life / Daily' ? 'Life' : name);
    }
    await page.waitForSelector('.nb-hand .primary:disabled');
    await lookAt();
    await hold('Life');
    await page.keyboard.press('Enter');
    await stands('Loose notes,Names,Daily', 'inside it');
    await page.click('.lib-do >> text=Cancel');
    await page.waitForSelector('.mv-where');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  for (const dir of [vault, life]) fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
