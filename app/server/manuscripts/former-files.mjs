const MOST = 40;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * The names that a chapter's file had before `file`, to put into its entry in `manuscript.json`. Its earlier days and
 * the copies in the trash are found by them: a name says for certain which chapter it was, a number in it does not.
 */
export function formerFiles(existing, file) {
  const before = [...(Array.isArray(existing?.formerFiles) ? existing.formerFiles : []), existing?.file];
  const names = before.filter((name, i) => typeof name === 'string' && name && !same(name, file)
    && before.findIndex((x) => typeof x === 'string' && same(x, name)) === i);
  // `undefined` is not written, so a name it has again is no former one.
  return names.length || existing?.formerFiles ? { formerFiles: names.length ? names.slice(-MOST) : undefined } : {};
}
