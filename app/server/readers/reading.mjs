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
 */
export function placeOf(paragraphs, quote, p = null) {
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
      const hay = flat(text); let from = -1, next = 0, ok = true;
      for (const part of its) {
        const i = hay.indexOf(flat(part), next);
        if (i < 0) { ok = false; break; }
        if (from < 0) from = i;
        next = i + part.length;
      }
      if (ok) return { p: it.n, from: at[from], to: at[next - 1] + 1 };
    }
  }
  return null;
}

function remark(r, paragraphs) {
  const says = line(r.says, 1400), place = placeOf(paragraphs, r.quote, Number(r.p) || null);
  if (!says || !place || !KINDS.includes(r.kind)) return null;
  const text = paragraphs.find((x) => x.n === place.p).text;
  return { ...place, quote: text.slice(place.from, place.to), kind: r.kind, says, ...(line(r.against, 700) && { against: line(r.against, 700) }), rests: RESTS.includes(r.rests_on) ? r.rests_on : 'guess' };
}

/** The editor's answer -> { bet, laws, standing, remarks, chief, possibility, kin, question }, or null when it is none. */
export function readingFrom(raw, paragraphs) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw;
  if (!o || !line(o.bet, 10) || !line(o.standing, 10)) return null;
  return {
    seen: list(o.seen).map((s) => { const place = placeOf(paragraphs, s.quote); return place && line(s.what, 10) ? { ...place, quote: paragraphs.find((x) => x.n === place.p).text.slice(place.from, place.to), what: line(s.what, 500) } : null; }).filter(Boolean).slice(0, 14),
    bet: line(o.bet, 1200), standing: line(o.standing, 1200), chief: line(o.chief, 1000), question: line(o.question, 500),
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
  return {
    going_on: line(o.going_on, 1000), who: line(o.who, 500), expect: line(o.expect, 500), ...(line(o.stays, 800) && { stays: line(o.stays, 800) }), ...(line(o.about, 800) && { about: line(o.about, 800) }),
    moments: list(o.moments).map((m) => { const place = placeOf(paragraphs, m.quote, Number(m.p) || null); return place && STATES.includes(m.state) && line(m.says, 10) ? { ...place, quote: paragraphs.find((x) => x.n === place.p).text.slice(place.from, place.to), state: m.state, says: line(m.says, 600) } : null; }).filter(Boolean).slice(0, 8),
  };
}

/** The reading as it stands after the doubter: { ...reading, dropped: [{ quote, says, why }] }. */
export function settled(reading, raw, paragraphs) {
  const d = typeof raw === 'string' ? jsonIn(raw) : raw;
  if (!d) return { ...reading, dropped: [] };
  const by = new Map(list(d.remarks).map((v) => [Number(v.id), v])), remarks = [], dropped = [];
  reading.remarks.forEach((r, i) => {
    const v = by.get(i + 1);
    if (v?.verdict === 'dropped') dropped.push({ p: r.p, quote: r.quote, kind: r.kind, says: r.says, why: line(v.why, 500) });
    else remarks.push(v?.verdict === 'sharper' && line(v.says, 10) ? { ...r, says: line(v.says, 1400) } : r);
  });
  const missed = d.missed && typeof d.missed === 'object' ? remark({ rests_on: 'page', ...d.missed }, paragraphs) : null;
  if (missed) remarks.push(missed);
  let { possibility, kin } = reading;
  if (d.possibility?.verdict === 'dropped') possibility = null;
  else if (possibility && d.possibility?.verdict === 'sharper' && line(d.possibility.says, 10)) possibility = { ...possibility, says: line(d.possibility.says, 1600) };
  if (d.kin === 'dropped') kin = null;
  return { ...reading, ...(line(d.bet, 10) && { bet: line(d.bet, 1200) }), ...(line(d.standing, 10) && { standing: line(d.standing, 1200) }), possibility, kin, remarks, dropped };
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

/** The letter with what the last look put right: { letter, changed: [{ words, instead, why }] }. Only whole places that stand in it once. */
export function corrected(letter, raw) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw, changed = [];
  let text = String(letter);
  for (const c of list(o?.places).slice(0, 8)) {
    const words = typeof c.words === 'string' ? c.words.trim() : '', instead = typeof c.instead === 'string' ? c.instead.trim() : null;
    if (words.length < 8 || instead === null || instead.length > words.length * 2 + 200) continue;
    const from = flat(text).indexOf(flat(words));
    if (from < 0 || flat(text).indexOf(flat(words), from + 1) >= 0) continue;
    changed.push({ words: text.slice(from, from + words.length), instead, why: line(c.why, 400) });
    text = text.slice(0, from) + instead + text.slice(from + words.length);
  }
  // Where a sentence went, its space goes, and a paragraph that is empty now.
  return { letter: text.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').replace(/\n +/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), changed };
}

const BROUGHT = ['intention', 'evidence', 'reason', 'question', 'wish', 'insistence'], STANDS = ['held', 'changed', 'partly', 'none'];
/** An answer in the talk about a letter, or null. */
export function answerFrom(raw) {
  const o = typeof raw === 'string' ? jsonIn(raw) : raw, says = typeof o?.says === 'string' ? o.says.replace(/\r\n?/g, '\n').trim().slice(0, 6000) : '';
  if (!says) return null;
  const brought = BROUGHT.includes(o.brought) ? o.brought : 'question';
  return { brought, stand: STANDS.includes(o.stand) ? o.stand : 'none', says, meant: brought === 'intention' ? line(o.meant, 600) || null : null, remark: o.remark === 'withdrawn' && brought !== 'insistence' ? 'withdrawn' : 'stays' };
}
