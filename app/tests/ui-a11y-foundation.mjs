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
  const msRes = await fetch(`${srv.baseUrl}/api/manuscripts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ title: 'The Sounding Ledger', kind: 'essay' }),
  }).then(r => r.json());
  const msId = msRes.manuscript.id;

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
    await pressShortcut(page, '5', { waitGuard: true });
    await page.waitForSelector('.page.graph');
    ok((await page.title()) === 'Graph — Alexandria', 'Graph title was: ' + await page.title());
    const state = await page.evaluate(() => ({
      said: document.getElementById('say')?.textContent || '',
      activeTag: document.activeElement?.tagName,
      activeId: document.activeElement?.id,
    }));
    ok(state.said === 'Graph', 'Expected #say to announce Graph, got: ' + JSON.stringify(state));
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
      closes: document.querySelector('#hand .hand-head button')?.textContent || '',
    }));
    ok(inHand.inside, 'Opening #hand did not move focus inside the drawer');
    ok(inHand.closes === 'Close', 'The first button of #hand is not Close: ' + inHand.closes);

    await page.keyboard.press('Escape');
    await page.waitForSelector('#hand[hidden]', { state: 'attached' });
    const returned = await page.evaluate(() => document.activeElement?.id || '');
    ok(returned === 'to-settings', 'Closing #hand did not return focus to #to-settings, got: ' + returned);

    await page.keyboard.down('u');
    const heldSaid = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    ok(heldSaid === 'As it was.', 'Holding U did not announce "As it was.", got: ' + heldSaid);
    await page.keyboard.up('u');
    const releasedSaid = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    ok(releasedSaid === 'Agent changes back.', 'Releasing U did not announce "Agent changes back.", got: ' + releasedSaid);

    await page.evaluate(() => {
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'text.edit',
        target: {},
        params: {},
        reason: 'Edit words.',
      }]);
    });
    const refusedSaid = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    ok(/^Refused:/i.test(refusedSaid), 'Refused directive was not announced, got: ' + refusedSaid);

    const both = await page.evaluate(async () => {
      const { announce, inOneBreath } = await import('/ui/js/pieces.js'), say = document.getElementById('say');
      await inOneBreath('Claude Code: By noon.', () => window.alexandria.direct([{ agent: 'claude', verb: 'library.order', params: { by: 'title' }, reason: 'By title.' }]));
      const together = say.textContent;
      announce('Library');
      return [together, say.textContent];
    });
    ok(/^Claude Code: By noon\. Claude Code arranged the page:/.test(both[0]), 'An answer and what came with it are not both said: ' + both[0]);
    ok(both[1] === 'Library', 'What you do next is said with what was: ' + both[1]);

    await page.evaluate(() => window.alexandria.revert());
  });

  await runner.check('200% root text size scales bar and Reader/Studio without clipping foot controls', async () => {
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
    await page.waitForFunction((size) => parseFloat(getComputedStyle(document.querySelector('.page.reader .blk')).fontSize) >= size * 1.8, before.bodyFont, { timeout: 5000 }).catch(() => {}); // what it is then, is said below
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => {
      const head = document.getElementById('head');
      const footBtns = [...document.querySelectorAll('.read-foot button')].filter(b => b.getClientRects().length).map(b => {
        const r = b.getBoundingClientRect();
        return { text: b.textContent.trim(), top: r.top, bottom: r.bottom };
      });
      return {
        headOverflow: head.scrollWidth > head.clientWidth + 2,
        barFont: parseFloat(getComputedStyle(document.querySelector('#head a.place')).fontSize),
        bodyFont: parseFloat(getComputedStyle(document.querySelector('.page.reader .blk')).fontSize),
        clippedFoot: footBtns.filter(b => b.bottom > window.innerHeight + 1 || b.top < 0),
        footCount: footBtns.length,
      };
    });
    ok(!after.headOverflow, 'Top bar overflowed horizontally at 200% text size: ' + JSON.stringify(after));
    ok(after.barFont >= before.barFont * 1.4, `Expected top bar text to scale at 200%: ${before.barFont} -> ${after.barFont}`);
    ok(after.bodyFont >= before.bodyFont * 1.8, `Expected Reader text to scale at 200%: ${before.bodyFont} -> ${after.bodyFont}`);
    ok(after.footCount >= 4 && after.clippedFoot.length === 0, 'Reader foot buttons clipped at 200%: ' + JSON.stringify(after.clippedFoot));

    // Studio foot buttons must also stay unclipped at 200%
    await page.evaluate(id => { location.hash = `#studio/${id}/01`; }, msId);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 6000 });
    await page.waitForTimeout(250);
    const studioFoot = await page.evaluate(() => {
      const footBtns = [...document.querySelectorAll('.read-foot button')].filter(b => b.getClientRects().length).map(b => {
        const r = b.getBoundingClientRect();
        return { text: b.textContent.trim(), top: r.top, bottom: r.bottom };
      });
      return { count: footBtns.length, clipped: footBtns.filter(b => b.bottom > window.innerHeight + 1 || b.top < 0) };
    });
    ok(studioFoot.count >= 4 && studioFoot.clipped.length === 0, 'Studio foot buttons clipped at 200%: ' + JSON.stringify(studioFoot.clipped));

    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
  });

  await runner.check('200% root text size scales theme typography tokens and keeps Settings Look unclipped', async () => {
    for (const theme of ['mordant', 'proof', 'legenda', 'glossa', 'habitus', 'zwischenraum']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#settings/look`, { waitUntil: 'load' });
      await page.waitForSelector('.page.settings .look-case');
      const measure = () => page.evaluate(() => {
        const probe = (prop) => {
          const el = document.createElement('span');
          el.style.cssText = `position:absolute;visibility:hidden;font-size:var(${prop})`;
          document.body.append(el);
          const px = parseFloat(getComputedStyle(el).fontSize);
          el.remove();
          return px;
        };
        return { text: probe('--text-size'), label: probe('--label-size'), title: probe('--title-size') };
      });
      const at100 = await measure();
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; window.dispatchEvent(new Event('resize')); });
      const at200 = await measure();
      for (const k of ['text', 'label', 'title']) {
        ok(at200[k] >= at100[k] * 1.9, `${theme} --${k}-size did not double at 200%: ${at100[k]} -> ${at200[k]}`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
    }

    for (const [w, h] of [[1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings/look`, { waitUntil: 'load' });
      await page.waitForSelector('.page.settings .look-case');
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; window.dispatchEvent(new Event('resize')); });
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const lookState = await page.evaluate(() => {
        const clipped = [];
        for (const sp of document.querySelectorAll('.look-case .look')) {
          const sr = sp.getBoundingClientRect(), nm = sp.querySelector('.look-name');
          if (!nm || !sr.height) continue;
          const nr = nm.getBoundingClientRect();
          if (nr.left < sr.left - 1 || nr.right > sr.right + 1 || nm.scrollWidth > nm.clientWidth + 2 || nm.scrollHeight > nm.clientHeight + 2) {
            clipped.push(`${nm.textContent.trim()}(sw=${nm.scrollWidth}/cw=${nm.clientWidth},sh=${nm.scrollHeight}/ch=${nm.clientHeight})`);
          }
        }
        const b = document.querySelector('.look-in b');
        const tryR = document.querySelector('.look-lectern > .look-try')?.getBoundingClientRect();
        let titleOverlap = false;
        if (b && tryR) {
          const range = document.createRange();
          range.selectNodeContents(b);
          const tr = range.getBoundingClientRect();
          titleOverlap = tr.left < tryR.right && tr.right > tryR.left && tr.top < tryR.bottom && tr.bottom > tryR.top;
        }
        return { clipped, titleOverlap };
      });
      ok(lookState.clipped.length === 0, `Settings Look spines clipped at 200% (${w}x${h}): ${JSON.stringify(lookState.clipped)}`);
      ok(!lookState.titleOverlap, `Settings Look title overlapped "On your page" at 200% (${w}x${h})`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
  });

  await runner.check('forced-colors: active hides #ornament and highlights marked text with Mark system colors', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('mark.hl', { timeout: 6000 });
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
