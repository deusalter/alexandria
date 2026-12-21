#!/usr/bin/env node
// handoff.mjs — build a factual progress record for a stopped subagent from its session log.
// It lists ONLY observable work: files written/edited (in order), commands run with trimmed
// output, screenshots produced/inspected, and the last actions before the stop.
// It deliberately contains no model reasoning and no assistant prose: design intent is carried
// by the predecessor's own written documents (DESIGN.md / NOTES / README) and code on disk.
//
//   node design/tools/handoff.mjs <transcript.jsonl> <out.md> "<title>"
import fs from 'node:fs';
import path from 'node:path';

const [src, out, title = 'Handoff'] = process.argv.slice(2);
if (!src || !out) { console.error('usage: handoff.mjs <transcript.jsonl> <out.md> "<title>"'); process.exit(2); }

const rows = fs.readFileSync(src, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const rel = (p) => String(p || '').replace(/\\/g, '/').replace(/^.*?\/alexandria\//, '');
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + ` … [+${s.length - n} chars]` : s; };
const t = (ts) => (ts ? new Date(ts).toISOString().slice(11, 19) : '');

const results = new Map();
for (const r of rows) {
  if (r.type === 'user' && Array.isArray(r.message?.content)) {
    for (const c of r.message.content) {
      if (c.type !== 'tool_result') continue;
      let txt = '';
      if (typeof c.content === 'string') txt = c.content;
      else if (Array.isArray(c.content)) txt = c.content.map((x) => (x.type === 'text' ? x.text : `[${x.type}]`)).join('\n');
      results.set(c.tool_use_id, { txt, isError: !!c.is_error });
    }
  }
}

const first = rows.find((r) => r.timestamp)?.timestamp;
const last = [...rows].reverse().find((r) => r.timestamp)?.timestamp;
const model = rows.find((r) => r.type === 'assistant')?.message?.model;
const prompt = rows.find((r) => r.type === 'user' && typeof r.message?.content === 'string')?.message?.content;

const files = new Map(); // path -> {writes, edits, lastTs}
const shotsViewed = [];
const log = [];
let nThink = 0, nTools = 0;

for (const r of rows) {
  if (r.type !== 'assistant' || !Array.isArray(r.message?.content)) continue;
  for (const c of r.message.content) {
    if (c.type === 'tool_use') {
      nTools++;
      const i = c.input || {}; const res = results.get(c.id);
      const err = res?.isError ? ' ⚠ ERROR' : '';
      if (c.name === 'Write') {
        const p = rel(i.file_path); const f = files.get(p) || { writes: 0, edits: 0 }; f.writes++; f.lastTs = r.timestamp; f.bytes = (i.content || '').length; files.set(p, f);
        log.push(`- [${t(r.timestamp)}] WRITE \`${p}\` (${(i.content || '').length} chars)${err}`);
      } else if (c.name === 'Edit') {
        const p = rel(i.file_path); const f = files.get(p) || { writes: 0, edits: 0 }; f.edits++; f.lastTs = r.timestamp; files.set(p, f);
        log.push(`- [${t(r.timestamp)}] EDIT \`${p}\`: \`${clip(i.old_string, 90).replace(/\s+/g, ' ')}\` → \`${clip(i.new_string, 140).replace(/\s+/g, ' ')}\`${err}`);
      } else if (c.name === 'Read') {
        const p = rel(i.file_path);
        if (/\.(png|jpg|jpeg|webp)$/i.test(p)) { shotsViewed.push(p); log.push(`- [${t(r.timestamp)}] LOOKED AT \`${p}\``); }
        else log.push(`- [${t(r.timestamp)}] read \`${p}\``);
      } else if (c.name === 'Bash' || c.name === 'PowerShell') {
        log.push(`- [${t(r.timestamp)}] RUN \`${clip(String(i.command || '').replace(/\s+/g, ' '), 420)}\`${err}`);
        if (res?.txt?.trim()) log.push('  ```\n  ' + clip(res.txt.trim(), 900).replace(/\n/g, '\n  ') + '\n  ```');
      } else if (c.name === 'Grep' || c.name === 'Glob') {
        log.push(`- [${t(r.timestamp)}] ${c.name.toLowerCase()} \`${clip(i.pattern, 80)}\` in \`${rel(i.path || '')}\``);
      } else {
        log.push(`- [${t(r.timestamp)}] ${c.name} ${clip(JSON.stringify(i), 240)}${err}`);
      }
    }
  }
}

const lines = [];
lines.push(`# Progress record — ${title}`, '');
lines.push('A factual record of the work a previous designer completed on this assignment before a staffing change. It lists files, commands and screenshots only. Their design intent is written down in their own documents in the assignment folder (DESIGN.md / NOTES.md / README.md) and in the code itself — read those for the *why*; use this record for the *what* and the *where they stopped*.', '');
lines.push(`- **Worked:** about ${first && last ? Math.round((new Date(last) - new Date(first)) / 60000) : '?'} minutes; ${nTools} actions; ${files.size} files written or edited; ${shotsViewed.length} screenshots inspected.`, '');
lines.push('## Files written or edited, in order (final versions are on disk)', '');
lines.push('| File | Writes | Edits | Last touched |', '|---|---:|---:|---|');
for (const [p, f] of [...files.entries()].sort((a, b) => String(a[1].lastTs).localeCompare(String(b[1].lastTs)))) lines.push(`| \`${p}\` | ${f.writes} | ${f.edits} | ${t(f.lastTs)} |`);
lines.push('', '## Where the work stopped — last 14 actions', '');
lines.push(...log.slice(-14));
lines.push('', '## Chronological action log', '');
lines.push(...log);

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, lines.join('\n'));
console.log(`${path.basename(out)}: ${(fs.statSync(out).size / 1024).toFixed(0)} KB · ${nTools} actions · ${files.size} files · ${shotsViewed.length} shots viewed`);
