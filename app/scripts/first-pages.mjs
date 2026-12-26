#!/usr/bin/env node
// Writes starter-library/first-pages.json: the page each of the ten classics opens at in a Reader that has no book yet. Run it when
// one of them, or how an EPUB is read, has changed; tests/starters.mjs says when. From app/: node scripts/first-pages.mjs
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addStarter, firstPage, listStarters } from '../server/starters.mjs';

/** Where each of them begins to be itself: after the contents, the prefaces and the introductions. */
export const BEGINS = { 'divine-comedy': '1', 'emerson-essays': '5', frankenstein: '1', 'heart-of-darkness': '1', 'leaves-of-grass': '2', 'moby-dick': '1', 'origin-of-species': 'pre-2', phaedrus: '2', 'urn-burial': '3', walden: '2' };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-first-pages-')), out = {};
  try {
    for (const { name } of await listStarters(dir)) {
      const { work } = await addStarter(dir, name), at = path.join(dir, 'books', work.id, 'text'), texts = await Promise.all((await fs.readdir(at)).map(async (f) => JSON.parse(await fs.readFile(path.join(at, f), 'utf8'))));
      out[name] = firstPage(texts.sort((a, b) => a.n - b.n), BEGINS[name]); console.log(name, out[name].map((t) => `${t.title}: ${t.blocks.length}`).join(', '));
    }
    await fs.writeFile(new URL('../starter-library/first-pages.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
