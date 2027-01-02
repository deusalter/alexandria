// Opening Ask in the Studio left margin does not push open suggestions apart,
// and the Contents drawer foot lays out populated tools in two balanced rows instead of an orphan second line.
import fs from 'node:fs';
import path from 'node:path';
import { anchor } from '../ui/desk/passage.js';
import { equal, ok } from './helpers/bare.mjs';
import { openStudio } from './helpers/studio.mjs';

const t = await openStudio();
try {
  await t.runner.check('opening Ask does not push open suggestion cards apart or stretch their leader lines', async () => {
    const paras = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}: Ines walked past the salt weighbridge and noted the lantern mark along the outer harbour wall.`);
    paras[0] = 'Paragraph 1: The lorries came down very slowly toward the weighbridge before light.';
    paras[6] = 'Paragraph 7: Hale checked the tallies very carefully beside the northern sluice gate.';
    const text = paras.join('\n\n');
    const a = await t.archive({ title: 'The Salt Road', kind: 'novel', chapters: [{ n: 1, title: 'Low Water', text }] });
    const mk = (id, words, instead, why) => ({
      id, agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'tighten', chapter: 1, kind: 'wordy', why, state: 'open',
      ...anchor(text, text.indexOf(words), text.indexOf(words) + words.length), instead,
    });
    fs.writeFileSync(path.join(a.at, 'suggestions.json'), JSON.stringify([
      mk('s-top', 'came down very slowly', 'crept down', 'One strong verb tightens the opening.'),
      mk('s-bot', 'very carefully', 'closely', 'Shorter phrasing fits the pace.'),
    ], null, 2));

    const p = t.watch(await (await t.context({ viewport: { width: 1920, height: 1080 } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForFunction(() => document.querySelectorAll('.margin.left .sug').length === 2);
    await p.waitForTimeout(150);

    const pos = () => p.evaluate(() => [...document.querySelectorAll('.margin.left .sug')].map((el) => ({
      id: el.dataset.id,
      top: Math.round(el.getBoundingClientRect().top),
      covered: el.classList.contains('under-ask'),
      vis: getComputedStyle(el).visibility,
    })));
    const before = await pos();
    equal(before.map((x) => x.id), ['s-top', 's-bot']);

    // Place caret between the two suggestions (paragraph 4) and open Ask.
    await p.evaluate(() => {
      const v = AX.state.page.view, idx = v.state.doc.toString().indexOf('Paragraph 4:');
      v.dispatch({ selection: { anchor: idx + 15 } });
      v.focus();
    });
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.margin.left .thr-asking .thr-ask');
    await p.waitForTimeout(150);

    const during = await pos();
    // Neither suggestion was pushed away from its line by Ask.
    equal(during[0].top, before[0].top, `top suggestion stayed in place (${before[0].top} -> ${during[0].top})`);
    equal(during[1].top, before[1].top, `bottom suggestion stayed in place (${before[1].top} -> ${during[1].top})`);
    // Ask itself is visible and not overlapping any visible suggestion.
    const askOverlap = await p.evaluate(() => {
      const aRect = document.querySelector('.margin.left .thr-asking').getBoundingClientRect();
      return [...document.querySelectorAll('.margin.left .sug')].filter((el) => getComputedStyle(el).visibility !== 'hidden').some((el) => {
        const r = el.getBoundingClientRect();
        return r.top < aRect.bottom && r.bottom > aRect.top;
      });
    });
    equal(askOverlap, false, 'no visible suggestion overlaps Ask');

    // Close Ask: both suggestions are visible at their original positions again.
    await p.locator('.thr-asking .thr-close').click();
    await p.waitForFunction(() => !document.querySelector('.thr-asking'));
    await p.waitForTimeout(100);
    const after = await pos();
    equal(after.map((x) => [x.top, x.covered]), before.map((x) => [x.top, false]), 'both suggestions visible and untouched after Ask closes');
    await p.close();
  });

  await t.runner.check('Contents drawer foot arranges 5 populated tools in two balanced rows', async () => {
    const a = await t.archive({
      title: 'Balanced Foot',
      kind: 'novel',
      chapters: [{
        n: 1,
        title: 'Low Water',
        text: 'Ines Quarrie stood beside the harbour mole with Thomas Hale.\n\nInes Quarrie checked the ledger while Thomas Hale held the lantern.\n\nInes Quarrie spoke first and Thomas Hale nodded.',
      }],
    });
    await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Initial' });
    fs.mkdirSync(path.join(a.at, 'days'), { recursive: true });
    fs.writeFileSync(path.join(a.at, 'days', '2026.jsonl'), JSON.stringify({ id: '2026-12-22-a', day: '2026-12-22', written: 120, out: 0, from: '2026-12-22T09:00:00.000Z', at: '2026-12-22T09:30:00.000Z' }) + '\n');

    const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=legenda&light=night&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view);
    await p.evaluate(() => document.fonts.ready);

    await p.keyboard.press('Alt+c');
    await p.waitForFunction(() => document.querySelectorAll('.pp-drawer-foot > :not([hidden])').length === 5);
    const layout = await p.evaluate(() => {
      const foot = document.querySelector('.pp-drawer-foot');
      const items = [...foot.children].filter((el) => !el.hidden);
      const rows = new Map();
      for (const el of items) {
        const y = Math.round(el.getBoundingClientRect().top / 6) * 6;
        rows.set(y, (rows.get(y) || 0) + 1);
      }
      return {
        twoRows: foot.classList.contains('two-rows'),
        rowCounts: [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c),
        overflow: foot.scrollWidth > foot.clientWidth + 1,
      };
    });
    equal(layout.twoRows, true, 'drawer foot enables balanced two-row grid when 5+ tools are shown');
    equal(layout.rowCounts, [3, 2], 'five tools sit in two balanced rows of 3 and 2: ' + JSON.stringify(layout));
    equal(layout.overflow, false, 'drawer foot does not overflow horizontally');
    await p.close();
  });
} finally {
  await t.finish();
}
