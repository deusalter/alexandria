// Run alone with node tests/run.mjs ui-speed-archive on a spare machine.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { runBench, launchBenchBrowser, summarize } from '../scripts/bench.mjs';
import { load, dayFile, dayHead } from './helpers/archive-load.mjs';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/archive.mjs';

const id = 'ms-estuary';
const note = i => `Field ${i}.md`;
const chapter = n => `${String(n).padStart(2, '0')}-tide-${n}.md`;
function addWriting(dir) {
  fs.writeFileSync(path.join(dir, dayFile), dayHead + 'Low water.');
  const ms = path.join(dir, 'manuscripts', id);
  fs.mkdirSync(ms, { recursive: true });
  const chapters = [];
  for (let n = 1; n <= 29; n++) {
    const words = n === 1 ? 20000 : 10000;
    const lines = Array.from({ length: words / 50 }, (_, i) =>
      `The tide reached marker ${i} before dawn on day ${n}. ` +
      'Beyond the dunes the harbour lights went out one by one. A boat passed the point in silence and the morning watch began. We walked home along the shore with our boots in our hands and sand between our toes.');
    const body = lines.join('\n\n');
    assert.equal(body.split(/\s+/).length, words);
    fs.writeFileSync(path.join(ms, chapter(n)), body);
    chapters.push({ n, file: chapter(n), title: `Tide ${n}`, words });
  }
  fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id, title: 'Estuary', kind: 'novel', chapters, words: 300000 }));
  const notes = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(notes, { recursive: true });
  for (let i = 0; i < 5000; i++) {
    fs.writeFileSync(path.join(notes, note(i)), `The tide at station ${i}. Compare [[Field ${(i + 1) % 5000}]] and [[Field ${(i + 31) % 5000}]]. #shore`);
  }
}

for (const books of [500, 10]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-writing-'));
  const dir = path.join(root, 'archive'), vault = path.join(root, 'vault');
  try {
    const { counts } = await generateSyntheticArchive({ archiveDir: dir, books, seed: 1 });
    addWriting(dir);
    console.log(`${books} books, 5000 linked notes, a 300000-word novel`);
    fs.mkdirSync(path.join(vault, 'Coast'), { recursive: true });
    for (let i = 0; i < 1000; i++) fs.writeFileSync(path.join(vault, 'Coast', 'Pier ' + i + '.md'), 'A view from the pier ' + i);
    const samples = new Map();
    function measure(name, value) {
      if (!samples.has(name)) samples.set(name, []);
      samples.get(name).push(value);
    }
    const browser = await launchBenchBrowser();
    try {
      for (let i = 0; i < 3; i++) {
        const cold = path.join(root, 'cold-' + i);
        fs.cpSync(dir, cold, { recursive: true });
        await load(cold, counts, measure, vault, browser);
      }
    } finally { await browser.close(); }
    for (const [name, values] of samples) {
      const { n, median, min, max } = summarize(values);
      assert.ok(n >= 3, name);
      console.log(`${name.padEnd(24)} ${median.toFixed(1)} ms (${min.toFixed(1)}–${max.toFixed(1)}, n=${n})`);
    }
    const srv = await startServer({ archiveDir: dir, port: 0 });
    try { await getActiveArchiveIndex(dir).waitForColdIndex(); } finally { await srv.close(); }
    const report = await runBench(['--books', String(books), '--archive', dir, '--runs', '3', '--graphs', 'none']);
    assert.equal(report.counts.works, counts.works);
    assert.equal(report.counts.texts, counts.texts);
    for (const key of ['open', 'chapter', 'place', 'search', 'memory', 'idle']) {
      const result = report.results[key];
      assert.ok(result.stats.n >= 3, result.error || `${key} has only ${result.stats.n} samples`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}
console.log('failed: 0');
