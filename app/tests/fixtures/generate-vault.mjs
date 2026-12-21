// Fixture wrapper around `app/scripts/generate-vault.mjs` that writes a deterministic
// synthetic Obsidian vault (default: 1,750 notes, 6 folders deep, 135 notes over 10k words)
// into a temporary folder and prints its JSON summary when run directly.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSyntheticVault } from '../../scripts/generate-vault.mjs';

export { generateSyntheticVault };

/**
 * Create a synthetic vault in a fresh temporary directory and return `{ dir, summary, cleanup }`.
 */
export async function createTempSyntheticVault(options = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-synthetic-vault-'));
  const summary = await generateSyntheticVault(dir, options);
  return {
    dir,
    summary,
    cleanup: () => fsp.rm(dir, { recursive: true, force: true }),
  };
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]);
  const b = path.resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectEntry()) {
  const args = process.argv.slice(2);
  let outDir = null;
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out' && args[i + 1]) outDir = args[++i];
    else if (a === '--notes' && args[i + 1]) opts.notes = Number(args[++i]);
    else if (a === '--long-notes' && args[i + 1]) opts.longNotes = Number(args[++i]);
    else if (a === '--txt' && args[i + 1]) opts.txtFiles = Number(args[++i]);
    else if (a === '--target-words' && args[i + 1]) opts.targetWords = Number(args[++i]);
    else if (a === '--seed' && args[i + 1]) opts.seed = Number(args[++i]);
  }
  const targetDir = outDir
    ? path.resolve(outDir)
    : await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-synthetic-vault-'));
  const summary = await generateSyntheticVault(targetDir, opts);
  console.log(JSON.stringify(summary));
}
