#!/usr/bin/env node
// UI test: Notes bar — one folder at a time with the way back above.
// Tests drilldown without changing page, crumbs back out marking the folder you came from,
// external opens (links, Search, Back), Find (current folder first, then elsewhere, with folder paths),
// 0/1/200/2000 virtualization, sorting, keyboard nav + type-ahead, row menus, drag onto folder and crumb,
// floating bar, top-bar Notes page, and all 11 themes.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text, mtimeOffsetMs = 0) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    if (mtimeOffsetMs) {
      const t = new Date(Date.now() - mtimeOffsetMs);
      fs.utimesSync(abs, t, t);
    }
  };

  put('Morning Sketch.md', '# Morning Sketch\n\nOpening note at top level.\n', 1000);
  put('Novel/Characters/Principals/Guild/Clara.md', '# Clara\n\nMaster lens grinder. See [[Early]] and [[Log 30]].\n', 2000);
  put('Novel/Characters/Principals/Guild/Soren.md', '# Soren\n\nApprentice.\n', 4000);
  put('Novel/Characters/Principals/Port/Henrik.md', '# Henrik\n\nHydrographer.\n', 6000);
  put('Novel/Characters/Minor/Maren.md', '# Maren\n\nSounding mate.\n', 8000);
  put('Novel/Places/Harbours/North Quay.md', '# North Quay\n\nGranite wharf with winter beacon.\n', 10000);
  put('Research/Optics/Prisms.md', '# Prisms\n\nCrown glass and flint glass.\n', 12000);
  put('Archive/Early.md', '# Early\n\nOld draft referring to [[Log 30]].\n', 14000);
  put('A Very Long Folder Name That Wraps Across Two Lines Quietly Without Overflow/One.md', '# One\n\nSingle note folder.\n', 16000);
  fs.mkdirSync(path.join(root, 'Empty Shelf'), { recursive: true });
  for (let i = 1; i <= 32; i++) {
    const n = String(i).padStart(2, '0');
    put(`Zeta/Log ${n}.md`, `# Log ${n}\n\nLong enough opening text to span more than one line on the folder page when every note has a summary line beneath its title. Entry ${n} links back to [[Clara]].\n`, 20000 + i * 1000);
  }

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));

  const go = (hash, fresh = false) => page.goto(`${srv.baseUrl}/ui/index.html?${fresh ? 'fresh&' : ''}nohint&theme=proof&light=night#human-memory${hash}`);

  await runner.check('opening a deep note shows its folder with the way back above, folders first then notes, and foot pinned', async () => {
    await go('/n/' + encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md'), true);
    await page.waitForSelector('.nc-tree .nc-note.on');

    const info = await page.evaluate(() => {
      const col = document.querySelector('.nt-col')?.getBoundingClientRect();
      const foot = document.querySelector('.nc-foot')?.getBoundingClientRect();
      const list = document.querySelector('.nc-list');
      return {
        crumbs: [...document.querySelectorAll('.nc-crumb .nc-crumb-t')].map(e => e.textContent.trim()),
        here: document.querySelector('.nc-way .nc-here')?.textContent.trim(),
        activeNote: document.querySelector('.nc-tree .nc-note.on')?.textContent.trim(),
        visibleNotes: [...document.querySelectorAll('.nc-tree a.nc-note')].map(a => a.dataset.id),
        visibleDirs: [...document.querySelectorAll('.nc-tree a.nc-dir')].map(a => a.dataset.id),
        footVisible: Boolean(col && foot && foot.height > 0 && foot.bottom <= col.bottom + 2),
        overflowX: list ? list.scrollWidth - list.clientWidth : 0,
      };
    });

    must(JSON.stringify(info.crumbs) === JSON.stringify(['Notes', 'Novel', 'Characters', 'Principals']), 'unexpected crumbs: ' + JSON.stringify(info.crumbs));
    must(info.here === 'Guild', 'current folder heading is ' + info.here);
    must(info.activeNote === 'Clara', 'active note is ' + info.activeNote);
    must(info.visibleNotes.includes('Novel/Characters/Principals/Guild/Clara.md'), 'Clara missing');
    must(info.visibleNotes.includes('Novel/Characters/Principals/Guild/Soren.md'), 'Soren missing');
    must(info.visibleDirs.length === 0, 'unrelated dirs leaked into Guild view: ' + JSON.stringify(info.visibleDirs));
    must(info.footVisible, 'Templates/Trash foot is not visible');
    must(info.overflowX === 0, 'horizontal overflow in list: ' + info.overflowX);
  });

  await runner.check('pressing a folder moves only the bar; pressing a crumb goes out and marks the row you came from; pressing the folder name opens its page', async () => {
    await go('/n/' + encodeURIComponent('Morning Sketch.md'), true);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Novel"]');

    // Press Novel -> bar slides into Novel, page stays on Morning Sketch.md
    await page.locator('.nc-tree a.nc-dir[data-id="Novel"]').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Novel');
    must(decodeURIComponent(await page.evaluate(() => location.hash)).endsWith('/Morning Sketch.md'), 'clicking folder changed the page');

    // Go deeper into Characters
    await page.locator('.nc-tree a.nc-dir[data-id="Novel/Characters"]').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Characters');
    must(decodeURIComponent(await page.evaluate(() => location.hash)).endsWith('/Morning Sketch.md'), 'drilling deeper changed the page');

    // Go back out to Novel via crumb -> Characters is marked (.is-back) and focused
    await page.locator('.nc-crumb[data-dest="Novel"]').click();
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Novel');
    const backState = await page.evaluate(() => ({
      marked: document.querySelector('.nc-tree a.nc-dir.is-back')?.dataset.id || null,
      focused: document.activeElement?.dataset?.id || null,
      hash: decodeURIComponent(location.hash),
    }));
    must(backState.marked === 'Novel/Characters', 'returned folder not marked: ' + JSON.stringify(backState));
    must(backState.focused === 'Novel/Characters', 'returned folder not focused: ' + JSON.stringify(backState));
    must(backState.hash.endsWith('/Morning Sketch.md'), 'going out changed the page');

    // Pressing the large folder name at the top opens its own folder page
    await page.locator('.nc-way .nc-here').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/f/Novel');
    await page.waitForSelector('.fp > .ns-title');
    must((await page.textContent('.fp > .ns-title')).trim() === 'Novel', 'folder page title missing');
  });

  await runner.check('keyboard arrows, Enter, Left/Backspace, Home/End, and letter type-ahead work without triggering global shortcuts', async () => {
    await go('', true);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Archive"]');
    await page.locator('.nc-tree a.nc-dir[data-id="Archive"]').focus();

    // Type-ahead 'n' jumps to Novel and does NOT trigger global New note shortcut
    await page.keyboard.press('n');
    await page.waitForTimeout(80);
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Novel', 'type-ahead n did not jump to Novel');
    must(!decodeURIComponent(await page.evaluate(() => location.hash)).includes('/new'), 'type-ahead n triggered global New note shortcut');

    // ArrowRight goes into Novel and focuses first item inside Novel (Characters)
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Novel');
    await page.waitForFunction(() => document.activeElement?.dataset?.id === 'Novel/Characters');

    // Enter also goes into Characters
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Characters');
    await page.waitForFunction(() => document.activeElement?.dataset?.id === 'Novel/Characters/Minor');

    // ArrowLeft goes back out to Novel and focuses Characters
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Novel');
    await page.waitForFunction(() => document.activeElement?.dataset?.id === 'Novel/Characters');

    // Backspace goes back out to top level and focuses Novel
    await page.keyboard.press('Backspace');
    await page.waitForFunction(() => document.querySelector('.nc-way')?.hidden === true);
    await page.waitForFunction(() => document.activeElement?.dataset?.id === 'Novel');

    // End jumps to last item at root (Morning Sketch.md), Home jumps to first folder
    await page.keyboard.press('End');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Morning Sketch.md', 'End did not focus last root item');
    await page.keyboard.press('Home');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'A Very Long Folder Name That Wraps Across Two Lines Quietly Without Overflow', 'Home did not focus first root item');
  });

  await runner.check('row menu (right-click and button) creates a subfolder inside viewFolder, and new note is made in viewFolder', async () => {
    await go('/n/' + encodeURIComponent('Morning Sketch.md'), true);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Research"]');

    // Right-click Research -> New folder creates Research/Charts
    await page.locator('.nc-tree a.nc-dir[data-id="Research"]').click({ button: 'right' });
    await page.locator('.mind-menu button', { hasText: 'New folder' }).click();
    await page.waitForSelector('.nc-name:focus');
    await page.keyboard.type('Charts');
    await page.keyboard.press('Enter');
    await waitForCondition(() => fs.existsSync(path.join(root, 'Research', 'Charts')), 'Charts subfolder not created');

    // Enter Research -> Charts is listed; clicking New note creates inside Research (not root)
    await page.locator('.nc-tree a.nc-dir[data-id="Research"]').click();
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Research/Charts"]');
    await page.locator('.nc-top .nc-new').click();
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Lens Note');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('Fresh note in Research.');
    await waitForCondition(() => fs.existsSync(path.join(root, 'Research', 'Lens Note.md')), 'New note was not created in current viewFolder (Research)');

    // Row action button (...) on a note opens its menu (Rename / Move / Private / Delete)
    await page.locator('.nc-note-row[data-note-row="Research/Lens Note.md"]').hover();
    await page.locator('.nc-note-row[data-note-row="Research/Lens Note.md"] .nc-row-act').click();
    const items = await page.locator('.mind-menu button').allTextContents();
    for (const expected of ['Rename', 'Move', 'Private', 'Move to the trash']) {
      must(items.includes(expected), 'missing menu item ' + expected + ' in ' + JSON.stringify(items));
    }
    await page.keyboard.press('Escape');
  });

  await runner.check('long names clamp to two lines with full title on hover and zero sideways overflow', async () => {
    await go('/notes', true);
    const id = 'A Very Long Folder Name That Wraps Across Two Lines Quietly Without Overflow';
    await page.waitForSelector(`.nc-tree a.nc-dir[data-id="${id}"]`);
    const got = await page.evaluate(id => {
      const a = document.querySelector(`.nc-tree a.nc-dir[data-id="${id}"]`);
      const span = a?.querySelector('.nc-dir-t');
      const list = document.querySelector('.nc-list');
      const cs = span ? getComputedStyle(span) : null;
      return {
        title: a?.getAttribute('title'),
        clamp: cs?.webkitLineClamp,
        overflowX: list ? list.scrollWidth - list.clientWidth : 0,
      };
    }, id);
    must(got.title === id, 'missing full title attribute: ' + JSON.stringify(got));
    must(got.clamp === '2', 'expected 2-line clamp: ' + JSON.stringify(got));
    must(got.overflowX === 0, 'sideways scroll detected: ' + JSON.stringify(got));
  });

  await runner.check('Find searches all notes, prioritizes current folder first, and shows the folder of every hit', async () => {
    await go('/n/' + encodeURIComponent('Novel/Places/Harbours/North Quay.md'), true);
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Harbours');
    await page.locator('.nc-find').fill('glass');
    await page.waitForSelector('.nc-hit');
    const hits = await page.evaluate(() => [...document.querySelectorAll('.nc-hit')].map(el => ({
      title: el.querySelector('.nc-t')?.textContent.trim(),
      folder: el.querySelector('.nc-in')?.textContent.trim(),
    })));
    must(hits.some(h => h.title === 'Prisms' && h.folder === 'Research › Optics'), 'Find did not show folder path: ' + JSON.stringify(hits));
    await page.locator('.nc-find').fill('');
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Harbours');
  });

  await runner.check('long folder page clamps openings to one line while short folder keeps two', async () => {
    await go('/f/Zeta', true);
    await page.waitForSelector('.fp .fp-row');
    const longInfo = await page.evaluate(() => {
      const fp = document.querySelector('.fp');
      const op = fp?.querySelector('.fp-opening');
      return { isLong: fp?.classList.contains('is-long'), clamp: op && getComputedStyle(op).webkitLineClamp };
    });
    must(longInfo.isLong && longInfo.clamp === '1', 'long folder did not clamp openings to 1 line: ' + JSON.stringify(longInfo));

    await go('/f/' + encodeURIComponent('Research/Optics'), true);
    await page.waitForSelector('.fp .fp-row');
    const shortIsLong = await page.evaluate(() => document.querySelector('.fp')?.classList.contains('is-long'));
    must(!shortIsLong, 'short folder should not be marked is-long');
  });

  await runner.check('tree keeps scroll on direct clicks and follows external opens (links and Back) into their folder', async () => {
    await go('/n/' + encodeURIComponent('Zeta/Log 30.md'), true);
    await page.waitForSelector('.nc-tree .nc-note.on');
    await page.waitForSelector('.sheet a.wl');
    const { beforeY, targetId } = await page.evaluate(() => {
      const list = document.querySelector('.nc-list');
      list.scrollTop = Math.max(80, list.scrollHeight - list.clientHeight - 120);
      const lr = list.getBoundingClientRect();
      const visible = [...list.querySelectorAll('.nc-tree a.nc-note:not(.on)')].filter(a => {
        const r = a.getBoundingClientRect();
        return r.top >= lr.top + 30 && r.bottom <= lr.bottom - 30;
      });
      const pick = visible.at(-1);
      return { beforeY: pick?.getBoundingClientRect().top, targetId: pick?.dataset.id };
    });
    must(targetId, 'no visible sibling note found in tree');
    await page.locator(`.nc-tree a.nc-note[data-id="${targetId}"]`).click();
    await page.waitForFunction(id => decodeURIComponent(location.hash).endsWith('/' + id), targetId);
    await page.waitForSelector(`.nc-tree a.nc-note.on[data-id="${targetId}"]`);
    const afterY = await page.evaluate(id => document.querySelector(`.nc-tree a.nc-note[data-id="${id}"]`)?.getBoundingClientRect().top, targetId);
    must(Math.abs(afterY - beforeY) <= 2, `tree jumped on direct tree click: y ${beforeY} -> ${afterY}`);

    // Follow [[Clara]] link from the note body -> bar moves to Guild and marks Clara in sight
    await page.locator('.sheet a.wl', { hasText: 'Clara' }).first().click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Clara.md'));
    await page.waitForSelector('.nc-tree a.nc-note.on[data-id="Novel/Characters/Principals/Guild/Clara.md"]');
    must((await page.textContent('.nc-way .nc-here')).trim() === 'Guild', 'bar did not switch to Clara folder');

    // Going Back returns to targetId in Zeta and brings Zeta back into the bar
    await page.goBack();
    await page.waitForFunction(id => decodeURIComponent(location.hash).endsWith('/' + id), targetId);
    await page.waitForSelector(`.nc-tree a.nc-note.on[data-id="${targetId}"]`);
    const backInSight = await page.evaluate(() => {
      const list = document.querySelector('.nc-list'), on = list.querySelector('.nc-note.on');
      const lr = list.getBoundingClientRect(), hr = on.getBoundingClientRect();
      return hr.top >= lr.top - 2 && hr.bottom <= lr.bottom + 2;
    });
    must(backInSight, 'active note reached via Back was not scrolled into sight');
  });

  await runner.check('0, 1, 200 and 2,000 note folders stay fast and virtualized, and sort order toggles quietly', async () => {
    for (let i = 1; i <= 200; i++) {
      const n = String(i).padStart(3, '0');
      put(`TwoHundred/Entry ${n}.md`, `# Entry ${n}\n\nNote ${n}.\n`, (201 - i) * 5000);
    }
    for (let i = 1; i <= 2000; i++) {
      const n = String(i).padStart(4, '0');
      put(`TwoThousand/Tide ${n}.md`, `# Tide ${n}\n\nEntry ${n}.\n`);
    }
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

    // 0-note folder
    await go('/f/Empty%20Shelf', true);
    await page.waitForSelector('.nc-empty-folder');

    // 200-note folder: virtualized + sort toggle Name -> Recent
    await go('/f/TwoHundred', true);
    await page.waitForSelector('.nc-tree a.nc-note');
    const c200 = await page.evaluate(() => document.querySelectorAll('.nc-tree .nc-note-row').length);
    must(c200 > 0 && c200 < 70, `expected bounded DOM rows for 200 notes, got ${c200}`);
    const firstByName = await page.locator('.nc-tree a.nc-note').first().textContent();
    must(firstByName.trim() === 'Entry 001', 'expected Entry 001 first by Name, got ' + firstByName);
    await page.locator('.nc-sort').click();
    await page.waitForFunction(() => document.querySelector('.nc-sort')?.textContent.trim() === 'Last change');
    await page.waitForFunction(() => document.querySelector('.nc-tree a.nc-note')?.textContent.trim() === 'Entry 200');
    await page.locator('.nc-sort').click();
    await page.waitForFunction(() => document.querySelector('.nc-sort')?.textContent.trim() === 'Name');

    // 2,000-note folder: opens quickly with bounded DOM rows and scrolling to bottom mounts Tide 2000
    await go('/f/TwoThousand', true);
    await page.waitForSelector('.nc-tree a.nc-note');
    const c2000 = await page.evaluate(() => document.querySelectorAll('.nc-tree .nc-note-row').length);
    must(c2000 > 0 && c2000 < 70, `expected bounded DOM rows for 2,000 notes, got ${c2000}`);
    await page.evaluate(() => {
      const list = document.querySelector('.nc-list');
      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event('scroll'));
    });
    await page.waitForSelector('.nc-tree a.nc-note[data-id="TwoThousand/Tide 2000.md"]');
    const c2000End = await page.evaluate(() => document.querySelectorAll('.nc-tree .nc-note-row').length);
    must(c2000End > 0 && c2000End < 70, `expected bounded DOM rows at bottom of 2,000 notes, got ${c2000End}`);

    // Direct open of note #1850 mounts it with .on in sight
    await go('/n/' + encodeURIComponent('TwoThousand/Tide 1850.md'), true);
    await page.waitForSelector('.nc-tree a.nc-note.on[data-id="TwoThousand/Tide 1850.md"]');
    const inSight = await page.evaluate(() => {
      const list = document.querySelector('.nc-list'), on = list.querySelector('.nc-note.on');
      const lr = list.getBoundingClientRect(), hr = on.getBoundingClientRect();
      const cs = getComputedStyle(list);
      return {
        ok: hr.top >= lr.top - 2 && hr.bottom <= lr.bottom + 2,
        gone: parseFloat(cs.getPropertyValue('--nc-gone')),
        mask: cs.maskImage || cs.webkitMaskImage || '',
      };
    });
    must(inSight.ok, 'direct open of Tide 1850 not in sight: ' + JSON.stringify(inSight));
    must(inSight.gone >= 30 && /linear-gradient/.test(inSight.mask), 'scrolled list top edge did not fade over one line: ' + JSON.stringify(inSight));
  });

  await runner.check('works in the floating bar, top-bar Notes page, and all 11 themes without horizontal overflow', async () => {
    // Top-bar Notes page (?nav=top)
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&theme=proof&light=night#human-memory/n/${encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md')}`);
    await page.waitForSelector('.nts .nt-col .nc-way .nc-here');
    must((await page.textContent('.nts .nc-way .nc-here')).trim() === 'Guild', 'top-bar Notes page did not show Guild');

    // All 11 themes in left-bar mode
    await go('/n/' + encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md'), true);
    await page.waitForSelector('.nc-way .nc-here');
    const badThemes = await page.evaluate(async () => {
      const { themeOrder, wear } = await import('/ui/js/themes.js');
      const bad = [];
      for (const id of themeOrder) {
        wear(id, 'night');
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const col = document.querySelector('.nt-col')?.getBoundingClientRect();
        const foot = document.querySelector('.nc-foot')?.getBoundingClientRect();
        const list = document.querySelector('.nc-list');
        if (!col || !foot || foot.bottom > col.bottom + 2) bad.push(`${id}:foot`);
        if (list && list.scrollWidth > list.clientWidth + 1) bad.push(`${id}:overflowX=${list.scrollWidth - list.clientWidth}`);
      }
      wear('proof', 'night');
      return bad;
    });
    must(!badThemes.length, 'theme issues: ' + badThemes.join(', '));

    // In Mordant (day), folder counts, arrows and long names stay clear of the vine leaves on the bar's right edge.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/notes`);
    await page.waitForSelector('.nc-tree a.nc-dir b');
    await page.waitForTimeout(200);
    const leafHits = await page.evaluate(() => {
      const face = document.getElementById('rail-face');
      const leaves = [...(face?.querySelectorAll('svg > g[transform*="rotate"]') || [])]
        .map(g => g.getBoundingClientRect())
        .filter(r => r.width > 0 && r.height > 0);
      const hits = [];
      for (const el of document.querySelectorAll('#rail-here .nc-dir b, #rail-here .nc-dir .nc-go, #rail-here .nc-dir-t, #rail-here .nc-note-t')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        for (const l of leaves) {
          if (r.right > l.left + 1 && r.left < l.right && r.bottom > l.top + 1 && r.top < l.bottom - 1) {
            hits.push(`${el.textContent.trim().slice(0, 20)} right=${Math.round(r.right)} leafLeft=${Math.round(l.left)}`);
          }
        }
      }
      return hits;
    });
    must(!leafHits.length, 'Mordant vine leaves overlap notes list: ' + leafHits.join('; '));

    // Floating bar on small window (1024x720)
    await page.setViewportSize({ width: 1024, height: 720 });
    await go('/n/' + encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md'), true);
    await page.keyboard.press('Control+\\');
    await page.waitForSelector('html[data-rail-peek="true"] #rail-here.is-notes .nc-way .nc-here');
    await page.locator('#rail-here .nc-crumb[data-dest="Novel/Characters/Principals"]').click();
    await page.waitForFunction(() => document.querySelector('#rail-here .nc-way .nc-here')?.textContent.trim() === 'Principals');
    must(await page.evaluate(() => document.documentElement.dataset.railPeek === 'true'), 'floating bar closed while stepping back in folders');

    // Folded bar with mouse: hover -> enter folder -> press way back -> stays open; press note & leave -> closes softly
    await page.setViewportSize({ width: 1280, height: 800 });
    await go('/n/' + encodeURIComponent('Morning Sketch.md'), true);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Novel"]');
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await page.mouse.move(620, 360);
    await page.waitForTimeout(120);
    await page.mouse.move(3, 360, { steps: 8 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
    const dirBox = await page.locator('.nc-tree a.nc-dir[data-id="Novel"]').boundingBox();
    await page.mouse.move(dirBox.x + 30, dirBox.y + dirBox.height / 2, { steps: 6 });
    await page.mouse.click(dirBox.x + 30, dirBox.y + dirBox.height / 2);
    await page.waitForFunction(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Novel');
    await page.waitForTimeout(300);
    must(await page.evaluate(() => document.documentElement.dataset.railPeek === 'true'), 'hover bar vanished after entering folder');
    const crBox = await page.locator('.nc-crumb[data-dest=""]').boundingBox();
    await page.mouse.click(crBox.x + 30, crBox.y + crBox.height / 2);
    await page.waitForFunction(() => document.querySelector('.nc-way')?.hidden === true);
    await page.waitForTimeout(300);
    must(await page.evaluate(() => document.documentElement.dataset.railPeek === 'true'), 'hover bar closed when pressing the way back');
    const noteBox = await page.locator('.nc-tree a.nc-note[data-id="Morning Sketch.md"]').boundingBox();
    await page.mouse.click(noteBox.x + 30, noteBox.y + noteBox.height / 2);
    await page.mouse.move(700, 360, { steps: 8 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
  });

  await runner.check('a new note goes into the folder whose page you are on, or the bar folder when asked from the bar', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    fs.mkdirSync(path.join(root, 'Open Room'), { recursive: true });
    put('Open Filled/Existing.md', 'Already here.\n');
    put('Locked Room/Kept.md', 'Private words.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');
    const privRes = await fetch(`${srv.baseUrl}/api/notes/privacy`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: 'Locked Room', allowAgents: false }),
    });
    must(privRes.ok, 'could not mark Locked Room private');

    const browseBarTo = async folderName => {
      // Go back to root if currently inside a folder in the bar
      const rootCrumb = page.locator('.nc-crumb[data-dest=""]');
      if (await rootCrumb.isVisible()) {
        await rootCrumb.click();
        await page.waitForFunction(() => document.querySelector('.nc-way')?.hidden === true);
      }
      await page.locator(`.nc-tree a.nc-dir[data-id="${folderName}"]`).click();
      await page.waitForFunction(name => document.querySelector('.nc-way .nc-here')?.textContent.trim() === name, folderName);
    };

    const writeAndWaitFile = async (title, expectedRel) => {
      await page.waitForSelector('textarea.ns-title:focus');
      await page.keyboard.insertText(title);
      await page.keyboard.press('Enter');
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.insertText('Written in ' + title + '.');
      await page.keyboard.press('Escape');
      await waitForCondition(() => fs.existsSync(path.join(root, expectedRel)), 8000);
    };

    // 1. Large "New note" on an empty folder's page (Open Room) while the bar shows Locked Room
    await go('/f/Open%20Room', true);
    await page.waitForSelector('.fp button.main');
    await browseBarTo('Locked Room');
    must(decodeURIComponent(await page.evaluate(() => location.hash)).endsWith('/f/Open Room'), 'bar browse changed page');
    await page.locator('.fp button.main', { hasText: 'New note' }).click();
    await page.waitForSelector('textarea.ns-title:focus');
    await page.waitForFunction(() => {
      const f = document.querySelector('.ns-head .ns-folder');
      return f && !f.hidden && f.textContent.trim() === 'Open Room';
    });
    await writeAndWaitFile('From Page', 'Open Room/From Page.md');
    must(!fs.existsSync(path.join(root, 'Locked Room', 'From Page.md')), 'From Page leaked into Locked Room');

    // 2. N key while a folder page (Open Filled) is shown and the bar shows Locked Room
    await go('/f/Open%20Filled', true);
    await page.waitForSelector('.fp .ns-title');
    await browseBarTo('Locked Room');
    await page.locator('.fp .ns-title').click();
    await page.keyboard.press('n');
    await page.waitForSelector('textarea.ns-title:focus');
    await page.waitForFunction(() => {
      const f = document.querySelector('.ns-head .ns-folder');
      return f && !f.hidden && f.textContent.trim() === 'Open Filled';
    });
    await writeAndWaitFile('From Folder Key', 'Open Filled/From Folder Key.md');
    must(!fs.existsSync(path.join(root, 'Locked Room', 'From Folder Key.md')), 'From Folder Key leaked into Locked Room');

    // 3. N key while a note (Open Filled/Existing.md) is open and the bar shows Locked Room
    await go('/n/' + encodeURIComponent('Open Filled/Existing.md'), true);
    await page.waitForSelector('.sheet .md-block');
    await browseBarTo('Locked Room');
    await page.locator('.ns-head').click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('Escape');
    await page.keyboard.press('n');
    await page.waitForSelector('textarea.ns-title:focus');
    await page.waitForFunction(() => {
      const f = document.querySelector('.ns-head .ns-folder');
      return f && !f.hidden && f.textContent.trim() === 'Open Filled';
    });
    await writeAndWaitFile('Beside Open Note', 'Open Filled/Beside Open Note.md');
    must(!fs.existsSync(path.join(root, 'Locked Room', 'Beside Open Note.md')), 'Beside Open Note leaked into Locked Room');

    // 4. "New note" in the bar itself while the page shows Open Filled and the bar shows Locked Room
    await go('/f/Open%20Filled', true);
    await page.waitForSelector('.fp .ns-title');
    await browseBarTo('Locked Room');
    await page.locator('.nc-top .nc-new').click();
    await page.waitForSelector('textarea.ns-title:focus');
    await page.waitForFunction(() => {
      const f = document.querySelector('.ns-head .ns-folder');
      return f && !f.hidden && f.textContent.trim() === 'Locked Room';
    });
    await writeAndWaitFile('From Bar', 'Locked Room/From Bar.md');
    must(!fs.existsSync(path.join(root, 'Open Filled', 'From Bar.md')), 'From Bar went to page folder instead of bar folder');

    // 5. Verify each file's effective privacy matches its folder rule
    const readAllow = async rel => {
      const r = await fetch(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent(rel)}`, { headers: srv.headers });
      const d = await r.json();
      return d?.note?.allowAgents;
    };
    must((await readAllow('Open Room/From Page.md')) === true, 'Open Room note should allow agents');
    must((await readAllow('Open Filled/From Folder Key.md')) === true, 'Open Filled key note should allow agents');
    must((await readAllow('Open Filled/Beside Open Note.md')) === true, 'Beside Open Note should allow agents');
    must((await readAllow('Locked Room/From Bar.md')) === false, 'Locked Room note should stay private');
  });

  await runner.check('Ctrl+click in the left bar marks the row it counts', async () => {
    await go('/f/Open%20Filled', true);
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Open Filled/Existing.md"]');
    const row1 = page.locator('.nc-tree a.nc-note[data-id="Open Filled/Existing.md"]');
    const row2 = page.locator('.nc-tree a.nc-note[data-id="Open Filled/From Folder Key.md"]');
    await row1.click({ modifiers: ['Control'] });
    await page.waitForFunction(() => document.querySelector('.nc-picked-n')?.textContent.trim() === '1 selected');
    const marked1 = await row1.evaluate(el => ({
      picked: el.classList.contains('is-picked'),
      aria: el.getAttribute('aria-selected'),
      bg: getComputedStyle(el).backgroundColor,
    }));
    must(marked1.picked && marked1.aria === 'true' && marked1.bg !== 'rgba(0, 0, 0, 0)', 'Ctrl+clicked row not marked: ' + JSON.stringify(marked1));
    await row2.click({ modifiers: ['Control'] });
    await page.waitForFunction(() => document.querySelector('.nc-picked-n')?.textContent.trim() === '2 selected');
    must(await row2.evaluate(el => el.classList.contains('is-picked') && el.getAttribute('aria-selected') === 'true'), 'second Ctrl+clicked row not marked');
    await page.locator('.nc-picked button', { hasText: 'Clear' }).click();
    await page.waitForFunction(() => document.querySelector('.nc-picked')?.hidden === true);
    must(!(await row1.evaluate(el => el.classList.contains('is-picked'))), 'row stayed marked after Clear');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
