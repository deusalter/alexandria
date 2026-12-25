#!/usr/bin/env node
// Japanese and Chinese have no spaces between words: the end of a line in the text puts none into the book, and a line set in by a wide space is a paragraph.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { inlinesToPlainText, parseMarkdown } from '../server/export/markdown-ast.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 700)}`); } };
const read = (text) => parseMarkdown(text, { smartTypography: false }).blocks.map((b) => inlinesToPlainText(b.inlines).replace(/\n/g, '⏎'));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-east-lines-'));

try {
  await check('a line that ends between two characters goes on without a space', () => {
    assert.deepEqual(read('灯台の光は、\n海を照らしていた。\n「誰？」'), ['灯台の光は、海を照らしていた。「誰？」']);
    assert.deepEqual(read('*灯台*\n海\n*海*'), ['灯台海海']);
  });
  await check('the marks that Chinese shares with other scripts are no words either', () => {
    assert.deepEqual(read('他说：“走吧。”\n她没有动……\n“好。”\n灯——\n海・\n夜'), ['他说：“走吧。”她没有动……“好。”灯——海・夜']);
    assert.deepEqual(read('“Go.”\n灯'), ['“Go.” 灯']); assert.deepEqual(read('大韓民國\n憲法은'), ['大韓民國 憲法은']);
  });
  await check('emphasis that goes on over a line set in stays emphasis', () => { for (const m of ['*', '**']) assert.ok(!read(`${m}灯台\n　海${m}`).join('').includes('*'));
    assert.deepEqual(read('　3*4 は\n　灯台\n　海'), ['3*4 は', '灯台', '海'], 'one asterisk by itself is none');
  });
  await check('between words that have spaces, and at a line you ended yourself, it stays what it was', () => {
    assert.deepEqual(read('The lamp\nburned.'), ['The lamp burned.']); assert.deepEqual(read('東京\nTokyo\n東京'), ['東京 Tokyo 東京']);
    assert.deepEqual(read('등대의 빛은\n바다를'), ['등대의 빛은 바다를'], 'Korean has spaces'); assert.deepEqual(read('灯台  \n海'), ['灯台⏎海']);
  });
  await check('a line set in by a wide space is a paragraph, in Word, EPUB and print', async () => {
    await ensureArchiveLayout(root); const { manuscript: ms } = await createManuscript(root, { title: '灯台', kind: 'novel' });
    await saveManuscriptChapter(root, ms.id, 1, { title: '夜', text: '　灯台の光は、\n海を照らしていた。\n　名前はまだ無い。' });
    const doc = new AdmZip((await exportManuscriptDocx(root, ms.id)).buffer).getEntry('word/document.xml').getData().toString('utf8'), page = new AdmZip((await exportManuscriptEpub(root, ms.id)).buffer).getEntries().find((x) => /ch001\.xhtml$/.test(x.entryName)).getData().toString('utf8'), { html } = await buildBook(root, ms.id);
    for (const [kind, x, end] of [['Word', doc, '</w:p>'], ['EPUB', page, '</p>'], ['PDF', html, '</p>']]) {
      const said = x.split(end).map((p) => p.replace(/<[^>]+>|&#8288;|\u00ad/g, '').trim()); for (const one of ['灯台の光は、海を照らしていた。', '名前はまだ無い。']) assert.ok(said.some((p) => p.endsWith(one)), `${kind}: ${one}`);
    }
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
