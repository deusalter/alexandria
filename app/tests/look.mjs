#!/usr/bin/env node
// What a line for scripts/look-on-github.mjs asks for, and that the full archive it can look at is taken in whole.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { files, sent } from '../scripts/look-full.mjs';
import { planOf } from '../scripts/look-on-github.mjs';
import { ALL_THEMES, createRunner, startRealServer } from './ui-harness.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), runner = createRunner();
const plan = (line) => planOf(line.split(' '), APP), shots = (p) => p.sheets.flatMap((s) => s.shots), names = (p) => shots(p).map((s) => s.file);

await runner.check('one place is one picture: Mordant, by day, 1280 by 800', () => assert.deepEqual(names(plan('library')), ['library.mordant.day.1280x800.png']));
await runner.check('all is every theme the page loads, each once', () => assert.deepEqual(shots(plan('reader all')).map((s) => s.theme).sort(), [...ALL_THEMES].sort()));
await runner.check('the order of the words does not matter, nor a # before a place', () => assert.deepEqual(names(plan('night 1920x1080 #studio tacet')), names(plan('studio tacet night 1920x1080'))));
await runner.check('places go by the names on the bar, and an address keeps what stands behind it', () => {
  assert.deepEqual(shots(plan('notes agents discoveries #reader/t-a-1?at=t-a-1:4 graph/planet')).map((s) => s.place), ['human-memory', 'agent-memory', 'discovery', 'reader/t-a-1?at=t-a-1:4', 'graph/planet']);
});
await runner.check('a width alone gets a height', () => assert.deepEqual(shots(plan('library 900 1920')).map((s) => s.size), ['900x800', '1920x1080']));
await runner.check('what is not known is said, and nothing is guessed', () => {
  for (const [line, said] of [['libary', /“libary” is no place/], ['graph/moon', /Graphs: graph\/celestial/], ['mordant night', /Which place/], ['library reader studio notes discovery all day night 900 1280 1920', /pictures; 264 at once are the most/]]) assert.throws(() => plan(line), said);
});
await runner.check('two machines share the sheets: each is made once, none is torn, and the graphs do not all go to one', () => {
  const line = 'library reader graph all day night', whole = plan(line), parts = [1, 2].map((n) => plan(`${line} part=${n}/2`)); assert.equal(whole.machines, 2);
  assert.deepEqual(parts.flatMap(names).sort(), names(whole).sort()); assert.equal(new Set(names(whole)).size, 66);
  for (const p of parts) { assert.ok(p.sheets.every((s) => new Set(s.shots.map((x) => x.place + x.light)).size === 1)); assert.equal(shots(p).filter((s) => s.place === 'graph').length, 11); }
});

await runner.check('the full archive: everything in it is taken by the app', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-look-')); let srv;
  try {
    const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: APP, encoding: 'utf8' }); assert.equal(seed.status, 0, seed.stderr);
    await files(dir, APP); srv = await startRealServer({ archiveDir: dir, keepArchive: true });
    assert.deepEqual(await sent(dir, { base: srv.baseUrl, headers: srv.headers }), []);
    const get = async (url) => (await fetch(srv.baseUrl + url, { headers: srv.headers })).json(), { counts } = await get('/api/health');
    assert.ok(counts, 'the app counts what is there'); assert.equal((await get('/api/discoveries')).total, 13); assert.equal((await get('/api/scholar/sources')).sources.length, 4);
    const draft = await get('/api/manuscripts/ms-the-pond-in-winter/draft'); assert.ok(JSON.stringify(draft).length > 20000, 'the draft is long');
  } finally { await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
process.exit(runner.finish() ? 1 : 0);
