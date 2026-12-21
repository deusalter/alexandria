'use strict';

if (typeof window !== 'undefined' && window !== window.top) {
  return;
}

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const MENU_ACTION_CHANNEL = 'desktop:menu-action';
const ALLOWED_MENU_ACTIONS = new Set([
  'navigate',
  'go-back',
  'go-forward',
  'toggle-light',
  'open-goto',
  'open-help',
  'new-manuscript',
  'focus-mode-changed',
  'import-status',
]);

// Narrow, frozen API exposed to the page. Never exposes ipcRenderer, require, or Node APIs.
const desktopApi = Object.freeze({
  isDesktop: true,
  platform: process.platform,
  getState: () => ipcRenderer.invoke('desktop:get-state'),
  toggleFocusMode: () => ipcRenderer.invoke('desktop:toggle-focus-mode'),
  openBookDialog: () => ipcRenderer.invoke('desktop:open-book-dialog'),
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
function hydrateRecoveredDrafts() {
  try {
    const drafts = ipcRenderer.sendSync('desktop:get-recovery-drafts-sync');
    if (!drafts || typeof drafts !== 'object') return;
    for (const [key, draft] of Object.entries(drafts)) {
      if (!draft || typeof draft.text !== 'string') continue;
      if (key.startsWith('studio:')) {
        const chId = key.slice('studio:'.length);
        if (!chId) continue;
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

  const sig = `${light}|${theme}|${surface}|${ground}|${headBg}`;
  if (sig === lastThemeSignature) return;
  lastThemeSignature = sig;
  ipcRenderer.send('desktop:theme-changed', {
    light,
    theme,
    surface,
    ground,
    headBg,
    headInk,
  });
}

// ---------- 3. Studio & editor crash-recovery draft sync ----------
let draftTimers = Object.create(null);
let lastSavedChId = null;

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
  };
}

function scheduleDraftSync() {
  const info = activeStudioEditorInfo();
  if (!info) return;
  lastSavedChId = info.chId;
  clearTimeout(draftTimers[info.key]);
  draftTimers[info.key] = setTimeout(() => {
    delete draftTimers[info.key];
    const current = activeStudioEditorInfo();
    if (!current || current.key !== info.key) return;
    ipcRenderer.send('desktop:save-draft', {
      key: current.key,
      title: current.title,
      text: current.text,
      route: current.route,
    });
  }, 150);
}

function observeStudioSaveMark() {
  const mark = document.querySelector('.live-save-mark');
  if (!mark) return;
  if (mark.classList.contains('is-saved')) {
    const info = activeStudioEditorInfo();
    const chId = (info && info.chId) || lastSavedChId;
    if (chId) {
      const key = 'studio:' + chId;
      clearTimeout(draftTimers[key]);
      delete draftTimers[key];
      ipcRenderer.send('desktop:clear-draft', { key });
    }
  }
}

// Flush pending saves cleanly before window closes or switches archive.
ipcRenderer.on('desktop:prepare-close', () => {
  const info = activeStudioEditorInfo();
  if (info) {
    clearTimeout(draftTimers[info.key]);
    delete draftTimers[info.key];
    // Persist the latest text to the atomic recovery store first.
    ipcRenderer.sendSync('desktop:save-draft-sync', {
      key: info.key,
      title: info.title,
      text: info.text,
      route: info.route,
    });

    // Trigger Studio's own save-on-blur handler if focused or dirty.
    try {
      const retryBtn = document.querySelector('.live-retry-btn');
      const titleEl = document.querySelector('textarea.live-ch-title, input.live-ch-title');
      if (retryBtn) {
        retryBtn.click();
      } else {
        if (titleEl) titleEl.dispatchEvent(new Event('blur'));
        info.editor.dispatchEvent(new Event('blur'));
      }

      const deadline = Date.now() + 1800;
      const waitFinish = () => {
        const currentMark = document.querySelector('.live-save-mark');
        const isSaving = Boolean(currentMark && currentMark.classList.contains('is-saving'));
        const isSaved = Boolean(currentMark && currentMark.classList.contains('is-saved'));
        if (isSaved) {
          ipcRenderer.send('desktop:clear-draft', { key: info.key });
          ipcRenderer.send('desktop:close-ready', { saved: true });
          return;
        }
        if (!isSaving || Date.now() >= deadline) {
          ipcRenderer.send('desktop:close-ready', { saved: false });
          return;
        }
        setTimeout(waitFinish, 60);
      };
      setTimeout(waitFinish, 80);
      return;
    } catch {
      // Fall through to close-ready with recovery draft safely on disk.
    }
  }
  ipcRenderer.send('desktop:close-ready', { saved: true });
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

window.addEventListener('drop', (e) => {
  if (!hasFileTransfer(e)) return;
  const paths = extractDroppedPaths(e.dataTransfer);
  if (!paths.length) {
    if (!e.defaultPrevented) e.preventDefault();
    return;
  }

  // If Library already handled an EPUB drop natively, only record recent files and import any PDFs.
  if (e.defaultPrevented) {
    const epubs = paths.filter((p) => p.toLowerCase().endsWith('.epub'));
    const pdfs = paths.filter((p) => p.toLowerCase().endsWith('.pdf'));
    if (epubs.length) {
      ipcRenderer.send('desktop:record-recent-files', epubs);
    }
    if (pdfs.length) {
      ipcRenderer.send('desktop:open-dropped-files', pdfs);
    }
    return;
  }

  e.preventDefault();
  ipcRenderer.send('desktop:open-dropped-files', paths);
});

// ---------- 5. Focus Full Screen & Menu actions ----------
function applyFocusModeClass(active) {
  const root = document.documentElement;
  if (!root) return;
  root.classList.toggle('desktop-focus-mode', Boolean(active));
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
      const backBtn = document.getElementById('back');
      if (backBtn && !backBtn.disabled) backBtn.click();
      else window.history.back();
      break;
    }
    case 'go-forward': {
      window.history.forward();
      break;
    }
    case 'open-goto': {
      const btn = document.getElementById('goto-btn');
      if (btn) btn.click();
      break;
    }
    case 'open-help': {
      const btn = document.getElementById('keys-btn');
      if (btn) btn.click();
      break;
    }
    case 'new-manuscript': {
      window.location.hash = '#studio';
      setTimeout(() => {
        const btn = document.querySelector('.live-desk-new, .live-studio-empty .live-action');
        if (btn) btn.click();
      }, 120);
      break;
    }
    case 'focus-mode-changed': {
      applyFocusModeClass(Boolean(payload.active));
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
window.addEventListener('DOMContentLoaded', () => {
  reportThemeState();

  const attrObserver = new MutationObserver(() => {
    reportThemeState();
  });
  attrObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-light', 'data-theme', 'data-surface', 'style'],
  });

  const mainEl = document.getElementById('main') || document.body;
  if (mainEl) {
    const saveObserver = new MutationObserver(() => {
      observeStudioSaveMark();
    });
    saveObserver.observe(mainEl, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  }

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

  // Escape exits focus fullscreen when no dialog/menu is open.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.documentElement.classList.contains('desktop-focus-mode')) return;
    const openDialog = document.querySelector('#goto:not([hidden]), #keys:not([hidden]), #theme-menu:not([hidden])');
    if (openDialog) return;
    e.preventDefault();
    void ipcRenderer.invoke('desktop:toggle-focus-mode');
  });
});

window.addEventListener('load', () => {
  reportThemeState();
});
