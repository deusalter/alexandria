/* How much of the window #head (or the macOS safe top band) currently occupies at the top and at the left. */
export function headSpace() {
  const root = document.documentElement;
  const topSafe = Math.max(0, Math.ceil(parseFloat(getComputedStyle(root).getPropertyValue('--bar-h')) || 0));
  const head = document.getElementById('head');
  if (!head) return { top: topSafe, left: 0 };
  const cs = getComputedStyle(head);
  if (cs.display === 'none') return { top: topSafe, left: 0 };
  if (root.dataset.nav === 'left') {
    if (root.dataset.railFolded === 'true' && root.dataset.railPeek !== 'true') {
      return { top: topSafe, left: 0 };
    }
    const r = head.getBoundingClientRect();
    const w = Math.max(r.right, head.offsetWidth || 0);
    return { top: topSafe, left: w > 0 ? Math.ceil(w) : 0 };
  }
  if (cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.1 || cs.pointerEvents === 'none') {
    return { top: topSafe, left: 0 };
  }
  const r = head.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return { top: topSafe, left: 0 };
  return { top: Math.max(topSafe, Math.ceil(r.bottom)), left: 0 };
}
