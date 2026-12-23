import path from 'node:path';

const gates = new Map(); // resolvedArchiveDir -> GateState

function getGate(archiveDir) {
  const key = path.resolve(archiveDir);
  let gate = gates.get(key);
  if (!gate) {
    gate = {
      activeShared: 0,
      exclusiveActive: false,
      exclusiveQueue: [],
      sharedWaiters: [],
      drainWaiters: [],
    };
    gates.set(key, gate);
  }
  return { key, gate };
}

function maybeCleanupGate(key, gate) {
  if (
    gate.activeShared === 0 &&
    !gate.exclusiveActive &&
    gate.exclusiveQueue.length === 0 &&
    gate.sharedWaiters.length === 0 &&
    gate.drainWaiters.length === 0
  ) {
    gates.delete(key);
  }
}

function flushSharedWaiters(gate) {
  if (gate.exclusiveActive || gate.exclusiveQueue.length > 0) return false;
  if (gate.sharedWaiters.length === 0) return false;
  const waiters = gate.sharedWaiters.splice(0, gate.sharedWaiters.length);
  for (const grant of waiters) {
    grant();
  }
  return true;
}

function notifyDrainIfEmpty(gate) {
  if (gate.activeShared === 0 && gate.drainWaiters.length > 0) {
    const waiters = gate.drainWaiters.splice(0, gate.drainWaiters.length);
    for (const wake of waiters) {
      wake();
    }
  }
}

/**
 * Acquire a shared request slot for `archiveDir`.
 * Waits cleanly if an exclusive restore or recovery is active or waiting to run.
 * Returns a one-shot release function that MUST be called in a `finally` block.
 */
export async function enterArchiveRequest(archiveDir) {
  const { key, gate } = getGate(archiveDir);
  while (gate.exclusiveActive || gate.exclusiveQueue.length > 0) {
    await new Promise((resolve) => {
      gate.sharedWaiters.push(resolve);
    });
  }
  return takeSlot(key, gate);
}

function takeSlot(key, gate) {
  gate.activeShared += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    gate.activeShared = Math.max(0, gate.activeShared - 1);
    notifyDrainIfEmpty(gate);
    maybeCleanupGate(key, gate);
  };
}

/**
 * Another slot while one is already held, also when a restore is waiting: for work a request hands on, which must not
 * fall between the request and the restore. Returns its release, or null when nothing holds the archive.
 */
export function keepArchiveRequest(archiveDir) {
  const { key, gate } = getGate(archiveDir);
  if (gate.activeShared === 0) {
    maybeCleanupGate(key, gate);
    return null;
  }
  return takeSlot(key, gate);
}

/**
 * Run `fn` with exclusive access to `archiveDir`:
 * - Blocks new incoming `enterArchiveRequest` calls until `fn` completes.
 * - Waits for all already-in-flight shared requests on `archiveDir` to finish. If one is still running after
 *   `drainTimeoutMs`, `fn` is not run and the caller is told to try again: nothing is restored under a write.
 * - Releases waiting requests immediately once `fn` completes (or throws).
 */
export async function withExclusiveArchiveAccess(archiveDir, fn, { drainTimeoutMs = 10_000 } = {}) {
  const { key, gate } = getGate(archiveDir);

  if (gate.exclusiveActive) {
    await new Promise((resolve) => {
      gate.exclusiveQueue.push(resolve);
    });
  }
  gate.exclusiveActive = true;

  try {
    const deadline = Date.now() + drainTimeoutMs;
    while (gate.activeShared > 0) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, remaining);
        if (typeof timer.unref === 'function') timer.unref();
        gate.drainWaiters.push(finish);
      });
    }
    if (gate.activeShared > 0) {
      const busy = new Error('Alexandria is still busy with something else, perhaps an answer from an agent or books still coming in. Try again when it has finished.');
      busy.statusCode = 409;
      throw busy;
    }
    return await fn();
  } finally {
    const nextExclusive = gate.exclusiveQueue.shift();
    if (nextExclusive) {
      nextExclusive();
    } else {
      gate.exclusiveActive = false;
      const woke = flushSharedWaiters(gate);
      if (!woke) maybeCleanupGate(key, gate);
    }
  }
}
