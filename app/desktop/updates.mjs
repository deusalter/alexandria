import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_RELEASE_PAGE = 'https://github.com/deusalter/alexandria/releases';
const CHECK_TIMEOUT_MS = 10000;

export function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
    raw: cleaned,
  };
}

export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a;
  const pb = typeof b === 'string' ? parseSemver(b) : b;
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const sa = aPre[i];
    const sb = bPre[i];
    if (sa === sb) continue;
    const na = /^\d+$/.test(sa) ? Number(sa) : null;
    const nb = /^\d+$/.test(sb) ? Number(sb) : null;
    if (na !== null && nb !== null) return na > nb ? 1 : -1;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return sa > sb ? 1 : -1;
  }
  return 0;
}

export function isAllowedUpdateFeedUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function loadUpdateConfig({ appDir, desktopConfig = null, env = process.env } = {}) {
  let fileCfg = {};
  if (appDir) {
    try {
      const raw = await fs.readFile(path.join(path.resolve(appDir), 'desktop', 'update-config.json'), 'utf8');
      fileCfg = JSON.parse(raw);
    } catch {
      fileCfg = {};
    }
  }

  const envUrl =
    env && typeof env.ALEXANDRIA_UPDATE_URL === 'string' && env.ALEXANDRIA_UPDATE_URL.trim()
      ? env.ALEXANDRIA_UPDATE_URL.trim()
      : null;
  const userUrl =
    desktopConfig && desktopConfig.updates && typeof desktopConfig.updates.feedUrl === 'string' && desktopConfig.updates.feedUrl.trim()
      ? desktopConfig.updates.feedUrl.trim()
      : null;
  const fileUrl =
    typeof fileCfg.feedUrl === 'string' && fileCfg.feedUrl.trim()
      ? fileCfg.feedUrl.trim()
      : null;

  const owner = typeof fileCfg.owner === 'string' && fileCfg.owner.trim() ? fileCfg.owner.trim() : 'deusalter';
  const repo = typeof fileCfg.repo === 'string' && fileCfg.repo.trim() ? fileCfg.repo.trim() : 'alexandria';
  const releasePageUrl =
    typeof fileCfg.releasePageUrl === 'string' && fileCfg.releasePageUrl.trim()
      ? fileCfg.releasePageUrl.trim()
      : DEFAULT_RELEASE_PAGE;

  const explicitUrl = envUrl || userUrl || fileUrl;
  const enabled = Boolean(fileCfg.enabled === true || explicitUrl);
  const feedUrl =
    explicitUrl ||
    (fileCfg.enabled === true ? `https://api.github.com/repos/${owner}/${repo}/releases/latest` : null);

  return {
    enabled,
    provider: typeof fileCfg.provider === 'string' ? fileCfg.provider : 'github',
    owner,
    repo,
    feedUrl,
    releasePageUrl,
  };
}

export function parseReleasePayload(text, contentType = '', fallbackUrl = DEFAULT_RELEASE_PAGE) {
  const body = String(text || '').trim();
  if (!body) throw new Error('Update server returned an empty response.');

  const looksJson = body.startsWith('{') || (contentType.includes('json') && !/^version:\s*/m.test(body));
  if (looksJson) {
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error('Could not read the update response.');
    }
    const rawVersion = data.version || data.tag_name || data.name || '';
    const parsed = parseSemver(rawVersion);
    if (!parsed) throw new Error('Update response did not contain a valid version number.');
    const rawUrl = data.url || data.html_url || fallbackUrl;
    const releaseUrl = isAllowedUpdateFeedUrl(rawUrl) ? rawUrl : fallbackUrl;
    const notes = typeof data.notes === 'string' ? data.notes : (typeof data.body === 'string' ? data.body : '');
    return { version: parsed.raw, releaseUrl, notes };
  }

  // electron-builder latest.yml / latest-mac.yml format: `version: 0.2.0`
  const versionMatch = /^version:\s*['"]?([^\s'"]+)['"]?/m.exec(body);
  if (versionMatch) {
    const parsed = parseSemver(versionMatch[1]);
    if (!parsed) throw new Error('Update manifest contained an invalid version number.');
    return { version: parsed.raw, releaseUrl: fallbackUrl, notes: '' };
  }

  throw new Error('Unrecognised update feed format.');
}

/**
 * Check for a newer Alexandria release strictly on explicit user request.
 * Never makes any network call when updates are disabled (private repository default).
 */
export async function checkForUpdates({
  currentVersion = '0.0.0',
  appDir = null,
  desktopConfig = null,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const cfg = await loadUpdateConfig({ appDir, desktopConfig, env });

  if (!cfg.enabled || !cfg.feedUrl) {
    return {
      status: 'disabled',
      currentVersion,
      message: 'Automatic updates are turned off while this repository is private.',
      detail: 'When a public release feed is ready, set "enabled": true in desktop/update-config.json or configure updates.feedUrl.',
    };
  }

  if (!isAllowedUpdateFeedUrl(cfg.feedUrl)) {
    return {
      status: 'error',
      currentVersion,
      message: 'The configured update address must use HTTPS.',
    };
  }

  try {
    const res = await fetchImpl(cfg.feedUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json, text/yaml, text/plain;q=0.9',
        'User-Agent': `Alexandria/${currentVersion}`,
      },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });

    if (!res.ok) {
      return {
        status: 'error',
        currentVersion,
        message: `Could not check for updates (server returned ${res.status}).`,
      };
    }

    const ct = res.headers.get('content-type') || '';
    const text = await res.text();
    const latest = parseReleasePayload(text, ct, cfg.releasePageUrl);
    const cmp = compareSemver(latest.version, currentVersion);

    if (cmp > 0) {
      return {
        status: 'available',
        currentVersion,
        latestVersion: latest.version,
        releaseUrl: latest.releaseUrl,
        notes: latest.notes,
      };
    }

    return {
      status: 'up-to-date',
      currentVersion,
      latestVersion: latest.version,
    };
  } catch (err) {
    const msg = err && err.name === 'TimeoutError'
      ? 'Checking for updates timed out.'
      : 'Could not reach the update server. Check your internet connection and try again.';
    return {
      status: 'error',
      currentVersion,
      message: msg,
    };
  }
}
