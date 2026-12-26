#!/usr/bin/env node
// Poems, quotations inside quotations, code, and words set apart in any script go out to Word as what they are and come back so.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { p, says, word } from './helpers/word-draft.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 900)}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-set-apart-'));
const there = async (text, kind = 'novel') => {
  const { manuscript: ms } = await createManuscript(root, { title: 'Apart', kind });
  await saveManuscriptChapter(root, ms.id, 1, { title: 'One', text });
  const file = (await exportManuscriptDocx(root, ms.id)).buffer;
  return { xml: (n) => new AdmZip(file).getEntry(`word/${n}.xml`).getData().toString('utf8'), text: (await parseDraftBuffer(file, 'apart.docx')).chapters[0].text };
};

try {
  await ensureArchiveLayout(root);
  const same = async (text) => { for (const kind of ['novel', 'essay']) assert.equal((await there(text, kind)).text, text, kind); };

  await check('a poem comes back line by line, each where it stood, with its stanzas', () =>
    same('She read:\n\n| Shall I *compare* thee\n|     to a summer’s day?\n|\n| Thou art more lovely[^1]\n\nThen she stopped.\n\n[^1]: Sonnet 18.'));
  await check('a poem in a quotation stays in it', async () => {
    await same('> He wrote:\n\n> | Cold stone\n> |   and a lamp\n\nAfter.');
    assert.match((await there('> | Cold stone\n> | and a lamp')).xml('document'), /<w:pStyle w:val="QuoteVerse"\/>/);
  });
  await check('a quotation inside a quotation stands further in, and is still one when it comes back', async () => {
    await same('> One.\n>\n> > Two.\n>\n> > > Three.\n>\n> One again.\n\nAfter.');
    const made = await there('> One.\n>\n> > Two.'), left = (id) => +new RegExp(`w:styleId="${id}">(?:(?!</w:style>)[\\s\\S])*?w:left="(\\d+)"`).exec(made.xml('styles'))[1];
    assert.match(made.xml('document'), /<w:pStyle w:val="Quote2"\/>/); assert.ok(left('Quote2') > left('Quote'));
  });
  await check('code comes back as code', () => same('Type `a_b *c*` or ``x ` y``.\n\n```\nif (a) {\n  # b\n}\n```\n\nAfter.'));
  await check('words set apart in a script without a slant come back set apart, and bold ones bold', () =>
    same('كان *أحد* يعرف **متى** يعود.\n\n灯台は*静かに*海を**照**らした。\n\nHe was *there*.'));
  await check('a line ended in the middle of a paragraph, a quotation or a note stays ended, there and back and there again', async () => {
    const text = 'Mill Lane 4  \nHarbour Town\n\n> Dear M.,  \n> come soon.[^1]\n\nAfter.\n\n[^1]: Not dated.  \n    Not sent.'; await same(text);
    assert.equal((await there(text)).xml('document').match(/<w:br\/>/g).length, 2);
    const made = word(p(says('A Long') + '<w:r><w:br/></w:r>' + says('Name'), 'Heading2') + p(says('Words.')), {}, { 'word/styles.xml': '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>' });
    assert.equal((await parseDraftBuffer(made, 'theirs.docx')).chapters[0].text, '## A Long Name\n\nWords.');
  });
  await check('the poems of other Word files: a paragraph for each line is one poem', async () => {
    const styles = (n) => ({ 'word/styles.xml': `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="V1"><w:name w:val="${n}"/></w:style></w:styles>` });
    const body = p(says('Before.')) + p(says('First line'), 'V1') + p(says('second line'), 'V1') + p('', 'V1') + p(says('Third.'), 'V1') + p(says('After.'));
    assert.equal((await parseDraftBuffer(word(body, {}, styles('Poetry')), 'theirs.docx')).chapters[0].text, 'Before.\n\n| First line\n| second line\n|\n| Third.\n\nAfter.');
    assert.equal((await parseDraftBuffer(word(body, {}, styles('Universe')), 'theirs.docx')).chapters[0].text, 'Before.\n\nFirst line\n\nsecond line\n\nThird.\n\nAfter.', 'and a style by another name is none');
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
