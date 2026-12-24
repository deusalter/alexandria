// The words of a note that the archive does not have yet. They are kept on this computer from the first letter until
// the archive has them, so that closing the window, or a save that fails, loses nothing.
const KEY = 'alexandria.unsaved-notes', QUIET = 8000, ARRIVES = 2500, held = (id) => KEY + ' ' + id;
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
async function gone() { try { const open = new Set((await navigator.locks.query()).held.map((l) => l.name)); return (w) => !open.has(held(w.from)); } catch { return (w) => Math.abs(Date.now() - w.at) >= QUIET; /* the clock may have been set back */ } }

// A note that is gone leaves its id to the next one made, so an id alone does not say which note some words belong to.
// Its quote does, since the page may find it elsewhere in the paragraph than the archive has it written down.
const sameNote = (w, a) => a.textId === w.textId && (a.target ?? a.block) === w.block && (w.quote && a.quote ? w.quote === a.quote : a.start === w.start && a.end === w.end);
const isNew = (id) => !/^a-/.test(id);
function print(words) { let a = 7, b = 11; for (let i = 0; i < words.length; i++) { const c = words.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2654435761); } return [words.length, a >>> 0, b >>> 0].join(' '); }
const sameSpot = (w, a) => a.textId === w.textId && (a.target ?? a.block) === w.block && a.start === w.start && a.end === w.end;
// Whether a note in the archive may be the new one that some words were kept for: it has words that were sent for it. If it
// has others, somebody has written in it since. An older version of this page did not keep what it had sent.
const itsOwn = (w, a) => sameSpot(w, a) && (w.sent ? w.sent.includes(print(a.note || '')) || (a.note || '') === w.note : w.note.startsWith(a.note || ''));

export function makeKeep(ctx) {
  const { local } = ctx;
  const read = () => { try { return JSON.parse(local.getItem(KEY)) || {}; } catch { return {}; } };
  const write = (all) => { try { if (Object.keys(all).length) local.setItem(KEY, JSON.stringify(all)); else local.removeItem(KEY); } catch { /* no room: the page still has the words */ } ctx.unsaved?.(); };
  lock(); const mine = (id) => me + ' ' + id, wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // What this window kept for a note that had this id before goes under a name of its own.
  function aside(all, id, spot) { const k = mine(id), w = all[k]; if (!w || sameNote(w, spot)) return false; delete all[k]; all[k + ' ' + w.at] = w; known.add(k + ' ' + w.at); return true; }

  function put(id, words, replaceKey) {
    if (!local) return mine(id);
    const all = read(), k = mine(id);
    if (replaceKey && replaceKey !== k) delete all[replaceKey];
    aside(all, id, words);
    known.add(k);
    all[k] = { ...words, id, from: me, at: Date.now(), ...(isNew(id) ? { sent: [...new Set([...(said.get(k) || []), ...(all[k]?.sent || [])])] } : {}) };
    write(all);
    return k;
  }
  // Told before a new note is sent, for the answer may never come. Says whether it was sent before.
  function sends(id, note) {
    const k = mine(id), all = local ? read() : {}, had = [...(said.get(k) || []), ...(all[k]?.sent || [])], sent = [...new Set([...had, print(note || '')])];
    said.set(k, sent);
    if (all[k]) { all[k] = { ...all[k], sent }; write(all); }
    return had.length > 0;
  }
  // The same for what is kept under another name, as what another window left. An older version of this page did not say, and that stays so.
  function told(key, { at, note }) { const all = read(), w = all[key]; if (w?.sent && w.at === at) { all[key] = { ...w, sent: [...new Set([...w.sent, print(note)])] }; write(all); } }
  function drop(id, extraKey, spot) {
    if (!local) return;
    const all = read(), k = mine(id);
    let changed = !!spot && aside(all, id, spot);
    if (k in all) { delete all[k]; changed = true; }
    if (extraKey && extraKey in all) { delete all[extraKey]; changed = true; }
    if (changed) write(all);
  }
  // Finds a kept entry for an existing note: prefers this window's entry, then any unresolved conflict.
  function find(id, currentRev, spot) {
    if (!local) return null;
    const all = read(), own = mine(id);
    if (aside(all, id, spot)) write(all);
    if (own in all) return { key: own, entry: all[own] };
    for (const [key, w] of Object.entries(all)) {
      if (!w || w.id !== id || !sameNote(w, spot)) continue;
      if (w.conflict || (w.rev && currentRev && w.rev !== currentRev)) return { key, entry: w };
    }
    return null;
  }
  // Of a chapter that is opened again: the new notes of this window that the archive does not have yet.
  const drafts = (textId) => (local ? Object.values(read()) : []).filter((w) => w.from === me && (!textId || w.textId === textId) && !w.conflict && String(w.id).startsWith('draft-') && w.note?.trim());
  function fly(asked) { const answer = asked.then((r) => { const a = r?.annotation; if (a?.id && a.rev) ours.set(a.id, a.rev); return r; }); flying.add(answer); answer.finally(() => flying.delete(answer)).catch(() => {}); return answer; }
  // What the archive has came from here, so nothing has changed elsewhere. An answer may still be on its way back.
  async function own(a) { const is = () => ours.get(a.id) === a.rev; if (!a?.rev) return false; if (!is() && flying.size) await Promise.race([Promise.allSettled([...flying]), wait(20000)]); return is(); }
  function during(job) { sending.add(job); job.finally(() => sending.delete(job)).catch(() => {}); return job; }

  // Puts into the archive what was left behind here, or in a window that is no longer open. Gives the notes back, and
  // how many the archive would not take. One after the other: a book opened meanwhile must not send the same words again.
  function recover() { const left = local ? Object.entries(read()) : []; return left.length ? last = last.catch(() => {}).then(() => bring(left)) : Promise.resolve({ done: [], refused: 0 }); }
  async function bring(left) {
    const done = []; let refused = 0; await Promise.allSettled([...sending]); let there = ctx.A.annotations;
    // A page that was closed may have sent its last words without hearing back. Look again before sending them twice.
    const late = left.filter(([k, w]) => !known.has(k) && !w.conflict); if (late.length) { await wait(Math.min(ARRIVES, Math.max(0, ...late.map(([, w]) => w.at + ARRIVES - Date.now())))); try { there = (await ctx.api('GET', '/api/corpus.json')).annotations || there; } catch { return { done, refused }; } }
    const away = await gone(); left = left.filter(([, w]) => w.from === me || away(w));
    for (let [key, w] of left) {
      // A page that opened meanwhile shows both texts of a note, and has put yours under its own name: they are the same words.
      const held = read(), taken = held[key]?.at !== w.at && [key, mine(w.id)].find((k) => held[k]?.conflict && held[k].note === w.note); if (taken) { key = taken; w = held[taken]; } else if (held[key]?.at === w.at) w = held[key];   // it may have been sent since
      const same = (list) => list.find((a) => a.id === w.id && sameNote(w, a)) || list.find((a) => itsOwn(w, a));
      if (read()[key]?.at !== w.at) { const a = same(ctx.A.annotations); if (a && a.note === w.note) done.push(a); continue; }   // it arrived while we waited
      const was = same(there);
      if (!w.note && !was) { const all = read(); delete all[key]; write(all); continue; }   // emptied, and gone since
      try {
        let a = was; const named = w.rev ? `${key} ${w.at}` : key;
        if (!was) {
          const again = w.sent ? w.sent.length > 0 : isNew(w.id);   // the archive may have had it, until somebody wrote in it
          if (isNew(w.id)) { if (key === mine(w.id)) sends(w.id, w.note); else told(key, w); }
          a = (await fly(ctx.api('POST', '/api/annotations', { textId: w.textId, block: w.block, start: w.start, end: w.end, quote: w.quote, note: w.note, kind: 'note', key: named, ...(again ? { again } : {}) }))).annotation;
        }
        if ((a.note || '') !== w.note) {
          const kind = w.note ? 'note' : 'mark', id = a.id;
          const patch = (rev) => fly(ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(id), { note: w.note, kind, key: named, ...(rev ? { rev } : {}) })).catch(async (e) => {
            const cur = e.status === 409 && e.data?.annotation; if (cur && cur.rev !== rev && w.from === me && !w.conflict && await own(cur) && read()[key]?.at === w.at) return patch(cur.rev); throw e;   // its own later words; those of another window wait for you
          });
          a = (await patch((was && w.rev) || a.rev)).annotation || { ...a, note: w.note, kind };
        }
        ctx.remember?.(ctx.A.annotations.some((x) => x.id === a.id) ? 'change' : 'add', a); done.push(a);
        const all = read(); if (all[key]?.at === w.at) { delete all[key]; write(all); }
      } catch (e) {
        if (e.status === 409 && e.data?.annotation) {
          ctx.remember?.('change', e.data.annotation);   // what the archive has now is what stands beside yours
          const all = read(); if (!w.note && !w.conflict) { if (all[key]?.at === w.at) { delete all[key]; write(all); } done.push(e.data.annotation); continue; }   // you emptied it, and there are other words in it now: they stand
          if (all[key]?.at === w.at && !all[key].conflict) { all[key] = { ...all[key], conflict: true }; write(all); }
          done.push({ conflict: true, key, id: was?.id || w.id, textId: w.textId, note: w.note, rev: w.rev || null, current: e.data.annotation });
        } else {
          refused++; /* still kept; tried again when a book is opened */
        }
      }
    }
    return { done, refused };
  }
  return { put, drop, sends, find, drafts, fly, own, during, recover, name: mine };
}
