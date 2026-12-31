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
import { withArchiveIndex } from '../archive.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { entriesAsked, entriesForRules, footnotesBesideRules, exclusionsForAgents, listOutbound, matchExclusion, passageRule } from '../memory/privacy.mjs';
import { evaluateAgentAccess } from '../notes/privacy.mjs';
import { sameName } from '../notes/same-name.mjs';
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

/** A folder as people write it down: in quotation marks, as Windows copies a path, or from their home. */
function writtenPath(raw) {
  const bare = raw.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  return /^~(?=[\\/]|$)/.test(bare) ? path.join(os.homedir(), bare.slice(1)) : bare;
}

/** Half a path would be looked for from the folder this program happens to run in. */
function assertWholePaths(projects) {
  for (const raw of Array.isArray(projects) ? projects : []) {
    if (typeof raw === 'string' && raw.trim() && !path.isAbsolute(writtenPath(raw))) throw httpError(400, `Write the whole path of the folder: ${raw.trim()}`);
  }
}

export function normalizeProjectPaths(projects) {
  if (!Array.isArray(projects)) return [];
  const seen = new Set();
  const out = [];
  const isWin = process.platform === 'win32';
  for (const raw of projects) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const resolved = path.resolve(writtenPath(raw));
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
 * Check whether an agent running in `cwd` outside the app may read this archive. Every agent has limits
 * of its own, so what one of them is given never changes what another may read.
 */
export function evaluateExternalAccess(config, cwd = process.cwd(), agent = null) {
  if (!config || config.enabled !== true) {
    return {
      allowed: false,
      code: 'external_access_off',
      reason: 'External agent access is switched off for this archive. Turn it on in Settings → Agents.',
    };
  }
  const reg = config.agents?.[agent];
  if (!reg?.connected) {
    return {
      allowed: false,
      code: 'agent_not_connected',
      reason: `${AGENT_DISPLAY_NAME[agent] || 'This agent'} is not connected to this archive. Connect it in Settings → Agents.`,
    };
  }
  if (reg.scope === 'all') {
    return { allowed: true, code: null, reason: null };
  }
  const projects = Array.isArray(reg.projects) ? reg.projects : [];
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

/** Where an agent's CLI keeps an entry: Claude Code one for each folder, the others a single one (''). */
const EVERYWHERE = '';
const placesFor = (agent, scope, projects) => (agent === 'claude' && scope === 'projects' ? projects : [EVERYWHERE]);
/** Two ways to write one folder: Windows does not tell capitals from small letters. */
const sameFolder = (a, b) => a === b || (process.platform === 'win32' && a.toLowerCase() === b.toLowerCase());

/**
 * What is known of one agent. `connected`: it may read, within scope and projects. `places`: where its CLI
 * has an entry of ours, written down before the CLI is told, so one that was cut off is not forgotten.
 * `byHand`: the person enters it with the command Settings shows, because the CLI could not be told from here,
 * and `enter` says in which of the places it is not known to have worked yet.
 */
function sanitizeAgent(id, entry, fallbackScope) {
  const scope = VALID_SCOPES.has(entry.scope) ? entry.scope : fallbackScope;
  const projects = normalizeProjectPaths(entry.projects);
  const places = Array.isArray(entry.places)
    ? [...(entry.places.includes(EVERYWHERE) ? [EVERYWHERE] : []), ...normalizeProjectPaths(entry.places)]
    : (entry.connected ? placesFor(id, scope, projects) : []);
  return {
    connected: Boolean(entry.connected),
    scope,
    projects,
    places,
    connectedAt: typeof entry.connectedAt === 'string' ? entry.connectedAt : null,
    ...(entry.byHand === true ? { byHand: true, enter: Array.isArray(entry.enter) ? places.filter((p) => entry.enter.includes(p)) : places } : {}),
    ...(typeof entry.problem === 'string' && entry.problem ? { problem: entry.problem.slice(0, 500) } : {}),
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
      if (entry && typeof entry === 'object') agents[id] = sanitizeAgent(id, entry, scope);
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

/**
 * What a change of the limits makes of one agent's own. Only what was named changes: a new list of projects
 * lets nobody out of them, and an agent that is already kept to projects keeps its own when none are named.
 */
function limitsAfter(reg, patch, shared) {
  const scope = patch.scope ?? reg.scope;
  if (scope === 'all') return { scope, projects: [] };
  const own = reg.scope === 'projects' && patch.projects === undefined;
  return { scope, projects: own ? reg.projects : shared.projects };
}

/** limitsFor: the agents for which the person changed the limits themselves. They hold from this moment, also for one that is remembered but not connected. */
export async function setExternalMcpConfig(archiveDir, patch = {}, { validateProjects = false, limitsFor = [] } = {}) {
  let normalizedPatchProjects = null;
  if (patch.projects !== undefined) {
    if (!Array.isArray(patch.projects)) {
      throw httpError(400, 'projects must be an array of folder paths.');
    }
    if (validateProjects) assertWholePaths(patch.projects);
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
        else next.agents[id] = sanitizeAgent(id, v, next.scope);
      }
    }
    if (limitsFor.length) {
      next.agents = Object.fromEntries(Object.entries(next.agents).map(([id, reg]) => [id, limitsFor.includes(id)
        ? { ...reg, ...limitsAfter(reg, patch, next) }
        : reg]));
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
            const r = sameName(String(a?.ref || ''));
            const prefix = sameName(`note-folder:${rel}/`);
            const notePrefix = sameName(`note:${rel}/`);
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
  const exclusions = await exclusionsForAgents(archiveDir);
  // Counted from the index: opening every chapter takes seconds at 500 books. What an agent may read is
  // decided elsewhere, from the files themselves.
  const { entries, archiveMap } = await withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const texts = exclusions.items.length ? idx.db.prepare('SELECT id, work_id FROM texts').all() : [];
    return {
      entries: idx.db.prepare('SELECT id, rel_path FROM memories').all(),
      archiveMap: exclusions.items.length ? {
        textToWork: new Map(texts.map((t) => [t.id, t.work_id])),
        annotationToWork: new Map(),
        footnoteToBlock: new Map(await footnotesBesideRules(exclusions, (ids) => idx.getTextsByIds(ids))),
        knownWorks: new Set(idx.db.prepare('SELECT id FROM works').all().map((w) => w.id)),
        entries: await entriesForRules(archiveDir, exclusions),
      } : null,
    };
  });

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
          passageRule(a, id => matchExclusion(exclusions, id, { workId: a.workId, textId: a.textId }, archiveMap));
        if (ex) excludedMarginal += 1;
        else marginalNotes += 1;
      } catch {}
    }
  }

  // The person's own entries, as the archive reads them.
  let memories = 0;
  let excludedMemories = 0;
  const asked = entriesAsked(exclusions, archiveMap);
  for (const m of entries) {
    const { id, hit } = asked(m.rel_path, m.id);
    if (!id || hit) excludedMemories += 1;
    else memories += 1;
  }

  const linkedRoot = safeResolve(archiveDir, 'memory', 'notes');
  const linked = await walkNoteTreeCounts(linkedRoot, exclusions);

  const totalNotes = marginalNotes + linked.readableNotes;
  const parts = [];
  if (works > 0) parts.push(plural(works, 'book'));
  if (totalNotes > 0) parts.push(plural(totalNotes, 'note'));
  if (memories > 0) parts.push(plural(memories, 'journal entry', 'journal entries'));
  if (manuscripts > 0) parts.push(plural(manuscripts, 'draft'));

  const keptBack = [];
  if (linked.excludedFolders > 0) keptBack.push(plural(linked.excludedFolders, 'private folder'));
  if (excludedBooks > 0) keptBack.push(plural(excludedBooks, 'private book'));
  if (excludedManuscripts > 0) keptBack.push(plural(excludedManuscripts, 'private draft'));
  if (keptBack.length === 0) {
    const privateNotes = linked.excludedNotes + excludedMarginal;
    if (privateNotes > 0) keptBack.push(plural(privateNotes, 'private note'));
    if (excludedMemories > 0) keptBack.push(plural(excludedMemories, 'private journal entry', 'private journal entries'));
  }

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
  // PowerShell keeps a bare -- for itself when the CLI is a script, as npm installs them.
  return [cli, ...args.map((a) => (a === '--' && platform === 'win32' ? '"--"' : quoteShellArg(a, platform)))].join(' ');
}

/** What the person runs themselves where a CLI could not be told: for the entry of a folder, from inside it. */
function commandByHand(agent, action, place, { launcherPath, archiveDir }) {
  const args = buildExternalCliArgs({ agent, action, launcherPath, archiveDir, scope: place === EVERYWHERE ? 'all' : 'projects' });
  const command = formatCopyableCommand(agent, args);
  // cd does not change the drive in the older of the two Windows terminals; pushd does in both.
  return place === EVERYWHERE ? command : `${process.platform === 'win32' ? 'pushd' : 'cd'} ${quoteShellArg(place)}\n${command}`;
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

// What a person waits for: 15 seconds for a CLI to answer, and 5 to take back what was half done. Claude
// Code is told once for each folder, one after the other, and has a little more for every further one.
let CLI_BUDGET_MS = 15_000;
const UNDO_BUDGET_MS = 5_000;
const NEXT_PLACE_MS = 3_000;
const until = (budget, places) => Date.now() + budget + Math.max(0, places - 1) * NEXT_PLACE_MS;
const cwdOf = (place) => place || os.tmpdir();

const agentQueues = new Map();
const launcherUsers = new Map();
/** Archives that a connection still being made has switched on. If nobody is connected in the end, it goes off again. */
const onForConnecting = new Set();
/** What each agent is being told at this moment: { to: 'all' | 'projects' | 'off', projects }. A page that is opened meanwhile shows it. */
const telling = new Map();

function archiveKey(archiveDir) {
  const real = realOrResolve(archiveDir);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * One change at a time for each agent, so switching off waits for a connection that is being made and
 * then removes it. Different agents do not wait for each other. When the last change is through and no
 * agent is connected, the launcher goes, and what only a failed connection had switched on is off again.
 */
function changeAgent(archiveDir, agent, launcherDir, fn, what = null) {
  const archive = archiveKey(archiveDir);
  const key = `${archive}::${agent}`;
  launcherUsers.set(archive, (launcherUsers.get(archive) || 0) + 1);
  if (what) telling.set(key, what);
  const run = async () => {
    try {
      return await fn();
    } finally {
      if (telling.get(key) === what) telling.delete(key);
      const left = launcherUsers.get(archive) - 1;
      if (left > 0) launcherUsers.set(archive, left);
      else {
        launcherUsers.delete(archive);
        const now = await getExternalMcpConfig(archiveDir);
        if (!launcherUsers.has(archive) && onForConnecting.delete(archive) && now.enabled && !VALID_AGENTS.some((id) => now.agents[id]?.connected)) {
          await setExternalMcpConfig(archiveDir, { enabled: false });
        }
        if (!launcherUsers.has(archive) && !VALID_AGENTS.some((id) => now.agents[id]?.places.length)) {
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

/** What stands under our name in this place, as the agent's own program tells it: { code: 0, entry }, '' without one
    and where the answer cannot be read, or how it failed. */
async function entryNow(agent, place, deadline) {
  const res = await execAgentMcpCli(agent, 'get', agent === 'antigravity' ? ['mcp', 'list'] : ['mcp', 'get', SERVER_NAME], cwdOf(place), deadline).catch((err) => err);
  if (res.code !== 0) return /no mcp server/i.test(saidByCli(res)) ? { code: 0, entry: '' } : res;
  const said = String(res.stdout || '');
  // Claude Code tells of the nearest one. One that stands in another of its lists is not in the way here.
  const scope = agent === 'claude' && /^\s*scope:\s*(local|user|project)\b/im.exec(said)?.[1].toLowerCase();
  if (scope && scope !== (place === EVERYWHERE ? 'user' : 'local')) return { code: 0, entry: '' };
  return { code: 0, entry: agent === 'antigravity' ? said.split(/\r?\n/).find((line) => line.split(/\s/)[0] === SERVER_NAME) || '' : /^\s*(command|url):/im.test(said) ? said.trim() : '' };
}
/** One of ours: from Settings, or made with the command Settings once offered to copy. */
const isOurs = (entry) => /server[\\/]mcp[\\/]server\.mjs|alexandria-mcp/.test(entry);

/**
 * The person changed the limits: they hold at once for whoever is written down, and for an agent that is just
 * being connected or taken off as soon as that has ended, well or badly. Then the CLIs are told where their entries belong now.
 */
export async function changeExternalLimits(archiveDir, patch, { validateProjects = true } = {}) {
  const limits = Object.fromEntries(['scope', 'projects'].filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
  const changed = Object.keys(limits).length > 0;
  if (patch.enabled !== undefined) onForConnecting.delete(archiveKey(archiveDir));
  const atWork = () => VALID_AGENTS.filter((id) => agentQueues.has(`${archiveKey(archiveDir)}::${id}`));
  const before = atWork();
  await setExternalMcpConfig(archiveDir, patch, { validateProjects: validateProjects && limits.projects !== undefined, limitsFor: changed ? VALID_AGENTS : [] });
  // What was at work meanwhile writes down the limits it began with: these come after it, whatever came of it.
  if (changed) await Promise.all([...new Set([...before, ...atWork()])].map((id) => changeAgent(archiveDir, id, null, async () => {
    const reg = (await getExternalMcpConfig(archiveDir)).agents[id];
    if (reg) await setExternalMcpConfig(archiveDir, limits, { limitsFor: [id] });
  })));
  return reconnectExternalAgents(archiveDir);
}

/** Another archive that is connected to this CLI in the same place would be overwritten in silence. */
async function connectedElsewhere(archiveDir, agent, scope, projects, launcherDir) {
  const dir = path.dirname(getStableLauncherPath({ launcherDir }));
  const own = path.basename(launcherUsePath(archiveDir, launcherDir));
  for (const name of await fs.readdir(dir).catch(() => [])) {
    if (!/^used-by-.*\.json$/.test(name) || name === own) continue;
    const other = (await readJsonIfExists(path.join(dir, name), null).catch(() => null))?.archive;
    if (typeof other !== 'string') continue;
    const reg = (await getExternalMcpConfig(other).catch(() => null))?.agents[agent];
    if (reg && placesFor(agent, scope, projects).some((p) => reg.places.some((q) => sameFolder(p, q)))) return true;
  }
  return false;
}

/**
 * Which entry an agent in `cwd` came in by, while the person enters them: the nearest of the folders, or the one for
 * everywhere (''). Written down with each call, it shows which of the commands have been run. Null when nobody waits for it.
 */
export function enteredBy(config, agent, cwd) {
  const reg = config?.agents?.[agent];
  if (!reg?.byHand || !reg.enter.length) return null;
  return reg.places.filter((p) => p && isPathWithinProject(cwd, p)).sort((a, b) => b.length - a.length)[0] ?? EVERYWHERE;
}

/** The places that still wait for the person's command: not one from which the agent has asked for something since. */
async function notEntered(archiveDir, agent, reg) {
  if (!reg?.connected || !reg.byHand) return [];
  const waits = [];
  for (const place of reg.enter) {
    const [last] = await listOutbound(archiveDir, { agent, source: 'external-mcp', folder: place, limit: 1 });
    if (!(last?.at > reg.connectedAt)) waits.push(place);
  }
  return waits;
}

/**
 * Connect one installed agent CLI to this archive using its own `mcp add` command.
 * Defaults to project-scoped access (`scope: 'projects'`).
 */
export async function connectExternalAgent(archiveDir, rawAgent, opts = {}) {
  const agent = normalizeAgent(rawAgent);
  if (!agent) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  return changeAgent(archiveDir, agent, opts.launcherDir || null, () => connectNow(archiveDir, agent, opts), { to: opts.scope || 'projects', projects: normalizeProjectPaths(opts.projects) });
}

async function connectNow(archiveDir, agent, { scope = undefined, projects = undefined, byHand = undefined, launcherDir = null } = {}) {
  const current = await getExternalMcpConfig(archiveDir);
  const own = current.agents[agent];
  // One that was entered by hand stays so until it is switched off: its CLI cannot be told from here.
  const hand = byHand ?? Boolean(own?.connected && own.byHand);
  const asked = projects !== undefined;
  if (own && projects === undefined && (scope === undefined || scope === own.scope)) {
    // Connected once more without a word about limits, it keeps its own, also when the last try failed.
    scope = own.scope;
    projects = own.scope === 'projects' ? own.projects : undefined;
  }
  // Named projects without a scope mean those projects, whatever another agent was given before.
  const nextScope = scope !== undefined ? scope : (projects !== undefined ? 'projects' : current.scope);
  if (!VALID_SCOPES.has(nextScope)) {
    throw httpError(400, 'scope must be "projects" or "all".');
  }
  if (nextScope === 'projects') assertWholePaths(projects);
  // A folder it has already keeps the spelling it has.
  const nextProjects = (projects !== undefined ? normalizeProjectPaths(projects) : current.projects)
    .map((p) => [...(own?.projects || []), ...(own?.places || [])].find((q) => sameFolder(p, q)) ?? p);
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

  // Switched on before the CLI is told and never after, so an Off pressed meanwhile stays off. It lets
  // nobody in yet: an agent may read once it is written down as connected, and only within its own limits.
  if (!current.enabled) onForConnecting.add(archiveKey(archiveDir));
  await setExternalMcpConfig(archiveDir, { enabled: true });
  const limits = { scope: nextScope, projects: nextScope === 'projects' ? nextProjects : [] };
  let warnings = [];
  const writeDown = (placed, more) => setExternalMcpConfig(archiveDir, {
    agents: { [agent]: { connected: false, ...limits, places: placed, connectedAt: null, ...more } },
  });

  const places = placesFor(agent, nextScope, nextProjects);
  const others = VALID_AGENTS.some((id) => id !== agent && current.agents[id]?.connected);
  // What the first one is given is what the next is offered.
  const offered = others ? {} : { scope: nextScope, projects: nextProjects };
  const deadline = until(CLI_BUDGET_MS, places.length);
  // By hand it would not go either: so this is no failure of the program (502), after which that way is offered.
  const another = Object.assign(httpError(409, `${name} already has another entry named "${SERVER_NAME}". Remove it there, then connect again.`), { code: 1 });
  const isAnothers = (now) => Boolean(now.code === 0 && now.entry && !isOurs(now.entry));
  /** Claude Code refuses a second entry of the same name; the other two would write over it without a word. */
  const inTheWay = async (place) => {
    if (agent === 'claude') return null;
    const now = await entryNow(agent, place, deadline);
    if (now.code !== 0) return now;
    return isAnothers(now) ? another : null;
  };
  if (hand) {
    // The command is not shown where somebody else's entry stands, if its CLI can say so.
    for (const place of places) {
      if (!(own?.connected && own.places.includes(place)) && isAnothers(await entryNow(agent, place, deadline))) throw another;
    }
    // An entry that is no longer needed stays written down: only the person can take it out.
    const all = [...places, ...(own?.places || []).filter((p) => !places.includes(p))];
    // What the CLI took before stands in it already, and so does what the person entered, once it has worked.
    const waits = await notEntered(archiveDir, agent, own);
    const enter = all.filter((p) => !(own?.connected && own.places.includes(p) && !waits.includes(p)));
    const config = await setExternalMcpConfig(archiveDir, {
      ...offered,
      agents: { [agent]: { connected: true, byHand: true, enter, ...limits, places: all, connectedAt: new Date().toISOString() } },
    });
    return { config, launcher, warnings };
  }
  const cli = (action, place, by = deadline) => execAgentMcpCli(agent, action, buildExternalCliArgs({
    agent, action, launcherPath: launcher.path, archiveDir, scope: place === EVERYWHERE ? 'all' : 'projects',
  }), cwdOf(place), by).catch((err) => err);

  /** Enters it in one place after the other. It fails as a whole: what was entered goes again, and `left` is what would not go. */
  const enterAll = async (todo, note) => {
    const placed = [];
    for (const place of todo) {
      const stopped = await inTheWay(place);
      if (!stopped) {
        placed.push(place);
        await note(placed);
      }
      let res = stopped || await cli('add', place);
      if (agent === 'claude' && res.code !== 0 && /already exists/i.test(saidByCli(res))) {
        if (isOurs((await entryNow(agent, place, deadline)).entry || '')) {
          const gone = await cli('remove', place);
          res = gone.code === 0 ? await cli('add', place) : gone;
        } else res = another;
      }
      if (res.code === 0) continue;
      // One that was cut off may have written its entry all the same; one that refused has not.
      if (!stopped && !res.timedOut) placed.pop();
      const by = until(UNDO_BUDGET_MS, placed.length);
      const left = [];
      for (const at of placed) if (!isGone(await cli('remove', at, by))) left.push(at);
      return { left, problem: res.statusCode ? res.message : saidByCli(res) || `${name} did not take the archive.`, statusCode: res.statusCode || 502 };
    }
    return null;
  };

  // From one list of folders to another only the difference is told: what goes on being allowed goes on working,
  // whatever comes of the rest. What was taken off the list is refused from this moment, and stays off also when
  // the rest fails. An entry that would not go is written down, and is tried again with the next change or start.
  const kept = places.filter((p) => own?.places.includes(p));
  // The same folders, named once more: they work, and a CLI that is told again might refuse.
  if (own?.connected && !own.byHand && asked && own.scope === 'projects' && nextScope === 'projects'
    && JSON.stringify([own.projects, own.places]) === JSON.stringify([nextProjects, places])) return { config: await getExternalMcpConfig(archiveDir), launcher, warnings };
  if (own?.connected && !own.byHand && own.scope === 'projects' && nextScope === 'projects' && kept.length
    && (JSON.stringify(own.projects) !== JSON.stringify(nextProjects) || JSON.stringify(own.places) !== JSON.stringify(places))) {
    // Allowed before and entered: `projects` and `places` say the same at every moment, so no start tells it anew.
    const stay = nextProjects.filter((p) => own.projects.includes(p) && placesFor(agent, 'projects', [p]).every((at) => own.places.includes(at)));
    let standing = own.places;
    const now = (projects, more = {}) => setExternalMcpConfig(archiveDir, { ...more.top, agents: { [agent]: { connected: true, scope: 'projects', projects, places: standing, connectedAt: more.connectedAt || own.connectedAt } } });
    await now(stay);
    const out = await takeOut(archiveDir, agent, own.places.filter((p) => !places.includes(p)), deadline);
    warnings = out.warnings;
    standing = [...kept, ...out.left];
    const old = standing;
    const failed = await enterAll(places.filter((p) => !kept.includes(p)), (placed) => { standing = [...old, ...placed]; return now(stay); });
    if (failed) {
      standing = [...old, ...failed.left];
      await now(stay);
      throw Object.assign(httpError(failed.statusCode, [failed.problem, ...warnings.map((w) => w.text)].join(' ')), { connected: true });
    }
    standing = [...places, ...out.left];
    return { config: await now(nextProjects, { top: offered, connectedAt: new Date().toISOString() }), launcher, warnings };
  }

  // What it had before goes first, wherever that was.
  if (current.agents[agent]?.places.length) {
    const before = await disconnectNow(archiveDir, agent);
    if (before.config.agents[agent]) throw httpError(502, before.warnings.map((w) => w.text).join(' '));
    ({ warnings } = before);
  }
  const failed = await enterAll(places, (placed) => writeDown(placed));
  if (failed) {
    // One that had limits before does not lose them with the failure: the next try may not give it more.
    if (failed.left.length || own) await writeDown(failed.left, { problem: failed.problem });
    else await setExternalMcpConfig(archiveDir, { agents: { [agent]: null } });
    throw httpError(failed.statusCode, [failed.problem, ...warnings.map((w) => w.text)].join(' '));
  }

  const updated = await setExternalMcpConfig(archiveDir, {
    ...offered,
    agents: { [agent]: { connected: true, ...limits, places, connectedAt: new Date().toISOString() } },
  });
  return { config: updated, launcher, warnings };
}

const isGone = (res) => res.code === 0 || res.statusCode === 503 || /not found|does not exist|no mcp server/i.test(saidByCli(res));

/**
 * Remove Alexandria from one CLI using its own `mcp remove` command, leaving nothing behind. It may read
 * nothing from the first moment; a CLI that refuses stays listed, with its reason, so it can be tried again.
 * `byHand`: the person has taken the entry out themselves.
 */
export async function disconnectExternalAgent(archiveDir, rawAgent, { byHand = false, launcherDir = null } = {}) {
  const agent = normalizeAgent(rawAgent);
  if (!agent) throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  return changeAgent(archiveDir, agent, launcherDir, async () => (byHand
    ? { config: await setExternalMcpConfig(archiveDir, { agents: { [agent]: null } }), warnings: [] }
    : disconnectNow(archiveDir, agent)), { to: 'off', projects: [] });
}

/** Tells the CLI to let go in these places. `left`: where it did not; `warnings`: what the person should know. */
async function takeOut(archiveDir, agent, places, deadline, { byHand = false, known = true } = {}) {
  const name = AGENT_DISPLAY_NAME[agent] || agent;
  const said = [];
  const left = [];
  const gone = [];
  for (const place of places) {
    // Claude Code only removes the entry of a folder from inside that folder.
    if (place !== EVERYWHERE && !fsSync.existsSync(place)) { gone.push(place); continue; }
    // Somebody else's entry of the same name is not ours to take out. Claude Code starts what it is asked about, so it is
    // only asked where it did not take ours itself: nothing is written down, or the person was to enter it.
    if (agent !== 'claude' || !known || byHand) {
      const now = await entryNow(agent, place, deadline);
      if (now.entry && !isOurs(now.entry)) continue;
      if (byHand && now.code !== 0) {
        left.push(place);
        said.push(now.statusCode === 503 ? `Its entry is still in ${name}.` : saidByCli(now) || `${name} did not let go of the archive.`);
        continue;
      }
    }
    const args = buildExternalCliArgs({ agent, action: 'remove', launcherPath: getStableLauncherPath(), archiveDir, scope: place === EVERYWHERE ? 'all' : 'projects' });
    const res = await execAgentMcpCli(agent, 'remove', args, cwdOf(place), deadline).catch((err) => err);
    // A program that cannot be found has nothing of ours, unless the person entered it themselves.
    if (byHand && res.statusCode === 503) { left.push(place); said.push(`Its entry is still in ${name}.`); continue; }
    if (isGone(res)) continue;
    left.push(place);
    said.push(saidByCli(res) || `${name} did not let go of the archive.`);
  }
  return { left, problem: said[0], warnings: [...new Set([...said, ...gone.map((p) => `${p} is no longer there. ${name} may still list Alexandria for it.`)])].map((text) => ({ agent, text })) };
}

async function disconnectNow(archiveDir, agent) {
  const prev = (await getExternalMcpConfig(archiveDir)).agents[agent];
  // Asked for an agent nobody wrote down, its CLI is told all the same.
  const places = prev ? prev.places : [EVERYWHERE];
  if (prev?.connected) await setExternalMcpConfig(archiveDir, { agents: { [agent]: { ...prev, connected: false } } });
  const { left, problem, warnings } = await takeOut(archiveDir, agent, places, until(CLI_BUDGET_MS, places.length), { byHand: prev?.byHand, known: Boolean(prev) });
  const config = await setExternalMcpConfig(archiveDir, {
    agents: { [agent]: left.length && prev ? { ...prev, connected: false, places: left, problem } : null },
  });
  return { config, warnings };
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
    if (!reg.places.length) {
      await setExternalMcpConfig(archiveDir, { agents: { [id]: null } });
      return;
    }
    const res = await disconnectNow(archiveDir, id);
    warnings.push(...res.warnings);
    if (!res.config.agents[id]) disconnected.push(id);
  })));
  const config = await getExternalMcpConfig(archiveDir);
  return { config, disconnected, warnings };
}

/**
 * After the person changes the projects or the scope, a CLI whose entries stand somewhere else now is
 * told again, so a project that was taken off the list has nothing left in it. Telling it and writing down
 * that it failed are one change: what the person does meanwhile comes after both and holds.
 */
export async function reconnectExternalAgents(archiveDir) {
  const warnings = [];
  /** What the CLI of this agent has to be told now: null when its entries stand where they belong. */
  const due = (config, id) => {
    const reg = config.agents[id];
    if (!config.enabled || !reg?.connected) return null;
    if (reg.scope === 'projects' && reg.projects.length === 0) return 'remove';
    return JSON.stringify(reg.places) === JSON.stringify(placesFor(id, reg.scope, reg.projects)) ? null : 'add';
  };
  const config = await getExternalMcpConfig(archiveDir);
  await Promise.all(VALID_AGENTS.filter((id) => due(config, id)).map((id) => changeAgent(archiveDir, id, null, async () => {
    const now = await getExternalMcpConfig(archiveDir);
    const what = due(now, id);
    if (!what) return;
    try {
      warnings.push(...(await (what === 'remove' ? disconnectNow(archiveDir, id) : connectNow(archiveDir, id))).warnings);
    } catch (err) {
      const text = err?.message || String(err);
      warnings.push({ agent: id, text });
      if (err?.connected) return; // it goes on with the folders it had
      const left = (await getExternalMcpConfig(archiveDir)).agents[id] || { ...now.agents[id], places: [] };
      await setExternalMcpConfig(archiveDir, { agents: { [id]: { ...left, connected: false, problem: text } } });
    }
  })));
  return { warnings };
}

/**
 * Full status payload for `GET /api/mcp/external` (consumed by Settings → Agents).
 */
export async function getExternalMcpStatus(archiveDir, { launcherDir = null } = {}) {
  const [config, readable, detected] = await Promise.all([
    getExternalMcpConfig(archiveDir),
    summarizeReadableArchive(archiveDir),
    listAgents(archiveDir, { noWait: true }).catch(() => VALID_AGENTS.map((id) => ({ id, installed: false, version: null }))),
  ]);
  const launcherPath = getStableLauncherPath({ launcherDir });
  const waits = {};
  for (const id of VALID_AGENTS) waits[id] = await notEntered(archiveDir, id, config.agents[id]);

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
    const connected = Boolean(reg?.connected && config.enabled);
    const byHand = (action, place) => commandByHand(id, action, place, { launcherPath, archiveDir });
    return {
      id,
      installed: Boolean(info.installed),
      version: info.version || null,
      connected,
      leftBehind: Boolean(reg?.places.length && !connected),
      busy: telling.get(`${archiveKey(archiveDir)}::${id}`) || null,
      byHand: Boolean(reg?.byHand),
      // What the person has to run themselves, where a CLI cannot be told: until it has worked, and until it is gone.
      // folder: the one it is for; null when one entry serves them all. An entry for everywhere that works serves them too.
      toAdd: connected && !(reg.places.includes(EVERYWHERE) && !waits[id].includes(EVERYWHERE)) ? placesFor(id, reg.scope, reg.projects).filter((p) => waits[id].includes(p)).map((p) => ({ folder: p || null, command: byHand('add', p) })) : [],
      toRemove: connected ? [] : (reg?.places || []).map((p) => byHand('remove', p)),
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
