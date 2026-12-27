/* The menu under the right mouse button, in a desktop window without menus of its own (desktop/menu.mjs says what is in it):
   the page's one menu, at the pointer. What you were writing in has the focus again before a row is done. */
import { h } from './dom.js';
import { arrow, closeMenu, openMenu } from './menu.js';
import { on } from './bus.js';

let spot = null; // stands where the pointer was, for the menu to open at
on('menu:shut', () => { spot?.remove(); spot = null; });

/** items: { at, label, on, items }, or null for a line between. choose gets the way to the row, [3] or [8, 2]. */
export function rightMenu({ x, y, items }, choose) {
  closeMenu(false);
  const before = document.activeElement;
  const show = (rows, way, label) => {
    closeMenu(false);
    const at = h('i', { class: 'menu-spot', 'aria-hidden': 'true' });
    at.style.cssText = `position: fixed; left: ${x}px; top: ${y}px; width: 0; height: 0;`;
    at.focus = (how) => { if (before?.isConnected) before.focus(how); };
    document.body.append(at);
    const el = openMenu(at, rows.map((row) => row && {
      label: row.items ? [row.label, arrow('on')] : row.label,
      on: row.on,
      act: () => (row.items ? show(row.items, [...way, row.at], row.label) : choose([...way, row.at])),
    }), { label });
    spot = at;
    // Under the line that was pointed at, and as far up from there as it needs to be whole.
    el.style.maxHeight = `${innerHeight - 8}px`;
    el.style.top = `${Math.max(4, Math.min(y + 14, innerHeight - el.offsetHeight - 4))}px`;
  };
  show(items, [], 'Menu');
}
