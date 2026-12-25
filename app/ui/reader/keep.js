// The words of a note that the archive does not have yet. They are kept on this computer from the first letter until
// the archive has them, so that closing the window, or a save that fails, loses nothing. A window writes and takes away
// only its own (unsaved.js), and what a window left that is no longer open.
import { allEntries, dropEntry, keepEntry, parsed, rawOf } from './unsaved.js';
const QUIET = 8000, ARRIVES = 2500, held = (id) => 'alexandria.unsaved-notes ' + id;
const sending = new Set();   // saves on their way, also those of a book you have just left
const known = new Set();     // what this page itself has kept: it knows whether it was sent
const ours = new Map();      // the last revision of each note that this window itself has put into the archive
const flying = new Set();    // what has been sent and not been answered: the archive may have it already
const said = new Map();      // a print of all the words that each new note of this window was sent with
const me = Math.random().toString(36).slice(2);   // this window, until it is closed or loaded again
let locked = false, last = Promise.resolve();
// It holds a lock with its name for as long as it is there.
function lock() { if (locked) return; locked = true; navigator.locks?.request(held(me), () => new Promise(() => {})).catch(() => {}); }
// Tells whether the window that kept some words is gone. Without locks: when it has been still for a while.
async function gone() {
  const asked = Date.now();
  try { const open = new Set((await navigator.locks.query()).held.map((l) => l.name)); return away = (w) => !open.has(held(w.from)) && !(w.at > asked && w.at <= Date.now()); /* since then a window may have opened */ }
  catch { return away = (w) => Math.abs(Date.now() - w.at) >= QUIET; /* the clock may have been set back */ }
}
let away = () => false;      // as it was when last asked: until then nobody is gone

// A note that is gone leaves its id to the next one made, so an id alone does not say which note some words belong to.
// Its quote does, since the page may find it elsewhere in the paragraph than the archive has it written down.
const sameNote = (w, a) => a.textId === w.textId && (a.target ?? a.block) === w.block && (w.quote && a.quote ? w.quote === a.quote : a.start === w.start && a.end === w.end);
const sameSpot = (w, a) => a.textId === w.textId && (a.target ?? a.block) === w.block && a.start === w.start && a.end === w.end;
const isNew = (id) => !/^a-/.test(id);
function print(words) { let a = 7, b = 11; for (let i = 0; i < words.length; i++) { const c = words.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2654435761); } return [words.length, a >>> 0, b >>> 0].join(' '); }
// Whether a note in the archive may be the new one that some words were kept for: it has words that were sent for it. If it
// has others, somebody has written in it since. An older version of this page did not keep what it had sent.
const itsOwn = (w, a) => sameSpot(w, a) && (w.sent ? w.sent.includes(print(a.note || '')) || (!!w.note && a.note === w.note) : w.note.startsWith(a.note || ''));   // emptied: only what was sent for it

export function makeKeep(ctx) {
  const { local } = ctx;
  lock(); gone(); const mine = (id) => me + ' ' + id, wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const ownEntry = (id) => local ? parsed(rawOf(local, mine(id))) : null;
  // What this window kept for a note that had this id before goes under a name of its own. Null when there is no room for that.
  function aside(id, spot) {
    const k = mine(id), w = ownEntry(id); if (!w || sameNote(w, spot)) return false;
    dropEntry(local, k); if (!keepEntry(local, k + ' ' + w.at, w)) { keepEntry(local, k, w); return null; }
    known.add(k + ' ' + w.at); return true;
  }
  // Another's entry is only named here when that window was gone (find, recover), so nobody writes in it any more.
  function put(id, words, replaceKey) {
    const k = mine(id); if (!local || aside(id, words) === null) return k;
    known.add(k);
    if (keepEntry(local, k, { ...words, id, from: me, at: Date.now(), ...(isNew(id) ? { sent: [...new Set([...(said.get(k) || []), ...(ownEntry(id)?.sent || [])])] } : {}) }) && replaceKey && replaceKey !== k) dropEntry(local, replaceKey);
    ctx.unsaved?.();
    return k;
  }
  // Told before a new note is sent, for the answer may never come. Says whether it was sent before.
  function sends(id, note) {
    const k = mine(id), w = ownEntry(id), had = [...(said.get(k) || []), ...(w?.sent || [])], sent = [...new Set([...had, print(note || '')])];
    said.set(k, sent); if (w) keepEntry(local, k, { ...w, sent });
    return had.length > 0;
  }
  // The same for what is kept under another name, as what another window left. An older version of this page did not say, and that stays so.
  function told(key, note) { const w = parsed(rawOf(local, key)); if (w?.sent) keepEntry(local, key, { ...w, sent: [...new Set([...w.sent, print(note)])] }); }
  function drop(id, extraKey, spot) {
    if (!local) return;
    const moved = !!spot && aside(id, spot);
    if ([moved, moved !== null && dropEntry(local, mine(id)), !!extraKey && dropEntry(local, extraKey)].includes(true)) ctx.unsaved?.();
  }
  // Finds a kept entry for an existing note: prefers this window's entry, then any unresolved conflict of one that is gone.
  function find(id, currentRev, spot) {
    if (!local) return null;
    if (aside(id, spot)) ctx.unsaved?.();
    const entry = ownEntry(id); if (entry && sameNote(entry, spot)) return { key: mine(id), entry };
    for (const { key, w } of allEntries(local)) {
      if (w.id !== id || !sameNote(w, spot) || (w.from !== me && !away(w))) continue;
      if (w.conflict || (w.rev && currentRev && w.rev !== currentRev)) return { key, entry: w };
    }
    return null;
  }
  // Of a chapter that is opened again: the new notes of this window that the archive does not have yet.
  const drafts = (textId) => (local ? allEntries(local) : []).map((x) => x.w).filter((w) => w.from === me && (!textId || w.textId === textId) && !w.conflict && String(w.id).startsWith('draft-') && w.note?.trim());
  const arrived = (a) => { if (a?.id && a.rev) ours.set(a.id, a.rev); };
  function fly(asked) { const answer = asked.then((r) => { arrived(r?.annotation); return r; }); flying.add(answer); answer.finally(() => flying.delete(answer)).catch(() => {}); return answer; }
  // What the archive has came from here, so nothing has changed elsewhere. An answer may still be on its way back.
  async function own(a) { const is = () => ours.get(a.id) === a.rev; if (!a?.rev) return false; if (!is() && flying.size) await Promise.race([Promise.allSettled([...flying]), wait(20000)]); return is(); }
  function during(job) { sending.add(job); job.finally(() => sending.delete(job)).catch(() => {}); return job; }

  // Puts into the archive what was left behind here, or in a window that is no longer open. Gives the notes back, and
  // how many the archive would not take. One after the other: a book opened meanwhile must not send the same words again.
  function recover() { const left = local ? allEntries(local) : []; return left.length ? last = last.catch(() => {}).then(() => bring(left)) : Promise.resolve({ done: [], refused: 0 }); }
  async function bring(left) {
    const done = []; let refused = 0; await Promise.allSettled([...sending]); let there = ctx.A.annotations; const now = new Map();
    // This page as it was before it was loaded again may hold its lock for a moment longer.
    if ((await gone(), left.some(({ w }) => w.from !== me && !away(w)))) { await wait(400); await gone(); }
    const isGone = away; left = left.filter(({ w }) => w.from === me || isGone(w));
    // A page that was closed may have sent its last words without hearing back. Look again before sending them twice.
    const late = left.filter(({ key }) => !known.has(key)); if (late.length) { await wait(Math.min(ARRIVES, Math.max(0, ...late.filter(({ w }) => !w.conflict).map(({ w }) => w.at + ARRIVES - Date.now())))); try { there = (await ctx.api('GET', '/api/corpus.json')).annotations || there; } catch { return { done, refused: left.length }; } }
    for (let { key, raw, w } of left) {
      // A page that opened meanwhile shows both texts of a note, and has put yours under its own name: they are the same words.
      const still = () => rawOf(local, key) === raw;
      const since = rawOf(local, key); if (parsed(since)?.at === w.at) { raw = since; w = parsed(since); }   // it may have been sent since
      const taken = !still() && [key, mine(w.id)].map((k) => ({ k, r: rawOf(local, k) })).find(({ r }) => { const x = parsed(r); return x?.conflict && x.note === w.note; }); if (taken) { key = taken.k; raw = taken.r; w = parsed(raw); }
      const same = (list) => list.find((a) => a.id === w.id && sameNote(w, a)) || list.find((a) => itsOwn(w, a));
      const theirs = w.from !== me, whose = { theirs, was: w.id };   // was: the name it had here before the archive gave it one
      if (!still()) { const a = same(ctx.A.annotations); if (a && a.note === w.note) done.push({ ...a, ...whose }); continue; }   // it arrived while we waited
      const newer = now.get(w.id), was = newer && sameNote(w, newer) ? newer : same(there);
      if (!w.note && !was) { if (dropEntry(local, key)) ctx.unsaved?.(); continue; }   // emptied, and gone since
      // It waits for your choice. So it is never sent, only shown beside what the archive has now.
      if (w.conflict && was && (was.note || '') !== w.note) { known.add(key); done.push({ conflict: true, key, id: was.id, textId: w.textId, note: w.note, rev: w.rev || null, current: was }); continue; }
      const send = (asked) => theirs ? asked : fly(asked);
      try {
        let a = was; const named = w.rev ? `${key} ${w.at}` : key;
        if (!was) {
          const again = w.sent ? w.sent.length > 0 : isNew(w.id);   // the archive may have had it, until somebody wrote in it
          if (isNew(w.id)) { if (key === mine(w.id)) sends(w.id, w.note); else told(key, w.note); raw = rawOf(local, key); w = parsed(raw) || w; }
          a = (await send(ctx.api('POST', '/api/annotations', { textId: w.textId, block: w.block, start: w.start, end: w.end, quote: w.quote, note: w.note, kind: 'note', key: named, ...(again ? { again } : {}) }))).annotation;
        }
        if ((a.note || '') !== w.note) {
          const kind = w.note ? 'note' : 'mark', id = a.id;
          const patch = (rev) => send(ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(id), { note: w.note, kind, key: named, ...(rev ? { rev } : {}) })).catch(async (e) => {
            const cur = e.status === 409 && e.data?.annotation; if (cur && cur.rev !== rev && !theirs && !w.conflict && await own(cur) && still()) return patch(cur.rev); throw e;   // its own later words; those of another window wait for you
          });
          a = (await patch((was && w.rev) || a.rev)).annotation || { ...a, note: w.note, kind };
        }
        if (!theirs) arrived(a); now.set(a.id, a); ctx.remember?.(ctx.A.annotations.some((x) => x.id === a.id) ? 'change' : 'add', a); done.push({ ...a, ...whose });
        if (still() && dropEntry(local, key)) ctx.unsaved?.();
      } catch (e) {
        if (e.status === 409 && e.data?.annotation) {
          now.set(e.data.annotation.id, e.data.annotation); ctx.remember?.('change', e.data.annotation);   // what the archive has now is what stands beside yours
          if (!w.note && !w.conflict) { if (still() && dropEntry(local, key)) ctx.unsaved?.(); done.push({ ...e.data.annotation, ...whose }); continue; }   // you emptied it, and there are other words in it now: they stand
          if (still() && !w.conflict && keepEntry(local, key, { ...w, conflict: true })) ctx.unsaved?.();
          done.push({ conflict: true, key, id: was?.id || w.id, textId: w.textId, note: w.note, rev: w.rev || null, current: e.data.annotation });
        } else {
          refused++; /* still kept; tried again when a book is opened */
        }
      }
    }
    return { done, refused };
  }
  return { put, drop, sends, find, words: (id, spot) => { const w = ownEntry(id); return w && sameNote(w, spot) ? w.note : undefined; }, drafts, fly, own, during, recover, name: mine };
}
