'use strict';

const fs = require('node:fs');
const path = require('node:path');

const KEEP_LOCALES = new Set(['en-US.pak', 'en-GB.pak']);

/**
 * Strip unused Chromium UI locale .pak files from the packaged app to cut ~25 MB on disk
 * and reduce installer download size. Spellcheck dictionaries are managed separately.
 */
exports.default = async function afterPack(context) {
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
};
