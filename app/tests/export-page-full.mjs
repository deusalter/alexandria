#!/usr/bin/env node
// A page in print ends where the paper does: a paragraph that does not fit is parted, not taken whole to the next page.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptPdf } from '../server/export/pdf.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ')}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-page-full-')), dir = path.join(root, 'archive');
/** Each page as [its words, how far above the paper's edge its last line of words stands]. */
async function pagesOf(buffer) {
  const pdf = await getDocument({ data: new Uint8Array(buffer), verbosity: 0 }).promise, pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const items = (await (await pdf.getPage(n)).getTextContent()).items.filter((i) => /[a-z]{2}/.test(i.str));
    pages.push([items.map((i) => i.str).join(' '), Math.min(...items.map((i) => i.transform[5]))]);
  }
  return pages;
}

try {
  await ensureArchiveLayout(dir);
  const { manuscript: ms } = await createManuscript(dir, { title: 'Full Pages', kind: 'novel' });
  // Every chapter begins with one more short paragraph in its quotation, so the page's end falls at another height within a line.
  for (let i = 1; i <= 16; i++) await saveManuscriptChapter(dir, ms.id, i, { title: `Part ${i}`, text: [Array(i).fill('> Short.').join('\n>\n'), '', `begins${i}x ` + 'and some more words '.repeat(230) + `ends${i}x.`, ''].join('\n') });
  const res = await exportManuscriptPdf(dir, ms.id), pages = await pagesOf(res.buffer);
  await check('a page is full before the next one begins', () => {
    const begun = pages.filter(([t]) => /begins\d+x/.test(t)), foot = Math.min(...begun.map(([, y]) => y));
    assert.equal(begun.length, 16);
    assert.deepEqual(begun.map(([t, y]) => [/begins(\d+)x/.exec(t)[1], Math.round(y - foot)]).filter(([, up]) => up > 32), [], 'chapter, and points left empty');
    assert.ok(begun.every(([t]) => /Short\./.test(t)), 'a paragraph was taken to a page of its own');
  });
  await check('and nothing stands below its foot, and nothing is lost', () => {
    assert.equal(res.overflowSheets, 0);
    const all = pages.map(([t]) => t).join(' '); for (let i = 1; i <= 16; i++) assert.ok(all.includes(`ends${i}x`), `chapter ${i}`);
  });
  await check('a heading is not left alone at the foot of a page', async () => {
    const { manuscript } = await createManuscript(dir, { title: 'Headings', kind: 'novel' }); let n = 0;
    for (const words of [230, 26]) for (const quoted of [1, 2, 3, 4, 5, 6]) for (const lines of [12, 13, 14, 15]) await saveManuscriptChapter(dir, manuscript.id, ++n, { title: `Part ${n}`, text: [Array(quoted).fill('> Short.').join('\n>\n'), '', ...Array(lines).fill('One line.\n'), '## Inside', '', 'and some more words '.repeat(words) + 'end.', ''].join('\n') });
    const last = (await pagesOf((await exportManuscriptPdf(dir, manuscript.id)).buffer)).map(([t]) => t.trim()); assert.ok(last.filter((t) => /Inside/.test(t)).length >= n); assert.deepEqual(last.filter((t) => /Inside$/.test(t)), []);
  });
  await check('a web address longer than a line goes on in the next one, whole, and so does any word', async () => {
    const { manuscript } = await createManuscript(dir, { title: 'Addresses', kind: 'novel' }), long = 'https://example.org/' + Array.from({ length: 9 }, (_, i) => `shelf-${i}/box_${i}.html`).join('/') + '?page=12&line=3', word = '1234567890'.repeat(18);
    await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'One', text: `${'Some ordinary words of a page. '.repeat(12)}\n\nIt stands at ${long}, he said.[^1]\n\nAnd ${word} too.\n\n- In a list: ${long}\n\n> In a quotation: ${long}\n\n[^1]: Below: ${long}.` });
    const pdf = await getDocument({ data: new Uint8Array((await exportManuscriptPdf(dir, manuscript.id)).buffer), verbosity: 0 }).promise, items = []; for (let n = 1; n <= pdf.numPages; n++) items.push(...(await (await pdf.getPage(n)).getTextContent()).items.filter((i) => i.str.trim()));
    const right = (i) => i.transform[4] + i.width, edge = Math.max(...items.filter((i) => /ordinary|words/.test(i.str)).map(right)), all = items.map((i) => i.str).join('').replace(/\s+/g, '');
    assert.deepEqual(items.filter((i) => right(i) > edge + 1).map((i) => i.str.slice(0, 40)), [], 'past the edge'); assert.equal(all.split(long).length - 1, 4, 'each whole'); assert.ok(all.includes(word));
    const ends = items.map((i) => i.str.trim()).filter((s) => /shelf|box/.test(s)); assert.ok(ends.length > 8 && !ends.some((s) => /[a-z\d][.\-_]$/.test(s) && !/line=3\.$/.test(s)), 'a line ends at a joint: ' + ends.join(' | '));
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
