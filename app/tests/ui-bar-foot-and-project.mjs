#!/usr/bin/env node
// Verifies two left-bar invariants:
// 1. While the bar floats over a page whose foot begins at the left (Studio writing, Reader scroll & facing, Graph),
//    every foot control keeps its exact geometry (0 px shift), any control or slip the bar would slice fades out
//    softly (opacity 0, pointer-events none) while the bar is there, clear controls stay visible, and everything
//    comes back cleanly when the bar leaves — across 1920x1080, 2560x1440, and 1280x800, default / narrow / wide
//    bar widths, in Proof night, Mordant day, and Legenda night.
// 2. Studio's PROJECT two-column grid shares common row tops and text baselines across left and right columns
//    (buttons and links alike) in all eleven themes at 1920x1080 and 1280x800.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bar-foot-proj-'));
await generateSyntheticArchive({ archiveDir: archive, books: 4, chapters: 4, notes: 4, manuscripts: 1, memories: 2, seed: 91, force: true });

const msId = 'ms-foot-proj';
const msDir = path.join(archive, 'manuscripts', msId);
fs.mkdirSync(msDir, { recursive: true });
fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
  id: msId,
  title: 'The Winter Harbour Soundings',
  chapters: [
    { n: 1, title: 'Chapter 1: Watch at Pier 1', file: '01-pier.md', status: 'draft' },
    { n: 2, title: 'Chapter 2: Low Water at the Mole', file: '02-mole.md', status: 'draft' },
  ],
}, null, 2));
fs.writeFileSync(path.join(msDir, '01-pier.md'), 'Lantern light fell across the wet stone of the breakwater while the tide turned along the mole.\n\nThe harbour bell sounded twice before midnight.\n');
fs.writeFileSync(path.join(msDir, '02-mole.md'), 'Morning fog settled over the outer pilings.\n');

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];
const shotsDir = process.env.BAR_FOOT_SHOTS || '';

async function foldBar(page) {
  const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
  if (!folded) {
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
  }
  await page.mouse.move(Math.max(700, (page.viewportSize()?.width || 1280) - 80), 300);
  await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 4000 });
  await page.waitForFunction(() => document.querySelectorAll('.rail-foot-cut').length === 0, null, { timeout: 4000 });
}

async function hoverFloat(page) {
  await page.mouse.move(4, 320, { steps: 6 });
  await page.waitForFunction(() => {
    const h = document.getElementById('head');
    return document.documentElement.dataset.railPeek === 'true' && h && h.getBoundingClientRect().left >= -1;
  }, null, { timeout: 4000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function leaveFloat(page) {
  const w = page.viewportSize()?.width || 1280;
  await page.mouse.move(w - 80, 320, { steps: 6 });
  await page.waitForFunction(() => !document.documentElement.dataset.railPeek && document.querySelectorAll('.rail-foot-cut').length === 0, null, { timeout: 4000 });
}

async function measureFoot(page, footSel) {
  return page.evaluate((sel) => {
    const head = document.getElementById('head');
    const barRight = head ? Math.ceil(head.getBoundingClientRect().width) : 0;
    const peeking = document.documentElement.dataset.railPeek === 'true';
    const foot = document.querySelector(sel);
    if (!foot) return null;
    const isGraph = foot.classList.contains('gfoot');
    const items = isGraph
      ? [foot]
      : [...foot.querySelectorAll(':scope > .acts > :not(.ocr-foot), :scope > .acts > .ocr-foot > *, :scope > .middle > .read-place')];
    return {
      barRight,
      peeking,
      items: items
        .filter((el) => !el.hidden && getComputedStyle(el).display !== 'none')
        .map((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            label: (el.textContent.trim() || el.className).slice(0, 28),
            left: Math.round(r.left),
            top: Math.round(r.top),
            width: Math.round(r.width),
            height: Math.round(r.height),
            right: Math.round(r.right),
            opacity: +parseFloat(cs.opacity).toFixed(3),
            pe: cs.pointerEvents,
            cut: el.classList.contains('rail-foot-cut'),
          };
        })
        .filter((it) => it.width > 0 && it.height > 0),
    };
  }, footSel);
}

async function waitFootSettledOpacity(page, footSel) {
  await page.waitForFunction((sel) => {
    const foot = document.querySelector(sel);
    if (!foot) return false;
    const cut = foot.classList.contains('rail-foot-cut') ? [foot] : [...foot.querySelectorAll('.rail-foot-cut')];
    return cut.every((el) => parseFloat(getComputedStyle(el).opacity) < 0.02);
  }, footSel, { timeout: 3000 });
}

async function waitFootRestoredOpacity(page, footSel) {
  await page.waitForFunction((sel) => {
    const foot = document.querySelector(sel);
    if (!foot) return false;
    const els = foot.classList.contains('gfoot')
      ? [foot]
      : [...foot.querySelectorAll(':scope > .acts > :not(.ocr-foot), :scope > .middle > .read-place')];
    return els.filter((el) => !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
      .every((el) => !el.classList.contains('rail-foot-cut') && parseFloat(getComputedStyle(el).opacity) > 0.5);
  }, footSel, { timeout: 3000 });
}

try {
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
  const work = corpus.works[0];
  const texts = (await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json()).texts;
  const ch1 = texts[0].id;

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(String(e)));

  // Seed left nav and folded reading/writing
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#studio/${msId}/01`, { waitUntil: 'load' });
  await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
  await page.evaluate(async () => {
    const st = window.AX.store;
    st.set('nav', 'left', { immediate: true });
    st.set('nav.keep.reader', false, { immediate: true });
    st.set('nav.keep.writing', false, { immediate: true });
    await st.settled();
  });

  // 1. Foot occlusion across 1920x1080, 2560x1440, 1280x800 in Studio writing, Reader scrolled, Reader facing, Graph
  await runner.check('Floating bar fades cut foot controls in place (0 px shift) and restores them across 1920, 2560, and 1280', async () => {
    const matrix = [
      { vp: { width: 1920, height: 1080 }, theme: 'proof', light: 'night', places: ['studio', 'reader-scroll', 'reader-facing', 'graph'] },
      { vp: { width: 2560, height: 1440 }, theme: 'proof', light: 'night', places: ['studio', 'reader-scroll', 'reader-facing', 'graph'] },
      { vp: { width: 1280, height: 800 }, theme: 'proof', light: 'night', places: ['studio', 'reader-scroll', 'reader-facing', 'graph'] },
      { vp: { width: 1920, height: 1080 }, theme: 'mordant', light: 'day', places: ['studio', 'reader-scroll'] },
      { vp: { width: 1280, height: 800 }, theme: 'mordant', light: 'day', places: ['studio', 'reader-facing', 'graph'] },
      { vp: { width: 1920, height: 1080 }, theme: 'legenda', light: 'night', places: ['studio', 'reader-scroll'] },
      { vp: { width: 1280, height: 800 }, theme: 'legenda', light: 'night', places: ['studio', 'reader-facing'] },
    ];

    for (const row of matrix) {
      await page.setViewportSize(row.vp);
      for (const kind of row.places) {
        let hash = `#studio/${msId}/01`;
        let footSel = '.desk-host > .read-foot';
        if (kind === 'reader-scroll' || kind === 'reader-facing') {
          hash = `#reader/${ch1}`;
          footSel = '.reading-host > .read-foot';
        } else if (kind === 'graph') {
          hash = '#graph';
          footSel = '.page.graph .gfoot';
        }
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${row.theme}&light=${row.light}&nav=left&nohint&nopharos=1${hash}`, { waitUntil: 'load' });
        if (kind === 'reader-scroll' || kind === 'reader-facing') {
          const wantTurned = kind === 'reader-facing';
          await page.waitForSelector('.reading-host > .read-foot', { timeout: 15000 });
          const curTurned = await page.evaluate(() => document.documentElement.classList.contains('book-pages'));
          if (curTurned !== wantTurned) {
            await page.evaluate(async (t) => {
              const s = window.AX.store;
              s.set('type', { ...(s.get('type', {}) || {}), turned: t }, { immediate: true });
              await s.settled();
            }, wantTurned);
            await page.reload({ waitUntil: 'load' });
          }
          await page.waitForSelector(wantTurned ? '.book.turned .blk' : '.book.scrolled .blk', { timeout: 15000 });
          await page.waitForSelector('.read-foot .read-door', { timeout: 6000 }).catch(() => {});
          await page.waitForFunction(
            () => !document.querySelector('.read-foot .read-approx') && !/~\d/.test(document.querySelector('.read-foot .read-place')?.textContent || ''),
            null,
            { timeout: 12000 },
          ).catch(() => {});
          // Wait until .read-place finishes any async reading-time/page-count hydration so before/during/after compare settled layout
          let prevPlaceSig = '';
          for (let tries = 0; tries < 10; tries++) {
            const sig = await page.evaluate(() => {
              const p = document.querySelector('.read-foot .read-place');
              if (!p) return '';
              const r = p.getBoundingClientRect();
              return `${p.textContent.trim()}|${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
            });
            if (sig && sig === prevPlaceSig) break;
            prevPlaceSig = sig;
            await page.waitForTimeout(180);
          }
          // Keep foot visible (wake away state on facing pages so foot opacity is measurable)
          await page.evaluate(() => {
            document.querySelector('.reading-host')?.classList.remove('away');
            document.documentElement.classList.remove('book-away');
            document.body.classList.remove('book-away');
          });
        } else if (kind === 'studio') {
          await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
          await page.evaluate(() => {
            document.querySelector('.desk-host')?.classList.remove('away');
            document.body.classList.remove('writing', 'quiet', 'chrome-quiet');
          });
        } else {
          await page.waitForSelector('.page.graph .gfoot', { timeout: 15000 });
        }

        await foldBar(page);
        await waitFootRestoredOpacity(page, footSel);
        const before = await measureFoot(page, footSel);
        assert.ok(before && before.items.length > 0, `${row.theme} ${row.vp.width} ${kind}: foot items missing`);

        await hoverFloat(page);
        await waitFootSettledOpacity(page, footSel);
        const during = await measureFoot(page, footSel);

        if (shotsDir && ((row.vp.width === 1920 && kind === 'studio') || (row.vp.width === 1280 && (kind === 'studio' || kind === 'reader-facing' || kind === 'graph')))) {
          fs.mkdirSync(shotsDir, { recursive: true });
          await page.screenshot({ path: path.join(shotsDir, `${row.theme}-${row.light}-${row.vp.width}-${kind}.png`) });
        }

        // Geometry must stay identical (0 px shift)
        const boxOf = (arr) => arr.map(({ label, left, top, width, height }) => ({ label, left, top, width, height }));
        assert.deepEqual(boxOf(during.items), boxOf(before.items), `${row.theme} ${row.vp.width} ${kind}: foot controls moved during peek`);

        // Every item overlapping/sliced by barRight must be faded out; clear items must remain visible
        for (const it of during.items) {
          if (it.left < during.barRight) {
            assert.equal(it.cut, true, `${row.theme} ${row.vp.width} ${kind}: "${it.label}" [${it.left}..${it.right}] cut by barRight=${during.barRight} must have .rail-foot-cut`);
            assert.ok(it.opacity < 0.02, `${row.theme} ${row.vp.width} ${kind}: cut "${it.label}" opacity must be 0, got ${it.opacity}`);
            assert.equal(it.pe, 'none', `${row.theme} ${row.vp.width} ${kind}: cut "${it.label}" must have pointer-events: none`);
          } else {
            assert.equal(it.cut, false, `${row.theme} ${row.vp.width} ${kind}: clear "${it.label}" [${it.left}..${it.right}] past barRight=${during.barRight} must not be faded`);
            assert.ok(it.opacity > 0.5, `${row.theme} ${row.vp.width} ${kind}: clear "${it.label}" opacity must stay visible, got ${it.opacity}`);
          }
        }

        await leaveFloat(page);
        await waitFootRestoredOpacity(page, footSel);
        const after = await measureFoot(page, footSel);
        assert.deepEqual(boxOf(after.items), boxOf(before.items), `${row.theme} ${row.vp.width} ${kind}: foot controls moved after peek`);
        for (const it of after.items) {
          assert.equal(it.cut, false, `${row.theme} ${row.vp.width} ${kind}: "${it.label}" kept .rail-foot-cut after leave`);
          assert.ok(it.opacity > 0.5, `${row.theme} ${row.vp.width} ${kind}: "${it.label}" did not return after leave (opacity ${it.opacity})`);
        }
      }
    }
  });

  // 2. Wide (460 px) and narrow (220 px) floating bar widths update foot fade accurately (including live resize)
  await runner.check('Narrow (220 px) and wide (460 px) floating bars fade only what they cut and leave clear controls visible', async () => {
    for (const [vp, hash, footSel] of [
      [{ width: 1920, height: 1080 }, `#studio/${msId}/01`, '.desk-host > .read-foot'],
      [{ width: 1920, height: 1080 }, `#reader/${ch1}`, '.reading-host > .read-foot'],
      [{ width: 1280, height: 800 }, `#studio/${msId}/01`, '.desk-host > .read-foot'],
    ]) {
      await page.setViewportSize(vp);
      for (const barW of [220, 460]) {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1${hash}`, { waitUntil: 'load' });
        await page.waitForSelector(footSel, { timeout: 15000 });
        if (hash.startsWith('#reader/')) {
          await page.evaluate(async () => {
            const s = window.AX.store;
            s.set('type', { ...(s.get('type', {}) || {}), turned: false }, { immediate: true });
            await s.settled();
          });
          await page.reload({ waitUntil: 'load' });
          await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
          await page.evaluate(() => { document.querySelector('.reading-host')?.classList.remove('away'); });
        } else {
          await page.evaluate(() => { document.querySelector('.desk-host')?.classList.remove('away'); });
        }
        // Apply custom bar width via saved preference (same as drag-resizing the bar)
        await page.evaluate(async (w) => {
          window.AX.store.set('nav.width', w, { immediate: true });
          await window.AX.store.settled();
        }, barW);
        await page.reload({ waitUntil: 'load' });
        await page.waitForSelector(footSel, { timeout: 15000 });
        await page.evaluate(() => {
          document.querySelector('.reading-host')?.classList.remove('away');
          document.querySelector('.desk-host')?.classList.remove('away');
        });

        await foldBar(page);
        await hoverFloat(page);
        await waitFootSettledOpacity(page, footSel);
        const during = await measureFoot(page, footSel);
        assert.ok(during.barRight >= barW - 4 && during.barRight <= barW + 4, `expected barRight ~${barW}, got ${during.barRight}`);
        if (shotsDir && vp.width === 1920 && hash.startsWith('#studio/')) {
          fs.mkdirSync(shotsDir, { recursive: true });
          await page.screenshot({ path: path.join(shotsDir, `proof-night-1920-studio-w${barW}.png`) });
        }
        for (const it of during.items) {
          if (it.left < during.barRight) {
            assert.equal(it.cut, true, `w=${barW} ${vp.width} ${hash}: cut "${it.label}" [${it.left}..${it.right}] must fade`);
            assert.ok(it.opacity < 0.02, `w=${barW} ${vp.width} ${hash}: cut "${it.label}" opacity=${it.opacity}`);
          } else {
            assert.equal(it.cut, false, `w=${barW} ${vp.width} ${hash}: clear "${it.label}" [${it.left}..${it.right}] must stay visible`);
            assert.ok(it.opacity > 0.5, `w=${barW} ${vp.width} ${hash}: clear "${it.label}" opacity=${it.opacity}`);
          }
        }
        await leaveFloat(page);
        await waitFootRestoredOpacity(page, footSel);
      }
    }
    // Reset custom bar width
    await page.evaluate(async () => {
      window.AX.store.set('nav.width', null, { immediate: true });
      await window.AX.store.settled();
    });
  });

  // 3. Studio PROJECT grid rows share exact vertical alignment across left and right columns in all 11 themes
  await runner.check('Studio PROJECT grid aligns left and right columns on common rows in all 11 themes (1920 and 1280)', async () => {
    const ALL_THEMES = [
      ['proof', 'night'],
      ['mordant', 'day'],
      ['legenda', 'night'],
      ['legenda', 'day'],
      ['glossa', 'day'],
      ['habitus', 'day'],
      ['tacet', 'day'],
      ['engine', 'day'],
      ['fairsheet', 'day'],
      ['lucubration', 'night'],
      ['selvedge', 'day'],
      ['zwischenraum', 'day'],
    ];

    for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(vp);
      for (const [theme, light] of ALL_THEMES) {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nav=left&nohint&nopharos=1#studio/${msId}/01`, { waitUntil: 'load' });
        await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
        await hoverFloat(page);
        await page.waitForFunction(() => document.querySelectorAll('#rail-here.is-studio .rh-tools-grid .rh-item').length >= 7, null, { timeout: 5000 });

        const rows = await page.evaluate(() => {
          const items = [...document.querySelectorAll('#rail-here.is-studio .rh-tools-grid .rh-item')];
          return items.map((el) => {
            const r = el.getBoundingClientRect();
            const labelEl = el.querySelector('.rh-name') || el;
            const range = document.createRange();
            range.selectNodeContents(labelEl);
            const tr = range.getBoundingClientRect();
            return {
              text: el.textContent.trim(),
              tag: el.tagName,
              top: r.top,
              height: r.height,
              txtTop: tr.top,
              txtBottom: tr.bottom,
              sw: el.scrollWidth,
              cw: el.clientWidth,
            };
          });
        });

        assert.equal(rows.length, 7, `${theme}/${light} ${vp.width}: expected 7 PROJECT items, got ${rows.length}`);
        for (let i = 0; i + 1 < rows.length; i += 2) {
          const L = rows[i];
          const R = rows[i + 1];
          assert.ok(Math.abs(L.top - R.top) <= 0.5, `${theme}/${light} ${vp.width}: row ${i / 2 + 1} box top mismatch (${L.text}=${L.top.toFixed(2)}, ${R.text}=${R.top.toFixed(2)})`);
          assert.ok(Math.abs(L.height - R.height) <= 0.5, `${theme}/${light} ${vp.width}: row ${i / 2 + 1} box height mismatch (${L.text}=${L.height.toFixed(2)}, ${R.text}=${R.height.toFixed(2)})`);
          assert.ok(Math.abs(L.txtTop - R.txtTop) <= 0.5, `${theme}/${light} ${vp.width}: row ${i / 2 + 1} text top mismatch (${L.text}=${L.txtTop.toFixed(2)}, ${R.text}=${R.txtTop.toFixed(2)})`);
          assert.ok(Math.abs(L.txtBottom - R.txtBottom) <= 0.5, `${theme}/${light} ${vp.width}: row ${i / 2 + 1} text bottom mismatch (${L.text}=${L.txtBottom.toFixed(2)}, ${R.text}=${R.txtBottom.toFixed(2)})`);
        }
        for (const it of rows) {
          assert.ok(it.sw <= it.cw + 1, `${theme}/${light} ${vp.width}: "${it.text}" clipped (${it.sw} > ${it.cw})`);
        }
        await leaveFloat(page);
      }
    }
  });

  // 4. Disabled Back / Forward buttons in #rail-corner are visibly fainter than bar ink in all 11 themes, day and night
  await runner.check('Disabled Back and Forward in left bar are visibly fainter than bar ink in all 11 themes, day and night', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    const ALL_11 = ['proof', 'mordant', 'legenda', 'glossa', 'habitus', 'tacet', 'engine', 'fairsheet', 'lucubration', 'selvedge', 'zwischenraum'];
    const bad = await page.evaluate(async (themes) => {
      const { wear } = await import('/ui/js/themes.js');
      const alphaOf = (c) => {
        const m = String(c).match(/rgba?\([^,]+,[^,]+,[^,]+(?:,\s*([\d.]+))?\)|\/\s*([\d.]+)\s*\)/);
        if (!m) return 1;
        return m[1] !== undefined ? parseFloat(m[1]) : m[2] !== undefined ? parseFloat(m[2]) : 1;
      };
      const problems = [];
      for (const t of themes) {
        for (const light of ['day', 'night']) {
          wear(t, light);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const head = document.getElementById('head');
          const b = document.getElementById('back');
          const f = document.getElementById('forward');
          if (!head || !b || !f) { problems.push(`${t}/${light}: missing controls`); continue; }
          const headColor = getComputedStyle(head).color;
          for (const btn of [b, f]) {
            if (!btn.disabled) continue;
            const col = getComputedStyle(btn).color;
            const a = alphaOf(col);
            if (col === headColor || a > 0.55) {
              problems.push(`${t}/${light} #${btn.id}: color=${col} head=${headColor} alpha=${a}`);
            }
          }
        }
      }
      return problems;
    }, ALL_11);
    assert.deepEqual(bad, [], `Disabled Back/Forward not visibly faint: ${JSON.stringify(bad)}`);
  });

  await ctx.close();
  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
