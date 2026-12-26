// The people, places and threads of one draft: what is found in the text, set right by what the person says, and every place each of them stands.
import { findNames, GOES_ON, low, plain, SAID, wordsOf } from './names.mjs';
import { findThreads, single } from './threads.mjs';

export const KINDS = ['people', 'places', 'threads'];
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u, IS = /^(?:was|is|had|has|did|does|would|could)$/;
const flat = (s) => low(String(s)).replace(/\s+/g, ' ').trim();
// “The Pequod” and “Pequod” are one name; “the old man” is not “old man”.
const bare = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/^The (?=\p{Lu})/u, '');
export const keyOf = (s) => flat(bare(s)).replace(/\./g, '');

// ---- what is there, and what the person says of it ----
// said: { people, places, threads: [{ name, also }], not: [name], apart: [[name, name]] }
function settle(found, perhaps, offered, said) {
  const never = new Set((said.not || []).map(keyOf)), two = new Set((said.apart || []).flatMap(([a, b]) => [keyOf(a) + '\n' + keyOf(b), keyOf(b) + '\n' + keyOf(a)])), apart = (a, b) => a.some((x) => b.some((y) => two.has(x.key + '\n' + y.key)));
  const forms = (l) => [l.name, ...(l.also || [])].map((text) => ({ text, key: keyOf(text) })), claimed = new Map(), lines = [];
  for (const kind of KINDS) for (const l of said[kind] || []) { const mine = forms(l).filter((f) => f.key && !claimed.has(f.key)); if (!mine.length) continue; const line = { kind, name: l.name, forms: mine, said: true }; for (const f of mine) claimed.set(f.key, line); lines.push(line); }
  // What was said of “The Glass” holds for the Glass Room, which was once found by that name; not where the Glass is somebody still.
  const there = new Set(found.flatMap((l) => forms(l).map((f) => f.key))), short = (l, f) => { const k = l.short?.[f.key]; return k && !there.has(k) ? k : ''; };
  for (const l of found) {
    let rest = forms(l).map((f) => ({ ...f, was: short(l, f) })).filter((f) => !never.has(f.key) && (claimed.has(f.key) || !never.has(f.was)));
    while (rest.length) {   // names the person has set apart go each their own way
      const mine = [rest[0]]; for (const f of rest.slice(1)) if (!apart(mine, [f])) mine.push(f); rest = rest.filter((f) => !mine.includes(f)); const own = mine.filter((f) => !claimed.has(f.key)), of = mine.map((f) => claimed.get(f.key) || claimed.get(f.was)).find((x) => x && !apart(x.forms, own));
      if (!own.length) continue; if (of) { of.forms.push(...own); for (const f of own) claimed.set(f.key, of); continue; }
      const line = { kind: l.kind, name: own[0].key === keyOf(l.name) ? l.name : own[0].text, forms: own }; for (const f of own) claimed.set(f.key, line); lines.push(line);
    }
  }
  const pairs = [], met = new Set(); for (const [a, b] of perhaps) { const x = claimed.get(keyOf(a)), y = claimed.get(keyOf(b)); if (!x || !y || x === y || x.kind !== y.kind || apart(x.forms, y.forms)) continue; const id = [keyOf(x.name), keyOf(y.name)].sort().join('\n'); if (!met.has(id)) { met.add(id); pairs.push([x.name, y.name]); } }
  return { lines, perhaps: pairs, offered: offered.filter((o) => { const k = keyOf(o.name); return !never.has(k) && ![...claimed.keys()].some((c) => c.split(' ').at(-1) === k || single(c.split(' ').at(-1)) === single(k)); }) };
}

// ---- every place they stand ----
function places(chapters, lines) {
  const byWord = new Map(), literal = [], used = new Map();
  for (const line of lines) { line.at = {}; line.count = 0; for (const f of line.forms) {
    const text = bare(f.text), t = wordsOf(text); if (line.kind === 'threads' && t.length > 1 && /^(?:the|a|an)$/.test(t[0].key)) t.shift(); if (!text) continue;
    if (!t.length || SPACELESS.test(text) || /[^\p{L}\p{M}\s.'’‘\-‑]/u.test(text)) { literal.push({ line, re: new RegExp((SPACELESS.test(text) ? '' : '(?<![\\p{L}\\p{N}])') + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + (SPACELESS.test(text) ? '' : '(?![\\p{L}\\p{N}])'), 'gu'), size: text.length }); continue; }
    const form = { line, words: t.map((w, i) => ({ key: line.kind === 'threads' && i === t.length - 1 ? single(w.key) : w.key, cap: w.cap })), many: line.kind === 'threads' }; const first = form.words[0].key; for (const k of new Set([first, ...(form.many && t.length === 1 ? [t[0].key] : [])])) { if (!byWord.has(k)) byWord.set(k, []); byWord.get(k).push(form); }
  } }
  for (const l of byWord.values()) l.sort((a, b) => b.words.length - a.words.length); literal.sort((a, b) => b.size - a.size);
  // A name that is also a word of every day (Will, Rose) is not counted where a sentence begins, unless something is done there.
  for (const { words: t } of chapters) for (const w of t) if (byWord.has(w.key)) { const u = used.get(w.key) || [0, 0]; u[w.cap ? 0 : 1]++; used.set(w.key, u); }
  const daily = (key) => { const [cap, small] = used.get(key) || [0, 0]; return GOES_ON.has(key) || (small > cap * .3 && small > 1); }, put = (line, n, at) => { (line.at[n] ||= []).push(at); line.count++; };
  for (const { n, words: t, text } of chapters) {
    const taken = []; for (const { line, re } of literal) for (const m of plain(text).matchAll(re)) if (!taken.some(([a, b]) => m.index < b && m.index + m[0].length > a)) { taken.push([m.index, m.index + m[0].length]); put(line, n, m.index); }
    for (let i = 0; i < t.length; i++) {
      const w = t[i], those = byWord.get(w.key) || byWord.get(single(w.key)); if (!those) continue;
      const hit = those.find((f) => f.words.every((x, k) => { const y = t[i + k]; return y && (!k || y.next || y.wraps) && (!x.cap || y.cap) && (y.key === x.key || (f.many && k === f.words.length - 1 && single(y.key) === x.key)); })); if (!hit) continue; const last = t[i + hit.words.length - 1];
      if (hit.words.length === 1 && hit.words[0].cap && w.begins && !w.own && daily(w.key)) { const q = t[i + 1]?.next ? t[i + 1] : null; if (!(q && (SAID.has(q.key) || IS.test(q.key)))) continue; }
      if (!taken.some(([a, b]) => w.start < b && last.end > a)) put(hit.line, n, w.start); i += hit.words.length - 1;
    }
  }
  if (literal.length) for (const { line } of literal) for (const n in line.at) line.at[n].sort((a, b) => a - b);
}

// texts: [{ n, text }], in reading order. Gives { lines: [{ kind, name, also, count, at: { "<n>": [offset] }, said? }], perhaps: [[name, name]], offered: [{ name, count }] }, the most named first.
export function castOf(texts, said = {}) {
  const chapters = texts.map(({ n, text }) => { const clean = text.replace(/\r\n?/g, '\n'); return { n, text: clean, words: wordsOf(clean) }; }), { names, perhaps } = findNames(chapters), all = settle(names, perhaps, findThreads(chapters), said);
  places(chapters, all.lines);
  return { lines: all.lines.filter((l) => l.count || l.said).map(({ kind, name, forms, count, at, said: mine }) => ({ kind, name, also: forms.map((f) => f.text).filter((t) => keyOf(t) !== keyOf(name)), count, at, ...(mine && { said: true }) })).sort((a, b) => b.count - a.count), perhaps: all.perhaps, offered: all.offered };
}
