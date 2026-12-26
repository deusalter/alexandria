// Watches a folder and everything in it. Windows and macOS do this themselves. On Linux Node imitates it by watching each
// file, and goes on watching the old one when a file was replaced, as every save here does: what another program writes
// in it afterwards is never told of. There each folder is watched instead, which tells of every name in it.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const gone = (root) => Object.assign(new Error(`The folder is gone: ${root}`), { code: 'ENOENT' });

/**
 * Whether an event says that the watched folder itself went, also when another one stands in its place by now. Windows gives
 * the whole path for a name then, Linux the folder's own name, once: what is made there afterwards is never told of.
 */
function whenItGoes(root) {
  const which = () => { try { const s = fs.statSync(root, { bigint: true }); return `${s.ino} ${s.birthtimeNs}`; } catch { return ''; } };
  if (process.platform === 'win32') return (type, name) => Boolean(name) && path.isAbsolute(String(name));
  const first = which(), own = path.basename(root);
  return (type, name) => type === 'rename' && String(name) === own && which() !== first;
}

/**
 * fs.watch. When the folder itself is deleted, Windows tells of that without end: a hundred thousand times a second, so
 * that nothing else is done. Here it is told once, to on('error').
 */
export function watchFolder(root, options, onEvent) {
  const went = whenItGoes(root);
  let over = false;
  const w = fs.watch(root, options, (type, name) => {
    if (over) return;
    if (!went(type, name)) return onEvent(type, name);
    over = true;
    w.close();
    w.emit('error', gone(root));
  });
  return w;
}

/** onEvent(type, name from the root); skip(name) leaves a folder out. Has on('error') and close(), like fs.watch. */
export function watchTree(root, onEvent, { skip = () => false, platform = process.platform } = {}) {
  if (platform !== 'linux') return watchFolder(root, { recursive: true, persistent: false }, onEvent);
  const out = new EventEmitter(), held = new Map(), went = whenItGoes(root); // held: folder, from the root: its watcher
  let closed = false;
  const under = (rel) => [...held.keys()].filter((k) => k === rel || k.startsWith(rel + path.sep));
  const drop = (rel) => { for (const k of under(rel)) { held.get(k).close(); held.delete(k); } };
  function hold(rel, tell) {
    if (closed || held.has(rel)) return;
    const at = path.join(root, rel);
    let w;
    try {
      w = fs.watch(at, { persistent: false }, (type, name) => {
        if (closed) return;
        if (!rel && went(type, name)) { out.close(); out.emit('error', gone(root)); return; }
        if (name === null || name === undefined) return onEvent(type, null);
        const child = path.join(rel, String(name));
        onEvent(type, child);
        if (type === 'rename') look(child);
      });
    } catch (err) {
      if (!rel || !['ENOENT', 'ENOTDIR', 'EACCES'].includes(err.code)) throw err; // gone again, or not ours to read
      return;
    }
    w.on('error', (err) => { if (closed || !held.has(rel)) return; drop(rel); if (fs.existsSync(at)) out.emit('error', err); });
    held.set(rel, w);
    let inside = [];
    try { inside = fs.readdirSync(at, { withFileTypes: true }); } catch {}
    for (const e of inside) {
      const child = path.join(rel, e.name);
      if (tell) onEvent('rename', child); // it was there before we watched
      if (e.isDirectory() && !skip(child)) hold(child, tell);
    }
  }
  // A name came, went or was replaced. A folder of the same name may be another one.
  function look(rel) {
    if (skip(rel)) return;
    drop(rel);
    let folder = false;
    try { folder = fs.lstatSync(path.join(root, rel)).isDirectory(); } catch {}
    if (!folder) return;
    try { hold(rel, true); } catch (err) { out.emit('error', err); }
  }
  out.close = () => { closed = true; for (const w of held.values()) w.close(); held.clear(); };
  try { hold('', false); } catch (err) { out.close(); throw err; }
  return out;
}
