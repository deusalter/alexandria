#!/usr/bin/env node
// UI test: Ctrl+O opens notes before everything else (and in Studio opens the chosen note beside the page),
// while Find in the Notes column looks inside the current folder first with one press for all notes.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  // Create a book named "Clara" so Ctrl+K would put the book first, whereas Ctrl+O must put the note "Clara" first
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Clara', author: 'A. Author', year: '1902' }), 'clara.epub');
  // Create a manuscript in Studio
  const msDir = path.join(srv.archiveDir, 'manuscripts', 'ms-harbour');
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({ id: 'ms-harbour', title: 'The Harbour', kind: 'novel', parts: [], chapters: [{ n: 1, title: 'First Light', file: '01.md' }] }));
  fs.writeFileSync(path.join(msDir, '01.md'), 'Fog drifted across the granite quay.\n');

  put('Novel/Characters/Clara.md', '# Clara\n\nMaster lens grinder. Beacon signal notes.\n\n| Name | Role |\n| --- | --- |\n| Clara | Grinder |\n');
  put('Novel/Characters/Soren.md', '# Soren\n\nApprentice who watches the beacon.\n');
  put('Novel/character-audits/2026-12-29 — Harbour Tide-Table Continuity Audit.md', '# Harbour Tide-Table Continuity Audit\n\nBeacon audit entry.\n');
  put('Research/Optics.md', '# Optics\n\nBeacon refraction and prism angles.\n');
  put('Archive/Old Beacon.md', '# Old Beacon\n\nEarlier beacon sketch.\n');
  put('Science/Optics/Spectroscopy/Lines/Fraunhofer.md', '# Fraunhofer\n\nDark absorption lines in the solar spectrum.\n');
  put('Science/Optics/Spectroscopy/Lines/Fraunhofer Notes.md', '# Fraunhofer Notes\n\nPrism measurements beside the window.\n');

  srv = await srv.restart();
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  const pressCtrlO = () => page.evaluate(() => {
    const ev = new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true });
    (document.activeElement || document.body).dispatchEvent(ev);
    return ev.defaultPrevented;
  });

  await runner.check('Ctrl+O prevents browser default, puts notes before books, and opens the chosen note', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
    await page.waitForSelector('.page.library');
    const prevented = await pressCtrlO();
    must(prevented, 'Ctrl+O did not call preventDefault()');
    await page.waitForSelector('#finder:not([hidden]) input:focus');
    must((await page.getAttribute('#finder input', 'placeholder')) === 'Open a note', 'placeholder was not Open a note');

    await page.keyboard.type('Clara');
    await page.waitForSelector('#hits[aria-busy=false] .fi-hit');
    const first = await page.evaluate(() => {
      const hit = document.querySelector('#hits .fi-hit');
      return hit ? { id: hit.dataset.id, text: hit.innerText } : null;
    });
    must(first && first.id.startsWith('notes '), 'Ctrl+O did not put note Clara before book Clara: ' + JSON.stringify(first));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Novel/Characters/Clara.md');
  });

  await runner.check('Ctrl+O in Studio opens the chosen note beside the chapter without leaving Studio', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#studio/ms-harbour/01`);
    await page.waitForSelector('.cm-content');
    await page.locator('.cm-content').click();
    const prevented = await pressCtrlO();
    must(prevented, 'Ctrl+O in Studio did not call preventDefault()');
    await page.waitForSelector('#finder:not([hidden]) input:focus');

    await page.keyboard.type('Optics');
    await page.waitForSelector('#hits[aria-busy=false] .fi-hit');
    must((await page.textContent('#finder .fi-go button.primary')).trim() === 'Beside', 'preview button did not say Beside in Studio');
    await page.keyboard.press('Enter');

    await page.waitForSelector('.desk-beside:not([hidden]) .note-beside');
    await waitForCondition(async () => (await page.textContent('.note-beside')).includes('Crown') || (await page.textContent('.note-beside')).includes('Beacon refraction'), 'note content not loaded beside chapter');
    const hash = await page.evaluate(() => location.hash);
    must(hash.startsWith('#studio/ms-harbour'), 'Studio navigated away: ' + hash);
  });

  await runner.check('column Find searches all notes, with one press only the folder you are in, and strips table dashes', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/` + encodeURIComponent('Novel/Characters'));
    await page.waitForSelector('.nc-find');
    await page.locator('.nc-find').fill('beacon');
    await page.waitForSelector('.nc-scope');
    await page.waitForSelector('.nc-hit');
    const everywhere = await page.locator('.nc-hit .nc-t').allInnerTexts();
    must(everywhere.includes('Clara') && everywhere.includes('Optics') && everywhere.includes('Old Beacon'), 'Find left out notes of other folders: ' + JSON.stringify(everywhere));
    must((await page.textContent('.nc-scope span')).trim() === 'All notes', 'Find does not say that it looked everywhere');

    // One press narrows to the folder you are in
    await page.locator('.nc-scope button').click();
    await page.waitForFunction(() => document.querySelector('.nc-scope span')?.textContent === 'In Characters');
    const scoped = await page.evaluate(() => ({
      scopeText: document.querySelector('.nc-scope span')?.textContent,
      btnText: document.querySelector('.nc-scope button')?.textContent,
      titles: [...document.querySelectorAll('.nc-hit .nc-t')].map(el => el.textContent),
      text: document.querySelector('.nc-list')?.innerText || '',
    }));
    must(scoped.scopeText === 'In Characters', 'scope label was ' + scoped.scopeText);
    must(scoped.btnText === 'All notes', 'toggle button was ' + scoped.btnText);
    must(scoped.titles.includes('Clara') && scoped.titles.includes('Soren'), 'missing folder hits: ' + JSON.stringify(scoped.titles));
    must(!scoped.titles.includes('Optics') && !scoped.titles.includes('Old Beacon'), 'leaked notes outside folder: ' + JSON.stringify(scoped.titles));
    must(!/---/.test(scoped.text), 'table separator dashes leaked into search snippets: ' + scoped.text);

    // One press on All notes goes back to all folders, and clicking a hit in another folder keeps All notes active
    await page.locator('.nc-scope button').click();
    await waitForCondition(async () => {
      const titles = await page.locator('.nc-hit .nc-t').allInnerTexts();
      return titles.includes('Optics') && titles.includes('Old Beacon') && titles.includes('Clara');
    }, 'All notes did not expand search to all folders');
    must((await page.textContent('.nc-scope button')).trim() === 'In Characters', 'button did not flip back to In Characters');

    // Click Optics (in Research): search results must stay in All notes, not narrow to Research!
    await page.locator('.nc-hit', { hasText: 'Optics' }).first().click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Research/Optics.md'));
    await page.waitForTimeout(250);
    const afterClick = await page.locator('.nc-hit .nc-t').allInnerTexts();
    must(afterClick.includes('Clara') && afterClick.includes('Old Beacon') && afterClick.includes('Optics'), 'clicking a hit narrowed active All notes search: ' + JSON.stringify(afterClick));

    // One press narrows to the current folder (Research)
    await page.locator('.nc-scope button').click();
    await waitForCondition(async () => {
      const titles = await page.locator('.nc-hit .nc-t').allInnerTexts();
      return titles.includes('Optics') && !titles.includes('Clara');
    }, 'toggling to In Research failed');
  });

  await runner.check('Find scope bar keeps All notes uncut beside long folder names and search hits carry full titles', async () => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/` + encodeURIComponent('Novel/character-audits'));
    await page.waitForSelector('.nc-find');
    await page.locator('.nc-find').fill('beacon');
    await page.waitForSelector('.nc-scope');
    await page.waitForSelector('.nc-hit');

    const measure = () => page.evaluate(() => {
      const span = document.querySelector('.nc-scope span');
      const btn = document.querySelector('.nc-scope button');
      const sr = span.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const allEl = document.querySelector('.nc-scope .nc-scope-all');
      const inEl = document.querySelector('.nc-scope .nc-scope-in');
      return {
        gap: br.left - sr.right,
        allTruncated: allEl.scrollWidth > allEl.clientWidth + 1,
        inTitle: inEl.getAttribute('title'),
        hitTitle: document.querySelector('.nc-hit')?.getAttribute('title') || '',
      };
    });

    const openState = await measure();
    must(!openState.allTruncated, 'All notes truncated in All notes view');
    must(openState.gap >= 6, 'scope labels collided in All notes view: gap=' + openState.gap);
    must(openState.inTitle === 'In character-audits', 'folder scope missing full title: ' + openState.inTitle);
    must(openState.hitTitle.includes('—'), 'search hit missing full title + folder tooltip: ' + openState.hitTitle);

    await page.locator('.nc-scope button').click();
    await page.waitForFunction(() => document.querySelector('.nc-scope span')?.textContent === 'In character-audits');
    const scopedState = await measure();
    must(!scopedState.allTruncated, 'All notes truncated in scoped view');
    must(scopedState.gap >= 6, 'scope labels collided in scoped view: gap=' + scopedState.gap);
    must(scopedState.inTitle === 'In character-audits', 'scoped span missing full title: ' + scopedState.inTitle);
  });

  await runner.check('Find in the bar: Enter opens the first deep note found and arrow keys step through results', async () => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/Archive`);
    await page.waitForSelector('.nc-find');

    // Type "fraunh" to find notes four folders deep, then press Enter right in the find field -> opens the first found note.
    await page.locator('.nc-find').focus();
    await page.locator('.nc-find').fill('fraunh');
    await page.waitForSelector('.nc-hit');
    const firstHref = await page.locator('.nc-hit').first().getAttribute('href');
    must(firstHref && decodeURIComponent(firstHref).includes('Science/Optics/Spectroscopy/Lines/Fraunhofer'),
      'expected four-folder-deep Fraunhofer hit first, got ' + firstHref);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      want => decodeURIComponent(location.hash) === decodeURIComponent(want),
      firstHref,
      { timeout: 6000 },
    );

    // ArrowDown steps through the hits and ArrowUp steps back up to the field; Enter opens the chosen hit.
    await page.waitForFunction(() => document.querySelectorAll('.nc-hit').length >= 2);
    await page.locator('.nc-find').focus();
    const hits = await page.evaluate(() => [...document.querySelectorAll('.nc-hit')].map(el => ({
      href: el.getAttribute('href'),
      title: el.querySelector('.nc-t')?.textContent?.trim() || '',
    })));
    must(hits.length >= 2, 'expected at least 2 Fraunhofer hits: ' + JSON.stringify(hits));

    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(want => document.activeElement?.getAttribute('href') === want, hits[0].href, { timeout: 3000 });
    const active1 = await page.evaluate(() => document.activeElement?.getAttribute('href'));
    must(active1 === hits[0].href, `ArrowDown #1 expected ${hits[0].href}, got ${active1}`);

    await page.keyboard.press('ArrowDown');
    const active2 = await page.evaluate(() => document.activeElement?.getAttribute('href'));
    must(active2 === hits[1].href, `ArrowDown #2 expected ${hits[1].href}, got ${active2}`);

    await page.keyboard.press('ArrowUp');
    const back1 = await page.evaluate(() => document.activeElement?.getAttribute('href'));
    must(back1 === hits[0].href, `ArrowUp #1 expected ${hits[0].href}, got ${back1}`);

    await page.keyboard.press('ArrowUp');
    const backToInput = await page.evaluate(() => document.activeElement?.classList?.contains('nc-find'));
    must(backToInput, 'ArrowUp from first hit should return focus to .nc-find');

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      want => decodeURIComponent(location.hash) === decodeURIComponent(want),
      hits[1].href,
      { timeout: 6000 },
    );

    // Fast type + immediate Enter (before the 70 ms debounce fires) still opens the first matching note.
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/Archive`);
    await page.waitForSelector('.nc-find');
    await page.locator('.nc-find').focus();
    await page.locator('.nc-find').fill('fraunh');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => decodeURIComponent(location.hash).includes('Science/Optics/Spectroscopy/Lines/Fraunhofer'),
      null,
      { timeout: 6000 },
    );
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
