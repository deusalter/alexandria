// Fill an archive with the ten public-domain starter books. Books already there are left alone.
//   node scripts/seed.mjs [--archive <folder>]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { importEpubFile } from '../server/epub.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--archive');
const archive = path.resolve(i > 0 ? process.argv[i + 1] : path.join(APP, 'dev-archive'));

await ensureArchiveLayout(archive);
const have = await fs.readdir(path.join(archive, 'books')).catch(() => []);
if (have.length) {
  console.log(`${archive} already has ${have.length} books; nothing to do.`);
} else {
  const shelf = path.join(APP, 'starter-library');
  // Dates and short titles the files themselves get wrong or leave out.
  const corrections = JSON.parse(await fs.readFile(path.join(shelf, 'library.json'), 'utf8'));
  const inbox = path.join(archive, 'inbox');
  await fs.mkdir(inbox, { recursive: true });
  for (const f of (await fs.readdir(shelf)).filter((n) => n.endsWith('.epub')).sort()) {
    await fs.copyFile(path.join(shelf, f), path.join(inbox, f));
    const { work, texts } = await importEpubFile(archive, path.join('inbox', f));
    const metaPath = path.join(archive, 'books', work.id, 'meta.json');
    const meta = { ...JSON.parse(await fs.readFile(metaPath, 'utf8')), ...corrections[f] };
    await atomicWriteJson(metaPath, meta);
    console.log(`${meta.short || meta.title}: ${texts.length} chapters`);
  }
}
