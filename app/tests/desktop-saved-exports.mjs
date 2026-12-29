import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import path from 'node:path';
import { savedExports } from '../desktop/saved-exports.mjs';

const shown = [], finished = [], session = new EventEmitter(), win = new EventEmitter();
const sender = win.webContents = { session, mainFrame: {}, send: (...args) => finished.push(args), isDestroyed: () => false };
const main = { sender, senderFrame: sender.mainFrame }, origin = 'http://localhost:9900';
const exportsOnDisk = savedExports(file => shown.push(file));
exportsOnDisk.observe(win, origin);
const file = path.resolve('chosen', 'Shore (2).pdf');
function start(url, owner = sender) {
  const item = Object.assign(new EventEmitter(), { getURL: () => url, getSavePath: () => file });
  session.emit('will-download', {}, item, owner);
  return state => item.emit('done', {}, state);
}
const url = 'blob:' + origin + '/book';
start('blob:' + origin + '.example/book')('completed');
start(url, {})('completed');
const finish = start(url);
assert.deepEqual(finished, []);
assert.equal(exportsOnDisk.reveal(main, url), false);
finish('completed');
assert.deepEqual(finished, [['desktop:export-finished', url, 'Shore (2).pdf']]);
assert.equal(exportsOnDisk.reveal(main, file), false);
assert.equal(exportsOnDisk.reveal({ sender, senderFrame: {} }, url), false);
assert.equal(exportsOnDisk.reveal(main, url), true);
for (const state of ['cancelled', 'interrupted']) {
  start(url + state)(state);
  assert.equal(finished.at(-1)[2], null);
  assert.equal(exportsOnDisk.reveal(main, url + state), false);
}
const late = start(url + '-late');
win.emit('closed');
late('completed');
assert.equal(finished.length, 3);
assert.equal(session.listenerCount('will-download'), 0);
assert.equal(exportsOnDisk.reveal(main, url), false);
assert.deepEqual(shown, [file]);
console.log('failed: 0');
