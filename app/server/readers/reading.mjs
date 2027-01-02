// What comes back from a reader, made safe to keep: only the fields that were asked for, each remark tied to words that
// really stand in the pages, and what the doubter threw out gone. Nothing here calls anybody.
export const KINDS = ['works', 'fails', 'more', 'less', 'open'];
const RESTS = ['page', 'meant', 'guess'], STATES = ['held', 'lost', 'drifting', 'struck', 'doubting'];
const MOST_REMARKS = 9;

const line = (s, most) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, most) : '');
const list = (x) => (Array.isArray(x) ? x.filter((y) => y && typeof y === 'object') : []);
// Sign for sign, so that a place found in the one is the same place in the other.
const flat = (s) => s.replace(/[‘’ʼ]/g, "'").replace(/[“”„«»]/g, '"').replace(/[–—]/g, '-').replace(/[\u00A0\n\t]/g, ' ').replace(/\p{L}/gu, (c) => { const l = c.toLowerCase(); return l.length === c.length ? l : c; });

/** The JSON in an answer, whatever is written around it, or null. */
export function jsonIn(text) {
  const t = String(text || ''), fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(t)?.[1], s = fenced && /[{[]/.test(fenced) ? fenced : t;
  const from = s.search(/\{/);
  if (from < 0) return null;
  for (let to = s.lastIndexOf('}'); to > from; to = s.lastIndexOf('}', to - 1)) {
    try { return JSON.parse(s.slice(from, to + 1)); } catch { /* a brace inside what follows it */ }
  }
  return null;
}

/**
 * Where a quotation stands: { p, from, to } with the number of the paragraph, or null. An editor's copy may differ in its
 * quotation marks, dashes, emphasis signs or capitals, may leave words out with "…", and may name the wrong paragraph.
 * start: where in paragraph p the looking begins.
 */
export function placeOf(paragraphs, quote, p = null, start = 0) {
  const parts = String(quote || '').replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, '').split(/\s*(?:…|\.\.\.|\[[^\]]*\])\s*/).map((x) => x.trim()).filter((x) => x.length > 2);
  if (!parts.length) return null;
  const order = [...paragraphs].sort((a, b) => Math.abs(a.n - (p ?? a.n)) - Math.abs(b.n - (p ?? b.n)));
  const without = (s) => s.replace(/[*_]/g, '');
  for (const bare of [false, true]) {
    const its = bare ? parts.map(without).filter((x) => x.trim()) : parts;
    if (!its.length) return null;
    for (const it of order) {
      // Emphasis is left out of both in the second round; `at` leads back to the places in the text as it stands.
      const at = []; let text = '';
      for (let i = 0; i < it.text.length; i++) if (!bare || !/[*_]/.test(it.text[i])) { at.push(i); text += it.text[i]; }
      const hay = flat(text); let from = -1, next = it.n === p && start ? at.findIndex((i) => i >= start) : 0, ok = next >= 0;
      for (const part of its) {
        const i = ok ? hay.indexOf(flat(part), next) : -1;
        if (i < 0) { ok = false; break; }
        if (from < 0) from = i;
        next = i + part.length;
      }
      if (ok) return { p: it.n, from: at[from], to: at[next - 1] + 1 };
    }
  }
  return null;
}

// Readers are given the paragraphs with numbers, and the writer has none. Asked not to, they name a place by its number all the same.
const PARAGRAPHS = /(?<![\p{L}\d])(the )?(paragraphs?) (\d+)((?:(?:, and |, | and | to |–|-)\d+)*)(?!\d)/giu, OTHERWISE = /(?<!\p{L})(Absatz|Absätzen?|Absatzes|paragraphes?|párrafos?|parágrafos?|paragraf[oi]?|alinea|stycke|абзац\p{L}*) (\d+)(?!\d)/giu;
/** What a reader says, with the first words of a paragraph where it gave the number. */
export function byWords(text, paragraphs) {
  const own = (found) => paragraphs.some((x) => x.text.includes(found));   // the pages say it themselves
  const first = (n) => {
    const t = paragraphs.find((x) => x.n === Number(n))?.text.replace(/<[^>]*>|[*_#>“”„"«»]/g, ' ').replace(/\s+/g, ' ').trim(); if (!t) return null;
    const words = t.split(' '), five = words.slice(0, 5).join(' '), some = words.length > 2 && five.length <= 80 ? five : t.slice(0, 24);
    return `“${some.replace(/[\s,;:.–—-]+$/, '')}${some.length < t.length ? ' …' : ''}”`;
  };
  return text.replace(PARAGRAPHS, (found, the, word, n, more) => {
    const all = [n, ...(more.match(/\d+/g) || [])].map(first); if (own(found) || all.includes(null)) return found;
    const one = all.length < 2, far = /to|–|-/.test(more);
    return `${/^[TP]/.test(found) ? 'The' : 'the'} paragraph${one ? '' : 's'} ${one ? all[0] : far ? `from ${all[0]} to ${all.at(-1)}` : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`}`;
  }).replace(OTHERWISE, (found, word, n) => (own(found) || !first(n) ? found : `${word} ${first(n)}`)).replace(/\[(\d+)\]/g, (found, n) => (own(found) ? found : first(n) ?? found));
}

/** Where words stand that may stand in a paragraph more than once: as near as can be to what the remark is about. */
function nearest(paragraphs, quote, near) {
  const its = paragraphs.filter((x) => x.n === near.p); let best = null;
  for (let at = 0, x; (x = placeOf(its, quote, near.p, at)); at = x.from + 1) if (!best || Math.abs(x.from - near.from) < Math.abs(best.from - near.from)) best = x;
  return best || placeOf(paragraphs, quote, near.p);
}
/** The words a reader would have taken out, from the first of them to the last, over one paragraph or several: { p, from, q, to, first, last }, or null. near: the place of the remark. */
function takeOf(t, paragraphs, near) {
  const a = typeof t?.from === 'string' && nearest(paragraphs, t.from, near), b = a && typeof t.to === 'string' && placeOf(paragraphs.filter((x) => x.n >= a.p), t.to, a.p, a.from);
  return b && (b.p > a.p || b.to > a.from) ? { p: a.p, from: a.from, q: b.p, to: b.to, first: line(t.from, 200), last: line(t.to, 200) } : null;
}

function remark(r, paragraphs) {
  const line = spoken(paragraphs), says = line(r.says, 1400), place = placeOf(paragraphs, r.quote, Number(r.p) || null);
  if (!says || !place || !KINDS.includes(r.kind)) return null;
  const text = paragraphs.find((x) => x.n === place.p).text;
  return { ...place, quote: text.slice(place.from, place.to), kind: r.kind, says, ...(line(r.against, 700) && { against: line(r.against, 700) }), rests: RESTS.includes(r.rests_on) ? r.rests_on : 'guess', ...(taking(r.kind) && takeOf(r.take, paragraphs, place) && { take: takeOf(r.take, paragraphs, place) }) };
}
const taking = (kind) => kind === 'fails' || kind === 'less';

const spoken = (paragraphs) => (s, most) => byWords(line(s, most), paragraphs);

/** The editor's answer -> { bet, laws, standing, remarks, chief, possibility, kin, question }, or null when it is none. */
export function readingFrom(raw, paragraphs) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw;
  if (!o || !line(o.bet, 10) || !line(o.standing, 10)) return null;
  return said(o, paragraphs, spoken(paragraphs));
}
function said(o, paragraphs, line) {
  return {
    seen: list(o.seen).map((s) => { const place = placeOf(paragraphs, s.quote); return place && line(s.what, 10) ? { ...place, quote: paragraphs.find((x) => x.n === place.p).text.slice(place.from, place.to), what: line(s.what, 500) } : null; }).filter(Boolean).slice(0, 14),
    bet: line(o.bet, 1200), standing: line(o.standing, 1200), chief: line(o.chief, 1400), question: line(o.question, 500),
    laws: list(o.laws).map((l) => ({ law: line(l.law, 500), place: placeOf(paragraphs, l.quote) })).filter((l) => l.law).slice(0, 6),
    remarks: list(o.remarks).map((r) => remark(r, paragraphs)).filter(Boolean).slice(0, MOST_REMARKS),
    possibility: line(o.possibility?.says, 10) ? { says: line(o.possibility.says, 1600), cost: line(o.possibility.cost, 600) } : null,
    kin: line(o.kin?.work, 10) && line(o.kin?.says, 10) ? { work: line(o.kin.work, 200), says: line(o.kin.says, 700) } : null,
  };
}

/** What the stranger noted of one stretch, or null. */
export function accountFrom(raw, paragraphs) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw;
  if (!o || !line(o.going_on, 10)) return null;
  return noted(o, paragraphs, spoken(paragraphs));
}
function noted(o, paragraphs, line) {
  return {
    going_on: line(o.going_on, 1000), who: line(o.who, 500), expect: line(o.expect, 500), ...(line(o.stays, 800) && { stays: line(o.stays, 800) }), ...(line(o.about, 800) && { about: line(o.about, 800) }),
    moments: list(o.moments).map((m) => { const place = placeOf(paragraphs, m.quote, Number(m.p) || null); return place && STATES.includes(m.state) && line(m.says, 10) ? { ...place, quote: paragraphs.find((x) => x.n === place.p).text.slice(place.from, place.to), state: m.state, says: line(m.says, 600) } : null; }).filter(Boolean).slice(0, 8),
  };
}

/** The reading as it stands after the doubter: { ...reading, dropped: [{ quote, says, why }] }. */
export function settled(reading, raw, paragraphs) {
  const d = typeof raw === 'string' ? jsonIn(raw) : raw;
  if (!d) return { ...reading, dropped: [] };
  const says = spoken(paragraphs), by = new Map(list(d.remarks).map((v) => [Number(v.id), v])), remarks = [], dropped = [];
  reading.remarks.forEach((r, i) => {
    const v = by.get(i + 1);
    if (v?.verdict === 'dropped') dropped.push({ p: r.p, quote: r.quote, kind: r.kind, says: r.says, why: line(v.why, 500) });
    else {
      const take = v && taking(r.kind) && takeOf(v.take, paragraphs, r);
      remarks.push({ ...r, ...(v?.verdict === 'sharper' && line(v.says, 10) && { says: says(v.says, 1400) }), ...(take && { take }) });
    }
  });
  const missed = d.missed && typeof d.missed === 'object' ? remark({ rests_on: 'page', ...d.missed }, paragraphs) : null;
  if (missed) remarks.push(missed);
  let { possibility, kin } = reading;
  const p = d.possibility;
  if (['sharper', 'other'].includes(p?.verdict) && line(p.says, 10)) possibility = { says: says(p.says, 1600), cost: says(p.cost, 500) || (p.verdict === 'sharper' && possibility?.cost) || '' };
  if (d.kin === 'dropped') kin = null;
  return { ...reading, ...(line(d.bet, 10) && { bet: says(d.bet, 1200) }), ...(line(d.standing, 10) && { standing: says(d.standing, 1200) }), ...(line(d.chief, 10) && { chief: says(d.chief, 1400) }), possibility, kin, remarks, dropped };
}

const ENDS = /[.!?…]["'”’»)*_]*$/, FULL = /[。！？][」』”’）)*_]*$/, CLOSING = /^[。！？」』”’）)*_]/, AWAY = /^[\s,;:.–—、，；：-]+/;
/** Whether a sentence has ended before this place. Where no spaces are written the sign alone ends it. */
const ended = (all, at, from = 0) => (/\s/.test(all[at] ?? ' ') && ENDS.test(all.slice(Math.max(from, at - 8), at))) || (FULL.test(all.slice(Math.max(from, at - 8), at)) && !CLOSING.test(all.slice(at)));
/**
 * What is tried before it is asked for: each place that words would go from, whole sentences of it, with them and without them.
 * { pages: the paragraphs with a sign where the places were, places: [{ ids, longer, shorter }] }. ids: which remarks it is about.
 */
export function trials(reading, paragraphs) {
  const at = new Map(), groups = []; let all = '';
  for (const p of paragraphs) { if (all) all += '\n\n'; at.set(p.n, all.length); all += p.text; }
  const cuts = reading.remarks.map((r, id) => r.take && { id, from: at.get(r.take.p) + r.take.from, to: at.get(r.take.q) + r.take.to }).filter(Boolean).sort((a, b) => a.from - b.from);
  for (const c of cuts) {
    let from = c.from, to = c.to;
    while (from > 0 && all[from - 1] !== '\n' && !(/\s/.test(all[from - 1]) && ENDS.test(all.slice(Math.max(0, from - 8), from).trimEnd())) && !(FULL.test(all.slice(Math.max(0, from - 8), from)) && !CLOSING.test(all.slice(from)))) from--;
    while (to < all.length && all[to] !== '\n' && !ended(all, to, from)) to++;
    const last = groups.at(-1);
    if (last && from < last.to) { last.to = Math.max(last.to, to); last.cuts.push(c); } else groups.push({ from, to, cuts: [c] });
  }
  let text = '', done = 0;
  const places = groups.map((g, i) => {
    let shorter = '', next = g.from;
    for (const c of g.cuts) { if (c.from > next) shorter += all.slice(next, c.from); next = Math.max(next, c.to); }
    const rest = all.slice(next, g.to);
    shorter = `${shorter.trimEnd()}${/^[\s]/.test(rest) && shorter.trim() ? ' ' : ''}${shorter.trim() ? rest.trimStart() : rest.replace(AWAY, '')}`.replace(/\s*,\s*,/g, '').replace(/[,;:]\s*(?=[.!?;:])/g, '').replace(/[，、]+(?=[，、。！？])/g, '').trim();
    text += `${all.slice(done, g.from)}[place ${i + 1}]`; done = g.to;
    return { ids: g.cuts.map((c) => c.id), longer: all.slice(g.from, g.to), shorter };
  });
  return { pages: (text + all.slice(done)).split(/\n\n/).map((t, i) => ({ n: i + 1, text: t })), places };
}
/** Which of the two versions is shown first, so that neither the longer nor the shorter always is. */
export const sides = (places) => places.map((p, i) => (i % 2 ? { A: p.shorter, B: p.longer } : { A: p.longer, B: p.shorter }));
/**
 * The reading after the trial. Where the words are missed, the remark that wanted them gone is dropped, with what they have;
 * where nobody could choose, or nobody answered, it stays without its cut.
 */
export function tried(reading, raw, places) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw, ends = new Map();
  places.forEach((p, i) => { const v = list(o?.places).find((x) => Number(x.n) === i + 1), longer = i % 2 ? 'B' : 'A'; for (const id of p.ids) ends.set(id, v && ['A', 'B'].includes(v.better) ? { goes: v.better !== longer, has: line(v.longer_has, 500) } : null); });
  const remarks = [], dropped = [...(reading.dropped || [])];
  reading.remarks.forEach((r, id) => {
    const { take, ...rest } = r, end = ends.get(id);
    if (!take) remarks.push(r);
    else if (!end) remarks.push(rest);
    else if (end.goes) remarks.push(r);
    else dropped.push({ p: r.p, quote: r.quote, kind: r.kind, says: r.says, why: `Read with the words and without them, by somebody who did not know which came first, the place was better with them: ${end.has}` });
  });
  return { ...reading, remarks, dropped };
}

/** What a letter puts in quotation marks and the pages do not say. Short ones are words talked about, not quoted. */
export function notInPages(letter, paragraphs, alsoIn = '') {
  const out = [], also = [{ n: 0, text: alsoIn }];
  for (const m of String(letter).matchAll(/“([^“”\n]*)”|"([^"\n]*)"/g)) {
    const q = (m[1] ?? m[2]).replace(/[.,;:!?]+$/, '');
    if (q.length >= 12 && !placeOf(paragraphs, q) && !(alsoIn && placeOf(also, q))) out.push(q);
  }
  return out;
}

/** Plain slips in the pages, a sentence for each, when the words of both places really stand there and neither this letter nor an earlier one has named them. */
function slipsOf(o, paragraphs, before) {
  const out = [], told = flat(before), quoted = [...before.matchAll(/[“"„«]([^“”"„«»\n]{8,})[”"“»]/g)].map((m) => flat(m[1])), named = (w) => told.includes(w) || quoted.some((q) => w.includes(q));
  for (const s of list(o?.slips)) {
    const [a, b] = [s.one, s.other].map((q) => typeof q === 'string' && q.trim().length > 7 && placeOf(paragraphs, q)), ps = byWords(line(s.ps, 400), paragraphs).replace(/^P\.\s?S\.:?\s*/i, '');
    if (!a || !b || (a.p === b.p && a.from < b.to && b.from < a.to) || !ps) continue;
    const words = [a, b].map((x) => flat(paragraphs.find((y) => y.n === x.p).text.slice(x.from, x.to)));
    if (words.every((w) => flat(ps).includes(w)) && !words.every(named)) out.push(ps);
  }
  return out.slice(0, 3);
}

/**
 * The letter with what the last look put right: { letter, changed: [{ words, instead, why }] }. Only whole places that stand in it once.
 * paragraphs: the pages, when plain slips in them may follow as a P.S.; before: what earlier letters said.
 */
export function corrected(letter, raw, paragraphs = [], before = '') {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw, changed = [];
  let text = String(letter);
  for (const c of list(o?.places).slice(0, 8)) {
    const words = typeof c.words === 'string' ? c.words.trim() : '', instead = typeof c.instead === 'string' ? byWords(c.instead.trim(), paragraphs) : null;
    if (words.length < 8 || instead === null || instead.length > words.length * 2 + 200) continue;
    const from = flat(text).indexOf(flat(words));
    if (from < 0 || flat(text).indexOf(flat(words), from + 1) >= 0) continue;
    changed.push({ words: text.slice(from, from + words.length), instead, why: line(c.why, 400) });
    text = text.slice(0, from) + instead + text.slice(from + words.length);
  }
  // Where a sentence went, its space goes, and a paragraph that is empty now.
  const ps = slipsOf(o, paragraphs, `${before}\n${text}`);
  return { letter: (text + (ps.length ? `\n\nP.S. ${ps.join(' ')}` : '')).replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').replace(/\n +/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), changed };
}

const BROUGHT = ['intention', 'evidence', 'reason', 'question', 'wish', 'insistence'], STANDS = ['held', 'changed', 'partly', 'none'];
/** An answer in the talk about a letter, or null. */
export function answerFrom(raw, paragraphs = []) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw, says = typeof o?.says === 'string' ? byWords(o.says.replace(/\r\n?/g, '\n').trim().slice(0, 6000), paragraphs) : '';
  if (!says) return null;
  const brought = BROUGHT.includes(o.brought) ? o.brought : 'question';
  return { brought, stand: STANDS.includes(o.stand) ? o.stand : 'none', says, meant: brought === 'intention' ? line(o.meant, 600) || null : null, remark: o.remark === 'withdrawn' && brought !== 'insistence' ? 'withdrawn' : 'stays' };
}
