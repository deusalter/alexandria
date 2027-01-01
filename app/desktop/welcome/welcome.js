(function () {
  'use strict';

  const setup = window.alexandriaSetup;
  const pathInput = document.getElementById('path-input');
  const browseBtn = document.getElementById('browse-btn');
  const statusEl = document.getElementById('folder-status');
  const starterRow = document.getElementById('starter-row');
  const starterCheck = document.getElementById('starter-check');
  const starterTitle = starterRow.querySelector('.starter-title');
  const starterList = starterRow.querySelector('.starter-list');
  const allTen = starterTitle.textContent;
  const openBtn = document.getElementById('open-btn');
  const progressLine = document.getElementById('progress-line');
  const progressTrack = document.getElementById('progress-track');
  const progressFill = document.getElementById('progress-fill');
  const recentBlock = document.getElementById('recent-block');
  const recentList = document.getElementById('recent-list');
  const backupBtn = document.getElementById('backup-btn');
  const backupFound = document.getElementById('backup-found');
  const backupStatus = document.getElementById('backup-status');
  const backupList = document.getElementById('backup-list');
  const cancelBtn = document.getElementById('cancel-btn');
  const lightBtn = document.getElementById('light-btn');

  let inspectSeq = 0;
  let inspectTimer = null;
  let busy = false;
  let lastInfo = null;
  let canCancel = false;
  let missingPreviousArchive = null;

  function updateScale() {
    const s = Math.max(1, Math.min(1 + (window.innerWidth - 1600) / 1920, window.innerHeight / 900, 1.5));
    document.documentElement.style.setProperty('--ax-scale', String(Math.round(s * 1000) / 1000));
  }
  updateScale();
  window.addEventListener('resize', updateScale);

  function setLight(light) {
    const next = light === 'night' ? 'night' : 'day';
    document.documentElement.dataset.light = next;
    lightBtn.textContent = next === 'night' ? 'Day' : 'Night';
    if (setup && typeof setup.setLight === 'function') {
      setup.setLight(next);
    }
  }

  // Respect URL query params (?theme=...&light=...) for testing and screenshots.
  const query = new URLSearchParams(window.location.search);
  const queryTheme = query.get('theme');
  if (queryTheme && ['mordant', 'zwischenraum', 'proof'].includes(queryTheme)) {
    document.documentElement.dataset.theme = queryTheme;
  }
  const queryLight = query.get('light');
  if (queryLight === 'night' || queryLight === 'day') {
    setLight(queryLight);
  }

  lightBtn.addEventListener('click', () => {
    const cur = document.documentElement.dataset.light === 'night' ? 'night' : 'day';
    setLight(cur === 'night' ? 'day' : 'night');
  });

  function describeFolder(info) {
    if (!info) return '';
    if (!info.valid) return info.error || 'Choose a valid folder.';
    // Of an archive that is gone, "Copied to" would read as if it had been copied there.
    if (!info.exists && missingPreviousArchive && info.path && info.path.toLowerCase() === missingPreviousArchive.toLowerCase()) {
      return 'Your previous archive folder is no longer here. Choose its new location, or create a new archive.';
    }
    const said = describeContents(info);
    return info.cloud ? `${said} Copied to ${info.cloud}.` : said;
  }

  function describeContents(info) {
    if (!info.exists) return 'A new archive folder will be created here.';
    if (info.isArchive && (info.bookCount > 0 || info.manuscriptCount > 0)) {
      const parts = [];
      if (info.bookCount > 0) parts.push(`${info.bookCount} ${info.bookCount === 1 ? 'book' : 'books'}`);
      if (info.manuscriptCount > 0) parts.push(`${info.manuscriptCount} ${info.manuscriptCount === 1 ? 'manuscript' : 'manuscripts'}`);
      return `Existing archive · ${parts.join(', ')}.`;
    }
    if (info.empty) return 'Empty folder.';
    return 'Existing folder. Archive files will be kept here.';
  }

  function applyInspection(info) {
    lastInfo = info;
    statusEl.textContent = describeFolder(info);
    statusEl.classList.toggle('is-error', Boolean(info && !info.valid));

    const offerStarter = Boolean(info && info.valid && info.canOfferStarterBooks);
    starterRow.hidden = !offerStarter;
    const rest = Boolean(info && info.startersCutShort);
    starterTitle.textContent = rest ? 'Add the starter books still missing' : allTen;
    starterList.hidden = rest;
    if (!offerStarter) {
      starterCheck.checked = false;
    }

    openBtn.disabled = busy || !info || !info.valid;
    if (info && info.valid) {
      openBtn.textContent = info.exists && info.isArchive ? 'Open archive' : info.exists ? 'Use this folder' : 'Create archive';
    } else {
      openBtn.textContent = 'Open archive';
    }
  }

  async function inspectCurrent() {
    if (!setup) return;
    const seq = ++inspectSeq;
    const info = await setup.inspectFolder(pathInput.value);
    if (seq !== inspectSeq) return;
    applyInspection(info);
  }

  function renderRecentArchives(archives, activePath) {
    recentList.innerHTML = '';
    const list = Array.isArray(archives) ? archives : [];
    recentBlock.hidden = list.length === 0;
    const activeKey = activePath ? activePath.toLowerCase() : '';

    for (const item of list) {
      const isCurrent = Boolean(activeKey && item.path && item.path.toLowerCase() === activeKey);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-item' + (isCurrent ? ' is-active' : '');
      btn.dataset.path = item.path;

      const nameEl = document.createElement('span');
      nameEl.className = 'recent-name t3';
      nameEl.textContent = item.name || item.path;

      const pathEl = document.createElement('span');
      pathEl.className = 'recent-path t1';
      pathEl.textContent = item.path;

      btn.append(nameEl, pathEl);
      if (isCurrent) {
        const tag = document.createElement('span');
        tag.className = 'recent-tag t1';
        tag.textContent = 'Current';
        btn.append(tag);
      }

      btn.addEventListener('click', () => {
        if (busy) return;
        void submitArchive(item.path, false);
      });

      const li = document.createElement('li');
      li.append(btn);
      recentList.append(li);
    }
  }

  function setBusy(nextBusy, message = '') {
    busy = nextBusy;
    pathInput.disabled = nextBusy;
    browseBtn.disabled = nextBusy;
    starterCheck.disabled = nextBusy;
    openBtn.disabled = nextBusy || !lastInfo || !lastInfo.valid;
    if (backupBtn) backupBtn.disabled = nextBusy;
    cancelBtn.disabled = nextBusy;
    progressLine.hidden = !message;
    progressLine.textContent = message;
    if (!nextBusy) {
      progressTrack.hidden = true;
      progressFill.style.width = '0%';
    }
  }

  function formatBackupDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const sameYear = d.getFullYear() === new Date().getFullYear();
    const day = `${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${sameYear ? '' : ' ' + d.getFullYear()}`;
    const time = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return `${day}, ${time}`;
  }

  function formatSize(n) {
    return n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : n < 1e9 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB' : (n / 1e9).toFixed(1) + ' GB';
  }

  function renderBackups(backups, backupFolder) {
    if (!backupFound || !backupList || !backupStatus) return;
    backupFound.hidden = false;
    backupList.innerHTML = '';
    const list = Array.isArray(backups) ? backups : [];
    backupStatus.classList.remove('is-error');
    if (!list.length) {
      backupStatus.textContent = 'No backups found in that folder.';
      return;
    }
    backupStatus.textContent = '';
    for (const b of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-item' + (b.needsNewerApp ? ' is-newer' : '');
      const title = [b.library || 'Library', b.computer].filter(Boolean).join(' · ');
      const nameEl = document.createElement('span');
      nameEl.className = 'recent-name t3';
      nameEl.textContent = title;
      const metaEl = document.createElement('span');
      metaEl.className = 'backup-meta t1';
      metaEl.textContent = b.needsNewerApp
        ? `${formatBackupDate(b.createdAt || b.mtime)} · Needs a newer Alexandria`
        : `${formatBackupDate(b.createdAt || b.mtime)} · ${formatSize(b.size)}`;
      btn.append(nameEl, metaEl);
      if (b.needsNewerApp) {
        btn.disabled = true;
      } else {
        btn.addEventListener('click', () => {
          if (busy) return;
          void restoreChosenBackup(b, backupFolder);
        });
      }
      const li = document.createElement('li');
      li.append(btn);
      backupList.append(li);
    }
  }

  function folderLeafOf(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : clean;
  }

  function showNotEmptySuggestion(message, suggestedPath, backup, backupFolder) {
    backupFound.hidden = false;
    backupStatus.classList.add('is-error');
    backupStatus.replaceChildren(document.createTextNode(message || 'Choose an empty or new folder.'));
    if (suggestedPath) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'backup-use-free t2';
      btn.title = suggestedPath;
      btn.textContent = `Use ${folderLeafOf(suggestedPath)}`;
      btn.addEventListener('click', () => {
        if (busy) return;
        pathInput.value = suggestedPath;
        void inspectCurrent();
        void restoreChosenBackup(backup, backupFolder);
      });
      backupStatus.append(document.createTextNode(' '), btn);
    }
  }

  async function restoreChosenBackup(backup, backupFolder) {
    if (!setup || busy || typeof setup.restoreFromBackup !== 'function') return;
    const targetPath = pathInput.value.trim();
    if (!targetPath) {
      backupStatus.textContent = 'Choose an archive folder above first.';
      backupStatus.classList.add('is-error');
      return;
    }
    setBusy(true, 'Restoring backup…');
    try {
      const res = await setup.restoreFromBackup({
        archivePath: targetPath,
        backupPath: backup.path,
        backupFolder,
        backupLibrary: backup.library || '',
      });
      if (res && res.canceled) {
        setBusy(false, '');
        return;
      }
      if (res && res.code === 'RESTORE_TARGET_NOT_EMPTY') {
        setBusy(false, '');
        showNotEmptySuggestion(res.error, res.suggestedPath, backup, backupFolder);
        return;
      }
      if (res && res.error) {
        setBusy(false, '');
        backupFound.hidden = false;
        backupStatus.textContent = res.error;
        backupStatus.classList.add('is-error');
      }
    } catch (err) {
      setBusy(false, '');
      backupFound.hidden = false;
      backupStatus.textContent = (err && err.message) || 'Could not restore that backup.';
      backupStatus.classList.add('is-error');
    }
  }

  async function submitArchive(targetPath, includeStarterBooks) {
    if (!setup || busy) return;
    setBusy(true, includeStarterBooks ? 'Adding starter books…' : 'Opening archive…');
    if (includeStarterBooks) {
      progressTrack.hidden = false;
      progressFill.style.width = '4%';
    }

    try {
      const res = await setup.openArchive({
        path: targetPath,
        includeStarterBooks: Boolean(includeStarterBooks),
      });
      if (res && res.canceled) {
        setBusy(false, '');
        return;
      }
      if (res && res.error) {
        setBusy(false, '');
        statusEl.textContent = res.error;
        statusEl.classList.add('is-error');
      }
    } catch (err) {
      setBusy(false, '');
      statusEl.textContent = (err && err.message) || 'Could not open that archive.';
      statusEl.classList.add('is-error');
    }
  }

  pathInput.addEventListener('input', () => {
    clearTimeout(inspectTimer);
    inspectTimer = setTimeout(() => {
      void inspectCurrent();
    }, 150);
  });

  pathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !busy && lastInfo && lastInfo.valid) {
      e.preventDefault();
      void submitArchive(pathInput.value, !starterRow.hidden && starterCheck.checked);
    }
  });

  browseBtn.addEventListener('click', async () => {
    if (!setup || busy) return;
    const chosen = await setup.browseFolder(pathInput.value);
    if (chosen) {
      pathInput.value = chosen;
      await inspectCurrent();
    }
  });

  openBtn.addEventListener('click', () => {
    if (busy || !lastInfo || !lastInfo.valid) return;
    void submitArchive(pathInput.value, !starterRow.hidden && starterCheck.checked);
  });

  if (backupBtn) {
    backupBtn.addEventListener('click', async () => {
      if (!setup || busy || typeof setup.browseBackupFolder !== 'function') return;
      const chosen = await setup.browseBackupFolder();
      if (!chosen) return;
      const res = await setup.listBackupsInFolder(chosen);
      if (res && res.error) {
        backupFound.hidden = false;
        backupList.innerHTML = '';
        backupStatus.textContent = res.error;
        backupStatus.classList.add('is-error');
        return;
      }
      renderBackups(res?.backups || [], chosen);
    });
  }

  cancelBtn.addEventListener('click', () => {
    if (!setup || busy || !canCancel) return;
    void setup.cancel();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && canCancel && !busy && setup) {
      e.preventDefault();
      void setup.cancel();
    }
  });

  if (setup && typeof setup.onSeedProgress === 'function') {
    setup.onSeedProgress((p) => {
      if (!p || !busy) return;
      progressTrack.hidden = false;
      const pct = p.total > 0 ? Math.round((p.current / p.total) * 100) : 0;
      progressFill.style.width = `${Math.max(5, Math.min(100, pct))}%`;
      progressLine.hidden = false;
      progressLine.textContent = `Adding ${p.title} (${p.current} of ${p.total})`;
    });
  }

  async function boot() {
    if (!setup) {
      // Preview fallback outside Electron (e.g. standalone visual screenshot harness).
      pathInput.value = 'C:\\Users\\you\\Documents\\Alexandria';
      applyInspection({
        path: pathInput.value,
        valid: true,
        exists: false,
        isArchive: false,
        bookCount: 0,
        manuscriptCount: 0,
        empty: true,
        canOfferStarterBooks: true,
      });
      return;
    }

    const initial = await setup.getInitialState();
    if (!queryTheme && initial.theme && ['mordant', 'zwischenraum', 'proof'].includes(initial.theme)) {
      document.documentElement.dataset.theme = initial.theme;
    }
    if (!queryLight && initial.light) {
      setLight(initial.light);
    }

    canCancel = Boolean(initial.canCancel);
    missingPreviousArchive = initial.missingPreviousArchive || null;
    cancelBtn.hidden = !canCancel;
    pathInput.value = initial.suggestedPath || '';
    renderRecentArchives(initial.recentArchives, initial.activeArchive);
    await inspectCurrent();
    openBtn.focus({ preventScroll: true });
  }

  void boot();
})();
