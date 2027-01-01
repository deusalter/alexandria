// A manuscript as it is loaded and kept. Until the archive has your words, this browser keeps them too. A chapter that
// was changed somewhere else is never written over: its text becomes a version first.
import { isolateHistory } from '../vendor/codemirror/commands.js';
import { Transaction } from '../vendor/codemirror/state.js';
import { add, bodyOf, change, endings, entries, indexAt, join, nn, orderOf, places, replace, retitle, rewrite, sectionOf, sections, structural, structure } from './text.js';
import { packUndo } from './editor.js';
import { tally } from './tally.js';
import { claimRecord } from './records.js';
import { mergeOrder } from './merge.js';

const versioned = new Set();   // chapters as they were changed elsewhere, that are in a version already
// Words that come in whole are told apart from those you type, for the record of writing days.
const WHOLE = [['input.paste', 'pasted'], ['input.drop', 'pasted'], ['input.quote', 'quoted'], ['suggestion.take', 'suggested'], ['input.replace', 'replaced'], ['undo', 'restored'], ['redo', 'restored'], ['structure.kept', 'restored']];
const PAUSE = 800, LONGEST = 5000, HOLD_TITLE_MS = 10000, KEEP = 300, UNDO = 20000, AGAIN = [2000, 5000, 15000, 30000];
// Words as they are written here. The empty lines a file ends with are not shown, and go back as they were.
const plain = (t) => t.replace(/\r\n?/g, '\n').replace(/\n+$/, ''), tailOf = (t) => /\n*$/.exec(t.replace(/\r\n?/g, '\n'))[0];
const tailsOf = (state) => {
  const out = {};
  for (const s of sections(state)) {
    if (s.kind !== 'chapter') continue;
    const t = tailOf(bodyOf(state, s));
    if (t) out[nn(s.n)] = t;
  }
  return Object.keys(out).length ? out : null;
};
// Tells whether two texts are the same without keeping either.
const print = (doc) => { const s = doc.toString(); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + '.' + s.length; };

// o: { api(method, url, body), local, record, onTrouble(text or null), onOutside({ chapters }), onMeta(manuscript, whether another window changed it), onKept() }
// record: only what stands there is sent, and nothing is written there anew (unsent.js).
export async function openDraft(id, o) {
  let both = null; const { key, free } = o.record ? { key: o.record, free() {} } : await claimRecord(id, o.local, async (record) => (await import('./unsent.js')).sendRecord(record, { ...o, onOutside: (x) => { both = x; } }));
  try { return await load(id, o, key, free, both); } catch (e) { free(); throw e; }
}
async function load(id, o, KEY, free, both) {
  const url = '/api/manuscripts/' + encodeURIComponent(id), got = o.initialDraft || await o.api('GET', url + '/draft');
  // The title and the numbers count everywhere at once: `sure` is what the archive has said, `asked` what is on its way to it, `given` what it took.
  let sure = got.manuscript, meta = sure; const asked = [], given = [], told = (outside) => { meta = Object.assign({}, sure, ...asked); o.onMeta?.(meta, outside); }, says = (m, since = given.length, outside = false) => { sure = Object.assign({}, m, ...given.slice(since)); told(outside); };
  let nextN = got.nextN, st = null, dead = false, had = new Map(), order = '';
  const more = new Map(), touched = new Set();       // more: what is known of a chapter besides its name and its words
  const took = (key, text, rev) => had.set(key, { body: plain(text), end: endings(text), tail: tailOf(text), rev });
  const learn = (m) => { for (const c of m.chapters) more.set(c.n, { summary: c.summary || '', target: c.target ?? null }); };
  for (const [key, v] of Object.entries(got.texts)) took(key, v.text, v.rev); learn(meta);
  const words = (texts) => Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, plain(typeof v === 'string' ? v : v.text)])), texts = words(got.texts); let first = orderOf(meta);
  // The names, the order and the purposes as the archive has them. rev: which state of them this window has seen last.
  const listOf = (m) => { const by = new Map(m.chapters.map((c) => [c.n, c])); return orderOf(m).map((e) => e.kind === 'part' ? { part: e.n, title: e.title } : { summary: by.get(e.n).summary || '', target: by.get(e.n).target ?? null, n: e.n, title: e.title }); };
  let orderRev = got.orderRev; const tried = new Set();   // tried: what was sent and perhaps not answered
  const asSent = (list) => JSON.stringify(list.map((e) => e.kind === 'part' ? { part: e.n, title: e.title } : { ...more.get(e.n), n: e.n, title: e.title })); order = asSent(first);

  let titleTypedAt = 0, holdTimer = 0;
  let orderList = JSON.parse(order);
  const setOrder = (nextStr) => { order = nextStr; orderList = JSON.parse(nextStr); };
  const sentForSave = (state, force) => {
    const raw = sent(state);
    const held = !force && !leaving && titleTypedAt > 0 && Date.now() - titleTypedAt < HOLD_TITLE_MS && o.editingTitle?.(state);
    if (!held) return raw;
    const match = (e) => (held.kind === 'part' ? e.part === held.n : e.n === held.n);
    const prev = orderList.find(match);
    const keepTitle = prev ? prev.title : '';
    return raw.map((e) => (match(e) ? { ...e, title: keepTitle } : e));
  };
  // copy: what stands there from this manuscript as it is open here. Another's copy is never taken away or written over
  // by one that is being left: you may have come back, with newer words.
  let copy = null, leaving = false; const there = () => { try { return o.local?.getItem(KEY) ?? null; } catch { return null; } };
  let kept = null; try { kept = JSON.parse(copy = there()); } catch { /* not ours, or cut short */ }
  if (kept && !(Array.isArray(kept.order) && kept.texts && kept.base)) kept = null;
  const found = kept; if (kept?.clean) kept = null;  // everything was saved: only its undo history is of use
  const crossed = []; let renamed = '';              // chapters changed both here and elsewhere; the names there, when those were
  if (kept) {
    const names = new Set(kept.order.filter((e) => e.n != null).map((e) => nn(e.n))), chapters = first.filter((e) => e.kind === 'chapter'), rev = (n) => had.get(nn(n))?.rev;
    // Only the names, the order and the rest that this window itself had changed. A record from before says not what it began from.
    const merged = Array.isArray(kept.was) ? mergeOrder(kept.was, kept.order, JSON.parse(order), { wrote: (n) => nn(n) in kept.texts, changed: (n) => rev(n) !== kept.base[nn(n)] }) : null, now = merged?.order || kept.order;
    if (merged && (merged.clash.length || merged.parts)) { renamed = order; crossed.push(...merged.clash.map(nn)); }
    for (const e of now) if (e.n != null) more.set(e.n, { summary: e.summary || '', target: e.target ?? null });
    for (const [key, text] of Object.entries(kept.texts)) { const now = had.get(key); if (now && now.rev !== kept.base[key] && now.body !== plain(text) && !crossed.includes(key)) crossed.push(key); texts[key] = text; touched.add(Number(key)); }
    first = merged ? entries(now) : [...entries(now), ...chapters.filter((e) => !names.has(nn(e.n)) && !(nn(e.n) in kept.base))];
    for (const e of first) if (e.kind === 'chapter') nextN = Math.max(nextN, e.n + 1);
  }
  let came = Array.isArray(kept?.came) ? kept.came : [];
  let doc = join(first, texts), mine = print(doc), undo = [found?.undo, got.undo?.state].find((u) => u && u.print === mine) || null;
  if (!undo) {
    for (const u of [found?.undo, got.undo?.state]) {
      if (!u?.print || !u.tails || typeof u.tails !== 'object') continue;
      const nextTexts = { ...texts };
      let changedAny = false;
      for (const [k, extra] of Object.entries(u.tails)) {
        if (typeof extra !== 'string' || !/^\n+$/.test(extra) || !(k in nextTexts)) continue;
        const h = had.get(k);
        if (kept && k in kept.texts) continue;
        if (h && h.tail.length >= extra.length) {
          nextTexts[k] = nextTexts[k] + extra;
          changedAny = true;
        }
      }
      if (!changedAny) continue;
      const nextDoc = join(first, nextTexts);
      if (print(nextDoc) === u.print) {
        for (const [k, extra] of Object.entries(u.tails)) {
          if (typeof extra !== 'string' || !/^\n+$/.test(extra) || !(k in texts)) continue;
          const h = had.get(k);
          if (!(kept && k in kept.texts) && h && h.tail.length >= extra.length) {
            texts[k] = nextTexts[k];
            had.set(k, { ...h, body: nextTexts[k], tail: h.tail.slice(extra.length) });
          }
        }
        doc = nextDoc;
        mine = u.print;
        undo = u;
        break;
      }
    }
  }

  // ---- what is not in the archive yet ----
  function dirty(state) {
    const out = []; for (const s of sections(state)) { if (s.kind !== 'chapter') continue; const key = nn(s.n), was = had.get(key); if (was && !touched.has(s.n)) continue; const body = bodyOf(state, s); if (!was || was.body !== body) out.push([key, body, was?.end || '\n', was?.tail || '']); }
    return out;
  }
  // A chapter made here is told in full, as the archive tells it: then it is the same structure when it comes back.
  const known = (state) => { for (const s of sections(state)) if (s.kind === 'chapter' && !more.has(s.n)) more.set(s.n, { summary: '', target: null }); return more; };
  const sent = (state) => structure(state, known(state)), revs = () => Object.fromEntries([...had].map(([k, v]) => [k, v.rev]));
  const settled = (state) => !dirty(state).length && JSON.stringify(sent(state)) === order;
  function journal(withUndo) {
    clearTimeout(keeping); keeping = 0; nowhere = false; if (!st || !o.local) return; const words = dirty(st), now = sent(st), clean = !words.length && JSON.stringify(now) === order;
    if (clean && !withUndo) { try { if (copy !== null && there() === copy) { o.local.removeItem(KEY); copy = null; o.onKept?.(); } } catch { /* nothing to keep */ } return; }
    if (o.record || (leaving && ![copy, null].includes(there()))) return;
    const it = { at: new Date(wrote || Date.now()).toISOString(), base: revs(), ...(!clean && { was: JSON.parse(order) }), order: now, texts: Object.fromEntries(words.map(([k, b]) => [k, b])), ...(came.length && !clean && { came }), ...(clean && { clean }) };
    const keep = (x) => { try { const s = JSON.stringify(x); o.local.setItem(KEY, s); copy = s; o.onKept?.(); return true; } catch { return false; } };   // no room
    // The words first: a long undo history takes a moment to pack, and a window that closes may not have it.
    const safe = !clean && keep(it), u = withUndo && packUndo(st), tails = u && tailsOf(st);
    if ((u && keep({ ...it, undo: { print: print(st.doc), ...(tails && { tails }), ...u } })) || safe || (clean && keep(it))) return;
    nowhere = !clean;
  }

  // ---- saving ----
  // Several chapters that stand empty all at once, and had words when they were last saved: their files keep them until you say
  // that it is meant. lost: the chapters it is about; meant: those of which you said so.
  let lost = [], meant = new Set();
  function emptied(state, words) {
    const l = words.filter(([k, body]) => !body.trim() && had.get(k)?.body.trim() && !meant.has(k)).map(([k]) => k);
    return l.length > 2 || (l.length === 2 && !sections(state).some((s) => s.kind === 'chapter' && bodyOf(state, s).trim())) ? l : [];
  }
  const missing = () => `${lost.length} chapters have lost their words here. The archive still has them.`;
  let nowhere = false;                               // the archive has not taken the words, and this browser has no room for them
  let wrote = Date.parse(kept?.at) || 0;             // when the last word was written, not when it was last kept
  let denied = false, elsewhere = false, met = 0, since = 0, timer = 0, keeping = 0, busy = null, again = false, againForce = false, heldTitleNow = false, tries = 0, undoing = 0, undone = '', undoUrgent = false, trouble = null;
  const say = (t) => { if (t !== trouble) { trouble = t; o.onTrouble?.(t); } };
  const stay = () => nowhere ? 'Keep this window open.' : 'Your words are kept in this window.';
  function changed(u) {
    // A replacement is saved by itself, apart from what was typed just before and after it: so it is known again when it is undone.
    const alone = u.docChanged && (u.transactions || []).some((tr) => tr.docChanged && tr.isUserEvent('input.replace')); if (alone && st && !settled(st)) save();
    st = u.state;
    const inTitle = Boolean(o.editingTitle?.(st));
    if (!u.docChanged) {
      if (heldTitleNow && !inTitle && !settled(st)) {
        heldTitleNow = false;
        titleTypedAt = 0;
        clearTimeout(holdTimer);
        holdTimer = 0;
        later();
      }
      return;
    }
    if (inTitle) {
      heldTitleNow = true;
      titleTypedAt = Date.now();
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        holdTimer = 0;
        titleTypedAt = 0;
        heldTitleNow = false;
        if (!dead && st && !settled(st)) save(true);
      }, HOLD_TITLE_MS);
    }
    wrote = Date.now();
    u.changes.iterChangedRanges((_a, _b, from, to) => { const l = st.field(places); for (let i = Math.max(0, indexAt(st, from)); i < l.length && l[i].pos <= to; i++) if (l[i].kind === 'chapter') touched.add(l[i].n); });
    for (const tr of u.transactions || []) {
      const how = tr.docChanged && WHOLE.find(([event]) => tr.isUserEvent(event))?.[1]; if (!how) continue;
      const went = [], text = [], wide = (s, a, b) => { const w = /[\p{L}\p{N}'’.\-‑]/u, d = s.doc, l = d.lineAt(a), e = d.lineAt(b); let x = a, y = b; if (x > l.from && w.test(d.sliceString(x - 1, x)) && w.test(d.sliceString(x, Math.min(e.to, x + 1)))) while (x > l.from && w.test(d.sliceString(x - 1, x))) x--; if (y < e.to && w.test(d.sliceString(y, y + 1)) && w.test(d.sliceString(Math.max(l.from, y - 1), y))) while (y < e.to && w.test(d.sliceString(y, y + 1))) y++; return [x, y, d.sliceString(x, y)]; };
      let endA = -1, endC = -1;
      tr.changes.iterChanges((a, b, c, d, t) => { if (how !== 'replaced') { went.push(tr.startState.sliceDoc(a, b)); text.push(t.toString()); return; } const [xa, ya, wa] = wide(tr.startState, a, b), [xc, yc, wc] = wide(tr.state, c, d); if (xa < endA || xc < endC) return; endA = ya; endC = yc; went.push(wa); text.push(wc); });
      const t = tally(went, text); const kept = tr.isUserEvent('structure.kept'), bare = how === 'replaced' || (how === 'restored' && !kept && !t.added);   // undone or done again, a replacement can take words away and bring none
      if (t.added || (bare && t.out)) came = [...came.slice(-999), { how, words: t.added, ...(bare && { out: t.out }), ...(kept && { kept: true }) }];
    }
    later(); if (alone) save();                      // the copy in this window is due all the same: the archive may not answer
  }
  function later() { const now = Date.now(); since ||= now; clearTimeout(timer); timer = setTimeout(save, Math.max(0, Math.min(PAUSE, LONGEST - (now - since)))); keeping ||= setTimeout(journal, KEEP); }
  function save(force = false) {
    clearTimeout(timer); if (busy) { again = true; if (force) againForce = true; return busy; }
    let nextForce = force;
    return busy = (async () => { let ok; do { again = false; const f = nextForce; nextForce = false; ok = await once(f); if (againForce) { nextForce = true; againForce = false; } } while (again && ok); return ok; })().finally(() => { busy = null; if (elsewhere) { elsewhere = false; check(true); } });
  }
  async function once(force = false) {
    const state = st; if (!state) return true; const all = dirty(state); lost = emptied(state, all); const words = all.filter(([k]) => !lost.includes(k)), now = sentForSave(state, force), named = JSON.stringify(now); if (!words.length && named === order) { since = 0; if (force) { heldTitleNow = false; titleTypedAt = 0; clearTimeout(holdTimer); holdTimer = 0; } if (!lost.length) came = []; say(lost.length ? missing() : null); journal(); return !lost.length; }
    const emptiedAny = words.some(([k, body]) => !body.trim() && had.get(k)?.body.trim());
    if (emptiedAny) undoUrgent = true;
    const whole = came, taken = given.length; tried.add(named);
    try {
      o.onSaving?.();
      const r = await o.api('PUT', url + '/draft', { base: revs(), order: now, ...(orderRev !== undefined && { orderRev }), texts: Object.fromEntries(words.map(([k, b, end, tail]) => [k, (b + tail).replaceAll('\n', end).toWellFormed()])), ...(whole.length && { came: whole }) }); came = came.filter((c) => !whole.includes(c));
      for (const [k, body, end, tail] of words) { had.set(k, { body, end, tail, rev: r.revs[k] }); meant.delete(k); } setOrder(named); orderRev = r.orderRev; saves++; tried.clear(); met = 0; tries = 0; since = 0; denied = false; if (force) { heldTitleNow = false; titleTypedAt = 0; clearTimeout(holdTimer); holdTimer = 0; } say(lost.length ? missing() : null);
      const here = new Set(now.filter((e) => e.n != null).map((e) => nn(e.n))); for (const k of had.keys()) if (!here.has(k)) had.delete(k);
      says(r.manuscript, taken); o.onSaved?.(); if (st.doc === state.doc && !lost.length) touched.clear();
      if (undoUrgent) { undoUrgent = false; journal(true); keepUndo(); } else { journal(); undoing ||= setTimeout(keepUndo, UNDO); }
      if ([...had].some(([k, v]) => r.revs[k] && v.rev !== r.revs[k])) elsewhere = true;
      return !lost.length;
    } catch (e) {
      journal(); if (e.status === 409) tried.delete(named);
      if (e.status === 409 && (e.data?.reordered ? met++ < 5 : e.data?.changed)) try { await (e.data.reordered ? meet() : outside(e.data.changed)); again = true; return true; } catch { /* the other text could not be kept yet, so yours waits */ }
      met = 0;
      say(e.status === 404 ? 'This manuscript is no longer in the archive. ' + stay() : e.status === 507 ? 'Not saved: the disk is full. ' + stay() : 'Not saved. ' + stay());
      const refused = e.status >= 400 && e.status < 500 && ![408, 409, 429].includes(e.status);   // asking again would not help; what you write next is sent
      denied = refused; if (!dead && (!refused || st.doc !== state.doc)) timer = setTimeout(save, AGAIN[Math.min(tries++, AGAIN.length - 1)]); return false;
    }
  }
  async function keepUndo() {
    clearTimeout(undoing); undoing = 0; if (!st || !settled(st)) return; const mark = print(st.doc); if (mark === undone) return; const u = packUndo(st), tails = u && tailsOf(st);
    if (u) try { await o.api('PUT', url + '/undo', { revs: revs(), state: { print: mark, ...(tails && { tails }), ...u } }); undone = mark; } catch { /* only the undo history is lost */ }
  }

  // ---- what changed elsewhere ----
  // The editor of a page that was left takes a change and tells nobody. What is still being saved then must have it too:
  // without it the names and words of another would count as taken away here.
  function apply(spec) {
    if (!spec || dead) return; const it = { ...spec, annotations: [].concat(spec.annotations || [], Transaction.addToHistory.of(false)), scrollIntoView: false }, was = st;
    o.apply(it); if (st === was) { const tr = was.update(it); changed({ state: tr.state, docChanged: tr.docChanged, changes: tr.changes }); }
  }
  // changed: { nn: { text, rev } }. Chapters you had not touched here simply take the other text; for the rest both are kept.
  async function outside(changed) {
    const both = [], fresh = [];
    for (const [key, v] of Object.entries(changed)) {
      const was = had.get(key), s = sectionOf(st, 'chapter', Number(key)); if (v.text == null) { had.delete(key); continue; }
      const body = plain(v.text), here = s && bodyOf(st, s);
      if (!s && !was) fresh.push(key); else if (!s || (here !== was?.body && here !== body)) both.push(key); else if (here !== body) apply(rewrite(st, s.i, body));
      if (!both.includes(key)) took(key, v.text, v.rev);
    }
    // What an agent did because you asked, while you were writing here: both are put together, where they do not cross.
    for (const key of o.meet && !fresh.length ? [...both] : []) for (let i = 0; i < 5; i++) {
      const at = () => sectionOf(st, 'chapter', Number(key)), here = at() && had.get(key) && bodyOf(st, at()); if (typeof here !== 'string') break; const text = await o.meet(Number(key), had.get(key).body, plain(changed[key].text), here); if (text === null) break;
      if (!at() || bodyOf(st, at()) !== here) continue; apply(rewrite(st, at().i, text)); took(key, changed[key].text, changed[key].rev); both.splice(both.indexOf(key), 1); break;
    }
    // Only when their text is kept is it known here, and may yours take its place.
    if (both.length) { await keepOther(both, (key) => changed[key].rev); for (const key of both) took(key, changed[key].text, changed[key].rev); }
    if (fresh.length) { const now = await o.api('GET', url + '/draft'); learn(now.manuscript); for (const c of now.manuscript.chapters) if (fresh.includes(nn(c.n))) { apply(add(st, st.field(places).length - 1, 'chapter', c.n, c.title)); apply(rewrite(st, st.field(places).length - 1, plain(now.texts[nn(c.n)].text))); nextN = Math.max(nextN, c.n + 1); } }
  }
  // Names, order or purposes were changed elsewhere since this window saw them. What was changed here is put into what
  // the archive has now, and stands here like that too. Where both changed the same, theirs is in a version first.
  async function meet() {
    const taken = given.length, r = await o.api('GET', url + '/draft'), theirs = listOf(r.manuscript), names = JSON.stringify(theirs), revOf = (key) => r.texts[key]?.rev, moved = (n) => had.get(nn(n))?.rev !== revOf(nn(n)); let m, mine;
    for (;;) {
      mine = new Set(dirty(st).map(([key]) => key));
      m = mergeOrder(tried.has(names) ? theirs : JSON.parse(order), sent(st), theirs, { wrote: (n) => mine.has(nn(n)), changed: moved, whole: true });
      const named = !!(m.clash.length || m.parts) && names, both = sections(st).filter((s) => mine.has(nn(s.n)) && s.kind === 'chapter' && r.texts[nn(s.n)] && moved(s.n) && bodyOf(st, s) !== plain(r.texts[nn(s.n)].text)).map((s) => nn(s.n)), all = [...new Set([...both, ...m.clash.map(nn)])];
      if ((!all.length && !named) || markers(all, revOf, named).every((x) => versioned.has(x))) break; await keepOther(all, revOf, named);
    }
    const now = sections(st), stay = (s) => s && (mine.has(nn(s.n)) || !moved(s.n)), place = m.order.every((e, i) => now[i] && (e.n != null ? now[i].kind === 'chapter' && now[i].n === e.n : now[i].kind === 'part' && now[i].n === e.part)) && now.length === m.order.length;
    const texts = Object.fromEntries(m.order.filter((e) => e.n != null).map((e) => { const s = sectionOf(st, 'chapter', e.n); return [nn(e.n), stay(s) || !r.texts[nn(e.n)] ? bodyOf(st, s) : plain(r.texts[nn(e.n)].text)]; }));
    had = new Map(); for (const [key, v] of Object.entries(r.texts)) took(key, v.text, v.rev);
    for (const e of m.order) if (e.n != null) { more.set(e.n, { summary: e.summary || '', target: e.target ?? null }); nextN = Math.max(nextN, e.n + 1); }
    setOrder(names); orderRev = r.orderRev; saves++; nextN = Math.max(nextN, r.nextN);
    if (place) { for (const s of now) if (s.kind === 'chapter') apply(rewrite(st, s.i, texts[nn(s.n)])); apply(retitle(st, m.order)); } else apply(replace(st, entries(m.order), texts));
    says(r.manuscript, taken, true);
  }
  const markers = (chapters, revOf, names) => [...chapters.map((key) => [id, key, revOf(key)].join(' ')), ...(names ? [id + ' ' + names] : [])];
  async function keepOther(chapters, revOf, names) {
    const them = markers(chapters, revOf, names);
    if (!them.every((x) => versioned.has(x))) { await o.api('POST', url + '/versions', { name: 'Changed elsewhere' }); for (const x of them) versioned.add(x); }
    o.onOutside?.({ chapters: chapters.map(Number) });
  }
  let looked = 0, saves = 0; const patching = new Set();   // patching: the title and the numbers, on their way
  async function check(now) {
    if (dead || busy || !st || (!now && Date.now() - looked < 4000)) return; looked = Date.now(); const before = saves; let r; try { r = await o.api('GET', url + '/draft'); } catch { return; }
    if (dead || busy || !settled(st)) return;        // what is being written now meets the other text when it is saved
    if (before !== saves) return check(true);        // the answer is older than what was saved meanwhile: it is asked again
    const theirs = orderOf(r.manuscript), was = new Map(more); learn(r.manuscript); orderRev = r.orderRev;
    if (asSent(theirs) !== order) { had = new Map(); for (const [k, v] of Object.entries(r.texts)) took(k, v.text, v.rev); apply(replace(st, theirs, words(r.texts))); setOrder(asSent(theirs)); }
    else { for (const [k, v] of was) if (!more.has(k)) more.set(k, v); for (const [k, v] of Object.entries(r.texts)) if (had.get(k)?.rev !== v.rev) { const s = sectionOf(st, 'chapter', Number(k)); took(k, v.text, v.rev); if (s) apply(rewrite(st, s.i, plain(v.text))); } }
    nextN = Math.max(nextN, r.nextN); touched.clear(); says(r.manuscript, given.length, true);
  }

  /** Told that it changed. While words are on their way it is looked at after them. own: the server took the change for
      this window's own save. Another program may have written right after it, so it is looked at too, once you pause. */
  let after = 0;
  const follow = (own) => { clearTimeout(after); if (own) after = setTimeout(follow, PAUSE); else if (busy) elsewhere = true; else check(true); };

  // Leaving the window: what is not saved is kept here at once, with the undo history, and goes to the archive at once.
  let keepaliveSent = '';
  const sendKeepalive = () => {
    if (!st) return false;
    const all = dirty(st);
    if (emptied(st, all).length) return false;
    const now = sent(st), named = JSON.stringify(now);
    if (!all.length && named === order) return true;
    const payload = {
      base: revs(),
      order: now,
      ...(orderRev !== undefined && { orderRev }),
      texts: Object.fromEntries(all.map(([k, b, end, tail]) => [k, (b + tail).replaceAll('\n', end).toWellFormed()])),
      ...(came.length && { came }),
    };
    const bodyStr = JSON.stringify(payload);
    if (bodyStr.length >= 60000) return false;
    if (keepaliveSent !== bodyStr) {
      keepaliveSent = bodyStr;
      o.api('PUT', url + '/draft', payload, { keepalive: true }).catch(() => {});
    }
    return true;
  };
  const leave = () => { leaving = true; clearTimeout(holdTimer); holdTimer = 0; journal(true); if (st && !settled(st) && !sendKeepalive()) save(true); };
  const onPageShow = () => { leaving = false; keepaliveSent = ''; };
  const back = () => { if (document.visibilityState === 'hidden') { journal(true); if (st && settled(st)) keepUndo(); else save().then((ok) => ok && keepUndo()); } else check(); };
  const ask = (e) => { if (nowhere && !settled(st)) e.preventDefault(); }; addEventListener('beforeunload', ask);
  addEventListener('pagehide', leave); addEventListener('pageshow', onPageShow); document.addEventListener('visibilitychange', back); addEventListener('focus', back);

  return {
    id, doc, undo, more, get meta() { return meta; }, get trouble() { return trouble; }, get refused() { return denied; }, get lost() { return lost; }, get kept() { return !!kept; }, isTouched: (n) => touched.has(Number(n)), changed, save, flushHeldTitle() { if (heldTitleNow && st && !settled(st)) { heldTitleNow = false; titleTypedAt = 0; clearTimeout(holdTimer); holdTimer = 0; later(); } }, persistUndo() { undoUrgent = true; journal(true); if (st && settled(st)) keepUndo(); }, check, follow, settled: () => !st || settled(st),
    async start(state) { st = state; if (crossed.length || renamed) await keepOther(crossed, (key) => had.get(key).rev, renamed).catch(() => { for (const key of crossed) had.get(key).rev = kept.base[key]; if (renamed) { setOrder(JSON.stringify(kept.was)); orderRev = ''; } }); else if (both) o.onOutside?.(both); if (found) { if (settled(st)) journal(); else later(); } },
    // What to do about chapters that have lost their words: put them back as the archive has them, or leave them empty there too.
    bringBack() { const all = lost.map((k) => { const s = sectionOf(st, 'chapter', Number(k)); return s && rewrite(st, s.i, had.get(k).body); }).filter(Boolean); if (all.length) o.apply(change(st, all.map((x) => x.changes), { userEvent: 'structure.kept', annotations: [structural.of(true), isolateHistory.of('full')] })); return save(); },
    leaveEmpty() { meant = new Set(lost); return save(); },
    newN: () => nextN++, newPart: () => Math.max(0, ...st.field(places).filter((e) => e.kind === 'part').map((e) => e.n), ...(meta.parts || []).map((p) => p.n)) + 1,
    tell(n, what) { more.set(n, { summary: '', target: null, ...more.get(n), ...what }); wrote = Date.now(); later(); },
    async patch(what) {
      saves++; const it = { ...what }, sent = o.api('PATCH', url, what, { keepalive: true }); patching.add(sent); asked.push(it); told();
      try { const r = await sent; if ('title' in it && r.manuscript?.title) it.title = r.manuscript.title; given.push(it); sure = { ...sure, ...it }; return { ...meta, ...it }; }
      finally { patching.delete(sent); saves++; asked.splice(asked.indexOf(it), 1); told(); }
    },
    days: (from) => o.api('GET', url + '/days' + (from ? '?from=' + from : '')), versions: () => o.api('GET', url + '/versions'), async version(v) { const r = await o.api('GET', url + '/versions/' + encodeURIComponent(v)); return { ...r, texts: words(r.texts) }; },
    // The window is about to close: the words, and the undo history with them.
    async last() { const other = await Promise.allSettled([...patching]), ok = await save(true) && other.every((x) => x.status === 'fulfilled'); if (ok) await Promise.race([keepUndo(), new Promise((r) => setTimeout(r, 1000))]); else journal(true); return ok; },
    // more: `before`, the version whose words come back next, and `n`, the one chapter of it.
    async keep(name, more) { if (!await save(true)) throw new Error('These words are not in the archive yet.'); return (await o.api('POST', url + '/versions', { ...(name && { name }), ...more })).version; },
    // done: whether the words were saved, when that has just been tried.
    async close(done) { journal(true); leaving = true; clearTimeout(holdTimer); holdTimer = 0; removeEventListener('beforeunload', ask); removeEventListener('pagehide', leave); removeEventListener('pageshow', onPageShow); document.removeEventListener('visibilitychange', back); removeEventListener('focus', back); const ok = done ?? await save(true); await Promise.allSettled([...patching]); if (ok) { await keepUndo(); journal(); } else journal(true); dead = true; clearTimeout(timer); clearTimeout(after); clearTimeout(undoing); clearTimeout(keeping); free(); return ok; },
  };
}
