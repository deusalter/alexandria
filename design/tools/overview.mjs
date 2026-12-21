#!/usr/bin/env node
// overview.mjs — quick eight-surface sheet of one or more directions for review: node design/tools/overview.mjs <out-dir> <id> [id…]
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const [out, ...ids] = process.argv.slice(2);
const S = ['library','reader','studio','summon','human-memory','agent-memory','discovery','graph'];
const REST = /transition|threshold|pulling-back|pulls-back|falls-into|arrives-on|to-node|-to-reader|-to-graph|resolving|falling|after-the-fall|entered-from|match-cut|night|hero|stream|asking|composing|selecting|developing|hover|ambient/i;
fs.mkdirSync(out, { recursive: true });
for (const id of ids) {
  const m = JSON.parse(fs.readFileSync(`design/directions/${id}/meta.json`, 'utf8'));
  const items = S.map(s => { const c = m.shots.filter(x => x.surface === s); const f = c.find(x => !REST.test(x.file)) || c[0]; return f && { src: `design/directions/${id}/${f.file.replace(/^\.?\//,'')}`, label: s, tag: id }; }).filter(Boolean);
  fs.writeFileSync(`${out}/${id}.json`, JSON.stringify({ kicker: id, title: m.name, subtitle: m.tagline, width: 3200, columns: 4, sections: [{ items }] }));
  execFileSync('node', ['design/tools/sheet.mjs', `${out}/${id}.json`, `${out}/${id}.png`], { stdio: 'inherit' });
  fs.rmSync(`${out}/${id}.json`); fs.rmSync(`${out}/${id}.html`);
}
