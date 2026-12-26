#!/usr/bin/env node
// A draft is exported under its own title, in every script. Made-up titles only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';

const TITLES = [
  ['海の道', '海の道'], ['ガラスの塔', 'ガラスの塔'], ['Дальний берег', 'дальний-берег'], ['طريق البحر', 'طريق-البحر'], ['Η θάλασσα', 'η-θάλασσα'], ['समुद्र की राह', 'समुद्र-की-राह'], ['Łódź at night', 'łodz-at-night'],
  ['The Salt Bench', 'the-salt-bench'], ['Été à Paris?', 'ete-a-paris'], ['What? #1 / 2', 'what-1-2'], ['道'.repeat(90), '道'.repeat(64)], ['𠮷'.repeat(90), '𠮷'.repeat(50)], ['☀️ Summer', 'summer'], ['❤️', null],
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-any-title-'));
let failed = 0;
try {
  await ensureArchiveLayout(dir);
  for (const [title, name] of [...TITLES, ['???', null]]) try {
    const made = await createManuscript(dir, { title, kind: 'novel' }), id = (made.manuscript || made).id;
    await saveManuscriptChapter(dir, id, 1, { title: 'One', text: 'The road went down to the water.' });
    for (const [make, end] of [[exportManuscriptDocx, '.docx'], [exportManuscriptEpub, '.epub'], [exportManuscriptMarkdown, '.md']]) assert.equal((await make(dir, id, {})).filename, (name || id) + end);
    console.log(`PASS ${title.slice(0, 20)}`);
  } catch (err) { failed += 1; console.log(`FAIL ${title.slice(0, 20)} — ${String(err.message).replace(/\s+/g, ' ').slice(0, 200)}`); }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
