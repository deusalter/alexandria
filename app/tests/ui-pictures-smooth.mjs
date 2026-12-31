#!/usr/bin/env node
// Profile & regression test for #graph/pictures at 2560x1440: arrival, sheet-to-sheet leafing, partial sideways scroll,
// and wide-window sheet loading. Painting washes and draft reveal are in ui-pictures-smooth-paint.mjs.
import { must, profile, runPicturesSmooth } from './helpers/pictures-smooth.mjs';

await runPicturesSmooth(async ({ runner, page, cdp, measureBaseline }) => {
  await runner.check('profile on arrival and sheet-to-sheet scrolling at 2560x1440', async () => {
    const { baseline, judgeSmooth } = await measureBaseline();

    // Scenario A: Arrival at #graph/pictures with 16 sheets
    const arrival = await profile(cdp, page, 'arrival', async () => {
      await page.evaluate(() => (location.hash = '#graph/pictures'));
      await page.waitForSelector('.pictures[data-ready]');
      await page.waitForTimeout(500);
    });

    // Scenario B: Going from sheet to sheet across paintings and into the plain graphs
    const emptyDuringMove = [];
    const leafing = await profile(cdp, page, 'leafing', async () => {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(350);
      for (let i = 0; i < 11; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(260);
        if (i >= 8) {
          const miss = await page.evaluate(() => {
            const strip = document.querySelector('.sheets');
            const sr = strip.getBoundingClientRect();
            return [...strip.children]
              .filter(el => {
                const r = el.getBoundingClientRect();
                return r.right > sr.left + 2 && r.left < sr.right - 2;
              })
              .filter(el => {
                const img = el.querySelector('.sh-pic[src], .sh-under[src]');
                return !(img && img.complete && img.naturalWidth > 0);
              })
              .map(el => el.dataset.id);
          });
          if (miss.length) emptyDuringMove.push({ step: i, miss });
        }
      }
      await page.waitForTimeout(350);
    });
    must(emptyDuringMove.length === 0, `visible sheets were empty while leafing: ${JSON.stringify(emptyDuringMove)}`);

    // Let smooth scroll finish, then ensure we are standing on a plain graph (under heavy CI load, rapid leafing can settle a sheet early).
    await page.waitForTimeout(700);
    for (let k = 0; k < 4; k++) {
      const hereId = await page.evaluate(() => document.querySelector('.sh[data-here]')?.dataset.id || '');
      if (hereId.startsWith('plain-')) break;
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(450);
    }

    // Once settled on the target plain graph, it must carry its rendered picture and every peeking sheet on screen must carry a loaded image.
    await page.waitForFunction(
      () => {
        const strip = document.querySelector('.sheets');
        const sr = strip?.getBoundingClientRect();
        const here = strip?.querySelector('.sh[data-here]');
        if (!strip || !sr || !here || !String(here.dataset.id || '').startsWith('plain-')) return false;
        const hr = here.getBoundingClientRect();
        if (Math.abs((hr.left + hr.right) / 2 - (sr.left + sr.right) / 2) > 80) return false;
        const vis = [...strip.children].filter(el => {
          const r = el.getBoundingClientRect();
          return r.right > sr.left + 2 && r.left < sr.right - 2;
        });
        return (
          vis.length > 0 &&
          vis.every(el => {
            const img = el.querySelector('.sh-pic[src], .sh-under[src]');
            if (!(img && img.complete && img.naturalWidth > 0)) return false;
            return el === here ? !img.dataset.sketch : true;
          })
        );
      },
      null,
      { timeout: 120000 },
    );

    // Partial sideways gesture check (without snapping): scroll +420px from the current sheet (before halfway to next)
    // and assert every sheet physically intersecting the strip carries a loaded image within 150ms (a single human beat).
    await page.setViewportSize({ width: 2560, height: 900 });
    await page.waitForTimeout(200);
    const partialResult = await page.evaluate(async () => {
      const strip = document.querySelector('.sheets');
      const missingNow = () => {
        const sr = strip.getBoundingClientRect();
        return [...strip.children]
          .filter(el => {
            const r = el.getBoundingClientRect();
            return r.right > sr.left + 2 && r.left < sr.right - 2;
          })
          .map(el => {
            const img = el.querySelector('.sh-pic[src], .sh-under[src], .sh-pic, .sh-under');
            const ok = !!(img && img.getAttribute('src') && img.complete && img.naturalWidth > 0);
            return ok
              ? null
              : {
                  id: el.dataset.id,
                  far: el.hasAttribute('data-far'),
                  hasSrc: !!img?.getAttribute('src'),
                  complete: !!img?.complete,
                  nw: img?.naturalWidth || 0,
                  asked: !!img?.alexandriaAsked,
                };
          })
          .filter(Boolean);
      };
      const t0 = performance.now();
      strip.scrollLeft += 420;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const after2Raf = missingNow();
      let miss = after2Raf;
      while (miss.length > 0 && performance.now() - t0 < 150) {
        await new Promise(r => requestAnimationFrame(r));
        miss = missingNow();
      }
      const elapsedMs = Math.round(performance.now() - t0);
      const here = document.querySelector('.sh[data-here]')?.dataset.id || null;
      return { here, elapsedMs, after2Raf, miss };
    });
    console.log('PARTIAL_SCROLL:', JSON.stringify(partialResult));
    must(
      partialResult.miss.length === 0,
      `partial sideways scroll exposed empty sheets after ${partialResult.elapsedMs}ms: ${JSON.stringify(partialResult)}`,
    );

    // Wide-window check (2560x720): even sheets 2 steps away that intersect the strip must carry a picture (never empty background).
    await page.setViewportSize({ width: 2560, height: 720 });
    await page.waitForTimeout(250);
    const wideMiss = await page.evaluate(() => {
      const strip = document.querySelector('.sheets');
      const sr = strip.getBoundingClientRect();
      return [...strip.children]
        .filter(el => {
          const r = el.getBoundingClientRect();
          return r.right > sr.left + 2 && r.left < sr.right - 2;
        })
        .filter(el => {
          const img = el.querySelector('.sh-pic[src], .sh-under[src]');
          return !(img && img.complete && img.naturalWidth > 0);
        })
        .map(el => el.dataset.id);
    });
    must(wideMiss.length === 0, `visible sheets empty at 2560x720: ${JSON.stringify(wideMiss)}`);

    must(arrival.decoded <= 6, `arrival decoded ${arrival.decoded} images (${arrival.decodedMP} MP) instead of only visible sheets`);
    must(arrival.liveSheets <= 6, `arrival kept all ${arrival.liveSheets}/${arrival.totalSheets} sheets alive`);
    must(leafing.activeFilters.every(f => !f.includes('sh-water')), `SVG filter #sh-water active while leafing: ${leafing.activeFilters}`);
    must(leafing.liveSheets <= 6, `leafing kept ${leafing.liveSheets}/${leafing.totalSheets} sheets alive`);
    const verdict = judgeSmooth(leafing);
    must(verdict.ok, `leafing not smooth (${verdict.reasons.join(', ')}; baseline p95=${baseline.p95}ms own=${baseline.ownWork}ms maxTask=${baseline.maxTaskMs}ms): longCount=${leafing.longCount} longMax=${leafing.longMax}ms longSum=${leafing.longSum}ms p95=${leafing.p95}ms ownWork=${leafing.ownWork}ms mainWork=${leafing.mainWork}ms`);

    // Prove the like-with-like budget catches a genuinely slower page: an artificial 60 ms of work per leaf must fail.
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.keyboard.press('Home');
    await page.waitForSelector('.sh-blank[data-here]');
    await page.evaluate(() => {
      window.__lagLeaf = (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const end = performance.now() + 62;
        while (performance.now() < end) {}
      };
      window.addEventListener('keydown', window.__lagLeaf, true);
    });
    const slowLeafing = await profile(cdp, page, 'leafing-60ms-lag', async () => {
      for (let i = 0; i < 11; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(260);
      }
      await page.waitForTimeout(350);
    });
    await page.evaluate(() => {
      if (window.__lagLeaf) window.removeEventListener('keydown', window.__lagLeaf, true);
    });
    const lagVerdict = judgeSmooth(slowLeafing);
    must(!lagVerdict.ok, `budget failed to catch 60ms/leaf regression: ${JSON.stringify({ slowLeafing, limits: lagVerdict.limits })}`);
  });
});
