// Merges one approved pull request, one at a time across all worktrees on this computer.
//   node scripts/land.mjs <number>
// It brings the branch up to date with master, waits for the checks on that exact commit, and merges only if
// master has not moved since. Two requests that pass alone can still break master together; this stops that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const number = Number(process.argv[2]);
if (!Number.isInteger(number) || number < 1) { console.log('Which pull request? node scripts/land.mjs <number>'); process.exit(2); }

const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
const stop = (why) => { console.log(`#${number} not merged: ${why}`); process.exit(1); };
function api(route, ...args) {
  const out = execFileSync('gh', ['api', `repos/{owner}/{repo}/${route}`, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
  return out.trim() ? JSON.parse(out) : null;
}
// GitHub drops a request now and then; asking again is safe for everything that only reads.
async function read(route) {
  for (let i = 0; ; i++) try { return api(route); } catch (e) { if (i === 4) throw e; await wait(3); }
}

// One landing at a time. The lock names the process holding it, and is free once that process has gone.
const lock = path.join(os.tmpdir(), 'alexandria-landing');
async function takeLock() {
  for (let told = false; ; await wait(2)) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch { /* held */ }
    try { process.kill(Number(fs.readFileSync(lock, 'utf8')) || process.pid, 0); }
    catch (e) { if (e.code === 'ESRCH') { try { fs.rmSync(lock, { force: true }); } catch { /* taken again */ } } }
    if (!told) { told = true; console.log('waiting: another pull request is being merged'); }
  }
  process.on('exit', () => { try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.rmSync(lock); } catch { /* already gone */ } });
}

const masterNow = async () => (await read('git/ref/heads/master')).object.sha;

async function checksOf(sha) {
  for (let i = 0; i < 120; i++, await wait(5)) {
    const runs = (await read(`commits/${sha}/check-runs?per_page=100`)).check_runs;
    if (!runs.length || runs.some((r) => r.status !== 'completed')) continue;
    return runs.filter((r) => !['success', 'neutral', 'skipped'].includes(r.conclusion)).map((r) => `${r.name} ${r.html_url}`);
  }
  return ['no result after ten minutes'];
}

async function approve(pr) {
  if (pr.state !== 'open') stop(pr.merged ? 'it is merged already' : 'it is closed');
  if (pr.draft) stop('it is a draft');
  if (/co-authored-by:|generated with/i.test(pr.body || '')) stop('its description names an AI as author');
  const files = await read(`pulls/${number}/files?per_page=100`);
  if (files.every((f) => f.filename.endsWith('.md'))) return;
  const comments = [];
  for (let page = 1, got; !got || got.length === 100; page++) comments.push(...(got = await read(`issues/${number}/comments?per_page=100&page=${page}`)));
  const verdicts = comments.flatMap((c) => [...c.body.matchAll(/VERDICT:\W*(merge|changes)/gi)].slice(-1).map((m) => m[1].toLowerCase()));
  if (verdicts.at(-1) !== 'merge') stop(verdicts.length ? 'the last review asks for changes' : 'nobody has reviewed it');
}

await takeLock();
for (let round = 0; round < 4; round++) {
  let pr = await read(`pulls/${number}`);
  await approve(pr);
  const master = await masterNow();
  const { behind_by: behind } = await read(`compare/${master}...${pr.head.sha}`);
  if (behind) {
    const old = pr.head.sha;
    console.log(`bringing it up to date (${behind} behind)`);
    try { api(`pulls/${number}/update-branch`, '-X', 'PUT', '-f', `expected_head_sha=${old}`); }
    catch (e) { stop(/conflict/i.test(`${e.stdout}${e.stderr}`) ? 'it conflicts with master. Merge origin/master by hand, push, and run this again' : `GitHub refused to update it: ${`${e.stderr}`.trim()}`); }
    for (let i = 0; i < 30 && pr.head.sha === old; i++) { await wait(2); pr = await read(`pulls/${number}`); }
    if (pr.head.sha === old) stop('the updated branch did not appear');
  }
  console.log(`waiting for the checks on ${pr.head.sha.slice(0, 7)}`);
  const failed = await checksOf(pr.head.sha);
  if (failed.length) stop(`checks failed\n${failed.join('\n')}`);
  if (await masterNow() !== master) { console.log('master moved, going round again'); continue; }
  await approve(await read(`pulls/${number}`));
  try { const done = api(`pulls/${number}/merge`, '-X', 'PUT', '-f', 'merge_method=squash', '-f', `sha=${pr.head.sha}`); console.log(`#${number} merged as ${done.sha.slice(0, 7)}`); process.exit(0); }
  catch (e) { console.log(`GitHub refused the merge: ${`${e.stderr}`.trim()}`); await wait(5); }
}
stop('master kept moving');
