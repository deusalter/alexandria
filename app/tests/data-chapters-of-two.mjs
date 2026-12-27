#!/usr/bin/env node
// A draft you write on two computers that are apart. Its list of chapters is written with every save, so there are two of it
// whenever you wrote on both. Every chapter is there afterwards, under a number of its own and at its place, what you removed
// stays removed, and nobody is asked to choose between two files of data. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { asPutBack } from '../server/manuscripts/paths.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { getExclusions, isExcluded, listAlike, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0, made = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 700)}`); } };
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-chapters-')), COPY = (rel) => path.basename(rel, '.json') + '.sync-conflict-20260502-101010-ABCDEFG.json';
const files = async (dir) => { const out = new Map(); for (const e of await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) if (e.isFile()) { const at = path.join(e.parentPath, e.name), rel = path.relative(dir, at).split(path.sep).join('/'); if (!rel.startsWith('.alexandria/') && !/\.tmp$/.test(rel)) /* one that is just being written */ out.set(rel, await fs.readFile(at)); } return out; };

/** A draft with these chapters on two computers. `write(side, change)` saves as the Studio does; `meet()` carries everything over, both ways. */
async function two(chapters, parts = [], before = async () => {}) {
  const root = path.join(tmp, String((made += 1))), a = path.join(root, 'a'), b = path.join(root, 'b'), { manuscript } = await createManuscript(a, { title: 'Salt' }), id = manuscript.id;
  /** `order`: numbers, titles of new chapters, or { part }; `texts` by title. */
  const write = async (dir, fn) => {
    const d = await getDraft(dir, id), now = d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title, part: c.part })), texts = {}, words = {}; for (const c of now) words[c.title] = d.texts[String(c.n).padStart(2, '0')]?.text;
    const next = fn(now), order = []; let n = Math.max(d.manuscript.nextN || 1, ...now.map((c) => c.n + 1));
    for (const c of next) { if (c.isPart) { order.push({ part: c.isPart, title: c.title }); continue; } const its = { n: c.n ?? n++, title: c.title }; order.push(its); if (c.text !== undefined) texts[its.n] = c.text; }
    await saveDraft(dir, id, { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order, texts });
  };
  await write(a, () => [...parts, ...chapters.map((title) => ({ title, text: `${title} begins.\n` }))]); await before(a, id); const start = await files(a);
  for (const [rel, bytes] of start) { const at = path.join(b, ...rel.split('/')); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, bytes); }
  const meet = async ({ without = null } = {}) => {
    const [x, y] = [await files(a), await files(b)], same = (p, q) => (p === undefined || q === undefined ? p === q : p.equals(q));
    for (const [dir, here, there] of [[a, x, y], [b, y, x]]) for (const rel of new Set([...here.keys(), ...there.keys(), ...start.keys()])) {
      const [mine, theirs, was] = [here.get(rel), there.get(rel), start.get(rel)], at = path.join(dir, ...rel.split('/')); if (same(mine, theirs) || same(theirs, was) || rel === without) continue;
      if (theirs === undefined) { if (same(mine, was)) await fs.rm(at); continue; } // one that was changed here is not taken away
      await fs.mkdir(path.dirname(at), { recursive: true }); if (mine !== undefined && !same(mine, was) && ['manuscript.json', 'exclusions.json'].includes(path.basename(rel))) await fs.writeFile(path.join(path.dirname(at), COPY(rel)), theirs); else if (mine === undefined || same(mine, was)) await fs.writeFile(at, theirs);
    }
    return Promise.all([a, b].map((dir) => reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false })));
  };
  const list = async (dir) => { const d = await getDraft(dir, id); return d.manuscript.chapters.map((c) => [c.n, c.title, d.texts[String(c.n).padStart(2, '0')].text.trim()]); };
  const meta = async (dir) => JSON.parse(await fs.readFile(path.join(dir, 'manuscripts', id, 'manuscript.json'), 'utf8'));
  /** What both computers show, when neither asks anything. */
  const settled = async (said) => { for (const s of said) assert.deepEqual([s.conflicts.map((c) => c.relPath), s.status.incomplete], [[], []]); assert.deepEqual(await meta(a), await meta(b), 'both computers have the same list'); const all = await list(a); assert.deepEqual(all, await list(b)); assert.equal(new Set(all.map(([n]) => n)).size, all.length, 'a number twice'); return all; };
  return { a, b, id, write, meet, list, meta, settled };
}
const titles = (all) => all.map(([, title]) => title);

try {
  await check('each computer has a new chapter: both are there, behind the one they came after, and go on being written', async () => {
    const t = await two(['The Quay', 'The End']);
    await t.write(t.a, ([quay, end]) => [quay, { title: 'The Lamp', text: 'A lamp was lit.\n' }, end]); await t.write(t.b, ([quay, end]) => [quay, end, { title: 'The Storm', text: 'A storm rose.\n' }]);
    const all = await t.settled(await t.meet()); assert.deepEqual(titles(all), ['The Quay', 'The Lamp', 'The End', 'The Storm']); assert.deepEqual([all[1][2], all[3][2]], ['A lamp was lit.', 'A storm rose.']); assert.equal((await t.meta(t.a)).words, 13);
    await t.write(t.a, (now) => now.map((c) => (c.title === 'The Storm' ? { ...c, text: 'A storm rose, and fell.\n' } : c))); const after = await t.list(t.a); assert.deepEqual([titles(after), after[3][2], after[1][2]], [titles(all), 'A storm rose, and fell.', 'A lamp was lit.']);
    await t.write(t.a, (now) => [...now, { title: 'After', text: 'Quiet.\n' }]); assert.equal(new Set((await t.list(t.a)).map(([n]) => n)).size, 5);
  });
  await check('you wrote in another chapter on each: nothing is asked', async () => {
    const t = await two(['The Quay', 'The End']); await t.write(t.a, ([x, y]) => [{ ...x, text: 'Reyes came down.\n' }, y]); await t.write(t.b, ([x, y]) => [x, { ...y, text: 'All was quiet after that.\n' }]);
    assert.deepEqual(await t.settled(await t.meet()), [[1, 'The Quay', 'Reyes came down.'], [2, 'The End', 'All was quiet after that.']]);
  });
  await check('a chapter you removed on one stays removed; one you went on writing on the other stays', async () => {
    const t = await two(['The Quay', 'The Lamp', 'The End']); await t.write(t.a, ([x, , z]) => [x, z]); await t.write(t.b, ([x, y, z]) => [{ ...x, text: 'Reyes came down.\n' }, y, z]); assert.deepEqual(titles(await t.settled(await t.meet())), ['The Quay', 'The End']);
    const u = await two(['The Quay', 'The Lamp', 'The End']); await u.write(u.a, ([x, , z]) => [x, z]); await u.write(u.b, ([x, y, z]) => [x, { ...y, text: 'The lamp burned on.\n' }, z]); const all = await u.settled(await u.meet()); assert.deepEqual([titles(all), all[1][2]], [['The Quay', 'The Lamp', 'The End'], 'The lamp burned on.']);
  });
  await check('another title on one, and another order: one chapter, not two', async () => {
    const t = await two(['The Quay', 'Chapter 2', 'The End']); await t.write(t.a, ([x, y, z]) => [z, x, { ...y, title: 'The Lamp' }]); await t.write(t.b, ([x, y, z]) => [{ ...x, text: 'Reyes came down.\n' }, y, z]);
    const all = await t.settled(await t.meet()); assert.deepEqual([...titles(all)].sort(), ['The End', 'The Lamp', 'The Quay']); assert.ok(all.some(([, , text]) => text === 'Reyes came down.')); assert.deepEqual(all.map(([n]) => n).sort(), [1, 2, 3]);
  });
  await check('both gave a new chapter without a name one: two chapters', async () => {
    const t = await two(['The Quay']); for (const [dir, title] of [[t.a, 'The Lamp'], [t.b, 'The Storm']]) { await t.write(dir, (now) => [...now, { title: 'Chapter 2', text: `${title} came.\n` }]); await t.write(dir, ([x, y]) => [x, { ...y, title }]); }
    assert.deepEqual(titles(await t.settled(await t.meet())).sort(), ['The Lamp', 'The Quay', 'The Storm']);
  });
  await check('one that is closed to agents stays closed when its number is lent to two', async () => {
    const t = await two(['The Quay']); await t.write(t.a, (now) => [...now, { title: 'The Lamp', text: 'A lamp was lit.\n' }]); await t.write(t.b, (now) => [...now, { title: 'The Storm', text: 'A storm rose.\n' }]); await setExclusion(t.b, `${t.id}/02`);
    const all = await t.settled(await t.meet()); for (const dir of [t.a, t.b]) for (const [n, title] of all) assert.equal(await isExcluded(dir, `${t.id}/${String(n).padStart(2, '0')}`), title !== 'The Quay', `${title} on ${dir === t.a ? 'the first' : 'the second'}`);
  });
  /** Which chapters agents may not read, by title, on each computer; the same on both. */
  const shut = async (t) => { const [x, y] = await Promise.all([t.a, t.b].map(async (dir) => { const out = []; for (const [n, title] of await t.list(dir)) if (await isExcluded(dir, `${t.id}/${String(n).padStart(2, '0')}`)) out.push(title); return out.sort(); })); assert.deepEqual(x, y, 'the same on both computers'); return x; };
  const refOf = async (t, title) => `${t.id}/${String((await t.list(t.a)).find((c) => c[1] === title)[0]).padStart(2, '0')}`, onBoth = async (t, fn) => { await fn(t.a); await fn(t.b); };
  const add = (title) => (now) => [...now, { title, text: `${title} came.\n` }];
  await check('a chapter you opened in a draft that is closed: another one that had its number is not opened by it, whichever keeps it', async () => {
    for (const [opened, other] of [['Zebra', 'Alpha'], ['Alpha', 'Zebra']]) {
      const t = await two(['The Quay'], [], setExclusion); await t.write(t.a, add(opened)); await setAllowance(t.a, `${t.id}/02`); await t.write(t.b, add(other)); assert.equal(await isExcluded(t.b, `${t.id}/02`), true);
      await t.settled(await t.meet()); assert.deepEqual(await shut(t), ['Alpha', 'The Quay', 'Zebra'], opened + ' was opened');
      const rules = await getExclusions(t.a);
      assert.equal((await listAlike(t.a, rules))[t.id + '/02'], t.id, 'same chapter reference on the shelf');
      for (const title of [opened, other]) { const ref = await refOf(t, title); await onBoth(t, (dir) => setAllowance(dir, ref)); assert.ok(!(await shut(t)).includes(title), title + ' opened again'); if (title === opened) assert.ok((await shut(t)).includes(other), 'and only that one'); }
    }
  });
  await check('both computers changed what is closed: the chapter that has another number now stays closed, and no question is left', async () => {
    const t = await two(['The Quay']); await t.write(t.a, add('Storm')); await setExclusion(t.a, `${t.id}/02`); await t.write(t.b, add('Harbour')); await setExclusion(t.b, 'w-other');
    await t.settled(await t.meet()); assert.deepEqual(await shut(t), ['Harbour', 'Storm']); const rules = (await Promise.all([t.a, t.b].map((dir) => fs.readFile(path.join(dir, 'privacy', 'exclusions.json'), 'utf8')))); assert.equal(rules[0], rules[1], 'the same file on both'); await t.settled(await t.meet());
  });
  await check('what you closed comes after the chapters have met, or their list came from the other computer', async () => {
    const t = await two(['The Quay']); await t.write(t.a, add('Storm')); await setExclusion(t.a, `${t.id}/02`); await t.write(t.b, add('Harbour'));
    const rules = path.join('privacy', 'exclusions.json'), said = await fs.readFile(path.join(t.a, rules)); await t.meet({ without: 'privacy/exclusions.json' }); await onBoth(t, async (dir) => { await fs.mkdir(path.join(dir, 'privacy'), { recursive: true }); await fs.writeFile(path.join(dir, rules), said); }); assert.deepEqual(await shut(t), ['Harbour', 'Storm']);
    const other = await refOf(t, 'Harbour') === `${t.id}/02` ? await refOf(t, 'Storm') : await refOf(t, 'Harbour'); assert.deepEqual(await listAlike(t.a, await getExclusions(t.a)), { [other]: `${t.id}/02` }, 'and it is shown');
  });
  await check('you open one of the two: the other stays closed, and so it is after you closed it again', async () => {
    for (const title of ['Harbour', 'Storm']) {
      const t = await two(['The Quay']), other = title === 'Storm' ? 'Harbour' : 'Storm'; await t.write(t.a, add('Storm')); await setExclusion(t.a, `${t.id}/02`); await t.write(t.b, add('Harbour')); await t.settled(await t.meet()); const ref = await refOf(t, title);
      await onBoth(t, (dir) => setExclusion(dir, ref, false)); assert.deepEqual(await shut(t), [other], title + ' opened'); await onBoth(t, (dir) => setExclusion(dir, ref)); assert.deepEqual(await shut(t), ['Harbour', 'Storm'], title + ' closed again'); await onBoth(t, (dir) => setExclusion(dir, ref, false)); assert.deepEqual(await shut(t), [other], title + ' opened again');
    }
  });
  await check('an older list that is put back does not open what was closed by the number it had', async () => {
    const t = await two(['The Quay']); await t.write(t.a, add('Storm')); const at = path.join(t.a, 'manuscripts', t.id, 'manuscript.json'), old = await fs.readFile(at); await setExclusion(t.a, `${t.id}/02`); await t.write(t.b, add('Harbour')); await t.settled(await t.meet());
    await fs.writeFile(at, asPutBack(`manuscripts/${t.id}/manuscript.json`, old, await fs.readFile(at))); for (const nn of ['02', '03']) assert.equal(await isExcluded(t.a, `${t.id}/${nn}`), true, nn);
    await t.write(t.a, add('After')); for (const nn of ['02', '03']) assert.equal(await isExcluded(t.a, `${t.id}/${nn}`), true, nn + ' after a save');
  });
  /** An agent that asks the archive itself, as those outside the app do. `hears()`: whose words it is given. */
  const agent = (dir, id) => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' }), ask = async (name, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    return { close: () => mcp.close?.(), hears: async (titles) => { const all = [await ask('search_archive', { query: 'came' })]; for (const ref of [id, `${id}/02`, `${id}/03`]) all.push(await ask('read_passage', { ref })); return titles.filter((x) => all.some((said) => said.includes(`${x} came.`))); } };
  };
  await check('an agent that asks the archive itself is given neither chapter, also one that had asked before they met', async () => {
    const t = await two(['The Quay']); await t.write(t.a, add('Storm')); await setExclusion(t.a, `${t.id}/02`); await t.write(t.b, add('Harbour')); await setExclusion(t.b, `${t.id}/02`); const early = agent(t.b, t.id); assert.deepEqual(await early.hears(['Harbour', 'Storm']), []);
    await t.settled(await t.meet()); assert.deepEqual(await early.hears(['Harbour', 'Storm']), [], 'the one from before'); early.close(); for (const dir of [t.a, t.b]) { const its = agent(dir, t.id); assert.deepEqual(await its.hears(['Harbour', 'Storm']), []); its.close(); }
    for (const [opened, other] of [['Zebra', 'Alpha'], ['Alpha', 'Zebra']]) {
      const u = await two(['The Quay'], [], setExclusion); await u.write(u.a, add(opened)); await setAllowance(u.a, `${u.id}/02`); await u.write(u.b, add(other)); await u.settled(await u.meet());
      const its = agent(u.b, u.id); assert.deepEqual(await its.hears(['Alpha', 'Zebra']), [], opened + ' was opened'); await setAllowance(u.b, await refOf(u, opened)); assert.deepEqual(await its.hears(['Alpha', 'Zebra']), [opened], opened + ' opened again'); its.close();
    }
  });
  await check('what was opened there does not open your chapter of that number here while the two lists are not one yet, or cannot be read', async () => {
    const t = await two(['The Quay'], [], setExclusion), ref = `${t.id}/02`; await t.write(t.a, add('Zebra')); await setAllowance(t.a, ref); await t.write(t.b, add('Alpha')); const list = path.join('manuscripts', t.id, 'manuscript.json'), rules = path.join('privacy', 'exclusions.json');
    await fs.copyFile(path.join(t.a, rules), path.join(t.b, rules)); const mine = await fs.readFile(path.join(t.b, list), 'utf8'), theirs = await fs.readFile(path.join(t.a, list), 'utf8'), copy = path.join(t.b, path.dirname(list), COPY(list));
    const closed = async (what) => { assert.equal(await isExcluded(t.b, ref), true, what); const its = agent(t.b, t.id); assert.deepEqual(await its.hears(['Alpha', 'Zebra']), [], what); its.close(); };
    await fs.writeFile(copy, theirs); await closed('beside it'); const said = await reconcileSyncArchive(t.b, { autoMerge: true, cleanCache: false }); assert.equal(said.status.incomplete.length, 1, 'its words have not come'); await closed('waiting for the words'); await fs.rm(copy);
    await fs.writeFile(path.join(t.b, list), `<<<<<<< HEAD\n${mine.trimEnd()}\n=======\n${theirs.trimEnd()}\n>>>>>>> other\n`); await closed('both in one'); await fs.writeFile(path.join(t.b, list), mine.slice(0, mine.length / 2)); await closed('half of it');
  });
  await check('a chapter cannot be opened while the two lists are not one yet, and what is closed stays so afterwards', async () => {
    for (const [mine, theirs] of [['Zebra', 'Alpha'], ['Alpha', 'Zebra']]) for (const whole of [true, false]) {
      const t = await two(['The Quay'], [], whole ? setExclusion : undefined), ref = `${t.id}/02`; await t.write(t.b, add(mine)); await t.write(t.a, add(theirs)); if (!whole) { await setExclusion(t.a, ref); await setExclusion(t.b, ref); }
      const at = path.join(t.b, 'manuscripts', t.id), list = 'manuscript.json', file = (await t.meta(t.a)).chapters[1].file; await fs.copyFile(path.join(t.a, 'manuscripts', t.id, file), path.join(at, file)); await fs.copyFile(path.join(t.a, 'manuscripts', t.id, list), path.join(at, COPY(list)));
      await assert.rejects(setAllowance(t.b, ref), { statusCode: 409 }); if (whole) await setExclusion(t.b, ref, false); else await assert.rejects(setExclusion(t.b, ref, false), { statusCode: 409 }); await setAllowance(t.b, ref, false); if (!whole) await setExclusion(t.b, ref); // closing it is never refused
      await reconcileSyncArchive(t.b, { autoMerge: true, cleanCache: false }); assert.equal((await t.list(t.b)).length, 3); const its = agent(t.b, t.id); assert.deepEqual(await its.hears(['Alpha', 'Zebra']), [], mine); its.close(); for (const nn of ['02', '03']) assert.equal(await isExcluded(t.b, `${t.id}/${nn}`), true, `${mine} ${nn}`);
      const own = `${t.id}/0${(await t.list(t.b)).find((c) => c[1] === mine)[0]}`; await (whole ? setAllowance(t.b, own) : setExclusion(t.b, own, false)); const now = agent(t.b, t.id); assert.deepEqual(await now.hears(['Alpha', 'Zebra']), [mine], mine + ' can be opened now'); now.close();
    }
  });
  await check('a list that git wrote two into, or that cannot be read, opens nothing that was closed by the number it had', async () => {
    const t = await two(['The Quay']); await t.write(t.a, add('Storm')); await setExclusion(t.a, `${t.id}/02`); await t.write(t.b, add('Harbour')); await t.settled(await t.meet()); const at = path.join(t.a, 'manuscripts', t.id, 'manuscript.json'), now = (await fs.readFile(at, 'utf8')).trimEnd();
    for (const text of [`<<<<<<< HEAD\n${now}\n=======\n${now.replace('"Salt"', '"Salt and Sand"')}\n>>>>>>> other\n`, now.replace('"title"', '"title')]) { await fs.writeFile(at, text); for (const nn of ['02', '03']) assert.equal(await isExcluded(t.a, `${t.id}/${nn}`), true, nn); }
  });
  await check('another title and nothing else on one, other words elsewhere on the other: the new title stays, whichever list is the later', async () => {
    for (const [renames, writes] of [['a', 'b'], ['b', 'a']]) for (const words of ['Short.\n', 'Reyes came down in the evening, and stood there a long while.\n']) {
      const t = await two(['The Quay', 'Chapter 2']); await t.write(t[renames], ([x, y]) => [x, { ...y, title: 'The Lamp' }]); await t.write(t[writes], ([x, y]) => [{ ...x, text: words }, y]);
      const one = path.join(t[writes], 'manuscripts', t.id, 'manuscript.json'), meta = JSON.parse(await fs.readFile(one, 'utf8')); meta.chapters[0].lastEdited = '2099-01-01'; await fs.writeFile(one, JSON.stringify(meta, null, 2)); // the later one
      assert.deepEqual(titles(await t.settled(await t.meet())), ['The Quay', 'The Lamp']);
    }
  });
  await check('a chapter you put into the folder yourself keeps its number', async () => {
    const t = await two(['The Quay']); await t.write(t.a, add('Lamp')); await t.write(t.b, add('Storm')); await fs.writeFile(path.join(t.b, 'manuscripts', t.id, '03-epilogue.md'), 'It was over.\n');
    const all = await t.settled(await t.meet()); assert.deepEqual(titles(all).sort(), ['Epilogue', 'Lamp', 'Storm', 'The Quay']); assert.equal(all.find(([, title]) => title === 'Epilogue')[0], 3);
  });
  await check('the words of a new chapter have not come yet: it waits for them', async () => {
    const t = await two(['The Quay']); await t.write(t.a, ([x]) => [{ ...x, text: 'Reyes came down.\n' }]); await t.write(t.b, (now) => [...now, { title: 'The Storm', text: 'A storm rose.\n' }]); const late = `manuscripts/${t.id}/02-the-storm.md`;
    const [first] = await t.meet({ without: late }); assert.deepEqual([first.conflicts.length, first.status.incomplete.length], [0, 1]); await fs.cp(path.join(t.b, late), path.join(t.a, late)); const again = await reconcileSyncArchive(t.a, { autoMerge: true, cleanCache: false });
    assert.deepEqual([again.status.incomplete.length, titles(await t.list(t.a))], [0, ['The Quay', 'The Storm']]);
  });
  await check('a part on each: both are there, and each chapter stands in its own', async () => {
    const t = await two(['The Quay']); await t.write(t.a, ([x]) => [{ isPart: 1, title: 'Sea' }, x, { title: 'The Lamp', text: 'A lamp was lit.\n' }]); await t.write(t.b, ([x]) => [x, { isPart: 1, title: 'Land' }, { title: 'The Storm', text: 'A storm rose.\n' }]); const all = await t.settled(await t.meet()), { parts, chapters } = await t.meta(t.a);
    const partOf = (title) => parts.find((p) => p.n === chapters.find((c) => c.title === title).part)?.title; assert.deepEqual([all.length, partOf('The Lamp'), partOf('The Storm')], [3, 'Sea', 'Land']);
  });
  await check('a part that has another title on one is one part, and a chapter that came on the other stands in it', async () => {
    const t = await two(['The Quay'], [{ isPart: 1, title: 'Sea' }]); await t.write(t.a, (now) => [{ isPart: 1, title: 'Ocean' }, ...now]); await t.write(t.b, (now) => [{ isPart: 1, title: 'Sea' }, ...now, { title: 'The Storm', text: 'A storm rose.\n' }]);
    assert.deepEqual(titles(await t.settled(await t.meet())), ['The Quay', 'The Storm']); const { parts, chapters } = await t.meta(t.a); assert.equal(parts.length, 1); assert.deepEqual(chapters.map((c) => c.part), [parts[0].n, parts[0].n]);
  });
} finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
