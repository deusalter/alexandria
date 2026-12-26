#!/usr/bin/env node
// A second move from Obsidian gives the chapters of a manuscript other numbers. What agents may not read stays closed when
// an earlier day, version or page comes back with the numbers of before, and what is open stays open. The vault is made here.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureArchiveSnapshot, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { getDraft, keepNumbersFor, restoreVersion, saveDraft } from '../server/manuscripts/draft.mjs';
import { createNamedVersion } from '../server/manuscripts/versions.mjs';
import { getExclusions, isMemoryEntryExcluded, loadArchiveExclusionMap, matchExclusion, previewOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { joinRules } from '../server/sync/rules.mjs';

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-chapters-then-'));
const archives = [];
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

const SECRET = [{ path: 'Novel', action: 'manuscript', allowAgents: true }, { path: 'Novel/Secret', allowAgents: false }];
const ID = 'ms-novel';

/** An archive and a vault: `add` and `drop` files of the vault, `move` it in, `may` says what agents may read of each chapter. */
async function begin(name, files, folders = SECRET) {
  const own = path.join(root, `archive ${name}`), vault = path.join(root, `vault ${name}`), file = path.join(own, 'manuscripts', ID, 'manuscript.json');
  archives.push(own);
  await fsp.mkdir(own);
  const at = (f) => path.join(vault, ...f.split('/'));
  const a = {
    own,
    file,
    async add(...list) {
      for (const f of list) {
        await fsp.mkdir(path.dirname(at(f)), { recursive: true });
        await fsp.writeFile(at(f), `The words of ${f}, and no others.\n`);
      }
    },
    write: (f, text) => fsp.writeFile(at(f), text),
    async move() {
      const report = await importObsidianVault(own, { vaultPath: vault, folders: [{ path: '', action: 'notes' }, ...folders] });
      assert.deepEqual(report.errors, []);
      return a.may();
    },
    meta: async () => JSON.parse(await fsp.readFile(file, 'utf8')),
    async byId(key = 'id') {
      const rules = await getExclusions(own), map = await loadArchiveExclusionMap(own), out = {};
      for (const c of (await a.meta()).chapters) out[c[key]] = matchExclusion(rules, c.id, { kind: 'chapter', manuscriptId: ID }, map) ? 'closed' : 'open';
      return out;
    },
    may: () => a.byId('title'),
    /** The words of private files that agents may read in any chapter the draft shows, listed or not: `<title> <number>`. */
    async read() {
      const rules = await getExclusions(own), map = await loadArchiveExclusionMap(own), { manuscript, texts } = await getDraft(own, ID);
      const may = manuscript.chapters.filter((c) => !matchExclusion(rules, c.id, { kind: 'chapter', manuscriptId: ID }, map));
      return may.filter((c) => /Secret|Kept/.test(texts[String(c.n).padStart(2, '0')].text)).map((c) => `${c.title} ${c.n}`);
    },
    async throwAway(title) {
      const { manuscript, texts } = await getDraft(own, ID), order = manuscript.chapters.filter((c) => c.title !== title).map(({ n, title: t }) => ({ n, title: t }));
      await saveDraft(own, ID, { base: Object.fromEntries(Object.entries(texts).map(([n, t]) => [n, t.rev])), order, texts: {} });
    },
    rename: (from, to) => fsp.rename(at(from), at(to)),
    /** The chapters with words of the private folder that agents may read, whatever they are called. */
    async leaks() {
      const may = await a.byId(), { chapters } = await a.meta();
      const words = await Promise.all(chapters.map((c) => fsp.readFile(path.join(path.dirname(file), c.file), 'utf8')));
      return chapters.filter((c, i) => words[i].includes('Secret') && may[c.id] === 'open').map((c) => c.id);
    },
    async takeAway(title) {
      const meta = await a.meta(), gone = meta.chapters.find((c) => c.title === title);
      await fsp.rm(path.join(own, 'manuscripts', ID, gone.file));
      await fsp.writeFile(file, JSON.stringify({ ...meta, chapters: meta.chapters.filter((c) => c !== gone) }));
    },
    day: () => captureArchiveSnapshot(own, { name: 'kept', now: Date.now() }),
    back: (id) => restoreArchiveToDaySafe(own, id),
  };
  await a.add(...files);
  await a.move();
  return a;
}
const TWO = ['Novel/02 Public.md', 'Novel/Secret/03 Old.md'];
const THEN = { Public: 'open', Old: 'closed' };

try {
  await check('a day before the chapters got other numbers: the private one is closed, there and back again', async () => {
    for (const [name, more, now] of [['open', 'Novel/01 New.md', { New: 'open', ...THEN }], ['private', 'Novel/Secret/01 New.md', { New: 'closed', ...THEN }]]) {
      const a = await begin(`day ${name}`, TWO), day = await a.day();
      await a.add(more);
      assert.deepEqual(await a.move(), now, name);
      const rules = await getExclusions(a.own), { checkpointId } = await a.back(day.id);
      assert.deepEqual(await a.may(), THEN, `${name}: that day`);
      await a.back(checkpointId);
      assert.deepEqual(await a.may(), now, `${name}: and back`);
      assert.deepEqual((await getExclusions(a.own)).items, rules.items, `${name}: the rules are other ones`);
      await a.back(day.id);
      assert.deepEqual(await a.move(), now, `${name}: moved in once more from that day`);
      const words = await Promise.all((await a.meta()).chapters.map((c) => fsp.readFile(path.join(path.dirname(a.file), c.file), 'utf8')));
      assert.deepEqual([words.length, new Set(words).size], [3, 3], `${name}: each chapter once`);
      await a.back(day.id);
      assert.deepEqual(await a.may(), THEN, `${name}: that day, once more`);
    }
  });

  await check('going back leaves no later file of a chapter that comes back, and what came since stays, closed if it was', async () => {
    const a = await begin('left', TWO), day = await a.day();
    await a.add('Novel/01 New.md', 'Novel/Secret/04 Last.md');
    await a.move();
    await a.back(day.id);
    const names = async () => (await fsp.readdir(path.dirname(a.file))).filter((f) => f.endsWith('.md')).sort();
    assert.deepEqual(await names(), ['01-new.md', '01-public.md', '02-old.md', '04-last.md']);
    // The page shows the last one as a chapter, and lists it when it saves.
    const { manuscript, texts } = await getDraft(a.own, ID), c = manuscript.chapters.find((x) => x.file === '04-last.md');
    assert.deepEqual([manuscript.chapters.length, c.n], [3, 4]);
    const meta = await a.meta();
    await fsp.writeFile(a.file, JSON.stringify({ ...meta, chapters: [...meta.chapters, c] }));
    assert.ok(texts['04']);
    assert.deepEqual(await a.may(), { ...THEN, Last: 'closed' });
  });

  await check('a first chapter that is gone, and a day from before', async () => {
    const a = await begin('gone', ['Novel/01 Intro.md', ...TWO]), day = await a.day();
    await a.takeAway('Intro');
    assert.deepEqual(await a.move(), THEN);
    await a.back(day.id);
    assert.deepEqual(await a.may(), { Intro: 'open', ...THEN });
  });

  await check('an earlier version, all of it or one chapter, brought back by the server or by the page', async () => {
    for (const how of ['all', 'one', 'page', 'page one']) {
      const a = await begin(`version ${how}`, TWO), { version } = await createNamedVersion(a.own, ID, { name: 'first' });
      await a.add('Novel/01 New.md');
      await a.move();
      const n = how.endsWith('one') ? 2 : null;
      if (how.startsWith('page')) await createNamedVersion(a.own, ID, { name: 'Before bringing back', before: version.id, ...(n && { n }) });
      else await restoreVersion(a.own, ID, version.id, n ? { n } : {});
      // Number 2 is the private chapter in that version.
      const { items } = await getExclusions(a.own);
      assert.ok(items.some((x) => x.ref === `${ID}/02`), `${how}: ${JSON.stringify(items)}`);
      assert.ok(!items.some((x) => [ID, `${ID}/01`].includes(x.ref)), `${how}: more is closed than was`);
      if (how === 'all') assert.deepEqual(await a.may(), THEN);
    }
  });

  await check('a version of the same numbers closes nothing', async () => {
    const a = await begin('same', TWO), before = await getExclusions(a.own), { version } = await createNamedVersion(a.own, ID, { name: 'first' });
    await restoreVersion(a.own, ID, version.id);
    assert.deepEqual([await a.may(), await getExclusions(a.own)], [THEN, before]);
  });

  await check('a page as it was on a day before', async () => {
    const a = await begin('page', TWO), day = await a.day();
    await a.add('Novel/01 New.md');
    await a.move();
    for (const title of ['Public', 'Old']) {
      const c = (await a.meta()).chapters.find((x) => x.title === title), relPath = `manuscripts/${ID}/${c.file}`;
      await fsp.writeFile(path.join(a.own, ...relPath.split('/')), 'Other words.\n');
      const { versions } = await listPageHistory(a.own, { relPath });
      const v = versions.find((x) => x.id === `snap:${day.id}`);
      if (v) await restorePageVersion(a.own, { relPath, versionId: v.id });
      assert.deepEqual([await a.leaks(), (await a.may()).New], [[], 'open'], title);
    }
  });

  await check('a chapter closed here since is closed on that day too, under the number it had', async () => {
    const a = await begin('unknown', ['Novel/02 Public.md', 'Novel/03 Yours.md']), day = await a.day();
    await a.add('Novel/01 New.md');
    await a.move();
    await setExclusion(a.own, `${ID}/03`, true, { label: 'Yours' });
    const now = await a.may();
    assert.deepEqual(now, { New: 'open', Public: 'open', Yours: 'closed' });
    const { checkpointId } = await a.back(day.id);
    assert.deepEqual(await a.may(), { Public: 'open', Yours: 'closed' });
    await a.back(checkpointId);
    assert.deepEqual(await a.may(), now);
  });

  await check('what you opened of a closed manuscript goes along with its chapter, and to no other', async () => {
    const all = [{ path: 'Novel', action: 'manuscript', allowAgents: false }];
    const a = await begin('allowed', ['Novel/01 Shown.md', 'Novel/02 Secret.md', 'Novel/03 More.md'], all), day = await a.day();
    await setAllowance(a.own, `${ID}/01`, true);
    const shown = { Shown: 'open', Secret: 'closed', More: 'closed' };
    assert.deepEqual(await a.may(), shown);
    await a.add('Novel/00 Before.md');
    assert.deepEqual(await a.move(), { Before: 'closed', ...shown });
    const { checkpointId } = await a.back(day.id);
    assert.deepEqual(await a.may(), shown);
    await a.back(checkpointId);
    await a.takeAway('Shown');
    assert.deepEqual(await a.move(), { Before: 'closed', Secret: 'closed', More: 'closed' });
  });

  await check('a manuscript you opened by itself, while all of them are closed, is still open after a move', async () => {
    const a = await begin('by itself', TWO);
    await setExclusion(a.own, 'all:manuscripts', true);
    await setAllowance(a.own, ID, true);
    await a.add('Novel/01 New.md');
    assert.deepEqual(await a.move(), { New: 'open', ...THEN });
  });

  await check('a move that broke off after the files had their new names', async () => {
    const a = await begin('broken', TWO), before = await a.meta();
    await a.add('Novel/01 New.md');
    await a.move();
    const after = await a.meta(), numbered = after.chapters.filter((c) => c.title !== 'New');
    // As it is when the power goes before the list is written: the old list, and the plan beside it.
    await fsp.writeFile(a.file, JSON.stringify(before));
    const renames = numbered.map((c) => ({ oldFile: before.chapters.find((x) => x.title === c.title).file, tmpFile: 'x.tmp', newFile: c.file, newId: c.id, newN: c.n }));
    // Their files are not under their names, and another one lies there under the number of each.
    assert.deepEqual(await a.may(), { Public: 'closed', Old: 'closed' }, 'the old list');
    await fsp.writeFile(path.join(path.dirname(a.file), '.reorg-plan.json'), JSON.stringify({ reorgId: 'reorg-x', msId: ID, phase: 'done', renames }));
    await getDraft(a.own, ID);
    assert.deepEqual((await a.meta()).chapters.filter((c) => c.title === 'Old').map((c) => c.id), [`${ID}/03`]);
    assert.equal((await a.may()).Old, 'closed');
  });

  await check('a chapter that you close while the list of its manuscript cannot be read: nobody knows which, until you say it', async () => {
    const a = await begin('unread', ['Novel/02 Public.md', 'Novel/03 Yours.md']);
    const list = await fsp.readFile(a.file, 'utf8');
    await fsp.writeFile(a.file, '{ "id": ');
    await setExclusion(a.own, `${ID}/02`, true, { label: 'Yours' });
    await fsp.writeFile(a.file, list);
    assert.deepEqual(await a.may(), { Public: 'closed', Yours: 'closed' });
    await setExclusion(a.own, `${ID}/01`, false);
    assert.deepEqual(await a.may(), { Public: 'open', Yours: 'closed' });
  });

  const none = async (a, when) => assert.deepEqual(await a.read(), [], when);
  await check('days there and back, with chapters that came before, between and after', async () => {
    const a = await begin('there and back', ['Novel/02 Public.md', 'Novel/Secret/03 Old.md']), first = await a.day();
    await a.add('Novel/Secret/01 First.md', 'Novel/Secret/05 Last.md');
    await a.move();
    const second = await a.day();
    await a.add('Novel/00 Another.md');
    await a.move();
    for (const [i, day] of [first, second, first, second].entries()) { await a.back(day.id); await none(a, `${i}`); }
    assert.equal((await a.may()).Public, 'open');
    await a.move();
    await none(a, 'moved in once more');
  });

  await check('a chapter with another name in the vault, between two visits to one day', async () => {
    const a = await begin('another name', ['Novel/Secret/03 C0.md', 'Novel/08 C3.md']);
    await a.throwAway('C0');
    const day = await a.day();
    await a.add('Novel/Secret/01 C4.md');
    await a.move();
    await a.back(day.id);
    await none(a, 'once');
    await a.rename('Novel/Secret/01 C4.md', 'Novel/Secret/02 C4.md');
    await a.move();
    await a.back(day.id);
    await none(a, 'twice');
    assert.equal((await a.may()).C3, 'open');
  });

  await check('a file that stays when an earlier day comes back, and then a still earlier one', async () => {
    const a = await begin('stays', TWO), first = await a.day();
    await a.add('Novel/01 New.md');
    await a.move();
    const second = await a.day();
    await a.add('Novel/Secret/09 Late.md');
    await a.move();
    await a.back(second.id);
    await none(a, 'the second');
    await a.back(first.id);
    await none(a, 'the first');
    // You open it by its number, and it is open until its words are others.
    const late = (await getDraft(a.own, ID)).manuscript.chapters.find((c) => c.title === 'Late');
    await keepNumbersFor(a.own, late.id);
    await setExclusion(a.own, late.id, false);
    assert.deepEqual(await a.read(), [`Late ${late.n}`]);
  });

  await check('a chapter changed here and in the vault, and thrown away: what was kept beside it stays as it was', async () => {
    const a = await begin('beside', TWO), { chapters } = await a.meta(), old = chapters.find((c) => c.title === 'Old');
    await fsp.writeFile(path.join(path.dirname(a.file), old.file), 'Kept words of mine.\n');
    await a.write('Novel/Secret/03 Old.md', 'Kept words from there.\n');
    await a.move();
    await a.throwAway('Old');
    const { manuscript } = await getDraft(a.own, ID);
    assert.equal(manuscript.chapters.length, 2, 'it is shown as a chapter of its own');
    await none(a, 'and closed');
  });

  await check('what you write here in a draft with a closed chapter is open, unless its words are of that one', async () => {
    const a = await begin('new here', TWO);
    const add = async (title, text) => { const d = await getDraft(a.own, ID); await saveDraft(a.own, ID, { base: {}, order: [...d.manuscript.chapters, { n: d.nextN, title }].map(({ n, title: t }) => ({ n, title: t })), texts: { [String(d.nextN).padStart(2, '0')]: text } }); };
    await add('Mine', 'A new one.\n');
    await add('Half', 'The words of Novel/Secret/03 Old.md, and no others.\n');
    assert.deepEqual(await a.may(), { ...THEN, Mine: 'open', Half: 'closed' });
    // Thrown away and brought back by Undo, each is what it was.
    for (const title of ['Mine', 'Old']) {
      const d = await getDraft(a.own, ID), c = d.manuscript.chapters.find((x) => x.title === title);
      await a.throwAway(title);
      const now = await getDraft(a.own, ID);
      await saveDraft(a.own, ID, { base: {}, order: [...now.manuscript.chapters, c].map(({ n, title: t }) => ({ n, title: t })), texts: { [String(c.n).padStart(2, '0')]: d.texts[String(c.n).padStart(2, '0')].text } });
    }
    assert.deepEqual(await a.may(), { Public: 'open', Half: 'closed', Mine: 'open', Old: 'closed' });
  });

  await check('a chapter divided here, and its first half as it was before', async () => {
    for (const how of ['day', 'page', 'version']) {
      const a = await begin(`divided ${how}`, TWO), nn = (c) => String(c.n).padStart(2, '0');
      const put = async (order, texts) => { const d = await getDraft(a.own, ID); await saveDraft(a.own, ID, { base: Object.fromEntries(Object.entries(d.texts).map(([n, t]) => [n, t.rev])), order: order(d).map(({ n, title }) => ({ n, title })), texts: texts(d) }); };
      const c = (await a.meta()).chapters.find((x) => x.title === 'Public');
      await put((d) => d.manuscript.chapters, () => ({ [nn(c)]: 'A first half of it.\n\nKept words are the other half.\n' }));
      const day = await a.day(), { version } = await createNamedVersion(a.own, ID, { name: 'whole' });
      await put((d) => [...d.manuscript.chapters, { n: d.nextN, title: 'Half' }], (d) => ({ [nn(c)]: 'A first half of it.\n', [nn({ n: d.nextN })]: 'Kept words are the other half.\n' }));
      await setExclusion(a.own, (await a.meta()).chapters.find((x) => x.title === 'Half').id, true);
      await none(a, `${how}: divided`);
      assert.equal((await a.may()).Public, 'open');
      if (how === 'day') await a.back(day.id);
      if (how === 'page') await restorePageVersion(a.own, { relPath: `manuscripts/${ID}/${c.file}`, versionId: `snap:${day.id}` });
      if (how === 'version') await restoreVersion(a.own, ID, version.id);
      await none(a, how);
    }
  });

  await check('a chapter divided within a line, or joined to the one before it', async () => {
    const save = async (a, change) => { const d = await getDraft(a.own, ID), { order, texts } = change(d); await saveDraft(a.own, ID, { base: Object.fromEntries(Object.entries(d.texts).map(([n, t]) => [n, t.rev])), order: order.map(({ n, title }) => ({ n, title })), texts }); };
    for (const text of ['The words that are Kept, every one of them.\n', 'Kept\nso\n']) {
      const a = await begin(`within ${text.length}`, TWO);
      await save(a, (d) => ({ order: d.manuscript.chapters, texts: { '02': text } }));
      const at = text.length > 10 ? text.indexOf('Kept') : 0;
      await save(a, (d) => ({ order: [...d.manuscript.chapters, { n: d.nextN, title: 'Half' }], texts: { '02': text.slice(0, at), [String(d.nextN).padStart(2, '0')]: text.slice(at) } }));
      assert.deepEqual([await a.read(), await a.may()], [[], { ...THEN, Half: 'closed' }]);
    }
    const a = await begin('joined', TWO);
    await save(a, (d) => ({ order: d.manuscript.chapters.filter((c) => c.title !== 'Old'), texts: { '01': `${d.texts['01'].text}\n${d.texts['02'].text}` } }));
    assert.deepEqual([await a.read(), await a.may()], [[], { Public: 'closed' }]);
  });

  await check('what was written down of a chapter before the numbers changed means that chapter', async () => {
    const a = await begin('written down', TWO), at = '2026-01-02T03:04:05.000Z', says = (f) => `The words of ${f}, and no others.`;
    const asks = async (ref, quote, when = at) => {
      const { allowed } = await previewOutbound(a.own, { agent: 'claude', prompt: 'And then?', keptAnchor: when, anchor: { ref, kind: 'chapter', manuscriptId: ID, quote } });
      const kept = isMemoryEntryExcluded(await getExclusions(a.own), { id: 'cl-i-1', target: ref, claim: 'x', created: when, evidence: [{ ref, quote }] }, await loadArchiveExclusionMap(a.own));
      assert.equal(allowed, !kept, 'a question and what is remembered');
      return allowed;
    };
    assert.deepEqual([await asks(`${ID}/01`, says(TWO[0])), await asks(`${ID}/02`, says(TWO[1]))], [true, false]);
    const day = await a.day();
    await a.add('Novel/01 New.md');
    await a.move();
    assert.equal(await asks(`${ID}/02`, says(TWO[1])), false, 'the number is another chapter\'s now');
    assert.equal(await asks(`${ID}/02`, 'something'), false);
    assert.equal(await asks(`${ID}/02`, says(TWO[0]), new Date(Date.now() + 1000).toISOString()), true, 'written down since');
    await a.throwAway('Old');
    await a.add('Novel/09 Next.md');
    await a.move();
    assert.deepEqual([(await a.may()).Next, await asks(`${ID}/03`, says(TWO[1]))], ['open', false], 'a new one has the number of one that you threw away');
    await a.back(day.id);
    assert.deepEqual([await asks(`${ID}/01`, says(TWO[0])), await asks(`${ID}/01`, says('Novel/01 New.md'))], [true, false], 'and on a day before');
  });

  await check('a new chapter with the number of one that was thrown away is not the one that was written down', async () => {
    const a = await begin('free number', TWO), quote = 'The words of Novel/Secret/03 Old.md, and no others.';
    await a.throwAway('Old');
    await a.add('Novel/09 Next.md');
    assert.deepEqual(await a.move(), { Public: 'open', Next: 'open' });
    const { allowed } = await previewOutbound(a.own, { agent: 'claude', prompt: 'And then?', keptAnchor: '2026-01-02T03:04:05.000Z', anchor: { ref: `${ID}/02`, kind: 'chapter', manuscriptId: ID, quote } });
    assert.equal(allowed, false);
  });

  await check('a chapter whose own file is not there, saved with the words of another one', async () => {
    const a = await begin('no file', [...TWO, 'Novel/04 Third.md']), dir = path.dirname(a.file);
    await fsp.rename(path.join(dir, '02-old.md'), path.join(dir, '01-else.md'));
    await fsp.rm(path.join(dir, '01-public.md'));
    await none(a, 'before');
    const d = await getDraft(a.own, ID);
    await saveDraft(a.own, ID, { base: Object.fromEntries(Object.entries(d.texts).map(([n, t]) => [n, t.rev])), order: d.manuscript.chapters.map(({ n, title }) => ({ n, title: n === 1 ? 'Other' : title })), texts: {} });
    await none(a, 'and after');
    assert.equal((await a.may()).Third, 'open');
  });

  await check('two chapters with one name have one rule each, however often the rules are written', async () => {
    const a = await begin('one name', TWO), { chapters, ...meta } = await a.meta(), old = chapters.find((c) => c.title === 'Old');
    await fsp.writeFile(path.join(path.dirname(a.file), '03-old.md'), 'Kept words.\n');
    await fsp.writeFile(a.file, JSON.stringify({ ...meta, chapters: [...chapters, { ...old, n: 3, id: `${ID}/03`, file: '03-old.md' }] }));
    for (const nn of ['01', '01', '01', '01']) for (const shut of [true, false]) await setExclusion(a.own, `${ID}/${nn}`, shut);
    assert.deepEqual((await getExclusions(a.own)).items.map((x) => x.ref), [`${ID}/02`, `${ID}/03`]);
  });

  await check('the last chapter with a rule of its own is opened, and the others stay as they are', async () => {
    const a = await begin('last', ['Novel/01 One.md', 'Novel/02 Two.md'], [{ path: 'Novel', action: 'manuscript', allowAgents: true }]);
    await setExclusion(a.own, `${ID}/01`, true);
    await fsp.writeFile(path.join(path.dirname(a.file), '05-beside.md'), 'Kept words.\n');
    await none(a, 'it lies there');
    await setExclusion(a.own, `${ID}/01`, false);
    await none(a, 'and still');
    assert.deepEqual(await a.may(), { One: 'open', Two: 'open' });
  });

  await check('a chapter that goes into the other folder in the vault', async () => {
    const a = await begin('other folder', ['Novel/01 One.md', ...TWO]);
    await a.rename('Novel/02 Public.md', 'Novel/Secret/02 Public.md');
    await a.move();
    const rules = await a.byId('file');
    assert.deepEqual(Object.values(rules).sort(), ['closed', 'closed', 'closed', 'open'], JSON.stringify(rules));
  });

  await check('an archive from before chapters had names of their own', async () => {
    const a = await begin('before', TWO), { ownNames: _, ...meta } = await a.meta(), rules = path.join(a.own, 'privacy', 'exclusions.json');
    await fsp.writeFile(a.file, JSON.stringify({ ...meta, chapters: meta.chapters.map(({ own: __, ...c }) => c) }));
    await fsp.writeFile(rules, JSON.stringify({ version: 1, items: [{ ref: `${ID}/02`, kind: 'chapter', label: 'Old', added: '2026-12-01' }] }));
    const record = path.join(a.own, 'imports', 'obsidian.json'), before = await fsp.readFile(record, 'utf8');
    await fsp.writeFile(record, before.replace(/,\s*"own": "[^"]*"/g, ''));
    assert.deepEqual(await a.may(), THEN);
    const day = await a.day();
    await a.add('Novel/Secret/01 New.md');
    assert.deepEqual(await a.move(), { New: 'closed', ...THEN });
    await a.back(day.id);
    assert.deepEqual([await a.may(), await a.read()], [THEN, []]);
  });

  await check('two computers that closed two chapters under one number, or one chapter under two', async () => {
    const rule = (nn, own, open) => ({ items: [{ ref: `${ID}/${nn}`, kind: 'chapter', label: '', added: '2026-12-24', own }], allow: [], open: { [ID]: open } });
    const both = (a, b) => { const x = joinRules(a, b); assert.deepEqual(joinRules(b, a), x); return [x.items.map((r) => r.own).sort(), x.open[ID]]; };
    assert.deepEqual(both(rule('03', 'c-1', ['c-2', 'c-3']), rule('03', 'c-2', ['c-1', 'c-4'])), [['c-1', 'c-2'], ['c-3', 'c-4']]);
    assert.deepEqual(both(rule('03', 'c-1', ['c-2']), rule('02', 'c-1', ['c-2'])), [['c-1'], ['c-2']]);
  });
} finally {
  for (const dir of archives) {
    closeNoteIndex(dir);
    await closeArchiveIndex(dir);
  }
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
