/* A question the desktop asks (desktop/ask.mjs), drawn by the page: the same words and the same buttons. Enter presses the one
   that has the light, Esc says the no that the system's box said. Nothing behind it takes a press or a key until it is answered. */
import { h } from './dom.js';
import { closeMenu } from './menu.js';

let up = null; // { id, box, before, keys }

// While a question is up every key is its own: it is heard here, before anything else in the page (main.js loads this
// first), and goes no further. What the browser does by itself still happens (Tab, and Enter or Space on a button), and so
// do copying, the size of the page and quitting. Any other held key or F key is spent, so the app's menu does not run it.
addEventListener('keydown', (e) => {
  if (!up) return;
  e.stopImmediatePropagation();
  if (up.keys(e)) return e.preventDefault();
  const held = e.ctrlKey || e.metaKey, spared = (held && !e.altKey && /^[acq0+=-]$/i.test(e.key)) || (e.altKey && e.key === 'F4');
  if ((held || e.altKey || /^F\d+$/.test(e.key)) && !spared && !/^(Alt|Control|Meta|Shift)$/.test(e.key)) e.preventDefault();
}, true);

function down() {
  if (!up) return;
  const { box, before } = up;
  up = null;
  box.remove();
  if (before?.isConnected) before.focus({ preventScroll: true });
}

export function askBox(q, { shown, answer }) {
  if (q.withdraw) { if (up?.id === q.id) down(); return; }
  down();
  closeMenu(false);
  const say = (i) => { if (up?.id === q.id) { answer(i); down(); } };
  const buttons = q.buttons.map((label, i) => h('button', { type: 'button', class: i === q.defaultId ? 'primary' : 'word', onclick: () => say(i) }, label));
  const box = h('dialog', { class: 'qbox even', 'aria-labelledby': 'qbox-what', 'aria-describedby': q.detail ? 'qbox-more' : null },
    q.title ? h('p', { class: 'qbox-kind' }, q.title) : null,
    h('h2', { id: 'qbox-what' }, q.message),
    q.detail ? h('p', { id: 'qbox-more', class: 'qbox-detail' }, q.detail) : null,
    h('div', { class: 'qbox-do' }, buttons));
  const keys = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const to = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (to) buttons[(buttons.indexOf(document.activeElement) + to + buttons.length) % buttons.length].focus();
    else if (e.key === 'Escape') say(q.cancelId);
    else return false;
    return true;
  };
  box.addEventListener('cancel', (e) => { e.preventDefault(); say(q.cancelId); });
  box.addEventListener('close', () => say(q.cancelId));
  up = { id: q.id, box, before: document.activeElement, keys };
  document.body.append(box);
  box.showModal();
  buttons[q.defaultId]?.focus();
  shown();
}
