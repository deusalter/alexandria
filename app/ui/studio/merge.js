// The parts and chapters of a manuscript, their names, and what each chapter is for, when they were changed in two places.
const FIELDS = ['title', 'summary', 'target'], keyOf = (e) => e.n != null ? 'c' + e.n : 'p' + e.part, same = (a, b) => (a ?? '') === (b ?? '');
const byKey = (list) => new Map(list.map((e) => [keyOf(e), e]));
// Puts what stands in `from` and not yet in `list` behind what it follows there.
function insert(list, from) {
  let before = -1; for (const k of from) { const at = list.indexOf(k); if (at >= 0) before = at; else list.splice(++before, 0, k); }
  return list;
}
/**
 * was: what this window began from; mine: what it made of it; theirs: what the archive has now, all as they are saved
 * ([{ part, title } or { n, title, summary, target }]). Only what was changed here counts, the rest is theirs. A chapter
 * that one side removed stays when the other has written in it: wrote(n) here, changed(n) there. A new name or purpose
 * counts as much there, and here when its words are at hand (whole).
 * -> { order, clash: the chapters whose name or purpose was changed on both sides, parts: whether that of a part was }
 */
export function mergeOrder(was, mine, theirs, { wrote = () => false, changed = () => false, whole = false } = {}) {
  const [W, M, T] = [was, mine, theirs].map(byKey), touched = (a, b) => FIELDS.some((f) => !same(a[f], b?.[f])), clash = new Set(); let parts = false;
  const stays = (k) => {
    const w = W.get(k), m = M.get(k), t = T.get(k); if (m && t || !w) return true;
    return m ? (m.n == null || whole) && touched(m, w) || m.n != null && wrote(m.n) : touched(t, w) || changed(t.n);
  };
  const keys = [...new Set([...M.keys(), ...T.keys()])].filter(stays), in3 = (list) => list.map(keyOf).filter((k) => W.has(k) && M.has(k) && T.has(k)).join(' ');
  const [first, second] = in3(mine) === in3(was) ? [theirs, mine] : [mine, theirs];   // whose order it is: yours only if you have moved something
  const all = insert(insert([], first.map(keyOf)), second.map(keyOf)).filter((k) => keys.includes(k));
  const order = all.map((k) => {
    const w = W.get(k), m = M.get(k), t = T.get(k); if (!m || !t) return m || t; const e = { ...t };
    for (const f of FIELDS) if (!same(m[f], w?.[f])) { if (!same(t[f], w?.[f]) && !same(t[f], m[f])) { if (m.n != null) clash.add(m.n); else parts = true; } if (f in m) e[f] = m[f]; else delete e[f]; }
    return e;
  });
  return { order, clash: [...clash], parts };
}
