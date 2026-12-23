// Cross-platform OS battery detection for Alexandria's background discovery scheduler.
// Never runs unasked background agent calls while on battery power.
// Uses direct sysfs reads on Linux, pmset on macOS, and Win32_Battery on Windows,
// with short caching and injectable probes for deterministic tests.

import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CACHE_TTL_MS = 15_000;
const PROBE_TIMEOUT_MS = 3_000;

let cachedStatus = null;
let cachedAt = 0;
let known = null;

/** The desktop app is told by the system itself: nothing has to be started to find out. onBattery: () => boolean. */
export function setPowerSource(onBattery) {
  known = onBattery;
}

function runProbeCmd(executable, args, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    let child;
    try {
      child = spawn(executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      resolve(null);
      return;
    }

    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      try { child.stdout?.destroy(); } catch {}
      try { child.unref(); } catch {}
      done(null);
    }, timeoutMs);
    timer.unref();

    child.stdout.on('data', (c) => {
      if (stdout.length < 4096) stdout += c.toString('utf8');
    });
    child.on('error', () => done(null));
    child.on('close', (code) => done(code === 0 ? stdout : null));
  });
}

export async function detectLinuxPowerFromDir(base = '/sys/class/power_supply') {
  const entries = await fs.readdir(base).catch(() => []);
  if (!entries.length) return { onBattery: false, source: 'unknown' };

  let sawMainsOnline = false;
  let sawBattery = false;
  let sawDischarging = false;
  let sawAcBatteryStatus = false;

  for (const name of entries) {
    const dir = path.join(base, name);
    const type = (await fs.readFile(path.join(dir, 'type'), 'utf8').catch(() => '')).trim().toLowerCase();
    if (type === 'mains') {
      const online = (await fs.readFile(path.join(dir, 'online'), 'utf8').catch(() => '')).trim();
      if (online === '1') sawMainsOnline = true;
    } else if (type === 'battery') {
      sawBattery = true;
      const status = (await fs.readFile(path.join(dir, 'status'), 'utf8').catch(() => '')).trim().toLowerCase();
      if (status === 'discharging') sawDischarging = true;
      else if (status === 'charging' || status === 'full' || status === 'not charging') sawAcBatteryStatus = true;
    }
  }

  if (sawMainsOnline) return { onBattery: false, source: 'ac' };
  if (sawDischarging) return { onBattery: true, source: 'battery' };
  if (sawBattery && sawAcBatteryStatus) return { onBattery: false, source: 'ac' };
  // Fail closed when a battery exists and neither mains nor battery status confirms AC power
  if (sawBattery) return { onBattery: true, source: 'unknown' };
  return { onBattery: false, source: 'unknown' };
}

async function detectLinuxPower() {
  return detectLinuxPowerFromDir('/sys/class/power_supply');
}

async function detectMacPower() {
  const out = await runProbeCmd('pmset', ['-g', 'batt']);
  if (!out) return { onBattery: true, source: 'unknown' };
  if (/Battery Power/i.test(out)) return { onBattery: true, source: 'battery' };
  if (/AC Power/i.test(out)) return { onBattery: false, source: 'ac' };
  return { onBattery: true, source: 'unknown' };
}

async function detectWindowsPower() {
  const script = [
    '$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue;',
    'if (-not $b) { "AC" }',
    'elseif (@($b | Where-Object { $_.BatteryStatus -in @(1, 4, 5) }).Count -gt 0) { "BATTERY" }',
    'else { "AC" }',
  ].join(' ');
  const out = await runProbeCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  if (!out) return { onBattery: true, source: 'unknown' };
  const trimmed = out.trim().toUpperCase();
  if (trimmed.includes('BATTERY')) return { onBattery: true, source: 'battery' };
  if (trimmed.includes('AC')) return { onBattery: false, source: 'ac' };
  return { onBattery: true, source: 'unknown' };
}

/**
 * Inspect whether the machine is currently running on battery power.
 * Pass `{ probe }` in tests to inject a deterministic async/sync power probe.
 */
export async function getPowerStatus({ forceRefresh = false, probe = null } = {}) {
  if (typeof probe === 'function') {
    const res = await probe();
    if (typeof res === 'boolean') {
      return { onBattery: res, source: res ? 'battery' : 'ac', checkedAt: Date.now() };
    }
    return {
      onBattery: Boolean(res?.onBattery),
      source: res?.source || (res?.onBattery ? 'battery' : 'ac'),
      checkedAt: Date.now(),
    };
  }

  if (known) {
    const onBattery = Boolean(known());
    return { onBattery, source: onBattery ? 'battery' : 'ac', checkedAt: Date.now() };
  }

  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedAt < CACHE_TTL_MS) {
    return cachedStatus;
  }

  let detected;
  if (process.platform === 'linux') detected = await detectLinuxPower();
  else if (process.platform === 'darwin') detected = await detectMacPower();
  else if (process.platform === 'win32') detected = await detectWindowsPower();
  else detected = { onBattery: false, source: 'unknown' };

  cachedStatus = { ...detected, checkedAt: Date.now() };
  cachedAt = cachedStatus.checkedAt;
  return cachedStatus;
}

export function resetPowerCache() {
  cachedStatus = null;
  cachedAt = 0;
}
