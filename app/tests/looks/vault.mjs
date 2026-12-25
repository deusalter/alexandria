// The vault with one of everything, moved in as you would move yours in. For look-on-github.mjs, from app/:
//   human-memory/n/Marks/Words.md human-memory/n/Marks/Callouts.md empty 1280x2400 do=tests/looks/vault.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importObsidianVault } from '../../server/notes/obsidian.mjs';
import { writeVault } from '../fixtures/vault-of-everything.mjs';

export async function prepare(dir) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-everything-'));
  try { const r = await importObsidianVault(dir, { vaultPath: writeVault(vault) }); if (r.errors.length || r.skipped.length) console.log(JSON.stringify([r.errors, r.skipped])); } finally { fs.rmSync(vault, { recursive: true, force: true }); }
}
