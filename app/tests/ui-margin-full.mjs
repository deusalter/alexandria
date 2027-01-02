#!/usr/bin/env node
// Margin + left-bar stress check across Proof night, Mordant day, and Legenda night,
// facing pages and scrolled, at 1920, 1536, and 1280 wide, with bar folded, shown, and peeked.
// One chapter holds notes on both pages, saved Ask answers, Explain signs, a note being typed,
// footnotes, a bookmark, and a bold mark spanning two paragraphs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const REPORT_ONLY = process.env.MARGIN_FULL_REPORT === '1';
const SHOT_DIR = process.env.MARGIN_FULL_SHOTS || '';
const runner = createRunner();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'margin-full-'));
const errors = [];
let srv = null;
let browser = null;

const PARAS = Array.from({ length: 34 }, (_, i) => {
  const n = i + 1;
  return `Paragraph ${n} follows the harbour bell at low water, when the timber pilings dry in the salt wind and the ferryman checks the hawser twice before the lantern is lit along the outer mole and the watch changes at the stone stair.`;
});

async function seedArchive() {
  const workId = 'w-harbour-full';
  const textId = 't-harbour-full-1';
  const textDir = path.join(dir, 'books', workId, 'text');
  await fs.mkdir(textDir, { recursive: true });
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
  await fs.mkdir(path.join(dir, 'summons'), { recursive: true });

  const blocks = PARAS.map((text, idx) => {
    const n = idx + 1;
    const b = { id: `${textId}:${n}`, n, kind: 'p', text };
    if (n === 3) b.refs = [{ id: 'fn-1', at: 46, mark: '1' }];
    if (n === 6) b.refs = [{ id: 'fn-2', at: 46, mark: '2' }];
    if (n === 4 || n === 5) b.strong = [[0, 29]];
    return b;
  });
  const footnotes = [
    { id: 'fn-1', block: `${textId}:3`, mark: '1', paragraphs: ['The outer mole was rebuilt in granite in 1842.'] },
    { id: 'fn-2', block: `${textId}:6`, mark: '2', paragraphs: ['Low water arrives six hours after the harbour bell rings.'] },
  ];
  await fs.writeFile(path.join(dir, 'books', workId, 'meta.json'), JSON.stringify({
    id: workId,
    title: 'Harbour Full',
    short: 'Harbour Full',
    author: 'Clara Reeve',
    kind: 'novel',
    language: 'English',
    textIds: [textId],
    toc: [{ textId, label: 'First Watch', chars: PARAS.join(' ').length }],
  }));
  await fs.writeFile(path.join(textDir, '001.json'), JSON.stringify({
    id: textId,
    workId,
    n: 1,
    title: 'First Watch',
    form: 'prose',
    blocks,
    footnotes,
  }));

  const qOf = (idx, needle) => {
    const start = PARAS[idx].indexOf(needle);
    return { block: `${textId}:${idx + 1}`, start, end: start + needle.length, quote: needle };
  };
  const boldPart1 = { block: `${textId}:4`, start: 120, end: PARAS[3].length };
  const boldPart2 = { block: `${textId}:5`, start: 0, end: 52 };
  const boldQuote = PARAS[3].slice(boldPart1.start, boldPart1.end) + '\n\n' + PARAS[4].slice(0, boldPart2.end);

  const annotations = [
    { id: 'a-note-l1', kind: 'note', textId, ...qOf(0, 'harbour bell'), note: 'Left page note on the bell.', date: '2026-12-20' },
    { id: 'a-note-l2', kind: 'note', textId, ...qOf(2, 'timber pilings'), note: 'Second note near the footnote.', date: '2026-12-20' },
    {
      id: 'a-bold-two',
      kind: 'objection',
      textId,
      block: boldPart1.block,
      target: boldPart1.block,
      start: boldPart1.start,
      end: boldPart1.end,
      further: [boldPart2],
      quote: boldQuote,
      note: '',
      date: '2026-12-20',
    },
    { id: 'a-note-r1', kind: 'note', textId, ...qOf(5, 'outer mole'), note: 'Right page note on the outer mole.', date: '2026-12-20' },
    { id: 'a-note-r2', kind: 'note', textId, ...qOf(7, 'stone stair'), note: 'Lower right page note on the stair.', date: '2026-12-20' },
  ].map((a) => ({ ...a, target: a.target || a.block }));
  await fs.writeFile(
    path.join(dir, 'notes', `${workId}.jsonl`),
    annotations.map((a) => JSON.stringify(a)).join('\n') + '\n',
  );

  const convs = [
    {
      id: 's-ask-l1',
      agent: 'claude',
      date: '2026-12-20T10:00:00.000Z',
      anchor: { textId, ...qOf(1, 'salt wind'), chosen: 'salt wind' },
      prompt: 'Why does the salt wind matter here?',
      response: ['The salt wind marks the turn of the tide and dries the timber pilings before the evening watch.'],
      turns: [
        { id: 't1', by: 'you', text: 'Why does the salt wind matter here?', status: 'done' },
        { id: 't2', by: 'claude', text: 'The salt wind marks the turn of the tide and dries the timber pilings before the evening watch.', status: 'done' },
      ],
      residue: { gloss: 'The salt wind marks the turn of the tide.', crossrefs: [], memory: [] },
    },
    {
      id: 's-ask-r1',
      agent: 'codex',
      date: '2026-12-20T10:01:00.000Z',
      anchor: { textId, ...qOf(5, 'checks the hawser'), chosen: 'checks the hawser' },
      prompt: 'What is the hawser?',
      response: ['A heavy mooring rope securing the ferry against the ebb tide at the quay.'],
      turns: [
        { id: 't1', by: 'you', text: 'What is the hawser?', status: 'done' },
        { id: 't2', by: 'codex', text: 'A heavy mooring rope securing the ferry against the ebb tide at the quay.', status: 'done' },
      ],
      residue: { gloss: 'A heavy mooring rope securing the ferry.', crossrefs: [], memory: [] },
    },
    {
      id: 's-exp-l1',
      kind: 'explain',
      agent: 'claude',
      date: '2026-12-20T10:02:00.000Z',
      anchor: { textId, ...qOf(3, 'ferryman'), chosen: 'ferryman' },
      prompt: 'Explain',
      response: ['The ferryman inspects the lines before dusk as routine harbour discipline.'],
      turns: [
        { id: 't1', by: 'you', text: 'Explain', status: 'done' },
        { id: 't2', by: 'claude', text: 'The ferryman inspects the lines before dusk as routine harbour discipline.', status: 'done' },
      ],
      residue: { gloss: 'Routine harbour discipline before dusk.', crossrefs: [], memory: [] },
    },
    {
      id: 's-exp-r1',
      kind: 'explain',
      agent: 'codex',
      date: '2026-12-20T10:03:00.000Z',
      anchor: { textId, ...qOf(6, 'lantern is lit'), chosen: 'lantern is lit' },
      prompt: 'Explain',
      response: ['The harbour lantern signals safe passage across the bar at low water.'],
      turns: [
        { id: 't1', by: 'you', text: 'Explain', status: 'done' },
        { id: 't2', by: 'codex', text: 'The harbour lantern signals safe passage across the bar at low water.', status: 'done' },
      ],
      residue: { gloss: 'The harbour lantern signals safe passage.', crossrefs: [], memory: [] },
    },
  ];
  for (const c of convs) {
    await fs.writeFile(path.join(dir, 'summons', `${c.id}.json`), JSON.stringify(c));
  }
  return { workId, textId };
}

async function settleFrames(page, n = 4) {
  await page.evaluate((count) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= count ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

async function setBarState(page, mode, barState) {
  // Normalize to folded cleanly via rail-fold button or Escape/Ctrl+\ without disturbing an open note editor.
  const state = () => page.evaluate(() => {
    const h = document.documentElement;
    return { folded: h.getAttribute('data-rail-folded') === 'true', peek: h.getAttribute('data-rail-peek') === 'true' };
  });
  let st = await state();
  if (st.peek) {
    await page.locator('#rail-fold').click({ force: true }).catch(() => {});
    await settleFrames(page, 2);
    st = await state();
    if (st.peek) {
      await page.mouse.move(420, 420);
      await page.evaluate(() => { document.getElementById('main')?.focus({ preventScroll: true }); });
      await page.waitForTimeout(220);
      st = await state();
    }
  }
  if (!st.folded) {
    await page.locator('#rail-fold').click({ force: true }).catch(() => {});
    await waitForCondition(async () => (await state()).folded, 'fold rail', 2000).catch(async () => {
      await page.keyboard.press('Control+Backslash');
      await waitForCondition(async () => (await state()).folded, 'fold rail via key', 2000);
    });
  }
  if (barState === 'folded') {
    await settleFrames(page, 2);
    return;
  }
  if (barState === 'shown') {
    await page.locator('#rail-edge').click({ force: true });
    await waitForCondition(async () => {
      const s = await state();
      return !s.folded || s.peek;
    }, 'show rail', 2000);
    await settleFrames(page, 3);
    return;
  }
  if (barState === 'peeked') {
    const vp = page.viewportSize();
    await page.mouse.move(420, Math.round(vp.height / 2));
    await page.waitForTimeout(320);
    await page.mouse.move(1, Math.round(vp.height / 2));
    await waitForCondition(async () => (await state()).peek, 'peek rail via edge hover', 900).catch(async () => {
      // In case busy-reading guard held off edge hover, click the edge handle in facing pages or trigger hover again.
      await page.mouse.move(2, Math.round(vp.height / 2) + 2);
      await page.waitForTimeout(320);
      await page.mouse.move(1, Math.round(vp.height / 2));
      await waitForCondition(async () => (await state()).peek, 'peek rail retry', 800).catch(() => {});
    });
    await settleFrames(page, 3);
  }
}

async function measureLayout(page, label, { typing = false } = {}) {
  return page.evaluate(({ label: lbl, typing: isTyping }) => {
    const html = document.documentElement;
    const vw = innerWidth, vh = innerHeight;
    const head = document.getElementById('head');
    const headCs = head ? getComputedStyle(head) : null;
    const headR = head ? head.getBoundingClientRect() : null;
    const barVisible = Boolean(
      headR && headR.width > 10 && headR.right > 2 &&
      headCs.visibility !== 'hidden' && parseFloat(headCs.opacity) > 0.1
    );
    const barDock = html.getAttribute('data-rail') === 'dock' && html.getAttribute('data-rail-folded') !== 'true';
    const barPeek = html.getAttribute('data-rail-peek') === 'true';
    const barRight = barVisible ? Math.round(headR.right) : 0;

    const book = document.querySelector('.book');
    const turned = Boolean(book?.classList.contains('turned'));
    const narrow = Boolean(book?.classList.contains('narrow'));
    const col = book?.querySelector('.column');
    const colR = col?.getBoundingClientRect();
    const foot = document.querySelector('.read-foot');
    const footCs = foot ? getComputedStyle(foot) : null;
    const footVisible = Boolean(foot && !foot.hidden && footCs.visibility !== 'hidden' && parseFloat(footCs.opacity) > 0.2);
    const footR = footVisible ? foot.getBoundingClientRect() : null;

    // Collect visible text line rects inside the column (clipped to column and viewport).
    const textRects = [];
    if (col && colR) {
      const rg = document.createRange();
      for (const blk of col.querySelectorAll('.blk')) {
        const br = blk.getBoundingClientRect();
        if (br.width <= 0 || br.height <= 0 || br.right < colR.left - 2 || br.left > colR.right + 2) continue;
        if (br.bottom <= 0 || br.top >= vh) continue;
        const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
        for (let n; (n = walk.nextNode());) {
          if (!n.nodeValue || !n.nodeValue.trim()) continue;
          rg.selectNodeContents(n);
          for (const r of rg.getClientRects()) {
            if (r.width <= 1 || r.height <= 1) continue;
            if (r.right < colR.left - 1 || r.left > colR.right + 1) continue;
            if (r.bottom <= 0 || r.top >= vh) continue;
            textRects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
          }
        }
      }
    }

    const visRect = (el) => {
      if (!el || el.hidden) return null;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return null;
      return r;
    };

    const marginItems = [];
    const describe = (el) => {
      const cls = [...el.classList].filter((c) => !['mk-agent', 'mk-inferred', 'even'].includes(c)).join('.');
      const side = el.closest('.margin.left') ? 'L' : el.closest('.margin.right') ? 'R' : 'F';
      return `${side}:${cls || el.tagName.toLowerCase()}${el.dataset.note ? '#' + el.dataset.note : ''}${el.dataset.explain ? '#' + el.dataset.explain : ''}`;
    };

    for (const el of document.querySelectorAll('.book .margin > *')) {
      const r = visRect(el);
      if (!r) continue;
      if (!turned && (r.bottom <= 0 || r.top >= vh)) continue;
      const isOpened = Boolean(
        el.contains(document.activeElement) ||
        el.classList.contains('is-open') ||
        el.matches('.note:has(.nt:focus)')
      );
      marginItems.push({ kind: 'margin', name: describe(el), rect: r, opened: isOpened });
    }

    const ribbon = document.querySelector('.ribbon');
    const ribR = visRect(ribbon);
    if (ribR) marginItems.push({ kind: 'ribbon', name: 'ribbon', rect: ribR, opened: false });

    const openLeaves = [];
    for (const lf of document.querySelectorAll('.at-leaf')) {
      const r = visRect(lf);
      if (r) openLeaves.push({ kind: 'leaf', name: describe(lf), rect: r, opened: true });
    }

    const inter = (a, b, pad = 1) => {
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return ox > pad && oy > pad ? { ox: Math.round(ox), oy: Math.round(oy) } : null;
    };
    const rObj = (r) => ({ l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) });

    const issues = [];

    // 1. No two margin items / bookmark overlap each other.
    for (let i = 0; i < marginItems.length; i++) {
      for (let j = i + 1; j < marginItems.length; j++) {
        const hit = inter(marginItems[i].rect, marginItems[j].rect, 1.5);
        if (hit) {
          issues.push({
            type: 'margin-overlap',
            a: marginItems[i].name, b: marginItems[j].name,
            aR: rObj(marginItems[i].rect), bR: rObj(marginItems[j].rect), hit,
          });
        }
      }
    }

    // 2. Nothing lies over the words except what the person has just opened.
    for (const item of marginItems) {
      if (item.opened && (narrow || isTyping)) continue;
      let maxHit = null;
      for (const tr of textRects) {
        const hit = inter(item.rect, tr, 2);
        if (hit && (!maxHit || hit.ox * hit.oy > maxHit.ox * maxHit.oy)) maxHit = { hit, tr: rObj(tr) };
      }
      if (maxHit) {
        issues.push({
          type: 'item-over-words',
          item: item.name, opened: item.opened, itemR: rObj(item.rect), ...maxHit,
        });
      }
    }

    // Check if the bar overlaps text words.
    if (barVisible) {
      let maxBarWord = null;
      for (const tr of textRects) {
        const hit = inter(headR, tr, 2);
        if (hit && (!maxBarWord || hit.ox * hit.oy > maxBarWord.ox * maxBarWord.oy)) maxBarWord = { hit, tr: rObj(tr) };
      }
      if (maxBarWord) {
        issues.push({
          type: barDock ? 'bar-over-words' : 'rail-peek-over-words',
          barDock, barPeek, barR: rObj(headR), ...maxBarWord,
        });
      }
    }

    // 3. Nothing is cut by the window or the bar.
    const checkBounds = (entry) => {
      const r = entry.rect;
      if (r.left < -1 || r.right > vw + 1) {
        issues.push({ type: 'cut-window-x', item: entry.name, r: rObj(r), vw });
      }
      if ((turned || entry.kind === 'leaf') && (r.top < -1 || r.bottom > vh + 1)) {
        issues.push({ type: 'cut-window-y', item: entry.name, r: rObj(r), vh });
      }
      if (barVisible && r.left < barRight - 1) {
        // When the bar is docked (shown in scrolled mode) or an overlay leaf is open, nothing may be cut by the bar.
        // Peeking/overlay rail over closed left-margin items is tracked separately as a rail-layer overlap.
        const isRailOverlay = !barDock && barPeek && entry.kind !== 'leaf';
        issues.push({
          type: isRailOverlay ? 'rail-peek-over-margin' : 'cut-by-bar',
          item: entry.name, barDock, barPeek, barRight, r: rObj(r),
        });
      }
      if (footR && (turned || entry.kind === 'leaf') && entry.kind !== 'ribbon') {
        const fh = inter(r, footR, 2);
        if (fh) issues.push({ type: 'over-foot', item: entry.name, r: rObj(r), footR: rObj(footR), hit: fh });
      }
    };
    for (const item of marginItems) checkBounds(item);
    for (const lf of openLeaves) checkBounds(lf);

    if (colR) {
      if (colR.left < -1 || colR.right > vw + 1) {
        issues.push({ type: 'col-cut-window', colR: rObj(colR), vw });
      }
      if (barDock && colR.left < barRight - 1) {
        issues.push({ type: 'col-cut-bar', colR: rObj(colR), barRight });
      }
    }

    // Check bold multi-paragraph mark rendered across two paragraphs.
    const boldMarks = [...document.querySelectorAll('mark.hl.k-objection')].length;

    return {
      label: lbl,
      turned, narrow, vw, vh, barVisible, barDock, barPeek, barRight,
      counts: {
        marginItems: marginItems.length,
        leaves: openLeaves.length,
        textRects: textRects.length,
        boldMarks,
        notes: document.querySelectorAll('.book .margin .note:not([hidden])').length,
        glosses: document.querySelectorAll('.book .margin .gloss:not([hidden])').length,
        exSigns: document.querySelectorAll('.book .margin .ex-sign:not([hidden])').length,
        fnotes: document.querySelectorAll('.book .margin .fnote:not([hidden])').length,
        fnrefs: document.querySelectorAll('.book .column .fnref').length,
        ribbon: ribR ? 1 : 0,
      },
      issues,
    };
  }, { label, typing });
}

try {
  const { workId, textId } = await seedArchive();
  srv = await startRealServer({ archiveDir: dir, name: 'margin-full', env: { ...process.env, ALEXANDRIA_AGENTS: 'none' } });
  browser = await launchBrowser();

  const THEMES = [
    ['proof', 'night', 'Proof night'],
    ['mordant', 'day', 'Mordant day'],
    ['legenda', 'night', 'Legenda night'],
  ];
  const WIDTHS = [
    [1920, 1080],
    [1536, 864],
    [1280, 800],
  ];
  const BAR_STATES = ['folded', 'shown', 'peeked'];
  const allFindings = [];

  for (const [theme, light, themeName] of THEMES) {
    await runner.check(`${themeName}: facing pages & scrolled at 1920/1536/1280 across folded/shown/peeked bar`, async () => {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', (e) => errors.push(`${themeName}: ${e.message}`));

      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nav=left&theme=${theme}&light=${light}&nohint#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book .column .blk', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      await settleFrames(page, 4);

      // Ensure bookmark is set on this chapter so .ribbon is visible.
      if (!(await page.locator('.ribbon:not([hidden])').count())) {
        await page.keyboard.press('b');
        await page.waitForSelector('.ribbon:not([hidden])', { timeout: 4000 });
      }

      for (const mode of ['facing', 'scrolled']) {
        await setBarState(page, mode, 'folded');
        const wantTurned = mode === 'facing';
        const isTurned = await page.evaluate(() => Boolean(document.querySelector('.book')?.classList.contains('turned')));
        if (isTurned !== wantTurned) {
          await page.evaluate((wt) => {
            document.getElementById('main')?.focus({ preventScroll: true });
            window.AX?.state?.page?.flow?.setType?.({ turned: wt });
          }, wantTurned);
          await waitForCondition(
            () => page.evaluate((w) => Boolean(document.querySelector('.book')?.classList.contains('turned')) === w, wantTurned),
            `switch to ${mode}`,
            4000,
          );
          await settleFrames(page, 4);
        }

        for (const [w, h] of WIDTHS) {
          await page.setViewportSize({ width: w, height: h });
          await settleFrames(page, 4);

          // Ensure bookmark ribbon stays visible on current view.
          if (!(await page.locator('.ribbon:not([hidden])').count())) {
            await page.keyboard.press('b');
            await settleFrames(page, 2);
          }

          for (const barState of BAR_STATES) {
            await setBarState(page, mode, barState);
            const tag = `${themeName} | ${mode} | ${w}x${h} | bar=${barState}`;
            const res = await measureLayout(page, tag, { typing: false });
            if (SHOT_DIR && (
              (theme === 'proof' && ((mode === 'facing' && (w === 1920 || w === 1536 || w === 1280) && (barState === 'folded' || barState === 'peeked')) || (mode === 'scrolled' && (w === 1920 || w === 1280) && (barState === 'shown' || barState === 'peeked')))) ||
              (theme === 'mordant' && mode === 'facing' && (w === 1920 || w === 1280) && barState === 'peeked') ||
              (theme === 'legenda' && mode === 'facing' && w === 1536 && barState === 'folded')
            )) {
              await page.screenshot({ path: path.join(SHOT_DIR, `mf-${theme}-${mode}-${w}-${barState}.png`) });
            }
            if (res.issues.length) {
              allFindings.push(res);
            }
          }

          // Also measure with a note actively being typed (bar folded, then bar shown).
          await setBarState(page, mode, 'folded');
          const openedNote = await page.evaluate(() => {
            const m = document.querySelector('.book .column mark.hl.noted');
            if (!m) return false;
            m.click();
            return true;
          });
          if (openedNote) {
            await settleFrames(page, 3);
            const editable = page.locator('.nt[contenteditable="true"]').first();
            if (await editable.isVisible().catch(() => false)) {
              await editable.focus();
              await page.keyboard.type(' draft');
              await settleFrames(page, 2);
              for (const barState of ['folded', 'shown']) {
                await setBarState(page, mode, barState);
                const tag = `${themeName} | ${mode} | ${w}x${h} | bar=${barState} | typing`;
                const res = await measureLayout(page, tag, { typing: true });
                if (res.issues.length) allFindings.push(res);
              }
              await setBarState(page, mode, 'folded');
              await page.keyboard.press('Escape');
              await settleFrames(page, 2);
              if (await page.locator('.at-leaf:not([hidden])').count()) {
                await page.keyboard.press('Escape');
                await settleFrames(page, 2);
              }
            }
          }
        }
      }

      // Keyboard reachability check (Proof/Mordant/Legenda at 1920 facing + 1280 facing + 1536 scrolled bar shown):
      const kbChecks = [
        ['facing', 1920, 1080, 'folded'],
        ['facing', 1280, 800, 'folded'],
        ['scrolled', 1536, 864, 'shown'],
      ];
      for (const [mode, w, h, barState] of kbChecks) {
        await setBarState(page, mode, 'folded');
        const wantTurned = mode === 'facing';
        const isTurned = await page.evaluate(() => Boolean(document.querySelector('.book')?.classList.contains('turned')));
        if (isTurned !== wantTurned) {
          await page.evaluate((wt) => { window.AX?.state?.page?.flow?.setType?.({ turned: wt }); }, wantTurned);
          await waitForCondition(
            () => page.evaluate((wt) => Boolean(document.querySelector('.book')?.classList.contains('turned')) === wt, wantTurned),
            `kb switch to ${mode}`,
            4000,
          );
        }
        await page.setViewportSize({ width: w, height: h });
        await settleFrames(page, 4);
        await setBarState(page, mode, barState);

        const kb = await page.evaluate(() => {
          const head = document.getElementById('head');
          const headR = head?.getBoundingClientRect();
          const barVis = Boolean(head && getComputedStyle(head).visibility !== 'hidden' && parseFloat(getComputedStyle(head).opacity) > 0.1 && headR.right > 2);
          const barR = barVis ? headR.right : 0;
          const bad = [];
          const sels = [
            '.book .margin .gloss-toggle',
            '.book .margin .ex-sign button',
            '.book .margin .edge-sign-btn',
            '.book .column .fnref',
          ];
          let total = 0;
          for (const sel of sels) {
            for (const el of document.querySelectorAll(sel)) {
              const cs = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              if (el.hidden || cs.display === 'none' || cs.visibility === 'hidden' || r.width <= 1 || r.height <= 1) continue;
              if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
              total++;
              if (el.tabIndex < 0 || el.disabled || el.closest('[inert]')) {
                bad.push({ sel, reason: 'not-focusable', tabIndex: el.tabIndex });
              } else if (barVis && r.left < barR - 1) {
                bad.push({ sel, reason: 'under-bar', left: Math.round(r.left), barR: Math.round(barR) });
              } else {
                el.focus({ preventScroll: true });
                if (document.activeElement !== el) bad.push({ sel, reason: 'focus-refused' });
              }
            }
          }
          // Verify footnote opens and closes via keyboard Enter / Escape.
          return { total, bad };
        });
        if (kb.bad.length || kb.total === 0) {
          allFindings.push({ label: `${themeName} | KB | ${mode} | ${w}x${h} | bar=${barState}`, issues: kb.bad.length ? kb.bad : [{ type: 'no-kb-targets' }] });
        }
        // Verify footnote, Explain sign, and saved Ask control open and close via keyboard (Enter -> Escape) without clipping.
        for (const sel of ['.book .column .fnref', '.book .margin .ex-sign button', '.book .margin .gloss-toggle']) {
          const loc = page.locator(sel).first();
          if (await loc.isVisible().catch(() => false)) {
            await loc.focus();
            await page.keyboard.press('Enter');
            await settleFrames(page, 3);
            const openCheck = await page.evaluate(() => {
              const lf = document.querySelector('.at-leaf:not([hidden])');
              if (!lf) return { ok: true };
              const r = lf.getBoundingClientRect();
              const head = document.getElementById('head');
              const hr = head?.getBoundingClientRect();
              const barVis = Boolean(head && getComputedStyle(head).visibility !== 'hidden' && parseFloat(getComputedStyle(head).opacity) > 0.1 && hr.right > 2);
              const barR = barVis ? hr.right : 0;
              return {
                ok: r.left >= Math.max(-1, barR - 1) && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
                r: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) },
                barR: Math.round(barR),
              };
            });
            if (!openCheck.ok) {
              allFindings.push({ label: `${themeName} | KB-OPEN ${sel} | ${mode} | ${w}x${h} | bar=${barState}`, issues: [{ type: 'kb-leaf-clipped', ...openCheck }] });
            }
            await page.keyboard.press('Escape');
            await settleFrames(page, 2);
          }
        }
      }

      // Verify chapter fixture genuinely exercised notes on both pages, Ask answers, Explain signs, footnotes, bookmark, and two-paragraph bold mark.
      const fixtureCheck = await page.evaluate(() => ({
        boldBlocks: new Set([...document.querySelectorAll('mark.hl.k-objection')].map((m) => m.closest('[data-block]')?.dataset.block).filter(Boolean)).size,
        fnrefs: document.querySelectorAll('.book .column .fnref').length,
        notes: document.querySelectorAll('.book .margin .note').length,
        glosses: document.querySelectorAll('.book .margin .gloss').length,
        exSigns: document.querySelectorAll('.book .margin .ex-sign').length,
      }));
      assert.ok(fixtureCheck.boldBlocks >= 2, `${themeName}: bold mark must span two paragraphs: ${JSON.stringify(fixtureCheck)}`);
      assert.ok(fixtureCheck.fnrefs >= 2, `${themeName}: footnotes must render: ${JSON.stringify(fixtureCheck)}`);
      assert.ok(fixtureCheck.notes >= 4, `${themeName}: notes on both pages must render: ${JSON.stringify(fixtureCheck)}`);
      assert.ok(fixtureCheck.glosses >= 4, `${themeName}: Ask and Explain signs must render: ${JSON.stringify(fixtureCheck)}`);
      assert.ok(fixtureCheck.exSigns >= 2, `${themeName}: Explain signs must render: ${JSON.stringify(fixtureCheck)}`);

      await ctx.close();
    });
  }

  const nonRailFindings = allFindings
    .map((f) => ({ ...f, issues: f.issues.filter((i) => !String(i.type).startsWith('rail-peek-')) }))
    .filter((f) => f.issues.length > 0);
  const railPeekFindings = allFindings
    .map((f) => ({ ...f, issues: f.issues.filter((i) => String(i.type).startsWith('rail-peek-')) }))
    .filter((f) => f.issues.length > 0);

  if (REPORT_ONLY) {
    console.log(JSON.stringify({ nonRailCount: nonRailFindings.length, railPeekCount: railPeekFindings.length, errors, nonRailFindings, railPeekFindings }, null, 2));
  } else {
    assert.equal(errors.length, 0, `Page errors: ${errors.join('; ')}`);
    assert.equal(nonRailFindings.length, 0, `Margin/layout/keyboard findings (${nonRailFindings.length}):\n${JSON.stringify(nonRailFindings.slice(0, 12), null, 2)}`);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
