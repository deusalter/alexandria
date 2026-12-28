// Studio panel close controls (People, Days, Versions, Find), Ask/Notes beside Escape order,
// and single-scroll Alt+I Plan card opening in sight and returning to the line you came from.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

const longChapter = (n, count = 42) => Array.from({ length: count }, (_, i) =>
  `Paragraph ${i + 1} of chapter ${n}: Ines stood beside the harbour mole and checked the brass rule against the winter tide while Hale set down the lantern.`
).join('\n\n');

const makeNovel = async (t) => {
  const a = await t.archive({
    title: 'The Salt Assize',
    kind: 'novel',
    chapters: [
      { n: 1, title: 'Low Water', text: longChapter(1, 8) },
      { n: 2, title: 'The Brass Rule', text: longChapter(2, 42) },
      { n: 3, title: 'Winter Crossing', text: longChapter(3, 6) },
    ],
  });
  const today = new Date();
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const daysDir = path.join(a.at, 'days');
  fs.mkdirSync(daysDir, { recursive: true });
  fs.writeFileSync(
    path.join(daysDir, `${today.getFullYear()}.jsonl`),
    JSON.stringify({ id: `${key}-s`, day: key, written: 420, out: 10, from: `${key}T09:00:00.000Z`, at: `${key}T10:30:00.000Z` }) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(a.at, 'suggestions.json'),
    JSON.stringify([{
      id: 's-close-01',
      chapter: 2,
      state: 'open',
      agent: 'claude',
      words: 'harbour mole',
      instead: 'stone jetty',
      why: 'Matches the earlier quay description.',
      date: today.toISOString(),
    }], null, 2),
    'utf8'
  );
  await a.api('POST', '/api/notes/file', { folder: 'Salt Notes', title: 'Tide Note', content: 'Candlemas tide note.\n' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'drafted',
    plan: 'Ines confronts Hale over the missing brass rule.',
    questions: ['Who locked the bell-house?'],
  });
  await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Initial' });
  return a;
};

const openDrawerTool = async (p, label) => {
  if (!(await p.locator('.desk-panel.pp-toc:not([hidden])').isVisible().catch(() => false))) {
    await p.locator('.read-foot button:text-is("Contents")').click();
    await p.waitForSelector('.desk-panel.pp-toc:not([hidden])');
  }
  const btn = p.locator(`.desk-panel.pp-toc .pp-drawer-foot button:text-is("${label}")`);
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
};

const caretLine = (p) => p.evaluate(() => {
  const v = AX.state.page.view;
  const head = v.state.selection.main.head;
  const line = v.state.doc.lineAt(head).number;
  return { head, line, scrollTop: Math.round(v.scrollDOM.scrollTop), focused: v.hasFocus };
});

await studioSuite(({ t, check, open, here }) => [
  () => check('People, Days and Versions close by ×, Esc from anywhere, and press beside Versions, restoring chapter line and caret', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'no-preference' }));
    await here(p);
    await p.evaluate(async () => {
      document.documentElement.dataset.theme = 'proof';
      document.documentElement.dataset.light = 'night';
      await document.fonts.ready;
    });
    await p.waitForTimeout(200);

    // Place caret in paragraph 6 of chapter 2 and make a small edit so Versions has a diff too
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Paragraph 6 of chapter 2:');
      v.dispatch({ selection: { anchor: idx + 12 }, scrollIntoView: true });
      v.focus();
    });
    await p.keyboard.type(' (noted)');
    await p.waitForTimeout(300);
    const before = await caretLine(p);

    // 1. Mouse-only: open each via Contents footer -> verify .ov + .ov-close corner button -> click × -> back at same line & caret
    for (const [label, sel] of [
      ['People', '.people-page'],
      ['Days', '.desk-days'],
      ['Versions', '.desk-panel[aria-label="Versions"]'],
    ]) {
      await openDrawerTool(p, label);
      await p.waitForSelector(`${sel}:not([hidden])`);
      const info = await p.evaluate((s) => {
        const panel = document.querySelector(s);
        const btn = panel?.querySelector('.ov-close');
        const pr = panel?.getBoundingClientRect();
        const br = btn?.getBoundingClientRect();
        const cs = getComputedStyle(panel);
        const props = cs.transitionProperty.split(',').map((x) => x.trim());
        return {
          ov: panel?.classList.contains('ov'),
          gpu: props.every((x) => ['opacity', 'transform', 'display'].includes(x)),
          hasBtn: Boolean(btn && br && br.width >= 24 && br.height >= 24),
          inCorner: Boolean(pr && br && br.right <= pr.right + 2 && br.top >= pr.top - 2 && br.right > pr.left + pr.width * 0.6),
          lastChild: panel?.lastElementChild === btn,
        };
      }, sel);
      ok(info.ov && info.gpu, `${label}: calm overlay transition (${JSON.stringify(info)})`);
      ok(info.hasBtn && info.inCorner && info.lastChild, `${label}: × close button at top-right corner and last in Tab order (${JSON.stringify(info)})`);
      await p.locator(`${sel} .ov-close`).click();
      await p.waitForSelector(`${sel}[hidden]`, { state: 'attached' });
      const after = await caretLine(p);
      equal([after.head, after.line, after.focused], [before.head, before.line, true], `${label} × restores exact caret and line`);
      ok(Math.abs(after.scrollTop - before.scrollTop) <= 4, `${label} × keeps scroll (${before.scrollTop} -> ${after.scrollTop})`);
    }

    // 2. Versions: press beside it (on dimmed/diff page) closes Versions and keeps caret/line unchanged
    await openDrawerTool(p, 'Versions');
    await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await p.waitForSelector('.desk-then:not([hidden])');
    await p.mouse.click(1200, 500);
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    await p.waitForSelector('.desk-then[hidden]', { state: 'attached' });
    const afterBeside = await caretLine(p);
    equal([afterBeside.head, afterBeside.line, afterBeside.focused], [before.head, before.line, true], 'press beside Versions restores caret and line');

    // 3. Keyboard-only: Esc from anywhere in Studio (including focus on foot / body) closes People, Days, Versions
    for (const [key, sel] of [
      ['Alt+o', '.people-page'],
      ['Alt+j', '.desk-days'],
      ['Alt+v', '.desk-panel[aria-label="Versions"]'],
    ]) {
      await p.keyboard.press(key);
      await p.waitForSelector(`${sel}:not([hidden])`);
      await p.evaluate(() => document.querySelector('.read-foot button')?.focus());
      await p.keyboard.press('Escape');
      await p.waitForSelector(`${sel}[hidden]`, { state: 'attached' });
      const afterEsc = await caretLine(p);
      equal([afterEsc.head, afterEsc.line, afterEsc.focused], [before.head, before.line, true], `${key} Esc from foot restores caret and line`);
    }

    await p.close();
  }),

  () => check('Find has ×, stays open when clicking into manuscript to edit, and closes on Esc from manuscript', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1920, height: 1080 } }));
    await here(p);

    // Open Find by mouse, verify × button is at top-right corner and does not sit between Find and Replace with in Tab order
    await p.locator('.read-foot button:text-is("Find")').click();
    const findSel = '.desk-panel[aria-label="Find"]';
    await p.waitForSelector(`${findSel}:not([hidden])`);
    const findCorner = await p.evaluate((s) => {
      const panel = document.querySelector(s);
      const top = panel?.querySelector('.pp-top');
      const btn = panel?.querySelector('.ov-close');
      const pr = panel?.getBoundingClientRect();
      const tr = top?.getBoundingClientRect();
      const br = btn?.getBoundingClientRect();
      return {
        visible: Boolean(btn && br && br.width >= 24 && br.height >= 24),
        inCorner: Boolean(pr && br && br.right <= pr.right + 2 && br.top >= pr.top - 2 && br.right > pr.left + pr.width * 0.6),
        noOverlap: Boolean(tr && br && tr.right <= br.left + 1),
        lastChild: panel?.lastElementChild === btn,
      };
    }, findSel);
    ok(findCorner.visible && findCorner.inCorner && findCorner.noOverlap && findCorner.lastChild, `Find × in corner, no overlap, last in DOM (${JSON.stringify(findCorner)})`);
    await p.keyboard.press('Control+h');
    await p.locator(`${findSel} input[aria-label="Find"]`).fill('lantern');
    await p.keyboard.press('Tab');
    equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Replace with', 'Tab from Find goes straight to Replace with, not ×');
    await p.waitForTimeout(150);

    // Click into the manuscript to edit what was found -> Find MUST stay open!
    const clickPt = await p.evaluate(() => {
      const v = AX.state.page.view;
      const idx = v.state.doc.toString().indexOf('Paragraph 2 of chapter 2:');
      const r = v.coordsAtPos(idx + 5);
      return r ? { x: r.left + 4, y: (r.top + r.bottom) / 2 } : null;
    });
    ok(clickPt, 'located manuscript line');
    await p.mouse.click(clickPt.x, clickPt.y);
    await p.waitForFunction(() => AX.state.page.view.hasFocus);
    ok(await p.locator(`${findSel}:not([hidden])`).isVisible(), 'pressing into manuscript does NOT close Find');
    await p.keyboard.type('X');
    const editedAt = await caretLine(p);

    // Esc from the manuscript closes Find without jumping away from the edit
    await p.keyboard.press('Escape');
    await p.waitForSelector(`${findSel}[hidden]`, { state: 'attached' });
    const afterEsc = await caretLine(p);
    equal([afterEsc.head, afterEsc.focused], [editedAt.head, true], 'Esc from manuscript closes Find and stays at edited spot');

    // Reopen Find by mouse, click into manuscript, close by clicking ×
    await p.locator('.read-foot button:text-is("Find")').click();
    await p.waitForSelector(`${findSel}:not([hidden])`);
    await p.mouse.click(clickPt.x, clickPt.y);
    ok(await p.locator(`${findSel}:not([hidden])`).isVisible(), 'Find still open after click in manuscript');
    await p.locator(`${findSel} .ov-close`).click();
    await p.waitForSelector(`${findSel}[hidden]`, { state: 'attached' });
    ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'Find × returns focus to manuscript');

    await p.close();
  }),

  () => check('Ask and Notes beside stay while writing, close last-opened first on Esc from manuscript, and yield to nearer overlays', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1920, height: 1080 } }));
    await here(p);
    await p.waitForSelector('.ed-in');

    const focusEd = async (needle = 'Paragraph 2 of chapter 2:') => {
      await p.evaluate((w) => {
        const v = AX.state.page.view;
        const idx = v.state.doc.toString().indexOf(w);
        if (idx < 0) throw new Error('missing needle: ' + w);
        v.dispatch({ selection: { anchor: idx + w.length }, scrollIntoView: true });
        v.focus();
      }, needle);
    };

    // 1. Open Notes beside, then Ask -> both stay open while typing in manuscript; Esc closes Ask first, then Notes beside
    await p.locator('.read-foot button:text-is("Notes")').click();
    await p.waitForSelector('.desk-beside:not([hidden])');
    ok(await p.locator('.desk-beside .beside-shut').isVisible(), 'Notes beside has ×');
    await p.locator('.read-foot button:text-is("Ask")').click();
    await p.waitForSelector('.thr-asking');
    ok(await p.locator('.thr-asking .thr-close').isVisible(), 'Ask has ×');
    await focusEd();
    await p.keyboard.type('kept ');
    ok(await p.locator('.desk-beside:not([hidden])').isVisible() && await p.locator('.thr-asking').isVisible(), 'both stay open while writing');

    await p.keyboard.press('Escape');
    await p.waitForSelector('.thr-asking', { state: 'detached' });
    ok(await p.locator('.desk-beside:not([hidden])').isVisible(), '1st Esc closes Ask (last opened), Notes beside stays');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-beside[hidden]', { state: 'attached' });
    ok(await p.evaluate(() => AX.state.page.view.hasFocus), '2nd Esc closes Notes beside and keeps focus in manuscript');

    // 2. Reverse order: open Ask, then Notes beside -> Esc closes Notes beside first, then Ask
    await p.locator('.read-foot button:text-is("Ask")').click();
    await p.waitForSelector('.thr-asking');
    await p.locator('.read-foot button:text-is("Notes")').click();
    await p.waitForSelector('.desk-beside:not([hidden])');
    await focusEd();
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-beside[hidden]', { state: 'attached' });
    await p.waitForSelector('.thr-asking:not([hidden])');
    ok(await p.locator('.thr-asking').isVisible(), '1st Esc closes Notes beside (last opened), Ask stays');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.thr-asking', { state: 'detached' });

    // 3. Nearer overlays take Esc first while Notes beside is open:
    // (a) Insert menu
    await p.locator('.read-foot button:text-is("Notes")').click();
    await p.waitForSelector('.desk-beside:not([hidden])');
    await focusEd();
    await p.locator('.read-foot button:text-is("Insert")').click();
    await p.waitForSelector('[role="menu"]');
    await p.keyboard.press('Escape');
    equal(await p.locator('[role="menu"]').count(), 0, '1st Esc closes Insert menu');
    ok(await p.locator('.desk-beside:not([hidden])').isVisible(), 'Notes beside stays after menu Esc');

    // (b) Selection bar
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const s = v.state.doc.toString();
      const ch2 = s.indexOf('Paragraph 2 of chapter 2:');
      const idx = s.indexOf('winter tide', ch2);
      v.dispatch({ selection: { anchor: idx, head: idx + 'winter tide'.length }, scrollIntoView: true });
      v.focus();
    });
    await p.waitForSelector('.selbar:not([hidden])');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.selbar[hidden]', { state: 'attached' });
    ok(await p.locator('.desk-beside:not([hidden])').isVisible(), 'Notes beside stays after selection bar Esc');

    // (c) Chosen suggestion (.sug.here)
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const s = v.state.doc.toString();
      const ch2 = s.indexOf('Paragraph 1 of chapter 2:');
      const idx = s.indexOf('harbour mole', ch2);
      v.dispatch({ selection: { anchor: idx + 3 }, scrollIntoView: true });
      v.focus();
    });
    await p.waitForSelector('.sug.here');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.sug.here', { state: 'detached' });
    ok(await p.locator('.desk-beside:not([hidden])').isVisible(), 'Notes beside stays after chosen suggestion Esc');

    // Now Esc closes Notes beside
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-beside[hidden]', { state: 'attached' });

    // Mouse × closes Ask and Notes beside
    await p.locator('.read-foot button:text-is("Notes")').click();
    await p.waitForSelector('.desk-beside:not([hidden])');
    await p.locator('.desk-beside .beside-shut').click();
    await p.waitForSelector('.desk-beside[hidden]', { state: 'attached' });
    await p.locator('.read-foot button:text-is("Ask")').click();
    await p.waitForSelector('.thr-asking');
    await p.locator('.thr-asking .thr-close').click();
    await p.waitForSelector('.thr-asking', { state: 'detached' });

    await p.close();
  }),

  () => check('Alt+I opens Plan card in sight below bar with one scroll from mid-chapter and chapter end, and closing returns to original line', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1920, height: 1080 } }));
    await here(p);

    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      await p.evaluate(async ([th, lt]) => {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.light = lt;
        await document.fonts.ready;
      }, [theme, light]);
      await p.waitForTimeout(100);

      for (const [spotLabel, needle, closeBy] of [
        ['mid-chapter', 'Paragraph 15 of chapter 2:', 'Escape'],
        ['chapter-end', 'Paragraph 42 of chapter 2:', 'Fold'],
      ]) {
        await p.evaluate((w) => {
          const v = AX.state.page.view;
          const idx = v.state.doc.toString().indexOf(w);
          v.dispatch({ selection: { anchor: idx + 10 }, scrollIntoView: true });
          v.focus();
        }, needle);
        await p.waitForTimeout(180);

        const before = await p.evaluate(() => {
          const v = AX.state.page.view;
          const pos = v.state.selection.main.head;
          const cr = v.coordsAtPos(pos);
          const b = v.scrollDOM.getBoundingClientRect();
          window.__scrollLog = [];
          const onScroll = () => window.__scrollLog.push(Math.round(v.scrollDOM.scrollTop));
          v.scrollDOM.addEventListener('scroll', onScroll);
          window.__stopScrollLog = () => v.scrollDOM.removeEventListener('scroll', onScroll);
          return { pos, scrollTop: Math.round(v.scrollDOM.scrollTop), offset: cr ? Math.round(cr.top - b.top) : null };
        });

        await p.keyboard.press('Alt+i');
        try {
          await p.waitForFunction(() => document.activeElement?.matches('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text'));
        } catch (err) {
          const diag = await p.evaluate(() => {
            const slot = document.querySelector('.ch-plan-slot[data-chapter="2"]');
            const ae = document.activeElement;
            const v = AX.state.page?.view;
            return {
              active: ae ? `${ae.tagName}.${ae.className}` : null,
              slotClass: slot?.className || null,
              slotRect: slot ? slot.getBoundingClientRect() : null,
              scrollTop: v ? Math.round(v.scrollDOM.scrollTop) : null,
              head: v?.state.selection.main.head ?? null,
              vp: v?.viewport ?? null,
              allSlots: [...document.querySelectorAll('.ch-plan-slot')].map((x) => `${x.dataset.chapter}:${x.className}`),
            };
          });
          throw new Error(`${theme}/${spotLabel} open timeout: ${err.message} diag=${JSON.stringify(diag)}`);
        }
        await p.waitForTimeout(250);

        const opened = await p.evaluate(() => {
          window.__stopScrollLog?.();
          const slot = document.querySelector('.ch-plan-slot[data-chapter="2"].is-open');
          const ta = slot?.querySelector('.ch-plan-text');
          const sr = slot?.getBoundingClientRect();
          const tr = ta?.getBoundingClientRect();
          const head = document.querySelector('#head')?.getBoundingClientRect();
          const scroller = AX.state.page.view.scrollDOM.getBoundingClientRect();
          const log = window.__scrollLog || [];
          // Check monotonic (never jumps one way and back) and at most 1 scroll event when connected
          let reversals = 0;
          for (let i = 2; i < log.length; i++) {
            const d1 = log[i - 1] - log[i - 2], d2 = log[i] - log[i - 1];
            if ((d1 > 2 && d2 < -2) || (d1 < -2 && d2 > 2)) reversals++;
          }
          return {
            inSight: Boolean(sr && head && sr.top >= head.bottom - 1 && sr.top >= scroller.top - 1 && sr.bottom <= scroller.bottom + 1),
            taInSight: Boolean(tr && head && tr.top >= head.bottom && tr.bottom <= scroller.bottom),
            focused: document.activeElement === ta,
            scrollEvents: log.length,
            reversals,
            sr: sr ? { top: Math.round(sr.top), bottom: Math.round(sr.bottom) } : null,
            headBottom: Math.round(head?.bottom || 0),
          };
        });
        ok(opened.inSight && opened.taInSight && opened.focused, `${theme}/${spotLabel}: Plan card open in sight below bar with caret (${JSON.stringify(opened)})`);
        equal(opened.reversals, 0, `${theme}/${spotLabel}: no double-scroll reversal (${JSON.stringify(opened)})`);
        ok(opened.scrollEvents <= 2, `${theme}/${spotLabel}: single scroll (got ${opened.scrollEvents} events)`);

        if (closeBy === 'Escape') {
          await p.keyboard.press('Escape');
        } else {
          await p.locator('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-fold').click();
        }
        await p.waitForFunction(() => !document.querySelector('.ch-plan-slot[data-chapter="2"].is-open'));
        await p.waitForTimeout(200);

        const after = await p.evaluate((pos) => {
          const v = AX.state.page.view;
          const cr = v.coordsAtPos(pos);
          const b = v.scrollDOM.getBoundingClientRect();
          return {
            pos: v.state.selection.main.head,
            focused: v.hasFocus,
            inView: Boolean(cr && cr.top >= b.top - 2 && cr.bottom <= b.bottom + 2),
            offset: cr ? Math.round(cr.top - b.top) : null,
            scrollTop: Math.round(v.scrollDOM.scrollTop),
          };
        }, before.pos);
        equal([after.pos, after.focused, after.inView], [before.pos, true, true], `${theme}/${spotLabel} (${closeBy}): returned to exact line and caret (${JSON.stringify({ before, after })})`);
        if (before.offset != null && after.offset != null) {
          ok(Math.abs(after.offset - before.offset) <= 40, `${theme}/${spotLabel} (${closeBy}): returned to same vertical line (${before.offset} -> ${after.offset})`);
        }
      }
    }

    await p.close();
  }),
]);
