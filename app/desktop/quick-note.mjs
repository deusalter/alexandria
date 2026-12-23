export const DEFAULT_QUICK_NOTE_ACCELERATOR = 'CommandOrControl+Alt+N';
export const QUICK_NOTE_WIDTH = 560;
export const QUICK_NOTE_MIN_HEIGHT = 200;
export const QUICK_NOTE_MAX_HEIGHT = 480;

const MODIFIER_ORDER = ['CommandOrControl', 'Control', 'Command', 'Alt', 'Shift', 'Super'];
const MODIFIER_ALIASES = new Map([
  ['cmdorctrl', 'CommandOrControl'],
  ['commandorcontrol', 'CommandOrControl'],
  ['ctrl', 'Control'],
  ['control', 'Control'],
  ['cmd', 'Command'],
  ['command', 'Command'],
  ['meta', 'Command'],
  ['alt', 'Alt'],
  ['option', 'Alt'],
  ['opt', 'Alt'],
  ['shift', 'Shift'],
  ['super', 'Super'],
]);

const ALLOWED_SPECIAL_KEYS = new Set([
  'Space',
  'Tab',
  'Enter',
  'Return',
  'Plus',
  'Minus',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Insert',
  'Delete',
  'Backspace',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
]);

const MODIFIER_ONLY_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'Command', 'Super', 'CommandOrControl']);
const RESERVED_SINGLE_MOD_KEYS = new Set(['A', 'C', 'F', 'P', 'Q', 'S', 'T', 'V', 'W', 'X', 'Y', 'Z']);

export function normalizeAccelerator(raw) {
  if (typeof raw !== 'string') return '';
  const parts = raw
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return '';

  const mods = new Set();
  let key = null;
  for (const part of parts) {
    const alias = MODIFIER_ALIASES.get(part.toLowerCase());
    if (alias) {
      mods.add(alias);
    } else {
      if (key !== null) return '';
      if (/^[a-zA-Z0-9]$/.test(part)) {
        key = part.toUpperCase();
      } else if (/^[,.;/'[\]\\`=-]$/.test(part)) {
        key = part;
      } else {
        const matched = [...ALLOWED_SPECIAL_KEYS].find((k) => k.toLowerCase() === part.toLowerCase());
        if (!matched) return '';
        key = matched;
      }
    }
  }

  if (!key || MODIFIER_ONLY_KEYS.has(key)) return '';
  // Require at least one primary modifier (not Shift alone) so typing in other programs is never hijacked.
  const hasPrimaryMod = mods.has('CommandOrControl') || mods.has('Control') || mods.has('Command') || mods.has('Alt') || mods.has('Super');
  if (!hasPrimaryMod) return '';

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m));
  // Never allow binding bare Ctrl/Cmd + common editing keys (Copy, Paste, Undo, etc.) globally.
  if (
    orderedMods.length === 1 &&
    (orderedMods[0] === 'CommandOrControl' || orderedMods[0] === 'Control' || orderedMods[0] === 'Command') &&
    RESERVED_SINGLE_MOD_KEYS.has(key)
  ) {
    return '';
  }
  return [...orderedMods, key].join('+');
}

export function isValidQuickNoteAccelerator(raw) {
  return Boolean(normalizeAccelerator(raw));
}

export function normalizeQuickNoteConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      enabled: true,
      accelerator: DEFAULT_QUICK_NOTE_ACCELERATOR,
    };
  }
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  if (!enabled) {
    const kept = normalizeAccelerator(raw.accelerator);
    return {
      enabled: false,
      accelerator: kept || '',
    };
  }
  const normalized = normalizeAccelerator(raw.accelerator);
  return {
    enabled: true,
    accelerator: normalized || DEFAULT_QUICK_NOTE_ACCELERATOR,
  };
}

export function formatAcceleratorForDisplay(accelerator, platform = process.platform) {
  const norm = normalizeAccelerator(accelerator);
  if (!norm) return 'Off';
  const isMac = platform === 'darwin';
  const parts = norm.split('+').map((part) => {
    if (part === 'CommandOrControl') return isMac ? '⌘' : 'Ctrl';
    if (part === 'Command') return isMac ? '⌘' : 'Super';
    if (part === 'Control') return isMac ? '⌃' : 'Ctrl';
    if (part === 'Alt') return isMac ? '⌥' : 'Alt';
    if (part === 'Shift') return isMac ? '⇧' : 'Shift';
    if (part === 'Super') return isMac ? '⌘' : 'Win';
    if (part === 'Up') return '↑';
    if (part === 'Down') return '↓';
    if (part === 'Left') return '←';
    if (part === 'Right') return '→';
    return part;
  });
  return parts.join(' ');
}

export function computeQuickNoteBounds(
  cursorPoint,
  displays = [],
  primaryDisplay = null,
  { width = QUICK_NOTE_WIDTH, height = QUICK_NOTE_MIN_HEIGHT } = {}
) {
  const clampedW = Math.max(360, Math.round(Number(width) || QUICK_NOTE_WIDTH));
  const clampedH = Math.max(QUICK_NOTE_MIN_HEIGHT, Math.min(QUICK_NOTE_MAX_HEIGHT, Math.round(Number(height) || QUICK_NOTE_MIN_HEIGHT)));

  let target = null;
  if (cursorPoint && typeof cursorPoint.x === 'number' && typeof cursorPoint.y === 'number' && Array.isArray(displays)) {
    target =
      displays.find((d) => {
        const b = d && (d.bounds || d.workArea);
        return b && cursorPoint.x >= b.x && cursorPoint.x < b.x + b.width && cursorPoint.y >= b.y && cursorPoint.y < b.y + b.height;
      }) || null;
  }
  if (!target) {
    target = primaryDisplay || (Array.isArray(displays) && displays[0]) || { workArea: { x: 0, y: 0, width: 1280, height: 800 } };
  }

  const wa = target.workArea || target.bounds || { x: 0, y: 0, width: 1280, height: 800 };
  const finalW = Math.min(clampedW, Math.max(320, wa.width - 32));
  const finalH = Math.min(clampedH, Math.max(QUICK_NOTE_MIN_HEIGHT, wa.height - 40));

  const x = Math.round(wa.x + (wa.width - finalW) / 2);
  const desiredY = Math.round(wa.y + wa.height * 0.22);
  const maxY = wa.y + wa.height - finalH - 16;
  const y = Math.max(wa.y + 16, Math.min(desiredY, maxY));

  return { x, y, width: finalW, height: finalH };
}

/**
 * Manages our single global shortcut without ever stealing one held by another program
 * and without calling unregisterAll().
 */
export class QuickNoteShortcutManager {
  constructor(globalShortcutApi) {
    this.api = globalShortcutApi;
    this.currentAccelerator = null;
    this.currentHandler = null;
    this.suspended = false;
    this.suspendedAccelerator = null;
    this.suspendedHandler = null;
  }

  unregisterOwn() {
    if (!this.currentAccelerator || !this.api) return;
    try {
      this.api.unregister(this.currentAccelerator);
    } catch {
      // Ignore during shutdown.
    }
    this.currentAccelerator = null;
    this.currentHandler = null;
  }

  suspend() {
    if (this.suspended) return true;
    this.suspended = true;
    if (this.currentAccelerator) {
      this.suspendedAccelerator = this.currentAccelerator;
      this.suspendedHandler = this.currentHandler;
      this.unregisterOwn();
    }
    return true;
  }

  resume() {
    if (!this.suspended) return null;
    this.suspended = false;
    const acc = this.suspendedAccelerator;
    const fn = this.suspendedHandler;
    this.suspendedAccelerator = null;
    this.suspendedHandler = null;
    if (acc && fn) {
      return this.apply({ enabled: true, accelerator: acc }, fn);
    }
    return null;
  }

  apply(config, onTrigger) {
    const normalized = normalizeQuickNoteConfig(config);
    const wasSuspended = this.suspended;
    const previous = this.currentAccelerator || this.suspendedAccelerator;
    const prevHandler = this.currentHandler || this.suspendedHandler || onTrigger;
    this.suspended = false;
    this.suspendedAccelerator = null;
    this.suspendedHandler = null;

    if (!normalized.enabled || !normalized.accelerator) {
      this.unregisterOwn();
      return {
        enabled: false,
        accelerator: '',
        registered: false,
        taken: false,
        error: null,
      };
    }

    if (!this.api) {
      return {
        enabled: true,
        accelerator: normalized.accelerator,
        registered: false,
        taken: false,
        error: 'Global shortcuts are unavailable.',
      };
    }

    const restorePrevious = () => {
      if (!previous || this.currentAccelerator === previous) return;
      try {
        if (this.api.register(previous, prevHandler)) {
          this.currentAccelerator = previous;
          this.currentHandler = prevHandler;
        }
      } catch {
        // Ignore if previous cannot be re-acquired.
      }
    };

    // Never steal or overwrite a shortcut already registered by another program.
    try {
      if (
        !wasSuspended &&
        normalized.accelerator === previous &&
        typeof this.api.isRegistered === 'function' &&
        this.api.isRegistered(previous)
      ) {
        return {
          enabled: true,
          accelerator: previous,
          registered: true,
          taken: false,
          error: null,
        };
      }
      if (
        (wasSuspended || normalized.accelerator !== previous) &&
        typeof this.api.isRegistered === 'function' &&
        this.api.isRegistered(normalized.accelerator)
      ) {
        restorePrevious();
        return {
          enabled: true,
          accelerator: normalized.accelerator,
          registered: false,
          taken: true,
          error: 'Taken by another program.',
        };
      }
      this.unregisterOwn();
      const ok = Boolean(this.api.register(normalized.accelerator, onTrigger));
      if (!ok) {
        restorePrevious();
        return {
          enabled: true,
          accelerator: normalized.accelerator,
          registered: false,
          taken: true,
          error: 'Taken by another program.',
        };
      }
      this.currentAccelerator = normalized.accelerator;
      this.currentHandler = onTrigger;
      return {
        enabled: true,
        accelerator: normalized.accelerator,
        registered: true,
        taken: false,
        error: null,
      };
    } catch {
      restorePrevious();
      return {
        enabled: true,
        accelerator: normalized.accelerator,
        registered: false,
        taken: true,
        error: 'Taken by another program.',
      };
    }
  }
}

export function applyQuickNoteShortcutChange({
  prevCfg,
  prevStatus,
  nextOpts,
  manager,
  onTrigger,
  smokeTest = false,
  platform = process.platform,
}) {
  const baseCfg = normalizeQuickNoteConfig(prevCfg);
  const baseStatus = { ...prevStatus };
  const formatPayload = (cfg, st) => {
    const norm = normalizeQuickNoteConfig(cfg);
    return {
      enabled: norm.enabled,
      accelerator: norm.accelerator,
      label: norm.enabled ? formatAcceleratorForDisplay(norm.accelerator, platform) : 'Off',
      registered: Boolean(st.registered),
      taken: Boolean(st.taken),
      error: st.error || null,
    };
  };

  const wantEnabled = Boolean(nextOpts && nextOpts.enabled);
  if (wantEnabled && !normalizeAccelerator(nextOpts && nextOpts.accelerator)) {
    let storedStatus = baseStatus;
    if (manager && !smokeTest) {
      const resumed = manager.resume();
      if (resumed) storedStatus = resumed;
    }
    return {
      nextCfgToSave: null,
      storedStatus,
      response: {
        ...formatPayload(baseCfg, storedStatus),
        taken: true,
        error: 'Choose another key combination.',
      },
    };
  }

  const nextCfg = normalizeQuickNoteConfig(nextOpts);
  const status = smokeTest || !manager
    ? {
        enabled: nextCfg.enabled,
        accelerator: nextCfg.accelerator,
        registered: false,
        taken: false,
        error: null,
      }
    : manager.apply(nextCfg, onTrigger);

  if (nextCfg.enabled && status.taken) {
    // Preserve prior status verbatim: a working shortcut stays clean, and a startup taken default keeps its notice.
    const storedStatus =
      baseStatus.registered && manager && !smokeTest && !manager.currentAccelerator
        ? { ...baseStatus, registered: false, taken: true, error: 'Taken by another program.' }
        : baseStatus;
    return {
      nextCfgToSave: null,
      storedStatus,
      response: {
        ...formatPayload(baseCfg, storedStatus),
        taken: true,
        error: status.error || 'Taken by another program.',
      },
    };
  }

  return {
    nextCfgToSave: nextCfg,
    storedStatus: status,
    response: formatPayload(nextCfg, status),
  };
}
