#!/usr/bin/env node
// Checks that the five graph pages and graph-looks.js contain no leftover sample persona
// names, place names, sample motifs, third-person "she/her/hers" pronouns, or dead LIVE flags.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const GRAPHS_DIR = path.join(APP_DIR, 'ui', 'graphs');
const LOOKS_FILE = path.join(APP_DIR, 'ui', 'js', 'graph-looks.js');
const EXT_RE = /\.(js|html|json)$/i;

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function collectFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await collectFiles(full));
    else if (e.isFile() && EXT_RE.test(e.name)) out.push(full);
  }
  return out;
}

const RULES = [
  { name: 'sample persona (Ines / Varley)', re: /\b(Ines|Varley)\b/gi },
  { name: 'sample place (Leith / Firth)', re: /\b(Leith|Firth)\b/gi },
  { name: 'sample place (Forth)', re: /\bForth\b/g },
  { name: 'sample motif (Whiteness)', re: /\bWhiteness\b/gi },
  { name: 'third-person pronoun (she/her/hers)', re: /\b(she|her|hers)\b/gi },
  { name: 'the person called the owner', re: /\bThe owner\b|'the owner'/g },
  { name: 'dead LIVE flag', re: /\b(IS_LIVE|isLive|LIVE)\b/g },
];

// The list of English stop words in planet/js/agents.js has the word "her" in it.
function sanitizeLine(relPath, line) {
  let s = line;
  if (relPath === 'ui/graphs/planet/js/agents.js' && /^\s*const STOP = new Set\(/.test(s)) {
    s = s.replace(/\bher\b/, '');
  }
  return s;
}

const files = [...(await collectFiles(GRAPHS_DIR)).sort(), LOOKS_FILE];

await check('found graph files and graph-looks.js', async () => {
  if (files.length < 10) throw new Error(`expected at least 10 files, found ${files.length}`);
});

for (const rule of RULES) {
  await check(`no ${rule.name}`, async () => {
    const hits = [];
    for (const file of files) {
      const rel = path.relative(APP_DIR, file).replace(/\\/g, '/');
      const text = await fs.readFile(file, 'utf8');
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const cleaned = sanitizeLine(rel, lines[i]);
        rule.re.lastIndex = 0;
        const m = rule.re.exec(cleaned);
        if (m) hits.push(`${rel}:${i + 1} (${m[0]}): ${lines[i].trim().slice(0, 100)}`);
      }
    }
    if (hits.length) throw new Error(`${hits.length} match(es): ${hits.slice(0, 8).join(' | ')}`);
  });
}

await check('A mask that keeps too much, or too little, is refused with the reason', async () => {
  const { graphLooks } = await import('../ui/js/graph-looks.js');
  const mask = keep => graphLooks.validateList('pixelfield', [{ verb: 'mask', target: { all: true }, params: { keep } }]).refused[0]?.reason || '';
  if (!/below/.test(mask(0.05))) throw new Error(mask(0.05));
  if (!/above/.test(mask(1.4)) || /below/.test(mask(1.4))) throw new Error(mask(1.4));
  if (/keep/i.test(mask(0.5))) throw new Error(mask(0.5));
});

await check('A direction that names a note of yours is refused, whatever it asks', async () => {
  const { graphLooks } = await import('../ui/js/graph-looks.js');
  const note = 'note:Navigation/Soundings.md';
  for (const d of [{ verb: 'frame', target: { record: note } }, { verb: 'tour', params: { stops: [{ record: note }] } }, { verb: 'fold', target: { motifs: ['note-folder:Navigation'] } }]) {
    const { ok, refused } = graphLooks.validateList('planet', [d]);
    if (ok || !/your notes/i.test(refused[0].reason)) throw new Error(JSON.stringify([d, refused]));
  }
  if (!graphLooks.validateList('planet', [{ verb: 'frame', target: { record: 't-walden-3' } }]).ok) throw new Error('a book is refused too');
});

console.log(`graph-language: ${failed ? 'FAILED' : 'ok'} (failed: ${failed})`);
process.exit(failed ? 1 : 0);
