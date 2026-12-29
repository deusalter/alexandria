#!/usr/bin/env node
// Runs some suites on a machine at GitHub instead of here, and says what came of it.
//   node scripts/on-github.mjs [--mac] ui-studio any-day     words from their names, as with tests/run.mjs
// It runs what is pushed, so push first; a draft may do this too. Usually two to five minutes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const raw = process.argv.slice(2);
const mac = raw.includes('--mac');
const names = raw.filter((a) => a !== '--mac');
if (!names.length || names.some((n) => !/^[a-z0-9][\w.-]*$/i.test(n))) {
  console.log('Which suites? node scripts/on-github.mjs [--mac] ui-studio any-day');
  process.exit(2);
}
const suites = fs.readdirSync(new URL('../tests/', import.meta.url)).filter((f) => f.endsWith('.mjs'));
const unknown = names.filter((n) => !suites.some((f) => f.includes(n)));
if (unknown.length) {
  console.log(`No suite has this in its name: ${unknown.join(', ')}`);
  process.exit(2);
}
const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 27 }).trim();
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
/** GitHub drops a connection now and then: a question is asked up to five times. */
async function ask(...args) {
  for (let i = 0; ; i++) {
    try { return out('gh', ...args); } catch (err) {
      if (i === 4) throw err;
      await wait(4);
    }
  }
}

// GitHub answers 5,000 questions an hour, for everybody here together. A question it can answer with "nothing new"
// is free, so a run is asked about by the mark (ETag) of the last answer.
let seen = { etag: '', body: null };
async function stateOf(id) {
  for (let i = 0; ; i++) {
    const args = ['api', '-i', `repos/{owner}/{repo}/actions/runs/${id}`, ...(seen.etag ? ['-H', `If-None-Match: ${seen.etag}`] : [])];
    let said;
    try { said = out('gh', ...args); } catch (err) {
      said = String(err.stdout || '');
      if (/^HTTP\/\S+ 304/.test(said)) return seen.body;
      if (i === 4) throw err;
      await wait(4);
      continue;
    }
    const [head, ...rest] = said.split(/\r?\n\r?\n/);
    seen = { etag: /^etag:\s*(.+?)\s*$/im.exec(head)?.[1] || '', body: JSON.parse(rest.join('\n\n')) };
    return seen.body;
  }
}

const branch = out('git', 'rev-parse', '--abbrev-ref', 'HEAD');
const here = out('git', 'rev-parse', 'HEAD');
const there = out('git', 'ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0];
if (branch === 'HEAD' || here !== there) {
  console.log(branch === 'HEAD' ? 'You are on no branch.' : `Push ${branch} first: GitHub ${there ? 'has an older commit' : 'does not have it'}.`);
  process.exit(2);
}

const open = out('git', 'status', '--porcelain', '--untracked-files=no');
if (open) console.log(`Not committed, so GitHub does not have it:\n${open}\n`);

const mark = `${Date.now().toString(36)}-${process.pid}`;
out('gh', 'workflow', 'run', 'suites.yml', '--ref', branch, '-f', `names=${names.join(' ')}`, '-f', `mark=${mark}`, ...(mac ? ['-f', 'machine=macos-latest'] : []));
let id;
for (let i = 0; !id && i < 30; i++) {
  await wait(3);
  const runs = JSON.parse(await ask('run', 'list', '--workflow', 'suites.yml', '--branch', branch, '--limit', '10', '--json', 'databaseId,displayTitle'));
  id = runs.find((r) => r.displayTitle.includes(mark))?.databaseId;
}
if (!id) { console.log('GitHub took the question but shows no run for it.'); process.exit(1); }
console.log(`running on GitHub: ${await ask('run', 'view', String(id), '--json', 'url', '--jq', '.url')}`);

let run;
const end = Date.now() + 40 * 60000;
do {
  await wait(10);
  run = await stateOf(id);
} while (run.status !== 'completed' && Date.now() < end);
if (run.status !== 'completed') { console.log('No answer after 40 minutes.'); process.exit(1); }

if (run.conclusion === 'cancelled') { console.log('cancelled: another run on this branch took its place, or somebody stopped it'); process.exit(1); }

const lines = (await ask('run', 'view', String(id), '--log')).split('\n').map((l) => l.split('\t'));
const said = lines.filter((l) => l[1] === 'Suites').map((l) => l.slice(2).join('\t').replace(/^\uFEFF?\S+Z /, ''));
const from = said.findIndex((l) => l.includes('##[endgroup]'));
console.log((said.length ? said.slice(from + 1) : lines.slice(-40).map((l) => l.at(-1))).join('\n').trim());
if (run.conclusion !== 'success') console.log(`\n${run.conclusion}`);
process.exit(run.conclusion === 'success' ? 0 : 1);
