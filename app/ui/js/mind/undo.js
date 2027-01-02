/* Something is done and can be taken back: one line at the foot of the window, with Undo beside it. */
import { h } from '../dom.js';
import { clearToast, toast } from '../pieces.js';

export const failed = e => toast((e && e.message) || 'That could not be done.');

let unhear = () => {};
export function sayUndo(line, undo, key = null) {
  unhear();
  toast(line, 9000, null, key ? { key } : null);
  const said = document.getElementById('toast');
  const act = () => {
    clearToast();
    Promise.resolve(undo()).catch(failed);
  };
  const button = h('button', { type: 'button', class: 'mbt', onclick: act, 'aria-keyshortcuts': 'Control+Z Meta+Z' }, 'Undo');
  said.append(button);
  // While the line stands, Ctrl Z takes it back too. In a field it stays the field's own.
  const press = e => {
    if (!button.isConnected || said.hidden) return unhear();
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || e.defaultPrevented) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    e.stopPropagation();
    unhear();
    act();
  };
  addEventListener('keydown', press, true);
  unhear = () => removeEventListener('keydown', press, true);
}
