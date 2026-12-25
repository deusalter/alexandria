/* A blinking cursor draws the page anew twice a second for as long as the window is open. When you have done nothing for
   five seconds it stands, as Windows' own does, and blinks again with the next thing you do. */
const root = document.documentElement;
let timer = 0;
const writes = el => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName));
function did() {
  clearTimeout(timer);
  root.classList.remove('caret-rests');
  if (writes(document.activeElement)) timer = setTimeout(() => root.classList.add('caret-rests'), 5000);
}
for (const what of ['keydown', 'input', 'pointerdown', 'focusin', 'focus', 'selectionchange']) addEventListener(what, did, { capture: true, passive: true });
did();
