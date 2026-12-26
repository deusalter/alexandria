#!/usr/bin/env node
// The notes of a printed book as a reader meets them: the text goes down to them, each begins on the page of its mark,
// and every word is there once.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { launchBrowser } from './ui-harness.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

// Sentences of uneven length, the same every time.
const WORDS = 'tide harbour ledger granite lantern keeper of the and winter soundings a channel in which northern charts were revised by every pilot who had seen it'.split(' ');
let seed = 11;
const pick = (n) => (seed = (seed * 16807) % 2147483647) % n;
const sentence = (n) => { const s = Array.from({ length: n }, () => WORDS[pick(WORDS.length)]).join(' '); return s[0].toUpperCase() + s.slice(1) + '.'; };

// Paragraphs of some 220 words with a note about every 70, as in a thesis; `long` says how long the notes are.
function thesis(paragraphs, long) {
  const notes = [], out = [];
  for (let p = 0; p < paragraphs; p++) {
    out.push(Array.from({ length: 9 }, (_, i) => {
      if (i % 3 !== 1) return sentence(14 + pick(22));
      notes.push(sentence(6 + pick(long)));
      return `${sentence(14 + pick(22))}[^${notes.length}]`;
    }).join(' '));
    if (p % 7 === 3) out.push(`## ${sentence(4).slice(0, -1)}`);
    if (p % 6 === 4) out.push(`> ${sentence(40)}`);
  }
  return [...out, ...notes.map((n, i) => `[^${i + 1}]: ${n}`)].join('\n\n');
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-pdf-notes-'));
let browser = null;

async function laidOut(id, text, trimSize) {
  const dir = safeResolve(root, 'manuscripts', id);
  await fs.mkdir(dir, { recursive: true });
  await atomicWriteJson(safeResolve(dir, 'manuscript.json'), { id, title: 'Notes', kind: 'novel', chapters: [{ n: 1, title: 'Opening', file: '01-opening.md' }] });
  await fs.writeFile(safeResolve(dir, '01-opening.md'), text, 'utf8');
  const { html } = await buildBook(root, id, { trimSize, includeHalfTitle: false, rectoChapters: false });
  const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
  try {
    await page.emulateMedia({ media: 'print' });
    await page.setContent(html, { waitUntil: 'load' });
    return await page.evaluate(async () => {
      await document.fonts.ready;
      const letters = (el) => el.textContent.replace(/[\s\u00AD\u2060-]/g, '');
      const source = letters(document.querySelector('.flow-content')), wanted = {}, printed = {}, begins = {};
      for (const t of document.querySelectorAll('.fn-def-template')) { const d = document.createElement('div'); d.innerHTML = t.innerHTML; wanted[t.dataset.fnId] = letters(d); }
      const stats = window.__ALEX_PAGINATE__();
      const sheets = [...document.querySelectorAll('.book-sheet.kind-chapter')], empty = [], late = [];
      let text = '';
      sheets.forEach((sheet, i) => {
        for (const el of sheet.querySelectorAll('.page-body > :not(.chapter-opener)')) text += letters(el);
        for (const el of sheet.querySelectorAll('.fn-item')) { const id = el.dataset.fnId; begins[id] ??= i; printed[id] = (printed[id] || '') + letters(el); }
        const notes = sheet.querySelector('.page-footnotes'), last = sheet.querySelector('.page-body').lastElementChild;
        if (i < sheets.length - 1 && last && notes.style.display !== 'none') {
          const line = parseFloat(getComputedStyle(document.querySelector('p.body-para')).lineHeight);
          empty.push((notes.getBoundingClientRect().top - 12 - last.getBoundingClientRect().bottom) / line);
        }
      });
      sheets.forEach((sheet, i) => { for (const m of sheet.querySelectorAll('.page-body [data-fn-id]')) if (!(begins[m.dataset.fnId] <= i)) late.push(m.textContent); });
      return { stats, empty, late, marks: Object.keys(wanted).length, sameText: text === source, changed: Object.keys(wanted).filter((id) => printed[id] !== wanted[id]) };
    });
  } finally {
    await page.close();
  }
}

function whole(r) {
  assert.ok(r.sameText, 'The text of the pages is not the text of the chapter');
  assert.deepEqual(r.changed, [], 'Notes lost, doubled or cut short');
  assert.equal(r.stats.overflowSheets, 0, 'Something stands outside its page');
  assert.equal(r.stats.footnoteOverlaps, 0, 'Text and notes overlap');
}

try {
  await ensureArchiveLayout(root);
  browser = await launchBrowser();

  for (const trim of ['6x9', 'a4']) await check(`The text goes down to its notes, ${trim}`, async () => {
    const r = await laidOut(`ms-band-${trim}`, thesis(60, 24), trim);
    whole(r);
    assert.ok(r.marks === 180 && r.empty.length > 20, `Too little to tell: ${r.marks} notes, ${r.empty.length} pages`);
    const wide = r.empty.filter((lines) => lines > 3).length;
    assert.ok(wide <= r.empty.length * 0.08, `${wide} of ${r.empty.length} pages leave more than three lines empty above the notes`);
    assert.deepEqual(r.late, [], 'Notes that begin after the page of their mark');
  });

  await check('Many notes together, tall as half a page, stay on the page of their marks', async () => {
    const list = Array.from({ length: 9 }, (_, i) => `- ${sentence(9)}[^${i + 1}]`).join('\n');
    const notes = Array.from({ length: 9 }, (_, i) => `[^${i + 1}]: ${sentence(24)}`);
    const r = await laidOut('ms-together', [list, sentence(200), sentence(200), ...notes].join('\n\n'), '6x9');
    whole(r);
    assert.deepEqual(r.late, [], 'Notes that begin after the page of their mark');
    const dense = await laidOut('ms-dense', thesis(40, 70), '5x8');
    whole(dense);
    assert.deepEqual(dense.late, [], 'Notes that begin after the page of their mark');
  });

  await check('A note longer than a page begins with its mark and loses nothing', async () => {
    const r = await laidOut('ms-long-note', [sentence(120), `${sentence(60)}[^1] ${sentence(90)}[^2] ${sentence(60)}`, sentence(150), `[^1]: ${sentence(700)}`, `[^2]: ${sentence(12)}`].join('\n\n'), '5x8');
    whole(r);
    assert.ok(!r.late.includes('1'), 'The long note begins after the page of its mark');
  });
} finally {
  await browser?.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
process.exitCode = failed ? 1 : 0;
