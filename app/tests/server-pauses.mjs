// Run alone on GitHub with node tests/run.mjs server-pauses.
// The desktop shares the server's event loop. A long request can be fine,
// but a long uninterrupted part of one makes the whole window stand still.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { wordCount, contentRevision } from '../server/fs-atomic.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-pauses-'));
const dir = path.join(root, 'archive'), vaultPath = path.join(root, 'vault');
const bring = { vaultPath, folders: [{ path: 'Coast', action: 'notes' }] };
const notes = path.join(dir, 'memory', 'notes');
const ms = 'manuscripts/ms-estuary', first = 'Estuary/Day 0/Station20.md';
const novel = path.join(dir, ms), chapter = path.join(novel, '01.md');
const order = Array.from({ length: 30 }, (_, i) => ({ n: i + 1, title: 'Tide ' + (i + 1) }));
const file = i => 'Station' + i + '.md';
const savedChapter = () => path.join(novel, JSON.parse(read(path.join(novel, 'manuscript.json'))).chapters.find(c => c.n === 1).file);
const read = at => fs.readFileSync(at, 'utf8');
const put = (at, words) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, words); };

async function fixture() {
  await generateSyntheticArchive({ archiveDir: dir, books: 500, notes: 0, manuscripts: 0, seed: 1 });
  const work = fs.readdirSync(path.join(dir, 'books')).find(w => w.startsWith('w-'));
  const book = JSON.parse(read(path.join(dir, 'books', work, 'meta.json')));
  const names = ['Coast', 'Estuary', ...Array.from({ length: 88 }, (_, i) => 'Port ' + i)];
  const folders = [...Array.from({ length: 86 }, (_, i) => 'Estuary/Day ' + i),
    ...names.slice(2), ...Array.from({ length: 154 }, (_, i) => names[2 + i % 88] + '/Watch ' + i)];
  const pool = 'I remember the day at sea when the tide came in at noon and lifted every small boat off the sand a pale tern circled the outer pier when we came home from our walk along the cliffs the lighthouse shone again across the water'.split(' ');
  // Each link names a different note. One unusually large note, the rest
  // spread over the remaining folders. Count the links and quotes too.
  let left = 9000000;
  for (let i = 0; i < 4000; i++) {
    const big = i === 20;
    const reserve = i < 20 ? 1 : 0;
    const n = big ? 48000 : Math.floor((left - reserve * 48000) / (4000 - i - reserve));
    let words = Array.from({ length: n - 2 }, (_, j) => pool[(i + j + Math.floor(j / 17)) % pool.length] +
      (j % 80 === 79 ? '.\n\n' : ' ')).join('');
    if (i % 7 === 0) words = '> ' + words.slice(words.indexOf(' ') + 1);
    words += '[[Station' + ((i + 1) % 4000) + ']] [[Station' + ((i + 31) % 4000) + ']]';
    if (big) {
      const gap = 280 * 1024 - Buffer.byteLength(words);
      assert.ok(gap >= 0 && gap < n * 2);
      let bytes = gap;
      words = words.replace(/\b[a-z]+\b/g, w => {
        const extra = Math.min(2, bytes);
        bytes -= extra;
        return w + 's'.repeat(extra);
      });
      assert.equal(Buffer.byteLength(words), 280 * 1024);
    }
    left -= wordCount(words);
    put(i < 20 ? path.join(vaultPath, 'Coast', file(i)) : path.join(notes, folders[(i - 20) % folders.length], file(i)), words);
  }
  assert.equal(left, 0);
  const chapters = order.map(c => ({ ...c, file: String(c.n).padStart(2, '0') + '.md', words: 10000 }));
  put(path.join(novel, 'manuscript.json'), JSON.stringify({ id: 'ms-estuary', title: 'Estuary', kind: 'novel', chapters, words: 300000 }));
  for (const c of chapters) put(path.join(novel, c.file), 'The lighthouse shone across the water until the morning tide.\n\n'.repeat(1000));
  const report = await importObsidianVault(dir, bring);
  assert.equal(report.copied, 20);
  await closeNoteIndex(dir);
  // The import established an identity for the later 20-note update. Do
  // not let it leave a warm note index for the very first launch.
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(dir, '.alexandria', 'notes.db' + suffix), { force: true });
  const entries = fs.readdirSync(notes, { recursive: true, withFileTypes: true });
  assert.equal(entries.filter(e => e.isDirectory()).length, 330);
  assert.equal(entries.filter(e => e.isFile()).length, 4000);
  for (let i = 0; i < 20; i++) fs.appendFileSync(path.join(vaultPath, 'Coast', file(i)), '\n\nAnother tide.');
  return { work, text: book.textIds[0] };
}

// Goal for every operation on the desktop: 200 ms. Give shared runners
// twice that. Only these measured overruns on the current release have
// temporary higher limits. Lower them as the work leaves the main thread.
const limits = new Map([
  ['GET /api/discoveries/near', 500],
]);
const failures = [];
function row(label, pause, elapsed, bytes = 0) {
  const slow = pause > (limits.get(label) ?? 400);
  console.log((slow ? 'SLOW' : 'time') + ' ' + [pause, elapsed, bytes].map(x => String(Math.round(x)).padStart(9)).join(' ') + ' ' + label);
  if (slow) failures.push(label);
}

async function run({ work, text }, cold) {
  const start = performance.now();
  const child = fork(new URL('./helpers/pause-clock.mjs', import.meta.url), [dir]);
  const exit = once(child, 'exit').then(([code]) => code);
  async function clock(message) {
    const answer = once(child, 'message');
    if (message) child.send(message);
    const reply = await Promise.race([answer, exit]);
    assert.ok(Array.isArray(reply), 'server exited ' + reply);
    return reply[0];
  }
  let finished = false;
  try {
    const { base, token, pause } = await clock();
    row(cold ? 'first start' : 'reopen', pause, performance.now() - start);
    const listening = performance.now();
    const ready = await clock('index');
    row(cold ? 'first index' : 'warm index', ready.pause, performance.now() - listening);
    if (cold) { finished = true; return; }
    async function request(url, method = 'GET', data) {
      const label = method + ' /api/' + url;
      const at = performance.now();
      const response = await fetch(base + '/api/' + url, {
        method, headers: { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const body = await response.text();
      const elapsed = performance.now() - at;
      const answer = await clock(method !== 'GET' ? 'mutation' : url === 'discoveries/near' ? 'discovery' : 'sample');
      row(label, answer.pause, elapsed, Buffer.byteLength(body));
      if (!response.ok) {
        failures.push(label);
        console.log('HTTP', response.status, label, body.slice(0, 160));
      }
      return body;
    }
    const query = '?path=' + encodeURIComponent(first);
    // Requests from a linked library, reading a chapter, Studio Home, a
    // note, Discovery, the graph and Search. No browser or agent runs here.
    for (const url of [
      'start.js', 'corpus.js?mode=lean', 'state', 'health', 'import', 'import/highlights/waiting',
      'compositions', 'proposals?status=accepted', 'sync/status', 'sync/conflicts', 'archive/check',
      'works/' + work + '/texts', 'texts/' + text, 'notes/quoting?textId=' + text,
      ...['draft', 'plans', 'people', 'people?now=1', 'people/notes', 'suggestions', 'disagreements', 'belongs', 'asked', 'days', 'versions'].map(p => ms + '/' + p),
      'studio/projects', 'notes/list?limit=5000', 'notes/tree?folder=', 'notes/list?folder=&recursive=false&sort=name&limit=5000',
      'templates?kind=day', 'notes/list?sort=updated&limit=8',
      ...(fs.existsSync(new URL('../server/agents/project-rules.mjs', import.meta.url)) ? ['project-rules?folder=&summary=1'] : []),
      'notes/tree?folder=Estuary', 'notes/list?folder=Estuary&sort=updated&limit=200',
      ...['file', 'links', 'backlinks', 'mentions', 'days', 'passages'].map(p => 'notes/' + p + query),
      'notes/chapters' + query, 'novel-of' + query, 'notes/resolve?target=Station20',
      'notes/trash', 'templates/trash', 'trash', 'backup/settings', 'starters',
      'scholar/returns', 'sources', 'styles', 'scholar/projects', 'scholar/quotations',
      'morning', 'privacy/exclusions', 'privacy/outbound', 'reading/sessions', 'words', 'conversations', 'agent-memory',
      'notes/rows', 'notes/privacy', 'notes/tags', 'notes/tasks', 'notes/cast?folder=Estuary',
      'discoveries?limit=200', 'notes/tree?sync=0&includeAttachments=false&forAgents=1&folder=',
      'discoveries/settings', 'scholar/for-search', 'agents', 'proposals', 'errands', 'discoveries/near',
      'graph', 'graph?notesLimit=1', 'graph/timeline', 'corpus.js?mode=graph',
      'search?kind=passage&limit=60&offset=0&q=the&near=the', 'search?kind=plan&limit=20&q=the',
      'texts?limit=100&q=the', 'notes/list?limit=100&q=the&near=1',
      'search/places?work=' + work + '&q=the',
      'notes/list?limit=100&q=I+remember&near=1', 'notes/list?limit=100&q=the+day+at&near=1',
    ]) await request(url);

    await request('answers/left', 'POST', {});
    await request('studio/notes', 'POST', { id: 'ms-estuary', title: 'Tide', haystack: read(chapter) });
    const old = read(path.join(notes, first)), content = old + '\n\nLow water.';
    await request('notes/file', 'PUT', { path: first, expectedRev: contentRevision(old), content });
    assert.ok(read(path.join(notes, first)) === content);
    const before = read(chapter), after = before + 'Evening.';
    await request(ms + '/draft', 'PUT', { order, texts: { '01': after }, base: { '01': contentRevision(before) } });
    assert.ok(read(savedChapter()) === after);
    const moved = await request('notes/import/obsidian/run', 'POST', bring);
    assert.equal(JSON.parse(moved).report?.updated, 20);
    const { snapshot } = JSON.parse(await request('history/snapshot', 'POST', { name: 'After the tide' }));
    assert.ok(snapshot?.id);
    await request('history/days');
    await request('history/days/' + encodeURIComponent(snapshot.id));
    await request('history/page?path=' + encodeURIComponent('memory/notes/' + first));
    await request('history/cut?q=the');
    assert.ok(read(path.join(notes, first)) === content && read(savedChapter()) === after);
    finished = true;
  } finally {
    if (child.connected) child.send('close');
    const code = await exit;
    if (finished) assert.equal(code, 0);
  }
}
try {
  const fixtureIds = await fixture();
  console.log('      pause ms  reply ms     bytes operation');
  await run(fixtureIds, true);
  await run(fixtureIds, false);
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
for (const label of failures) console.log('FAIL', label);
console.log('failed:', failures.length);
process.exitCode = failures.length ? 1 : 0;
