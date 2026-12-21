import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  safeResolve,
  ensureDir,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
} from './fs-atomic.mjs';

const AGENT_IDS = ['claude', 'codex', 'antigravity'];
const VALID_SURFACES = new Set(['reader', 'studio', 'note', 'memory', 'discovery', 'library']);
const PROBE_TIMEOUT_MS = 5_000;
const PROBE_CACHE_TTL_MS = 30_000;
const SUMMON_TIMEOUT_MS = 120_000;
const MAX_BLOCK_CHARS = 2_400;
const MAX_CONTEXT_CHARS = 12_000;

let probeCache = null;
let probeCacheAt = 0;
let probeInFlight = null;

// Per-archive serialization for sequential summon ID assignment + save.
const saveQueues = new Map();

function enqueueSave(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const prev = saveQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  saveQueues.set(key, next.catch(() => {}));
  return next;
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
    } catch {}
  }
  try {
    child.kill('SIGTERM');
  } catch {}
  if (process.platform !== 'win32') {
    setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill('SIGKILL');
      } catch {}
    }, 1500).unref();
  }
}

/**
 * Run a short-lived process with shell: false and return { code, stdout, stderr, timedOut }.
 */
function runQuick(executable, args, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    let child;
    try {
      child = spawn(executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: String(err?.message || err), timedOut: false, error: err });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);
    timer.unref();

    const finish = (code, error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, error });
    };

    child.stdout.on('data', (chunk) => {
      if (stdout.length < 16_384) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 16_384) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => finish(-1, err));
    child.on('close', (code) => finish(code ?? -1));
  });
}

async function whereLookup(names) {
  const lookupCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  for (const name of names) {
    const res = await runQuick(lookupCmd, [name], 3_000);
    if (res.code === 0 && res.stdout) {
      const lines = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const candidate of lines) {
        if (await fileExists(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

/**
 * Resolve a Windows npm .cmd shim to [process.execPath, [entrypoint.js]] so we
 * NEVER spawn cmd.exe or set shell: true.
 */
async function resolveWindowsCmdShim(cmdPath, fallbackRelativeJs = null) {
  const dir = path.dirname(cmdPath);
  try {
    const raw = await fs.readFile(cmdPath, 'utf8');
    // Typical npm shim pattern: "%dp0%\node_modules\...\bin\cli.js" or "%~dp0\..."
    const matches = [...raw.matchAll(/"%(?:~)?dp0%[\\/]([^"]+\.m?js)"/gi)];
    for (const m of matches) {
      const rel = m[1].replace(/\\/g, path.sep);
      const jsPath = path.resolve(dir, rel);
      if (await fileExists(jsPath)) {
        return { executable: process.execPath, prefixArgs: [jsPath] };
      }
    }
    // Fallback pattern without quotes
    const unquoted = [...raw.matchAll(/%(?:~)?dp0%[\\/]([^\s"]+\.m?js)/gi)];
    for (const m of unquoted) {
      const rel = m[1].replace(/\\/g, path.sep);
      const jsPath = path.resolve(dir, rel);
      if (await fileExists(jsPath)) {
        return { executable: process.execPath, prefixArgs: [jsPath] };
      }
    }
  } catch {}

  if (fallbackRelativeJs) {
    const jsPath = path.resolve(dir, fallbackRelativeJs);
    if (await fileExists(jsPath)) {
      return { executable: process.execPath, prefixArgs: [jsPath] };
    }
  }
  return null;
}

async function normalizeExecutable(foundPath, fallbackRelativeJs = null) {
  if (!foundPath) return null;
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(foundPath)) {
    return resolveWindowsCmdShim(foundPath, fallbackRelativeJs);
  }
  return { executable: foundPath, prefixArgs: [] };
}

async function resolveAgentBinary(agentId) {
  if (agentId === 'claude') {
    if (process.platform === 'win32') {
      const preferred = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
      if (await fileExists(preferred)) {
        return { executable: preferred, prefixArgs: [] };
      }
      const found = await whereLookup(['claude.exe', 'claude.cmd', 'claude']);
      return normalizeExecutable(found);
    }
    const preferred = path.join(os.homedir(), '.local', 'bin', 'claude');
    if (await fileExists(preferred)) {
      return { executable: preferred, prefixArgs: [] };
    }
    const found = await whereLookup(['claude']);
    return normalizeExecutable(found);
  }

  if (agentId === 'codex') {
    const codexRel = path.join('node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (process.platform === 'win32') {
      const found = await whereLookup(['codex.cmd', 'codex.exe', 'codex']);
      if (found) {
        const normalized = await normalizeExecutable(found, codexRel);
        if (normalized) return normalized;
        // If `where codex` returned extensionless bash shim, check sibling codex.cmd or codex.js
        const dir = path.dirname(found);
        const siblingCmd = path.join(dir, 'codex.cmd');
        if (await fileExists(siblingCmd)) {
          const fromCmd = await resolveWindowsCmdShim(siblingCmd, codexRel);
          if (fromCmd) return fromCmd;
        }
        const siblingJs = path.resolve(dir, codexRel);
        if (await fileExists(siblingJs)) {
          return { executable: process.execPath, prefixArgs: [siblingJs] };
        }
      }
      return null;
    }
    const found = await whereLookup(['codex']);
    return normalizeExecutable(found, codexRel);
  }

  if (agentId === 'antigravity') {
    if (process.platform === 'win32') {
      const found = await whereLookup(['agy.exe', 'agy.cmd', 'agy']);
      return normalizeExecutable(found);
    }
    const found = await whereLookup(['agy']);
    return normalizeExecutable(found);
  }

  return null;
}

async function probeAgent(agentId) {
  const bin = await resolveAgentBinary(agentId);
  if (!bin) {
    return { id: agentId, installed: false, version: null, bin: null };
  }
  const res = await runQuick(bin.executable, [...bin.prefixArgs, '--version'], PROBE_TIMEOUT_MS);
  if (res.code !== 0 || res.timedOut) {
    return { id: agentId, installed: false, version: null, bin: null };
  }
  const firstLine = (res.stdout || res.stderr || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || null;
  return {
    id: agentId,
    installed: true,
    version: firstLine,
    bin,
  };
}

async function probeAllAgents(force = false) {
  const now = Date.now();
  if (!force && probeCache && now - probeCacheAt < PROBE_CACHE_TTL_MS) {
    return probeCache;
  }
  if (probeInFlight) {
    return probeInFlight;
  }
  probeInFlight = Promise.all(AGENT_IDS.map((id) => probeAgent(id)))
    .then((results) => {
      probeCache = results;
      probeCacheAt = Date.now();
      return results;
    })
    .finally(() => {
      probeInFlight = null;
    });
  return probeInFlight;
}

/**
 * Exported: GET /api/agents
 * Returns [{ id: 'claude'|'codex'|'antigravity', installed: boolean, version: string|null }]
 */
export async function listAgents() {
  const results = await probeAllAgents(false);
  return results.map(({ id, installed, version }) => ({ id, installed, version }));
}

// ---------- Anchor & Archive Context Lookup (read-only) ----------

function extractBlockText(block) {
  if (!block || typeof block !== 'object') return '';
  let text = '';
  if (typeof block.text === 'string') {
    text = block.text;
  } else if (Array.isArray(block.lines)) {
    text = block.lines
      .map((l) => (typeof l === 'string' ? l : (l && typeof l.text === 'string' ? l.text : '')))
      .join('\n');
  }
  if (block.speaker) {
    text = `${block.speaker}: ${text}`;
  }
  return text.trim();
}

function truncateText(str, maxChars) {
  if (!str || str.length <= maxChars) return str;
  return str.slice(0, maxChars - 1).trimEnd() + '…';
}

function normalizeWhitespace(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

async function loadAnchorContext(archiveDir, anchor) {
  if (!anchor || typeof anchor !== 'object') return null;
  const textId = typeof anchor.textId === 'string' ? anchor.textId.trim() : '';
  const blockSpec = anchor.block !== undefined && anchor.block !== null ? String(anchor.block).trim() : '';
  const quote = typeof anchor.quote === 'string' ? anchor.quote.trim() : '';

  if (!textId) return null;

  // 1. Search books/*/text/*.json safely inside archiveDir.
  try {
    const booksDir = safeResolve(archiveDir, 'books');
    const workDirs = await fs.readdir(booksDir, { withFileTypes: true }).catch(() => []);
    for (const dirent of workDirs) {
      if (!dirent.isDirectory()) continue;
      const workId = dirent.name;
      const textDir = safeResolve(booksDir, workId, 'text');
      const files = await fs.readdir(textDir).catch(() => []);
      for (const fname of files) {
        if (!fname.endsWith('.json')) continue;
        const filePath = safeResolve(textDir, fname);
        const doc = await readJsonIfExists(filePath, null);
        if (!doc || doc.id !== textId) continue;

        const metaPath = safeResolve(booksDir, workId, 'meta.json');
        const meta = await readJsonIfExists(metaPath, null);
        const blocks = Array.isArray(doc.blocks) ? doc.blocks : [];

        let idx = -1;
        if (blockSpec) {
          const fullBlockId = blockSpec.includes(':') ? blockSpec : `${textId}:${blockSpec}`;
          const numMatch = blockSpec.match(/(\d+)$/);
          const blockNum = numMatch ? Number(numMatch[1]) : NaN;
          idx = blocks.findIndex((b, i) => {
            if (!b) return false;
            if (b.id === blockSpec || b.id === fullBlockId) return true;
            if (b.n !== undefined && String(b.n) === blockSpec) return true;
            if (!Number.isNaN(blockNum) && (b.n === blockNum || i + 1 === blockNum)) return true;
            return false;
          });
        }
        if (idx < 0 && quote) {
          const needle = normalizeWhitespace(quote).slice(0, 60);
          if (needle) {
            idx = blocks.findIndex((b) => normalizeWhitespace(extractBlockText(b)).includes(needle));
          }
        }

        const neighbors = [];
        if (blocks.length > 0) {
          const center = idx >= 0 ? idx : 0;
          const start = Math.max(0, center - 2);
          const end = Math.min(blocks.length - 1, center + 2);
          let totalChars = 0;
          for (let i = start; i <= end; i++) {
            const b = blocks[i];
            const bText = truncateText(extractBlockText(b), MAX_BLOCK_CHARS);
            if (!bText) continue;
            if (totalChars + bText.length > MAX_CONTEXT_CHARS) break;
            totalChars += bText.length;
            const bLabel = b.id || `${textId}:${b.n ?? i + 1}`;
            neighbors.push({
              ref: bLabel,
              isAnchored: i === idx,
              text: bText,
            });
          }
        }

        return {
          workId,
          workTitle: meta?.title || null,
          workAuthor: meta?.author || null,
          chapterTitle: doc.title || doc.label || textId,
          textId,
          relativePath: path.relative(path.resolve(archiveDir), filePath).replace(/\\/g, '/'),
          neighbors,
        };
      }
    }
  } catch {
    // Ignore read errors; prompt will still include the raw anchor quote.
  }

  return null;
}

function computeAnchorRef(anchor, place) {
  if (anchor && typeof anchor === 'object') {
    const textId = typeof anchor.textId === 'string' ? anchor.textId.trim() : '';
    const block = anchor.block !== undefined && anchor.block !== null ? String(anchor.block).trim() : '';
    if (textId) {
      if (block) {
        if (block.startsWith(`${textId}:`) || block.startsWith(`${textId}#`)) {
          return block;
        }
        return `${textId}:${block}`;
      }
      return textId;
    }
    if (typeof anchor.ref === 'string' && anchor.ref.trim()) {
      return anchor.ref.trim();
    }
  }
  return typeof place === 'string' ? place.trim() : '';
}

function normalizeSurface(place) {
  if (typeof place !== 'string' || !place.trim()) return 'reader';
  const cleaned = place.trim().toLowerCase().replace(/^#/, '').split(/[/?:#\s]/)[0];
  if (VALID_SURFACES.has(cleaned)) return cleaned;
  if (cleaned === 'human-memory' || cleaned === 'agent-memory') return 'memory';
  if (cleaned === 'discoveries') return 'discovery';
  if (cleaned === 'notes') return 'note';
  return 'reader';
}

function buildFullPrompt(archiveDir, { prompt, anchor, place, context }) {
  const lines = [
    'You are an agent summoned inside Alexandria, a reader\'s local reading and writing archive.',
    `Archive directory (your working directory): ${archiveDir}`,
    'IMPORTANT RULES:',
    '- You have READ-ONLY access to this archive. Do NOT create, edit, write, or delete any files, and do NOT run any mutating commands.',
    '- Answer the reader\'s question directly in clear prose paragraphs (light *italics* are fine). Do not narrate tool calls or wrap the reply in code fences.',
  ];

  if (place) {
    lines.push(`Current place in Alexandria: ${place}`);
  }

  if (anchor && typeof anchor === 'object') {
    const ref = computeAnchorRef(anchor, place);
    lines.push('');
    lines.push('--- Anchored Passage ---');
    if (context) {
      const workBits = [context.workTitle, context.workAuthor].filter(Boolean).join(' — ');
      if (workBits) lines.push(`Work: ${workBits}`);
      if (context.chapterTitle) lines.push(`Chapter: ${context.chapterTitle}`);
      if (context.relativePath) lines.push(`Archive file: ${context.relativePath}`);
    }
    if (ref) lines.push(`Anchor ref: ${ref}`);
    if (anchor.quote) lines.push(`Anchored quote: "${String(anchor.quote).trim()}"`);

    if (context && context.neighbors && context.neighbors.length > 0) {
      lines.push('');
      lines.push('Surrounding context (with the anchored block marked):');
      for (const nb of context.neighbors) {
        const tag = nb.isAnchored ? `${nb.ref} [anchored]` : nb.ref;
        lines.push(`[${tag}] ${nb.text}`);
      }
    }
  }

  lines.push('');
  lines.push('--- Reader\'s Prompt ---');
  lines.push(prompt.trim());

  return lines.join('\n');
}

// ---------- CLI Command Builders & Stream Parsers ----------

function buildAgentInvocation(agentId, bin, archiveDir, fullPrompt) {
  if (agentId === 'claude') {
    return {
      executable: bin.executable,
      args: [
        ...bin.prefixArgs,
        '-p',
        '--output-format', 'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--tools', 'Read,Grep,Glob',
        '--permission-mode', 'plan',
        '--permission-prompts', 'none',
        '--no-session-persistence',
        '--disable-slash-commands',
        '--restricted',
        '--strict-mcp-config',
      ],
      stdinText: fullPrompt,
    };
  }

  if (agentId === 'codex') {
    return {
      executable: bin.executable,
      args: [
        ...bin.prefixArgs,
        'exec',
        '--sandbox', 'read-only',
        '--skip-git-repo-check',
        '--ephemeral',
        '--json',
        '-c', 'approval_policy="never"',
        '-C', archiveDir,
        '-',
      ],
      stdinText: fullPrompt,
    };
  }

  if (agentId === 'antigravity') {
    return {
      executable: bin.executable,
      args: [
        ...bin.prefixArgs,
        '--mode', 'plan',
        '--sandbox',
        '--output-format', 'stream-json',
        `-p=${fullPrompt}`,
      ],
      stdinText: null,
    };
  }

  throw new Error(`Unsupported agent: ${agentId}`);
}

function createStreamParser(agentId, onDelta, onCliError) {
  let sawDelta = false;
  let emittedText = '';
  const streamedItemIds = new Set();

  function emit(text) {
    if (!text) return;
    sawDelta = true;
    emittedText += text;
    onDelta(text);
  }

  function handleLine(rawLine) {
    const line = rawLine.trim();
    if (!line) return;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj || typeof obj !== 'object') return;

    if (agentId === 'claude') {
      if (obj.type === 'stream_event' && obj.event && typeof obj.event === 'object') {
        const ev = obj.event;
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') {
          if (emittedText.length > 0 && !emittedText.endsWith('\n')) {
            emit('\n\n');
          }
        } else if (
          ev.type === 'content_block_delta' &&
          ev.delta?.type === 'text_delta' &&
          typeof ev.delta.text === 'string'
        ) {
          emit(ev.delta.text);
        }
      } else if (obj.type === 'result') {
        if (obj.is_error) {
          const msg =
            (typeof obj.result === 'string' && obj.result.trim()) ||
            (typeof obj.error === 'string' && obj.error.trim()) ||
            'Claude returned an error.';
          onCliError(msg);
        } else if (!sawDelta && typeof obj.result === 'string' && obj.result.length > 0) {
          emit(obj.result);
        }
      }
      return;
    }

    if (agentId === 'codex') {
      if (
        (obj.type === 'item.delta' || obj.type === 'response.output_text.delta') &&
        typeof obj.delta === 'string'
      ) {
        if (obj.item_id) streamedItemIds.add(obj.item_id);
        emit(obj.delta);
      } else if (obj.type === 'item.completed' && obj.item && typeof obj.item === 'object') {
        if (obj.item.type === 'agent_message' && typeof obj.item.text === 'string') {
          if (!obj.item.id || !streamedItemIds.has(obj.item.id)) {
            if (obj.item.id) streamedItemIds.add(obj.item.id);
            if (emittedText.length > 0 && !emittedText.endsWith('\n')) {
              emit('\n\n');
            }
            emit(obj.item.text);
          }
        }
      } else if (obj.type === 'error' || obj.type === 'turn.failed') {
        const msg =
          (typeof obj.message === 'string' && obj.message.trim()) ||
          (typeof obj.error?.message === 'string' && obj.error.message.trim()) ||
          'Codex returned an error.';
        onCliError(msg);
      }
      return;
    }

    if (agentId === 'antigravity') {
      if (obj.event === 'step_update' && obj.step_update && typeof obj.step_update === 'object') {
        const su = obj.step_update;
        if (su.step_type === 'agent_response' && typeof su.text_delta === 'string' && su.text_delta.length > 0) {
          emit(su.text_delta);
        }
      } else if (obj.event === 'result' && obj.result && typeof obj.result === 'object') {
        const r = obj.result;
        if (r.status && r.status !== 'SUCCESS') {
          const msg =
            (typeof r.error === 'string' && r.error.trim()) ||
            (typeof r.message === 'string' && r.message.trim()) ||
            `Antigravity exited with status ${r.status}.`;
          onCliError(msg);
        } else if (!sawDelta && typeof r.response === 'string' && r.response.length > 0) {
          emit(r.response);
        }
      } else if (obj.event === 'error') {
        const msg =
          (typeof obj.error?.message === 'string' && obj.error.message.trim()) ||
          (typeof obj.message === 'string' && obj.message.trim()) ||
          'Antigravity returned an error.';
        onCliError(msg);
      }
    }
  }

  return {
    handleLine,
    getText: () => emittedText,
  };
}

// ---------- Summon Record Formatting & Atomic Persistence ----------

function splitParagraphs(text) {
  const cleaned = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [cleaned];
}

function makeGloss(paragraphs) {
  const firstPara = (paragraphs[0] || '')
    .replace(/[*_`#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!firstPara) return '';

  // Extract the first sentence (up to ., !, ? followed by space or end).
  const sentMatch = firstPara.match(/^(.+?[.!?])(?:\s|$)/);
  const candidate = sentMatch ? sentMatch[1].trim() : firstPara;
  const words = candidate.split(/\s+/).filter(Boolean);
  if (words.length <= 40) {
    return words.join(' ');
  }
  return words.slice(0, 39).join(' ') + '…';
}

async function saveSummonRecord(archiveDir, recordWithoutId) {
  return enqueueSave(archiveDir, async () => {
    const summonsDir = safeResolve(archiveDir, 'summons');
    await ensureDir(summonsDir);

    const files = await fs.readdir(summonsDir).catch(() => []);
    let maxNum = 0;
    for (const f of files) {
      const m = f.match(/^s-(\d+)\.json$/);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    const nextNum = maxNum + 1;
    const id = `s-${String(nextNum).padStart(2, '0')}`;
    const summon = { id, ...recordWithoutId };
    const dest = safeResolve(summonsDir, `${id}.json`);
    await atomicWriteJson(dest, summon);
    return summon;
  });
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readJsonBodyFallback(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

/**
 * Exported: POST /api/summon
 * Body: { agent, prompt, anchor: { textId, block, quote } | null, place }
 * Streams SSE events: delta { text }, then done { summon } or error { message }.
 */
export async function handleSummon(req, res, archiveDir, body) {
  let payload = body;
  if (payload === undefined) {
    try {
      payload = await readJsonBodyFallback(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON request body.' });
      return;
    }
  }

  if (!payload || typeof payload !== 'object') {
    sendJson(res, 400, { error: 'Request body must be a JSON object.' });
    return;
  }

  const agent = typeof payload.agent === 'string' ? payload.agent.trim().toLowerCase() : '';
  if (!AGENT_IDS.includes(agent)) {
    sendJson(res, 400, { error: 'Invalid agent. Expected claude, codex, or antigravity.' });
    return;
  }

  const rawPrompt = typeof payload.prompt === 'string' ? payload.prompt : '';
  if (!rawPrompt.trim()) {
    sendJson(res, 400, { error: 'Prompt must be a non-empty string.' });
    return;
  }

  const anchor = payload.anchor && typeof payload.anchor === 'object' ? payload.anchor : null;
  const place = typeof payload.place === 'string' ? payload.place : '';

  // Verify agent is installed before starting SSE.
  let probed = await probeAllAgents(false);
  let agentInfo = probed.find((a) => a.id === agent);
  if (!agentInfo || !agentInfo.installed || !agentInfo.bin) {
    // Re-probe once in case CLI was installed after startup.
    probed = await probeAllAgents(true);
    agentInfo = probed.find((a) => a.id === agent);
  }
  if (!agentInfo || !agentInfo.installed || !agentInfo.bin) {
    sendJson(res, 503, { error: `Agent ${agent} is not installed.` });
    return;
  }

  const resolvedArchiveDir = path.resolve(archiveDir);
  await ensureDir(resolvedArchiveDir);

  const context = await loadAnchorContext(resolvedArchiveDir, anchor);
  const fullPrompt = buildFullPrompt(resolvedArchiveDir, {
    prompt: rawPrompt,
    anchor,
    place,
    context,
  });

  const invocation = buildAgentInvocation(agent, agentInfo.bin, resolvedArchiveDir, fullPrompt);

  // Begin SSE response.
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let finished = false;
  let aborted = false;
  let timedOut = false;
  let cliError = null;
  let stderrBuf = '';

  const sendSse = (eventName, dataObj) => {
    if (aborted || res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`);
  };

  let child;
  try {
    child = spawn(invocation.executable, invocation.args, {
      cwd: resolvedArchiveDir,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    sendSse('error', { message: `Failed to start ${agent}: ${err?.message || err}` });
    res.end();
    return;
  }

  return new Promise((resolve) => {
    const parser = createStreamParser(
      agent,
      (deltaText) => {
        sendSse('delta', { text: deltaText });
      },
      (errMsg) => {
        if (!cliError) cliError = errMsg;
      }
    );

    let lineBuf = '';

    const onCloseClient = () => {
      if (!finished) {
        aborted = true;
        clearTimeout(timeoutId);
        killProcessTree(child);
        resolve();
      }
    };
    res.on('close', onCloseClient);

    const timeoutId = setTimeout(() => {
      if (finished || aborted) return;
      timedOut = true;
      killProcessTree(child);
    }, SUMMON_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      if (aborted) return;
      lineBuf += chunk.toString('utf8');
      let nlIdx;
      while ((nlIdx = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nlIdx);
        lineBuf = lineBuf.slice(nlIdx + 1);
        parser.handleLine(line);
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBuf.length < 8_192) {
        stderrBuf += chunk.toString('utf8');
      }
    });

    child.stdin.on('error', () => {
      // Ignore EPIPE if child exits before consuming stdin.
    });
    if (invocation.stdinText !== null && invocation.stdinText !== undefined) {
      child.stdin.end(invocation.stdinText, 'utf8');
    } else {
      child.stdin.end();
    }

    const failAndEnd = (message) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);
      res.off('close', onCloseClient);
      if (!aborted && !res.writableEnded) {
        sendSse('error', { message });
        res.end();
      }
      resolve();
    };

    child.on('error', (err) => {
      failAndEnd(`Failed to run ${agent}: ${err?.message || err}`);
    });

    child.on('close', async (code) => {
      if (finished || aborted) {
        resolve();
        return;
      }
      clearTimeout(timeoutId);

      if (lineBuf.trim()) {
        parser.handleLine(lineBuf);
        lineBuf = '';
      }

      if (timedOut) {
        failAndEnd(`Agent ${agent} timed out after ${SUMMON_TIMEOUT_MS / 1000} seconds.`);
        return;
      }

      const fullText = parser.getText().trim();
      if (!fullText) {
        const stderrLine = stderrBuf
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l && !l.toLowerCase().startsWith('warning:'));
        const msg =
          cliError ||
          stderrLine ||
          (code && code !== 0
            ? `Agent ${agent} exited with code ${code}.`
            : `Agent ${agent} returned an empty response.`);
        failAndEnd(msg);
        return;
      }

      if (code && code !== 0 && cliError) {
        failAndEnd(cliError);
        return;
      }

      try {
        const paragraphs = splitParagraphs(fullText);
        const summon = await saveSummonRecord(resolvedArchiveDir, {
          date: todayIso(),
          surface: normalizeSurface(place),
          agent,
          anchor: {
            ref: computeAnchorRef(anchor, place),
            quote: anchor && typeof anchor.quote === 'string' ? anchor.quote : '',
          },
          prompt: rawPrompt.trim(),
          response: paragraphs,
          followups: [],
          residue: {
            gloss: makeGloss(paragraphs),
            crossrefs: [],
            memory: [],
          },
        });

        finished = true;
        res.off('close', onCloseClient);
        if (!aborted && !res.writableEnded) {
          sendSse('done', { summon });
          res.end();
        }
        resolve();
      } catch (err) {
        failAndEnd(`Failed to save summon record: ${err?.message || err}`);
      }
    });
  });
}
