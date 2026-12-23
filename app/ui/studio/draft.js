// A manuscript as it is loaded and kept. Until the archive has your words, this browser keeps them too. A chapter that
// was changed somewhere else is never written over: its text becomes a version first.
import { Transaction } from '../vendor/codemirror/state.js';
import { add, bodyOf, endings, entries, indexAt, join, nn, orderOf, places, replace, rewrite, sectionOf, sections, structure } from './text.js';
import { packUndo } from './editor.js';
import { tally } from './tally.js';

const versioned = new Set();   // chapters as they were changed elsewhere, that are in a version already
// Words that come in whole are told apart from those you type, for the record of writing days.
const WHOLE = [['input.paste', 'pasted'], ['input.drop', 'pasted'], ['input.quote', 'quoted'], ['suggestion.take', 'suggested'], ['undo', 'restored'], ['redo', 'restored'], ['structure.kept', 'restored']];
const PAUSE = 800, LONGEST = 5000, KEEP = 300, UNDO = 20000, AGAIN = [2000, 5000, 15000, 30000];
// Words as they are written here. The empty lines a file ends with are not shown, and go back as they were.
const plain = (t) => t.replace(/\r\n?/g, '\n').replace(/\n+$/, ''), tailOf = (t) => /\n*$/.exec(t.replace(/\r\n?/g, '\n'))[0];
// Tells whether two texts are the same without keeping either.
const print = (doc) => { const s = doc.toString(); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + '.' + s.length; };

// As long as a window has a manuscript open it holds a lock of this name, so that nothing else sends its words (unsent.js).
export const nameOfLock = (id) => 'alexandria.studio.' + id;
function hold(id) {
  const locks = globalThis.navigator?.locks; let free = () => {}; if (!locks) return Promise.resolve(() => {});
  return new Promise((go) => { const ready = () => go(() => free()); locks.request(nameOfLock(id), { mode: 'shared' }, () => new Promise((r) => { free = r; ready(); })).catch(ready); setTimeout(ready, 3000); });
}

// o: { api(method, url, body), local, alone, onTrouble(text or null), onOutside({ chapters }), onMeta(manuscript), onKept() }
export async function openDraft(id, o) {
  const free = o.alone ? () => {} : await hold(id); try { return await load(id, o, free); } catch (e) { free(); throw e; }
}
async function load(id, o, free) {
  const url = '/api/manuscripts/' + encodeURIComponent(id), KEY = 'alexandria.unsaved.' + id, got = await o.api('GET', url + '/draft');
  // The title and the numbers count everywhere at once: `sure` is what the archive has said, `asked` what is on its way to it, `given` what it took.
  let sure = got.manuscript, meta = sure; const asked = [], given = [], told = () => { meta = Object.assign({}, sure, ...asked); o.onMeta?.(meta); }, says = (m, since = given.length) => { sure = Object.assign({}, m, ...given.slice(since)); told(); };
  let nextN = got.nextN, st = null, dead = false, had = new Map(), order = '';
  const more = new Map(), touched = new Set();       // more: what is known of a chapter besides its name and its words
  const took = (key, text, rev) => had.set(key, { body: plain(text), end: endings(text), tail: tailOf(text), rev });
  const learn = (m) => { for (const c of m.chapters) more.set(c.n, { summary: c.summary || '', target: c.target ?? null }); };
  for (const [key, v] of Object.entries(got.texts)) took(key, v.text, v.rev); learn(meta);
  const words = (texts) => Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, plain(typeof v === 'string' ? v : v.text)])), texts = words(got.texts); let first = orderOf(meta);
  const asSent = (list) => JSON.stringify(list.map((e) => e.kind === 'part' ? { part: e.n, title: e.title } : { ...more.get(e.n), n: e.n, title: e.title })); order = asSent(first);

  // Words this browser kept because the archive had not taken them when the window closed.
  // copy: what stands there from this manuscript as it is open here. Another's copy is never taken away or written over
  // by one that is being left: you may have come back, or have it open in another window, with newer words.
  let copy = null, leaving = false; const there = () => { try { return o.local?.getItem(KEY) ?? null; } catch { return null; } };
  let kept = null; try { kept = JSON.parse(copy = there()); } catch { /* not ours, or cut short */ }
  if (kept && !(Array.isArray(kept.order) && kept.texts && kept.base)) kept = null;
  const found = kept; if (kept?.clean) kept = null;  // everything was saved: only its undo history is of use
  const crossed = [];                                // chapters changed both here and elsewhere
  if (kept) {
    const names = new Set(kept.order.filter((e) => e.n != null).map((e) => nn(e.n))), chapters = first.filter((e) => e.kind === 'chapter');
    for (const e of kept.order) if (e.n != null) more.set(e.n, { summary: e.summary || '', target: e.target ?? null });
    for (const [key, text] of Object.entries(kept.texts)) { const now = had.get(key); if (now && now.rev !== kept.base[key] && now.body !== plain(text)) crossed.push(key); texts[key] = text; touched.add(Number(key)); }
    first = [...entries(kept.order), ...chapters.filter((e) => !names.has(nn(e.n)) && !(nn(e.n) in kept.base))];
    for (const e of first) if (e.kind === 'chapter') nextN = Math.max(nextN, e.n + 1);
  }
  let came = Array.isArray(kept?.came) ? kept.came : [];
  const doc = join(first, texts), mine = print(doc), undo = [found?.undo, got.undo?.state].find((u) => u && u.print === mine) || null;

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
    if (o.alone || (leaving && ![copy, null].includes(there()))) return;
    const it = { at: new Date().toISOString(), base: revs(), order: now, texts: Object.fromEntries(words.map(([k, b]) => [k, b])), ...(came.length && !clean && { came }), ...(clean && { clean }) }, u = withUndo && packUndo(st);
    for (const x of u ? [{ ...it, undo: { print: print(st.doc), ...u } }, it] : [it]) try { const s = JSON.stringify(x); o.local.setItem(KEY, s); copy = s; o.onKept?.(); return; } catch { /* no room: without the undo, or not at all */ }
    nowhere = !clean;
  }

  // ---- saving ----
  let nowhere = false;                               // the archive has not taken the words, and this browser has no room for them
  let denied = false, elsewhere = false, since = 0, timer = 0, keeping = 0, busy = null, again = false, tries = 0, undoing = 0, undone = '', trouble = null;
  const say = (t) => { if (t !== trouble) { trouble = t; o.onTrouble?.(t); } };
  const stay = () => nowhere ? 'Keep this window open.' : 'Your words are kept in this window.';
  function changed(u) {
    st = u.state; if (!u.docChanged) return;
    u.changes.iterChangedRanges((_a, _b, from, to) => { const l = st.field(places); for (let i = Math.max(0, indexAt(st, from)); i < l.length && l[i].pos <= to; i++) if (l[i].kind === 'chapter') touched.add(l[i].n); });
    for (const tr of u.transactions || []) { const how = tr.docChanged && WHOLE.find(([event]) => tr.isUserEvent(event))?.[1]; if (!how) continue; const went = [], text = []; tr.changes.iterChanges((a, b, _c, _d, t) => { went.push(tr.startState.sliceDoc(a, b)); text.push(t.toString()); }); const n = tally(went, text).added; if (n) came = [...came.slice(-999), { how, words: n, ...(tr.isUserEvent('structure.kept') && { kept: true }) }]; }
    later();
  }
  function later() { const now = Date.now(); since ||= now; clearTimeout(timer); timer = setTimeout(save, Math.max(0, Math.min(PAUSE, LONGEST - (now - since)))); keeping ||= setTimeout(journal, KEEP); }
  function save() {
    clearTimeout(timer); if (busy) { again = true; return busy; }
    return busy = (async () => { let ok; do { again = false; ok = await once(); } while (again && ok); return ok; })().finally(() => { busy = null; if (elsewhere) { elsewhere = false; check(true); } });
  }
  async function once() {
    const state = st; if (!state) return true; const words = dirty(state), now = sent(state), named = JSON.stringify(now); if (!words.length && named === order) { since = 0; came = []; say(null); journal(); return true; }
    const whole = came, taken = given.length;
    try {
      const r = await o.api('PUT', url + '/draft', { base: revs(), order: now, texts: Object.fromEntries(words.map(([k, b, end, tail]) => [k, (b + tail).replaceAll('\n', end).toWellFormed()])), ...(whole.length && { came: whole }) }); came = came.filter((c) => !whole.includes(c));
      for (const [k, body, end, tail] of words) had.set(k, { body, end, tail, rev: r.revs[k] }); order = named; saves++; tries = 0; since = 0; denied = false; say(null);
      const here = new Set(now.filter((e) => e.n != null).map((e) => nn(e.n))); for (const k of had.keys()) if (!here.has(k)) had.delete(k);
      says(r.manuscript, taken); if (st.doc === state.doc) touched.clear(); journal(); undoing ||= setTimeout(keepUndo, UNDO);
      if ([...had].some(([k, v]) => r.revs[k] && v.rev !== r.revs[k])) elsewhere = true;
      return true;
    } catch (e) {
      journal(); if (e.status === 409 && e.data?.changed) try { await outside(e.data.changed); again = true; return true; } catch { /* the other text could not be kept yet, so yours waits */ }
      say(e.status === 404 ? 'This manuscript is no longer in the archive. ' + stay() : e.status === 507 ? 'Not saved: the disk is full. ' + stay() : 'Not saved. ' + stay());
      const refused = e.status >= 400 && e.status < 500 && ![408, 409, 429].includes(e.status);   // asking again would not help; what you write next is sent
      denied = refused; if (!dead && (!refused || st.doc !== state.doc)) timer = setTimeout(save, AGAIN[Math.min(tries++, AGAIN.length - 1)]); return false;
    }
  }
  async function keepUndo() {
    clearTimeout(undoing); undoing = 0; if (!st || !settled(st)) return; const mark = print(st.doc); if (mark === undone) return; const u = packUndo(st);
    if (u) try { await o.api('PUT', url + '/undo', { revs: revs(), state: { print: mark, ...u } }); undone = mark; } catch { /* only the undo history is lost */ }
  }

  // ---- what changed elsewhere ----
  const apply = (spec) => { if (spec && !dead) o.apply({ ...spec, annotations: [].concat(spec.annotations || [], Transaction.addToHistory.of(false)), scrollIntoView: false }); };
  // changed: { nn: { text, rev } }. Chapters you had not touched here simply take the other text; for the rest both are kept.
  async function outside(changed) {
    const both = [], fresh = [];
    for (const [key, v] of Object.entries(changed)) {
      const was = had.get(key), s = sectionOf(st, 'chapter', Number(key)); if (v.text == null) { had.delete(key); continue; }
      const body = plain(v.text), here = s && bodyOf(st, s);
      if (!s && !was) fresh.push(key); else if (!s || (here !== was?.body && here !== body)) both.push(key); else if (here !== body) apply(rewrite(st, s.i, body));
      if (!both.includes(key)) took(key, v.text, v.rev);
    }
    // Only when their text is kept is it known here, and may yours take its place.
    if (both.length) { await keepOther(both, (key) => changed[key].rev); for (const key of both) took(key, changed[key].text, changed[key].rev); }
    if (fresh.length) { const now = await o.api('GET', url + '/draft'); learn(now.manuscript); for (const c of now.manuscript.chapters) if (fresh.includes(nn(c.n))) { apply(add(st, st.field(places).length - 1, 'chapter', c.n, c.title)); apply(rewrite(st, st.field(places).length - 1, plain(now.texts[nn(c.n)].text))); nextN = Math.max(nextN, c.n + 1); } }
  }
  async function keepOther(chapters, revOf) {
    const them = chapters.map((key) => [id, key, revOf(key)].join(' '));
    if (!them.every((x) => versioned.has(x))) { await o.api('POST', url + '/versions', { name: 'Changed elsewhere' }); for (const x of them) versioned.add(x); }
    o.onOutside?.({ chapters: chapters.map(Number) });
  }
  let looked = 0, saves = 0; const patching = new Set();   // patching: the title and the numbers, on their way
  async function check(now) {
    if (dead || busy || !st || (!now && Date.now() - looked < 4000)) return; looked = Date.now(); const before = saves; let r; try { r = await o.api('GET', url + '/draft'); } catch { return; }
    if (dead || busy || !settled(st)) return;        // what is being written now meets the other text when it is saved
    if (before !== saves) return check(true);        // the answer is older than what was saved meanwhile: it is asked again
    const theirs = orderOf(r.manuscript), was = new Map(more); learn(r.manuscript);
    if (asSent(theirs) !== order) { had = new Map(); for (const [k, v] of Object.entries(r.texts)) took(k, v.text, v.rev); apply(replace(st, theirs, words(r.texts))); order = asSent(theirs); }
    else { for (const [k, v] of was) if (!more.has(k)) more.set(k, v); for (const [k, v] of Object.entries(r.texts)) if (had.get(k)?.rev !== v.rev) { const s = sectionOf(st, 'chapter', Number(k)); took(k, v.text, v.rev); if (s) apply(rewrite(st, s.i, plain(v.text))); } }
    nextN = Math.max(nextN, r.nextN); touched.clear(); says(r.manuscript);
  }

  /** Told that it changed. While words are on their way it is looked at after them. own: the server took the change for
      this window's own save. Another program may have written right after it, so it is looked at too, once you pause. */
  let after = 0;
  const follow = (own) => { clearTimeout(after); if (own) after = setTimeout(follow, PAUSE); else if (busy) elsewhere = true; else check(true); };

  // Leaving the window: what is not saved is kept here at once, with the undo history, and goes to the archive next time.
  const leave = () => { journal(true); if (st && !settled(st)) save(); }, back = () => { if (document.visibilityState === 'hidden') { journal(true); if (st && settled(st)) keepUndo(); else save().then((ok) => ok && keepUndo()); } else check(); };
  const ask = (e) => { if (nowhere && !settled(st)) e.preventDefault(); }; addEventListener('beforeunload', ask);
  addEventListener('pagehide', leave); document.addEventListener('visibilitychange', back); addEventListener('focus', back);

  return {
    id, doc, undo, more, get meta() { return meta; }, get trouble() { return trouble; }, get refused() { return denied; }, get kept() { return !!kept; }, changed, save, check, follow, settled: () => !st || settled(st),
    async start(state) { st = state; if (crossed.length) await keepOther(crossed, (key) => had.get(key).rev).catch(() => { for (const key of crossed) had.get(key).rev = kept.base[key]; }); if (found) { if (settled(st)) journal(); else later(); } },
    newN: () => nextN++, newPart: () => Math.max(0, ...st.field(places).filter((e) => e.kind === 'part').map((e) => e.n), ...(meta.parts || []).map((p) => p.n)) + 1,
    tell(n, what) { more.set(n, { summary: '', target: null, ...more.get(n), ...what }); later(); },
    async patch(what) {
      saves++; const it = { ...what }, sent = o.api('PATCH', url, what, { keepalive: true }); patching.add(sent); asked.push(it); told();
      try { const r = await sent; if ('title' in it && r.manuscript?.title) it.title = r.manuscript.title; given.push(it); sure = { ...sure, ...it }; return { ...meta, ...it }; }
      finally { patching.delete(sent); saves++; asked.splice(asked.indexOf(it), 1); told(); }
    },
    versions: () => o.api('GET', url + '/versions'), async version(v) { const r = await o.api('GET', url + '/versions/' + encodeURIComponent(v)); return { ...r, texts: words(r.texts) }; },
    // The window is about to close: the words, and the undo history with them.
    async last() { const other = await Promise.allSettled([...patching]), ok = await save() && other.every((x) => x.status === 'fulfilled'); if (ok) await Promise.race([keepUndo(), new Promise((r) => setTimeout(r, 1000))]); else journal(true); return ok; },
    async keep(name) { if (!await save()) throw new Error('These words are not in the archive yet.'); return (await o.api('POST', url + '/versions', name ? { name } : {})).version; },
    // done: whether the words were saved, when that has just been tried.
    async close(done) { journal(true); leaving = true; removeEventListener('beforeunload', ask); removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', back); removeEventListener('focus', back); const ok = done ?? await save(); await Promise.allSettled([...patching]); if (ok) { await keepUndo(); journal(); } else journal(true); dead = true; clearTimeout(timer); clearTimeout(after); clearTimeout(undoing); clearTimeout(keeping); free(); return ok; },
  };
}
