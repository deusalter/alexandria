import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, atomicWriteFile, safeResolve, wordCount } from './fs-atomic.mjs';
import { importEpubFile } from './epub.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ARCHIVE = path.resolve(__dirname, '..', 'dev-archive');
const USER_AGENT = 'AlexandriaBookFetcher/1.0';

const BOOKS = [
  { slug: 'moby-dick', label: 'Moby-Dick (Melville)', ids: [2701], required: true },
  { slug: 'walden', label: 'Walden (Thoreau)', ids: [205] },
  { slug: 'emerson-essays', label: "Emerson's Essays", ids: [16643, 2944] },
  { slug: 'frankenstein', label: 'Frankenstein (Shelley)', ids: [84] },
  { slug: 'leaves-of-grass', label: 'Leaves of Grass (Whitman)', ids: [1322] },
  { slug: 'divine-comedy', label: 'Divine Comedy (Dante / Longfellow)', ids: [1004, 1001] },
  { slug: 'origin-of-species', label: 'On the Origin of Species (Darwin)', ids: [1228] },
  { slug: 'heart-of-darkness', label: 'Heart of Darkness (Conrad)', ids: [219] },
  { slug: 'urn-burial', label: 'Hydriotaphia / Urn-Burial (Browne)', ids: [586] },
  { slug: 'phaedrus', label: 'Phaedrus (Plato) / Confessions', ids: [1636, 3296] },
];

function parseArgs(argv) {
  let archiveDir = DEFAULT_ARCHIVE;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--archive' && argv[i + 1]) {
      archiveDir = path.resolve(argv[i + 1]);
      i++;
    } else if (argv[i].startsWith('--archive=')) {
      archiveDir = path.resolve(argv[i].slice('--archive='.length));
    }
  }
  return { archiveDir };
}

function isZipBuffer(buf) {
  return buf && buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
}

async function downloadPgEpub(pgId) {
  const urls = [
    `https://www.gutenberg.org/ebooks/${pgId}.epub.noimages`,
    `https://www.gutenberg.org/ebooks/${pgId}.epub3.images`,
    `https://www.gutenberg.org/cache/epub/${pgId}/pg${pgId}.epub`,
  ];

  let lastErr = null;
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45000);
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/epub+zip, */*' },
          redirect: 'follow',
          signal: controller.signal,
        });
        if (!res.ok) {
          lastErr = new Error(`HTTP ${res.status} from ${url}`);
          continue;
        }
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        if (!isZipBuffer(buf)) {
          lastErr = new Error(`Non-ZIP response (${buf.length} bytes) from ${url}`);
          continue;
        }
        return { buf, url };
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to download PG #${pgId}`);
}

async function ensureBookInInbox(inboxDir, book) {
  const destPath = path.join(inboxDir, `${book.slug}.epub`);
  try {
    const st = await fs.stat(destPath);
    if (st.isFile() && st.size > 0) {
      return { destPath, downloaded: false, bytes: st.size, source: 'cached' };
    }
  } catch {
    // not present yet
  }

  let lastErr = null;
  for (const pgId of book.ids) {
    try {
      process.stdout.write(`  Downloading ${book.label} (PG ${pgId})... `);
      const { buf, url } = await downloadPgEpub(pgId);
      await atomicWriteFile(destPath, buf);
      process.stdout.write(`${Math.round(buf.length / 1024)} KB\n`);
      return { destPath, downloaded: true, bytes: buf.length, source: url };
    } catch (err) {
      process.stdout.write(`failed (${err.message})\n`);
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Could not fetch ${book.label}`);
}

async function summarizeImportedWork(archiveDir, workId) {
  const textDir = safeResolve(archiveDir, 'books', workId, 'text');
  const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
  let totalBlocks = 0;
  let totalWords = 0;
  let totalFootnotes = 0;
  for (const f of files) {
    const raw = await fs.readFile(path.join(textDir, f), 'utf8');
    const data = JSON.parse(raw);
    const blocks = data.blocks || [];
    const footnotes = data.footnotes || [];
    totalBlocks += blocks.length;
    totalFootnotes += footnotes.length;
    totalWords +=
      typeof data.words === 'number'
        ? data.words
        : blocks.reduce((s, b) => s + wordCount(b.text), 0);
  }
  return { chapters: files.length, blocks: totalBlocks, footnotes: totalFootnotes, words: totalWords };
}

function padRight(str, len) {
  const s = String(str);
  return s.length >= len ? s.slice(0, len - 1) + '…' : s + ' '.repeat(len - s.length);
}

function padLeft(str, len) {
  const s = String(str);
  return s.length >= len ? s : ' '.repeat(len - s.length) + s;
}

async function main() {
  const { archiveDir } = parseArgs(process.argv.slice(2));
  const inboxDir = safeResolve(archiveDir, 'inbox');
  await ensureDir(inboxDir);

  console.log(`Alexandria book fetcher`);
  console.log(`Archive: ${archiveDir}\n`);

  const results = [];
  const failures = [];

  for (const book of BOOKS) {
    try {
      const dl = await ensureBookInInbox(inboxDir, book);
      const relInboxPath = path.join('inbox', `${book.slug}.epub`);
      const { work, texts } = await importEpubFile(archiveDir, relInboxPath);
      const stats = await summarizeImportedWork(archiveDir, work.id);
      results.push({
        workId: work.id,
        title: work.short || work.title,
        author: work.author,
        chapters: texts.length,
        blocks: stats.blocks,
        footnotes: stats.footnotes,
        words: stats.words,
        cached: !dl.downloaded,
      });
    } catch (err) {
      failures.push({ label: book.label, error: err.message });
      if (book.required) {
        console.error(`ERROR: Required book ${book.label} failed: ${err.message}`);
        process.exitCode = 1;
      } else {
        console.warn(`  Skipping ${book.label}: ${err.message}`);
      }
    }
  }

  console.log('\nImported books:');
  const header = [
    padRight('Work ID', 28),
    padRight('Title', 30),
    padRight('Author', 22),
    padLeft('Ch.', 5),
    padLeft('Blocks', 8),
    padLeft('FNs', 5),
    padLeft('Words', 9),
  ].join('  ');
  console.log(header);
  console.log('-'.repeat(header.length));

  let sumCh = 0;
  let sumBlk = 0;
  let sumWords = 0;
  for (const r of results) {
    sumCh += r.chapters;
    sumBlk += r.blocks;
    sumWords += r.words;
    console.log(
      [
        padRight(r.workId, 28),
        padRight(r.title, 30),
        padRight(r.author, 22),
        padLeft(r.chapters, 5),
        padLeft(r.blocks, 8),
        padLeft(r.footnotes, 5),
        padLeft(r.words.toLocaleString('en-US'), 9),
      ].join('  ')
    );
  }
  console.log('-'.repeat(header.length));
  console.log(
    `Total: ${results.length} books, ${sumCh} chapters, ${sumBlk} blocks, ${sumWords.toLocaleString('en-US')} words`
  );

  if (failures.length) {
    console.log(`\nFailed (${failures.length}):`);
    for (const f of failures) console.log(`  - ${f.label}: ${f.error}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
