#!/usr/bin/env node
// UI test: Keyboard navigation in a large virtualized Notes folder (60 subfolders + 200 notes).
// Every ArrowDown/ArrowUp, PageDown/PageUp, Home/End, ArrowLeft/ArrowRight, and type-ahead letter step
// must keep focus on the expected tree row (never body) and keep it in sight, even after wheel-scrolling away.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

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

  for (let i = 1; i <= 60; i++) {
    const n = String(i).padStart(2, '0');
    put(`Big/Sub-${n}/Leaf.md`, `# Leaf ${n}\n\nInside subfolder ${n}.\n`);
  }
  for (let i = 1; i <= 200; i++) {
    const n = String(i).padStart(3, '0');
    const name = i === 180
      ? `Zebra-${n}`
      : i % 35 === 0
        ? `Note-${n} with a long title that wraps across two lines`
        : `Note-${n}`;
    put(`Big/${name}.md`, `# ${name}\n\nBody of ${name}.\n`);
  }

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));

  const go = hash => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory${hash}`);

  const readState = () => page.evaluate(() => {
    const list = document.querySelector('.nc-list');
    const at = document.activeElement;
    const lr = list?.getBoundingClientRect();
    const ar = at?.getBoundingClientRect?.();
    const inSight = Boolean(
      lr && ar && ar.height > 0 && ar.top >= lr.top - 2 && ar.bottom <= lr.bottom + 2,
    );
    return {
      tag: at?.tagName,
      role: at?.getAttribute?.('role') || '',
      id: at?.dataset?.id ?? null,
      scrollTop: list ? Math.round(list.scrollTop) : -1,
      inSight,
      arTop: ar ? Math.round(ar.top) : null,
      arBot: ar ? Math.round(ar.bottom) : null,
      lrTop: lr ? Math.round(lr.top) : null,
      lrBot: lr ? Math.round(lr.bottom) : null,
      mounted: document.querySelectorAll('.nc-tree a[role="treeitem"]').length,
    };
  });

  const expectedOrder = [
    ...Array.from({ length: 60 }, (_, i) => `Big/Sub-${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 200 }, (_, i) => {
      const idx = i + 1;
      const n = String(idx).padStart(3, '0');
      const name = idx === 180
        ? `Zebra-${n}`
        : idx % 35 === 0
          ? `Note-${n} with a long title that wraps across two lines`
          : `Note-${n}`;
      return `Big/${name}.md`;
    }).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
  ];

  await runner.check('ArrowDown walks all 260 rows (60 subfolders + 200 notes) and ArrowUp walks back without losing focus or sight', async () => {
    await go('/f/Big');
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Big/Sub-01"]');
    // Press F (focus find / folder column) then step into the tree.
    await page.keyboard.press('f');
    await page.waitForSelector('.nc-find:focus');
    let st = await readState();
    for (let guard = 0; guard < 15 && st.id !== 'Big/Sub-01'; guard++) {
      await page.keyboard.press('ArrowDown');
      st = await readState();
    }
    must(st.id === 'Big/Sub-01', `could not reach Big/Sub-01 from F: ${JSON.stringify(st)}`);

    // Walk all the way down through all 60 subfolders and 200 notes.
    let maxMounted = 0;
    for (let i = 1; i < expectedOrder.length; i++) {
      const prev = st;
      await page.keyboard.press('ArrowDown');
      st = await readState();
      if (st.mounted > maxMounted) maxMounted = st.mounted;
      must(st.role === 'treeitem' && st.id === expectedOrder[i],
        `ArrowDown step ${i}: expected ${expectedOrder[i]}, got ${JSON.stringify(st)} (prev=${JSON.stringify(prev)})`);
      must(st.inSight, `ArrowDown step ${i} (${st.id}) out of sight: ${JSON.stringify(st)}`);
    }

    // Walk all the way back up to Sub-01.
    for (let i = expectedOrder.length - 2; i >= 0; i--) {
      const prev = st;
      await page.keyboard.press('ArrowUp');
      st = await readState();
      if (st.mounted > maxMounted) maxMounted = st.mounted;
      must(st.role === 'treeitem' && st.id === expectedOrder[i],
        `ArrowUp step ${i}: expected ${expectedOrder[i]}, got ${JSON.stringify(st)} (prev=${JSON.stringify(prev)})`);
      must(st.inSight, `ArrowUp step ${i} (${st.id}) out of sight: ${JSON.stringify(st)}`);
    }
    must(maxMounted <= 70, `tree stopped virtualizing during 260-row walk: maxMounted=${maxMounted}`);
  });

  await runner.check('PageDown, PageUp, Home, End, ArrowRight/ArrowLeft, and letter jump keep focus in sight on folder page and open note page', async () => {
    await go('/f/Big');
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Big/Sub-01"]');
    await page.locator('.nc-tree a.nc-dir[data-id="Big/Sub-01"]').focus();

    // End jumps to the very last note, Home returns to Sub-01.
    await page.keyboard.press('End');
    let st = await readState();
    must(st.id === expectedOrder.at(-1) && st.inSight, `End failed: ${JSON.stringify(st)}`);
    await page.keyboard.press('Home');
    st = await readState();
    must(st.id === 'Big/Sub-01' && st.inSight, `Home failed: ${JSON.stringify(st)}`);

    // PageDown advances several rows down and keeps focus in sight; PageUp steps back up.
    const seenPageDown = [];
    for (let k = 0; k < 5; k++) {
      await page.keyboard.press('PageDown');
      st = await readState();
      must(st.role === 'treeitem' && st.inSight, `PageDown #${k + 1} failed: ${JSON.stringify(st)}`);
      seenPageDown.push(expectedOrder.indexOf(st.id));
    }
    must(seenPageDown[0] > 3 && seenPageDown.at(-1) > seenPageDown[0] + 10, `PageDown did not advance by pages: ${JSON.stringify(seenPageDown)}`);
    const beforePgUp = seenPageDown.at(-1);
    await page.keyboard.press('PageUp');
    st = await readState();
    const afterPgUp = expectedOrder.indexOf(st.id);
    must(st.role === 'treeitem' && st.inSight && afterPgUp >= 0 && afterPgUp < beforePgUp - 2,
      `PageUp failed (${beforePgUp} -> ${afterPgUp}): ${JSON.stringify(st)}`);

    // Type-ahead letter 'z' jumps to Zebra-180.md (unmounted far down in the notes window) and brings it into sight.
    await page.keyboard.press('z');
    st = await readState();
    must(st.id === 'Big/Zebra-180.md' && st.inSight, `type-ahead z failed: ${JSON.stringify(st)}`);

    // ArrowRight on a subfolder enters it; ArrowLeft returns to Big with that subfolder focused in sight.
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Big/Sub-01/Leaf.md"]');
    st = await readState();
    must(st.id === 'Big/Sub-01/Leaf.md' && st.inSight, `ArrowRight into Sub-01 failed: ${JSON.stringify(st)}`);
    await page.keyboard.press('ArrowLeft');
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Big/Sub-01"]');
    st = await readState();
    must(st.id === 'Big/Sub-01' && st.inSight, `ArrowLeft back from Sub-01 failed: ${JSON.stringify(st)}`);

    // ArrowLeft from inside Big goes up to root and focuses Big in sight.
    await page.keyboard.press('ArrowLeft');
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Big"]');
    st = await readState();
    must(st.id === 'Big' && st.inSight, `ArrowLeft to root Big failed: ${JSON.stringify(st)}`);

    // Open a note in the middle (Note-100.md) and test ArrowDown/ArrowUp from it.
    await go('/n/' + encodeURIComponent('Big/Note-100.md'));
    await page.waitForSelector('.nc-tree a.nc-note.on[data-id="Big/Note-100.md"]');
    await page.locator('.nc-tree a.nc-note.on[data-id="Big/Note-100.md"]').focus();
    for (const wantId of ['Big/Note-101.md', 'Big/Note-102.md', 'Big/Note-101.md']) {
      await page.keyboard.press(wantId === 'Big/Note-101.md' && st.id === 'Big/Note-102.md' ? 'ArrowUp' : 'ArrowDown');
      st = await readState();
      must(st.id === wantId && st.inSight, `open note page step to ${wantId} failed: ${JSON.stringify(st)}`);
    }
  });

  await runner.check('arrow keys still move to the next row and bring it into sight after the wheel scrolls the focused row completely away', async () => {
    await go('/f/Big');
    await page.waitForSelector('.nc-list');
    await page.evaluate(() => { const l = document.querySelector('.nc-list'); if (l) l.scrollTop = 0; });
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Big/Sub-10"]');
    // Focus Sub-10, then wheel-scroll far down so Sub-10 is outside the viewport, then press ArrowDown -> must land on Sub-11 in sight!
    await page.locator('.nc-tree a.nc-dir[data-id="Big/Sub-10"]').focus();
    const listBox = await page.locator('.nc-list').boundingBox();
    await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2);
    await page.mouse.wheel(0, 3500);
    await page.waitForFunction(() => document.querySelector('.nc-list').scrollTop > 2000);
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowDown');
    let st = await readState();
    must(st.id === 'Big/Sub-11' && st.inSight, `ArrowDown after wheeling away from Sub-10 failed: ${JSON.stringify(st)}`);

    // Scroll to Note-100, focus it, step to Note-101, then wheel back to the top so Note-101 is outside the window.
    await page.keyboard.press('End');
    await page.evaluate(() => {
      const list = document.querySelector('.nc-list');
      list.scrollTop = Math.round(list.scrollHeight * 0.55);
    });
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Big/Note-100.md"]', { timeout: 6000 }).catch(async () => {
      await page.evaluate(() => document.querySelector('.nc-list')._bring?.('Big/Note-100.md'));
    });
    await page.locator('.nc-tree a.nc-note[data-id="Big/Note-100.md"]').focus();
    await page.keyboard.press('ArrowDown');
    st = await readState();
    must(st.id === 'Big/Note-101.md' && st.inSight, `ArrowDown from focused middle note failed: ${JSON.stringify(st)}`);

    // Wheel all the way to the top so Note-101 is far below the viewport, then press ArrowDown -> Note-102 in sight!
    await page.mouse.wheel(0, -12000);
    await page.waitForFunction(() => document.querySelector('.nc-list').scrollTop < 100);
    await page.waitForTimeout(100);
    // Even while scrolled completely away, focus must never have dropped to body!
    const whileAway = await readState();
    must(whileAway.role === 'treeitem' && whileAway.id === 'Big/Note-101.md',
      `focus dropped while wheeled away from Note-101: ${JSON.stringify(whileAway)}`);
    await page.keyboard.press('ArrowDown');
    st = await readState();
    must(st.id === 'Big/Note-102.md' && st.inSight, `ArrowDown after wheeling away from Note-101 failed: ${JSON.stringify(st)}`);

    // Wheel away again and verify ArrowUp and letter jump also recover cleanly in sight.
    await page.mouse.wheel(0, -12000);
    await page.waitForFunction(() => document.querySelector('.nc-list').scrollTop < 100);
    await page.waitForTimeout(80);
    await page.keyboard.press('ArrowUp');
    st = await readState();
    must(st.id === 'Big/Note-101.md' && st.inSight, `ArrowUp after wheeling away failed: ${JSON.stringify(st)}`);
    await page.mouse.wheel(0, -12000);
    await page.waitForFunction(() => document.querySelector('.nc-list').scrollTop < 100);
    await page.waitForTimeout(80);
    await page.keyboard.press('z');
    st = await readState();
    must(st.id === 'Big/Zebra-180.md' && st.inSight, `letter jump after wheeling away failed: ${JSON.stringify(st)}`);
  });

  await runner.check('Proof at 1920x1080 also crosses subfolder-to-note boundary cleanly', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/Big`);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Big/Sub-01"]');
    await page.locator('.nc-tree a.nc-dir[data-id="Big/Sub-01"]').focus();
    for (let i = 1; i <= 65; i++) {
      await page.keyboard.press('ArrowDown');
      const st = await readState();
      must(st.role === 'treeitem' && st.id === expectedOrder[i] && st.inSight,
        `Proof 1920x1080 step ${i}: expected ${expectedOrder[i]}, got ${JSON.stringify(st)}`);
    }
  });

  await runner.check('no page errors', () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
