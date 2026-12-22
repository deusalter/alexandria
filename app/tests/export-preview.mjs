// The pages of an export, for a frame: every format, nothing of the manuscript able to run, and Word read back rightly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { previewExport, readXml } from '../server/export/preview.mjs';
import { createRunner } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const { check, finish } = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-preview-')), at = path.join(dir, 'manuscripts', 'ms-a'); fs.mkdirSync(at, { recursive: true });
fs.writeFileSync(path.join(at, '01.md'), 'It <script>alert(1)</script> began & went on.[^1]\n\n- one\n- two\n\n[^1]: A *note*.'); fs.writeFileSync(path.join(at, '02.md'), 'Second <img src=x onerror=alert(1)>.');
fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-a', title: 'A </style></script><script>bad()</script> "Title"', byline: 'O. Reader', kind: 'novel', chapters: [{ n: 1, title: 'One </script><b>', file: '01.md' }, { n: 2, title: 'Two', file: '02.md' }] }));

for (const format of ['pdf', 'epub', 'docx', 'markdown']) await check(`${format}: one script, the one made here, and what was written stays words`, async () => {
  const { html, policy } = await previewExport(dir, 'ms-a', format, {}), nonce = /nonce-([^']+)/.exec(policy)[1];
  equal((html.match(/<script/gi) || []).length, 1, 'scripts'); ok(html.includes(`<script nonce="${nonce}">`), 'its nonce'); ok(/default-src 'none'/.test(policy) && !/unsafe-inline'[^;]*;[^;]*script/.test(policy), 'nothing else may load');
  ok(!/<img[^>]*onerror/i.test(html), 'no picture that runs'); ok(html.replace(/\u00AD|<\/?span[^>]*>/g, '').includes('went on.'), 'the words'); ok(!html.includes('file:///'), 'no paths of this computer');
});
await check('what was asked for is what is drawn', async () => { ok((await previewExport(dir, 'ms-a', 'pdf', { trimSize: '5x8', font: 'Literata' })).html.includes('Literata-VF.ttf'), 'the face'); ok((await previewExport(dir, 'ms-a', 'docx', { paperSize: 'a4' })).html.includes(`width: ${11906 / 1440}in`), 'the paper'); });
await check('a manuscript that is not there is an error, not an empty book', async () => { let e = null; try { await previewExport(dir, 'ms-none', 'pdf'); } catch (x) { e = x; } equal(e?.statusCode, 404, 'not found'); });
await check('XML is read as a tree, with its signs', () => { const t = readXml('<?xml version="1.0"?><a x="1 &amp; 2"><b/>one<c>&lt;two&#62;</c></a>').kids[0]; equal([t.at.x, t.kids.map((k) => k.name || k)], ['1 & 2', ['b', 'one', 'c']], 'shape'); equal(t.kids[2].kids, ['<two>'], 'signs'); });
fs.rmSync(dir, { recursive: true, force: true }); process.exit(finish() ? 1 : 0);
