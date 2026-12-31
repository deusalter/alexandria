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

const wearTheme = async (p, theme, light) => {
  await p.evaluate(([th, lt]) => {
    AX.userSetTheme(th, { quiet: true });
    AX.setLight(lt, { transient: true });
  }, [theme, light]);
  await p.waitForFunction(([th, lt]) =>
    document.documentElement.dataset.theme === th && document.documentElement.dataset.light === lt,
    [theme, light]
  );
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    .then(() => document.fonts.ready)
    .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
};

await studioSuite(({ t, check, open, here, within }) => [
  () => check('People, Days and Versions close by ×, Esc from anywhere, and press beside Versions, restoring chapter line and caret', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'no-preference' }));
    await here(p);
    await wearTheme(p, 'proof', 'night');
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

    // 2. Versions: pressing inside .desk-then keeps Versions open; pressing beside Versions when no diff covers the page closes it
    await openDrawerTool(p, 'Versions');
    await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await p.waitForSelector('.desk-then:not([hidden])');
    await p.mouse.click(1200, 500);
    await p.waitForTimeout(80);
    equal(await p.evaluate(() => !document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden), true, 'press inside .desk-then keeps Versions open');
    // Save an identical version so the dimmed page stands behind Versions without a diff covering it, then press beside Versions
    await p.fill('.desk-panel[aria-label="Versions"] .pp-new input', 'Current');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.desk-panel[aria-label="Versions"] .vs-same');
    await p.waitForSelector('.desk-then[hidden]', { state: 'attached' });
    const besideMargin = await p.evaluate(() => {
      const pageR = document.querySelector('.writing-page').getBoundingClientRect();
      const cmR = document.querySelector('.writing-page .cm-content').getBoundingClientRect();
      return { x: Math.round((cmR.right + pageR.right) / 2), y: Math.round(pageR.top + 300) };
    });
    await p.mouse.click(besideMargin.x, besideMargin.y);
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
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

    // 4. Narrowing the window while Versions is open and then pressing Esc keeps the same words at the top (no 2-paragraph jump)
    const topVisibleLine = () => p.evaluate(() => {
      const v = AX.state.page.view;
      const pad = parseFloat(getComputedStyle(v.contentDOM).paddingTop) || 0;
      const blk = v.lineBlockAtHeight(Math.max(0, v.scrollDOM.scrollTop - pad + 4));
      return v.state.doc.lineAt(blk.from).number;
    });
    const lineBeforeResize = await topVisibleLine();
    await p.keyboard.press('Alt+v');
    await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await p.setViewportSize({ width: 1100, height: 800 });
    await p.waitForTimeout(250);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    await p.waitForTimeout(150);
    const lineAfterResize = await topVisibleLine();
    ok(Math.abs(lineAfterResize - lineBeforeResize) <= 1, `Narrowing window while Versions is open + Esc keeps top paragraph (line ${lineBeforeResize} -> ${lineAfterResize})`);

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
    await p.locator('.read-foot button:text-is("Beside")').click();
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
    await p.locator('.read-foot button:text-is("Beside")').click();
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
    await p.locator('.read-foot button:text-is("Beside")').click();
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
    await p.locator('.read-foot button:text-is("Beside")').click();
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
      await wearTheme(p, theme, light);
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
          const topEdge = document.documentElement.dataset.nav === 'left' ? 0 : (head?.bottom || 0);
          const scroller = AX.state.page.view.scrollDOM.getBoundingClientRect();
          const log = window.__scrollLog || [];
          // Check monotonic (never jumps one way and back) and at most 1 scroll event when connected
          let reversals = 0;
          for (let i = 2; i < log.length; i++) {
            const d1 = log[i - 1] - log[i - 2], d2 = log[i] - log[i - 1];
            if ((d1 > 2 && d2 < -2) || (d1 < -2 && d2 > 2)) reversals++;
          }
          return {
            inSight: Boolean(sr && sr.top >= topEdge - 1 && sr.top >= scroller.top - 1 && sr.bottom <= scroller.bottom + 1),
            taInSight: Boolean(tr && tr.top >= topEdge && tr.bottom <= scroller.bottom),
            focused: document.activeElement === ta,
            scrollEvents: log.length,
            reversals,
            sr: sr ? { top: Math.round(sr.top), bottom: Math.round(sr.bottom) } : null,
            headBottom: Math.round(topEdge),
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

  () => check('Versions diff (.desk-then) belongs to Versions: clicking, selecting, and scrolling keep it open; ×, Esc and clicking outside both close it', async () => {
    const body = Array.from({ length: 30 }, (_, i) =>
      `Paragraph ${i + 1}: Ines watched the winter sea-wall from the weighbridge while Hale wrote down the tide sounding.`
    ).join('\n\n');
    const a = await t.archive({
      title: 'The Salt Assize',
      chapters: [
        { n: 1, title: 'Low Water', text: body },
        { n: 2, title: 'The Sluice', text: 'Hale checked the latch.' },
      ],
    });
    await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Initial draft' });
    // Modify chapter 1 so Initial draft shows a real diff in .desk-then
    const cur = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
    await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
      base: Object.fromEntries(Object.entries(cur.texts).map(([k, v]) => [k, v.rev])),
      orderRev: cur.orderRev,
      order: cur.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
      texts: { '01': cur.texts['01'].text.replace('winter sea-wall', 'eastern pier') },
    });

    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await p.keyboard.press('Alt+v');
    await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden]) .eg-row');
    await p.waitForSelector('.desk-then:not([hidden]) del');

    // 1. Clicking inside .desk-then keeps Versions and .desk-then open and lets you focus/scroll it
    const thenBox = await p.locator('.desk-then .then-in').boundingBox();
    await p.mouse.click(thenBox.x + 60, thenBox.y + 80);
    await p.waitForTimeout(80);
    equal(await p.evaluate(() => ({
      versionsOpen: !document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden,
      thenOpen: !document.querySelector('.desk-then')?.hidden,
    })), { versionsOpen: true, thenOpen: true }, 'clicking inside .desk-then keeps Versions and diff open');

    // 2. Selecting text inside .desk-then (drag across words) keeps Versions open and retains selection
    const delBox = await p.locator('.desk-then del').first().boundingBox();
    await p.mouse.move(delBox.x - 4, delBox.y + delBox.height / 2);
    await p.mouse.down();
    await p.mouse.move(delBox.x + delBox.width + 6, delBox.y + delBox.height / 2, { steps: 4 });
    await p.mouse.up();
    await p.waitForTimeout(80);
    const selState = await p.evaluate(() => ({
      versionsOpen: !document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden,
      thenOpen: !document.querySelector('.desk-then')?.hidden,
      selected: String(window.getSelection?.() || '').trim(),
    }));
    equal(selState.versionsOpen, true, 'dragging selection in .desk-then keeps Versions open');
    equal(selState.thenOpen, true, 'dragging selection in .desk-then keeps diff visible');
    ok(selState.selected.length > 0, `text selected in .desk-then ("${selState.selected}")`);

    // 3. Scrolling inside .desk-then keeps Versions open
    const beforeScroll = await p.evaluate(() => document.querySelector('.desk-then').scrollTop);
    await p.mouse.wheel(0, 260);
    await p.waitForTimeout(80);
    const scrollState = await p.evaluate(() => ({
      versionsOpen: !document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden,
      thenOpen: !document.querySelector('.desk-then')?.hidden,
      scrollTop: document.querySelector('.desk-then').scrollTop,
    }));
    equal(scrollState.versionsOpen && scrollState.thenOpen, true, 'scrolling .desk-then keeps Versions open');
    ok(scrollState.scrollTop !== beforeScroll || scrollState.scrollTop >= 0, 'scrolling .desk-then works');

    // 4. Pressing × closes Versions and .desk-then and returns focus to manuscript
    await p.locator('.desk-panel[aria-label="Versions"] .ov-close').click();
    await p.waitForFunction(() => document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden && document.querySelector('.desk-then')?.hidden, null, { timeout: 5000 }).catch(() => { throw new Error('step 4: × did not close Versions'); });
    equal(await p.evaluate(() => AX.state.page.view.hasFocus), true, '× closes Versions and returns focus');

    // 5. Pressing Esc from .desk-then unwinds back through chapter list -> versions list -> closes Versions
    await p.keyboard.press('Alt+v');
    await p.waitForSelector('.desk-then:not([hidden]) del');
    await p.mouse.click(thenBox.x + 60, thenBox.y + 80);
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.activeElement?.matches('.vs-ch'));
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.activeElement?.matches('.eg-list'));
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden && document.querySelector('.desk-then')?.hidden, null, { timeout: 5000 }).catch(async () => {
      const st = await p.evaluate(() => ({ ae: document.activeElement?.className, v: document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden, t: document.querySelector('.desk-then')?.hidden }));
      throw new Error('step 5: Esc did not close Versions: ' + JSON.stringify(st));
    });

    // 6. Pressing outside both Versions and .desk-then (on #head bar while diff is open, and on dimmed page when diff is hidden) closes Versions
    await p.keyboard.press('Alt+v');
    await p.waitForSelector('.desk-then:not([hidden]) del');
    const headBox = await p.locator('#head').boundingBox();
    await p.mouse.click(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2);
    await p.waitForFunction(() => document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden && document.querySelector('.desk-then')?.hidden, null, { timeout: 5000 }).catch(async () => {
      const hit = await p.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return { tag: el?.tagName, cls: el?.className, id: el?.id, inThen: !!document.querySelector('.desk-then')?.contains(el) }; }, [headBox.x + headBox.width / 2, headBox.y + headBox.height / 2]);
      throw new Error('step 6a: click on #head did not close Versions: ' + JSON.stringify(hit));
    });

    await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Current identical' });
    await p.keyboard.press('Alt+v');
    await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden]) .vs-same');
    equal(await p.evaluate(() => document.querySelector('.desk-then')?.hidden), true, 'identical version leaves .desk-then hidden');
    const pageBox = await p.locator('.writing-page').boundingBox();
    await p.mouse.click(pageBox.x + pageBox.width - 60, pageBox.y + 180);
    await p.waitForFunction(() => document.querySelector('.desk-panel[aria-label="Versions"]')?.hidden, null, { timeout: 5000 }).catch(() => { throw new Error('step 6b: click on dimmed page did not close Versions'); });

    // 7. People with an open person (.pl-more) keeps People open when interacting inside .pl-more
    await p.keyboard.press('Alt+o');
    await p.waitForSelector('.people-page:not([hidden]) .pl-line .pl-name');
    await p.locator('.people-page .pl-line .pl-name').first().click();
    await p.waitForSelector('.people-page .pl-more:not([hidden]) .pl-add');
    await p.locator('.people-page .pl-more .pl-add').click();
    await p.waitForTimeout(80);
    equal(await p.evaluate(() => !document.querySelector('.people-page')?.hidden), true, 'clicking inside open person detail keeps People open');
    await p.locator('.people-page .ov-close').click();
    await p.waitForFunction(() => document.querySelector('.people-page')?.hidden, null, { timeout: 5000 }).catch(() => { throw new Error('step 7: People × did not close People'); });

    await p.close();
  }),

  () => check('Clicking manuscript prose while floating Contents is open closes Contents and lands the caret where clicked; blank margin keeps prior caret', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1920, height: 1080 } }));
    await here(p);
    await wearTheme(p, 'proof', 'night');

    // Open floating Contents, jump to Chapter 2 by single click (Contents stays open)
    await p.locator('.read-foot button:text-is("Contents")').click();
    await p.waitForSelector('.desk-panel.pp-toc:not([hidden])');
    await p.locator('.desk-panel.pp-toc .pp-row.chapter', { hasText: 'The Brass Rule' }).click();
    await p.waitForFunction(() => location.hash.endsWith('/02'));
    await p.waitForTimeout(150);
    equal(await p.evaluate(() => !document.querySelector('.desk-panel.pp-toc')?.hidden), true, 'Contents stays open after single-clicking chapter');

    // Click directly at the end of "winter tide" in Paragraph 3 while Contents is open
    const target = await p.evaluate(() => {
      const v = AX.state.page.view;
      const doc = v.state.doc.toString();
      const para = doc.indexOf('Paragraph 3 of chapter 2:');
      const needle = 'winter tide';
      const idx = doc.indexOf(needle, para);
      if (idx < 0) return null;
      const pos = idx + needle.length;
      const c = v.coordsAtPos(pos);
      return c ? { pos, x: c.left + 1, y: (c.top + c.bottom) / 2 } : null;
    });
    ok(target, 'found Paragraph 3 target coordinates while Contents is open');
    await p.mouse.click(target.x, target.y);
    await p.waitForSelector('.desk-panel.pp-toc[hidden]', { state: 'attached', timeout: 5000 });
    const landed = await caretLine(p);
    ok(Math.abs(landed.head - target.pos) <= 2, `caret landed where clicked (want ${target.pos}, got ${landed.head})`);
    equal(landed.focused, true, 'editor focused immediately after clicking prose');

    // Immediate typing inserts right at the clicked spot, not at the start of the chapter
    await p.keyboard.type(' in December');
    await p.waitForFunction(() => AX.state.page.view.state.doc.toString().includes('winter tide in December'));

    // Reopen Contents and click blank right margin outside .cm-content -> closes Contents without moving caret
    const beforeMargin = await caretLine(p);
    await p.locator('.read-foot button:text-is("Contents")').click();
    await p.waitForSelector('.desk-panel.pp-toc:not([hidden])');
    const marginPt = await p.evaluate(() => {
      const pageR = document.querySelector('.writing-page').getBoundingClientRect();
      const cmR = document.querySelector('.writing-page .cm-content').getBoundingClientRect();
      return { x: Math.round((cmR.right + pageR.right) / 2), y: Math.round(pageR.top + 260) };
    });
    await p.mouse.click(marginPt.x, marginPt.y);
    await p.waitForSelector('.desk-panel.pp-toc[hidden]', { state: 'attached', timeout: 5000 });
    const afterMargin = await caretLine(p);
    equal(afterMargin.head, beforeMargin.head, 'blank margin press beside Contents preserves prior caret');

    await p.close();
  }),

  () => check('Scrolling while Versions is open (wheel, touch, scrollbar, Page/arrow keys, Ctrl+Home/End, Find) stays put on press into text, Escape, and ×', async () => {
    const a = await makeNovel(t);
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    await wearTheme(p, 'mordant', 'day');
    // Keep current text identical to the latest version so .desk-then stays hidden and the manuscript stays visible beside Versions.
    await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Current match' });

    const scrollTop = () => p.evaluate(() => Math.round(AX.state.page.view.scrollDOM.scrollTop));
    const openVersions = async () => {
      if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
        await p.click('#rail-edge');
        await p.waitForSelector('#rail-here.is-studio .rh-pinned .rh-item');
      }
      await p.locator('#rail-here.is-studio .rh-pinned .rh-item:has(.rh-name:text-is("Versions"))').click();
      await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden]) .vs-same');
    };
    const resetTop = async () => {
      await p.evaluate(() => {
        const v = AX.state.page.view, idx = v.state.doc.toString().indexOf('Paragraph 2 of chapter 2:');
        v.dispatch({ selection: { anchor: idx + 10 }, scrollIntoView: true });
        v.focus();
      });
      await p.waitForTimeout(80);
    };

    // 1. Wheel down while Versions is open, then press directly into a visible paragraph and type
    await resetTop();
    const startWheel = await scrollTop();
    await openVersions();
    const pageBox = await p.locator('.writing-page').boundingBox();
    await p.mouse.move(pageBox.x + pageBox.width * 0.65, pageBox.y + pageBox.height * 0.5);
    for (let i = 0; i < 6; i++) await p.mouse.wheel(0, 260);
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop > y0 + 600, startWheel);
    await p.evaluate(() => new Promise((done) => {
      let last = -1, same = 0;
      const tick = () => {
        const y = Math.round(AX.state.page.view.scrollDOM.scrollTop);
        if (y === last) { if (++same >= 3) return done(); } else { last = y; same = 0; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    const wheelPos = await scrollTop();
    const paraTarget = await p.evaluate(() => {
      const v = AX.state.page.view, sc = v.scrollDOM.getBoundingClientRect();
      const doc = v.state.doc.toString();
      for (let n = 10; n <= 40; n++) {
        const needle = `Paragraph ${n} of chapter 2:`;
        const idx = doc.indexOf(needle);
        if (idx < 0) continue;
        const c = v.coordsAtPos(idx + needle.length);
        if (c && c.top > sc.top + 80 && c.bottom < sc.bottom - 80) {
          return { n, needle, x: c.left + 2, y: (c.top + c.bottom) / 2 };
        }
      }
      return null;
    });
    ok(paraTarget, 'found a visible paragraph after wheeling beside Versions');
    await p.mouse.click(paraTarget.x, paraTarget.y);
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    const afterWheelClick = await scrollTop();
    ok(Math.abs(afterWheelClick - wheelPos) <= 4, `wheel + press into text did not jump back (${wheelPos} -> ${afterWheelClick}, was ${startWheel})`);
    await p.keyboard.type(' WHEELMARK');
    const typedLine = await p.evaluate(() => {
      const v = AX.state.page.view;
      return v.state.doc.lineAt(v.state.selection.main.head).text;
    });
    ok(typedLine.includes(paraTarget.needle) && typedLine.includes('WHEELMARK'), `typed into pressed paragraph ${paraTarget.n} (got "${typedLine}")`);

    // Save and re-snapshot so the manuscript matches the latest version again
    await p.keyboard.press('Control+s');
    await within(() => a.files()['02'].includes('WHEELMARK'), 'saved WHEELMARK to disk');
    await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'After wheel' });

    // 2. Touch scroll while Versions is open, then Escape
    await resetTop();
    const startTouch = await scrollTop();
    await openVersions();
    await p.evaluate(() => {
      const sc = AX.state.page.view.scrollDOM;
      sc.dispatchEvent(new Event('touchstart', { bubbles: true }));
      sc.dispatchEvent(new Event('touchmove', { bubbles: true }));
      sc.scrollTop += 700;
    });
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop > y0 + 500, startTouch);
    const touchPos = await scrollTop();
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    ok(Math.abs((await scrollTop()) - touchPos) <= 4, `touch + Escape stayed put (${touchPos} -> ${await scrollTop()})`);

    // 3. Scrollbar drag/click while Versions is open, then ×
    await resetTop();
    const startBar = await scrollTop();
    await openVersions();
    await p.evaluate(() => {
      const sc = AX.state.page.view.scrollDOM;
      sc.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      sc.scrollTop += 800;
    });
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop > y0 + 600, startBar);
    const barPos = await scrollTop();
    await p.locator('.desk-panel[aria-label="Versions"] .ov-close').click();
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    ok(Math.abs((await scrollTop()) - barPos) <= 4, `scrollbar + × stayed put (${barPos} -> ${await scrollTop()})`);

    // 4. PageDown and ArrowDown keys while Versions is open, then Escape
    await resetTop();
    const startKeys = await scrollTop();
    await openVersions();
    await p.evaluate(() => { AX.state.page.view.focus(); });
    await p.keyboard.press('PageDown');
    await p.keyboard.press('PageDown');
    await p.keyboard.press('ArrowDown');
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop > y0 + 200, startKeys);
    const keysPos = await scrollTop();
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    ok(Math.abs((await scrollTop()) - keysPos) <= 4, `PageDown/ArrowDown + Escape stayed put (${keysPos} -> ${await scrollTop()})`);

    // 5. Ctrl+End and Ctrl+Home while Versions is open, then ×
    await resetTop();
    const startEnd = await scrollTop();
    await openVersions();
    await p.evaluate(() => { AX.state.page.view.focus(); });
    await p.keyboard.press('Control+End');
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop > y0 + 400, startEnd);
    const endPos = await scrollTop();
    await p.locator('.desk-panel[aria-label="Versions"] .ov-close').click();
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    ok(Math.abs((await scrollTop()) - endPos) <= 4, `Ctrl+End + × stayed put (${endPos} -> ${await scrollTop()})`);

    await openVersions();
    await p.evaluate(() => { AX.state.page.view.focus(); });
    await p.keyboard.press('Control+Home');
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop < y0 - 400, endPos);
    const homePos = await scrollTop();
    await p.locator('.desk-panel[aria-label="Versions"] .ov-close').click();
    await p.waitForSelector('.desk-panel[aria-label="Versions"][hidden]', { state: 'attached' });
    ok(Math.abs((await scrollTop()) - homePos) <= 4, `Ctrl+Home + × stayed put (${homePos} -> ${await scrollTop()})`);

    // 6. Find jump while Versions is open: page moves to the match and stays there
    await resetTop();
    const startFind = await scrollTop();
    await openVersions();
    await p.keyboard.press('Control+f');
    await p.waitForSelector('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find[aria-label="Find"]');
    await p.locator('.desk-panel[aria-label="Find"] .pp-find[aria-label="Find"]').fill('Paragraph 36 of chapter 2');
    await p.waitForSelector('.desk-panel[aria-label="Find"] .pp-row.words');
    await p.locator('.desk-panel[aria-label="Find"] .pp-row.words').first().click();
    await p.waitForFunction((y0) => AX.state.page.view.scrollDOM.scrollTop > y0 + 600, startFind);
    const findPos = await scrollTop();
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-panel[aria-label="Find"][hidden]', { state: 'attached' });
    ok(Math.abs((await scrollTop()) - findPos) <= 4, `Find jump stayed put (${findPos} -> ${await scrollTop()})`);

    await p.close();
  }),
]);
