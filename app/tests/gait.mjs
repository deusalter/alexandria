#!/usr/bin/env node
// Unit and API checks for gait.js and GET /api/manuscripts/:id/gait (caching by rev, offset accuracy, 120k-word speed).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { gaitOf, sentencePreviewAt } from '../ui/studio/gait.js';

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name} — ${err.message}`); }
}

await check('gaitOf skips frontmatter, headings, comments, notes to self, footnotes, code fences, and markup while keeping exact offsets', async () => {
  const sample = [
    '---',
    'status: draft',
    'pov: Marta',
    '---',
    '',
    '# The eighth vent',
    '',
    '<!-- note to self: cut the brass line -->',
    '%% another hidden note %%',
    'I knocked out the *plug*. Mr. Hale walked from St. Petersburg to the **wharf** [@thoreau-1854, 31][^1].',
    '',
    '* * *',
    '',
    '```',
    'code.not.a.sentence();',
    '```',
    '',
    '> Seven vents whispered. There were eight.',
    '',
    '[^1]: Footnote text is not prose on the page.',
  ].join('\n');

  const g = gaitOf(sample);
  assert.equal(g.length, 4, `expected 4 sentences, got ${JSON.stringify(g)}`);
  assert.equal(g[0].words, 5, 'I knocked out the plug.');
  assert.equal(sample.slice(g[0].at, g[0].at + 9), 'I knocked');
  assert.equal(g[1].words, 9, 'Mr. Hale walked from St. Petersburg to the wharf.');
  assert.equal(sample.slice(g[1].at, g[1].at + 8), 'Mr. Hale');
  assert.equal(g[2].words, 3, 'Seven vents whispered.');
  assert.equal(sample.slice(g[2].at, g[2].at + 5), 'Seven');
  assert.equal(g[3].words, 3, 'There were eight.');
  assert.equal(sample.slice(g[3].at, g[3].at + 5), 'There');

  const sources = [{ id: 'thoreau-1854', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] } }];
  const preview = sentencePreviewAt(sample, g[1].at, 120, sources);
  assert.equal(preview, 'Mr. Hale walked from St. Petersburg to the wharf (Thoreau, 1854, 31).');
  assert.equal(sentencePreviewAt(sample, g[1].at, 120, null), 'Mr. Hale walked from St. Petersburg to the wharf [@thoreau-1854, 31].');
});

await check('gaitOf handles 120,000 words quickly', async () => {
  const para = 'The tide dropped below the stone pier and left the salt flats open. A single lantern burned beside the tally board until dawn. Three boats waited in the narrow channel while the wind swung round to the east.';
  const big = Array.from({ length: 3200 }, () => para).join('\n\n'); // ~121,600 words
  const t0 = performance.now();
  const g = gaitOf(big);
  const ms = performance.now() - t0;
  assert.equal(g.length, 9600);
  assert.ok(ms < 1500, `120k words took ${ms.toFixed(0)}ms`);
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-gait-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);
const srv = await startServer({ archiveDir, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
const api = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

try {
  await check('GET /api/manuscripts/:id/gait returns chapter sentences and updates when a chapter rev changes', async () => {
    const created = await api('POST', '/api/manuscripts', { title: 'The Founder’s Daughter', kind: 'novel' });
    assert.equal(created.status, 201);
    const id = created.json.manuscript.id;
    const d0 = (await api('GET', `/api/manuscripts/${id}/draft`)).json;
    const baseRevs = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
    await api('PUT', `/api/manuscripts/${id}/draft`, {
      base: baseRevs,
      orderRev: d0.orderRev,
      order: [{ n: 1, title: 'The pour' }, { n: 2, title: 'Planned only' }],
      texts: { '01': 'First sentence here. Second longer sentence waits by the stone wall.', '02': '' },
    });

    const g1 = await api('GET', `/api/manuscripts/${id}/gait`);
    assert.equal(g1.status, 200);
    assert.equal(g1.json.chapters.length, 2);
    assert.equal(g1.json.chapters[0].n, 1);
    assert.equal(g1.json.chapters[0].sentences.length, 2);
    assert.deepEqual(g1.json.chapters[0].sentences[0], [0, 3]);
    assert.equal(g1.json.chapters[1].sentences.length, 0);

    // Second request hits cache cleanly
    const g2 = await api('GET', `/api/manuscripts/${id}/gait`);
    assert.deepEqual(g2.json, g1.json);

    // Editing chapter 1 changes rev and recomputes chapter 1 only
    const d1 = (await api('GET', `/api/manuscripts/${id}/draft`)).json;
    await api('PUT', `/api/manuscripts/${id}/draft`, {
      base: Object.fromEntries(Object.entries(d1.texts || {}).map(([k, v]) => [k, v.rev])),
      orderRev: d1.orderRev,
      order: [{ n: 1, title: 'The pour' }, { n: 2, title: 'Planned only' }],
      texts: { '01': 'One. Two. Three.' },
    });
    const g3 = await api('GET', `/api/manuscripts/${id}/gait`);
    assert.notEqual(g3.json.chapters[0].rev, g1.json.chapters[0].rev);
    assert.equal(g3.json.chapters[0].sentences.length, 3);
    assert.equal(g3.json.chapters[1].rev, g1.json.chapters[1].rev);
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
