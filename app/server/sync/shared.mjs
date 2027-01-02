// Lightweight check for whether an archive is in a synced folder or shared with another computer.
// Inspects only path segments and bounded directory entries (never walks archive content).
import fs from 'node:fs/promises';
import path from 'node:path';
import { isSyncedFolder } from '../check/files.mjs';
import { legacyLocalKeysFor, localComputerKey, localHistoryTag } from './archive-meta.mjs';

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
 * Return true when another computer's mark lies in `archiveDir`:
 * another computer's peer file in `.alexandria/peers/`, another computer's day snapshot
 * in `history/days/` or rename log in `history/renamed/`, or another computer's local
 * state marker in `.alexandria/settings-state-*.json`.
 * Two processes on the SAME computer (e.g. main server and connector) share `localMarkerKey`
 * and do not trigger this check.
 */
export async function hasOtherComputerMark(archiveDir) {
  if (!archiveDir) return false;
  const base = path.resolve(archiveDir);
  const selfId = activeInstances.get(archiveKey(base)) || null;
  const ownComputer = localComputerKey();
  const legacyKeys = legacyLocalKeysFor(base);
  try {
    const ownMarker = JSON.parse(
      await fs.readFile(path.join(base, '.alexandria', `settings-state-${ownComputer}.json`), 'utf8')
    );
    if (Array.isArray(ownMarker?.migratedFrom)) {
      for (const k of ownMarker.migratedFrom) {
        if (typeof k === 'string' && k) legacyKeys.add(k);
      }
    }
  } catch {}
  const isOwnComputerKey = (key) => typeof key === 'string' && (key === ownComputer || legacyKeys.has(key));

  const peersDir = path.join(base, '.alexandria', 'peers');
  const peerEntries = await fs.readdir(peersDir, { withFileTypes: true }).catch(() => []);
  for (const e of peerEntries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    if (selfId && e.name === `${selfId}.json`) continue;
    try {
      const data = JSON.parse(await fs.readFile(path.join(peersDir, e.name), 'utf8'));
      if (!data || typeof data !== 'object') continue;
      if (selfId && data.instanceId === selfId) continue;
      if (isOwnComputerKey(data.computer)) continue;
      if (!selfId && ownMachineId && data.machineId === ownMachineId && Number(data.pid) === process.pid) continue;
      return true;
    } catch {
      // Ignore half-written or unreadable peer files here.
    }
  }

  const fileTag = await fs
    .readFile(path.join(base, '.alexandria', 'machine-id'), 'utf8')
    .then((s) => s.trim().toLowerCase(), () => '');
  const ownTag = fileTag || localHistoryTag() || '';
  const tags = new Set();
  if (ownTag) tags.add(ownTag);

  const daysDir = path.join(base, 'history', 'days');
  const dayEntries = await fs.readdir(daysDir, { withFileTypes: true }).catch(() => []);
  for (const e of dayEntries) {
    if (!e.isFile()) continue;
    const m = /^\d{4}-\d{2}-\d{2}-([a-z0-9][a-z0-9_-]*)\.json$/i.exec(e.name);
    if (!m) continue;
    const tag = m[1].toLowerCase();
    if (tag === 'cp' || /^cp-\d+$/.test(tag)) continue;
    if (!ownTag || tag !== ownTag) return true;
    tags.add(tag);
    if (tags.size > 1) return true;
  }

  const renamedDir = path.join(base, 'history', 'renamed');
  const renamedEntries = await fs.readdir(renamedDir, { withFileTypes: true }).catch(() => []);
  for (const e of renamedEntries) {
    if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
    const tag = e.name.slice(0, -'.jsonl'.length).toLowerCase();
    if (!tag) continue;
    if (!ownTag || tag !== ownTag) return true;
    tags.add(tag);
    if (tags.size > 1) return true;
  }

  const alexDir = path.join(base, '.alexandria');
  const alexEntries = await fs.readdir(alexDir, { withFileTypes: true }).catch(() => []);
  for (const e of alexEntries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    if (e.name.startsWith('settings-state-')) {
      const key = e.name.slice('settings-state-'.length, -'.json'.length);
      if (isOwnComputerKey(key)) continue;
      try {
        const raw = JSON.parse(await fs.readFile(path.join(alexDir, e.name), 'utf8'));
        if (raw && isOwnComputerKey(raw.computer)) continue;
      } catch {}
      return true;
    }
    if (e.name.startsWith('known-folders-')) {
      const key = e.name.slice('known-folders-'.length, -'.json'.length);
      if (isOwnComputerKey(key)) continue;
      return true;
    }
  }

  return false;
}

/**
 * Return true when `archiveDir` lives in a cloud-synced folder or shows presence
 * from another computer (another peer file or another computer's day snapshot).
 */
export async function isSharedArchive(archiveDir) {
  if (!archiveDir) return false;
  const base = path.resolve(archiveDir);
  if (isSyncedFolder(base)) return true;
  return hasOtherComputerMark(base);
}
