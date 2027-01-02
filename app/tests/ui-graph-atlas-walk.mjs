#!/usr/bin/env node
// UI test: Atlas graph-walk improvements —
// 1. Biggest note on the map has its name at rest.
// 2. A note's card says which folder it is in.
// 3. Pressing the lines between two lands shows only those two lands and the notes that tie them in the card, Esc back.
// 4. Find's "and N more" button expands to show all remaining matches (including past the initial 40-item cap).
// 5. Notes with no known day do not stand from the start in Days, and return when leaving Days.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 60000 : 25000;
const runner = createRunner();
const errors = [];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-walk-'));
const put = (rel, body) => {
  const file = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
};

// Dated book (2024-02-10) + dated memory (2025-06-15) + dated note (2025-06-15)
put('books/w-pilot/meta.json', { id: 'w-pilot', title: 'Northern Pilot', author: 'A. Mariner', year: 1892, acquired: '2024-02-10' });
put('books/w-pilot/text/001.json', {
  id: 't-w-pilot-1',
  title: 'Soundings',
  blocks: [{ id: 't-w-pilot-1:1', kind: 'p', text: 'The channel deepens past the outer buoy.' }],
  footnotes: [],
});
put('memory/yours/2025-06-15-tide.md', '---\ntitle: High tide\n---\n\nThe sea wall held.\n');
put('memory/notes/Harbor/Dated Log.md', '---\ndate: 2025-06-15\n---\n\n# Dated Log\n\nTide rose early.\n');

// Undated Harbor/Soundings notes
for (let i = 1; i <= 14; i++) {
  const num = String(i).padStart(2, '0');
  const cross = i <= 6 ? `\n\nCross-checks [[Draft ${num}]] and [[Captain Vane]].\n` : i <= 10 ? '\n\nNotes for [[Captain Vane]].\n' : '';
  const chain = i > 1 ? `Follows [[Sounding ${String(i - 1).padStart(2, '0')}]].` : 'Opening sounding.';
  put(`memory/notes/Harbor/Soundings/Sounding ${num}.md`, `# Sounding ${num}\n\n${chain}${cross}`);
}

// Undated Chronicle/Drafts notes
for (let i = 1; i <= 12; i++) {
  const num = String(i).padStart(2, '0');
  const cross = i <= 6 ? `\n\nDraws on [[Sounding ${num}]] and [[Captain Vane]].\n` : i <= 10 ? '\n\nReferences [[Captain Vane]].\n' : '';
  const chain = i > 1 ? `After [[Draft ${String(i - 1).padStart(2, '0')}]].` : 'First draft.';
  put(`memory/notes/Chronicle/Drafts/Draft ${num}.md`, `# Draft ${num}\n\n${chain}${cross}`);
}

// People folder: one giant hub note + one quiet note
put(
  'memory/notes/People/Captain Vane.md',
  '# Captain Vane\n\nSurveyor of the coast. Tied to [[Sounding 01]], [[Sounding 02]], [[Sounding 03]], [[Sounding 04]], [[Sounding 05]], [[Sounding 06]], [[Draft 01]], [[Draft 02]], [[Draft 03]], [[Draft 04]], [[Draft 05]], [[Draft 06]].\n',
);
put('memory/notes/People/Maren.md', '# Maren\n\nKeeper of the east light.\n');

// Quarry folder: unconnected to Harbor/Chronicle
for (let i = 1; i <= 6; i++) {
  const chain = i > 1 ? `Beside [[Quarry ${i - 1}]].` : 'Granite shelf.';
  put(`memory/notes/Quarry/Quarry ${i}.md`, `# Quarry ${i}\n\n${chain}\n`);
}

// 55 Signal notes in Archive folder so Find "Signal" exceeds FOUND (40) and shows "and 46 more"
for (let i = 1; i <= 55; i++) {
  const num = String(i).padStart(2, '0');
  put(`memory/notes/Archive/Signal ${num}.md`, `# Signal ${num}\n\nLamp bearing ${i}.\n`);
}

// Loose root notes (no folder -> unnamed ring) mentioning the book Northern Pilot
put('memory/notes/Loose Tide Log.md', '# Loose Tide Log\n\nChecked bearings from Northern Pilot along the outer shoal.\n');
put('memory/notes/Loose Reef Note.md', '# Loose Reef Note\n\nFurther margin remarks on Northern Pilot.\n');

let srv = null;
let browser = null;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir }), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#graph`);
  await page.waitForSelector('#graph-host[data-state=ready][data-graph=atlas]', { state: 'attached' });
  const frameEl = await page.waitForSelector('#graph-host iframe');
  const frame = await frameEl.contentFrame();
  await frame.waitForFunction(() => {
    const a = window.graph?.atlas;
    return a && !a.skeleton && !a.moving && !a.travels && a.nodes.length >= 80 && a.lands.length >= 4;
  }, null, { timeout: PATIENCE });
  // Give names one frame to settle at rest.
  await frame.waitForFunction(() => window.graph?.resting?.(), null, { timeout: PATIENCE });

  await runner.check('the biggest note on the map has its name at rest without overlapping land names', async () => {
    const res = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.nodes.findIndex(n => n.label === 'Captain Vane');
      const box = idx >= 0 ? a.names.titleBoxes.get(idx) || null : null;
      const shown = idx >= 0 ? a.names.shownTitles()[idx] : 0;
      const overlapsLand = box
        ? a.names.boxes.some(([, l, t, r, b]) => box[0] < r && box[2] > l && box[1] < b && box[3] > t)
        : false;
      return { idx, box, shown, overlapsLand };
    });
    assert.ok(res.idx >= 0, 'Captain Vane must be in the Atlas');
    assert.ok(res.box, `Captain Vane should have a title box at rest, got ${JSON.stringify(res)}`);
    assert.ok(res.shown > 0.5, `Captain Vane title should be visible at rest, shown=${res.shown}`);
    assert.equal(res.overlapsLand, false, 'Captain Vane title must not overlap any land name');
  });

  await runner.check('dashed lines from an unnamed ring to Books rest at rest and Find belongs to the left rail when open', async () => {
    const dashedInfo = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const way = a.edgeWay();
      if (!way) return null;
      const real = a.edges.filter(e => e.source !== e.target);
      const looseLandIdx = a.lands.findIndex(l => l.parent < 0 && !l.name);
      const topOf = k => { while (k >= 0 && a.lands[k].parent >= 0) k = a.lands[k].parent; return k; };
      const looseBookEdges = [];
      for (let k = 0; k < real.length; k++) {
        const e = real[k];
        if (e.kind !== 'mentions') continue;
        const ta = topOf(a.landOf[e.source]), tb = topOf(a.landOf[e.target]);
        if (ta !== tb && (ta === looseLandIdx || tb === looseLandIdx)) {
          looseBookEdges.push({ kind: e.kind, soft: way[4 * k + 3], a: a.nodes[e.source]?.label, b: a.nodes[e.target]?.label });
        }
      }
      return { looseLandIdx, looseBookEdges };
    });
    assert.ok(dashedInfo && dashedInfo.looseLandIdx >= 0, `expected unnamed loose land, got ${JSON.stringify(dashedInfo)}`);
    assert.ok(dashedInfo.looseBookEdges.length >= 1, `expected dashed mentions from loose ring to Books, got ${JSON.stringify(dashedInfo)}`);
    for (const e of dashedInfo.looseBookEdges) {
      assert.equal(e.soft, 0, `dashed line from unnamed ring (${e.a} -> ${e.b}) must rest at 0 at rest, got ${e.soft}`);
    }

    // With left rail open, Find lives inside #rail-here (never floating alone on the map canvas); folded, it returns to .graph-stage beside Pictures & Days.
    const dockedPos = await page.evaluate(() => {
      const foot = document.querySelector('.gfoot');
      const railHere = document.getElementById('rail-here');
      const stage = document.querySelector('.graph-stage');
      if (!foot || !railHere || !stage) return null;
      const fr = foot.getBoundingClientRect(), sr = stage.getBoundingClientRect();
      return { inRail: railHere.contains(foot), footRight: fr.right, stageLeft: sr.left, hasFind: Boolean(foot.querySelector('.gfoot-find')) };
    });
    assert.ok(dockedPos?.inRail && dockedPos.hasFind, `Find must live inside #rail-here when docked: ${JSON.stringify(dockedPos)}`);
    assert.ok(dockedPos.footRight <= dockedPos.stageLeft + 2, `docked Find must stay inside the rail, not float over canvas: ${JSON.stringify(dockedPos)}`);

    await page.keyboard.press('Control+Backslash');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 6000 });
    const foldedPos = await page.evaluate(() => {
      const foot = document.querySelector('.gfoot');
      const stage = document.querySelector('.graph-stage');
      const pic = foot?.querySelector('a[href="#graph/pictures"]');
      return { inStage: Boolean(stage?.contains(foot)), picturesVisible: Boolean(pic && getComputedStyle(pic).display !== 'none') };
    });
    assert.ok(foldedPos.inStage && foldedPos.picturesVisible, `when rail is folded, .gfoot must return to .graph-stage with Pictures beside Find: ${JSON.stringify(foldedPos)}`);

    await page.keyboard.press('Control+Backslash');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', null, { timeout: 6000 });
    await page.waitForFunction(() => Boolean(document.getElementById('rail-here')?.querySelector('.gfoot.in-rail')), null, { timeout: 6000 });
  });

  await runner.check('a note card displays its folder path cleanly in the header', async () => {
    const pt = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const idx = a.nodes.findIndex(x => x.label === 'Sounding 01');
      return idx >= 0 ? { id: a.nodes[idx].id, x: a.X(idx), y: a.Y(idx) } : null;
    });
    assert.ok(pt, 'Sounding 01 node must exist');
    await page.evaluate(id => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'go', id }, location.origin);
    }, pt.id);
    await page.waitForSelector('.gc:not([hidden]) .gc-head h2');
    const cardInfo = await page.evaluate(() => ({
      title: document.querySelector('.gc .gc-head h2')?.textContent?.trim() || '',
      kind: document.querySelector('.gc .gc-head .gc-kind')?.textContent?.trim() || '',
    }));
    assert.equal(cardInfo.title, 'Sounding 01');
    assert.ok(cardInfo.kind.includes('Harbor › Soundings'), `expected folder path in card header, got "${cardInfo.kind}"`);
    assert.ok(cardInfo.kind.includes('yours'), `expected author mark in card header, got "${cardInfo.kind}"`);

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.gc')?.hidden === true);
    await frame.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.travels && window.graph.resting?.());
  });

  await runner.check('pressing the lines between two lands shows only those two and their tying notes, Esc back', async () => {
    const target = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const st = a.straits.find(s => {
        const na = a.lands[s.a]?.name, nb = a.lands[s.b]?.name;
        return (na === 'Harbor' && nb === 'Chronicle') || (na === 'Chronicle' && nb === 'Harbor');
      });
      if (!st) return null;
      const mid = a.straitMidpoint(st);
      if (!mid) return null;
      const hit = a.straitAt(mid[0], mid[1]);
      return {
        id: st.id,
        edgeCount: st.edges.length,
        nodeCount: st.nodeSet.size,
        mid,
        hitId: hit?.id || null,
      };
    });
    assert.ok(target && target.mid, `expected strait between Harbor and Chronicle, got ${JSON.stringify(target)}`);
    assert.ok(target.edgeCount >= 6, `expected >= 6 cross ties, got ${target.edgeCount}`);
    assert.equal(target.hitId, target.id, 'straitAt at the bundle midpoint must match the Harbor—Chronicle strait');

    const box = await frameEl.boundingBox();
    const px = box.x + target.mid[0];
    const py = box.y + target.mid[1];
    await page.mouse.move(px, py);
    const cursor = await frame.evaluate(() => document.getElementById('gl').style.cursor);
    assert.equal(cursor, 'pointer', 'hovering a cross-land bundle should show pointer cursor');

    await page.mouse.click(px, py);
    await page.waitForSelector('.gc:not([hidden]) .gc-head h2');
    await frame.waitForFunction(() => window.graph?.atlas?.chosenStrait != null && !window.graph.atlas.travels);

    const card = await page.evaluate(() => ({
      title: document.querySelector('.gc .gc-head h2')?.textContent?.trim() || '',
      kind: document.querySelector('.gc .gc-head .gc-kind')?.textContent?.trim() || '',
      noteButtons: [...document.querySelectorAll('.gc-ties li[data-group=notes] button')].map(b => b.textContent.trim()),
      tieButtons: [...document.querySelectorAll('.gc-ties li[data-group=ties] button')].map(b => b.textContent.trim()),
    }));
    assert.ok(card.title.includes('Harbor') && card.title.includes('Chronicle'), `strait card title: "${card.title}"`);
    assert.ok(card.kind.includes(`${target.edgeCount} ties`), `strait card counts: "${card.kind}"`);
    assert.ok(card.noteButtons.length >= 6, `expected connecting notes listed in card, got ${card.noteButtons.length}`);
    assert.ok(card.tieButtons.length >= 6, `expected cross-ties listed in card, got ${card.tieButtons.length}`);

    // Verify isolation on the Atlas: only Harbor and Chronicle stay visible; Quarry and People fade out.
    const iso = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const byName = name => a.lands.findIndex(l => l.parent < 0 && l.name === name);
      const qIdx = byName('Quarry'), pIdx = byName('People'), hIdx = byName('Harbor'), cIdx = byName('Chronicle');
      return {
        quarryThere: qIdx >= 0 ? a.lands[qIdx].there : -1,
        peopleThere: pIdx >= 0 ? a.lands[pIdx].there : -1,
        harborThere: hIdx >= 0 ? a.lands[hIdx].there : -1,
        chronicleThere: cIdx >= 0 ? a.lands[cIdx].there : -1,
        litCount: a.litGoal.reduce((s, v) => s + (v > 0.5 ? 1 : 0), 0),
      };
    });
    assert.ok(iso.harborThere > 0.9 && iso.chronicleThere > 0.9, `expected Harbor and Chronicle visible: ${JSON.stringify(iso)}`);
    assert.ok(iso.quarryThere < 0.05 && iso.peopleThere < 0.05, `expected Quarry and People hidden: ${JSON.stringify(iso)}`);
    assert.equal(iso.litCount, target.nodeCount, `expected exactly the ${target.nodeCount} tying notes lit, got ${iso.litCount}`);

    // Escape restores the full map and closes the card.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.gc')?.hidden === true);
    await frame.waitForFunction(() => window.graph?.atlas?.chosenStrait === null && !window.graph.atlas.travels && window.graph.resting?.());
    const restored = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const byName = name => a.lands.findIndex(l => l.parent < 0 && l.name === name);
      return {
        quarryThere: a.lands[byName('Quarry')].there,
        peopleThere: a.lands[byName('People')].there,
      };
    });
    assert.ok(restored.quarryThere > 0.9 && restored.peopleThere > 0.9, `expected all lands restored after Escape: ${JSON.stringify(restored)}`);
  });

  await runner.check('Find "and N more" button expands to show every hit beyond the initial 40-item cap', async () => {
    const findBox = page.locator('.gfoot-find');
    await findBox.click();
    await findBox.fill('Signal');
    await page.waitForSelector('.gfoot-hits button.gfoot-more');
    const before = await page.evaluate(() => ({
      items: document.querySelectorAll('.gfoot-hits li button:not(.gfoot-more)').length,
      moreText: document.querySelector('.gfoot-hits button.gfoot-more')?.textContent?.trim() || '',
    }));
    assert.equal(before.items, 9, `expected 9 initial Find hits, got ${before.items}`);
    assert.equal(before.moreText, 'and 46 more', `expected "and 46 more", got "${before.moreText}"`);

    await page.click('.gfoot-hits button.gfoot-more');
    await page.waitForFunction(() => document.querySelectorAll('.gfoot-hits li button:not(.gfoot-more)').length === 55);
    const after = await page.evaluate(() => {
      const ul = document.querySelector('.gfoot-hits');
      const r = ul.getBoundingClientRect();
      return {
        items: ul.querySelectorAll('li button:not(.gfoot-more)').length,
        hasMore: Boolean(ul.querySelector('button.gfoot-more')),
        top: r.top,
        scrollable: ul.scrollHeight > ul.clientHeight,
        activeInList: ul.contains(document.activeElement),
      };
    });
    assert.equal(after.items, 55, `expected all 55 Signal hits after expanding, got ${after.items}`);
    assert.equal(after.hasMore, false, 'more button should disappear once all hits are shown');
    assert.ok(after.top >= 0, `expanded list should stay inside viewport, top=${after.top}`);
    assert.equal(after.activeInList, true, 'focus should move onto the first newly revealed hit');

    // Clicking a deep hit (beyond item 40) selects it cleanly.
    const deepBtn = page.locator('.gfoot-hits li button').filter({ hasText: 'Signal 50' }).first();
    await deepBtn.click();
    await page.waitForSelector('.gc:not([hidden]) .gc-head h2');
    assert.equal((await page.textContent('.gc .gc-head h2')).trim(), 'Signal 50');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.gc')?.hidden === true);
  });

  await runner.check('notes with no known day do not stand from the start in Days and return on Escape', async () => {
    await page.evaluate(() => { location.hash = '#graph/days?d=2024-02-10'; });
    await page.waitForSelector('.gdays .gd-date');
    await page.waitForFunction(() => document.querySelector('.gd-date')?.textContent?.trim() === '10 February 2024');
    await frame.waitForFunction(() => {
      const a = window.graph?.atlas;
      const idx = a?.nodes.findIndex(n => n.label === 'Sounding 01') ?? -1;
      return idx >= 0 && a.lit && a.names && window.graph.resting?.();
    });

    const onEarlyDay = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const byLabel = lbl => a.nodes.findIndex(n => n.label === lbl);
      const bookIdx = byLabel('Northern Pilot');
      const datedIdx = byLabel('Dated Log');
      const undatedIdx = byLabel('Sounding 01');
      const hubIdx = byLabel('Captain Vane');
      const quarryLand = a.lands.findIndex(l => l.parent < 0 && l.name === 'Quarry');
      // Read actual visibility via noteAt / land.there and check via came-aware seen:
      return {
        bookThere: bookIdx >= 0 ? a.lands[a.landOf[bookIdx]]?.there : -1,
        quarryThere: quarryLand >= 0 ? a.lands[quarryLand].there : -1,
        datedPickable: datedIdx >= 0 ? a.noteAt(a.X(datedIdx), a.Y(datedIdx)) : -2,
        undatedPickable: undatedIdx >= 0 ? a.noteAt(a.X(undatedIdx), a.Y(undatedIdx)) : -2,
        hubPickable: hubIdx >= 0 ? a.noteAt(a.X(hubIdx), a.Y(hubIdx)) : -2,
      };
    });
    assert.ok(onEarlyDay.bookThere > 0.9, `2024 book should be present on 2024-02-10: ${JSON.stringify(onEarlyDay)}`);
    assert.equal(onEarlyDay.quarryThere, 0, `land containing only undated notes must not stand on 2024-02-10: ${JSON.stringify(onEarlyDay)}`);
    assert.equal(onEarlyDay.undatedPickable, -1, `undated note must not be present on 2024-02-10: ${JSON.stringify(onEarlyDay)}`);
    assert.equal(onEarlyDay.hubPickable, -1, `undated hub note must not be present on 2024-02-10: ${JSON.stringify(onEarlyDay)}`);
    assert.equal(onEarlyDay.datedPickable, -1, `2025 dated note must not be present on 2024-02-10: ${JSON.stringify(onEarlyDay)}`);

    // Step to 2025-06-15: Dated Log is now present, undated notes are still absent.
    await page.locator('.gd-edge [role=option]').first().click();
    await page.waitForFunction(() => document.querySelector('.gd-date')?.textContent?.trim() === '15 June 2025');
    await frame.waitForFunction(() => window.graph?.resting?.());
    const onLateDay = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const byLabel = lbl => a.nodes.findIndex(n => n.label === lbl);
      const datedIdx = byLabel('Dated Log');
      const undatedIdx = byLabel('Sounding 01');
      const quarryLand = a.lands.findIndex(l => l.parent < 0 && l.name === 'Quarry');
      return {
        datedVisible: datedIdx >= 0 && a.lands[a.landOf[datedIdx]]?.there > 0.9,
        undatedPickable: undatedIdx >= 0 ? a.noteAt(a.X(undatedIdx), a.Y(undatedIdx)) : -2,
        quarryThere: quarryLand >= 0 ? a.lands[quarryLand].there : -1,
      };
    });
    assert.equal(onLateDay.datedVisible, true, `2025-06-15 dated note must appear on 2025-06-15: ${JSON.stringify(onLateDay)}`);
    assert.equal(onLateDay.undatedPickable, -1, `undated note must still be absent on 2025-06-15: ${JSON.stringify(onLateDay)}`);
    assert.equal(onLateDay.quarryThere, 0, `undated-only land must still be absent on 2025-06-15: ${JSON.stringify(onLateDay)}`);

    // Leaving Days returns all undated notes and lands.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#graph');
    await frame.waitForFunction(() => window.graph?.resting?.());
    const afterLeave = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const quarryLand = a.lands.findIndex(l => l.parent < 0 && l.name === 'Quarry');
      const hubIdx = a.nodes.findIndex(n => n.label === 'Captain Vane');
      return {
        quarryThere: quarryLand >= 0 ? a.lands[quarryLand].there : -1,
        hubTitleBack: hubIdx >= 0 && a.names.titleBoxes.has(hubIdx),
      };
    });
    assert.ok(afterLeave.quarryThere > 0.9, `undated-only land must return when leaving Days: ${JSON.stringify(afterLeave)}`);
    assert.equal(afterLeave.hubTitleBack, true, `undated hub note must return when leaving Days: ${JSON.stringify(afterLeave)}`);
  });

  await runner.check('zoomed into a folder, off-screen neighbours keep edge signposts and left-card way leaves folder names free', async () => {
    const harborId = await frame.evaluate(() => window.graph.atlas.lands.find(l => l.parent < 0 && l.name === 'Harbor')?.id || null);
    assert.ok(harborId, 'Harbor top land must exist');
    await page.evaluate(land => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'goLand', land }, location.origin);
    }, harborId);
    await frame.waitForFunction(() => {
      const a = window.graph?.atlas;
      const way = document.getElementById('way');
      return a && !a.travels && window.graph.resting?.() && way?.classList.contains('on');
    });
    const signposts = await frame.evaluate(() => {
      const a = window.graph.atlas;
      const out = [];
      for (const [k, info] of a.names.landInfo.entries()) {
        if (info.neighbour) out.push({ name: a.lands[k]?.name, x: info.x, y: info.y, alpha: info.alpha });
      }
      return out;
    });
    assert.ok(signposts.length >= 1, `expected neighbour edge signposts while zoomed into Harbor, got ${JSON.stringify(signposts)}`);

    // At 1280x800 inside Harbor, keep Harbor centered (so "All › Harbor" stays visible) and zoom slightly so a Harbor note sits inside the upper-right card footprint.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(land => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'goLand', land }, location.origin);
    }, harborId);
    await frame.waitForFunction(() => {
      const a = window.graph?.atlas;
      const way = document.getElementById('way');
      return a && !a.travels && window.graph.resting?.() && way?.classList.contains('on');
    });
    // Zoom slightly into Harbor if needed so a Harbor note lies in the upper-right card area while Harbor stays the active breadcrumb.
    let rightNote = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      rightNote = await frame.evaluate(() => {
        const a = window.graph.atlas;
        const hits = [];
        for (let i = 0; i < a.nodes.length; i++) {
          if (a.nodes[i].type !== 'note') continue;
          const x = a.X(i), y = a.Y(i);
          if (x > window.innerWidth - 360 && x < window.innerWidth - 36 && y > 40 && y < 320 && a.noteAt(x, y) === i) {
            hits.push({ i, x, y, title: a.nodes[i].label });
          }
        }
        hits.sort((u, v) => v.x - u.x || u.y - v.y);
        return hits[0] || null;
      });
      if (rightNote) break;
      await page.evaluate(() => {
        document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'nearer' }, location.origin);
      });
      await frame.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.travels && window.graph.resting?.());
    }
    if (!rightNote) {
      // Pan mildly while keeping Harbor centered enough for the breadcrumb.
      const delta = await frame.evaluate(() => {
        const a = window.graph.atlas;
        const list = [];
        for (let i = 0; i < a.nodes.length; i++) {
          if (a.nodes[i].type === 'note' && String(a.nodes[i].folder || '').startsWith('Harbor')) list.push({ i, x: a.X(i), y: a.Y(i) });
        }
        list.sort((u, v) => v.x - u.x || u.y - v.y);
        const pick = list[0];
        return pick ? { i: pick.i, dx: (pick.x - (window.innerWidth - 220)) / window.innerWidth, dy: (pick.y - 160) / window.innerHeight } : null;
      });
      assert.ok(delta, 'expected a Harbor note');
      await page.evaluate(({ dx, dy }) => {
        document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'pan', dx, dy }, location.origin);
      }, delta);
      await frame.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.travels && window.graph.resting?.());
      rightNote = await frame.evaluate(i => ({ i, x: window.graph.atlas.X(i), y: window.graph.atlas.Y(i) }), delta.i);
    }
    const fb = await frameEl.boundingBox();
    await page.mouse.click(fb.x + rightNote.x, fb.y + rightNote.y);
    await page.waitForSelector('.gc.gc-left:not([hidden])');
    await frame.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.travels && window.graph.resting?.());

    const overlap = await page.evaluate(() => {
      const card = document.querySelector('.gc.gc-left').getBoundingClientRect();
      const fr = document.querySelector('#graph-host iframe');
      const fBox = fr.getBoundingClientRect();
      const fw = fr.contentWindow;
      const way = fw.document.getElementById('way');
      const wr = way.getBoundingClientRect();
      const wayPage = { left: fBox.left + wr.left, top: fBox.top + wr.top, right: fBox.left + wr.right, bottom: fBox.top + wr.bottom };
      const hitsCard = wayPage.left < card.right && wayPage.right > card.left && wayPage.top < card.bottom && wayPage.bottom > card.top;
      const landHits = [];
      for (const [k, l, t, r, b] of fw.graph.atlas.names.boxes) {
        if (wr.left < r && wr.right > l && wr.top < b && wr.bottom > t) {
          landHits.push(fw.graph.atlas.lands[k]?.name || String(k));
        }
      }
      return { hitsCard, landHits, wayOn: way.classList.contains('on'), wayText: way.textContent.trim(), wayLeft: Math.round(wr.left), cardRight: Math.round(card.right - fBox.left) };
    });
    assert.equal(overlap.wayOn, true, `expected breadcrumb visible inside Harbor: ${JSON.stringify(overlap)}`);
    assert.ok(overlap.wayText.includes('Harbor'), `expected Harbor in breadcrumb: ${JSON.stringify(overlap)}`);
    assert.equal(overlap.hitsCard, false, `way must leave the left card side free: ${JSON.stringify(overlap)}`);
    assert.deepEqual(overlap.landHits, [], `way must never overlap any folder name: ${JSON.stringify(overlap)}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.gc')?.hidden === true);
  });

  await runner.check('live card refresh keeps tie-list scroll and exact focus, and keeps a chapter card open on book updates', async () => {
    await page.setViewportSize({ width: 1280, height: 520 });
    // Open Captain Vane (12+ ties), expand ties, scroll .gc-ties, focus a tie button, then trigger a live update.
    const vaneId = await frame.evaluate(() => window.graph.atlas.nodes.find(n => n.label === 'Captain Vane')?.id);
    assert.ok(vaneId, 'Captain Vane must exist');
    await page.evaluate(id => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'go', id }, location.origin);
    }, vaneId);
    await page.waitForSelector('.gc:not([hidden]) .gc-ties button');
    const allBtn = page.locator('.gc .gc-all button');
    if (await allBtn.count()) await allBtn.first().click();

    const beforeRefresh = await page.evaluate(() => {
      const ties = document.querySelector('.gc-ties');
      ties.scrollTop = Math.min(120, Math.max(0, ties.scrollHeight - ties.clientHeight));
      const btns = [...ties.querySelectorAll('button')];
      const pick = btns[Math.min(8, btns.length - 1)];
      pick.focus({ preventScroll: true });
      return {
        scrollTop: ties.scrollTop,
        toId: pick.dataset.toId || '',
        text: pick.textContent.trim(),
      };
    });
    assert.ok(beforeRefresh.toId, 'focused tie button must have data-to-id');

    // Add a new note linking to Captain Vane so its card refreshes live.
    const r1 = await fetch(`${srv.baseUrl}/api/notes/file`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'People/Extra Tie.md', content: '# Extra Tie\n\nA fresh note mentioning [[Captain Vane]].\n' }),
    });
    assert.equal(r1.ok, true, `POST Extra Tie.md failed: ${r1.status}`);
    const prevUpdates = await frame.evaluate(() => window.graph.atlas.updates);
    await page.evaluate(() => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'update' }, location.origin);
    });
    await frame.waitForFunction(prev => window.graph.atlas.updates > prev, prevUpdates);
    await page.waitForFunction(() => [...document.querySelectorAll('.gc-ties button')].some(b => /Extra Tie/.test(b.textContent)));

    const afterRefresh = await page.evaluate(() => {
      const ties = document.querySelector('.gc-ties');
      const ae = document.activeElement;
      return {
        scrollTop: ties.scrollTop,
        focusedMain: Boolean(ae?.matches?.('.main')),
        toId: ae?.dataset?.toId || '',
        text: ae?.textContent?.trim() || '',
      };
    });
    assert.equal(afterRefresh.focusedMain, false, 'live refresh must not jump focus back to Open');
    assert.equal(afterRefresh.toId, beforeRefresh.toId, `focus must stay on the same tie (${beforeRefresh.text}), got "${afterRefresh.text}"`);
    if (beforeRefresh.scrollTop > 0) {
      assert.ok(Math.abs(afterRefresh.scrollTop - beforeRefresh.scrollTop) <= 4, `ties scrollTop must be kept: before=${beforeRefresh.scrollTop}, after=${afterRefresh.scrollTop}`);
    }

    // Open collapsed chapter card ("Northern Pilot · Soundings"), then alter the book's ties via a new note referencing Northern Pilot.
    await page.evaluate(() => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'go', id: 't-w-pilot-1' }, location.origin);
    });
    await page.waitForFunction(() => (document.querySelector('.gc .gc-head h2')?.textContent || '').trim() === 'Soundings');
    const r2 = await fetch(`${srv.baseUrl}/api/notes/file`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'People/Pilot Note.md', content: '# Pilot Note\n\nCites Northern Pilot in detail.\n' }),
    });
    assert.equal(r2.ok, true, `POST Pilot Note.md failed: ${r2.status}`);
    const prevUpdates2 = await frame.evaluate(() => window.graph.atlas.updates);
    await page.evaluate(() => {
      document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'update' }, location.origin);
    });
    await frame.waitForFunction(prev => window.graph.atlas.updates > prev, prevUpdates2);
    await page.waitForTimeout(250);
    const chapterStill = await page.evaluate(() => ({
      title: document.querySelector('.gc .gc-head h2')?.textContent?.trim() || '',
      kind: document.querySelector('.gc .gc-head .gc-kind')?.textContent?.trim() || '',
    }));
    assert.equal(chapterStill.title, 'Soundings', `chapter card must stay open after book tie update, got ${JSON.stringify(chapterStill)}`);
    assert.ok(chapterStill.kind.includes('Northern Pilot'), `chapter card header must still name its book, got ${JSON.stringify(chapterStill)}`);
  });

  assert.equal(errors.length, 0, `page errors: ${errors.join(' | ')}`);
  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
