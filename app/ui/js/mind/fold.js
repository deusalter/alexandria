/* A chapter folded to its argument by an agent (page.fold): the paragraphs that carry it stand as they are, and each of
   the others is a thin line as long as it is. Every word stays where it was, and pressing a line opens it. */
import { hand } from '../hand.js';

const SAY = ['role', 'tabindex', 'aria-expanded', 'aria-label'];
const opened = new Set(); // paragraphs you opened yourself
let last = null; // the fold in force

const again = (el, yes) => {
  el.classList.toggle('shut', yes);
  if (!yes) return SAY.forEach(a => el.removeAttribute(a));
  const words = el.textContent.trim();
  el.style.setProperty('--long', Math.min(1, 0.08 + words.length / 900));
  const say = ['button', '0', 'false', words.split(/\s+/).slice(0, 8).join(' ') || 'A picture'];
  SAY.forEach((a, i) => el.setAttribute(a, say[i]));
};

/** Folds a chapter that has been set, or opens it again. lay is called when a line was pressed. */
export function fold(P, lay) {
  const laid = hand.layout.laid.fold;
  if (laid !== last) opened.clear();
  last = laid;
  const keep = laid?.text === P.id && laid.keep.some(id => P.blocks.has(id)) && new Set(laid.keep);
  const asked = decodeURIComponent(location.hash.split('?at=')[1] || ''); // a paragraph you came for is not shut
  for (const [id, { el }] of P.blocks) {
    const shut = !!keep && !keep.has(id) && !opened.has(id) && id !== asked;
    if (shut !== el.classList.contains('shut')) again(el, shut);
    if (!shut || el._opens) continue;
    el._opens = true;
    const open = e => {
      if (!el.classList.contains('shut') || (e.key && !['Enter', ' '].includes(e.key))) return;
      e.preventDefault();
      e.stopPropagation();
      opened.add(id);
      again(el, false);
      lay(P);
      if (e.key) {
        el.tabIndex = -1;
        el.focus({ preventScroll: true });
      }
    };
    el.addEventListener('click', open, true);
    el.addEventListener('keydown', open);
  }
}

/** The chapters a change of the fold touches, among those that are drawn. */
export function refold(flow, lay) {
  for (const id of new Set([last?.text, hand.layout.laid.fold?.text])) {
    const P = id && flow.pageOf(id);
    if (P) fold(P, lay);
  }
}
