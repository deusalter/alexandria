// Lightweight check for whether an archive is in a synced folder or shared with another computer.
// Inspects only path segments and bounded directory entries (never walks archive content).
import fs from 'node:fs/promises';
import path from 'node:path';
import { isSyncedFolder } from '../check/files.mjs';

const activeInstances = new Map(); // normalizedArchiveDir -> instanceId
let ownMachineId = null;

function archiveKey(archiveDir) {
  const resolved = path.resolve(archiveDir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Record the active sync monitor instance for `archiveDir`. */
export function noteSyncInstance(archiveDir, instanceId, machineId = null) {
  if (machineId) ownMachineId = machineId;
  activeInstances.set(archiveKey(archiveDir), instanceId);
}

/** Remove the recorded sync monitor instance when `archiveDir` closes. */
export function clearSyncInstance(archiveDir, instanceId = null) {
  const key = archiveKey(archiveDir);
  if (!instanceId || activeInstances.get(key) === instanceId) {
    activeInstances.delete(key);
  }
}

/**
 * Return true when `archiveDir` lives in a cloud-synced folder or shows presence
 * from another computer (another peer file or another computer's day snapshot).
 */
export async function isSharedArchive(archiveDir) {
  if (!archiveDir) return false;
  const base = path.resolve(archiveDir);
  if (isSyncedFolder(base)) return true;

  const selfId = activeInstances.get(archiveKey(base)) || null;
  const peersDir = path.join(base, '.alexandria', 'peers');
  const peerEntries = await fs.readdir(peersDir, { withFileTypes: true }).catch(() => []);
  for (const e of peerEntries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    if (selfId && e.name === `${selfId}.json`) continue;
    try {
      const data = JSON.parse(await fs.readFile(path.join(peersDir, e.name), 'utf8'));
      if (!data || typeof data !== 'object') continue;
      if (selfId && data.instanceId === selfId) continue;
      if (!selfId && ownMachineId && data.machineId === ownMachineId && Number(data.pid) === process.pid) continue;
      return true;
    } catch {
      // Ignore half-written or unreadable peer files here.
    }
  }

  const daysDir = path.join(base, 'history', 'days');
  const dayEntries = await fs.readdir(daysDir, { withFileTypes: true }).catch(() => []);
  if (dayEntries.length) {
    const ownTag = await fs
      .readFile(path.join(base, '.alexandria', 'machine-id'), 'utf8')
      .then((s) => s.trim().toLowerCase(), () => '');
    const tags = new Set();
    for (const e of dayEntries) {
      if (!e.isFile()) continue;
      const m = /^\d{4}-\d{2}-\d{2}-([a-z0-9][a-z0-9_-]*)\.json$/i.exec(e.name);
      if (!m) continue;
      const tag = m[1].toLowerCase();
      if (tag === 'cp' || /^cp-\d+$/.test(tag)) continue;
      if (ownTag && tag !== ownTag) return true;
      tags.add(tag);
      if (tags.size > 1) return true;
    }
  }

  return false;
}
