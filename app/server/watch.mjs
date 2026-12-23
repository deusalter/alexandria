// Hears of every change below a folder. Windows and macOS watch a whole tree by themselves. On Linux Node does it by
// following each file it finds, not its name: once a file has been replaced, as every careful save does, nothing
// more is heard of it. There each folder is watched instead, which says all that happens to the names in it.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

class FolderWatcher extends EventEmitter {
  /** `onEvent(type, rel)` as with `fs.watch`; folders for which `skip(rel)` is true are not watched. */
  constructor(root, onEvent, skip) {
    super();
    this.root = root;
    this.onEvent = onEvent;
    this.skip = skip;
    this.folders = new Map(); // path below the root, '' for the root -> its watcher
    this.closed = false;
    try {
      this._add('', false);
    } catch (err) {
      this.close();
      throw err;
    }
  }

  /** Watches a folder and those in it. With `tell`, it is new, and what it already holds is told as well. */
  _add(rel, tell) {
    const abs = path.join(this.root, rel);
    let watcher;
    try {
      watcher = fs.watch(abs, { persistent: false }, (type, name) => this._heard(rel, type, name));
    } catch (err) {
      if (rel && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return; // gone again already
      throw err;
    }
    this.folders.set(rel, watcher);
    watcher.on('error', (err) => {
      if (this.closed || this.folders.get(rel) !== watcher) return;
      if (rel && !fs.existsSync(abs)) this._drop(rel);
      else this.emit('error', err);
    });
    let inside = [];
    try {
      inside = fs.readdirSync(abs, { withFileTypes: true });
    } catch (err) {
      if (!rel || err.code !== 'ENOENT') throw err;
    }
    for (const d of inside) {
      const child = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (!this.skip(child)) this._add(child, tell);
      } else if (tell) this.onEvent('rename', child);
    }
  }

  _drop(rel) {
    for (const [at, watcher] of this.folders) {
      if (at !== rel && !at.startsWith(`${rel}/`)) continue;
      this.folders.delete(at);
      watcher.close();
    }
  }

  _heard(rel, type, name) {
    if (this.closed) return;
    if (!name) {
      this.onEvent(type, null);
      return;
    }
    const child = rel ? `${rel}/${name}` : String(name);
    this.onEvent(type, child);
    // A folder came, went, or another one has its name now.
    if (type !== 'rename' || this.closed || this.skip(child)) return;
    this._drop(child);
    try {
      if (fs.lstatSync(path.join(this.root, child)).isDirectory()) this._add(child, true);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') this.emit('error', err);
    }
  }

  unref() {
    return this;
  }

  close() {
    this.closed = true;
    for (const watcher of this.folders.values()) watcher.close();
    this.folders.clear();
  }
}

/** Like `fs.watch(root, { recursive: true }, onEvent)`: gives something with `close()` and an `error` event. */
export function watchTree(root, onEvent, { skip = () => false } = {}) {
  if (process.platform === 'linux') return new FolderWatcher(root, onEvent, skip);
  return fs.watch(root, { recursive: true, persistent: false }, onEvent);
}
