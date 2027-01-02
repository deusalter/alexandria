import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { prepareIsolatedMcpInvocation } from '../mcp/setup.mjs';
import { getArchiveSensitivity, markUnsent } from '../memory/privacy.mjs';
import { hideClosedNames } from '../memory/closed-names.mjs';
import { withoutNotes } from '../memory/as-given.mjs';
import { discoverAgentModels, formatModelLabel, sanitizeModelId } from './models.mjs';
import { getTodayUsage } from './usage-today.mjs';
import { findLikeTerminal } from './shell-path.mjs';

import { AGENT_IDS, AGENT_DISPLAY_NAME } from './names.mjs';
export { AGENT_IDS, AGENT_DISPLAY_NAME };

/**
 * Honest per-agent filesystem isolation capabilities verified against the installed CLIs.
 * Agents whose CLI cannot disable local file reading are marked `canReadLocalFiles: true`
 * and blocked by default on archives with exclusions or Obsidian imports until opted in.
 */
export const AGENT_ISOLATION = {
  claude: {
    isolated: true,
    canReadLocalFiles: false,
    isolationNote: null,
  },
  codex: {
    isolated: true,
    canReadLocalFiles: false,
    isolationNote: null,
  },
  antigravity: {
    isolated: true,
    canReadLocalFiles: false,
    isolationNote: null,
  },
};

const isolationOverrides = new Map();

export function setAgentIsolationOverride(rawAgent, override) {
  const id = normalizeAgentId(rawAgent);
  if (!id) return;
  if (!override) isolationOverrides.delete(id);
  else isolationOverrides.set(id, { ...override });
}

export function resetAgentIsolationOverrides() {
  isolationOverrides.clear();
}

export function getAgentIsolation(rawAgent) {
  const id = normalizeAgentId(rawAgent);
  if (id && isolationOverrides.has(id)) {
    return isolationOverrides.get(id);
  }
  return (id && AGENT_ISOLATION[id]) || {
    isolated: false,
    canReadLocalFiles: true,
    isolationNote: 'Can read other files on this computer.',
  };
}

/**
 * Enforce that an agent which can read other files on this computer is NOT run on an archive
 * with excluded items or Obsidian imports unless the person explicitly allowed that agent.
 */
export async function assertAgentAllowedOnArchive(archiveDir, rawAgent) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    const err = new Error('Invalid agent. Expected claude, codex, or antigravity.');
    err.statusCode = 400;
    throw err;
  }
  const iso = getAgentIsolation(agent);
  if (!iso.canReadLocalFiles || !archiveDir) {
    return { allowed: true, isolated: iso.isolated, canReadLocalFiles: iso.canReadLocalFiles };
  }
  const sensitivity = await getArchiveSensitivity(archiveDir);
  if (!sensitivity.sensitive) {
    return { allowed: true, isolated: false, canReadLocalFiles: true };
  }
  if (sensitivity.allowedUnisolatedAgents.includes(agent)) {
    return { allowed: true, isolated: false, canReadLocalFiles: true, optedIn: true };
  }
  const name = AGENT_DISPLAY_NAME[agent] || agent;
  const err = new Error(
    `${name} can read other files on this computer and is off for archives with private items or Obsidian imports until you allow it.`
  );
  err.statusCode = 403;
  err.errorCode = 'unisolated_agent_blocked';
  throw err;
}

const LOGIN_HINT = {
  claude: 'Run "claude" in a terminal to sign in, then try again.',
  codex: 'Run "codex login" in a terminal to sign in, then try again.',
  antigravity: 'Run "agy login" in a terminal to sign in, then try again.',
};

const INSTALL_HINT = {
  claude: 'Install Claude Code ("claude"), sign in, and try again.',
  codex: 'Install Codex ("codex"), sign in, and try again.',
  antigravity: 'Install Antigravity ("agy"), sign in, and try again.',
};

const PROBE_TIMEOUT_MS = 5_000;
const PROBE_CACHE_TTL_MS = 30_000;
const MISSING_TTL_MS = 2_000;
/* A long answer is no broken one. So what is counted is how long nothing comes at all; a caller who cannot wait that long
   says how long it waits for the whole. */
const QUIET_MS = 300_000;
const LONGEST_MS = 1_800_000;

/**
 * Calls `then` after `ms` of nothing, counted only while the computer is awake: a clock goes on while it sleeps, and what the
 * agent said is read after the clock is looked at. So after a sleep the time begins anew. `again()` lets it begin anew too.
 */
export function whileAwake(ms, then) {
  const step = Math.min(5_000, ms / 3);
  let left = ms, at = performance.now(), timer;
  const look = () => {
    const gone = performance.now() - at;
    at += gone;
    left = gone > step * 2 ? ms : left - gone;
    if (left <= 0) then();
    else wait();
  };
  const wait = () => { timer = setTimeout(look, Math.min(step, left)); timer.unref(); };
  wait();
  return { again: () => { left = ms; }, end: () => clearTimeout(timer) };
}

let probeCache = null;
let lastProbeCache = null;
let probeCacheAt = 0;
let probeInFlight = null;
const singleProbeCache = new Map(); // agentId -> { at, result }
const singleProbeInFlight = new Map(); // agentId -> Promise

// Optional test hook runner:
// async ({ agent, prompt, archiveDir, signal, onDelta, useMcp }) => string | void
let customRunner = null;

export function setConversationRunner(fn) {
  customRunner = typeof fn === 'function' ? fn : null;
}

export function resetConversationRunner() {
  customRunner = null;
}

export function getConversationRunner() {
  return customRunner;
}

export function normalizeAgentId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (s === 'claude-code') return 'claude';
  return AGENT_IDS.includes(s) ? s : null;
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function killProcessTree(child) {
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

function isElectronExecPath(executable) {
  if (!process.versions || !process.versions.electron || !executable || !process.execPath) return false;
  const a = path.resolve(String(executable));
  const b = path.resolve(String(process.execPath));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function runQuick(executable, args, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    let child;
    try {
      const env = isElectronExecPath(executable)
        ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
        : process.env;
      child = spawn(executable, args, {
        env,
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
        if (await fileExists(candidate)) return candidate;
      }
    }
  }
  return null;
}

async function resolveWindowsCmdShim(cmdPath, fallbackRelativeJs = null) {
  const dir = path.dirname(cmdPath);
  try {
    const raw = await fs.readFile(cmdPath, 'utf8');
    const matches = [...raw.matchAll(/"%(?:~)?dp0%[\\/]([^"]+\.m?js)"/gi)];
    for (const m of matches) {
      const jsPath = path.resolve(dir, m[1].replace(/\\/g, path.sep));
      if (await fileExists(jsPath)) return { executable: process.execPath, prefixArgs: [jsPath] };
    }
    const unquoted = [...raw.matchAll(/%(?:~)?dp0%[\\/]([^\s"]+\.m?js)/gi)];
    for (const m of unquoted) {
      const jsPath = path.resolve(dir, m[1].replace(/\\/g, path.sep));
      if (await fileExists(jsPath)) return { executable: process.execPath, prefixArgs: [jsPath] };
    }
  } catch {}
  if (fallbackRelativeJs) {
    const jsPath = path.resolve(dir, fallbackRelativeJs);
    if (await fileExists(jsPath)) return { executable: process.execPath, prefixArgs: [jsPath] };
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

export async function resolveAgentBinary(agentId) {
  if (process.env.ALEXANDRIA_AGENTS === 'none') return null; // a test that brings no stand-in never reaches the ones installed on this computer
  await findLikeTerminal();
  if (agentId === 'claude') {
    if (process.platform === 'win32') {
      const preferred = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
      if (await fileExists(preferred)) return { executable: preferred, prefixArgs: [] };
      return normalizeExecutable(await whereLookup(['claude.exe', 'claude.cmd', 'claude']));
    }
    const preferred = path.join(os.homedir(), '.local', 'bin', 'claude');
    if (await fileExists(preferred)) return { executable: preferred, prefixArgs: [] };
    return normalizeExecutable(await whereLookup(['claude']));
  }

  if (agentId === 'codex') {
    const codexRel = path.join('node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (process.platform === 'win32') {
      const found = await whereLookup(['codex.cmd', 'codex.exe', 'codex']);
      if (found) {
        const normalized = await normalizeExecutable(found, codexRel);
        if (normalized) return normalized;
        const dir = path.dirname(found);
        const siblingCmd = path.join(dir, 'codex.cmd');
        if (await fileExists(siblingCmd)) {
          const fromCmd = await resolveWindowsCmdShim(siblingCmd, codexRel);
          if (fromCmd) return fromCmd;
        }
        const siblingJs = path.resolve(dir, codexRel);
        if (await fileExists(siblingJs)) return { executable: process.execPath, prefixArgs: [siblingJs] };
      }
      return null;
    }
    return normalizeExecutable(await whereLookup(['codex']), codexRel);
  }

  if (agentId === 'antigravity') {
    if (process.platform === 'win32') {
      return normalizeExecutable(await whereLookup(['agy.exe', 'agy.cmd', 'agy']));
    }
    return normalizeExecutable(await whereLookup(['agy']));
  }

  return null;
}

/**
 * Parse a local sign-in status check without ever reading or keeping personal fields
 * (email, org, plan, or paths). Returns true (signed in), false (signed out), or null (unknown).
 */
export function parseSignInStatus(agentId, res) {
  if (!res || res.timedOut) return null;
  const out = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (/unknown (?:option|command|subcommand|argument)|unrecognized (?:option|command|argument)|unexpected argument/i.test(out)) {
    return null;
  }
  if (agentId === 'claude') {
    const raw = String(res.stdout || '').trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.loggedIn === 'boolean') return parsed.loggedIn;
      } catch {}
    }
    if (/\bnot logged in\b|\blogged out\b|\bsigned out\b/i.test(out)) return false;
    if (res.code === 0 && /\blogged in\b/i.test(out)) return true;
    return null;
  }
  if (agentId === 'codex') {
    if (/\bnot logged in\b|\bsigned out\b|\blogin required\b/i.test(out)) return false;
    if (res.code === 0) return true;
    return out ? null : false;
  }
  if (agentId === 'antigravity') {
    if (/\bnot signed in\b|\bnot logged in\b|\bsigned out\b|\blogin required\b/i.test(out)) return false;
    if (res.code === 0) return true;
    return out ? null : false;
  }
  return null;
}

const SIGNIN_ARGS = {
  claude: ['auth', 'status', '--json'],
  codex: ['login', 'status'],
  antigravity: ['login', '--status'],
};

async function checkAgentSignedIn(agentId, bin) {
  const args = SIGNIN_ARGS[agentId];
  if (!bin || !args) return null;
  const res = await runQuick(bin.executable, [...bin.prefixArgs, ...args], 3_000);
  return parseSignInStatus(agentId, res);
}

async function probeAgent(agentId) {
  const bin = await resolveAgentBinary(agentId);
  if (!bin) return { id: agentId, installed: false, signedIn: false, version: null, bin: null };
  const res = await runQuick(bin.executable, [...bin.prefixArgs, '--version'], PROBE_TIMEOUT_MS);
  // It is there and only slow, as after a start of the computer: it can be asked.
  if (res.timedOut) return { id: agentId, installed: true, signedIn: null, version: null, bin };
  if (res.code !== 0) return { id: agentId, installed: false, signedIn: false, version: null, bin: null };
  const firstLine = (res.stdout || res.stderr || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || null;
  const [signedIn, flags] = await Promise.all([
    checkAgentSignedIn(agentId, bin),
    agentId === 'codex' ? codexFlags(bin) : Promise.resolve(null),
  ]);
  if (agentId === 'codex') bin.flags = flags;
  if (agentId === 'antigravity') bin.flags = { stdin: readsStdin(firstLine) };
  const models = await discoverAgentModels(agentId, { bin, signedIn, runQuick });
  return { id: agentId, installed: true, signedIn, version: firstLine, models, bin };
}

/** Antigravity takes a question from its standard input since 1.1.15. A version that cannot be read is taken for a newer one. */
export function readsStdin(version) {
  const [, a, b, c] = /(\d+)\.(\d+)\.(\d+)/.exec(version || '')?.map(Number) || [];
  return a === undefined || a > 1 || (a === 1 && (b > 1 || (b === 1 && c >= 15)));
}

// Check the exec subcommand itself. Some releases know only one of the new switches.
export async function codexFlags(bin) {
  const help = await runQuick(bin.executable, [...bin.prefixArgs, 'exec', '--help']);
  const flags = help.code === 0 ? help.stdout + '\n' + help.stderr : '';
  return { web: /^\s*--web-search[ =]/m.test(flags), effort: /^\s*--effort[ =]/m.test(flags) };
}

export async function probeSingleAgent(agentId, force = false) {
  const now = Date.now();
  const cached = singleProbeCache.get(agentId);
  if (!force && cached && now - cached.at < PROBE_CACHE_TTL_MS) {
    return cached.result;
  }
  if (!force && probeCache && now - probeCacheAt < PROBE_CACHE_TTL_MS) {
    const found = probeCache.find((a) => a.id === agentId);
    if (found) return found;
  }
  if (!force && singleProbeInFlight.has(agentId)) {
    return singleProbeInFlight.get(agentId);
  }
  const p = probeAgent(agentId)
    .then((result) => {
      singleProbeCache.set(agentId, { at: Date.now(), result });
      return result;
    })
    .finally(() => {
      singleProbeInFlight.delete(agentId);
    });
  singleProbeInFlight.set(agentId, p);
  return p;
}

export async function probeAllAgents(force = false) {
  const now = Date.now();
  // With one missing you may just have installed it: they are looked for again as soon as you come back.
  const missing = probeCache?.some((a) => !a.installed);
  if (!force && probeCache && now - probeCacheAt < (missing ? MISSING_TTL_MS : PROBE_CACHE_TTL_MS)) {
    return probeCache;
  }
  for (const [id, { at, result }] of singleProbeCache) if (!result.installed && now - at >= MISSING_TTL_MS) singleProbeCache.delete(id);
  if (missing) probeCache = null;
  if (probeInFlight) return probeInFlight;
  probeInFlight = Promise.all(AGENT_IDS.map((id) => probeSingleAgent(id, force)))
    .then((results) => {
      probeCache = results;
      lastProbeCache = results;
      probeCacheAt = Date.now();
      return results;
    })
    .finally(() => {
      probeInFlight = null;
    });
  return probeInFlight;
}

/** What the CLI of an agent warned of at its last call, although it answered: it may be that a flag of ours does nothing any more. */
const warned = new Map();
const warningsIn = (stderr) => String(stderr || '').split(/[\r\n]+/).map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim())
  .filter((line) => /^(?:\W|\d[\dT:.,-]*Z?\]?\s)*warn(?:ing)?\b/i.test(line)).join(' ').slice(0, 300) || null;

async function quickInstalledResults() {
  if (lastProbeCache) return lastProbeCache;
  return Promise.all(AGENT_IDS.map(async (id) => ({
    id,
    installed: Boolean(await resolveAgentBinary(id)),
    signedIn: null,
    version: null,
    models: [],
  })));
}

export async function listAgents(archiveDir = null, { force = false, noWait = false } = {}) {
  const [results, sensitivity, todayUsage] = await Promise.all([
    noWait && !force && probeInFlight ? quickInstalledResults() : probeAllAgents(force),
    archiveDir ? getArchiveSensitivity(archiveDir) : Promise.resolve(null),
    archiveDir ? getTodayUsage(archiveDir) : Promise.resolve(null),
  ]);
  const allowedList = sensitivity?.allowedUnisolatedAgents || [];
  return results.map(({ id, installed, signedIn = null, version, models = [] }) => {
    const iso = getAgentIsolation(id);
    const optedIn = !iso.canReadLocalFiles || allowedList.includes(id);
    const blockedOnArchive = Boolean(iso.canReadLocalFiles && sensitivity?.sensitive && !optedIn);
    const name = AGENT_DISPLAY_NAME[id] || id;
    return {
      id,
      installed,
      signedIn: installed ? signedIn : false,
      version,
      models: installed ? models : [],
      today: todayUsage?.[id] || { questions: 0, large: 0, label: '' },
      warning: warned.get(id) || null,
      keepsCopy: id === 'antigravity' && !homeOfItsOwn,
      isolated: iso.isolated,
      canReadLocalFiles: iso.canReadLocalFiles,
      isolationNote: iso.isolationNote,
      allowedOnPrivateArchive: optedIn,
      blockedOnArchive,
      blockedReason: blockedOnArchive
        ? `${name} can read other files on this computer and is off for archives with private items or Obsidian imports until you allow it.`
        : null,
    };
  });
}

/** Format a reset timestamp: include month and day whenever it is more than 36 hours away. */
function formatBackDate(d) {
  const far = Math.abs(d.getTime() - Date.now()) >= 36 * 3600 * 1000;
  if (far) {
    return `on ${d.toLocaleString('en', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  }
  return `at ${d.toLocaleString('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
}

/** When an agent that has reached its limit is there again, if it says so: " It is back at 8pm." */
function backWhen(said) {
  const stamp = /\blimit[^|\n]*\|(\d{10})\b/i.exec(said);
  if (stamp) return ` It is back ${formatBackDate(new Date(Number(stamp[1]) * 1000))}.`;
  const iso = /\b(?:resets?|(?:try|available) again|until|after)\b[^0-9\n]{0,20}(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/i.exec(said);
  if (iso && Number.isFinite(Date.parse(iso[1]))) {
    return ` It is back ${formatBackDate(new Date(iso[1]))}.`;
  }
  const [, how = '', rawWhen = ''] = /\b(?:resets?|(?:try|available) again)\b:?\s+(at |in |on |after )?([\w][\w.,: ]{0,44})/i.exec(said) || [];
  const when = rawWhen
    .replace(/\s+(?:or\b|visit\b|see\b|to\b|for\b|https?:)[\s\S]*$/i, '')
    .replace(/(?<!\d)\.(?!\d)[\s\S]*$/, '')
    .replace(/[\s,:.]+$/, '')
    .trim();
  if (!/\d/.test(when)) return '';
  const word = how.trim().toLowerCase() || (/^\d+(?::\d\d)?\s*(?:[ap]m\b|$)/i.test(when) ? 'at' : /^[a-z]/i.test(when) ? 'on' : 'in');
  return ` It is back ${word} ${when.replace(/^(?:(\d+)h)?(\d+)m(?:\d+s)?$/, (_, h, m) => (h ? `${h} h ${m} min` : `${m} min`))}.`;
}

/** Harmless startup, progress, or runtime warning lines written to stderr during normal runs. */
const HARMLESS_STDERR_LINE_RE = /^(?:\(node:\d+\)\s*(?:\[[^\]]+\]\s*)?(?:DeprecationWarning|ExperimentalWarning|MaxListenersExceededWarning)\b|\(Use `node --trace-warnings|Reading prompt from stdin\.{0,3}$|Loaded cached credentials\.?$|Using cached credentials\.?$|(?:warning|info|debug):)/i;

function cleanStderrLines(stderr) {
  return String(stderr || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter((l) => l && !HARMLESS_STDERR_LINE_RE.test(l));
}

/** Whether what a program says of its own failure can be shown as it is: words, and no path, code or place in a script. */
const isPlain = (line) => line.length <= 200 && /\s/.test(line) && !/\bE[A-Z]{5,}\b|^spawn\b/.test(line) && !/[{}\\<>]|\w\/\w|https?:|^\s*at\s|\b\w*(?:Error|Exception):|^\[|::|\bthrow\b/.test(line);

/**
 * Turn raw CLI failures into clear, plain-English errors with actionable next steps
 * for missing CLI, signed out, out of quota, offline, timeout, or stop.
 */
export function classifyCliError(agentId, { installed = true, code = null, cliError = '', stderr = '', timedOut = false, aborted = false, brokeOff = false, model = null } = {}) {
  const name = AGENT_DISPLAY_NAME[agentId] || agentId;

  if (aborted) {
    return { code: 'stopped', message: 'Stopped before the reply finished.' };
  }
  if (!installed) {
    return {
      code: 'not_installed',
      message: `${name} is not installed on this computer. ${INSTALL_HINT[agentId] || 'Install its command line tool and try again.'}`,
    };
  }
  if (timedOut) {
    return {
      code: 'timeout',
      message: `${name} timed out: it took too long to answer. Try again.`,
    };
  }

  const stderrLines = cleanStderrLines(stderr);
  const filteredStderr = stderrLines.join('\n');
  const combined = `${cliError || ''}\n${filteredStderr}`.trim();

  if (
    /\bmodel_not_found\b|\b(?:unknown|invalid|unsupported)\s+model\b|model\b[^.\n]{0,80}\b(?:not found|does not exist|not available|not supported|not enabled|not allowed|unavailable|disallowed)\b|(?:not authorized|no access|does not have access|not included|not on your)[^.\n]{0,60}\bmodel\b/i.test(combined) ||
    (model && /\b(?:not available on your|not supported on your|upgrade your plan|plan does not include)\b/i.test(combined))
  ) {
    const label = model ? formatModelLabel(model) || model : null;
    return {
      code: 'model_unavailable',
      message: label
        ? `${label} is not available with your ${name} plan.`
        : `That model is not available with your ${name} plan.`,
    };
  }

  if (/^\s*(?:error:\s*)?(?:unknown (?:option|argument|feature)|unexpected argument|unrecognized (?:option|argument)|flags? provided but not defined)/im.test(combined)) {
    return {
      code: 'outdated',
      message: `The version of ${name} on this computer does not work with Alexandria. Update ${name} and try again.`,
    };
  }

  if (/\b(?:enametoolong|e2big)\b|argument list too long|command line is too long/i.test(combined)) {
    return {
      code: 'too_long',
      message: `This is more than ${name} on this computer can take in at once. Update ${name}, or ask another agent.`,
    };
  }

  if (/(enoent|not recognized as an internal or external command|command not found|no such file)/i.test(combined)) {
    return {
      code: 'not_installed',
      message: `${name} could not be found on this computer. ${INSTALL_HINT[agentId] || 'Install its command line tool and try again.'}`,
    };
  }

  // Explicit auth/key failures win even if the message also mentions billing or credits.
  if (/(not (?:logged|signed) in|login required|sign[\s-]?in (?:required|failed|expired|needed)|unauthori[sz]ed|\b401\b|(?:invalid|missing|expired) api key|api key (?:invalid|missing|expired|required|not (?:set|found))|auth(?:entication)? (?:failed|error|required)|expired token|(?:missing|invalid|expired|bad|no|failed to load|could not load) (?:cached )?credentials|credentials (?:missing|invalid|expired|not found|required|failed)|oauth (?:error|failed|expired|required|invalid))/i.test(combined)) {
    return {
      code: 'signed_out',
      message: `${name} is signed out. ${LOGIN_HINT[agentId] || 'Sign in from a terminal and try again.'}`,
    };
  }

  if (/(quota|rate[\s_-]?limit|\b429\b|too many requests|credit|billing|usage limit|limit reached|hit your [\w -]{0,20}limit|exhausted)/i.test(combined)) {
    const back = backWhen(combined);
    return {
      code: 'quota',
      message: `${name} has reached the limit of your plan.${back} ${back ? 'Try again then' : 'Try again later'}, or ask another agent.`,
    };
  }

  if (/(please\s+(?:log ?in|sign ?in|authenticate)|\bsign[\s-]?in\b(?!\s+to\s+upgrade)|\blog[\s-]?in\b(?!\s+to\s+upgrade))/i.test(combined)) {
    return {
      code: 'signed_out',
      message: `${name} is signed out. ${LOGIN_HINT[agentId] || 'Sign in from a terminal and try again.'}`,
    };
  }

  if (/(overloaded|out of capacity|\b(?:http|status|code|error):?\s*5\d\d\b|service unavailable|internal server error|bad gateway)/i.test(combined)) {
    return {
      code: 'busy',
      message: `${name} has too much to do at the moment. Try again in a few minutes, or ask another agent.`,
    };
  }

  if (/(enotfound|econnrefused|econnreset|etimedout|fetch failed|network error|offline|dns|socket hang up|getaddrinfo|stream disconnected|error sending request|reconnecting|connection (?:refused|reset|closed|error)|unable to connect)/i.test(combined)) {
    return {
      code: 'offline',
      message: `Could not reach ${name}. Check your internet connection and try again.`,
    };
  }

  if (/(headless mode cannot prompt|jetski:\s*no output produced|required the ["']?\w+["']? permission)/i.test(combined)) {
    return {
      code: 'tool_blocked',
      message: `${name} tried to use a restricted tool and stopped without answering. Try asking again or choose another agent.`,
    };
  }

  const said = String(cliError || '').trim();
  const plainStderr = stderrLines.find((l) => isPlain(l));

  if (brokeOff) {
    return {
      code: 'broke_off',
      message: (said && isPlain(said) && said) || `${name} broke off before it had finished. Try again.`,
    };
  }

  const cleanLine = (said && isPlain(said) && said) ||
    plainStderr ||
    (said || (code && code !== 0) ? `${name} stopped with an error. Try again, or ask another agent.` : `${name} returned an empty reply. Try again.`);

  return {
    code: cleanLine.endsWith('returned an empty reply. Try again.') ? 'empty' : 'cli_error',
    message: cleanLine,
  };
}

const STRIPPED_ENV_KEYS = new Set([
  'ALEX_ARCHIVE',
  'ALEXANDRIA_ARCHIVE',
  'ALEX_ARCHIVE_DIR',
  'ALEXANDRIA_ARCHIVE_DIR',
  'CODEX_EXEC_SERVER_URL',
]);

/**
 * Build a sanitized environment for spawned agent CLIs so the archive's path never appears
 * in any environment variable passed to the child process.
 */
export function sanitizeChildEnv(baseEnv = process.env, archiveDir = null) {
  const out = {};
  const needles = [];
  if (typeof archiveDir === 'string' && archiveDir.trim()) {
    const resolved = path.resolve(archiveDir);
    const fwd = resolved.replace(/\\/g, '/');
    const isWin = process.platform === 'win32';
    needles.push(isWin ? resolved.toLowerCase() : resolved);
    if (fwd !== resolved) needles.push(isWin ? fwd.toLowerCase() : fwd);
  }
  const isWin = process.platform === 'win32';
  for (const [k, v] of Object.entries(baseEnv || {})) {
    if (v === undefined || v === null) continue;
    if (STRIPPED_ENV_KEYS.has(k.toUpperCase())) continue;
    const strVal = String(v);
    if (needles.length > 0) {
      const cmp = isWin ? strVal.toLowerCase() : strVal;
      if (needles.some((n) => n && cmp.includes(n))) continue;
    }
    out[k] = strVal;
  }
  return out;
}

/* Antigravity keeps every question whole under the home folder, and has no flag against it as the others do. So it is given
   an empty home folder that is thrown away with its answer. Where its sign-in does not come along (tried on Windows only),
   it is called as it is, and Settings says that it keeps a copy. */
let homeOfItsOwn = process.platform === 'win32';
export function setAntigravityHome(own = process.platform === 'win32') { homeOfItsOwn = own; } // for the tests
const withHome = (env, home) => ({
  ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^(?:HOME|USERPROFILE|HOMEDRIVE|HOMEPATH)$/i.test(k))),
  HOME: home, USERPROFILE: home, ...(/^[a-z]:/i.test(home) ? { HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2) } : {}),
});
/** The model the person chose in it, which stands in the home folder it does not see. */
async function modelOfAntigravity() {
  try {
    const { model } = JSON.parse(await fs.readFile(path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'));
    return typeof model === 'string' && /^\w[\w .()/-]{0,79}$/.test(model) ? model : null;
  } catch {
    return null;
  }
}

/** The model the person chose in Codex and how long it may think, as `-c` takes them. Its settings as a whole stay out of a
 *  question. A model from elsewhere than OpenAI needs more of them than its name, so then it is as if none was chosen. */
async function chosenInCodex(flags) {
  try {
    const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml');
    const top = (await fs.readFile(file, 'utf8')).split(/^\s*\[/m)[0];
    const from = /^\s*model_provider\s*=\s*(.*)$/m.exec(top)?.[1];
    if (from && !/^(["'])openai\1\s*(?:#.*)?$/.test(from.trim())) return [];
    return ['model', 'model_reasoning_effort'].flatMap((key) => {
      const value = new RegExp(`^\\s*${key}\\s*=\\s*(["'])([\\w.:/-]{1,80})\\1\\s*(?:#.*)?$`, 'm').exec(top)?.[2];
      if (value && key === 'model_reasoning_effort' && flags?.effort) return ['--effort', value];
      return value ? ['-c', `${key}="${value}"`] : [];
    });
  } catch {
    return [];
  }
}

export const CODEX_DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'view_image',
  'apps',
  'plugins',
  'hooks',
  'computer_use',
  'browser_use',
  'image_generation',
  // What only waits: nobody is there to end it.
  'sleep_tool',
  'goals',
];

/* Codex is given no place to work in, and so none of its own tools has files, not even those that no switch above turns off:
   none to read, to change or to look for. It then starts no servers either, so the archive's tools come over HTTP
   (bridgeMcp). Tried with Codex 0.179.0. */
const CODEX_WITHOUT_FILES = { CODEX_EXEC_SERVER_URL: 'none' };

export function buildAgentInvocation(
  agentId,
  bin,
  workDir,
  fullPrompt,
  { useMcp = true, mcpArgs = [], model = null, effort = null, chosen = [], picture = null, quick = false } = {}
) {
  const cleanModel = sanitizeModelId(model);
  const lowEffort = effort === 'low' || quick;

  if (agentId === 'claude') {
    const hasMcp = useMcp && mcpArgs.length > 0;
    const args = [
      ...bin.prefixArgs,
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      // Always disable all built-in filesystem and shell tools for Claude Code everywhere.
      // Whatever the agent needs comes through the prompt or Alexandria's read-only MCP server.
      '--tools', '',
      '--permission-prompts', 'none',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--restricted',
      // Without a model the CLI uses the one the person chose in it.
      ...(cleanModel ? ['--model', cleanModel] : []),
      ...(lowEffort ? ['--effort', 'low'] : []),
      ...(hasMcp ? mcpArgs : ['--strict-mcp-config']),
    ];
    if (picture) {
      // A picture goes in one message with the words.
      args.push('--input-format', 'stream-json');
      const content = [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: picture.data.toString('base64') } },
        { type: 'text', text: fullPrompt },
      ];
      return { executable: bin.executable, args, stdinText: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n' };
    }
    return { executable: bin.executable, args, stdinText: fullPrompt };
  }

  if (agentId === 'codex') {
    const disableArgs = [];
    for (const feat of CODEX_DISABLED_FEATURES) {
      disableArgs.push('--disable', feat);
    }
    // Strip any config.toml model/effort overrides when explicitly requested.
    const restChosen = [];
    for (let i = 0; i < chosen.length; i++) {
      if (cleanModel && chosen[i] === '-c' && /^model=/.test(String(chosen[i + 1] || ''))) {
        i++;
        continue;
      }
      if (lowEffort && (chosen[i] === '--effort' || (chosen[i] === '-c' && /^model_reasoning_effort=/.test(String(chosen[i + 1] || ''))))) {
        i++;
        continue;
      }
      restChosen.push(chosen[i]);
    }
    const args = [
      ...bin.prefixArgs,
      'exec',
      '--sandbox', 'read-only',
      '--skip-git-repo-check',
      '--ephemeral',
      '--json',
      '--ignore-user-config',
      '--ignore-rules',
      '--no-subagents',
      ...disableArgs,
      '-c', 'approval_policy="never"',
      // Codex searches the web unless told not to, with words it takes from what it was sent.
      ...(bin.flags?.web ? ['--web-search', 'disabled'] : ['-c', 'web_search="disabled"']),
      // A question to the person would reach nobody.
      '-c', 'tools.experimental_request_user_input.enabled=false',
      // It cannot open them, and their names are the person's own.
      '-c', 'skills.include_instructions=false',
      ...(cleanModel ? ['-m', cleanModel] : []),
      ...(lowEffort ? (bin.flags?.effort ? ['--effort', 'low'] : ['-c', 'model_reasoning_effort="low"']) : []),
      ...restChosen,
      ...mcpArgs,
      // Before another flag: it takes every word that follows for a picture.
      ...(picture ? ['-i', picture.path] : []),
      '-C', workDir,
      '-',
    ];
    return { executable: bin.executable, args, stdinText: fullPrompt, env: CODEX_WITHOUT_FILES };
  }

  if (agentId === 'antigravity') {
    const words = `${picture ? `The picture is the file ${path.basename(picture.path)} in this folder: look at it first, and open nothing else.\n` : ''}${fullPrompt}`;
    // Through its standard input: Windows takes a command line of 32,767 letters at most, and a chapter is longer.
    const reads = bin.flags?.stdin !== false;
    const restChosen = [];
    for (let i = 0; i < chosen.length; i++) {
      if (cleanModel && chosen[i] === '--model') {
        i++;
        continue;
      }
      restChosen.push(chosen[i]);
    }
    const args = [
      ...bin.prefixArgs,
      // Not `--mode plan`: it does nothing beside --disable-slash-commands, and the CLI says so. What keeps the agent
      // from reading and writing are the settings and the guard of prepareIsolatedMcpInvocation, each without the other.
      '--sandbox',
      '--disable-slash-commands',
      '--output-format', 'stream-json',
      ...(lowEffort ? ['--effort', 'low'] : []),
      ...(cleanModel ? ['--model', cleanModel] : []),
      ...restChosen,
      ...mcpArgs,
      ...(reads ? ['--input-format', 'stream-json'] : [`-p=${words}`]),
    ];
    return { executable: bin.executable, args, stdinText: reads ? JSON.stringify({ event: 'user', message: { role: 'user', content: words } }) + '\n' : null };
  }

  throw new Error(`Unsupported agent: ${agentId}`);
}

export function createStreamParser(agentId, onDelta, onCliError, onModel = null) {
  let sawDelta = false;
  let emittedText = '';
  let reportedModel = null;
  let end = null; // what the program itself says of its end: 'whole' or 'failed'
  const streamedItemIds = new Set();

  function noteModel(raw) {
    const clean = sanitizeModelId(raw);
    if (!clean || clean === reportedModel) return;
    reportedModel = clean;
    if (typeof onModel === 'function') onModel(clean);
  }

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
      if (obj.type === 'system' && typeof obj.model === 'string') {
        noteModel(obj.model);
      } else if (obj.type === 'assistant' && typeof obj.message?.model === 'string') {
        noteModel(obj.message.model);
      } else if (obj.type === 'stream_event' && obj.event && typeof obj.event === 'object') {
        const ev = obj.event;
        if (ev.type === 'message_start' && typeof ev.message?.model === 'string') {
          noteModel(ev.message.model);
        } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') {
          if (emittedText.length > 0 && !emittedText.endsWith('\n')) emit('\n\n');
        } else if (
          ev.type === 'content_block_delta' &&
          ev.delta?.type === 'text_delta' &&
          typeof ev.delta.text === 'string'
        ) {
          emit(ev.delta.text);
        }
      } else if (obj.type === 'result') {
        if (!reportedModel && obj.modelUsage && typeof obj.modelUsage === 'object') {
          const keys = Object.keys(obj.modelUsage);
          if (keys.length === 1) noteModel(keys[0]);
        }
        end = obj.is_error ? 'failed' : 'whole';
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
      const m = obj.model || obj.session?.model || obj.turn?.model || obj.response?.model || obj.item?.model;
      if (typeof m === 'string') noteModel(m);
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
            if (emittedText.length > 0 && !emittedText.endsWith('\n')) emit('\n\n');
            emit(obj.item.text);
          }
        }
      } else if (obj.type === 'turn.completed') {
        end = 'whole';
      } else if (obj.type === 'error' || obj.type === 'turn.failed') {
        end = 'failed';
        const msg =
          (typeof obj.message === 'string' && obj.message.trim()) ||
          (typeof obj.error?.message === 'string' && obj.error.message.trim()) ||
          '';
        onCliError(msg || 'Codex returned an error.', Boolean(msg));
      }
      return;
    }

    if (agentId === 'antigravity') {
      const m = obj.model || obj.result?.model || obj.step_update?.model || obj.metadata?.model;
      if (typeof m === 'string') noteModel(m);
      if (obj.event === 'step_update' && obj.step_update && typeof obj.step_update === 'object') {
        const su = obj.step_update;
        if (su.step_type === 'agent_response' && typeof su.text_delta === 'string' && su.text_delta.length > 0) {
          emit(su.text_delta);
        }
      } else if (obj.event === 'result' && obj.result && typeof obj.result === 'object') {
        const r = obj.result;
        end = r.status && r.status !== 'SUCCESS' ? 'failed' : 'whole';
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
        end = 'failed';
        const msg =
          (typeof obj.error?.message === 'string' && obj.error.message.trim()) ||
          (typeof obj.message === 'string' && obj.message.trim()) ||
          '';
        onCliError(msg || 'Antigravity returned an error.', Boolean(msg));
      }
    }
  }

  return {
    handleLine,
    getText: () => emittedText,
    getModel: () => reportedModel,
    end: () => end,
  };
}

/**
 * Stream a prompt through either an injected test runner or the real CLI binary.
 *
 * Every real CLI invocation across Alexandria goes through this single function:
 * - Always runs inside a fresh empty temporary directory outside the archive, removed afterwards.
 * - Never passes the archive's path in cwd, CLI arguments, environment variables, or MCP flags.
 * - Disables all built-in filesystem/shell tools on Claude Code and Codex.
 * - quick: somebody is writing and an answer after a minute is none. Antigravity, which would think for most of that
 *   minute, is told to think less; the others are quick enough as they are.
 * - It waits as long as something comes; after five minutes of nothing it ends. timeoutMs: how long the whole may take
 *   instead, for what nobody waits for.
 * - image: a JPEG (Buffer) the agent is shown with the prompt. It lies in that temporary directory and goes with it.
 */
export async function streamAgentReply(asked) {
  const run = { started: false };
  try {
    return await reply(asked, run);
  } catch (err) {
    // `outboundId`: the record of what was to be sent. With no agent started, nothing was.
    if (!run.started && asked.archiveDir && asked.outboundId) await markUnsent(asked.archiveDir, asked.outboundId, err?.message).catch(() => {});
    throw err;
  }
}

async function reply({
  agent,
  prompt,
  archiveDir = null,
  signal,
  onDelta,
  onModel = null,
  useMcp = true,
  rules = null,
  timeoutMs = null,
  quietMs = QUIET_MS,
  runner = null,
  bin = null,
  model = null,
  effort = null,
  image = null,
  typed = '',
  quick = false,
  leftOutWorkId = null,
}, run) {
  const instructions = rules?.grant && { grant: rules.grant, only: !useMcp };
  if (instructions) {
    prompt = rules.text + prompt;
    useMcp = true;
  }
  if (archiveDir) {
    await assertAgentAllowedOnArchive(archiveDir, agent);
    // The one way a prompt leaves: what you closed is not named in it.
    // Nor does a note to yourself go along that somebody forgot to take out.
    prompt = await hideClosedNames(archiveDir, await withoutNotes(archiveDir, prompt, { typed }), { typed });
  }

  const activeRunner = typeof runner === 'function' ? runner : customRunner;

  if (activeRunner) {
    let streamed = '';
    const emit = (chunk) => {
      if (typeof chunk === 'string' && chunk.length > 0) {
        streamed += chunk;
        if (typeof onDelta === 'function') onDelta(chunk);
      }
    };
    run.started = true;
    try {
      const cleanModel = sanitizeModelId(model);
      const returned = await activeRunner({
        agent,
        prompt,
        archiveDir,
        signal,
        onDelta: emit,
        onModel: (m) => { const clean = sanitizeModelId(m); if (clean && typeof onModel === 'function') onModel(clean); },
        useMcp,
        ...(cleanModel ? { model: cleanModel } : {}),
        ...(effort ? { effort } : {}),
        ...(instructions && { instructions }),
        ...(image ? { image } : {}),
        ...(quick ? { quick } : {}),
        ...(leftOutWorkId ? { leftOutWorkId } : {}),
      });
      if (signal?.aborted) {
        const err = new Error('Stopped before the reply finished.');
        err.errorCode = 'stopped';
        err.aborted = true;
        err.partialText = streamed;
        throw err;
      }
      if (returned && typeof returned === 'object') {
        const clean = sanitizeModelId(returned.model);
        if (clean && typeof onModel === 'function') onModel(clean);
        if (!streamed && typeof returned.text === 'string' && returned.text.length > 0) emit(returned.text);
      } else if (!streamed && typeof returned === 'string' && returned.length > 0) {
        emit(returned);
      }
      if (!streamed.trim()) {
        const info = classifyCliError(agent, { cliError: '', stderr: '', model });
        const err = new Error(info.message);
        err.errorCode = info.code;
        throw err;
      }
      return streamed;
    } catch (err) {
      if (err?.aborted || signal?.aborted) {
        const stopErr = new Error('Stopped before the reply finished.');
        stopErr.errorCode = 'stopped';
        stopErr.aborted = true;
        stopErr.partialText = streamed;
        throw stopErr;
      }
      if (err?.errorCode) throw err;
      if (err?.installed === false) run.started = false;
      const info = classifyCliError(agent, {
        installed: err?.installed !== false,
        code: err?.exitCode ?? 1,
        cliError: err?.message || String(err),
        stderr: err?.stderr || '',
        timedOut: Boolean(err?.timedOut),
        model,
      });
      const wrapped = new Error(info.message);
      wrapped.errorCode = info.code;
      wrapped.partialText = streamed;
      throw wrapped;
    }
  }

  let resolvedBin = bin;
  if (!resolvedBin) {
    let agentInfo = await probeSingleAgent(agent, false);
    if (!agentInfo || !agentInfo.installed || !agentInfo.bin) {
      agentInfo = await probeSingleAgent(agent, true);
    }
    if (!agentInfo || !agentInfo.installed || !agentInfo.bin) {
      const info = classifyCliError(agent, { installed: false });
      const err = new Error(info.message);
      err.errorCode = info.code;
      err.statusCode = 503;
      throw err;
    }
    resolvedBin = agentInfo.bin;
  }

  if (signal?.aborted) {
    const err = new Error('Stopped before the reply finished.');
    err.errorCode = 'stopped';
    err.aborted = true;
    err.partialText = '';
    throw err;
  }

  const resolvedArchiveDir = typeof archiveDir === 'string' && archiveDir.trim()
    ? path.resolve(archiveDir)
    : null;
  const emptyWorkDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-agent-'));
  const childEnv = sanitizeChildEnv(process.env, resolvedArchiveDir);
  // What is wanted quickly is left to the model Codex comes with, which answers at once.
  let theirs = agent === 'codex' && !quick ? await chosenInCodex(resolvedBin.flags) : [];
  const ownHome = agent === 'antigravity' && homeOfItsOwn;
  if (ownHome) {
    const chosen = await modelOfAntigravity();
    if (chosen) theirs = ['--model', chosen];
  }
  let mcpSession = null;
  let invocation = null;
  let home = null;

  try {
    const picture = image ? { path: path.join(emptyWorkDir, 'graph.jpg'), data: image } : null;
    if (picture && agent !== 'claude') await fs.writeFile(picture.path, picture.data, { mode: 0o600 });
    const prepare = async () => {
      if ((useMcp && resolvedArchiveDir) || agent === 'antigravity') {
        mcpSession = await prepareIsolatedMcpInvocation(agent, resolvedArchiveDir, {
          workDir: emptyWorkDir,
          instructions,
          useMcp: Boolean(useMcp && resolvedArchiveDir),
          mayRead: picture?.path || null,
          leftOutWorkId,
          env: childEnv,
        });
      }

      invocation = buildAgentInvocation(agent, resolvedBin, emptyWorkDir, prompt, {
        useMcp: Boolean(mcpSession?.inlineSupported),
        mcpArgs: mcpSession?.args || [],
        model,
        effort,
        chosen: theirs,
        picture,
        quick,
      });

      // Defensive invariant: the archive's path must NEVER appear in cwd or CLI arguments.
      if (resolvedArchiveDir) {
        const isWin = process.platform === 'win32';
        const normArch = isWin ? resolvedArchiveDir.toLowerCase() : resolvedArchiveDir;
        const normArchFwd = normArch.replace(/\\/g, '/');
        const normWork = isWin ? path.resolve(emptyWorkDir).toLowerCase() : path.resolve(emptyWorkDir);
        if (normWork === normArch || normWork.startsWith(normArch + path.sep)) {
          throw new Error('Refusing to start agent inside the archive directory.');
        }
        for (const arg of invocation.args) {
          // An older Antigravity is given the question as -p=<prompt>: only what is no question is looked at.
          if (agent === 'antigravity' && String(arg).startsWith('-p=')) continue;
          const cmp = isWin ? String(arg).toLowerCase() : String(arg);
          if (cmp.includes(normArch) || cmp.includes(normArchFwd)) {
            throw new Error('Refusing to pass the archive path in agent CLI arguments.');
          }
        }
      }
    };
    await prepare();

    Object.assign(childEnv, invocation.env, mcpSession?.env);
    if (isElectronExecPath(invocation.executable)) {
      childEnv.ELECTRON_RUN_AS_NODE = '1';
    }

    const call = (env) => new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const err = new Error('Stopped before the reply finished.');
        err.errorCode = 'stopped';
        err.aborted = true;
        err.partialText = '';
        reject(err);
        return;
      }

      let child;
      try {
        child = spawn(invocation.executable, invocation.args, {
          cwd: emptyWorkDir,
          env,
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        const info = classifyCliError(agent, { cliError: err?.message || String(err) });
        const wrapped = new Error(info.message);
        wrapped.errorCode = info.code;
        reject(wrapped);
        return;
      }

      run.started = child.pid !== undefined;

      let settled = false;
      let cliError = '';
      let stderrBuf = '';
      let lineBuf = '';
      const stdoutDecoder = new StringDecoder('utf8');
      const stderrDecoder = new StringDecoder('utf8');

      const parser = createStreamParser(
        agent,
        (deltaText) => {
          if (settled || typeof onDelta !== 'function') return;
          // What goes wrong with one answer ends that answer, and never the app.
          try { onDelta(deltaText); } catch (err) { killProcessTree(child); detachChild(); finishReject(err); }
        },
        (errMsg, specific = true) => {
          // The last specific error says why: an empty turn.failed or reconnecting notice never overwrites a better reason.
          if (!cliError || (specific && !/^reconnecting/i.test(errMsg))) cliError = errMsg;
        },
        (reportedModel) => {
          if (settled || typeof onModel !== 'function') return;
          try { onModel(reportedModel); } catch {}
        }
      );

      const detachChild = () => {
        try { child.stdin?.destroy(); } catch {}
        try { child.stdout?.destroy(); } catch {}
        try { child.stderr?.destroy(); } catch {}
        try { child.unref(); } catch {}
      };

      const cleanup = () => {
        longest.end();
        quiet?.end();
        if (signal) signal.removeEventListener('abort', onAbort);
      };

      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };

      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onAbort = () => {
        killProcessTree(child);
        detachChild();
        const err = new Error('Stopped before the reply finished.');
        err.errorCode = 'stopped';
        err.aborted = true;
        err.partialText = parser.getText();
        finishReject(err);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      const tooLong = () => {
        if (settled) return;
        killProcessTree(child);
        detachChild();
        const info = classifyCliError(agent, { timedOut: true });
        const err = new Error(info.message);
        err.errorCode = info.code;
        err.partialText = parser.getText();
        finishReject(err);
      };
      const longest = whileAwake(timeoutMs ?? LONGEST_MS, tooLong);
      const quiet = timeoutMs ? null : whileAwake(quietMs, tooLong);

      child.stdout.on('data', (chunk) => {
        if (settled) return;
        quiet?.again();
        lineBuf += stdoutDecoder.write(chunk);
        let nlIdx;
        while ((nlIdx = lineBuf.indexOf('\n')) !== -1) {
          const line = lineBuf.slice(0, nlIdx);
          lineBuf = lineBuf.slice(nlIdx + 1);
          parser.handleLine(line);
        }
      });

      child.stderr.on('data', (chunk) => {
        if (stderrBuf.length < 16_384) stderrBuf += stderrDecoder.write(chunk);
      });

      child.stdin.on('error', () => {});
      if (invocation.stdinText !== null && invocation.stdinText !== undefined) {
        child.stdin.end(invocation.stdinText, 'utf8');
      } else {
        child.stdin.end();
      }

      child.on('error', (err) => {
        const info = classifyCliError(agent, { cliError: err?.message || String(err), stderr: stderrBuf });
        const wrapped = new Error(info.message);
        wrapped.errorCode = info.code;
        wrapped.partialText = parser.getText();
        finishReject(wrapped);
      });

      child.on('close', (code) => {
        if (settled) return;
        lineBuf += stdoutDecoder.end();
        const stderrTail = stderrDecoder.end();
        if (stderrTail && stderrBuf.length < 16_384) stderrBuf += stderrTail;
        if (lineBuf.trim()) {
          parser.handleLine(lineBuf);
          lineBuf = '';
        }

        const fullText = parser.getText();
        const ended = code === null; // from outside, before it could say why
        // It says itself whether it came to its end. When it ends without a word of that, half an answer is not a whole one.
        const brokeOff = parser.end() === 'failed' || (code !== 0 && parser.end() !== 'whole');
        if (!fullText.trim() || brokeOff) {
          const info = classifyCliError(agent, { code, cliError, stderr: stderrBuf, brokeOff: ended || Boolean(fullText.trim()), model });
          const err = new Error(info.message);
          err.errorCode = info.code;
          err.partialText = fullText;
          finishReject(err);
          return;
        }

        const warning = warningsIn(stderrBuf);
        if (warning && warning !== warned.get(agent)) console.warn(`${AGENT_DISPLAY_NAME[agent]}: ${warning}`);
        warned.set(agent, warning);
        finishResolve(fullText);
      });
    });
    if (!ownHome) return await call(childEnv);
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-home-'));
    try {
      return await call(withHome(childEnv, home));
    } catch (err) {
      if (err?.errorCode !== 'signed_out') throw err;
      // Its tools open once: the token of the first call may be used up.
      await mcpSession.cleanup();
      theirs = []; // in the home folder it finds it itself
      await prepare();
      const out = await call(childEnv);
      homeOfItsOwn = false; // signed in after all, but only in the home folder
      return out;
    }
  } finally {
    if (mcpSession) await mcpSession.cleanup().catch(() => {});
    for (const dir of [emptyWorkDir, home]) if (dir) await fs.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }).catch(() => {});
  }
}
