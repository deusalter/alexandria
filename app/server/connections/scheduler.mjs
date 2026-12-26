// Unasked background discovery scheduler for Alexandria.
// Guarantees:
// - Strictly OFF until the reader explicitly switches mode to 'daily'.
// - Never runs while on battery power (when respectBattery is true).
// - Never runs while the reader is typing or active (within idleSeconds).
// - Strictly honors perDay discovery target and daily agent-call ceiling.
// - The morning page of the coming day (../morning.mjs) is made under the same limits, before a discovery is looked for.
// - Single-flight (never overlaps runs) and stops cleanly on server close.
// - Sleeps when there is nothing to do: off, no timer is set until the settings are saved or you write something.

import path from 'node:path';
import { todayIso } from '../fs-atomic.mjs';
import { getPowerStatus } from './power.mjs';
import { CALLS } from './reads.mjs';
import { getDiscoverySettings } from './store.mjs';
import { lookForOne } from './finding.mjs';
import { isAgentsTrouble } from './judge.mjs';
import { NOT_ASKED } from './index.mjs';
import { composeMorning, morningDue } from '../morning.mjs';

const DEFAULT_POLL_MS = 60_000;
const REST_MS = 15 * 60_000; // when no agent was asked: on battery, enough for today, or nothing left to compare. Asking about the battery starts a program on Windows
const TROUBLE_REST_MS = 4 * 60 * 60_000; // when the agent is at its limit, signed out or not to be reached: every try would count against the day's calls, which are yours
const schedulersByArchive = new Map();

export function createDiscoveryScheduler({
  archiveDir,
  pollIntervalMs = DEFAULT_POLL_MS,
  powerProbe = null,
  runner = null,
  nowFn = () => Date.now(),
  dateFn = () => todayIso(),
} = {}) {
  const resolvedDir = path.resolve(archiveDir);
  let timer = null;
  let running = false;
  let busy = false;
  let activeAbort = null;
  let lastActivityAt = nowFn();
  let lastRunAt = null;
  let lastOutcome = null;
  let restsUntil = 0; // after a trouble of the agent's own; what you ask for yourself does not wait for it

  function recordActivity(ts = null) {
    lastActivityAt = typeof ts === 'number' && Number.isFinite(ts) ? ts : nowFn();
    if (busy && activeAbort) {
      try { activeAbort.abort(); } catch {}
    }
    if (running && !timer) next(pollIntervalMs); // it slept
    return lastActivityAt;
  }

  async function evaluateGate({ forcePowerRefresh = false } = {}) {
    const date = dateFn();
    const settings = await getDiscoverySettings(resolvedDir, { date });
    const needPower =
      settings.mode === 'daily' && !settings.asks &&
      settings.respectBattery &&
      settings.usedToday < settings.ceiling;
    const power = (needPower || typeof powerProbe === 'function')
      ? await getPowerStatus({ forceRefresh: forcePowerRefresh, probe: powerProbe })
      : { onBattery: false, source: 'skipped' };
    const now = nowFn();
    const idleMs = Math.max(0, now - lastActivityAt);
    const needIdleMs = settings.idleSeconds * 1000;

    let pausedReason = null;
    if (settings.mode === 'off') {
      pausedReason = 'Off until you turn discoveries on.';
    } else if (settings.mode === 'ask') {
      pausedReason = 'Only looks when you ask.';
    } else if (settings.asks) {
      pausedReason = NOT_ASKED;
    } else if (settings.usedToday >= settings.ceiling) {
      pausedReason = `Daily ceiling of ${settings.ceiling} agent calls reached.`;
    } else if (settings.respectBattery && power.onBattery) {
      pausedReason = 'Paused while running on battery power.';
    } else if (idleMs < needIdleMs) {
      pausedReason = 'Paused while you are typing or active.';
    }
    const mayCall = pausedReason === null; // an agent may be asked something; whether for a discovery is said next
    if (settings.mode === 'daily' && !settings.asks && settings.usedToday < settings.ceiling && settings.foundToday >= settings.perDay) {
      pausedReason = `Daily target of ${settings.perDay} discoveries reached.`;
    }

    return {
      eligible: pausedReason === null,
      mayCall,
      pausedReason,
      settings,
      power,
      date,
      idleSecondsElapsed: Math.floor(idleMs / 1000),
    };
  }

  async function getStatus() {
    const gate = await evaluateGate();
    return {
      running,
      busy,
      eligible: gate.eligible,
      pausedReason: gate.pausedReason,
      onBattery: gate.power.onBattery,
      powerSource: gate.power.source,
      lastActivityAt,
      lastRunAt,
      lastOutcome,
      settings: gate.settings,
    };
  }

  function abortActive() {
    if (activeAbort) {
      try { activeAbort.abort(); } catch {}
      activeAbort = null;
    }
  }

  async function tick({ runnerOverride = null } = {}) {
    if (busy) {
      return { ran: false, skippedReason: 'A discovery check is already running.' };
    }
    busy = true;
    let ac = null;
    try {
      const gate = await evaluateGate({ forcePowerRefresh: true });
      const day = gate.mayCall ? await morningDue(resolvedDir, { now: nowFn(), date: gate.date }) : null;
      if (day) {
        ac = new AbortController();
        activeAbort = ac;
        lastRunAt = nowFn();
        const morning = await composeMorning(resolvedDir, {
          day,
          agent: gate.settings.agent,
          date: gate.date,
          now: nowFn(),
          runner: runnerOverride || runner,
          signal: ac.signal,
          shouldContinue: async () => (await evaluateGate()).mayCall,
        });
        if (morning.status !== 'empty') { // nobody was asked: a discovery may still be looked for
          lastOutcome = { at: nowFn(), status: morning.status, reason: morning.reason || null, morning: day };
          return { ran: true, morning };
        }
      }
      if (!gate.eligible) {
        return { ran: false, skippedReason: gate.pausedReason };
      }

      if (nowFn() < restsUntil) return { ran: false, skippedReason: lastOutcome?.reason || 'The agent cannot answer.' };

      ac = new AbortController();
      activeAbort = ac;
      lastRunAt = nowFn();

      const remainingCalls = Math.max(1, gate.settings.ceiling - gate.settings.usedToday);
      const result = await lookForOne(resolvedDir, {
        unasked: true,
        agent: gate.settings.agent,
        maxAttempts: Math.min(CALLS.unasked, remainingCalls),
        signal: ac.signal,
        runner: runnerOverride || runner,
        date: gate.date,
        shouldContinue: async () => {
          const g = await evaluateGate({ forcePowerRefresh: true });
          return g.eligible ? { ok: true } : { ok: false, reason: g.pausedReason };
        },
      });
      lastOutcome = {
        at: nowFn(),
        status: result.status,
        discoveryId: result.discovery?.id || null,
        reason: result.reason || null,
        attempts: result.attempts || 0,
      };
      return { ran: true, result };
    } catch (err) {
      if (isAgentsTrouble(err)) restsUntil = nowFn() + TROUBLE_REST_MS;
      lastOutcome = {
        at: nowFn(),
        status: err?.aborted ? 'cancelled' : 'error',
        reason: err?.message || String(err),
      };
      return { ran: true, error: err?.message || String(err) };
    } finally {
      busy = false;
      if (ac && activeAbort === ac) activeAbort = null;
    }
  }

  function next(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => { look().catch(() => {}); }, Math.max(1_000, ms));
    if (typeof timer.unref === 'function') timer.unref();
  }

  /** One look, and when the next is due. None is when you turned discoveries off. */
  async function look() {
    const mine = timer;
    let wait = REST_MS;
    try {
      const settings = await getDiscoverySettings(resolvedDir, { date: dateFn() });
      if (settings.mode !== 'daily' || settings.asks) wait = null; // your yes, or another choice, wakes it
      else {
        const still = () => settings.idleSeconds * 1000 - (nowFn() - lastActivityAt); // how long until you have been
        if (still() <= 0 && (await tick()).result?.attempts) wait = pollIntervalMs;
        if (still() > 0) wait = still();
      }
    } finally {
      if (timer === mine) { // else it was stopped, or the settings were saved meanwhile
        timer = null;
        if (wait !== null) next(wait);
      }
    }
  }

  function start() {
    if (running) return;
    running = true;
    next(pollIntervalMs);
  }

  /** The settings were saved: they may have woken it. */
  function settingsChanged() {
    restsUntil = 0; // it may be another agent
    if (running) next(pollIntervalMs);
  }

  function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (activeAbort) {
      try { activeAbort.abort(); } catch {}
      activeAbort = null;
    }
  }

  return {
    archiveDir: resolvedDir,
    start,
    stop,
    abortActive,
    tick,
    recordActivity,
    settingsChanged,
    getStatus,
    evaluateGate,
  };
}

export function ensureDiscoveryScheduler(archiveDir, opts = {}) {
  const key = path.resolve(archiveDir);
  let entry = schedulersByArchive.get(key);
  if (!entry) {
    entry = { sched: createDiscoveryScheduler({ archiveDir: key, ...opts }), refs: 0 };
    schedulersByArchive.set(key, entry);
  }
  entry.refs += 1;
  entry.sched.start();
  return entry.sched;
}

export function getDiscoveryScheduler(archiveDir) {
  return schedulersByArchive.get(path.resolve(archiveDir))?.sched || null;
}

export function recordArchiveActivity(archiveDir, ts = null) {
  const sched = getDiscoveryScheduler(archiveDir);
  if (sched) return sched.recordActivity(ts);
  return typeof ts === 'number' && Number.isFinite(ts) ? ts : Date.now();
}

export function stopDiscoveryScheduler(archiveDir, { force = false } = {}) {
  const key = path.resolve(archiveDir);
  const entry = schedulersByArchive.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (force || entry.refs === 0) {
    entry.sched.stop();
    schedulersByArchive.delete(key);
  }
}

export function stopAllDiscoverySchedulers() {
  for (const entry of schedulersByArchive.values()) entry.sched.stop();
  schedulersByArchive.clear();
}
