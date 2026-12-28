// Model discovery and formatting for local agent CLIs.
// Never hardcodes version numbers and never makes network calls of its own:
// - Claude Code accepts short family aliases (haiku, sonnet, opus, fable) that resolve to the newest version.
// - Codex caches available models locally in $CODEX_HOME/models_cache.json (~/.codex/models_cache.json).
// - Antigravity lists its own available models via `agy models` when signed in.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const CLAUDE_ALIASES = Object.freeze([
  { id: 'haiku', label: 'Haiku' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
  { id: 'fable', label: 'Fable' },
]);

/** Validate a model identifier before passing it as a CLI flag. Returns trimmed string or null. */
export function sanitizeModelId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.startsWith('-') || s.length > 80) return null;
  if (!/^[a-z0-9][a-z0-9._:/ ()[\]-]{0,79}$/i.test(s)) return null;
  return s;
}

/**
 * Format a model identifier reported by an agent CLI into a short, readable label
 * (e.g. "claude-haiku-5-5-20260401" -> "Haiku 5.5", "gpt-6.3-astra" -> "GPT-6.3 Astra").
 * Returns null if raw is empty. Never guesses a version not present in raw.
 */
export function formatModelLabel(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;

  // Strip trailing YYYYMMDD stamp before parsing major/minor versions
  const base = s.replace(/[-_]\d{8}$/, '');

  // Claude: claude-haiku-5-5, claude-sonnet-4, claude-3-5-sonnet, or short alias "haiku"
  const claudeNew = /^claude[-_](haiku|sonnet|opus|fable)[-_](\d+)(?:[-_.](\d+))?$/i.exec(base);
  if (claudeNew) {
    const fam = claudeNew[1][0].toUpperCase() + claudeNew[1].slice(1).toLowerCase();
    return claudeNew[3] ? `${fam} ${claudeNew[2]}.${claudeNew[3]}` : `${fam} ${claudeNew[2]}`;
  }
  const claudeOld = /^claude[-_](\d+)(?:[-_.](\d+))?[-_](haiku|sonnet|opus|fable)$/i.exec(base);
  if (claudeOld) {
    const fam = claudeOld[3][0].toUpperCase() + claudeOld[3].slice(1).toLowerCase();
    return claudeOld[2] ? `${fam} ${claudeOld[1]}.${claudeOld[2]}` : `${fam} ${claudeOld[1]}`;
  }
  if (/^(haiku|sonnet|opus|fable)$/i.test(base)) {
    return base[0].toUpperCase() + base.slice(1).toLowerCase();
  }

  const clean = base;

  // Already human-formatted (contains spaces or uppercase letters like "Gemini Neon" or "GPT-6.3-Astra")
  if (/\s/.test(clean) || /[A-Z]/.test(clean)) {
    return clean.replace(/^(GPT-\d+(?:\.\d+)?)-([A-Z])/i, '$1 $2');
  }

  // GPT slugs: gpt-6.3-astra -> GPT-6.3 Astra
  const gpt = /^gpt-(\d+(?:\.\d+)?)(?:-(.+))?$/i.exec(clean);
  if (gpt) {
    const rest = gpt[2]
      ? ' ' + gpt[2].split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ')
      : '';
    return `GPT-${gpt[1]}${rest}`;
  }

  // Gemini slugs: gemini-4-neon -> Gemini 4 Neon
  const gem = /^gemini-(.+)$/i.exec(clean);
  if (gem) {
    return 'Gemini ' + gem[1].split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ');
  }

  return clean;
}

/**
 * Parse Codex's local models_cache.json without reading any personal/identity fields.
 * Returns up to `limit` visible models sorted by priority.
 */
export function parseCodexModelsCache(rawText, limit = 6) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.models) ? parsed.models : []);
  const seen = new Set();
  const out = [];
  const prio = (x) => (x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x)) ? Number(x) : 999);
  const sorted = items
    .filter((m) => m && typeof m === 'object' && m.visibility !== 'hide')
    .sort((a, b) => prio(a.priority) - prio(b.priority));
  for (const m of sorted) {
    const id = sanitizeModelId(m.slug || m.id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = typeof m.display_name === 'string' && m.display_name.trim()
      ? formatModelLabel(m.display_name.trim()) || m.display_name.trim()
      : formatModelLabel(id) || id;
    out.push({ id, label });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Parse output from `agy models` (which may print plain slugs, bulleted entries, or `id  Display Name` lines).
 * Ignores status/progress/error lines. Returns up to `limit` models.
 */
export function parseAntigravityModelsOutput(stdout, limit = 8) {
  if (typeof stdout !== 'string' || !stdout.trim()) return [];
  const seen = new Set();
  const out = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (!line) continue;
    if (/^(?:fetching|loading|available models|usage:|flags:|error:|warning:|---+|===+|model\b\s+name\b)/i.test(line)) continue;
    const stripped = line.replace(/^[*•▸>-]\s*/, '').replace(/\s*\((?:default|current|active)\)\s*$/i, '').trim();
    if (!stripped) continue;
    // Handle "id   Label" or "id | Label" or bare "id"
    const parts = stripped.split(/\s{2,}|\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
    const candidateId = sanitizeModelId(parts[0]);
    if (!candidateId) continue;
    // Skip prose sentences (more than 3 words with spaces unless explicitly quoted/known)
    if (parts.length === 1 && candidateId.split(/\s+/).length > 4) continue;
    if (seen.has(candidateId)) continue;
    seen.add(candidateId);
    const label = parts[1] && parts[1].length <= 60 ? parts[1] : (formatModelLabel(candidateId) || candidateId);
    out.push({ id: candidateId, label });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Discover models offered locally by an installed agent CLI. Never initiates network requests itself.
 */
export async function discoverAgentModels(agentId, { bin = null, signedIn = null, codexHome = null, runQuick = null } = {}) {
  if (agentId === 'claude') {
    return CLAUDE_ALIASES.map((m) => ({ ...m }));
  }
  if (agentId === 'codex') {
    const base = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    try {
      const raw = await fs.readFile(path.join(base, 'models_cache.json'), 'utf8');
      return parseCodexModelsCache(raw);
    } catch {
      return [];
    }
  }
  if (agentId === 'antigravity') {
    if (!bin || signedIn === false || typeof runQuick !== 'function') return [];
    try {
      const res = await runQuick(bin.executable, [...(bin.prefixArgs || []), 'models'], 3_000);
      if (res && res.code === 0 && !res.timedOut) {
        return parseAntigravityModelsOutput(res.stdout);
      }
    } catch {}
    return [];
  }
  return [];
}
