// A suite must not pass by stopping early. Node ends quietly, with 0, when nothing keeps it awake, and a check
// inside a condition that is not met says nothing at all. So every suite ends with its count, "failed: N", and
// every check written out by name says how it went, unless the suite says what it skips ("SKIP ...").
const CHECK = /(?<![\w$])check\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$\n]|\\.)*)`)\s*,/g;

/** The names of the checks a suite's source writes out in full. A name made while it runs cannot be known here. */
export function checksNamedIn(source) {
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*)/.test(line)).join('\n');
  return [...code.matchAll(CHECK)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/\\(.)/g, '$1'));
}

/** What a suite that otherwise passed did not do, going by what it printed. */
export function leftUndone(source, out) {
  if (!/^failed: \d+/m.test(out)) return ['the line that ends a suite, "failed: N"'];
  if (/^SKIP /m.test(out)) return [];
  const said = out.split(/\r?\n/).filter((line) => /^(PASS|FAIL)/.test(line));
  return checksNamedIn(source).filter((name) => !said.some((line) => line.includes(name)));
}
