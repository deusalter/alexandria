// The last words need time in sight, even if a whole book fits on its first
// opening. At the deadline the Reader samples the page and checks focus again.
export function lastView(chapter, check, finish) {
  let timer, due = null;
  function reset() {
    clearTimeout(timer);
    due = null;
  }
  function see(view, rate, now = performance.now()) {
    if (view.kind !== 'read' || view.chapter !== chapter || view.to !== view.length || !view.length) return reset();
    if (due == null) {
      const wait = Math.max(10000, (view.to - view.from) * 60000 / Math.max(50, rate || 200));
      due = now + wait;
      timer = setTimeout(check, Math.ceil(wait));
    } else if (now >= due) {
      clearTimeout(timer);
      due = Infinity;
      finish();
    }
  }
  return { see, reset };
}
