/**
 * Electron hardening: strict webPreferences, local-only network filtering,
 * permission denial, webview prevention, and safe external link routing.
 */

export function getSecureWebPreferences(preloadPath) {
  return {
    preload: preloadPath,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    spellcheck: true,
  };
}

export function isAllowedOrigin(targetUrl, allowedOrigins) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return allowedOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}

export function isSafeExternalUrl(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Decide whether a Chromium network request is permitted.
 * Never permits remote http/https content. Local 127.0.0.1 server origins only,
 * plus data:/blob: for in-page subresources (canvases, fonts, inline SVGs).
 */
export function isAllowedNetworkRequest(
  targetUrl,
  { allowedOrigins = [], resourceType = 'other', allowDevTools = false } = {}
) {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return false;
  }

  const proto = parsed.protocol;
  if (proto === 'devtools:' || proto === 'chrome-devtools:') {
    return Boolean(allowDevTools);
  }

  if (proto === 'data:' || proto === 'blob:') {
    // Disallow top-level navigation to data:/blob:, allow subresources & workers.
    return resourceType !== 'mainFrame';
  }

  if (proto === 'http:' || proto === 'https:') {
    return allowedOrigins.includes(parsed.origin);
  }

  return false;
}

/**
 * Apply session-level hardening:
 * - Only the main app may use the local font picker.
 * - Block all remote network requests.
 */
export function hardenSession(ses, { getAllowedOrigins, allowDevTools = false, isReader = () => false }) {
  if (!ses) return;
  const fonts = (contents, permission, url, main) => permission === 'local-fonts' && main !== false &&
    isReader(contents) && isAllowedOrigin(url, getAllowedOrigins()) && new URL(url).origin === new URL(contents.getURL()).origin;

  if (typeof ses.setPermissionRequestHandler === 'function') {
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(fonts(contents, permission, details?.requestingUrl, details?.isMainFrame));
    });
  }

  if (typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler((contents, permission, origin, details) => fonts(contents, permission, origin, details?.isMainFrame));
  }

  if (ses.webRequest && typeof ses.webRequest.onBeforeRequest === 'function') {
    ses.webRequest.onBeforeRequest((details, callback) => {
      const allowedOrigins = typeof getAllowedOrigins === 'function' ? getAllowedOrigins() : [];
      const ok = isAllowedNetworkRequest(details.url, {
        allowedOrigins,
        resourceType: details.resourceType,
        allowDevTools,
      });
      callback({ cancel: !ok });
    });
  }
}

/**
 * Apply per-WebContents navigation, popup, and webview hardening.
 */
export function hardenWebContents(webContents, { getAllowedOrigins, openExternal }) {
  const safeOpenExternal = (url) => {
    if (!isSafeExternalUrl(url)) return;
    try {
      const parsed = new URL(url);
      if (typeof openExternal === 'function') {
        void openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed URLs.
    }
  };

  webContents.setWindowOpenHandler(({ url }) => {
    const allowedOrigins = typeof getAllowedOrigins === 'function' ? getAllowedOrigins() : [];
    if (!isAllowedOrigin(url, allowedOrigins)) {
      safeOpenExternal(url);
    }
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, url) => {
    const allowedOrigins = typeof getAllowedOrigins === 'function' ? getAllowedOrigins() : [];
    if (!isAllowedOrigin(url, allowedOrigins)) {
      event.preventDefault();
      safeOpenExternal(url);
    }
  });

  webContents.on('will-redirect', (event, url) => {
    const allowedOrigins = typeof getAllowedOrigins === 'function' ? getAllowedOrigins() : [];
    if (!isAllowedOrigin(url, allowedOrigins)) {
      event.preventDefault();
      safeOpenExternal(url);
    }
  });

  webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}
