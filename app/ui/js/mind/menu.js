/* A short menu under (or over) the button that opened it. items: [{ label, on, act }] or null for a line between. */
import { h } from '../dom.js';

let open = null;
export function closeMenu(focus = true) {
  if (!open) return false;
  const { el, button } = open;
  open = null;
  el.remove();
  button.setAttribute('aria-expanded', 'false');
  if (focus && button.isConnected) button.focus({ preventScroll: true });
  return true;
}

export function openMenu(button, items) {
  if (open && open.button === button) {
    closeMenu();
    return;
  }
  closeMenu(false);
  const row = i =>
    i
      ? h(
          'button',
          {
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': String(!!i.on),
            class: i.on ? 'on' : null,
            onclick: () => {
              closeMenu();
              i.act();
            },
          },
          i.label,
        )
      : h('hr');
  const el = h('div', { class: 'mind-menu even', role: 'menu' }, items.map(row));
  document.body.append(el);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'true');
  const b = button.getBoundingClientRect(),
    m = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(b.left, innerWidth - m.width - 8)) + 'px';
  el.style.top = (b.bottom + m.height + 8 < innerHeight ? b.bottom + 4 : b.top - m.height - 4) + 'px';
  open = { el, button };
  const rows = [...el.querySelectorAll('button')];
  (el.querySelector('.on') || rows[0]).focus({ preventScroll: true });
  el.addEventListener('keydown', e => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length].focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    }
  });
}
addEventListener(
  'pointerdown',
  e => {
    if (open && !open.el.contains(e.target) && !open.button.contains(e.target)) closeMenu(false);
  },
  true,
);
addEventListener('hashchange', () => closeMenu(false));
