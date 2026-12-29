// Opened from the Finder, the app finds the agents your Terminal finds. Nothing here runs an agent.
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { findLikeTerminal, isBarePath, pathFrom, usualFolders, widerPath } from '../server/agents/shell-path.mjs';

let failed = 0;
const check = async (name, run) => { try { await run(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '—', e.message); } };
const FINDER = '/usr/bin:/bin:/usr/sbin:/sbin', M = '__alexandria_path__', home = '/Users/reader';

await check('only the PATH of the Finder is made wider', () => {
  assert.equal(isBarePath(FINDER), true);
  assert.equal(isBarePath(''), true);
  assert.equal(isBarePath(`/opt/homebrew/bin:${FINDER}`), false);
});
await check('what the shell says of itself around its PATH is left out', () => {
  assert.deepEqual(pathFrom(`Welcome back\n${M}/opt/homebrew/bin:/usr/bin\n${M}Bye`), ['/opt/homebrew/bin', '/usr/bin']);
  assert.deepEqual(pathFrom('no such thing'), []);
  assert.deepEqual(pathFrom(`${M}/opt/homeb`), []);
  assert.deepEqual(pathFrom(`${M}relative:/a:.:/b\n${M}`), ['/a', '/b']);
});
await check('the order of the shell comes first, nothing stands there twice', async () => {
  const got = await widerPath({ env: { PATH: FINDER, SHELL: '/bin/zsh' }, home, exists: () => false, ask: async (shell) => { assert.equal(shell, '/bin/zsh'); return `${M}/Users/reader/.nvm/v22/bin:/opt/homebrew/bin:/usr/bin\n${M}`; } });
  assert.equal(got, '/Users/reader/.nvm/v22/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin');
});
await check('a shell that does not answer leaves the usual folders that are there', async () => {
  for (const ask of [async () => '', async () => { throw new Error('no shell'); }]) {
    const got = await widerPath({ env: { PATH: FINDER }, home, ask, exists: (dir) => dir === '/opt/homebrew/bin' || dir === `${home}/.local/bin` });
    assert.equal(got, `${FINDER}:${home}/.local/bin:/opt/homebrew/bin`);
  }
  assert.ok(usualFolders(home).every((dir) => dir.startsWith('/')));
});
await check('Windows, and a Mac app started from the Terminal, keep their PATH', async () => {
  const ask = async () => { throw new Error('asked'); };
  const win = { PATH: 'C:\\Windows' }; await findLikeTerminal({ platform: 'win32', env: win, ask }); assert.equal(win.PATH, 'C:\\Windows');
  const term = { PATH: `/opt/homebrew/bin:${FINDER}` }; await findLikeTerminal({ platform: 'darwin', env: term, ask }); assert.equal(term.PATH, `/opt/homebrew/bin:${FINDER}`);
});
await check('the shell is asked once, however many agents are looked for at the same time', async () => {
  let times = 0; const env = { PATH: FINDER, SHELL: '/bin/zsh' }, ask = async () => { times++; await new Promise((r) => setTimeout(r, 20)); return `${M}/opt/homebrew/bin:/usr/bin\n${M}`; };
  await Promise.all([1, 2, 3].map(() => findLikeTerminal({ platform: 'darwin', env, home, ask, exists: () => false })));
  assert.equal(times, 1); assert.ok(env.PATH.startsWith('/opt/homebrew/bin:'), env.PATH);
});
if (process.platform !== 'win32') {
  await check('a real login shell tells the folder its own settings add', async () => {
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-shell-')), dir = path.join(own, 'tools'); fs.mkdirSync(dir);
    for (const f of ['.zshrc', '.bashrc', '.bash_profile', '.profile']) fs.writeFileSync(path.join(own, f), `echo hello\nexport PATH="${dir}:$PATH"\n`);
    try { const got = await widerPath({ env: { PATH: FINDER, HOME: own, ZDOTDIR: own, SHELL: fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash' }, home: own }); assert.ok(got.split(':').includes(dir), got); } finally { fs.rmSync(own, { recursive: true, force: true }); }
  });
  await check('a shell that hangs is left after the time it has', async () => {
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-shell-')), slow = path.join(own, 'slow'); fs.writeFileSync(slow, '#!/bin/sh\nsleep 30\n', { mode: 0o755 }); const t = Date.now();
    try { assert.ok((await widerPath({ env: { PATH: FINDER, SHELL: slow }, home: own, timeoutMs: 400 })).startsWith(FINDER)); assert.ok(Date.now() - t < 3000); } finally { fs.rmSync(own, { recursive: true, force: true }); }
  });
} else console.log('SKIP a real login shell: Windows has none');
console.log('failed:', failed); process.exit(failed ? 1 : 0);
