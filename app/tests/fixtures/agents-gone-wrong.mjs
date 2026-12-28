// Stand-ins for the three agent programs when they are asked something: each does what the file `<id>.does.json` in its home
// says, and speaks as the real one does. No real program is started and no real settings are read or written.
//   { version: ms }            how long `--version` takes
//   { calls: '1.1.14' }        what it calls itself then
//   { says: 'words' }          the answer
//   { before: ms, after: ms }  how long nothing comes before the answer, and between the answer and the end
//   { error: 'words', code }   what it says of its failure, and how it ends
//   { stderr: 'words' }        what it writes beside its answer
//   { dies: true }             it is ended from outside before it has finished
//   { garbage: true }          it writes what no agent writes
// Every question it was asked stands in `<id>.asked.jsonl`.
import fs from 'node:fs';
import path from 'node:path';

const PROGRAMS = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

export function installAskedPrograms(home, { only = Object.keys(PROGRAMS) } = {}) {
  const bin = path.join(home, 'programs');
  fs.mkdirSync(bin, { recursive: true });
  for (const id of only) {
    const file = path.join(bin, PROGRAMS[id]);
    fs.writeFileSync(`${file}.mjs`, `import { run } from ${JSON.stringify(import.meta.url)};\nrun(${JSON.stringify(id)}, process.argv.slice(2), ${JSON.stringify(home)});\n`);
    if (process.platform === 'win32') fs.writeFileSync(`${file}.cmd`, `@ECHO off\r\nSET dp0=%~dp0\r\n"${process.execPath}" "%dp0%\\${PROGRAMS[id]}.mjs" %*\r\n`);
    else fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${file}.mjs' "$@"\n`, { mode: 0o755 });
  }
  return bin;
}
export const removeProgram = (home, id) => { for (const end of ['', '.cmd']) fs.rmSync(path.join(home, 'programs', PROGRAMS[id] + end), { force: true }); };
export const does = (home, id, what) => fs.writeFileSync(path.join(home, `${id}.does.json`), JSON.stringify(what));
export const askedOf = (home, id) => { try { return fs.readFileSync(path.join(home, `${id}.asked.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };

const wait = (ms) => new Promise((done) => setTimeout(done, ms || 0));
const ended = {
  claude: (o) => ({ type: 'result', is_error: Boolean(o.error), result: o.error || o.says || '' }),
  codex: (o) => (o.error ? { type: 'turn.failed', error: { message: o.error } } : { type: 'turn.completed' }),
  antigravity: (o) => ({ event: 'result', result: o.error ? { status: 'ERROR', error: o.error } : { status: 'SUCCESS', response: o.says || '' } }),
};
const piece = {
  claude: (text) => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } }),
  codex: (delta) => ({ type: 'item.delta', item_id: 'item_0', delta }),
  antigravity: (text_delta) => ({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta } }),
};

export async function run(id, args, home) {
  let o = {};
  try { o = JSON.parse(fs.readFileSync(path.join(home, `${id}.does.json`), 'utf8')); } catch {}
  if (args[0] === '--version') {
    await wait(o.version);
    if (o.broken) { process.stderr.write(`${o.broken}\n`); process.exitCode = 1; return; }
    process.stdout.write(`${o.calls || '9.9.9'} (stand-in)\n`);
    return;
  }
  if ((id === 'claude' && args[0] === 'auth' && args[1] === 'status') ||
      (id === 'codex' && args[0] === 'login' && args[1] === 'status') ||
      (id === 'antigravity' && args[0] === 'login' && args.includes('--status'))) {
    if (o.signedOut) {
      process.stdout.write(id === 'claude' ? '{"loggedIn":false}\n' : 'Not logged in\n');
      process.exitCode = 1;
      return;
    }
    process.stdout.write(id === 'claude' ? '{"loggedIn":true}\n' : 'Logged in\n');
    return;
  }
  if ((id === 'codex' && args[0] === 'exec' && args.includes('--help')) ||
      (id === 'antigravity' && (args[0] === 'models' || args[0] === '--help'))) {
    process.stdout.write('\n');
    return;
  }
  let asked = '';
  const inWords = id === 'antigravity' && !args.includes('--input-format');
  if (inWords) asked = args.at(-1); else { process.stdin.setEncoding('utf8'); for await (const chunk of process.stdin) asked += chunk; }
  if (id === 'antigravity' && !inWords) { const said = JSON.parse(asked); if (said.event !== 'user') throw new Error('stream input message is missing the "event" field'); asked = said.message.content; }
  fs.appendFileSync(path.join(home, `${id}.asked.jsonl`), `${JSON.stringify({ asked, pid: process.pid })}\n`);
  const out = (line) => new Promise((done) => process.stdout.write(`${line}\n`, done));
  await wait(o.before);
  if (o.stderr) process.stderr.write(`${o.stderr}\n`);
  if (o.garbage) { await out('\u001b[2J<<<>>> not json {{{'); await out('{"half":'); process.exitCode = o.code || 0; return; }
  const words = String(o.says || ''), half = Math.ceil(words.length / 2);
  if (words) await out(JSON.stringify(piece[id](words.slice(0, half))));
  await wait(o.between);
  if (o.dies) { process.kill(process.pid, 'SIGKILL'); await wait(10_000); }
  if (words) await out(JSON.stringify(piece[id](words.slice(half))));
  await wait(o.after);
  if (o.error || !o.silentEnd) await out(JSON.stringify(ended[id](o)));
  process.exitCode = o.code ?? (o.error ? 1 : 0);
}
