// Aggregates JSON shard reports from `tests/run.mjs --report` into one Markdown table:
// suite, runs, failures, and the failing checks' names.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function walkJson(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJson(full));
    else if (entry.name.endsWith('.json')) out.push(full);
  }
  return out.sort();
}

function escapeCell(text) {
  return String(text || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

export function failingChecksOf(out, code) {
  const names = [];
  const normalized = String(out || '').replace(/Timed out after 5 minutes\.(?=FAIL[: ])/g, 'Timed out after 5 minutes.\n');
  const timedOut = /Timed out after 5 minutes\./.test(normalized);
  for (const raw of normalized.split(/\r?\n/)) {
    const m = /^FAIL(?::\s*|\s+)(.+)$/.exec(raw.trim());
    if (!m) continue;
    const name = m[1].trim().split(/\s+[—–]\s+|\s+--\s+/)[0].trim();
    if (name) names.push(timedOut ? `${name} (timed out)` : name);
  }
  if (names.length) return names;
  if (timedOut) return ['Timed out after 5 minutes'];
  const errLine = normalized.split(/\r?\n/).map((s) => s.trim())
    .find((s) => /^(?:[A-Za-z]*Error|AssertionError|TypeError|ReferenceError):/.test(s));
  if (errLine) return [errLine.slice(0, 120)];
  return [`exit ${code ?? 'unknown'}`];
}

export function aggregateReports(reports) {
  const bySuite = new Map();
  for (const rep of reports) {
    for (const row of rep?.suites || []) {
      const name = String(row.suite || '');
      if (!name) continue;
      let cur = bySuite.get(name);
      if (!cur) {
        cur = { suite: name, runs: 0, failures: 0, failingChecks: Object.create(null) };
        bySuite.set(name, cur);
      }
      cur.runs += Number(row.runs) || 0;
      cur.failures += Number(row.failures) || 0;
      for (const [checkName, count] of Object.entries(row.failingChecks || {})) {
        cur.failingChecks[checkName] = (cur.failingChecks[checkName] || 0) + (Number(count) || 0);
      }
    }
  }
  const rows = [...bySuite.values()].sort(
    (a, b) => (b.failures - a.failures) || (a.suite < b.suite ? -1 : a.suite > b.suite ? 1 : 0)
  );
  const totalRuns = rows.reduce((n, r) => n + r.runs, 0);
  const totalFailures = rows.reduce((n, r) => n + r.failures, 0);
  return { rows, totalRuns, totalFailures, shardCount: reports.length };
}

export function formatSweepMarkdown(agg, { expectedShards = 0, expectedRuns = 0 } = {}) {
  const lines = [];
  lines.push('## Test sweep summary');
  lines.push('');
  const shardNote = expectedShards > 0 ? ` (${agg.shardCount}/${expectedShards} shards)` : '';
  lines.push(`${agg.rows.length} suites, ${agg.totalRuns} runs, ${agg.totalFailures} failures${shardNote}`);
  lines.push('');

  const missingShards = expectedShards > 0 && agg.shardCount < expectedShards;
  const incompleteSuites = expectedRuns > 0 ? agg.rows.filter((r) => r.runs < expectedRuns) : [];
  if (missingShards) {
    lines.push(`Warning: received ${agg.shardCount} of ${expectedShards} shard reports; some jobs did not finish.`);
    lines.push('');
  }
  if (incompleteSuites.length) {
    lines.push(`Warning: ${incompleteSuites.length} suite(s) completed fewer than ${expectedRuns} runs.`);
    lines.push('');
  }

  lines.push('| Suite | Runs | Failures | Failing check |');
  lines.push('| --- | ---: | ---: | --- |');
  for (const r of agg.rows) {
    const checks = Object.entries(r.failingChecks)
      .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1))
      .map(([name, count]) => (count > 1 ? `${escapeCell(name)} (${count})` : escapeCell(name)))
      .join('; ');
    lines.push(`| \`${escapeCell(r.suite)}\` | ${r.runs} | ${r.failures} | ${checks || '—'} |`);
  }

  return {
    markdown: lines.join('\n') + '\n',
    ok: agg.shardCount > 0 && agg.rows.length > 0 && agg.totalFailures === 0 && !missingShards && incompleteSuites.length === 0,
  };
}

const SELF = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF)) {
  let reportsDir = '';
  let expectedShards = 0;
  let expectedRuns = 0;
  let summaryPath = '';
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--expected-shards') expectedShards = Number(process.argv[++i] || 0);
    else if (arg === '--expected-runs') expectedRuns = Number(process.argv[++i] || 0);
    else if (arg === '--summary') summaryPath = process.argv[++i] || '';
    else if (!reportsDir) reportsDir = arg;
  }
  if (!reportsDir) {
    console.error('Usage: node scripts/sweep-report.mjs <reports-dir> [--expected-shards N] [--expected-runs M] [--summary path]');
    process.exit(2);
  }
  const files = walkJson(path.resolve(reportsDir));
  const reports = [];
  const broken = [];
  for (const f of files) {
    try { reports.push(JSON.parse(fs.readFileSync(f, 'utf8'))); }
    catch (err) { broken.push(`${path.basename(f)}: ${err.message}`); }
  }
  const agg = aggregateReports(reports);
  const { markdown, ok } = formatSweepMarkdown(agg, { expectedShards, expectedRuns });
  const extra = broken.length ? `\nWarning: unreadable report file(s): ${broken.join(', ')}\n` : '';
  const output = markdown + extra;
  process.stdout.write(output);
  if (summaryPath) {
    fs.mkdirSync(path.dirname(path.resolve(summaryPath)), { recursive: true });
    fs.appendFileSync(summaryPath, output, 'utf8');
  }
  process.exit(ok && broken.length === 0 ? 0 : 1);
}
