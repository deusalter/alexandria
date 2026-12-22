#!/usr/bin/env node
// Writes ui/THIRD-PARTY-LICENSES.txt: the notices for everything Alexandria ships that somebody
// else made. Each one is read from the thing itself (the package, the vendored folder, the font
// file), so nothing here is typed from memory. Every build runs it (desktop/before-pack.cjs);
// from a source checkout run: npm run licences
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LICENCES_FILE = path.join(APP_DIR, 'ui', 'THIRD-PARTY-LICENSES.txt');

const read = (file) => fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const inApp = (...parts) => path.join(APP_DIR, ...parts);
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function licenceFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name))) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...licenceFiles(full));
    else if (/^(licen[cs]e|copying|notice)/i.test(entry.name)) found.push(full);
  }
  return found;
}

const MIT_TERMS = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Every package the app depends on at run time, whether or not all of its files are packed. */
export function programs() {
  const lock = readJson(inApp('package-lock.json'));
  const out = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    // Builds of one package for one system (those with `os` or `cpu`) share its licence, and
    // listing them would make this file differ between machines.
    if (!key || entry.dev || entry.os || entry.cpu) continue;
    const dir = inApp(key);
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const pkg = readJson(path.join(dir, 'package.json'));
    const licence = pkg.license || entry.license;
    const files = licenceFiles(dir);
    let text = files.map((f) => `--- ${path.relative(dir, f).split(path.sep).join('/')} ---\n\n${read(f)}`).join('\n\n');
    if (!text) {
      if (licence !== 'MIT') throw new Error(`${name} (${licence}) has no licence file: add its notice to scripts/licences.mjs`);
      const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
      text = `This package publishes no licence file. Its package.json says it is under the MIT licence${author ? `, by ${author}` : ''}.\n\n${MIT_TERMS}`;
    }
    out.push({ name, version: entry.version, licence, text });
  }
  return out.sort((a, b) => byName(`${a.name} ${a.version}`, `${b.name} ${b.version}`));
}

// Drawn for this project in its design rounds, so there is nobody else to credit.
const OUR_OWN = new Set(['ornament']);

/** Code copied into ui/vendor: a folder with its licence file, or one file with it at the top. */
export function vendored() {
  const root = inApp('ui', 'vendor');
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => !OUR_OWN.has(e.name)).sort((a, b) => byName(a.name, b.name)).map((entry) => {
    const full = path.join(root, entry.name);
    let text = '';
    if (entry.isDirectory()) text = licenceFiles(full).map(read).join('\n\n');
    else {
      const header = read(full).match(/^\/\*[\s\S]*?\*\//)?.[0] || '';
      if (/permission|licen[cs]e/i.test(header)) text = header;
    }
    if (!text) throw new Error(`ui/vendor/${entry.name} has no licence: add its LICENSE file beside it`);
    return { name: entry.name, text };
  });
}

// ---------- fonts: their own name tables ----------
const WOFF2_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

/** The `name` table of a TTF, OTF or WOFF2 file. */
function nameTable(buf) {
  if (buf.toString('latin1', 0, 4) !== 'wOF2') {
    for (let i = 0; i < buf.readUInt16BE(4); i++) {
      const o = 12 + i * 16;
      if (buf.toString('latin1', o, o + 4) === 'name') return buf.subarray(buf.readUInt32BE(o + 8), buf.readUInt32BE(o + 8) + buf.readUInt32BE(o + 12));
    }
    return null;
  }
  let p = 48;
  const base128 = () => {
    let value = 0;
    for (;;) {
      const byte = buf[p++];
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
  };
  const tables = [];
  for (let i = 0; i < buf.readUInt16BE(12); i++) {
    const flags = buf[p++];
    let tag = WOFF2_TAGS[flags & 63];
    if ((flags & 63) === 63) {
      tag = buf.toString('latin1', p, p + 4);
      p += 4;
    }
    const length = base128();
    const version = flags >> 6;
    const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
    tables.push({ tag, length: transformed ? base128() : length });
  }
  const data = zlib.brotliDecompressSync(buf.subarray(p, p + buf.readUInt32BE(20)));
  let offset = 0;
  for (const table of tables) {
    if (table.tag === 'name') return data.subarray(offset, offset + table.length);
    offset += table.length;
  }
  return null;
}

/** Name id to string, preferring the Windows (UTF-16) records. */
function fontNames(file) {
  const table = nameTable(fs.readFileSync(file));
  const names = {};
  if (!table) return names;
  const strings = table.readUInt16BE(4);
  for (let i = 0; i < table.readUInt16BE(2); i++) {
    const r = 6 + i * 12;
    const platform = table.readUInt16BE(r);
    const id = table.readUInt16BE(r + 6);
    const start = strings + table.readUInt16BE(r + 10);
    const raw = table.subarray(start, start + table.readUInt16BE(r + 8));
    const value = platform === 1 ? raw.toString('latin1') : Buffer.from(raw).swap16().toString('utf16le');
    if (!(id in names) || platform === 3) names[id] = value.trim();
  }
  return names;
}

export function fonts() {
  const root = inApp('ui', 'fonts');
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => byName(a.name, b.name)).map((entry) => {
    const copyrights = new Set();
    const licences = new Set();
    for (const file of fs.readdirSync(path.join(root, entry.name)).sort(byName)) {
      if (!/\.(ttf|otf|woff2)$/i.test(file)) continue;
      const names = fontNames(path.join(root, entry.name, file));
      const terms = `${names[13] || ''} ${names[14] || ''}`;
      if (/apache/i.test(terms)) licences.add('Apache-2.0');
      else if (/open ?font|\bOFL\b|scripts\.sil\.org|openfontlicense/i.test(terms)) licences.add('OFL-1.1');
      if (names[0]) copyrights.add(names[0].replace(/\s+/g, ' '));
    }
    if (licences.size !== 1 || !copyrights.size) throw new Error(`ui/fonts/${entry.name}: cannot tell its licence from the files: add it by hand in scripts/licences.mjs`);
    return { name: entry.name, licence: [...licences][0], copyrights: [...copyrights] };
  });
}

export function starterBooks() {
  return Object.values(readJson(inApp('starter-library', 'library.json')))
    .map((b) => `${b.title}, ${b.author}${b.translator ? `, translated by ${b.translator}` : ''}`)
    .sort(byName);
}

export function buildLicences() {
  const electron = readJson(inApp('package-lock.json')).packages['node_modules/electron'].version;
  const rule = '='.repeat(100);
  const part = (title) => `${rule}\n${title}\n${rule}`;
  const out = [
    'Alexandria is built from other people’s work as well as its own. These are their notices.',
    part('ELECTRON, CHROMIUM AND NODE.JS'),
    `Alexandria runs on Electron ${electron}, which contains Chromium, Node.js and V8. Their many notices are in
LICENSES.chromium.html: beside the program on Windows, and in Alexandria.app/Contents/Resources on a Mac.`,
    read(inApp('node_modules', 'electron', 'LICENSE')),
    part('PROGRAMS'),
  ];
  for (const p of programs()) out.push(`${'-'.repeat(100)}\n${p.name} ${p.version} (${p.licence})\n\n${p.text}`);
  out.push(part('CODE COPIED INTO THE INTERFACE'));
  for (const v of vendored()) out.push(`${'-'.repeat(100)}\n${v.name}\n\n${v.text}`);

  // The build fetches a word-vector model from the moment this script exists, and ships it.
  const models = inApp('models', 'LICENSE');
  if (fs.existsSync(models)) out.push(part('WORD VECTORS'), read(models));
  else if (fs.existsSync(inApp('scripts', 'fetch-vector-model.mjs'))) throw new Error('the word-vector model has no licence: add app/models/LICENSE');

  out.push(part('FONTS'));
  const families = fonts();
  out.push(families.map((f) => `${f.name} (${f.licence})\n${f.copyrights.map((c) => `  ${c}`).join('\n')}`).join('\n\n'));

  out.push(part('BOOKS THAT COME WITH THE APP'));
  out.push(`Each is a Project Gutenberg edition, in the public domain in the USA, and carries Project Gutenberg’s
licence inside the book.\n\n${starterBooks().map((b) => `  ${b}`).join('\n')}`);

  out.push(part('SIL OPEN FONT LICENSE 1.1'), read(inApp('scripts', 'licence-texts', 'OFL-1.1.txt')));
  out.push(part('APACHE LICENSE 2.0'), read(inApp('scripts', 'licence-texts', 'Apache-2.0.txt')));
  return `${out.join('\n\n')}\n`;
}

export function writeLicences() {
  const text = buildLicences();
  fs.writeFileSync(LICENCES_FILE, text);
  console.log(`${path.relative(APP_DIR, LICENCES_FILE)}: ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeLicences();
