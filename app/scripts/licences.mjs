#!/usr/bin/env node
// Writes the notices for everything Alexandria ships that somebody else made, twice over:
// ui/THIRD-PARTY-LICENSES.txt, the plain file beside the program, and the .json beside it, from
// which Settings → About lists the same parts. Each notice is read from the thing itself (the
// package, the vendored folder, the font file), so nothing here is typed from memory. Every build
// runs it (desktop/before-pack.cjs); from a source checkout run: npm run licences
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LICENCES_FILE = path.join(APP_DIR, 'ui', 'THIRD-PARTY-LICENSES.txt');
export const LICENCES_DATA = path.join(APP_DIR, 'ui', 'THIRD-PARTY-LICENSES.json');

const read = (file) => fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const inApp = (...parts) => path.join(APP_DIR, ...parts);
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// A licence, a NOTICE, or what a package says about other people's code inside it. A script may carry
// such a name too (a parser's "notices.js"): that is code, and no notice.
const NOTICE_FILE = /^(licen[cs]e|copying|notice|third[-_. ]?party)/i;
const CODE_FILE = /\.([cm]?[jt]sx?|map|json)$/i;

function licenceFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name))) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...licenceFiles(full));
    else if (NOTICE_FILE.test(entry.name) && !CODE_FILE.test(entry.name)) found.push(full);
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

// Packages known to publish no licence file. Any other that lacks one stops the build.
const NO_LICENCE_FILE = { '@nodable/entities': true };

/** Every package the app depends on at run time, whether or not all of its files are packed. */
export function programs() {
  const lock = readJson(inApp('package-lock.json'));
  const out = [];
  const leftOut = read(inApp('electron-builder.yml')).includes('"!node_modules/@napi-rs/**"');
  for (const [key, entry] of Object.entries(lock.packages)) {
    // Builds of one package for one system (those with `os` or `cpu`) share its licence, and
    // listing them would make this file differ between machines.
    if (!key || entry.dev || entry.os || entry.cpu) continue;
    const dir = inApp(key);
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (leftOut && name.startsWith('@napi-rs/')) continue;
    const pkg = readJson(path.join(dir, 'package.json'));
    const licence = pkg.license || entry.license;
    const files = licenceFiles(dir);
    // With several licence files (pdfjs has a dozen), each says which part of the package it is for.
    let text = files.map((f) => (files.length > 1 ? `${path.relative(dir, f).split(path.sep).join('/')}\n\n` : '') + read(f)).join('\n\n');
    if (!text) {
      if (!(name in NO_LICENCE_FILE) || licence !== 'MIT') throw new Error(`${name} (${licence}) has no licence file: add its notice to scripts/licences.mjs`);
      const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
      text = `This package publishes no licence file. Its package.json says it is under the MIT licence${author ? `, by ${author}` : ''}.\n\n${MIT_TERMS}`;
    }
    out.push({ name, version: entry.version, licence: files.length > 1 ? `${licence} and others` : licence, text });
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
  // Each family by the name the interface calls it.
  const families = new Map([...read(path.join(root, 'fonts.css')).matchAll(/font-family: "([^"]+)"[^}]*?url\("\/ui\/fonts\/([^/]+)\//g)].map((m) => [m[2], m[1]]));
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
    // Some subsetters omit name-table records. Keep the foundry's original notice alongside those files.
    for (const file of ['OFL.txt', 'LICENSE.md']) {
      const notice = path.join(root, entry.name, file);
      if (!fs.existsSync(notice)) continue;
      const [credit, terms] = read(notice).split(/This Font Software is licensed under the SIL Open Font License, Version 1\.1/i);
      if (terms && /^Copyright/i.test(credit)) { licences.add('OFL-1.1'); copyrights.clear(); copyrights.add(credit.trim()); }
    }
    if (licences.size !== 1 || !copyrights.size) throw new Error(`ui/fonts/${entry.name}: cannot tell its licence from the files: add it by hand in scripts/licences.mjs`);
    return { name: entry.name, family: families.get(entry.name) || entry.name, licence: [...licences][0], copyrights: [...copyrights] };
  });
}

export function starterBooks() {
  return Object.values(readJson(inApp('starter-library', 'library.json')))
    .map((b) => `${b.title}, ${b.author}${b.translator ? `, translated by ${b.translator}` : ''}`)
    .sort(byName);
}

const squeeze = (text) => text.replace(/\s+/g, ' ').trim();

function licenceOf(name, text) {
  const said = squeeze(text), all = [[/Permission is hereby granted, free of charge/, 'MIT'], [/Permission to use, copy, modify, and\/or distribute/, 'ISC'], [/Redistribution and use in source and binary forms/, 'BSD-3-Clause']].filter(([words]) => words.test(said)).map(([, id]) => id);
  if (all.length) return all.join(' AND ');
  throw new Error(`ui/vendor/${name}: name its licence in scripts/licences.mjs`);
}

const OF_ELECTRON = 'Alexandria runs on Electron, which contains Chromium, Node.js and V8. Their many notices are in LICENSES.chromium.html: beside the program on Windows, and in Alexandria.app/Contents/Resources on a Mac.';
const OF_BOOKS = 'Each is a Project Gutenberg edition, in the public domain in the USA, and carries Project Gutenberg’s licence inside the book.';
const VENDOR_NAMES = { 'hyph-utf8': 'Hyphenation patterns of hyph-utf8', codemirror: 'CodeMirror', temml: 'Temml', mermaid: 'Mermaid' };

/**
 * The built-in dictionaries, from the licence file that stands beside them: one part to each
 * second-level heading. Markdown's marks are taken off, since the notice is shown as text.
 */
export function dictionaries(markdown) {
  return markdown.split(/^## /m).slice(1).map((section) => {
    const [name, ...rest] = section.split('\n');
    const notice = rest.join('\n')
      .replace(/^\`{3}.*$/gm, '')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
      .replace(/<(https?:[^>]+)>/g, '$1')
      .replace(/\`/g, '')
      .trim();
    let licence = '';
    if (/WordNet licen[cs]e/i.test(notice)) licence = 'CC BY 4.0 and the WordNet licence';
    else if (/^Public domain\b/im.test(notice)) licence = 'public domain';
    else if (/for any and all use/i.test(notice)) licence = 'free for any use';
    if (!licence) throw new Error(`dictionary ${name.trim()}: name its licence in scripts/licences.mjs`);
    return { group: 'dictionary', name: name.trim(), licence, notice };
  });
}

/**
 * One entry a part. "@mermaid-js/…" at Mermaid's own version is Mermaid, and stands in its row with
 * whatever those packages say besides. Other packages that share a version and a notice word for word
 * share a row, named after the one without a scope. The others are named at the head of the notice.
 */
export function families(packages) {
  const named = new Map(packages.map((p) => [`${p.name} ${p.version}`, p]));
  const whole = (p) => named.get(`${/^@([^/]+?)(?:-js)?\//.exec(p.name)?.[1]} ${p.version}`) || p;
  const wholes = new Set(packages.filter((p) => whole(p) !== p).map(whole));
  const same = new Map();
  for (const p of packages) {
    const key = wholes.has(whole(p)) ? whole(p) : `${p.version}\n${p.licence}\n${squeeze(p.text)}`;
    same.set(key, [...(same.get(key) || []), p]);
  }
  return [...same.values()].map((members) => {
    const [head, ...rest] = [...members].sort((a, b) => a.name.startsWith('@') - b.name.startsWith('@') || a.name.length - b.name.length);
    rest.sort((a, b) => byName(a.name, b.name));
    const also = rest.length ? `Also ${rest.map((p) => p.name).join(', ')}.\n\n` : '';
    const said = new Set([squeeze(head.text)]);
    const besides = rest.filter((p) => !said.has(squeeze(p.text)) && said.add(squeeze(p.text))).map((p) => `\n\n${p.name}\n\n${p.text}`);
    const kinds = [...new Set(members.map((p) => p.licence.replace(/ and others$/, '')))].join(' and ');
    const others = members.some((p) => p.licence.endsWith(' and others'));
    return { group: 'program', name: head.name, version: head.version, licence: others ? `${kinds} and others` : kinds, notice: also + head.text + besides.join('') };
  });
}

/** Everything that ships, one entry a part. What a person knows stands first; the small parts follow by name. */
export function parts() {
  const electron = readJson(inApp('package-lock.json')).packages['node_modules/electron'].version;
  const out = [{ group: 'electron', name: 'Electron', version: electron, licence: 'MIT', notice: `${OF_ELECTRON}\n\n${read(inApp('node_modules', 'electron', 'LICENSE'))}` }];
  const packages = programs();
  out.push(...families(packages));
  for (const v of vendored()) {
    // A package that is also copied into the interface is listed once.
    if (packages.some((p) => p.name === v.name && squeeze(p.text).includes(squeeze(v.text)))) continue;
    const name = v.name.replace(/\.js$/, '');
    out.push({ group: 'copied', name: VENDOR_NAMES[name] || name, licence: licenceOf(v.name, v.text), notice: v.text });
  }
  // The build fetches a word-vector model from the moment this script exists, and ships it.
  const models = inApp('models', 'LICENSE');
  if (fs.existsSync(models)) out.push({ group: 'vectors', name: 'potion-base-8M word vectors', licence: 'MIT', notice: read(models) });
  else if (fs.existsSync(inApp('scripts', 'fetch-vector-model.mjs'))) throw new Error('the word-vector model has no licence: add app/models/LICENSE');
  out.push({ group: 'vectors', name: 'all-MiniLM-L6-v2 sentence model', licence: 'Apache-2.0 and MIT', notice: read(inApp('models', 'LICENSE-sentences')), terms: 'Apache-2.0' });
  const words = inApp('server', 'dictionary', 'LICENSES.md');
  if (fs.existsSync(words)) out.push(...dictionaries(read(words)));
  else if (fs.existsSync(inApp('server', 'dictionary', 'english.bin'))) throw new Error('the dictionary has no licence: add app/server/dictionary/LICENSES.md');
  for (const f of fonts()) out.push({ group: 'font', name: f.family, licence: f.licence, notice: f.copyrights.join('\n\n'), terms: f.licence, asIs: true });
  const books = starterBooks();
  out.push({ group: 'books', name: `${books.length} books from Project Gutenberg`, licence: 'public domain in the USA', notice: `${OF_BOOKS}\n\n${books.join('\n\n')}`, asIs: true });
  const rank = { electron: 0, font: 1, dictionary: 2, vectors: 2, books: 3, program: 4, copied: 4 };
  return out.sort((a, b) => rank[a.group] - rank[b.group] || a.name.localeCompare(b.name, 'en') || byName(a.version || '', b.version || ''));
}

/** The licence texts that many fonts share, kept once. */
export function sharedTerms() {
  return { 'OFL-1.1': read(inApp('scripts', 'licence-texts', 'OFL-1.1.txt')), 'Apache-2.0': read(inApp('scripts', 'licence-texts', 'Apache-2.0.txt')) };
}

export function buildLicences(list = parts()) {
  const rule = '='.repeat(72);
  const heading = (title) => `${rule}\n${title}\n${rule}`;
  const of = (group) => list.filter((p) => p.group === group);
  const set = (p) => `${'-'.repeat(72)}\n${p.name}${p.version ? ` ${p.version}` : ''} (${p.licence})\n\n${p.notice}`;
  const out = [
    'Alexandria is built from other people’s work as well as its own. These are their notices.',
    heading('ELECTRON, CHROMIUM AND NODE.JS'),
    ...of('electron').map(set),
    heading('PROGRAMS'),
    ...of('program').map(set),
    heading('CODE COPIED INTO THE INTERFACE'),
    ...of('copied').map(set),
    ...(of('dictionary').length ? [heading('DICTIONARIES'), ...of('dictionary').map(set)] : []),
    ...(of('vectors').length ? [heading('WORD VECTORS AND SENTENCE MODEL'), ...of('vectors').map(set)] : []),
    heading('FONTS'),
    of('font').map((p) => `${p.name} (${p.licence})\n${p.notice.split('\n\n').map((c) => `  ${c}`).join('\n')}`).join('\n\n'),
    heading('BOOKS THAT COME WITH THE APP'),
    ...of('books').map((p) => p.notice.split('\n\n').join('\n')),
  ];
  const terms = sharedTerms();
  out.push(heading('SIL OPEN FONT LICENSE 1.1'), terms['OFL-1.1'], heading('APACHE LICENSE 2.0'), terms['Apache-2.0']);
  return `${out.join('\n\n')}\n`;
}

export function writeLicences() {
  const list = parts();
  const text = buildLicences(list);
  fs.writeFileSync(LICENCES_FILE, text);
  fs.writeFileSync(LICENCES_DATA, JSON.stringify({ parts: list.map(({ group, ...part }) => part), terms: sharedTerms() }));
  console.log(`${path.relative(APP_DIR, LICENCES_FILE)}: ${list.length} parts, ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeLicences();
