// Shared check for folded left-bar corner signs (#rail-fold, #back, #forward):
// across every place, every theme, and 1920x1080 + 1280x800, the three signs are
// visible and their rectangles meet no visible text and no visible button/control.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../../scripts/seed-generator.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from '../ui-harness.mjs';

export async function runFoldedCornerSuite(themes, { shotsDir = '' } = {}) {
  const runner = createRunner();
  const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-folded-corner-'));
  await generateSyntheticArchive({ archiveDir: archive, books: 4, chapters: 4, notes: 4, manuscripts: 1, memories: 2, seed: 73, force: true });

  // Manuscript with a chapter plan so Studio dashboard, writing, and plan all have real content.
  const msId = 'ms-corner-check';
  const msDir = path.join(archive, 'manuscripts', msId);
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: msId,
    title: 'The Saltings Survey',
    kind: 'novel',
    chapters: [
      { n: 1, title: 'Low Water at the Mole', file: '01.md', plan: 'Open on the tide gauge and the harbour master’s notebook.' },
      { n: 2, title: 'The Beacon Ledger', file: '02.md', plan: 'Night watch along the outer breakwater.' },
    ],
  }, null, 2));
  fs.writeFileSync(path.join(msDir, '01.md'), '# Low Water at the Mole\n\nThe tide fell past the granite steps before noon.\n');
  fs.writeFileSync(path.join(msDir, '02.md'), '# The Beacon Ledger\n\nA steady lamp burned over the harbour bar.\n');

  // Notes: folder note, template, and a trashed note so Notes, Folder, Templates, and Trash are populated.
  const notesDir = path.join(archive, 'memory', 'notes', 'Fieldwork');
  const tmplDir = path.join(archive, 'memory', 'templates');
  fs.mkdirSync(notesDir, { recursive: true });
  fs.mkdirSync(tmplDir, { recursive: true });
  fs.writeFileSync(path.join(notesDir, 'Tide Tables.md'), '# Tide Tables\n\nHigh water at 06:14 on the spring ebb.\n');
  fs.writeFileSync(path.join(notesDir, 'Soundings.md'), '# Soundings\n\nTwelve fathoms east of the headland.\n');
  fs.writeFileSync(path.join(tmplDir, 'Field Log.md'), '# {{title}}\n\nDate: {{date}}\n\nObservations:\n');

  const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
  const browser = await launchBrowser();
  const errors = [];

  try {
    // Seed a trashed note via API so #human-memory/trash has real content.
    await fetch(`${srv.baseUrl}/api/notes/trash`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Fieldwork/Soundings.md' }),
    }).catch(() => {});

    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    const work = corpus.works[0];
    const texts = (await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json()).texts;
    const ch1 = texts[0].id;
    const notePath = 'Fieldwork/Tide Tables.md';

    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(String(e)));

    const inspectCorner = (placeLabel) => page.evaluate((label) => {
      const corner = document.getElementById('rail-corner');
      if (!corner) return { ok: false, reason: 'missing #rail-corner' };
      const ccs = getComputedStyle(corner);
      if (corner.hidden || ccs.display === 'none' || ccs.visibility === 'hidden' || parseFloat(ccs.opacity) <= 0.1) {
        return { ok: false, reason: `#rail-corner hidden/invisible (hidden=${corner.hidden}, display=${ccs.display}, vis=${ccs.visibility}, op=${ccs.opacity})` };
      }
      const signs = ['rail-fold', 'back', 'forward'].map((id) => {
        const el = document.getElementById(id);
        const r = el?.getBoundingClientRect();
        const cs = el ? getComputedStyle(el) : null;
        return {
          id,
          ok: Boolean(el && !el.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && r && r.width >= 24 && r.height >= 24 && r.left >= 0 && r.top >= 0),
          l: r ? Math.round(r.left) : -1,
          t: r ? Math.round(r.top) : -1,
          r: r ? Math.round(r.right) : -1,
          b: r ? Math.round(r.bottom) : -1,
        };
      });
      const badSign = signs.find((s) => !s.ok);
      if (badSign) return { ok: false, reason: `sign not visible: ${JSON.stringify(badSign)}`, signs };

      const hitsAnySign = (rect) => {
        if (!rect || rect.width < 1 || rect.height < 1) return null;
        for (const s of signs) {
          const ox = Math.min(s.r, rect.right) - Math.max(s.l, rect.left);
          const oy = Math.min(s.b, rect.bottom) - Math.max(s.t, rect.top);
          if (ox > 1 && oy > 1) return { sign: s.id, ox: Math.round(ox), oy: Math.round(oy) };
        }
        return null;
      };

      const isHidden = (el) => {
        if (!el || el.nodeType !== 1) return true;
        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
          if (cur.hidden) return true;
          const cs = getComputedStyle(cur);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.02) return true;
          if (cs.clipPath === 'inset(50%)') return true;
          if (cur.getAttribute('aria-hidden') === 'true') return true;
        }
        const r = el.getBoundingClientRect();
        if (r.width <= 1 && r.height <= 1) return true;
        return false;
      };

      const roots = [document.getElementById('main')];
      const finder = document.getElementById('finder');
      if (finder && !finder.hidden) roots.push(finder);

      const collisions = [];
      for (const root of roots) {
        if (!root) continue;
        // Check visible interactive controls (buttons, links, inputs, tabs)
        const ctrls = root.querySelectorAll('button, a, input, textarea, select, summary, [role="button"], [role="tab"], [role="link"]');
        for (const el of ctrls) {
          if (isHidden(el)) continue;
          const r = el.getBoundingClientRect();
          const hit = hitsAnySign(r);
          if (hit) {
            collisions.push({
              kind: 'control',
              sign: hit.sign,
              tag: `${el.tagName.toLowerCase()}.${String(el.className || '').trim().split(/\s+/).slice(0, 2).join('.')}`,
              text: (el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 36),
              rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) },
            });
            if (collisions.length >= 6) break;
          }
        }
        if (collisions.length >= 6) break;

        // Check visible text nodes
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = tw.nextNode())) {
          if (!node.nodeValue || !node.nodeValue.trim()) continue;
          const parent = node.parentElement;
          if (!parent || isHidden(parent)) continue;
          const rg = document.createRange();
          rg.selectNodeContents(node);
          for (const r of rg.getClientRects()) {
            const hit = hitsAnySign(r);
            if (hit) {
              collisions.push({
                kind: 'text',
                sign: hit.sign,
                tag: `${parent.tagName.toLowerCase()}.${String(parent.className || '').trim().split(/\s+/).slice(0, 2).join('.')}`,
                text: node.nodeValue.trim().slice(0, 36),
                rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) },
              });
              break;
            }
          }
          if (collisions.length >= 6) break;
        }
      }

      // On Search (#finder), also ensure the visible .fi-sheet itself does not cover the corner signs
      if (finder && !finder.hidden) {
        const sheet = finder.querySelector('.fi-sheet');
        if (sheet) {
          const hit = hitsAnySign(sheet.getBoundingClientRect());
          if (hit) collisions.push({ kind: 'sheet', sign: hit.sign, tag: '.fi-sheet', text: 'Search sheet' });
        }
      }

      return { ok: collisions.length === 0, place: label, signs, collisions };
    }, placeLabel);

    const PLACES = [
      {
        name: 'Morning',
        go: async () => {
          await page.evaluate(() => window.AX.go('#morning'));
          await page.waitForSelector('#main .page.morning.is-set', { timeout: 15000 });
        },
      },
      {
        name: 'Library',
        go: async () => {
          await page.evaluate(() => { window.AX.store.set('libSort', 'room', { immediate: true }); window.AX.go('#library'); });
          await page.waitForSelector('#main .page.library .shelf', { timeout: 15000 });
        },
      },
      {
        name: 'Book page',
        go: async () => {
          await page.evaluate((id) => window.AX.go(`#library/${id}/details`), work.id);
          await page.waitForSelector('#main .page.library.book-sheet .bs-title', { timeout: 15000 });
        },
      },
      {
        name: 'Author',
        go: async () => {
          await page.evaluate(() => { window.AX.store.set('libSort', 'author', { immediate: true }); window.AX.go('#library'); });
          await page.waitForSelector('#main .page.library .shelf', { timeout: 15000 });
        },
      },
      {
        name: 'Reader scroll',
        go: async () => {
          await page.evaluate(async (id) => {
            const s = window.AX.store;
            s.set('type', { ...(s.get('type', {}) || {}), turned: false }, { immediate: true });
            await s.settled();
            window.AX.go(`#reader/${id}`);
          }, ch1);
          await page.waitForSelector('#main .book.scrolled .blk', { timeout: 15000 });
          await page.evaluate(() => document.body.classList.remove('quiet', 'chrome-quiet', 'book-away'));
        },
      },
      {
        name: 'Reader facing',
        go: async () => {
          if (!await page.locator('.book.turned').count()) {
            if (await page.locator('.read-foot button:text-is("Pages")').count()) {
              await page.locator('.read-foot button:text-is("Pages")').click();
            } else {
              await page.evaluate(async (id) => {
                const s = window.AX.store;
                s.set('type', { ...(s.get('type', {}) || {}), turned: true }, { immediate: true });
                await s.settled();
                window.AX.go(`#reader/${id}`);
              }, ch1);
            }
          }
          await page.waitForSelector('#main .book.turned .blk', { timeout: 15000 });
          await page.evaluate(() => document.body.classList.remove('quiet', 'chrome-quiet', 'book-away'));
        },
      },
      {
        name: 'Studio dashboard',
        go: async () => {
          await page.evaluate((id) => window.AX.go(`#studio/${id}/home`), msId);
          await page.waitForSelector('#main .page.studio-table .tb-title-text', { timeout: 15000 });
        },
      },
      {
        name: 'Studio writing',
        go: async () => {
          await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), msId);
          await page.waitForSelector('#main .writing-page .cm-content', { timeout: 15000 });
          await page.evaluate(() => document.body.classList.remove('writing', 'quiet', 'chrome-quiet'));
        },
      },
      {
        name: 'Studio plan',
        go: async () => {
          await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), msId);
          await page.waitForSelector('#main .writing-page .ch-plan-slot', { timeout: 15000 });
          const closed = await page.locator('.ch-plan-slot button[aria-expanded="false"]').first();
          if (await closed.count()) await closed.click();
          await page.evaluate(() => document.body.classList.remove('writing', 'quiet', 'chrome-quiet'));
        },
      },
      {
        name: 'Notes',
        go: async () => {
          await page.evaluate((p) => window.AX.go('#human-memory/n/' + p.split('/').map(encodeURIComponent).join('/')), notePath);
          await page.waitForSelector('#main .nts .nt-col .nc-top', { timeout: 15000 });
        },
      },
      {
        name: 'Folder page',
        go: async () => {
          await page.evaluate(() => window.AX.go('#human-memory/f/Fieldwork'));
          await page.waitForSelector('#main .nts .nt-col .nc-top', { timeout: 15000 });
          await page.waitForSelector('#main .nts .fp', { timeout: 10000 });
        },
      },
      {
        name: 'Graph',
        go: async () => {
          await page.evaluate(() => window.AX.go('#graph'));
          await page.waitForSelector('#main .page.graph', { timeout: 15000 });
        },
      },
      {
        name: 'Your reading',
        go: async () => {
          await page.evaluate(() => window.AX.go('#your-reading'));
          await page.waitForSelector('#main .cd-page .cd-head h1', { timeout: 15000 });
        },
      },
      {
        name: 'Search',
        go: async () => {
          await page.evaluate(() => window.AX.go('#library'));
          await page.waitForSelector('#main .page.library .shelf', { timeout: 15000 });
          await page.keyboard.press('Control+k');
          await page.waitForSelector('#finder:not([hidden]) .fi-sheet', { timeout: 6000 });
        },
        after: async () => {
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => document.getElementById('finder')?.hidden, null, { timeout: 4000 });
        },
      },
      {
        name: 'Settings',
        go: async () => {
          await page.evaluate(() => window.AX.go('#settings/look'));
          await page.waitForSelector('#main .page.settings .set-nav', { timeout: 15000 });
        },
      },
      {
        name: 'Trash',
        go: async () => {
          await page.evaluate(() => window.AX.go('#human-memory/trash'));
          await page.waitForSelector('#main .nts .nt-col .nc-top', { timeout: 15000 });
        },
      },
      {
        name: 'Templates',
        go: async () => {
          await page.evaluate(() => window.AX.go('#human-memory/templates'));
          await page.waitForSelector('#main .nts .nt-col .nc-top', { timeout: 15000 });
        },
      },
    ];

    // Load initial page once, seed reading/writing history and fold via real press, then swap themes and viewports cleanly.
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${themes[0]}&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.evaluate(async ([r, s, n]) => {
      const st = window.AX.store;
      st.set('nav', 'left', { immediate: true });
      st.set('nav.keep.reader', false, { immediate: true });
      st.set('nav.keep.writing', false, { immediate: true });
      st.set('last.reader', r, { immediate: true });
      st.set('last.studio', s, { immediate: true });
      st.set('last.notes', n, { immediate: true });
      await st.settled();
    }, [ch1, `${msId}/01`, notePath]);
    if (await page.evaluate(() => document.documentElement.dataset.railFolded !== 'true')) {
      await page.locator('#rail-fold').click();
    }
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });

    const shotPlaces = new Set(['Studio dashboard', 'Notes', 'Folder page', 'Morning', 'Book page', 'Search', 'Settings', 'Trash', 'Templates']);

    for (const [w, h] of [[1920, 1080], [1280, 800]]) {
      await page.setViewportSize({ width: w, height: h });
      const wantScale = Math.round(Math.max(1, Math.min(1 + (w - 1600) / 1920, h / 900, 1.5)) * 1000) / 1000;
      await page.waitForFunction((s) => {
        const cur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
        return Math.abs(cur - s) < 0.01;
      }, wantScale, { timeout: 3000 });

      for (const theme of themes) {
        const light = theme === 'proof' || theme === 'legenda' ? 'night' : 'day';
        await runner.check(`${theme} (${light}) ${w}x${h}: folded corner signs visible and clear of all text/buttons across all 17 places`, async () => {
          await page.evaluate(([t, l]) => {
            window.AX.userSetTheme(t, { quiet: true });
            window.AX.setLight(l, { transient: true });
          }, [theme, light]);
          await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

          const problems = [];
          for (const pl of PLACES) {
            await pl.go();
            await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
            // Keep bar folded (not peeking) on every place
            const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek);
            if (!folded) {
              problems.push(`${pl.name}: bar was not folded (${await page.evaluate(() => JSON.stringify({ folded: document.documentElement.dataset.railFolded, peek: document.documentElement.dataset.railPeek }))})`);
            } else {
              const res = await inspectCorner(pl.name);
              if (!res.ok) problems.push(`${pl.name}: ${res.reason || JSON.stringify(res.collisions)}`);
              if (shotsDir && ((theme === 'proof' && (w === 1920 || w === 1280)) || (theme === 'mordant' && w === 1280)) && shotPlaces.has(pl.name)) {
                fs.mkdirSync(shotsDir, { recursive: true });
                const slug = pl.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                await page.screenshot({ path: path.join(shotsDir, `${theme}-${light}-${w}x${h}-${slug}.png`) });
              }
            }
            if (pl.after) await pl.after();
          }
          assert.deepEqual(problems, [], `${theme} ${w}x${h} folded corner collisions:\n  ${problems.join('\n  ')}`);
        });
      }
    }

    await ctx.close();
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
  } finally {
    await browser.close().catch(() => {});
    await srv.stop().catch(() => {});
    fs.rmSync(archive, { recursive: true, force: true, maxRetries: 5 });
  }

  process.exit(runner.finish() ? 1 : 0);
}
