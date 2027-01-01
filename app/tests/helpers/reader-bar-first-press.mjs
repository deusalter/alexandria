// Shared helpers for ui-reader-bar-first-press.mjs and ui-reader-bar-first-press-b.mjs.
import { equal, ok, keepsNothing, ensurePages } from './reader.mjs';
import { within } from '../ui-harness.mjs';

export const CONTROLS = [
  {
    name: 'Library',
    sel: '#places a[href="#library"]',
    check: (p) => p.waitForSelector('.page.library', { timeout: 6000 }),
  },
  {
    name: 'Notes',
    sel: '#places a[href="#human-memory"]',
    check: (p) => p.waitForFunction(() => location.hash.startsWith('#human-memory'), null, { timeout: 6000 }),
  },
  {
    name: 'Ask',
    sel: '#ask',
    check: (p) => p.waitForSelector('.dlg textarea', { timeout: 6000 }),
  },
  {
    name: 'Settings',
    sel: '#to-settings',
    check: (p) => p.waitForSelector('.page.settings', { timeout: 6000 }),
  },
  {
    name: 'Back',
    sel: '#back',
    check: (p) => p.waitForSelector('.page.library', { timeout: 6000 }),
  },
];

export async function prepareReader(p, { pages, barState, sel }) {
  const onLibrary = await p.evaluate(() => location.hash === '#library' && Boolean(document.querySelector('.page.library')));
  if (!onLibrary) {
    await p.evaluate(() => AX.go('#library'));
    await p.waitForSelector('.page.library');
  }
  await p.evaluate(() => AX.go('#reader/t-moby-dick-42'));
  await p.waitForSelector('.book .blk');
  await p.waitForFunction(() => !document.querySelector('#back')?.disabled);

  const isPages = await p.evaluate(() => document.documentElement.classList.contains('book-pages'));
  if (pages && !isPages) {
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread');
  } else if (!pages && isPages) {
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.scrolled');
  }

  const vp = p.viewportSize();
  await p.mouse.move(Math.round(vp.width * 0.6), Math.round(vp.height * 0.5));

  if (pages) {
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => (
      !document.querySelector('.leaf-stage.active')
      && document.body.classList.contains('book-away')
      && !document.documentElement.dataset.railPeek
      && parseFloat(getComputedStyle(document.querySelector('.read-foot')).opacity) <= 0.01
    ), null, { timeout: 6000 });
  } else {
    await p.evaluate(() => {
      const sc = document.querySelector('.page-run');
      if (sc) sc.scrollTop = 320;
    });
    await within(p, 80, () => document.body.classList.contains('quiet'));
  }

  if (barState === 'standing') {
    const folded = await p.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (folded) {
      await p.locator('#rail-edge').click({ force: true });
    }
    await p.waitForFunction(() => (
      document.documentElement.dataset.railFolded !== 'true'
      || document.documentElement.dataset.railPeek === 'true'
    )
      && document.getElementById('head').getBoundingClientRect().left >= -1
      && parseFloat(getComputedStyle(document.getElementById('head')).opacity) >= 0.99
      && parseFloat(getComputedStyle(document.getElementById('places')).opacity) >= 0.99, null, { timeout: 4000 });
  } else if (barState === 'peeking') {
    const folded = await p.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (!folded) {
      await p.locator('#rail-fold').click();
      await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 4000 });
      // A bar closed by hand stays closed until the pointer has left the left edge, where its button is.
      await p.mouse.move(Math.round(vp.width / 2), Math.round(vp.height * 0.45));
    }
    await p.mouse.move(2, Math.round(vp.height * 0.45), { steps: 6 });
    await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1 && parseFloat(getComputedStyle(document.getElementById('head')).opacity) >= 0.99, null, { timeout: 4000 });
    await p.waitForTimeout(260);
  } else if (barState === 'coming-in') {
    const folded = await p.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (!folded) {
      await p.locator('#rail-fold').click();
      await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 4000 });
      // A bar closed by hand stays closed until the pointer has left the left edge, where its button is.
      await p.mouse.move(Math.round(vp.width / 2), Math.round(vp.height * 0.45));
    }
    await p.mouse.move(2, Math.round(vp.height * 0.45), { steps: 4 });
    await p.waitForFunction((s) => {
      const head = document.getElementById('head');
      const el = document.querySelector(s);
      if (!head || !el) return false;
      const hr = head.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return document.documentElement.dataset.railPeek === 'true'
        && hr.left >= -12 && r.left >= 0 && r.width > 0
        && parseFloat(getComputedStyle(head).opacity) > 0.1;
    }, sel, { timeout: 4000 });
  }
}

export async function pressControlOnce(p, sel) {
  const pt = await p.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = Math.round((Math.max(0, r.left) + r.right) / 2);
    const y = Math.round((r.top + r.bottom) / 2);
    return { x, y };
  }, sel);
  ok(pt && pt.x > 0 && pt.y > 0, `control ${sel} has an on-screen hit point (${JSON.stringify(pt)})`);
  await p.mouse.click(pt.x, pt.y);
}

export async function runThemeFirstPressChecks(t, cfg) {
  const { check } = t.runner;
  await check(`${cfg.label}: one press on Library, Notes, Ask, Settings, Back works in Pages & Scroll (standing, peeking, just coming in)`, async () => {
    const p = await t.page('#reader/t-moby-dick-42', { w: cfg.w, h: cfg.h, query: cfg.query, reduced: false, init: keepsNothing });
    await p.route('**/api/agents', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
    }));

    for (const pages of [true, false]) {
      for (const barState of ['standing', 'peeking', 'coming-in']) {
        for (const ctrl of CONTROLS) {
          await prepareReader(p, { pages, barState, sel: ctrl.sel });
          await pressControlOnce(p, ctrl.sel);
          try {
            await ctrl.check(p);
          } catch (err) {
            const diag = await p.evaluate((sel) => {
              const el = document.querySelector(sel);
              const head = document.getElementById('head');
              const places = document.getElementById('places');
              const r = el?.getBoundingClientRect();
              const cx = r ? Math.round((Math.max(0, r.left) + r.right) / 2) : -1;
              const cy = r ? Math.round((r.top + r.bottom) / 2) : -1;
              const hit = cx >= 0 ? document.elementFromPoint(cx, cy) : null;
              return {
                hash: location.hash,
                bookAway: document.body.classList.contains('book-away'),
                peek: document.documentElement.dataset.railPeek || '',
                folded: document.documentElement.dataset.railFolded || '',
                headOp: head ? getComputedStyle(head).opacity : '',
                placesOp: places ? getComputedStyle(places).opacity : '',
                askOpen: Boolean(document.querySelector('.dlg')),
                ariaLabel: el?.getAttribute('aria-label') || '',
                disabled: Boolean(el?.disabled),
                hitTag: hit ? `${hit.tagName}#${hit.id}.${hit.className}` : 'none',
              };
            }, ctrl.sel);
            throw new Error(`${cfg.label} [${pages ? 'Pages' : 'Scroll'} / ${barState}] first press on ${ctrl.name} failed (${JSON.stringify(diag)}): ${err.message}`);
          }
          if (ctrl.name === 'Ask') {
            await p.keyboard.press('Escape');
            await p.waitForSelector('.dlg', { state: 'detached', timeout: 4000 }).catch(() => {});
          }
        }
      }
    }
    await p.close();
  });

  await check(`${cfg.label}: one press on a faded foot wakes only; second press acts`, async () => {
    const p = await t.page('#reader/t-moby-dick-42', { w: cfg.w, h: cfg.h, query: cfg.query, reduced: false, init: keepsNothing });
    await ensurePages(p, true, { spread: true });
    await p.mouse.move(Math.round(cfg.w * 0.5), Math.round(cfg.h * 0.5));
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => !document.querySelector('.leaf-stage.active') && document.body.classList.contains('book-away') && parseFloat(getComputedStyle(document.querySelector('.read-foot')).opacity) <= 0.01, null, { timeout: 6000 });

    const footBtn = await p.evaluate(() => {
      const b = document.querySelector('.read-foot button.foot-pages') || [...document.querySelectorAll('.read-foot button')].find((x) => x.textContent.trim() === 'Pages');
      const r = b.getBoundingClientRect();
      return { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) };
    });
    await p.mouse.click(footBtn.x, footBtn.y);
    await p.waitForFunction(() => !document.body.classList.contains('book-away'), null, { timeout: 4000 });
    equal(await p.evaluate(() => document.documentElement.classList.contains('book-pages')), true, 'first press on faded foot must wake only, not toggle Pages off');

    await p.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('.read-foot')).opacity) >= 0.9, null, { timeout: 3000 });
    await p.mouse.click(footBtn.x, footBtn.y);
    await p.waitForSelector('.book.scrolled', { timeout: 4000 });
    await p.close();
  });
}
