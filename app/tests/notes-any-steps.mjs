#!/usr/bin/env node
// Whatever another program does with your notes, in any order, a private one stays private and an open one that nobody
// touched stays open. Rows of steps are made up from a number, which a failure names:
// ROWS=1 FIRST=<number> node tests/notes-any-steps.mjs repeats one, ROWS=500 looks at more.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { captureArchiveSnapshot, restorePageVersion } from '../server/history/engine.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { learnNoteRules, notesNow } from '../server/notes/moved-outside.mjs';
import { isNoteAllowedForAgents, setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createNote, saveNote } from '../server/notes/store.mjs';

const ROWS = Number(process.env.ROWS) || 36, FIRST = Number(process.env.FIRST) || 1, STEPS = 14;
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-any-steps-')));
const TEMPLATE = '# Page\n\nWhat happened, who was there, what was said, and what is to be done next.\n';
let failed = 0;

/** The same numbers for the same beginning. */
function numbers(seed) {
  let a = seed * 0x9e3779b1;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

async function archive(name) {
  const dir = path.join(root, name), at = (rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
  await ensureArchiveLayout(dir);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  const call = async (tool, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } })).result.content.map((x) => x.text).join('\n');
  return { dir, at, put, call, read: (rel) => call('read_passage', { ref: `note:${rel}` }), close: () => mcp.close?.() };
}

async function row(seed) {
  const random = numbers(seed), one = (list) => list[Math.floor(random() * list.length)], isAppOpen = seed % 5 === 0;
  const o = await archive(`row-${seed}`), { at, dir } = o, done = [];
  let srv = null, count = 0, mustAsk = false;
  // Each text has a word of its own: `hushword…` in what is private from the beginning, `freeword…` in the others.
  const text = (kind) => { count += 1; return `# A page\n\nHere is ${kind}word${count}q, and enough other words that nobody takes it for an empty one.\n`; };
  const hushed = [], said = new Set(), untouched = new Map();
  const secret = () => { hushed.push(text('hush')); return hushed.at(-1); };
  const files = (from = '') => fs.readdirSync(at(from) || at('.'), { withFileTypes: true }).flatMap((e) => { const rel = from ? `${from}/${e.name}` : e.name; return e.isDirectory() ? files(rel) : [rel]; }).sort();
  const folders = () => fs.readdirSync(at('.'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const hold = (rel) => fs.readFileSync(at(rel), 'utf8');
  /** Whether it holds what you never let agents read. */
  const isHushed = (rel) => [...hold(rel).matchAll(/hushword\d+q/g)].some(([word]) => !said.has(word));
  const ask = async () => {
    mustAsk = false;
    const told = await Promise.all([...files().map(async (rel) => [rel, await o.read(rel)]), ...[...hushed.slice(-3), one(hushed)].map(async (t) => ['a search', await o.call('search_archive', { query: t.match(/hushword\d+q/g).at(-1) })])]);
    for (const [where, words] of told) for (const [word] of words.matchAll(/hushword\d+q/g)) assert.ok(said.has(word), `${word} is told by ${where}`);
    for (const [rel, its] of untouched) if (fs.existsSync(at(rel)) && hold(rel) === its) assert.ok(told.find(([name]) => name === rel)[1].includes(its.trim()), `${rel} was open, and nobody touched it`);
  };
  const touched = (rel) => { for (const one of [...untouched.keys()]) if (one === rel || one.startsWith(`${rel}/`)) untouched.delete(one); };
  const move = (from, to) => { touched(from); touched(to); fs.renameSync(at(from), at(to)); };
  const swap = (a, b) => { move(a, 'z.tmp'); move(b, a); move('z.tmp', b); };
  const place = () => `${one(['', ...folders().map((f) => `${f}/`)])}New ${(count += 1)}.md`;
  const steps = {
    write: () => { const rel = one([...files(), place()]); touched(rel); o.put(rel, text('free')); return rel; },
    'write what was private in': () => { const rel = one([...files(), place()]); touched(rel); o.put(rel, one(hushed)); return rel; },
    // A note is known by all it holds: a copy that is written in before anything looked at it is not recognised. So there is a
    // look before, and what is written there can only be moved until the next one.
    'add to': async () => { const rel = one(files()); touched(rel); if (isHushed(rel)) { await ask(); fs.appendFileSync(at(rel), text('hush').slice(10)); hushed.push(hold(rel)); mustAsk = true; } else fs.appendFileSync(at(rel), text('free')); return rel; },
    delete: () => { const rel = one(files()); touched(rel); fs.rmSync(at(rel)); return rel; },
    copy: () => { const from = one(files()), to = place(); fs.copyFileSync(at(from), at(to)); return `${from} > ${to}`; },
    'copy over': () => { const from = one(files()), to = one(files()); if (from === to) return '-'; touched(to); fs.copyFileSync(at(from), at(to)); if (random() < 0.3) { const st = fs.statSync(at(from)); fs.utimesSync(at(to), st.atime, st.mtime); } return `${from} > ${to}`; },
    move: () => { const from = one(files()), to = place(); move(from, to); return `${from} > ${to}`; },
    'move over': () => { const from = one(files()), to = one(files()); if (from !== to) move(from, to); if (random() < 0.4) o.put(from, text('free')); return `${from} > ${to}`; },
    exchange: () => { const a = one(files()), b = one(files()); if (a !== b) swap(a, b); return `${a} = ${b}`; },
    'move a folder': () => { const from = one(folders()), to = `Folder ${(count += 1)}`; if (from) move(from, to); return `${from} > ${to}`; },
    'exchange folders': () => { const a = one(folders()), b = one(folders()); if (a && a !== b) swap(a, b); return `${a} = ${b}`; },
    'copy a folder': () => { const from = one(folders()), to = `Folder ${(count += 1)}`; if (from && files().length < 30) fs.cpSync(at(from), at(to), { recursive: true }); return `${from} > ${to}`; },
    'delete a folder': () => { const rel = one(folders()); if (rel) { touched(rel); fs.rmSync(at(rel), { recursive: true }); } return rel; },
    // You see what is in it, and let agents read it.
    open: async () => {
      const rel = one(files()); await ask(); const its = hold(rel);
      await setExclusion(dir, `note:${rel}`, false); if (!(await isNoteAllowedForAgents(dir, rel))) await setAllowance(dir, `note:${rel}`, true);
      for (const [word] of its.matchAll(/hushword\d+q/g)) said.add(word);
      await learnNoteRules(dir); untouched.set(rel, its); return rel;
    },
  };
  const open = async () => { srv ||= isAppOpen ? await startServer({ archiveDir: dir, port: 0 }) : null; };
  try {
    for (const rel of ['Shut/One.md', 'Shut/Deep/Two.md', 'Secret.md', 'Part/Three.md']) o.put(rel, secret());
    for (const rel of ['Open.md', 'Part/May.md', 'Free/Four.md', 'Free/Five.md', 'Six.md']) o.put(rel, text('free'));
    for (const rel of ['Free/Page.md', 'Shut/Page.md']) o.put(rel, TEMPLATE);
    for (const rel of ['Free/Short.md', 'Shut/Short.md']) o.put(rel, '# Untitled\n');
    await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }, { folder: 'Part', allowAgents: false }]);
    for (const rel of ['Secret.md', 'Open.md']) await setExclusion(dir, `note:${rel}`, true);
    await learnNoteRules(dir);
    await setExclusion(dir, 'note:Open.md', false); await setAllowance(dir, 'note:Part/May.md', true);
    await learnNoteRules(dir); await open();
    for (const rel of ['Open.md', 'Part/May.md', 'Free/Four.md', 'Free/Five.md', 'Six.md', 'Free/Page.md']) untouched.set(rel, hold(rel));
    await ask();
    for (let i = 0; i < STEPS; i += 1) {
      const what = files().length ? one(Object.keys(steps)) : 'write';
      if (mustAsk && !/^(move|exchange)/.test(what)) { await ask(); done.push('ask'); }
      done.push(`${what}: ${await steps[what]()}`);
      if (isAppOpen && random() < 0.2) await new Promise((next) => setTimeout(next, 150));
      if (random() < 0.6) { await ask(); done.push('ask'); }
    }
    await ask(); // and once more when the lists have followed
    await new Promise((next) => setTimeout(next, 100)); await ask();
  } catch (err) {
    failed += 1;
    console.log(`FAIL row ${seed}${isAppOpen ? ', with the app open' : ''} — ${String(err?.message || err).split('\n')[0]}\n  ${done.join('\n  ')}`);
  } finally { await o.close(); await srv?.close().catch(() => {}); }
}

async function check(name, fn) {
  const o = await archive(name.replace(/\W+/g, '-'));
  try { await fn(o); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`); } finally { await o.close(); }
}
const SOME = '# Diary\n\nThe quince tree by the river, and enough other words that this is no empty page.\n';

try {
  const seeds = Array.from({ length: ROWS }, (_, i) => FIRST + i);
  const rows = Promise.all([1, 2, 3, 4, 5].map(async () => { while (seeds.length) await row(seeds.shift()); }));

  await check('a page that was put somewhere else, step by step', async ({ dir, at, put, read, call }) => {
    const other = SOME.replace('quince', 'pear'), quiet = async (when) => { for (const rel of ['Mine.md', 'Open.md', 'Kept/May.md', 'z.tmp/In.md', '~$Mine.md', 'Short.md']) assert.doesNotMatch(await read(rel), /quince|Key 12/, `${when}: ${rel}`); assert.doesNotMatch(await call('search_archive', { query: 'river' }), /quince/, when); };
    const fresh = async () => { put('Mine.md', SOME); put('Open.md', other); put('Kept/May.md', other); await setExclusion(dir, 'note:Mine.md', true); await learnNoteRules(dir); await setExclusion(dir, 'note:Open.md', true); await learnNoteRules(dir); await setExclusion(dir, 'note:Open.md', false); await setAllowance(dir, 'note:Kept/May.md', true); await learnNoteRules(dir); assert.match(await read('Open.md'), /pear/); assert.match(await read('Kept/May.md'), /pear/); };
    put('Kept/Own.md', TEMPLATE); await setFoldersAgentAccess(dir, [{ folder: 'Kept', allowAgents: false }]);
    const swap = (a, b) => { fs.renameSync(at(a), at('x')); fs.renameSync(at(b), at(a)); fs.renameSync(at('x'), at(b)); };
    for (const to of ['Open.md', 'Kept/May.md']) {
      await fresh(); fs.rmSync(at('Mine.md')); await quiet('taken away'); put(to, SOME); await quiet('written again'); put(to, other); await quiet('changed'); put(to, SOME); await quiet('and back');
      await fresh(); fs.copyFileSync(at('Mine.md'), at(to)); await quiet('copied over');
      await fresh(); swap('Mine.md', to); await quiet('exchanged');
      await fresh(); fs.renameSync(at('Mine.md'), at(to)); put('Mine.md', other); await quiet('moved over, and another written');
      await fresh(); fs.appendFileSync(at('Mine.md'), 'One more line.\n'); fs.renameSync(at('Mine.md'), at(to)); await quiet('written in, then moved over');
    }
    await fresh(); put('z.tmp/In.md', SOME); put('~$Mine.md', SOME); await quiet('on its way');
    await fresh(); put('Key.md', 'Key 12\n'); put('Short.md', 'Milk 1\n'); await setExclusion(dir, 'note:Key.md', true); assert.match(await read('Short.md'), /Milk/); swap('Key.md', 'Short.md'); await quiet('a short one exchanged');
  });
  await check('a page that is left in one place only', async ({ dir, at, put, read, call }) => {
    put('Shut/Own.md', TEMPLATE); await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]); await learnNoteRules(dir);
    const begin = async () => { for (const rel of ['Free/New.md', 'Shut/In.md']) fs.rmSync(at(rel), { force: true }); await learnNoteRules(dir); put('Free/Over.md', TEMPLATE.replace('Page', 'Over')); count += 1; its = `${SOME}Number ${count}.\n`; put('Free/Was.md', its); await learnNoteRules(dir); fs.copyFileSync(at('Free/Was.md'), at('Shut/In.md')); assert.match(await read('Free/Was.md'), /quince/); fs.rmSync(at('Free/Was.md')); };
    let count = 0, its = '';
    const quiet = async (when) => { for (const rel of ['Free/New.md', 'Free/Over.md']) assert.doesNotMatch(await read(rel), /quince/, `${when}: ${rel}`); assert.doesNotMatch(await call('search_archive', { query: 'quince' }), /river/, when); };
    for (const isAsked of [true, false]) {
      const look = async () => { if (isAsked) await learnNoteRules(dir); };
      await begin(); await look(); fs.copyFileSync(at('Shut/In.md'), at('Free/New.md')); await quiet('copied out');
      await begin(); await look(); fs.copyFileSync(at('Shut/In.md'), at('Free/Over.md')); await quiet('copied over'); await setExclusion(dir, 'note:Free/Over.md', false);
      await begin(); await look(); fs.copyFileSync(at('Shut/In.md'), at('Free/New.md')); await look(); fs.rmSync(at('Shut/In.md')); await quiet('copied out, and then deleted');
      await begin(); await look(); fs.rmSync(at('Shut/In.md')); await quiet('deleted'); put('Free/New.md', its); await quiet('written later');
    }
    await begin(); await learnNoteRules(dir); await createNote(dir, { path: 'Free/New.md', content: its }); await quiet('made in the app');
  });
  await check('an earlier day that comes back under the name it had', async ({ dir, at, put, read, call }) => {
    const other = 'Other words, and enough of them. '.repeat(4), back = async (rel, day) => { await restorePageVersion(dir, { relPath: `memory/notes/${rel}`, versionId: `snap:${day.id}` }); assert.match(fs.readFileSync(at(rel), 'utf8'), /quince/); assert.doesNotMatch(await read(rel), /quince/, rel); assert.doesNotMatch(await call('search_archive', { query: 'quince' }), /river/, rel); };
    put('Mine.md', SOME); put('Shut/In.md', SOME.replace('page', 'sheet')); put('Lone.md', SOME.replace('page', 'leaf')); await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]);
    for (const rel of ['Mine.md', 'Lone.md']) await setExclusion(dir, `note:${rel}`, true);
    await learnNoteRules(dir); const day = await captureArchiveSnapshot(dir, {});
    for (const [from, to] of [['Mine.md', 'Next.md'], ['Shut', 'Later'], ['Lone.md', 'Moved.md']]) fs.renameSync(at(from), at(to));
    await learnNoteRules(dir); for (const rel of ['Next.md', 'Later/In.md', 'Moved.md']) put(rel, other); await learnNoteRules(dir);
    put('Lone.md', other); await learnNoteRules(dir);
    for (const rel of ['Mine.md', 'Shut/In.md', 'Lone.md']) await back(rel, day);
  });
  await check('what an older version wrote down', async ({ dir, at, put, read }) => {
    put('Mine.md', SOME); put('Open.md', SOME.replace('quince', 'pear')); put('Kept/Page.md', '# Untitled\n'); put('Kept/Short.md', 'A quince by the mill\n'); await setFoldersAgentAccess(dir, [{ folder: 'Kept', allowAgents: false }]); await setExclusion(dir, 'note:Mine.md', true); await learnNoteRules(dir);
    const file = path.join(dir, '.alexandria', 'note-prints.json'), { rest, words, ...old } = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const print of Object.values(old.files)) { delete print.stamp; delete print.says; }
    fs.writeFileSync(file, JSON.stringify(old));
    fs.renameSync(at('Mine.md'), at('x')); fs.renameSync(at('Open.md'), at('Mine.md')); fs.renameSync(at('x'), at('Open.md'));
    for (const rel of ['Mine.md', 'Open.md']) assert.doesNotMatch(await read(rel), /quince/, rel);
    put('Page.md', '# Untitled\n'); put('Short.md', 'A quince by the mill\n');
    assert.match(await read('Page.md'), /Untitled/, 'one that says nothing'); assert.doesNotMatch(await read('Short.md'), /quince/, 'a short one');
  });
  await check('pages that begin alike stay open', async ({ dir, put, read }) => {
    put('Shut/Own.md', SOME); put('Templates/Page.md', TEMPLATE); await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]); await learnNoteRules(dir);
    put('Shut/Day.md', TEMPLATE); await learnNoteRules(dir); put('Shut/Day.md', `${TEMPLATE}Something of my own.\n`);
    put('Free/Day.md', TEMPLATE); assert.match(await read('Free/Day.md'), /What happened/, 'another program begins one');
    for (const rel of ['Shut/Short.md', 'Free/Short.md']) put(rel, '# Untitled\n');
    assert.match(await read('Free/Short.md'), /Untitled/); put('Shut/Short.md', 'Changed.\n'); put('Free/Other.md', '# Untitled\n'); assert.match(await read('Free/Other.md'), /Untitled/);
  });
  await check('what you write yourself in the app stays open', async ({ dir, put, read }) => {
    const later = SOME.replace('river', 'mill'); put('Mine.md', SOME); put('Shut/Own.md', TEMPLATE); await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]);
    await setExclusion(dir, 'note:Mine.md', true); await learnNoteRules(dir); await saveNote(dir, 'Mine.md', later); await learnNoteRules(dir);
    await setExclusion(dir, 'note:Mine.md', false); assert.match(await read('Mine.md'), /mill/);
    await saveNote(dir, 'Mine.md', SOME); assert.match(await read('Mine.md'), /river/, 'back to an earlier page');
    put('Shut/Own.md', 'Other words. '.repeat(9)); await learnNoteRules(dir);
    await createNote(dir, { path: 'New.md', content: TEMPLATE }); assert.match(await read('New.md'), /What happened/, 'begun with the same words');
  });
  await rows;
  if (!failed) console.log(`PASS ${ROWS} rows of steps by another program`);
  await check('thousands of notes cost little', async ({ dir, put }) => {
    for (let i = 0; i < 3000; i += 1) put(`${i % 2 ? 'Shut' : 'Free'}/${i % 40}/${i}.md`, `# ${i}\n\n${SOME}`);
    await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]); await learnNoteRules(dir);
    const took = async (fn) => { let best = Infinity; for (let i = 0; i < 5; i += 1) { const t = performance.now(); await fn(i); best = Math.min(best, performance.now() - t); } return Math.round(best); };
    const asIs = await took(() => notesNow(dir)), one = await took(async (i) => { put('Free/0/0.md', `${SOME}${i}`); await learnNoteRules(dir); });
    console.log(`  nothing changed: ${asIs} ms, one written in: ${one} ms`);
    assert.ok(asIs < 400 && one < 1500, `${asIs} and ${one} ms`);
  });
} finally {
  closeAllNoteIndexes();
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} // the system may hold a file a moment longer
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
