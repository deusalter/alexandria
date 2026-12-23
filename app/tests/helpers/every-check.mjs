// A suite must not pass by stopping early. Node ends quietly, with 0, when nothing keeps it awake, and a check
// inside a condition that is not met says nothing at all. So every suite ends with a line that sums it up, and
// every check written out by name says how it went, unless the suite says what it skips ("SKIP ...").

// "failed: N", "3 failed", "all passed", in a line that is not one check's own.
const CLOSING = /^(?!PASS|FAIL|ok ).*(\bfailed: \d+|\b\d+ failed\b|\b(?:all|All|ALL)\b.*\b(?:passed|PASSED)\b)/m;

// check('name', ... . Not one that is only there to report an error: check('name', () => { throw e; }).
const CHECK = /(?<![\w$])check\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$\n]|\\.)*)`)\s*,(?!\s*\(\)\s*=>\s*\{\s*throw\b)/g;

const unescaped = (s) => s.replace(/\\(?:u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2})|(.))/gi,
  (_, long, four, two, one) => one ?? String.fromCodePoint(parseInt(long || four || two, 16)));

/** The names of the checks a suite's source writes out in full. A name made while it runs cannot be known here. */
export function checksNamedIn(source) {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*)/.test(line)).join('\n');
  return [...code.matchAll(CHECK)].map((m) => unescaped(m[1] ?? m[2] ?? m[3]));
}

/** What a suite that otherwise passed did not do, going by what it printed. */
export function leftUndone(source, out) {
  if (!CLOSING.test(out)) return ['the line that ends a suite, "failed: N"'];
  if (/^SKIP /m.test(out)) return [];
  const said = out.split(/\r?\n/).filter((line) => /^(PASS|FAIL|ok )/.test(line));
  return checksNamedIn(source).filter((name) => !said.some((line) => line.includes(name)));
}
