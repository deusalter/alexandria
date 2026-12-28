import crypto from 'node:crypto';
import path from 'node:path';
import {
  retainArchiveIndex,
  releaseArchiveIndex,
  getActiveArchiveIndex,
} from './archive.mjs';

const MAX_HISTORY = 200;

const hubs = new Map();

// Even before the first count (or with only books) an empty answer is provisional.
const reading = (idx, count) => count || (idx.isColdIndexing() ? { indexing: true } : null);

function normalizeChangeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const out = {
    kind: String(item.kind || 'archive'),
    action: String(item.action || 'updated'),
    id: String(item.id || ''),
  };
  if (item.workId) out.workId = String(item.workId);
  if (item.textId) out.textId = String(item.textId);
  if (item.relPath) out.relPath = String(item.relPath);
  if (item.agent) out.agent = String(item.agent);
  if (Number.isFinite(item.count)) out.count = item.count;
  if (item.last !== undefined) out.last = item.last ? String(item.last) : null;
  return out;
}

class ArchiveEventHub {
  constructor(archiveDir) {
    this.archiveDir = path.resolve(archiveDir);
    this.clients = new Set();
    this.epoch = crypto.randomBytes(6).toString('hex');
    this.seq = 0;
    this.history = [];
    this.idx = null;
    this.retainedByHub = false;
    this.pinnedByServer = false;
    this._onChange = (result) => this._handleArchiveChange(result);
    this._onReading = count => {
      const frame = `event: reading\ndata: ${JSON.stringify(reading(this.idx, count))}\n\n`;
      for (const client of this.clients) this._writeToClient(client, frame);
    };
  }

  attach({ pin = false } = {}) {
    if (pin) this.pinnedByServer = true;
    if (this.idx && !this.idx.closed) return this.idx;

    const existing = getActiveArchiveIndex(this.archiveDir);
    if (existing && !existing.closed) {
      this.idx = existing;
      this.retainedByHub = false;
    } else {
      this.idx = retainArchiveIndex(this.archiveDir, { watch: true });
      this.retainedByHub = true;
    }
    this.idx.on('change', this._onChange);
    this.idx.on('reading', this._onReading);
    return this.idx;
  }

  _writeToClient(client, frame) {
    if (client.closed || client.res.writableEnded || client.res.destroyed) {
      this.removeClient(client);
      return false;
    }
    try {
      client.res.write(frame);
      return true;
    } catch {
      this.removeClient(client);
      return false;
    }
  }

  _handleArchiveChange(result) {
    if (!result) return;
    const rawChanges = Array.isArray(result.changes) ? result.changes : [];
    const changes = rawChanges.map(normalizeChangeItem).filter(Boolean);
    if (changes.length === 0) return;

    this.seq += 1;
    const payload = {
      epoch: this.epoch,
      seq: this.seq,
      revision: typeof result.revision === 'number' ? result.revision : (this.idx && !this.idx.closed ? this.idx.getRevision() : 0),
      timestamp: new Date().toISOString(),
      changes,
    };
    if (result.clientId && typeof result.clientId === 'string') {
      payload.clientId = result.clientId;
    }

    const frame = `event: change\nid: ${this.epoch}:${this.seq}\ndata: ${JSON.stringify(payload)}\n\n`;
    this.history.push({ seq: this.seq, frame });
    if (this.history.length > MAX_HISTORY) {
      this.history.splice(0, this.history.length - MAX_HISTORY);
    }

    for (const client of [...this.clients]) {
      this._writeToClient(client, frame);
    }
  }

  addClient(req, res, { lastEventId = null } = {}) {
    const idx = this.attach();
    const revision = idx && !idx.closed ? idx.getRevision() : 0;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const client = { req, res, closed: false };
    this.clients.add(client);

    // Nothing is sent to keep the stream open: on this computer nothing between the two cuts a quiet one, and
    // both ends are told at once when the other is gone.
    const cleanup = () => this.removeClient(client);
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    const readyPayload = {
      epoch: this.epoch,
      seq: this.seq,
      revision,
      watching: Boolean(idx && idx.watching),
      reading: reading(idx, idx.readingNow()),
    };
    this._writeToClient(client, `event: ready\nid: ${this.epoch}:${this.seq}\ndata: ${JSON.stringify(readyPayload)}\n\n`);

    let parsedEpoch = null;
    let parsedSeq = null;
    if (typeof lastEventId === 'number' && Number.isSafeInteger(lastEventId) && lastEventId >= 0) {
      parsedSeq = lastEventId;
    } else if (typeof lastEventId === 'string' && lastEventId.trim()) {
      const trimmed = lastEventId.trim();
      const colon = trimmed.indexOf(':');
      if (colon > 0) {
        parsedEpoch = trimmed.slice(0, colon);
        const n = Number(trimmed.slice(colon + 1));
        if (Number.isSafeInteger(n) && n >= 0) parsedSeq = n;
      } else {
        const n = Number(trimmed);
        if (Number.isSafeInteger(n) && n >= 0) parsedSeq = n;
      }
    }

    if (parsedEpoch !== null && parsedEpoch !== this.epoch) {
      const resetPayload = {
        epoch: this.epoch,
        seq: this.seq,
        revision,
        reason: 'server-restart',
      };
      this._writeToClient(client, `event: reset\nid: ${this.epoch}:${this.seq}\ndata: ${JSON.stringify(resetPayload)}\n\n`);
    } else if (parsedSeq !== null) {
      if (parsedSeq > this.seq) {
        const resetPayload = {
          epoch: this.epoch,
          seq: this.seq,
          revision,
          reason: 'sequence-reset',
        };
        this._writeToClient(client, `event: reset\nid: ${this.epoch}:${this.seq}\ndata: ${JSON.stringify(resetPayload)}\n\n`);
      } else if (parsedSeq < this.seq) {
        const oldestSeq = this.history.length > 0 ? this.history[0].seq : this.seq + 1;
        if (parsedSeq >= oldestSeq - 1) {
          for (const item of this.history) {
            if (item.seq > parsedSeq) {
              if (!this._writeToClient(client, item.frame)) break;
            }
          }
        } else {
          const resetPayload = {
            epoch: this.epoch,
            seq: this.seq,
            revision,
            reason: 'history-overflow',
          };
          this._writeToClient(client, `event: reset\nid: ${this.epoch}:${this.seq}\ndata: ${JSON.stringify(resetPayload)}\n\n`);
        }
      }
    }

    return client;
  }

  removeClient(client) {
    if (!client || client.closed) return;
    client.closed = true;
    this.clients.delete(client);
    if (this.clients.size === 0 && !this.pinnedByServer) this._detachIndex();
  }

  _detachIndex() {
    if (this.idx) {
      this.idx.off('change', this._onChange);
      this.idx.off('reading', this._onReading);
      if (this.retainedByHub) {
        releaseArchiveIndex(this.archiveDir);
        this.retainedByHub = false;
      }
      this.idx = null;
    }
  }

  close() {
    this.pinnedByServer = false;
    for (const client of [...this.clients]) {
      client.closed = true;
      try {
        if (!client.res.writableEnded && !client.res.destroyed) {
          client.res.end();
        }
      } catch {
        // ignore close errors
      }
    }
    this.clients.clear();
    this._detachIndex();
  }
}

function getOrCreateHub(archiveDir) {
  const key = path.resolve(archiveDir);
  let hub = hubs.get(key);
  if (!hub) {
    hub = new ArchiveEventHub(key);
    hubs.set(key, hub);
  }
  return hub;
}

/**
 * Attach an event hub to an archive's retained ArchiveIndex so changes are buffered for
 * Last-Event-ID replay even between client reconnects.
 */
export function attachArchiveEvents(archiveDir) {
  const hub = getOrCreateHub(archiveDir);
  hub.attach({ pin: true });
  return hub;
}

/**
 * The last change told of so far, as a Last-Event-ID; null when nobody has listened yet.
 */
export function lastArchiveEvent(archiveDir) {
  const hub = hubs.get(path.resolve(archiveDir));
  return hub ? `${hub.epoch}:${hub.seq}` : null;
}

/**
 * Stream archive changes as Server-Sent Events to an HTTP client.
 */
export function subscribeArchiveEvents(archiveDir, req, res, opts = {}) {
  const hub = getOrCreateHub(archiveDir);
  return hub.addClient(req, res, opts);
}

/**
 * Broadcast a change event (such as a background discovery save) directly to any connected
 * `/api/events` SSE clients for this archive.
 */
export function broadcastArchiveChange(archiveDir, changes, { clientId = null } = {}) {
  const key = path.resolve(archiveDir);
  const hub = hubs.get(key);
  if (!hub || !Array.isArray(changes) || changes.length === 0) return;
  getActiveArchiveIndex(key)?.toldBy(changes);
  hub._handleArchiveChange({ changes, clientId });
}

/**
 * Close all open SSE streams and detach listeners for an archive (called on server shutdown).
 */
export function closeEventStreams(archiveDir) {
  const key = path.resolve(archiveDir);
  const hub = hubs.get(key);
  if (!hub) return;
  hub.close();
  hubs.delete(key);
}

export function closeAllEventStreams() {
  for (const [key, hub] of hubs) {
    hub.close();
    hubs.delete(key);
  }
}
