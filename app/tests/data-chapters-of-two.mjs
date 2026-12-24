#!/usr/bin/env node
// A draft you write on two computers that are apart. Its list of chapters is written with every save, so there are two of it
// whenever you wrote on both. Every chapter is there afterwards, under a number of its own and at its place, what you removed
// stays removed, and nobody is asked to choose between two files of data. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { isExcluded, setExclusion } from '../server/memory/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0, made = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 700)}`); } };
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-chapters-')), COPY = 'manuscript.sync-conflict-20260502-101010-ABCDEFG.json';
const files = async (dir) => { const out = new Map(); for (const e of await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) if (e.isFile()) { const at = path.join(e.parentPath, e.name), rel = path.relative(dir, at).split(path.sep).join('/'); if (!rel.startsWith('.alexandria/') && !/\.tmp$/.test(rel)) /* one that is just being written */ out.set(rel, await fs.readFile(at)); } return out; };

/** A draft with these chapters on two computers. `write(side, change)` saves as the Studio does; `meet()` carries everything over, both ways. */
async function two(chapters, parts = []) {
  const root = path.join(tmp, String((made += 1))), a = path.join(root, 'a'), b = path.join(root, 'b'), { manuscript } = await createManuscript(a, { title: 'Salt' }), id = manuscript.id;
  /** `order`: numbers, titles of new chapters, or { part }; `texts` by title. */
  const write = async (dir, fn) => {
    const d = await getDraft(dir, id), now = d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title, part: c.part })), texts = {}, words = {}; for (const c of now) words[c.title] = d.texts[String(c.n).padStart(2, '0')]?.text;
    const next = fn(now), order = []; let n = Math.max(d.manuscript.nextN || 1, ...now.map((c) => c.n + 1));
    for (const c of next) { if (c.isPart) { order.push({ part: c.isPart, title: c.title }); continue; } const its = { n: c.n ?? n++, title: c.title }; order.push(its); if (c.text !== undefined) texts[its.n] = c.text; }
    await saveDraft(dir, id, { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order, texts });
  };
  await write(a, () => [...parts, ...chapters.map((title) => ({ title, text: `${title} begins.\n` }))]); const start = await files(a);
  for (const [rel, bytes] of start) { const at = path.join(b, ...rel.split('/')); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, bytes); }
  const meet = async ({ without = null } = {}) => {
    const [x, y] = [await files(a), await files(b)], same = (p, q) => (p === undefined || q === undefined ? p === q : p.equals(q));
    for (const [dir, here, there] of [[a, x, y], [b, y, x]]) for (const rel of new Set([...here.keys(), ...there.keys(), ...start.keys()])) {
      const [mine, theirs, was] = [here.get(rel), there.get(rel), start.get(rel)], at = path.join(dir, ...rel.split('/')); if (same(mine, theirs) || same(theirs, was) || rel === without) continue;
      if (theirs === undefined) { if (same(mine, was)) await fs.rm(at); continue; } // one that was changed here is not taken away
      await fs.mkdir(path.dirname(at), { recursive: true }); if (mine !== undefined && !same(mine, was) && path.basename(rel) === 'manuscript.json') await fs.writeFile(path.join(path.dirname(at), COPY), theirs); else if (mine === undefined || same(mine, was)) await fs.writeFile(at, theirs);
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
