// What the suites of notes in the Reader share (ui-reader-notes, -b to -e): an archive of its own for each, and a few moves.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, select } from './reader.mjs';
import { patient } from '../ui-harness.mjs';

export const B = (n, b = 2) => `t-moby-dick-${n}:${b}`;
export const until = async (fn, what) => { for (const end = Date.now() + patient(6000); Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return; throw new Error('never: ' + what); };
export const words = async (p, n, len = 24, b = 2) => { const w = await p.evaluate(([id, len]) => document.querySelector(`[data-block="${id}"]`)._text.slice(4, 4 + len).trim(), [B(n, b), len]); await select(p, B(n, b), w); await p.waitForSelector('.selbar:not([hidden])'); return w; };
export const active = (p, id) => p.waitForFunction((id) => AX.state.page?.id === id, id);

/** Runs checks one after another, because they write to the same files. */
export async function notesSuite(checks) {
  const t = await openReader();
  const open = (n, o) => t.page('#reader/t-moby-dick-' + n, { scroll: true, ...o });
  const kept = (n) => { let raw = ''; try { raw = fs.readFileSync(path.join(t.dir, 'notes', 'w-moby-dick.jsonl'), 'utf8'); } catch { /* none yet */ } return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n); };
  for (const one of checks({ t, check: t.runner.check, open, kept })) await one();
  await t.finish();
}
