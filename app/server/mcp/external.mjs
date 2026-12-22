import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
} from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion } from '../memory/privacy.mjs';
import { evaluateAgentAccess } from '../notes/privacy.mjs';
import { AGENT_DISPLAY_NAME, resolveAgentBinary, listAgents } from '../agents/cli.mjs';
import { getMcpServerEntrypoint } from './setup.mjs';

const EXTERNAL_REL = ['privacy', 'external.json'];
const VALID_AGENTS = ['claude', 'codex', 'antigravity'];
const VALID_SCOPES = new Set(['projects', 'all']);
const SERVER_NAME = 'alexandria';

let customExecCli = null;

/**
 * Test hook to intercept `mcp add` / `mcp remove` CLI invocations without touching host CLI configs.
 * fn: async ({ agent, action, args, cwd, bin }) => { code, stdout, stderr }
 */
export function setExternalMcpExecHook(fn, { budgetMs = 15_000 } = {}) {
  CLI_BUDGET_MS = budgetMs;
  customExecCli = typeof fn === 'function' ? fn : null;
}

export function resetExternalMcpExecHook() {
  CLI_BUDGET_MS = 15_000;
  customExecCli = null;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeAgent(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (s === 'claude-code') return 'claude';
  return VALID_AGENTS.includes(s) ? s : null;
}

function realOrResolve(p) {
  const resolved = path.resolve(String(p));
  try {
    return fsSync.realpathSync.native ? fsSync.realpathSync.native(resolved) : fsSync.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function normalizeProjectPaths(projects) {
  if (!Array.isArray(projects)) return [];
  const seen = new Set();
  const out = [];
  const isWin = process.platform === 'win32';
  for (const raw of projects) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const resolved = path.resolve(raw.trim());
    const key = isWin ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

export function isPathWithinProject(candidateDir, projectDir) {
  if (!candidateDir || !projectDir) return false;
  const isWin = process.platform === 'win32';
  const cand = realOrResolve(candidateDir);
  const proj = realOrResolve(projectDir);
  const a = isWin ? cand.toLowerCase() : cand;
  const b = isWin ? proj.toLowerCase() : proj;
  if (a === b) return true;
  const rel = path.relative(b, a);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Check whether an external MCP process running in `cwd` is allowed to read this archive.
 */
export function evaluateExternalAccess(config, cwd = process.cwd()) {
  if (!config || config.enabled !== true) {
    return {
      allowed: false,
      code: 'external_access_off',
      reason: 'External agent access is switched off for this archive. Turn it on in Settings → Agents.',
    };
  }
  if (config.scope === 'all') {
    return { allowed: true, code: null, reason: null };
  }
  const projects = Array.isArray(config.projects) ? config.projects : [];
  if (projects.length === 0) {
    return {
      allowed: false,
      code: 'no_allowed_projects',
      reason: 'No project folders are allowed to read this archive yet. Add a project folder in Settings → Agents.',
    };
  }
  const matched = projects.find((proj) => isPathWithinProject(cwd, proj));
  if (!matched) {
    return {
      allowed: false,
      code: 'project_not_allowed',
      reason: 'This folder is not in the projects allowed to read this archive.',
    };
  }
  return { allowed: true, code: null, reason: null, matchedProject: matched };
}

function defaultExternalConfig() {
  return {
    enabled: false,
    scope: 'projects',
    projects: [],
    agents: {},
    updatedAt: null,
  };
}

function sanitizeConfig(raw) {
  const base = defaultExternalConfig();
  if (!raw || typeof raw !== 'object') return base;
  const scope = VALID_SCOPES.has(raw.scope) ? raw.scope : 'projects';
  const agents = {};
  if (raw.agents && typeof raw.agents === 'object') {
    for (const id of VALID_AGENTS) {
      const entry = raw.agents[id];
      if (!entry || typeof entry !== 'object') continue;
      agents[id] = {
        connected: Boolean(entry.connected),
        scope: VALID_SCOPES.has(entry.scope) ? entry.scope : scope,
        projects: normalizeProjectPaths(entry.projects),
        connectedAt: typeof entry.connectedAt === 'string' ? entry.connectedAt : null,
        ...(typeof entry.problem === 'string' && entry.problem ? { problem: entry.problem.slice(0, 500) } : {}),
      };
    }
  }
  return {
    enabled: raw.enabled === true,
    scope,
    projects: normalizeProjectPaths(raw.projects),
    agents,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

export async function getExternalMcpConfig(archiveDir) {
  const filePath = safeResolve(archiveDir, ...EXTERNAL_REL);
  const raw = await readJsonIfExists(filePath, null);
  return sanitizeConfig(raw);
}

/**
 * Synchronous config read for fast per-call checks inside stdio MCP server.
 */
export function getExternalMcpConfigSync(archiveDir) {
  try {
    const filePath = safeResolve(archiveDir, ...EXTERNAL_REL);
    const raw = JSON.parse(fsSync.readFileSync(filePath, 'utf8'));
    return sanitizeConfig(raw);
  } catch {
    return defaultExternalConfig();
  }
}

export async function setExternalMcpConfig(archiveDir, patch = {}, { validateProjects = false } = {}) {
  let normalizedPatchProjects = null;
  if (patch.projects !== undefined) {
    if (!Array.isArray(patch.projects)) {
      throw httpError(400, 'projects must be an array of folder paths.');
    }
    normalizedPatchProjects = normalizeProjectPaths(patch.projects);
    if (validateProjects) {
      await assertValidProjects(normalizedPatchProjects);
    }
  }
  return withArchiveLock(archiveDir, 'privacy', async () => {
    const filePath = safeResolve(archiveDir, ...EXTERNAL_REL);
    const current = sanitizeConfig(await readJsonIfExists(filePath, null));
    const next = { ...current };

    if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
    if (patch.scope !== undefined) {
      if (!VALID_SCOPES.has(patch.scope)) {
        throw httpError(400, 'scope must be "projects" or "all".');
      }
      next.scope = patch.scope;
    }
    if (normalizedPatchProjects !== null) {
      next.projects = normalizedPatchProjects;
    }
    if (patch.agents && typeof patch.agents === 'object') {
      next.agents = { ...next.agents };
      for (const [k, v] of Object.entries(patch.agents)) {
        const id = normalizeAgent(k);
        if (!id) continue;
        if (!v) delete next.agents[id];
        else next.agents[id] = {
          connected: Boolean(v.connected),
          scope: VALID_SCOPES.has(v.scope) ? v.scope : next.scope,
          projects: normalizeProjectPaths(v.projects),
          connectedAt: typeof v.connectedAt === 'string' ? v.connectedAt : null,
          ...(typeof v.problem === 'string' && v.problem ? { problem: v.problem.slice(0, 500) } : {}),
        };
      }
    }
    next.updatedAt = new Date().toISOString();

    await ensureDir(path.dirname(filePath));
    await atomicWriteJson(filePath, next);
    return next;
  });
}

// ---------- Stable installed-app launcher ----------

export function resolveStableLauncherDir({ platform = process.platform, env = process.env } = {}) {
  if (typeof env?.ALEXANDRIA_MCP_LAUNCHER_DIR === 'string' && env.ALEXANDRIA_MCP_LAUNCHER_DIR.trim()) {
    return path.resolve(env.ALEXANDRIA_MCP_LAUNCHER_DIR.trim());
  }
  if (platform === 'win32') {
    const base = env?.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Alexandria', 'bin');
  }
  if (platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Alexandria', 'bin');
  }
  const base = env?.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'alexandria', 'bin');
}

export function getStableLauncherPath(opts = {}) {
  const platform = opts.platform || process.platform;
  const dir = opts.launcherDir ? path.resolve(opts.launcherDir) : resolveStableLauncherDir(opts);
  return path.join(dir, platform === 'win32' ? 'alexandria-mcp.cmd' : 'alexandria-mcp');
}

function escapeCmdDoubleQuoted(str) {
  return String(str).replace(/"/g, '').replace(/%/g, '%%');
}

function quotePosixSingle(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

/**
 * Create or update the stable per-user launcher script that starts `server/mcp/server.mjs`
 * using Alexandria's own runtime (`ELECTRON_RUN_AS_NODE=1` when packaged, or current Node).
 * Calling this on app startup ensures CLI registrations survive app updates and work while
 * the desktop app is closed.
 */
export async function ensureStableMcpLauncher({
  launcherDir = null,
  nodeBin = process.execPath,
  entrypoint = getMcpServerEntrypoint(),
  platform = process.platform,
} = {}) {
  const launcherPath = getStableLauncherPath({ launcherDir, platform });
  await ensureDir(path.dirname(launcherPath));

  const resolvedBin = path.resolve(String(nodeBin));
  const resolvedEntry = path.resolve(String(entrypoint));

  let content;
  if (platform === 'win32') {
    // The code page belongs to the whole terminal, so it is only changed for a path that needs it.
    const needsUtf8 = /[^\x20-\x7e]/.test(resolvedBin + resolvedEntry);
    content = [
      '@echo off',
      ...(needsUtf8 ? ['chcp 65001 >nul'] : []),
      'setlocal',
      'set ELECTRON_RUN_AS_NODE=1',
      `"${escapeCmdDoubleQuoted(resolvedBin)}" "${escapeCmdDoubleQuoted(resolvedEntry)}" %*`,
      '',
    ].join('\r\n');
  } else {
    content = [
      '#!/bin/sh',
      'export ELECTRON_RUN_AS_NODE=1',
      `exec ${quotePosixSingle(resolvedBin)} ${quotePosixSingle(resolvedEntry)} "$@"`,
      '',
    ].join('\n');
  }

  await atomicWriteFile(launcherPath, content, 'utf8');
  if (platform !== 'win32') {
    await fs.chmod(launcherPath, 0o755).catch(() => {});
  }

  return {
    path: launcherPath,
    runtime: resolvedBin,
    entrypoint: resolvedEntry,
  };
}

/**
 * The installed app calls this when it starts, so what the CLIs were told to run points at the
 * version that is installed now. It never creates a launcher nobody asked for, and a run from the
 * source, a test or the portable app never takes over the one the installed app wrote.
 */
export async function refreshStableMcpLauncher({ launcherDir = null, packaged = false, env = process.env, ...rest } = {}) {
  if (!packaged || isPortableRun(env)) return null;
  try {
    await fs.access(getStableLauncherPath({ launcherDir }));
  } catch {
    return null;
  }
  return ensureStableMcpLauncher({ launcherDir, ...rest });
}

/** The portable app unpacks itself into a temporary folder that is gone when it closes. */
export function isPortableRun(env = process.env) {
  return Boolean(env?.PORTABLE_EXECUTABLE_DIR || env?.PORTABLE_EXECUTABLE_FILE);
}

// One small file beside the launcher for each archive that uses it, so the last one to be switched
// off can take the launcher away, and an archive that is still connected keeps it.
function launcherUsePath(archiveDir, launcherDir) {
  const real = realOrResolve(archiveDir);
  const key = process.platform === 'win32' ? real.toLowerCase() : real;
  const id = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  return path.join(path.dirname(getStableLauncherPath({ launcherDir })), `used-by-${id}.json`);
}

async function releaseLauncher(archiveDir, launcherDir = null) {
  const launcherPath = getStableLauncherPath({ launcherDir });
  const dir = path.dirname(launcherPath);
  await fs.rm(launcherUsePath(archiveDir, launcherDir), { force: true }).catch(() => {});
  const left = await fs.readdir(dir).catch(() => []);
  if (left.some((name) => /^used-by-.*\.json$/.test(name))) return;
  await fs.rm(launcherPath, { force: true }).catch(() => {});
  // Only folders that are empty now go: rmdir refuses the others.
  await fs.rmdir(dir).catch(() => {});
}

// ---------- One-line readable archive summary ----------

async function walkNoteTreeCounts(rootDir, exclusions) {
  let readableNotes = 0;
  let excludedNotes = 0;
  let excludedFolders = 0;

  async function walk(absDir, relPrefix) {
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      const full = path.join(absDir, ent.name);
      if (ent.isDirectory()) {
        const access = evaluateAgentAccess(exclusions, rel, { isFolder: true });
        if (!access.allowed) {
          // Still check if any explicit allow rule re-opens something inside
          const hasExplicitChildAllow = (exclusions.allow || []).some((a) => {
            const r = String(a?.ref || '').toLowerCase();
            const prefix = `note-folder:${rel.toLowerCase()}/`;
            const notePrefix = `note:${rel.toLowerCase()}/`;
            return r.startsWith(prefix) || r.startsWith(notePrefix);
          });
          if (!hasExplicitChildAllow) {
            excludedFolders += 1;
            continue;
          }
        }
        await walk(full, rel);
      } else if (ent.isFile() && /\.(md|txt|markdown|canvas)$/i.test(ent.name)) {
        const access = evaluateAgentAccess(exclusions, rel, { isFolder: false });
        if (access.allowed) readableNotes += 1;
        else excludedNotes += 1;
      }
    }
  }

  await walk(rootDir, '');
  return { readableNotes, excludedNotes, excludedFolders };
}

function plural(n, one, many = `${one}s`) {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/**
 * Count what becomes readable to external agents in one plain-English line,
 * strictly respecting `privacy/exclusions.json` without naming private items.
 */
export async function summarizeReadableArchive(archiveDir) {
  const exclusions = await getExclusions(archiveDir);
  const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(archiveDir) : null;

  let works = 0;
  let excludedBooks = 0;
  const booksDir = safeResolve(archiveDir, 'books');
  const bookDirs = await fs.readdir(booksDir, { withFileTypes: true }).catch(() => []);
  for (const ent of bookDirs) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const meta = await readJsonIfExists(path.join(booksDir, ent.name, 'meta.json'), null);
    const workId = (meta && typeof meta.id === 'string' && meta.id.trim()) ? meta.id.trim() : ent.name;
    const ex = matchExclusion(exclusions, workId, { workId, kind: 'work' }, archiveMap);
    if (ex) excludedBooks += 1;
    else works += 1;
  }

  let manuscripts = 0;
  let excludedManuscripts = 0;
  const msDir = safeResolve(archiveDir, 'manuscripts');
  const msDirs = await fs.readdir(msDir, { withFileTypes: true }).catch(() => []);
  for (const ent of msDirs) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const meta =
      (await readJsonIfExists(path.join(msDir, ent.name, 'manuscript.json'), null)) ||
      (await readJsonIfExists(path.join(msDir, ent.name, 'meta.json'), null));
    const msId = (meta && typeof meta.id === 'string' && meta.id.trim()) ? meta.id.trim() : ent.name;
    const ex = matchExclusion(exclusions, msId, { manuscriptId: msId, kind: 'manuscript' }, archiveMap);
    if (ex) excludedManuscripts += 1;
    else manuscripts += 1;
  }

  let marginalNotes = 0;
  let excludedMarginal = 0;
  const notesDir = safeResolve(archiveDir, 'notes');
  const noteFiles = await fs.readdir(notesDir).catch(() => []);
  for (const f of noteFiles) {
    if (!f.endsWith('.jsonl')) continue;
    const raw = await fs.readFile(path.join(notesDir, f), 'utf8').catch(() => '');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const a = JSON.parse(line);
        if (!a || !a.id) continue;
        const ex =
          matchExclusion(exclusions, a.id, { workId: a.workId, textId: a.textId, kind: 'note' }, archiveMap) ||
          (a.target ? matchExclusion(exclusions, a.target, { workId: a.workId, textId: a.textId }, archiveMap) : null);
        if (ex) excludedMarginal += 1;
        else marginalNotes += 1;
      } catch {}
    }
  }

  let memories = 0;
  let excludedMemories = 0;
  const memDir = safeResolve(archiveDir, 'memory', 'yours');
  const memFiles = await fs.readdir(memDir).catch(() => []);
  for (const f of memFiles) {
    if (!f.endsWith('.json') || f.startsWith('.')) continue;
    const id = f.slice(0, -5);
    const ex = matchExclusion(exclusions, id, { kind: 'memory' }, archiveMap);
    if (ex) excludedMemories += 1;
    else memories += 1;
  }

  const linkedRoot = safeResolve(archiveDir, 'memory', 'notes');
  const linked = await walkNoteTreeCounts(linkedRoot, exclusions);

  const totalNotes = marginalNotes + linked.readableNotes + memories;
  const parts = [];
  if (works > 0) parts.push(plural(works, 'book'));
  if (totalNotes > 0) parts.push(plural(totalNotes, 'note'));
  if (manuscripts > 0) parts.push(plural(manuscripts, 'draft'));

  const keptBack = [];
  if (linked.excludedFolders > 0) keptBack.push(plural(linked.excludedFolders, 'private folder'));
  if (excludedBooks > 0) keptBack.push(plural(excludedBooks, 'private book'));
  if (excludedManuscripts > 0) keptBack.push(plural(excludedManuscripts, 'private draft'));
  const otherPrivate = linked.excludedNotes + excludedMarginal + excludedMemories;
  if (otherPrivate > 0 && keptBack.length === 0) keptBack.push(plural(otherPrivate, 'private note'));

  const readableText = parts.length > 0 ? parts.join(', ') : 'Nothing readable yet';
  const summary = keptBack.length > 0
    ? `${readableText} (${keptBack.join(', ')} kept back)`
    : readableText;

  return {
    works,
    notes: marginalNotes,
    linkedNotes: linked.readableNotes,
    memories,
    manuscripts,
    excludedBooks,
    excludedFolders: linked.excludedFolders,
    excludedManuscripts,
    excludedNotes: linked.excludedNotes + excludedMarginal + excludedMemories,
    summary,
  };
}

// ---------- CLI-native `mcp add` and `mcp remove` ----------

function quoteShellArg(arg, platform = process.platform) {
  const s = String(arg);
  if (/^[a-zA-Z0-9_./:@\\-]+$/.test(s)) return s;
  if (platform === 'win32') return `"${s.replace(/"/g, '\\"')}"`;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

export function buildExternalCliArgs({
  agent,
  action,
  launcherPath,
  archiveDir,
  scope = 'projects',
  serverName = SERVER_NAME,
}) {
  const id = normalizeAgent(agent);
  if (!id) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  const safeName = /^[a-z0-9_-]+$/i.test(serverName) ? serverName : SERVER_NAME;
  const resolvedArchive = path.resolve(archiveDir);
  const resolvedLauncher = path.resolve(launcherPath);

  if (action === 'add') {
    const serverCmd = [resolvedLauncher, '--archive', resolvedArchive, '--agent', id, '--external'];
    if (id === 'claude') {
      const claudeScope = scope === 'all' ? 'user' : 'local';
      return ['mcp', 'add', '-s', claudeScope, safeName, '--', ...serverCmd];
    }
    if (id === 'codex') {
      return ['mcp', 'add', safeName, '--', ...serverCmd];
    }
    if (id === 'antigravity') {
      return ['mcp', 'add', safeName, '--', ...serverCmd];
    }
  }

  if (action === 'remove') {
    if (id === 'claude') {
      const claudeScope = scope === 'all' ? 'user' : 'local';
      return ['mcp', 'remove', '-s', claudeScope, safeName];
    }
    if (id === 'codex') {
      return ['mcp', 'remove', safeName];
    }
    if (id === 'antigravity') {
      return ['mcp', 'remove', safeName];
    }
  }

  throw httpError(400, `Unsupported action "${action}".`);
}

function runCliCommand(bin, args, { cwd = os.tmpdir(), timeoutMs = 15_000 } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const env = { ...process.env };
    if (process.versions?.electron && bin.executable && path.resolve(bin.executable).toLowerCase() === path.resolve(process.execPath).toLowerCase()) {
      env.ELECTRON_RUN_AS_NODE = '1';
    }

    let child;
    try {
      child = spawn(bin.executable, [...(bin.prefixArgs || []), ...args], {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: String(err?.message || err) });
      return;
    }

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      if (!settled) {
        settled = true;
        resolve({ code: -1, timedOut: true, stdout, stderr });
      }
    }, timeoutMs);
    timer.unref();

    child.stdout.on('data', (c) => { if (stdout.length < 16_384) stdout += c.toString('utf8'); });
    child.stderr.on('data', (c) => { if (stderr.length < 16_384) stderr += c.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String(err?.message || err) });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function execAgentMcpCli(agent, action, args, cwd, deadline = Date.now() + CLI_BUDGET_MS) {
  const name = AGENT_DISPLAY_NAME[agent] || agent;
  const late = { code: -1, timedOut: true, stdout: '', stderr: `${name} did not answer in time. Try again.` };
  const left = deadline - Date.now();
  if (left <= 0) return { ...late, timedOut: false };
  if (customExecCli) {
    let timer;
    const slow = new Promise((resolve) => { timer = setTimeout(() => resolve(late), left); });
    return Promise.race([customExecCli({ agent, action, args, cwd }), slow]).finally(() => clearTimeout(timer));
  }
  const bin = await resolveAgentBinary(agent);
  if (!bin) {
    throw httpError(503, `${name} is not installed on this computer.`);
  }
  const res = await runCliCommand(bin, args, { cwd, timeoutMs: left });
  return res.timedOut ? late : res;
}

function formatCopyableCommand(agent, args, platform = process.platform) {
  const cli = agent === 'antigravity' ? 'agy' : agent;
  return [cli, ...args.map((a) => quoteShellArg(a, platform))].join(' ');
}

/**
 * Validate that every project path in `projects` exists and is a directory on disk.
 */
async function assertValidProjects(projects) {
  for (const p of projects) {
    let st;
    try {
      st = await fs.stat(p);
    } catch {
      throw httpError(400, `Project folder does not exist: ${p}`);
    }
    if (!st.isDirectory()) {
      throw httpError(400, `Project path is not a folder: ${p}`);
    }
  }
}

// What a person waits for: 15 seconds for a CLI to answer, and 5 to take back what was half done.
let CLI_BUDGET_MS = 15_000;
const UNDO_BUDGET_MS = 5_000;

const agentQueues = new Map();
const launcherUsers = new Map();

function archiveKey(archiveDir) {
  const real = realOrResolve(archiveDir);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * One change at a time for each agent, so switching off waits for a connection that is being made and
 * then removes it. Different agents do not wait for each other. When the last change is through and no
 * agent is connected, the launcher goes.
 */
function changeAgent(archiveDir, agent, launcherDir, fn) {
  const archive = archiveKey(archiveDir);
  const key = `${archive}::${agent}`;
  launcherUsers.set(archive, (launcherUsers.get(archive) || 0) + 1);
  const run = async () => {
    try {
      return await fn();
    } finally {
      const left = launcherUsers.get(archive) - 1;
      if (left > 0) launcherUsers.set(archive, left);
      else {
        launcherUsers.delete(archive);
        const now = await getExternalMcpConfig(archiveDir);
        if (!launcherUsers.has(archive) && !VALID_AGENTS.some((id) => now.agents[id]?.connected)) {
          await releaseLauncher(archiveDir, launcherDir);
        }
      }
    }
  };
  const next = (agentQueues.get(key) || Promise.resolve()).then(run, run);
  const settled = next.catch(() => {});
  agentQueues.set(key, settled);
  void settled.then(() => { if (agentQueues.get(key) === settled) agentQueues.delete(key); });
  return next;
}

const saidByCli = (res) => String(res?.stderr || res?.stdout || res?.message || '').trim();

/** Another archive that is connected to this CLI in the same place would be overwritten in silence. */
async function connectedElsewhere(archiveDir, agent, scope, projects, launcherDir) {
  const dir = path.dirname(getStableLauncherPath({ launcherDir }));
  const own = path.basename(launcherUsePath(archiveDir, launcherDir));
  for (const name of await fs.readdir(dir).catch(() => [])) {
    if (!/^used-by-.*\.json$/.test(name) || name === own) continue;
    const other = (await readJsonIfExists(path.join(dir, name), null).catch(() => null))?.archive;
    if (typeof other !== 'string') continue;
    const reg = (await getExternalMcpConfig(other).catch(() => null))?.agents[agent];
    if (!reg?.connected) continue;
    // Claude Code keeps one entry for each folder and one for all; the others keep a single one.
    if (agent !== 'claude') return true;
    if (scope === reg.scope && (scope === 'all' || projects.some((p) => reg.projects.includes(p)))) return true;
  }
  return false;
}

/**
 * Connect one installed agent CLI to this archive using its own `mcp add` command.
 * Defaults to project-scoped access (`scope: 'projects'`).
 */
export async function connectExternalAgent(archiveDir, rawAgent, opts = {}) {
  const agent = normalizeAgent(rawAgent);
  if (!agent) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  return changeAgent(archiveDir, agent, opts.launcherDir || null, () => connectNow(archiveDir, agent, opts));
}

async function connectNow(archiveDir, agent, { scope = undefined, projects = undefined, launcherDir = null, onlyIfOn = false } = {}) {
  const current = await getExternalMcpConfig(archiveDir);
  if (onlyIfOn && !current.enabled) return { config: current, launcher: null };
  const nextScope = scope !== undefined ? scope : current.scope;
  if (!VALID_SCOPES.has(nextScope)) {
    throw httpError(400, 'scope must be "projects" or "all".');
  }
  const nextProjects = projects !== undefined ? normalizeProjectPaths(projects) : current.projects;
  if (nextScope === 'projects') {
    if (nextProjects.length === 0) {
      throw httpError(400, 'Choose at least one project folder, or switch scope to all projects.');
    }
    await assertValidProjects(nextProjects);
  }

  if (isPortableRun()) {
    throw httpError(409, 'The portable app cannot be reached when it is closed. Install Alexandria to use your archive in other agents.');
  }
  const name = AGENT_DISPLAY_NAME[agent] || agent;
  if (await connectedElsewhere(archiveDir, agent, nextScope, nextProjects, launcherDir)) {
    throw httpError(409, `${name} is connected to another archive. Disconnect it there first.`);
  }

  const launcher = await ensureStableMcpLauncher({ launcherDir });
  await atomicWriteJson(launcherUsePath(archiveDir, launcherDir), { archive: path.resolve(archiveDir) });

  // Switched on before the CLI is told and never after, so an Off pressed meanwhile stays off.
  await setExternalMcpConfig(archiveDir, { enabled: true, scope: nextScope, projects: nextProjects });

  const deadline = Date.now() + CLI_BUDGET_MS;
  const cli = (action, cwd, until = deadline) => execAgentMcpCli(agent, action, buildExternalCliArgs({
    agent, action, launcherPath: launcher.path, archiveDir, scope: nextScope,
  }), cwd, until).catch((err) => err);

  // If previously connected under a different scope or project list, clean up stale entries first.
  if (current.agents[agent]?.connected) {
    const { warnings } = await disconnectNow(archiveDir, agent, { deadline });
    if (warnings.length > 0) throw httpError(502, warnings[0].text);
  }

  const places = agent === 'claude' && nextScope === 'projects' ? nextProjects : [os.tmpdir()];
  const done = [];
  for (const cwd of places) {
    let res = await cli('add', cwd);
    if (agent === 'claude' && res.code !== 0 && /already exists/i.test(saidByCli(res))) {
      // The command Settings once offered to copy left an entry of the same name, without any limits.
      const old = saidByCli(await execAgentMcpCli(agent, 'get', ['mcp', 'get', SERVER_NAME], cwd, deadline).catch((err) => err));
      if (/server[\\/]mcp[\\/]server\.mjs/.test(old) || /alexandria-mcp/.test(old)) {
        const gone = await cli('remove', cwd);
        res = gone.code === 0 ? await cli('add', cwd) : gone;
      } else {
        res = { code: 1, stderr: `${name} already has another entry named "${SERVER_NAME}". Remove it there, then connect again.` };
      }
    }
    if (res.code === 0) {
      done.push(cwd);
      continue;
    }
    // One that was cut off may have written its entry all the same.
    if (res.timedOut) done.push(cwd);
    const until = Date.now() + UNDO_BUDGET_MS;
    for (const at of done) await cli('remove', at, until);
    if (!current.enabled) await setExternalMcpConfig(archiveDir, { enabled: false });
    if (res.statusCode) throw res;
    throw httpError(502, saidByCli(res) || `${name} did not take the archive.`);
  }

  const updated = await setExternalMcpConfig(archiveDir, {
    agents: {
      [agent]: {
        connected: true,
        scope: nextScope,
        projects: nextScope === 'projects' ? nextProjects : [],
        connectedAt: new Date().toISOString(),
      },
    },
  });
  return { config: updated, launcher };
}

/**
 * Remove Alexandria from one CLI using its own `mcp remove` command, leaving nothing behind.
 * A CLI that refuses stays listed as connected, with its reason, so it can be tried again.
 */
export async function disconnectExternalAgent(archiveDir, rawAgent, { launcherDir = null } = {}) {
  const agent = normalizeAgent(rawAgent);
  if (!agent) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  return changeAgent(archiveDir, agent, launcherDir, () => disconnectNow(archiveDir, agent));
}

async function disconnectNow(archiveDir, agent, { deadline = Date.now() + CLI_BUDGET_MS } = {}) {
  const current = await getExternalMcpConfig(archiveDir);
  const prev = current.agents[agent];
  const prevScope = prev?.scope || current.scope || 'projects';
  const prevProjects = prev?.projects?.length ? prev.projects : current.projects;

  const said = [];
  // Claude Code keeps an entry by folder and only removes it from inside that folder.
  const places = agent === 'claude' && prevScope === 'projects'
    ? prevProjects.filter((proj) => fsSync.existsSync(proj))
    : [os.tmpdir()];
  const args = buildExternalCliArgs({ agent, action: 'remove', launcherPath: getStableLauncherPath(), archiveDir, scope: prevScope });
  for (const cwd of places) {
    const res = await execAgentMcpCli(agent, 'remove', args, cwd, deadline).catch((err) => err);
    if (res.code === 0 || res.statusCode === 503) continue;
    const text = saidByCli(res) || `${AGENT_DISPLAY_NAME[agent] || agent} did not let go of the archive.`;
    if (!/not found|does not exist|no mcp server/i.test(text)) said.push(text);
  }

  const problem = said[0] || null;
  const updated = await setExternalMcpConfig(archiveDir, {
    agents: { [agent]: problem && prev ? { ...prev, problem } : null },
  });
  return { config: updated, warnings: said.map((text) => ({ agent, text })) };
}

/**
 * Switch external MCP access off for this archive and remove every CLI registration we added.
 */
export async function disableExternalMcp(archiveDir, { launcherDir = null } = {}) {
  // Write enabled: false FIRST so any active external process is cut off immediately.
  await setExternalMcpConfig(archiveDir, { enabled: false });

  const disconnected = [];
  const warnings = [];
  await Promise.all(VALID_AGENTS.map((id) => changeAgent(archiveDir, id, launcherDir, async () => {
    const reg = (await getExternalMcpConfig(archiveDir)).agents[id];
    if (!reg) return;
    if (!reg.connected) {
      await setExternalMcpConfig(archiveDir, { agents: { [id]: null } });
      return;
    }
    const res = await disconnectNow(archiveDir, id);
    if (res.warnings.length) warnings.push(...res.warnings);
    else disconnected.push(id);
  })));
  const config = await getExternalMcpConfig(archiveDir);
  return { config, disconnected, warnings };
}

/**
 * After the person changes the projects or the scope, the CLIs that are connected are told again,
 * so a project that was taken off the list has nothing left in it.
 */
export async function reconnectExternalAgents(archiveDir) {
  const config = await getExternalMcpConfig(archiveDir);
  const warnings = [];
  if (!config.enabled) return { warnings };
  await Promise.all(VALID_AGENTS.map(async (id) => {
    const reg = config.agents[id];
    if (!reg?.connected) return;
    const same = reg.scope === config.scope &&
      (config.scope === 'all' || JSON.stringify(reg.projects) === JSON.stringify(config.projects));
    if (same) return;
    try {
      if (config.scope === 'projects' && config.projects.length === 0) {
        warnings.push(...(await disconnectExternalAgent(archiveDir, id)).warnings);
      } else {
        await connectExternalAgent(archiveDir, id, { onlyIfOn: true });
      }
    } catch (err) {
      const text = err?.message || String(err);
      warnings.push({ agent: id, text });
      const now = (await getExternalMcpConfig(archiveDir)).agents[id];
      await setExternalMcpConfig(archiveDir, { agents: { [id]: { ...(now || { ...reg, connected: false }), problem: text } } });
    }
  }));
  return { warnings };
}

/**
 * Full status payload for `GET /api/mcp/external` (consumed by Settings → Agents).
 */
export async function getExternalMcpStatus(archiveDir, { launcherDir = null } = {}) {
  const [config, readable, detected] = await Promise.all([
    getExternalMcpConfig(archiveDir),
    summarizeReadableArchive(archiveDir),
    listAgents(archiveDir).catch(() => VALID_AGENTS.map((id) => ({ id, installed: false, version: null }))),
  ]);
  const launcherPath = getStableLauncherPath({ launcherDir });

  const agents = VALID_AGENTS.map((id) => {
    const info = detected.find((a) => a.id === id) || { id, installed: false, version: null };
    const reg = config.agents[id] || null;
    const addArgs = buildExternalCliArgs({
      agent: id,
      action: 'add',
      launcherPath,
      archiveDir,
      scope: config.scope,
    });
    const removeArgs = buildExternalCliArgs({
      agent: id,
      action: 'remove',
      launcherPath,
      archiveDir,
      scope: reg?.scope || config.scope,
    });
    return {
      id,
      installed: Boolean(info.installed),
      version: info.version || null,
      connected: Boolean(reg?.connected && config.enabled),
      leftBehind: Boolean(reg?.connected && !config.enabled),
      problem: reg?.problem || null,
      scope: reg?.scope || config.scope,
      projects: reg?.projects || [],
      connectedAt: reg?.connectedAt || null,
      command: formatCopyableCommand(id, addArgs),
      removeCommand: formatCopyableCommand(id, removeArgs),
    };
  });

  return {
    enabled: config.enabled,
    scope: config.scope,
    projects: config.projects,
    updatedAt: config.updatedAt,
    readable,
    available: !isPortableRun(),
    launcher: {
      path: launcherPath,
      runtime: path.resolve(process.execPath),
      entrypoint: getMcpServerEntrypoint(),
    },
    agents,
  };
}
