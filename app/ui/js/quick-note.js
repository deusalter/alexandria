const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const ALLOWED_THEMES = new Set([
  'mordant', 'zwischenraum', 'proof', 'habitus', 'engine',
  'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration',
]);

const MIN_HEIGHT = 200;
const MAX_HEIGHT = 480;
const RETRY_MS = 4000;

function iso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function longDate(s) {
  const d = new Date(s.slice(0, 10) + 'T12:00:00');
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const bridge = window.alexandriaQuickNote || null;
const root = document.documentElement;
const themeLink = document.getElementById('qn-theme-css');
const slipEl = document.querySelector('.qn-slip');
const bodyEl = document.getElementById('qn-body');
const dateEl = document.getElementById('qn-date');
const statusEl = document.getElementById('qn-status');

let savingPromise = null;
let retryTimer = null;
let wantHideAfterSave = false;
let lastRequestedHeight = MIN_HEIGHT;
let activeEntry = null; // { id, body, date } when updating an entry edited during an in-flight save

// Whether every saved word is still there: what was added went in at one place. Anything else may be
// another note, and a saved note is only ever written over when it loses nothing.
function keeps(text, saved) {
  const a = saved.split(/\s+/).filter(Boolean), b = text.split(/\s+/).filter(Boolean);
  if (b.length < a.length) return false;
  let p = 0, s = 0;
  while (p < a.length && a[p] === b[p]) p++;
  while (s < a.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return p + s === a.length;
}

function refreshDate() {
  dateEl.textContent = longDate(iso());
}

function applyTheme(info) {
  if (!info || typeof info !== 'object') return Promise.resolve();
  const theme = typeof info.theme === 'string' && ALLOWED_THEMES.has(info.theme) ? info.theme : 'mordant';
  const light = info.light === 'night' ? 'night' : 'day';
  root.dataset.theme = theme;
  root.dataset.light = light;
  const href = `themes/${theme}/theme.css`;
  if (themeLink && themeLink.getAttribute('href') !== href) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      themeLink.addEventListener('load', finish, { once: true });
      themeLink.addEventListener('error', finish, { once: true });
      setTimeout(finish, 400);
      themeLink.setAttribute('href', href);
    });
  }
  return Promise.resolve();
}

function setFailed(failed) {
  statusEl.textContent = failed ? 'Not saved yet.' : '';
}

function clearRetry() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function updateWindowHeight() {
  if (!bridge || typeof bridge.resize !== 'function' || !slipEl || !bodyEl) return;
  const slipStyle = getComputedStyle(slipEl);
  const padY = (parseFloat(slipStyle.paddingTop) || 0) + (parseFloat(slipStyle.paddingBottom) || 0);
  const gap = parseFloat(slipStyle.rowGap || slipStyle.gap) || 0;
  const footH = slipEl.querySelector('.qn-foot')?.offsetHeight || 22;
  bodyEl.style.flex = '0 0 0px';
  bodyEl.style.height = '0px';
  const neededBody = bodyEl.scrollHeight;
  bodyEl.style.flex = '';
  bodyEl.style.height = '';
  const desired = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(neededBody + padY + gap + footH + 4)));
  if (desired !== lastRequestedHeight) {
    lastRequestedHeight = desired;
    bridge.resize(desired);
  }
}

function scheduleRetry() {
  clearRetry();
  if (!bodyEl.value.trim()) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!bodyEl.value.trim()) return;
    void saveEntry({ hideOnSuccess: wantHideAfterSave });
  }, RETRY_MS);
}

async function saveEntry({ hideOnSuccess = true } = {}) {
  const text = bodyEl.value;
  if (!text.trim()) {
    clearRetry();
    wantHideAfterSave = false;
    activeEntry = null;
    bodyEl.value = '';
    setFailed(false);
    lastRequestedHeight = MIN_HEIGHT;
    if (bridge && typeof bridge.resize === 'function') bridge.resize(MIN_HEIGHT);
    if (hideOnSuccess && bridge && typeof bridge.hide === 'function') bridge.hide();
    return true;
  }

  if (hideOnSuccess) wantHideAfterSave = true;
  if (savingPromise) return savingPromise;

  clearRetry();
  const attemptText = text;
  const today = iso();
  const updating = activeEntry && keeps(attemptText, activeEntry.body) ? activeEntry : null;
  const mine = savingPromise = (async () => {
    try {
      const res = updating
        ? await fetch('/api/memory/' + encodeURIComponent(updating.id), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              body: attemptText,
              was: updating.body,
              beside: updating.date || today,
            }),
          })
        : await fetch('/api/memory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              date: today,
              title: longDate(today),
              body: attemptText,
            }),
          });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json().catch(() => ({}));
      const entryId = updating
        ? updating.id
        : (data && data.entry && typeof data.entry.id === 'string' ? data.entry.id : '');

      // Only clear if the user did not keep typing additional words while the save was in flight.
      if (bodyEl.value === attemptText) {
        const shouldHide = wantHideAfterSave;
        bodyEl.value = '';
        activeEntry = null;
        setFailed(false);
        wantHideAfterSave = false;
        lastRequestedHeight = MIN_HEIGHT;
        if (bridge && typeof bridge.resize === 'function') bridge.resize(MIN_HEIGHT);
        if (bridge && typeof bridge.notifySaved === 'function') bridge.notifySaved(entryId);
        if (shouldHide && bridge && typeof bridge.hide === 'function') bridge.hide();
      } else {
        if (bridge && typeof bridge.notifySaved === 'function') bridge.notifySaved(entryId);
        setFailed(false);
        // What was saved is taken off only where the new words begin apart from it: "Sam" is not the start of "Samantha".
        const more = bodyEl.value.slice(attemptText.length);
        if (!updating && bodyEl.value.startsWith(attemptText) && (/^\s/.test(more) || /\s$/.test(attemptText))) {
          bodyEl.value = more.replace(/^\r?\n/, '');
          activeEntry = null;
        } else if (entryId) {
          // Changed other than at the end while the save was in flight: the next save writes this entry anew, if it keeps every word.
          activeEntry = { id: entryId, body: attemptText, date: updating ? updating.date : today };
        }
        updateWindowHeight();
        if (wantHideAfterSave && bodyEl.value.trim()) {
          savingPromise = null;
          return saveEntry({ hideOnSuccess: true });
        }
        if (wantHideAfterSave && bridge && typeof bridge.hide === 'function') {
          wantHideAfterSave = false;
          bridge.hide();
        }
      }
      return true;
    } catch {
      setFailed(true);
      scheduleRetry();
      return false;
    } finally {
      if (savingPromise === mine) savingPromise = null; // the next one may be under way by now
    }
  })();

  return savingPromise;
}

bodyEl.addEventListener('input', () => {
  updateWindowHeight();
});

bodyEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    void saveEntry({ hideOnSuccess: true });
    return;
  }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.stopPropagation();
    void saveEntry({ hideOnSuccess: true });
  }
});

if (bridge) {
  bridge.onShow((info) => {
    void (async () => {
      bodyEl.readOnly = false;
      await applyTheme(info);
      refreshDate();
      wantHideAfterSave = false;
      if (!bodyEl.value.trim()) activeEntry = null;
      lastRequestedHeight = 0;
      void root.offsetWidth;
      updateWindowHeight();
      bodyEl.focus({ preventScroll: true });
      const end = bodyEl.value.length;
      bodyEl.setSelectionRange(end, end);
      setTimeout(() => {
        if (typeof bridge.notifyPainted === 'function') {
          bridge.notifyPainted();
        }
      }, 0);
    })();
  });

  bridge.onTriggerToggle(() => {
    void saveEntry({ hideOnSuccess: true });
  });

  bridge.onFlushBeforeQuit(async () => {
    bodyEl.readOnly = true;
    // A save already under way may hold less than is written here now, so go on until the slip is
    // empty. It stops if quitting is called off (the slip is editable again).
    let ok;
    do {
      ok = await saveEntry({ hideOnSuccess: false });
    } while (ok && bodyEl.readOnly && bodyEl.value.trim());
    if (!ok) bodyEl.readOnly = false;
    bridge.sendQuitFlushReady(ok && !bodyEl.value.trim());
  });

  // The save is still under way; what you add meanwhile is kept for the next one.
  bridge.onStayed?.(() => {
    bodyEl.readOnly = false;
    wantHideAfterSave = false;
  });

  bridge
    .getState()
    .then((info) => {
      applyTheme(info);
      refreshDate();
      updateWindowHeight();
    })
    .catch(() => {
      refreshDate();
    });
} else {
  refreshDate();
}
