#!/usr/bin/env node
// Regression checks for draft import parts validation, by-chapter Markdown zip round-trip,
// H2 chapter-with-H3-subheadings preservation, and nested multi-line HTML comments (#32).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { stripHtmlComments } from '../server/export/markdown-ast.mjs';
import { importDraftBuffer, parseDraftBuffer } from '../server/export/draft-import.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-draft-gaps-'));
const archiveDir = path.join(root, 'archive');
let server = null;

try {
  await ensureArchiveLayout(archiveDir);
  server = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://${server.host}:${server.port}`;
  const headers = { 'X-Alexandria-Token': server.token, 'Content-Type': 'application/json' };

  await check('POST /api/drafts/import with parts: [null] returns 400 and leaves no orphan manuscript folder', async () => {
    const msRoot = safeResolve(archiveDir, 'manuscripts');
    const before = await fs.readdir(msRoot).catch(() => []);
    const res = await fetch(`${baseUrl}/api/drafts/import`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Broken Parts',
        parts: [null],
        chapters: [{ title: 'One', text: 'Opening words.' }],
      }),
    });
    assert.equal(res.status, 400, `Expected 400 for parts: [null], got ${res.status}`);
    const after = await fs.readdir(msRoot).catch(() => []);
    assert.deepEqual(after, before, `Orphan manuscript folder created on 400: ${JSON.stringify(after)}`);
  });

  await check('By-chapter Markdown zip export re-imports cleanly through draft import', async () => {
    const { manuscript: orig } = await createManuscript(archiveDir, {
      title: 'Tides of Winter',
      kind: 'novel',
    });
    await saveManuscriptChapter(archiveDir, orig.id, 1, {
      title: 'Letters [1847]',
      text: 'The harbour lanterns flickered across the black tide.\n\nNo ferry crossed that night.',
    });
    await saveManuscriptChapter(archiveDir, orig.id, 2, {
      title: 'The Sound',
      text: 'At dawn the fog lifted above the breakwater.\n\n### Watchtower\n\nA bell rang twice.',
    });
    const metaPath = safeResolve(archiveDir, 'manuscripts', orig.id, 'manuscript.json');
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    meta.byline = 'Clara Fenwick';
    meta.subtitle = 'A Harbour Chronicle';
    await atomicWriteJson(metaPath, meta);

    const exported = await exportManuscriptMarkdown(archiveDir, orig.id, { layout: 'chapters' });
    assert.equal(exported.contentType, 'application/zip');
    assert.ok(exported.filename.endsWith('.zip'));

    const imported = await importDraftBuffer(archiveDir, exported.buffer, exported.filename);
    assert.equal(imported.manuscript.title, 'Tides of Winter');
    assert.equal(imported.manuscript.subtitle, 'A Harbour Chronicle');
    assert.equal(imported.manuscript.byline, 'Clara Fenwick');
    assert.equal(imported.manuscript.kind, 'novel');
    assert.equal(imported.chapters.length, 2);
    assert.equal(imported.chapters[0].title, 'Letters [1847]');
    assert.equal(imported.chapters[0].text, 'The harbour lanterns flickered across the black tide.\n\nNo ferry crossed that night.');
    assert.equal(imported.chapters[1].title, 'The Sound');
    assert.equal(imported.chapters[1].text, 'At dawn the fog lifted above the breakwater.\n\n### Watchtower\n\nA bell rang twice.');
  });

  await check('A ## chapter titled like a part with ### subheadings imports as a chapter, not a part', async () => {
    const mdWithSiblingChapters = [
      '# Field Notes',
      '',
      '## Arrival',
      'We reached the jetty before dusk.',
      '',
      '## Part One: The Crossing',
      'The wind shifted just after midnight.',
      '',
      '### Morning Watch',
      'Rain drummed on the canvas.',
      '',
      '### Afternoon Calm',
      'The water cleared.',
      '',
      '## Return',
      'We tied up at noon.',
    ].join('\n');

    const parsed1 = await parseDraftBuffer(Buffer.from(mdWithSiblingChapters, 'utf8'), 'field-notes.md');
    assert.equal(parsed1.parts.length, 0, `Expected 0 parts, got ${JSON.stringify(parsed1.parts)}`);
    assert.deepEqual(parsed1.chapters.map((c) => c.title), ['Arrival', 'Part One: The Crossing', 'Return']);
    assert.ok(parsed1.chapters[1].text.includes('### Morning Watch'), 'Subheading must stay inside chapter');
    assert.ok(parsed1.chapters[1].text.includes('### Afternoon Calm'), 'Subheading must stay inside chapter');

    const mdSinglePartLikeChapter = [
      '# Essay',
      '',
      '## Part One: Overview',
      'Introductory prose directly under the heading explaining the scope of this section.',
      '',
      'A second paragraph continues the chapter opening before the first subheading.',
      '',
      '### First Point',
      'Detail one.',
      '',
      '### Second Point',
      'Detail two.',
    ].join('\n');

    const parsed2 = await parseDraftBuffer(Buffer.from(mdSinglePartLikeChapter, 'utf8'), 'essay.md');
    assert.equal(parsed2.parts.length, 0, `Expected 0 parts for prose-bearing H2 chapter, got ${JSON.stringify(parsed2.parts)}`);
    assert.equal(parsed2.chapters.length, 1);
    assert.equal(parsed2.chapters[0].title, 'Part One: Overview');
    assert.ok(parsed2.chapters[0].text.includes('### First Point'));

    // Real parts alongside Dedication/Acknowledgements/Conclusion and part epigraphs/intros still import as parts!
    const mdRealParts = [
      '# Novel',
      '',
      '## Dedication',
      'For the watchkeepers.',
      '',
      '## Part 1: North',
      '> An epigraph for the first part.',
      '',
      '### Chapter One',
      'Snow fell.',
      '',
      '## Part 2: South',
      'A short introductory line.',
      '',
      '### Chapter Two',
      'Sun rose.',
      '',
      '## Conclusion',
      'Closing remarks.',
    ].join('\n');

    const parsed3 = await parseDraftBuffer(Buffer.from(mdRealParts, 'utf8'), 'novel.md');
    assert.equal(parsed3.parts.length, 2, `Expected 2 real parts, got ${JSON.stringify(parsed3.parts)}`);
    assert.ok(parsed3.chapters.some((c) => c.title === 'Chapter One'), `Missing Chapter One: ${JSON.stringify(parsed3.chapters.map((c) => c.title))}`);
    assert.ok(parsed3.chapters.some((c) => c.title === 'Chapter Two'), `Missing Chapter Two: ${JSON.stringify(parsed3.chapters.map((c) => c.title))}`);

    // Single part with trailing back matter (Author's Note / Glossary / Appendix A: Maps) stays a part
    const mdSinglePartWithMatter = [
      '# Book',
      '',
      '## Part One',
      '### Chapter 1',
      'Alpha.',
      '### Chapter 2',
      'Beta.',
      '## Author\'s Note',
      'Text.',
      '## Glossary',
      'Terms.',
    ].join('\n');
    const parsed4 = await parseDraftBuffer(Buffer.from(mdSinglePartWithMatter, 'utf8'), 'single-part-matter.md');
    assert.equal(parsed4.parts.length, 1, `Expected 1 part, got ${JSON.stringify(parsed4.parts)}`);
    assert.ok(parsed4.chapters.some((c) => c.title === 'Chapter 1') && parsed4.chapters.some((c) => c.title === 'Chapter 2'));

    // Single filled part plus an empty second part (work in progress) stays a part
    const mdWipParts = [
      '# Book',
      '',
      '## Part One',
      '### The Arrival',
      'Alpha.',
      '### The Departure',
      'Beta.',
      '## Part Two',
    ].join('\n');
    const parsed5 = await parseDraftBuffer(Buffer.from(mdWipParts, 'utf8'), 'wip.md');
    assert.equal(parsed5.parts.length, 1, `Expected 1 active part, got ${JSON.stringify(parsed5.parts)}`);
    assert.ok(parsed5.chapters.some((c) => c.title === 'The Arrival') && parsed5.chapters.some((c) => c.title === 'The Departure'));

    // Single part with a two-line introduction and named chapters stays a part
    const mdPartIntro = [
      '# Book',
      '',
      '## Part One',
      '',
      'In which we begin.',
      'And go on.',
      '',
      '### The Arrival',
      'A.',
      '',
      '### The Departure',
      'B.',
    ].join('\n');
    const parsed6 = await parseDraftBuffer(Buffer.from(mdPartIntro, 'utf8'), 'part-intro.md');
    assert.equal(parsed6.parts.length, 1, `Expected 1 part with two-line intro, got ${JSON.stringify(parsed6.parts)}`);
    assert.ok(parsed6.chapters.some((c) => c.title === 'The Arrival') && parsed6.chapters.some((c) => c.title === 'The Departure'));

    // Single part with named chapters and curly-apostrophe Author’s Note stays a part
    const mdCurlyAuthorNote = [
      '# Book',
      '',
      '## Part One',
      '### The Arrival',
      'Alpha.',
      '### The Departure',
      'Beta.',
      '## Author\u2019s Note',
      'Closing note.',
    ].join('\n');
    const parsed7 = await parseDraftBuffer(Buffer.from(mdCurlyAuthorNote, 'utf8'), 'curly-note.md');
    assert.equal(parsed7.parts.length, 1, `Expected 1 part with curly-apostrophe Author\u2019s Note, got ${JSON.stringify(parsed7.parts)}`);
    assert.ok(parsed7.chapters.some((c) => c.title === 'The Arrival') && parsed7.chapters.some((c) => c.title === 'The Departure'));
  });

  await check('Multi-line HTML comments containing a nested <!-- ... --> comment are stripped cleanly', () => {
    const nested = [
      'Before.',
      '<!-- outer start',
      '<!-- inner note -->',
      'outer end -->',
      'After.',
    ].join('\n');
    assert.equal(stripHtmlComments(nested), 'Before.\nAfter.');

    const deepNested = [
      'Before.',
      '<!-- level 1',
      '<!-- level 2',
      'hidden',
      '-->',
      'still hidden -->',
      'After.',
    ].join('\n');
    assert.equal(stripHtmlComments(deepNested), 'Before.\nAfter.');

    // A stray unclosed <!-- before a real comment and a later A --> B arrow must NOT swallow prose
    const strayBeforeRealAndArrow = [
      'One.',
      '',
      '<!-- TODO',
      '',
      'Kept paragraph.',
      '',
      '<!-- private -->',
      '',
      'Middle prose.',
      '',
      'The road ran A --> B that day.',
      '',
      'End.',
    ].join('\n');
    const strippedStray = stripHtmlComments(strayBeforeRealAndArrow);
    assert.ok(strippedStray.includes('Kept paragraph.'), `Prose swallowed: ${strippedStray}`);
    assert.ok(strippedStray.includes('Middle prose.'), `Middle prose swallowed: ${strippedStray}`);
    assert.ok(strippedStray.includes('The road ran A --> B that day.'), `Arrow line swallowed: ${strippedStray}`);
    assert.ok(!strippedStray.includes('private'), `Real comment not stripped: ${strippedStray}`);

    // A non-nested multi-line block comment closing mid-line still strips the comment and keeps trailing text
    const midLineClose = [
      '<!-- Old opening, cut.',
      '',
      'SECRET second old paragraph. --> The sentence that stays.',
    ].join('\n');
    const strippedMid = stripHtmlComments(midLineClose);
    assert.ok(!strippedMid.includes('Old opening') && !strippedMid.includes('SECRET'), `Mid-line closing block comment leaked: ${strippedMid}`);
    assert.ok(strippedMid.includes('The sentence that stays.'), `Trailing text lost: ${strippedMid}`);
  });
} finally {
  await server?.close?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
