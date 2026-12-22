// Merges one approved pull request, one at a time across all worktrees on this computer.
//   node scripts/land.mjs <number>
// It brings the branch up to date with master, waits for the checks on that exact commit, and merges only if
// master has not moved since. Two requests that pass alone can still break master together; this stops that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const number = Number(process.argv[2]);
if (!Number.isInteger(number) || number < 1) { console.log('Which pull request? node scripts/land.mjs <number>'); process.exit(2); }

// The tests use a stand-in for gh and shorter waits.
const GH = process.env.ALEX_GH ? [process.execPath, process.env.ALEX_GH] : ['gh'];
let fakeApi = null;
if (process.env.ALEX_GH && process.env.ALEX_GH_INPROC === '1') {
  const mod = await import(pathToFileURL(path.resolve(process.env.ALEX_GH)).href);
  if (typeof mod.api === 'function') fakeApi = mod.api;
}
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000 * (Number(process.env.ALEX_LAND_PACE) || 1)));
const stop = (why) => { console.log(`#${number} not merged: ${why}`); process.exit(1); };
function api(route, ...args) {
  if (fakeApi) return fakeApi(route, ...args);
  const out = execFileSync(GH[0], [...GH.slice(1), 'api', `repos/{owner}/{repo}/${route}`, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
  return out.trim() ? JSON.parse(out) : null;
}
// GitHub drops a request now and then; asking again is safe for everything that only reads.
async function read(route) {
  for (let i = 0; ; i++) try { return api(route); } catch (e) { if (i === 4) throw e; await wait(3); }
}

// First come, first served. Each landing leaves a ticket named by its time and process, and it is a landing's turn
// when no earlier ticket belongs to a process that is still running. Nobody removes a ticket someone else may hold.
const queue = path.join(os.tmpdir(), 'alexandria-landing-queue');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
async function takeTurn() {
  fs.mkdirSync(queue, { recursive: true });
  const mine = `${Date.now()}-${process.pid}`; const file = path.join(queue, mine);
  fs.writeFileSync(file, `#${number}\n`);
  process.on('exit', () => { try { fs.rmSync(file, { force: true }); } catch { /* the next one sees that this process has gone */ } });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));
  for (let told = 0; ;) {
    await wait(1); // also lets a ticket with an earlier time finish being written
    const ahead = fs.readdirSync(queue).map((name) => name.split('-').map(Number)).filter(([at, pid]) => at && pid
      && (at < Number(mine.split('-')[0]) || (at === Number(mine.split('-')[0]) && pid < process.pid))
      && Date.now() - at < 3 * 3600000 && alive(pid)).length;
    if (!ahead) return;
    if (ahead !== told) { told = ahead; console.log(`waiting: ${ahead} ahead`); }
  }
}

async function readAll(route) {
  const all = [];
  for (let page = 1, got; !got || got.length === 100; page++) all.push(...(got = await read(`${route}?per_page=100&page=${page}`)));
  return all;
}
const masterNow = async () => (await read('git/ref/heads/master')).object.sha;

// GitHub checks a request by itself only when it is opened or marked ready, so for a later commit they are asked for here, once.
async function checksOf({ sha, ref }) {
  for (let i = 0, asked = false; i < 120; i++, await wait(5)) {
    const latest = new Map();
    for (const r of (await read(`commits/${sha}/check-runs?per_page=100`)).check_runs) if (!(latest.get(r.name)?.id > r.id)) latest.set(r.name, r);
    const runs = [...latest.values()];
    if (!runs.length && !asked && i >= 2) {
      asked = true;
      try { api('actions/workflows/ci.yml/dispatches', '-X', 'POST', '-f', `ref=${ref}`); } catch (e) { return [`GitHub would not start the checks: ${`${e.stderr || e.message}`.trim()}`]; }
    }
    if (!runs.length || runs.some((r) => r.status !== 'completed')) continue;
    return runs.filter((r) => !['success', 'neutral', 'skipped'].includes(r.conclusion)).map((r) => `${r.name} ${r.html_url}`);
  }
  return ['no result after ten minutes'];
}

async function approve(pr) {
  if (pr.state !== 'open') stop(pr.merged ? 'it is merged already' : 'it is closed');
  if (pr.draft) stop('it is a draft');
  if (pr.base.ref !== 'master') stop(`it goes into ${pr.base.ref}, not master`);
  if (/^\W*(co-authored-by|generated-by|assisted-by):|generated with \W*(claude|gemini|codex|chatgpt|copilot)|noreply@anthropic/im.test(pr.body || '')) stop('its description names an AI as author');
  const files = await readAll(`pulls/${number}/files`);
  if (files.length && files.every((f) => f.filename.endsWith('.md'))) return;
  // A verdict is a line of its own, so quoting one in an answer does not count.
  const said = [...await readAll(`issues/${number}/comments`), ...await readAll(`pulls/${number}/reviews`)]
    .filter((c) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)) // anyone can comment on a public project
    .map((c) => ({ at: c.submitted_at || c.created_at || '', verdict: [...(c.body || '').matchAll(/^[*_`#\s]*VERDICT:[*_`\s]*(merge|changes)[*_`.\s]*$/gim)].at(-1)?.[1].toLowerCase() }))
    .filter((c) => c.verdict).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  if (said.at(-1)?.verdict !== 'merge') stop(said.length ? 'the last review asks for changes' : 'nobody has reviewed it');
}

await approve(await read(`pulls/${number}`)); // no need to queue for a refusal
await takeTurn();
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
  const failed = await checksOf(pr.head);
  if (failed.length) stop(`checks failed\n${failed.join('\n')}`);
  if (await masterNow() !== master) { console.log('master moved, going round again'); continue; }
  await approve(await read(`pulls/${number}`));
  try { const done = api(`pulls/${number}/merge`, '-X', 'PUT', '-f', 'merge_method=squash', '-f', `sha=${pr.head.sha}`); console.log(`#${number} merged as ${done.sha.slice(0, 7)}`); process.exit(0); }
  catch (e) { console.log(`GitHub refused the merge: ${`${e.stderr}`.trim()}`); await wait(5); }
}
stop('master kept moving');
