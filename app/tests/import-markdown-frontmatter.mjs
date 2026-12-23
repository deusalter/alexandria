#!/usr/bin/env node
// Tests for multiline and non-scalar YAML frontmatter in Markdown import:
// block scalars (| / >), nested mappings, lists of objects, multi-line flow arrays/maps,
// multi-line quoted/plain scalars, inline comments, and prose-between-rules preservation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importMarkdownBuffer } from '../server/import/markdown.mjs';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n`, err?.stack || err);
  }
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-md-fm-'));
  const archiveDir = path.join(tmpRoot, 'archive');

  try {
    await fs.mkdir(archiveDir, { recursive: true });

    await check('multiline block scalars, nested maps, lists of objects, and multiline flow arrays parse as frontmatter without leaking into body', async () => {
      const md = [
        '---',
        'title: "Notes on Coastal',
        '  Fog and Tides"',
        'subtitle: Essays and Charts',
        '  from the North Sea',
        'year: 1924 # first edition',
        'description: >-',
        '  A study of coastal',
        '  drift along the strait.',
        '',
        '  Second paragraph of notes.',
        'authors:',
        '  - name: Nora Lind',
        '    affiliation: Harbour Press',
        '  - name: Owen Price',
        'tags: [',
        '  weather,',
        '  sea,',
        ']',
        'collections:',
        '- Fieldwork',
        '- Maritime',
        'publication:',
        '  publisher: Harbour Press',
        '  extra:',
        '    isbn: 978-0-123456-78-9',
        '    formats:',
        '      - print',
        '      - digital',
        'layout: {',
        '  columns: 2,',
        '  theme: classic',
        '}',
        '...',
        '',
        '# Chapter 1. The Bank Approaches',
        '',
        'The fog rolled past the outer beacon at dawn.',
        '',
      ].join('\n');

      const res = await importMarkdownBuffer(archiveDir, Buffer.from(md, 'utf8'), 'coastal.md');
      const { work } = res;
      assert.equal(work.title, 'Notes on Coastal Fog and Tides');
      assert.equal(work.subtitle, 'Essays and Charts from the North Sea');
      assert.equal(work.author, 'Nora Lind & Owen Price');
      assert.equal(work.year, 1924);
      assert.deepEqual(work.tags, ['weather', 'sea']);
      assert.deepEqual(work.collections, ['Fieldwork', 'Maritime']);
      assert.equal(work.note, 'A study of coastal drift along the strait. Second paragraph of notes.');

      const ch = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', work.id, 'text', '001.json'), 'utf8'));
      const allText = ch.blocks.map((b) => b.text).join('\n');
      assert.ok(allText.includes('The fog rolled past the outer beacon at dawn.'));
      assert.ok(!allText.includes('Harbour Press'), 'Frontmatter nested metadata must not leak into book body');
      assert.ok(!allText.includes('978-0-123456-78-9'), 'Deeply nested frontmatter must not leak into book body');
      assert.ok(!allText.includes('columns: 2'), 'Multi-line flow map must not leak into book body');
    });

    await check('nested author object and literal block scalar (|) preserve line breaks and metadata', async () => {
      const md = [
        '---',
        'title: Tide Ledger',
        'author:',
        '  name: Clara Vance',
        '  url: https://example.org/#bio',
        'description: |',
        '  Line one.',
        '  Line two.',
        'empty_key:',
        'language: en',
        '---',
        '',
        'Low water was marked at six.',
        '',
      ].join('\n');

      const res = await importMarkdownBuffer(archiveDir, Buffer.from(md, 'utf8'), 'tide-ledger.md');
      assert.equal(res.work.title, 'Tide Ledger');
      assert.equal(res.work.author, 'Clara Vance');
      assert.equal(res.work.note, 'Line one. Line two.');
      const ch = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
      assert.equal(ch.blocks.length, 1);
      assert.equal(ch.blocks[0].text, 'Low water was marked at six.');
    });

    await check('prose between two --- horizontal rules is never mistaken for frontmatter', async () => {
      const md = [
        '---',
        'This is an epigraph between two horizontal rules,',
        'not YAML frontmatter at all.',
        '---',
        '',
        'The story begins beneath the lantern.',
        '',
      ].join('\n');

      const res = await importMarkdownBuffer(archiveDir, Buffer.from(md, 'utf8'), 'epigraph.md');
      const ch = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
      const allText = ch.blocks.map((b) => b.text).join('\n');
      assert.ok(allText.includes('This is an epigraph between two horizontal rules'), 'Prose between rules must stay in body');
      assert.ok(allText.includes('The story begins beneath the lantern.'));

      // Prose ending with `...` or with a single unknown colon-word and indented continuation must NOT become frontmatter
      const proseDots = '---\nWarning: the tide was high.\n...\nAnd nobody came.\n';
      const rDots = await importMarkdownBuffer(archiveDir, Buffer.from(proseDots, 'utf8'), 'warning.md');
      const chDots = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', rDots.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chDots.blocks.map((b) => b.text).join('\n').includes('Warning: the tide was high.'));

      const proseCont = '---\nNote: I wrote this\n  late at night.\n---\n\nMorning arrived.\n';
      const rCont = await importMarkdownBuffer(archiveDir, Buffer.from(proseCont, 'utf8'), 'note-rule.md');
      const chCont = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', rCont.work.id, 'text', '001.json'), 'utf8'));
      assert.ok(chCont.blocks.map((b) => b.text).join('\n').includes('Note: I wrote this'));
    });

    await check('apostrophes in flow lists/maps, PyYAML same-indent nested lists, next-line values, CSL authors, tight colons, and backslash escapes', async () => {
      // 1. Apostrophes inside unquoted flow sequences and flow maps
      const aposMd = [
        '---',
        'title:Sea Log',
        "authors: [Conan O'Brien, Ann Lee]",
        "tags: [sailor's, rock'n'roll, 90's, sea]",
        "meta: {editor: Flann O'Brien}",
        'description: "Path C:\\\\new\\\\table"',
        '---',
        '',
        'The tide came in.',
        '',
      ].join('\n');
      const rApos = await importMarkdownBuffer(archiveDir, Buffer.from(aposMd, 'utf8'), 'apos.md');
      assert.equal(rApos.work.title, 'Sea Log');
      assert.equal(rApos.work.author, "Conan O'Brien & Ann Lee");
      assert.deepEqual(rApos.work.tags, ["sailor's", "rock'n'roll", "90's", 'sea']);
      assert.equal(rApos.work.note, 'Path C:\\new\\table');
      const chApos = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', rApos.work.id, 'text', '001.json'), 'utf8'));
      assert.equal(chApos.blocks.length, 1);
      assert.equal(chApos.blocks[0].text, 'The tide came in.');

      // 2. PyYAML default list-inside-mapping at same indent + next-line values + CSL given/family author with nested affiliation.name
      const pyyamlMd = [
        '---',
        'title:',
        '  Sea Log',
        'description:',
        '  A long description',
        '  on the next line.',
        'tags:',
        '  [tide, harbour]',
        'author:',
        '  - family: Lind',
        '    given: Nora',
        '    affiliation:',
        '      name: Harbour Institute',
        'book:',
        '  formats:',
        '  - print',
        '  - digital',
        '  edition: 2',
        '---',
        '',
        'The lighthouse flashed twice.',
        '',
      ].join('\n');
      const rPy = await importMarkdownBuffer(archiveDir, Buffer.from(pyyamlMd, 'utf8'), 'pyyaml.md');
      assert.equal(rPy.work.title, 'Sea Log');
      assert.equal(rPy.work.author, 'Nora Lind', 'Nested affiliation.name must never replace CSL given/family author');
      assert.equal(rPy.work.note, 'A long description on the next line.');
      assert.deepEqual(rPy.work.tags, ['tide', 'harbour']);
      const chPy = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', rPy.work.id, 'text', '001.json'), 'utf8'));
      assert.equal(chPy.blocks.length, 1);
      assert.equal(chPy.blocks[0].text, 'The lighthouse flashed twice.');

      // 3. Inline `#3` / `#hashtag` in unquoted titles and tags must NOT be stripped as YAML comments
      const hashMd = [
        '---',
        'title: Serial: #3',
        'author: C. Scribe',
        'year: 1924 # real inline comment',
        'tags: [#sea, tide]',
        '---',
        '',
        'Every compass needle turned westward.',
        '',
      ].join('\n');
      const rHash = await importMarkdownBuffer(archiveDir, Buffer.from(hashMd, 'utf8'), 'serial-3.md');
      assert.equal(rHash.work.title, 'Serial: #3', 'Issue number #3 must not be stripped as an inline comment');
      assert.equal(rHash.work.year, 1924, 'Inline comment with space after # must still be stripped');
      assert.deepEqual(rHash.work.tags, ['#sea', 'tide']);
    });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`import-markdown-frontmatter: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
