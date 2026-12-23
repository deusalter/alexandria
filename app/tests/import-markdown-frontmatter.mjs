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
      assert.equal(work.author, 'Nora Lind, Owen Price');
      assert.equal(work.year, 1924);
      assert.deepEqual(work.tags, ['weather', 'sea']);
      assert.deepEqual(work.collections, ['Fieldwork', 'Maritime']);
      assert.equal(work.note, 'A study of coastal drift along the strait.\n\nSecond paragraph of notes.');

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
      assert.equal(res.work.note, 'Line one.\nLine two.');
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
