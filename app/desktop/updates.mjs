import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_RELEASE_PAGE = 'https://github.com/deusalter/alexandria/releases';
const CHECK_TIMEOUT_MS = 10000;
const STALL_MS = 30 * 1000; // a slow connection may take as long as it needs, one that sends nothing may not
const MAX_CHECKSUM_BYTES = 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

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

export function isAllowedDownloadUrl(rawUrl, feedUrl = null) {
  if (!isAllowedUpdateFeedUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
      // Only allow local HTTP download hosts when the configured feed itself is on that same loopback origin.
      if (!feedUrl) return false;
      const feedOrigin = new URL(feedUrl).origin;
      return parsed.origin === feedOrigin;
    }
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_GITHUB_HOSTS.has(host)) return true;
    if (feedUrl) {
      const feedOrigin = new URL(feedUrl).origin;
      if (parsed.origin === feedOrigin) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function sanitizeAssetFilename(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return null;
  if (trimmed === '.' || trimmed === '..') return null;
  return trimmed;
}

export function parseSha256Sums(text) {
  const map = new Map();
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!m) continue;
    const hash = m[1].toLowerCase();
    const rawName = m[2].trim().replace(/^\.\//, '');
    const base = path.posix.basename(rawName.replace(/\\/g, '/'));
    const safe = sanitizeAssetFilename(base);
    if (safe) map.set(safe, hash);
  }
  return map;
}

export function selectReleaseAsset(
  assets,
  {
    platform = process.platform,
    arch = process.arch,
    isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
  } = {}
) {
  if (!Array.isArray(assets) || !assets.length) {
    return { asset: null, checksumsUrl: null };
  }

  const normalized = assets
    .filter((a) => a && typeof a === 'object')
    .map((a) => ({
      name: sanitizeAssetFilename(a.name),
      url: typeof a.browser_download_url === 'string' ? a.browser_download_url : (typeof a.url === 'string' ? a.url : null),
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : null,
    }))
    .filter((a) => a.name && a.url);

  const checksumsAsset = normalized.find((a) => a.name.toLowerCase() === 'sha256sums.txt');
  const checksumsUrl = checksumsAsset ? checksumsAsset.url : null;

  let asset = null;
  if (platform === 'win32') {
    const wantKind = isPortable ? 'portable' : 'setup';
    const wantArch = arch === 'arm64' ? 'arm64' : 'x64';
    asset =
      normalized.find((a) => {
        const lower = a.name.toLowerCase();
        return lower.endsWith('.exe') && lower.includes(wantKind) && lower.includes(wantArch);
      }) ||
      normalized.find((a) => {
        const lower = a.name.toLowerCase();
        return lower.endsWith('.exe') && lower.includes(wantKind);
      }) ||
      null;
  } else if (platform === 'darwin') {
    const wantArch = arch === 'arm64' ? 'arm64' : 'x64';
    asset =
      normalized.find((a) => {
        const lower = a.name.toLowerCase();
        return lower.endsWith('.dmg') && lower.includes(wantArch);
      }) ||
      normalized.find((a) => {
        const lower = a.name.toLowerCase();
        return lower.endsWith('.dmg') && lower.includes('universal');
      }) ||
      null;
  }

  return { asset, checksumsUrl };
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
  const disabledByEnv = env && (env.ALEXANDRIA_UPDATES_DISABLED === '1' || env.ALEXANDRIA_UPDATES_DISABLED === 'true');
  const enabled = !disabledByEnv && Boolean(fileCfg.enabled === true || explicitUrl);
  const feedUrl =
    explicitUrl ||
    (enabled ? `https://api.github.com/repos/${owner}/${repo}/releases/latest` : null);

  return {
    enabled,
    provider: typeof fileCfg.provider === 'string' ? fileCfg.provider : 'github',
    owner,
    repo,
    feedUrl,
    releasePageUrl,
  };
}

export function parseReleasePayload(text, contentType = '', fallbackUrl = DEFAULT_RELEASE_PAGE, selectOpts = {}) {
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
    const selected = selectReleaseAsset(data.assets, selectOpts);
    const directSha =
      typeof data.sha256 === 'string' && /^[0-9a-fA-F]{64}$/.test(data.sha256.trim())
        ? data.sha256.trim().toLowerCase()
        : null;
    const checksumsUrl =
      selected.checksumsUrl ||
      (typeof data.checksumsUrl === 'string' && data.checksumsUrl.trim() ? data.checksumsUrl.trim() : null);

    return {
      version: parsed.raw,
      releaseUrl,
      notes,
      asset: selected.asset,
      checksumsUrl,
      expectedSha256: directSha,
    };
  }

  // electron-builder latest.yml / latest-mac.yml format: `version: 0.2.0`
  const versionMatch = /^version:\s*['"]?([^\s'"]+)['"]?/m.exec(body);
  if (versionMatch) {
    const parsed = parseSemver(versionMatch[1]);
    if (!parsed) throw new Error('Update manifest contained an invalid version number.');
    return {
      version: parsed.raw,
      releaseUrl: fallbackUrl,
      notes: '',
      asset: null,
      checksumsUrl: null,
      expectedSha256: null,
    };
  }

  throw new Error('Unrecognised update feed format.');
}

/**
 * Check for a newer Alexandria release strictly on explicit user request.
 * Never makes any network call on startup or in the background.
 */
export async function checkForUpdates({
  currentVersion = '0.0.0',
  appDir = null,
  desktopConfig = null,
  env = process.env,
  fetchImpl = fetch,
  platform = process.platform,
  arch = process.arch,
  isPortable = Boolean(env && env.PORTABLE_EXECUTABLE_DIR),
} = {}) {
  const cfg = await loadUpdateConfig({ appDir, desktopConfig, env });

  if (!cfg.enabled || !cfg.feedUrl) {
    return {
      status: 'disabled',
      currentVersion,
      message: 'Checking for new versions is turned off in this copy of Alexandria.',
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
        Accept: 'application/vnd.github+json, application/json, text/yaml, text/plain;q=0.9',
        'User-Agent': `Alexandria/${currentVersion}`,
      },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });

    if (res.status === 404) {
      return {
        status: 'up-to-date',
        currentVersion,
        latestVersion: currentVersion,
        noReleaseYet: true,
        message: 'No releases have been published yet.',
        releaseUrl: cfg.releasePageUrl,
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        currentVersion,
        message: `Could not check for updates (server returned ${res.status}).`,
      };
    }

    const ct = res.headers.get('content-type') || '';
    const text = await res.text();
    const latest = parseReleasePayload(text, ct, cfg.releasePageUrl, { platform, arch, isPortable });
    const cmp = compareSemver(latest.version, currentVersion);

    if (cmp > 0) {
      return {
        status: 'available',
        currentVersion,
        latestVersion: latest.version,
        releaseUrl: latest.releaseUrl,
        notes: latest.notes,
        feedUrl: cfg.feedUrl,
        asset: latest.asset,
        checksumsUrl: latest.checksumsUrl,
        expectedSha256: latest.expectedSha256,
        isPortable,
      };
    }

    return {
      status: 'up-to-date',
      currentVersion,
      latestVersion: latest.version,
      releaseUrl: latest.releaseUrl,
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

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** What the network and the disk report, in words for the person. Our own errors are in words already. */
function inWords(err) {
  if (err && err.code === 'ENOSPC') return new Error('There is no room left on the disk for the new version.');
  if (err && err.syscall) return new Error('Alexandria could not write the new version to the disk.');
  if (err && ['TypeError', 'AbortError', 'TimeoutError'].includes(err.name)) {
    const what = err.message === 'fetch failed' ? 'The new version could not be reached.' : 'The download stopped.';
    return new Error(`${what} Check your internet connection and try again.`);
  }
  return err;
}

/**
 * Download a release asset to destDir and verify its SHA-256 digest against the release's SHA256SUMS.txt.
 * Refuses to proceed if no valid checksum exists for the file or if the digest does not match.
 * An installer that is there already, and is the right one, is not downloaded again.
 */
export async function downloadAndVerifyUpdate(options = {}) {
  try {
    return await fetchAndVerify(options);
  } catch (err) {
    throw inWords(err);
  }
}

async function fetchAndVerify({
  assetUrl,
  assetName,
  checksumsUrl = null,
  expectedSha256 = null,
  feedUrl = null,
  destDir,
  currentVersion = '0.0.0',
  fetchImpl = fetch,
  onProgress = null,
  maxBytes = MAX_DOWNLOAD_BYTES,
  stallMs = STALL_MS,
  signal = null, // you no longer want it
}) {
  const safeName = sanitizeAssetFilename(assetName);
  if (!safeName) {
    throw new Error('The release file name is not valid.');
  }
  if (!destDir || typeof destDir !== 'string') {
    throw new Error('No destination folder was given for the download.');
  }
  if (!isAllowedDownloadUrl(assetUrl, feedUrl)) {
    throw new Error('Alexandria only downloads updates over HTTPS from the release host.');
  }

  let expectedHash =
    typeof expectedSha256 === 'string' && /^[0-9a-fA-F]{64}$/.test(expectedSha256.trim())
      ? expectedSha256.trim().toLowerCase()
      : null;

  if (!expectedHash) {
    if (!checksumsUrl || !isAllowedDownloadUrl(checksumsUrl, feedUrl)) {
      throw new Error('This release has no SHA-256 checksum file, so Alexandria will not download it.');
    }
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'checksum', percent: 0, receivedBytes: 0, totalBytes: 0 });
    }
    const sumRes = await fetchImpl(checksumsUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': `Alexandria/${currentVersion}` },
      signal: AbortSignal.any([AbortSignal.timeout(CHECK_TIMEOUT_MS), ...(signal ? [signal] : [])]),
    });
    if (!sumRes.ok) {
      throw new Error(`Could not fetch the release checksum file (server returned ${sumRes.status}).`);
    }
    if (sumRes.url && !isAllowedDownloadUrl(sumRes.url, feedUrl)) {
      throw new Error('The checksum download redirected to an untrusted host.');
    }
    const sumBuf = Buffer.from(await sumRes.arrayBuffer());
    if (sumBuf.length > MAX_CHECKSUM_BYTES) {
      throw new Error('The release checksum file is unexpectedly large.');
    }
    const sums = parseSha256Sums(sumBuf.toString('utf8'));
    expectedHash = sums.get(safeName) || null;
    if (!expectedHash) {
      throw new Error(`The release checksum file does not list ${safeName}, so Alexandria will not download it.`);
    }
  }

  const resolvedDest = path.resolve(destDir);
  await fs.mkdir(resolvedDest, { recursive: true });
  const partPath = path.join(resolvedDest, `.${safeName}.${process.pid}.${Date.now()}.part`);
  const finalPath = path.join(resolvedDest, safeName);

  if (await sha256Of(finalPath).catch(() => null) === expectedHash) {
    const { size } = await fs.stat(finalPath);
    return { ok: true, filePath: finalPath, fileName: safeName, sha256: expectedHash, bytes: size };
  }

  const stop = new AbortController();
  let silence = null;
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(() => stop.abort(), stallMs);
  };

  const hash = crypto.createHash('sha256');
  let fh = null;
  let receivedBytes = 0;

  try {
    heard();
    const res = await fetchImpl(assetUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': `Alexandria/${currentVersion}` },
      signal: AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]),
    });
    if (!res.ok) {
      throw new Error(`Download failed (server returned ${res.status}).`);
    }
    if (res.url && !isAllowedDownloadUrl(res.url, feedUrl)) {
      throw new Error('The update download redirected to an untrusted host.');
    }

    const totalHeader = Number(res.headers.get('content-length') || 0);
    const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;
    if (totalBytes > maxBytes) {
      throw new Error('The update file exceeds the maximum allowed size.');
    }

    fh = await fs.open(partPath, 'wx');
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      let lastReport = 0;
      while (true) {
        const { done, value } = await reader.read();
        heard();
        if (done) break;
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        receivedBytes += chunk.length;
        if (receivedBytes > maxBytes) {
          throw new Error('The update file exceeded the maximum allowed size.');
        }
        hash.update(chunk);
        await fh.write(chunk);
        const now = Date.now();
        if (typeof onProgress === 'function' && (now - lastReport >= 120 || (totalBytes && receivedBytes >= totalBytes))) {
          lastReport = now;
          const percent = totalBytes ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : null;
          onProgress({ phase: 'downloading', percent, receivedBytes, totalBytes });
        }
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      receivedBytes = buf.length;
      if (receivedBytes > maxBytes) {
        throw new Error('The update file exceeded the maximum allowed size.');
      }
      hash.update(buf);
      await fh.write(buf);
      if (typeof onProgress === 'function') {
        onProgress({ phase: 'downloading', percent: 100, receivedBytes, totalBytes: receivedBytes });
      }
    }

    await fh.close();
    fh = null;

    if (typeof onProgress === 'function') {
      onProgress({ phase: 'verifying', percent: 100, receivedBytes, totalBytes: totalBytes || receivedBytes });
    }

    const actualHash = hash.digest('hex').toLowerCase();
    const match = crypto.timingSafeEqual(Buffer.from(actualHash, 'hex'), Buffer.from(expectedHash, 'hex'));
    if (!match) {
      await fs.unlink(partPath).catch(() => {});
      throw new Error('The downloaded file did not match the release checksum and was removed.');
    }

    await fs.rm(finalPath, { force: true }).catch(() => {});
    await fs.rename(partPath, finalPath);

    return {
      ok: true,
      filePath: finalPath,
      fileName: safeName,
      sha256: actualHash,
      bytes: receivedBytes,
    };
  } catch (err) {
    if (fh) {
      await fh.close().catch(() => {});
      fh = null;
    }
    await fs.unlink(partPath).catch(() => {});
    throw err;
  } finally {
    clearTimeout(silence);
  }
}

/**
 * Take away installers up to a version, except the one to keep, and downloads that broke off.
 * A portable copy stays: it may be the very one you run.
 */
export async function tidyUpdates(dir, { upTo, keep = null } = {}) {
  const gone = [];
  for (const name of await fs.readdir(dir).catch(() => [])) {
    const made = /^Alexandria-(?:Setup-)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)-(?:x64|arm64|universal)\.(?:exe|dmg)$/.exec(name);
    const file = path.join(dir, name);
    let old = Boolean(made && name !== keep && parseSemver(upTo) && compareSemver(made[1], upTo) <= 0);
    if (/^\.Alexandria-.*\.part$/.test(name)) {
      const stat = await fs.stat(file).catch(() => null);
      old = Boolean(stat && Date.now() - stat.mtimeMs > 60 * 60 * 1000); // another window may still be writing a young one
    }
    if (old && await fs.unlink(file).then(() => true, () => false)) gone.push(name);
  }
  return gone;
}

/**
 * The one new version this running app knows of, and how far it has come. Settings and the menu both ask it, so a
 * download goes on when you leave Settings and is still there when you come back.
 * phase: idle, checking, available, downloading, ready
 */
export function createUpdater({ version, dir, configure = () => ({}), onState = () => {}, openPath, showItem }) {
  let now = { phase: 'idle' };
  let known = null; // the newer version the last check found
  let file = null; // its installer, downloaded and verified
  let checking = null;
  let taking = null;
  let leaving = null; // stops the download that is on its way
  let opening = null;

  const state = () => ({
    phase: now.phase,
    percent: typeof now.percent === 'number' ? now.percent : null,
    message: now.message || '',
    version: known ? known.latestVersion : null,
    size: (known && known.asset && known.asset.size) || null,
    canTake: Boolean(known && known.asset && known.asset.url && known.asset.name && (known.checksumsUrl || known.expectedSha256)),
    isPortable: Boolean(known && known.isPortable),
    releaseUrl: known ? known.releaseUrl : null,
  });
  const set = (next) => {
    now = next;
    onState(state());
  };

  async function look() {
    const before = now;
    set({ phase: 'checking' });
    const res = await checkForUpdates({ currentVersion: version, ...configure() });
    if (res.status === 'available') {
      if (file && file.version !== res.latestVersion) file = null;
      known = res;
      set({ phase: file ? 'ready' : 'available' });
    } else if (res.status === 'error' && known) {
      set({ ...before, message: res.message }); // what was found before is still there
    } else {
      known = null;
      file = null;
      set({ phase: 'idle', message: res.message || 'Up to date.' });
    }
    return res;
  }

  async function fetchIt(it) {
    set({ phase: 'downloading', percent: 0 });
    const enough = leaving = new AbortController();
    try {
      const got = await downloadAndVerifyUpdate({
        assetUrl: it.asset.url,
        assetName: it.asset.name,
        checksumsUrl: it.checksumsUrl,
        expectedSha256: it.expectedSha256,
        feedUrl: it.feedUrl,
        destDir: dir,
        currentVersion: version,
        signal: enough.signal,
        onProgress: ({ percent }) => set({ phase: 'downloading', percent }),
      });
      file = { ...got, version: it.latestVersion };
      set({ phase: 'ready' });
      await tidyUpdates(dir, { upTo: it.latestVersion, keep: got.fileName });
      return { ok: true, version: it.latestVersion, fileName: got.fileName, isPortable: Boolean(it.isPortable) };
    } catch (err) {
      const stopped = enough.signal.aborted;
      set({ phase: 'available', message: stopped ? '' : err.message });
      return { ok: false, stopped, error: err.message };
    }
  }

  async function openIt({ filePath, sha256 }) {
    if (await sha256Of(filePath).catch(() => null) !== sha256) {
      file = null;
      set({ phase: 'available', message: 'The installer is no longer as it was downloaded. Download it again.' });
      return { ok: false, error: now.message };
    }
    if (known.isPortable) {
      showItem(filePath);
    } else if (await openPath(filePath)) {
      showItem(filePath);
      set({ phase: 'ready', message: 'It could not be opened. Open it from its folder.' });
      return { ok: false, error: now.message };
    }
    return { ok: true };
  }

  return {
    state,
    /** The answer of checkForUpdates, or status 'downloading' while the last one it found is on its way. */
    check() {
      if (taking) return Promise.resolve({ status: 'downloading', currentVersion: version, latestVersion: known.latestVersion });
      checking ||= look().finally(() => { checking = null; });
      return checking;
    },
    async take() {
      if (checking) await checking;
      if (!state().canTake) return { ok: false, error: 'Check for a new version first.' };
      taking ||= fetchIt(known).finally(() => { taking = null; });
      return taking;
    },
    /** What has come so far is thrown away. */
    async stop() {
      if (!taking) return;
      leaving?.abort();
      await taking;
    },
    /** Opened only when you ask, and only if it is still the file that was verified. */
    async open() {
      if (!file) return { ok: false, error: 'Check for a new version first.' };
      opening ||= openIt(file).finally(() => { opening = null; });
      return opening;
    },
    show() {
      if (file) showItem(file.filePath);
    },
  };
}
