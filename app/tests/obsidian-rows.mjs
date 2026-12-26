#!/usr/bin/env node
// Rows of ordinary things done with a manuscript of which agents may read only a part, chosen by chance: chapters come, get other
// numbers and names, change in the vault and here, are thrown away, divided and put in another order, and days, versions and
// single pages come back. After every step the tools that agents read with are asked for every chapter, and none of the words
// that are private may be in what they say. The rows are the same ones every time.
//   node tests/obsidian-rows.mjs [rows] [the first one] [steps]      more of them, or one again: it says each step
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureArchiveSnapshot, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { getDraft, keepNumbersFor, restoreVersion, saveDraft } from '../server/manuscripts/draft.mjs';
import { createNamedVersion, loadVersionFull } from '../server/manuscripts/versions.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { getExclusions, isMemoryEntryExcluded, loadArchiveExclusionMap, setExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { saveManuscriptChapter } from '../server/writes.mjs';

const [rows = 24, first = 1, steps = 14] = process.argv.slice(2).map(Number), ID = 'ms-novel', TITLES = ['Sea', 'Night', 'Door', 'Été'];
const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-rows-'));
const seen = { steps: 0, open: 0, shut: 0 }; // of the chapters that nobody closed: how many could be read

function chanceOf(seed) {
  let a = seed * 0x9e3779b1;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, of: (list) => list[Math.floor(next() * list.length)] };
}

async function row(seed) {
  const chance = chanceOf(seed), own = path.join(root, `a${seed}`), vault = path.join(root, `v${seed}`), done = [];
  await fsp.mkdir(own);
  await fsp.mkdir(path.join(vault, 'Novel', 'Secret'), { recursive: true });
  const mcp = createMcpDispatcher({ archiveDir: own, agent: 'claude' }), hidden = new Set(), days = [], versions = [], gone = [], opened = new Set(); // by you, whatever the vault says
  const everIn = new Map(); // the name of a chapter -> the marks it ever had: one that you open is open with its earlier words
  let count = 0;
  const kept = []; // what an agent wrote down of a chapter at each step, by the number it had
  const at = (f) => path.join(vault, ...f.split('/'));
  const words = (isPrivate, long = '') => { const mark = `mark${seed}x${++count}x`; if (isPrivate) hidden.add(mark); return `The lantern of ${mark} was lit again that night.\n\n${long}`; };
  const marksIn = (text) => text.match(/mark\d+x\d+x/g) || [];
  const files = async () => (await fsp.readdir(vault, { recursive: true })).map((f) => f.split(path.sep).join('/')).filter((f) => f.endsWith('.md')).sort();
  const newName = (dir) => `${dir}/${String(Math.floor(chance.next() * 10)).padStart(2, '0')} ${chance.of(TITLES)}.md`;
  const add = async () => {
    const f = newName(chance.of(['Novel', 'Novel/Secret']));
    if ((await files()).includes(f)) return;

    await fsp.writeFile(at(f), words(f.includes('Secret')));
    return f;
  };
  const folders = [{ path: '', action: 'notes' }, { path: 'Novel', action: 'manuscript', allowAgents: true }, { path: 'Novel/Secret', allowAgents: false }];
  const move = async () => {
    for (const f of await files()) if (f.includes('Secret')) for (const m of marksIn(await fsp.readFile(at(f), 'utf8'))) if (!opened.has(m)) hidden.add(m);
    assert.deepEqual((await importObsidianVault(own, { vaultPath: vault, folders })).errors, []);
  };
  const draft = () => getDraft(own, ID);
  const nn = (c) => String(c.n).padStart(2, '0');
  /** Saves the draft as the Studio does: `chapters` in this order, with `texts` for some. */
  const save = async ({ texts: then }, chapters, texts = {}) =>
    saveDraft(own, ID, { base: Object.fromEntries(Object.entries(then).map(([n, t]) => [n, t.rev])), order: chapters.map((c) => ({ n: c.n, title: c.title })), texts });
  const one = async () => { const d = await draft(); return { d, all: d.manuscript.chapters, c: chance.of(d.manuscript.chapters) }; };

  const things = {
    add, move, 'move ': move,
    async 'add and move'() { const f = await add(); await move(); return f; },
    async number() {
      const f = chance.of(await files()), to = newName(path.posix.dirname(f));
      if ((await files()).includes(to)) return;
      await fsp.rename(at(f), at(to));
      return `${f} to ${to}`;
    },
    async 'change in the vault'() { const f = chance.of(await files()); await fsp.writeFile(at(f), words(f.includes('Secret'))); return f; },
    async 'gone in the vault'() { const all = await files(); if (all.length < 3) return; const f = chance.of(all); await fsp.rm(at(f)); return f; },
    async 'change here'() {
      const { d, all, c } = await one();
      await save(d, all, { [nn(c)]: `${d.texts[nn(c)].text}\n${words(marksIn(d.texts[nn(c)].text).some((m) => hidden.has(m)))}` });
      return c.file;
    },
    async 'throw away'() { const { d, all, c } = await one(); if (all.length < 2) return; gone.push({ c, text: d.texts[nn(c)].text }); await save(d, all.filter((x) => x !== c)); return c.file; },
    async 'undo it'() {
      const it = gone.pop(), { d, all } = await one();
      if (!it || all.some((x) => x.n === it.c.n)) return;
      await save(d, [...all, it.c], chance.next() < 0.5 ? { [nn(it.c)]: it.text } : {});
      return it.c.file;
    },
    async order() { const { d, all } = await one(); await save(d, all.map((c) => [chance.next(), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c)); },
    async title() { const { d, all, c } = await one(), title = chance.of(TITLES); await save(d, all.map((x) => (x === c ? { ...x, title } : x))); return `${c.file}: ${title}`; },
    async 'new here'() { const { d, all } = await one(); await save(d, [...all, { n: d.nextN, title: chance.of(TITLES) }], { [String(d.nextN).padStart(2, '0')]: words(false) }); },
    async divide() {
      const { d, all, c } = await one(), parts = d.texts[nn(c)].text.split('\n\n');
      if (parts.length < 2) return;
      await save(d, [...all, { n: d.nextN, title: c.title }], { [nn(c)]: parts.slice(1).join('\n\n'), [String(d.nextN).padStart(2, '0')]: parts[0] });
      return c.file;
    },
    async 'divide within'() {
      const { d, all, c } = await one(), text = d.texts[nn(c)].text, at = text.indexOf('mark') < 0 ? -1 : text.lastIndexOf('mark') - chance.of([0, 5, 9]);
      if (at < 1) return;
      await save(d, [...all, { n: d.nextN, title: c.title }], { [nn(c)]: text.slice(0, at), [String(d.nextN).padStart(2, '0')]: text.slice(at) });
      return c.file;
    },
    async join() {
      const { d, all, c } = await one(), to = all[all.indexOf(c) - 1];
      if (!to) return;
      const both = [to, c].map((x) => d.texts[nn(x)].text);
      await save(d, all.filter((x) => x !== c), { [nn(to)]: both.join('\n\n') });
      return `${c.file} to ${to.file}`;
    },
    async 'into the private folder'() {
      const f = chance.of((await files()).filter((x) => !x.includes('Secret'))), to = f?.replace('Novel/', 'Novel/Secret/');
      if (!f || (await files()).includes(to)) return;
      await fsp.rename(at(f), at(to));
      return f;
    },
    async 'write one'() { const { d } = await one(); await saveManuscriptChapter(own, ID, d.nextN, { text: words(false), title: chance.of(TITLES) }); },
    async 'keep a day'() { days.push((await captureArchiveSnapshot(own, { name: `day ${days.length}`, now: Date.now() })).id); return days.length - 1; },
    async 'bring a day back'() {
      if (!days.length) return;
      const i = Math.floor(chance.next() * days.length), { checkpointId } = await restoreArchiveToDaySafe(own, days[i], { keepNewerFiles: chance.next() < 0.85 });
      if (checkpointId) days.push(checkpointId);
      return `${i}, and ${days.length - 1} is before it`;
    },
    async 'undo that'() { if (days.length) await restoreArchiveToDaySafe(own, days.at(-1), { undo: true }).catch((e) => { if (e.statusCode !== 409) throw e; }); },
    async 'keep a version'() { versions.push((await createNamedVersion(own, ID, { name: 'one' })).version.id); },
    async 'bring a version back'() {
      if (!versions.length) return;
      const version = chance.of(versions), { all, c } = await one(), n = chance.next() < 0.5 ? c.n : null;
      await restoreVersion(own, ID, version, n ? { n } : {}).catch((e) => { if (e.statusCode !== 404) throw e; });
      return `${version} ${n || 'all'} of ${all.length}`;
    },
    async 'bring a page back'() {
      const { d, c } = await one(), g = gone.at(-1), relPath = `manuscripts/${ID}/${(g && chance.next() < 0.4 ? g.c : c).file}`;
      const { versions: its } = await listPageHistory(own, { relPath }).catch(() => ({ versions: [] }));
      if (!its.length) return;
      const v = chance.of(its), mode = chance.next() < 0.8 ? 'replace' : 'keep-both';
      await restorePageVersion(own, { relPath, versionId: v.id, mode }).catch((e) => { if (!e.statusCode || e.statusCode >= 500) throw e; });
      return `${relPath} ${v.id} ${mode} of ${d.manuscript.chapters.length}`;
    },
    async close() {
      const { c } = await one();
      await keepNumbersFor(own, c.id);
      const d = await draft(), of = (x) => marksIn(d.texts[nn(x)].text), shut = [c]; // and whatever has some of its words
      for (const x of shut) for (const y of d.manuscript.chapters) if (!shut.some((z) => z.n === y.n) && of(y).some((m) => of(x).includes(m))) shut.push(y);
      for (const x of shut) { await setExclusion(own, x.id, true, { label: x.title }); for (const m of of(x)) { hidden.add(m); opened.delete(m); } }
      return shut.map((x) => x.id).join(' ');
    },
    async open() {
      const { c } = await one();
      await keepNumbersFor(own, c.id);
      await setExclusion(own, c.id, false);
      const d = await draft(), its = d.manuscript.chapters.find((x) => x.n === c.n);
      for (const m of [...marksIn(d.texts[nn(c)].text), ...(everIn.get(its?.own) || [])]) { hidden.delete(m); opened.add(m); }
      return c.id;
    },
    async 'a version back, by the page'() {
      if (!versions.length) return;
      const id = chance.of(versions), { d } = await one();
      await createNamedVersion(own, ID, { name: 'before', before: id });
      const { entries, texts } = await loadVersionFull(own, ID, id);
      await save(d, entries, Object.fromEntries(entries.map((e) => [e.nn, texts[e.nn].text])));
      return id;
    },
  };

  /** What agents get to see of all that is there now. */
  async function look() {
    const ask = async (name, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content.map((x) => x.text).join('\n');
    const d = await draft().catch(() => null);
    if (!d) return;
    const refs = new Set([...d.manuscript.chapters.map((c) => c.id), ...Array.from({ length: 14 }, (_, i) => `${ID}/${String(i + 1).padStart(2, '0')}`)]);
    const said = new Map([['search', await ask('search_archive', { query: 'lantern', limit: 25 })]]);
    for (const ref of refs) said.set(ref, await ask('read_passage', { ref }));
    for (const [what, text] of said) for (const m of marksIn(text)) assert.ok(!hidden.has(m), `${what} says ${m}, which is private`);
    for (const c of d.manuscript.chapters) if (c.own) everIn.set(c.own, new Set([...(everIn.get(c.own) || []), ...marksIn(d.texts[nn(c)].text)]));
    const rules = await getExclusions(own), map = await loadArchiveExclusionMap(own), shut = new Set(rules.items.map((x) => x.own || x.ref.split('/')[1]));
    for (const { ref, name, mark, at } of kept) {
      if (!hidden.has(mark) || !shut.has(name)) continue;
      for (const quote of [`The lantern of ${mark} was lit again that night.`, '']) assert.ok(isMemoryEntryExcluded(rules, { id: 'cl-i-1', target: ref, claim: 'x', created: at, evidence: [{ ref, quote }] }, map), `what was written down of ${ref} says ${mark}, which is private`);
    }
    await new Promise((r) => setTimeout(r, 2)); // a time of its own for each step
    for (const c of d.manuscript.chapters) for (const mark of marksIn(d.texts[nn(c)].text)) kept.push({ ref: c.id, name: c.own || nn(c), mark, at: new Date().toISOString() });
    await new Promise((r) => setTimeout(r, 2));
    seen.steps += 1;
    for (const c of d.manuscript.chapters) if (!marksIn(d.texts[nn(c)].text).some((m) => hidden.has(m))) seen[said.get(c.id).includes('lantern') ? 'open' : 'shut'] += 1;
  }

  try {
    for (let i = 0; i < 3; i += 1) await add();
    await fsp.writeFile(at('Novel/02 Public.md'), words(false));
    await fsp.writeFile(at('Novel/Secret/03 Old.md'), words(true));
    await move();
    await look();
    for (let i = 0; i < steps; i += 1) {
      const thing = chance.of(Object.keys(things));
      done.push(thing);
      const said = await things[thing]();
      done[done.length - 1] = `${thing}${said === undefined ? '' : ` (${said})`}`;
      if (rows === 1) console.log(done.at(-1), '|', [...hidden].map((m) => m.split('x')[1]).join(' '), '|', (await draft()).manuscript.chapters.map((c) => `${c.n} ${c.own}`).join(', '), JSON.stringify(JSON.parse(await fsp.readFile(path.join(own, 'privacy', 'exclusions.json'), 'utf8')), ['items', 'own', 'open', ID]), (await fsp.readdir(path.join(own, 'manuscripts', ID))).filter((f) => f.endsWith('.md')).join(' '));
      await look();
    }
    return null;
  } catch (e) {
    return `row ${seed}: ${done.join(', ')}: ${e.stack.split('\n').slice(0, rows === 1 ? 12 : 3).join(' ')}`;
  } finally {
    mcp.close?.();
    closeNoteIndex(own);
    await closeArchiveIndex(own);
    await fsp.rm(own, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    await fsp.rm(vault, { recursive: true, force: true }).catch(() => {});
  }
}

const wrong = [];
let next = first;
await Promise.all(Array.from({ length: rows === 1 ? 1 : 3 }, async () => { while (next < first + rows) { const bad = await row(next++); if (bad) wrong.push(bad); } }));
await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
for (const bad of wrong) console.log(`FAIL ${bad}`);
console.log(`${rows} rows, ${seen.steps} steps; chapters that nobody closed: read ${seen.open} times, closed with the others ${seen.shut} times`);
console.log(wrong.length ? `${wrong.length} failed` : 'all passed');
process.exit(wrong.length ? 1 : 0);
