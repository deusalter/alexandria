#!/usr/bin/env node
// A novel that goes on in both places: chapters get other numbers, names and folders in the vault, and another order and
// new neighbours here. After a second move each chapter is there once, with what you did to it. The vaults are made here.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { appendManifestJournal, readManifest } from '../server/notes/obsidian-scan.mjs';
import { dryRunObsidianVault, importObsidianVault, movedChapter } from '../server/notes/obsidian.mjs';
import { readPrivacyDoc, setEntityAgentAccess } from '../server/notes/privacy.mjs';

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-chapters-moved-'));
const archives = [];
const WORDS = 'tide lamp rope salt winter harbour letter window mother stair bread engine silence copper field orchard ledger candle bridge river'.split(' ');
/** Ninety words that begin with the name of the chapter, and are no other chapter's. */
const words = (name) => {
  let n = [...name].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7);
  return `${name} begins. ${Array.from({ length: 90 }, () => WORDS[((n = (n * 1103515245 + 12345) >>> 0) >>> 16) % WORDS.length]).join(' ')}.\n`;
};
const FIVE = ['Arrival', 'Boat', 'Fog', 'Bell', 'End'];
const named = (list) => Object.fromEntries(list.map((t, i) => [`Novel/${String(i + 1).padStart(2, '0')} - ${t}.md`, words(t)]));
const numbered = (list) => Object.fromEntries(list.map((t, i) => [`Novel/Chapter ${i + 1}.md`, words(t)]));

async function novel(files, from = 'Novel') {
  const base = path.join(root, String(archives.length)), archive = path.join(base, 'archive'), vault = path.join(base, 'vault');
  archives.push(archive);
  await fsp.mkdir(archive, { recursive: true });
  /** The vault as it is now, all of it. */
  const now = async (all) => {
    await fsp.rm(vault, { recursive: true, force: true });
    for (const [rel, text] of Object.entries(all)) {
      await fsp.mkdir(path.dirname(path.join(vault, rel)), { recursive: true });
      await fsp.writeFile(path.join(vault, rel), text);
    }
  };
  await now(files);
  const move = async (folder = 'Novel') => {
    const report = await importObsidianVault(archive, { vaultPath: vault, folders: [{ path: '', action: 'notes' }, { path: folder, action: 'manuscript', allowAgents: true }] });
    assert.deepEqual(report.errors, []);
    return report;
  };
  await move(from);
  const books = async () => (await fsp.readdir(path.join(archive, 'manuscripts'))).sort();
  const [id] = await books();
  const draft = () => getDraft(archive, id);
  const text = (d, c) => d.texts[String(c.n).padStart(2, '0')].text;
  /** The chapters by their first word, in their order. */
  const order = async () => { const d = await draft(); return d.manuscript.chapters.map((c) => text(d, c).split(' ')[0]); };
  const titles = async () => (await draft()).manuscript.chapters.map((c) => c.title);
  /** What you do in the Studio: `fn(order, texts, nextN)`. */
  const here = async (fn) => {
    const d = await draft(), list = d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })), texts = {};
    fn(list, texts, d);
    await saveDraft(archive, id, { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order: list, texts });
  };
  const status = async () => { const { totals: t } = await dryRunObsidianVault(archive, { vaultPath: vault }); return [t.new, t.changed, t.same, t.conflict]; };
  const counts = (r) => [r.copied, r.updated, r.unchanged, r.conflicts.length];
  return { archive, vault, id, now, move, books, draft, order, titles, here, status, counts, file: (rel) => fsp.readFile(path.join(archive, rel), 'utf8') };
}
/** Moving once more changes nothing at all. */
async function still(b, folder) {
  const [order, titles] = [await b.order(), await b.titles()], r = await b.move(folder);
  assert.deepEqual([b.counts(r).filter((_, i) => i !== 2), await b.order(), await b.titles()], [[0, 0, 0], order, titles], 'once more');
}

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message}`);
  }
};
const SIX = ['Arrival', 'Boat', 'Storm', 'Fog', 'Bell', 'End'];

try {
  await check('a chapter in the middle: the later ones have new numbers and are there once, and the page says so before', async () => {
    for (const [names, titles] of [[named, SIX], [numbered, SIX.map((_, i) => `Chapter ${i + 1}`)]]) {
      const b = await novel(names(FIVE));
      await b.now(names(SIX));
      assert.deepEqual(await b.status(), [1, 0, 5, 0]);
      assert.deepEqual(b.counts(await b.move()), [1, 0, 5, 0]);
      assert.deepEqual([await b.order(), await b.titles()], [SIX, titles]);
      await still(b);
    }
  });

  await check('what you wrote, closed and named here goes along with its chapter', async () => {
    const b = await novel(numbered(FIVE));
    await b.here((list, texts, d) => { texts['04'] = `${d.texts['04'].text}Mine.\n`; list[4].title = 'The Last'; list[4].summary = 'It ends.'; });
    await setEntityAgentAccess(b.archive, [{ ref: `${b.id}/03`, kind: 'chapter', label: 'Fog', allowAgents: false }]);
    await b.now(numbered(SIX));
    assert.deepEqual(b.counts(await b.move()), [1, 0, 5, 0]);
    const { manuscript: m, texts } = await b.draft();
    assert.deepEqual(await b.order(), SIX);
    assert.match(texts['05'].text, /^Bell [\s\S]*Mine\.\n$/);
    assert.deepEqual([m.chapters[5].title, m.chapters[5].summary, m.chapters[4].title], ['The Last', 'It ends.', 'Chapter 5']);
    assert.deepEqual((await readPrivacyDoc(b.archive)).items.map((x) => x.ref).filter((x) => x.startsWith('ms-')), [`${b.id}/04`]);
  });

  await check('a chapter with a new number that was written on in both places is kept twice, beside each other', async () => {
    const b = await novel(named(FIVE));
    await b.here((list, texts, d) => (texts['04'] = `${d.texts['04'].text}Mine.\n`));
    const there = named(SIX);
    there['Novel/05 - Bell.md'] += 'Theirs.\n';
    await b.now(there);
    const report = await b.move();
    assert.deepEqual([b.counts(report), await b.order()], [[1, 0, 4, 1], SIX]);
    assert.match((await b.draft()).texts['05'].text, /Mine\.\n$/);
    assert.match(await b.file(report.conflicts[0].kept), /^Bell [\s\S]*Theirs\.\n$/);
    assert.match(report.conflicts[0].kept, /\/05-bell \(/);
    await still(b);
  });

  await check('written on in the vault only, and with a new number: the new words come, once', async () => {
    const b = await novel(numbered(FIVE)), there = numbered(SIX);
    there['Novel/Chapter 5.md'] += 'And more of it.\n';
    await b.now(there);
    assert.deepEqual([b.counts(await b.move()), await b.order()], [[1, 1, 4, 0], SIX]);
    assert.match((await b.draft()).texts['05'].text, /And more of it\.\n$/);
  });

  await check('one you took away here stays away under its new number', async () => {
    const b = await novel(named(FIVE));
    await b.here((list) => list.splice(3, 1));
    await b.now(named(SIX));
    await b.move();
    assert.deepEqual(await b.order(), SIX.filter((x) => x !== 'Bell'));
    await still(b);
  });

  await check('a chapter of your own, and one that is gone from the vault, stay where they stand', async () => {
    const b = await novel(named(FIVE));
    await b.here((list, texts, d) => { list.splice(2, 0, { n: d.nextN, title: 'Own' }); texts[String(d.nextN).padStart(2, '0')] = words('Own'); });
    const there = named(SIX);
    delete there['Novel/05 - Bell.md'];
    await b.now(there);
    await b.move();
    assert.deepEqual(await b.order(), ['Arrival', 'Boat', 'Own', 'Storm', 'Fog', 'Bell', 'End']);
    await still(b);
  });

  await check('the order you gave the chapters here stays, and so does a new one of the vault', async () => {
    const b = await novel(named(FIVE));
    await b.here((list) => list.unshift(list.pop()));
    await still(b);
    await b.now(named(SIX));
    await b.move();
    assert.deepEqual(await b.order(), ['End', 'Arrival', 'Boat', 'Storm', 'Fog', 'Bell']);
    await still(b);
  });

  await check('another order in the vault comes when you kept the one that was here', async () => {
    const b = await novel(numbered(FIVE));
    await b.now(numbered(['Boat', 'Arrival', 'End', 'Fog', 'Bell']));
    assert.deepEqual(b.counts(await b.move()), [0, 0, 5, 0]);
    assert.deepEqual([await b.order(), await b.titles()], [['Boat', 'Arrival', 'End', 'Fog', 'Bell'], FIVE.map((_, i) => `Chapter ${i + 1}`)]);
  });

  await check('the folder of the novel has another name or place: it is the same manuscript', async () => {
    for (const to of ['Second draft', 'Writing/Novel']) {
      const b = await novel(named(FIVE));
      await b.here((list, texts, d) => (texts['04'] = `${d.texts['04'].text}Mine.\n`));
      await b.now(Object.fromEntries(Object.entries(named(SIX)).map(([rel, text]) => [rel.replace('Novel', to), text])));
      assert.deepEqual(await b.status(), [1, 0, 5, 0]);
      assert.deepEqual(b.counts(await b.move(to)), [1, 0, 5, 0]);
      assert.deepEqual([await b.books(), await b.order()], [[b.id], SIX]);
      await still(b, to);
    }
  });

  await check('another novel, when the first is gone from the vault, is another one, though both have a prologue', async () => {
    const b = await novel({ 'Novel/Prologue.md': words('Prologue'), 'Novel/Chapter 1.md': words('One'), 'Novel/Chapter 2.md': words('Two') });
    await b.now({ 'Other/Prologue.md': words('Elsewhere'), 'Other/Chapter 1.md': words('Another') });
    assert.deepEqual(b.counts(await b.move('Other')), [2, 0, 0, 0]);
    assert.deepEqual([(await b.books()).length, await b.order()], [2, ['One', 'Two', 'Prologue']]);
    for (const stub of ['', '# Epilogue\n', 'For my mother, who read it first.\n']) {
      const n = await novel({ 'Novel/Prologue.md': words('Prologue'), 'Novel/Chapter 1.md': words('One'), 'Novel/Epilogue.md': stub });
      await n.now({ 'Other/Prologue.md': words('Elsewhere'), 'Other/Epilogue.md': stub });
      assert.deepEqual(n.counts(await n.move('Other')), [2, 0, 0, 0], JSON.stringify(stub));
      assert.ok((await n.order()).includes('Prologue'), 'its prologue is gone');
    }
  });

  await check('a young novel with one chapter written is known in another folder, and a chapter written anew there lies beside the old one', async () => {
    const b = await novel({ 'Novel/01 Quay.md': words('Quay'), 'Novel/02 Boat.md': words('Boat'), 'Novel/03 Inn.md': '', 'Novel/04 Mole.md': '' });
    await b.now({ 'Other/01 Quay.md': words('Quay'), 'Other/02 Boat.md': words('Anew'), 'Other/03 Inn.md': '', 'Other/04 Mole.md': '' });
    await b.move('Other');
    assert.deepEqual([(await b.books()).length, (await b.order()).filter(Boolean).sort()], [1, ['Anew', 'Boat', 'Quay']]);
  });

  await check('choosing the folder round the chapters this time, or one within it, makes no second book of them', async () => {
    const at = (list) => Object.fromEntries(Object.entries(named(list)).map(([rel, text]) => [rel.replace('Novel/', 'Novel/Chapters/'), text]));
    for (const [first, then] of [['Novel/Chapters', 'Novel'], ['Novel', 'Novel/Chapters']]) {
      const b = await novel(at(FIVE), first);
      await b.now(at(SIX));
      assert.deepEqual([b.counts(await b.move(then)), await b.books(), await b.order()], [[1, 0, 5, 0], [b.id], SIX]);
      await still(b, then);
    }
  });

  await check('a copy of the novel beside it is a second one', async () => {
    const b = await novel(named(FIVE)), copy = Object.fromEntries(Object.entries(named(FIVE)).map(([rel, text]) => [rel.replace('Novel', 'Second draft'), text]));
    await b.now({ ...named(FIVE), ...copy });
    await b.move('Second draft');
    assert.equal((await b.books()).length, 2);
  });

  await check('chapters put into folders for the parts give the novel its parts, and one goes from part to part', async () => {
    const b = await novel(named(FIVE));
    const parts = (cut) => Object.fromEntries(Object.entries(named(FIVE)).map(([rel, text], i) => [rel.replace('Novel/', `Novel/Part ${i < cut ? 1 : 2}/`), text]));
    for (const cut of [2, 3]) {
      await b.now(parts(cut));
      assert.deepEqual(b.counts(await b.move()), [0, 0, 5, 0]);
      const { manuscript: m } = await b.draft();
      assert.deepEqual([m.parts.length, m.chapters.map((c) => c.part), await b.order()], [2, FIVE.map((_, i) => (i < cut ? 1 : 2)), FIVE]);
    }
  });

  await check('scenes without a word yet are told apart by their names, and one filled here keeps its words', async () => {
    const b = await novel({ 'Novel/01 Quay.md': '', 'Novel/02 Inn.md': '', 'Novel/03 Mole.md': words('Mole') });
    await b.here((list, texts) => (texts['02'] = words('Inn')));
    await b.now({ 'Novel/01 Quay.md': '', 'Novel/02 Ferry.md': '', 'Novel/03 Inn.md': '', 'Novel/04 Mole.md': words('Mole') });
    await b.move();
    assert.deepEqual([await b.titles(), await b.order()], [['Quay', 'Ferry', 'Inn', 'Mole'], ['', '', 'Inn', 'Mole']]);
  });

  await check('one interlude thrown away in the vault and another one written: both are here', async () => {
    const b = await novel({ 'Novel/01 - Quay.md': words('Quay'), 'Novel/02 - Interlude.md': words('First'), 'Novel/03 - Boat.md': words('Boat') });
    await b.now({ 'Novel/01 - Quay.md': words('Quay'), 'Novel/03 - Boat.md': words('Boat'), 'Novel/04 - Interlude.md': words('Second') });
    assert.deepEqual([b.counts(await b.move()), await b.order()], [[1, 0, 2, 0], ['Quay', 'First', 'Boat', 'Second']]);
  });

  await check('an old draft of a chapter that lies beside it does not take its place', async () => {
    const b = await novel(named(FIVE)), there = named(FIVE);
    there['Novel/03 - Fog.md'] = `${words('Fog')}Written on.\n`;
    there['Novel/09 - Fog as it was.md'] = words('Fog');
    await b.now(there);
    assert.deepEqual(b.counts(await b.move()), [1, 1, 4, 0]);
    assert.deepEqual(await b.titles(), [...FIVE, 'Fog as it was']);
  });

  await check('a link by the name a chapter had leads to it, unless another has that name now', async () => {
    const b = await novel(named(FIVE));
    await b.now(named(SIX));
    await b.move();
    assert.deepEqual([(await movedChapter(b.archive, '04 - Bell')).title, (await movedChapter(b.archive, '05 - Bell')).title], ['Bell', 'Bell']);
    const n = await novel(numbered(FIVE));
    await n.now(numbered(SIX));
    await n.move();
    assert.equal((await movedChapter(n.archive, 'Chapter 4')).id, `${n.id}/04`);
  });

  await check('a move that broke off after it knew the new names goes on from there', async () => {
    const b = await novel(named(['A', 'B'])), { vaults } = await readManifest(b.archive), [vaultKey] = Object.keys(vaults), was = vaults[vaultKey].files;
    await appendManifestJournal(b.archive, { type: 'moved', vaultKey, files: { 'Novel/02 - B.md': null, 'Novel/03 - B.md': was['Novel/02 - B.md'] }, folders: {} });
    assert.deepEqual(Object.keys((await readManifest(b.archive)).vaults[vaultKey].files).sort(), ['Novel/01 - A.md', 'Novel/03 - B.md']);
    await b.now({ 'Novel/01 - A.md': words('A'), 'Novel/02 - C.md': words('C'), 'Novel/03 - B.md': words('B') });
    await b.move();
    assert.deepEqual(await b.order(), ['A', 'C', 'B']);
  });
} finally {
  for (const dir of archives) {
    await closeNoteIndex(dir);
    await closeArchiveIndex(dir);
  }
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
