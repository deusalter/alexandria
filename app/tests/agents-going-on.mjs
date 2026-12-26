#!/usr/bin/env node
// The window that asked closes or is opened again while an agent answers: the answer is finished all the same, once, and
// whoever comes back hears the rest of it. Stop still stops at once, and with the app its programs end.
// The programs are stand-ins in a home folder of their own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { askedOf, does, installAskedPrograms } from './fixtures/agents-gone-wrong.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-going-on-'));
const system = process.platform === 'win32' ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'];
process.env.PATH = [installAskedPrograms(home), ...system].join(path.delimiter);
process.env.HOME = process.env.USERPROFILE = home;
const { startServer } = await import('../server/index.mjs');
const { resetAgentRunner, setAgentRunner } = await import('../server/arrange.mjs');
const { loadArchive } = await import('../server/archive.mjs');

let failed = 0, n = 0;
const until = async (there, what) => { for (let i = 0; !await there(); i++) { if (i > 1500) throw new Error('never: ' + what); await new Promise((r) => setTimeout(r, 10)); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const programs = () => askedOf(home, 'claude');
const events = (text) => text.split('\n\n').filter(Boolean).map((f) => ({ event: /^event: (.*)$/m.exec(f)[1], data: JSON.parse(/^data: (.*)$/m.exec(f)[1]) }));

async function check(name, fn) {
  const dir = path.join(home, `archive-${++n}`);
  fs.mkdirSync(path.join(dir, 'summons'), { recursive: true });
  fs.rmSync(path.join(home, 'claude.asked.jsonl'), { force: true });
  let srv = null;
  const a = {
    dir,
    open: async () => (srv = await startServer({ archiveDir: dir, port: 0 })),
    close: () => srv.close(),
    ask(method, url, body, signal) {
      const base = `http://127.0.0.1:${srv.port}`;
      return fetch(base + url, { method, signal, headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    },
    json: async (method, url, body) => (await a.ask(method, url, body)).json(),
    /** A window: it asks, hears the beginning, and gone() closes it. */
    async window(run, more = {}) {
      const gone = new AbortController(), res = await a.ask('POST', '/api/summon', { agent: 'claude', prompt: 'Why the sea?', place: 'reader', run, ...more }, gone.signal);
      assert.equal(res.status, 200);
      const reader = res.body.getReader();
      let heard = '';
      while (!heard.includes('event: delta')) heard += Buffer.from((await reader.read()).value).toString('utf8');
      return { id: events(heard)[0].data.threadId, gone: () => { gone.abort(); return reader.closed.catch(() => {}); } };
    },
    last: async (id) => (await a.json('GET', `/api/conversations/${id}`)).conversation.turns.at(-1),
  };
  try { await a.open(); await fn(a); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); } finally {
    resetAgentRunner();
    await srv?.close().catch(() => {});
  }
}

const SEA = 'Because it moves, as it always has.';

await check('an answer is finished without its window, once, and is brought to the one that comes next, also once', async (a) => {
  does(home, 'claude', { says: SEA, between: 900 });
  const w = await a.window('r-00000001');
  await w.gone();
  await until(async () => (await a.last(w.id)).status === 'done', 'the answer is finished');
  assert.equal((await a.last(w.id)).text, SEA);
  assert.equal(programs().length, 1);
  await until(() => !alive(programs()[0].pid), 'its program has ended');
  assert.deepEqual(await a.json('POST', '/api/answers/left'), { conversations: [w.id], morning: null });
  assert.deepEqual(await a.json('POST', '/api/answers/left'), { conversations: [], morning: null });
});

await check('a window that comes back meanwhile hears what was said, and then the rest', async (a) => {
  does(home, 'claude', { says: SEA, between: 1200 });
  const w = await a.window('r-00000002');
  assert.deepEqual((await a.json('POST', '/api/answers/left')).conversations, [], 'while its window is there it is nobody else’s');
  await w.gone();
  await until(async () => (await a.json('POST', '/api/answers/left')).conversations.includes(w.id), 'it is brought to the next window');
  const listed = (await loadArchive(a.dir)).summons.find((s) => s.id === w.id);
  assert.equal(listed.broke.turns.at(-1).status, 'streaming', 'the list says that it is coming');
  const got = events(await (await a.ask('GET', `/api/answers/${w.id}`)).text());
  assert.deepEqual([got[0].event, got.at(-1).event], ['started', 'done']);
  assert.ok(got[0].data.text && SEA.startsWith(got[0].data.text));
  assert.equal(got[0].data.text + got.filter((x) => x.event === 'delta').map((x) => x.data.text).join(''), SEA);
  assert.equal(got.at(-1).data.turn.text, SEA);
  assert.equal(programs().length, 1);
  assert.deepEqual((await a.json('POST', '/api/answers/left')).conversations, [], 'it was heard');
  assert.equal((await a.ask('GET', `/api/answers/${w.id}`)).status, 404);
});

await check('Stop stops it at once, from the window that asked and from any other, and its program ends', async (a) => {
  does(home, 'claude', { says: SEA, between: 60_000 });
  for (const [i, stop] of [(w, run) => `/api/answers/${run}/stop`, (w) => `/api/answers/${w.id}/stop`, (w) => `/api/conversations/${w.id}/stop`].entries()) {
    const run = `r-stopped-${i}`, w = await a.window(run), { pid } = programs().at(-1);
    await w.gone();
    assert.equal((await a.json('POST', stop(w, run))).stopped, true);
    await until(async () => (await a.last(w.id)).status === 'stopped', 'it is stopped');
    assert.ok(SEA.startsWith((await a.last(w.id)).text) && (await a.last(w.id)).text, 'what had come is kept');
    await until(() => !alive(pid), 'its program has ended');
  }
  assert.deepEqual((await a.json('POST', '/api/answers/left')).conversations, [], 'what you stopped is not brought to you');
});

await check('a Stop that overtakes its question stops it all the same, and no agent gets it', async (a) => {
  does(home, 'claude', { says: SEA });
  assert.equal((await a.json('POST', '/api/answers/r-overtaken/stop')).stopped, false);
  const got = events(await (await a.ask('POST', '/api/summon', { agent: 'claude', prompt: 'Why the sea?', place: 'reader', run: 'r-overtaken' })).text());
  assert.equal(got.at(-1).data.code, 'stopped');
  assert.equal(programs().length, 0);
});

await check('asked twice under one name, it runs once; without a name it ends with whoever asked', async (a) => {
  does(home, 'claude', { says: SEA, between: 800 });
  const w = await a.window('r-00000003');
  assert.equal((await a.ask('POST', '/api/summon', { agent: 'claude', prompt: 'Why the sea?', place: 'reader', run: 'r-00000003' })).status, 409);
  await w.gone();
  await until(async () => (await a.last(w.id)).status === 'done', 'the answer is finished');
  assert.equal(programs().length, 1);
  const nameless = await a.window(undefined);
  await nameless.gone();
  await until(async () => (await a.last(nameless.id)).status === 'stopped', 'it is stopped');
});

await check('when the app ends, the program ends with it, and what had come is kept', async (a) => {
  does(home, 'claude', { says: SEA, between: 60_000 });
  const w = await a.window('r-00000004'), [{ pid }] = programs();
  await w.gone();
  const began = Date.now();
  await a.close();
  assert.ok(Date.now() - began < 5000, 'closing does not wait for the answer');
  await until(() => !alive(pid), 'its program has ended');
  const kept = JSON.parse(fs.readFileSync(path.join(a.dir, 'summons', `${w.id}.json`), 'utf8')).turns.at(-1);
  assert.equal(kept.status, 'stopped');
  assert.ok(kept.text && SEA.startsWith(kept.text));
  await a.open();
  assert.equal((await a.last(w.id)).status, 'stopped');
  assert.equal(programs().length, 1, 'nothing is asked again');
});

await check('what you close while an agent reads your draft without you does not go out any more', async (a) => {
  const id = 'ms-the-lamp', dir = path.join(a.dir, 'manuscripts', id), six = [1, 2, 3, 4, 5, 6];
  fs.mkdirSync(dir, { recursive: true });
  for (const k of six) fs.writeFileSync(path.join(dir, `0${k}-c.md`), `Night ${k}: nobody lit the lamp.\n`);
  fs.writeFileSync(path.join(dir, 'manuscript.json'), JSON.stringify({ id, title: 'The Lamp', kind: 'novel', chapters: six.map((k) => ({ id: `${id}/0${k}`, n: k, title: `Chapter ${k}`, file: `0${k}-c.md` })) }));
  const url = `/api/manuscripts/${id}/suggestions`, reads = async (run, close) => {
    fs.rmSync(path.join(home, 'claude.asked.jsonl'), { force: true });
    does(home, 'claude', { says: '{"none":true}', between: 700 });
    const gone = new AbortController(), res = await a.ask('POST', `${url}/ask`, { agent: 'claude', ask: 'Tighten it.', where: null, run }, gone.signal);
    assert.equal(res.status, 200);
    await until(() => programs().length === 2, 'two are read at once');
    gone.abort();
    await a.json('POST', '/api/privacy/exclusions', { ref: close });
    await until(async () => !(await a.json('GET', url)).asked, 'it has read');
    return six.filter((k) => programs().some((p) => p.asked.includes(`Night ${k}:`)));
  };
  assert.deepEqual(await reads('r-reads-0001', `${id}/05`), [1, 2, 3, 4, 6], 'one chapter');
  assert.deepEqual(await reads('r-reads-0002', id), [1, 2], 'the whole draft');
  assert.equal(JSON.parse(JSON.stringify(await a.json('GET', '/api/privacy/outbound'))).records.filter((r) => r.purpose === 'suggestions').length, 7, 'and nothing else is said to have gone');
});

if (process.platform !== 'win32') await check('a server that is told to end takes the program along, and keeps what had come', async (a) => {
  does(home, 'claude', { says: SEA, between: 60_000 });
  const dir = path.join(home, 'told'), proc = spawn(process.execPath, [fileURLToPath(new URL('../server/index.mjs', import.meta.url)), '--archive', dir, '--port', '0'], { env: process.env, stdio: ['ignore', 'pipe', 'ignore'] });
  const ended = new Promise((ok) => proc.once('exit', (code, signal) => ok(signal)));
  try {
    let out = ''; proc.stdout.on('data', (d) => { out += d; });
    await until(() => /token=\S+/.test(out), 'it starts');
    const [, base, token] = /(http:\S+?)\/\?token=(\S+)/.exec(out);
    const gone = new AbortController();
    fetch(`${base}/api/summon`, { method: 'POST', signal: gone.signal, headers: { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: 'claude', prompt: 'Why the sea?', place: 'reader', run: 'r-told-to-end' }) }).then((r) => r.text()).catch(() => {});
    await until(() => programs().length === 1, 'the agent is asked');
    await new Promise((r) => setTimeout(r, 300)); // its first words are on their way
    gone.abort();
    const { pid } = programs()[0];
    proc.kill('SIGTERM');
    assert.equal(await ended, 'SIGTERM');
    await until(() => !alive(pid), 'its program has ended');
    const [name] = fs.readdirSync(path.join(dir, 'summons')).filter((f) => /^s-/.test(f)), last = JSON.parse(fs.readFileSync(path.join(dir, 'summons', name), 'utf8')).turns.at(-1);
    assert.equal(last.status, 'stopped');
    assert.ok(last.text && SEA.startsWith(last.text));
  } finally { proc.kill('SIGKILL'); }
});

// ---------- the morning page ----------
const LAY = [{ verb: 'theme.switch', target: {}, params: { theme: 'mordant' } }], page = { agent: 'claude', request: 'Make it mordant', place: 'morning', worn: 'tacet night', state: { supportedVerbs: ['theme.switch'] } };
/** Asks for a page and closes the window before it is made. go() lets the agent answer. */
async function morning(a, run) {
  let go, asked;
  const held = new Promise((ok) => { go = ok; }), begun = new Promise((ok) => { asked = ok; }), calls = [];
  setAgentRunner(async ({ signal }) => { calls.push(signal); asked(); await Promise.race([held, new Promise((ok) => signal.addEventListener('abort', ok))]); return JSON.stringify({ say: '', do: LAY }); });
  const gone = new AbortController(), answer = a.ask('POST', '/api/arrange', { ...page, run }, gone.signal).then((r) => r.text()).catch(() => null);
  await begun;
  gone.abort();
  await answer;
  return { go, calls };
}
const records = (a) => { try { return fs.readdirSync(path.join(a.dir, 'arrangements')).filter((f) => /^arr-/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(a.dir, 'arrangements', f), 'utf8'))); } catch { return []; } };

await check('a morning page that was made while no window was there waits for the next one, also when the app was closed between', async (a) => {
  const { go, calls } = await morning(a, 'r-morning-1');
  go();
  await until(() => records(a)[0]?.waits, 'it is kept and waits');
  assert.equal(calls.length, 1);
  await a.close();
  await a.open();
  const { morning: got } = await a.json('POST', '/api/answers/left');
  assert.deepEqual([got.agent, got.request, got.worn, got.done.do.map((d) => d.verb)], ['claude', page.request, page.worn, ['theme.switch']]);
  assert.equal((await a.json('POST', '/api/answers/left')).morning, null);
  assert.equal(records(a)[0].waits, undefined);
});

await check('one that is still being made is heard by the next window alone, and can be stopped', async (a) => {
  const first = await morning(a, 'r-morning-2');
  let got;
  await until(async () => (got = (await a.json('POST', '/api/answers/left')).morning), 'it is brought to the next window');
  assert.equal(got.run, 'r-morning-2');
  assert.equal((await a.json('POST', '/api/answers/left')).morning, null);
  const rest = a.ask('GET', `/api/answers/${got.run}`).then((r) => r.text());
  first.go();
  assert.equal(events(await rest).at(-1).event, 'done');
  assert.equal(records(a)[0].waits, undefined);
  const second = await morning(a, 'r-morning-3');
  await a.json('POST', '/api/answers/r-morning-3/stop');
  await until(() => second.calls[0].aborted, 'it is stopped');
  assert.equal((await a.json('POST', '/api/answers/left')).morning, null);
});

fs.rmSync(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
