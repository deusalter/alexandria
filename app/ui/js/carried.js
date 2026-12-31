/* What goes with the pointer when you carry something, and the guard that keeps internal drags out of your writing.
   Links and buttons of the frame are not draggable unless they carry a real meaning (such as filing a note in the bar).
   Nothing dragged from inside the app ever inserts text into a field you write in, except moving your own selected text
   inside that same field, or a target that explicitly declares data-accepts-internal-drag. External drags from outside
   the app (text, links from a browser, files) pass through untouched. */
import { h } from './dom.js';

const EDITABLE = [
  'input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="range"]):not([type="color"]):not([type="hidden"]):not([type="image"])',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  '.cm-content',
].join(', ');

const elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement || null);

function editableOf(node) {
  const el = elementOf(node);
  if (!el) return null;
  const ed = el.closest?.(EDITABLE);
  if (!ed) return null;
  if (ed.matches('input, textarea') && (ed.disabled || ed.readOnly)) return null;
  if (ed.getAttribute('contenteditable') === 'false') return null;
  return ed;
}

function isOwnTextDrag(e) {
  const el = elementOf(e.target);
  const ed = editableOf(el);
  if (!ed) return false;
  if (ed.matches('input, textarea')) {
    return typeof ed.selectionStart === 'number' && ed.selectionStart !== ed.selectionEnd;
  }
  if (el?.closest?.('[draggable="true"], img, button, a[href]')) return false;
  const sel = getSelection();
  if (sel && !sel.isCollapsed && ed.contains(sel.anchorNode) && ed.contains(sel.focusNode)) return true;
  if (ed.matches('.cm-content') && !e.isTrusted) return true;
  return false;
}

function isNonEditableSelection(el) {
  if (!el || el.closest?.('#head, a[href], img, button, [draggable="true"]')) return false;
  const sel = getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.containsNode(el, true));
}

// Tracks a drag that started inside this window. External drags leave this null and pass through untouched.
let activeDrag = null;
const clearDrag = () => { activeDrag = null; };

// Refuse unintended internal drags at the source, and mark allowed internal drags (own selected text, explicit UI).
document.addEventListener('dragstart', (e) => {
  if (e.defaultPrevented) return;
  if (isOwnTextDrag(e)) {
    activeDrag = { kind: 'text', source: editableOf(e.target) };
    return;
  }
  const el = elementOf(e.target);
  const explicit = el?.closest?.('[draggable="true"]');
  if (explicit) {
    activeDrag = { kind: 'ui', source: explicit };
    return;
  }
  if (isNonEditableSelection(el)) {
    activeDrag = { kind: 'internal', source: el };
    return;
  }
  e.preventDefault();
}, true);

// While an internal drag is active, refuse drops into any editable field unless moving own text in that same field
// or the target explicitly opts in with data-accepts-internal-drag.
function refusesDrop(e) {
  if (!activeDrag) return false;
  const el = elementOf(e.target);
  const ed = editableOf(el) || el?.closest?.('.cm-editor');
  if (!ed) return false;
  if (ed.closest?.('[data-accepts-internal-drag]')) return false;
  if (activeDrag.kind === 'text' && activeDrag.source && (ed === activeDrag.source || ed.contains(activeDrag.source))) {
    return false;
  }
  return true;
}

document.addEventListener('dragover', (e) => {
  if (!refusesDrop(e)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
}, true);

document.addEventListener('drop', (e) => {
  const blocked = refusesDrop(e);
  clearDrag();
  if (!blocked) return;
  e.preventDefault();
  e.stopPropagation();
}, true);

document.addEventListener('dragend', clearDrag, true);
document.addEventListener('pointerup', clearDrag, true);
window.addEventListener('blur', clearDrag);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') clearDrag(); }, true);

// What goes with the pointer when you carry an allowed link (such as filing a note in the bar): its words on a slip.
addEventListener('dragstart', (e) => {
  const el = elementOf(e.target);
  const link = el?.closest?.('a[href]'), chosen = getSelection();
  if (!link || el?.matches?.('img') || e.defaultPrevented || !e.dataTransfer || (!chosen.isCollapsed && chosen.containsNode(link, true))) return;
  const words = (link.getAttribute('aria-label') || link.innerText || link.textContent).replace(/\s+/g, ' ').trim(); if (!words) return;
  const slip = h('div', { class: 'carried-slip', 'aria-hidden': 'true' }, words.length > 90 ? words.slice(0, 90).replace(/\s+\S*$/, '') + ' …' : words);
  document.body.append(slip); e.dataTransfer.setDragImage(slip, 0, 0); setTimeout(() => slip.remove());
});
