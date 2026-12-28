/* Lifecycle guard for graphs whose host frame went away while loading.
   A graph whose host has gone (or whose archive script was aborted) stops quietly
   before drawing, with no error and nothing left running. */

let gone = false;
const hooks = new Set();

function markGone() {
  if (gone) return;
  gone = true;
  for (const fn of hooks) {
    try { fn(); } catch (_) {}
  }
  hooks.clear();
}

addEventListener('pagehide', markGone);
addEventListener('unload', markGone);

/** True if this page is unloading, its host frame went away before boot finished,
    or (when requireArchive is true) window.ALEXANDRIA.makeGraph is absent. */
export function hostGone(requireArchive = true) {
  if (gone) return true;
  if (requireArchive && !(window.ALEXANDRIA && typeof window.ALEXANDRIA.makeGraph === 'function')) return true;
  try {
    const fe = window.frameElement;
    if (fe) {
      if (!fe.isConnected) return true;
      const host = fe.parentElement;
      if (host && host.id === 'graph-host' && (!host.classList.contains('on') || fe.hidden)) return true;
    }
  } catch (_) {
    // Cross-origin frame: rely on pagehide/unload and archive check.
  }
  return false;
}

/** Register a cleanup hook that runs once when the page unloads or stopGraph() is called. */
export function onGone(fn) {
  if (gone) {
    try { fn(); } catch (_) {}
    return () => {};
  }
  hooks.add(fn);
  return () => hooks.delete(fn);
}

/** Stop this graph immediately and run all cleanup hooks. */
export function stopGraph() {
  markGone();
}
