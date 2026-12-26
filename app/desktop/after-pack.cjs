'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const KEEP_LOCALES = new Set(['en-US.pak', 'en-GB.pak']);

/**
 * Strip unused Chromium UI locale .pak files from the packaged app to cut ~25 MB on disk
 * and reduce installer download size. Spellcheck dictionaries are managed separately.
 */
exports.default = async function afterPack(context) {
  await hasWordVectors(context);
  await hasSentenceModel(context);
  trimLocales(context);
  adHocSignMac(context);
};

/**
 * Packing changes Electron's bundle, so the signature it shipped with no longer matches, and
 * without a certificate electron-builder does not sign again. Apple silicon then calls the app
 * "damaged" and offers no way to open it. An ad-hoc signature needs no certificate and makes the
 * bundle whole. With a certificate, electron-builder signs after this and replaces it.
 */
function adHocSignMac(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.platform !== 'darwin') {
    console.warn('[afterPack] not on a Mac: this app is NOT signed and Apple silicon will call it damaged');
    return;
  }
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  console.log(`[afterPack] ad-hoc signed ${path.basename(app)}`);
}

const modelIn = (context, name) => path.join(...(context.electronPlatformName === 'darwin'
  ? [context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources']
  : [context.appOutDir, 'resources']), 'models', name);

/** Without this file searching by meaning is off. The app says so, but nobody should be given an app like that. */
async function hasWordVectors(context, expected) {
  const { MODEL_SPEC } = await import('../server/vectors-fetch.mjs');
  const { parseStaticVectorTable } = await import('../server/vectors.mjs');
  let found = null;
  try {
    found = parseStaticVectorTable(fs.readFileSync(modelIn(context, `${MODEL_SPEC.id}.alxvec`))).sha256;
  } catch { /* missing, or not whole */ }
  if (found !== (expected || MODEL_SPEC.expectedPackedSha256)) throw new Error('The word vectors are missing from the package, or are not the right ones: run "npm run prepare:vectors", then pack again.');
}

/** Without this one what stands near your words is found by the words alone. */
async function hasSentenceModel(context, expected) {
  const { SENTENCE_SPEC } = await import('../server/sentences-fetch.mjs');
  let found = null;
  try {
    found = crypto.createHash('sha256').update(fs.readFileSync(modelIn(context, `${SENTENCE_SPEC.id}.alxsen`))).digest('hex');
  } catch { /* missing */ }
  if (found !== (expected || SENTENCE_SPEC.expectedSha256)) throw new Error('The sentence model is missing from the package, or is not the right one: run "npm run prepare:vectors", then pack again.');
}
exports.hasWordVectors = hasWordVectors;
exports.hasSentenceModel = hasSentenceModel;
exports.trimLocales = trimLocales;

function trimLocales(context) {
  const localesDir = path.join(context.appOutDir, 'locales');
  if (!fs.existsSync(localesDir)) return;

  let removed = 0;
  let savedBytes = 0;
  for (const entry of fs.readdirSync(localesDir)) {
    if (!entry.endsWith('.pak') || KEEP_LOCALES.has(entry)) continue;
    const full = path.join(localesDir, entry);
    try {
      const stat = fs.statSync(full);
      fs.unlinkSync(full);
      removed++;
      savedBytes += stat.size;
    } catch {
      // Ignore locked files.
    }
  }

  if (removed > 0) {
    const mb = (savedBytes / (1024 * 1024)).toFixed(1);
    console.log(`[afterPack] trimmed ${removed} unused Chromium locale packs (${mb} MB)`);
  }
}
