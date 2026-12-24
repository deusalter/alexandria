#!/usr/bin/env node
// A window does not read again what it wrote itself: every change is told with the name of the window it came from. So
// a change that somebody else made must never be told with that name, and must not wait until an agent has answered.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resetConversationRunner, setConversationRunner } from '../server/agents.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { createManuscript } from '../server/writes.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-whose-change-'));
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  } finally {
    resetConversationRunner();
    resetAtomicFsHooks();
  }
}
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { open, wait }; };

const drafts = [];
for (const title of ['One', 'Two']) {
  const { manuscript } = await createManuscript(dir, { title, kind: 'novel' });
  const at = path.join(dir, 'manuscripts', manuscript.id);
  drafts.push({ id: manuscript.id, at });
}
const [one, two] = drafts;
const srv = await startServer({ archiveDir: dir, port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
const ask = (method, url, window, body) => fetch(base + url, {
  method,
  headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json', ...(window ? { 'X-Alexandria-Client': window } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const write = async (draft, window, text) => assert.equal((await ask('PUT', `/api/manuscripts/${draft.id}/chapters/1`, window, { title: 'Opening', text })).status, 200);

const told = [];
const listening = new AbortController();
const stream = await fetch(`${base}/api/events`, { headers: { 'X-Alexandria-Token': srv.token }, signal: listening.signal });
(async () => {
  let rest = '';
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    const frames = (rest + chunk).split('\n\n');
    rest = frames.pop();
    for (const frame of frames) {
      if (/^event: change$/m.test(frame)) told.push(JSON.parse(/^data: (.*)$/m.exec(frame)[1]));
    }
  }
})().catch(() => {});
/** Who is said to have changed `id`, from the change numbered `from` on. */
const who = (id, from = 0) => told.slice(from).filter((e) => e.changes.some((c) => c.id === id)).map((e) => e.clientId || 'another program');
async function until(is, ms = 4000) {
  const end = Date.now() + ms;
  while (!is() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return is();
}

/** An agent reads draft one for window A, until `meanwhile` is done. */
async function whileItAnswers(meanwhile) {
  const { open, wait } = gate();
  const begun = gate();
  setConversationRunner(async () => { begun.open(); await wait; return '{"none":true}'; });
  const answer = ask('POST', `/api/manuscripts/${one.id}/suggestions/ask`, 'window-a', { agent: 'claude', ask: 'Tighten it.' }).then((r) => r.text());
  await Promise.race([begun.wait, answer.then((said) => { throw new Error(said); })]);
  await new Promise((r) => setTimeout(r, 2200));
  try {
    await meanwhile();
  } finally {
    open();
    assert.match(await answer, /event: done/);
  }
}

try {
  for (const d of drafts) {
    await write(d, 'window-a', 'It rained.');
    d.file = path.join(d.at, (await fs.readdir(d.at)).find((n) => /^01.*\.md$/.test(n)));
  }
  await until(() => who(two.id).length > 0);

  await check('while an agent answers one window, what another program and another window write is told at once', async () => {
    const from = told.length;
    await whileItAnswers(async () => {
      await fs.writeFile(one.file, 'It rained, and then it snowed.\n');
      assert.ok(await until(() => who(one.id, from).length > 0), 'of the draft it reads');
      await write(two, 'window-b', 'It was dry.');
      assert.ok(await until(() => who(two.id, from).length > 0), 'of another');
    });
    assert.deepEqual([who(one.id, from), who(two.id, from)], [['another program'], ['window-b']]);
  });

  await check('and what another program writes in the last moment is not told as if the window had written it', async () => {
    const from = told.length;
    await whileItAnswers(() => fs.writeFile(one.file, 'It rained, and then the sun came out.\n'));
    assert.ok(await until(() => who(one.id, from).length > 0), 'told');
    assert.ok(who(one.id, from).includes('another program'), who(one.id, from).join());
  });

  await check('nor what it writes into the file that the window has just saved', async () => {
    const from = told.length;
    setAtomicFsHooks({ rename: async (src, dst) => {
      await fs.rename(src, dst);
      if (dst === two.file) await fs.writeFile(dst, 'It rained, says somebody else.\n');
    } });
    await write(two, 'window-a', 'It rained, says the window.');
    assert.ok(await until(() => who(two.id, from).length > 0), 'told');
    assert.deepEqual([...new Set(who(two.id, from))], ['another program']);
  });

  await check('what a window writes by itself is told with its name, so that it need not read it again', async () => {
    const from = told.length;
    const made = await (await ask('POST', '/api/manuscripts', 'window-a', { title: 'Three', kind: 'novel' })).json();
    await write({ id: made.manuscript.id }, 'window-a', 'It hailed.');
    const said = await (await ask('POST', '/api/memory', 'window-a', { title: 'A thought', body: 'Rain again.', kind: 'note' })).json();
    assert.ok(await until(() => told.length >= from + 3), 'told of all three: ' + JSON.stringify([made, said, told.slice(from)]));
    assert.deepEqual([...new Set(told.slice(from).map((e) => e.clientId || 'another program'))], ['window-a'], JSON.stringify([said.error, told.slice(from)]));
  });

  await check('two windows that write in the same moment are each told of the other', async () => {
    const from = told.length;
    const { open, wait } = gate();
    const held = gate();
    setAtomicFsHooks({ rename: async (src, dst) => {
      await fs.rename(src, dst);
      if (dst.startsWith(two.at)) { held.open(); await wait; }
    } });
    const b = write(two, 'window-b', 'Not a drop of it.');
    await held.wait;
    await write(one, 'window-a', 'It rained all night.');
    open();
    await b;
    assert.ok(await until(() => who(one.id, from).length > 0 && who(two.id, from).length > 0), 'both are told');
    // Told together they are nobody's, and both windows read them.
    assert.ok(!who(one.id, from).includes('window-b') && !who(two.id, from).includes('window-a'), JSON.stringify(told.slice(from)));
  });
} finally {
  listening.abort();
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
