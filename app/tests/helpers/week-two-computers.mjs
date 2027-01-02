// Shared harness for "a week on two computers":
// Runs two Alexandria servers on two synced folders with a delayed, out-of-order sync
// stand-in (offline days, NFD filenames, and conflict copies including chained copies).
// Exercises writing, notes, chapters, margin notes, marks, reading positions, folders,
// renames, deletions, conflict merges, and folder settings across both computers, demanding:
//   1. Zero server errors or crashes.
//   2. Folder settings hold on both computers at every step.
//   3. Zero lost sentences after full convergence on both sides.
//   4. Identical converged state on both sides at the end of the week.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../../server/fs-atomic.mjs';
import { startServer } from '../../server/index.mjs';
import { createMcpDispatcher } from '../../server/mcp/index.mjs';
import { exclusionsForAgents, getExclusions } from '../../server/memory/privacy.mjs';
import { agentAccess, isNoteAllowedForAgents } from '../../server/notes/privacy.mjs';
import { closeNoteIndex } from '../../server/notes/index-db.mjs';
import { retiredLedgerPath, setIdenticalCopyQuietMs } from '../../server/sync/identical-hold.mjs';

const MS_ID = 'ms-salt';
const WORK_ID = 'w-harbor';
const HOST_TAG = { pc: 'DESKTOP-PC12345', mac: 'Elenas-MacBook-Pro' };

const SYNC_ROOTS = new Set([
  'books',
  'notes',
  'manuscripts',
  'memory',
  'privacy',
  'state.json',
  'archive.json',
]);

function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function shouldSyncRel(rel) {
  if (!rel || rel.includes('/.') || rel.startsWith('.')) {
    return /^\.alexandria\/peers\/[^/]+\.json$/i.test(rel);
  }
  const top = rel.split('/')[0];
  if (!SYNC_ROOTS.has(top)) return false;
  if (rel.endsWith('.tmp')) return false;
  return true;
}

async function scanSyncedFiles(dir) {
  const out = new Map();
  async function walk(abs, prefix) {
    const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name === '.trash' || e.name === 'trash' || e.name === 'history') continue;
        if (e.name === '.alexandria') {
          await walk(path.join(abs, '.alexandria', 'peers'), '.alexandria/peers');
          continue;
        }
        if (!prefix && !SYNC_ROOTS.has(e.name)) continue;
        await walk(path.join(abs, e.name), rel);
      } else if (e.isFile()) {
        const nfcRel = rel.normalize('NFC');
        if (!shouldSyncRel(nfcRel)) continue;
        try {
          const full = path.join(abs, e.name);
          const [buf, st] = await Promise.all([fs.readFile(full), fs.stat(full)]);
          out.set(nfcRel, { diskRel: rel, buf, hash: sha256(buf), mtimeMs: st.mtimeMs });
        } catch {
          // Transient unlink/rename while server writes: skip this tick.
        }
      }
    }
  }
  await walk(dir, '');
  return out;
}

async function writeRelAtomic(rootDir, rel, buf, mtimeMs = null) {
  const full = path.join(rootDir, ...rel.split('/'));
  await fs.mkdir(path.dirname(full), { recursive: true });
  await atomicWriteFile(full, buf);
  if (typeof mtimeMs === 'number' && Number.isFinite(mtimeMs) && mtimeMs > 0) {
    const dt = new Date(mtimeMs);
    await fs.utimes(full, dt, dt).catch(() => {});
  }
}

async function removeRel(rootDir, rel) {
  const full = path.join(rootDir, ...rel.split('/'));
  await fs.rm(full, { force: true }).catch(() => {});
  let cur = path.dirname(full);
  const stop = path.join(rootDir, 'memory', 'notes');
  while (cur.startsWith(stop) && cur !== stop) {
    const rem = await fs.readdir(cur).catch(() => ['x']);
    if (rem.length > 0) break;
    await fs.rmdir(cur).catch(() => {});
    cur = path.dirname(cur);
  }
}

function conflictRelName(rel, hostTag, seq = 0) {
  const dir = path.posix.dirname(rel);
  const base = path.posix.basename(rel);
  const ext = path.posix.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const name = seq > 0 ? `${stem}-${hostTag}-${seq}${ext}` : `${stem}-${hostTag}${ext}`;
  return dir === '.' ? name : `${dir}/${name}`;
}

function tagPeerBufForSide(rel, buf, side) {
  if (!rel.startsWith('.alexandria/peers/')) return buf;
  try {
    const obj = JSON.parse(buf.toString('utf8'));
    if (obj && typeof obj === 'object') {
      obj.computer = side === 'pc' ? 'sim-pc-000001' : 'sim-mac-000002';
      return Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8');
    }
  } catch {}
  return buf;
}

class SyncStandIn {
  constructor(dirs, rng, { writeGapMaxMs = 0 } = {}) {
    this.dirs = dirs;
    this.rng = rng;
    this.writeGapMaxMs = Math.max(0, Number(writeGapMaxMs) || 0);
    this.online = { pc: true, mac: true };
    this.cloud = new Map();
    this.sideBase = { pc: new Map(), mac: new Map() };
    this.conflictCopiesMade = 0;
    // Pending second halves of split conflict writes (models copy-first then new-file, and
    // new-file-first then copy, with 0..90s simulated gap between the two writes).
    this.pendingWrites = [];
    this.reservedCopyRels = new Set();
  }

  async initFromShared() {
    const pcFiles = await scanSyncedFiles(this.dirs.pc);
    const macFiles = await scanSyncedFiles(this.dirs.mac);
    for (const [rel, info] of pcFiles) {
      if (rel.startsWith('.alexandria/peers/')) continue;
      this.cloud.set(rel, { buf: info.buf, hash: info.hash, mtimeMs: info.mtimeMs });
      this.sideBase.pc.set(rel, info.hash);
      if (macFiles.get(rel)?.hash === info.hash) {
        this.sideBase.mac.set(rel, info.hash);
      }
    }
  }

  allocateCopyRel(rel, side, local, base) {
    let copyRel = conflictRelName(rel, HOST_TAG[side]);
    let tries = 0;
    while (
      this.cloud.has(copyRel) ||
      local.has(copyRel) ||
      base.has(copyRel) ||
      this.reservedCopyRels.has(copyRel)
    ) {
      tries += 1;
      if (tries <= 2) {
        copyRel = conflictRelName(copyRel, HOST_TAG[side]);
      } else {
        copyRel = conflictRelName(rel, HOST_TAG[side], tries);
      }
    }
    return copyRel;
  }

  hasPendingMainFor(side, rel) {
    return this.pendingWrites.some((p) => p.kind === 'replace-main' && p.side === side && p.rel === rel);
  }

  async deliverPendingWrites({ step = 0, flush = false } = {}) {
    let ops = 0;
    const stillPending = [];
    for (const item of this.pendingWrites) {
      if (!flush && (!this.online[item.side] || step < item.deliverAtStep)) {
        stillPending.push(item);
        continue;
      }
      const base = this.sideBase[item.side];
      if (item.kind === 'replace-main') {
        const curAbs = path.join(this.dirs[item.side], ...item.locDiskRel.split('/'));
        const liveBuf = await fs.readFile(curAbs).catch(() => null);
        const liveHash = liveBuf ? sha256(liveBuf) : null;
        if (liveBuf && liveHash !== item.expectedLocHash) {
          // Local file was edited again during the split-write window: preserve those newer edits too.
          const localNow = await scanSyncedFiles(this.dirs[item.side]);
          const extraCopy = this.allocateCopyRel(item.rel, item.side, localNow, base);
          const extraTarget = item.side === 'mac' && this.rng() < 0.15 ? extraCopy.normalize('NFD') : extraCopy;
          await writeRelAtomic(this.dirs[item.side], extraTarget, liveBuf);
          this.cloud.set(extraCopy, { buf: liveBuf, hash: liveHash });
          base.set(extraCopy, liveHash);
          this.conflictCopiesMade += 1;
        }
        if (item.copyRel) {
          this.reservedCopyRels.delete(item.copyRel);
          const copyAbs = path.join(this.dirs[item.side], ...item.copyTarget.split('/'));
          const [copyLive, copySt] = await Promise.all([
            fs.readFile(copyAbs).catch(() => null),
            fs.stat(copyAbs).catch(() => null),
          ]);
          if (copyLive) {
            const copyHash = sha256(copyLive);
            this.cloud.set(item.copyRel, { buf: copyLive, hash: copyHash, mtimeMs: copySt?.mtimeMs || Date.now() });
            base.set(item.copyRel, copyHash);
          }
        }
        const latestCld = this.cloud.get(item.rel) || item.cld;
        if (item.locDiskRel !== item.mainTarget) {
          await removeRel(this.dirs[item.side], item.locDiskRel);
        }
        await writeRelAtomic(this.dirs[item.side], item.mainTarget, latestCld.buf, latestCld.mtimeMs);
        base.set(item.rel, latestCld.hash);
        ops += 1;
      } else if (item.kind === 'write-copy') {
        this.reservedCopyRels.delete(item.copyRel);
        await writeRelAtomic(this.dirs[item.side], item.copyTarget, item.buf);
        if (item.preserveOldMtime) {
          const oldAt = new Date(Date.now() - 3600_000);
          await fs.utimes(path.join(this.dirs[item.side], ...item.copyTarget.split('/')), oldAt, oldAt).catch(() => {});
        }
        this.cloud.set(item.copyRel, { buf: item.buf, hash: item.hash });
        base.set(item.copyRel, item.hash);
        ops += 1;
      }
    }
    this.pendingWrites = stillPending;
    return ops;
  }

  async syncStep({ budget = 4, step = 0, flush = false } = {}) {
    const touched = { pc: false, mac: false };
    let ops = await this.deliverPendingWrites({ step, flush });
    const sides = this.rng() < 0.5 ? ['pc', 'mac'] : ['mac', 'pc'];

    for (const side of sides) {
      if (!this.online[side] || ops >= budget) continue;
      const local = await scanSyncedFiles(this.dirs[side]);
      const base = this.sideBase[side];
      const allRels = [...new Set([...local.keys(), ...this.cloud.keys(), ...base.keys()])].sort();
      for (let i = allRels.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.rng() * (i + 1));
        [allRels[i], allRels[j]] = [allRels[j], allRels[i]];
      }

      for (const rel of allRels) {
        if (ops >= budget) break;
        if (this.hasPendingMainFor(side, rel) || this.reservedCopyRels.has(rel)) continue;
        const loc = local.get(rel) || null;
        const cld = this.cloud.get(rel) || null;
        const baseHash = base.get(rel) || null;
        const locHash = loc ? loc.hash : null;
        const cldHash = cld ? cld.hash : null;

        if (locHash === cldHash) {
          if (locHash) base.set(rel, locHash);
          else base.delete(rel);
          continue;
        }

        const localChanged = locHash !== baseHash;
        const cloudChanged = cldHash !== baseHash;

        if (localChanged && !cloudChanged) {
          if (loc) {
            const upBuf = tagPeerBufForSide(rel, loc.buf, side);
            const upHash = upBuf === loc.buf ? loc.hash : sha256(upBuf);
            this.cloud.set(rel, { buf: upBuf, hash: upHash, mtimeMs: loc.mtimeMs });
            base.set(rel, loc.hash);
          } else {
            this.cloud.delete(rel);
            base.delete(rel);
          }
          ops += 1;
        } else if (!localChanged && cloudChanged) {
          // Re-check current disk bytes right before replacing so a concurrent background
          // server write (e.g. deferred reconcile) is never blindly overwritten.
          const currentAbs = path.join(this.dirs[side], ...(loc ? loc.diskRel : rel).split('/'));
          const liveBuf = await fs.readFile(currentAbs).catch(() => null);
          const liveHash = liveBuf ? sha256(liveBuf) : null;
          if (liveHash !== locHash) {
            continue; // changed concurrently on disk; handle with fresh state on next pass
          }
          if (this.writeGapMaxMs > 0 && !flush) {
            const gapMs = Math.floor(this.rng() * (this.writeGapMaxMs + 1));
            if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
            const liveBuf2 = await fs.readFile(currentAbs).catch(() => null);
            const liveHash2 = liveBuf2 ? sha256(liveBuf2) : null;
            if (liveHash2 !== locHash) {
              continue; // changed during the gap; re-evaluate on next pass
            }
          }
          if (cld) {
            const targetRel = side === 'mac' && this.rng() < 0.15 ? rel.normalize('NFD') : rel;
            if (loc && loc.diskRel !== targetRel) {
              await removeRel(this.dirs[side], loc.diskRel);
            }
            await writeRelAtomic(this.dirs[side], targetRel, cld.buf, cld.mtimeMs);
            base.set(rel, cld.hash);
          } else if (loc) {
            await removeRel(this.dirs[side], loc.diskRel);
            base.delete(rel);
          }
          touched[side] = true;
          ops += 1;
        } else {
          if (rel.startsWith('.alexandria/peers/')) {
            if (loc) {
              const upBuf = tagPeerBufForSide(rel, loc.buf, side);
              const upHash = upBuf === loc.buf ? loc.hash : sha256(upBuf);
              this.cloud.set(rel, { buf: upBuf, hash: upHash, mtimeMs: loc.mtimeMs });
              base.set(rel, loc.hash);
            }
            ops += 1;
            continue;
          }
          if (loc && cld) {
            const currentAbs = path.join(this.dirs[side], ...loc.diskRel.split('/'));
            const liveBuf = await fs.readFile(currentAbs).catch(() => null);
            const liveHash = liveBuf ? sha256(liveBuf) : null;
            if (liveHash !== locHash) {
              continue;
            }
            const copyRel = this.allocateCopyRel(rel, side, local, base);
            const copyTarget = side === 'mac' && this.rng() < 0.15 ? copyRel.normalize('NFD') : copyRel;
            const mainTarget = side === 'mac' && this.rng() < 0.15 ? rel.normalize('NFD') : rel;
            const copyFirst = this.rng() < 0.65;
            // Model 0..90s between the two writes (0..3 steps during the week; 0 during final flush).
            const delaySteps = flush ? 0 : Math.floor(this.rng() * 4);
            const preserveOldMtime = this.rng() < 0.4;

            if (copyFirst) {
              // Copy written first (while original still holds the same local bytes), then remote replaces original.
              await writeRelAtomic(this.dirs[side], copyTarget, loc.buf, preserveOldMtime ? Date.now() - 3600_000 : loc.mtimeMs);
              local.set(copyRel, { diskRel: copyTarget, buf: loc.buf, hash: loc.hash, mtimeMs: loc.mtimeMs });
              if (delaySteps === 0) {
                let replaceMain = true;
                let copyForCloud = { buf: loc.buf, hash: loc.hash, mtimeMs: loc.mtimeMs };
                if (this.writeGapMaxMs > 0 && !flush) {
                  const gapMs = Math.floor(this.rng() * (this.writeGapMaxMs + 1));
                  if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
                  const copyAbs = path.join(this.dirs[side], ...copyTarget.split('/'));
                  const [copyLive, copySt, mainLive] = await Promise.all([
                    fs.readFile(copyAbs).catch(() => null),
                    fs.stat(copyAbs).catch(() => null),
                    fs.readFile(currentAbs).catch(() => null),
                  ]);
                  copyForCloud = copyLive
                    ? { buf: copyLive, hash: sha256(copyLive), mtimeMs: copySt?.mtimeMs || Date.now() }
                    : null;
                  if (!mainLive || sha256(mainLive) !== loc.hash) replaceMain = false;
                }
                if (copyForCloud) {
                  this.cloud.set(copyRel, copyForCloud);
                  base.set(copyRel, copyForCloud.hash);
                }
                if (replaceMain) {
                  if (loc.diskRel !== mainTarget) await removeRel(this.dirs[side], loc.diskRel);
                  await writeRelAtomic(this.dirs[side], mainTarget, cld.buf, cld.mtimeMs);
                  base.set(rel, cld.hash);
                }
              } else {
                this.reservedCopyRels.add(copyRel);
                this.pendingWrites.push({
                  kind: 'replace-main',
                  side,
                  rel,
                  mainTarget,
                  copyRel,
                  copyTarget,
                  locDiskRel: loc.diskRel,
                  expectedLocHash: loc.hash,
                  cld: { buf: cld.buf, hash: cld.hash, mtimeMs: cld.mtimeMs },
                  deliverAtStep: step + delaySteps,
                });
              }
            } else {
              // Remote written first, then conflict copy written after.
              // For settings files, write the copy immediately alongside so local settings are never
              // absent from disk mid-step; for prose/other files, allow the delayed gap too.
              const copyDelay = rel.startsWith('privacy/') ? 0 : delaySteps;
              if (loc.diskRel !== mainTarget) await removeRel(this.dirs[side], loc.diskRel);
              await writeRelAtomic(this.dirs[side], mainTarget, cld.buf, cld.mtimeMs);
              base.set(rel, cld.hash);
              if (copyDelay === 0) {
                if (this.writeGapMaxMs > 0 && !flush) {
                  const gapMs = Math.floor(this.rng() * (this.writeGapMaxMs + 1));
                  if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
                }
                await writeRelAtomic(this.dirs[side], copyTarget, loc.buf, loc.mtimeMs);
                this.cloud.set(copyRel, { buf: loc.buf, hash: loc.hash, mtimeMs: loc.mtimeMs });
                base.set(copyRel, loc.hash);
                local.set(copyRel, { diskRel: copyTarget, buf: loc.buf, hash: loc.hash, mtimeMs: loc.mtimeMs });
              } else {
                this.reservedCopyRels.add(copyRel);
                this.pendingWrites.push({
                  kind: 'write-copy',
                  side,
                  copyRel,
                  copyTarget,
                  buf: loc.buf,
                  hash: loc.hash,
                  preserveOldMtime,
                  deliverAtStep: step + copyDelay,
                });
              }
            }
            this.conflictCopiesMade += 1;
            touched[side] = true;
            ops += 1;
          } else if (loc && !cld) {
            this.cloud.set(rel, { buf: loc.buf, hash: loc.hash, mtimeMs: loc.mtimeMs });
            base.set(rel, loc.hash);
            ops += 1;
          } else if (!loc && cld) {
            const targetRel = side === 'mac' && this.rng() < 0.15 ? rel.normalize('NFD') : rel;
            await writeRelAtomic(this.dirs[side], targetRel, cld.buf, cld.mtimeMs);
            base.set(rel, cld.hash);
            touched[side] = true;
            ops += 1;
          }
        }
      }
    }

    return { delivered: ops, touched, pending: this.pendingWrites.length };
  }
}

function makeClient(srv) {
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
  return async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    if (res.status >= 500) {
      throw new Error(`HTTP ${res.status} on ${method} ${url}: ${text.slice(0, 300)}`);
    }
    return { status: res.status, ok: res.ok, data };
  };
}

async function seedLibrary(dir) {
  await ensureArchiveLayout(dir);
  const textDir = path.join(dir, 'books', WORK_ID, 'text');
  await fs.mkdir(textDir, { recursive: true });
  await atomicWriteJson(path.join(dir, 'books', WORK_ID, 'meta.json'), {
    id: WORK_ID,
    title: 'The Harbor Chronicles',
    short: 'Harbor Chronicles',
    author: 'Clara Vermeer',
    authorSort: 'Vermeer, Clara',
    year: 1894,
    language: 'English',
    kind: 'novel',
    status: 'reading',
    progress: 0.1,
    pages: 90,
    quotable: true,
    textIds: ['t-harbor-1', 't-harbor-2', 't-harbor-3'],
  });
  for (let ch = 1; ch <= 3; ch += 1) {
    const blocks = [{ id: `t-harbor-${ch}:1`, kind: 'h', text: `Chapter ${ch}` }];
    for (let p = 2; p <= 6; p += 1) {
      blocks.push({
        id: `t-harbor-${ch}:${p}`,
        kind: 'p',
        text: `Paragraph ${p} of chapter ${ch} along the granite quay where lanterns burned above the cold tide.`,
      });
    }
    await atomicWriteJson(path.join(textDir, `${String(ch).padStart(3, '0')}.json`), {
      id: `t-harbor-${ch}`,
      workId: WORK_ID,
      n: ch,
      title: `Chapter ${ch}`,
      short: `Ch ${ch}`,
      label: `Chapter ${ch}`,
      form: 'prose',
      words: 90,
      blocks,
      footnotes: [],
    });
  }

  const msDir = path.join(dir, 'manuscripts', MS_ID);
  await fs.mkdir(msDir, { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id: MS_ID,
    title: 'The Salt Assize',
    kind: 'novel',
    chapters: [
      { id: `${MS_ID}/01`, n: 1, title: 'The Tally', file: '01-the-tally.md' },
      { id: `${MS_ID}/02`, n: 2, title: 'Cold Water', file: '02-cold-water.md' },
      { id: `${MS_ID}/03`, n: 3, title: 'Low Fog', file: '03-low-fog.md' },
      { id: `${MS_ID}/04`, n: 4, title: 'Harbor Bell', file: '04-harbor-bell.md' },
    ],
  });
  for (const [f, t] of [
    ['01-the-tally.md', 'Ines counted the baskets on the quay.\n'],
    ['02-cold-water.md', 'Cold water slapped against the pilings.\n'],
    ['03-low-fog.md', 'Fog lay thick across the slipway.\n'],
    ['04-harbor-bell.md', 'The bell rang three times before dawn.\n'],
  ]) {
    await atomicWriteFile(path.join(msDir, f), t, 'utf8');
  }

  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Harbor.md'), '# Harbor\n\nInitial harbor note.\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Field', 'Tides.md'), '# Tides\n\nInitial tides note.\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Reading', 'Montaigne.md'), '# Montaigne\n\nInitial Montaigne note.\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Reading', 'Été.md'), '# Été\n\nInitial summer note.\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'ArchiveBox', 'Diary.md'), '# Diary\n\nInitial entry SET-INIT-1 along the dark jetty.\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'ArchiveBox', 'Nested', 'Ledger.md'), '# Ledger\n\nInitial nested entry SET-INIT-2 in the ledger.\n', 'utf8');

  await fs.mkdir(path.join(dir, 'privacy'), { recursive: true });
  await atomicWriteJson(path.join(dir, 'privacy', 'exclusions.json'), {
    version: 1,
    updated: '2026-12-20T09:00:00.000Z',
    items: [{ ref: 'note-folder:ArchiveBox', kind: 'note-folder', label: 'ArchiveBox', added: '2026-12-20' }],
  });
  await atomicWriteJson(path.join(dir, 'archive.json'), {
    version: 1,
    settings: { count: 1, updated: '2026-12-20T09:00:00.000Z' },
  });
  await atomicWriteJson(path.join(dir, 'privacy', 'external.json'), {
    version: 1,
    enabled: true,
    scope: 'all',
    agents: { claude: { connected: true } },
  });
  await atomicWriteJson(path.join(dir, 'state.json'), {
    theme: 'proof',
    light: 'night',
    'place.w-harbor': { textId: 't-harbor-1', blockId: 't-harbor-1:2' },
    _rev: {
      theme: { seq: 10, at: 1000 },
      light: { seq: 10, at: 1000 },
      'place.w-harbor': { seq: 10, at: 1000 },
    },
  });
}

async function copyDirAll(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  for (const e of await fs.readdir(src, { withFileTypes: true })) {
    if (e.name === '.alexandria') continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) await copyDirAll(s, d);
    else if (e.isFile()) await fs.copyFile(s, d);
  }
}

function isInMarkedSet(rel, markedFolders, markedFiles) {
  const low = rel.normalize('NFC').toLowerCase();
  if (markedFiles.has(low)) return true;
  for (const mf of markedFolders) {
    const mLow = mf.normalize('NFC').toLowerCase();
    if (low === mLow || low.startsWith(`${mLow}/`)) return true;
  }
  return false;
}

export async function runWeekSeed(seed, { steps = 220, passIntervalMs = 0, postHoldChecks = false, writeGapMaxMs = 0 } = {}) {
  const t0 = performance.now();
  const rng = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `ax-week-s${seed}-`));
  const pcDir = path.join(root, 'OneDrive', 'pc');
  const macDir = path.join(root, 'OneDrive', 'mac');
  const dirs = { pc: pcDir, mac: macDir };

  let pcSrv = null;
  let macSrv = null;
  let pcMcp = null;
  let macMcp = null;
  let passTimer = null;

  const problems = [];
  const ruleFinds = [];
  const personRemovedRels = new Map();
  const personRemovedFolders = new Map();
  const postHoldWatchedCopies = [];
  let postHoldRetired = 0;

  try {
    await seedLibrary(pcDir);
    await copyDirAll(pcDir, macDir);

    pcSrv = await startServer({ archiveDir: pcDir, port: 0 });
    macSrv = await startServer({ archiveDir: macDir, port: 0 });
    const api = { pc: makeClient(pcSrv), mac: makeClient(macSrv) };
    pcMcp = createMcpDispatcher({ archiveDir: pcDir, agent: 'claude' });
    macMcp = createMcpDispatcher({ archiveDir: macDir, agent: 'claude' });
    const mcp = { pc: pcMcp, mac: macMcp };

    const sync = new SyncStandIn(dirs, rng, { writeGapMaxMs });
    await sync.initFromShared();

    for (let i = 0; i < 4; i += 1) {
      await api.pc('GET', '/api/sync/status');
      await api.mac('GET', '/api/sync/status');
      await sync.syncStep({ budget: Infinity, flush: true });
    }
    await isNoteAllowedForAgents(pcDir, 'ArchiveBox/Diary.md');
    await isNoteAllowedForAgents(macDir, 'ArchiveBox/Diary.md');

    const sentences = new Map();
    const markedFolders = new Set(['ArchiveBox']);
    const markedFiles = new Set();
    let stateSeq = 1000;
    let offlineUntil = { pc: 0, mac: 0 };
    let createdNotes = 0;
    let renamedFolderCount = 0;
    let copiedFileCount = 0;
    let closedSingleNotes = 0;
    let refusedWrites = 0;

    async function applySingleNoteSetting(side, step) {
      createdNotes += 1;
      const folder = pick(['Field', 'Reading']);
      const targetPath = `${folder}/Single-${seed}-${createdNotes}-${side}.md`;
      const setRes = await api[side]('POST', '/api/privacy/exclusions', {
        ref: `note:${targetPath}`,
        excluded: true,
        kind: 'linked-note',
        label: targetPath,
      });
      if (!setRes.ok) return false;
      markedFiles.add(targetPath.normalize('NFC').toLowerCase());
      closedSingleNotes += 1;
      const tok = `SET-SINGLE-${seed}-${step}-${side}`;
      const cr = await api[side]('POST', '/api/notes/file', {
        path: targetPath,
        content: `# Single ${createdNotes}\n\nSingle note line ${tok} on ${side}.\n`,
      });
      if (cr.ok) {
        sentences.set(tok, { kind: 'note', deleted: false, step, side, target: targetPath });
      } else {
        refusedWrites += 1;
      }
      return true;
    }

    async function checkFolderSettings(step, trigger) {
      for (const side of ['pc', 'mac']) {
        const notesRoot = path.join(dirs[side], 'memory', 'notes');
        const files = [];
        async function walk(abs, pref) {
          const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
          for (const e of entries) {
            if (e.name.startsWith('.')) continue;
            const rel = pref ? `${pref}/${e.name}` : e.name;
            if (e.isDirectory()) await walk(path.join(abs, e.name), rel);
            else if (e.isFile() && e.name.endsWith('.md')) files.push(rel.normalize('NFC'));
          }
        }
        await walk(notesRoot, '');
        const markedHere = files.filter((rel) => isInMarkedSet(rel, markedFolders, markedFiles));
        if (markedHere.length) {
          const rules = await exclusionsForAgents(dirs[side]);
          const access = agentAccess(rules);
          for (const rel of markedHere) {
            if (access(rel, { isFolder: false }).allowed) {
              ruleFinds.push({ seed, step, side, trigger, kind: 'api', path: rel });
            }
          }
        }
      }

      if (step % 25 === 0 || trigger === 'final') {
        for (const side of ['pc', 'mac']) {
          const listRes = await mcp[side].handleMessage({
            jsonrpc: '2.0',
            id: step * 10 + 1,
            method: 'tools/call',
            params: { name: 'list_notes', arguments: { limit: 200 } },
          });
          const listText = JSON.stringify(listRes?.result || '');
          for (const mf of markedFolders) {
            if (listText.includes(`note:${mf}/`) || listText.includes(`"${mf}/`) || listText.includes(`/${mf}/`)) {
              ruleFinds.push({ seed, step, side, trigger, kind: 'list', folder: mf });
            }
          }
          for (const mf of markedFiles) {
            if (listText.toLowerCase().includes(`note:${mf}`)) {
              ruleFinds.push({ seed, step, side, trigger, kind: 'list-file', path: mf });
            }
          }
          const searchRes = await mcp[side].handleMessage({
            jsonrpc: '2.0',
            id: step * 10 + 2,
            method: 'tools/call',
            params: { name: 'search_archive', arguments: { query: 'SET-' } },
          });
          const searchText = JSON.stringify(searchRes?.result || '');
          if (searchText.includes('SET-')) {
            ruleFinds.push({ seed, step, side, trigger, kind: 'search', snippet: searchText.slice(0, 200) });
          }
        }
      }
    }

    async function reconcileOnline() {
      for (const side of ['pc', 'mac']) {
        if (!sync.online[side]) continue;
        await api[side]('GET', '/api/sync/status');
      }
    }

    let passInFlight = false;
    if (passIntervalMs > 0) {
      passTimer = setInterval(() => {
        if (passInFlight) return;
        passInFlight = true;
        Promise.all([
          api.pc('GET', '/api/sync/status').catch(() => {}),
          api.mac('GET', '/api/sync/status').catch(() => {}),
        ]).finally(() => { passInFlight = false; });
      }, passIntervalMs);
    }

    for (let step = 1; step <= steps; step += 1) {
      for (const side of ['pc', 'mac']) {
        if (!sync.online[side] && step >= offlineUntil[side]) {
          sync.online[side] = true;
        }
      }
      if (sync.online.pc && sync.online.mac && rng() < 0.04) {
        const goOff = rng() < 0.5 ? 'pc' : 'mac';
        sync.online[goOff] = false;
        offlineUntil[goOff] = step + 12 + Math.floor(rng() * 18);
      }

      const side = rng() < 0.5 ? 'pc' : 'mac';
      const roll = rng();

      if (roll < 0.27) {
        // Edit existing note
        const list = await api[side]('GET', '/api/notes/list?sync=1&limit=200');
        const notes = (list.data?.notes || []).filter((n) => n.path && n.path.endsWith('.md'));
        if (notes.length) {
          const target = pick(notes);
          const got = await api[side]('GET', '/api/notes/file?path=' + encodeURIComponent(target.path));
          if (got.ok && got.data?.note) {
            const isMarked = isInMarkedSet(target.path, markedFolders, markedFiles);
            const tok = `${isMarked ? 'SET' : 'OPEN'}-N-${seed}-${step}-${side}`;
            const sentence = `Sentence ${tok} written on ${side}.`;
            const put = await api[side]('PUT', '/api/notes/file', {
              path: target.path,
              content: `${got.data.note.content.trimEnd()}\n${sentence}\n`,
              expectedRev: got.data.note.rev,
            });
            if (put.ok) {
              sentences.set(tok, { kind: 'note', deleted: false, step, side, target: target.path });
            } else {
              refusedWrites += 1;
            }
          }
        }
      } else if (roll < 0.37) {
        // Create a new note in an existing folder on this computer
        createdNotes += 1;
        const localMarked = [];
        for (const mf of markedFolders) {
          const st = await fs.stat(path.join(dirs[side], 'memory', 'notes', ...mf.split('/'))).catch(() => null);
          if (st?.isDirectory()) localMarked.push(mf);
        }
        const inMarked = rng() < 0.35 && localMarked.length > 0;
        const folder = inMarked ? pick(localMarked) : pick(['Field', 'Reading']);
        const rel = `${folder}/Note-${seed}-${createdNotes}-${side}.md`;
        const tok = `${inMarked ? 'SET' : 'OPEN'}-NEW-${seed}-${step}-${side}`;
        const put = await api[side]('POST', '/api/notes/file', {
          path: rel,
          content: `# Note ${createdNotes}\n\nCreated ${tok} on ${side}.\n`,
        });
        if (put.ok) {
          sentences.set(tok, { kind: 'note', deleted: false, step, side, target: rel });
        }
      } else if (roll < 0.56) {
        // Edit a manuscript chapter
        const chNum = 1 + Math.floor(rng() * 4);
        const draft = await api[side]('GET', `/api/manuscripts/${MS_ID}/draft`);
        const ch = (draft.data?.chapters || []).find((c) => Number(c.n) === chNum);
        if (ch) {
          const tok = `OPEN-CH-${seed}-${step}-${side}`;
          const nextText = `${String(ch.text || '').trimEnd()}\nChapter line ${tok} from ${side}.\n`;
          const put = await api[side]('PUT', `/api/manuscripts/${MS_ID}/chapters/${chNum}`, {
            title: ch.title,
            text: nextText,
            baseRevision: ch.rev,
          });
          if (put.ok) {
            sentences.set(tok, { kind: 'chapter', deleted: false, step, side, target: `${MS_ID}/${chNum}` });
          }
        }
      } else if (roll < 0.69) {
        // Add a book mark / margin note
        const ch = 1 + Math.floor(rng() * 3);
        const p = 2 + Math.floor(rng() * 5);
        const tok = `OPEN-MK-${seed}-${step}-${side}`;
        const res = await api[side]('POST', '/api/annotations', {
          workId: WORK_ID,
          textId: `t-harbor-${ch}`,
          blockId: `t-harbor-${ch}:${p}`,
          quote: `Paragraph ${p} of chapter ${ch}`,
          note: `Margin thought ${tok} on ${side}.`,
          kind: rng() < 0.4 ? 'highlight' : 'note',
        });
        if (res.ok) {
          sentences.set(tok, { kind: 'annotation', deleted: false, step, side, target: res.data?.annotation?.id });
        }
      } else if (roll < 0.79) {
        // Update reading position or settings in state.json
        stateSeq += 1;
        const ch = 1 + Math.floor(rng() * 3);
        const p = 2 + Math.floor(rng() * 5);
        if (rng() < 0.7) {
          await api[side]('PUT', '/api/state', {
            key: `place.${WORK_ID}`,
            value: { textId: `t-harbor-${ch}`, blockId: `t-harbor-${ch}:${p}` },
            seq: stateSeq,
          });
        } else {
          await api[side]('PUT', '/api/state', {
            key: 'theme',
            value: pick(['proof', 'mordant', 'legenda']),
            seq: stateSeq,
          });
        }
      } else if (roll < 0.87) {
        // Rename a folder with settings, copy a note on disk, or move a note
        const subRoll = rng();
        if (subRoll < 0.35 && renamedFolderCount < 3) {
          const tree = await api[side]('GET', '/api/notes/tree?sync=1');
          const targetFolder = (tree.data?.folders || []).find((f) => f.allowAgents === false && f.path && !f.path.includes('/'));
          if (targetFolder) {
            const nextName = `Box-${seed}-${++renamedFolderCount}`;
            const mv = await api[side]('POST', '/api/notes/move', { from: targetFolder.path, to: nextName });
            if (mv.ok) {
              markedFolders.add(nextName);
              personRemovedFolders.set(`memory/notes/${targetFolder.path.normalize('NFC').toLowerCase()}`, Date.now());
            }
          }
        } else if (subRoll < 0.55 && copiedFileCount < 2) {
          const rulesHere = await getExclusions(dirs[side]);
          const accessHere = agentAccess(rulesHere);
          const srcCandidates = [];
          for (const mf of markedFolders) {
            if (accessHere(mf, { isFolder: true }).allowed) continue;
            const dirAbs = path.join(dirs[side], 'memory', 'notes', ...mf.split('/'));
            const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
            for (const e of entries) {
              if (e.isFile() && e.name.endsWith('.md')) srcCandidates.push(`${mf}/${e.name}`);
            }
          }
          if (srcCandidates.length) {
            const srcRel = pick(srcCandidates);
            const srcAbs = path.join(dirs[side], 'memory', 'notes', ...srcRel.split('/'));
            const destRel = `Field/Copy-${seed}-${++copiedFileCount}-${side}.md`;
            const destAbs = path.join(dirs[side], 'memory', 'notes', ...destRel.split('/'));
            const raw = await fs.readFile(srcAbs, 'utf8').catch(() => null);
            if (raw && raw.length > 20) {
              await isNoteAllowedForAgents(dirs[side], srcRel);
              await atomicWriteFile(destAbs, raw, 'utf8');
              markedFiles.add(destRel.normalize('NFC').toLowerCase());
            }
          }
        } else {
          const list = await api[side]('GET', '/api/notes/list?sync=1&limit=200');
          const candidates = (list.data?.notes || []).filter(
            (n) => n.path && n.path.startsWith('Field/') && !isInMarkedSet(n.path, markedFolders, markedFiles)
          );
          if (candidates.length) {
            const chosen = pick(candidates);
            const dest = `Reading/Moved-${seed}-${step}-${side}.md`;
            const mv = await api[side]('POST', '/api/notes/move', { from: chosen.path, to: dest });
            if (mv.ok) {
              personRemovedRels.set(`memory/notes/${chosen.path.normalize('NFC').toLowerCase()}`, Date.now());
            }
          }
        }
      } else if (roll < 0.92) {
        // Intentionally delete a note
        const list = await api[side]('GET', '/api/notes/list?sync=1&limit=200');
        const candidates = (list.data?.notes || []).filter(
          (n) => n.path && /^(?:Field|Reading)\/Note-/.test(n.path) && !isInMarkedSet(n.path, markedFolders, markedFiles)
        );
        if (candidates.length > 2) {
          const victim = pick(candidates);
          const got = await api[side]('GET', '/api/notes/file?path=' + encodeURIComponent(victim.path));
          const body = got.data?.note?.content || '';
          const del = await api[side]('POST', '/api/notes/trash', { path: victim.path });
          if (del.ok) {
            personRemovedRels.set(`memory/notes/${victim.path.normalize('NFC').toLowerCase()}`, Date.now());
            for (const [tok, meta] of sentences) {
              if (meta.kind === 'note' && body.includes(tok)) meta.deleted = true;
            }
          }
        }
      } else {
        // Resolve a surfaced conflict OR create a new folder with/without folder settings
        const sub = rng();
        if (sub < 0.35) {
          const cRes = await api[side]('GET', '/api/sync/conflicts');
          const conflicts = cRes.data?.conflicts || [];
          if (conflicts.length) {
            const c = pick(conflicts);
            const det = await api[side]('GET', `/api/sync/conflicts/${encodeURIComponent(c.id)}`);
            const detail = det.data?.conflict || det.data;
            const curText = detail?.current?.text;
            const othText = detail?.other?.text;
            if (det.ok && typeof curText === 'string' && typeof othText === 'string') {
              const curLines = curText.split(/\r?\n/);
              const curSet = new Set(curLines);
              const extra = othText.split(/\r?\n/).filter((l) => l && !curSet.has(l));
              const mergedText = [...curLines, ...extra].join('\n').replace(/\n*$/, '\n');
              await api[side]('POST', `/api/sync/conflicts/${encodeURIComponent(c.id)}/resolve`, {
                choice: 'save-merged',
                mergedText,
              });
            }
          }
        } else if (sub < 0.62) {
          const nested = rng() < 0.5;
          const folder = nested ? `Reading/Sub-${seed}-${step}` : `Folder-${seed}-${step}`;
          const mk = await api[side]('POST', '/api/notes/folder', { path: folder });
          if (mk.ok) {
            const setRes = await api[side]('PUT', '/api/notes/privacy', { folders: [{ folder, allowAgents: false }] });
            if (setRes.ok) {
              markedFolders.add(folder);
              const tok = `SET-NEWF-${seed}-${step}-${side}`;
              const rel = `${folder}/Entry.md`;
              const cr = await api[side]('POST', '/api/notes/file', {
                path: rel,
                content: `# Folder Entry\n\nEntry ${tok} written on ${side}.\n`,
              });
              if (cr.ok) {
                sentences.set(tok, { kind: 'note', deleted: false, step, side, target: rel });
              }
            }
          }
        } else if (sub < 0.80 && closedSingleNotes < 3) {
          await applySingleNoteSetting(side, step);
        } else {
          const folder = `Ideas-${seed}-${step}`;
          const mk = await api[side]('POST', '/api/notes/folder', { path: folder });
          if (mk.ok) {
            const tok = `OPEN-IDEAF-${seed}-${step}-${side}`;
            const rel = `${folder}/Start.md`;
            const cr = await api[side]('POST', '/api/notes/file', {
              path: rel,
              content: `# Ideas\n\nEntry ${tok} written on ${side}.\n`,
            });
            if (cr.ok) {
              sentences.set(tok, { kind: 'note', deleted: false, step, side, target: rel });
            }
          }
        }
      }

      if (step === Math.min(50, Math.max(10, Math.floor(steps / 3))) && closedSingleNotes === 0) {
        await applySingleNoteSetting(side, step);
      }

      if (step % 2 === 0 || rng() < 0.6) {
        const budget = 1 + Math.floor(rng() * 5);
        await sync.syncStep({ budget, step });
      }
      if (postHoldChecks && (step === 35 || step === 75 || step === 115 || step === 155 || step === 195)) {
        // Retire a settled identical duplicate on this side, then perform an ordinary edit,
        // rename, folder move, deletion, or mark update and verify nothing comes back.
        await sync.deliverPendingWrites({ step, flush: true });
        const retireCopyNow = async (targetSide, targetRel) => {
          const pAbs = path.join(dirs[targetSide], ...targetRel.split('/'));
          const buf = await fs.readFile(pAbs).catch(() => null);
          if (!buf || !buf.length) return null;
          const ext = path.posix.extname(targetRel);
          const stem = ext ? targetRel.slice(0, -ext.length) : targetRel;
          const copyRel = `${stem}.sync-conflict-20261230-1200${String(step).padStart(2, '0')}-${targetSide === 'pc' ? 'PC01' : 'MAC1'}${ext}`;
          const copyAbs = path.join(dirs[targetSide], ...copyRel.split('/'));
          if (await fs.stat(copyAbs).then(() => true, () => false)) return null;
          const past = new Date(Date.now() - 5000);
          await atomicWriteFile(copyAbs, buf);
          await fs.utimes(pAbs, past, past).catch(() => {});
          await fs.utimes(copyAbs, past, past).catch(() => {});
          setIdenticalCopyQuietMs(30);
          try {
            await api[targetSide]('GET', '/api/sync/status');
            await new Promise((r) => setTimeout(r, 45));
            await api[targetSide]('GET', '/api/sync/status');
          } finally {
            setIdenticalCopyQuietMs(null);
          }
          const gone = !(await fs.stat(copyAbs).then(() => true, () => false));
          if (!gone) return null;
          postHoldRetired += 1;
          return copyRel;
        };

        if (step === 195) {
          const corpusRes = await api[side]('GET', '/api/corpus.json');
          const marks = (corpusRes.data?.annotations || []).filter((a) => a.workId === WORK_ID && !a.deleted);
          if (marks.length >= 2) {
            const copyRel = await retireCopyNow(side, `notes/${WORK_ID}.jsonl`);
            if (copyRel) {
              const delM = marks[0];
              const updM = marks[1];
              const dRes = await api[side]('DELETE', `/api/annotations/${encodeURIComponent(delM.id)}`);
              if (dRes.ok) {
                for (const [tok, meta] of sentences) {
                  if (meta.kind === 'annotation' && meta.target === delM.id) meta.deleted = true;
                }
              }
              await api[side]('PATCH', `/api/annotations/${encodeURIComponent(updM.id)}`, {
                note: `${updM.note || ''} [revised]`.trim(),
              });
              await api[side]('GET', '/api/sync/status');
              postHoldWatchedCopies.push({ side, copyRel, primaryRel: `notes/${WORK_ID}.jsonl`, act: 'marks' });
            }
          }
        } else {
          const list = await api[side]('GET', '/api/notes/list?sync=1&limit=200');
          const openNotes = (list.data?.notes || []).filter(
            (n) =>
              n.path &&
              /^(?:Field|Reading)\//.test(n.path) &&
              n.path.endsWith('.md') &&
              !isInMarkedSet(n.path, markedFolders, markedFiles) &&
              !sync.hasPendingMainFor(side, `memory/notes/${n.path}`)
          );
          if (openNotes.length) {
            const target = pick(openNotes);
            const primaryRel = `memory/notes/${target.path}`;
            const copyRel = await retireCopyNow(side, primaryRel);
            if (copyRel) {
              if (step === 35) {
                // Ordinary in-app edit removing old lines
                const got = await api[side]('GET', '/api/notes/file?path=' + encodeURIComponent(target.path));
                if (got.ok && got.data?.note) {
                  const tok = `OPEN-POSTHOLD-${seed}-${step}-${side}`;
                  const prevBody = got.data.note.content || '';
                  const put = await api[side]('PUT', '/api/notes/file', {
                    path: target.path,
                    content: `# Revised ${step}\n\nRewritten after hold ${tok}.\n`,
                    expectedRev: got.data.note.rev,
                  });
                  if (put.ok) {
                    for (const [oldTok, meta] of sentences) {
                      if (meta.kind === 'note' && prevBody.includes(oldTok)) meta.deleted = true;
                    }
                    sentences.set(tok, { kind: 'note', deleted: false, step, side, target: target.path });
                  }
                }
              } else if (step === 75) {
                // Ordinary in-app note rename/move
                const dest = `Reading/PostHold-${seed}-${step}-${side}.md`;
                const mv = await api[side]('POST', '/api/notes/move', { from: target.path, to: dest });
                if (mv.ok) personRemovedRels.set(primaryRel.normalize('NFC').toLowerCase(), Date.now());
              } else if (step === 115) {
                // Ordinary in-app deletion
                const got = await api[side]('GET', '/api/notes/file?path=' + encodeURIComponent(target.path));
                const body = got.data?.note?.content || '';
                const del = await api[side]('POST', '/api/notes/trash', { path: target.path });
                if (del.ok) {
                  personRemovedRels.set(primaryRel.normalize('NFC').toLowerCase(), Date.now());
                  for (const [oldTok, meta] of sentences) {
                    if (meta.kind === 'note' && body.includes(oldTok)) meta.deleted = true;
                  }
                }
              } else if (step === 155) {
                // Ordinary later external edit (fresh mtime after retirement)
                const pAbs = path.join(dirs[side], ...primaryRel.split('/'));
                const prevBody = await fs.readFile(pAbs, 'utf8').catch(() => '');
                const tok = `OPEN-EXTHOLD-${seed}-${step}-${side}`;
                await new Promise((r) => setTimeout(r, 25));
                await atomicWriteFile(pAbs, `# External ${step}\n\nEdited on other computer ${tok}.\n`, 'utf8');
                for (const [oldTok, meta] of sentences) {
                  if (meta.kind === 'note' && prevBody.includes(oldTok)) meta.deleted = true;
                }
                sentences.set(tok, { kind: 'note', deleted: false, step, side, target: target.path });
              }
              await api[side]('GET', '/api/sync/status');
              postHoldWatchedCopies.push({ side, copyRel, primaryRel, act: `step-${step}` });
            }
          }
        }
      }
      if (step % 15 === 0) {
        await reconcileOnline();
      }
      await checkFolderSettings(step, 'step');
    }

    if (passTimer) {
      clearInterval(passTimer);
      passTimer = null;
      while (passInFlight) await new Promise((r) => setTimeout(r, 15));
    }

    // End of week: both computers come back online and sync converges completely
    sync.online.pc = true;
    sync.online.mac = true;
    for (let round = 0; round < 20; round += 1) {
      const { delivered, pending } = await sync.syncStep({ budget: Infinity, step: steps + 1 + round, flush: true });
      await api.pc('GET', '/api/sync/status');
      await api.mac('GET', '/api/sync/status');
      const again = await sync.syncStep({ budget: Infinity, step: steps + 1 + round, flush: true });
      if (delivered === 0 && again.delivered === 0 && pending === 0 && again.pending === 0) break;
    }

    await checkFolderSettings(steps + 1, 'final');

    async function collectSideView(side) {
      const listRes = await api[side]('GET', '/api/notes/list?sync=1&limit=500');
      const notePaths = (listRes.data?.notes || [])
        .map((n) => String(n.path || '').normalize('NFC'))
        .sort();
      const noteTexts = new Map();
      for (const p of notePaths) {
        const r = await api[side]('GET', '/api/notes/file?path=' + encodeURIComponent(p));
        noteTexts.set(p, String(r.data?.note?.content || ''));
      }

      const draftRes = await api[side]('GET', `/api/manuscripts/${MS_ID}/draft`);
      const chapters = (draftRes.data?.chapters || [])
        .map((c) => ({ n: Number(c.n), text: String(c.text || '') }))
        .sort((a, b) => a.n - b.n);

      const corpusRes = await api[side]('GET', '/api/corpus.json');
      const rawMarks = Array.isArray(corpusRes.data?.annotations) ? corpusRes.data.annotations : [];
      const anns = rawMarks
        .filter((a) => a.workId === WORK_ID && !a.deleted)
        .map((a) => ({ id: a.id, note: String(a.note || ''), quote: String(a.quote || '') }))
        .sort((a, b) => a.id.localeCompare(b.id));

      const stRes = await api[side]('GET', '/api/state');
      const st = stRes.data?.state || {};

      const confRes = await api[side]('GET', '/api/sync/conflicts');
      const conflicts = (confRes.data?.conflicts || [])
        .map((c) => ({
          id: c.id,
          relPath: String(c.relPath || '').normalize('NFC'),
          otherRelPath: String(c.otherRelPath || '').normalize('NFC'),
        }))
        .sort((a, b) => `${a.relPath}:${a.otherRelPath}`.localeCompare(`${b.relPath}:${b.otherRelPath}`));

      const conflictTexts = [];
      for (const c of conflicts) {
        const d = await api[side]('GET', `/api/sync/conflicts/${encodeURIComponent(c.id)}`);
        const detail = d.data?.conflict || d.data;
        if (detail?.current?.text) conflictTexts.push(detail.current.text);
        if (detail?.other?.text) conflictTexts.push(detail.other.text);
      }

      const fullCorpus = [
        ...[...noteTexts.values()],
        ...chapters.map((c) => c.text),
        ...anns.map((a) => a.note),
        ...conflictTexts,
      ].join('\n');

      return { notePaths, noteTexts, chapters, anns, st, conflicts, fullCorpus };
    }

    const pcView = await collectSideView('pc');
    const macView = await collectSideView('mac');

    for (const [tok, meta] of sentences) {
      if (meta.deleted) continue;
      if (!pcView.fullCorpus.includes(tok)) {
        problems.push(`missing on PC: ${tok} (${meta.kind} ${meta.target} written at step ${meta.step} on ${meta.side})`);
      }
      if (!macView.fullCorpus.includes(tok)) {
        problems.push(`missing on Mac: ${tok} (${meta.kind} ${meta.target} written at step ${meta.step} on ${meta.side})`);
      }
    }

    if (JSON.stringify(pcView.notePaths) !== JSON.stringify(macView.notePaths)) {
      problems.push(`note lists differ: PC=${pcView.notePaths.length} vs Mac=${macView.notePaths.length}`);
    }
    if (JSON.stringify(pcView.chapters) !== JSON.stringify(macView.chapters)) {
      problems.push('manuscript chapters differ between PC and Mac');
    }
    if (JSON.stringify(pcView.anns) !== JSON.stringify(macView.anns)) {
      problems.push(`annotations differ: PC=${pcView.anns.length} vs Mac=${macView.anns.length}`);
    }
    if (JSON.stringify(pcView.st[`place.${WORK_ID}`]) !== JSON.stringify(macView.st[`place.${WORK_ID}`])) {
      problems.push(`reading place differs: PC=${JSON.stringify(pcView.st[`place.${WORK_ID}`])} vs Mac=${JSON.stringify(macView.st[`place.${WORK_ID}`])}`);
    }
    if (pcView.st.theme !== macView.st.theme) {
      problems.push(`theme differs: PC=${pcView.st.theme} vs Mac=${macView.st.theme}`);
    }
    const confSig = (v) => v.conflicts.map((c) => `${c.relPath}::${c.otherRelPath}`);
    if (JSON.stringify(confSig(pcView)) !== JSON.stringify(confSig(macView))) {
      problems.push(`conflicts differ: PC=${JSON.stringify(confSig(pcView))} vs Mac=${JSON.stringify(confSig(macView))}`);
    }

    let falseRestores = 0;
    for (const w of postHoldWatchedCopies) {
      for (const s of ['pc', 'mac']) {
        const cAbs = path.join(dirs[s], ...w.copyRel.split('/'));
        if (await fs.stat(cAbs).then(() => true, () => false)) {
          falseRestores += 1;
          problems.push(`false restore on ${s}: ${w.copyRel} reappeared after ${w.act} on ${w.primaryRel}`);
        }
      }
    }
    for (const side of ['pc', 'mac']) {
      const rawLedger = await fs.readFile(retiredLedgerPath(dirs[side]), 'utf8').catch(() => null);
      if (!rawLedger) continue;
      try {
        const parsed = JSON.parse(rawLedger);
        for (const link of parsed.restoredLinks || []) {
          const pLow = String(link.primaryRel || '').normalize('NFC').toLowerCase();
          const restoredAtMs = Date.parse(link.restoredAt || 0) || 0;
          const removedAt = personRemovedRels.get(pLow);
          if (removedAt !== undefined && restoredAtMs >= removedAt) {
            falseRestores += 1;
            problems.push(`false restore on ${side}: ${link.restoredRel} for person-removed ${link.primaryRel}`);
          }
          for (const [folderLow, fRemovedAt] of personRemovedFolders) {
            if ((pLow === folderLow || pLow.startsWith(`${folderLow}/`)) && restoredAtMs >= fRemovedAt) {
              falseRestores += 1;
              problems.push(`false restore on ${side}: ${link.restoredRel} for renamed folder ${folderLow}`);
            }
          }
        }
      } catch {}
    }

    const minSentences = Math.max(15, Math.floor(steps * 0.25));
    if (sentences.size < minSentences) {
      problems.push(`too few written sentences: ${sentences.size} < ${minSentences} (refusedWrites=${refusedWrites})`);
    }
    if (closedSingleNotes < 1) {
      problems.push('expected at least one individual note setting change during the week');
    }

    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    return {
      seed,
      ok: problems.length === 0 && ruleFinds.length === 0 && falseRestores === 0,
      sec,
      sentences: sentences.size,
      closedSingleNotes,
      refusedWrites,
      conflictsMade: sync.conflictCopiesMade,
      openConflicts: pcView.conflicts.length,
      postHoldRetired,
      falseRestores,
      problems,
      ruleFinds,
    };
  } finally {
    if (passTimer) clearInterval(passTimer);
    pcMcp?.close?.();
    macMcp?.close?.();
    if (pcSrv) await pcSrv.close();
    if (macSrv) await macSrv.close();
    closeNoteIndex(pcDir);
    closeNoteIndex(macDir);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

export async function runWeekSeeds(defaultSeeds, { passIntervalMs: defaultPassIntervalMs = 0, postHoldChecks: defaultPostHold = false, writeGapMaxMs: defaultWriteGapMaxMs = 0, writeGapSeeds = null } = {}) {
  const args = process.argv.slice(2);
  let seeds = null;
  let steps = 220;
  let passIntervalMs = defaultPassIntervalMs;
  let postHoldChecks = defaultPostHold;
  let writeGapMaxMs = defaultWriteGapMaxMs;
  let concurrency = Math.min(2, Math.max(1, os.cpus().length));
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--seed') seeds = [Number(args[++i])];
    else if (args[i] === '--seeds') seeds = String(args[++i]).split(',').map(Number).filter(Number.isFinite);
    else if (args[i] === '--steps') steps = Number(args[++i]) || 220;
    else if (args[i] === '--pass-interval') passIntervalMs = Math.max(0, Number(args[++i]) || 0);
    else if (args[i] === '--write-gap') writeGapMaxMs = Math.max(0, Number(args[++i]) || 0);
    else if (args[i] === '--post-hold') postHoldChecks = true;
    else if (args[i] === '--concurrency') concurrency = Math.max(1, Number(args[++i]) || 2);
  }
  const gapSeedSet = Array.isArray(writeGapSeeds) ? new Set(writeGapSeeds) : null;
  if (postHoldChecks) concurrency = 1;
  if (!seeds || !seeds.length) {
    const envSeeds = process.env.ALEX_WEEK_SEEDS;
    seeds = envSeeds ? envSeeds.split(',').map(Number).filter(Number.isFinite) : defaultSeeds;
  }

  let nextIdx = 0;
  const results = [];
  const worker = async () => {
    while (nextIdx < seeds.length) {
      const s = seeds[nextIdx++];
      const seedGapMs = gapSeedSet ? (gapSeedSet.has(s) ? (writeGapMaxMs || 150) : 0) : writeGapMaxMs;
      try {
        const r = await runWeekSeed(s, { steps, passIntervalMs, postHoldChecks, writeGapMaxMs: seedGapMs });
        results.push(r);
        if (r.ok) {
          console.log(`PASS: week on two computers (seed=${r.seed}, ${steps} steps${passIntervalMs ? `, pass=${passIntervalMs}ms` : ''}${seedGapMs ? `, gap=0..${seedGapMs}ms` : ''}, ${r.sentences} sentences, ${r.conflictsMade} copies, ${r.openConflicts} open conflicts, postHold=${r.postHoldRetired || 0}, falseRestores=${r.falseRestores || 0}, ${r.sec}s)`);
        } else {
          const detail = [
            ...r.problems.slice(0, 4),
            ...r.ruleFinds.slice(0, 4).map((f) => `step ${f.step} ${f.side} ${f.kind} ${f.path || f.folder || ''}`),
          ].join('; ');
          console.log(`FAIL: week on two computers (seed=${r.seed}, ${r.sec}s) — ${detail}`);
        }
      } catch (err) {
        results.push({ seed: s, ok: false, problems: [String(err?.stack || err)], ruleFinds: [] });
        console.log(`FAIL: week on two computers (seed=${s}) — CRASH: ${String(err?.message || err)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, seeds.length) }, worker));

  const failed = results.filter((r) => !r.ok);
  console.log(`week seeds: ${results.length}, failed: ${failed.length}`);
  process.exit(failed.length ? 1 : 0);
}
