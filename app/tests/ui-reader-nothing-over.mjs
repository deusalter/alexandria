#!/usr/bin/env node
// Nothing in the Reader lies over anything else: the folded bar's handle over open Contents, a sheet beside a scanned
// page under the arrows. And a book's name at the foot is read or is not there: never a letter before the dots.
import fs from 'node:fs';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';
import { openReader, ensurePages, equal, ok } from './helpers/reader.mjs';

// One page that holds a picture and no text, which is what a scan is to us.
function scanned() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
    `<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 64 >>\nstream\n${'@'.repeat(64)}\nendstream`,
    '<< /Length 31 >>\nstream\nq 520 0 0 260 46 460 cm /Im0 Do Q\nendstream'];
  let pdf = '%PDF-1.4\n'; const at = [];
  objects.forEach((o, i) => { at.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  return Buffer.from(`${pdf}xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`, 'latin1');
}

const t = await openReader(['w-moby-dick', 'w-divine-comedy-longfellow-s-translation-complete']), check = t.runner.check;
const scan = await importPdfBuffer(t.dir, scanned(), 'harbour-scan.pdf');
notifyArchiveChanged(t.dir);

await check('with Contents open the handle of the folded bar is not on its lines', async () => {
  const p = await t.page('#reader/t-moby-dick-42');
  const handle = () => p.evaluate(() => { const e = document.getElementById('rail-edge'); return e && !e.hidden && getComputedStyle(e).visibility !== 'hidden'; });
  equal([await p.evaluate(() => document.documentElement.dataset.railFolded), await handle()], ['true', true], 'folded, with its handle');
  await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])');
  equal(await handle(), false, 'gone while Contents is open');
  await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel[hidden]', { state: 'attached' });
  equal(await handle(), true, 'back afterwards');
});

await check('beside a scanned page no sheet is laid under the text, where it would lie under the arrows', async () => {
  const p = await t.page('#reader/' + (scan.workId || scan.work?.id || scan.id), { query: '?theme=mordant', ready: '.reading-host.scan .book .reading-body' });
  equal(await p.evaluate(() => getComputedStyle(document.querySelector('.scan .book .reading-body'), '::after').display), 'none', 'the sheet');
});

await check("in a narrow window a book's name at the foot is read or is not there", async () => {
  for (const [book, theme] of [['w-divine-comedy-longfellow-s-translation-complete', 'proof'], ['w-moby-dick', 'legenda']]) {
    const p = await t.page('#reader/' + book, { w: 760, h: 700, query: `?theme=${theme}` });
    await ensurePages(p, true);
    for (const k of [1, 2]) await p.keyboard.press('ArrowRight');
    const strays = [];
    for (let w = 820; w >= 480; w -= 10) {
      await p.setViewportSize({ width: w, height: 700 });
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));
      strays.push(...(await p.evaluate(() => [...document.querySelectorAll('.read-place > :is(.read-book, .read-name)')].filter((n) => n.offsetWidth > 0 && n.scrollWidth > n.clientWidth + 1 && n.clientWidth < 4 * parseFloat(getComputedStyle(n).fontSize)).map((n) => `${n.textContent} in ${n.clientWidth}px`))).map((s) => `${w}: ${s}`));
    }
    ok(!strays.length, `${theme}: ${strays.slice(0, 5).join('; ')}`);
    await p.close();
  }
});

await t.finish();
