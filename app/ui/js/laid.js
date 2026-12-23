// A list that two windows change: what one of them added and took away, laid on the list as it is now.
//   base  the list as this window knew it, before what it did    mine  the list as this window left it
// Laid on twice it is the same, so what may have arrived already can be sent again.
export function laid(there, base, mine) {
  const list = (x) => (Array.isArray(x) ? x : []), as = (x) => JSON.stringify(x), now = list(there), was = new Set(list(base).map(as)), left = new Set(list(mine).map(as));
  const kept = now.filter((x) => left.has(as(x)) || !was.has(as(x))), here = new Set(kept.map(as)); return [...kept, ...list(mine).filter((x) => !was.has(as(x)) && !here.has(as(x)))];
}
