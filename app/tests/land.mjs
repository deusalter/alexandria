#!/usr/bin/env node
// scripts/land.mjs against a stand-in for GitHub: who may land, in what order, and what happens when master moves.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LAND = fileURLToPath(new URL('../scripts/land.mjs', import.meta.url));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-land-')));
// The stand-in keeps its GitHub in a file and does what `gh api` would do to it.
// It works both as a real CLI subprocess (testing execFileSync + flags + JSON/stderr parsing)
// and as an in-process module (ALEX_GH_INPROC=1) to avoid spawning hundreds of Node processes on Windows.
const GH = path.join(root, 'gh.mjs');
fs.writeFileSync(GH, `import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
export function api(route, ...args) {
  const method = args[0] === '-X' ? args[1] : undefined;
  const file = process.env.FAKE_HUB;
  let hub;
  for (let i = 0; ; i++) {
    try { hub = JSON.parse(fs.readFileSync(file, 'utf8')); break; }
    catch (e) { if (i >= 10) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); }
  }
  const save = () => {
    const tmp = file + '.' + process.pid + '.' + Math.random().toString(36).slice(2);
    fs.writeFileSync(tmp, JSON.stringify(hub));
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); return; }
      catch (e) { if (i >= 10) { try { fs.rmSync(tmp, { force: true }); } catch {} throw e; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); }
    }
  };
  const [where, query = ''] = route.replace('repos/{owner}/{repo}/', '').split('?');
  const page = Number(new URLSearchParams(query).get('page')) || 1;
  const parts = where.split('/');
  const say = (x, dirty = false) => { if (dirty) save(); return x; };
  const refuse = (why) => { const err = new Error(why); err.stdout = ''; err.stderr = why; throw err; };
  const part = (list) => say((list || []).map((c) => ({ author_association: 'OWNER', ...c })).slice((page - 1) * 100, page * 100));
  const pr = hub.prs[parts[1]];
  if (method === 'PUT' && parts[2] === 'update-branch') { if (pr.conflict) refuse('HTTP 422: merge conflict'); pr.head = pr.head + '+' + hub.master; pr.on = hub.master; return say({}, true); }
  if (method === 'PUT' && parts[2] === 'merge') { if (pr.on !== hub.master) refuse('merged untested'); pr.state = 'closed'; pr.merged = true; hub.master = 'm' + parts[1]; hub.log.push(parts[1]); return say({ sha: 'm' + parts[1] + '000000' }, true); }
  if (where === 'git/ref/heads/master') return say({ object: { sha: hub.master } });
  if (parts[0] === 'compare') { const p = Object.values(hub.prs).find((x) => x.head === where.split('...')[1]); return say({ behind_by: p.on === hub.master ? 0 : 1 }); }
  if (parts[0] === 'actions' && parts[3] === 'runs') { let dirty = false; if (hub.moves) { hub.moves--; hub.master += "'"; dirty = true; } const sha = new URLSearchParams(query).get('head_sha'), w = parts[2], p = Object.values(hub.prs).find((x) => x.head === sha), done = { id: 2, name: w, html_url: 'u', status: 'completed', conclusion: (p.failsOn || (p.fails && 'ci.yml')) === w ? 'failure' : 'success' }; return say({ workflow_runs: p.quiet && !(p.asked || []).includes(w) ? (p.quiet === 'skipped' ? [{ ...done, id: 1, conclusion: 'skipped' }] : []) : [done] }, dirty); }
  if (parts[0] === 'actions' && parts[3] === 'dispatches') { const p = hub.prs[args.join(' ').match(/ref=branch-([0-9]+)/)[1]]; (p.asked ||= []).push(parts[2]); return say(null, true); }
  if (parts[0] === 'issues') return part(pr.comments);
  if (parts[2] === 'files') return part(pr.files);
  if (parts[2] === 'reviews') return part(pr.reviews);
  if (parts[0] === 'pulls') return say({ state: pr.state || 'open', merged: !!pr.merged, draft: !!pr.draft, body: pr.body || '', head: { sha: pr.head, ref: 'branch-' + parts[1] }, base: { ref: pr.base || 'master' } });
  refuse('unknown ' + route);
}
if (process.argv[1]) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const self = real(fileURLToPath(import.meta.url));
  const entry = real(process.argv[1]);
  const isMain = process.platform === 'win32' ? self.toLowerCase() === entry.toLowerCase() : self === entry;
  if (isMain) {
    const [, , cmd, route, ...rest] = process.argv;
    if (cmd !== 'api' || !route || !route.startsWith('repos/{owner}/{repo}/')) {
      console.error('unexpected gh args: ' + process.argv.slice(2).join(' '));
      process.exit(1);
    }
    try {
      console.log(JSON.stringify(api(route, ...rest)));
      process.exit(0);
    } catch (e) {
      console.error(e.stderr || e.message);
      process.exit(1);
    }
  }
}
`);

const yes = [{ body: 'Fine.\n\nVERDICT: merge', created_at: '2026-01-01T10:00:00Z' }];
const code = [{ filename: 'app/a.mjs' }];
let count = 0;
function hub(prs, more = {}, { subprocess = false } = {}) {
  const dir = path.join(root, String(++count)); fs.mkdirSync(dir);
  for (const [n, pr] of Object.entries(prs)) prs[n] = { head: `h${n}`, on: 'm0', files: code, comments: yes, ...pr };
  const file = path.join(dir, 'hub.json'); fs.writeFileSync(file, JSON.stringify({ master: 'm0', log: [], prs, ...more }));
  return { dir, now: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    land: (n) => new Promise((done) => { let out = ''; const env = { ...process.env, ALEX_GH: GH, FAKE_HUB: file, ALEX_LAND_PACE: '0.1', TEMP: dir, TMP: dir, TMPDIR: dir };
      if (!subprocess) env.ALEX_GH_INPROC = '1'; else delete env.ALEX_GH_INPROC;
      const p = spawn(process.execPath, [LAND, String(n)], { env });
      p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', (status) => done({ status, out })); }) };
}
const refused = async (pr, why, opts) => { const h = hub({ 1: pr }, {}, opts); const r = await h.land(1); assert.equal(r.status, 1, r.out); assert.match(r.out, why); assert.deepEqual(h.now().log, []); };
const landed = async (pr, more, opts) => { const h = hub({ 1: pr }, more, opts); const r = await h.land(1); assert.equal(r.status, 0, r.out); assert.deepEqual(h.now().log, ['1']); return r; };
const c = (body, at) => ({ body, created_at: `2026-01-01T${at}:00Z` });

const checks = {
  // Exercise the real execFileSync gh path on a landing, a behind-branch update, and a conflict refusal.
  'an approved request lands': () => landed({}, {}, { subprocess: true }),
  'one that is behind is brought up to date first': async () => assert.match((await landed({ on: 'old' }, {}, { subprocess: true })).out, /up to date/),
  'when master moves during the checks it goes round again': async () => assert.match((await landed({}, { moves: 1 })).out, /going round again/),
  'checks that did not start by themselves, or were skipped, are asked for, once': async () => { for (const quiet of [true, 'skipped']) { const h = hub({ 1: { quiet } }); const r = await h.land(1); assert.equal(r.status, 0, r.out); assert.deepEqual(h.now().prs[1].asked, ['ci.yml']); } },
  'a change to the server or the desktop needs the check on Windows too': async () => { const files = [{ filename: 'app/server/a.mjs' }]; const h = hub({ 1: { quiet: true, files } }); const r = await h.land(1); assert.equal(r.status, 0, r.out); assert.deepEqual(h.now().prs[1].asked.sort(), ['ci.yml', 'windows-desktop.yml']); await refused({ files, failsOn: 'windows-desktop.yml' }, /checks failed/); await landed({ failsOn: 'windows-desktop.yml' }); },
  'documents need no review': () => landed({ files: [{ filename: 'AGENTS.md' }], comments: [] }),
  'one file of code among a hundred documents needs one': () => refused({ files: [...Array.from({ length: 100 }, (_, i) => ({ filename: `${i}.md` })), ...code], comments: [] }, /nobody has reviewed/),
  'nobody has reviewed it': () => refused({ comments: [] }, /nobody has reviewed/),
  'the last review asks for changes': () => refused({ comments: [...yes, c('VERDICT: changes', '11:00')] }, /asks for changes/),
  'a stranger cannot approve, or hold up, a request': async () => { await refused({ comments: [{ ...yes[0], author_association: 'NONE' }] }, /nobody has reviewed/); await refused({ comments: [], reviews: [{ body: 'VERDICT: merge', submitted_at: '2026-01-01T11:00:00Z', author_association: 'CONTRIBUTOR' }] }, /nobody has reviewed/); await landed({ comments: [...yes, { ...c('VERDICT: changes', '11:00'), author_association: 'NONE' }] }); },
  'quoting a verdict is not giving one': () => refused({ comments: [c('**VERDICT: changes**', '09:00'), c('Fixed, ready for `VERDICT: merge`.', '11:00')] }, /asks for changes/),
  'a verdict given as a GitHub review counts, in order of time': async () => { await landed({ comments: [c('VERDICT: changes', '09:00')], reviews: [{ body: 'VERDICT: merge', submitted_at: '2026-01-01T11:00:00Z' }] }); await refused({ reviews: [{ body: 'VERDICT: changes', submitted_at: '2026-01-01T11:00:00Z' }] }, /asks for changes/); },
  'a conflict, failed checks, a draft and another base are refused': () => Promise.all([refused({ on: 'old', conflict: true }, /conflicts with master/, { subprocess: true }), refused({ fails: true }, /checks failed/), refused({ draft: true }, /draft/), refused({ base: 'other' }, /goes into other/)]),
  'an AI named as author is refused, the words "generated with" are not': async () => { await refused({ body: 'x\n\nGenerated with [Claude Code](u)' }, /names an AI/); await refused({ body: 'x\n\nCo-Authored-By: A <a@b>' }, /names an AI/); await landed({ body: 'A vault generated with seed 42.' }); },
  'four at once land one after another, each tested on the one before': async () => { const h = hub({ 1: {}, 2: {}, 3: { fails: true }, 4: {} }); const r = await Promise.all([1, 2, 3, 4].map(h.land)); assert.deepEqual(r.map((x) => x.status), [0, 0, 1, 0], JSON.stringify(r)); assert.equal(h.now().log.length, 3); assert.deepEqual(fs.readdirSync(path.join(h.dir, 'alexandria-landing-queue')), []); },
  'tickets left by processes that have gone, and strange files, block nobody': async () => { const h = hub({ 1: {} }); const q = path.join(h.dir, 'alexandria-landing-queue'); fs.mkdirSync(q); for (const n of ['1-999999', 'x', `1-${process.pid}`]) fs.writeFileSync(path.join(q, n), ''); const r = await h.land(1); assert.equal(r.status, 0, r.out); },
};
let failed = 0;
const entries = Object.entries(checks);
const worker = async () => {
  while (entries.length) {
    const [name, run] = entries.shift();
    try { await run(); console.log(`PASS ${name}`); }
    catch (e) { failed++; console.log(`FAIL ${name} — ${e.message}`); }
  }
};
await Promise.all(Array.from({ length: 4 }, worker));
fs.rmSync(root, { recursive: true, force: true });
console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
