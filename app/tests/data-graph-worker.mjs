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
  // get a turn after the worker result is cached, after node texts and
  // linked notes finish hydrating, and after the graph source is built
  // before stringifying the corpus JSON — and the precomputed graph
  // bytes are reused without re-stringifying.
  clear();
  const { parse, stringify } = JSON;
  const bufFrom = Buffer.from;
  const phases = [];
  let turn = 0, workerBuf = null;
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
    Buffer.from = function (arg, ...rest) {
      if (workerBuf && arg === workerBuf) { workerBuf = null; phases.push(['built', turn]); later(); }
      return bufFrom.call(this, arg, ...rest);
    };
    JSON.parse = function (...args) {
      const value = parse(...args);
      if (graph(value)) phases.push(['decode', turn]);
      return value;
    };
    JSON.stringify = function (value, ...args) {
      if (graph(value)) phases.push(['graph', turn]);
      if (Array.isArray(value) && value[0] && typeof value[0] === 'object' && '_blocksLoaded' in value[0]) {
        phases.push(['hydrated', turn]);
        later();
      }
      if (typeof value === 'string' && value.startsWith('{"') && value.includes('"nodes":[') && value.includes('"clusters":[')) {
        phases.push(['embed', turn]);
        later();
      }
      if (value?.meta?.graphOnDemand === false && value.linkedNotes) phases.push(['corpus', turn]);
      return stringify(value, ...args);
    };
    await buildCorpusScript(dir, { mode: 'graph' });
  } finally {
    Buffer.from = bufFrom;
    JSON.parse = parse;
    JSON.stringify = stringify;
    Worker.prototype.emit = previous;
  }
  assert.deepEqual(phases, [['built', 0], ['decode', 1], ['hydrated', 1], ['embed', 2], ['corpus', 3]]);
  console.log('failed: 0');
} finally {
  Worker.prototype.emit = emit;
  await closeNoteIndex(dir);
  releaseArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
