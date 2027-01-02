// Which voice, and how fast: a line above the foot, like the one for type.
// Stays open when you press the page so reading aloud continues uninterrupted; closes by × or Escape.
import { h } from '../js/dom.js';
import { calm, closeButton, registerOverlay } from '../js/overlay.js';
import { calledBy } from './words.js';

export function makeVoiceLine({ host, voice, onClose }) {
  let open = false, from = null;
  const el = calm(h('div', { class: 'type-line voice-line even', role: 'group', 'aria-label': 'Voice', hidden: true }), { from: 'bottom' });
  host.append(el);
  const closeBtn = closeButton(() => close({ reason: 'close-button', restoreFocus: true }), { label: 'Close', compact: true });
  const speed = (d) => voice.set({ speed: Math.round((voice.wish().speed + d * .1) * 10) / 10 });
  function draw() {
    const held = el.contains(document.activeElement) && document.activeElement.closest('[data-k]')?.dataset.k, l = voice.voices(), now = voice.chosen(), v = voice.wish().speed, names = l.map((x) => calledBy(x.name)), pick = (x) => voice.set({ voice: x.voiceURI });
    el.replaceChildren(
      h('div', { class: 'picks', role: 'radiogroup', 'aria-label': 'Voice', 'data-k': 'voice' }, ...l.map((x, i) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(x === now), tabindex: x === now ? '0' : '-1', title: x.name, onclick: () => pick(x), onkeydown: (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); pick(l[(i + d + l.length) % l.length]); } }, names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${names[i]}, ${x.lang}`))),
      h('div', { class: 'dial', role: 'spinbutton', tabindex: '0', 'data-k': 'speed', 'aria-label': 'Speed', 'aria-valuemin': voice.SLOW, 'aria-valuemax': voice.FAST, 'aria-valuenow': v, onkeydown: (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); if (d > 0 ? v < voice.FAST : v > voice.SLOW) speed(d); } } },
        h('span', { class: 'dial-n' }, 'Speed'), h('button', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', disabled: v <= voice.SLOW, onclick: () => speed(-1) }, '−'), h('span', { class: 'dial-v' }, v.toFixed(1)), h('button', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', disabled: v >= voice.FAST, onclick: () => speed(1) }, '+')),
      closeBtn);
    if (held) (held === 'speed' ? el.querySelector('.dial') : el.querySelector('[aria-checked=true]'))?.focus({ preventScroll: true });
  }
  const off = voice.hear((what) => { if (open && what === 'wish') draw(); });
  function shut({ restoreFocus = true, reason = 'program' } = {}) {
    if (!open) return;
    open = false; el.hidden = true; onClose?.(from, { restoreFocus, reason });
  }
  const reg = registerOverlay({
    el,
    group: 'voice',
    lies: false,
    coexist: true,
    dismissOutside: false,
    handleFocus: false,
    isOpen: () => open,
    onClose: (info) => shut(info),
  });
  function close({ reason = 'program', restoreFocus } = {}) {
    if (!open) return;
    if (!reg.close({ reason, restoreFocus })) shut({ reason, restoreFocus: restoreFocus ?? true });
  }
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close({ reason: 'escape', restoreFocus: true }); } });
  return { get open() { return open; }, close, show(by) { from = by || document.activeElement; open = true; el.hidden = false; reg.open({ from, trigger: by || null }); draw(); (el.querySelector('[aria-checked=true]') || el.querySelector('.dial')).focus({ preventScroll: true }); }, destroy() { reg.destroy(); off(); el.remove(); } };
}
