#!/usr/bin/env node
// Does it help? The made-up novel of tests/fixtures/salt-assize has twelve faults planted in it and seven places that only look
// like faults. This has agents read it, and counts which of the twelve were found, which of the seven were called faults, and
// lists whatever else was claimed, for a person to judge. The novel lies in a temporary archive that goes when it is done.
//   node scripts/team-trial.mjs claude+codex+antigravity claude codex            says how many calls each run may make, and stops
//   node scripts/team-trial.mjs claude+codex claude=<model> codex=<model> --call-the-real-programs out=DIR    makes them; writes what came back to DIR
// Agents joined with + read together; each word is a run of its own, one after the other. A real call is made only with a model you name.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';

const AT = new URL('../tests/fixtures/salt-assize/', import.meta.url), MS = 'ms-the-salt-assize', NEAR = 260, texts = () => fs.readdirSync(new URL('draft/', AT)).sort().map((f) => fs.readFileSync(new URL('draft/' + f, AT), 'utf8').replace(/\r\n?/g, '\n'));

/** How far a finding's words are from a place: nothing when they overlap, and no place at all in another chapter or further off than a paragraph. */
const off = (side, [n, words], all) => { if (!side || side.n !== n) return Infinity; const i = all[n - 1].indexOf(words), j = side.at ?? all[n - 1].indexOf(side.words), gap = i < 0 || j < 0 ? Infinity : Math.max(0, i - (j + side.words.length), j - (i + words.length)); return gap > NEAR ? Infinity : gap; };
const far = (f, x, all) => { const [a, b] = x.at; if (x.kind === 'thread') return f.second ? Infinity : Math.min(...x.at.map((p) => off(f.first, p, all))); return Math.min(off(f.first, a, all) + off(f.second, b, all), off(f.first, b, all) + off(f.second, a, all)); };
/** found: what a reading brought. Two places may stand in one paragraph, so a finding belongs to the nearest.
 *  -> { hit: { id: finding }, false: [{ id, finding }], other: [finding] } */
export function judged(found, { faults, sound }, all = texts()) {
  const hit = {}, wrong = [], other = []; for (const f of found) {
    const [near] = [...faults, ...sound].map((x) => ({ x, d: far(f, x, all) })).sort((a, b) => a.d - b.d); if (near.d === Infinity) other.push(f); else if (faults.includes(near.x)) hit[near.x.id] ||= f; else wrong.push({ id: near.x.id, finding: f });
  } return { hit, false: wrong, other };
}
export async function novel(dir) {
  await ensureArchiveLayout(dir); const ms = path.join(dir, 'manuscripts', MS), files = fs.readdirSync(new URL('draft/', AT)).sort(); fs.mkdirSync(ms, { recursive: true }); fs.cpSync(new URL('draft/', AT), ms, { recursive: true }); fs.cpSync(new URL('notes/', AT), path.join(dir, 'memory', 'notes', 'The Salt Assize'), { recursive: true });
  fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Assize', kind: 'novel', chapters: files.map((file, i) => ({ id: `${MS}/${file.slice(0, 2)}`, n: i + 1, title: file.slice(3, -3).replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase()), file })) }));
}
/** One reading in an archive of its own. real: false only counts the calls. */
export async function trial(agents, { real = false, models = {}, patience = 40 * 60_000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-trial-')); await novel(dir); const srv = await startServer({ archiveDir: dir, port: 0 }), t0 = Date.now();
  const call = async (method, url, body) => { const r = await fetch(`http://${srv.host}:${srv.port}/api/manuscripts/${MS}${url}`, { method, headers: { 'content-type': 'application/json', 'X-Alexandria-Token': srv.token }, ...(body && { body: JSON.stringify(body) }) }), got = await r.json(); if (!r.ok) throw new Error(got.error || r.status); return got; };
  try {
    const plan = await call('POST', '/asked/plan', { agents, against: true, about: {} }); if (!real) return { agents, most: plan.calls };
    let { asked } = await call('POST', '/asked', { agents, models, against: true, ask: 'What does not hold together?', about: {} }); while (asked.state === 'running') { if (Date.now() - t0 > patience) { await call('POST', `/asked/${asked.id}/stop`); throw new Error('It took too long.'); } await new Promise((r) => setTimeout(r, 1000)); ({ asked } = await call('GET', '/asked/' + asked.id)); }
    const index = await call('GET', '/index'); return { agents, most: plan.calls, calls: asked.calls, seconds: Math.round((Date.now() - t0) / 1000), state: asked.state, problem: asked.problem, found: asked.found || [], dropped: asked.dropped || [], noted: index.entries.reduce((n, e) => n + e.said.length, 0) };
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const words = process.argv.slice(2), real = words.includes('--call-the-real-programs'), out = words.find((w) => w.startsWith('out='))?.slice(4), runs = words.filter((w) => /^(?:claude|codex|antigravity)(?:\+(?:claude|codex|antigravity))*$/.test(w)).map((w) => w.split('+')); if (!runs.length) { console.log('Which agents? node scripts/team-trial.mjs claude+codex'); process.exit(2); }
  const models = Object.fromEntries(words.map((w) => /^(claude|codex|antigravity)=(.+)$/.exec(w)?.slice(1)).filter(Boolean)), nameless = [...new Set(runs.flat())].filter((a) => !models[a]); if (real && nameless.length) { console.log('With which model? ' + nameless.map((a) => a + '=…').join(' ')); process.exit(2); }
  const list = JSON.parse(fs.readFileSync(new URL('faults.json', AT), 'utf8')); let most = 0; for (const agents of runs) {
    const r = await trial(agents, { real, models }); most += r.most; if (!real) { console.log(`${agents.join(' and ')}: at most ${r.most} calls`); continue; }
    const j = judged(r.found, list), let_go = judged(r.dropped, list); console.log(`\n${agents.join(' and ')}: ${r.calls} calls, ${r.seconds} s${r.problem ? ', ' + r.problem : ''}\n  found ${Object.keys(j.hit).length} of ${list.faults.length}:${Object.entries(j.hit).map(([id, f]) => `\n    ${id}, ${f.who}: ${f.why}`).join('')}\n  not found: ${list.faults.filter((f) => !j.hit[f.id]).map((f) => f.id + (let_go.hit[f.id] ? ' (let go)' : '')).join(', ') || 'none'}\n  called faults and are none: ${j.false.map((x) => `\n    ${x.id}: ${x.finding.why}`).join('') || 'none'}\n  for a person to judge: ${j.other.length}`);
    for (const f of j.other) console.log(`    ${f.kind}, ${f.who}: ${f.why}\n      ${f.first.n ?? f.first.path} “${f.first.words}”${f.second ? `\n      ${f.second.n ?? f.second.path} “${f.second.words}”` : ''}`); if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, agents.join('+') + '.json'), JSON.stringify({ ...r, judged: j }, null, 2)); }
  }
  if (!real) console.log(`At most ${most} in all. Nobody was called.`); process.exit(0);
}
