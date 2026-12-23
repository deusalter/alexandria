#!/usr/bin/env node
// What a line for scripts/look-on-github.mjs asks for, and that the full archive it can look at is taken in whole.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { files, sent } from '../scripts/look-full.mjs';
import { planOf, takeOver } from '../scripts/look-on-github.mjs';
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
  for (const [line, said] of [['libary', /“libary” is no place/], ['library.png', /is no place/], ['graph?planet', /Graphs: /], ['library 000x000', /is no place/], ['library part=1/2.5', /like part=1\/2/], ['library part=1/2/3', /like part=1\/2/], ['library do=../else.mjs', /a file in app/], ['library do=C:\\x.mjs', /a file in app/], ['graph/moon', /Graphs: graph\/celestial/], ['mordant night', /Which place/], ['library reader studio notes discovery all day night 900 1280 1920', /pictures; 264 at once are the most/]]) assert.throws(() => plan(line), said);
});
await runner.check('addresses that are alike, or alike for a long way, have a picture each', () => {
  const long = 'reader/t-walden-and-on-the-duty-of-civil-disobedience-1?at=t-walden-and-on-the-duty-of-civil-disobedience-1', all = names(plan(`${long}:4 ${long}:9 reader/a/b reader/a-b reader/A-B`)).map((f) => f.toLowerCase());
  assert.equal(new Set(all).size, 5, all.join(' '));
});
await runner.check('a script is meant the same however its path is written', () => { for (const x of ['tests/look.mjs', './tests/look.mjs', 'app/tests/look.mjs', 'tests\\look.mjs']) assert.equal(plan(`library do=${x}`).script, 'tests/look.mjs'); });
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
const box = () => fs.mkdtempSync(path.join(os.tmpdir(), 'alex-look-')), gone = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
await runner.check('of a download only pictures are taken over, and only its own sheets are named', () => {
  const from = box(), to = box();
  try {
    const part = path.join(from, 'pictures-1'); fs.mkdirSync(path.join(part, 'folder.png'), { recursive: true });
    for (const [name, words] of [['library.png', 'picture'], ['sheet-10.png', 's'], ['sheet-2.png', 's'], ['package.json', '{}'], ['.npmrc', 'x'], ['said.txt', 'ok \u001b[31mlibrary\u0007\n1 of 1']]) fs.writeFileSync(path.join(part, name), words);
    fs.writeFileSync(path.join(to, 'sheet-1.png'), 'an earlier one'); fs.writeFileSync(path.join(to, 'package.json'), 'mine');
    assert.deepEqual(takeOver(from, to), { sheets: ['sheet-2.png', 'sheet-10.png'], said: ['ok [31mlibrary\n1 of 1'] });
    assert.deepEqual(fs.readdirSync(to).sort(), ['library.png', 'package.json', 'sheet-1.png', 'sheet-10.png', 'sheet-2.png']); assert.equal(fs.readFileSync(path.join(to, 'package.json'), 'utf8'), 'mine');
  } finally { gone(from); gone(to); }
});

const draw = (...line) => new Promise((done) => { let said = ''; const p = spawn(process.execPath, ['scripts/look.mjs', ...line], { cwd: APP }); for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; }); p.on('close', (code) => done({ code, said })); });
await runner.check('a line without a script is drawn, over one app for all of it, with a sheet', async () => {
  const to = box();
  try { const { code, said } = await draw('library', 'settings', 'empty', `out=${to}`); assert.equal(code, 0, said); assert.match(said, /2 of 2 pictures/); assert.deepEqual(fs.readdirSync(to).sort(), ['library.mordant.day.1280x800.empty.png', 'said.txt', 'settings.mordant.day.1280x800.empty.png', 'sheet-1.png']); } finally { gone(to); }
});
await runner.check('one picture that fails does not take the others with it, and every failure is said', async () => {
  const one = box(), two = box(), file = path.join(two, 'a-file'); fs.writeFileSync(file, '');
  try {
    const [once, none, onFile] = await Promise.all([draw('library', 'settings', 'empty', 'do=tests/helpers/look-once.mjs', `out=${one}`), draw('library', 'empty', 'do=tests/helpers/not-there.mjs', `out=${two}`), draw('library', 'empty', `out=${file}`)]);
    const said = fs.readFileSync(path.join(one, 'said.txt'), 'utf8'), made = fs.readdirSync(one).filter((f) => /^(library|settings)/.test(f));
    assert.equal(once.code, 1, once.said); assert.match(said, /FAIL [^]*nothing was prepared/); assert.match(said, /1 of 2 pictures/); assert.equal(made.length, 3, made.join(' ')); assert.ok(made.some((f) => f.endsWith('.a-b.png')) && made.some((f) => f.endsWith('.a-b-2.png')), made.join(' '));
    assert.equal(none.code, 1); assert.match(fs.readFileSync(path.join(two, 'said.txt'), 'utf8'), /FAIL .*not-there/);
    assert.equal(onFile.code, 2); assert.match(onFile.said, /is a file, not a folder/);
  } finally { gone(one); gone(two); }
});
process.exit(runner.finish() ? 1 : 0);
