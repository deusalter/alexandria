// Seed an Alexandria archive with either the ten public-domain starter EPUBs (default)
// or a fast, deterministic synthetic library of any size (--books <N>).
//
// Usage:
//   node scripts/seed.mjs [--archive <folder>] [--force]
//   node scripts/seed.mjs --books <N> [--archive <folder>] [--seed <int>]
//                         [--chapters <N>] [--notes <N>] [--manuscripts <N>]
//                         [--memories <N>] [--force]

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { importEpubFile } from '../server/epub.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { generateSyntheticArchive } from './seed-generator.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const USAGE = `Usage:
  node scripts/seed.mjs [--archive <folder>] [--force]
  node scripts/seed.mjs --books <N> [--archive <folder>] [--seed <int>]
                        [--chapters <N>] [--notes <N>] [--manuscripts <N>]
                        [--memories <N>] [--force]

Options:
  --archive <folder>   Target archive directory (default: app/dev-archive)
  --books <N>          Generate N deterministic synthetic books (0 or more)
  --seed <int>         Deterministic PRNG seed (default: 1)
  --chapters <N>       Override chapters per generated book (1 or more)
  --notes <N>          Override annotations count (0 or more)
  --manuscripts <N>    Override manuscripts count (0 or more)
  --memories <N>       Override memory entries count (0 or more)
  --force              Overwrite or top up an archive that already has books
  --help, -h           Show this help text`;

function parseStrictInt(raw, flagName, { min, max }) {
  const s = String(raw ?? '').trim();
  if (!/^[+-]?\d+$/.test(s)) {
    throw new Error(`${flagName} must be an integer (got "${raw}").`);
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`${flagName} is out of range (got "${raw}").`);
  }
  if (n < min) {
    const req = min === 0 ? 'a non-negative integer' : `an integer of at least ${min}`;
    throw new Error(`${flagName} must be ${req} (got "${raw}").`);
  }
  if (max !== undefined && n > max) {
    throw new Error(`${flagName} must be at most ${max} (got "${raw}").`);
  }
  return n;
}

export function parseSeedArgs(argv, defaultArchive = path.join(APP, 'dev-archive')) {
  const opts = {
    archive: path.resolve(defaultArchive),
    books: null,
    seed: 1,
    chapters: null,
    notes: null,
    manuscripts: null,
    memories: null,
    force: false,
    help: false,
  };

  const valueFlags = new Set([
    '--archive',
    '--books',
    '--seed',
    '--chapters',
    '--notes',
    '--manuscripts',
    '--memories',
  ]);

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      opts.help = true;
      continue;
    }
    if (token === '--force') {
      opts.force = true;
      continue;
    }

    let flag = token;
    let rawVal = null;
    let hasInlineVal = false;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0 && token.startsWith('--')) {
      flag = token.slice(0, eqIdx);
      rawVal = token.slice(eqIdx + 1);
      hasInlineVal = true;
    }

    if (!valueFlags.has(flag)) {
      throw new Error(`Unknown argument: ${token}. Run with --help to see available options.`);
    }

    if (!hasInlineVal) {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${flag}.`);
      }
      const next = argv[i + 1];
      if (next.startsWith('--')) {
        throw new Error(`Missing value for ${flag}.`);
      }
      rawVal = next;
      i += 1;
    }

    if (flag === '--archive') {
      if (!String(rawVal).trim()) {
        throw new Error('--archive must be a non-empty folder path.');
      }
      opts.archive = path.resolve(rawVal);
    } else if (flag === '--books') {
      opts.books = parseStrictInt(rawVal, '--books', { min: 0, max: 100000 });
    } else if (flag === '--seed') {
      opts.seed = parseStrictInt(rawVal, '--seed', { min: -2147483648, max: 2147483647 });
    } else if (flag === '--chapters') {
      opts.chapters = parseStrictInt(rawVal, '--chapters', { min: 1, max: 500 });
    } else if (flag === '--notes') {
      opts.notes = parseStrictInt(rawVal, '--notes', { min: 0, max: 100000 });
    } else if (flag === '--manuscripts') {
      opts.manuscripts = parseStrictInt(rawVal, '--manuscripts', { min: 0, max: 5000 });
    } else if (flag === '--memories') {
      opts.memories = parseStrictInt(rawVal, '--memories', { min: 0, max: 50000 });
    }
  }

  if (
    !opts.help &&
    opts.books === null &&
    (opts.chapters !== null || opts.notes !== null || opts.manuscripts !== null || opts.memories !== null)
  ) {
    throw new Error('Use --books <N> when specifying --chapters, --notes, --manuscripts, or --memories.');
  }

  return opts;
}

async function seedStarterLibrary(archive, force) {
  await ensureArchiveLayout(archive);
  const have = await fs.readdir(path.join(archive, 'books')).catch(() => []);
  if (have.length && !force) {
    console.log(`${archive} already has ${have.length} books; nothing to do.`);
    return { skipped: true, existing: have.length };
  }

  const shelf = path.join(APP, 'starter-library');
  // Dates and short titles the files themselves get wrong or leave out.
  const corrections = JSON.parse(await fs.readFile(path.join(shelf, 'library.json'), 'utf8'));
  const inbox = path.join(archive, 'inbox');
  await fs.mkdir(inbox, { recursive: true });
  let imported = 0;
  for (const f of (await fs.readdir(shelf)).filter((n) => n.endsWith('.epub')).sort()) {
    await fs.copyFile(path.join(shelf, f), path.join(inbox, f));
    const { work, texts } = await importEpubFile(archive, path.join('inbox', f));
    const metaPath = path.join(archive, 'books', work.id, 'meta.json');
    const meta = { ...JSON.parse(await fs.readFile(metaPath, 'utf8')), ...corrections[f] };
    await atomicWriteJson(metaPath, meta);
    console.log(`${meta.short || meta.title}: ${texts.length} chapters`);
    imported += 1;
  }
  return { skipped: false, imported };
}

export async function runSeed(argv = process.argv.slice(2)) {
  const opts = parseSeedArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return { help: true };
  }

  if (opts.books === null) {
    return seedStarterLibrary(opts.archive, opts.force);
  }

  await ensureArchiveLayout(opts.archive);
  const entries = await fs.readdir(path.join(opts.archive, 'books'), { withFileTypes: true }).catch(() => []);
  const have = entries.filter((e) => e.isDirectory());
  if (have.length > 0 && !opts.force) {
    console.log(`${opts.archive} already has ${have.length} books; nothing to do (pass --force to overwrite or top up).`);
    return { skipped: true, existing: have.length };
  }

  const res = await generateSyntheticArchive({
    archiveDir: opts.archive,
    books: opts.books,
    seed: opts.seed,
    chapters: opts.chapters,
    notes: opts.notes,
    manuscripts: opts.manuscripts,
    memories: opts.memories,
  });

  const c = res.counts;
  console.log(
    `Seeded ${c.works} books (${c.texts} chapters), ${c.annotations} notes, ${c.manuscripts} manuscripts, ${c.memory} memories into ${res.archive} (seed ${res.seed}) in ${res.elapsedMs}ms.`
  );
  return res;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    await runSeed(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
}
