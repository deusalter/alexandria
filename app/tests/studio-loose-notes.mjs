// Loose project notes are grouped by what they are (People, Places, Plot, History)
// on the Studio dashboard and in the Studio Notes drawer, without moving any file on disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { classifyLooseNote, parseLooseKey } from '../ui/studio/loose-groups.js';
import { planningIndex } from '../ui/studio/table-notes.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-loose-notes-'));
const servers = [];
let failed = 0;

const check = async (name, fn) => {
  try { await fn(); console.log('PASS: ' + name); }
  catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.message).replace(/\s+/g, ' ')); }
};

await check('classifyLooseNote sorts loose person, place, plot, and history notes while leaving unrelated notes alone', () => {
  equal(classifyLooseNote({ title: 'Ines Duarte', opening: 'Thirty-four, harbour pilot and sister of the innkeeper. She keeps the salt ledger.' }), 'people', 'person by name and bio');
  equal(classifyLooseNote({ title: 'Captain Hale', opening: 'Fifty-two, retired pilot who remembers every shoal.' }), 'people', 'person by honorific title');
  equal(classifyLooseNote({ title: 'Porto Vale', opening: 'A walled harbour town on the northern coast, built into the salt cliffs.' }), 'places', 'place by name and geography');
  equal(classifyLooseNote({ title: 'The Ending', opening: 'In the final scene the ship returns without a light and Ines leaves the quay.' }), 'plot', 'ending is plot');
  equal(classifyLooseNote({ title: 'The 1842 Flood', opening: 'Forty years before the story begins, the winter storm broke the old sea wall in 1842.' }), 'history', 'flood timeline is history');
  equal(classifyLooseNote({ title: 'Maren', opening: 'Quiet and stubborn.', frontmatter: { type: 'character' } }), 'people', 'frontmatter type character');
  equal(classifyLooseNote({ title: 'North Slip', opening: 'Wooden steps.', tags: ['world/location'] }), 'places', 'tag location');
  equal(classifyLooseNote({ title: 'Act Three Beats', opening: 'Everything turns here.' }), 'plot', 'title beats');
  equal(classifyLooseNote({ title: 'Harbour Timeline', opening: 'Events from the founding to the storm.' }), 'history', 'title timeline');
  equal(classifyLooseNote({ title: 'Reyes', opening: 'Brief jottings.' }, { cast: { people: new Set(['reyes']), places: new Set() } }), 'people', 'cast match for person');
  equal(classifyLooseNote({ title: 'The Marigold', opening: 'Brief jottings.' }, { cast: { people: new Set(), places: new Set(['marigold']) } }), 'places', 'cast match for place');
  equal(classifyLooseNote({ title: 'Reading List', opening: 'Books to borrow next week.' }), null, 'unrelated stays unclassified');
});

await check('planningIndex groups root-loose notes into People, Places, Plot, History without touching subfolder notes', () => {
  const rows = [
    { path: 'Salt Road/Ines Duarte.md', folder: 'Salt Road', title: 'Ines Duarte', opening: 'Thirty-four, harbour pilot and sister of the innkeeper.', words: 24, mtime_ms: 500 },
    { path: 'Salt Road/Porto Vale.md', folder: 'Salt Road', title: 'Porto Vale', opening: 'A walled harbour town on the northern coast.', words: 18, mtime_ms: 400 },
    { path: 'Salt Road/The Ending.md', folder: 'Salt Road', title: 'The Ending', opening: 'In the final scene the ship returns without a light.', words: 19, mtime_ms: 300 },
    { path: 'Salt Road/Harbour Timeline.md', folder: 'Salt Road', title: 'Harbour Timeline', opening: 'Forty years before the story begins in 1842.', words: 16, mtime_ms: 200 },
    { path: 'Salt Road/Reading List.md', folder: 'Salt Road', title: 'Reading List', opening: 'Books to borrow from the library.', words: 10, mtime_ms: 100 },
    { path: 'Salt Road/Research/Tides.md', folder: 'Salt Road/Research', title: 'Tides', opening: 'Spring and neap tables for the coast.', words: 30, mtime_ms: 600 },
  ];
  const { groups } = planningIndex(rows, ['Salt Road']);
  const labels = groups.map((g) => g.label || g.path.split('/').pop()).sort();
  equal(labels, ['History', 'People', 'Places', 'Plot', 'Research', 'Salt Road'], 'each loose kind gets its own group, subfolder and unmatched stay put');
  equal(groups.find((g) => g.label === 'People').notes.map((n) => n.path), ['Salt Road/Ines Duarte.md'], 'people group keeps real path');
  equal(groups.find((g) => g.label === 'Plot').notes.map((n) => n.path), ['Salt Road/The Ending.md'], 'plot group keeps real path');
});

await check('/api/studio/notes groups loose project notes virtually and leaves every file unmoved on disk', async () => {
  const dir = fs.mkdtempSync(path.join(root, 'arc-'));
  await ensureArchiveLayout(dir);
  const msId = 'ms-salt-road';
  const msDir = path.join(dir, 'manuscripts', msId);
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: msId,
    title: 'The Salt Road',
    kind: 'novel',
    chapters: [{ id: `${msId}/01`, n: 1, title: 'Low Water', file: '01-low-water.md' }],
  }));
  fs.writeFileSync(path.join(msDir, '01-low-water.md'), 'Ines watched the tide from Porto Vale.');
  fs.writeFileSync(path.join(msDir, 'belongs.json'), JSON.stringify({ folders: ['The Salt Road'] }));

  const notesDir = path.join(dir, 'memory', 'notes', 'The Salt Road');
  fs.mkdirSync(notesDir, { recursive: true });
  const files = {
    'Ines Duarte.md': '# Ines Duarte\n\nThirty-four, harbour pilot and sister of the innkeeper. She keeps the ledger.\n',
    'Porto Vale.md': '# Porto Vale\n\nA walled harbour town on the northern coast, built into the salt cliffs.\n',
    'The Ending.md': '# The Ending\n\nIn the final scene the ship returns without a light.\n',
    'The 1842 Flood.md': '# The 1842 Flood\n\nForty years before the story begins, the winter storm broke the old sea wall in 1842.\n',
    'Reading List.md': '# Reading List\n\nBooks to borrow from the library.\n',
  };
  for (const [name, body] of Object.entries(files)) {
    fs.writeFileSync(path.join(notesDir, name), body);
  }
  const beforeDisk = fs.readdirSync(notesDir).sort();

  const srv = await startServer({ archiveDir: dir, port: 0 });
  servers.push(srv);
  const { port } = srv.server?.address?.() || srv.address?.() || srv;
  const base = `http://127.0.0.1:${port}`;
  const headers = { 'content-type': 'application/json', ...(srv.token ? { authorization: 'Bearer ' + srv.token } : {}) };
  await fetch(`${base}/api/notes/tree?sync=1`, { headers });

  const summary = await (await fetch(`${base}/api/studio/notes`, {
    method: 'POST', headers, body: JSON.stringify({ id: msId }),
  })).json();

  const labels = summary.folders.map((f) => parseLooseKey(f.folder)?.label || f.folder).sort();
  equal(labels, ['History', 'People', 'Places', 'Plot', 'The Salt Road'], 'drawer summary has virtual groups plus unmatched root');

  const plotKey = summary.folders.find((f) => parseLooseKey(f.folder)?.kind === 'plot')?.folder;
  ok(plotKey, 'plot virtual folder key exists');
  const plotRes = await (await fetch(`${base}/api/studio/notes`, {
    method: 'POST', headers, body: JSON.stringify({ id: msId, folder: plotKey }),
  })).json();
  equal(plotRes.notes.map((n) => n.path), ['The Salt Road/The Ending.md'], 'opening Plot group returns the real note path');

  const dash = await (await fetch(`${base}/api/studio/notes`, {
    method: 'POST', headers, body: JSON.stringify({ id: msId, find: true, dashboard: true }),
  })).json();
  const byTitle = Object.fromEntries(dash.notes.map((n) => [n.title, n.looseKind || null]).sort(([a], [b]) => a.localeCompare(b)));
  equal(byTitle, {
    'Ines Duarte': 'people',
    'Porto Vale': 'places',
    'Reading List': null,
    'The 1842 Flood': 'history',
    'The Ending': 'plot',
  }, 'dashboard payload includes looseKind for root-loose notes');

  equal(fs.readdirSync(notesDir).sort(), beforeDisk, 'no files were moved or added on disk');
});

for (const s of servers) await (s.close?.() || s.stop?.());
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
