/* A chapter folded to its argument by an agent (page.fold): the paragraphs that carry it stand as they are, and each of
   the others is a thin line as long as it is. Every word stays where it was, and pressing a line opens it. What stands
   in the margins beside a paragraph goes with it and comes back with it (ui/reader/margin.js). */
import { A } from '../archive.js';
import { hand } from '../hand.js';

const SAY = ['role', 'tabindex', 'aria-expanded', 'aria-label'];
const opened = new Set(); // paragraphs you opened yourself, or came for
let last = null; // the fold in force
const same = (a, b) => a?.text === b?.text && String(a?.keep) === String(b?.keep);

function shut(el) {
  const words = (el._text || el.textContent).trim();
  el.style.setProperty('--long', Math.min(1, 0.08 + words.length / 900));
  el._was = SAY.map(a => el.getAttribute(a));
  const say = ['button', '0', 'false', words.split(/\s+/).slice(0, 8).join(' ') || 'A picture'];
  SAY.forEach((a, i) => el.setAttribute(a, say[i]));
  el.classList.add('shut');
}
function open(el) {
  el.classList.remove('shut');
  SAY.forEach((a, i) => (el._was[i] == null ? el.removeAttribute(a) : el.setAttribute(a, el._was[i])));
}

/** Folds a chapter that has been set, or opens it again. lay is told when a line was opened, and when the keyboard is at one. */
export function fold(P, lay) {
  const laid = hand.layout.laid.fold;
  if (!hand.holding) {
    if (!same(laid, last)) opened.clear();
    last = laid || null;
  }
  const keep = laid?.text === P.id && laid.keep.some(id => P.blocks.has(id)) && new Set(laid.keep);
  const asked = new URLSearchParams(location.hash.split('?')[1]).get('at') || '';
  if (keep) opened.add(A.get(asked)?.target || asked); // what you came for is not shut
  // Nor what you are asking about, or an answer is coming about.
  for (const it of P.items.left) if (it.answering?.() || it.el.matches('.dlg')) opened.add(it.anchor?.closest?.('[data-block]')?.dataset.block);
  // Nor what you go to in the book: found words, a bookmark. to: the paragraph the passage ends in, when it is another.
  P.come = (from, to) => {
    const all = [...P.blocks.keys()], i = all.indexOf(from);
    for (const id of all.slice(i, Math.max(i, all.indexOf(to)) + 1)) {
      const { el } = P.blocks.get(id);
      if (!el.classList.contains('shut')) continue;
      opened.add(id);
      open(el);
    }
  };
  for (const [id, { el }] of P.blocks) {
    const yes = !!keep && !keep.has(id) && !opened.has(id) && !el.matches('.break');
    if (yes !== el.classList.contains('shut')) (yes ? shut : open)(el);
    if (!yes || el._opens) continue;
    el._opens = true;
    const press = e => {
      if (!el.classList.contains('shut') || (e.key && !['Enter', ' '].includes(e.key))) return;
      e.preventDefault();
      e.stopPropagation();
      opened.add(id);
      open(el);
      lay.opened(P, id);
      if (!e.key) return;
      if (el.tabIndex < 0) el.tabIndex = -1;
      el.focus({ preventScroll: true });
    };
    el.addEventListener('click', press, true);
    el.addEventListener('keydown', press);
    el.addEventListener('focus', () => el.classList.contains('shut') && lay.at(P, el));
  }
}

/** The chapters a change of the fold touches, among those that are drawn. */
export function refold(flow, lay) {
  for (const id of new Set([last?.text, hand.layout.laid.fold?.text])) {
    const P = id && flow.pageOf(id);
    if (P) fold(P, lay);
  }
}
