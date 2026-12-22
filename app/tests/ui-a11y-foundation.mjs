#!/usr/bin/env node
// Core accessibility foundation: always-mounted polite announcer, place document.title,
// route & #hand focus management, 200% root text scaling, and forced-colors rules.
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  importEpubApi,
  pressShortcut,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
let srv = null;
let browser = null;
const pageErrors = [];

try {
  srv = await startRealServer();
  const book = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'northern-soundings.epub',
  );
  const ch1 = book.texts[0];
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({
      textId: ch1, block: `${ch1}:1`, start: 22, end: 41,
      quote: 'mark cut into stone', kind: 'note', note: 'Stone benchmark.',
    }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));
  await ctx.route('**/ui/graphs/*/index.html*', r => r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>Graph</title>' }));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');

  await runner.check('Always-mounted polite live region (#say) is present in the accessibility tree', async () => {
    const info = await page.evaluate(() => {
      const el = document.getElementById('say');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        role: el.getAttribute('role'),
        live: el.getAttribute('aria-live'),
        atomic: el.getAttribute('aria-atomic'),
        hidden: el.hidden,
        display: cs.display,
        toastRole: document.getElementById('toast')?.getAttribute('role'),
        stampRole: document.getElementById('stamp')?.getAttribute('role'),
      };
    });
    ok(info && info.role === 'status' && info.live === 'polite' && info.atomic === 'true', 'Missing polite #say region: ' + JSON.stringify(info));
    ok(!info.hidden && info.display !== 'none', '#say must stay mounted in the accessibility tree');
    ok(!info.toastRole && !info.stampRole, '#toast and #stamp should not duplicate live roles while toggling hidden');
  });

  await runner.check('document.title updates per place and route changes announce politely without dropping focus to body', async () => {
    ok((await page.title()) === 'Library — Alexandria', 'Library title was: ' + await page.title());
    await pressShortcut(page, '6', { waitGuard: true });
    await page.waitForSelector('.page.finds, .mind-empty');
    ok((await page.title()) === 'Discoveries — Alexandria', 'Discoveries title was: ' + await page.title());
    const state = await page.evaluate(() => ({
      said: document.getElementById('say')?.textContent || '',
      activeTag: document.activeElement?.tagName,
      activeId: document.activeElement?.id,
    }));
    ok(state.said === 'Discoveries', 'Expected #say to announce Discoveries, got: ' + JSON.stringify(state));
    ok(state.activeTag !== 'BODY', 'Focus dropped to BODY after route change: ' + JSON.stringify(state));
  });

  await runner.check('#hand drawer moves focus in on open, restores focus on Esc, and arrangements announce once', async () => {
    await page.evaluate(() => {
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'library.order',
        params: { by: 'author' },
        reason: 'Group by author.',
      }]);
    });
    const arranged = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    ok(/Claude Code arranged the page:/i.test(arranged), 'Expected polite arrangement announcement, got: ' + arranged);

    await page.focus('#to-settings');
    await pressShortcut(page, 'h', { waitGuard: true });
    await page.waitForSelector('#hand:not([hidden])');
    const inHand = await page.evaluate(() => ({
      inside: !!document.activeElement?.closest('#hand'),
      closeLabel: document.querySelector('#hand .x')?.getAttribute('aria-label') || '',
    }));
    ok(inHand.inside, 'Opening #hand did not move focus inside the drawer');
    ok(inHand.closeLabel.length > 0, '#hand close button missing aria-label');

    await page.keyboard.press('Escape');
    await page.waitForSelector('#hand[hidden]', { state: 'attached' });
    const returned = await page.evaluate(() => document.activeElement?.id || '');
    ok(returned === 'to-settings', 'Closing #hand did not return focus to #to-settings, got: ' + returned);

    await page.evaluate(() => window.alexandria.revert());
  });

  await runner.check('200% root text size doubles interface and Reader type without overflowing the top bar', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk');
    const before = await page.evaluate(() => ({
      barFont: parseFloat(getComputedStyle(document.querySelector('#head a.place')).fontSize),
      bodyFont: parseFloat(getComputedStyle(document.querySelector('.page.reader .blk')).fontSize),
    }));
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
      window.dispatchEvent(new Event('resize'));
    });
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => {
      const head = document.getElementById('head');
      return {
        headOverflow: head.scrollWidth > head.clientWidth + 2,
        barFont: parseFloat(getComputedStyle(document.querySelector('#head a.place')).fontSize),
        bodyFont: parseFloat(getComputedStyle(document.querySelector('.page.reader .blk')).fontSize),
      };
    });
    ok(!after.headOverflow, 'Top bar overflowed horizontally at 200% text size: ' + JSON.stringify(after));
    ok(after.barFont >= before.barFont * 1.4, `Expected top bar text to scale at 200%: ${before.barFont} -> ${after.barFont}`);
    ok(after.bodyFont >= before.bodyFont * 1.8, `Expected Reader text to double at 200%: ${before.bodyFont} -> ${after.bodyFont}`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
  });

  await runner.check('forced-colors: active hides #ornament and highlights marked text with Mark system colors', async () => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.waitForTimeout(100);
    const hc = await page.evaluate(() => {
      const orn = document.getElementById('ornament');
      const hl = document.querySelector('mark.hl');
      const hasRule = [...document.styleSheets].some(ss => {
        try { return [...ss.cssRules].some(r => r.conditionText && r.conditionText.includes('forced-colors')); } catch { return false; }
      });
      return {
        hasRule,
        ornDisplay: orn ? getComputedStyle(orn).display : null,
        hlAdjust: hl ? getComputedStyle(hl).forcedColorAdjust : null,
      };
    });
    ok(hc.hasRule, 'Missing @media (forced-colors: active) CSS rules');
    ok(hc.ornDisplay === 'none', '#ornament should be hidden in forced-colors: ' + JSON.stringify(hc));
    ok(hc.hlAdjust === 'none', 'mark.hl should opt into Mark/MarkText in forced-colors: ' + JSON.stringify(hc));
    await page.emulateMedia({ forcedColors: 'none' });
  });

  ok(pageErrors.length === 0, 'Page errors: ' + pageErrors.join('; '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
