#!/usr/bin/env node
// Untouched app-picked places (Notes, Studio, Reader, Settings) are not steps while you stay in the same place:
// - Reader/Library -> Notes (auto-opens last note, even with restored scroll) -> pick another note at once (mouse & keys):
//   1st Back returns to Reader/Library, Forward goes straight to the chosen note, Lately omits the untouched step, holds across reload.
// - Touching the auto-picked note (scrolling, typing with nothing lost across reload, or dwelling past timeout) keeps it as a normal step.
// - Leaving an untouched auto-picked place for a DIFFERENT place (Reader -> Notes -> Library) keeps Notes in Back.
// - Same rule for Settings (Look -> Agents), Studio (auto-opened chapter -> other chapter; dashboard pressed -> kept in Back), and Reader.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-auto-pick-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);

  const putNote = (rel, body) => {
    const p = path.join(dir, 'memory', 'notes', ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  };
  const longParas = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1}: Soundings taken along the northern reef at low water, logged carefully by lantern light.`).join('\n\n');
  putNote('Characters/Clara.md', '# Clara\n\nKeeps the winter sounding log beside the pier.\n');
  putNote('Fieldwork/Tide Tables.md', '# Tide Tables\n\nSpring lows fall two metres below the quay stone.\n');
  putNote('Fieldwork/Long Soundings.md', `# Long Soundings\n\n${longParas}\n`);

  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers });
  await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  const clearClientState = async () => {
    await page.evaluate(() => {
      try { sessionStorage.removeItem('alexandria.trail'); } catch {}
      try {
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith('alexandria:state-pending:') || k.startsWith('alexandria:state-seq:')) localStorage.removeItem(k);
        }
      } catch {}
    }).catch(() => {});
  };
  const freshGoto = async (hash) => {
    await clearClientState();
    if (page.url() !== 'about:blank') await page.goto('about:blank').catch(() => {});
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nopharos=1&nav=left&theme=proof&light=night${hash}`, { waitUntil: 'load' });
  };
  const ensureRailOpen = async () => {
    const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true' && document.documentElement.dataset.railPeek !== 'true');
    if (folded) {
      await page.locator('#rail-fold').click();
      await page.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true' || document.documentElement.dataset.railPeek === 'true');
    }
  };

  let stateSeq = Date.now() * 1000;
  const putState = async (patch) => {
    await clearClientState();
    await page.goto('about:blank').catch(() => {});
    for (const [key, value] of Object.entries(patch)) {
      stateSeq = Math.max(stateSeq + 1_000_000, Date.now() * 1000 + 1_000_000);
      const res = await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value, seq: stateSeq }),
      });
      assert.equal(res.ok, true, `PUT /api/state ${key} failed: ${res.status}`);
    }
  };

  await runner.check('Mouse: Reader -> Notes (auto-picked with restored scroll) -> another note replaces it in Back, Forward, Lately, and across reload', async () => {
    await putState({
      'last.notes': 'Fieldwork/Long Soundings.md',
      'note.scroll': { 'Fieldwork/Long Soundings.md': { top: 420, seen: [] } },
      lately: [],
    });
    await freshGoto(`#reader/t-${WALDEN}-1`);
    await page.waitForSelector('.book .blk');

    // Open left bar and click Notes (auto-opens Long Soundings and restores its scroll without touching).
    await ensureRailOpen();
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Long Soundings.md'));
    await page.waitForSelector('.sheet');
    await page.waitForSelector('#rail-here .nc-crumb[data-dest=""]');

    // Leave at once via the Notes sidebar to Characters/Clara.md without touching Long Soundings.
    await page.locator('#rail-here .nc-crumb[data-dest=""]').click();
    await page.locator('#rail-here .nc-tree a.nc-dir').filter({ hasText: 'Characters' }).first().click();
    await page.locator('#rail-here .nc-tree a.nc-note').filter({ hasText: 'Clara' }).first().click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Characters/Clara.md'));
    await page.waitForSelector('.sheet');

    // Lately (empty Search) must not list Long Soundings from trail or store('lately').
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) [role="option"]');
    const latelyTexts = await page.evaluate(() => [...document.querySelectorAll('#finder [role="option"]')].map((el) => el.textContent.trim()));
    assert.equal(latelyTexts.some((t) => /Long Soundings/.test(t)), false, `untouched auto-picked note must not appear in Lately: ${JSON.stringify(latelyTexts)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder', { state: 'hidden' });

    // 1st Back goes straight to Reader; 1st Forward goes straight to Clara.
    await page.locator('#back').click();
    await page.waitForFunction((w) => location.hash.startsWith(`#reader/t-${w}`), WALDEN);
    await page.locator('#forward').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Characters/Clara.md'));

    // Reload on Clara: 1st Back still returns straight to Reader, Forward straight to Clara.
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sheet');
    await page.locator('#back').click();
    await page.waitForFunction((w) => location.hash.startsWith(`#reader/t-${w}`), WALDEN);
    await page.locator('#forward').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Characters/Clara.md'));
  });

  await runner.check('Keys: Library -> 4 (Notes auto-opens last note) -> Ctrl+O picks another note -> 1st Alt+Left returns to Library', async () => {
    await putState({ 'last.notes': 'Characters/Clara.md' });
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');

    // Press 4 -> Notes auto-opens Clara (last visited note).
    await page.keyboard.press('4');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Characters/Clara.md'));
    await page.waitForSelector('.sheet');

    // Immediately open Tide Tables via Ctrl+O without touching Clara.
    await page.keyboard.press('Control+o');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.type('Tide Tables');
    const hit = page.locator('#finder [role="option"]').filter({ hasText: /Tide Tables/ }).first();
    await hit.waitFor({ state: 'visible' });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Fieldwork/Tide Tables.md'));

    // 1st Alt+Left goes straight back to Library; 1st Alt+Right goes straight forward to Tide Tables.
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf');
    assert.equal(await page.evaluate(() => location.hash), '#library');
    await page.keyboard.press('Alt+ArrowRight');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Fieldwork/Tide Tables.md'));
  });

  await runner.check('Scrolled auto-picked note becomes a normal step in Back and Forward', async () => {
    await putState({ 'last.notes': 'Fieldwork/Long Soundings.md', 'note.scroll': {} });
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');

    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Long Soundings.md'));
    await page.waitForSelector('.sheet');

    // User scrolls inside the note page -> marks it touched.
    await page.waitForSelector('.ns.scroller .sheet > p.md-block');
    const scrollerBox = await page.locator('.ns.scroller').boundingBox();
    await page.mouse.move(scrollerBox.x + scrollerBox.width / 2, scrollerBox.y + scrollerBox.height / 2);
    await page.mouse.wheel(0, 420);
    await page.waitForFunction(() => (document.querySelector('.ns.scroller')?.scrollTop || 0) > 50);

    // Navigate to Tide Tables in the same folder.
    await page.locator('#rail-here .nc-tree a.nc-note').filter({ hasText: 'Tide Tables' }).first().click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Tide Tables.md'));

    // 1st Back returns to Long Soundings, 2nd Back returns to Library.
    await page.locator('#back').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Long Soundings.md'));
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf');
  });

  await runner.check('Typed auto-picked note becomes a normal step, keeps every typed word, and survives reload', async () => {
    await putState({ 'last.notes': 'Fieldwork/Long Soundings.md', 'note.scroll': {} });
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');

    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Long Soundings.md'));
    await page.waitForSelector('.ns .sheet > p.md-block');

    // Click into the note body and type a unique phrase.
    await page.locator('.ns .sheet > p.md-block').first().click();
    const editor = page.locator('.ns .sheet textarea.md-edit').first();
    await editor.waitFor({ state: 'visible' });
    await page.keyboard.type('Kept through the fog. ');

    // Leave promptly for Tide Tables, then reload.
    await page.locator('#rail-here .nc-tree a.nc-note').filter({ hasText: 'Tide Tables' }).first().click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Tide Tables.md'));
    await page.waitForSelector('.sheet');
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sheet');

    // 1st Back returns to Long Soundings with typed words intact; 2nd Back returns to Library.
    await page.locator('#back').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Long Soundings.md'));
    await page.waitForSelector('.ns .sheet > p.md-block');
    const bodyText = await page.locator('.ns .sheet').innerText();
    assert.ok(bodyText.includes('Kept through the fog.'), `typed words must survive leaving and reload, got: ${bodyText.slice(0, 160)}`);
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf');
  });

  await runner.check('Dwelling past the timeout keeps an untouched auto-picked note as a normal step', async () => {
    await putState({ 'last.notes': 'Fieldwork/Tide Tables.md' });
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');
    await page.evaluate(() => { window.__axPickedMs = 250; });

    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Tide Tables.md'));
    await page.waitForSelector('.sheet');
    await page.waitForFunction(() => {
      const saved = JSON.parse(sessionStorage.getItem('alexandria.trail') || '{}');
      return !saved.entries?.[saved.at]?.picked;
    });

    await page.locator('#rail-here .nc-tree a.nc-note').filter({ hasText: 'Long Soundings' }).first().click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Long Soundings.md'));

    await page.locator('#back').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Tide Tables.md'));
    await page.evaluate(() => { window.__axPickedMs = 0; });
  });

  await runner.check('Narrow same-place rule: Reader -> Notes (untouched) -> Library keeps Notes in Back', async () => {
    await putState({ 'last.notes': 'Fieldwork/Tide Tables.md' });
    await freshGoto(`#reader/t-${WALDEN}-1`);
    await page.waitForSelector('.book .blk');

    await ensureRailOpen();
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Tide Tables.md'));
    await page.waitForSelector('.sheet');

    // Leave Notes for a DIFFERENT place (Library) without touching Tide Tables.
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf');

    // 1st Back returns to Notes (Tide Tables), 2nd Back returns to Reader.
    await page.locator('#back').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Tide Tables.md'));
    await page.locator('#back').click();
    await page.waitForFunction((w) => location.hash.startsWith(`#reader/t-${w}`), WALDEN);
  });

  await runner.check('Same rule for Settings, Studio (auto-opened chapter vs pressed dashboard), and Reader', async () => {
    // 1. Settings: Library -> Settings (auto-opens Look) -> Agents in rail -> 1st Back returns to Library
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');
    await ensureRailOpen();
    await page.locator('#to-settings').click();
    await page.waitForSelector('.page.settings .set-look');
    await page.locator('#rail-here a[href="#settings/agents"]').click();
    await page.waitForSelector('.page.settings .set-agents');
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf');

    // 2. Studio dashboard pressed -> counts as seen (Reader -> Studio dashboard -> Write -> Back = dashboard -> Back = Reader)
    await putState({ ['writtenDay.' + MS]: '' });
    await freshGoto(`#reader/t-${WALDEN}-1`);
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('3');
    await page.waitForSelector('.page.studio-front .sf-write');
    await page.locator('.sf-write').click();
    await page.waitForSelector('.writing-page .cm-content');
    await page.locator('#back').click();
    await page.waitForSelector('.page.studio-front .sf-write');
    await page.locator('#back').click();
    await page.waitForFunction((w) => location.hash.startsWith(`#reader/t-${w}`), WALDEN);

    // 3. Studio auto-opened chapter (written today) -> the book's front via Studio in the left bar without touching -> 1st Back returns to Library
    await putState({ ['writtenDay.' + MS]: new Date().toDateString(), 'last.studio': `${MS}/02` });
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');
    await ensureRailOpen();
    await page.locator('#places a[href="#studio"]').click();
    await page.waitForSelector('.writing-page .cm-content');
    await ensureRailOpen();
    await page.locator('#places a[href="#studio"]').click();
    await page.waitForSelector('.page.studio-front .sf-write');
    await page.locator('#back').click();
    await page.waitForFunction(() => location.hash === '#library', null, { timeout: 10000 }).catch(async () => {
      const diag = await page.evaluate(async () => {
        const r = await import('/ui/js/router.js');
        return { hash: location.hash, at: r.trail.at, entries: r.trail.entries.map((e) => ({ hash: e.hash, picked: !!e.picked, slot: e.slot })) };
      });
      throw new Error(`Studio auto-pick Back did not return to #library: ${JSON.stringify(diag)}`);
    });
    await page.waitForSelector('.page.library .shelf');

    // 4. Reader auto-opened chapter -> another chapter from rail without touching -> 1st Back returns to Library
    await putState({ 'last.reader': `t-${WALDEN}-1` });
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');
    await ensureRailOpen();
    await page.locator('#places a[href="#reader"]').click();
    await page.waitForSelector('.book .blk');
    await ensureRailOpen();
    await page.waitForSelector('#rail-here .rh-ch');
    await page.locator('#rail-here .rh-ch').nth(2).click();
    await page.waitForFunction((w) => location.hash.startsWith(`#reader/t-${w}-`) && !location.hash.endsWith('-1'), WALDEN);
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf');
  });

  await runner.check('back() and goToTrail() sync location.hash via replaceState when slot delta is non-negative / zero', async () => {
    await freshGoto('#library');
    await page.waitForSelector('.page.library .shelf');
    await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      r.go('#settings/agents');
    });
    await page.waitForSelector('.page.settings .set-agents');
    await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      r.go('#settings/about');
    });
    await page.waitForSelector('.page.settings .set-about');

    // Force zero/non-negative slot deltas so back() and goToTrail() take their fallback branches.
    await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      const curSlot = r.trail.entries[r.trail.at].slot;
      r.trail.entries[1].slot = curSlot;
      r.trail.entries[0].slot = curSlot;
      r.back();
    });
    await page.waitForSelector('.page.settings .set-agents');
    const afterBack = await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      return { hash: location.hash, at: r.trail.at, ax: history.state?.ax };
    });
    assert.deepEqual(afterBack, { hash: '#settings/agents', at: 1, ax: 1 });

    await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      r.goToTrail(0);
    });
    await page.waitForSelector('.page.library .shelf');
    const afterJump = await page.evaluate(async () => {
      const r = await import('/ui/js/router.js');
      return { hash: location.hash, at: r.trail.at, ax: history.state?.ax };
    });
    assert.deepEqual(afterJump, { hash: '#library', at: 0, ax: 0 });

    // Forward still advances cleanly after the replaceState fallback.
    await page.locator('#forward').click();
    await page.waitForSelector('.page.settings .set-agents');
    assert.equal(await page.evaluate(() => location.hash), '#settings/agents');
  });

  await runner.check('zero uncaught page errors', () => {
    assert.deepEqual(errors, []);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}

if (runner.finish()) process.exit(1);
