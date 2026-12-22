/* Something is done and can be taken back: one line at the foot of the window, with Undo beside it. */
import { h } from '../dom.js';
import { toast } from '../pieces.js';

export const failed = e => toast((e && e.message) || 'That could not be done.');

export function sayUndo(line, undo) {
  toast(line, 9000);
  const said = document.getElementById('toast');
  const act = () => {
    said.hidden = true;
    Promise.resolve(undo()).catch(failed);
  };
  said.append(h('button', { type: 'button', class: 'mbt', onclick: act }, 'Undo'));
}
