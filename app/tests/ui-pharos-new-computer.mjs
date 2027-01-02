#!/usr/bin/env node
// UI test: new-computer Pharos welcome fixes (mouse, keyboard, and Back at every step):
//   1. Station 1 drag releasing outside .ph-spread still marks the sentence and enters Station 2.
//   2. Station 2 sky stones have zero overlap with each other (including hovered author lines),
//      with the opened quote card, cue, nav, or horizon at 1280x800 and 1920x1080.
//   3. Stepping back from Setup ("<- Sunrise") clears ?station=5 from the hash and restores it on return.
//   4. Alt+ArrowLeft steps back across Setup -> Sunrise -> Station 3 (even inside editor) -> Station 2 -> Station 1
//      without toasting "Nothing to go back to"; Escape on Setup closes Ask instead of skipping welcome.
//   5. After Bring them in on Setup, the left bar's Reader resume names Moby-Dick immediately (never The Divine Comedy).
//   6. Keyboard-only Bring them in moves focus onto The look (.ph-win) rather than skipping past it to Open your library,
//      letting a keyboard user choose a theme, open Library, and open Moby-Dick without a mouse.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();

async function emptyComputerRoutes(page) {
  await page.route('**/api/import/found', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}',
  }));
  await page.route('**/api/agents', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([
      { id: 'claude', name: 'Claude Code', installed: false, signedIn: false },
      { id: 'codex', name: 'Codex', installed: false, signedIn: false },
      { id: 'antigravity', name: 'Antigravity', installed: false, signedIn: false },
    ]),
  }));
}

let browser = null;
try {
  browser = await launchBrowser();

  await runner.check('Station 1: dragging a sentence and releasing outside the book still marks it and enters Station 2', async () => {
    const srv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      await emptyComputerRoutes(page);

      await page.goto(`${srv.baseUrl}/ui/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.pharos');
      await page.locator('.ph-skip').click();
      await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
      await page.evaluate(() => document.fonts.ready);

      const box = await page.evaluate(() => {
        const el = document.querySelector('.ph-sent[data-sent="1"]');
        const r = el.getClientRects()[0] || el.getBoundingClientRect();
        const sp = document.querySelector('.ph-spread').getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height, outX: sp.right + 32 };
      });
      await page.mouse.move(box.x + 6, box.y + box.h / 2);
      await page.mouse.down();
      await page.mouse.move(box.outX, box.y + box.h / 2, { steps: 6 });
      await page.mouse.up();

      await page.waitForSelector('.ph-s2 .ph-stone.is-lit', { timeout: 6000 });
      await ctx.close();
    } finally {
      await srv.stop(true).catch(() => {});
    }
  });

  await runner.check('Station 2: all ten sky books stay clear of each other, hovered authors, the quote card, and the horizon at 1280x800 and 1920x1080', async () => {
    const srv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      await emptyComputerRoutes(page);

      await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=2&opened=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.ph-stone-card .ph-card-next');
      await page.evaluate(() => document.fonts.ready);

      for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
        await page.setViewportSize(vp);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const issues = await page.evaluate(() => {
          const ov = (a, b) => a && b && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          const horizonY = window.innerHeight * 0.74;
          const cardR = document.querySelector('.ph-stone-card')?.getBoundingClientRect();
          const navR = document.querySelector('.ph-nav')?.getBoundingClientRect();
          const stones = [...document.querySelectorAll('.ph-stone')].map((el) => {
            const r = el.getBoundingClientRect();
            const au = el.querySelector('.ph-stone-author')?.getBoundingClientRect();
            return { name: el.querySelector('.ph-stone-name')?.textContent?.trim() || '', r, au };
          });
          const out = [];
          for (let i = 0; i < stones.length; i++) {
            if (stones[i].r.bottom > horizonY) out.push(`below-horizon:${stones[i].name}`);
            if (ov(stones[i].r, cardR)) out.push(`card-overlap:${stones[i].name}`);
            if (ov(stones[i].r, navR)) out.push(`nav-overlap:${stones[i].name}`);
            for (let j = i + 1; j < stones.length; j++) {
              if (ov(stones[i].r, stones[j].r)) out.push(`stone-overlap:${stones[i].name}<->${stones[j].name}`);
              if (ov(stones[i].au, stones[j].r)) out.push(`author-overlap:${stones[i].name}->${stones[j].name}`);
              if (ov(stones[j].au, stones[i].r)) out.push(`author-overlap:${stones[j].name}->${stones[i].name}`);
            }
          }
          return out;
        });
        assert.deepEqual(issues, [], `Station 2 overlap at ${vp.width}x${vp.height}: ${issues.join(', ')}`);
      }
      await ctx.close();
    } finally {
      await srv.stop(true).catch(() => {});
    }
  });

  await runner.check('Setup Back ("<- Sunrise") clears ?station=5 from the hash and restores it when returning to Setup', async () => {
    const srv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      await emptyComputerRoutes(page);

      await page.goto(`${srv.baseUrl}/ui/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.pharos');
      await page.locator('.ph-skip').click();
      await page.waitForSelector('.ph-s1 .ph-sent');
      await page.locator('.ph-sent[data-sent="1"]').click();
      await page.waitForSelector('.ph-s2 .ph-stone.is-lit');
      await page.locator('.ph-stone.is-lit').click();
      await page.waitForSelector('.ph-card-next');
      await page.locator('.ph-card-next').click();
      await page.waitForSelector('.ph-s3 .ph-continue');
      await page.locator('.ph-continue').click();
      await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await page.locator('.ph-sunrise-next').click();
      await page.waitForSelector('.page.pharos.is-setup .ph-back-setup');
      assert.equal(await page.evaluate(() => location.hash), '#pharos?station=5');

      await page.locator('.ph-back-setup').click();
      await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
      assert.equal(await page.evaluate(() => location.hash), '#pharos', 'Back to Sunrise must clear ?station=5');

      await page.locator('.ph-sunrise-next').click();
      await page.waitForSelector('.page.pharos.is-setup .ph-open-lib');
      assert.equal(await page.evaluate(() => location.hash), '#pharos?station=5', 'Returning to Setup must restore ?station=5');
      await ctx.close();
    } finally {
      await srv.stop(true).catch(() => {});
    }
  });

  await runner.check('Alt+ArrowLeft steps back across Setup, Sunrise, Station 3 (inside editor), and Station 2; Escape on Setup closes Ask first', async () => {
    const srv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      await emptyComputerRoutes(page);

      await page.goto(`${srv.baseUrl}/ui/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.pharos');
      await page.locator('.ph-skip').click();
      await page.waitForSelector('.ph-s1 .ph-sent');
      await page.locator('.ph-sent[data-sent="1"]').click();
      await page.waitForSelector('.ph-s2 .ph-stone.is-lit');
      await page.locator('.ph-stone.is-lit').click();
      await page.waitForSelector('.ph-card-next');
      await page.locator('.ph-card-next').click();
      await page.waitForSelector('.ph-s3 .ph-editor');
      await page.locator('.ph-continue').click();
      await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await page.locator('.ph-sunrise-next').click();
      await page.waitForSelector('.page.pharos.is-setup .ph-open-lib');

      // Escape while Ask is open over Setup closes Ask instead of skipping welcome
      await page.locator('#ask').click();
      await page.waitForSelector('.dlg');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached', timeout: 5000 });
      assert.ok(await page.locator('.page.pharos.is-setup').count(), 'Escape on Ask over Setup must keep Setup open');

      // Alt+ArrowLeft steps back Setup -> Sunrise -> Station 3 (focused in editor) -> Station 2 -> Station 1
      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForSelector('.ph-s3 .ph-editor');
      await page.locator('.ph-editor').focus();
      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForSelector('.ph-s2 .ph-stone.is-lit');
      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForSelector('.ph-s1 .ph-spread');
      const toastText = await page.evaluate(() => document.querySelector('#toast')?.textContent?.trim() || '');
      assert.equal(toastText, '', `Alt+ArrowLeft inside welcome must not show a fallback toast, got: ${toastText}`);
      await ctx.close();
    } finally {
      await srv.stop(true).catch(() => {});
    }
  });

  await runner.check('After Bring them in on Setup, left bar Reader resume names Moby-Dick immediately and keyboard focus lands on The look', async () => {
    const srv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 35000 : 20000);
      await emptyComputerRoutes(page);

      await page.goto(`${srv.baseUrl}/ui/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.pharos');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-s2 .ph-stone.is-lit');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-card-next');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-s3 .ph-editor');
      await page.keyboard.press('Control+Enter');
      await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.page.pharos.is-setup .ph-bring');

      await page.waitForFunction(() => document.activeElement?.classList?.contains('ph-bring'), null, { timeout: 5000 });
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-ten-done', { timeout: 60000 });

      // 1. Left bar Reader resume immediately shows Moby-Dick (never The Divine Comedy)
      await page.waitForFunction(() => {
        const el = document.querySelector('#places [data-resume="reader"]');
        return Boolean(el && !el.hidden && /Moby-Dick/i.test(el.textContent || ''));
      }, null, { timeout: 5000 });

      // 2. Focus moves onto The look (.ph-win) so keyboard user can choose a theme before opening Library
      const afterBringFocus = await page.evaluate(() => ({
        cls: document.activeElement?.className || '',
        themeId: document.activeElement?.dataset?.themeId || '',
      }));
      assert.ok(afterBringFocus.cls.includes('ph-win'), `Expected focus on .ph-win after Bring them in, got: ${JSON.stringify(afterBringFocus)}`);

      // Pick Legenda via ArrowRight, then Tab to Open your library and open Moby-Dick by keyboard
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'legenda', null, { timeout: 5000 });
      let hitOpen = false;
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(() => document.activeElement?.classList?.contains('ph-open-lib'))) {
          hitOpen = true;
          await page.keyboard.press('Enter');
          break;
        }
      }
      assert.equal(hitOpen, true, 'Tab from The look must reach Open your library');
      await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

      let opened = false;
      for (let i = 0; i < 12; i++) {
        if (await page.evaluate(() => Boolean(document.activeElement?.closest('.shelf')))) {
          await page.keyboard.press('Enter');
          await page.waitForTimeout(200);
          if (!(await page.evaluate(() => location.hash.startsWith('#reader/')))) {
            await page.keyboard.press('Enter');
          }
          await page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 10000 });
          opened = true;
          break;
        }
        await page.keyboard.press('Tab');
      }
      assert.equal(opened, true, 'Keyboard user must be able to open Moby-Dick from Library');
      await page.waitForSelector('.book mark.hl', { timeout: 15000 });
      await ctx.close();
    } finally {
      await srv.stop(true).catch(() => {});
    }
  });
} finally {
  await browser?.close().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
