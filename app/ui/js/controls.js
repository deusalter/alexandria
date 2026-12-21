/* The controls every place shares: a button, a text field, a menu, a dialog. Their look is in
   css/controls.css, by the rules in docs/design/frame.md. */
import { h } from './dom.js';

/** A button that says what it does. main: the one main act on the screen. */
export const button = (label, onclick, { main = false, ...attrs } = {}) =>
  h('button', { type: 'button', class: 'c-button' + (main ? ' main' : ''), onclick, ...attrs }, label);

/** A labelled text field; rows makes it a longer one that grows with its words. enter(value) is called on
    Enter, and on Shift+Enter a longer field starts a new line. .input is the field itself; .fail(sentence)
    says what is wrong with it, and is silent again as soon as something is typed. */
export function field(label, { value = '', placeholder = '', rows = 0, type = 'text', hideLabel = false, enter = null } = {}) {
  const input = h(rows ? 'textarea' : 'input', { class: 'c-input', placeholder, rows: rows || null, type: rows ? null : type, 'aria-label': hideLabel ? label : null });
  input.value = value;
  const wrong = h('span', { class: 'c-wrong', role: 'alert', hidden: true });
  const el = h('label', { class: 'c-field' }, hideLabel ? null : h('span', { class: 'c-label' }, label), input, wrong);
  input.addEventListener('input', () => el.fail(''));
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !enter) return;
    e.preventDefault(); enter(input.value);
  });
  el.input = input;
  el.fail = sentence => { wrong.textContent = sentence; wrong.hidden = !sentence; input.toggleAttribute('aria-invalid', !!sentence); };
  return el;
}

let opened = null; // the open menu: { el, from }
export const menuOpen = () => !!opened;
/** Closes it. The focus goes back to the button it came from. */
export function closeMenu() {
  if (!opened) return;
  const { el, from } = opened;
  opened = null;
  if (el.contains(document.activeElement)) from.focus({ preventScroll: true });
  el.hidePopover();
}

/** Opens a menu at a button; pressing the button again closes it.
    items: { label, run, note, key, on }; null draws a line. on (true or false) makes it a choice.
    Arrows, Home, End and first letters move; Enter chooses; Esc, Tab or a press outside closes. */
export function openMenu(from, items, { label } = {}) {
  if (opened && opened.from === from) { closeMenu(); return; }
  closeMenu();
  const el = h('div', { class: 'c-menu', role: 'menu', popover: 'manual', 'aria-label': label || from.textContent.trim() },
    items.map(x => (x ? h('button', {
      type: 'button', class: 'c-item', tabindex: '-1', role: x.on == null ? 'menuitem' : 'menuitemradio',
      'aria-checked': x.on == null ? null : String(x.on), onclick: () => { closeMenu(); x.run(); },
    }, h('span', null, x.label), x.note || x.key ? h('small', null, x.note || x.key) : null) : h('hr'))));
  const rows = [...el.querySelectorAll('.c-item')];
  const focus = i => rows[(i + rows.length) % rows.length].focus();
  el.addEventListener('keydown', e => {
    const at = rows.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
    if (to != null) focus(to);
    else if (e.key === 'Escape') closeMenu();
    else if (e.key === 'Tab') { closeMenu(); e.stopPropagation(); return; }
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const next = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find(r => r.textContent.toLowerCase().startsWith(e.key.toLowerCase()));
      if (next) next.focus();
    } else { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); return; }
    e.preventDefault(); e.stopPropagation();
  });
  const outside = e => { if (!el.contains(e.target) && !from.contains(e.target)) closeMenu(); };
  const place = () => {
    const b = from.getBoundingClientRect(), m = el.getBoundingClientRect(), gap = 4;
    el.style.left = Math.max(gap, Math.min(b.left, innerWidth - m.width - gap)) + 'px';
    el.style.top = (b.bottom + gap + m.height <= innerHeight || b.top < m.height + gap ? Math.min(b.bottom + gap, Math.max(gap, innerHeight - m.height - gap)) : b.top - gap - m.height) + 'px';
  };
  el.addEventListener('toggle', e => {
    if (e.newState === 'open') return;
    removeEventListener('pointerdown', outside, true); removeEventListener('resize', closeMenu); removeEventListener('blur', closeMenu);
    from.setAttribute('aria-expanded', 'false');
    el.remove();
  });
  document.body.append(el);
  opened = { el, from };
  from.setAttribute('aria-haspopup', 'menu'); from.setAttribute('aria-expanded', 'true');
  el.showPopover(); place();
  addEventListener('pointerdown', outside, true); addEventListener('resize', closeMenu);
  addEventListener('blur', closeMenu); // a press inside the graph's frame is not seen from here
  focus(Math.max(0, items.filter(Boolean).findIndex(x => x.on)));
}

/** Asks one thing over the page. body: a sentence, or elements. act: { label, run }, the main act; if run
    fails, its sentence is shown and the dialog stays. Resolves to what run returned, or null when closed. */
export function openDialog(title, body, act, { close = 'Cancel' } = {}) {
  return new Promise(resolve => {
    let result = null, working = false;
    const wrong = h('p', { class: 'c-wrong', role: 'alert', hidden: true });
    const go = async () => {
      if (working) return;
      working = true; main.disabled = true; wrong.hidden = true;
      try { result = (await act.run()) ?? true; el.close(); } catch (e) { wrong.textContent = e.message; wrong.hidden = false; }
      working = false; main.disabled = false;
    };
    const main = act && button(act.label, null, { main: true, type: 'submit' });
    const el = h('dialog', { class: 'c-dialog', 'aria-label': title },
      h('form', { onsubmit: e => { e.preventDefault(); if (act) go(); } },
        h('h2', null, title),
        typeof body === 'string' ? h('p', null, body) : body, wrong,
        h('div', { class: 'c-acts' }, main, button(close, () => el.close()))));
    // While the act runs, Esc does not close it over unfinished work.
    el.addEventListener('cancel', e => { if (working) e.preventDefault(); });
    el.addEventListener('close', () => { el.remove(); resolve(result); });
    document.body.append(el);
    el.showModal();
    (el.querySelector('.c-input') || main || el.querySelector('button')).focus();
  });
}
export const dialogOpen = () => !!document.querySelector('dialog[open]');
