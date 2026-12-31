// A suite must not pass by stopping early. Node ends quietly, with 0, when nothing keeps it awake, and a check
// inside a condition that is not met says nothing at all. So every suite ends with a line that sums it up, and
// every check written out by name says how it went, unless the suite says what it skips ("SKIP ...").
import fs from 'node:fs';
import path from 'node:path';

// "failed: N", "3 failed", "all passed", in a line that is not one check's own.
const CLOSING = /^(?!PASS|FAIL|ok ).*(\bfailed: \d+|\b\d+ failed\b|\b(?:all|All|ALL)\b.*\b(?:passed|PASSED)\b)/m;

// check('name', ... . Not one that is only there to report an error: check('name', () => { throw e; }).
const CHECK = /(?<![\w$])check\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$\n]|\\.)*)`)\s*,(?!\s*\(\)\s*=>\s*\{\s*throw\b)/g;
// In a shared helper, also catch template names with ${...} (like Cloisonné's `at hour ${hour} ...`).
const HELPER_CHECK = /(?<![\w$])check\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\\n]|\\.)*)`)\s*,(?!\s*\(\)\s*=>\s*\{\s*throw\b)/g;
const HELPER_IMPORT = /import\s+(?:(?:\{([^}]*)\}|[\w$*]+)\s+from\s+)?['"](\.\/helpers\/[^'"]+\.mjs)['"]/g;

const unescaped = (s) => s.replace(/\\(?:u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2})|(.))/gi,
  (_, long, four, two, one) => one ?? String.fromCodePoint(parseInt(long || four || two, 16)));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Extracts unconditional check names from the body of a helper (or specific exported functions in it). */
function unconditionalHelperChecks(helperSource, importedNames) {
  // Helpers that selectively filter runner.check (e.g. morning.mjs) decide per-call which checks belong to a suite.
  if (/\bcheck\s*:\s*\([^)]*\)\s*=>[^;\n]*\?/.test(helperSource)) return [];
  const lines = helperSource.split(/\r?\n/);
  const wanted = importedNames && importedNames.length ? new Set(importedNames) : null;
  const out = [];
  let fnActive = !wanted, fnDepth = 0, braceDepth = 0, condDepth = null;
  for (const raw of lines) {
    const line = raw.replace(/\/\/.*$/, '');
    if (/^\s*(\/\/|\*)/.test(raw)) continue;
    if (wanted) {
      const exp = /^\s*export\s+(?:async\s+)?function\s+([\w$]+)/.exec(line) || /^\s*export\s+const\s+([\w$]+)\s*=/.exec(line);
      if (exp && braceDepth === 0) {
        fnActive = wanted.has(exp[1]);
        fnDepth = braceDepth;
      }
    }
    const opens = (line.match(/\{/g) || []).length;
    const closes = (line.match(/\}/g) || []).length;
    const leadingClose = /^\s*\}/.test(line) ? 1 : 0;
    if (fnActive && condDepth === null && /\b(?:if|catch)\s*\(|\.(?:filter|map)\s*\(/.test(line) && opens > closes - leadingClose) {
      condDepth = braceDepth - leadingClose;
    }
    const beforeCheck = line.slice(0, Math.max(0, line.indexOf('check(')));
    const hasInlineCond = /\b(?:if|catch)\s*\(|\&\&|\?[^?:]*$|=>\s*$|\.(?:filter|map)\s*\(/.test(beforeCheck);
    if (fnActive && condDepth === null && !hasInlineCond) {
      for (const m of line.matchAll(HELPER_CHECK)) {
        const name = unescaped(m[1] ?? m[2] ?? m[3]);
        const literal = name.replace(/\$\{[^}]+\}/g, '').replace(/[^a-z0-9]/gi, '');
        if (literal.length >= 4) out.push(name);
      }
    }
    braceDepth += opens - closes;
    if (condDepth !== null && braceDepth <= condDepth) condDepth = null;
    if (wanted && fnActive && braceDepth <= fnDepth && closes > 0) fnActive = false;
  }
  return out;
}

/** The names of the checks a suite's source writes out in full (plus unconditional checks in its imported helpers). */
export function checksNamedIn(source, filePath = '') {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*)/.test(line)).join('\n');
  const names = [...code.matchAll(CHECK)].map((m) => unescaped(m[1] ?? m[2] ?? m[3]));
  if (filePath) {
    const dir = path.dirname(filePath);
    for (const m of code.matchAll(HELPER_IMPORT)) {
      const imported = m[1]
        ? m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean)
        : [];
      const helperPath = path.resolve(dir, m[2]);
      if (!fs.existsSync(helperPath)) continue;
      for (const name of unconditionalHelperChecks(fs.readFileSync(helperPath, 'utf8'), imported)) {
        if (!names.includes(name)) names.push(name);
      }
    }
  }
  return names;
}

function lineMatchesCheck(line, name) {
  if (!name.includes('${')) return line.includes(name);
  const pattern = name.split(/\$\{[^}]+\}/g).map(escapeRe).join('.+');
  return new RegExp(pattern).test(line);
}

/** What a suite that otherwise passed did not do, going by what it printed. */
export function leftUndone(source, out, filePath = '') {
  if (!CLOSING.test(out)) return ['the line that ends a suite, "failed: N"'];
  if (/^SKIP /m.test(out)) return [];
  const said = out.split(/\r?\n/).filter((line) => /^(PASS|FAIL|ok )/.test(line));
  return checksNamedIn(source, filePath).filter((name) => !said.some((line) => lineMatchesCheck(line, name)));
}
