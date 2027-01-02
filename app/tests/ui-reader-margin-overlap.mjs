#!/usr/bin/env node
// Reader margins: printed page numbers, notes (while typing and saved), footnotes, agent answers,
// marks, paragraph numbers, and tethers never overlap in scrolled or facing pages across all themes and widths.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_THEMES, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (a, b, msg) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg ? msg + ': ' : ''}${sa} !== ${sb}`);
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-margin-overlap-'));

function writeJson(rel, obj) {
  const full = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

// 1. English PDF-sourced book with printed page numbers, marks, notes, footnotes, and agent answers on the same line
writeJson('books/w-coastal-survey/meta.json', {
  id: 'w-coastal-survey',
  title: 'Coastal Survey Notes',
  author: 'Elena Vance',
  year: 1894,
  language: 'en',
  spineColor: '#5c4b3c',
  heightMm: 210,
  spineMm: 18,
  state: 'reading',
  sourceFormat: 'pdf',
  pageCount: 1240,
});

const filler = 'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line across the winter shelf and the soundings hold steady in grey water. ';
const blocks = [];
for (let i = 0; i < 16; i++) {
  const pageNum = i === 1 ? 151 : i === 2 ? 1234 : 150 + i;
  const b = {
    id: `t-coastal-survey-1:${i}`,
    kind: 'p',
    text: filler.repeat(3).trim(),
    page: pageNum,
    pageLabel: String(pageNum),
  };
  if (i === 1) b.refs = [{ id: 'fn1', mark: '1', at: 42 }];
  if (i === 7) b.refs = [{ id: 'fn2', mark: '2', at: 42 }];
  blocks.push(b);
}
writeJson('books/w-coastal-survey/text/001.json', {
  id: 't-coastal-survey-1',
  workId: 'w-coastal-survey',
  n: 1,
  title: 'On Benchmarks',
  blocks,
  footnotes: [
    { id: 'fn1', mark: '1', block: 't-coastal-survey-1:1', text: 'Recorded at spring tide in the winter register of 1893.' },
    { id: 'fn2', mark: '2', block: 't-coastal-survey-1:7', text: 'Verified by the second sounding barge off the northern point.' },
  ],
});

fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
fs.writeFileSync(
  path.join(dir, 'notes', 'w-coastal-survey.jsonl'),
  [
    JSON.stringify({
      id: 'a-mark-1', workId: 'w-coastal-survey', textId: 't-coastal-survey-1', block: 't-coastal-survey-1:1',
      start: 45, end: 72, quote: 'above the highest tide, whe', kind: 'highlight', note: '', date: '2026-12-28T00:00:00Z',
    }),
    JSON.stringify({
      id: 'a-note-1', workId: 'w-coastal-survey', textId: 't-coastal-survey-1', block: 't-coastal-survey-1:1',
      start: 0, end: 36, quote: 'Every coast begins with a mark cut i', kind: 'note', note: 'Interesting Structure', date: '2026-12-28T00:00:00Z',
    }),
    JSON.stringify({
      id: 'a-note-2', workId: 'w-coastal-survey', textId: 't-coastal-survey-1', block: 't-coastal-survey-1:7',
      start: 0, end: 36, quote: 'Every coast begins with a mark cut i', kind: 'note', note: 'Right page structure note', date: '2026-12-28T00:00:00Z',
    }),
  ].join('\n') + '\n',
  'utf8'
);

writeJson('summons/s-1.json', {
  id: 's-1', agent: 'claude', date: '2026-12-28T00:00:00Z', prompt: 'Why measure twice?',
  anchor: { textId: 't-coastal-survey-1', block: 't-coastal-survey-1:1', quote: 'mark cut into stone' },
  response: ['Because tidal drift shifts the lead line between soundings.'],
  turns: [
    { id: 't1', by: 'you', text: 'Why measure twice?', date: '2026-12-28T00:00:00Z', status: 'done' },
    { id: 't2', by: 'claude', text: 'Because tidal drift shifts the lead line between soundings.', date: '2026-12-28T00:00:00Z', status: 'done' },
  ],
});
writeJson('summons/s-2.json', {
  id: 's-2', agent: 'codex', date: '2026-12-28T00:00:00Z', prompt: 'Check the outer datum.',
  anchor: { textId: 't-coastal-survey-1', block: 't-coastal-survey-1:7', quote: 'mark cut into stone' },
  response: ['The outer datum stands clear on the right page.'],
  turns: [
    { id: 't1', by: 'you', text: 'Check the outer datum.', date: '2026-12-28T00:00:00Z', status: 'done' },
    { id: 't2', by: 'codex', text: 'The outer datum stands clear on the right page.', date: '2026-12-28T00:00:00Z', status: 'done' },
  ],
});

// 2. Arabic (RTL) PDF-sourced book with printed page number, note, footnote, and agent answer on the same line
writeJson('books/w-arabic-survey/meta.json', {
  id: 'w-arabic-survey',
  title: 'ملاحظات المسح الساحلي',
  author: 'مؤلف المسح',
  year: 1920,
  language: 'ar',
  spineColor: '#3f525c',
  heightMm: 210,
  spineMm: 18,
  state: 'reading',
  sourceFormat: 'pdf',
  pageCount: 200,
});
const arText = 'يبدأ كل ساحل بعلامة محفورة في الصخر فوق أعلى مد حيث لا يستطيع الملح طمس الخط عبر الرف الشتوي وتظل القياسات ثابتة في المياه الرمادية.';
writeJson('books/w-arabic-survey/text/001.json', {
  id: 't-arabic-survey-1',
  workId: 'w-arabic-survey',
  n: 1,
  title: 'العلامات المرجعية',
  lang: 'ar',
  blocks: [
    { id: 't-arabic-survey-1:0', kind: 'p', text: arText, page: 150, pageLabel: '150' },
    { id: 't-arabic-survey-1:1', kind: 'p', text: arText, page: 151, pageLabel: '151', refs: [{ id: 'afn1', mark: '1', at: 28 }] },
  ],
  footnotes: [
    { id: 'afn1', mark: '1', block: 't-arabic-survey-1:1', text: 'سُجلت عند المد الربيعي في سجل الشتاء.' },
  ],
});
fs.writeFileSync(
  path.join(dir, 'notes', 'w-arabic-survey.jsonl'),
  JSON.stringify({
    id: 'a-ar-1', workId: 'w-arabic-survey', textId: 't-arabic-survey-1', block: 't-arabic-survey-1:1',
    start: 0, end: 25, quote: arText.slice(0, 25), kind: 'note', note: 'ملاحظة على البنية', date: '2026-12-28T00:00:00Z',
  }) + '\n',
  'utf8'
);
writeJson('summons/s-3.json', {
  id: 's-3', agent: 'claude', date: '2026-12-28T00:00:00Z', prompt: 'كيف وُضعت العلامة؟',
  anchor: { textId: 't-arabic-survey-1', block: 't-arabic-survey-1:1', quote: 'علامة محفورة في الصخر' },
  response: ['نُقشت العلامة فوق أعلى مستوى للمد الشتوي.'],
  turns: [
    { id: 't1', by: 'you', text: 'كيف وُضعت العلامة؟', date: '2026-12-28T00:00:00Z', status: 'done' },
    { id: 't2', by: 'claude', text: 'نُقشت العلامة فوق أعلى مستوى للمد الشتوي.', date: '2026-12-28T00:00:00Z', status: 'done' },
  ],
});

/** Check all visible margin elements, printed page numbers, paragraph numbers, and tethers for overlaps. */
async function checkMarginOverlaps(page, label) {
  return page.evaluate((lbl) => {
    const errs = [];
    const book = document.querySelector('.book');
    if (!book) return [`${lbl}: no .book`];
    const body = book.querySelector('.reading-body');
    const br = body.getBoundingClientRect();
    const col = book.querySelector('.column');
    const cr = col.getBoundingClientRect();
    const turned = book.classList.contains('turned');
    const numbered = book.classList.contains('numbered');

    const boxes = [];
    const addBox = (kind, el) => {
      if (!el || !el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      if (turned && (r.bottom < cr.top - 40 || r.top > cr.bottom + 40)) return;
      boxes.push({
        kind,
        text: (el.textContent || '').trim().slice(0, 28),
        l: r.left, r: r.right, t: r.top, b: r.bottom,
      });
    };

    for (const el of book.querySelectorAll('.margin.left > *:not([hidden]), .margin.right > *:not([hidden])')) {
      addBox(el.closest('.margin.left') ? 'left-item' : 'right-item', el);
    }
    const leafBoxes = [];
    if (!turned) {
      for (const el of book.querySelectorAll('.leaf-no')) {
        if (getComputedStyle(el).position !== 'absolute') continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        leafBoxes.push({ text: el.textContent.trim(), l: r.left, r: r.right, t: r.top, b: r.bottom });
        addBox('leaf-no', el);
      }
    }
    if (numbered) {
      const pns = turned && book.querySelector('.beyond') ? book.querySelectorAll('.beyond .pn') : book.querySelectorAll('.pn');
      for (const el of pns) addBox('pn', el);
    }
    for (const el of book.querySelectorAll('.tethers text')) addBox('tether-no', el);

    // 1. Pairwise overlap between all margin items, printed page numbers, paragraph numbers, and tether numbers
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const iw = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const ih = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (iw > 1 && ih > 1) {
          errs.push(`${lbl}: ${a.kind} "${a.text}" overlaps ${b.kind} "${b.text}" (${Math.round(iw)}x${Math.round(ih)}px)`);
        }
      }
    }

    // 2. Margin items never overlap the text column in wide viewports
    if (!book.classList.contains('narrow')) {
      for (const b of boxes) {
        if (b.kind !== 'left-item' && b.kind !== 'right-item') continue;
        if (b.kind === 'right-item' && b.l < cr.right - 1) {
          errs.push(`${lbl}: right margin item "${b.text}" overlaps text column (${Math.round(b.l)} < ${Math.round(cr.right)})`);
        }
        if (b.kind === 'left-item' && b.r > cr.left + 1) {
          errs.push(`${lbl}: left margin item "${b.text}" overlaps text column (${Math.round(b.r)} > ${Math.round(cr.left)})`);
        }
      }
    }

    // 3. No tether stroke crosses through any printed page number (.leaf-no)
    if (leafBoxes.length) {
      for (const pathEl of book.querySelectorAll('.tethers path.tether')) {
        const len = pathEl.getTotalLength();
        const steps = 16;
        for (let s = 0; s <= steps; s++) {
          const pt = pathEl.getPointAtLength((len * s) / steps);
          const x = br.left + pt.x, y = br.top + pt.y;
          for (const lb of leafBoxes) {
            if (x > lb.l + 1 && x < lb.r - 1 && y > lb.t + 1 && y < lb.b - 1) {
              errs.push(`${lbl}: tether "${pathEl.getAttribute('class')}" crosses ${lb.text} at (${Math.round(x)},${Math.round(y)})`);
              s = steps + 1;
              break;
            }
          }
        }
      }
    }
    return errs;
  }, label);
}

const srv = await startRealServer({ archiveDir: dir, keepArchive: true });
const browser = await launchBrowser();
const pageErrors = [];

const setReaderType = (type) => fetch(`${srv.baseUrl}/api/state`, {
  method: 'PUT',
  headers: { ...srv.headers, 'content-type': 'application/json' },
  body: JSON.stringify({ key: 'type', value: type }),
});
const setPrintPages = async (page, want) => {
  await page.keyboard.press('y');
  const btn = page.locator('.type-line [data-k="printPages"]');
  await btn.waitFor();
  if ((await btn.getAttribute('aria-pressed')) !== String(want)) await btn.click();
  await page.keyboard.press('Escape');
  await page.waitForSelector('.type-line', { state: 'hidden' });
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await runner.check('typing in a note beside p. 151 does not overlap it or jump, in Proof dark at 1920 and 2560', async () => {
    await setReaderType({ size: 20, leading: 1.56, chars: 66, turned: false, numbers: false });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-coastal-survey-1`);
    await page.waitForSelector('.book .note .nt');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(100);
    const hiddenCheck = await page.evaluate(() => {
      const leaves = [...document.querySelectorAll('.book .leaf-no')];
      const right = document.querySelector('.book .margin.right');
      return {
        anyVisible: leaves.some((el) => { const r = el.getBoundingClientRect(); return r.width > 0 || r.height > 0 || getComputedStyle(el).display !== 'none'; }),
        insetR: right?.style.getPropertyValue('--leaf-inset-r') || '',
      };
    });
    equal(hiddenCheck, { anyVisible: false, insetR: '' }, 'with Print pages off, .leaf-no takes no room and reserves no margin inset');

    await setPrintPages(page, true);
    for (const [w, h] of [[1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-coastal-survey-1`);
      await page.waitForSelector('.book .leaf-no');
      await page.waitForSelector('.book .note .nt');
      await page.waitForSelector('.book .fnote');
      await page.waitForSelector('.book .gloss');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);

      equal(await checkMarginOverlaps(page, `proof/night/${w}/saved`), [], `no overlaps before typing at ${w}`);
      const notePos = () => page.evaluate(() => {
        const body = document.querySelector('.book .reading-body').getBoundingClientRect();
        const r = document.querySelector('.book .note').getBoundingClientRect();
        return { x: r.left - body.left, y: r.top - body.top };
      });
      const before = await notePos();

      const nt = page.locator('.book .note .nt').first();
      await nt.focus();
      await page.waitForTimeout(80);
      const onFocus = await notePos();
      ok(Math.abs(onFocus.x - before.x) <= 1 && Math.abs(onFocus.y - before.y) <= 1, `note did not jump on focus at ${w} (${JSON.stringify(before)} -> ${JSON.stringify(onFocus)})`);
      equal(await checkMarginOverlaps(page, `proof/night/${w}/focused`), [], `no overlaps when focused at ${w}`);

      await page.keyboard.press('End');
      await page.keyboard.type('\nSecond line of marginalia\nThird line while typing');
      await page.waitForTimeout(120);
      const whileTyping = await notePos();
      ok(Math.abs(whileTyping.x - before.x) <= 1 && Math.abs(whileTyping.y - before.y) <= 1, `note did not jump while typing at ${w} (${JSON.stringify(before)} -> ${JSON.stringify(whileTyping)})`);
      equal(await checkMarginOverlaps(page, `proof/night/${w}/typing`), [], `no overlaps while typing at ${w}`);

      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      const afterSave = await notePos();
      ok(Math.abs(afterSave.x - before.x) <= 1 && Math.abs(afterSave.y - before.y) <= 1, `note did not jump after save at ${w} (${JSON.stringify(before)} -> ${JSON.stringify(afterSave)})`);
      equal(await checkMarginOverlaps(page, `proof/night/${w}/after-save`), [], `no overlaps after saving at ${w}`);
    }
  });

  await runner.check('mark, note, agent answer, footnote and page number never overlap across all 11 themes, 1280 to 2560, scrolled and facing pages', async () => {
    const failures = [];
    for (const [mode, typeCfg] of [
      ['scrolled', { size: 20, leading: 1.56, chars: 66, turned: false, numbers: false }],
      ['scrolled-numbered', { size: 20, leading: 1.56, chars: 66, turned: false, numbers: true }],
      ['facing', { size: 20, leading: 1.56, chars: 66, turned: true, numbers: true }],
    ]) {
      await setReaderType(typeCfg);
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/t-coastal-survey-1`);
      await page.waitForSelector('.book .blk');
      await page.evaluate(() => document.fonts.ready);
      if (mode === 'facing') {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(200);
      }
      for (const theme of ALL_THEMES) {
        const lights = ['proof', 'mordant', 'legenda'].includes(theme) ? ['night', 'day'] : ['day'];
        for (const light of lights) {
          await page.evaluate(async ([th, li]) => {
            const { setTheme, setLight } = await import('/ui/js/themes.js');
            setTheme(th, { transient: true });
            setLight(li, { transient: true });
          }, [theme, light]);
          await page.waitForFunction(([th, li]) => document.documentElement.dataset.theme === th && document.documentElement.dataset.light === li, [theme, light]);
          await page.evaluate(() => document.fonts.ready);
          const sizes = ['proof', 'mordant', 'legenda'].includes(theme) ? [[1280, 800], [1920, 1080], [2560, 1440]] : [[1280, 800], [1920, 1080]];
          for (const [w, h] of sizes) {
            await page.setViewportSize({ width: w, height: h });
            await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
            await page.waitForTimeout(70);
            failures.push(...await checkMarginOverlaps(page, `${mode}/${theme}/${light}/${w}`));
          }
        }
      }
    }
    equal(failures, [], 'zero margin overlaps across all themes, widths, scrolled and facing pages');
  });

  await runner.check('RTL book with printed page number in left margin never overlaps agent answer, footnote or note', async () => {
    await setReaderType({ size: 20, leading: 1.56, chars: 66, turned: false, numbers: false });
    const failures = [];
    for (const [w, h] of [[1280, 800], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint&window=${w}#reader/t-arabic-survey-1`);   // another address, so that the page is loaded anew, in this theme and scrolled
      await page.waitForSelector('.book .gloss');
      await setPrintPages(page, true);
      await page.waitForSelector('.book .leaf-no');
      await page.waitForSelector('.book .note');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(120);
      failures.push(...await checkMarginOverlaps(page, `rtl/proof/night/${w}`));
    }
    equal(failures, [], 'zero margin overlaps in RTL book');
  });

  await runner.check('no uncaught page errors', () => equal(pageErrors, [], 'page errors'));
  await ctx.close();
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() || pageErrors.length ? 1 : 0);
