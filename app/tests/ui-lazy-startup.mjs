#!/usr/bin/env node
// Lazy startup (ui/js/loader.js): at open only the worn theme and the opening screen are fetched. No screen may
// stand without a stylesheet it needs, and no change of theme may show a page whose sheet is not here yet.
/* global CSSStyleSheet */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lazy-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 3, notes: 6, manuscripts: 1, memories: 4, seed: 11, force: true });
const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

// still: the app never gets quiet, so nothing is fetched that the screen itself did not ask for.
async function open(hash, { query = 'theme=mordant&light=day&fresh=1', still = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  if (still) await ctx.addInitScript(() => { window.requestIdleCallback = () => 0; });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${hash}: ${e.message}`));
  const asked = [];
  page.on('request', r => asked.push(new URL(r.url()).pathname));
  await page.goto(`${srv.baseUrl}/ui/index.html?${query}${hash}`);
  await drawn(page, hash.slice(1).split('/')[0]);
  return { ctx, page, asked };
}
const drawn = (page, surface) => page.waitForFunction(
  s => document.documentElement.dataset.surface === s && document.querySelector('#main > *'), surface, { timeout: 20000 })
  .catch(e => { throw new Error(`#${surface} was never drawn: ${e.message.split('\n')[0]} ${errors.join('; ')}`); });
const settle = page => page.evaluate(() => new Promise(r => setTimeout(r, 700)));
// Rules in sheets that are not here which something on the page would have matched.
const missing = page => page.evaluate(async () => {
  const found = [];
  for (const link of document.querySelectorAll('link[data-lazy^="css/"]')) {
    if (link.sheet) continue;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(await (await fetch(link.dataset.lazy)).text());
    const walk = rules => {
      for (const rule of rules) {
        if (rule.cssRules?.length) walk(rule.cssRules);
        if (!rule.selectorText) continue;
        const lit = /::highlight\(([\w-]+)\)/.exec(rule.selectorText);
        if (lit && !CSS.highlights.has(lit[1])) continue; // paints nothing until something lights it
        const selector = rule.selectorText.replace(/::[\w-]+(\([^)]*\))?|:(hover|focus-visible|focus-within|focus|active)\b/g, '');
        try { if (document.querySelector(selector)) found.push(`${link.dataset.lazy}: ${rule.selectorText}`); } catch { /* a pseudo-element alone */ }
      }
    };
    walk(sheet.cssRules);
  }
  return found;
});

try {
  const first = await open('#library');
  const { work, workId, manuscript } = await first.page.evaluate(() => ({
    work: window.ALEXANDRIA.texts[0].id,
    workId: window.ALEXANDRIA.works[0].id,
    manuscript: window.ALEXANDRIA.manuscripts[0].id,
  }));

  await runner.check('opening the Library fetches the worn theme and the Library, and nothing of the other screens', async () => {
    const got = re => first.asked.filter(p => re.test(p));
    assert.deepEqual(got(/themes\/[^/]+\/theme\.css$/), ['/ui/themes/mordant/theme.css']);
    // Small parts of the reader and of the desk may come with the start: the morning page and what stands in every screen need them.
    assert.deepEqual(got(/\/(studio|vendor\/codemirror)\/|\/desk\/(?!(sentences|withheld|passage)\.js)|\/reader\/index\.js$/), []);
    assert.deepEqual(got(/js\/places\/(reader|studio|settings|sources|export)\.js$/), []);
    const blocking = await first.page.evaluate(() => performance.getEntriesByType('resource')
      .find(e => e.name.endsWith('themes/mordant/theme.css')).renderBlockingStatus);
    assert.equal(blocking, 'blocking', 'the worn theme must be here before anything is painted');
  });
  await first.ctx.close();

  await runner.check('a restored chapter need not wait for the Studio, Settings or export', async () => {
    const { ctx, page, asked } = await open('#reader/' + work);
    try {
      await page.waitForSelector('.book .blk');
      assert.ok(asked.includes('/ui/css/page.css'));
      assert.deepEqual(asked.filter(p => /\/css\/(settings|backup|projects|home|press|bringin)\.css$/.test(p)), []);
      await page.evaluate(() => { location.hash = '#settings'; });
      await page.waitForSelector('.page.settings .set-part');
      assert.ok(await page.evaluate(() => !!document.querySelector('link[data-lazy="css/settings.css"]').sheet));
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Your reading waits only for its own sheet and has no missing rules', async () => {
    const { ctx, page, asked } = await open('#your-reading');
    try {
      await page.waitForSelector('.cd-page .cd-head', { timeout: 15000 });
      await settle(page);
      assert.ok(asked.includes('/ui/css/your-reading.css'), 'your-reading.css must be loaded');
      assert.deepEqual(asked.filter(p => /\/css\/(settings|backup|projects|home|press|bringin|page|desk)\.css$/.test(p)), []);
      assert.deepEqual(await missing(page), []);
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Studio skips CodeMirror on the dashboard and brings it alongside the editor for a writing route', async () => {
    const { ctx, page, asked } = await open('#library');
    const editor = '/ui/studio/index.js', commands = '/ui/vendor/codemirror/commands.js';
    let release;
    const held = new Promise(resolve => { release = resolve; });
    try {
      await page.evaluate(() => window.AX.go('#studio'));
      await drawn(page, 'studio');
      assert.equal(asked.includes(commands), false, 'Studio dashboard must not load CodeMirror');

      await page.route('**' + editor, async route => { await held; await route.continue(); });
      const both = Promise.all([editor, commands].map(url => page.waitForRequest('**' + url, { timeout: 10000 })));
      await page.evaluate(ms => window.AX.go(`#studio/${encodeURIComponent(ms)}/01`), manuscript);
      await both;
      assert.equal(await page.locator('.writing-page').count(), 0);
      release();
      await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
      assert.equal(asked.filter(p => p === commands).length, 1);
    } finally {
      release();
      await ctx.close();
    }
  });

  const screens = ['library', 'morning', `reader/${work}`, 'studio', 'human-memory', 'graph', // side by side needs an agent's table: ui-arrange opens it
    'settings', 'settings/agents', `export/${manuscript}`, 'bring-in', 'sources', `questions/${manuscript}`, 'versions/none', 'days/memory/notes/none', 'days', 'settings/archive', 'errands', 'two/none'];
  await runner.check('every screen opened straight away has the sheets it needs', async () => {
    const bare = [];
    for (const address of screens) {
      const { ctx, page } = await open('#' + address);
      await settle(page);
      for (const rule of await missing(page)) bare.push(`#${address} lacks ${rule}`);
      await ctx.close();
    }
    assert.deepEqual(bare, []);
  });

  await runner.check('changing theme before the others are here never shows a page without its sheet', async () => {
    const { ctx, page } = await open('#library');
    const themes = await page.evaluate(() => [...document.querySelectorAll('link[data-lazy^="themes/"]')].map(l => l.dataset.lazy.split('/')[1]));
    assert.equal(themes.length, 11);
    await page.evaluate(() => {
      window.bare = [];
      const root = document.documentElement;
      new MutationObserver(() => {
        const link = document.querySelector(`link[data-lazy="themes/${root.dataset.theme}/theme.css"]`);
        if (!link.sheet) window.bare.push(root.dataset.theme);
      }).observe(root, { attributeFilter: ['data-theme'] });
    });
    for (const id of themes.slice(1)) {
      await page.evaluate(t => window.AX.userSetTheme(t), id);
      await page.waitForFunction(t => document.documentElement.dataset.theme === t && document.querySelector('#main > *'), id);
    }
    assert.deepEqual(await page.evaluate(() => window.bare), []);
    await ctx.close();
  });

  await runner.check('the frame’s own parts have their looks from the start, and a screen without a list waits for every sheet', async () => {
    const { ctx, page } = await open('#library');
    // The tab that says a page has two versions is the frame's: it stands on any screen.
    assert.equal(await page.evaluate(() => {
      const tab = Object.assign(document.createElement('p'), { id: 'two' });
      document.getElementById('main').before(tab);
      const stands = getComputedStyle(tab).position;
      tab.remove();
      return stands;
    }), 'fixed');
    await page.evaluate(() => window.AX.go('#human-memory'));
    await drawn(page, 'human-memory');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('link[data-lazy^="css/"]')].filter(l => !l.sheet).map(l => l.dataset.lazy)), []);
    await ctx.close();
  });

  await runner.check('every opening screen and every part it can open has its looks when first painted', async () => {
    // Seed a question + claim + passage linked to the manuscript so Studio Beside -> Questions renders real claims.
    const api = (method, url, body) => fetch(srv.baseUrl + url, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json());
    const proj = await api('POST', '/api/scholar/projects', { title: 'Lazy check', manuscriptId: manuscript });
    const pid = proj.project?.id || proj.id;
    const q = await api('POST', `/api/scholar/projects/${encodeURIComponent(pid)}/notes`, { type: 'question', title: 'Does Beside Questions carry its sheet?' });
    await api('POST', `/api/scholar/projects/${encodeURIComponent(pid)}/notes`, {
      type: 'claim', parentId: q.note?.id || q.id, title: 'Yes on first paint', stance: 'supports',
      links: [{ workId, textId: work, blockId: 'b1', start: 0, end: 18, quote: 'Sample quote line' }],
    });
    await api('PUT', `/api/manuscripts/${encodeURIComponent(manuscript)}/plans/1`, {
      status: 'drafted', plan: 'Opening chapter plan for lazy stylesheet check.',
    });

    const bare = [];
    const verify = async (label, page) => {
      const missed = await missing(page);
      for (const rule of missed) bare.push(`${label} lacks ${rule}`);
    };
    const openMocked = async (hash, query = 'theme=mordant&light=day&fresh=1') => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await authenticateContext(ctx, srv);
      await ctx.addInitScript(() => { window.requestIdleCallback = () => 0; });
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`${hash}: ${e.message}`));
      await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true, version: '1' }] }));
      await page.goto(`${srv.baseUrl}/ui/index.html?${query}${hash}`);
      await drawn(page, hash.slice(1).split('/')[0]);
      return { ctx, page };
    };
    const openAsk = async page => {
      await page.evaluate(async () => (await import('/ui/js/ask.js')).openAsk({ direct: true }));
      await page.waitForSelector('.dl-dock, .dlg', { timeout: 8000 });
    };

    // Studio writing page + every panel it can open before idle
    {
      const { ctx, page } = await openMocked(`#studio/${encodeURIComponent(manuscript)}/01`, 'theme=mordant&light=day&nav=top&fresh=1');
      try {
        await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
        await verify('studio chapter', page);

        for (const [label, which, sel] of [
          ['studio People', 'people', '.people-page:not([hidden])'],
          ['studio Versions', 'versions', '.desk-panel:not([hidden])'],
          ['studio Sources', 'sources', '.src-panel:not([hidden])'],
          ['studio Days', 'days', '.desk-panel[aria-label="History"]:not([hidden])'],
          ['studio Find', 'find', '.desk-panel:not([hidden])'],
        ]) {
          await page.evaluate(async w => (await import('/ui/js/bus.js')).emit('studio:panel', w), which);
          await page.waitForSelector(sel, { timeout: 8000 });
          await verify(label, page);
          await page.keyboard.press('Escape');
        }

        // Export overlay (uses partSheet('press'), never a duplicate <link>)
        await page.locator('.read-foot button', { hasText: 'Contents' }).click();
        await page.waitForSelector('.pp-drawer-foot button:has-text("Export")', { timeout: 8000 });
        await page.locator('.pp-drawer-foot button', { hasText: 'Export' }).click();
        await page.waitForSelector('.desk-export-body button:has-text("Save")', { timeout: 10000 });
        assert.ok(await page.evaluate(() => Boolean(document.querySelector('link[data-lazy="css/press.css"]')?.sheet)), 'Export loads lazy press.css');
        assert.equal(await page.evaluate(() => document.querySelectorAll('link[href="css/press.css"]').length), 1, 'Export does not duplicate press.css');
        await verify('studio Export', page);
        await page.locator('.desk-export-close').click();
        await page.waitForSelector('.desk-export', { state: 'detached' });

        // Plan card
        await page.keyboard.press('Alt+i');
        await page.waitForSelector('.ch-plan-slot.is-open .ch-plan-sheet:not([hidden])', { timeout: 8000 });
        await verify('studio Plan', page);
        await page.keyboard.press('Escape');

        // Contents -> Notes
        await page.locator('.read-foot button', { hasText: 'Contents' }).click();
        await page.locator('.desk-panel.pp-toc:not([hidden]) button', { hasText: /^Notes/ }).first().click();
        await verify('studio Contents Notes', page);
        await page.keyboard.press('Escape');

        // Beside -> Note, Questions, Book, Chapter
        await page.locator('.read-foot button', { hasText: 'Beside' }).click();
        await page.waitForSelector('.desk-beside:not([hidden]) .beside-kinds button', { timeout: 8000 });
        await verify('studio Beside chooser', page);

        await page.locator('.desk-beside .beside-kinds button', { hasText: 'Notes' }).click();
        await page.locator('.desk-beside .beside-book').first().click();
        await page.waitForSelector('.desk-beside .note-beside, .desk-beside .ns-title', { timeout: 8000 });
        await verify('studio Beside Note', page);

        await page.locator('.desk-beside .beside-name').click();
        await page.locator('.desk-beside .beside-kinds button', { hasText: 'Questions' }).waitFor({ timeout: 8000 });
        await page.locator('.desk-beside .beside-kinds button', { hasText: 'Questions' }).click();
        await page.locator('.desk-beside .beside-book').first().click();
        await page.waitForSelector('.desk-beside .argue .ask-both', { timeout: 8000 });
        assert.ok(await page.evaluate(() => Boolean(document.querySelector('link[data-lazy="css/questions.css"]')?.sheet)), 'Beside Questions loads lazy questions.css');
        await verify('studio Beside Questions', page);

        await page.locator('.desk-beside .beside-name').click();
        await page.locator('.desk-beside .beside-kinds button', { hasText: 'Books' }).click();
        await page.locator('.desk-beside .beside-book').first().click();
        await page.waitForSelector('.desk-beside .book .blk', { timeout: 10000 });
        await verify('studio Beside Book', page);

        await page.locator('.desk-beside .beside-name').click();
        await page.locator('.desk-beside .beside-kinds button', { hasText: /Chapter|Essay/ }).click();
        await page.locator('.desk-beside .beside-book').first().click();
        await page.waitForSelector('.desk-beside .beside-here:not([hidden])', { timeout: 8000 });
        await verify('studio Beside Chapter', page);
        await page.locator('.desk-beside .beside-shut').click();

        // Studio Desk Ask + Frame Ask
        await page.locator('.read-foot button', { hasText: /^Ask/ }).click();
        await page.waitForSelector('.thr.thr-asking', { timeout: 8000 });
        await verify('studio Desk Ask', page);
        await page.keyboard.press('Escape');
        await openAsk(page);
        await verify('studio Frame Ask', page);
      } finally {
        await ctx.close();
      }
    }

    // Studio dashboard / table / projects
    for (const h of [`#studio/${encodeURIComponent(manuscript)}/home`, `#studio/${encodeURIComponent(manuscript)}/table`, '#studio/projects']) {
      const { ctx, page } = await openMocked(h);
      try { await verify(h, page); } finally { await ctx.close(); }
    }

    // Library + flap + details + waiting + calibre + Ask
    {
      const { ctx, page } = await openMocked('#library');
      try {
        await page.locator('.shelf [role=option], .shelf .book, .shelf .st-book, .shelf .m-book').first().click();
        await page.waitForSelector('.lib-flap:not([hidden])', { timeout: 8000 }).catch(() => {});
        await verify('library flap', page);
        await openAsk(page);
        await verify('library Ask', page);
      } finally {
        await ctx.close();
      }
    }
    for (const h of [`#library/work/${encodeURIComponent(workId)}`, '#library/waiting', '#library/calibre']) {
      const { ctx, page } = await openMocked(h);
      try { await verify(h, page); } finally { await ctx.close(); }
    }

    // Morning + Ask
    {
      const { ctx, page } = await openMocked('#morning');
      try { await openAsk(page); await verify('morning Ask', page); } finally { await ctx.close(); }
    }

    // Reader + panels + Ask
    {
      const { ctx, page } = await openMocked(`#reader/${encodeURIComponent(work)}`);
      try {
        await page.waitForSelector('.book .blk', { timeout: 15000 });
        for (const label of ['Contents', 'Notes', 'Type']) {
          const btn = page.locator('.read-foot button', { hasText: label }).first();
          if (await btn.count()) {
            await btn.click();
            await verify(`reader ${label}`, page);
            await page.keyboard.press('Escape');
          }
        }
        await openAsk(page);
        await verify('reader Ask', page);
      } finally {
        await ctx.close();
      }
    }

    // Your reading + Ask
    {
      const { ctx, page } = await openMocked('#your-reading');
      try {
        await page.waitForSelector('.cd-page .cd-head', { timeout: 15000 });
        await openAsk(page);
        await verify('your-reading Ask', page);
      } finally {
        await ctx.close();
      }
    }

    // Graph + pictures + days + Ask
    for (const h of ['#graph', '#graph/pictures', '#graph/days']) {
      const { ctx, page } = await openMocked(h);
      try {
        await verify(h, page);
        if (h === '#graph') { await openAsk(page); await verify('graph Ask', page); }
      } finally {
        await ctx.close();
      }
    }

    assert.deepEqual(bare, []);
  });

  await runner.check('a screen that does not say what it needs still works', async () => {
    const { ctx, page } = await open('#library');
    await page.evaluate(async () => {
      const { places } = await import('/ui/js/places/index.js');
      places.gathered = { mount: main => { const p = document.createElement('p'); p.className = 'plain-screen'; main.append(p); } };
      window.AX.go('#gathered');
    });
    await page.waitForSelector('.plain-screen', { state: 'attached' });
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('link[data-lazy]')].filter(l => !l.sheet).length), 0);
    await ctx.close();
  });

  await runner.check('a screen whose sheet index.html does not list gets it when opened', async () => {
    const { ctx, page } = await open('#library');
    await page.evaluate(async () => {
      const { places } = await import('/ui/js/places/index.js');
      const mount = main => { const p = document.createElement('p'); p.className = 'plain-screen'; main.append(p); };
      places.gathered = { css: ['quick-note'], load: async () => ({ mount }) };
      window.AX.go('#gathered');
    });
    await page.waitForSelector('.plain-screen', { state: 'attached' });
    assert.ok(await page.evaluate(() => document.querySelector('link[href="css/quick-note.css"]')?.sheet.cssRules.length));
    await ctx.close();
  });

  await runner.check('a sheet that fails is asked for again, and two themes chosen in a row never show the second bare', async () => {
    const { ctx, page, asked } = await open('#library');
    let fail = true;
    await page.route(/css\/settings\.css/, route => (fail ? (fail = false, route.abort()) : route.continue()));
    await page.evaluate(() => window.AX.go('#settings'));
    await drawn(page, 'settings');
    await page.evaluate(() => window.AX.go('#library'));
    await drawn(page, 'library');
    await page.evaluate(() => window.AX.go('#settings'));
    await page.waitForFunction(() => document.querySelector('link[data-lazy="css/settings.css"]').sheet?.cssRules.length);
    assert.equal(asked.filter(a => a.endsWith('/css/settings.css')).length, 2);
    await page.evaluate(() => window.AX.go('#library'));
    await drawn(page, 'library');

    for (const [theme, ms] of [['glossa', 100], ['tacet', 900]]) {
      await page.route(new RegExp(`themes/${theme}/theme\\.css`), async route => { await new Promise(r => setTimeout(r, ms)); await route.continue(); });
    }
    await page.evaluate(() => {
      window.bare = [];
      const root = document.documentElement;
      new MutationObserver(() => {
        if (!document.querySelector(`link[data-lazy="themes/${root.dataset.theme}/theme.css"]`).sheet) window.bare.push(root.dataset.theme);
      }).observe(root, { attributeFilter: ['data-theme'] });
      (document.querySelector('#main .lib-import') || document.querySelector('#rail-here .lib-import, #rail-here .rh-act')).focus();
      window.AX.userSetTheme('glossa');
      window.AX.userSetTheme('tacet');
    });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    await settle(page);
    assert.deepEqual(await page.evaluate(() => window.bare), []);
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Add', 'the keyboard stays where it was');
    await ctx.close();
  });

  for (const changed of [false, true]) await runner.check('Notes reads the first folder alongside its module' + (changed ? ' and drops a stale reply' : ' only once'), async () => {
    const { ctx, page } = await open('#library');
    let release, requests = 0;
    const held = new Promise(resolve => { release = resolve; });
    try {
      await page.route('**/ui/js/places/your-memory.js', async route => { await held; await route.continue(); });
      await page.route('**/api/notes/tree?folder=', route => {
        const name = ++requests === 1 ? 'Garden' : 'Harbour';
        return route.fulfill({ json: { files: [], folders: [{ name, path: name }] } });
      });
      const tree = page.waitForResponse('**/api/notes/tree?folder=', { timeout: 10000 });
      await page.evaluate(() => window.AX.go('#human-memory'));
      await tree;
      if (changed) await page.evaluate(async () => (await import('/ui/js/mind/folders.js')).forget());
      release();
      await page.locator('.nc-dir').filter({ hasText: changed ? 'Harbour' : 'Garden' }).first().waitFor();
      assert.equal(requests, changed ? 2 : 1);
    } finally {
      release();
      await ctx.close();
    }
  });

  await runner.check('a screen that could not be fetched comes by itself once it can', async () => {
    const { ctx, page } = await open('#library');
    // Ask is shut where no agent is installed, as on the machines at GitHub.
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true, version: '1' }] }));
    let down = true;
    await page.route(/js\/places\/your-memory\.js/, route => (down ? route.abort() : route.continue()));
    await page.click('#ask');
    const field = page.locator('.dl-dock textarea, .dl-dock input, .dl-dock [contenteditable]').first();
    await field.fill('a question not yet sent');
    const typed = () => field.evaluate(el => el.value ?? el.textContent);
    await page.evaluate(() => window.AX.go('#human-memory'));
    await page.waitForSelector('#main > .err');
    await page.evaluate(() => { window.blank = 0; const main = document.getElementById('main'); new MutationObserver(() => { if (!main.firstChild) window.blank++; }).observe(main, { childList: true }); });
    await page.evaluate(() => new Promise(r => setTimeout(r, 4500)));
    assert.equal(await page.evaluate(() => window.blank), 0, 'what it says stays while it is asked for again');
    assert.equal(await typed(), 'a question not yet sent', 'what you typed beside it stays');
    down = false;
    await page.waitForSelector('.page.mind');
    await ctx.close();
  });

  await runner.check('colours an agent tuned on a theme of its choosing are that theme\u2019s, at once and after a relaunch', async () => {
    const { ctx, page } = await open('#library');
    const colours = () => page.evaluate(() => ['--leaf', '--ink'].map(k => document.documentElement.style.getPropertyValue(k)));
    const bright = hex => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) / 3;
    await page.evaluate(() => window.alexandria.direct([
      { agent: 'codex', verb: 'theme.switch', target: {}, params: { theme: 'proof', light: 'night' }, reason: 'x' },
      { agent: 'codex', verb: 'tokens.tune', target: {}, params: { warmth: 0.3 }, reason: 'x' },
    ]));
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof' && document.documentElement.style.getPropertyValue('--ink'));
    const [leaf, ink] = await colours();
    assert.ok(bright(leaf) < 80 && bright(ink) > 150, `night colours, not the day theme\u2019s: ${leaf} ${ink}`);
    await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
    await page.goto(`${srv.baseUrl}/ui/index.html#library`);
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof' && document.documentElement.style.getPropertyValue('--ink'));
    assert.deepEqual(await colours(), [leaf, ink]);
    await page.evaluate(() => window.alexandria.revert());
    await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
    await ctx.close();
  });

  await runner.check('once the app is quiet the rest comes, and the next screen asks for no code or sheet', async () => {
    const { ctx, page, asked } = await open('#library', { still: false });
    await page.waitForFunction(() => [...document.querySelectorAll('link[data-lazy]')].every(l => l.sheet), null, { timeout: 30000 });
    await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
    const before = asked.length;
    for (const address of ['studio', 'settings', `reader/${work}`]) {
      await page.evaluate(h => window.AX.go(h), '#' + address);
      await drawn(page, address.split('/')[0]);
    }
    // A screen may still fetch a part of itself as it is used; its module and its sheets have come.
    assert.deepEqual(asked.slice(before).filter(p => /\/js\/places\/[^/]+\.js$|\.css$/.test(p)), []);
    await ctx.close();
  });

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(archive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
