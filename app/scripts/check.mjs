// Fast static checks: every script parses and uses no name that nobody declares, local imports and exports resolve,
// fixed-path dynamic imports and workers exist, page/stylesheet assets exist,
// and nothing in the app reaches into the design prototypes.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire, isBuiltin } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const DEFAULT_APP = path.resolve(path.dirname(SELF), '..');

if (typeof vm.SourceTextModule !== 'function' && process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF)) {
  const res = spawnSync(
    process.execPath,
    ['--experimental-vm-modules', '--no-warnings', SELF, ...process.argv.slice(2)],
    { stdio: 'inherit' }
  );
  process.exit(res.status ?? 1);
}

const SKIP_DIRS = new Set(['node_modules', 'dev-archive', 'dist', 'stills', 'starter-library', 'fonts', 'vendor']);
const PDFJS_BUILD_ALLOWLIST = new Set(['pdf.min.mjs', 'pdf.worker.min.mjs']);
const PDFJS_SUBDIR_EXTS = {
  cmaps: new Set(['.bcmap']),
  standard_fonts: new Set(['.pfb', '.ttf', '.otf', '.woff', '.woff2']),
  wasm: new Set(['.wasm']),
};
// What the app opens with. A file under START_APART is fetched only when a screen wants it, unless named here.
const START_APART = /^ui\/(js\/places|reader|studio|desk|aloud|export|graphs|vendor)\//;
const START_ALSO = new Set(['ui/js/places/index.js', 'ui/js/places/graph.js', 'ui/reader/margin.js']);
const START_SHEETS = new Set(['fonts/fonts', ...['shell', 'scale', 'bar', 'pieces', 'places', 'scripts', 'notes', 'adding', 'ask', 'arrange', 'graph', 'mind', 'search', 'aloud'].map((name) => `css/${name}`)]);
const VIRTUAL_ROUTES = new Set(['/ui/_session.js', '/ui/_boot.js']);
const SKIP_URI_RE = /^(?:data:|https?:|mailto:|javascript:|blob:|#|\/\/)/i;

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function createCaseSafeFs(rootDir) {
  const root = path.resolve(rootDir);
  const dirCache = new Map();
  const statCache = new Map();
  const listDir = (dir) => {
    if (!dirCache.has(dir)) {
      try { dirCache.set(dir, new Set(fs.readdirSync(dir))); } catch { dirCache.set(dir, null); }
    }
    return dirCache.get(dir);
  };

  function isExistingFile(absPath) {
    const resolved = path.resolve(absPath);
    if (statCache.has(resolved)) return statCache.get(resolved);
    let ok = false;
    try {
      if (fs.statSync(resolved).isFile()) {
        // Verify exact casing of every path segment inside root on Windows/macOS.
        const rel = path.relative(root, resolved);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
          ok = true;
          let cur = root;
          for (const seg of rel.split(path.sep)) {
            if (!listDir(cur)?.has(seg)) { ok = false; break; }
            cur = path.join(cur, seg);
          }
        } else {
          ok = Boolean(listDir(path.dirname(resolved))?.has(path.basename(resolved)));
        }
      }
    } catch { ok = false; }
    statCache.set(resolved, ok);
    return ok;
  }

  return { isExistingFile };
}

function lineAt(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

// Comment-, string-, regex-, and template-aware JS tokenizer with exact 1-based line numbers.
function tokenizeJs(src) {
  const tokens = [];
  const len = src.length;
  let i = 0;
  let line = 1;

  const isIdentStart = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
  const isIdentPart = (c) => isIdentStart(c) || (c >= 48 && c <= 57);
  const regexPrevPunct = new Set(['(', '[', '{', '}', ',', ';', ':', '?', '=', '!', '~', '&', '|', '^', '+', '-', '*', '%', '<', '>', '=>']);
  const regexPrevKw = new Set(['return', 'case', 'throw', 'in', 'instanceof', 'typeof', 'void', 'delete', 'new', 'do', 'else', 'of', 'yield', 'await']);
  const controlParenKw = new Set(['if', 'while', 'for', 'with']);
  const parenStack = [];

  const canStartRegex = () => {
    if (!tokens.length) return true;
    const prev = tokens[tokens.length - 1];
    if (prev.type === 'template') return true;
    if (prev.type === 'punct') return regexPrevPunct.has(prev.value) || (prev.value === ')' && prev.afterControlParen);
    return prev.type === 'ident' && regexPrevKw.has(prev.value);
  };

  const readTemplateChunk = (isStart) => {
    const startLine = line;
    let val = '';
    let hasExpr = false;
    i++;
    while (i < len) {
      const ch = src.charCodeAt(i);
      if (ch === 92 && i + 1 < len) {
        if (src.charCodeAt(i + 1) === 10) line++;
        val += src[i + 1];
        i += 2;
        continue;
      }
      if (ch === 96) { i++; break; }
      if (ch === 36 && i + 1 < len && src.charCodeAt(i + 1) === 123) {
        hasExpr = true;
        i += 2;
        braceDepth++;
        templateBraceDepth.push(braceDepth);
        break;
      }
      if (ch === 10) line++;
      val += src[i++];
    }
    const type = hasExpr ? 'template' : isStart ? 'string' : 'template_end';
    tokens.push({ type, value: val, line: startLine });
  };

  if (src.startsWith('#!')) while (i < len && src.charCodeAt(i) !== 10) i++;
  const templateBraceDepth = [];
  let braceDepth = 0;

  while (i < len) {
    const c = src.charCodeAt(i);
    if (c === 32 || c === 9 || c === 13 || c === 12 || c === 11 || c === 160) { i++; continue; }
    if (c === 10) { line++; i++; continue; }

    if (c === 47 && i + 1 < len) {
      const next = src.charCodeAt(i + 1);
      if (next === 47) { i += 2; while (i < len && src.charCodeAt(i) !== 10) i++; continue; }
      if (next === 42) {
        i += 2;
        while (i + 1 < len && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) {
          if (src.charCodeAt(i) === 10) line++;
          i++;
        }
        i = Math.min(len, i + 2);
        continue;
      }
      if (canStartRegex()) {
        const startLine = line;
        i++;
        let inClass = false;
        while (i < len) {
          const ch = src.charCodeAt(i);
          if (ch === 92) { i += 2; continue; }
          if (ch === 91) inClass = true;
          else if (ch === 93) inClass = false;
          else if (ch === 47 && !inClass) { i++; while (i < len && isIdentPart(src.charCodeAt(i))) i++; break; }
          else if (ch === 10) { line++; break; }
          i++;
        }
        tokens.push({ type: 'regex', value: '/.../', line: startLine });
        continue;
      }
    }

    if (c === 39 || c === 34) {
      const startLine = line;
      let val = '';
      i++;
      while (i < len) {
        const ch = src.charCodeAt(i);
        if (ch === 92 && i + 1 < len) {
          const esc = src.charCodeAt(i + 1);
          if (esc === 10) line++;
          else val += esc === 110 ? '\n' : esc === 114 ? '\r' : esc === 116 ? '\t' : src[i + 1];
          i += 2;
          continue;
        }
        if (ch === c) { i++; break; }
        if (ch === 10) line++;
        val += src[i++];
      }
      tokens.push({ type: 'string', value: val, line: startLine });
      continue;
    }

    if (c === 96) { readTemplateChunk(true); continue; }
    if (c === 125 && templateBraceDepth.length && templateBraceDepth[templateBraceDepth.length - 1] === braceDepth) {
      templateBraceDepth.pop();
      braceDepth--;
      readTemplateChunk(false);
      continue;
    }

    if (isIdentStart(c)) {
      const start = i;
      const startLine = line;
      i++;
      while (i < len && isIdentPart(src.charCodeAt(i))) i++;
      tokens.push({ type: 'ident', value: src.slice(start, i), line: startLine });
      continue;
    }
    if (c >= 48 && c <= 57) {
      const start = i;
      const startLine = line;
      i++;
      while (i < len && (isIdentPart(src.charCodeAt(i)) || src.charCodeAt(i) === 46)) i++;
      tokens.push({ type: 'number', value: src.slice(start, i), line: startLine });
      continue;
    }
    if (c === 61 && src.charCodeAt(i + 1) === 62) { tokens.push({ type: 'punct', value: '=>', line }); i += 2; continue; }
    if (c === 46 && src.charCodeAt(i + 1) === 46 && src.charCodeAt(i + 2) === 46) { tokens.push({ type: 'punct', value: '...', line }); i += 3; continue; }
    if (c === 40) {
      const prev = tokens[tokens.length - 1];
      const prev2 = tokens[tokens.length - 2];
      const isCtrl = prev?.type === 'ident' && controlParenKw.has(prev.value) && !(prev2?.type === 'punct' && prev2.value === '.');
      parenStack.push(isCtrl);
      tokens.push({ type: 'punct', value: '(', line });
      i++;
      continue;
    }
    if (c === 41) {
      tokens.push({ type: 'punct', value: ')', line, afterControlParen: parenStack.pop() || false });
      i++;
      continue;
    }
    if (c === 123) braceDepth++;
    else if (c === 125) braceDepth = Math.max(0, braceDepth - 1);
    tokens.push({ type: 'punct', value: src[i++], line });
  }
  return tokens;
}

function parseNamedList(tokens, openBraceIdx) {
  const items = [];
  let i = openBraceIdx + 1;
  while (i < tokens.length && !(tokens[i].type === 'punct' && tokens[i].value === '}')) {
    const first = tokens[i];
    if (!first || (first.type !== 'ident' && first.type !== 'string')) { i++; continue; }
    i++;
    if (tokens[i]?.type === 'ident' && tokens[i].value === 'as' && tokens[i + 1]) i += 2;
    items.push({ name: first.value, line: first.line });
    if (tokens[i]?.type === 'punct' && tokens[i].value === ',') i++;
  }
  if (tokens[i]?.type === 'punct' && tokens[i].value === '}') i++;
  return { items, next: i };
}

function parseStaticImports(tokens) {
  const imports = [];
  let braceDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'punct') {
      if (t.value === '{') braceDepth++;
      else if (t.value === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (t.value === '(') parenDepth++;
      else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (braceDepth !== 0 || parenDepth !== 0 || (tokens[i - 1]?.type === 'punct' && tokens[i - 1].value === '.')) continue;

    if (t.type === 'ident' && t.value === 'import') {
      const next = tokens[i + 1];
      if (!next || (next.type === 'punct' && (next.value === '.' || next.value === '('))) continue;
      let j = i + 1;
      const names = [];
      if (tokens[j]?.type === 'string') {
        imports.push({ spec: tokens[j].value, line: tokens[j].line, names, kind: 'import' });
        i = j;
        continue;
      }
      if (tokens[j]?.type === 'ident' && tokens[j].value !== 'from') {
        names.push({ name: 'default', line: tokens[j].line });
        j++;
        if (tokens[j]?.type === 'punct' && tokens[j].value === ',') j++;
      }
      if (tokens[j]?.type === 'punct' && tokens[j].value === '*') {
        j++;
        if (tokens[j]?.type === 'ident' && tokens[j].value === 'as') j += 2;
      } else if (tokens[j]?.type === 'punct' && tokens[j].value === '{') {
        const parsed = parseNamedList(tokens, j);
        names.push(...parsed.items);
        j = parsed.next;
      }
      if (tokens[j]?.type === 'ident' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
        imports.push({ spec: tokens[j + 1].value, line: t.line, names, kind: 'import' });
        i = j + 1;
      }
    } else if (t.type === 'ident' && t.value === 'export') {
      let j = i + 1;
      if (tokens[j]?.type === 'punct' && tokens[j].value === '*') {
        j++;
        if (tokens[j]?.type === 'ident' && tokens[j].value === 'as') j += 2;
        if (tokens[j]?.type === 'ident' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
          imports.push({ spec: tokens[j + 1].value, line: t.line, names: [], kind: 'reexport' });
          i = j + 1;
        }
      } else if (tokens[j]?.type === 'punct' && tokens[j].value === '{') {
        const parsed = parseNamedList(tokens, j);
        j = parsed.next;
        if (tokens[j]?.type === 'ident' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
          imports.push({ spec: tokens[j + 1].value, line: t.line, names: parsed.items, kind: 'reexport' });
          i = j + 1;
        }
      }
    }
  }
  return imports;
}

function parseDynamicDestructureNames(tokens, importIdx) {
  let k = importIdx - 1;
  if (tokens[k]?.type !== 'ident' || tokens[k].value !== 'await') return [];
  k--;
  if (tokens[k]?.type !== 'punct' || tokens[k].value !== '=') return [];
  k--;
  if (tokens[k]?.type !== 'punct' || tokens[k].value !== '}') return [];
  const closeIdx = k;
  let depth = 1;
  for (k--; k >= 0 && depth > 0; k--) {
    if (tokens[k].type === 'punct' && tokens[k].value === '}') depth++;
    else if (tokens[k].type === 'punct' && tokens[k].value === '{') depth--;
  }
  if (depth !== 0) return [];
  const openIdx = k + 1;
  const before = tokens[openIdx - 1];
  const validStart =
    (before?.type === 'ident' && (before.value === 'const' || before.value === 'let' || before.value === 'var')) ||
    (before?.type === 'punct' && before.value === ',');
  if (!validStart) return [];

  const names = [];
  let inner = 0;
  let expectKey = true;
  for (let j = openIdx + 1; j < closeIdx; j++) {
    const tok = tokens[j];
    if (tok.type === 'punct') {
      if (tok.value === '{' || tok.value === '[' || tok.value === '(') inner++;
      else if (tok.value === '}' || tok.value === ']' || tok.value === ')') inner = Math.max(0, inner - 1);
      else if (inner === 0 && tok.value === ',') expectKey = true;
      else if (inner === 0 && (tok.value === ':' || tok.value === '=' || tok.value === '...')) expectKey = false;
      continue;
    }
    if (inner === 0 && expectKey && (tok.type === 'ident' || tok.type === 'string')) {
      let look = j + 1;
      if (tokens[look]?.type === 'punct' && tokens[look].value === ':') look += 2;
      if (!(tokens[look]?.type === 'punct' && tokens[look].value === '=')) {
        names.push({ name: tok.value, line: tok.line });
      }
      expectKey = false;
    }
  }
  return names;
}

function scanDynamicAndWorkers(tokens) {
  const dynamicImports = [];
  const workers = [];
  const isSeq = (idx, pairs) => pairs.every(([type, val], k) => tokens[idx + k]?.type === type && tokens[idx + k].value === val);

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i - 1]?.type === 'punct' && tokens[i - 1].value === '.') continue;
    const t = tokens[i];
    if (
      t.type === 'ident' && t.value === 'import' &&
      tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(' &&
      tokens[i + 2]?.type === 'string' &&
      tokens[i + 3]?.type === 'punct' && (tokens[i + 3].value === ')' || tokens[i + 3].value === ',')
    ) {
      let closeIdx = i + 3;
      if (tokens[closeIdx].value !== ')') {
        let pDepth = 1;
        for (let p = i + 2; p < tokens.length && pDepth > 0; p++) {
          if (tokens[p].type === 'punct' && tokens[p].value === '(') pDepth++;
          else if (tokens[p].type === 'punct' && tokens[p].value === ')') { pDepth--; if (pDepth === 0) closeIdx = p; }
        }
      }
      const after = tokens[closeIdx + 1];
      const chained = after?.type === 'punct' && (after.value === '.' || after.value === '[' || after.value === '(' || after.value === '?');
      dynamicImports.push({ spec: tokens[i + 2].value, line: tokens[i + 2].line, names: chained ? [] : parseDynamicDestructureNames(tokens, i) });
      continue;
    }
    if (isSeq(i, [['ident', 'new'], ['ident', 'Worker'], ['punct', '(']])) {
      const arg = tokens[i + 3];
      if (arg?.type === 'string' && tokens[i + 4]?.type === 'punct' && (tokens[i + 4].value === ')' || tokens[i + 4].value === ',')) {
        workers.push({ spec: arg.value, line: arg.line, fromMetaUrl: false });
      } else if (
        isSeq(i + 3, [['ident', 'new'], ['ident', 'URL'], ['punct', '(']]) &&
        tokens[i + 6]?.type === 'string' &&
        isSeq(i + 7, [['punct', ','], ['ident', 'import'], ['punct', '.'], ['ident', 'meta'], ['punct', '.'], ['ident', 'url']])
      ) {
        workers.push({ spec: tokens[i + 6].value, line: tokens[i + 6].line, fromMetaUrl: true });
      }
    }
  }
  return { dynamicImports, workers };
}

function stripCommentsPreserveLines(src, kind) {
  const re = kind === 'html' ? /<!--[\s\S]*?-->/g : /\/\*[\s\S]*?\*\//g;
  return src.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}

function scanHtmlRefs(src) {
  const clean = stripCommentsPreserveLines(src, 'html').replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
    (_, open, body, close) => open + body.replace(/[^\n]/g, ' ') + close
  );
  const refs = [];
  for (const m of clean.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const tag = m[1].toLowerCase();
    const attr = tag === 'script' ? 'src' : 'href';
    const am = new RegExp(`(?<=[\\s/])${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i').exec(m[0]);
    const value = (am?.[1] ?? am?.[2] ?? am?.[3] ?? '').trim();
    if (value) refs.push({ tag, attr, value, line: lineAt(clean, m.index + am.index) });
  }
  return refs;
}

function scanCssUrls(src) {
  const refs = [];
  const len = src.length;
  const readQuoted = (pos) => {
    const q = src[pos++];
    const start = pos;
    while (pos < len && src[pos] !== q) pos += src[pos] === '\\' && pos + 1 < len ? 2 : 1;
    return { value: src.slice(start, pos).trim(), next: pos < len ? pos + 1 : pos };
  };
  const skipWsAndComments = (pos) => {
    while (pos < len) {
      if (/\s/.test(src[pos])) { pos++; continue; }
      if (src[pos] === '/' && src[pos + 1] === '*') {
        pos += 2;
        while (pos + 1 < len && !(src[pos] === '*' && src[pos + 1] === '/')) pos++;
        pos = Math.min(len, pos + 2);
        continue;
      }
      break;
    }
    return pos;
  };

  for (let i = 0; i < len; ) {
    const ch = src[i];
    if (ch === '"' || ch === "'") { i = readQuoted(i).next; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = skipWsAndComments(i); continue; }
    if (ch === '@' && src.slice(i, i + 7).toLowerCase() === '@import' && !(i + 7 < len && /[A-Za-z0-9_-]/.test(src[i + 7]))) {
      const startLine = lineAt(src, i);
      const j = skipWsAndComments(i + 7);
      if (src[j] === '"' || src[j] === "'") {
        const q = readQuoted(j);
        if (q.value) refs.push({ value: q.value, line: startLine });
        i = q.next;
        continue;
      }
      i += 7;
      continue;
    }
    if ((ch === 'u' || ch === 'U') && src.slice(i, i + 3).toLowerCase() === 'url' && !(i > 0 && /[A-Za-z0-9_-]/.test(src[i - 1]))) {
      let j = skipWsAndComments(i + 3);
      if (src[j] === '(') {
        const startLine = lineAt(src, i);
        j = skipWsAndComments(j + 1);
        let value = '';
        if (src[j] === '"' || src[j] === "'") {
          const q = readQuoted(j);
          value = q.value;
          j = q.next;
          while (j < len && src[j] !== ')') j++;
          if (j < len) j++;
        } else {
          const start = j;
          while (j < len && src[j] !== ')') j++;
          value = src.slice(start, j).trim();
          if (j < len) j++;
        }
        if (value) refs.push({ value, line: startLine });
        i = j;
        continue;
      }
    }
    i++;
  }
  return refs;
}

export async function checkApp(rootDir = DEFAULT_APP) {
  const root = path.resolve(rootDir);
  const { isExistingFile } = createCaseSafeFs(root);
  const relOf = (f) => path.relative(root, f).replaceAll('\\', '/');
  const problems = [];
  const rootRequire = createRequire(path.join(root, 'package.json'));

  let pkgDeps = new Set();
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    pkgDeps = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
  } catch {}

  let pdfjsRoot = null;
  try { pdfjsRoot = path.dirname(rootRequire.resolve('pdfjs-dist/package.json')); } catch {}

  function resolvePdfjsVirtual(cleanSpec) {
    if (!pdfjsRoot) return null;
    const parts = cleanSpec.slice('/ui/vendor/pdfjs/'.length).split('/');
    if (parts.length === 1 && PDFJS_BUILD_ALLOWLIST.has(parts[0])) return path.join(pdfjsRoot, 'build', parts[0]);
    if (parts.length === 2 && PDFJS_SUBDIR_EXTS[parts[0]]?.has(path.extname(parts[1]).toLowerCase())) {
      return path.join(pdfjsRoot, parts[0], parts[1]);
    }
    return null;
  }

  function resolveUiWorkerBase(fromFile) {
    const uiRoot = path.join(root, 'ui');
    let dir = path.dirname(fromFile);
    while (dir.startsWith(uiRoot)) {
      if (isExistingFile(path.join(dir, 'index.html'))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return uiRoot;
  }

  function resolveLocalPath(fromFile, rawSpec, { kind = 'module', fromMetaUrl = false } = {}) {
    const clean = rawSpec.split(/[?#]/)[0];
    if (!clean || SKIP_URI_RE.test(clean) || clean.startsWith('/api/') || VIRTUAL_ROUTES.has(clean)) return { skip: true };
    if (clean.startsWith('/ui/vendor/pdfjs/')) {
      return { absPath: resolvePdfjsVirtual(clean) || path.join(root, clean.slice(1)), local: true };
    }
    if (clean.startsWith('/')) {
      if (relOf(fromFile).startsWith('desktop/welcome/') && !clean.startsWith('/ui/')) {
        return { absPath: path.join(path.dirname(fromFile), clean.slice(1)), local: true };
      }
      return { absPath: path.join(root, clean.slice(1)), local: true };
    }
    const fromRel = relOf(fromFile);
    if (kind === 'worker' && !fromMetaUrl && fromRel.startsWith('ui/')) {
      // Browser relative string Worker paths resolve against the hosting HTML page, not the calling script.
      return { absPath: path.resolve(resolveUiWorkerBase(fromFile), clean), local: true };
    }
    if (clean.startsWith('./') || clean.startsWith('../')) {
      const direct = path.resolve(path.dirname(fromFile), clean);
      if (kind === 'dynamic' && fromRel.startsWith('tests/') && clean.startsWith('./') && !isExistingFile(direct)) {
        const uiFallback = path.resolve(root, 'ui', clean);
        if (isExistingFile(uiFallback)) return { absPath: uiFallback, local: true };
      }
      return { absPath: direct, local: true };
    }
    if (kind === 'html' || kind === 'css') return { absPath: path.resolve(path.dirname(fromFile), clean), local: true };
    if (kind === 'worker' && !fromMetaUrl) {
      return { absPath: path.resolve(path.dirname(fromFile), clean), local: true };
    }
    return { bare: true, spec: clean };
  }

  const bareCache = new Map();
  function resolveBareSpecifier(spec) {
    if (bareCache.has(spec)) return bareCache.get(spec);
    let res;
    if (isBuiltin(spec)) res = { ok: true, builtin: true };
    else if (spec.startsWith('node:')) res = { ok: false, reason: `unknown Node built-in '${spec}'` };
    else {
      const pkgName = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      if (pkgName === 'electron' && pkgDeps.has('electron')) res = { ok: true, external: true };
      else {
        try { rootRequire.resolve(spec); res = { ok: true, external: true }; }
        catch {
          const pkgJson = path.join(root, 'node_modules', ...pkgName.split('/'), 'package.json');
          const sub = spec.slice(pkgName.length + 1);
          res = fs.existsSync(pkgJson) && (!sub || fs.existsSync(path.join(path.dirname(pkgJson), sub)))
            ? { ok: true, external: true }
            : { ok: false, reason: `missing package '${spec}'` };
        }
      }
    }
    bareCache.set(spec, res);
    return res;
  }

  const files = walk(root);
  const scripts = [];
  const commonjs = [];
  const htmlFiles = [];
  const cssFiles = [];
  const srcCache = new Map();
  const staticImportsCache = new Map();
  const readSrc = (f) => {
    const k = path.resolve(f);
    if (!srcCache.has(k)) srcCache.set(k, fs.readFileSync(k, 'utf8'));
    return srcCache.get(k);
  };
  const getStaticImports = (f) => {
    const k = path.resolve(f);
    if (!staticImportsCache.has(k)) staticImportsCache.set(k, parseStaticImports(tokenizeJs(readSrc(k))));
    return staticImportsCache.get(k);
  };

  for (const f of files) {
    const rel = relOf(f);
    if (/\.(js|mjs|css|html)$/.test(f)) {
      const src = readSrc(f);
      if (!rel.startsWith('scripts/') && !rel.startsWith('tests/')) {
        const m = /["'(]\/design\/|\.\.\/directions\//.exec(src);
        if (m) problems.push(`${rel}:${lineAt(src, m.index)}: loads a prototype file`);
      }
      const cm = /^(<{7}|>{7}) /m.exec(src);
      if (cm) problems.push(`${rel}:${lineAt(src, cm.index)}: conflict marker`);
    }
    if (/\.(js|mjs)$/.test(f)) scripts.push(f);
    else if (f.endsWith('.cjs')) commonjs.push(f);
    else if (f.endsWith('.html')) htmlFiles.push(f);
    else if (f.endsWith('.css')) cssFiles.push(f);
  }
  const fontsCss = path.join(root, 'ui', 'fonts', 'fonts.css');
  if (isExistingFile(fontsCss)) cssFiles.push(fontsCss);

  // 1. Parse every script with V8 (SourceTextModule for ESM, Script fallback for classic scripts).
  const vmModules = new Map();
  const syntaxBad = new Set();
  const parseAsVmModule = (absFile) => {
    const key = path.resolve(absFile);
    const existing = vmModules.get(key);
    if (existing && existing.status !== 'errored') return existing;
    const mod = new vm.SourceTextModule(readSrc(key).replace(/^#!.*/, ''), { identifier: key });
    vmModules.set(key, mod);
    return mod;
  };

  for (const f of scripts) {
    const abs = path.resolve(f);
    const rel = relOf(f);
    const cleanSrc = readSrc(abs).replace(/^#!.*/, '');
    try {
      vmModules.set(abs, new vm.SourceTextModule(cleanSrc, { identifier: abs }));
    } catch (esmErr) {
      if (!/(?:^|[;\n\r])\s*(?:import|export)\b/.test(cleanSrc)) {
        try { new vm.Script(cleanSrc, { filename: abs }); continue; } catch (scriptErr) { esmErr = scriptErr; }
      }
      syntaxBad.add(abs);
      let errLine = null;
      const firstLine = (esmErr.stack || '').split('\n')[0] || '';
      if (firstLine.startsWith(abs + ':')) {
        errLine = firstLine.slice(abs.length + 1).trim();
      } else {
        const chk = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '--check'], { input: cleanSrc, encoding: 'utf8' });
        const chkOut = (chk.stderr || '') + (chk.stdout || '');
        const lm = /\[stdin\]:(\d+)/.exec(chkOut) || /:(\d+)\s*$/m.exec(chkOut);
        if (lm) errLine = lm[1];
      }
      problems.push(`${errLine ? `${rel}:${errLine}` : rel}: ${esmErr.message}`);
    }
  }

  // Names that nobody declares.
  const finder = await import('./undeclared.mjs').catch((err) => problems.push(`scripts/undeclared.mjs: ${err.message.split('\n')[0]} (npm ci brings what is missing)`) && null);
  for (const f of finder ? [...scripts, ...commonjs] : []) {
    const abs = path.resolve(f);
    if (syntaxBad.has(abs)) continue;
    const rel = relOf(f);
    try {
      for (const { name, line } of finder.undeclared(readSrc(abs), { place: rel.split('/')[0], module: vmModules.has(abs), commonjs: f.endsWith('.cjs') })) {
        problems.push(`${rel}:${line}: nobody declares '${name}'`);
      }
    } catch (err) {
      problems.push(`${rel}${err.loc ? `:${err.loc.line}` : ''}: ${err.message}`);
    }
  }

  // 2. Check static dependency specifiers, dynamic fixed-path imports, and Workers.
  const dynamicNameChecks = [];
  for (const f of scripts) {
    const abs = path.resolve(f);
    if (syntaxBad.has(abs)) continue;
    const rel = relOf(f);
    const mod = vmModules.get(abs);

    if (mod?.dependencySpecifiers.length) {
      const linesForSpec = (spec) => {
        const matches = [...new Set(getStaticImports(abs).filter((x) => x.spec === spec).map((x) => x.line))];
        return matches.length ? matches : [1];
      };
      for (const spec of new Set(mod.dependencySpecifiers)) {
        const target = resolveLocalPath(abs, spec, { kind: 'module' });
        if (target.skip) continue;
        if (target.bare) {
          const bareRes = resolveBareSpecifier(target.spec);
          if (!bareRes.ok) for (const ln of linesForSpec(spec)) problems.push(`${rel}:${ln}: ${bareRes.reason}`);
        } else if (!isExistingFile(target.absPath)) {
          for (const ln of linesForSpec(spec)) problems.push(`${rel}:${ln}: missing module '${spec}'`);
        }
      }
    }

    if (/\bimport\s*\(|\bnew\s+Worker\s*\(/.test(readSrc(abs))) {
      const { dynamicImports, workers } = scanDynamicAndWorkers(tokenizeJs(readSrc(abs)));
      for (const dyn of dynamicImports) {
        const target = resolveLocalPath(abs, dyn.spec, { kind: 'dynamic' });
        if (target.skip) continue;
        if (target.bare) {
          const bareRes = resolveBareSpecifier(target.spec);
          if (!bareRes.ok) problems.push(`${rel}:${dyn.line}: ${bareRes.reason} in dynamic import`);
        } else if (!isExistingFile(target.absPath)) {
          problems.push(`${rel}:${dyn.line}: missing file '${dyn.spec}' in dynamic import`);
        } else if (dyn.names.length > 0 && /\.(js|mjs)$/.test(target.absPath)) {
          dynamicNameChecks.push({ rel, spec: dyn.spec, targetAbs: path.resolve(target.absPath), names: dyn.names });
        }
      }
      for (const w of workers) {
        const target = resolveLocalPath(abs, w.spec, { kind: 'worker', fromMetaUrl: w.fromMetaUrl });
        if (target.skip) continue;
        if (target.bare || !isExistingFile(target.absPath)) problems.push(`${rel}:${w.line}: missing worker '${w.spec}'`);
      }
    }
  }

  // 3. Link every ES module with V8's real module linker (never calls evaluate()) to verify exported names.
  const builtinStubs = new Map();
  const externalStubs = new Map();
  const missingDepStubs = new Map();

  async function getBuiltinStub(spec) {
    if (!builtinStubs.has(spec)) {
      const ns = await import(spec);
      builtinStubs.set(spec, new vm.SyntheticModule(Object.keys(ns), () => {}, { identifier: `builtin:${spec}` }));
    }
    return builtinStubs.get(spec);
  }

  function getStubForNames(cache, keyPrefix, names) {
    const sorted = [...names].sort();
    const key = `${keyPrefix}::${sorted.join(',')}`;
    if (!cache.has(key)) cache.set(key, new vm.SyntheticModule(sorted, () => {}, { identifier: key }));
    return cache.get(key);
  }

  function requestedNamesFor(fromAbs, spec) {
    const names = new Set(['default']);
    for (const imp of getStaticImports(fromAbs)) {
      if (imp.spec === spec) for (const r of imp.names) names.add(r.name);
    }
    return names;
  }

  // Probe whether `targetAbs` exports `name` (following only re-export edges so broken imports in `targetAbs` do not cascade).
  async function probeExportExists(targetAbs, spec, name) {
    const probeSrc = name === 'default'
      ? `import _d from ${JSON.stringify(spec)};`
      : `import { ${JSON.stringify(name)} as _x } from ${JSON.stringify(spec)};`;
    const probe = new vm.SourceTextModule(probeSrc, { identifier: `probe:${targetAbs}:${name}` });
    const localProbeMods = new Map();
    const makeFreshMod = (absFile) => {
      const k = path.resolve(absFile);
      if (!localProbeMods.has(k)) localProbeMods.set(k, new vm.SourceTextModule(readSrc(k).replace(/^#!.*/, ''), { identifier: k }));
      return localProbeMods.get(k);
    };

    try {
      await probe.link(async (depSpec, refMod) => {
        if (refMod === probe) return makeFreshMod(targetAbs);
        const from = refMod.identifier;
        const isReexport = getStaticImports(from).some((x) => x.spec === depSpec && x.kind === 'reexport');
        if (isReexport) {
          const t = resolveLocalPath(from, depSpec, { kind: 'module' });
          if (t.bare && isBuiltin(t.spec)) return getBuiltinStub(t.spec);
          if (t.local && isExistingFile(t.absPath) && !syntaxBad.has(path.resolve(t.absPath))) return makeFreshMod(t.absPath);
        }
        return new vm.SyntheticModule([...requestedNamesFor(from, depSpec)], () => {}, { identifier: `stub:${from}->${depSpec}` });
      });
      return { ok: true };
    } catch (err) {
      const msg = err?.message || String(err);
      if (/conflicting star exports|ambiguous/i.test(msg)) return { ok: false, reason: `'${spec}' has conflicting star exports for '${name}'` };
      if (msg.includes(`does not provide an export named '${name}'`)) return { ok: false, reason: `'${spec}' does not export '${name}'` };
      return { ok: true };
    }
  }

  async function reportMissingExportsInModule(abs) {
    const rel = relOf(abs);
    const imps = getStaticImports(abs);

    for (const imp of imps) {
      if (!imp.names.length) continue;
      const target = resolveLocalPath(abs, imp.spec, { kind: 'module' });
      if (target.skip) continue;
      if (target.bare) {
        if (!isBuiltin(target.spec)) continue;
        const exported = new Set(Object.keys(await import(target.spec)));
        for (const req of imp.names) {
          if (!exported.has(req.name)) {
            problems.push(`${rel}:${req.line}: '${imp.spec}' does not export '${req.name}'`);
          }
        }
        continue;
      }
      const targetAbs = path.resolve(target.absPath);
      if (!isExistingFile(targetAbs) || syntaxBad.has(targetAbs)) continue;
      for (const req of imp.names) {
        const res = await probeExportExists(targetAbs, imp.spec, req.name);
        if (!res.ok) problems.push(`${rel}:${req.line}: ${res.reason}`);
      }
    }
  }

  async function linkDependency(spec, referencingModule) {
    const from = referencingModule.identifier;
    const target = resolveLocalPath(from, spec, { kind: 'module' });
    if (target.skip) return getStubForNames(missingDepStubs, `skip:${spec}`, requestedNamesFor(from, spec));
    if (target.bare) {
      if (isBuiltin(target.spec)) return getBuiltinStub(target.spec);
      const bareRes = resolveBareSpecifier(target.spec);
      return getStubForNames(bareRes.ok ? externalStubs : missingDepStubs, `ext:${target.spec}`, requestedNamesFor(from, spec));
    }
    const targetAbs = path.resolve(target.absPath);
    if (!isExistingFile(targetAbs) || syntaxBad.has(targetAbs)) {
      return getStubForNames(missingDepStubs, `missing:${targetAbs}`, requestedNamesFor(from, spec));
    }
    if (targetAbs.endsWith('.json')) return getStubForNames(externalStubs, `json:${targetAbs}`, ['default']);
    return parseAsVmModule(targetAbs);
  }

  const linkedOk = new Set();
  for (const f of scripts) {
    const abs = path.resolve(f);
    if (syntaxBad.has(abs) || linkedOk.has(abs)) continue;
    const mod = vmModules.get(abs);
    if (!mod) continue;
    if (mod.status === 'linked') { linkedOk.add(abs); continue; }
    const toLink = mod.status === 'unlinked' ? mod : new vm.SourceTextModule(readSrc(abs).replace(/^#!.*/, ''), { identifier: abs });
    try {
      await toLink.link(linkDependency);
      linkedOk.add(abs);
    } catch {
      await reportMissingExportsInModule(abs);
    }
  }

  for (const check of dynamicNameChecks) {
    if (syntaxBad.has(check.targetAbs)) continue;
    for (const req of check.names) {
      const res = await probeExportExists(check.targetAbs, check.spec, req.name);
      if (!res.ok) problems.push(`${check.rel}:${req.line}: ${res.reason} in dynamic import`);
    }
  }

  // 4. Check <script src> and <link href> in HTML pages.
  for (const f of htmlFiles) {
    const rel = relOf(f);
    for (const ref of scanHtmlRefs(readSrc(f))) {
      const target = resolveLocalPath(f, ref.value, { kind: 'html' });
      if (!target.skip && (!target.local || !isExistingFile(target.absPath))) {
        problems.push(`${rel}:${ref.line}: missing <${ref.tag} ${ref.attr}> '${ref.value}'`);
      }
    }
  }

  // 5. Check url(...) and @import in stylesheets.
  for (const f of cssFiles) {
    const rel = relOf(f);
    for (const ref of scanCssUrls(readSrc(f))) {
      const target = resolveLocalPath(f, ref.value, { kind: 'css' });
      if (!target.skip && (!target.local || !isExistingFile(target.absPath))) {
        problems.push(`${rel}:${ref.line}: missing stylesheet url '${ref.value}'`);
      }
    }
  }

  // 6. What comes with the start goes by its place (ui/js/loader.js): a screen's code, and what only screens use, is
  // fetched when it is first opened. Nobody need remember this; a file on the wrong side fails here, with the way in.
  const main = path.join(root, 'ui/js/main.js'), page = path.join(root, 'ui/index.html');
  if (isExistingFile(main) && isExistingFile(page)) {
    const by = new Map([[main, null]]);
    for (const f of by.keys()) {
      for (const imp of getStaticImports(f)) {
        const target = resolveLocalPath(f, imp.spec);
        if (!target.skip && target.local && isExistingFile(target.absPath) && !by.has(target.absPath)) by.set(target.absPath, f);
      }
    }
    for (const f of by.keys()) {
      const rel = relOf(f);
      if (!START_APART.test(rel) || START_ALSO.has(rel)) continue;
      const chain = [];
      for (let at = f; at; at = by.get(at)) chain.unshift(relOf(at).replace(/^ui\//, ''));
      problems.push(`${rel}: comes with the start (${chain.join(' > ')}). Fetch it with import() where it is used (a screen: its line in ui/js/places/index.js). If every screen needs it, name it in START_ALSO in scripts/check.mjs`);
    }
    for (const ref of scanHtmlRefs(readSrc(page))) {
      const sheet = ref.tag === 'link' && /\.css$/.test(ref.value) && ref.value.replace(/\.css$/, '');
      if (sheet && !START_SHEETS.has(sheet)) problems.push(`ui/index.html:${ref.line}: '${ref.value}' comes with the start. Write data-lazy="${ref.value}" in place of href and name it on its screen's line in ui/js/places/index.js. If every screen needs it, name it in START_SHEETS in scripts/check.mjs`);
    }
    for (const m of readSrc(page).matchAll(/data-lazy="([^"]+)"/g)) {
      if (!isExistingFile(path.join(root, 'ui', m[1]))) problems.push(`ui/index.html:${lineAt(readSrc(page), m.index)}: missing data-lazy stylesheet '${m[1]}'`);
    }
  }

  return { filesCount: files.length, scriptsCount: scripts.length, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF)) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_APP;
  const { filesCount, scriptsCount, problems } = await checkApp(targetDir);
  problems.forEach((p) => console.log(p));
  console.log(`checked ${filesCount} files, ${scriptsCount} scripts; failed: ${problems.length}`);
  process.exit(problems.length ? 1 : 0);
}
