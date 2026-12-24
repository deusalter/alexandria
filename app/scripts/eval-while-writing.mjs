#!/usr/bin/env node
// How well does "While you write" find what bears on a paragraph, and how well does it keep quiet?
// Runs the real engine and the person's own agent CLI on a throwaway copy of an archive.
//
//   node scripts/eval-while-writing.mjs --set <file.json> [--notes <notes.json>] [--local] [--agent claude|antigravity] [--model <name>] [--at-once 6] [--out <file.json>]
//
// A set is { items: [{ id, expected: 'hit' | 'empty', paragraph, targetBlockId, targetWorkId }] }.
// --notes adds [{ ref, textId, text }] as linked notes; a target is then the note's ref.
// --local leaves the agent out and measures the free local check alone.
//
// The engine shows one passage or none, so for a paragraph that has something to find:
//   right passage   it is the very passage the set names
//   right book      it is from the same book or note (counts as found; includes the right passage)
//   wrong           it is from anywhere else
// For a paragraph with nothing to find, showing anything at all is a false alarm.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeArchiveIndex, ensureArchiveLayout, releaseArchiveIndex, retainArchiveIndex } from '../server/archive.mjs';
import { runIsolatedAgentPrompt } from '../server/connections/judge.mjs';
import { updateDiscoverySettings } from '../server/connections/store.mjs';
import { findWhileWriting } from '../server/connections/while-writing.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function evaluateWhileWriting({ setFile, notesFile = null, local = false, atOnce = 6, agent = 'claude', model = null, runner = null, archiveDir = path.join(APP, 'dev-archive') }) {
  const set = JSON.parse(await fs.readFile(setFile, 'utf8'));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ww-eval-'));
  try {
    await ensureArchiveLayout(tmp);
    await fs.cp(path.join(archiveDir, 'books'), path.join(tmp, 'books'), { recursive: true });
    if (notesFile) {
      await fs.mkdir(path.join(tmp, 'memory', 'notes'), { recursive: true });
      for (const n of JSON.parse(await fs.readFile(notesFile, 'utf8'))) {
        const title = String(n.textId || n.ref).replace(/"/g, "'");
        await fs.writeFile(path.join(tmp, 'memory', 'notes', `${n.ref}.md`), `---\ntitle: "${title}"\n---\n\n${n.text}\n`);
      }
    }
    await updateDiscoverySettings(tmp, { whileWriting: { allowed: !local, agent } });
    const idx = retainArchiveIndex(tmp, { watch: false });
    await idx.sync({ force: true });
    await idx.waitForColdIndex();

    const rows = new Array(set.items.length);
    const waiting = set.items.map((item, i) => ({ item, i }));
    await Promise.all(Array.from({ length: atOnce }, async (_, lane) => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { item, i } = next;
        const said = [];
        const res = await findWhileWriting(tmp, {
          paragraph: item.paragraph,
          manuscriptId: 'ms-measured',
          measuring: true,
          // The daily ceiling is the person's; here every paragraph is its own day.
          date: `2000-01-01#${lane}-${i}`,
          runner: async (call) => {
            const raw = runner ? await runner({ ...call, item }) : await runIsolatedAgentPrompt({ ...call, whileWriting: true, ...(model ? { model } : {}), archiveDir: tmp });
            said.push(raw);
            return raw;
          },
        }).catch((err) => ({ items: [], silent: true, error: err.message }));
        if (res.agentSkippedReason === 'off') delete res.agentSkippedReason;
        const top = res.items[0] || null;
        const target = notesFile ? `note:${item.targetBlockId}.md` : item.targetBlockId;
        const rightPassage = Boolean(top) && top.ref === target;
        const rightBook = rightPassage || (Boolean(top) && !notesFile && top.workId === item.targetWorkId);
        rows[i] = {
          id: item.id,
          expected: item.expected,
          category: item.category,
          result: item.expected === 'empty'
            ? (top ? 'false alarm' : 'quiet')
            : (rightPassage ? 'right passage' : rightBook ? 'right book' : top ? 'wrong' : 'missed'),
          ...(top ? { ref: top.ref, relation: top.relation, fit: top.fit, quote: top.quote } : {}),
          ...(item.targetBlockId ? { target: item.targetBlockId } : {}),
          ...(res.agentSkippedReason || res.error ? { trouble: res.agentSkippedReason || res.error } : {}),
          tookMs: res.tookMs,
          said,
        };
      }
    }));

    const count = (r) => rows.filter((x) => x.result === r).length;
    const took = rows.map((r) => r.tookMs || 0).sort((a, b) => a - b);
    return {
      summary: {
        hits: rows.filter((r) => r.expected === 'hit').length,
        found: count('right passage') + count('right book'),
        rightPassage: count('right passage'),
        wrong: count('wrong'),
        missed: count('missed'),
        empties: rows.filter((r) => r.expected === 'empty').length,
        falseAlarms: count('false alarm'),
        trouble: rows.filter((r) => r.trouble).length,
        medianMs: took[took.length >> 1],
        maxMs: took.at(-1),
      },
      rows,
    };
  } finally {
    releaseArchiveIndex(tmp);
    closeArchiveIndex(tmp);
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  if (!value('--set')) {
    console.error('Usage: node scripts/eval-while-writing.mjs --set <file.json> [--notes <notes.json>] [--local] [--agent claude|antigravity] [--model <name>] [--at-once 6] [--out <file.json>]');
    process.exit(2);
  }
  const report = await evaluateWhileWriting({
    setFile: value('--set'),
    notesFile: value('--notes'),
    local: args.includes('--local'),
    agent: value('--agent') || 'claude',
    model: value('--model'),
    atOnce: Number(value('--at-once') || 6),
  });
  if (value('--out')) await fs.writeFile(value('--out'), `${JSON.stringify(report, null, 2)}\n`);
  const s = report.summary;
  console.log(`Found ${s.found}/${s.hits} (the very passage: ${s.rightPassage}), wrong ${s.wrong}, missed ${s.missed}`);
  console.log(`False alarms ${s.falseAlarms}/${s.empties}`);
  console.log(`Median ${Math.round(s.medianMs)} ms, longest ${Math.round(s.maxMs)} ms, trouble with ${s.trouble}`);
  for (const r of report.rows) {
    if (r.result === 'quiet' && !r.trouble) continue;
    console.log(`  ${r.id} ${r.result}${r.trouble ? ` (${r.trouble})` : ''}${r.quote ? ` ${r.relation} ${r.fit ?? ''} [${r.ref}] "${r.quote.replace(/\s+/g, ' ').slice(0, 110)}"` : ''}`);
  }
  process.exit(0);
}
