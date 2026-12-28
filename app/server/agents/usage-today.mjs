// Plain-words daily call counts per agent, counted strictly from our own outbound ledger.
// Never invents plan limits, quotas, or prices.
import { listOutbound } from '../memory/privacy.mjs';

const AGENT_IDS = ['claude', 'codex', 'antigravity'];
const LARGE_PURPOSES = new Set(['errand', 'asked', 'two']);
const LARGE_CHAR_THRESHOLD = 12_000;

function normalizeAgentId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (s === 'claude-code') return 'claude';
  return AGENT_IDS.includes(s) ? s : null;
}

function localDateKey(ts) {
  const d = ts ? new Date(ts) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Format a count of today's calls in plain words ("12 questions, 3 of them large"). */
export function formatTodayUsage(questions, large) {
  const q = Math.max(0, Number(questions) || 0);
  const l = Math.max(0, Math.min(q, Number(large) || 0));
  if (q === 0) return '';
  const base = q === 1 ? '1 question' : `${q} questions`;
  if (l === 0) return base;
  if (q === 1 && l === 1) return '1 large question';
  return `${base}, ${l} of them large`;
}

/** Count today's recorded calls per agent from an array of outbound ledger records. */
export function countTodayUsage(records, todayKey = localDateKey()) {
  const out = Object.fromEntries(AGENT_IDS.map((id) => [id, { questions: 0, large: 0, label: '' }]));
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r !== 'object' || r.unsent) continue;
    if (r.place === 'mcp' || r.source === 'external' || r.tool) continue;
    const id = normalizeAgentId(r.agent);
    if (!id || !out[id]) continue;
    if (localDateKey(r.at) !== todayKey) continue;
    out[id].questions += 1;
    const totalChars = Number(r.totalChars) || Number(r.promptChars) || 0;
    const isLarge = LARGE_PURPOSES.has(r.purpose) || r.tier === 'strong' || totalChars >= LARGE_CHAR_THRESHOLD;
    if (isLarge) out[id].large += 1;
  }
  for (const id of AGENT_IDS) {
    out[id].label = formatTodayUsage(out[id].questions, out[id].large);
  }
  return out;
}

/** Read today's usage counts for an archive from privacy/outbound.jsonl. */
export async function getTodayUsage(archiveDir) {
  if (!archiveDir) return countTodayUsage([]);
  try {
    const records = await listOutbound(archiveDir, { limit: 2000 });
    return countTodayUsage(records);
  } catch {
    return countTodayUsage([]);
  }
}
