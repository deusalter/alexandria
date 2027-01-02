/* Something is done and can be taken back: one line at the foot of the window, with Undo beside it. */
import { h } from '../dom.js';
import { clearToast, toast } from '../pieces.js';

export const failed = e => toast((e && e.message) || 'That could not be done.');

export function sayUndo(line, undo, key = null) {
  toast(line, 9000, null, key ? { key } : null);
  const said = document.getElementById('toast');
  const act = () => {
    clearToast();
    Promise.resolve(undo()).catch(failed);
  };
  said.append(h('button', { type: 'button', class: 'mbt', onclick: act }, 'Undo'));
}
