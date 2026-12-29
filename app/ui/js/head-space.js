/* How much of the window #head currently occupies at the top and at the left (0 when hidden or away). */
export function headSpace() {
  const head = document.getElementById('head');
  if (!head) return { top: 0, left: 0 };
  const cs = getComputedStyle(head);
  if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.1 || cs.pointerEvents === 'none') {
    return { top: 0, left: 0 };
  }
  const r = head.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return { top: 0, left: 0 };
  if (document.documentElement.dataset.nav === 'left') {
    return { top: 0, left: Math.max(0, Math.ceil(r.right)) };
  }
  return { top: Math.max(0, Math.ceil(r.bottom)), left: 0 };
}
