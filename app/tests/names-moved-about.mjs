#!/usr/bin/env node
// The rules about notes go with their words when another program moves the files about: moved, copied, laid over each other,
// spelled another way, two that change places, and the same with folders. First some by name with the app running, then many
// by chance, which is the same each time: a run that fails says its number, and RUN=<number> repeats it. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { agentAccess, readPrivacyDoc } from '../server/notes/privacy.mjs';

const RUNS = Number(process.env.RUNS) || 60, STEPS = 6, only = process.env.RUN ? [Number(process.env.RUN)] : null;
let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
};
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-moved-about-'));
/** Two names that differ only in how an accent is written can lie side by side here. */
const apart = await (async () => {
  await fs.writeFile(path.join(tmp, 'é'.normalize('NFC')), '1');
  await fs.writeFile(path.join(tmp, 'é'.normalize('NFD')), '2');
  return (await fs.readFile(path.join(tmp, 'é'.normalize('NFC')), 'utf8')) === '1';
})();

const PLAIN = { 'Cafe.md': 1, 'Harbour.md': 0, 'Shut/Plan.md': 1, 'Shut/Deep/Oil.md': 1, 'Open/Plan.md': 0, 'Open/Sail.md': 0, 'Open/Deep/Oil.md': 0, 'Senal.md': 0 };
const NAMES = { Cafe: 'Café', Shut: 'Été', Deep: 'Über', Oil: 'Öl', Senal: 'Señal' };
const accented = (rel) => rel.replace(/\w+/g, (word) => NAMES[word] || word);
const ways = { plain: (rel) => rel, 'files in one': (rel) => accented(rel).normalize('NFC'), 'files in two': (rel) => accented(rel).normalize('NFD') };

async function run(way, n) {
  let seed = n * 7919 + 17;
  const chance = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % k; }, one = (list) => list[chance(list.length)];
  const dir = path.join(tmp, `${way.replaceAll(' ', '-')}-${n}`), top = path.join(dir, 'memory', 'notes'), at = (rel) => path.join(top, ...rel.split('/'));
  const file = ways[way], secret = new Set(), said = [];
  for (const [rel, shut] of Object.entries(PLAIN)) {
    const word = `w${secret.size}-${rel.replace(/\W/g, '')}`;
    await fs.mkdir(path.dirname(at(file(rel))), { recursive: true });
    await fs.writeFile(at(file(rel)), n % 2 ? `The quince of ${word}. stood by the wall for a very long time, and nobody ever asked whose it was.\n` : `quince of ${word}.\n`);
    if (shut) secret.add(word);
  }
  // The rules are spelled the other way than the files.
  const rule = (ref) => ({ ref: way === 'files in two' ? ref.normalize('NFC') : ref.normalize('NFD'), kind: 'item', label: '', added: '2026-05-01' });
  await fs.mkdir(path.join(dir, 'privacy'), { recursive: true });
  await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: [rule(`note:${file('Cafe.md')}`), rule(`note-folder:${file('Shut')}`)], allow: [] }));
  // Notes that were written a while ago, each at its own time; most programs that copy one keep that too.
  let old = Date.parse('2026-03-01');
  const aged = (rel) => { old += 60_000; return fs.utimes(at(rel), new Date(old), new Date(old)); };
  for (const rel of Object.keys(PLAIN)) await aged(file(rel));
  await learnNoteRules(dir);

  const all = async () => {
    const entries = await fs.readdir(top, { withFileTypes: true, recursive: true }), rel = (e) => path.relative(top, path.join(e.parentPath, e.name)).replaceAll('\\', '/');
    return { files: entries.filter((e) => e.isFile()).map(rel).sort(), folders: entries.filter((e) => e.isDirectory()).map(rel).sort() };
  };
  /** Two change places, by way of a name that counts as in the making or of one outside; the rules may be learnt at any moment of it. */
  const swap = async (a, b) => {
    const by = chance(2) ? at('z.tmp') : path.join(dir, 'z.md'), learn = async () => { if (!chance(3)) { said.push('learnt'); await learnNoteRules(dir); } };
    for (const [from, to] of [[at(a), by], [at(b), at(a)], [by, at(b)]]) { await fs.rename(from, to); if (to !== at(b)) await learn(); }
  };
  /** They change what they hold: one is copied outside, the other over it, and the first over that. */
  const exchange = async (a, b) => {
    const isNew = chance(2), out = path.join(dir, 'held.md'), lay = async (from, to) => { if (isNew) await fs.rm(to, { force: true }); await fs.copyFile(from, to); };
    await fs.copyFile(at(a), out);
    await lay(at(b), at(a)); await aged(a);
    if (chance(3)) { said.push('learnt'); await learnNoteRules(dir); }
    await lay(out, at(b)); await aged(b);
  };
  const away = [];
  const other = (rel) => { const by = rel.split('/'), name = by.pop(); return [...by, name.normalize(name.normalize('NFC') === name ? 'NFD' : 'NFC')].join('/'); };
  const free = async (rel) => !(await all()).files.concat((await all()).folders).some((x) => x.normalize('NFC').toLowerCase() === rel.normalize('NFC').toLowerCase());
  for (let step = 0; step < STEPS; step++) {
    // One to three things at once, before anything is learnt.
    for (let k = 1 + chance(3); k > 0; k--) {
      const { files, folders } = await all(), what = one(['move', 'copy', 'over', 'lay', 'respell', 'swap', 'swap', 'folder', 'folders', 'away', 'back', 'exchange']), a = one(files), b = one(files), f = one(folders), g = one(folders), to = `${one(['', 'Open/', 'New/'])}${file(one(['Cafe.md', 'Oil.md', 'Later.md', 'Senal.md']))}`;
      if (what === 'move' || what === 'copy') {
        if (!(await free(to))) continue;
        await fs.mkdir(path.dirname(at(to)), { recursive: true });
        if (what === 'move') await fs.rename(at(a), at(to)); else { await fs.copyFile(at(a), at(to)); await aged(to); }
        said.push(`${what} ${a} > ${to}`);
      } else if (what === 'over' && a !== b) { await fs.rename(at(a), at(b)); said.push(`over ${a} > ${b}`); }
      else if (what === 'lay' && a !== b) { await fs.copyFile(at(a), at(b)); await aged(b); said.push(`lay a copy of ${a} over ${b}`); }
      else if (what === 'respell' && other(a) !== a && !files.includes(other(a))) { await fs.rename(at(a), at(other(a))); said.push(`respell ${a}`); }
      else if (what === 'swap' && a !== b) { await swap(a, b); said.push(`swap ${a} <> ${b}`); }
      else if (what === 'exchange' && a !== b) { await exchange(a, b); said.push(`exchange ${a} >< ${b}`); }
      else if (what === 'away' && files.length > 2) { away.push(`out${step}-${k}.md`); await fs.rename(at(a), path.join(dir, away.at(-1))); said.push(`away ${a}`); }
      else if (what === 'back' && away.length && (await free(to))) { await fs.mkdir(path.dirname(at(to)), { recursive: true }); await fs.rename(path.join(dir, away.shift()), at(to)); said.push(`back as ${to}`); }
      else if (what === 'folder' && f) { const there = file(one(['Moved', 'Open/Cafe'])); if (there.startsWith(`${f}/`) || !(await free(there))) continue; await fs.mkdir(path.dirname(at(there)), { recursive: true }); await fs.rename(at(f), at(there)); said.push(`folder ${f} > ${there}`); }
      else if (what === 'folders' && f && g && f !== g && !f.startsWith(`${g}/`) && !g.startsWith(`${f}/`)) { await swap(f, g); said.push(`folders ${f} <> ${g}`); }
    }
    await learnNoteRules(dir);
    const access = agentAccess(await readPrivacyDoc(dir));
    for (const rel of (await all()).files) {
      const word = /quince of ([\w-]+)\./.exec(await fs.readFile(at(rel), 'utf8'))[1];
      if (secret.has(word)) assert.ok(!access(rel).allowed, `run ${n}: ${word} is at ${rel} without its rule, after ${said.join('; ')}`);
    }
    said.push('|');
  }
  await fs.rm(dir, { recursive: true, force: true });
}

/** An archive with these notes and rules, with the app running or closed, and what an agent gets to read and to find in it. */
async function made(name, notes, { items, allow = [] }, act, { closed = false } = {}) {
  const dir = path.join(tmp, name), top = path.join(dir, 'memory', 'notes'), at = (rel) => path.join(top, ...rel.split('/')), rule = (ref) => ({ ref, kind: 'item', label: '', added: '2026-05-01' });
  for (const [rel, text] of Object.entries(notes)) { await fs.mkdir(path.dirname(at(rel)), { recursive: true }); await fs.writeFile(at(rel), text); }
  await fs.mkdir(path.join(dir, 'privacy'), { recursive: true });
  await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: items.map(rule), allow: allow.map(rule) }));
  const cache = path.join(dir, '.alexandria', 'note-prints.json'), words = [...new Set(Object.values(notes).map((text) => /quince (?:of )?(\w+)/i.exec(text)[1]))];
  let srv = await startServer({ archiveDir: dir, port: 0 });
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  const come = async () => {
    const tool = async (name, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    const files = (await fs.readdir(top, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(top, path.join(e.parentPath, e.name)).replaceAll('\\', '/'));
    let read = '';
    for (const rel of files) read += await tool('read_passage', { ref: `note:${rel}` });
    const of = (text) => words.filter((w) => text.includes(w)).sort().join(' ');
    return [of(read), of(await tool('search_archive', { query: 'quince' }))];
  };
  const is = async (want, when, maybe = []) => {
    const all = [...want].sort().join(' '), until = Date.now() + 15_000;
    // Never more than that, at no moment; and the open ones once all is learnt and in the index. `maybe`: learnt in the middle of a
    // change of places, the rule has gone along with the words, and what was open before is open.
    for (;;) {
      const got = await come();
      for (const one of got) assert.ok(one.split(' ').filter(Boolean).every((w) => want.includes(w) || maybe.includes(w)), `${when}: ${one} instead of ${all}`);
      if (got.every((one) => want.every((w) => one.split(' ').includes(w)))) return;
      assert.ok(Date.now() < until, `${when}: ${got.join(' / ')} instead of ${all}`);
      await new Promise((next) => setTimeout(next, 100));
    }
  };
  /** Which of them an agent may read, once all is learnt. */
  const may = async (want, when) => {
    for (let i = 0; ; i++) {
      await come(); // asked as an agent does, the rules are learnt first
      const access = agentAccess(await readPrivacyDoc(dir)), now = Object.fromEntries(Object.keys(want).map((rel) => [rel, access(rel).allowed]));
      if (JSON.stringify(now) === JSON.stringify(want)) return;
      if (i > 20) assert.deepEqual(now, want, when);
      await new Promise((next) => setTimeout(next, 100));
    }
  };
  const known = async () => { for (let i = 0; i < 100; i++) { const now = await fs.readFile(cache, 'utf8').then(JSON.parse, () => null); if (now && Object.keys(notes).every((rel) => now.seen.includes(rel))) return; await new Promise((next) => setTimeout(next, 50)); } throw new Error('The rules were not learnt'); };
  const swap = async (a, b) => { await fs.rename(at(a), at('z.tmp')); await fs.rename(at(b), at(a)); await fs.rename(at('z.tmp'), at(b)); };
  try {
    await known();
    if (closed) { await srv.close(); srv = null; }
    await act({ at, swap, is, may });
  } finally {
    await mcp.close?.();
    await srv?.close();
    closeNoteIndex(dir); closeArchiveIndex(dir);
  }
}
const long = (word) => `The quince of ${word} stood by the wall for a very long time, and nobody ever asked whose it was.\n`, short = (word) => `quince of ${word}\n`, few = (word) => `# Quince ${word}\n`;

try {
  for (const closed of [false, true]) {
    const when = closed ? 'with the app closed' : 'with the app running';
    await check(`two notes that change places, ${when}`, () => made(`notes-${closed}`, { 'Café.md': long('agate'), 'Harbour.md': long('onyx'), 'Sail.md': long('topaz') }, { items: ['note:Café.md'] }, async ({ swap, is }) => {
      await is(['onyx', 'topaz'], 'At first');
      await swap('Café.md', 'Harbour.md');
      await is(['topaz'], 'Changed places', closed ? [] : ['onyx']);
      await swap('Harbour.md', 'Sail.md');
      await is([], 'And once more', closed ? [] : ['onyx', 'topaz']);
    }, { closed }));
    await check(`two notes that change places one after the other, ${when}`, () => made(`slow-${closed}`, { 'Café.md': long('agate'), 'Harbour.md': long('onyx'), 'Sail.md': long('topaz') }, { items: ['note:Café.md'] }, async ({ at, is }) => {
      await is(['onyx', 'topaz'], 'At first');
      await fs.rename(at('Café.md'), at('../z.md'));
      await is(['onyx', 'topaz'], 'One is away');
      await fs.rename(at('Harbour.md'), at('Café.md'));
      await is(['topaz'], 'The other is in its place');
      await fs.rename(at('../z.md'), at('Harbour.md'));
      await is(['topaz'], 'And it is in the place of the other');
    }, { closed }));
    await check(`short notes that change places one after the other, or are away for a while, ${when}`, () => made(`short-slow-${closed}`, { 'Café.md': short('agate'), 'Shut/One.md': short('garnet'), 'Shut/Two.md': short('beryl'), 'Harbour.md': short('onyx'), 'Sail.md': short('topaz'), 'Plan.md': long('opal') }, { items: ['note:Café.md', 'note-folder:Shut'] }, async ({ at, is }) => {
      await is(['onyx', 'opal', 'topaz'], 'At first');
      for (const [from, to, by, left] of [['Café.md', 'Harbour.md', 'z.tmp', ['opal', 'topaz']], ['Shut/One.md', 'Sail.md', '../z.md', ['opal']]]) {
        await fs.rename(at(from), at(by));
        await is([...left, to === 'Sail.md' ? 'topaz' : 'onyx'], `${from} is away`);
        await fs.rename(at(to), at(from));
        await is(left, `${to} is in its place`);
        await fs.rename(at(by), at(to));
        await is(left, `And ${from} is in the place of ${to}`);
      }
      await fs.rename(at('Shut/Two.md'), at('../z.md'));
      await is(['opal'], 'Taken out');
      await fs.writeFile(at('Shut/Two.md'), short('jade'));
      await is(['opal'], 'Another has its name');
      await fs.copyFile(at('../z.md'), at('New.md'));
      await is(['opal'], 'A copy of it comes back');
      await fs.copyFile(at('Shut/Two.md'), at('Newer.md'));
      await is(['opal'], 'And one of the other');
      await fs.copyFile(at('Shut/Two.md'), at('Plan.md'));
      await is([], 'Laid over an open one');
    }, { closed }));
    await check(`one that is written anew as it changes places, and an open one that has the words of a short one, ${when}`, () => made(`anew-${closed}`, { 'Café.md': long('agate'), 'Harbour.md': long('onyx'), 'Sail.md': long('topaz'), 'Shut/One.md': short('beryl'), 'One.md': short('beryl') }, { items: ['note:Café.md', 'note-folder:Shut'] }, async ({ at, swap, is }) => {
      const save = async (rel, text) => { await fs.writeFile(at('../save'), text); await fs.rename(at('../save'), at(rel)); };
      await is(['beryl', 'onyx', 'topaz'], 'At first');
      await swap('Café.md', 'Harbour.md');
      await save('Harbour.md', long('agate').replace('stood', 'stands'));
      await is(['beryl', 'topaz'], 'Changed places');
      await save('Sail.md', long('topaz').replace('stood', 'stands'));
      await save('One.md', short('beryl'));
      await is(['beryl', 'topaz'], 'Open ones that are saved');
      await fs.rm(at('Shut/One.md'));
      await is(['beryl', 'topaz'], 'One of two is gone');
      await fs.writeFile(at('Two.md'), short('beryl'));
      await is(['beryl', 'topaz'], 'Another begins with the same words');
      // Saved as a new file, three times: what it held for a moment is remembered of a short one as of a long one.
      for (const word of ['topaz', 'opal', 'agate']) { await save('Harbour.md', short(word)); await is(['beryl', 'topaz'], `Saved with ${word}`); }
      await fs.writeFile(at('Three.md'), short('topaz'));
      await fs.rm(at('Sail.md'));
      await is(['beryl'], 'Another with what it held before');
    }, { closed }));
    await check(`away while its folder gets another name, ${when}`, () => made(`away-${closed}`, { 'Shut/One.md': short('agate'), 'Shut/Two.md': long('garnet'), 'Shut/Three.md': few('beryl'), 'Shut/Oil.md': short('coral'), 'Open/One.md': short('onyx'), 'Open/Three.md': few('topaz') }, { items: ['note-folder:Shut'] }, async ({ at, is }) => {
      await is(['onyx', 'topaz'], 'At first');
      for (const n of ['One', 'Two', 'Three']) await fs.rename(at(`Shut/${n}.md`), at(`../${n}.md`));
      await is(['onyx', 'topaz'], 'Three are away');
      await fs.rename(at('Shut'), at('Came'));
      await is(['onyx', 'topaz'], 'Another name');
      await fs.mkdir(at('Shut'));
      await fs.writeFile(at('Shut/One.md'), short('jade'));
      await is(['onyx', 'topaz'], 'Another folder has the old one');
      for (const n of ['One', 'Two', 'Three']) await fs.rename(at(`../${n}.md`), at(`Sail ${n}.md`));
      await is(['onyx', 'topaz'], 'And they are back');
    }, { closed }));
    await check(`two that change what they hold, one after the other, ${when}`, () => made(`held-${closed}`, { 'Shut/One.md': short('agate'), 'Shut/Two.md': long('garnet'), 'Open/One.md': short('onyx'), 'Open/Two.md': long('topaz'), 'Harbour.md': short('opal') }, { items: ['note-folder:Shut'] }, async ({ at, is }) => {
      await is(['onyx', 'opal', 'topaz'], 'At first');
      const copy = async (from, to, isNew) => { if (isNew) await fs.rm(at(to), { force: true }); await fs.copyFile(at(from), at(to)); };
      for (const [n, isNew, left] of [['One', false, ['opal', 'topaz']], ['Two', true, ['opal']]]) {
        await copy(`Shut/${n}.md`, '../z.md');
        await copy(`Open/${n}.md`, `Shut/${n}.md`, isNew);
        await is([...left, n === 'One' ? 'onyx' : 'topaz'], 'One holds what the other does');
        await copy('../z.md', `Open/${n}.md`, isNew);
        await is(left, 'And the other what this one did');
      }
    }, { closed }));
    await check(`what says nothing is no sign, and an open one that only gets another name stays open, ${when}`, () => made(`nothing-${closed}`, { 'Shut/One.md': few('agate'), 'Shut/Two.md': short('garnet'), 'Shut/Three.md': long('coral'), 'Open/One.md': few('agate'), 'Open/Two.md': short('garnet'), 'Open/Three.md': long('coral'), 'Open/Four.md': long('topaz') }, { items: ['note-folder:Shut'] }, async ({ at, is, may }) => {
      await is(['agate', 'coral', 'garnet', 'topaz'], 'At first');
      await fs.mkdir(at('New'));
      for (const n of ['One', 'Two', 'Three']) await fs.rename(at(`Open/${n}.md`), at(`New/${n} more.md`));
      await fs.writeFile(at('Open/Five.md'), few('agate'));
      await fs.writeFile(at('Open/Four.md'), few('agate'));
      await may({ 'New/One more.md': true, 'New/Two more.md': true, 'New/Three more.md': true, 'Open/Five.md': true, 'Open/Four.md': true, 'Shut/One.md': false, 'Shut/Two.md': false, 'Shut/Three.md': false }, 'Another name, a new one, and one that is written in');
      await fs.copyFile(at('Shut/Two.md'), at('Open/Six.md'));
      await may({ 'Open/Six.md': false, 'New/Two more.md': true }, 'A copy of a private one');
      await fs.rename(at('Shut/One.md'), at('Open/Seven.md'));
      await may({ 'Open/Seven.md': false, 'Open/Five.md': true, 'New/One more.md': true }, 'The private one itself');
    }, { closed }));
    await check(`a copy laid over an open note, and two alike in size and time, ${when}`, () => made(`copy-${closed}`, { 'Café.md': long('agate'), 'Harbour.md': long('onyx'), 'Sail.md': long('topaz'), 'Plan.md': long('beryl'), 'Shut.md': long('coral') }, { items: ['note:Café.md', 'note:Shut.md'] }, async ({ at, swap, is }) => {
      await is(['beryl', 'onyx', 'topaz'], 'At first');
      await fs.copyFile(at('Café.md'), at('Harbour.md'));
      await is(['beryl', 'topaz'], 'Laid over');
      await fs.copyFile(at('Café.md'), at('../z.md'));
      await fs.rename(at('Sail.md'), at('New.md'));
      await fs.rename(at('../z.md'), at('Sail.md'));
      await is(['beryl', 'topaz'], 'A copy in the place of one that moved');
      for (const rel of ['Plan.md', 'Shut.md']) await fs.utimes(at(rel), new Date('2026-03-01'), new Date('2026-03-01'));
      await is(['beryl', 'topaz'], 'The same time');
      await swap('Shut.md', 'Plan.md');
      await is(['topaz'], 'And changed places');
    }, { closed }));
    await check(`two folders that change places, ${when}`, () => made(`folders-${closed}`, { 'Été/Plan.md': long('agate'), 'Été/Deep/Oil.md': long('garnet'), 'Open/Plan.md': long('onyx'), 'Open/Sail.md': long('topaz'), 'Harbour.md': long('beryl') }, { items: ['note-folder:Été'] }, async ({ at, swap, is }) => {
      await is(['beryl', 'onyx', 'topaz'], 'At first');
      await swap('Été', 'Open');
      await is(['beryl'], 'Changed places');
      await fs.writeFile(at('Open/New.md'), long('beryl').replace('stood', 'stands'));
      await fs.rm(at('Harbour.md'));
      await is([], 'One that came into it later');
    }, { closed }));
    await check(`short notes, those written anew, and one you had opened, ${when}`, () => made(`short-${closed}`, { 'Shut/One.md': short('agate'), 'Shut/Two.md': long('garnet'), 'Shut/Three.md': long('beryl'), 'Shut/May.md': long('onyx'), 'One.md': short('topaz'), 'Two.md': long('jasper'), 'Same.md': short('opal') }, { items: ['note-folder:Shut'], allow: ['note:Shut/May.md'] }, async ({ at, swap, is }) => {
      await is(['jasper', 'onyx', 'opal', 'topaz'], 'At first');
      await swap('Shut/One.md', 'One.md');
      await is(['jasper', 'onyx', 'opal'], 'Short ones');
      const [a, b] = [await fs.readFile(at('Shut/Two.md')), await fs.readFile(at('Two.md'))];
      await fs.writeFile(at('Two.md'), a); await fs.writeFile(at('Shut/Two.md'), b);
      for (const rel of ['Two.md', 'Shut/Two.md']) await fs.utimes(at(rel), new Date('2026-03-01'), new Date('2026-03-01')); // with a time of long ago
      await is(['onyx', 'opal'], 'Written anew');
      await swap('Shut/Three.md', 'Shut/May.md');
      await is(['opal'], 'With one you had opened');
    }, { closed }));
  }
  await check('a note that holds what another held stays as it is when that one is written in', () => made('twins', { 'Shut/New.md': long('agate'), 'New.md': long('agate'), 'Shut/May.md': long('onyx'), 'Shut/Twin.md': long('onyx') }, { items: ['note-folder:Shut'], allow: ['note:Shut/May.md'] }, async ({ at, is }) => {
    await is(['agate', 'onyx'], 'At first');
    await fs.utimes(at('Shut/New.md'), new Date('2026-03-01'), new Date('2026-03-01')); // they are not of the same moment
    await is(['agate', 'onyx'], 'Touched');
    await fs.writeFile(at('Shut/Twin.md'), long('garnet'));
    await fs.writeFile(at('Shut/New.md'), long('garnet'));
    await new Promise((next) => setTimeout(next, 600));
    await is(['agate', 'onyx'], 'Written in');
  }));
  await check('a folder that takes the place of another has what is in it looked at, as old as it may be', async () => {
    const dir = path.join(tmp, 'folder-in-place'), top = path.join(dir, 'memory', 'notes'), at = (rel) => path.join(top, ...rel.split('/'));
    for (const folder of ['Shut', 'Open', '../../away']) await fs.mkdir(at(folder), { recursive: true });
    await fs.mkdir(path.join(dir, 'privacy'));
    await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: [{ ref: 'note-folder:Shut', kind: 'item', label: '', added: '2026-05-01' }], allow: [] }));
    for (const [rel, word] of [['Shut/Plan.md', 'agate'], ['Open/Plan.md', 'onyx'], ['Open/Sail.md', 'topaz'], ['../../away/Plan.md', 'agate'], ['../../away/Sail.md', 'beryl']]) await fs.writeFile(at(rel), long(word));
    const may = async () => { await learnNoteRules(dir); const access = agentAccess(await readPrivacyDoc(dir)); return ['Open/Plan.md', 'Open/Sail.md'].map((rel) => access(rel).allowed); };
    await new Promise((next) => setTimeout(next, 60));
    assert.deepEqual(await may(), [true, true], 'At first');
    await fs.rename(at('Open'), at('../../before')); await fs.rename(at('../../away'), at('Open'));
    assert.deepEqual(await may(), [false, true], 'In its place');
  });
  await check('a private copy of an open note leaves that open, also when one of them is touched', async () => {
    for (let n = 0; n < 5; n++) {
      const dir = path.join(tmp, `copy-of-${n}`), top = path.join(dir, 'memory', 'notes'), at = (rel) => path.join(top, ...rel.split('/'));
      const is = async (when) => { await learnNoteRules(dir); const access = agentAccess(await readPrivacyDoc(dir)); for (const rel of ['Harbour.md', 'Sail.md']) assert.ok(access(rel).allowed, `${when}, ${rel} (${n})`); };
      await fs.mkdir(at('Shut'), { recursive: true });
      await fs.mkdir(path.join(dir, 'privacy'));
      await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: [{ ref: 'note-folder:Shut', kind: 'item', label: '', added: '2026-05-01' }], allow: [] }));
      for (const rel of ['Harbour.md', 'Sail.md']) await fs.writeFile(at(rel), long('agate'));
      for (const rel of ['One', 'Two', 'Three', 'Four']) await fs.writeFile(at(`Shut/${rel}.md`), long('agate'));
      // Learnt at once, and once more within the same moment.
      await is('At first'); await is('Again'); await is('And again');
      await fs.utimes(at('Shut/One.md'), new Date('2026-03-01'), new Date('2026-03-01'));
      await is('Touched');
      await fs.utimes(at('Sail.md'), new Date('2026-02-01'), new Date('2026-02-01'));
      await fs.rm(at('Sail.md')); await fs.writeFile(at('Sail.md'), long('onyx')); await fs.utimes(at('Sail.md'), new Date('2026-02-01'), new Date('2026-02-01'));
      await is('Another');
      await fs.copyFile(at('Sail.md'), at('Shut/Sail.md')); await fs.utimes(at('Shut/Sail.md'), new Date('2026-02-01'), new Date('2026-02-01'));
      await is('Copied'); await is('Copied, and learnt again');
      await fs.writeFile(at('Shut/One.md'), long('topaz'));
      await is('Written in');
    }
  });
  for (const way of Object.keys(ways)) {
    await check(`${way}: the rules are where their words are, ${RUNS} times by chance`, async () => {
      const wrong = [];
      const left = only?.slice() || Array.from({ length: RUNS }, (_, i) => i + 1);
      await Promise.all(Array.from({ length: 10 }, async () => { while (left.length) await run(way, left.shift()).catch((err) => wrong.push(err.message)); }));
      assert.equal(wrong.length, 0, `${wrong.length} of ${RUNS}: ${wrong.sort((a, b) => a.length - b.length).slice(0, 3).join(' // ')}`);
    });
  }
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
console.log(`failed: ${failed}${apart ? '' : ' (two spellings of one name cannot lie side by side here)'}`);
process.exit(failed ? 1 : 0);
