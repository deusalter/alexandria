// Your own draft, as the voice reads it: line after line as they stand on the page, without the signs you write with,
// your notes to yourself, or citations. A place is { pos }, the beginning of a line, and moves along as you write.
import { indexAt, section, sections } from '../studio/text.js';
import { across, CALL, LEAD, lines, pieces } from '../studio/setting.js';
import { sentences } from './words.js';

const PICTURE = /^!\[.*\]\([^)]*\)\s*$/, MENTION = /(?<![\p{L}\p{N}@])-?@(?:\{[^}\n]+\}|[\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?~/-]*)/gu, OPEN = /<!--(?:(?!-->)[\s\S])*$/, CLOSED = /^(?:(?!<!--)[\s\S])*?-->/;

/** What of a line is not said: [{ start, end }]. */
export function unsaid(text, open = false, extra = null) {
  const out = [], add = (start, end) => { if (end > start) out.push({ start, end }); }, lead = (LEAD.h.exec(text) || CALL.exec(text) || LEAD.q.exec(text) || LEAD.li.exec(text))?.[0] || ''; if (lead) add(0, lead.length);
  const parts = extra || pieces(text.slice(lead.length), lead.length, [], { open: open && !LEAD.h.test(text) });
  for (const p of parts) { if (['note', 'ref', 'cite'].includes(p.kind)) add(p.from, p.to); else if (p.kind === 'esc') add(p.from, p.from + 1); else { add(p.from, p.from + p.a); add(p.to - p.b, p.to); } }
  for (const m of text.matchAll(/\[\[(?:[^\[\]|]*\|)?([^\[\]|]+)\]\]/g)) { add(m.index, m.index + m[0].length - 2 - m[1].length); add(m.index + m[0].length - 2, m.index + m[0].length); }
  for (const m of text.matchAll(MENTION)) add(m.index, m.index + m[0].length); return out;
}

const read = new WeakMap(); // the lines of a chapter that are said, as long as nothing in the text changes
function spoken(st, i) {
  let all = read.get(st.doc); if (!all) read.set(st.doc, all = new Map()); if (all.has(i)) return all.get(i); const s = section(st, i), out = []; if (s.title.trim()) out.push({ pos: s.pos, title: true, name: s.name - s.pos, text: st.doc.lineAt(s.pos).text });
  let inNote = false, para = [];
  const flushPara = () => {
    if (para.length >= 2) {
      const leads = para.map((x) => (LEAD.q.exec(x.text) || LEAD.li.exec(x.text))?.[0].length || 0);
      const parts = across(para.map((x, k) => x.text.slice(leads[k])));
      if (parts) {
        para.forEach((x) => { x.parts = []; });
        for (const { i: k, ...p } of parts) para[k].parts.push({ ...p, from: leads[k] + p.from, to: leads[k] + p.to });
      }
    }
    para = [];
  };
  if (s.kind === 'chapter' && s.end > s.body) for (const { line, kind, hidden, e, prev } of lines(st, s.body, s.end)) {
    if (e || line.from < s.body || line.from > s.end) { flushPara(); continue; }
    let from = 0; if (inNote) { const m = CLOSED.exec(line.text); if (!m) { flushPara(); continue; } from = m[0].length; inNote = false; } const open = OPEN.exec(line.text); if (open) inNote = true;
    if (!hidden && !['break', 'blank', 'gap', 'def', 'props'].includes(kind) && !PICTURE.test(line.text)) {
      const openPara = kind === 'p' || kind === 'li' || (kind === 'q' && prev !== 'q');
      const entry = { pos: line.from, title: kind === 'h', name: from, text: line.text, to: open?.index, open: openPara };
      out.push(entry);
      if (['p', 'line', 'q', 'li'].includes(kind)) { if (openPara) flushPara(); para.push(entry); } else flushPara();
    } else flushPara();
  }
  flushPara();
  all.set(i, out); return out;
}

const kept = new Map(); // one for each manuscript, also when its page has been left

/** o: { id, title, lang, store, voice } */
export function draftText(o) {
  if (kept.has(o.id)) return Object.assign(kept.get(o.id), { title: o.title }); let state = null; const { store, voice } = o;
  const at = (pos) => { const i = indexAt(state, pos), l = spoken(state, i), n = l.findLastIndex((x) => x.pos <= pos); return { i, l, n }; };
  // The nearest line with the words that stood at pos.
  function same(was, pos) { const words = was.doc.lineAt(Math.min(pos, was.doc.length)).text; let best = null, at = 0; for (const l of state.doc.iterLines()) { if (l === words && (best == null || Math.abs(at - pos) < Math.abs(best - pos))) best = at; at += l.length + 1; } return best; }
  const caretIn = (st) => { const pos = st.selection.main.from, s = section(st, indexAt(st, pos)); return s ? `${s.kind}${s.n}:${pos - s.pos}` : null; };
  const text = {
    caretIn, key: o.id, title: o.title, lang: o.lang,
    href: () => '#studio/' + o.id,   // the caret is where you left it; the page goes to the voice
    get(p) { const { l } = at(p.pos), x = l.find((y) => y.pos === p.pos); if (!x) return null; const skip = unsaid(x.text, x.open, x.parts); if (x.name) skip.push({ start: 0, end: x.name }); if (x.to != null) skip.push({ start: x.to, end: x.text.length }); return { text: x.text, skip, lang: o.lang, title: x.title }; },
    async next(p, d) {
      let { i, l, n } = at(p.pos); if (d < 0 && n >= 0 && l[n].pos < p.pos) return { pos: l[n].pos }; n += d; for (const N = sections(state).length; ;) { if (l[n]) return { pos: l[n].pos }; i += d; if (i < 0 || i >= N) return null; l = spoken(state, i); n = d > 0 ? 0 : l.length - 1; }
    },
    kept(p, from) { const s = section(state, indexAt(state, p.pos)); if (s) store.set('aloud.' + o.id, { kind: s.kind, n: s.n, at: p.pos - s.pos, from, caret: text.caret ?? null }); },
    ended() { store.set('aloud.' + o.id, null); },
    // The page is open again: the voice goes on from the same words, wherever they are now.
    open(view) { const was = state, now = voice.now?.text === text ? voice.now : null; state = view.state; if (!was || !now?.place || was.doc.eq(state.doc)) return; const pos = same(was, now.place.pos); if (pos == null) voice.stop(); else now.place.pos = pos; },
    // What you write moves the voice's place, and what it has still to say is what stands there now.
    changed(u) {
      const was = u.startState; state = u.state; const now = voice.now; if (!u.docChanged || now?.text !== text || !now.place) return; text.caret = caretIn(state);   // where you write meanwhile is no place you have gone to
       const p = now.place, before = p.pos, line = was.doc.lineAt(before), how = u.changes.touchesRange(line.from, line.to);
      if (how === 'cover') { const pos = same(was, before); if (pos != null) { p.pos = pos; return; } }   // a chapter was moved
      p.pos = state.doc.lineAt(u.changes.mapPos(Math.min(before + now.from, line.to), 1)).from; const to = p.pos; if (how) voice.again(text.get(p), (x, side) => u.changes.mapPos(Math.max(0, Math.min(before + x, line.to)), side) - to);
    },
    get state() { return state; },
  };
  kept.set(o.id, text); return text;
}

/** An open draft in the Studio. o: { voice, text, store, view(), foot, bring(pos) } */
export function draftPage(o) {
  const { voice, text } = o; let wrote = false;   // once you write, the page is yours until you ask for the voice again
  function range(from, to) {
    const v = o.view(); if (from >= to || to > v.state.doc.length || from < v.viewport.from || to > v.viewport.to) return null; const a = v.domAtPos(from, 1), b = v.domAtPos(to, -1), r = document.createRange();
    r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); return r.collapsed ? null : r;
  }
  // Below everything you have written, the last paragraph is what you mean.
  function near(st, pos) { const s = section(st, indexAt(st, pos)), l = spoken(st, s.i); return (l.find((x) => x.pos >= pos) || l.at(-1) || s).pos; }
  return {
    stays: true, free() { wrote = false; }, wrote() { wrote = true; },
    show(now) {
      const v = o.view(), base = now.place.pos, w = now.word, from = base + (w ? w.start : now.from), to = w ? base + w.end : from, size = v.state.doc.length, a = from <= size && v.coordsAtPos(from, 1), s = v.scrollDOM.getBoundingClientRect(), right = w && v.state.sliceDoc(from, to) === w.said;   // a word you have changed since is not marked
      let said = null;
      if (now.saidSentence) {
        if (now.saidSentence.sure) {
          const sf = base + now.saidSentence.start, st = Math.min(size, base + now.saidSentence.end);
          if (st > sf && v.state.sliceDoc(sf, st) === now.saidSentence.text) said = range(sf, st);
        }
      } else {
        said = range(base + now.sentence.start, Math.min(size, base + now.sentence.end));
      }
      return { said, word: right && range(from, to), yours: wrote, seen: !!a && a.top >= s.top && a.bottom <= s.bottom - o.foot.offsetHeight };
    },
    follow(now) { if (!wrote) o.bring(Math.min(now.place.pos + (now.word?.start ?? now.from), o.view().state.doc.length)); },
    begin() {
      const st = o.view().state, r = st.selection.main, line = st.doc.lineAt(r.from), at = r.from - line.from; if (!r.empty) { text.caret = null; return voice.read(text, { pos: line.from }, at); }
      const caret = text.caretIn(st), was = o.store.get('aloud.' + text.key, null), k = was?.caret === caret && sections(st).find((x) => x.kind === was.kind && x.n === was.n); text.caret = caret;
      if (k && k.pos + was.at <= k.end) return voice.read(text, { pos: st.doc.lineAt(k.pos + was.at).from }, was.from);   // you have not moved since: on from where it stopped
      if (!line.text.slice(at).trim()) return voice.read(text, { pos: line.text.trim() ? line.from : near(st, r.from) });      // at the end of what you have just written: from its beginning
      return voice.read(text, { pos: line.from }, sentences(line.text, text.lang).findLast((x) => x.start <= at)?.start ?? 0);
    },
  };
}
