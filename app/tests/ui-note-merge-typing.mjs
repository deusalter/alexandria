#!/usr/bin/env node
// Unit + UI test: Server-side changes to an open note (rename with heading, rewritten links when another note moves,
// two renames in a row, box ticked elsewhere) merge with unsaved typing without splitting the note; only genuine
// edits to the same words create a second version.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mergeText } from '../ui/js/mind/merge.js';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };

// Deterministic PRNG for reproducible 10..400 ms typing timings (override with SEED env var if desired).
const SEED = Number(process.env.SEED) || 20261229;
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
const rng = makeRng(SEED);
const randDelay = (lo = 10, hi = 400) => lo + Math.floor(rng() * (hi - lo + 1));

// ---------- Unit tests for mergeText ----------
await runner.check('mergeText merges non-overlapping edits cleanly and preserves line endings and caret shift', () => {
  // Heading renamed while typing at end of body
  const r1 = mergeText('# Winter Notes\n\nCold air.', '# Spring Notes\n\nCold air.', '# Winter Notes\n\nCold air. Warm sun.');
  assert.equal(r1?.text, '# Spring Notes\n\nCold air. Warm sun.');
  assert.equal(r1.shift('# Winter Notes\n\nCold air. Warm sun.'.length), '# Spring Notes\n\nCold air. Warm sun.'.length);

  // Heading renamed with length change + CRLF preserved
  const r2 = mergeText('# Winter\r\n\r\nCold air.\r\n', '# Long Autumn\r\n\r\nCold air.\r\n', '# Winter\r\n\r\nCold air. Crisp.\r\n');
  assert.equal(r2?.text, '# Long Autumn\r\n\r\nCold air. Crisp.\r\n');
  assert.equal(r2.shift('# Winter\n\nCold air. Crisp.'.length), '# Long Autumn\n\nCold air. Crisp.'.length);

  // Heading-only note (no body yet) renamed while user presses Enter and types a body
  const r3 = mergeText('# Winter Notes', '# Spring Notes', '# Winter Notes\n\nCold air.');
  assert.equal(r3?.text, '# Spring Notes\n\nCold air.');

  // Link rewritten on another line while typing
  const r4 = mergeText('See [[Winter]].\n\nNotes:', 'See [[Spring]].\n\nNotes:', 'See [[Winter]].\n\nNotes: steady rain.');
  assert.equal(r4?.text, 'See [[Spring]].\n\nNotes: steady rain.');

  // Link rewritten on the SAME line while typing at the end
  const r5 = mergeText('See [[Winter]] today.', 'See [[Spring Notes]] today.', 'See [[Winter]] today. More.');
  assert.equal(r5?.text, 'See [[Spring Notes]] today. More.');
  assert.equal(r5.shift('See [[Winter]] today. More.'.length), 'See [[Spring Notes]] today. More.'.length);

  // Link alone on a line rewritten while typing right after it
  const r6 = mergeText('[[Winter]]', '[[Spring]]', '[[Winter]] is here');
  assert.equal(r6?.text, '[[Spring]] is here');

  // Checkbox ticked on another line and on the same line
  const r7 = mergeText('- [ ] Milk\n- [ ] Bread', '- [x] Milk\n- [ ] Bread', '- [ ] Milk\n- [ ] Bread and butter');
  assert.equal(r7?.text, '- [x] Milk\n- [ ] Bread and butter');
  const r8 = mergeText('- [ ] Milk', '- [x] Milk', '- [ ] Milk today');
  assert.equal(r8?.text, '- [x] Milk today');
});

await runner.check('mergeText returns null when both sides really changed the same words', () => {
  // Whole paragraph replaced elsewhere while typing at end (matches ui-saved-while-writing)
  assert.equal(mergeText('The quay was empty.\n', 'From elsewhere.\n', 'The quay was empty. lantern \n'), null);
  // Whole paragraph replaced elsewhere while typing at start (matches ui-notes)
  assert.equal(mergeText('Beans went in by the wall.\n', 'From another computer.\n', 'Broad Beans went in by the wall.\n'), null);
  // Both edited prose in the same sentence/line -> conflict (never mash two prose edits together)
  assert.equal(
    mergeText(
      'The very much second one, said the other.\n',
      'The very much second one, said a third.\n',
      'The very much later second one, said the other.\n',
    ),
    null,
  );
  // Both edited the same heading phrase
  assert.equal(mergeText('# Winter Notes\n\nCold.', '# Spring Notes\n\nCold.', '# Winter Garden\n\nCold.'), null);
  // Both inserted different text at the exact same spot
  assert.equal(mergeText('Cold air.', 'Cold air. Wind.', 'Cold air. Frost.'), null);
  // File emptied on disk while user typed
  assert.equal(mergeText('Cold air.', '', 'Cold air. Warm.'), null);
  // Identical sections swapped by another program while typing in one -> keep both versions
  const tmplBase = '## Morning\n- \n- \n\n## Evening\n- \n- \n\n## Notes\nUnique line.';
  const tmplSwap = '## Evening\n- \n- \n\n## Morning\n- \n- \n\n## Notes\nUnique line.';
  assert.equal(mergeText(tmplBase, tmplSwap, tmplBase.replace('## Morning\n- ', '## Morning\n- coffee')), null);
  assert.equal(mergeText(tmplBase, tmplSwap, tmplBase.replace('## Evening\n- ', '## Evening\n- tea')), null);
  // Plain-label identical sections swapped while typing in one -> keep both versions
  const plainBase = 'Morning:\n- \n- \n\nEvening:\n- \n- \n';
  const plainSwap = 'Evening:\n- \n- \n\nMorning:\n- \n- \n';
  assert.equal(mergeText(plainBase, plainSwap, plainBase.replace('Morning:\n- ', 'Morning:\n- coffee')), null);
  // Typing in an unrelated unique section still merges when earlier sections are swapped
  const unrelated = mergeText(tmplBase, tmplSwap, tmplBase + ' Added.');
  assert.equal(unrelated?.text, tmplSwap + ' Added.');
});

// ---------- Browser tests ----------
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };
  const has = rel => fs.existsSync(path.join(root, rel));
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const listDir = (folder = '') => {
    const abs = folder ? path.join(root, folder) : root;
    return fs.existsSync(abs) ? fs.readdirSync(abs).filter(f => f.endsWith('.md')).sort() : [];
  };
  const apiCall = async (method, url, body) => {
    const r = await fetch(srv.baseUrl + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, ...(await r.json()) };
  };

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain {
      constructor(...a) { super(...a); this.addEventListener('ready', () => { window.__sseReady = true; }); }
    };
  });

  const openNote = async (page, rel) => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${encodeURIComponent(rel).replace(/%2F/g, '/')}`);
    await page.waitForSelector('textarea.ns-title');
    await page.waitForFunction(() => document.querySelectorAll('.sheet .md-block').length > 0);
  };

  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('typing 50 ms after renaming Winter Notes keeps one file, updates heading and heading links, and Step back restores all together', async () => {
    put('Review/Winter Notes.md', '# Winter Notes\n\nCold air.\n\nBack to [[#Winter Notes]].\n');
    put('Review/Index.md', 'See [[Winter Notes#Winter Notes]] and [[Winter Notes#Winter Notes|top]].\n');
    must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'tree sync failed');

    await openNote(page, 'Review/Winter Notes.md');
    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Spring Notes');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(50);
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type(' Warm sun.');

    await waitForCondition(
      () => has('Review/Spring Notes.md') && read('Review/Spring Notes.md').includes('Warm sun.'),
      'Spring Notes did not save typed words',
    );
    await page.waitForTimeout(400);
    const filesAfter = listDir('Review');
    must(filesAfter.length === 2 && filesAfter.includes('Spring Notes.md') && filesAfter.includes('Index.md'), `unexpected files after rename: ${JSON.stringify(filesAfter)}`);
    const bodyNow = read('Review/Spring Notes.md');
    must(bodyNow.startsWith('# Spring Notes\n\nCold air. Warm sun.'), `wrong body after rename: ${JSON.stringify(bodyNow)}`);
    must(bodyNow.includes('[[#Spring Notes]]'), `self heading link did not follow: ${JSON.stringify(bodyNow)}`);
    must(
      read('Review/Index.md') === 'See [[Spring Notes#Spring Notes]] and [[Spring Notes#Spring Notes|top]].\n',
      `incoming heading links did not follow: ${JSON.stringify(read('Review/Index.md'))}`,
    );

    // One Step back takes heading, links, and filename back together while preserving the typed words.
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Review/Winter Notes.md') && !has('Review/Spring Notes.md'), 'Step back did not restore Winter Notes.md');
    await waitForCondition(
      () => read('Review/Winter Notes.md').startsWith('# Winter Notes\n\nCold air. Warm sun.') && read('Review/Winter Notes.md').includes('[[#Winter Notes]]'),
      `Step back did not restore heading/self-link with typed words: ${JSON.stringify(read('Review/Winter Notes.md'))}`,
    );
    must(
      read('Review/Index.md') === 'See [[Winter Notes#Winter Notes]] and [[Winter Notes#Winter Notes|top]].\n',
      `Step back did not restore incoming heading links: ${JSON.stringify(read('Review/Index.md'))}`,
    );
    must(listDir('Review').length === 2, `extra files after Step back: ${JSON.stringify(listDir('Review'))}`);
  });

  await runner.check(`random typing (10..400 ms after, fast and slow server) on rename with heading leaves one file with every typed word [seed=${SEED}]`, async () => {
    for (const [label, serverDelay] of [['fast', 0], ['slow', 260], ['fast-2', 0], ['slow-2', 320]]) {
      const folder = `Ren-${label}`;
      put(`${folder}/Old ${label}.md`, `# Old ${label}\n\nBase line.\n`);
      must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');
      await openNote(page, `${folder}/Old ${label}.md`);

      if (serverDelay > 0) {
        await page.route('**/api/notes/**', async route => {
          if (['POST', 'PUT'].includes(route.request().method())) {
            await new Promise(r => setTimeout(r, serverDelay));
          }
          await route.continue();
        });
      }
      try {
        const waitMs = randDelay(10, 400);
        const tokenA = `wordA_${label}`;
        const tokenB = `wordB_${label}`;
        await page.click('textarea.ns-title');
        await page.keyboard.press('Control+a');
        await page.keyboard.type(`New ${label}`);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(waitMs);
        await page.waitForSelector('.md-edit:focus');
        await page.keyboard.type(` ${tokenA}`);
        await page.waitForTimeout(randDelay(10, 200));
        await page.keyboard.type(` ${tokenB}`);

        await waitForCondition(
          () => has(`${folder}/New ${label}.md`) && read(`${folder}/New ${label}.md`).includes(tokenB),
          `${label} (delay=${waitMs}ms): typed words did not reach New ${label}.md`,
        );
        await page.waitForTimeout(serverDelay + 250);
        const files = listDir(folder);
        must(files.length === 1 && files[0] === `New ${label}.md`, `${label} (delay=${waitMs}ms): expected 1 file, got ${JSON.stringify(files)}`);
        const finalText = read(`${folder}/New ${label}.md`);
        must(finalText.startsWith(`# New ${label}\n`), `${label}: heading not updated: ${JSON.stringify(finalText)}`);
        must(finalText.includes(tokenA) && finalText.includes(tokenB), `${label}: missing typed words in ${JSON.stringify(finalText)}`);
      } finally {
        if (serverDelay > 0) await page.unroute('**/api/notes/**');
      }
    }
  });

  await runner.check(`random typing (10..400 ms after, fast and slow server) during move of a linked note leaves one file with updated link and every typed word [seed=${SEED}]`, async () => {
    for (const [label, serverDelay, sameLine] of [['fast-sep', 0, false], ['slow-sep', 260, false], ['fast-same', 0, true], ['slow-same', 260, true]]) {
      const folder = `Link-${label}`;
      put(`${folder}/Target ${label}.md`, `# Target ${label}\n\nLinked page.\n`);
      put(
        `${folder}/Open ${label}.md`,
        sameLine
          ? `See [[Target ${label}]] on this line.`
          : `See [[Target ${label}]] above.\n\nDrafting here.`,
      );
      must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');
      await openNote(page, `${folder}/Open ${label}.md`);
      await page.waitForFunction(() => window.__sseReady);

      if (serverDelay > 0) {
        await page.route('**/api/notes/file*', async route => {
          if (route.request().method() === 'PUT') await new Promise(r => setTimeout(r, serverDelay));
          await route.continue();
        });
      }
      try {
        const block = sameLine ? page.locator('.sheet .md-block').first() : page.locator('.sheet .md-block').last();
        await block.click();
        await page.waitForSelector('.md-edit:focus');
        await page.keyboard.press('End');

        const token1 = `beforeMove_${label}`;
        const token2 = `afterMove_${label}`;
        await page.keyboard.type(` ${token1}`);
        // Trigger server-side rename of the linked note while user has unsaved typing in the open note!
        const moveDone = apiCall('POST', '/api/notes/move', {
          from: `${folder}/Target ${label}.md`,
          to: `${folder}/Moved ${label}.md`,
          updateLinks: true,
        });
        const waitMs = randDelay(10, 400);
        await page.waitForTimeout(waitMs);
        await page.keyboard.type(` ${token2}`);
        const res = await moveDone;
        must(res.status === 200, `move failed: ${JSON.stringify(res)}`);

        await waitForCondition(
          () => {
            const t = read(`${folder}/Open ${label}.md`);
            return t.includes(`[[Moved ${label}]]`) && t.includes(token1) && t.includes(token2);
          },
          `${label} (delay=${waitMs}ms): Open note did not converge: ${JSON.stringify(read(`${folder}/Open ${label}.md`))}`,
        );
        await page.waitForTimeout(serverDelay + 250);
        const files = listDir(folder);
        must(
          files.length === 2 && files.includes(`Open ${label}.md`) && files.includes(`Moved ${label}.md`),
          `${label} (delay=${waitMs}ms): expected 2 files (no split), got ${JSON.stringify(files)}`,
        );
      } finally {
        if (serverDelay > 0) await page.unroute('**/api/notes/file*');
      }
    }
  });

  await runner.check(`random typing (10..400 ms after, fast and slow server) across two renames in a row leaves one file with every typed word [seed=${SEED}]`, async () => {
    for (const [label, serverDelay] of [['fast', 0], ['slow', 260]]) {
      const folder = `Twice-${label}`;
      put(`${folder}/First ${label}.md`, `# First ${label}\n\nStart line.\n`);
      must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');
      await openNote(page, `${folder}/First ${label}.md`);

      if (serverDelay > 0) {
        await page.route('**/api/notes/**', async route => {
          if (['POST', 'PUT'].includes(route.request().method())) {
            await new Promise(r => setTimeout(r, serverDelay));
          }
          await route.continue();
        });
      }
      try {
        const w1 = `stepOne_${label}`;
        const w2 = `stepTwo_${label}`;
        const d1 = randDelay(10, 400);
        const d2 = randDelay(10, 400);

        // First rename + random-delay typing
        await page.click('textarea.ns-title');
        await page.keyboard.press('Control+a');
        await page.keyboard.type(`Second ${label}`);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(d1);
        await page.waitForSelector('.md-edit:focus');
        await page.keyboard.type(` ${w1}`);

        // Second rename immediately after + random-delay typing
        await page.click('textarea.ns-title');
        await page.keyboard.press('Control+a');
        await page.keyboard.type(`Third ${label}`);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(d2);
        await page.waitForSelector('.md-edit:focus');
        await page.keyboard.type(` ${w2}`);

        await waitForCondition(
          () => has(`${folder}/Third ${label}.md`) && read(`${folder}/Third ${label}.md`).includes(w2),
          `${label} (d1=${d1}, d2=${d2}): Third ${label}.md missing typed words`,
        );
        await page.waitForTimeout(serverDelay + 350);
        const files = listDir(folder);
        must(files.length === 1 && files[0] === `Third ${label}.md`, `${label} (d1=${d1}, d2=${d2}): expected 1 file, got ${JSON.stringify(files)}`);
        const text = read(`${folder}/Third ${label}.md`);
        must(text.startsWith(`# Third ${label}\n`), `${label}: heading mismatch: ${JSON.stringify(text)}`);
        must(text.includes(w1) && text.includes(w2), `${label}: lost words in ${JSON.stringify(text)}`);
      } finally {
        if (serverDelay > 0) await page.unroute('**/api/notes/**');
      }
    }
  });

  await runner.check('a box ticked elsewhere on the note merges with typing without splitting, while editing the same words keeps both versions', async () => {
    put('Class/Tasks.md', '- [ ] Water plants\n\nJournal line.\n');
    put('Class/Overlap.md', 'Original sentence here.\n');
    must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');

    // Non-overlapping server change (checkbox ticked elsewhere) merges cleanly into one file
    await openNote(page, 'Class/Tasks.md');
    await page.waitForFunction(() => window.__sseReady);
    await page.locator('.sheet .md-block').last().click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed part one.');
    const cur = (await apiCall('GET', '/api/notes/file?path=Class/Tasks.md')).note;
    const ticked = await apiCall('PUT', '/api/notes/file', {
      path: 'Class/Tasks.md',
      content: cur.content.replace('- [ ] Water plants', '- [x] Water plants'),
      expectedRev: cur.rev,
    });
    must(ticked.status === 200, 'tick PUT failed');
    await page.waitForTimeout(80);
    await page.keyboard.type(' Typed part two.');

    await waitForCondition(
      () => {
        const t = read('Class/Tasks.md');
        return t.includes('- [x] Water plants') && t.includes('Typed part one.') && t.includes('Typed part two.');
      },
      `Tasks.md did not merge box tick + typing: ${JSON.stringify(read('Class/Tasks.md'))}`,
    );
    await page.waitForTimeout(300);
    must(listDir('Class').filter(f => f.startsWith('Tasks')).length === 1, `Tasks split into ${JSON.stringify(listDir('Class'))}`);

    // Genuine overlapping change to the same words still keeps both versions
    await openNote(page, 'Class/Overlap.md');
    await page.locator('.sheet .md-block').first().click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' Mine.');
    put('Class/Overlap.md', 'Completely different words from elsewhere.\n');
    await page.waitForFunction(() => /yours, /.test(decodeURIComponent(location.hash)));
    must(read('Class/Overlap.md') === 'Completely different words from elsewhere.\n', 'server words overwritten');
    const copies = listDir('Class').filter(f => f.startsWith('Overlap (yours'));
    must(copies.length === 1 && read(`Class/${copies[0]}`).includes('Mine.'), `expected conflict copy with Mine., got ${JSON.stringify(copies)}`);
  });

  await runner.check('caret on a blank line after Enter stays on its own new line when the paragraph above changes externally (single/double Enter, with/without paragraph below, unsaved/saved)', async () => {
    const cases = [
      { name: 'end-double-unsaved', body: 'Intro.\n\nFirst [[Aa]] para.', enters: 2, savedFirst: false, want: 'Intro.\n\nFirst [[Changed]] para.\n\nNEW' },
      { name: 'end-single-unsaved', body: 'Intro.\n\nFirst [[Aa]] para.', enters: 1, savedFirst: false, want: 'Intro.\n\nFirst [[Changed]] para.\nNEW' },
      { name: 'end-double-saved', body: 'Intro.\n\nFirst [[Aa]] para.', enters: 2, savedFirst: true, want: 'Intro.\n\nFirst [[Changed]] para.\n\nNEW' },
      { name: 'end-single-saved', body: 'Intro.\n\nFirst [[Aa]] para.', enters: 1, savedFirst: true, want: 'Intro.\n\nFirst [[Changed]] para.\nNEW' },
      { name: 'mid-double-unsaved', body: 'Intro.\n\nFirst [[Aa]] para.\n\nSecond.', enters: 2, savedFirst: false, want: 'Intro.\n\nFirst [[Changed]] para.\n\nNEW\n\nSecond.' },
      { name: 'mid-single-unsaved', body: 'Intro.\n\nFirst [[Aa]] para.\n\nSecond.', enters: 1, savedFirst: false, want: 'Intro.\n\nFirst [[Changed]] para.\nNEW\n\nSecond.' },
      { name: 'mid-double-saved', body: 'Intro.\n\nFirst [[Aa]] para.\n\nSecond.', enters: 2, savedFirst: true, want: 'Intro.\n\nFirst [[Changed]] para.\n\nNEW\n\nSecond.' },
      { name: 'mid-single-saved', body: 'Intro.\n\nFirst [[Aa]] para.\n\nSecond.', enters: 1, savedFirst: true, want: 'Intro.\n\nFirst [[Changed]] para.\nNEW\n\nSecond.' },
    ];
    for (const c of cases) {
      const folder = `Blank-${c.name}`;
      const rel = `${folder}/Note.md`;
      put(rel, c.body);
      must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');
      await openNote(page, rel);
      await page.waitForFunction(() => window.__sseReady);

      // Click the `First [[Aa]] para.` block (index 1, after `Intro.`), press End, then Enter once or twice.
      await page.locator('.sheet .md-block').nth(1).click();
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.press('End');
      for (let k = 0; k < c.enters; k++) await page.keyboard.press('Enter');

      if (c.savedFirst) {
        // Wait until the Enter(s) have actually been written to disk before the external change arrives.
        await waitForCondition(() => read(rel) !== c.body, `${c.name}: Enter was never saved to disk`);
      }

      // Another program changes `[[Aa]]` to `[[Changed]]` directly on disk (preserving whatever is on disk).
      const onDisk = read(rel);
      put(rel, onDisk.replace('[[Aa]]', '[[Changed]]'));

      // Wait until the open page adopts the external change (`First [[Changed]] para.` visible in the sheet).
      await page.waitForFunction(() => (document.querySelector('.sheet')?.textContent || '').includes('Changed'), null, { timeout: 8000 });
      await page.waitForTimeout(120);
      await page.keyboard.type('NEW');

      await waitForCondition(
        () => read(rel).includes('NEW'),
        `${c.name}: NEW was never saved; disk=${JSON.stringify(read(rel))}`,
      );
      await page.waitForTimeout(250);
      const got = read(rel);
      assert.equal(got, c.want, `${c.name}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`);
      const files = listDir(folder);
      must(files.length === 1 && files[0] === 'Note.md', `${c.name}: expected 1 file, got ${JSON.stringify(files)}`);
    }
  });

  await runner.check('Step back after cross-paragraph cut + typing restores both paragraphs whole, and tells you when an outside edit kept both versions', async () => {
    const start = 'Morning came over the quay and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats came back. The lamps were lit.';
    put('Quay.md', start);
    must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');
    await openNote(page, 'Quay.md');

    // Select from before "and the boats went out" to before "came back" and delete.
    await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const find = needle => {
        const w = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.data.indexOf(needle);
          if (i >= 0) return [n, i];
        }
        return null;
      };
      const [n1, o1] = find('and the boats went out');
      const [n2, o2] = find('came back');
      sheet.focus();
      getSelection().setBaseAndExtent(n1, o1, n2, o2);
    });
    await page.keyboard.press('Delete');
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.press('End');
    await page.keyboard.type(' Then rain.');
    await page.waitForTimeout(150);
    await page.locator('#toast button', { hasText: 'Step back' }).click();

    const want = 'Morning came over the quay and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats came back. The lamps were lit. Then rain.';
    await waitForCondition(
      () => read('Quay.md') === want,
      `Step back did not restore both paragraphs whole: ${JSON.stringify(read('Quay.md'))}`,
    );

    // Now cut again, wait for cut to save, type on the joined line while outside changes the same line before save,
    // then press Step back: both versions are kept and the toast says so.
    put('QuayOutside.md', start);
    must((await apiCall('GET', '/api/notes/tree?sync=1')).status === 200, 'sync failed');
    await openNote(page, 'QuayOutside.md');
    await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const find = needle => {
        const w = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.data.indexOf(needle);
          if (i >= 0) return [n, i];
        }
        return null;
      };
      const [n1, o1] = find('and the boats went out');
      const [n2, o2] = find('came back');
      sheet.focus();
      getSelection().setBaseAndExtent(n1, o1, n2, o2);
    });
    await page.keyboard.press('Delete');
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 8000 });
    await waitForCondition(() => !read('QuayOutside.md').includes('keeper slept'), 'cut was not saved');
    // Type on the joined line, then change the same line on disk before our typing saves, then press Step back.
    await page.keyboard.press('End');
    await page.keyboard.type(' Then fog.');
    put('QuayOutside.md', 'Morning came over the harbour came back. The lanterns were lit.');
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction(
      () => (document.getElementById('toast')?.textContent || '').includes('Both versions are kept here'),
      null,
      { timeout: 8000 },
    );
    await waitForCondition(
      () => {
        const disk = read('QuayOutside.md');
        return disk.includes('The lanterns were lit.') && disk.includes('The keeper slept.') && disk.includes('Then fog.');
      },
      `outside conflict Step back lost words: ${JSON.stringify(read('QuayOutside.md'))}`,
    );
  });

  await runner.check('no page errors', () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
