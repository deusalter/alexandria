// A live server uses the archive's worker. A short-lived reader builds
// directly. The same archive must give the same graph in either case.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { retainArchiveIndex, releaseArchiveIndex } from '../server/archive.mjs';
import { routes } from '../server/routes/data.mjs';
import { buildCorpusScript } from '../server/corpus.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-reader-'));
const emit = Worker.prototype.emit;
try {
  await generateSyntheticArchive({ archiveDir: dir, books: 8, chapters: 3, notes: 12, manuscripts: 1, seed: 3, force: true });
  const direct = await getCachedGraph(dir);
  const slice = await getCachedGraph(dir, { notesLimit: 4 });
  const idx = retainArchiveIndex(dir);
  const clear = () => idx.db.exec('DELETE FROM graph_cache');
  clear();
  let replies = 0, stale = 0;
  Worker.prototype.emit = function (event, data, ...rest) {
    if (event === 'message' && data?.value?.parts instanceof Map) {
      replies++;
      assert.ok(data.value.parts.size > 0 && [...data.value.parts.values()].every(part => part instanceof Uint8Array), 'the graph comes over as bytes');
      if (stale > 0) { stale--; idx._bumpRevision(); }
    }
    return emit.call(this, event, data, ...rest);
  };
  // The graph records its own build time. Everything else, including
  // coordinates, links and their explanation, must match exactly.
  const comparable = graph => {
    const copy = JSON.parse(JSON.stringify(graph));
    assert.ok(Number.isFinite(copy.stats.ms));
    delete copy.stats.ms;
    return copy;
  };
  const encoded = await getCachedGraph(dir, { encoded: true });
  assert.ok(Buffer.isBuffer(encoded));
  assert.deepEqual(comparable(JSON.parse(encoded.toString())), comparable(direct));
  assert.equal(replies, 1);
  assert.deepEqual(comparable(await getCachedGraph(dir)), comparable(direct));
  assert.equal(replies, 1, 'warm cache needs no new assembly');
  assert.deepEqual(comparable(await getCachedGraph(dir, { notesLimit: 4 })), comparable(slice));
  assert.equal(replies, 2);

  clear();
  stale = Infinity;
  await assert.rejects(getCachedGraph(dir), { statusCode: 503 });
  assert.equal(idx.db.prepare('SELECT count(*) AS n FROM graph_cache').get().n, 0);
  // A change during both graph attempts loses that snapshot. The corpus
  // request must read afresh once, without ever returning a discarded graph.
  const get = routes.find(r => r.path === '/api/corpus.js').handler;
  const read = async () => {
    let status, body;
    await get({ headers: {} }, {
      writeHead(code) { status = code; },
      end(bytes) { body = bytes.toString(); },
    }, { archiveDir: dir, query: new URLSearchParams() });
    assert.equal(status, 200);
    assert.match(body, /root\.ALEXANDRIA = A/);
  };
  const before = replies;
  await assert.rejects(read(), { statusCode: 503, code: 'GRAPH_SNAPSHOT_CHANGED' });
  assert.equal(replies - before, 4, 'continuous changes must still terminate');
  assert.equal(idx.db.prepare('SELECT count(*) AS n FROM graph_cache').get().n, 0);
  stale = 2;
  await read();
  assert.equal(replies - before, 7, 'a fresh graph was returned on the second read');
  assert.deepEqual(comparable(await getCachedGraph(dir)), comparable(direct));
  // On the live path the worker hands back bytes. Pending requests must
  // get a turn before the graph is decoded and before writing the corpus
  // JSON, and the precomputed graph bytes are reused without re-stringifying.
  clear();
  const { parse, stringify } = JSON;
  const revision = idx.getRevision;
  const phases = [];
  let decoded = false, turn = 0;
  const later = () => setImmediate(() => turn++);
  const graph = value => Array.isArray(value?.nodes) && Array.isArray(value?.clusters);
  const previous = Worker.prototype.emit;
  Worker.prototype.emit = function (event, data, ...rest) {
    if (event === 'message' && data?.value?.parts instanceof Map) {
      const whole = [...data.value.parts.values()].filter(part => ['"nodes":[', '"clusters":['].every(name => new TextDecoder().decode(part).includes(name)));
      assert.equal(whole.length, 1, 'the whole graph comes over once');
      workerBuf = whole[0].buffer;
    }
    return previous.call(this, event, data, ...rest);
  };
  try {
    JSON.parse = function (...args) {
      const value = parse(...args);
      if (graph(value)) { phases.push(['decode', turn]); decoded = true; later(); }
      return value;
    };
    idx.getRevision = function () {
      if (decoded) { decoded = false; phases.push(['openings', turn]); }
      return revision.call(this);
    };
    JSON.stringify = function (value, ...args) {
      if (graph(value)) { phases.push(['graph', turn]); later(); }
      if (value?.meta?.graphOnDemand === false && value.linkedNotes) phases.push(['corpus', turn]);
      return stringify(value, ...args);
    };
    await buildCorpusScript(dir, { mode: 'graph' });
  } finally {
    JSON.parse = parse;
    JSON.stringify = stringify;
    idx.getRevision = revision;
    Worker.prototype.emit = previous;
  }
  assert.deepEqual(phases, [['decode', 1], ['openings', 1], ['corpus', 2]]);
  console.log('failed: 0');
} finally {
  Worker.prototype.emit = emit;
  await closeNoteIndex(dir);
  releaseArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
