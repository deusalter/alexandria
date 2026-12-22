// Fixture wrapper around `app/scripts/generate-vault.mjs` that writes a deterministic
// synthetic Obsidian vault (default: 1,750 notes, 6 folders deep, 135 notes over 10k words)
// into a temporary folder and prints its JSON summary when run directly.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSyntheticVault, DEFAULTS, parseCliArgs } from '../../scripts/generate-vault.mjs';

export { generateSyntheticVault, DEFAULTS, parseCliArgs };

/**
 * Create a synthetic vault in a fresh temporary directory and return `{ dir, summary, cleanup }`.
 * Cleans up the temporary directory automatically if generation fails.
 */
export async function createTempSyntheticVault(options = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-synthetic-vault-'));
  try {
    const summary = await generateSyntheticVault(dir, options);
    return {
      dir,
      summary,
      cleanup: () => fsp.rm(dir, { recursive: true, force: true }),
    };
  } catch (err) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]);
  const b = path.resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectEntry()) {
  try {
    const { out, options, help } = parseCliArgs(process.argv.slice(2));
    if (help) {
      console.log('Usage: node tests/fixtures/generate-vault.mjs [--out <dir>] [--notes 1750] [--long-notes 135] [--long-note-min-words 10000] [--txt 620] [--target-words 8200000] [--seed 42] [--force]');
      process.exit(0);
    }
    const targetDir = out
      ? path.resolve(out)
      : await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-synthetic-vault-'));
    const summary = await generateSyntheticVault(targetDir, options);
    console.log(JSON.stringify(summary));
  } catch (err) {
    console.error(err?.message || String(err));
    process.exit(1);
  }
}
