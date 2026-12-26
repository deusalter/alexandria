// What a person can say of a name in their draft. Each gives back a new `said` (see people.json in CONTRACT.md) and changes none.
const flat = (s) => s.replace(/\s+/g, ' ').trim().replace(/^The (?=\p{Lu})/u, '').replace(/[.]/g, '').replace(/[’‘]/g, "'").toLowerCase(), KINDS = ['people', 'places', 'threads'];
export const same = (a, b) => flat(a) === flat(b);
const has = (l, name) => same(l.name, name) || l.also.some((a) => same(a, name)), copy = (s) => ({ people: [], places: [], threads: [], not: [], apart: [], ...structuredClone(s || {}) });
const pull = (s, name) => { for (const k of KINDS) { const i = s[k].findIndex((l) => has(l, name)); if (i >= 0) return s[k].splice(i, 1)[0]; } return null; }, free = (s, ...names) => { s.not = s.not.filter((n) => !names.some((x) => same(n, x))); };
// What it is: as you said last, also when its line was drawn before that.
const kindOf = (s, line) => KINDS.find((k) => s[k].some((l) => has(l, line.name))) || line.kind;
const names = (l) => [l.name, ...l.also], uniq = (list, not) => list.filter((n, i) => !same(n, not) && list.findIndex((x) => same(x, n)) === i);

export function isA(said, line, kind) { const s = copy(said), l = pull(s, line.name) || { name: line.name, also: [] }; s[kind].push(l); free(s, ...names(l)); return s; }
// b is a: all b's names are a's from now on.
export function areOne(said, a, b) {
  const s = copy(said), kind = kindOf(s, a), x = pull(s, a.name) || { name: a.name, also: [] }, y = pull(s, b.name) || { name: b.name, also: [] }, all = names(a), others = names(b);
  s[kind].push({ name: x.name, also: uniq([...x.also, y.name, ...y.also], x.name) }); s.apart = s.apart.filter(([p, q]) => !((all.some((n) => same(n, p)) && others.some((n) => same(n, q))) || (all.some((n) => same(n, q)) && others.some((n) => same(n, p))))); free(s, ...all, ...others); return s;
}
export function alsoCalled(said, line, name) { const s = copy(said), kind = kindOf(s, line), l = pull(s, line.name) || { name: line.name, also: [] }; l.also = uniq([...l.also, name.replace(/\s+/g, ' ').trim()], l.name); s[kind].push(l); free(s, name); return s; }
export function areTwo(said, line, name) { const s = copy(said), kind = kindOf(s, line), l = pull(s, line.name); if (l) { l.also = l.also.filter((a) => !same(a, name)); s[kind].push(l); } if (!s.apart.some(([a, b]) => (same(a, line.name) && same(b, name)) || (same(b, line.name) && same(a, name)))) s.apart.push([line.name, name]); return s; }
export function noName(said, line) { const s = copy(said); pull(s, line.name); s.not = uniq([...s.not, ...names(line)], ''); return s; }
