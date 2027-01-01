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

/* A text box you come back to keeps your place in it. A page has one selection only, so once it has gone elsewhere (Search, a
   button) a box that is given the focus again would begin with the caret at its start. Fields of a form keep their own. */
const places = new WeakMap();
let pressed = false;
function note(el = document.activeElement) {
  if (!el?.isContentEditable) return;
  const s = getSelection();
  if (s.rangeCount && el.contains(s.anchorNode) && el.contains(s.focusNode)) places.set(el, { at: [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset], words: el.textContent });
}
function back(e) {
  const el = e.target, was = el?.isContentEditable && !pressed && places.get(el);
  if (!was || was.words !== el.textContent) return;   // a press puts the caret where it is; other words have no old place
  const [a, i, f, j] = was.at, s = getSelection();
  if ((s.anchorNode && el.contains(s.anchorNode)) || !el.contains(a) || !el.contains(f)) return;
  s.setBaseAndExtent(a, Math.min(i, a.length ?? a.childNodes.length), f, Math.min(j, f.length ?? f.childNodes.length));
}
addEventListener('selectionchange', () => note(), true);
addEventListener('focusout', e => note(e.target), true);
addEventListener('focusin', back, true);
addEventListener('pointerdown', () => { pressed = true; }, true);
for (const what of ['pointerup', 'pointercancel']) addEventListener(what, () => { pressed = false; }, true);
note();
