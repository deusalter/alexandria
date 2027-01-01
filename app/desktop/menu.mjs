import path from 'node:path';

const COMMON_SPELLING_LANGUAGES = [
  'en-US', 'en-GB', 'en-CA', 'en-AU',
  'fr', 'de', 'es', 'it', 'pt-BR', 'pt-PT',
  'nl', 'sv', 'da', 'nb', 'pl', 'ru', 'uk',
];

function formatLanguageLabel(code) {
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'language' });
    const name = dn.of(code);
    return name ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/**
 * Build the native application menu template with platform-idiomatic shortcuts.
 */
export function buildApplicationMenuTemplate({
  platform = process.platform,
  recentFiles = [],
  recentArchives = [],
  activeArchive = null,
  spellcheck = { enabled: true, languages: [], available: [] },
  focusMode = false,
  isPackaged = false,
  actions = {},
} = {}) {
  const isMac = platform === 'darwin';
  const call = (name, ...args) => () => {
    if (typeof actions[name] === 'function') {
      actions[name](...args);
    }
  };

  const normPathKey = (p) => (p ? (platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p)) : '');
  const activeArchiveKey = normPathKey(activeArchive);

  const recentArchiveItems = recentArchives.length
    ? recentArchives.map((item) => ({
        label: item.name || path.basename(item.path),
        sublabel: item.path,
        type: 'radio',
        checked: Boolean(activeArchiveKey && normPathKey(item.path) === activeArchiveKey),
        click: call('switchToRecentArchive', item.path),
      }))
    : [{ label: 'No Recent Archives', enabled: false }];

  const recentFileItems = recentFiles.length
    ? [
        ...recentFiles.map((filePath) => ({
          label: path.basename(filePath),
          sublabel: path.dirname(filePath),
          click: call('openRecentFile', filePath),
        })),
        { type: 'separator' },
        { label: 'Clear Recently Opened', click: call('clearRecentFiles') },
      ]
    : [{ label: 'No Recent Files', enabled: false }];

  const availableSpell = Array.isArray(spellcheck.available) ? spellcheck.available : [];
  const activeSpell = new Set(Array.isArray(spellcheck.languages) ? spellcheck.languages : []);
  const shownLanguages = availableSpell.length
    ? [
        ...activeSpell,
        ...COMMON_SPELLING_LANGUAGES.filter((code) => availableSpell.includes(code) && !activeSpell.has(code)),
      ].filter((code) => availableSpell.includes(code))
    : [];

  const spellingSubmenu = [
    {
      label: 'Check Spelling While Typing',
      type: 'checkbox',
      checked: Boolean(spellcheck.enabled),
      click: call('toggleSpellcheck'),
    },
    ...(shownLanguages.length
      ? [
          { type: 'separator' },
          ...shownLanguages.map((code) => ({
            label: formatLanguageLabel(code),
            type: 'checkbox',
            checked: activeSpell.has(code),
            click: call('toggleSpellLanguage', code),
          })),
        ]
      : []),
  ];

  const appMenu = isMac
    ? [
        {
          label: 'Alexandria',
          submenu: [
            { role: 'about', label: 'About Alexandria' },
            { label: 'Check for Updates…', click: call('checkForUpdates') },
            { type: 'separator' },
            { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: call('openSettings') },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide', label: 'Hide Alexandria' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit', label: 'Quit Alexandria' },
          ],
        },
      ]
    : [];

  const fileMenu = {
    label: 'File',
    submenu: [
      {
        label: 'Open Book (EPUB or PDF)…',
        click: call('openBookDialog'),
      },
      ...(!isMac || recentFiles.length
        ? [{
            label: 'Open Recent',
            submenu: recentFileItems,
          }]
        : []),
      { type: 'separator' },
      {
        label: 'Switch Archive…',
        accelerator: 'CmdOrCtrl+Shift+O',
        click: call('openArchiveSwitcher'),
      },
      ...(!isMac || recentArchives.length
        ? [{
            label: 'Recent Archives',
            submenu: recentArchiveItems,
          }]
        : []),
      { type: 'separator' },
      {
        label: 'New Window',
        accelerator: 'CmdOrCtrl+Shift+N',
        click: call('newWindow'),
      },
      {
        label: 'New Manuscript',
        accelerator: 'CmdOrCtrl+N',
        click: call('newManuscript'),
      },
      { type: 'separator' },
      {
        label: isMac ? 'Reveal Archive in Finder' : 'Reveal Archive Folder',
        click: call('revealArchiveFolder'),
      },
      { type: 'separator' },
      isMac ? { role: 'close' } : { role: 'quit', label: 'Exit', accelerator: 'CmdOrCtrl+Q' },
    ],
  };

  const editMenu = {
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(isMac
        ? [{ role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' }]
        : [{ role: 'delete' }, { type: 'separator' }, { role: 'selectAll' }]),
      { type: 'separator' },
      {
        label: 'Spelling',
        submenu: spellingSubmenu,
      },
    ],
  };

  const viewMenu = {
    label: 'View',
    submenu: [
      {
        label: 'Focus Mode',
        type: 'checkbox',
        checked: Boolean(focusMode),
        accelerator: 'CmdOrCtrl+Shift+F',
        click: call('toggleFocusMode'),
      },
      {
        role: 'togglefullscreen',
        accelerator: isMac ? 'Ctrl+Command+F' : 'F11',
      },
      { type: 'separator' },
      {
        label: 'Toggle Day / Night',
        accelerator: 'CmdOrCtrl+Shift+D',
        click: call('toggleLight'),
      },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: call('reload') },
      ...(!isPackaged ? [{ role: 'toggleDevTools' }] : []),
    ],
  };

  const goMenu = {
    label: 'Go',
    submenu: [
      {
        label: 'Back',
        accelerator: isMac ? 'Cmd+[' : 'Alt+Left',
        click: call('goBack'),
      },
      {
        label: 'Forward',
        accelerator: isMac ? 'Cmd+]' : 'Alt+Right',
        click: call('goForward'),
      },
      { type: 'separator' },
      {
        label: 'Search…',
        accelerator: 'CmdOrCtrl+K',
        click: call('openGoto'),
      },
      {
        label: 'Open a note…',
        accelerator: 'CmdOrCtrl+O',
        click: call('openNote'),
      },
      { type: 'separator' },
      { label: 'Library', accelerator: 'CmdOrCtrl+1', click: call('navigate', '#library') },
      { label: 'Reader', accelerator: 'CmdOrCtrl+2', click: call('navigate', '#reader') },
      { label: 'Studio', accelerator: 'CmdOrCtrl+3', click: call('navigate', '#studio') },
      { label: 'Notes', accelerator: 'CmdOrCtrl+4', click: call('navigate', '#human-memory') },
      { label: 'Graph', accelerator: 'CmdOrCtrl+5', click: call('navigate', '#graph') },
    ],
  };

  const windowMenu = {
    label: 'Window',
    submenu: isMac
      ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
      : [{ role: 'minimize' }, { role: 'close' }],
  };

  const helpMenu = {
    role: 'help',
    label: 'Help',
    submenu: [
      { label: 'The Guide', accelerator: 'F1', registerAccelerator: false, click: call('openGuide') }, // the page hears F1 itself, where there is no such menu too
      {
        label: 'Keyboard Shortcuts',
        accelerator: 'CmdOrCtrl+/',
        click: call('openHelp'),
      },
      {
        label: isMac ? 'Reveal Logs in Finder' : 'Reveal Logs Folder',
        click: call('revealLogsFolder'),
      },
      ...(!isMac
        ? [
            { type: 'separator' },
            { label: 'Check for Updates…', click: call('checkForUpdates') },
            { label: 'About Alexandria', click: call('about') },
          ]
        : []),
    ],
  };

  return [...appMenu, fileMenu, editMenu, viewMenu, goMenu, windowMenu, helpMenu];
}

const SAYS = { undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select all' };
/** The same menu for the page to draw: only what can be done now, in the page's own way of writing. At a misspelt word it is about the word,
    and going back has its keys. at: the row's place in items; null is a line. */
export function contextMenuForPage(items, { editFlags = {}, misspelledWord = '' } = {}) {
  const can = { cut: editFlags.canCut, copy: editFlags.canCopy, paste: editFlags.canPaste, selectAll: editFlags.canSelectAll }, rows = [];
  items.forEach((i, at) => {
    if (i.type === 'separator') { if (rows.at(-1)) rows.push(null); return; }
    if (i.enabled === false || can[i.role] === false || (misspelledWord && ['undo', 'redo'].includes(i.role))) return;
    rows.push({
      at,
      label: SAYS[i.role] || i.label.replace('Check Spelling While Typing', 'Check spelling as you type').replace(/ to Dictionary$/, ' to the dictionary').replace(/ \([a-z]{2,3}(-\w+)?\)$/, ''),
      ...(i.type === 'checkbox' ? { on: Boolean(i.checked) } : {}),
      ...(i.submenu ? { items: contextMenuForPage(i.submenu) } : {}),
    });
  });
  if (rows.at(-1) === null) rows.pop();
  return rows;
}

/**
 * Build a context menu for spelling suggestions and standard text editing.
 */
export function buildContextMenuTemplate(params, { replaceMisspelling, addToDictionary, spelling = null } = {}) {
  const items = [];

  if (params && params.misspelledWord) {
    const suggestions = Array.isArray(params.dictionarySuggestions) ? params.dictionarySuggestions : [];
    if (suggestions.length) {
      for (const word of suggestions.slice(0, 6)) {
        items.push({
          label: word,
          click: () => replaceMisspelling && replaceMisspelling(word),
        });
      }
    } else {
      items.push({ label: 'No spelling suggestions', enabled: false });
    }
    items.push({ type: 'separator' });
    items.push({
      label: `Add “${params.misspelledWord}” to Dictionary`,
      click: () => addToDictionary && addToDictionary(params.misspelledWord),
    });
    items.push({ type: 'separator' });
  }

  if (params && params.isEditable) {
    items.push(
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' },
      ...(spelling ? [{ type: 'separator' }, spelling] : [])
    );
  } else if (params && params.selectionText && params.selectionText.trim()) {
    items.push({ role: 'copy' }, { role: 'selectAll' });
  }

  return items;
}
