import fsSync from 'node:fs';
import path from 'node:path';

export function getDesktopIconPaths(appDir) {
  const base = path.join(path.resolve(appDir), 'desktop', 'icons');
  return {
    appIco: path.join(base, 'app.ico'),
    appIcns: path.join(base, 'app.icns'),
    appPng: path.join(base, 'app.png'),
    bookIco: path.join(base, 'book.ico'),
    bookIcns: path.join(base, 'book.icns'),
  };
}

/**
 * Resolve the best runtime window icon for the current platform.
 * Returns null if the icon file is not present on disk.
 */
export function resolveAppIconPath({ appDir, platform = process.platform, existsSync = fsSync.existsSync } = {}) {
  if (!appDir) return null;
  const icons = getDesktopIconPaths(appDir);
  const candidates = platform === 'win32'
    ? [icons.appIco, icons.appPng]
    : [icons.appPng, icons.appIcns];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
