#!/usr/bin/env node
// The graph after a change: what no change touched is not worked out again, and it is the graph that would come out if
// everything were. After each change it is compared with the graph of a copy that has never had one.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { closeArchiveIndex, withArchiveIndex } from '../server/archive.mjs';
import { getCachedGraph, loadGraphNodeTexts } from '../server/graph-cache.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';

const args = process.argv.slice(2);
const argNum = (flag, fallback) => {
  const i = args.indexOf(flag);
  if (i >= 0 && args[i + 1] != null) {
    const n = Number(args[i + 1]);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return fallback;
};
const DRIVER_STEPS = argNum('--steps', 200);
const DRIVER_SEED = argNum('--seed', 2102);

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-graph-again-'));
const archive = path.join(root, 'archive');
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
}

await generateSyntheticArchive({ archiveDir: archive, books: 14, chapters: 4, notes: 20, manuscripts: 2, memories: 4, seed: 3, force: true });
const books = await fs.readdir(path.join(archive, 'books'));
const chapter = (b, n) => path.join(archive, 'books', books[b], 'text', `00${n}.json`);
const words = async (b, n) => JSON.parse(await fs.readFile(chapter(b, n), 'utf8')).blocks.map((x) => x.text).join('\n\n');
const note = (name) => path.join(archive, 'memory', 'notes', name);
await fs.mkdir(note('Sea'), { recursive: true });
for (let i = 0; i < 24; i++) await fs.writeFile(note(`${i % 3 ? '' : 'Sea/'}Note ${i}.md`), `# Note ${i}\n\n${await words(i % 14, 1 + (i % 4))}\n\n[[Note ${(i * 7) % 24}]]\n`);

/** Everything the graph says, without where it lies on the page: that follows from how it lay before. */
async function all(dir, shape = null) {
  const g = await getCachedGraph(dir, shape ? { seed: 1, shape } : { seed: 1 });
  const id = (i) => g.nodes[i]?.id ?? i;
  return {
    nodes: g.nodes.map((n) => [n.id, n.label, n.type, n.degree].join(' | ')).sort(),
    edges: g.edges.map((e) => [id(e.source ?? e.a ?? e[0]), id(e.target ?? e.b ?? e[1]), e.kind, e.weight, e.why].join(' | ')).sort(),
    texts: shape ? [] : (await loadGraphNodeTexts(dir, g)).map((t) => JSON.stringify(t)).sort(),
  };
}
let copies = 0;
async function asFromNothing(targetArchive = archive, shape = null) {
  const copy = path.join(root, `copy-${++copies}`);
  await fs.cp(targetArchive, copy, { recursive: true, preserveTimestamps: true, filter: (from) => path.basename(from) !== '.alexandria' });
  try { return await all(copy, shape); } finally { closeArchiveIndex(copy); await fs.rm(copy, { recursive: true, force: true }).catch(() => {}); }
}

// How many notes have been read to find what they have in common with the books.
let read = 0, looked = 0;
const { prepare } = DatabaseSync.prototype;
DatabaseSync.prototype.prepare = function (sql) {
  if (sql.startsWith('SELECT entity_id, content FROM search_docs')) read += sql.split('?').length - 1;
  if (/^SELECT text_id, terms_json FROM graph_terms/.test(sql)) looked += 1;
  return prepare.call(this, sql);
};

const first = await all(archive);
await check('the first graph has ties between books, and between notes and books', async () => {
  assert.ok(first.edges.some((e) => e.startsWith('note:') && e.includes('| echoes |')), 'no note is tied to a book');
  assert.equal(read, 24);
  assert.deepEqual(first, await asFromNothing());
});

const edit = async (file, change) => fs.writeFile(file, change(await fs.readFile(file, 'utf8')));
const json = (file, change) => edit(file, (raw) => { const x = JSON.parse(raw); change(x); return JSON.stringify(x, null, 2); });
const steps = {
  'one note has other words': [1, async () => fs.writeFile(note('Note 1.md'), `# Note 1\n\n${await words(9, 3)}\n`)],
  'nothing but the state of the app changes': [0, async () => fs.writeFile(path.join(archive, 'state.json'), '{"theme":"proof"}')],
  'a note is called otherwise': [1, async () => fs.rename(note('Note 2.md'), note('Sea/Called.md'))],
  'a note is gone': [0, async () => fs.rm(note('Note 4.md'))],
  'a new note': [1, async () => fs.writeFile(note('New.md'), `${await words(5, 2)}\n[[Note 5]]\n`)],
  'a note loses all its ties': [1, async () => fs.writeFile(note('Note 5.md'), 'Nothing.\n')],
  'a chapter of a book has other words': [Infinity, async () => { const other = JSON.parse(await fs.readFile(chapter(7, 1), 'utf8')).blocks; await json(chapter(2, 2), (c) => { c.blocks = other.map((b, i) => ({ ...b, id: `${c.id}:${i + 1}`, n: i + 1 })); }); }],
  'a chapter of a draft has other words': [Infinity, async () => { const ms = path.join(archive, 'manuscripts', (await fs.readdir(path.join(archive, 'manuscripts')))[0]); const md = (await fs.readdir(ms)).find((f) => f.endsWith('.md') && f !== 'README.md'); const said = await words(11, 1); await edit(path.join(ms, md), (raw) => `${raw}\n\n${said}\n`); }],
  'a mark in a book': [0, async () => { const c = JSON.parse(await fs.readFile(chapter(3, 1), 'utf8')); await fs.appendFile(path.join(archive, 'notes', `${books[3]}.jsonl`), `${JSON.stringify({ id: 'a-again', workId: books[3], textId: c.id, target: c.blocks[1].id, kind: 'highlight', date: '2026-01-02', quote: c.blocks[1].text.slice(0, 30), note: '' })}\n`); }],
  'a marked chapter has other words': [Infinity, async () => json(chapter(3, 1), (c) => { c.blocks[1].text = `Before. ${c.blocks[1].text}`; })],
  'a book is gone': [Infinity, async () => fs.rm(path.join(archive, 'books', books[13]), { recursive: true })],
};
for (const [what, [most, change]] of Object.entries(steps)) {
  await check(`${what}: the same graph as from nothing${most === Infinity ? '' : ', and only what changed is looked at'}`, async () => {
    await change();
    await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
    read = looked = 0;
    const now = await all(archive), again = read, books = looked;
    assert.deepEqual(now, await asFromNothing());
    if (most !== Infinity) assert.ok(again <= most, `${again} notes were read again`);
    if (most === 0) assert.equal(books, 0, 'the words of all books were read again');
  });
}

// Mention-specific incremental cases: adding/renaming a mentioned title, heading & alias changes,
// and two/three notes sharing the same title must read only affected notes and match asFromNothing().
await fs.writeFile(note('Note 6.md'), '# Note 6\n\nEarlier we crossed Salt Bridge and met Bramwell near the old Amber Beacon.\n');
await fs.writeFile(note('Note 7.md'), '# Note 7\n\nSurveyors returned to Salt Bridge and checked [[Lantern Alias]] before dark.\n');
await fs.writeFile(note('Note 8.md'), '# Note 8\n\nA courier carried news from Silver Quarry toward Bramwell at dusk.\n');
await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
await all(archive);

const mentionSteps = {
  'adding a note whose title two others mention': [3, async () => fs.writeFile(note('Sea/Salt Bridge.md'), '# Salt Bridge\n\nStone arches over the inlet.\n')],
  'renaming a note and changing its heading': [4, async () => {
    await fs.rm(note('Sea/Salt Bridge.md'));
    await fs.writeFile(note('Sea/Silver Quarry.md'), '# Silver Quarry\n\nLimestone benches above the water.\n');
  }],
  'adding a note with a frontmatter alias linked by another note': [2, async () => fs.writeFile(
    note('Sea/Amber Beacon.md'),
    '---\naliases:\n  - Lantern Alias\n---\n# Amber Beacon\n\nCoastline light.\n',
  )],
  'removing the frontmatter alias while keeping the note': [2, async () => fs.writeFile(
    note('Sea/Amber Beacon.md'),
    '# Amber Beacon\n\nCoastline light.\n',
  )],
  'first note named Bramwell': [3, async () => fs.writeFile(note('Bramwell.md'), '# Bramwell\n\nFirst dossier.\n')],
  // Note 6, Note 8, and the two Bramwell notes' own headings hold "Bramwell" (4 of 27 notes, never all).
  'second note with the same title Bramwell': [4, async () => fs.writeFile(note('Sea/Bramwell.md'), '# Bramwell\n\nSecond dossier.\n')],
  'third note with the same title Bramwell makes the name ambiguous': [3, async () => {
    await fs.mkdir(note('Hills'), { recursive: true });
    await fs.writeFile(note('Hills/Bramwell.md'), '# Bramwell\n\nThird dossier.\n');
  }],
  'deleting the third Bramwell restores the two-target mention': [4, async () => fs.rm(note('Hills/Bramwell.md'))],
  'deleting the second Bramwell drops its ties without reading other notes': [0, async () => fs.rm(note('Sea/Bramwell.md'))],
};

for (const [what, [most, change]] of Object.entries(mentionSteps)) {
  await check(`${what}: matches from nothing and reads at most ${most} notes`, async () => {
    await change();
    await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
    read = looked = 0;
    const now = await all(archive), again = read;
    assert.deepEqual(now, await asFromNothing());
    assert.ok(again <= most, `${again} notes were read again (limit ${most})`);
  });
}

// 1. Folder-cap promotion (3 per folder): losing one of three ties in a folder rescans only that source note
//    and promotes the fourth candidate; holds across restart too.
await check('deleting or renaming one of three ties in a folder promotes the fourth candidate and scans only that note', async () => {
  await fs.mkdir(note('Places'), { recursive: true });
  for (const place of ['Amberfield', 'Brackenmoor', 'Cinderholt', 'Dunwhistle']) {
    await fs.writeFile(note(`Places/${place}.md`), `# ${place}\n\nA coastal hamlet.\n`);
  }
  await fs.writeFile(
    note('Hub.md'),
    '# Hub\n\nWe walked to Amberfield and then to Brackenmoor and then to Cinderholt and then to Dunwhistle in one day.\n',
  );
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  const before = await all(archive);
  assert.deepEqual(before, await asFromNothing());
  const hubMentions = (snap) => snap.edges.filter((e) => e.startsWith('note:Hub.md | note:Places/') && e.includes('| mentions |'));
  assert.equal(hubMentions(before).length, 3, 'Hub starts with three Places ties');
  assert.ok(!hubMentions(before).some((e) => e.includes('| note:Places/Dunwhistle.md |')), 'Dunwhistle starts capped out');

  // Delete Brackenmoor -> Dunwhistle must move up, scanning only Hub (1 note, not all ~30).
  await fs.rm(note('Places/Brackenmoor.md'));
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  read = looked = 0;
  const afterDel = await all(archive), readDel = read;
  assert.deepEqual(afterDel, await asFromNothing());
  assert.equal(hubMentions(afterDel).length, 3, 'Hub must still have three Places ties after deletion');
  assert.ok(hubMentions(afterDel).some((e) => e.includes('| note:Places/Dunwhistle.md |')), 'Dunwhistle must promote into the third slot');
  assert.ok(readDel <= 2, `only Hub should be rescanned (read ${readDel})`);

  // Survives restart without dropping Dunwhistle.
  closeArchiveIndex(archive);
  const afterRestart = await all(archive);
  assert.deepEqual(afterRestart, await asFromNothing());
  assert.ok(hubMentions(afterRestart).some((e) => e.includes('| note:Places/Dunwhistle.md |')));

  // Rename Cinderholt while adding a fifth place -> promotes the next candidate cleanly.
  await fs.writeFile(note('Places/Eelreach.md'), '# Eelreach\n\nFifth hamlet.\n');
  await fs.writeFile(
    note('Hub.md'),
    '# Hub\n\nWe walked to Amberfield and then to Cinderholt and then to Dunwhistle and then to Eelreach in one day.\n',
  );
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  await all(archive);
  await fs.rename(note('Places/Cinderholt.md'), note('Places/Farfen.md'));
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  read = looked = 0;
  const afterRename = await all(archive), readRen = read;
  assert.deepEqual(afterRename, await asFromNothing());
  assert.ok(hubMentions(afterRename).some((e) => e.includes('| note:Places/Eelreach.md |')), 'Eelreach must promote after Cinderholt rename');
  assert.ok(readRen <= 3, `rename promotion should scan only Hub and renamed note (read ${readRen})`);
});

// 2. Non-Latin-1 scripts, NFD/NFC normalization, unspaced Chinese, apostrophes, and hyphens.
await check('names in Czech, Polish, Greek, Cyrillic, Arabic, Hebrew, Chinese, apostrophes, and hyphens tie incrementally as from nothing', async () => {
  await fs.mkdir(note('People'), { recursive: true });
  await fs.mkdir(note('World'), { recursive: true });
  // Write prose notes BEFORE adding the targets so incremental FTS5 / has_cjk lookup must find them.
  await fs.writeFile(
    note('Multilingual-A.md'),
    [
      '# Multilingual A',
      '',
      'Yesterday we met Karel C\u030Capek by the gate, then read Antonín Dvořák and Łukasz Nowak.',
      'Later we discussed Bożena Němcová, Stanisław Lem, O’Connor, and Saint-Exupéry.',
      'In the seminar we compared Σωκράτης in Αθήνα with Достоевский and Пётр.',
    ].join('\n'),
  );
  await fs.writeFile(
    note('Multilingual-B.md'),
    [
      '# Multilingual B',
      '',
      'في المساء سافرنا إلى القاهرة وقرأنا شعر المتنبي طويلا.',
      'בערב ביקרנו ביחד בעיר ירושלים ואמרנו שָׁלוֹם לכולם.',
      '昨天我们在书店读了红楼梦第一章，然后聊起了京都的秋天。',
    ].join('\n'),
  );
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  await all(archive);

  const scriptTargets = [
    ['People/Karel Čapek.md', '# Karel Čapek\n\nCzech writer.\n', 'Multilingual-A.md'],
    // NFD heading/name matched against NFC prose ("Antonín Dvořák") — opposite spelling direction too.
    ['People/Antonín Dvořák.md', '# Antoni\u0301n Dvor\u030Ca\u0301k\n\nComposer.\n', 'Multilingual-A.md'],
    ['People/Łukasz Nowak.md', '# Łukasz Nowak\n\nPolish scholar.\n', 'Multilingual-A.md'],
    ['People/Bożena Němcová.md', '# Bożena Němcová\n\nNovelist.\n', 'Multilingual-A.md'],
    ['People/Stanisław Lem.md', '# Stanisław Lem\n\nSci-fi writer.\n', 'Multilingual-A.md'],
    ["People/O'Connor.md", "# O'Connor\n\nApostrophe name.\n", 'Multilingual-A.md'],
    ['People/Saint-Exupéry.md', '# Saint-Exupéry\n\nHyphenated name.\n', 'Multilingual-A.md'],
    ['World/Σωκράτης.md', '# Σωκράτης\n\nGreek philosopher.\n', 'Multilingual-A.md'],
    ['World/Достоевский.md', '# Достоевский\n\nRussian novelist.\n', 'Multilingual-A.md'],
    ['World/القاهرة.md', '# القاهرة\n\nArabic city.\n', 'Multilingual-B.md'],
    ['World/ירושלים.md', '# ירושלים\n\nHebrew city.\n', 'Multilingual-B.md'],
    ['World/红楼梦.md', '# 红楼梦\n\nChinese novel.\n', 'Multilingual-B.md'],
    ['World/京都.md', '# 京都\n\nJapanese city.\n', 'Multilingual-B.md'],
  ];

  // Add them in small batches so each note stays under MAX_MENTIONS_PER_NOTE (6) and we verify each tie forms!
  for (const [rel, body, expectedSrc] of scriptTargets) {
    await fs.writeFile(note(rel), body);
    await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
    const now = await all(archive);
    assert.deepEqual(now, await asFromNothing(), `mismatch after adding ${rel}`);
    const edge = now.edges.find((e) => e.startsWith(`note:${expectedSrc} | note:${rel} | mentions |`));
    // Multilingual-A has >6 targets in total across People & World, so clear People targets once checked for >3/folder.
    if (expectedSrc === 'Multilingual-B.md' || rel.startsWith('World/')) {
      assert.ok(edge, `expected mention tie from ${expectedSrc} to ${rel}`);
    }
    if (rel === 'People/Karel Čapek.md' || rel === 'People/Antonín Dvořák.md' || rel === 'People/Łukasz Nowak.md') {
      assert.ok(edge, `expected mention tie from ${expectedSrc} to ${rel}`);
    }
    // Remove earlier People targets after verifying so later People targets are not folder-capped at 3.
    if (rel === 'People/Łukasz Nowak.md') {
      await fs.rm(note('People/Karel Čapek.md'));
      await fs.rm(note('People/Antonín Dvořák.md'));
      await fs.rm(note('People/Łukasz Nowak.md'));
      await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
      assert.deepEqual(await all(archive), await asFromNothing(), 'mismatch after clearing first Polish/Czech batch');
    }
    if (rel === "People/O'Connor.md") {
      assert.ok(edge, `expected apostrophe mention tie from ${expectedSrc} to ${rel}`);
      await fs.rm(note('People/Bożena Němcová.md'));
      await fs.rm(note('People/Stanisław Lem.md'));
      await fs.rm(note("People/O'Connor.md"));
      await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
      assert.deepEqual(await all(archive), await asFromNothing());
    }
    if (rel === 'People/Saint-Exupéry.md') {
      assert.ok(edge, `expected hyphen mention tie from ${expectedSrc} to ${rel}`);
    }
  }
});

await check('a name between Japanese, before a footnote figure or behind an emoji ties as soon as its note is there', async () => {
  await fs.mkdir(note('Beside'), { recursive: true });
  await fs.writeFile(note('Beside-Prose.md'), '# Beside prose\n\n私は昨日Waldenを読みました。\n\nWe argued about Thoreau¹ until noon, and I put it in the Field Log afterwards.\n');
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  await all(archive);
  for (const name of ['Walden', 'Thoreau', '✍️ Field Log']) {
    await fs.writeFile(note(`Beside/${name}.md`), `# ${name}\n\nA note.\n`);
    await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
    const now = await all(archive);
    assert.ok(now.edges.find((e) => e.startsWith(`note:Beside-Prose.md | note:Beside/${name}.md | mentions |`)), `no tie to ${name}`);
    assert.deepEqual(now, await asFromNothing(), `mismatch after adding ${name}`);
  }
});

// 3. Reciprocal explicit [[links]] keep deterministic direction after edits and deletions.
await check('reciprocal explicit links keep the same direction as from nothing after edits and folder deletes', async () => {
  await fs.mkdir(note('Recip'), { recursive: true });
  await fs.writeFile(note('Recip/Alpha.md'), '# Alpha\n\nSee [[Beta]].\n');
  await fs.writeFile(note('Recip/Beta.md'), '# Beta\n\nSee [[Alpha]].\n');
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  assert.deepEqual(await all(archive), await asFromNothing());

  // Edit Alpha so its note_links rows are deleted and re-inserted with higher rowid than Beta's.
  await fs.writeFile(note('Recip/Alpha.md'), '# Alpha\n\nEdited text. See [[Beta]].\n');
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  assert.deepEqual(await all(archive), await asFromNothing());

  // Edit Beta too, then delete a sibling folder.
  await fs.mkdir(note('Recip/Tmp'), { recursive: true });
  await fs.writeFile(note('Recip/Tmp/Spare.md'), '# Spare\n\nLinks [[Alpha]] and [[Beta]].\n');
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  assert.deepEqual(await all(archive), await asFromNothing());
  await fs.rm(note('Recip/Tmp'), { recursive: true, force: true });
  await withArchiveIndex(archive, (idx) => idx.sync({ force: true }));
  assert.deepEqual(await all(archive), await asFromNothing());
});

// 4. Seeded random differential driver: after every step (add, edit, rename, move, delete,
//    folder delete, alias, heading, link, book away/back/retitle, folder closed/opened, restart),
//    both standard and Atlas graphs match a fresh build from nothing on a copy.
await check(`random differential driver (${DRIVER_STEPS} steps, seed ${DRIVER_SEED}) matches from nothing after every step`, async () => {
  const fuzzDir = path.join(root, 'fuzz-archive');
  await generateSyntheticArchive({ archiveDir: fuzzDir, books: 2, chapters: 1, notes: 0, manuscripts: 1, memories: 1, seed: 7, force: true });
  const fuzzBookBackup = path.join(root, 'fuzz-book-backup');
  const fuzzBooks = (await fs.readdir(path.join(fuzzDir, 'books'))).sort();
  const removableBook = fuzzBooks[fuzzBooks.length - 1];
  let bookRemoved = false;
  let closedFolder = false;

  // Mulberry32 PRNG for deterministic sequences across platforms.
  let s = DRIVER_SEED >>> 0;
  const rng = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  const folders = ['', 'Places', 'Places/North', 'People', 'Private'];
  const titlePool = [
    'Amberfield', 'Brackenmoor', 'Cinderholt', 'Dunwhistle', 'Eelreach',
    'Karel Čapek', 'Antonín Dvořák', 'Łukasz Nowak', 'Bożena Němcová', 'Stanisław Lem',
    'Salt Bridge', 'Silver Quarry', 'River', 'Stone',
    "O'Connor", 'Saint-Exupéry', 'Σωκράτης', 'Достоевский', 'القاهرة', 'ירושלים', '红楼梦', '京都',
  ];
  const aliasPool = ['Lantern Alias', 'Beacon Alias', 'Harbour Alias', 'Čapek Alias'];
  const fNote = (rel) => path.join(fuzzDir, 'memory', 'notes', rel);
  for (const f of folders) if (f) await fs.mkdir(fNote(f), { recursive: true });

  const liveNotes = new Map(); // rel -> { title, aliases }
  let seq = 0;
  const makeBody = (title, aliases) => {
    const fm = aliases.length ? `---\naliases:\n${aliases.map((a) => `  - ${a}`).join('\n')}\n---\n` : '';
    const mentionCount = 1 + Math.floor(rng() * 5);
    const mentions = [];
    for (let i = 0; i < mentionCount; i++) mentions.push(pick(titlePool));
    const links = [];
    if (liveNotes.size > 0 && rng() < 0.55) {
      const targetRel = pick([...liveNotes.keys()]);
      const targetInfo = liveNotes.get(targetRel);
      const linkTarget = (targetInfo.aliases.length && rng() < 0.35)
        ? pick(targetInfo.aliases)
        : (rng() < 0.5 ? path.posix.basename(targetRel, '.md') : targetInfo.title);
      links.push(`[[${linkTarget}]]`);
    }
    const prose = `In the morning we visited ${mentions.join(' and then ')} before dusk. ${links.join(' ')} 昨天我们读了红楼梦并谈到京都。`;
    return `${fm}# ${title}\n\n${prose}\n`;
  };

  // Seed 14 initial notes including duplicates and multilingual titles.
  for (let i = 0; i < 14; i++) {
    const folder = pick(folders);
    const base = pick(titlePool);
    const stem = `${base}${rng() < 0.35 ? '' : ` ${++seq}`}`;
    const rel = folder ? `${folder}/${stem}.md` : `${stem}.md`;
    if (liveNotes.has(rel)) continue;
    const aliases = rng() < 0.25 ? [pick(aliasPool)] : [];
    await fs.writeFile(fNote(rel), makeBody(base, aliases));
    liveNotes.set(rel, { title: base, aliases });
  }
  await withArchiveIndex(fuzzDir, (idx) => idx.sync({ force: true }));
  assert.deepEqual(await all(fuzzDir), await asFromNothing(fuzzDir), 'fuzz initial standard graph mismatch');
  assert.deepEqual(await all(fuzzDir, 'atlas'), await asFromNothing(fuzzDir, 'atlas'), 'fuzz initial atlas graph mismatch');

  const ops = ['add', 'edit', 'rename', 'move', 'delete', 'alias', 'heading', 'link', 'book', 'privacy', 'restart'];
  for (let step = 1; step <= DRIVER_STEPS; step++) {
    const op = pick(ops);
    const keys = [...liveNotes.keys()];
    if (op === 'add' || keys.length < 5) {
      const folder = pick(folders);
      await fs.mkdir(fNote(folder), { recursive: true });
      const title = pick(titlePool);
      const stem = rng() < 0.5 ? title : `${title} ${++seq}`;
      const rel = folder ? `${folder}/${stem}.md` : `${stem}.md`;
      if (!liveNotes.has(rel)) {
        const aliases = rng() < 0.25 ? [pick(aliasPool)] : [];
        await fs.writeFile(fNote(rel), makeBody(title, aliases));
        liveNotes.set(rel, { title, aliases });
      }
    } else if (op === 'edit') {
      const rel = pick(keys);
      const info = liveNotes.get(rel);
      await fs.writeFile(fNote(rel), makeBody(info.title, info.aliases));
    } else if (op === 'rename') {
      const rel = pick(keys);
      const info = liveNotes.get(rel);
      const dirPart = path.posix.dirname(rel);
      const newTitle = pick(titlePool);
      const newStem = rng() < 0.5 ? newTitle : `${newTitle} ${++seq}`;
      const nextRel = dirPart === '.' ? `${newStem}.md` : `${dirPart}/${newStem}.md`;
      if (!liveNotes.has(nextRel) && nextRel.toLowerCase() !== rel.toLowerCase()) {
        await fs.rename(fNote(rel), fNote(nextRel));
        liveNotes.delete(rel);
        liveNotes.set(nextRel, { title: newTitle, aliases: info.aliases });
        if (rng() < 0.6) await fs.writeFile(fNote(nextRel), makeBody(newTitle, info.aliases));
      }
    } else if (op === 'move') {
      const rel = pick(keys);
      const info = liveNotes.get(rel);
      const folder = pick(folders);
      await fs.mkdir(fNote(folder), { recursive: true });
      const base = path.posix.basename(rel);
      const nextRel = folder ? `${folder}/${base}` : base;
      if (!liveNotes.has(nextRel) && nextRel.toLowerCase() !== rel.toLowerCase()) {
        await fs.rename(fNote(rel), fNote(nextRel));
        liveNotes.delete(rel);
        liveNotes.set(nextRel, info);
      }
    } else if (op === 'delete' && keys.length > 6) {
      const rel = pick(keys);
      await fs.rm(fNote(rel), { force: true });
      liveNotes.delete(rel);
    } else if (op === 'alias') {
      const rel = pick(keys);
      const info = liveNotes.get(rel);
      info.aliases = info.aliases.length ? [] : [pick(aliasPool)];
      await fs.writeFile(fNote(rel), makeBody(info.title, info.aliases));
    } else if (op === 'heading') {
      const rel = pick(keys);
      const info = liveNotes.get(rel);
      info.title = pick(titlePool);
      await fs.writeFile(fNote(rel), makeBody(info.title, info.aliases));
    } else if (op === 'link' && keys.length >= 2) {
      const rel = pick(keys);
      const other = pick(keys.filter((k) => k !== rel));
      const info = liveNotes.get(rel);
      const targetStem = path.posix.basename(other, '.md');
      const cur = await fs.readFile(fNote(rel), 'utf8');
      const nextBody = cur.includes(`[[${targetStem}]]`)
        ? cur.replaceAll(`[[${targetStem}]]`, targetStem)
        : `${cur}\nLinked [[${targetStem}]].\n`;
      await fs.writeFile(fNote(rel), nextBody);
      liveNotes.set(rel, info);
    } else if (op === 'book') {
      const bookPath = path.join(fuzzDir, 'books', removableBook);
      if (!bookRemoved) {
        await fs.cp(bookPath, fuzzBookBackup, { recursive: true });
        await fs.rm(bookPath, { recursive: true, force: true });
        bookRemoved = true;
      } else if (rng() < 0.5) {
        await fs.cp(fuzzBookBackup, bookPath, { recursive: true });
        await fs.rm(fuzzBookBackup, { recursive: true, force: true });
        bookRemoved = false;
      } else {
        await fs.cp(fuzzBookBackup, bookPath, { recursive: true });
        await fs.rm(fuzzBookBackup, { recursive: true, force: true });
        const metaPath = path.join(bookPath, 'meta.json');
        await json(metaPath, (m) => { m.title = `Retitled ${pick(titlePool)}`; m.short = m.title; });
        bookRemoved = false;
      }
    } else if (op === 'privacy') {
      closedFolder = !closedFolder;
      await setExclusion(fuzzDir, 'note-folder:Private', closedFolder, { label: 'Private' });
    } else if (op === 'restart') {
      closeArchiveIndex(fuzzDir);
    }

    await withArchiveIndex(fuzzDir, (idx) => idx.sync({ force: true }));
    const shape = step % 2 === 0 ? 'atlas' : null;
    const liveSnap = await all(fuzzDir, shape);
    const freshSnap = await asFromNothing(fuzzDir, shape);
    assert.deepEqual(liveSnap, freshSnap, `step ${step} (${op}, shape=${shape || 'default'}) differed from fresh build`);
  }
  closeArchiveIndex(fuzzDir);
});

closeArchiveIndex(archive);
await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
