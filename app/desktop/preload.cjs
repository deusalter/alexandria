'use strict';

if (typeof window !== 'undefined' && window !== window.top) {
  return;
}

const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

const MENU_ACTION_CHANNEL = 'desktop:menu-action';
const UPDATE_STATE_CHANNEL = 'desktop:update-state';
const MEMORY_ADDED_CHANNEL = 'desktop:memory-added';
const RIGHT_MENU_CHANNEL = 'desktop:right-menu';
const OWN_EDGE = process.platform === 'win32';
const ALLOWED_MENU_ACTIONS = new Set([
  'navigate',
  'go-back',
  'go-forward',
  'toggle-light',
  'open-goto',
  'open-note',
  'open-guide',
  'open-help',
  'open-settings',
  'new-manuscript',
  'focus-mode-changed',
  'fullscreen-changed',
  'import-status',
  'command',
]);

// Narrow, frozen API exposed to the page. Never exposes ipcRenderer, require, or Node APIs.
const desktopApi = Object.freeze({
  isDesktop: true,
  platform: process.platform,
  getState: () => ipcRenderer.invoke('desktop:get-state'),
  keepFace: (name, data) => ipcRenderer.invoke('desktop:keep-face', name, data),
  getFace: id => ipcRenderer.invoke('desktop:get-face', id),
  toggleFocusMode: () => ipcRenderer.invoke('desktop:toggle-focus-mode'),
  setFullScreen: (active) => ipcRenderer.invoke('desktop:set-fullscreen', Boolean(active)),
  openBookDialog: () => ipcRenderer.invoke('desktop:open-book-dialog'),
  chooseFolder: (from) => ipcRenderer.invoke('desktop:choose-folder', String(from || '')),
  switchArchive: () => ipcRenderer.invoke('desktop:open-archive-switcher'),
  revealExport: (url) => ipcRenderer.invoke('desktop:reveal-export', url),
  onExportFinished: (url, listener) => {
    const off = () => ipcRenderer.removeListener('desktop:export-finished', finished);
    function finished(_event, saved, name) {
      if (saved !== url) return;
      off();
      listener(name);
    }
    ipcRenderer.on('desktop:export-finished', finished);
    return off;
  },
  revealArchive: () => ipcRenderer.invoke('desktop:reveal-archive'),
  revealLogs: () => ipcRenderer.invoke('desktop:reveal-logs'),
  getQuickNoteShortcut: () => ipcRenderer.invoke('desktop:get-quick-note-shortcut'),
  setQuickNoteShortcut: (opts) => ipcRenderer.invoke('desktop:set-quick-note-shortcut', opts && typeof opts === 'object' ? { enabled: Boolean(opts.enabled), accelerator: typeof opts.accelerator === 'string' ? opts.accelerator : '' } : { enabled: false, accelerator: '' }),
  suspendQuickNoteShortcut: (suspend) => ipcRenderer.invoke('desktop:suspend-quick-note-shortcut', Boolean(suspend)),
  openQuickNote: () => ipcRenderer.invoke('desktop:open-quick-note'),
  onMemoryAdded: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event, payload) => {
      const id = payload && typeof payload.id === 'string' ? payload.id : '';
      try {
        listener(Object.freeze({ id }));
      } catch {
        // Isolate page listener errors.
      }
    };
    ipcRenderer.on(MEMORY_ADDED_CHANNEL, wrapped);
    return () => {
      ipcRenderer.removeListener(MEMORY_ADDED_CHANNEL, wrapped);
    };
  },
  // What stands under the right mouse button, for the page to draw. Until it says that it does, the system's own menu comes.
  onRightMenu: (listener) => {
    if (typeof listener !== 'function' || !OWN_EDGE) return;
    ipcRenderer.on(RIGHT_MENU_CHANNEL, (_event, { id, x, y, items }) => {
      const zoom = webFrame.getZoomFactor();
      listener({ x: x / zoom, y: y / zoom, items }, (way) => ipcRenderer.send('desktop:right-menu-chosen', { id, way: [...way].map(Number) }));
    });
    ipcRenderer.send('desktop:draws-right-menu');
  },
  // What the desktop asks, for the page to draw (desktop/ask.mjs). Until the page says that it does, the system's box comes.
  onQuestion: (listener) => {
    if (typeof listener !== 'function' || !OWN_EDGE) return;
    ipcRenderer.on('desktop:question', (_event, q) => listener(q, {
      shown: () => ipcRenderer.send('desktop:question-shown', q.id),
      answer: (response) => ipcRenderer.send('desktop:question-answered', q.id, Number(response)),
    }));
    ipcRenderer.send('desktop:draws-questions');
  },
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-updates'),
  downloadUpdate: () => ipcRenderer.invoke('desktop:download-update'),
  stopUpdate: () => ipcRenderer.invoke('desktop:stop-update'),
  openDownloadedUpdate: () => ipcRenderer.invoke('desktop:open-downloaded-update'),
  getUpdateState: () => ipcRenderer.invoke('desktop:get-update-state'),
  onUpdateState: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event, payload) => {
      if (!payload || typeof payload !== 'object') return;
      try {
        listener(Object.freeze({ ...payload }));
      } catch {
        // Isolate page listener errors.
      }
    };
    ipcRenderer.on(UPDATE_STATE_CHANNEL, wrapped);
    return () => {
      ipcRenderer.removeListener(UPDATE_STATE_CHANNEL, wrapped);
    };
  },
  onMenuAction: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event, payload) => {
      if (!payload || typeof payload.action !== 'string' || !ALLOWED_MENU_ACTIONS.has(payload.action)) {
        return;
      }
      try {
        listener(Object.freeze({ ...payload }));
      } catch {
        // Isolate page listener errors.
      }
    };
    ipcRenderer.on(MENU_ACTION_CHANNEL, wrapped);
    return () => {
      ipcRenderer.removeListener(MENU_ACTION_CHANNEL, wrapped);
    };
  },
});

contextBridge.exposeInMainWorld('alexandriaDesktop', desktopApi);

// ---------- 1. Crash recovery hydration (runs before page scripts) ----------
const hydratedChIds = new Set();
const UNSAVED = 'alexandria.unsaved'; // where the page keeps words that are not in the archive yet: '.<manuscript> <window>' and '-notes <window> <note>'
const keptUnsaved = new Set();

function hydrateRecoveredDrafts() {
  try {
    const drafts = ipcRenderer.sendSync('desktop:get-recovery-drafts-sync');
    if (!drafts || typeof drafts !== 'object') return;
    for (const [key, draft] of Object.entries(drafts)) {
      if (!draft || typeof draft.text !== 'string') continue;
      if (key.startsWith('unsaved:')) {
        const storageKey = UNSAVED + key.slice('unsaved:'.length);
        if (window.localStorage.getItem(storageKey) === null) window.localStorage.setItem(storageKey, draft.text);
        keptUnsaved.add(key);
      } else if (key.startsWith('studio:')) {
        const chId = key.slice('studio:'.length);
        if (!chId) continue;
        hydratedChIds.add(chId);
        const storageKey = 'alexandria.draft.' + chId;
        if (!window.sessionStorage.getItem(storageKey)) {
          window.sessionStorage.setItem(
            storageKey,
            JSON.stringify({
              title: typeof draft.title === 'string' ? draft.title : '',
              text: draft.text,
              savedAt: typeof draft.updatedAt === 'number' ? draft.updatedAt : Date.now(),
            })
          );
        }
      }
    }
  } catch {
    // Never block page boot on recovery hydration.
  }
}

hydrateRecoveredDrafts();

// ---------- 2. Dark title bar & theme tracking ----------
let lastThemeSignature = '';

/** On Windows the three buttons of the window stand in the page's bar (top-edge.mjs): how far they reach in, how high the line is that
    they stand on, and the ink of the words beside them. */
const BUTTONS = 138;
let dot = null;
function inkOf(el, strength) {
  dot ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  dot.clearRect(0, 0, 1, 1);
  dot.fillStyle = window.getComputedStyle(el).color;
  dot.fillRect(0, 0, 1, 1);
  dot.globalAlpha = 1 - strength; // so much of the ground over it
  dot.fillStyle = (window.getComputedStyle(document.documentElement).getPropertyValue('--ground') || '').trim() || '#888';
  dot.fillRect(0, 0, 1, 1);
  dot.globalAlpha = 1;
  return '#' + [...dot.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('');
}
function barState() {
  const head = document.getElementById('head'), tools = document.getElementById('tools'), body = document.body;
  if (!OWN_EDGE || !head || !tools || !body) return {};
  const zoom = webFrame.getZoomFactor(), whole = body.classList.contains('graph-wide');
  const quiet = body.classList.contains('quiet') || body.classList.contains('chrome-quiet');
  const root = document.documentElement, reach = (root.classList.contains('desktop-fullscreen') ? 0 : Math.ceil(BUTTONS / zoom)) + 'px';
  if (root.style.getPropertyValue('--desktop-right') !== reach) root.style.setProperty('--desktop-right', reach);
  if (root.getAttribute('data-nav') === 'left') {
    return { barInk: whole ? '' : inkOf(body, quiet ? 0.35 : 0.8), barHeight: Math.round(36 * zoom) };
  }
  const at = tools.getBoundingClientRect();
  return { barInk: whole ? '' : inkOf(head, quiet ? 0.35 : 0.8), barHeight: at.height ? Math.round((at.top + at.bottom) * zoom) - 1 : 0 };
}

function reportThemeState() {
  const root = document.documentElement;
  if (!root) return;
  const light = root.getAttribute('data-light') || 'day';
  const theme = root.getAttribute('data-theme') || 'mordant';
  const surface = root.getAttribute('data-surface') || '';
  let ground = '';
  let headBg = '';
  let headInk = '';
  try {
    const cs = window.getComputedStyle(root);
    ground = (cs.getPropertyValue('--ground') || '').trim();
    headBg = (cs.getPropertyValue('--head-bg') || '').trim();
    headInk = (cs.getPropertyValue('--head-ink') || '').trim();
    if (!ground && document.body) {
      ground = window.getComputedStyle(document.body).backgroundColor || '';
    }
  } catch {
    // Ignore before style resolution.
  }

  const bar = barState();
  const sig = `${light}|${theme}|${surface}|${ground}|${headBg}|${bar.barInk}|${bar.barHeight}`;
  if (sig === lastThemeSignature) return;
  lastThemeSignature = sig;
  ipcRenderer.send('desktop:theme-changed', {
    light,
    theme,
    surface,
    ground,
    headBg,
    headInk,
    ...bar,
  });
}

/** A theme's colours are there a moment after its name is. */
let reportSoon = 0;
function reportThemeStateAgain() {
  reportThemeState();
  clearTimeout(reportSoon);
  reportSoon = setTimeout(reportThemeState, 400);
}

// ---------- 3. Studio & editor crash-recovery draft sync (debounce + max-wait throttle) ----------
const DRAFT_DEBOUNCE_MS = 150;
const DRAFT_MAX_WAIT_MS = 1000;

let trackedEditorEl = null;
let trackedChId = null;
let baseline = null; // { chId, title, text }
let inFlightSnapshot = null; // { chId, title, text }
let lastMarkState = 'idle'; // 'idle' | 'saving' | 'saved' | 'error'
let hasDiskRecoveryDraft = false;
let markObserver = null;
let watchedMarkEl = null;
let debounceTimer = null;
let maxWaitTimer = null;

function activeStudioEditorInfo() {
  const editor = document.querySelector('textarea.live-editor[data-block], textarea.manuscript[data-block]');
  if (!editor) return null;
  const chId = editor.getAttribute('data-block');
  if (!chId) return null;
  const titleEl = document.querySelector('textarea.live-ch-title, input.live-ch-title');
  return {
    key: 'studio:' + chId,
    chId,
    title: titleEl ? String(titleEl.value || '') : '',
    text: String(editor.value || ''),
    route: window.location.hash || '',
    editor,
    titleEl,
  };
}

function clearDraftTimers() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (maxWaitTimer) {
    clearTimeout(maxWaitTimer);
    maxWaitTimer = null;
  }
}

function isEditorDirty(info) {
  if (!info) return false;
  if (document.querySelector('.live-recovery')) return true;
  if (!baseline || baseline.chId !== info.chId) return false;
  return info.text !== baseline.text || info.title !== baseline.title;
}

function syncTrackedEditor() {
  const info = activeStudioEditorInfo();
  if (!info) {
    trackedEditorEl = null;
    trackedChId = null;
    baseline = null;
    inFlightSnapshot = null;
    lastMarkState = 'idle';
    hasDiskRecoveryDraft = false;
    clearDraftTimers();
    if (markObserver) {
      markObserver.disconnect();
      markObserver = null;
      watchedMarkEl = null;
    }
    return null;
  }

  if (info.editor !== trackedEditorEl || info.chId !== trackedChId) {
    clearDraftTimers();
    trackedEditorEl = info.editor;
    trackedChId = info.chId;
    inFlightSnapshot = null;
    lastMarkState = 'idle';
    const existingDrafts = ipcRenderer.sendSync('desktop:has-recovery-draft-sync', info.key);
    hasDiskRecoveryDraft = Boolean(existingDrafts);
    // Only record baseline from initial DOM value if Studio is NOT showing a recovered draft.
    if (document.querySelector('.live-recovery') || hydratedChIds.has(info.chId)) {
      hydratedChIds.delete(info.chId);
      hasDiskRecoveryDraft = true;
      baseline = null;
    } else {
      baseline = { chId: info.chId, title: info.title, text: info.text };
    }
  }

  const mark = document.querySelector('.live-save-mark');
  if (mark && mark !== watchedMarkEl) {
    if (markObserver) markObserver.disconnect();
    watchedMarkEl = mark;
    lastMarkState = readMarkState(mark);
    markObserver = new MutationObserver(() => handleSaveMarkTransition(mark));
    markObserver.observe(mark, { attributes: true, attributeFilter: ['class'] });
  }

  return info;
}

function readMarkState(mark) {
  if (!mark) return 'idle';
  if (mark.classList.contains('is-saving')) return 'saving';
  if (mark.classList.contains('is-saved')) return 'saved';
  if (mark.classList.contains('is-error')) return 'error';
  return 'idle';
}

function flushDraftToMain(sync = false, force = false) {
  clearDraftTimers();
  const info = syncTrackedEditor();
  if (!info) return false;

  if (!force && !isEditorDirty(info)) {
    return false;
  }

  const payload = {
    key: info.key,
    title: info.title,
    text: info.text,
    baseTitle: baseline ? baseline.title : undefined,
    baseText: baseline ? baseline.text : undefined,
    route: info.route,
    capturedAt: Date.now(),
  };

  if (sync) {
    const ok = Boolean(ipcRenderer.sendSync('desktop:save-draft-sync', payload));
    if (ok) hasDiskRecoveryDraft = true;
    return ok;
  }
  ipcRenderer.send('desktop:save-draft', payload);
  hasDiskRecoveryDraft = true;
  return true;
}

function handleSaveMarkTransition(mark) {
  const nextState = readMarkState(mark);
  const prevState = lastMarkState;
  lastMarkState = nextState;

  const info = activeStudioEditorInfo();
  if (!info) return;

  if (nextState === 'saving') {
    inFlightSnapshot = { chId: info.chId, title: info.title, text: info.text };
    return;
  }

  if (nextState === 'saved' && prevState === 'saving') {
    if (inFlightSnapshot && inFlightSnapshot.chId === info.chId) {
      baseline = { ...inFlightSnapshot };
    } else {
      baseline = { chId: info.chId, title: info.title, text: info.text };
    }
    inFlightSnapshot = null;

    // Only clear recovery draft if the user did not type more while the save was in flight.
    if (!isEditorDirty(info)) {
      clearDraftTimers();
      hasDiskRecoveryDraft = false;
      ipcRenderer.send('desktop:clear-draft', { key: info.key });
    } else {
      // More text was typed while saving: persist the newer diff immediately.
      flushDraftToMain(false);
    }
    return;
  }

  if (nextState === 'error') {
    inFlightSnapshot = null;
    if (isEditorDirty(info)) {
      flushDraftToMain(false);
    }
  }
}

function scheduleDraftSync() {
  const info = syncTrackedEditor();
  if (!info) return;

  if (!isEditorDirty(info)) {
    clearDraftTimers();
    if (hasDiskRecoveryDraft) {
      // Keep the recovery file updated with the current text (so deleted characters do not come back)
      // without erasing earlier failed-save words that are not yet on disk.
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        flushDraftToMain(false, true);
      }, DRAFT_DEBOUNCE_MS);
    } else {
      ipcRenderer.send('desktop:clear-draft', { key: info.key });
    }
    return;
  }

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    flushDraftToMain(false);
  }, DRAFT_DEBOUNCE_MS);

  // Max-wait throttle: continuous typing without pauses still writes to disk every DRAFT_MAX_WAIT_MS.
  if (!maxWaitTimer) {
    maxWaitTimer = setTimeout(() => {
      maxWaitTimer = null;
      flushDraftToMain(false);
    }, DRAFT_MAX_WAIT_MS);
  }
}

const composerBaselines = new WeakMap();

const COMPOSER_SELECTOR =
  'textarea, form.live-mem-form input[type="text"], .summon.composer input[type="text"], .summon.composer textarea, input.ask-input';

function captureComposerBaselines(root = document) {
  const fields = root.querySelectorAll(COMPOSER_SELECTOR);
  for (const el of fields) {
    if (el.matches('textarea.live-editor, textarea.manuscript, textarea.live-ch-title')) continue;
    if (!composerBaselines.has(el)) {
      composerBaselines.set(el, String(el.value || ''));
    }
  }
}

function findOpenUnsavedComposers() {
  const fields = [];
  const candidates = document.querySelectorAll(COMPOSER_SELECTOR);
  for (const el of candidates) {
    if (el.matches('textarea.live-editor, textarea.manuscript, textarea.live-ch-title')) continue;
    if (el.dataset.kept) continue; // it saves itself: see keepPageWords
    if (el.disabled || el.hidden) continue;
    if (el.offsetParent === null) continue;
    const val = String(el.value || '');
    if (el.matches('input.ask-input, .summon.composer input[type="text"]')) {
      // Ignore an untouched Ask input that only holds the auto-filled "@agent " handle.
      const withoutHandle = val.replace(/^@\S+\s*/, '').trim();
      if (withoutHandle.length > 0) {
        fields.push(el);
      }
      continue;
    }
    // What stands in the line of an unkept question was never sent, also when it was there as the line opened again.
    const base = el.matches('.dl-line, .qk-line') ? '' : composerBaselines.has(el) ? composerBaselines.get(el) : String(el.defaultValue || '');
    // Ignore empty fields AND untouched pre-filled edit fields (e.g. opening an existing note without editing it).
    if (val.trim().length > 0 && val !== base) {
      fields.push(el);
    }
  }
  return fields;
}

// The page's unsaved words are copied here too: its own storage belongs to the port, which is another one each time.
// 'now': the copy is written before this returns. 'last': the window is closing; it resolves when the copy is as the page is.
async function copyUnsaved(how = 'soon') {
  clearTimeout(copying);
  copying = null;
  const now = new Set(), last = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const name = window.localStorage.key(i);
    if (!name || !name.startsWith(UNSAVED)) continue;
    const key = 'unsaved:' + name.slice(UNSAVED.length), text = window.localStorage.getItem(name);
    let it = null;
    try { it = JSON.parse(text); } catch { /* not ours */ }
    if (!it || !(name.startsWith(UNSAVED + '-notes') ? Object.keys(it).length : it.order && !it.clean)) continue; // words, names or their order
    now.add(key);
    const payload = { key, title: '', text, route: window.location.hash || '', capturedAt: Date.now() };
    if (how === 'now') ipcRenderer.sendSync('desktop:save-draft-sync', payload);
    else if (how === 'last') last.push(ipcRenderer.invoke('desktop:keep-draft', payload));
    else ipcRenderer.send('desktop:save-draft', payload);
  }
  for (const key of keptUnsaved) if (!now.has(key)) {
    if (how === 'last') last.push(ipcRenderer.invoke('desktop:keep-draft', { key }));
    else ipcRenderer.send('desktop:clear-draft', { key });
  }
  keptUnsaved.clear();
  now.forEach((key) => keptUnsaved.add(key));
  await Promise.all(last).catch(() => {});
}
let copying = null;
window.addEventListener('ax:unsaved', () => {
  if (!copying) copying = setTimeout(copyUnsaved, DRAFT_DEBOUNCE_MS, 'soon');
});

/** Asks the Studio to save its last words, and tells whether the archive has them. Null if it has none. */
function studioSaved() {
  const root = document.documentElement, until = Date.now() + 2000;
  root.removeAttribute('data-saved');
  window.dispatchEvent(new Event('ax:save'));
  if (root.dataset.saved !== 'no') return null;
  return new Promise((resolve) => {
    const look = () => {
      if (root.dataset.saved === 'no' && Date.now() < until) setTimeout(look, 25);
      else resolve(root.dataset.saved === 'yes');
    };
    look();
  });
}

// A note is out of the page's storage as soon as the archive has it. One the archive refuses stays there, and in the copy.
function notesSettled() {
  const until = Date.now() + 1000;
  return new Promise((resolve) => {
    const look = () => {
      if (!Object.keys(window.localStorage).some((name) => name.startsWith(UNSAVED + '-notes')) || document.querySelector('.nt[data-unsaved]') || Date.now() > until) resolve();
      else setTimeout(look, 20);
    };
    look();
  });
}

// Notes and days save themselves. Asks the page for the last of them, and says whether they are in their files.
async function keepPageWords(freeze) {
  if (freeze) for (const field of document.querySelectorAll('[data-kept]')) field.readOnly = true;
  window.dispatchEvent(new CustomEvent('alexandria:keep'));
  const page = document.documentElement.dataset;
  const deadline = Date.now() + 2000;
  while (page.keeping === 'yes' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  return !page.keeping;
}

// Flush pending saves cleanly before window closes or switches archive.
ipcRenderer.on('desktop:prepare-close', async (_event, opts) => {
  const freeze = Boolean(opts && opts.freeze);
  const pageWords = keepPageWords(freeze);
  const ready = async (result) => {
    const kept = await pageWords;
    ipcRenderer.send(
      'desktop:close-ready',
      kept
        ? result
        : { ...result, saved: false, dirty: true, reason: 'open-composer', unsaved: Boolean(result.unsaved || (result.dirty && result.reason !== 'open-composer')) }
    );
  };
  // A note in a margin is saved when it is left. One that was refused before is tried once more.
  document.querySelectorAll('.nt[data-unsaved]').forEach((el) => el.removeAttribute('data-unsaved'));
  if (document.activeElement && document.activeElement.matches('.nt')) document.activeElement.blur();
  copyUnsaved('now');
  const studio = studioSaved(), notes = [...keptUnsaved].some((key) => key.startsWith('unsaved:-notes')) && notesSettled(), saved = await studio;
  await notes;
  await copyUnsaved('last');
  if (studio) {
    // The manuscript is kept, here if not in the archive. Only an unkept composer beside it would be lost on close.
    const asking = findOpenUnsavedComposers().filter((el) => saved || el.matches('.dl-line, .qk-line'));
    if (freeze) for (const field of asking) field.readOnly = true;
    ready(asking.length ? { saved: false, dirty: true, reason: 'open-composer', unsaved: !saved } : { saved, dirty: !saved });
    return;
  }
  const info = syncTrackedEditor();
  if (freeze && info) {
    info.editor.readOnly = true;
    if (info.titleEl) info.titleEl.readOnly = true;
  }
  const openComposers = findOpenUnsavedComposers();
  if (freeze && openComposers.length) {
    for (const field of openComposers) field.readOnly = true;
  }

  const mark = document.querySelector('.live-save-mark');
  const markState = readMarkState(mark);
  const studioDirty = Boolean(info && (isEditorDirty(info) || markState === 'saving' || markState === 'error'));

  if (!studioDirty) {
    if (openComposers.length > 0) {
      ready({ saved: false, dirty: true, reason: 'open-composer' });
      return;
    }
    ready({ saved: true, dirty: false });
    return;
  }

  // Persist the latest dirty text to the atomic recovery store first.
  flushDraftToMain(true);

  try {
    const retryBtn = document.querySelector('.live-retry-btn');
    if (retryBtn) {
      retryBtn.click();
    } else {
      info.editor.dispatchEvent(new Event('blur'));
    }

    const deadline = Date.now() + 2000;
    const waitFinish = () => {
      const currentMark = document.querySelector('.live-save-mark');
      const st = readMarkState(currentMark);
      const currentInfo = activeStudioEditorInfo();
      if (st === 'saved' && (!currentInfo || !isEditorDirty(currentInfo))) {
        ipcRenderer.send('desktop:clear-draft', { key: info.key });
        if (openComposers.length > 0) {
          ready({ saved: false, dirty: true, reason: 'open-composer' });
        } else {
          ready({ saved: true, dirty: false });
        }
        return;
      }
      if (st === 'error' || Date.now() >= deadline) {
        // Keep recovery draft safely on disk; let main/will-prevent-unload notify the user.
        ready({ saved: false, dirty: true, reason: 'save-failed' });
        return;
      }
      if (st !== 'saving' && !document.querySelector('.live-recovery')) {
        const stillDirty = isEditorDirty(currentInfo);
        ready({
          saved: !stillDirty && openComposers.length === 0,
          dirty: stillDirty || openComposers.length > 0,
          reason: stillDirty ? 'save-failed' : (openComposers.length > 0 ? 'open-composer' : undefined),
        });
        return;
      }
      setTimeout(waitFinish, 50);
    };
    setTimeout(waitFinish, 80);
  } catch {
    ready({ saved: false, dirty: true, reason: 'save-failed' });
  }
});

ipcRenderer.on('desktop:unfreeze-editor', () => {
  const info = activeStudioEditorInfo();
  if (info) {
    info.editor.readOnly = false;
    if (info.titleEl) info.titleEl.readOnly = false;
  }
  for (const field of document.querySelectorAll('textarea, form.live-mem-form input[type="text"], .summon.composer input[type="text"], input.ask-input, [data-kept]')) {
    field.readOnly = false;
  }
});

ipcRenderer.on('desktop:power-state', (_event, state) => {
  if (state === 'sleep' || state === 'wake') {
    window.dispatchEvent(new Event(state === 'sleep' ? 'alexandria:sleep' : 'alexandria:wake'));
  }
});

// ---------- 4. Global drag-and-drop for EPUB and PDF ----------
function extractDroppedPaths(dataTransfer) {
  if (!dataTransfer || !dataTransfer.files || !dataTransfer.files.length) return [];
  const paths = [];
  for (const file of Array.from(dataTransfer.files)) {
    const name = String(file.name || '').toLowerCase();
    if (!name.endsWith('.epub') && !name.endsWith('.pdf')) continue;
    try {
      const p = webUtils && typeof webUtils.getPathForFile === 'function' ? webUtils.getPathForFile(file) : '';
      if (p) paths.push(p);
    } catch {
      // Ignore files without a native path.
    }
  }
  return paths;
}

function hasFileTransfer(e) {
  const dt = e && e.dataTransfer;
  return Boolean(dt && dt.types && Array.from(dt.types).includes('Files'));
}

window.addEventListener('dragover', (e) => {
  if (!hasFileTransfer(e)) return;
  if (!e.defaultPrevented) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }
});

// Capture phase: handle multi-file drops and any PDF drops uniformly so no file is silently dropped.
window.addEventListener(
  'drop',
  (e) => {
    if (!hasFileTransfer(e)) return;
    const paths = extractDroppedPaths(e.dataTransfer);
    if (!paths.length) return;
    const hasPdf = paths.some((p) => p.toLowerCase().endsWith('.pdf'));
    if (paths.length > 1 || hasPdf) {
      e.preventDefault();
      e.stopImmediatePropagation();
      document.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
      ipcRenderer.send('desktop:open-dropped-files', paths);
    }
  },
  true
);

// Bubble phase: handle single EPUB drops outside Library, or record recent file when Library handled it.
window.addEventListener('drop', (e) => {
  if (!hasFileTransfer(e)) return;
  const paths = extractDroppedPaths(e.dataTransfer);
  if (!paths.length) {
    if (!e.defaultPrevented) e.preventDefault();
    return;
  }

  if (e.defaultPrevented) {
    ipcRenderer.send('desktop:record-recent-files', paths);
    return;
  }

  e.preventDefault();
  ipcRenderer.send('desktop:open-dropped-files', paths);
});

// ---------- 5. Focus Full Screen & Menu actions ----------
function markPlatform() {
  const name = { darwin: 'desktop-mac', win32: 'desktop-win' }[process.platform];
  if (name && document.documentElement) document.documentElement.classList.add(name);
}
markPlatform();
window.addEventListener('DOMContentLoaded', markPlatform);

function applyFocusModeClass(active) {
  const root = document.documentElement;
  if (!root) return;
  root.classList.toggle('desktop-focus-mode', Boolean(active));
  window.dispatchEvent(new Event('resize'));
}

function applyFullscreenClass(active) {
  const root = document.documentElement;
  if (!root) return;
  const on = Boolean(active);
  root.classList.toggle('desktop-fullscreen', on);
  window.dispatchEvent(new CustomEvent('alexandria:fullscreen-settled', { detail: { active: on } }));
  window.dispatchEvent(new Event('resize'));
}

function showInlineToast(message) {
  const toast = document.getElementById('toast');
  if (!toast || !message) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showInlineToast._t);
  showInlineToast._t = setTimeout(() => {
    toast.hidden = true;
  }, 3400);
}

ipcRenderer.on(MENU_ACTION_CHANNEL, (_event, payload) => {
  if (!payload || typeof payload.action !== 'string') return;
  switch (payload.action) {
    case 'navigate': {
      if (typeof payload.hash === 'string' && payload.hash.startsWith('#')) {
        window.location.hash = payload.hash;
      }
      break;
    }
    case 'go-back': {
      if (payload.via) {
        window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'back', via: String(payload.via) } }));
      } else {
        const backBtn = document.getElementById('back');
        if (backBtn && !backBtn.disabled) backBtn.click();
        else window.history.back();
      }
      break;
    }
    case 'go-forward': {
      if (payload.via) {
        window.dispatchEvent(new CustomEvent('alexandria:nav', { detail: { dir: 'forward', via: String(payload.via) } }));
      } else {
        const fwdBtn = document.getElementById('forward');
        if (fwdBtn && !fwdBtn.disabled) fwdBtn.click();
        else window.history.forward();
      }
      break;
    }
    case 'open-goto': {
      const btn = document.getElementById('to-search') || document.getElementById('goto-btn');
      if (btn && !btn.closest('[inert]')) btn.click();
      else window.dispatchEvent(new CustomEvent('alexandria:command', { detail: { id: 'search' } }));
      break;
    }
    case 'open-note': {
      window.dispatchEvent(new CustomEvent('alexandria:command', { detail: { id: 'open-note' } }));
      break;
    }
    case 'open-guide': {
      window.dispatchEvent(new CustomEvent('alexandria:command', { detail: { id: 'guide' } }));
      break;
    }
    case 'open-settings': {
      const btn = document.getElementById('to-settings');
      if (btn && !btn.closest('[inert]')) btn.click();
      else window.location.hash = '#settings';
      break;
    }
    case 'open-help': {
      window.location.hash = '#settings/keys';
      break;
    }
    case 'command': {
      if (typeof payload.id === 'string' && payload.id) {
        window.dispatchEvent(new CustomEvent('alexandria:command', { detail: { id: payload.id } }));
      }
      break;
    }
    case 'new-manuscript': {
      window.location.hash = '#studio/new';
      break;
    }
    case 'focus-mode-changed': {
      applyFocusModeClass(Boolean(payload.active));
      break;
    }
    case 'fullscreen-changed': {
      applyFullscreenClass(Boolean(payload.active));
      break;
    }
    case 'import-status': {
      if (typeof payload.message === 'string') {
        showInlineToast(payload.message);
      }
      break;
    }
    default:
      break;
  }
});

// ---------- 6. DOM observers ----------
function hasOpenOverlay() {
  return Boolean(
    document.querySelector(
      '.page.settings, #finder:not([hidden]), #graph-menu:not([hidden]), #commission-menu:not([hidden]), #hand:not([hidden]), .summon.composer'
    )
  );
}

window.addEventListener('DOMContentLoaded', () => {
  reportThemeState();
  syncTrackedEditor();

  const attrObserver = new MutationObserver(reportThemeStateAgain);
  attrObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-light', 'data-theme', 'data-surface', 'data-nav', 'style', ...(OWN_EDGE ? ['class', 'data-bar', 'data-lines'] : [])],
  });
  if (OWN_EDGE && document.body) {
    new MutationObserver(reportThemeStateAgain).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', reportThemeStateAgain);
  }

  const rootEl = document.body || document.getElementById('main');
  if (rootEl) {
    const mountObserver = new MutationObserver(() => {
      syncTrackedEditor();
      captureComposerBaselines(document);
    });
    mountObserver.observe(rootEl, {
      subtree: true,
      childList: true,
    });
  }
  captureComposerBaselines(document);

  document.addEventListener(
    'input',
    (e) => {
      const target = e.target;
      if (!target || typeof target.matches !== 'function') return;
      if (target.matches('textarea.live-editor, textarea.manuscript, textarea.live-ch-title, input.live-ch-title')) {
        scheduleDraftSync();
      }
    },
    true
  );

  // Capture phase records whether an overlay was open BEFORE the page's Escape handler closes it,
  // so one Escape never closes both an overlay AND focus full screen.
  let escapeHadOverlay = false;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      escapeHadOverlay = hasOpenOverlay();
    },
    true
  );

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const hadOverlay = escapeHadOverlay;
    escapeHadOverlay = false;
    if (hadOverlay || e.defaultPrevented) return;
    if (!document.documentElement.classList.contains('desktop-focus-mode')) return;
    if (hasOpenOverlay()) return;
    e.preventDefault();
    void ipcRenderer.invoke('desktop:toggle-focus-mode');
  });
});

window.addEventListener('load', () => {
  reportThemeState();
  syncTrackedEditor();
});
