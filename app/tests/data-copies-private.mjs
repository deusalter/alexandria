#!/usr/bin/env node
// A page that is shown although its name looks like a copy is as private as the page it may be a copy of, and an
// entry keeps its id, and with it its mark, whatever comes to lie beside it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { withArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { isExcluded } from '../server/memory/privacy.mjs';
import { isNoteAllowedForAgents } from '../server/notes/privacy.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-copies-private-'));
const dir = path.join(root, 'archive');
const at = (rel) => path.join(dir, ...rel.split('/'));
const put = async (rel, text) => {
  await fs.mkdir(path.dirname(at(rel)), { recursive: true });
  await fs.writeFile(at(rel), text);
};
const yours = (name) => `memory/yours/${name}.md`;
const note = (name) => `memory/notes/${name}.md`;
const plain = (title, text) => `---\ndate: 2025-04-02\ntitle: ${title}\n---\n\n${text}\n`;
const withId = (id, title, text) => `---\nid: ${id}\ndate: 2025-04-05\ntitle: ${title}\n---\n\n${text}\n`;

await put(yours('Walk'), plain('Walk', 'To the harbour.'));
await put(yours('Rome'), withId('h-rome', 'Rome', 'The first morning.'));
await put(yours('Bread'), withId('h-bread', 'Bread', 'Rye.'));
await put(note('Tide'), 'High.\n');
await put(note('Moor'), 'Peat.\n');
await put(note('Setup'), 'Every computer.\n');
await put(note('Setup-list'), 'What to buy.\n'); // one that comes at the moment a private one goes is closed too

let srv = null;
let base = '';
const open = async () => {
  srv = await startServer({ archiveDir: dir, port: 0 });
  base = `http://127.0.0.1:${srv.port}`;
};
const ask = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
  return res.json();
};
const entries = async () => Object.fromEntries(((await ask('GET', '/api/corpus.json')).memories || []).map((m) => [m.source.replace(/\.md$/, ''), m.id]));
const until = async (names) => {
  const end = Date.now() + 6000;
  let got = await entries();
  while (!names.every((n) => got[n]) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 60));
    got = await entries();
  }
  return got;
};
const again = async () => {
  await srv.close();
  await fs.rm(path.join(dir, '.alexandria'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await open();
};
const shut = (ref) => ask('POST', '/api/privacy/exclusions', { ref });
const allow = (ref) => ask('POST', '/api/privacy/exclusions', { ref, allow: true });
const hidden = async (names) => {
  const ids = await until(names);
  for (const n of names) {
    assert.ok(ids[n], `${n} is shown`);
    assert.equal(await isExcluded(dir, ids[n]), true, `${n} (${ids[n]}) is kept from agents`);
  }
  return ids;
};

try {
  await open();
  let walk = '';
  const copies = ['Walk 2', 'Walk (1)', 'Walk - Copy'];

  await check('an entry without an id keeps the one it has, and stays private, beside others that look like it', async () => {
    walk = (await until(['Walk'])).Walk;
    await shut(walk);
    for (const n of copies) await put(yours(n), plain('Walk', `To the harbour, ${n}.`));
    const ids = await hidden(['Walk', ...copies]);
    assert.equal(ids.Walk, walk);
    assert.equal(new Set(Object.values(ids)).size, Object.keys(ids).length, 'Every entry has an id of its own');
  });

  await check('also when the index is made again from the files', async () => {
    await again();
    assert.equal((await hidden(['Walk', ...copies])).Walk, walk);
  });

  await check('an entry you call private stays so when another of that day takes its id', async () => {
    await put(yours('Apples'), plain('Apples', 'From the market.'));
    await hidden(['Walk', ...copies]);
    await again();
    await hidden(['Walk', ...copies]);
    await fs.unlink(at(yours('Walk')));
    await again();
    await hidden(copies);
  });

  await check('an entry beside a private one of nearly the same name is private, and others are not', async () => {
    await shut('h-rome');
    await put(yours('Rome 2'), withId('h-rome-again', 'Rome again', 'The second morning.'));
    await put(yours('Bread 2'), withId('h-bread-again', 'Bread again', 'Wheat.'));
    await put(yours('Romeo'), withId('h-rome-o', 'Romeo', 'A play.'));
    await until(['Rome 2', 'Bread 2', 'Romeo']);
    assert.deepEqual(await Promise.all(['h-rome', 'h-rome-again', 'h-bread', 'h-bread-again', 'h-rome-o'].map((id) => isExcluded(dir, id))), [true, true, false, false, false]);
  });

  await check('a mark stays with the entry it was put on, whatever becomes of its id', async () => {
    const day = (title, date = '2025-04-09') => `---\ndate: ${date}\ntitle: ${title}\n---\n\nWords.\n`;
    for (const n of ['Harbour', 'Letter', 'Ode']) await put(yours(n), day(n));
    const ids = await until(['Harbour', 'Letter', 'Ode']);
    assert.deepEqual([ids.Harbour, ids.Letter], ['h-2025-04-09', 'h-2025-04-09-letter']);
    await shut(ids.Letter);
    const is = async (name, want) => {
      const id = (await until([name]))[name];
      assert.equal(await isExcluded(dir, id), want, `${name} (${id})`);
    };
    await is('Harbour', false);
    await is('Ode', false);
    await fs.unlink(at(yours('Harbour')));
    await again();
    assert.equal((await entries()).Letter, 'h-2025-04-09');
    await is('Letter', true);
    await put(yours('Letter'), day('A letter home', '2025-04-10'));
    await again();
    assert.equal((await entries()).Letter, 'h-2025-04-10');
    await is('Letter', true);
    await is('Ode', false);
    await put(yours('Letter'), day('A letter home').replace('date:', 'id: h-mine\ndate:'));
    await again();
    assert.equal((await entries()).Letter, 'h-mine');
    await is('Letter', true);
    // One marked by an earlier version, which kept no file.
    const file = at('privacy/exclusions.json');
    const rules = JSON.parse(await fs.readFile(file, 'utf8'));
    rules.items = rules.items.map(({ files: _, ...x }) => x);
    rules.items.push({ ref: 'h-2025-04-20-pears', kind: 'memory' });
    await fs.writeFile(file, JSON.stringify(rules));
    for (const n of ['Nuts', 'Pears']) await put(yours(n), day(n, '2025-04-20'));
    await is('Pears', true);
    await is('Nuts', false);
    await fs.unlink(at(yours('Nuts')));
    await again();
    assert.equal((await entries()).Pears, 'h-2025-04-20');
    await is('Pears', true);
  });

  await check('an agent that searches and reads through MCP is told nothing of it, also right after its id changed', async () => {
    const day = (title) => `---\ndate: 2025-04-08\ntitle: ${title}\n---\n\nThe quincunx of ${title}.\n`;
    for (const n of ['Fern', 'Gorse']) await put(yours(n), day(n));
    const ids = await until(['Fern', 'Gorse']);
    assert.deepEqual([ids.Fern, ids.Gorse], ['h-2025-04-08', 'h-2025-04-08-gorse']);
    await shut(ids.Gorse);
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const told = async (name, args) => JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result);
    try {
      const before = await told('search_archive', { query: 'quincunx' });
      assert.ok(before.includes('of Fern') && !before.includes('of Gorse'), before);
      await fs.unlink(at(yours('Fern')));
      const end = Date.now() + 6000;
      while ((await entries()).Gorse !== 'h-2025-04-08' && Date.now() < end) {
        await again();
      }
      assert.equal((await entries()).Gorse, 'h-2025-04-08');
      assert.ok(!(await told('search_archive', { query: 'quincunx' })).includes('of Gorse'), 'It finds it');
      assert.ok(!(await told('read_passage', { ref: 'h-2025-04-08' })).includes('of Gorse'), 'It reads it');
    } finally {
      mcp.close?.();
    }
  });

  await check('an agent is told nothing of it either when another entry of that day came after it', async () => {
    const day = (title, on) => `---\ndate: ${on}\ntitle: ${title}\n---\n\nThe zarf of ${title}.\n`;
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const told = async (name, args) => JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result);
    const found = async () => {
      const said = await told('search_archive', { query: 'zarf' });
      return ['Fig', 'Grape', 'Hazel', 'Iris'].filter((n) => said.includes(`of ${n}`));
    };
    const sum = async () => (await ask('GET', '/api/mcp/external')).readable.memories;
    try {
      await put(yours('Grape'), day('Grape', '2025-04-23'));
      assert.equal((await until(['Grape'])).Grape, 'h-2025-04-23');
      await put(yours('Fig'), day('Fig', '2025-04-23'));
      const ids = await until(['Fig']);
      assert.deepEqual([ids.Fig, ids.Grape], ['h-2025-04-23', 'h-2025-04-23-grape']);
      assert.deepEqual(await found(), ['Fig', 'Grape']);
      const all = await sum();
      await shut(ids.Grape);
      assert.deepEqual(await found(), ['Fig']);
      assert.equal(await sum(), all - 1);
      assert.ok((await told('search_archive', { query: 'zarf' })).includes(ids.Fig));
      assert.ok((await told('read_passage', { ref: ids.Fig })).includes('of Fig'));
      assert.ok(!(await told('read_passage', { ref: ids.Grape })).includes('of Grape'));
      await ask('DELETE', `/api/privacy/exclusions?ref=${ids.Grape}`);
      await shut(ids.Fig);
      assert.ok(!(await found()).includes('Fig'));
      await ask('DELETE', `/api/privacy/exclusions?ref=${ids.Fig}`);
      await shut('all:memory');
      await allow(ids.Fig);
      assert.deepEqual(await found(), ['Fig'], 'Only the open one is told');
      await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
      await ask('DELETE', `/api/privacy/exclusions?ref=${ids.Fig}&allow=1`);
      // Asked in the same moment, before the index knows of the new file.
      await put(yours('Iris'), day('Iris', '2025-04-24'));
      await until(['Iris']);
      await shut('h-2025-04-24');
      await put(yours('Hazel'), day('Hazel', '2025-04-24'));
      for (let i = 0; i < 10; i += 1) {
        assert.ok(!(await found()).includes('Iris'), `It finds it (${i})`);
        assert.ok(!(await told('read_passage', { ref: 'h-2025-04-24' })).includes('of Iris'), `It reads it (${i})`);
        await new Promise((r) => setTimeout(r, 25));
      }
      // A file that became a copy of another since: the rules know only the other.
      await put(yours('Jib 2'), day('Jib', '2025-04-25').replace('date:', 'id: h-jib\ndate:'));
      assert.equal((await until(['Jib 2']))['Jib 2'], 'h-jib');
      await shut('h-jib');
      await put(yours('Jib'), day('Kite', '2025-04-25').replace('date:', 'id: h-jib\ndate:'));
      await until(['Jib']);
      const said = await told('search_archive', { query: 'zarf' });
      assert.ok(!said.includes('of Jib') && !said.includes('of Kite'), 'It finds the copy');
    } finally {
      mcp.close?.();
    }
  });

  await check('an entry that says no date is dated by its file, so its mark stays when it is read, or changed, on another day', async () => {
    const words = (more) => `---\ntitle: Kelp\n---\n\nThe qoph of Kelp${more}.\n`;
    const dated = (day) => fs.utimes(at(yours('Kelp')), new Date(`${day}T12:00:00`), new Date(`${day}T12:00:00`));
    const tells = async () => {
      const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
      try {
        return JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'qoph' } } })).result).includes('of Kelp');
      } finally {
        await mcp.close?.();
      }
    };
    // The words can be found a moment after the entry can be opened, so only this one waits.
    const isTold = async (why) => {
      const end = Date.now() + 6000;
      while (!(await tells()) && Date.now() < end) await new Promise((r) => setTimeout(r, 40));
      assert.equal(await tells(), true, why);
    };
    const is = async (id) => {
      const end = Date.now() + 6000;
      while ((await entries()).Kelp !== id && Date.now() < end) await new Promise((r) => setTimeout(r, 40));
      assert.equal((await entries()).Kelp, id);
    };
    await srv.close();
    await put(yours('Kelp'), words(''));
    await dated('2025-04-26');
    await open();
    await is('h-2025-04-26');
    assert.equal(await tells(), false, 'A mark that no entry has may be its own');
    await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-09-letter');
    await isTold();
    await shut('h-2025-04-26');
    assert.equal(await tells(), false);
    await srv.close();
    await put(yours('Kelp'), words(' and more'));
    await dated('2025-04-27');
    await open();
    await is('h-2025-04-27');
    assert.equal(await tells(), false, 'Changed on another day');
    assert.equal(await isExcluded(dir, 'h-2025-04-27'), true);
    await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-27');
    await allow('h-2025-04-27');
    await isTold('It is opened like any other');
    await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-27&allow=1');

    // A mark from before names the day on which the entry was read then, and an index from before has that id.
    await srv.close();
    const file = at('privacy/exclusions.json');
    const rules = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...rules, items: [...rules.items, { ref: 'h-2025-04-28', kind: 'memory' }] }));
    await withArchiveIndex(dir, (idx) => {
      idx.db.exec("UPDATE memories SET id = 'h-2025-04-28', raw_id = 'h-2025-04-28', date = '2025-04-28' WHERE rel_path LIKE '%Kelp.md'");
      idx.db.exec("UPDATE search_docs SET entity_id = 'h-2025-04-28' WHERE ref_key LIKE '%Kelp.md'");
    });
    await open();
    assert.equal(await tells(), false, 'A mark from before');
    await again();
    assert.equal(await tells(), false, 'Also when the index is made again');
    await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-28');
    await isTold();
  });

  await check('what you write in a private entry that changes somewhere else is as private as it is', async () => {
    const write = async (title, more) => (await ask('POST', '/api/memory', { date: '2025-06-14', title, body: 'Mine.', ...more })).entry.id;
    const rules = async () => (await ask('GET', '/api/privacy/exclusions')).items.map((x) => x.ref);
    const first = await write('Cliff');
    const open = await write('Cliff', { beside: first });
    assert.equal(await isExcluded(dir, open), false, 'beside an open one it is open');
    await shut(first);
    const mine = await write('Cliff', { beside: first });
    const before = new Set(await fs.readdir(at('memory/yours')));
    await ask('PUT', `/api/memory/${first}`, { body: 'Last words.', was: 'What it does not say.', beside: '2025-06-14' }); // the window closes
    const [last] = (await fs.readdir(at('memory/yours'))).filter((n) => !before.has(n));
    assert.match(await fs.readFile(at(`memory/yours/${last}`), 'utf8'), /Last words/);
    const ids = await until([last.slice(0, -3)]);
    assert.deepEqual(await Promise.all([first, mine, ids[last.slice(0, -3)], open].map((id) => isExcluded(dir, id))), [true, true, true, false]);
    // When all are private, it needs no rule of its own, which would stay when you open them again.
    await ask('DELETE', `/api/privacy/exclusions?ref=${first}`);
    await shut('all:memory');
    const had = await rules();
    const under = await write('Cliff', { beside: first });
    assert.deepEqual(await rules(), had);
    assert.equal(await isExcluded(dir, under), true);
    await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
  });

  await check('what you opened to agents does not open the entry that comes by its id', async () => {
    const day = (title) => `---\ndate: 2025-04-11\ntitle: ${title}\n---\n\nWords.\n`;
    for (const n of ['Kiln', 'Loom']) await put(yours(n), day(n));
    const ids = await until(['Kiln', 'Loom']);
    await shut('all:memory');
    await allow(ids.Kiln);
    assert.deepEqual([await isExcluded(dir, ids.Kiln), await isExcluded(dir, ids.Loom)], [false, true]);
    await fs.unlink(at(yours('Kiln')));
    await again();
    assert.equal((await entries()).Loom, ids.Kiln);
    assert.equal(await isExcluded(dir, ids.Kiln), true);
    await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
    await ask('DELETE', `/api/privacy/exclusions?ref=${ids.Kiln}&allow=1`);
  });

  await check('opening an entry leaves the mark of the one that had its id before', async () => {
    const day = (title) => `---\ndate: 2025-04-12\ntitle: ${title}\n---\n\nWords.\n`;
    const both = async (want) => {
      const ids = await until(['Harp', 'Lute']);
      assert.deepEqual([ids.Harp, ids.Lute], ['h-2025-04-12', 'h-2025-04-12-lute']);
      assert.deepEqual([await isExcluded(dir, ids.Harp), await isExcluded(dir, ids.Lute)], want);
    };
    for (const open of [() => ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-12'), () => allow('h-2025-04-12')]) {
      await put(yours('Lute'), day('Lute'));
      await until(['Lute']);
      await shut('h-2025-04-12');
      await put(yours('Harp'), day('Harp'));
      await until(['Harp']);
      await again();
      await both([true, true]);
      await open();
      await both([false, true]);
      await fs.unlink(at(yours('Harp')));
      await again();
      assert.equal(await isExcluded(dir, 'h-2025-04-12'), true, 'Lute has the short id again');
      // Not there for a while, and back.
      await put(yours('Harp'), day('Harp'));
      await fs.unlink(at(yours('Lute')));
      await again();
      await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-12');
      await put(yours('Lute'), day('Lute'));
      await both([false, true]);
      await allow('h-2025-04-12-lute');
      await both([false, false]);
      for (const n of ['Harp', 'Lute']) await fs.unlink(at(yours(n)));
      await again();
      await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-12&allow=1');
      await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-12-lute&allow=1');
    }
  });

  await check('a mark goes along when its entry is renamed, or is given an id, in another program', async () => {
    const day = (title) => `---\ndate: 2025-04-13\ntitle: ${title}\n---\n\nWords.\n`;
    const learnt = async (file) => {
      const end = Date.now() + 6000;
      let items = [];
      while (Date.now() < end && !items.some((x) => x.files?.includes(file))) {
        await new Promise((r) => setTimeout(r, 40));
        items = JSON.parse(await fs.readFile(at('privacy/exclusions.json'), 'utf8')).items;
      }
      assert.ok(items.some((x) => x.files?.includes(file)), `The rule names ${file}`);
    };
    await put(yours('Quay'), day('Quay'));
    await until(['Quay']);
    await shut('h-2025-04-13');
    await fs.rename(at(yours('Quay')), at(yours('The quay')));
    await learnt('The quay.md');
    await put(yours('Oar'), day('Oar'));
    const ids = await until(['Oar', 'The quay']);
    await again();
    assert.equal((await entries()).Oar, 'h-2025-04-13');
    assert.equal(await isExcluded(dir, (await entries())['The quay']), true);
    await put(yours('The quay'), day('Quay').replace('date:', 'id: h-quay\ndate:'));
    const end = Date.now() + 6000;
    while (Date.now() < end && !(await fs.readFile(at('privacy/exclusions.json'), 'utf8')).includes('h-quay')) await new Promise((r) => setTimeout(r, 40));
    await fs.rename(at(yours('The quay')), at(yours('Old quay')));
    await until(['Old quay']);
    assert.equal(await isExcluded(dir, 'h-quay'), true);
    assert.ok(ids.Oar);
  });

  await check('a mark waits for its entry, or holds for all of that day, when another one is opened meanwhile', async () => {
    const day = (title, date) => `---\ndate: ${date}\ntitle: ${title}\n---\n\nWords.\n`;
    const rules = async () => JSON.parse(await fs.readFile(at('privacy/exclusions.json'), 'utf8'));
    const is = async (name, want) => {
      const id = (await until([name]))[name];
      assert.equal(await isExcluded(dir, id), want, `${name} (${id})`);
    };
    const learnt = async (file, list = 'items') => {
      const end = Date.now() + 6000;
      while (Date.now() < end && !(await rules())[list].some((x) => x.files?.includes(file))) await new Promise((r) => setTimeout(r, 40));
    };
    let date = '2025-05-0';
    let n = 0;
    for (const open of [(ref) => ask('DELETE', `/api/privacy/exclusions?ref=${ref}`), allow]) {
      for (const away of [true, false]) {
        n += 1;
        const on = `${date}${n}`;
        const [mail, stroll, zeta] = [`Mail${n}`, `Stroll${n}`, `Zeta${n}`];
        await put(yours(mail), day('Mail', on));
        await put(yours(stroll), day('Stroll', on));
        await until([mail, stroll]);
        await shut(`h-${on}`);
        // Away for a moment, or under a new name and with other words, so that nobody can know it again.
        await fs.rename(at(yours(mail)), path.join(root, 'mail.md'));
        if (!away) await put(yours(zeta), `${day('Mail', on)}More.\n`);
        await learnt(`${stroll}.md`);
        assert.equal((await entries())[stroll], `h-${on}`);
        await open(`h-${on}`);
        await is(stroll, false);
        if (away) await fs.rename(path.join(root, 'mail.md'), at(yours(mail)));
        await is(away ? mail : zeta, true);
        await again();
        await is(stroll, false);
        await is(away ? mail : zeta, true);
        await fs.unlink(at(yours(stroll)));
        await again();
        await is(away ? mail : zeta, true);
        // It is opened like any other.
        await allow((await entries())[away ? mail : zeta]);
        await is(away ? mail : zeta, false);
      }
    }
  });

  await check('a renamed entry is known again by its words: its mark and its opening go along, and nothing is left behind', async () => {
    const day = (title, date, id = '') => `---\n${id}date: ${date}\ntitle: ${title}\n---\n\nWords of ${title}.\n`;
    const rules = async () => JSON.parse(await fs.readFile(at('privacy/exclusions.json'), 'utf8'));
    const named = async (file, list = 'items') => {
      const end = Date.now() + 6000;
      let rule = null;
      while (!(rule = (await rules())[list].find((x) => x.files?.includes(file))) && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
      assert.ok(rule, `A rule names ${file}`);
      return rule;
    };
    for (const [n, running, change] of [[1, true, day('Pact', '2025-06-20')], [2, false, day('Pact', '2025-06-02', 'id: h-pact-2\n')]]) {
      const on = `2025-06-0${n}`;
      const [pact, arch, zinc] = [`Pact${n}`, `Quill${n}`, `Zinc${n}`];
      await put(yours(pact), day('Pact', on));
      await put(yours(arch), day('Quill', on));
      await until([pact, arch]);
      await shut(`h-${on}`);
      if (!running) await srv.close();
      await fs.rename(at(yours(pact)), at(yours(zinc)));
      if (!running) await open();
      const rule = await named(`${zinc}.md`);
      assert.deepEqual([rule.files, rule.was], [[`${zinc}.md`], undefined]);
      await fs.writeFile(at(yours(zinc)), change);
      const end = Date.now() + 6000;
      while ((await entries())[zinc]?.startsWith(`h-${on}`) && Date.now() < end) await new Promise((r) => setTimeout(r, 40));
      const id = (await entries())[zinc];
      assert.ok(!id.startsWith(`h-${on}`), id);
      assert.equal(await isExcluded(dir, id), true, 'It is private after it was changed');
      await allow(id);
      assert.equal(await isExcluded(dir, id), false);
      assert.ok(!(await rules()).items.some((x) => x.files?.some((f) => /^(Pact|Zinc)/.test(f)) || x.was === `h-${on}`), 'No rule waits for it');
    }
    // What you opened is open under its new name as well.
    await put(yours('Vow'), day('Vow', '2025-06-03'));
    await until(['Vow']);
    await shut('all:memory');
    await allow('h-2025-06-03');
    await fs.rename(at(yours('Vow')), at(yours('Oath')));
    await named('Oath.md', 'allow');
    await put(yours('Elm'), day('Elm', '2025-06-03'));
    const ids = await until(['Oath', 'Elm']);
    assert.deepEqual([await isExcluded(dir, ids.Oath), await isExcluded(dir, ids.Elm)], [false, true]);
    await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
  });

  await check('a mark that went to an exact copy holds for the first one too when it is back', async () => {
    const day = (title, date) => `---\ndate: ${date}\ntitle: ${title}\n---\n\nWords of ${title}.\n`;
    const named = async (file) => {
      const end = Date.now() + 6000;
      while (Date.now() < end) {
        const rule = JSON.parse(await fs.readFile(at('privacy/exclusions.json'), 'utf8')).items.find((x) => x.files?.includes(file));
        if (rule) return rule;
        await new Promise((r) => setTimeout(r, 30));
      }
      throw new Error(`No rule names ${file}`);
    };
    for (const [n, running] of [[1, true], [2, false]]) {
      const on = `2025-07-0${n}`;
      const [ink, twin] = [`Ink${n}`, `Twin${n}`];
      await put(yours(ink), day('Ink', on));
      await put(yours(`Aft${n}`), day('Aft', on));
      await until([ink, `Aft${n}`]);
      const id = (await entries())[ink];
      await shut(id);
      const whenShut = async (fn) => {
        if (!running) await srv.close();
        await fn();
        if (!running) await open();
      };
      await whenShut(async () => {
        await fs.rename(at(yours(ink)), path.join(root, 'ink.md'));
        await put(yours(twin), day('Ink', on));
      });
      await named(`${twin}.md`);
      await whenShut(() => fs.rename(path.join(root, 'ink.md'), at(yours(ink))));
      assert.deepEqual((await named(`${ink}.md`)).files.toSorted(), [`${ink}.md`, `${twin}.md`]);
      await put(yours(ink), day('Ink', `2025-07-2${n}`));
      const end = Date.now() + 6000;
      while ((await entries())[ink] !== `h-2025-07-2${n}` && Date.now() < end) await new Promise((r) => setTimeout(r, 40));
      const ids = await entries();
      assert.equal(ids[ink], `h-2025-07-2${n}`);
      assert.deepEqual([await isExcluded(dir, ids[ink]), await isExcluded(dir, ids[twin])], [true, true]);
      // Each is opened by itself.
      await ask('DELETE', `/api/privacy/exclusions?ref=${ids[twin]}`);
      await allow(ids[twin]);
      assert.deepEqual([await isExcluded(dir, ids[ink]), await isExcluded(dir, ids[twin])], [true, false]);
    }
  });

  await check('an exact copy of a private entry is private, also when the first one is gone', async () => {
    const day = (on) => `---\ndate: ${on}\n---\n\nWords without a name, of ${on}.\n`;
    const other = (on) => `---\ndate: ${on}\n---\n\nAnother of ${on}.\n`;
    const rules = async () => JSON.parse(await fs.readFile(at('privacy/exclusions.json'), 'utf8'));
    for (const [n, running] of [[1, true], [2, false]]) {
      const on = `2025-08-0${n}`;
      const [first, beside, copy] = [`Mast${n}`, `Aloe${n}`, `Bell${n}`];
      await put(yours(first), day(on));
      await put(yours(beside), other(on));
      const before = await until([first, beside]);
      await shut(before[first]);
      await allow(before[beside]);
      const whenShut = async (fn) => {
        if (!running) await srv.close();
        await fn();
        if (!running) await open();
      };
      await whenShut(() => put(yours(copy), day(on)));
      const end = Date.now() + 6000;
      while (!(await rules()).items.some((x) => x.files?.includes(`${copy}.md`)) && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
      let ids = await until([first, beside, copy]);
      const secret = async (...names) => Object.fromEntries(await Promise.all(names.map(async (x) => [x, await isExcluded(dir, ids[x])])));
      assert.deepEqual(await secret(first, beside, copy), { [first]: true, [beside]: false, [copy]: true });
      await whenShut(() => fs.rm(at(yours(first))));
      const gone = Date.now() + 6000;
      while ((await entries())[first] && Date.now() < gone) await new Promise((r) => setTimeout(r, 30));
      ids = await entries();
      assert.deepEqual(await secret(beside, copy), { [beside]: false, [copy]: true });
      // It is opened by itself, and stays so.
      await allow(ids[copy]);
      assert.equal(await isExcluded(dir, ids[copy]), false);
      await srv.close();
      await open();
      ids = await until([beside, copy]);
      assert.deepEqual(await secret(beside, copy), { [beside]: false, [copy]: false });
    }
  });

  await check('a private entry that was copied and renamed at once: both are private', async () => {
    const day = (on) => `---\ndate: ${on}\n---\n\nWords for two, of ${on}.\n`;
    const rules = async () => JSON.parse(await fs.readFile(at('privacy/exclusions.json'), 'utf8'));
    for (const [n, running] of [[1, true], [2, false]]) {
      const on = `2025-09-0${n}`;
      const [first, one, two] = [`Nave${n}`, `Oriel${n}`, `Plinth${n}`];
      await put(yours(first), day(on));
      await shut((await until([first]))[first]);
      if (!running) await srv.close();
      await put(yours(one), day(on));
      await fs.rename(at(yours(first)), at(yours(two)));
      if (!running) await open();
      const both = (all) => all.items.some((x) => [one, two].every((f) => x.files?.includes(`${f}.md`)));
      const end = Date.now() + 6000;
      while (!both(await rules()) && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
      assert.ok(both(await rules()), 'One rule names both');
      // Also when one of them gets another day.
      await put(yours(one), day(`2025-09-1${n}`));
      const till = Date.now() + 6000;
      while ((await entries())[one] !== `h-2025-09-1${n}` && Date.now() < till) await new Promise((r) => setTimeout(r, 40));
      const ids = await entries();
      assert.equal(ids[one], `h-2025-09-1${n}`);
      assert.deepEqual([await isExcluded(dir, ids[one]), await isExcluded(dir, ids[two])], [true, true]);
    }
  });

  await check('an agent outside that asks while the app is closed is told nothing of a copy, or of an entry with a new name', async () => {
    const day = (on, text) => `---\ndate: ${on}\n---\n\nThe sextant of ${text}.\n`;
    await put(yours('Rook'), day('2025-10-01', 'Rook'));
    await put(yours('Aster'), day('2025-10-01', 'Aster'));
    const ids = await until(['Rook', 'Aster']);
    await shut(ids.Rook);
    await allow(ids.Aster);
    await srv.close();
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const told = async () => {
      const said = JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'sextant' } } })).result);
      return [said.includes('of Rook'), said.includes('of Aster')];
    };
    const soon = async (name) => {
      // The index of the one that answers follows the files a moment later.
      for (let i = 0; i < 20; i += 1) {
        assert.deepEqual(await told(), [false, true], name);
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    try {
      await put(yours('Bryony'), day('2025-10-01', 'Rook'));
      await soon('a copy, made before it asks');
      await fs.rm(at(yours('Rook')));
      await put(yours('Clover'), day('2025-10-01', 'Rook'));
      await soon('another one, made while it asks');
      await fs.rename(at(yours('Clover')), at(yours('Dahlia')));
      await soon('with a new name');
      // Changed in its place, which its folder does not tell; and then it gets another name.
      await put(yours('Dahlia'), day('2025-10-01', 'Rook, longer than it was'));
      await soon('changed in its place');
      await fs.rename(at(yours('Dahlia')), at(yours('Erica')));
      await soon('changed, and with a new name');
      await put(yours('Erica'), `---\nid: h-by-hand\ndate: 2025-10-01\n---\n\nThe sextant of Rook.\n`);
      await soon('given an id');
      // What cannot be learnt keeps every entry closed, and is learnt when it can be.
      const locks = at('.alexandria/locks');
      await fs.rm(locks, { recursive: true, force: true });
      await fs.writeFile(locks, '');
      await put(yours('Fennel'), day('2025-10-01', 'Rook'));
      await fs.copyFile(at(yours('Bryony')), at(yours('Gentian')));
      assert.deepEqual(await told(), [false, false], 'nothing can be learnt');
      await fs.rm(locks);
      const end = Date.now() + 9000;
      while (!(await told())[1] && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
      await soon('learnt later');
    } finally {
      await mcp.close?.();
      await open();
    }
    const now = await until(['Bryony', 'Erica', 'Gentian', 'Aster']);
    for (const name of ['Bryony', 'Erica', 'Gentian', 'Fennel', 'Aster']) assert.equal(await isExcluded(dir, now[name]), name !== 'Aster', name);
  });

  await check('two entries that swap their names while the app is closed: the private one stays private', async () => {
    const day = (title, date) => `---\ndate: ${date}\ntitle: ${title}\n---\n\nWords of ${title}.\n`;
    const swap = async (a, b) => {
      await srv.close();
      await fs.rename(at(yours(a)), path.join(root, 'swap.md'));
      await fs.rename(at(yours(b)), at(yours(a)));
      await fs.rename(path.join(root, 'swap.md'), at(yours(b)));
      await open();
    };
    await put(yours('Jade'), day('Jade', '2025-07-05'));
    await put(yours('Kelp'), day('Kelp', '2025-07-05'));
    await shut((await until(['Jade', 'Kelp'])).Kelp);
    await swap('Jade', 'Kelp');
    await put(yours('Jade'), day('Kelp', '2025-07-15'));
    const end = Date.now() + 6000;
    while ((await entries()).Jade !== 'h-2025-07-15' && Date.now() < end) await new Promise((r) => setTimeout(r, 40));
    assert.equal((await entries()).Jade, 'h-2025-07-15');
    assert.equal(await isExcluded(dir, 'h-2025-07-15'), true, 'The words of Kelp');

    // What was open is not taken for the other one.
    await put(yours('Lark'), day('Lark', '2025-07-06'));
    await put(yours('Moth'), day('Moth', '2025-07-06'));
    const ids = await until(['Lark', 'Moth']);
    await shut('all:memory');
    await allow(ids.Lark);
    await swap('Lark', 'Moth');
    assert.equal(await isExcluded(dir, (await until(['Lark'])).Lark), true, 'The words of Moth were never opened');
    await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
    // An entry that is only written in keeps what was said about it, and nothing else becomes private.
    const before = await fs.readFile(at('privacy/exclusions.json'), 'utf8');
    await put(yours('Moth'), day('Moth, longer', '2025-07-06'));
    await again();
    assert.equal(await fs.readFile(at('privacy/exclusions.json'), 'utf8'), before);
  });

  // Copies of an entry that has an id of its own: only one is known by it, and which one changes as files come and go.
  const family = (name) => {
    const entry = (n, id = true) => `---\n${id ? `id: h-${name.toLowerCase()}\n` : ''}date: 2025-11-01\n---\n\nThe barge of ${name}.\n`;
    const file = (n) => yours(`${name} ${n}`);
    return {
      put: (n, id) => put(file(n), entry(n, id)),
      rm: (n) => fs.rm(at(file(n))),
      edit: (n) => fs.appendFile(at(file(n)), 'And more.\n'),
      rename: (n, to) => fs.rename(at(file(n)), at(file(to))),
      mark: async (n) => shut((await entries())[`${name} ${n}`]),
      open: async (n) => ask('DELETE', `/api/privacy/exclusions?ref=${(await entries())[`${name} ${n}`]}`),
      // Waits until exactly these are there with these answers, and Settings says the same as agents are told.
      async are(wanted, what) {
        const end = Date.now() + 8000;
        for (;;) {
          const ids = Object.entries(await entries()).filter(([n]) => n.startsWith(`${name} `));
          const rules = await ask('GET', '/api/privacy/exclusions');
          const has = (list, id) => list.some((x) => x.ref === id);
          const told = {}, seen = {};
          for (const [n, id] of ids) {
            told[n.slice(name.length + 1)] = await isExcluded(dir, id);
            seen[n.slice(name.length + 1)] = has(rules.items, id) || (!has(rules.allow, id) && id in rules.alike);
          }
          try {
            assert.deepEqual(told, wanted, what);
            assert.deepEqual(seen, wanted, `${what}, in Settings`);
            return;
          } catch (err) {
            if (Date.now() > end) throw err;
          }
          await new Promise((r) => setTimeout(r, 60));
        }
      },
    };
  };

  await check('a private entry with an id of its own stays private when you copy its file, whichever of the two has the id then', async () => {
    const it = family('Moor');
    await it.put('M');
    await it.are({ M: false }, 'New');
    await it.mark('M');
    await it.put('B');
    await it.are({ M: true, B: true }, 'Copied');
    await it.open('B');
    await it.are({ M: true, B: false }, 'The copy opened');
    await it.edit('B');
    await it.are({ M: true, B: false }, 'The copy written in');
    await it.rm('B');
    await it.are({ M: true }, 'The copy gone');
    await it.put('B');
    await it.are({ M: true, B: true }, 'Copied again');
    await it.open('M');
    await it.are({ M: false, B: true }, 'The first one opened');
    await it.rm('B');
    await it.are({ M: false }, 'The copy gone again');
    await it.put('B');
    await it.are({ M: false, B: true }, 'The copy back');
  });

  await check('an opened copy that gets the id of a private entry does not open that one', async () => {
    const it = family('Fen');
    await it.put('M');
    await it.are({ M: false }, 'New');
    await it.mark('M');
    await it.put('B');
    await it.put('C');
    await it.are({ M: true, B: true, C: true }, 'Copied twice');
    await it.open('C');
    await it.are({ M: true, B: true, C: false }, 'One opened');
    await it.rm('B');
    await it.are({ M: true, C: false }, 'The one with the id gone');
    await it.rename('M', 'Z');
    await it.are({ Z: true, C: false }, 'The first one renamed');
    await it.put('A');
    await it.are({ A: true, Z: true, C: false }, 'Copied once more');
  });

  await check('a private entry stays private beside an opened copy when it gets other words and another name at once', async () => {
    const it = family('Tarn');
    await it.put('M');
    await it.are({ M: false }, 'New');
    await it.mark('M');
    await it.put('B');
    await it.are({ M: true, B: true }, 'Copied');
    await it.open('B');
    await it.are({ M: true, B: false }, 'The copy opened');
    await it.edit('M');
    await it.rename('M', 'Z');
    await it.are({ Z: true, B: false }, 'Written in and renamed');
    await it.rm('B');
    await it.rename('Z', 'Y');
    await it.are({ Y: true }, 'Renamed as the copy went');
  });

  await check('Settings and agents agree on an entry that is marked, copied and opened again and again', async () => {
    const it = family('Holm');
    await it.put('M');
    await it.are({ M: false }, 'New');
    for (const time of ['once', 'twice']) {
      await it.mark('M');
      await it.put('B');
      await it.are({ M: true, B: true }, `Copied ${time}`);
      await it.open('M');
      await it.are({ M: false, B: true }, `Opened ${time}`);
      await it.rm('B');
      await it.are({ M: false }, `The copy gone ${time}`);
    }
    await it.put('B');
    await it.are({ M: false, B: true }, 'The copy back');
    await it.rename('B', 'Z');
    await it.are({ M: false, Z: true }, 'The copy renamed');
  });

  await check('an entry that was marked before it had an id stays marked beside a copy of it that you open', async () => {
    const it = family('Weir');
    await it.put('M', false);
    await it.are({ M: false }, 'New');
    await it.mark('M');
    await it.put('M');
    await it.put('B');
    await it.are({ M: true, B: true }, 'Given an id, and copied');
    await it.open('M');
    await it.are({ M: false, B: true }, 'The first one opened');
  });

  await check('a private entry that has its id only from the name of its file stays private when it is copied or renamed', async () => {
    const day = '2025-11-02';
    const text = (what) => `---\ndate: ${day}\n---\n\nThe ferry of ${what}.\n`;
    const are = async (wanted, what) => {
      const end = Date.now() + 8000;
      for (;;) {
        const ids = await entries();
        const told = Object.fromEntries(await Promise.all(Object.keys(wanted).map(async (n) => [n, ids[n] ? await isExcluded(dir, ids[n]) : 'not there'])));
        try {
          assert.deepEqual(told, wanted, what);
          return;
        } catch (err) {
          if (Date.now() > end) throw err;
        }
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    const open = async (n) => ask('DELETE', `/api/privacy/exclusions?ref=${(await entries())[n]}`);
    const first = `h-${day}`;
    await put(yours(first), text('one'));
    await put(yours('h-ferry'), text('two'));
    await are({ [first]: false, 'h-ferry': false }, 'New');
    await shut(first);
    await shut('h-ferry');
    await put(yours('Alder ferry'), text('one'));
    await put(yours('Birch ferry'), text('two'));
    await are({ [first]: true, 'h-ferry': true, 'Alder ferry': true, 'Birch ferry': true }, 'Copied');
    await open('Alder ferry');
    await are({ [first]: true, 'Alder ferry': false }, 'The copy opened');
    await fs.rm(at(yours('Alder ferry')));
    await are({ [first]: true }, 'The copy gone');
    await fs.rename(at(yours('h-ferry')), at(yours('Zeta ferry')));
    await are({ [first]: true, 'Zeta ferry': true, 'Birch ferry': true }, 'Renamed');
  });

  await check('rules that cannot be read keep nobody from writing', async () => {
    const file = at('privacy/exclusions.json');
    const kept = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, '{"items": [');
    try {
      await ask('POST', '/api/memory', { title: 'Made up', date: '2025-05-20', body: 'Words typed just now.' });
      assert.equal(await fs.readFile(file, 'utf8'), '{"items": [', 'The rules are as they were');
    } finally {
      await fs.writeFile(file, kept);
    }
  });

  await check('a mark or an opening from an earlier version learns its entry at the start', async () => {
    const day = (title, date) => `---\ndate: ${date}\ntitle: ${title}\n---\n\nWords.\n`;
    await put(yours('Reed'), day('Reed', '2025-04-14'));
    await put(yours('Silk'), day('Silk', '2025-04-15'));
    await srv.close();
    const file = at('privacy/exclusions.json');
    const rules = JSON.parse(await fs.readFile(file, 'utf8'));
    rules.items.push({ ref: 'h-2025-04-14', kind: 'memory' }, { ref: 'all:memory', kind: 'scope' });
    rules.allow.push({ ref: 'h-2025-04-15', kind: 'memory' });
    await fs.writeFile(file, JSON.stringify(rules));
    await open();
    await put(yours('Aster'), day('Aster', '2025-04-14'));
    await put(yours('Birch'), day('Birch', '2025-04-15'));
    await until(['Aster', 'Birch']);
    await again();
    const ids = await entries();
    assert.deepEqual([ids.Aster, ids.Birch], ['h-2025-04-14', 'h-2025-04-15']);
    assert.equal(await isExcluded(dir, ids.Birch), true, 'Birch was not opened');
    assert.equal(await isExcluded(dir, ids.Silk), false, 'Silk was');
    assert.deepEqual((await ask('GET', '/api/privacy/exclusions')).allow.map((x) => x.ref).filter((r) => r.startsWith('h-2025-04-15')), [ids.Silk], 'Settings names Silk');
    await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
    await ask('DELETE', '/api/privacy/exclusions?ref=h-2025-04-14');
    assert.equal(await isExcluded(dir, ids.Aster), false);
    assert.equal(await isExcluded(dir, ids.Reed), true);
  });

  await check('a new entry never gets the id of one that has none in its file', async () => {
    await put(yours('Vane'), '---\ndate: 2025-04-16\ntitle: Vane\n---\n\nWords.\n');
    await until(['Vane']);
    const made = await ask('POST', '/api/memory', { title: 'Attic', date: '2025-04-16', body: 'Dust.' });
    await again();
    const ids = await entries();
    assert.equal(ids.Vane, 'h-2025-04-16');
    assert.ok(Object.values(ids).includes('h-2025-04-16-attic'), JSON.stringify(made).slice(0, 200));
  });

  await check('an entry whose file starts with a byte order mark is the same one everywhere', async () => {
    const day = (title) => `\uFEFF---\ndate: 2025-04-17\ntitle: ${title}\n---\n\nWords.\n`;
    for (const n of ['Wren', 'Yarn']) await put(yours(n), day(n));
    const ids = await until(['Wren', 'Yarn']);
    assert.deepEqual([ids.Wren, ids.Yarn], ['h-2025-04-17', 'h-2025-04-17-yarn']);
    await shut(ids.Yarn);
    await fs.unlink(at(yours('Wren')));
    await again();
    assert.equal(await isExcluded(dir, (await entries()).Yarn), true);
  });

  const tide = "Tide (Work PC's conflicted copy 2024-05-01)";
  const moor = 'Moor.sync-conflict-20240501-101010-ABCDEFG';
  const reads = (name) => isNoteAllowedForAgents(dir, `${name}.md`);
  const bothSay = async (name, may) => {
    assert.equal(await reads(name), may, `${name}: agents may read it`);
    assert.equal(await isExcluded(dir, `note:${name}.md`), !may, `${name}: the other check says the same`);
  };

  await check('a copy of a private note stays private when the note is gone, moved or renamed', async () => {
    for (const n of ['Tide', 'Moor', 'Setup']) await shut(`note:${n}.md`);
    // One that comes at the moment a private one goes may be that one, renamed and changed, and stays private. This one was there before.
    await put(note('Setup-list'), 'What to buy.\n');
    const seen = async () => JSON.parse(await fs.readFile(at('.alexandria/note-prints.json'), 'utf8').catch(() => '{}')).seen || [];
    for (const end = Date.now() + 20_000; !(await seen()).includes('Setup-list.md') && Date.now() < end;) await new Promise((r) => setTimeout(r, 25));
    await put(note(tide), 'Low.\n');
    await put(note(moor), 'Heather.\n');
    await put(note('Setup-iMac'), 'Only this one.\n');
    await fs.unlink(at(note('Tide')));
    await ask('GET', '/api/notes/list?sync=1');
    await ask('POST', '/api/notes/move', { from: 'Moor.md', to: 'Land/Moorland.md' });
    const list = (await ask('GET', '/api/notes/list?sync=1&recursive=1')).notes.map((n) => n.path);
    for (const n of [tide, 'Land/Moorland']) assert.ok(list.includes(`${n}.md`), `${n} is shown: ${list}`);
    const went = moor.replace('Moor', 'Land/Moorland'); // it went along, and is one of two versions there
    assert.equal(await fs.readFile(at(note(went)), 'utf8'), 'Heather.\n');
    assert.ok(!list.some((p) => p.includes('sync-conflict')), String(list));
    for (const n of [tide, went, 'Land/Moorland', 'Setup', 'Setup-iMac']) await bothSay(n, false);
    await bothSay('Setup-list', true);
    await ask('POST', '/api/notes/move', { from: `${tide}.md`, to: 'Land/Low.md' });
    await bothSay('Land/Low', false);
    await ask('POST', '/api/notes/move', { from: 'Land/Low.md', to: `${tide}.md` });
    await ask('DELETE', `/api/privacy/exclusions?ref=${encodeURIComponent(`note:${tide}.md`)}`);
    await bothSay(tide, false);
    await ask('POST', '/api/notes/move', { from: 'Setup-list.md', to: 'Land/List.md' });
    await bothSay('Land/List', true);
  });

  await check('each is said to be private, and can be opened to agents by itself', async () => {
    const ids = await until(['Rome 2', 'Walk 2']);
    const { alike } = await ask('GET', '/api/privacy/exclusions');
    assert.equal(alike['h-rome-again'], 'h-rome');
    assert.equal(alike[ids['Walk 2']], walk);
    assert.equal(alike[`note:${tide}.md`], 'note:Tide.md');
    assert.equal(alike['note:Setup-iMac.md'], 'note:Setup.md');
    assert.ok(!('h-bread-again' in alike) && !('note:Setup-list.md' in alike));
    for (const ref of ['h-rome-again', ids['Walk 2'], `note:${tide}.md`, 'note:Setup-iMac.md']) {
      await allow(ref);
      assert.equal(await isExcluded(dir, ref), false, `${ref} is open`);
    }
    await bothSay(tide, true);
    assert.equal(await isExcluded(dir, 'h-rome'), true);
    assert.equal(await isExcluded(dir, ids['Walk (1)']), true);
    assert.ok(!('h-rome-again' in (await ask('GET', '/api/privacy/exclusions')).alike));
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
