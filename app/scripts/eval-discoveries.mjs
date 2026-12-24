#!/usr/bin/env node
// Two ways of looking for a discovery, from the same starting passages, with the person's own agent CLI,
// on a throwaway copy of an archive: `pairs` (how it is done now) and `bears` (server/connections/look.mjs).
//
//   node scripts/eval-discoveries.mjs --set <file.json> --way pairs|bears [--notes <notes.json>] [--together 8] [--agent claude] [--at-once 6] [--out <file.json>]
//
// A set is { items: [{ id, start: '<ref of a block>' or '<ref of a note>' }] }. Each start may spend two calls.
// The finds are rated blind afterwards, mixed together, without the way that found them.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeArchiveIndex, ensureArchiveLayout, loadArchive, releaseArchiveIndex, retainArchiveIndex } from '../server/archive.mjs';
import { lookForDiscovery } from '../server/connections/index.mjs';
import { runIsolatedAgentPrompt } from '../server/connections/judge.mjs';
import { CALLS_PER_LOOK, findStart, lookFromStart, readIdeas } from '../server/connections/look.mjs';
import { updateDiscoverySettings } from '../server/connections/store.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function evaluateDiscoveries({ setFile, notesFile = null, way, together = 1, agent = 'claude', atOnce = 6, runner = null, archiveDir = path.join(APP, 'dev-archive') }) {
  const { items } = JSON.parse(await fs.readFile(setFile, 'utf8'));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-look-eval-'));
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
    await updateDiscoverySettings(tmp, { mode: 'ask', ceiling: 100 });
    const idx = retainArchiveIndex(tmp, { watch: false });
    await idx.sync({ force: true });
    await idx.waitForColdIndex();
    const archive = await loadArchive(tmp);

    let callsForIdeas = 0;
    const ideas = [];
    if (way === 'bears' && together > 1) {
      const groups = Array.from({ length: Math.ceil(items.length / together) }, (_, g) => items.slice(g * together, (g + 1) * together));
      await Promise.all(groups.map(async (group, g) => {
        const starts = [];
        for (const item of group) starts.push(await findStart(tmp, item.start));
        const res = await readIdeas(tmp, starts.filter(Boolean), {
          agent, date: `2000-01-01#ideas-${g}`,
          runner: async (c) => { const raw = runner ? await runner({ ...c, group }) : await runIsolatedAgentPrompt({ ...c, agent, archiveDir: tmp, allowContestAgents: true }); ideas[g] = raw; return raw; },
        });
        callsForIdeas += res.calls;
      }));
    }

    const rows = new Array(items.length);
    const waiting = items.map((item, i) => ({ item, i }));
    await Promise.all(Array.from({ length: atOnce }, async (_, lane) => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { item, i } = next;
        const said = [];
        const t0 = performance.now();
        const call = async (c) => {
          const raw = runner ? await runner({ ...c, item }) : await runIsolatedAgentPrompt({ ...c, agent, archiveDir: tmp, allowContestAgents: true });
          said.push(raw);
          return raw;
        };
        const date = `2000-01-01#${lane}-${i}`; // the day's ceiling is the person's; here every start is its own day
        let res;
        try {
          if (way === 'bears') {
            const start = await findStart(tmp, item.start);
            if (!start) throw new Error('no such passage');
            res = await lookFromStart(tmp, archive, start, { runner: call, date, agent });
          } else {
            res = await lookForDiscovery(tmp, { about: item.start, maxAttempts: CALLS_PER_LOOK, runner: call, date, agent, archive });
          }
        } catch (err) {
          res = { status: 'none', reason: err.message, trouble: true };
        }
        const d = res.discovery;
        rows[i] = {
          id: item.id,
          start: item.start,
          status: res.status,
          calls: said.length,
          ...(d ? { relation: res.relation || (['tension', 'argument'].includes(d.kind) ? 'contradicts' : 'agrees'), fit: res.fit ?? null, title: d.title, kind: d.kind, thesis: d.thesis, explanation: d.explanation, nodes: d.nodes } : { reason: res.reason, relation: res.relation, fit: res.fit, ref: res.ref }),
          ...(res.trouble ? { trouble: true } : {}),
          tookMs: Math.round(performance.now() - t0),
          said,
        };
      }
    }));
    const found = rows.filter((r) => r.status === 'found');
    return {
      summary: {
        way, together, agent, starts: rows.length, found: found.length,
        agrees: found.filter((r) => r.relation === 'agrees').length,
        contradicts: found.filter((r) => r.relation === 'contradicts').length,
        calls: callsForIdeas + rows.reduce((n, r) => n + r.calls, 0),
        trouble: rows.filter((r) => r.trouble).length,
      },
      ideas,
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
  if (!value('--set') || !['pairs', 'bears'].includes(value('--way'))) {
    console.error('Usage: node scripts/eval-discoveries.mjs --set <file.json> --way pairs|bears [--notes <notes.json>] [--agent claude] [--at-once 6] [--out <file.json>]');
    process.exit(2);
  }
  const report = await evaluateDiscoveries({
    setFile: value('--set'), notesFile: value('--notes'), way: value('--way'), together: Number(value('--together') || 1), agent: value('--agent') || 'claude', atOnce: Number(value('--at-once') || 6),
  });
  if (value('--out')) await fs.writeFile(value('--out'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.summary));
  for (const r of report.rows) console.log(`  ${r.id} ${r.status}${r.relation ? ` ${r.relation} ${r.fit ?? ''}` : ''} ${r.title ? `"${r.title}" ${r.nodes.map((n) => n.ref).join(' + ')}` : r.reason}`);
}
